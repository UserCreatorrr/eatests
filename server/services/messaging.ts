// Envío de pedidos por email (Gmail OAuth) y WhatsApp (Evolution API).
// El pedido se crea por purchasing y queda "enviado" solo si el envío salió.
// El token de Gmail se guarda cifrado; el transporte se inyecta en tests.
import { z } from 'zod'
import { ValidationError } from '@/server/domain/errors'
import type { Ctx } from '@/server/http/context'
import { getSupplier } from './catalog'
import { getIntegration, setIntegration } from './integrations'
import { createOrder, getOrder, setOrderStatus, type Order, type OrderLine } from './purchasing'
import { getMailer } from '@/server/adapters/mailer'
import { appUrl } from './email-templates'
import { orderPdf } from './order-pdf'
import { deliver, enqueue } from './outbox'
import { evolutionAvailable, sendWhatsApp, waLink, whatsappConfig } from './whatsapp'
import type { DB } from '@/server/db/connection'

// ─── Gmail ───────────────────────────────────────────────────────────────
// Cada organización conecta su propia cuenta: el token vive en org_integrations.

export function getGmailTokens(db: DB, orgId: number): any | null {
  return getIntegration(db, orgId, 'gmail')
}

export function storeGmailTokens(db: DB, orgId: number, tokens: unknown): void {
  setIntegration(db, orgId, 'gmail', tokens)
}

export function gmailConfigured(db: DB, orgId: number): boolean {
  return !!getGmailTokens(db, orgId)?.refresh_token
}

export function oauthClient() {
  const base = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3001').replace(/\/$/, '')
  // Import diferido: googleapis pesa y solo hace falta aquí.
  const { google } = require('googleapis') as typeof import('googleapis')
  return { google, client: new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, `${base}/api/messaging/email/callback`) }
}

export type EmailMessage = { to: string; subject: string; html: string; text: string; replyTo?: string; attachments?: { filename: string; contentType: string; content: Buffer }[] }
export type EmailTransport = (msg: EmailMessage) => Promise<void>

/** Construye un mensaje MIME (texto, HTML y adjuntos). */
export function buildMime(msg: EmailMessage, from?: string): string {
  const alt = `mba_${Date.now().toString(36)}`, mixed = `mbm_${Date.now().toString(36)}`
  const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64').replace(/(.{76})/g, '$1\r\n')
  const head = [
    ...(from ? [`From: ${from}`] : []), `To: ${msg.to}`, ...(msg.replyTo ? [`Reply-To: ${msg.replyTo}`] : []),
    `Subject: =?UTF-8?B?${Buffer.from(msg.subject).toString('base64')}?=`, 'MIME-Version: 1.0',
  ]
  const altPart = [
    `--${alt}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(msg.text), '',
    `--${alt}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(msg.html), '', `--${alt}--`,
  ]
  if (!msg.attachments?.length) return [...head, `Content-Type: multipart/alternative; boundary="${alt}"`, '', ...altPart].join('\r\n')
  const files = msg.attachments.flatMap(a => [
    `--${mixed}`, `Content-Type: ${a.contentType}; name="${a.filename}"`, `Content-Disposition: attachment; filename="${a.filename}"`, 'Content-Transfer-Encoding: base64', '', b64(a.content), '',
  ])
  return [...head, `Content-Type: multipart/mixed; boundary="${mixed}"`, '', `--${mixed}`, `Content-Type: multipart/alternative; boundary="${alt}"`, '', ...altPart, '', ...files, `--${mixed}--`].join('\r\n')
}

/** Transporte que envía con el Gmail conectado por la organización. */
export function gmailTransportFor(db: DB, orgId: number): EmailTransport {
  return async msg => {
    const tokens = getGmailTokens(db, orgId)
    if (!tokens?.refresh_token) throw new ValidationError('Gmail no está conectado: conéctalo desde Perfil')
    const { google, client } = oauthClient()
    client.setCredentials(tokens)
    if (tokens.expiry_date && Date.now() > tokens.expiry_date - 60_000) {
      const { credentials } = await client.refreshAccessToken()
      const merged = { ...tokens, ...credentials }
      storeGmailTokens(db, orgId, merged)
      client.setCredentials(merged)
    }
    const gmail = google.gmail({ version: 'v1', auth: client })
    await gmail.users.messages.send({ userId: 'me', requestBody: { raw: Buffer.from(buildMime(msg)).toString('base64url') } })
  }
}

// ─── WhatsApp ────────────────────────────────────────────────────────────

/** Devuelve el id del mensaje si el transporte lo da. */
export type WhatsAppTransport = (phone: string, text: string) => Promise<string | null | void>

export function normalizePhone(raw: string): string {
  const p = raw.replace(/[\s\-().+]/g, '')
  if (!/^\d{9,15}$/.test(p)) throw new ValidationError('Teléfono no válido: usa prefijo de país y solo dígitos')
  return p.length === 9 ? `34${p}` : p
}

// ─── Envío de pedidos ────────────────────────────────────────────────────

export const sendOrderSchema = z.object({
  supplierId: z.number().int().positive(),
  channel: z.enum(['email', 'whatsapp']),
  to: z.string().trim().max(200).optional().nullable(),
  subject: z.string().trim().max(200).optional().nullable(),
  message: z.string().trim().min(1, 'El mensaje está vacío').max(5000),
  items: z.array(z.object({ ingredientId: z.number().int().positive().optional().nullable(), description: z.string().trim().min(1).max(200), qty: z.number().positive(), unit: z.string().optional().nullable() })).min(1, 'El pedido no tiene artículos'),
  expectedDate: z.string().optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
})

export function orderEmailHtml(opts: { supplier: string; message: string; items: { description: string; qty: number; unit?: string | null }[]; appUrl: string; number: string }): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
  const rows = opts.items.map(i => `<tr><td style="padding:10px 16px;border-bottom:1px solid #eee;font-family:Helvetica,Arial,sans-serif;font-size:14px">${esc(i.description)}</td><td style="padding:10px 16px;border-bottom:1px solid #eee;font-family:Helvetica,Arial,sans-serif;font-size:14px;text-align:right;white-space:nowrap"><b>${i.qty}${i.unit ? ' ' + esc(i.unit) : ''}</b></td></tr>`).join('')
  const paragraphs = esc(opts.message).split('\n').filter(l => l.trim()).map(l => `<p style="margin:0 0 10px;font-family:Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6">${l}</p>`).join('')
  return `<!DOCTYPE html><html lang="es"><body style="margin:0;background:#f6f6f6;padding:24px"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:8px;overflow:hidden">
<div style="padding:20px 24px;background:#111;color:#fff;font-family:Helvetica,Arial,sans-serif"><b>Pedido ${esc(opts.number)}</b><div style="opacity:.7;font-size:12px">${esc(opts.supplier)}</div></div>
<div style="padding:20px 24px">${paragraphs}</div>
<table style="width:100%;border-collapse:collapse">${rows}</table>
<div style="padding:16px 24px;font-family:Helvetica,Arial,sans-serif;font-size:11px;color:#888">Enviado con Marginbite · ${esc(opts.appUrl)}</div></div></body></html>`
}

export const sendExistingSchema = z.object({
  channel: z.enum(['email', 'whatsapp']),
  to: z.string().trim().max(200).optional().nullable(),
  subject: z.string().trim().max(200).optional().nullable(),
  message: z.string().trim().min(1, 'El mensaje está vacío').max(5000),
  attachPdf: z.boolean().optional(),
})

export interface SendResult { order: Order; lines: OrderLine[]; sentTo: string; via: 'gmail' | 'system' | 'whatsapp' | 'manual'; waLink?: string }

/**
 * Envía un pedido que ya existe (no crea otro). Correo: con el Gmail de la
 * organización si está conectado; si no, con el correo del sistema y el del
 * usuario como respuesta. WhatsApp: con la instancia de la organización; si no
 * tiene, devuelve el enlace wa.me y lo registra igual. Si el envío falla, el
 * pedido no cambia de estado y se dice por qué.
 */
export async function sendExistingOrder(ctx: Ctx, orderId: number, input: unknown, transports: { email?: EmailTransport; whatsapp?: WhatsAppTransport } = {}): Promise<SendResult> {
  const d = sendExistingSchema.parse(input)
  const order = getOrder(ctx, orderId)
  if (order.status !== 'draft' && order.status !== 'sent') throw new ValidationError('Solo se envían pedidos en borrador o ya enviados (para reenviar)')
  if (!order.lines.length) throw new ValidationError('El pedido no tiene artículos')
  const supplier = getSupplier(ctx, order.supplier_id)
  const to = (d.to || (d.channel === 'email' ? supplier.email : supplier.phone) || '').trim()
  if (!to) throw new ValidationError(d.channel === 'email' ? 'El proveedor no tiene email: indícalo' : 'El proveedor no tiene teléfono: indícalo')
  if (d.channel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new ValidationError('Email no válido')
  const phone = d.channel === 'whatsapp' ? normalizePhone(to) : null
  const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ctx.orgId) as { name: string }

  let via: SendResult['via']
  let outboxId: number | null = null
  let externalId: string | null = null
  let link: string | undefined
  try {
    if (d.channel === 'email') {
      const html = orderEmailHtml({ supplier: supplier.name, message: d.message, items: order.lines, appUrl: appUrl(), number: order.number })
      const attachments = d.attachPdf === false ? [] : [{ filename: `pedido-${order.number}.pdf`, contentType: 'application/pdf', content: await orderPdf({ orgName: org.name, number: order.number, orderDate: order.order_date, expectedDate: order.expected_date, supplierName: supplier.name, notes: order.notes, lines: order.lines }) }]
      const msg: EmailMessage = { to, subject: d.subject || `Pedido ${order.number} · ${org.name}`, html, text: d.message, replyTo: ctx.email, attachments }
      via = transports.email || gmailConfigured(ctx.db, ctx.orgId) ? 'gmail' : 'system'
      const send: EmailTransport = transports.email ?? (via === 'gmail' ? gmailTransportFor(ctx.db, ctx.orgId) : async m => { await getMailer()({ ...m }) })
      outboxId = enqueue(ctx.db, { orgId: ctx.orgId, channel: 'email', to, subject: msg.subject, payload: { html, text: d.message, replyTo: ctx.email, via, attachments: attachments.map(a => ({ filename: a.filename, contentType: a.contentType, contentB64: a.content.toString('base64') })) }, ref: { type: 'order', id: order.id } })
      if (!(await deliver(ctx.db, outboxId, async () => { await send(msg) }))) throw new Error(lastError(ctx, outboxId))
    } else {
      const canSend = !!transports.whatsapp || (evolutionAvailable() && !!whatsappConfig(ctx.db, ctx.orgId)) || !!process.env.EVOLUTION_INSTANCE
      if (canSend) {
        via = 'whatsapp'
        outboxId = enqueue(ctx.db, { orgId: ctx.orgId, channel: 'whatsapp', to: phone!, payload: { text: d.message }, ref: { type: 'order', id: order.id } })
        const send: WhatsAppTransport = transports.whatsapp ?? ((p, t) => sendWhatsApp(ctx.db, ctx.orgId, p, t))
        if (!(await deliver(ctx.db, outboxId, async () => { externalId = (await send(phone!, d.message)) || null }))) throw new Error(lastError(ctx, outboxId))
      } else {
        via = 'manual'
        link = waLink(phone!, d.message)
      }
    }
  } catch (e: any) {
    // Un pedido no se reenvía solo: si falla al momento, se marca fallido y se dice.
    if (outboxId) ctx.db.prepare(`UPDATE outbox SET status = 'failed' WHERE id = ?`).run(outboxId)
    throw new ValidationError(`No se pudo enviar el pedido ${order.number}${order.status === 'draft' ? ' (queda en borrador)' : ''}: ${e.message}`, { orderId: order.id })
  }
  ctx.db.prepare(`INSERT INTO order_messages (org_id, order_id, direction, channel, body, status, external_id, outbox_id) VALUES (?, ?, 'out', ?, ?, ?, ?, ?)`)
    .run(ctx.orgId, order.id, via === 'manual' ? 'manual' : d.channel, d.message, via === 'manual' ? 'link' : 'sent', externalId, outboxId)
  const sent = order.status === 'draft' ? setOrderStatus(ctx, order.id, 'sent', { sentVia: via === 'manual' ? 'manual' : d.channel }) : order
  return { order: sent, lines: order.lines, sentTo: d.channel === 'whatsapp' ? phone! : to, via, ...(link ? { waLink: link } : {}) }
}

function lastError(ctx: Ctx, outboxId: number): string {
  return (ctx.db.prepare('SELECT last_error FROM outbox WHERE id = ?').get(outboxId) as { last_error: string | null })?.last_error ?? 'error desconocido'
}

export function orderMessages(ctx: Ctx, orderId: number) {
  return ctx.db.prepare(`SELECT m.id, m.direction, m.channel, m.body, m.status, m.created_at, o.status AS outbox_status, o.last_error, o.recipient
                           FROM order_messages m LEFT JOIN outbox o ON o.id = m.outbox_id
                          WHERE m.org_id = ? AND m.order_id = ? ORDER BY m.id`).all(ctx.orgId, orderId)
}

/** Crea el pedido y lo envía. Si el envío falla, el pedido queda en borrador y se dice. */
export async function sendOrder(ctx: Ctx, input: unknown, transports: { email?: EmailTransport; whatsapp?: WhatsAppTransport } = {}): Promise<SendResult> {
  const d = sendOrderSchema.parse(input)
  const supplier = getSupplier(ctx, d.supplierId)
  // Validar destino antes de crear nada: un teléfono mal escrito no deja pedidos huérfanos.
  const to = (d.to || (d.channel === 'email' ? supplier.email : supplier.phone) || '').trim()
  if (!to) throw new ValidationError(d.channel === 'email' ? 'El proveedor no tiene email: indícalo' : 'El proveedor no tiene teléfono: indícalo')
  if (d.channel === 'whatsapp') normalizePhone(to)
  const order = createOrder(ctx, { supplierId: supplier.id, expectedDate: d.expectedDate, notes: d.notes, lines: d.items.map(i => ({ ingredientId: i.ingredientId ?? null, description: i.description, qty: i.qty, unit: i.unit ?? 'ud' })) })
  return sendExistingOrder(ctx, order.id, { channel: d.channel, to, subject: d.subject, message: d.message }, transports)
}
