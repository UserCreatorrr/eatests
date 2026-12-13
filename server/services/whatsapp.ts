// WhatsApp por Evolution API: una instancia por organización, conectada con
// QR desde la app. El servidor de Evolution es el de Marginbite (variables
// EVOLUTION_API_URL y EVOLUTION_API_KEY); cada cliente tiene su instancia.
import { randomBytes, timingSafeEqual } from 'crypto'
import type { DB } from '@/server/db/connection'
import { ValidationError } from '@/server/domain/errors'
import type { Ctx } from '@/server/http/context'
import { appUrl } from './email-templates'
import { deleteIntegration, getIntegration, setIntegration } from './integrations'

export interface WhatsAppConfig { instance: string; webhookToken: string }

const base = () => (process.env.EVOLUTION_API_URL || '').replace(/\/$/, '')
const key = () => process.env.EVOLUTION_API_KEY || ''
export const evolutionAvailable = () => !!base() && !!key()

async function evo(path: string, init: RequestInit = {}): Promise<any> {
  if (!evolutionAvailable()) throw new ValidationError('WhatsApp no está disponible en este servidor')
  const res = await fetch(`${base()}${path}`, { ...init, headers: { 'Content-Type': 'application/json', apikey: key(), ...(init.headers ?? {}) } })
  const text = await res.text()
  let body: any = null
  try { body = JSON.parse(text) } catch { body = text }
  if (!res.ok) throw new Error(`Evolution ${res.status}: ${String(typeof body === 'string' ? body : JSON.stringify(body)).slice(0, 200)}`)
  return body
}

export function whatsappConfig(db: DB, orgId: number): WhatsAppConfig | null {
  return getIntegration<WhatsAppConfig>(db, orgId, 'whatsapp')
}

/** Crea (o reutiliza) la instancia de la organización y devuelve el QR para vincular el móvil. */
export async function connectWhatsApp(ctx: Ctx): Promise<{ qr: string | null; state: string }> {
  let cfg = whatsappConfig(ctx.db, ctx.orgId)
  if (!cfg) {
    cfg = { instance: `mb-org-${ctx.orgId}`, webhookToken: randomBytes(24).toString('base64url') }
    try { await evo('/instance/create', { method: 'POST', body: JSON.stringify({ instanceName: cfg.instance, qrcode: true, integration: 'WHATSAPP-BAILEYS' }) }) }
    catch (e: any) { if (!/already|exist|403/i.test(e.message)) throw e }
    setIntegration(ctx.db, ctx.orgId, 'whatsapp', cfg)
  }
  // El webhook lleva su propia clave: así solo Evolution puede escribir en esta cuenta.
  await evo(`/webhook/set/${cfg.instance}`, { method: 'POST', body: JSON.stringify({ webhook: { enabled: true, url: `${appUrl()}/api/whatsapp/webhook?org=${ctx.orgId}&token=${cfg.webhookToken}`, byEvents: false, base64: false, events: ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE'] } }) }).catch(() => {})
  const state = await whatsappState(ctx)
  if (state === 'open') return { qr: null, state }
  const c = await evo(`/instance/connect/${cfg.instance}`)
  return { qr: c?.base64 ?? null, state }
}

export async function whatsappState(ctx: Ctx): Promise<string> {
  const cfg = whatsappConfig(ctx.db, ctx.orgId)
  if (!cfg || !evolutionAvailable()) return 'none'
  try { const r = await evo(`/instance/connectionState/${cfg.instance}`); return r?.instance?.state ?? r?.state ?? 'unknown' } catch { return 'unknown' }
}

export async function disconnectWhatsApp(ctx: Ctx): Promise<void> {
  const cfg = whatsappConfig(ctx.db, ctx.orgId)
  if (cfg) await evo(`/instance/logout/${cfg.instance}`, { method: 'DELETE' }).catch(() => {})
  deleteIntegration(ctx.db, ctx.orgId, 'whatsapp')
}

/** Envía un texto desde la instancia de la organización. Devuelve el id del mensaje. */
export async function sendWhatsApp(db: DB, orgId: number, phone: string, text: string): Promise<string | null> {
  const cfg = whatsappConfig(db, orgId)
  // Compatibilidad: instancia única por variables (la que había antes de la v2).
  const instance = cfg?.instance ?? process.env.EVOLUTION_INSTANCE
  if (!instance) throw new ValidationError('WhatsApp no está conectado: conéctalo desde Perfil')
  const r = await evo(`/message/sendText/${instance}`, { method: 'POST', body: JSON.stringify({ number: phone, text }) })
  return r?.key?.id ?? null
}

export function waLink(phone: string, text: string): string {
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
}

/** Comprueba la clave del webhook de una organización. */
export function webhookAuthorized(db: DB, orgId: number, token: string | null): boolean {
  const cfg = whatsappConfig(db, orgId)
  if (!cfg || !token) return false
  const a = Buffer.from(cfg.webhookToken), b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

const STATUS: Record<string, string> = { '0': 'error', '1': 'pending', '2': 'sent', '3': 'delivered', '4': 'read', '5': 'played', ERROR: 'error', PENDING: 'pending', SERVER_ACK: 'sent', DELIVERY_ACK: 'delivered', READ: 'read', PLAYED: 'read' }

/**
 * Procesa un evento de Evolution: estados de entrega de lo enviado y
 * respuestas del proveedor, que se cuelgan del último pedido enviado a ese número.
 */
export function handleWebhook(db: DB, orgId: number, event: any): { handled: string } {
  const type = String(event?.event ?? '').toLowerCase().replace(/_/g, '.')
  const items = Array.isArray(event?.data) ? event.data : [event?.data].filter(Boolean)
  let n = 0
  if (type === 'messages.update') {
    for (const d of items) {
      const id = d?.keyId ?? d?.key?.id
      const st = STATUS[String(d?.status ?? d?.update?.status ?? '')]
      if (id && st) n += db.prepare('UPDATE order_messages SET status = ? WHERE org_id = ? AND external_id = ?').run(st, orgId, id).changes
    }
  } else if (type === 'messages.upsert') {
    for (const d of items) {
      if (d?.key?.fromMe) continue
      const phone = String(d?.key?.remoteJid ?? '').split('@')[0].replace(/\D/g, '')
      const body = d?.message?.conversation ?? d?.message?.extendedTextMessage?.text ?? null
      if (!phone || !body) continue
      const since = new Date(Date.now() - 14 * 86400_000).toISOString()
      // Último pedido enviado por WhatsApp a ese número en las dos últimas semanas.
      const order = db.prepare(`SELECT m.order_id FROM order_messages m JOIN purchase_orders o ON o.org_id = m.org_id AND o.id = m.order_id
                                 JOIN suppliers s ON s.org_id = o.org_id AND s.id = o.supplier_id
                                WHERE m.org_id = ? AND m.direction = 'out' AND m.channel = 'whatsapp' AND m.created_at > ?
                                  AND (REPLACE(REPLACE(REPLACE(s.phone, ' ', ''), '+', ''), '-', '') LIKE '%' || substr(?, -9))
                                ORDER BY m.id DESC LIMIT 1`).get(orgId, since, phone) as { order_id: number } | undefined
      if (!order) continue
      db.prepare(`INSERT INTO order_messages (org_id, order_id, direction, channel, body, status, external_id) VALUES (?, ?, 'in', 'whatsapp', ?, 'received', ?)`).run(orgId, order.order_id, String(body).slice(0, 4000), d?.key?.id ?? null)
      db.prepare(`INSERT INTO notifications (org_id, user_id, type, title, body, urgency, link) VALUES (?, NULL, 'respuesta_proveedor', ?, ?, 'normal', ?)`)
        .run(orgId, 'El proveedor ha respondido a un pedido', String(body).slice(0, 200), `/dashboard/compras/pedidos/${order.order_id}`)
      n++
    }
  }
  return { handled: `${type}:${n}` }
}
