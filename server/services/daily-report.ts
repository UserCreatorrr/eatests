// Informe diario por correo. Lo lanza el planificador a la hora de cada
// organización y lo recibe quien esté en "Destinatarios del informe".
// Solo se envía si AUTO_SEND_ENABLED=true: activar envíos es decisión de Pablo.
import type { DB } from '@/server/db/connection'
import { systemCtx } from '@/server/http/context'
import { madridParts } from '@/server/jobs/scheduler'
import { appUrl, esc, renderEmail } from './email-templates'
import { enqueueAndSend } from './outbox'
import { dailyBrief } from './reports'

export const autoSendEnabled = () => process.env.AUTO_SEND_ENABLED === 'true'

const eur = (n: number | null | undefined) => n == null ? 's/d' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n)
const pct = (n: number | null | undefined) => n == null ? 's/d' : `${n}%`

export function briefEmail(orgName: string, b: ReturnType<typeof dailyBrief>) {
  const k = b.kpis
  const cell = (label: string, value: string) => `<td style="padding:10px;border:1px solid #eee;font-family:Helvetica,Arial,sans-serif"><div style="font-size:11px;color:#888;text-transform:uppercase">${esc(label)}</div><div style="font-size:18px;font-weight:bold;color:#111">${esc(value)}</div></td>`
  const kpis = `<table style="width:100%;border-collapse:collapse;margin:8px 0 16px"><tr>${cell('Ventas ayer', eur(k.ventas.ayer))}${cell('Food cost 7 días', pct(k.food_cost.pct))}</tr><tr>${cell('Coste de personal', pct(k.labor.pct))}${cell('Merma ayer', eur(k.merma.total))}</tr></table>`
  const color = { crit: '#c62828', warn: '#ef6c00', info: '#1565c0' } as const
  const alerts = b.alertas.length
    ? `<h2 style="font-family:Helvetica,Arial,sans-serif;font-size:15px;margin:16px 0 8px">Avisos</h2>${b.alertas.map(a => `<p style="margin:0 0 8px;font-family:Helvetica,Arial,sans-serif;font-size:14px"><span style="color:${color[a.urgencia]};font-weight:bold">●</span> <b>${esc(a.titulo)}</b>: ${esc(a.impacto)}</p>`).join('')}`
    : ''
  const prios = b.prioridades.length
    ? `<h2 style="font-family:Helvetica,Arial,sans-serif;font-size:15px;margin:16px 0 8px">Para hoy</h2><ol style="margin:0;padding-left:20px;font-family:Helvetica,Arial,sans-serif;font-size:14px">${b.prioridades.map(p => `<li style="margin-bottom:6px">${esc(p)}</li>`).join('')}</ol>`
    : ''
  const missing = b.missing.length
    ? `<p style="margin:16px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#888">Faltan datos: ${esc(b.missing.map(m => m.dato).join(', '))}.</p>`
    : ''
  const r = renderEmail({
    title: `Tu día en ${orgName}`,
    intro: `Resumen del ${b.date.split('-').reverse().join('/')}.`,
    bodyHtml: kpis + alerts + prios + missing,
    button: { label: 'Abrir Marginbite', url: `${appUrl()}/dashboard` },
    footer: 'Recibes este informe porque estás en los destinatarios de tu cuenta. Puedes quitarte desde Perfil.',
  })
  const text = [`Tu día en ${orgName} (${b.date})`, `Ventas ayer: ${eur(k.ventas.ayer)}`, `Food cost 7 días: ${pct(k.food_cost.pct)}`, `Coste de personal: ${pct(k.labor.pct)}`, `Merma ayer: ${eur(k.merma.total)}`,
    ...b.alertas.map(a => `- ${a.titulo}: ${a.impacto}`), ...b.prioridades.map((p, i) => `${i + 1}. ${p}`)].join('\n')
  return { html: r.html, text }
}

/** Envía el informe a las organizaciones cuya hora ha llegado y aún no lo recibieron hoy. */
export async function sendDueReports(db: DB, now = new Date()): Promise<string> {
  if (!autoSendEnabled()) return 'desactivado (AUTO_SEND_ENABLED)'
  const orgs = db.prepare(`SELECT o.id, o.name, o.timezone, o.report_hour FROM organizations o
                            WHERE o.delete_requested_at IS NULL
                              AND EXISTS (SELECT 1 FROM report_recipients r WHERE r.org_id = o.id AND r.active = 1)`).all() as { id: number; name: string; timezone: string; report_hour: number }[]
  let sent = 0
  for (const o of orgs) {
    const m = madridParts(now, o.timezone || 'Europe/Madrid')
    if (m.hour < o.report_hour) continue
    const key = `daily-report:${o.id}`
    if (!db.prepare('INSERT OR IGNORE INTO jobs_runs (job, period_key) VALUES (?, ?)').run(key, m.date).changes) continue
    const ctx = systemCtx(db, o.id)
    const brief = dailyBrief(ctx, { date: m.date })
    const mail = briefEmail(o.name, brief)
    const recipients = db.prepare('SELECT email FROM report_recipients WHERE org_id = ? AND active = 1').all(o.id) as { email: string }[]
    for (const r of recipients) {
      await enqueueAndSend(db, { orgId: o.id, channel: 'email', to: r.email, subject: `Informe diario · ${o.name}`, payload: mail, ref: { type: 'daily-report', id: m.date } })
      sent++
    }
    db.prepare(`UPDATE jobs_runs SET finished_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), ok = 1, detail = ? WHERE job = ? AND period_key = ?`).run(`${recipients.length} destinatarios`, key, m.date)
  }
  return `${sent} correos`
}
