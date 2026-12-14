'use client'
export const dynamic = 'force-dynamic'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { api, errorMessage } from '@/lib/api'
import { tk, ff } from '@/lib/design'
import { eur } from '@/lib/format'
import { Btn, Input, Note, Page, Panel, Select, Table, Td, Tr } from '@/components/ui'

// Lector de Excel desde el propio paquete (la CSP no permite scripts de fuera).
async function loadXLSX(): Promise<any> { return await import('xlsx') }
const F: Record<string, number> = { kg: 1, g: 0.001, mg: 0.000001, l: 1, cl: 0.01, ml: 0.001, ud: 1, docena: 12 }
const lineCost = (l: any) => { const q = l.grossQty ?? l.netQty; if (q == null || l.effectiveCost == null) return null; const u = (l.unit ?? '').toLowerCase(), b = (l.ingredientUnit ?? u).toLowerCase(); if (u === 'ud' && b === 'kg') return l.unitWeightG ? q * l.unitWeightG / 1000 * l.effectiveCost : null; const f = F[u] != null && F[b] != null ? F[u] / F[b] : 1; return q * f * l.effectiveCost }
const toDataUrl = (f: File) => new Promise<string>((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ko(new Error('No se pudo leer el archivo')); r.readAsDataURL(f) })

export default function ImportarRecetasPage() {
  const [ings, setIngs] = useState<any[]>([])
  const [file, setFile] = useState('')
  const [busy, setBusy] = useState<'' | 'parse' | 'save'>('')
  const [recipes, setRecipes] = useState<any[]>([])
  const [error, setError] = useState('')
  const [result, setResult] = useState<any>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const photoRef = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<'excel' | 'ai'>('excel')
  const [photos, setPhotos] = useState<{ name: string; url: string }[]>([])
  const [text, setText] = useState('')
  const [source, setSource] = useState<'excel' | 'ai'>('excel')
  useEffect(() => { api.get('/api/ingredients').then(r => setIngs(r.data)).catch(() => {}) }, [])

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!f) return
    setError(''); setResult(null); setRecipes([]); setBusy('parse'); setFile(f.name)
    try {
      const XLSX = await loadXLSX()
      const wb = XLSX.read(new Uint8Array(await f.arrayBuffer()), { type: 'array' })
      const sheets = wb.SheetNames.map((name: string) => ({ name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '', blankrows: true }) }))
      const d = await api.post('/api/recipes/import/parse', { sheets })
      setRecipes(d.recipes); setSource('excel')
    } catch (err) { setError(errorMessage(err)) }
    setBusy('')
  }
  async function onPhotos(e: React.ChangeEvent<HTMLInputElement>) {
    const fs = Array.from(e.target.files ?? []); e.target.value = ''
    if (!fs.length) return
    setError('')
    try {
      const big = fs.find(f => f.size > 8_000_000)
      if (big) throw new Error(`«${big.name}» pesa más de 8 MB`)
      const added = await Promise.all(fs.map(async f => ({ name: f.name, url: await toDataUrl(f) })))
      setPhotos(p => [...p, ...added].slice(0, 6))
    } catch (err) { setError(errorMessage(err)) }
  }
  async function readAi() {
    setError(''); setResult(null); setRecipes([]); setBusy('parse')
    try {
      const d = await api.post('/api/recipes/import/ai', { images: photos.map(p => p.url), text })
      setRecipes(d.recipes); setSource('ai')
    } catch (err) { setError(errorMessage(err)) }
    setBusy('')
  }
  const editR = (ri: number, patch: any) => setRecipes(rs => rs.map((r, i) => i === ri ? { ...r, ...patch } : r))
  const editL = (ri: number, li: number, patch: any) => setRecipes(rs => rs.map((r, i) => i !== ri ? r : { ...r, lines: r.lines.map((l: any, j: number) => j === li ? { ...l, ...patch } : l) }))
  function setTarget(ri: number, li: number, v: string) {
    const l = recipes[ri].lines[li]
    if (v === '__create__') return editL(ri, li, { action: 'create', ingredientId: null, ingredientName: null, ingredientUnit: null, effectiveCost: l.price ?? null, match: null, unitMismatch: false, hint: null })
    if (v === '__skip__') return editL(ri, li, { action: 'skip' })
    const ing = ings.find(i => String(i.id) === v)
    editL(ri, li, { action: 'link', ingredientId: ing?.id ?? null, ingredientName: ing?.name ?? null, ingredientUnit: ing?.base_unit ?? null, effectiveCost: l.price ?? ing?.cost ?? null, match: 'manual', unitMismatch: false, hint: null, unitWeightG: l.unitWeightG ?? ing?.avg_unit_weight_g ?? null })
  }
  async function save() {
    setBusy('save'); setError('')
    try {
      const r = await api.post('/api/recipes/import/commit', { source, recipes: recipes.map(r => ({ name: r.name, code: r.code, family: r.family, portions: r.portions, gramsPerPortion: r.gramsPerPortion, salePrice: r.salePrice, description: r.description, allergens: r.allergens, conservation: r.conservation, regeneration: r.regeneration, notes: r.notes, procedure: r.procedure,
        lines: r.lines.map((l: any) => ({ action: l.action, name: l.name, unit: l.unit, grossQty: l.grossQty, netQty: l.netQty, wastePct: l.wastePct, note: l.note, supplier: l.supplier, ingredientId: l.ingredientId, effectiveCost: l.effectiveCost, unitWeightG: l.unitWeightG ?? null })) })) })
      setResult(r); setRecipes([])
    } catch (e) { setError(errorMessage(e)) }
    setBusy('')
  }
  const totalLines = recipes.reduce((s, r) => s + r.lines.filter((l: any) => l.action !== 'skip').length, 0)

  return (
    <Page back={{ href: '/dashboard/sangrado', label: 'Escandallos' }} eyebrow="Escandallos · Importar recetario" title="Sube tus recetas" subtitle="Desde un Excel (cada hoja es una receta) o desde una foto, un PDF o un texto que lee la IA. Antes de guardar revisas todo y completas los precios que falten.">
      <div style={{ display: 'flex', gap: 8 }}>
        <Btn kind={mode === 'excel' ? undefined : 'ghost'} onClick={() => setMode('excel')}>EXCEL</Btn>
        <Btn kind={mode === 'ai' ? undefined : 'ghost'} onClick={() => setMode('ai')}>FOTO O TEXTO (IA)</Btn>
      </div>
      {mode === 'ai' && <Panel><div style={{ padding: 18, display: 'grid', gap: 12 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <Btn kind="ghost" onClick={() => photoRef.current?.click()}>{photos.length ? 'AÑADIR MÁS FOTOS' : 'SUBIR FOTO O PDF'}</Btn>
          <input ref={photoRef} type="file" accept="image/*,application/pdf" capture="environment" multiple style={{ display: 'none' }} onChange={onPhotos} />
          {photos.map((p, i) => <span key={i} style={{ fontFamily: ff.mono, fontSize: 11, background: tk.iron20, borderRadius: 6, padding: '3px 8px' }}>{p.name} <button onClick={() => setPhotos(ps => ps.filter((_, j) => j !== i))} style={{ border: 'none', background: 'none', cursor: 'pointer' }} aria-label="Quitar">×</button></span>)}
        </div>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={6} placeholder={'O pega aquí la receta. Ejemplo:\nTortilla de patata (4 raciones)\n1 kg patata, 6 huevos, 200 g cebolla, 150 ml aceite de oliva, sal'} style={{ width: '100%', boxSizing: 'border-box', fontFamily: ff.mono, fontSize: 12.5, padding: 12, borderRadius: 8, border: `1px solid ${tk.iron20}`, resize: 'vertical' }} />
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <Btn onClick={readAi} disabled={busy !== '' || (!photos.length && !text.trim())}>{busy === 'parse' ? 'LEYENDO…' : 'LEER RECETA →'}</Btn>
          <span style={{ fontFamily: ff.mono, fontSize: 11, color: tk.iron60 }}>Hasta 6 fotos. Si son 2 caras de la misma ficha, súbelas juntas.</span>
        </div>
      </div></Panel>}
      {mode === 'excel' && <Panel><div style={{ padding: 18, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <Btn kind="ghost" onClick={() => fileRef.current?.click()}>{file ? 'CAMBIAR ARCHIVO' : 'SELECCIONAR EXCEL'}</Btn>
        <input ref={fileRef} type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={onFile} />
        {file && <span style={{ fontFamily: ff.mono, fontSize: 12 }}>{file}</span>}
        {busy === 'parse' && <span style={{ fontFamily: ff.mono, fontSize: 12, color: tk.appleDeep }}>Analizando…</span>}
      </div></Panel>}
      {error && <Note tone="crit">{error}</Note>}
      {result && (
        <Note tone="ok"><strong>✓ Importación completada.</strong> {result.recipes} receta(s) · {result.lines} líneas · {result.ingredientsCreated} ingrediente(s) nuevos.
          {result.details.some((d: any) => d.skipped.length) && <div style={{ marginTop: 6 }}>Líneas omitidas: {result.details.flatMap((d: any) => d.skipped.map((s: any) => `${s.name} (${s.reason})`)).join(' · ')}</div>}
          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}><Btn href="/dashboard/sangrado">VER ESCANDALLOS →</Btn>{result.ingredientsCreated > 0 && <Btn kind="ghost" href="/dashboard/ingredientes?filtro=sin_coste">COMPLETAR INGREDIENTES NUEVOS →</Btn>}</div>
        </Note>
      )}
      {recipes.map((r, ri) => (
        <Panel key={ri} title={`${source === 'ai' ? '' : 'Hoja '}«${r.sheet}» · revisión antes de guardar`}>
          <div style={{ padding: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, borderBottom: `1px solid ${tk.iron20}` }}>
            <div style={{ gridColumn: 'span 2' }}><div style={lab}>Nombre de la receta</div><Input value={r.name || ''} onChange={e => editR(ri, { name: e.target.value })} /></div>
            <div><div style={lab}>Código</div><Input value={r.code || ''} onChange={e => editR(ri, { code: e.target.value })} /></div>
            <div><div style={lab}>Familia</div><Input value={r.family || ''} onChange={e => editR(ri, { family: e.target.value })} /></div>
            <div><div style={lab}>Porciones</div><Input type="number" value={r.portions ?? ''} onChange={e => editR(ri, { portions: e.target.value === '' ? null : Number(e.target.value) })} /></div>
            <div><div style={lab}>PVP por porción (€)</div><Input type="number" step="0.01" value={r.salePrice ?? ''} onChange={e => editR(ri, { salePrice: e.target.value === '' ? null : Number(e.target.value) })} /></div>
          </div>
          {r.warnings?.length > 0 && <div style={{ background: tk.claySoft, borderBottom: `1px solid ${tk.iron20}`, padding: '10px 16px', fontFamily: ff.mono, fontSize: 11, color: tk.clay }}>{r.warnings.map((a: string, i: number) => <div key={i}>· {a}</div>)}</div>}
          <div style={{ padding: '10px 16px', display: 'flex', gap: 16, flexWrap: 'wrap', fontFamily: ff.mono, fontSize: 11, color: tk.iron60, borderBottom: `1px solid ${tk.iron20}` }}>
            <span>{r.summary.lines} ingredientes</span><span style={{ color: tk.appleDeep }}>{r.summary.toLink} ya en el catálogo</span><span style={{ color: tk.clay }}>{r.summary.toCreate} se crearán</span>
            {r.summary.partial > 0 && <span style={{ color: tk.clay }}>{r.summary.partial} por coincidencia aproximada</span>}{r.summary.unitMismatch > 0 && <span style={{ color: tk.terra }}>{r.summary.unitMismatch} con unidades incompatibles</span>}{r.procedure?.length > 0 && <span>{r.procedure.length} pasos</span>}
          </div>
          <Table head={[source === 'ai' ? 'Ingrediente leído' : 'Ingrediente (Excel)', 'Cant.', 'Ud.', 'Merma', 'Destino en el catálogo', '€/ud', 'Coste línea']} right={[1, 3, 5, 6]}>
            {r.lines.map((l: any, li: number) => {
              const c = lineCost(l)
              return (
                <Tr key={li}>
                  <Td style={{ opacity: l.action === 'skip' ? 0.4 : 1 }}>{l.name}{l.note && <div style={{ color: tk.iron40, fontSize: 10 }}>{l.note}</div>}</Td>
                  <Td right>{source === 'ai'
                    ? <Input type="number" step="0.001" placeholder="-" value={l.netQty ?? ''} onChange={e => editL(ri, li, { netQty: e.target.value === '' ? null : Number(e.target.value), grossQty: null })} style={{ width: 70, textAlign: 'right', padding: '4px 6px' }} />
                    : (l.grossQty ?? l.netQty ?? '-')}</Td>
                  <Td style={{ color: l.unitRecognized ? tk.iron : tk.terra }}>{l.unit || '-'}
                    {l.unit === 'ud' && l.action !== 'skip' && (l.ingredientUnit === 'kg' || l.unitWeightG) && <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 3 }}><Input type="number" step="1" placeholder="g" value={l.unitWeightG ?? ''} onChange={e => editL(ri, li, { unitWeightG: e.target.value === '' ? null : Number(e.target.value), unitMismatch: false, hint: null })} style={{ width: 54, textAlign: 'right', padding: '3px 5px', fontSize: 10.5 }} /><span style={{ fontSize: 9.5, color: tk.iron40 }}>g/ud</span></div>}
                  </Td><Td right>{l.wastePct != null ? `${l.wastePct}%` : '-'}</Td>
                  <Td style={{ minWidth: 240 }}>
                    <Select value={l.action === 'create' ? '__create__' : l.action === 'skip' ? '__skip__' : String(l.ingredientId ?? '')} onChange={e => setTarget(ri, li, e.target.value)} style={{ padding: '5px 8px', fontSize: 11, borderColor: l.match === 'partial' ? tk.clay : tk.iron20 }}>
                      <option value="__create__">+ Crear «{l.name}» como ingrediente nuevo</option><option value="__skip__">- No importar esta línea</option>
                      {ings.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </Select>
                    {l.match === 'partial' && l.action === 'link' && <div style={{ color: tk.clay, fontSize: 10, marginTop: 3 }}>Coincidencia aproximada: confirma que es el ingrediente correcto</div>}
                    {l.hint && l.action !== 'skip' && <div style={{ color: tk.terra, fontSize: 10, marginTop: 3 }}>⚠ {l.hint}</div>}
                  </Td>
                  <Td right><Input type="number" step="0.0001" placeholder="-" value={l.effectiveCost ?? ''} onChange={e => editL(ri, li, { effectiveCost: e.target.value === '' ? null : Number(e.target.value) })} style={{ width: 84, textAlign: 'right', padding: '4px 6px' }} /></Td>
                  <Td right style={{ fontWeight: 600 }}>{c != null ? eur(c) : '-'}</Td>
                </Tr>
              )
            })}
          </Table>
        </Panel>
      ))}
      {recipes.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <p style={{ fontFamily: ff.mono, fontSize: 11.5, color: tk.iron60, margin: 0 }}>Se guardarán {recipes.length} receta(s) con {totalLines} líneas. Los ingredientes nuevos entran al catálogo en su unidad de compra.</p>
          <Btn onClick={save} disabled={busy !== ''}>{busy === 'save' ? 'GUARDANDO…' : 'CONFIRMAR E IMPORTAR →'}</Btn>
        </div>
      )}
      <p style={{ fontFamily: ff.mono, fontSize: 10.5, color: tk.iron40, marginTop: 20 }}><Link href="/dashboard/sangrado" style={{ color: tk.iron60 }}>← Volver a escandallos</Link></p>
    </Page>
  )
}
const lab: React.CSSProperties = { fontFamily: ff.mono, fontSize: 9.5, letterSpacing: '0.12em', color: tk.iron40, textTransform: 'uppercase', marginBottom: 4 }
