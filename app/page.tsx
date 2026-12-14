import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

// Quien ya tiene sesión va directo al panel. El resto ve la portada.
const mono = 'DM Mono, monospace'
const head = 'Chillax, sans-serif'

const FEATURES = [
  ['Albaranes en un minuto', 'Haz una foto al albarán o a la factura. Marginbite lee proveedor, productos y precios, y avisa si algo ha subido.'],
  ['Escandallos siempre al día', 'Cada receta recalcula su coste con el último precio. Ves el food cost por ración sin tocar un Excel.'],
  ['Pedidos a proveedores', 'Prepara el pedido y envíalo por correo o WhatsApp con su PDF, desde tu propia cuenta.'],
  ['Mermas, inventario y equipo', 'Registra mermas y recuentos de pie en cocina, desde el móvil. Turnos y horas del equipo en el mismo sitio.'],
  ['Informe diario', 'Cada mañana, un resumen con compras, desvíos de precio y avisos, en tu correo a la hora que elijas.'],
  ['Trae tus datos', 'Importa proveedores, ingredientes, recetas y ventas desde Excel, CSV, PDF o tu plataforma anterior. Y se puede deshacer.'],
]

export default function Home() {
  if (cookies().get('mb_session')) redirect('/dashboard')
  return (
    <div style={{ minHeight: '100vh', background: '#f1ece2', color: '#3d3834' }}>
      <header style={{ maxWidth: 1080, margin: '0 auto', padding: '22px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <img src="/logos/COMPLETE_BICOLOR_POSITIVE.svg" alt="Marginbite" width={150} height={38} />
        <a href="/login" style={{ fontFamily: mono, fontSize: 13, fontWeight: 600, color: '#13361f', background: '#19f973', padding: '10px 18px', borderRadius: 10, textDecoration: 'none' }}>Entrar</a>
      </header>

      <main style={{ maxWidth: 1080, margin: '0 auto', padding: '40px 20px 60px' }}>
        <section style={{ maxWidth: 720 }}>
          <h1 style={{ fontFamily: head, fontWeight: 600, fontSize: 'clamp(34px, 6vw, 58px)', lineHeight: 1.05, margin: '0 0 18px' }}>
            Sabe lo que te cuesta cada plato. Cada día.
          </h1>
          <p style={{ fontFamily: mono, fontSize: 15, lineHeight: 1.7, margin: '0 0 28px', opacity: 0.8 }}>
            Marginbite es la herramienta de gestión para cocinas profesionales: compras, escandallos, inventario y márgenes en un solo sitio, sin hojas de cálculo.
          </p>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <a href="/login" style={{ fontFamily: mono, fontSize: 14, fontWeight: 700, color: '#13361f', background: '#19f973', padding: '14px 22px', borderRadius: 10, textDecoration: 'none' }}>Empezar</a>
            <a href="#funciones" style={{ fontFamily: mono, fontSize: 14, color: '#3d3834', border: '1.5px solid #3d3834', padding: '12.5px 22px', borderRadius: 10, textDecoration: 'none' }}>Qué hace</a>
          </div>
        </section>

        <section id="funciones" style={{ marginTop: 70, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
          {FEATURES.map(([t, d]) => (
            <div key={t} style={{ background: '#fff', border: '1.5px solid #e3dccf', borderRadius: 14, padding: 24 }}>
              <h2 style={{ fontFamily: head, fontWeight: 600, fontSize: 20, margin: '0 0 10px' }}>{t}</h2>
              <p style={{ fontFamily: mono, fontSize: 13, lineHeight: 1.65, margin: 0, opacity: 0.8 }}>{d}</p>
            </div>
          ))}
        </section>
      </main>

      <footer style={{ maxWidth: 1080, margin: '0 auto', padding: '20px', borderTop: '1px solid #e3dccf', display: 'flex', gap: 18, flexWrap: 'wrap', fontFamily: mono, fontSize: 12 }}>
        <span style={{ opacity: 0.6 }}>© {new Date().getFullYear()} Marginbite</span>
        <a href="/legal/privacidad" style={{ color: 'inherit', opacity: 0.7 }}>Privacidad</a>
        <a href="/legal/terminos" style={{ color: 'inherit', opacity: 0.7 }}>Términos</a>
        <a href="/legal/cookies" style={{ color: 'inherit', opacity: 0.7 }}>Cookies</a>
      </footer>
    </div>
  )
}
