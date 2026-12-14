import AuthShell from '@/components/AuthShell'

export default function NotFound() {
  return (
    <AuthShell title="Esta página no existe">
      <p style={{ fontFamily: 'DM Mono, monospace', fontSize: 13, lineHeight: 1.6, color: '#3d3834' }}>
        Puede que el enlace esté mal o que la página se haya movido.
      </p>
      <p style={{ fontFamily: 'DM Mono, monospace', fontSize: 13 }}><a href="/dashboard" style={{ color: '#0a8f47' }}>Ir al panel</a></p>
    </AuthShell>
  )
}
