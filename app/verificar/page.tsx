'use client'
import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import AuthShell, { AuthMsg, authButton } from '@/components/AuthShell'

function Verify() {
  const token = useSearchParams().get('token') ?? ''
  const [state, setState] = useState<'wait' | 'ok' | 'error'>('wait'), [msg, setMsg] = useState('')
  useEffect(() => {
    if (!token) { setState('error'); setMsg('Falta el enlace'); return }
    fetch('/api/auth/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      .then(async r => { const d = await r.json().catch(() => ({})); if (r.ok) setState('ok'); else { setState('error'); setMsg(d?.error?.message ?? 'No se pudo verificar') } })
  }, [token])
  if (state === 'wait') return <AuthMsg text="Comprobando…" />
  if (state === 'error') return <AuthMsg text={msg} error />
  return <><AuthMsg text="Correo confirmado. Gracias." /><a href="/dashboard" style={{ ...authButton, display: 'block', textAlign: 'center', textDecoration: 'none' }}>Ir a Marginbite</a></>
}

export default function VerificarPage() {
  return <AuthShell title="Confirmar correo"><Suspense><Verify /></Suspense></AuthShell>
}
