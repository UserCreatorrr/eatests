'use client'
// Bloques de la pantalla de Perfil: seguridad, conexiones, informe diario,
// avisos, mensajes enviados y datos de la cuenta. Cada uno carga lo suyo.
import { useEffect, useState } from 'react'
import { api, errorMessage } from '@/lib/api'
import { tk, ff } from '@/lib/design'
import { Badge, Btn, Empty, Field, Input, Note, Panel, Select, Table, Td, Tr } from '@/components/ui'

const small: React.CSSProperties = { fontFamily: ff.mono, fontSize: 11.5, color: tk.iron60, margin: '0 0 12px', lineHeight: 1.5 }
const pad = { padding: 20 }

function useMsg() {
  const [msg, setMsg] = useState<{ text: string; tone: 'ok' | 'crit' } | null>(null)
  return { msg, ok: (text: string) => setMsg({ text, tone: 'ok' }), fail: (e: unknown) => setMsg({ text: errorMessage(e), tone: 'crit' }), clear: () => setMsg(null) }
}
const Msg = ({ m }: { m: { text: string; tone: 'ok' | 'crit' } | null }) => (m ? <Note tone={m.tone}>{m.text}</Note> : null)

// ─── Seguridad ────────────────────────────────────────────────────────────
export function SecuritySection({ user }: { user: any }) {
  const [cur, setCur] = useState(''), [pw, setPw] = useState(''), [busy, setBusy] = useState(false)
  const m = useMsg()
  async function change() {
    setBusy(true); m.clear()
    try { await api.post('/api/auth/password', { current: cur || null, password: pw }); setCur(''); setPw(''); m.ok('Contraseña cambiada. Las demás sesiones se han cerrado.') } catch (e) { m.fail(e) }
    setBusy(false)
  }
  async function others() {
    if (!confirm('¿Cerrar la sesión en todos los demás dispositivos?')) return
    try { const r = await api.post('/api/auth/logout-all'); m.ok(`Sesiones cerradas: ${r.revoked}.`) } catch (e) { m.fail(e) }
  }
  async function resend() {
    const r = await fetch('/api/auth/verify', { method: 'PUT' })
    if (r.ok) m.ok('Te hemos enviado el correo de confirmación.'); else m.fail(new Error((await r.json().catch(() => ({})))?.error?.message ?? 'No se pudo enviar'))
  }
  async function logout() { await fetch('/api/auth/logout', { method: 'POST' }); window.location.href = '/login' }
  return (
    <Panel title="Seguridad">
      <div style={pad}>
        <Msg m={m.msg} />
        {!user.email_verified_at && <Note tone="warn">Tu correo está sin confirmar. <a href="#" onClick={e => { e.preventDefault(); resend() }}>Reenviar el correo</a></Note>}
        <div style={{ display: 'grid', gap: 10 }}>
          {!!user.has_password && <Field label="Contraseña actual"><Input type="password" value={cur} onChange={e => setCur(e.target.value)} /></Field>}
          <Field label={user.has_password ? 'Contraseña nueva' : 'Crear contraseña'} hint="Mínimo 8 caracteres"><Input type="password" value={pw} onChange={e => setPw(e.target.value)} /></Field>
          <div><Btn onClick={change} disabled={busy || pw.length < 8}>CAMBIAR CONTRASEÑA</Btn></div>
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
          <Btn kind="ghost" onClick={others}>CERRAR LAS DEMÁS SESIONES</Btn>
          <Btn kind="danger" onClick={logout}>CERRAR SESIÓN AQUÍ</Btn>
        </div>
      </div>
    </Panel>
  )
}

// ─── Conexiones: Gmail y WhatsApp ─────────────────────────────────────────
export function ConnectionsSection({ owner }: { owner: boolean }) {
  const [gmail, setGmail] = useState<boolean | null>(null)
  const [wa, setWa] = useState<{ available: boolean; state: string } | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const m = useMsg()
  const load = () => {
    api.get('/api/messaging/email/status').then(d => setGmail(d.configured)).catch(() => setGmail(false))
    api.get('/api/messaging/whatsapp').then(setWa).catch(() => setWa(null))
  }
  useEffect(() => {
    load()
    const g = new URLSearchParams(window.location.search).get('gmail')
    if (g === 'ok') m.ok('Gmail conectado: los pedidos por correo saldrán desde tu cuenta.')
    if (g === 'error') m.fail(new Error('No se pudo conectar Gmail. Inténtalo de nuevo.'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Mientras se ve el QR, se comprueba cada 4 s si ya se ha vinculado.
  useEffect(() => {
    if (!qr) return
    const t = setInterval(async () => { const s = await api.get('/api/messaging/whatsapp').catch(() => null); if (s?.state === 'open') { setQr(null); setWa(s); m.ok('WhatsApp conectado.') } }, 4000)
    return () => clearInterval(t)
  }, [qr]) // eslint-disable-line react-hooks/exhaustive-deps
  async function gmailOff() { if (!confirm('¿Desconectar Gmail? Los pedidos saldrán desde el correo de Marginbite.')) return; try { await api.del('/api/messaging/email/status'); load() } catch (e) { m.fail(e) } }
  async function waOn() { try { const r = await api.post('/api/messaging/whatsapp'); if (r.state === 'open') { m.ok('WhatsApp ya está conectado.'); load() } else setQr(r.qr) } catch (e) { m.fail(e) } }
  async function waOff() { if (!confirm('¿Desconectar WhatsApp?')) return; try { await api.del('/api/messaging/whatsapp'); setQr(null); load() } catch (e) { m.fail(e) } }
  const waOn_ = wa?.state === 'open'
  return (
    <Panel title="Conexiones para enviar pedidos">
      <div style={pad}>
        <Msg m={m.msg} />
        <p style={small}><b>Correo.</b> Con Gmail conectado, los pedidos salen desde tu cuenta. Sin conectar, salen desde Marginbite y las respuestas te llegan a tu correo.</p>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 18 }}>
          <span style={{ fontFamily: ff.mono, fontSize: 11, color: gmail ? tk.appleDeep : tk.iron60 }}>{gmail == null ? '…' : gmail ? '● Gmail conectado' : '○ Gmail sin conectar'}</span>
          {owner && <Btn kind="ghost" small href="/api/messaging/email/auth">{gmail ? 'VOLVER A CONECTAR' : 'CONECTAR GMAIL'}</Btn>}
          {owner && gmail && <Btn kind="danger" small onClick={gmailOff}>DESCONECTAR</Btn>}
        </div>
        <p style={small}><b>WhatsApp.</b> Vincula el móvil del restaurante escaneando un código, como en WhatsApp Web. Sin conectar, se abre WhatsApp con el mensaje listo para que lo envíes tú.</p>
        {wa && !wa.available ? <span style={{ fontFamily: ff.mono, fontSize: 11, color: tk.iron60 }}>No disponible en este servidor.</span> : (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <span style={{ fontFamily: ff.mono, fontSize: 11, color: waOn_ ? tk.appleDeep : tk.iron60 }}>{wa == null ? '…' : waOn_ ? '● WhatsApp conectado' : '○ WhatsApp sin conectar'}</span>
            {owner && !waOn_ && <Btn kind="ghost" small onClick={waOn}>CONECTAR WHATSAPP</Btn>}
            {owner && wa && wa.state !== 'none' && <Btn kind="danger" small onClick={waOff}>DESCONECTAR</Btn>}
          </div>
        )}
        {qr && <div style={{ marginTop: 14 }}><p style={small}>Abre WhatsApp en el móvil, Dispositivos vinculados, Vincular un dispositivo, y escanea:</p><img src={qr.startsWith('data:') ? qr : `data:image/png;base64,${qr}`} alt="Código QR de WhatsApp" width={220} height={220} /></div>}
      </div>
    </Panel>
  )
}

// ─── Informe diario ───────────────────────────────────────────────────────
export function ReportSection({ owner }: { owner: boolean }) {
  const [org, setOrg] = useState<any>(null), [list, setList] = useState<any[]>([]), [email, setEmail] = useState('')
  const m = useMsg()
  const load = () => { api.get('/api/organization').then(setOrg).catch(() => {}); api.get('/api/reports/recipients').then(d => setList(d.data ?? d)).catch(() => {}) }
  useEffect(load, [])
  async function add() { try { await api.post('/api/reports/recipients', { email: email.trim() }); setEmail(''); load() } catch (e) { m.fail(e) } }
  async function remove(id: number) { try { await api.del(`/api/reports/recipients/${id}`); load() } catch (e) { m.fail(e) } }
  async function hour(h: string) { try { setOrg(await api.patch('/api/organization', { reportHour: Number(h) })); m.ok('Hora guardada') } catch (e) { m.fail(e) } }
  return (
    <Panel title="Informe diario por correo">
      <div style={pad}>
        <Msg m={m.msg} />
        <p style={small}>Cada mañana, un resumen con ventas, food cost, personal, merma, avisos y prioridades del día.</p>
        {org && <Field label="Hora de envío (hora de Madrid)"><Select value={org.report_hour} disabled={!owner} onChange={e => hour(e.target.value)}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</Select></Field>}
        <div style={{ marginTop: 14 }}>
          {list.length === 0 ? <Empty>Nadie lo recibe todavía.</Empty> : list.map(r => (
            <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontFamily: ff.mono, fontSize: 12, padding: '6px 0', borderBottom: `1px solid ${tk.iron40}` }}>
              <span>{r.email}</span>{owner && <Btn small kind="danger" onClick={() => remove(r.id)}>×</Btn>}
            </div>
          ))}
        </div>
        {owner && <div style={{ display: 'flex', gap: 8, marginTop: 12 }}><Input type="email" placeholder="correo@restaurante.com" value={email} onChange={e => setEmail(e.target.value)} /><Btn onClick={add} disabled={!email.includes('@')}>AÑADIR</Btn></div>}
      </div>
    </Panel>
  )
}

// ─── Avisos ───────────────────────────────────────────────────────────────
const ALERTS: { id: string; label: string; urgent?: boolean }[] = [
  { id: 'facturas_vencidas', label: 'Facturas vencidas', urgent: true },
  { id: 'facturas_proximas', label: 'Facturas que vencen pronto' },
  { id: 'facturas_revisar', label: 'Facturas por revisar' },
  { id: 'albaranes_revision', label: 'Albaranes por revisar' },
  { id: 'pedidos_envio', label: 'Pedidos sin enviar' },
  { id: 'pedidos_pendientes', label: 'Pedidos pendientes de recibir' },
  { id: 'precios_subida', label: 'Subidas de precio' },
  { id: 'precio_diferencial', label: 'Precio distinto al habitual' },
  { id: 'food_cost_critico', label: 'Food cost crítico', urgent: true },
  { id: 'merma_elevada', label: 'Merma elevada' },
  { id: 'ingredientes_sin_coste', label: 'Ingredientes sin coste' },
  { id: 'ingredientes_sin_proveedor', label: 'Ingredientes sin proveedor' },
  { id: 'reposicion', label: 'Reposición' },
  { id: 'respuesta_proveedor', label: 'Respuesta de un proveedor' },
]

export function AlertsSection() {
  const [prefs, setPrefs] = useState<Record<string, { inApp: boolean; push: boolean; email: boolean }>>({})
  const m = useMsg()
  useEffect(() => {
    api.get('/api/notifications/prefs').then(d => {
      const p: typeof prefs = {}
      for (const a of ALERTS) p[a.id] = { inApp: true, push: !!a.urgent, email: false }
      for (const r of d.data) p[r.alert_type] = { inApp: !!r.in_app, push: !!r.push, email: !!r.email }
      setPrefs(p)
    }).catch(() => {})
  }, [])
  const toggle = (id: string, k: 'inApp' | 'push' | 'email') => setPrefs(p => ({ ...p, [id]: { ...p[id], [k]: !p[id][k] } }))
  async function save() {
    try { await fetch('/api/notifications/prefs', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefs: Object.entries(prefs).map(([alertType, v]) => ({ alertType, ...v })) }) }); m.ok('Preferencias guardadas') } catch (e) { m.fail(e) }
  }
  if (!Object.keys(prefs).length) return null
  return (
    <Panel title="Qué avisos te llegan y por dónde">
      <div style={pad}>
        <Msg m={m.msg} />
        <Table head={['Aviso', 'En la app', 'Móvil (push)', 'Correo']} right={[1, 2, 3]}>
          {ALERTS.map(a => (
            <Tr key={a.id}>
              <Td>{a.label}</Td>
              {(['inApp', 'push', 'email'] as const).map(k => <Td key={k} right><input type="checkbox" checked={prefs[a.id]?.[k] ?? false} onChange={() => toggle(a.id, k)} aria-label={`${a.label}: ${k}`} /></Td>)}
            </Tr>
          ))}
        </Table>
        <div style={{ marginTop: 12 }}><Btn onClick={save}>GUARDAR AVISOS</Btn></div>
      </div>
    </Panel>
  )
}

// ─── Mensajes enviados ────────────────────────────────────────────────────
export function OutboxSection() {
  const [rows, setRows] = useState<any[] | null>(null)
  useEffect(() => { api.get('/api/messages').then(d => setRows(d.data)).catch(() => setRows([])) }, [])
  if (!rows) return null
  return (
    <Panel title="Mensajes enviados">
      <div style={pad}>
        {rows.length === 0 ? <Empty>Todavía no ha salido ningún mensaje.</Empty> : (
          <Table head={['Fecha', 'Canal', 'Para', 'Asunto', 'Estado']}>
            {rows.slice(0, 50).map(r => (
              <Tr key={r.id}>
                <Td>{new Date(r.created_at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}</Td>
                <Td>{r.channel === 'email' ? 'Correo' : r.channel === 'whatsapp' ? 'WhatsApp' : 'Push'}</Td>
                <Td>{r.recipient}</Td>
                <Td>{r.subject ?? ''}</Td>
                <Td><Badge tone={r.status === 'sent' ? 'ok' : r.status === 'failed' ? 'crit' : 'warn'}>{r.status === 'sent' ? 'Enviado' : r.status === 'failed' ? 'Falló' : `Reintentando (${r.attempts})`}</Badge>{r.status !== 'sent' && r.last_error ? <div style={{ fontSize: 10, color: tk.terra }}>{r.last_error}</div> : null}</Td>
              </Tr>
            ))}
          </Table>
        )}
      </div>
    </Panel>
  )
}

// ─── Datos de la cuenta: exportar y baja ──────────────────────────────────
export function AccountDataSection({ user, onChange }: { user: any; onChange: () => void }) {
  const m = useMsg()
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('baja')
    if (!t) return
    fetch('/api/account/delete', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t }) })
      .then(async r => { const d = await r.json().catch(() => ({})); if (r.ok) { m.ok(`Baja confirmada. La cuenta se borrará el ${new Date(d.purgeAfter).toLocaleDateString('es-ES')}.`); onChange() } else m.fail(new Error(d?.error?.message ?? 'No se pudo confirmar')) })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  async function request() {
    if (!confirm('Vas a pedir borrar la cuenta y todos sus datos. Te llegará un correo para confirmarlo. ¿Seguir?')) return
    try { await api.post('/api/account/delete'); m.ok('Te hemos enviado un correo para confirmar la baja.') } catch (e) { m.fail(e) }
  }
  async function cancel() { try { await api.del('/api/account/delete'); m.ok('Baja cancelada. La cuenta sigue como siempre.'); onChange() } catch (e) { m.fail(e) } }
  return (
    <Panel title="Tus datos">
      <div style={pad}>
        <Msg m={m.msg} />
        {user.delete_requested_at && <Note tone="crit">Baja programada: la cuenta está en solo lectura y se borrará 7 días después del {new Date(user.delete_requested_at).toLocaleDateString('es-ES')}. <a href="#" onClick={e => { e.preventDefault(); cancel() }}>Cancelar la baja</a></Note>}
        <p style={small}>Descarga todos los datos de la cuenta en un ZIP con una hoja por tabla (se abre con Excel).</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <Btn kind="ghost" href="/api/account/export">DESCARGAR MIS DATOS</Btn>
          {!user.delete_requested_at && <Btn kind="danger" onClick={request}>BORRAR LA CUENTA</Btn>}
        </div>
      </div>
    </Panel>
  )
}
