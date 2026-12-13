// Fases 0 a 2 del plan de producción: seguridad, cuentas, correo, planificador,
// copias, pedidos con PDF, WhatsApp de entrada y consumo de IA.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { memoryMailer, useMailer } from '@/server/adapters/mailer'
import { crc32, zip } from '@/server/adapters/zip'
import { signRequest } from '@/server/adapters/s3'
import { openDatabase, useDatabase, type DB } from '@/server/db/connection'
import { checkEnv } from '@/server/env'
import { tick, type Job } from '@/server/jobs/scheduler'
import { rateLimit } from '@/server/http/ratelimit'
import { requireRole } from '@/server/http/route'
import { changeMemberRole, changePassword, forgotPassword, inviteMember, removeMember, resetPassword, verifyEmail } from '@/server/services/accounts'
import { AiQuotaError, checkQuota, meteredLlm, monthUsage } from '@/server/services/ai-usage'
import { authenticate, login, loginWithGoogle, register } from '@/server/services/auth'
import { backupNow, pruneBackups, unpackBackup } from '@/server/services/backup'
import { briefEmail, sendDueReports } from '@/server/services/daily-report'
import { createInvitation } from '@/server/services/invitations'
import { sendExistingOrder, orderMessages } from '@/server/services/messaging'
import { generateForOrg, savePrefs } from '@/server/services/notifications'
import { createOAuthState, verifyOAuthState } from '@/server/services/oauth-state'
import { orderPdf } from '@/server/services/order-pdf'
import { deliver, enqueue, processOutbox } from '@/server/services/outbox'
import { confirmDeletion, exportOrganization, purgeDeletedOrgs, requestDeletion } from '@/server/services/privacy'
import { createOrder } from '@/server/services/purchasing'
import { dailyBrief } from '@/server/services/reports'
import { handleWebhook } from '@/server/services/whatsapp'
import { createSupplier } from '@/server/services/catalog'
import { testCtx } from '../helpers'

let db: DB
let mail: ReturnType<typeof memoryMailer>
beforeEach(() => { db = openDatabase(':memory:'); useDatabase(db); mail = memoryMailer(); useMailer(mail) })
afterEach(() => { useMailer(undefined); delete process.env.OPEN_REGISTRATION; process.env.OPEN_REGISTRATION = 'true'; delete process.env.AUTO_SEND_ENABLED })

const tokenFrom = (text: string, param = 'token') => new URL(text.match(/https?:\/\/\S+/)![0]).searchParams.get(param)!

describe('roles', () => {
  it('staff < manager < owner', () => {
    const ctx = testCtx(db)
    expect(() => requireRole({ ...ctx, role: 'staff' }, 'manager')).toThrow(/encargado/)
    expect(() => requireRole({ ...ctx, role: 'manager' }, 'owner')).toThrow(/propietario/)
    expect(() => requireRole({ ...ctx, role: 'owner' }, 'manager')).not.toThrow()
  })
})

describe('límite de peticiones persistente', () => {
  it('cuenta en la BD y corta al pasar el tope', () => {
    rateLimit('k', 2, 60_000); rateLimit('k', 2, 60_000)
    expect(() => rateLimit('k', 2, 60_000)).toThrow()
    expect((db.prepare(`SELECT n FROM rate_limits WHERE key = 'k'`).get() as any).n).toBe(3)
  })
})

describe('OAuth state', () => {
  it('solo vale con el nonce de la cookie y para su propósito', async () => {
    const { state, nonce } = await createOAuthState('gmail', { org: 3 })
    await expect(verifyOAuthState('gmail', state, nonce)).resolves.toMatchObject({ org: 3 })
    await expect(verifyOAuthState('gmail', state, 'otro')).rejects.toThrow()
    await expect(verifyOAuthState('login', state, nonce)).rejects.toThrow()
    await expect(verifyOAuthState('gmail', null, nonce)).rejects.toThrow()
  })
})

describe('registro por invitación y login con Google', () => {
  it('con el registro cerrado hace falta invitación, y entra en la organización que invita', async () => {
    process.env.OPEN_REGISTRATION = 'false'
    await expect(register(db, { email: 'nuevo@x.com', password: 'secreta123' })).rejects.toThrow(/invitación/)
    const owner = testCtx(db, 'Rest')
    const { token } = createInvitation(db, { orgId: owner.orgId, email: 'nuevo@x.com', role: 'staff', invitedBy: owner.userId })
    await expect(register(db, { email: 'otro@x.com', password: 'secreta123', invite: token })).rejects.toThrow(/es para nuevo@x.com/)
    const s = await register(db, { email: 'nuevo@x.com', password: 'secreta123', invite: token })
    expect(s).toMatchObject({ orgId: owner.orgId, role: 'staff', verifyToken: null })
    await expect(register(db, { email: 'nuevo2@x.com', password: 'secreta123', invite: token })).rejects.toThrow(/caducado o ya se usó/)
  })
  it('Google no se queda con una cuenta de contraseña ni entra sin correo verificado', async () => {
    await register(db, { email: 'ana@x.com', password: 'secreta123' })
    await expect(loginWithGoogle(db, { sub: 'g1', email: 'ana@x.com', name: 'Ana', verified: true })).rejects.toMatchObject({ code: 'GOOGLE_LINK_REQUIRED' })
    await expect(loginWithGoogle(db, { sub: 'g2', email: 'b@x.com', name: 'B', verified: false })).rejects.toThrow(/verificado/)
    process.env.OPEN_REGISTRATION = 'false'
    await expect(loginWithGoogle(db, { sub: 'g3', email: 'c@x.com', name: 'C', verified: true })).rejects.toMatchObject({ code: 'INVITE_REQUIRED' })
  })
})

describe('contraseña y verificación', () => {
  it('recuperar: mismo resultado exista o no, enlace de un uso y cierra sesiones', async () => {
    const s = await register(db, { email: 'ana@x.com', password: 'secreta123' })
    await forgotPassword(db, { email: 'nadie@x.com' })
    expect(mail.sent).toHaveLength(0)
    await forgotPassword(db, { email: 'ana@x.com' })
    expect(mail.sent[0].to).toBe('ana@x.com')
    const token = tokenFrom(mail.sent[0].text)
    resetPassword(db, { token, password: 'nueva-clave-1' })
    expect(await authenticate(db, s.token)).toBeNull()
    expect(() => resetPassword(db, { token, password: 'otra-clave-1' })).toThrow(/caducado/)
    await expect(login(db, { email: 'ana@x.com', password: 'nueva-clave-1' })).resolves.toBeTruthy()
  })
  it('verificar correo con el token del alta', async () => {
    const s = await register(db, { email: 'ana@x.com', password: 'secreta123' })
    expect(verifyEmail(db, s.verifyToken!)).toBe(true)
    expect((db.prepare('SELECT email_verified_at FROM users WHERE id = ?').get(s.userId) as any).email_verified_at).toBeTruthy()
  })
  it('cambiar contraseña pide la actual y cierra las demás sesiones', async () => {
    const s1 = await register(db, { email: 'ana@x.com', password: 'secreta123' })
    const s2 = await login(db, { email: 'ana@x.com', password: 'secreta123' })
    const ctx = (await authenticate(db, s1.token))!
    expect(() => changePassword(ctx, { current: 'mala', password: 'nueva-clave-1' })).toThrow(/actual/)
    changePassword(ctx, { current: 'secreta123', password: 'nueva-clave-1' })
    expect(await authenticate(db, s1.token)).not.toBeNull()
    expect(await authenticate(db, s2.token)).toBeNull()
  })
})

describe('equipo', () => {
  it('invita por correo, cambia rol y no deja la cuenta sin propietario', async () => {
    const owner = testCtx(db, 'Rest')
    const r = await inviteMember(owner, { email: 'cocina@x.com', role: 'staff' })
    expect(r.sent).toBe(true)
    expect(mail.sent[0].subject).toMatch(/Invitación a Rest/)
    expect(() => changeMemberRole(owner, owner.userId, 'manager')).toThrow(/al menos un propietario/)
    expect(() => removeMember(owner, owner.userId)).toThrow(/único propietario/)
    await expect(inviteMember({ ...owner, role: 'manager' }, { email: 'jefe@x.com', role: 'owner' })).rejects.toThrow(/Solo un propietario/)
  })
})

describe('bandeja de salida', () => {
  it('reintenta con espera y marca fallido al quinto intento', async () => {
    const id = enqueue(db, { orgId: null, channel: 'email', to: 'a@x.com', subject: 'S', payload: { html: '<b>x</b>', text: 'x' } })
    const boom = async () => { throw new Error('caído') }
    for (let i = 0; i < 5; i++) { db.prepare(`UPDATE outbox SET next_at = '2000-01-01' WHERE id = ?`).run(id); await deliver(db, id, boom) }
    expect(db.prepare('SELECT status, attempts, last_error FROM outbox WHERE id = ?').get(id)).toMatchObject({ status: 'failed', attempts: 5, last_error: 'caído' })
    const ok = enqueue(db, { orgId: null, channel: 'email', to: 'b@x.com', subject: 'S', payload: { html: 'h', text: 't' } })
    expect(await processOutbox(db)).toEqual({ sent: 1, failed: 0 })
    expect((db.prepare('SELECT status FROM outbox WHERE id = ?').get(ok) as any).status).toBe('sent')
  })
})

describe('planificador', () => {
  it('cada trabajo corre una vez por periodo y registra el fallo', async () => {
    let n = 0
    const jobs: Job[] = [{ name: 'a', period: () => '2026-12-13', run: () => { n++ } }, { name: 'b', period: () => 'x', run: () => { throw new Error('mal') } }, { name: 'c', period: () => null, run: () => { n += 100 } }]
    await tick(db, jobs); await tick(db, jobs)
    expect(n).toBe(1)
    expect(db.prepare(`SELECT ok, detail FROM jobs_runs WHERE job = 'b'`).get()).toMatchObject({ ok: 0 })
  })
})

describe('copias', () => {
  it('copia comprimida que se restaura, y retención 14 diarias + 8 semanales', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-bk-'))
    process.env.BACKUP_DIR = dir
    const file = path.join(dir, 'live.db')
    const live = openDatabase(file)
    testCtx(live, 'Copia')
    const r = await backupNow(live)
    expect(r.bytes).toBeGreaterThan(100)
    const restored = path.join(dir, 'restored.db')
    unpackBackup(r.file, restored)
    const check = openDatabase(restored)
    expect((check.prepare(`SELECT name FROM organizations`).get() as any).name).toBe('Copia')
    check.close(); live.close()
    for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f))
    const now = new Date('2026-12-13T12:00:00Z')
    for (let d = 0; d < 90; d++) {
      const day = new Date(now.getTime() - d * 86400_000).toISOString().slice(0, 10)
      fs.writeFileSync(path.join(dir, `marginbite-${day}-03-00-00.db.gz`), 'x')
    }
    pruneBackups(dir, now)
    const left = fs.readdirSync(dir)
    expect(left.length).toBeGreaterThanOrEqual(14)
    expect(left.length).toBeLessThanOrEqual(22)
    delete process.env.BACKUP_DIR
  })
  it('firma S3 SigV4 estable', () => {
    const r = signRequest({ endpoint: 'https://s3.eu-central-003.backblazeb2.com', region: 'eu-central-003', bucket: 'b', accessKey: 'AK', secretKey: 'SK', prefix: '' }, 'PUT', 'marginbite/x.db.gz', Buffer.from('hola'), new Date('2026-12-13T00:00:00Z'))
    expect(r.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AK\/20261213\/eu-central-003\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/)
  })
})

describe('entorno', () => {
  it('en producción exige los secretos', () => {
    expect(checkEnv({ NODE_ENV: 'production' } as any).ok).toBe(false)
    const long = 'x'.repeat(32)
    expect(checkEnv({ NODE_ENV: 'production', JWT_SECRET: long, APP_SECRET: long, ADMIN_SECRET: long, DB_PATH: '/data/x.db', NEXT_PUBLIC_APP_URL: 'https://app.test' } as any).ok).toBe(true)
  })
})

describe('informe diario', () => {
  it('no envía nada sin AUTO_SEND_ENABLED; con él, una vez al día a los destinatarios', async () => {
    const ctx = testCtx(db, 'Rest')
    db.prepare(`INSERT INTO report_recipients (org_id, email, scope) VALUES (?, 'jefe@x.com', 'group')`).run(ctx.orgId)
    const at9 = new Date('2026-12-13T08:30:00Z') // 9:30 en Madrid
    expect(await sendDueReports(db, at9)).toMatch(/desactivado/)
    process.env.AUTO_SEND_ENABLED = 'true'
    await sendDueReports(db, at9); await sendDueReports(db, at9)
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]).toMatchObject({ to: 'jefe@x.com', subject: 'Informe diario · Rest' })
    expect(briefEmail('Rest', dailyBrief(ctx, { date: '2026-12-13' })).html).toMatch(/Tu día en Rest/)
  })
  it('el brief no duplica filas al consultarlo varias veces', () => {
    const ctx = testCtx(db)
    dailyBrief(ctx, { date: '2026-12-13' }); dailyBrief(ctx, { date: '2026-12-13' })
    expect((db.prepare('SELECT COUNT(*) AS n FROM report_briefs').get() as any).n).toBe(1)
  })
})

describe('avisos para todo el equipo', () => {
  it('cada persona recibe los suyos según sus preferencias', async () => {
    const ctx = testCtx(db, 'Rest')
    db.prepare(`INSERT INTO users (id, email) VALUES ('u2', 'b@x.com')`).run()
    db.prepare(`INSERT INTO memberships (org_id, user_id, role) VALUES (?, 'u2', 'staff')`).run(ctx.orgId)
    const s = createSupplier(ctx, { name: 'Makro' })
    createOrder(ctx, { supplierId: s.id, lines: [{ description: 'Pollo', qty: 1, unit: 'kg' }] })
    savePrefs({ ...ctx, userId: 'u2' }, { prefs: [{ alertType: 'pedidos_envio', inApp: false, push: false, email: false }] })
    const n = await generateForOrg(db, ctx.orgId, { push: async () => {}, email: null })
    expect(n).toBe(1)
    expect(await generateForOrg(db, ctx.orgId, { push: async () => {}, email: null })).toBe(0)
  })
})

describe('pedidos', () => {
  it('envía el pedido existente con PDF, no crea otro, y registra el mensaje', async () => {
    const ctx = testCtx(db, 'Rest')
    const s = createSupplier(ctx, { name: 'Makro', email: 'pedidos@makro.test', phone: '600111222' })
    const o = createOrder(ctx, { supplierId: s.id, lines: [{ description: 'Pollo', qty: 5, unit: 'kg' }] })
    const r = await sendExistingOrder(ctx, o.id, { channel: 'email', message: 'Hola' })
    expect(r.via).toBe('system')
    expect(r.order.status).toBe('sent')
    expect(mail.sent[0].attachments?.[0].filename).toBe(`pedido-${o.number}.pdf`)
    expect(mail.sent[0].replyTo).toBe(ctx.email)
    expect((db.prepare('SELECT COUNT(*) AS n FROM purchase_orders').get() as any).n).toBe(1)
    // Reenvío: el pedido sigue siendo el mismo y queda otro mensaje.
    await sendExistingOrder(ctx, o.id, { channel: 'email', message: 'Recordatorio' })
    expect(orderMessages(ctx, o.id)).toHaveLength(2)
    // WhatsApp sin instancia: enlace wa.me y queda registrado.
    const w = await sendExistingOrder(ctx, o.id, { channel: 'whatsapp', message: 'Hola' })
    expect(w).toMatchObject({ via: 'manual', sentTo: '34600111222' })
    expect(w.waLink).toMatch(/^https:\/\/wa\.me\/34600111222\?text=Hola$/)
  })
  it('si falla al enviar, el pedido no cambia y la bandeja lo marca fallido', async () => {
    const ctx = testCtx(db, 'Rest')
    const s = createSupplier(ctx, { name: 'Makro', email: 'pedidos@makro.test' })
    const o = createOrder(ctx, { supplierId: s.id, lines: [{ description: 'Pollo', qty: 5, unit: 'kg' }] })
    await expect(sendExistingOrder(ctx, o.id, { channel: 'email', message: 'Hola' }, { email: async () => { throw new Error('sin red') } })).rejects.toThrow(/queda en borrador.*sin red/)
    expect((db.prepare('SELECT status FROM purchase_orders WHERE id = ?').get(o.id) as any).status).toBe('draft')
    expect((db.prepare('SELECT status FROM outbox').get() as any).status).toBe('failed')
  })
  it('el PDF es un PDF', async () => {
    const pdf = await orderPdf({ orgName: 'Rest', number: 'PED-1', orderDate: '2026-12-13', expectedDate: null, supplierName: 'Makro', notes: 'Por la mañana', lines: [{ description: 'Pechuga de pollo fileteada', qty: 5, unit: 'kg' }] })
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  })
  it('WhatsApp de entrada: estado de entrega y respuesta del proveedor colgada del pedido', async () => {
    const ctx = testCtx(db, 'Rest')
    const s = createSupplier(ctx, { name: 'Makro', phone: '+34 600 111 222' })
    const o = createOrder(ctx, { supplierId: s.id, lines: [{ description: 'Pollo', qty: 5, unit: 'kg' }] })
    await sendExistingOrder(ctx, o.id, { channel: 'whatsapp', message: 'Hola' }, { whatsapp: async () => 'MSG1' })
    handleWebhook(db, ctx.orgId, { event: 'messages.update', data: { keyId: 'MSG1', status: 'READ' } })
    handleWebhook(db, ctx.orgId, { event: 'messages.upsert', data: { key: { remoteJid: '34600111222@s.whatsapp.net', fromMe: false, id: 'IN1' }, message: { conversation: 'Ok, mañana a las 9' } } })
    const m = orderMessages(ctx, o.id) as any[]
    expect(m.map(x => [x.direction, x.status])).toEqual([['out', 'read'], ['in', 'received']])
    expect(m[1].body).toBe('Ok, mañana a las 9')
  })
})

describe('consumo de IA', () => {
  it('apunta tokens y corta al llegar al tope mensual', async () => {
    const ctx = testCtx(db)
    db.prepare('UPDATE organizations SET ai_monthly_tokens = 100 WHERE id = ?').run(ctx.orgId)
    const llm = meteredLlm(ctx, 'chat', async () => ({ content: 'ok', toolCalls: [], finishReason: 'stop', usage: { in: 60, out: 50 } }))
    await llm({ messages: [] })
    expect(monthUsage(db, ctx.orgId)).toMatchObject({ calls: 1, tokens_in: 60, tokens_out: 50 })
    expect(() => checkQuota(db, ctx.orgId)).toThrow(AiQuotaError)
    await expect(llm({ messages: [] })).rejects.toThrow(AiQuotaError)
  })
})

describe('RGPD', () => {
  it('exporta un ZIP con los CSV de la organización y nada de otra', () => {
    const a = testCtx(db, 'A'), b = testCtx(db, 'B')
    createSupplier(a, { name: 'Proveedor de A' }); createSupplier(b, { name: 'Proveedor de B' })
    const buf = exportOrganization(a)
    expect(buf.readUInt32LE(0)).toBe(0x04034b50)
    const s = buf.toString('utf8')
    expect(s).toContain('suppliers.csv')
    expect(s).toContain('Proveedor de A')
    expect(s).not.toContain('Proveedor de B')
  })
  it('baja con confirmación por correo, solo lectura y borrado a los 7 días', async () => {
    const s = await register(db, { email: 'ana@x.com', password: 'secreta123' })
    const ctx = (await authenticate(db, s.token))!
    await requestDeletion(ctx)
    const token = tokenFrom(mail.sent.at(-1)!.text, 'baja')
    confirmDeletion(ctx, token)
    expect((await authenticate(db, s.token))!.readOnly).toBe(true)
    expect(purgeDeletedOrgs(db)).toBe(0)
    expect(purgeDeletedOrgs(db, new Date(Date.now() + 8 * 86400_000))).toBe(1)
    expect(db.prepare('SELECT 1 FROM users WHERE id = ?').get(s.userId)).toBeUndefined()
  })
  it('zip y crc32 correctos', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
    expect(zip([{ name: 'a.txt', data: 'hola' }]).length).toBeGreaterThan(22)
  })
})
