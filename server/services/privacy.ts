// Derechos RGPD de la organización: exportar todos sus datos (ZIP con un CSV
// por tabla) y borrar la cuenta con confirmación por correo y 7 días de gracia.
import type { DB } from '@/server/db/connection'
import { zip } from '@/server/adapters/zip'
import { nowIso } from '@/server/domain/dates'
import { ValidationError } from '@/server/domain/errors'
import type { Ctx } from '@/server/http/context'
import { appUrl, renderEmail } from './email-templates'
import { enqueueAndSend } from './outbox'
import { consumeToken, issueToken } from './tokens'

export const GRACE_DAYS = 7

// Tablas internas que no son datos del cliente o contienen secretos.
const SKIP = new Set(['org_integrations', 'sessions', 'auth_tokens', 'invitations', 'outbox', 'rate_limits', 'jobs_runs', 'schema_migrations', 'app_settings', 'push_subscriptions'])

function csvCell(v: unknown): string {
  if (v == null) return ''
  const s = Buffer.isBuffer(v) ? '[binario]' : String(v)
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Todas las filas de la organización, tabla a tabla, como CSV dentro de un ZIP. */
export function exportOrganization(ctx: Ctx): Buffer {
  const tables = ctx.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all() as { name: string }[]
  const files: { name: string; data: string }[] = []
  for (const { name } of tables) {
    if (SKIP.has(name)) continue
    const cols = (ctx.db.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[]).map(c => c.name)
    let rows: Record<string, unknown>[]
    if (name === 'organizations') rows = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').all(ctx.orgId) as any
    else if (name === 'users') rows = ctx.db.prepare('SELECT u.id, u.email, u.name, u.created_at FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.org_id = ?').all(ctx.orgId) as any
    else if (cols.includes('org_id')) rows = ctx.db.prepare(`SELECT * FROM "${name}" WHERE org_id = ?`).all(ctx.orgId) as any
    else continue
    if (!rows.length) continue
    const header = Object.keys(rows[0])
    // Las imágenes guardadas en base64 inflan el fichero: se dejan fuera del CSV.
    const lines = [header.join(';'), ...rows.map(r => header.map(h => (h === 'data' && name === 'document_images') ? '[imagen]' : csvCell(r[h])).join(';'))]
    files.push({ name: `${name}.csv`, data: '﻿' + lines.join('\r\n') })
  }
  files.unshift({ name: 'LEEME.txt', data: `Exportación de Marginbite\nOrganización ${ctx.orgId}\nGenerada ${nowIso()}\nUn fichero CSV por tabla, separado por punto y coma, en UTF-8.\n` })
  return zip(files)
}

/** Paso 1: envía al propietario un enlace para confirmar la baja. */
export async function requestDeletion(ctx: Ctx): Promise<void> {
  const token = issueToken(ctx.db, ctx.userId, 'delete_org', 24 * 3600_000)
  const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ctx.orgId) as { name: string }
  const mail = renderEmail({
    title: `Confirmar la baja de ${org.name}`,
    intro: `Has pedido borrar la cuenta ${org.name} y todos sus datos.`,
    paragraphs: [`Al confirmar, la cuenta queda en solo lectura y se borra del todo a los ${GRACE_DAYS} días. Hasta entonces puedes cancelarlo desde Perfil.`, 'Si no lo has pedido tú, ignora este correo y cambia tu contraseña.'],
    button: { label: 'Confirmar la baja', url: `${appUrl()}/dashboard/perfil?baja=${token}` },
  })
  await enqueueAndSend(ctx.db, { orgId: ctx.orgId, channel: 'email', to: ctx.email, subject: `Confirmar la baja de ${org.name}`, payload: mail, ref: { type: 'org', id: ctx.orgId } })
}

/** Paso 2: con el enlace del correo, la baja queda programada. */
export function confirmDeletion(ctx: Ctx, token: string): { purgeAfter: string } {
  const userId = consumeToken(ctx.db, token, 'delete_org')
  if (!userId || userId !== ctx.userId) throw new ValidationError('El enlace ha caducado o no es tuyo')
  ctx.db.prepare('UPDATE organizations SET delete_requested_at = ? WHERE id = ?').run(nowIso(), ctx.orgId)
  ctx.db.prepare(`INSERT INTO audit_log (org_id, user_id, action, entity, entity_id) VALUES (?, ?, 'request_delete', 'organization', ?)`).run(ctx.orgId, ctx.userId, String(ctx.orgId))
  return { purgeAfter: new Date(Date.now() + GRACE_DAYS * 86400_000).toISOString() }
}

export function cancelDeletion(ctx: Ctx): void {
  ctx.db.prepare('UPDATE organizations SET delete_requested_at = NULL WHERE id = ?').run(ctx.orgId)
  ctx.db.prepare(`INSERT INTO audit_log (org_id, user_id, action, entity, entity_id) VALUES (?, ?, 'cancel_delete', 'organization', ?)`).run(ctx.orgId, ctx.userId, String(ctx.orgId))
}

/** Planificador: borra las organizaciones cuya gracia ha pasado (en cascada) y los usuarios que se quedan sin ninguna. */
export function purgeDeletedOrgs(db: DB, now = new Date()): number {
  const cutoff = new Date(now.getTime() - GRACE_DAYS * 86400_000).toISOString()
  const orgs = db.prepare('SELECT id FROM organizations WHERE delete_requested_at IS NOT NULL AND delete_requested_at < ?').all(cutoff) as { id: number }[]
  for (const o of orgs) {
    db.transaction(() => {
      const users = db.prepare('SELECT user_id FROM memberships WHERE org_id = ?').all(o.id) as { user_id: string }[]
      db.prepare('DELETE FROM organizations WHERE id = ?').run(o.id)
      for (const u of users) {
        if (!db.prepare('SELECT 1 FROM memberships WHERE user_id = ?').get(u.user_id)) db.prepare('DELETE FROM users WHERE id = ?').run(u.user_id)
      }
      db.prepare(`INSERT INTO audit_log (org_id, action, entity, entity_id) VALUES (NULL, 'purge', 'organization', ?)`).run(String(o.id))
    })()
  }
  return orgs.length
}
