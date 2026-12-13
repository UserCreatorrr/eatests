// Plantilla base de los correos del sistema. HTML de tablas e inline styles:
// es lo único que se ve igual en Gmail, Outlook y el móvil.
export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://marginbite.com').replace(/\/$/, '')

const FONT = 'font-family:Helvetica,Arial,sans-serif'

export interface EmailBlock { title: string; intro?: string; paragraphs?: string[]; button?: { label: string; url: string }; bodyHtml?: string; footer?: string }

export function renderEmail(b: EmailBlock): { html: string; text: string } {
  const ps = (b.paragraphs ?? []).map(p => `<p style="margin:0 0 12px;${FONT};font-size:14px;line-height:1.6;color:#222">${esc(p)}</p>`).join('')
  const btn = b.button ? `<p style="margin:20px 0"><a href="${esc(b.button.url)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;${FONT};font-size:14px;font-weight:bold">${esc(b.button.label)}</a></p><p style="margin:0 0 12px;${FONT};font-size:12px;color:#888">Si el botón no funciona, copia este enlace: ${esc(b.button.url)}</p>` : ''
  const html = `<!DOCTYPE html><html lang="es"><body style="margin:0;background:#f4f4f4;padding:24px">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:8px;overflow:hidden">
<div style="padding:18px 24px;background:#111;color:#fff;${FONT};font-size:16px"><b>Marginbite</b></div>
<div style="padding:24px">
<h1 style="margin:0 0 14px;${FONT};font-size:20px;color:#111">${esc(b.title)}</h1>
${b.intro ? `<p style="margin:0 0 12px;${FONT};font-size:14px;line-height:1.6;color:#222">${esc(b.intro)}</p>` : ''}
${ps}${b.bodyHtml ?? ''}${btn}
</div>
<div style="padding:14px 24px;border-top:1px solid #eee;${FONT};font-size:11px;color:#999">${esc(b.footer ?? 'Has recibido este correo porque tienes una cuenta en Marginbite.')} · ${esc(appUrl())}</div>
</div></body></html>`
  const text = [b.title, b.intro, ...(b.paragraphs ?? []), b.button ? `${b.button.label}: ${b.button.url}` : null].filter(Boolean).join('\n\n')
  return { html, text }
}
