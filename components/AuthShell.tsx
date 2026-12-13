// Marco sencillo para las pantallas públicas de la cuenta (recuperar,
// restablecer, verificar). Mismos colores que el login.
import type { ReactNode } from 'react'

export const authInput: React.CSSProperties = {
  width: '100%', padding: '13px 16px', borderRadius: 10, border: '1.5px solid #e3dccf', fontFamily: 'DM Mono, monospace',
  fontSize: 13.5, color: '#3d3834', outline: 'none', backgroundColor: '#ffffff', boxSizing: 'border-box',
}
export const authButton: React.CSSProperties = {
  width: '100%', padding: 14, borderRadius: 10, border: 'none', cursor: 'pointer', backgroundColor: '#19f973', color: '#13361f',
  fontFamily: 'DM Mono, monospace', fontSize: 13.5, fontWeight: 700,
}

export function AuthMsg({ text, error }: { text: string; error?: boolean }) {
  if (!text) return null
  return <div style={{ backgroundColor: error ? '#fbeae2' : '#d6f9e0', border: `1px solid ${error ? '#a83e1e' : '#0fa651'}`, borderRadius: 10, padding: '11px 15px', margin: '0 0 16px', fontFamily: 'DM Mono, monospace', fontSize: 12, color: error ? '#a83e1e' : '#0a8f47' }}>{text}</div>
}

export default function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', background: '#f1ece2', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div style={{ width: '100%', maxWidth: 400, background: '#fff', border: '1.5px solid #e3dccf', borderRadius: 14, padding: 32 }}>
        <img src="/logos/COMPLETE_BICOLOR_POSITIVE.svg" alt="MarginBite" width={140} height={36} />
        <h1 style={{ fontFamily: 'Chillax, sans-serif', fontWeight: 600, fontSize: 24, color: '#3d3834', margin: '22px 0 16px' }}>{title}</h1>
        {children}
        <p style={{ marginTop: 20, fontFamily: 'DM Mono, monospace', fontSize: 11.5 }}><a href="/login" style={{ color: '#3d3834', opacity: 0.6 }}>Volver a entrar</a></p>
      </div>
    </div>
  )
}
