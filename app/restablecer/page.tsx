'use client'
import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import AuthShell, { AuthMsg, authButton, authInput } from '@/components/AuthShell'

function Form() {
  const token = useSearchParams().get('token') ?? ''
  const [pw, setPw] = useState(''), [pw2, setPw2] = useState(''), [msg, setMsg] = useState(''), [err, setErr] = useState(false), [done, setDone] = useState(false), [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (pw !== pw2) { setErr(true); setMsg('Las dos contraseñas no coinciden'); return }
    setBusy(true)
    const r = await fetch('/api/auth/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password: pw }) })
    const d = await r.json().catch(() => ({}))
    if (r.ok) { setDone(true); setErr(false); setMsg('Contraseña cambiada. Ya puedes entrar con ella.') } else { setErr(true); setMsg(d?.error?.message ?? 'No se pudo cambiar') }
    setBusy(false)
  }
  if (!token) return <AuthMsg text="Falta el enlace. Pide uno nuevo desde «Recuperar contraseña»." error />
  return (
    <>
      <AuthMsg text={msg} error={err} />
      {done ? <a href="/login" style={{ ...authButton, display: 'block', textAlign: 'center', textDecoration: 'none' }}>Entrar</a> : (
        <form onSubmit={submit} style={{ display: 'grid', gap: 11 }}>
          <input type="password" required minLength={8} value={pw} onChange={e => setPw(e.target.value)} placeholder="Contraseña nueva (mínimo 8)" style={authInput} />
          <input type="password" required minLength={8} value={pw2} onChange={e => setPw2(e.target.value)} placeholder="Repítela" style={authInput} />
          <button type="submit" disabled={busy} style={{ ...authButton, opacity: busy ? 0.6 : 1 }}>Guardar contraseña</button>
        </form>
      )}
    </>
  )
}

export default function RestablecerPage() {
  return <AuthShell title="Contraseña nueva"><Suspense><Form /></Suspense></AuthShell>
}
