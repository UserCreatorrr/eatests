'use client'
import { useState } from 'react'
import AuthShell, { AuthMsg, authButton, authInput } from '@/components/AuthShell'

export default function RecuperarPage() {
  const [email, setEmail] = useState(''), [msg, setMsg] = useState(''), [err, setErr] = useState(false), [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg('')
    const r = await fetch('/api/auth/forgot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })
    const d = await r.json().catch(() => ({}))
    if (r.ok) { setErr(false); setMsg('Si ese correo tiene cuenta, te acabamos de enviar un enlace para cambiar la contraseña. Mira también en spam.') }
    else { setErr(true); setMsg(d?.error?.message ?? 'No se pudo enviar') }
    setBusy(false)
  }
  return (
    <AuthShell title="Recuperar contraseña">
      <AuthMsg text={msg} error={err} />
      <form onSubmit={submit} style={{ display: 'grid', gap: 11 }}>
        <input type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="tu@email.com" style={authInput} />
        <button type="submit" disabled={busy} style={{ ...authButton, opacity: busy ? 0.6 : 1 }}>{busy ? 'Enviando…' : 'Enviarme el enlace'}</button>
      </form>
    </AuthShell>
  )
}
