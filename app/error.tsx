'use client'
import { useEffect } from 'react'

const mono = 'DM Mono, monospace'

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error) }, [error])
  return (
    <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <div style={{ maxWidth: 420, background: '#fff', border: '1.5px solid #e3dccf', borderRadius: 14, padding: 30, color: '#3d3834' }}>
        <h1 style={{ fontFamily: 'Chillax, sans-serif', fontWeight: 600, fontSize: 22, margin: '0 0 10px' }}>Algo ha fallado</h1>
        <p style={{ fontFamily: mono, fontSize: 13, lineHeight: 1.6, margin: '0 0 18px' }}>
          No se ha perdido nada. Prueba otra vez y, si sigue pasando, avísanos{error.digest ? ` con este código: ${error.digest}` : ''}.
        </p>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={reset} style={{ fontFamily: mono, fontSize: 13, fontWeight: 700, border: 'none', borderRadius: 10, padding: '11px 18px', background: '#19f973', color: '#13361f', cursor: 'pointer' }}>Reintentar</button>
          <a href="/dashboard" style={{ fontFamily: mono, fontSize: 13, padding: '11px 4px', color: '#3d3834' }}>Ir al panel</a>
        </div>
      </div>
    </div>
  )
}
