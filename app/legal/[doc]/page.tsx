import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { legalDoc } from '@/lib/legal'

export const dynamic = 'force-dynamic'

export function generateMetadata({ params }: { params: { doc: string } }): Metadata {
  const d = legalDoc(params.doc)
  return { title: d ? `${d.title} · Marginbite` : 'Marginbite' }
}

const mono = 'DM Mono, monospace'

export default function LegalPage({ params }: { params: { doc: string } }) {
  const d = legalDoc(params.doc)
  if (!d) notFound()
  return (
    <div style={{ minHeight: '100vh', background: '#f1ece2', padding: '40px 20px' }}>
      <article style={{ maxWidth: 760, margin: '0 auto', background: '#fff', border: '1.5px solid #e3dccf', borderRadius: 14, padding: 'clamp(22px, 5vw, 44px)', color: '#3d3834' }}>
        <a href="/"><img src="/logos/COMPLETE_BICOLOR_POSITIVE.svg" alt="Marginbite" width={140} height={36} /></a>
        <h1 style={{ fontFamily: 'Chillax, sans-serif', fontWeight: 600, fontSize: 30, margin: '26px 0 6px' }}>{d.title}</h1>
        <p style={{ fontFamily: mono, fontSize: 12, opacity: 0.6, margin: '0 0 26px' }}>Última actualización: {d.updated}</p>
        {d.sections.map(s => (
          <section key={s.h} style={{ marginBottom: 22 }}>
            <h2 style={{ fontFamily: 'Chillax, sans-serif', fontWeight: 600, fontSize: 19, margin: '0 0 8px' }}>{s.h}</h2>
            {s.p.map((t, i) => <p key={i} style={{ fontFamily: mono, fontSize: 13.5, lineHeight: 1.7, margin: '0 0 8px' }}>{t}</p>)}
          </section>
        ))}
        <nav style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 30, paddingTop: 18, borderTop: '1px solid #e3dccf', fontFamily: mono, fontSize: 12 }}>
          <a href="/legal/privacidad" style={{ color: '#0a8f47' }}>Privacidad</a>
          <a href="/legal/terminos" style={{ color: '#0a8f47' }}>Términos</a>
          <a href="/legal/cookies" style={{ color: '#0a8f47' }}>Cookies</a>
          <a href="/login" style={{ color: '#3d3834', opacity: 0.6, marginLeft: 'auto' }}>Entrar</a>
        </nav>
      </article>
    </div>
  )
}
