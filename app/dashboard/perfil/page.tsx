'use client'
export const dynamic = 'force-dynamic'

import { useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '@/lib/api'
import { tk, ff } from '@/lib/design'
import { Btn, Field, Input, Page, Panel } from '@/components/ui'
import { AccountDataSection, AlertsSection, ConnectionsSection, OutboxSection, ReportSection, SecuritySection } from '@/components/perfil/Sections'

export default function PerfilPage() {
  const [user, setUser] = useState<any>(null)
  const [name, setName] = useState(''), [orgName, setOrgName] = useState(''), [msg, setMsg] = useState(''), [saving, setSaving] = useState(false)
  const avatarRef = useRef<HTMLInputElement>(null)

  const [orgs, setOrgs] = useState<any[]>([])
  const loadMe = () => api.get('/api/auth/me').then(d => { setUser(d.user); setOrgs(d.orgs ?? []); setName(d.user.name || ''); setOrgName(d.user.org_name || '') }).catch(() => {})
  useEffect(() => { loadMe() }, [])
  async function switchOrg(id: string) { await api.post('/api/auth/switch-org', { orgId: Number(id) }); window.location.href = '/dashboard' }

  async function save() {
    setSaving(true); setMsg('')
    try { const d = await api.patch('/api/auth/me', { name: name.trim(), orgName: orgName.trim() || undefined }); setUser(d.user); setMsg('Guardado') } catch (e) { setMsg(errorMessage(e)) }
    setSaving(false)
  }
  async function onAvatar(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!f) return
    if (f.size > 400_000) { setMsg('La imagen debe pesar menos de 400 KB'); return }
    const r = new FileReader()
    r.onload = async () => { try { const d = await api.patch('/api/auth/me', { avatar: r.result as string }); setUser(d.user) } catch (x) { setMsg(errorMessage(x)) } }
    r.readAsDataURL(f)
  }

  if (!user) return <div style={{ padding: 36, fontFamily: ff.mono, fontSize: 12, color: tk.iron60 }}>Cargando…</div>

  return (
    <Page eyebrow="Cuenta" title="Mi perfil" subtitle={`${user.email} · ${user.role === 'owner' ? 'propietario' : user.role} de ${user.org_name}`}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 16, alignItems: 'start' }}>
        <Panel title="Datos">
          <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
              <button onClick={() => avatarRef.current?.click()} title="Cambiar foto" style={{ width: 64, height: 64, background: tk.apple, border: `1.5px solid ${tk.iron}`, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', padding: 0 }}>
                {user.avatar ? <img src={user.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ fontFamily: ff.display, fontWeight: 700, fontSize: 24, color: tk.iron }}>{(user.name || user.email)[0].toUpperCase()}</span>}
              </button>
              <input ref={avatarRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onAvatar} />
              <div style={{ fontFamily: ff.mono, fontSize: 11, color: tk.iron60 }}>Haz clic en la foto para cambiarla (máx. 400 KB).</div>
            </div>
            <Field label="Nombre"><Input value={name} onChange={e => setName(e.target.value)} /></Field>
            {user.role === 'owner' && <Field label="Nombre del restaurante / organización"><Input value={orgName} onChange={e => setOrgName(e.target.value)} /></Field>}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Btn onClick={save} disabled={saving || !name.trim()}>GUARDAR</Btn>{msg && <span style={{ fontFamily: ff.mono, fontSize: 11, color: msg === 'Guardado' ? tk.appleDeep : tk.terra }}>{msg}</span>}</div>
          </div>
        </Panel>
        <div>
          <SecuritySection user={user} />
          <Panel title="Equipo">
            <div style={{ padding: 20, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <Btn kind="ghost" href="/dashboard/perfil/equipo">GESTIONAR EQUIPO</Btn>
              {orgs.length > 1 && <select value={user.org_id} onChange={e => switchOrg(e.target.value)} style={{ fontFamily: ff.mono, fontSize: 12, padding: 8 }} aria-label="Cambiar de cuenta">{orgs.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select>}
            </div>
          </Panel>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 16, alignItems: 'start', marginTop: 16 }}>
        <ConnectionsSection owner={user.role === 'owner'} />
        <ReportSection owner={user.role === 'owner'} />
        <AlertsSection />
        {user.role !== 'staff' && <OutboxSection />}
        {user.role === 'owner' && <AccountDataSection user={user} onChange={loadMe} />}
      </div>
    </Page>
  )
}
