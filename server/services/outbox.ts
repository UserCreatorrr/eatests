// Bandeja de salida: todo mensaje que sale de la app (correo, WhatsApp, push)
// se apunta aquí antes de enviarse. Si falla se reintenta con espera creciente
// y queda constancia de qué salió, cuándo y por qué no.
import { getMailer, type MailAttachment } from '@/server/adapters/mailer'
import type { DB } from '@/server/db/connection'
import { nowIso } from '@/server/domain/dates'

export type Channel = 'email' | 'whatsapp' | 'push'

export interface OutboxRow {
  id: number; org_id: number | null; channel: Channel; recipient: string; subject: string | null
  payload_json: string; status: 'pending' | 'sent' | 'failed'; attempts: number; last_error: string | null
  next_at: string; ref_type: string | null; ref_id: string | null; created_at: string; sent_at: string | null
}

export interface EnqueueInput {
  orgId: number | null
  channel: Channel
  to: string
  subject?: string | null
  payload: Record<string, unknown>
  ref?: { type: string; id: string | number }
}

export const MAX_ATTEMPTS = 5

/** Envía un mensaje de la bandeja. Lo registra un transporte por canal. */
export type Deliverer = (row: OutboxRow, payload: any) => Promise<void>

const deliverers: Partial<Record<Channel, Deliverer>> = {
  email: async (row, p) => {
    const attachments: MailAttachment[] | undefined = p.attachments?.map((a: any) => ({ filename: a.filename, contentType: a.contentType, content: Buffer.from(a.contentB64, 'base64') }))
    await getMailer()({ to: row.recipient, subject: row.subject ?? '', html: p.html, text: p.text, replyTo: p.replyTo, attachments })
  },
}

export function registerDeliverer(channel: Channel, d: Deliverer): void {
  deliverers[channel] = d
}

export function enqueue(db: DB, m: EnqueueInput): number {
  // next_at con el reloj de Node, el mismo que usa processOutbox (el de SQLite puede ir un milisegundo por delante).
  const r = db.prepare(`INSERT INTO outbox (org_id, channel, recipient, subject, payload_json, ref_type, ref_id, next_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(m.orgId, m.channel, m.to, m.subject ?? null, JSON.stringify(m.payload), m.ref?.type ?? null, m.ref ? String(m.ref.id) : null, nowIso())
  return Number(r.lastInsertRowid)
}

/** Intenta enviar un mensaje ya en la bandeja. Devuelve si salió. */
export async function deliver(db: DB, id: number, override?: Deliverer): Promise<boolean> {
  const row = db.prepare('SELECT * FROM outbox WHERE id = ?').get(id) as OutboxRow | undefined
  if (!row || row.status === 'sent') return row?.status === 'sent'
  const d = override ?? deliverers[row.channel]
  try {
    if (!d) throw new Error(`Canal ${row.channel} sin transporte`)
    await d(row, JSON.parse(row.payload_json))
    db.prepare(`UPDATE outbox SET status = 'sent', attempts = attempts + 1, sent_at = ?, last_error = NULL WHERE id = ?`).run(nowIso(), id)
    return true
  } catch (e: any) {
    const attempts = row.attempts + 1
    const failed = attempts >= MAX_ATTEMPTS
    // 1, 4, 9, 16 minutos entre intentos.
    const next = new Date(Date.now() + attempts * attempts * 60_000).toISOString()
    db.prepare(`UPDATE outbox SET attempts = ?, last_error = ?, status = ?, next_at = ? WHERE id = ?`)
      .run(attempts, String(e?.message ?? e).slice(0, 500), failed ? 'failed' : 'pending', next, id)
    return false
  }
}

/** Apunta y envía al momento. Si falla, el planificador lo reintenta. */
export async function enqueueAndSend(db: DB, m: EnqueueInput, override?: Deliverer): Promise<{ id: number; sent: boolean }> {
  const id = enqueue(db, m)
  const sent = await deliver(db, id, override)
  return { id, sent }
}

/** Reintenta lo pendiente cuya hora ha llegado. La llama el planificador. */
export async function processOutbox(db: DB, limit = 50): Promise<{ sent: number; failed: number }> {
  const rows = db.prepare(`SELECT id FROM outbox WHERE status = 'pending' AND next_at <= ? ORDER BY id LIMIT ?`).all(nowIso(), limit) as { id: number }[]
  let sent = 0, failed = 0
  for (const r of rows) (await deliver(db, r.id)) ? sent++ : failed++
  return { sent, failed }
}

export function listOutbox(db: DB, orgId: number, opts: { limit?: number; ref?: { type: string; id: string | number } } = {}) {
  const where = opts.ref ? 'AND ref_type = ? AND ref_id = ?' : ''
  const args: unknown[] = [orgId, ...(opts.ref ? [opts.ref.type, String(opts.ref.id)] : []), Math.min(opts.limit ?? 100, 500)]
  return db.prepare(`SELECT id, channel, recipient, subject, status, attempts, last_error, ref_type, ref_id, created_at, sent_at
                       FROM outbox WHERE org_id = ? ${where} ORDER BY id DESC LIMIT ?`).all(...args)
}

/** Borra lo enviado hace más de 90 días (el contenido pesa: lleva el HTML). */
export function cleanupOutbox(db: DB): number {
  const cutoff = new Date(Date.now() - 90 * 86400_000).toISOString()
  return db.prepare(`DELETE FROM outbox WHERE status IN ('sent','failed') AND created_at < ?`).run(cutoff).changes
}
