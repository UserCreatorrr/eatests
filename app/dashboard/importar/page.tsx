'use client'
export const dynamic = 'force-dynamic'

// Importar datos: sube los ficheros de tu plataforma anterior (tSpoonLab,
// Excel propios, TPV...) y Marginbite reconoce qué es cada cosa. Primero se
// ve lo que va a pasar; nada se guarda hasta pulsar IMPORTAR.
import { useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '@/lib/api'
import { tk, ff } from '@/lib/design'
import { Badge, Btn, Empty, Field, Input, Note, Page, Panel, Select, Table, Td, Tr } from '@/components/ui'

type Status = 'create' | 'update' | 'skip' | 'error'
interface TableView {
  key: string; file: string; sheet: string; entity: string | null; entityLabel: string; skip: boolean
  headers: { index: number; header: string; field: string | null }[]
  sample: (string | number | null)[][]; totalRows: number; alternatives: { entity: string; label: string }[]
  result: { counts: Record<Status, number>; rows: { row: number; status: Status; label: string; reason?: string }[]; warnings: string[] }
}
interface Report { tables: TableView[]; warnings: string[]; totals: Record<Status, number>; batchId?: number }

const ENTITIES: Record<string, { label: string; fields: Record<string, string> }> = {
  suppliers: { label: 'Proveedores', fields: { name: 'Nombre', taxId: 'NIF/CIF', email: 'Email', phone: 'Teléfono', contactName: 'Contacto', address: 'Dirección', city: 'Ciudad', postalCode: 'CP', website: 'Web', notes: 'Notas' } },
  warehouses: { label: 'Almacenes', fields: { name: 'Nombre', kind: 'Tipo' } },
  ingredients: { label: 'Ingredientes y precios', fields: { name: 'Nombre', code: 'Código', category: 'Familia', unit: 'Unidad', price: 'Precio', vat: 'IVA', supplier: 'Proveedor', supplierTaxId: 'NIF proveedor', warehouse: 'Almacén', date: 'Fecha del precio', unitWeight: 'Peso por unidad (g)' } },
  recipes: { label: 'Recetas', fields: { name: 'Nombre', code: 'Código', category: 'Familia', salePrice: 'PVP', portions: 'Raciones', kind: 'Tipo', allergens: 'Alérgenos', description: 'Descripción' } },
  recipe_lines: { label: 'Escandallos (receta + ingredientes)', fields: { recipe: 'Receta', ingredient: 'Ingrediente', qty: 'Cantidad', unit: 'Unidad', wastePct: '% Merma', cost: 'Precio ingrediente', portions: 'Raciones', salePrice: 'PVP', category: 'Familia' } },
  employees: { label: 'Empleados', fields: { name: 'Nombre', code: 'Código', role: 'Puesto', contractType: 'Contrato', hourlyCost: 'Coste hora', employerCost: 'Coste empresa hora', contractHoursWeek: 'Horas semana' } },
  shifts: { label: 'Turnos', fields: { date: 'Fecha', employee: 'Empleado', employeeCode: 'Código empleado', start: 'Entrada', end: 'Salida', breakMinutes: 'Descanso (min)', role: 'Puesto', service: 'Servicio', hourlyCost: 'Coste hora', actualHours: 'Horas reales', location: 'Local' } },
  dish_sales: { label: 'Ventas por plato', fields: { date: 'Fecha', dish: 'Plato', qty: 'Unidades', revenue: 'Importe', location: 'Local' } },
  stock: { label: 'Inventario (recuento)', fields: { ingredient: 'Ingrediente', qty: 'Cantidad contada', unit: 'Unidad', warehouse: 'Almacén', date: 'Fecha' } },
  recipe_card: { label: 'Ficha técnica de receta', fields: {} },
}

const STATUS: Record<Status, { label: string; tone: 'ok' | 'info' | 'warn' | 'crit' }> = {
  create: { label: 'Nuevo', tone: 'ok' }, update: { label: 'Actualiza', tone: 'info' }, skip: { label: 'Se salta', tone: 'warn' }, error: { label: 'Error', tone: 'crit' },
}

const small: React.CSSProperties = { fontFamily: ff.mono, fontSize: 11.5, color: tk.iron60, lineHeight: 1.5, margin: 0 }

async function toB64(f: File): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(f) })
}

export default function ImportarPage() {
  const [files, setFiles] = useState<{ name: string; dataB64: string; size: number }[]>([])
  const [profile, setProfile] = useState('auto')
  const [defaultDate, setDefaultDate] = useState('')
  const [choices, setChoices] = useState<Record<string, { entity?: string | null; mapping?: Record<string, string | null>; skip?: boolean }>>({})
  const [report, setReport] = useState<Report | null>(null)
  const [done, setDone] = useState<Report | null>(null)
  const [busy, setBusy] = useState<'' | 'preview' | 'apply'>('')
  const [err, setErr] = useState('')
  const [batches, setBatches] = useState<any[]>([])
  const inputRef = useRef<HTMLInputElement>(null)

  const loadBatches = () => api.get('/api/import/batches').then(d => setBatches(d.data)).catch(() => {})
  useEffect(() => { loadBatches() }, [])

  async function addFiles(list: FileList | null) {
    if (!list) return
    const next = [...files]
    for (const f of Array.from(list)) {
      if (f.size > 15_000_000) { setErr(`${f.name} supera los 15 MB`); continue }
      next.push({ name: f.name, dataB64: await toB64(f), size: f.size })
    }
    setFiles(next); setReport(null); setDone(null); setChoices({})
  }

  async function preview(nextChoices = choices) {
    setBusy('preview'); setErr('')
    try { setReport(await api.post('/api/import/preview', { profile, files: files.map(({ name, dataB64 }) => ({ name, dataB64 })), choices: nextChoices, defaultDate: defaultDate || null })) }
    catch (e) { setErr(errorMessage(e)) }
    setBusy('')
  }

  async function apply() {
    if (!report) return
    const n = report.totals.create + report.totals.update
    if (!confirm(`Se van a guardar ${n} cambios. Podrás deshacerlo desde el historial. ¿Importar?`)) return
    setBusy('apply'); setErr('')
    try {
      const r = await api.post('/api/import/apply', { profile, files: files.map(({ name, dataB64 }) => ({ name, dataB64 })), choices, defaultDate: defaultDate || null })
      setDone(r); setReport(null); setFiles([]); setChoices({}); loadBatches()
    } catch (e) { setErr(errorMessage(e)) }
    setBusy('')
  }

  async function undo(id: number) {
    if (!confirm('¿Deshacer esta importación? Se borra lo que creó y se devuelve lo que cambió a como estaba.')) return
    try {
      const r = await api.del(`/api/import/batches/${id}`)
      setErr(''); setDone(null)
      alert(`Hecho: ${r.deleted} borrados, ${r.restored} restaurados${r.deactivated ? `, ${r.deactivated} desactivados porque ya se usan` : ''}.`)
      loadBatches()
    } catch (e) { setErr(errorMessage(e)) }
  }

  function change(key: string, patch: { entity?: string | null; mapping?: Record<string, string | null>; skip?: boolean }) {
    const next = { ...choices, [key]: { ...choices[key], ...patch } }
    if (patch.entity !== undefined) delete next[key].mapping
    setChoices(next); preview(next)
  }

  const hasSales = report?.tables.some(t => t.entity === 'dish_sales')

  return (
    <Page eyebrow="Datos" title="Importar datos" subtitle="Trae tus proveedores, ingredientes, recetas, empleados, turnos y ventas desde otra plataforma o desde Excel">
      {err && <Note tone="crit">{err}</Note>}
      {done && (
        <Note tone="ok">
          Importado: {done.totals.create} nuevos, {done.totals.update} actualizados{done.totals.error ? `, ${done.totals.error} con error (revisa abajo)` : ''}. Si algo no cuadra, puedes deshacerlo en el historial.
        </Note>
      )}

      <Panel title="1 · Sube los archivos">
        <div style={{ padding: 20, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 14 }}>
          <p style={small}>Vale Excel (.xlsx, .xls), CSV, JSON, PDF o fotos. Puedes subir varios a la vez: por ejemplo, la exportación completa de tSpoonLab, tu tarifa de proveedores y el cuadrante de turnos.</p>
          <div
            onDragOver={e => e.preventDefault()}
            onDrop={e => { e.preventDefault(); addFiles(e.dataTransfer.files) }}
            onClick={() => inputRef.current?.click()}
            style={{ border: `1.5px dashed ${tk.iron40}`, padding: 28, textAlign: 'center', cursor: 'pointer', fontFamily: ff.mono, fontSize: 12, color: tk.iron60 }}
          >
            Arrastra aquí los archivos o pulsa para elegirlos
            <input ref={inputRef} type="file" multiple hidden accept=".xlsx,.xls,.xlsm,.ods,.csv,.tsv,.txt,.json,.pdf,.png,.jpg,.jpeg,.webp" onChange={e => { addFiles(e.target.files); e.target.value = '' }} />
          </div>
          {files.length > 0 && (
            <div style={{ display: 'grid', gap: 4 }}>
              {files.map((f, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontFamily: ff.mono, fontSize: 12 }}>
                  <span>{f.name} · {f.size < 1024 ? '<1' : Math.round(f.size / 1024)} KB</span>
                  <a href="#" onClick={e => { e.preventDefault(); setFiles(files.filter((_, j) => j !== i)); setReport(null) }}>quitar</a>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            <Field label="De dónde vienen">
              <Select value={profile} onChange={e => { setProfile(e.target.value); setReport(null) }}>
                <option value="auto">Lo detecta Marginbite</option>
                <option value="tspoonlab">tSpoonLab</option>
                <option value="ficha">Fichas técnicas de receta (una por hoja)</option>
                <option value="generico">Tablas genéricas</option>
              </Select>
            </Field>
            <Field label="Fecha de las ventas" hint="Solo si el informe de ventas no trae fecha por fila">
              <Input type="date" value={defaultDate} onChange={e => setDefaultDate(e.target.value)} />
            </Field>
          </div>
          <div><Btn onClick={() => preview()} disabled={!files.length || !!busy}>{busy === 'preview' ? 'LEYENDO…' : 'VER QUÉ SE VA A IMPORTAR'}</Btn></div>
        </div>
      </Panel>

      {report && (
        <Panel title="2 · Revisa antes de guardar">
          <div style={{ padding: 20, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 18 }}>
            {report.warnings.map((w, i) => <Note key={i} tone="warn">{w}</Note>)}
            <p style={small}>
              Total: <b>{report.totals.create}</b> nuevos · <b>{report.totals.update}</b> se actualizan · {report.totals.skip} se saltan · {report.totals.error} con error.
              Si una tabla no se ha reconocido bien, cambia abajo qué es o qué es cada columna.
            </p>
            {hasSales && !defaultDate && <Note tone="info">Las ventas sin fecha se guardan con la fecha de hoy. Si el informe es de otro día, ponla arriba.</Note>}
            {report.tables.map(t => <TableCard key={t.key} t={t} onChange={p => change(t.key, p)} />)}
            <div style={{ display: 'flex', gap: 10 }}>
              <Btn onClick={apply} disabled={!!busy || report.totals.create + report.totals.update === 0}>{busy === 'apply' ? 'IMPORTANDO…' : 'IMPORTAR'}</Btn>
              <Btn kind="ghost" onClick={() => setReport(null)}>CANCELAR</Btn>
            </div>
          </div>
        </Panel>
      )}

      {done && done.tables.some(t => t.result.counts.error > 0) && (
        <Panel title="Filas que no se pudieron importar">
          <div style={{ padding: 20 }}>
            {done.tables.filter(t => t.result.counts.error > 0).map(t => (
              <div key={t.key} style={{ marginBottom: 14 }}>
                <b style={{ fontFamily: ff.mono, fontSize: 12 }}>{t.file} · {t.sheet}</b>
                {t.result.rows.filter(r => r.status === 'error').slice(0, 50).map((r, i) => <div key={i} style={{ ...small, color: tk.terra }}>Fila {r.row}: {r.label}: {r.reason}</div>)}
              </div>
            ))}
          </div>
        </Panel>
      )}

      <Panel title="Historial de importaciones">
        <div style={{ padding: 20 }}>
          {batches.length === 0 ? <Empty>Todavía no has importado nada.</Empty> : (
            <Table head={['Fecha', 'Archivos', 'Resultado', 'Quién', '']}>
              {batches.map(b => (
                <Tr key={b.id}>
                  <Td>{new Date(b.created_at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}</Td>
                  <Td>{(b.files as string[]).join(', ')}</Td>
                  <Td>{b.report?.totals ? `${b.report.totals.create} nuevos · ${b.report.totals.update} actualizados` : `${b.items} cambios`}</Td>
                  <Td>{b.user_name ?? ''}</Td>
                  <Td right>{b.status === 'undone' ? <Badge tone="warn">Deshecha</Badge> : <Btn small kind="danger" onClick={() => undo(b.id)}>DESHACER</Btn>}</Td>
                </Tr>
              ))}
            </Table>
          )}
        </div>
      </Panel>
    </Page>
  )
}

function TableCard({ t, onChange }: { t: TableView; onChange: (p: { entity?: string | null; mapping?: Record<string, string | null>; skip?: boolean }) => void }) {
  const [open, setOpen] = useState(false)
  const def = t.entity ? ENTITIES[t.entity] : null
  const c = t.result.counts
  const problems = t.result.rows.filter(r => r.status === 'error' || r.status === 'skip')
  return (
    <div style={{ border: `1.5px solid ${tk.iron20}`, padding: 14, opacity: t.skip ? 0.5 : 1, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontFamily: ff.mono, fontSize: 12 }}>
          <b>{t.file}</b> · {t.sheet} · {t.totalRows} fila(s)
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Select value={t.entity ?? ''} onChange={e => onChange({ entity: e.target.value || null })} aria-label="Qué contiene esta tabla">
            <option value="">No importar / sin reconocer</option>
            {Object.entries(ENTITIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
          <label style={{ fontFamily: ff.mono, fontSize: 11 }}><input type="checkbox" checked={t.skip} onChange={e => onChange({ skip: e.target.checked })} /> saltar</label>
        </div>
      </div>
      {!t.entity && !t.skip && <p style={{ ...small, marginTop: 8 }}>No sabemos qué es esta tabla. Elige arriba qué contiene{t.alternatives.length ? ` (¿quizá ${t.alternatives.map(a => a.label).join(' o ')}?)` : ''}.</p>}
      {t.entity && !t.skip && (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            {(Object.keys(STATUS) as Status[]).filter(s => c[s] > 0).map(s => <Badge key={s} tone={STATUS[s].tone}>{STATUS[s].label}: {c[s]}</Badge>)}
          </div>
          {t.result.warnings.map((w, i) => <p key={i} style={{ ...small, color: tk.terra, marginTop: 6 }}>{w}</p>)}
          {def && Object.keys(def.fields).length > 0 && (
            <div style={{ overflowX: 'auto', marginTop: 10 }}>
              <table style={{ borderCollapse: 'collapse', fontFamily: ff.mono, fontSize: 11 }}>
                <thead>
                  <tr>{t.headers.map(h => (
                    <th key={h.index} style={{ padding: 4, textAlign: 'left', verticalAlign: 'bottom', borderBottom: `1px solid ${tk.iron20}` }}>
                      <div style={{ color: tk.iron60, fontWeight: 400 }}>{h.header || `col ${h.index + 1}`}</div>
                      <select value={h.field ?? ''} onChange={e => onChange({ mapping: { ...Object.fromEntries(t.headers.map(x => [String(x.index), x.field])), [String(h.index)]: e.target.value || null } })}
                        style={{ fontFamily: ff.mono, fontSize: 11, marginTop: 2, background: h.field ? 'rgba(25,249,115,0.12)' : undefined }}>
                        <option value="">no usar</option>
                        {Object.entries(def.fields).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </th>
                  ))}</tr>
                </thead>
                <tbody>{t.sample.slice(0, 5).map((r, i) => <tr key={i}>{t.headers.map(h => <td key={h.index} style={{ padding: 4, whiteSpace: 'nowrap', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r[h.index] ?? ''}</td>)}</tr>)}</tbody>
              </table>
            </div>
          )}
          {t.result.rows.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <a href="#" onClick={e => { e.preventDefault(); setOpen(!open) }} style={{ fontFamily: ff.mono, fontSize: 11 }}>{open ? 'ocultar detalle' : `ver detalle${problems.length ? ` (${problems.length} avisos)` : ''}`}</a>
              {open && (
                <div style={{ maxHeight: 260, overflowY: 'auto', marginTop: 6 }}>
                  {t.result.rows.slice(0, 300).map((r, i) => (
                    <div key={i} style={{ ...small, color: r.status === 'error' ? tk.terra : tk.iron }}>
                      Fila {r.row} · {STATUS[r.status].label} · {r.label}{r.reason ? `: ${r.reason}` : ''}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
