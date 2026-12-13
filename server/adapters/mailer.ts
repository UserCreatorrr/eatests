// Correo del sistema (recuperar contraseña, invitaciones, informes, pedidos
// sin Gmail). Una sola interfaz con tres implementaciones: Resend, consola
// (desarrollo, sin clave) y memoria (tests).
export interface MailAttachment { filename: string; contentType: string; content: Buffer }
export interface Mail { to: string; subject: string; html: string; text: string; replyTo?: string; attachments?: MailAttachment[] }
export type Mailer = (m: Mail) => Promise<{ id?: string }>

export const mailFrom = () => process.env.EMAIL_FROM || 'Marginbite <no-reply@marginbite.com>'

export const resendMailer: Mailer = async m => {
  const key = process.env.RESEND_API_KEY
  if (!key) throw new Error('RESEND_API_KEY no configurada')
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: mailFrom(), to: [m.to], subject: m.subject, html: m.html, text: m.text,
      ...(m.replyTo ? { reply_to: m.replyTo } : {}),
      ...(m.attachments?.length ? { attachments: m.attachments.map(a => ({ filename: a.filename, content: a.content.toString('base64'), content_type: a.contentType })) } : {}),
    }),
  })
  const body = await res.text()
  if (!res.ok) throw new Error(`Resend ${res.status}: ${body.slice(0, 200)}`)
  try { return { id: JSON.parse(body).id } } catch { return {} }
}

export const consoleMailer: Mailer = async m => {
  console.info(`[correo] para ${m.to}: ${m.subject}\n${m.text.slice(0, 2000)}`)
  return {}
}

/** Para tests: guarda lo enviado. */
export function memoryMailer(): Mailer & { sent: Mail[] } {
  const sent: Mail[] = []
  const fn = (async (m: Mail) => { sent.push(m); return { id: `mem-${sent.length}` } }) as Mailer & { sent: Mail[] }
  fn.sent = sent
  return fn
}

declare global {
  // eslint-disable-next-line no-var
  var __mbMailer: Mailer | undefined
}

/** Mailer activo: Resend si hay clave, consola si no. Los tests lo sustituyen. */
export function getMailer(): Mailer {
  if (globalThis.__mbMailer) return globalThis.__mbMailer
  return process.env.RESEND_API_KEY ? resendMailer : consoleMailer
}

export function useMailer(m: Mailer | undefined): void {
  globalThis.__mbMailer = m
}

export const mailConfigured = () => !!process.env.RESEND_API_KEY
