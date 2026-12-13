// PDF del pedido a proveedor, generado en el servidor. Helvetica estándar
// (WinAnsi): cubre tildes, eñes y el símbolo del euro sin incrustar fuentes.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

export interface OrderPdfInput {
  orgName: string
  number: string
  orderDate: string
  expectedDate: string | null
  supplierName: string
  notes: string | null
  lines: { description: string; qty: number; unit: string }[]
}

const fmtDate = (d: string | null) => (d ? d.split('-').reverse().join('/') : '')
// WinAnsi no tiene todos los caracteres: lo que no cabe se sustituye.
const safe = (s: string) => s.replace(/[^\x20-\x7E -ÿ€]/g, '?')

export async function orderPdf(o: OrderPdfInput): Promise<Buffer> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(`Pedido ${o.number}`)
  pdf.setProducer('Marginbite')
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const W = 595, H = 842, M = 48
  let page = pdf.addPage([W, H])
  let y = H - M

  const text = (s: string, x: number, size = 10, f = font, color = rgb(0.1, 0.1, 0.1)) => page.drawText(safe(s), { x, y, size, font: f, color })
  const header = () => {
    page.drawRectangle({ x: 0, y: H - 90, width: W, height: 90, color: rgb(0.07, 0.07, 0.07) })
    y = H - 42
    text(`Pedido ${o.number}`, M, 18, bold, rgb(1, 1, 1))
    y = H - 64
    text(o.orgName, M, 10, font, rgb(0.8, 0.8, 0.8))
    y = H - 120
  }
  header()
  text('Proveedor', M, 9, font, rgb(0.5, 0.5, 0.5)); text('Fecha', 330, 9, font, rgb(0.5, 0.5, 0.5)); text('Entrega prevista', 440, 9, font, rgb(0.5, 0.5, 0.5))
  y -= 14
  text(o.supplierName, M, 11, bold); text(fmtDate(o.orderDate), 330, 11); text(fmtDate(o.expectedDate) || 'A convenir', 440, 11)
  y -= 34

  const row = (desc: string, qty: string, isHead = false) => {
    if (y < M + 40) { page = pdf.addPage([W, H]); y = H - M }
    if (isHead) page.drawRectangle({ x: M - 6, y: y - 6, width: W - 2 * M + 12, height: 22, color: rgb(0.95, 0.95, 0.95) })
    const f = isHead ? bold : font
    // Descripción larga: se corta en varias líneas.
    const words = desc.split(/\s+/); const lines: string[] = []; let cur = ''
    for (const w of words) { const t = cur ? `${cur} ${w}` : w; if (f.widthOfTextAtSize(safe(t), 10) > 380) { lines.push(cur); cur = w } else cur = t }
    lines.push(cur)
    text(lines[0], M, 10, f)
    page.drawText(safe(qty), { x: W - M - f.widthOfTextAtSize(safe(qty), 10), y, size: 10, font: isHead ? bold : bold, color: rgb(0.1, 0.1, 0.1) })
    for (const l of lines.slice(1)) { y -= 13; text(l, M, 10, f) }
    y -= isHead ? 24 : 18
    if (!isHead) page.drawLine({ start: { x: M - 6, y: y + 10 }, end: { x: W - M + 6, y: y + 10 }, thickness: 0.5, color: rgb(0.9, 0.9, 0.9) })
  }
  row('Artículo', 'Cantidad', true)
  for (const l of o.lines) row(l.description, `${Number(l.qty.toFixed(3))} ${l.unit}`)

  if (o.notes) {
    y -= 10
    text('Notas', M, 9, font, rgb(0.5, 0.5, 0.5)); y -= 14
    for (const l of o.notes.split('\n').slice(0, 12)) { text(l.slice(0, 110), M, 10); y -= 13 }
  }
  for (const p of pdf.getPages()) p.drawText('Generado con Marginbite', { x: M, y: 24, size: 8, font, color: rgb(0.6, 0.6, 0.6) })
  return Buffer.from(await pdf.save())
}
