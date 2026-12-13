// Notificaciones persistentes (campana) y push web. Se generan a partir de
// los avisos: una por tipo y día, para no machacar al usuario.
import { z } from 'zod'
import { nowIso, today } from '@/server/domain/dates'
import { NotFoundError } from '@/server/domain/errors'
import type { DB } from '@/server/db/connection'
import { systemCtx, type Ctx } from '@/server/http/context'
import { computeAlerts } from './alerts'

export interface Notification { id: number; type: string; title: string; body: string | null; urgency: 'low' | 'normal' | 'high'; link: string | null; read_at: string | null; created_at: string }

const SEL = 'SELECT id, type, title, body, urgency, link, read_at, created_at FROM notifications'

export function listNotifications(ctx: Ctx, limit = 30) {
  const rows = ctx.db.prepare(`${SEL} WHERE org_id = ? AND (user_id = ? OR user_id IS NULL) ORDER BY created_at DESC, id DESC LIMIT ?`).all(ctx.orgId, ctx.userId, limit) as Notification[]
  return { notifications: rows, unread: rows.filter(n => !n.read_at).length }
}

export function markRead(ctx: Ctx, id: number): void {
  const r = ctx.db.prepare('UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE org_id = ? AND (user_id = ? OR user_id IS NULL) AND id = ?').run(nowIso(), ctx.orgId, ctx.userId, id)
  if (!r.changes) throw new NotFoundError('Notificación no encontrada')
}

export function markAllRead(ctx: Ctx): number {
  return ctx.db.prepare('UPDATE notifications SET read_at = ? WHERE org_id = ? AND (user_id = ? OR user_id IS NULL) AND read_at IS NULL').run(nowIso(), ctx.orgId, ctx.userId).changes
}

const URGENCY: Record<string, Notification['urgency']> = { danger: 'high', warning: 'normal', info: 'low' }

export interface Prefs { in_app: boolean; push: boolean; email: boolean }
type PushFn = (userId: string, n: { title: string; body: string; url: string }) => Promise<void>
type EmailFn = (to: string, n: { title: string; body: string; url: string }, orgId: number) => Promise<void>

/** Preferencia de un usuario para un tipo de aviso. Sin fila: campana sí, push solo lo urgente, correo no. */
export function prefsFor(db: DB, userId: string, orgId: number, alertType: string, urgent: boolean): Prefs {
  const r = db.prepare('SELECT in_app, push, email FROM notification_prefs WHERE user_id = ? AND org_id = ? AND alert_type = ?').get(userId, orgId, alertType) as any
  if (!r) return { in_app: true, push: urgent, email: false }
  return { in_app: !!r.in_app, push: !!r.push, email: !!r.email }
}

export const prefsSchema = z.object({
  prefs: z.array(z.object({ alertType: z.string().trim().min(1).max(60), inApp: z.boolean(), push: z.boolean(), email: z.boolean() })).max(50),
})

export function listPrefs(ctx: Ctx) {
  return ctx.db.prepare('SELECT alert_type, in_app, push, email FROM notification_prefs WHERE user_id = ? AND org_id = ?').all(ctx.userId, ctx.orgId)
}

export function savePrefs(ctx: Ctx, input: unknown): void {
  const { prefs } = prefsSchema.parse(input)
  const up = ctx.db.prepare(`INSERT INTO notification_prefs (user_id, org_id, alert_type, in_app, push, email) VALUES (?, ?, ?, ?, ?, ?)
                             ON CONFLICT(user_id, org_id, alert_type) DO UPDATE SET in_app = excluded.in_app, push = excluded.push, email = excluded.email`)
  ctx.db.transaction(() => { for (const p of prefs) up.run(ctx.userId, ctx.orgId, p.alertType, p.inApp ? 1 : 0, p.push ? 1 : 0, p.email ? 1 : 0) })()
}

const emailAlert: EmailFn = async (to, n, orgId) => {
  const { getDb } = await import('@/server/db/connection')
  const { renderEmail, appUrl } = await import('./email-templates')
  const { enqueueAndSend } = await import('./outbox')
  const mail = renderEmail({ title: n.title, intro: n.body, button: { label: 'Ver en Marginbite', url: `${appUrl()}${n.url}` }, footer: 'Puedes elegir qué avisos te llegan por correo desde Perfil.' })
  await enqueueAndSend(getDb(), { orgId, channel: 'email', to, subject: n.title, payload: mail, ref: { type: 'alert', id: n.title } })
}

/**
 * Convierte los avisos del día en notificaciones para cada persona del equipo,
 * según sus preferencias. Una por tipo, persona y día. La lanza el planificador
 * (y la campana al abrirse), así llegan aunque nadie tenga la app abierta.
 */
export async function generateForOrg(db: DB, orgId: number, channels: { push?: PushFn; email?: EmailFn | null } = {}): Promise<number> {
  const push = channels.push ?? sendPushToUser
  const email = channels.email === undefined ? (process.env.AUTO_SEND_ENABLED === 'true' ? emailAlert : null) : channels.email
  const alerts = computeAlerts(systemCtx(db, orgId))
  if (!alerts.length) return 0
  const day = today()
  const members = db.prepare('SELECT u.id, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?').all(orgId) as { id: string; email: string }[]
  const exists = db.prepare(`SELECT 1 FROM notifications WHERE org_id = ? AND user_id = ? AND type = ? AND substr(created_at, 1, 10) = ?`)
  const ins = db.prepare('INSERT INTO notifications (org_id, user_id, type, title, body, urgency, link) VALUES (?, ?, ?, ?, ?, ?, ?)')
  const out: { user: { id: string; email: string }; a: (typeof alerts)[number]; p: Prefs }[] = []
  db.transaction(() => {
    for (const u of members) for (const a of alerts) {
      if (exists.get(orgId, u.id, a.id, day)) continue
      const p = prefsFor(db, u.id, orgId, a.id, a.tipo === 'danger')
      if (!p.in_app && !p.push && !p.email) continue
      ins.run(orgId, u.id, a.id, a.titulo, a.detalle, URGENCY[a.tipo], a.href ?? null)
      if (!p.in_app) db.prepare('UPDATE notifications SET read_at = ? WHERE id = last_insert_rowid()').run(nowIso())
      out.push({ user: u, a, p })
    }
  })()
  for (const { user, a, p } of out) {
    const n = { title: a.titulo, body: a.detalle, url: a.href ?? '/dashboard' }
    if (p.push) await push(user.id, n).catch(() => {})
    if (p.email && email) await email(user.email, n, orgId).catch(() => {})
  }
  return out.length
}

/** Compatibilidad: la campana pide generar al abrirse. */
export async function generateFromAlerts(ctx: Ctx, push?: PushFn): Promise<number> {
  return generateForOrg(ctx.db, ctx.orgId, { push, email: null })
}

/** Para el planificador: todas las organizaciones activas. */
export async function generateAllOrgs(db: DB): Promise<string> {
  // Los avisos automáticos (push y correo sin que nadie abra la app) salen solo con AUTO_SEND_ENABLED.
  if (process.env.AUTO_SEND_ENABLED !== 'true') return 'desactivado (AUTO_SEND_ENABLED)'
  const orgs = db.prepare('SELECT id FROM organizations WHERE delete_requested_at IS NULL').all() as { id: number }[]
  let n = 0
  for (const o of orgs) n += await generateForOrg(db, o.id)
  return `${n} avisos en ${orgs.length} organizaciones`
}

// ─── Push ────────────────────────────────────────────────────────────────

export const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
})

export function savePushSubscription(ctx: Ctx, input: unknown): void {
  const d = subscriptionSchema.parse(input)
  ctx.db.prepare(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)
                  ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`).run(ctx.userId, d.endpoint, d.keys.p256dh, d.keys.auth)
}

export function removePushSubscription(ctx: Ctx, endpoint: string): void {
  ctx.db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(ctx.userId, endpoint)
}

let vapidReady = false
async function webpush() {
  const mod = await import('web-push')
  const wp = (mod as any).default ?? mod
  if (!vapidReady && process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    wp.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@marginbite.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY)
    vapidReady = true
  }
  return vapidReady ? wp : null
}

export async function sendPushToUser(userId: string, n: { title: string; body: string; url: string }): Promise<void> {
  const wp = await webpush()
  if (!wp) return
  const { getDb } = await import('@/server/db/connection')
  const db = getDb()
  const subs = db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?').all(userId) as { endpoint: string; p256dh: string; auth: string }[]
  for (const s of subs) {
    try {
      await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ ...n, tag: n.title }))
    } catch (e: any) {
      // Suscripción caducada: se limpia y se sigue con el resto.
      if (e?.statusCode === 410 || e?.statusCode === 404) db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(s.endpoint)
    }
  }
}
