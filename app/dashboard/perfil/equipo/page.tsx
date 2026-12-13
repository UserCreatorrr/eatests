'use client'
export const dynamic = 'force-dynamic'

import { useEffect, useState } from 'react'
import { api, errorMessage } from '@/lib/api'
import { tk, ff } from '@/lib/design'
import { Btn, Empty, Field, Input, Loading, Note, Page, Panel, Select, Table, Td, Tr } from '@/components/ui'

const ROLES: Record<string, string> = { owner: 'Propietario', manager: 'Encargado', staff: 'Equipo de cocina' }
const ROLE_HELP = 'Equipo de cocina: registra albaranes, merma y recuentos. Encargado: además edita el catálogo, valida y hace pedidos. Propietario: además borra, gestiona el equipo y las conexiones.'

export default function EquipoPage() {
  const [me, setMe] = useState<any>(null), [data, setData] = useState<any>(null)
  const [email, setEmail] = useState(''), [role, setRole] = useState('staff'), [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ t: string; tone: 'ok' | 'crit' } | null>(null)
  const load = () => { api.get('/api/team').then(setData).catch(e => setMsg({ t: errorMessage(e), tone: 'crit' })) }
  useEffect(() => { api.get('/api/auth/me').then(d => setMe(d.user)); load() }, [])
  const run = async (fn: () => Promise<unknown>, ok?: string) => { setBusy(true); try { await fn(); if (ok) setMsg({ t: ok, tone: 'ok' }); load() } catch (e) { setMsg({ t: errorMessage(e), tone: 'crit' }) } setBusy(false) }

  async function invite() {
    await run(async () => {
      const r = await api.post('/api/team/invite', { email: email.trim(), role })
      setEmail('')
      setMsg(r.sent ? { t: `Invitación enviada a ${email.trim()}.`, tone: 'ok' } : { t: `No se pudo enviar el correo. Pásale este enlace: ${r.link}`, tone: 'crit' })
    })
  }
  if (!data || !me) return <Loading />
  const owner = me.role === 'owner', canInvite = me.role !== 'staff'
  return (
    <Page back={{ href: '/dashboard/perfil', label: 'Perfil' }} eyebrow="Cuenta" title="Equipo" subtitle={me.org_name}>
      {msg && <Note tone={msg.tone}>{msg.t}</Note>}
      <Panel title={`Personas · ${data.members.length}`}>
        <Table head={['Nombre', 'Correo', 'Rol', 'Última entrada', '']}>
          {data.members.map((m: any) => (
            <Tr key={m.id}>
              <Td>{m.name ?? ''}</Td>
              <Td>{m.email}</Td>
              <Td>{owner && m.id !== me.id ? <Select value={m.role} disabled={busy} onChange={e => run(() => api.patch(`/api/team/members/${m.id}`, { role: e.target.value }), 'Rol cambiado')}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select> : ROLES[m.role]}</Td>
              <Td>{m.last_login ? new Date(m.last_login).toLocaleDateString('es-ES') : 'Nunca'}</Td>
              <Td right>{owner && m.id !== me.id && <Btn small kind="danger" disabled={busy} onClick={() => confirm(`¿Quitar a ${m.email} del equipo?`) && run(() => api.del(`/api/team/members/${m.id}`), 'Quitado del equipo')}>QUITAR</Btn>}</Td>
            </Tr>
          ))}
        </Table>
      </Panel>
      <Panel title="Invitaciones pendientes">
        {data.invitations.length === 0 ? <Empty>No hay invitaciones pendientes.</Empty> : (
          <Table head={['Correo', 'Rol', 'Caduca', '']}>
            {data.invitations.map((i: any) => (
              <Tr key={i.id}><Td>{i.email}</Td><Td>{ROLES[i.role]}</Td><Td>{new Date(i.expires_at).toLocaleDateString('es-ES')}</Td>
                <Td right>{canInvite && <Btn small kind="danger" disabled={busy} onClick={() => run(() => api.del(`/api/team/invitations/${i.id}`), 'Invitación anulada')}>ANULAR</Btn>}</Td></Tr>
            ))}
          </Table>
        )}
      </Panel>
      {canInvite && (
        <Panel title="Invitar a alguien">
          <div style={{ padding: 20 }}>
            <p style={{ fontFamily: ff.mono, fontSize: 11.5, color: tk.iron60, margin: '0 0 12px', lineHeight: 1.5 }}>{ROLE_HELP}</p>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: 8, alignItems: 'end' }}>
              <Field label="Correo"><Input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="persona@restaurante.com" /></Field>
              <Field label="Rol"><Select value={role} onChange={e => setRole(e.target.value)}>{Object.entries(ROLES).filter(([k]) => owner || k !== 'owner').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
              <Btn onClick={invite} disabled={busy || !email.includes('@')}>INVITAR</Btn>
            </div>
          </div>
        </Panel>
      )}
    </Page>
  )
}
