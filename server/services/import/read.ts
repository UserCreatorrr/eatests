// Paso 1 del importador: leer cualquier fichero a tablas de celdas.
// CSV, TSV, XLSX, XLS y ODS con SheetJS en el servidor (todas las hojas),
// JSON tal cual, y PDF o foto por visión (la IA devuelve las tablas).
import * as XLSX from 'xlsx'
import type { VisionJson } from '@/server/adapters/openai'
import { ValidationError } from '@/server/domain/errors'

export type Cell = string | number | null
export interface RawTable { file: string; sheet: string; rows: Cell[][] }
export interface InputFile { name: string; dataB64: string }

export const MAX_ROWS_PER_TABLE = 20_000
export const MAX_FILE_BYTES = 15_000_000

const ext = (name: string) => name.toLowerCase().split('.').pop() ?? ''

const pad = (n: number) => String(n).padStart(2, '0')
/** Fecha de Excel: con getters locales (toISOString cambiaría de día). Solo hora → "HH:MM". */
function dateCell(d: Date): string {
  if (Number.isNaN(d.getTime())) return ''
  if (d.getFullYear() < 1901) return `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return d.getHours() || d.getMinutes() ? `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}` : day
}

function cleanRows(rows: unknown[][]): Cell[][] {
  const out: Cell[][] = []
  for (const r of rows) {
    const row = (r ?? []).map(c => (c == null || c === '' ? null : typeof c === 'number' ? c : c instanceof Date ? dateCell(c) || null : String(c).trim() || null))
    if (row.some(c => c != null)) out.push(row)
  }
  return out
}

function readSpreadsheet(name: string, buf: Buffer): RawTable[] {
  const isText = ['csv', 'tsv', 'txt'].includes(ext(name))
  // Los CSV españoles vienen en UTF-8 o en Windows-1252 y con ; como separador.
  // raw: todo como texto; si no, SheetJS leería "2,40" como 240.
  const wb = isText
    ? XLSX.read(decodeText(buf), { type: 'string', raw: true, FS: guessSeparator(decodeText(buf)) } as any)
    : XLSX.read(buf, { type: 'buffer', cellDates: true })
  return wb.SheetNames.map(sheet => {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheet], { header: 1, raw: true, defval: null, blankrows: false })
    return { file: name, sheet, rows: cleanRows(rows).slice(0, MAX_ROWS_PER_TABLE + 50) }
  }).filter(t => t.rows.length > 0)
}

export function decodeText(buf: Buffer): string {
  const utf8 = buf.toString('utf8')
  // Algún carácter roto = no era UTF-8: se lee como Latin-1 (Excel en Windows).
  return utf8.includes('\uFFFD') ? buf.toString('latin1') : utf8.replace(/^\uFEFF/, '')
}

export function guessSeparator(text: string): string {
  const head = text.split(/\r?\n/).slice(0, 5).join('\n')
  const count = (c: string) => head.split(c).length - 1
  return [';', '\t', ',', '|'].sort((a, b) => count(b) - count(a))[0]
}

function readJson(name: string, buf: Buffer): RawTable[] {
  let data: any
  try { data = JSON.parse(decodeText(buf)) } catch { throw new ValidationError(`${name}: el JSON no es válido`) }
  const tables: RawTable[] = []
  const toTable = (sheet: string, arr: any[]) => {
    const objs = arr.filter(x => x && typeof x === 'object' && !Array.isArray(x))
    if (!objs.length) return
    const keys = Array.from(new Set(objs.flatMap(o => Object.keys(o))))
    tables.push({ file: name, sheet, rows: [keys, ...objs.map(o => keys.map(k => { const v = o[k]; return v == null ? null : typeof v === 'number' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v) }))].slice(0, MAX_ROWS_PER_TABLE + 1) })
  }
  if (Array.isArray(data)) toTable('datos', data)
  else if (data && typeof data === 'object') for (const [k, v] of Object.entries(data)) if (Array.isArray(v)) toTable(k, v)
  return tables
}

const VISION_PROMPT = `Extrae TODAS las tablas de este documento (albarán, factura, tarifa de proveedor, listado de productos, receta o carta).
Devuelve JSON: {"tables":[{"name":"nombre corto","rows":[["cabecera1","cabecera2",...],["valor","valor",...]]}]}
La primera fila de cada tabla son las cabeceras tal como aparecen. Copia los números tal cual (con su coma decimal). No inventes filas.`

async function readWithVision(name: string, dataUrl: string, vision: VisionJson): Promise<RawTable[]> {
  const r = await vision(VISION_PROMPT, [dataUrl], { maxTokens: 4000 })
  const tables = Array.isArray(r?.tables) ? r.tables : []
  return tables.map((t: any, i: number) => ({ file: name, sheet: String(t?.name ?? `tabla ${i + 1}`).slice(0, 80), rows: cleanRows(Array.isArray(t?.rows) ? t.rows : []) })).filter((t: RawTable) => t.rows.length > 1)
}

export async function readFiles(files: InputFile[], vision?: VisionJson): Promise<{ tables: RawTable[]; warnings: string[] }> {
  const tables: RawTable[] = [], warnings: string[] = []
  for (const f of files) {
    const buf = Buffer.from(f.dataB64.replace(/^data:[^,]*,/, ''), 'base64')
    if (buf.length > MAX_FILE_BYTES) { warnings.push(`${f.name}: supera los 15 MB`); continue }
    const e = ext(f.name)
    try {
      if (['csv', 'tsv', 'txt', 'xlsx', 'xls', 'xlsm', 'ods'].includes(e)) tables.push(...readSpreadsheet(f.name, buf))
      else if (e === 'json') tables.push(...readJson(f.name, buf))
      else if (['pdf', 'png', 'jpg', 'jpeg', 'webp', 'heic'].includes(e)) {
        if (!vision) { warnings.push(`${f.name}: para leer PDF o fotos hace falta la IA`); continue }
        const mime = e === 'pdf' ? 'application/pdf' : `image/${e === 'jpg' ? 'jpeg' : e}`
        tables.push(...await readWithVision(f.name, `data:${mime};base64,${buf.toString('base64')}`, vision))
      } else warnings.push(`${f.name}: formato .${e} no admitido (usa Excel, CSV, JSON, PDF o foto)`)
    } catch (err: any) {
      if (err instanceof ValidationError) throw err
      warnings.push(`${f.name}: no se pudo leer (${String(err?.message ?? err).slice(0, 120)})`)
    }
  }
  for (const t of tables) if (t.rows.length > MAX_ROWS_PER_TABLE) warnings.push(`${t.file} · ${t.sheet}: tiene más de ${MAX_ROWS_PER_TABLE} filas; se leen las primeras`)
  return { tables, warnings }
}
