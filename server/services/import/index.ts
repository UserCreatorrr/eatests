// Importador universal: un único punto de entrada para traer datos desde
// tSpoonLab, Excel propios, otras plataformas o el TPV.
//   preview  → lee, reconoce y simula (sin guardar nada)
//   apply    → lo mismo, de verdad, y deja un lote que se puede deshacer
//   undo     → borra lo creado y devuelve lo actualizado a como estaba
import { z } from 'zod'
import { parseRecipeSheet, type Grid } from '@/server/domain/recipe-import'
import { NotFoundError, ValidationError } from '@/server/domain/errors'
import { nowIso, today } from '@/server/domain/dates'
import type { Llm, VisionJson } from '@/server/adapters/openai'
import type { Ctx } from '@/server/http/context'
import { commitImport, parseSheets } from '../recipe-import'
import { emptyCounts, runTable, Session, TABLES, type TableResult, type Touched } from './apply'
import { readFiles, type RawTable } from './read'
import { ENTITIES, ENTITY_LABEL, ENTITY_ORDER, recognize, withMapping, type Entity, type Recognized } from './recognize'

export { ENTITIES, ENTITY_LABEL }

const entityEnum = z.enum(['suppliers', 'warehouses', 'ingredients', 'recipes', 'recipe_lines', 'employees', 'shifts', 'dish_sales', 'stock', 'recipe_card'])

export const importSchema = z.object({
  profile: z.enum(['auto', 'tspoonlab', 'ficha', 'generico']).default('auto'),
  files: z.array(z.object({ name: z.string().trim().min(1).max(200), dataB64: z.string().min(1) })).min(1, 'Sube al menos un archivo').max(20),
  /** Correcciones del usuario por tabla: qué es y qué es cada columna, o saltarla. */
  choices: z.record(z.string(), z.object({
    entity: entityEnum.nullable().optional(),
    mapping: z.record(z.string(), z.string().nullable()).optional(),
    skip: z.boolean().optional(),
  })).optional(),
  /** Fecha para ventas que no traen fecha por fila (informe de un día). */
  defaultDate: z.string().optional().nullable(),
})
export type ImportInput = z.infer<typeof importSchema>

export interface TableView {
  key: string; file: string; sheet: string; entity: Entity | 'recipe_card' | null; entityLabel: string; skip: boolean
  headers: { index: number; header: string; field: string | null }[]
  sample: (string | number | null)[][]; totalRows: number; alternatives: { entity: Entity; label: string }[]
  result: Omit<TableResult, 'rows'> & { rows: TableResult['rows'] }
}
export interface ImportReport { tables: TableView[]; warnings: string[]; totals: Record<'create' | 'update' | 'skip' | 'error', number>; batchId?: number }

const tableKey = (t: { file: string; sheet: string }) => `${t.file}::${t.sheet}`

/** Hoja con maquetación de ficha técnica (no es una tabla): la lee el lector de fichas. */
function looksLikeRecipeCard(t: RawTable): boolean {
  const p = parseRecipeSheet(t.sheet, t.rows as Grid)
  return !!p.name && p.lines.length > 0
}

const AI_PROMPT = (entities: string, headers: string[], sample: unknown[][]) => `Eres un asistente que migra datos de restaurantes.
Tabla con cabeceras ${JSON.stringify(headers)} y primeras filas ${JSON.stringify(sample)}.
Elige qué contiene entre: ${entities}.
Devuelve JSON {"entity": "...", "mapping": {"<índice de columna>": "<campo>"}} usando solo estos campos por entidad:
${ENTITY_ORDER.map(e => `${e}: ${Object.keys(ENTITIES[e].fields).join(', ')}`).join('\n')}
Si no encaja en ninguna, {"entity": null}.`

async function aiRecognize(llm: Llm, r: Recognized, raw: RawTable): Promise<Recognized> {
  try {
    const headers = (raw.rows[r.headerRow] ?? []).map(c => (c == null ? '' : String(c)))
    const res = await llm({ json: true, maxTokens: 600, temperature: 0, messages: [{ role: 'user', content: AI_PROMPT(ENTITY_ORDER.join(', '), headers, r.rows.slice(0, 5)) }] })
    const j = JSON.parse(res.content ?? '{}')
    if (!j.entity || !ENTITY_ORDER.includes(j.entity)) return r
    const mapping: Record<number, string | null> = {}
    for (const [k, v] of Object.entries(j.mapping ?? {})) mapping[Number(k)] = typeof v === 'string' ? v : null
    return withMapping(r, j.entity, mapping)
  } catch { return r }
}

interface Prepared { raw: RawTable; rec: Recognized; card: boolean; skip: boolean }

async function prepare(ctx: Ctx, d: ImportInput, ai: { llm?: Llm; vision?: VisionJson }): Promise<{ prepared: Prepared[]; warnings: string[] }> {
  const { tables, warnings } = await readFiles(d.files, ai.vision)
  if (!tables.length) throw new ValidationError(warnings[0] ?? 'No hemos encontrado datos en los archivos')
  const prepared: Prepared[] = []
  for (const raw of tables) {
    const key = tableKey(raw)
    const choice = d.choices?.[key]
    const forced = choice?.entity && choice.entity !== 'recipe_card' ? choice.entity : null
    let rec = recognize(raw, forced)
    let card = choice?.entity === 'recipe_card' || (d.profile === 'ficha' && !forced)
    if (!card && !rec.entity && !choice?.entity && d.profile !== 'generico' && looksLikeRecipeCard(raw)) card = true
    if (!card && !rec.entity && ai.llm && !choice) rec = await aiRecognize(ai.llm, rec, raw)
    if (choice?.mapping && rec.entity) rec = withMapping(rec, rec.entity, Object.fromEntries(Object.entries(choice.mapping).map(([k, v]) => [Number(k), v])))
    prepared.push({ raw, rec, card, skip: !!choice?.skip })
  }
  // Primero lo que los demás necesitan para enlazarse (proveedores antes que precios, etc.).
  const rank = (p: Prepared) => (p.card ? ENTITY_ORDER.indexOf('recipe_lines') : p.rec.entity ? ENTITY_ORDER.indexOf(p.rec.entity) : 99)
  prepared.sort((a, b) => rank(a) - rank(b))
  return { prepared, warnings }
}

function runCard(s: Session, p: Prepared): TableResult {
  const res: TableResult = { key: tableKey(p.raw), file: p.raw.file, sheet: p.raw.sheet, entity: 'recipe_card', entityLabel: 'Ficha técnica de receta', counts: emptyCounts(), rows: [], warnings: [] }
  try {
    const { recipes } = parseSheets(s.ctx, { sheets: [{ name: p.raw.sheet, rows: p.raw.rows }] })
    const r = recipes[0]
    if (!r?.name) { res.counts.skip++; res.rows.push({ row: 1, status: 'skip', label: p.raw.sheet, reason: 'no parece una ficha de receta' }); return res }
    res.warnings = r.warnings
    const out = commitImport(s.ctx, { recipes: [{
      name: r.name, code: r.code, family: r.family, portions: r.portions ? Math.max(1, Math.round(r.portions)) : null, gramsPerPortion: r.gramsPerPortion, salePrice: r.salePrice,
      description: r.description, allergens: r.allergens, conservation: r.conservation, regeneration: r.regeneration, notes: r.notes, procedure: r.procedure,
      lines: r.lines.map(l => ({ action: l.action, name: l.name, unit: l.unit, grossQty: l.grossQty, netQty: l.netQty, wastePct: l.wastePct, note: l.note, supplier: l.supplier, ingredientId: l.ingredientId, effectiveCost: l.effectiveCost })),
    }] })
    for (const sk of out.skippedRecipes) { res.counts.skip++; res.rows.push({ row: 1, status: 'skip', label: sk.name, reason: sk.reason }) }
    for (const det of out.details) {
      s.created('recipes', det.id)
      for (const l of s.ctx.db.prepare('SELECT id FROM recipe_lines WHERE org_id = ? AND recipe_id = ?').all(s.ctx.orgId, det.id) as any[]) s.created('recipe_lines', l.id)
      res.counts.create++
      res.rows.push({ row: 1, status: 'create', label: det.name, reason: `${det.lines} ingredientes${det.ingredientsCreated ? `, ${det.ingredientsCreated} nuevos` : ''}` })
      for (const sk of det.skipped) { res.counts.error++; res.rows.push({ row: 1, status: 'error', label: `${det.name} · ${sk.name}`, reason: sk.reason }) }
    }
    for (const id of out.createdIngredientIds ?? []) s.created('ingredients', id)
  } catch (e: any) {
    res.counts.error++; res.rows.push({ row: 1, status: 'error', label: p.raw.sheet, reason: e?.message ?? String(e) })
  }
  return res
}

class Rollback extends Error {}

async function run(ctx: Ctx, input: unknown, ai: { llm?: Llm; vision?: VisionJson }, commit: boolean): Promise<ImportReport> {
  const d = importSchema.parse(input)
  const { prepared, warnings } = await prepare(ctx, d, ai)
  const defaultDate = (d.defaultDate && /^\d{4}-\d{2}-\d{2}$/.test(d.defaultDate) ? d.defaultDate : null) ?? today()
  let report!: ImportReport
  const work = ctx.db.transaction(() => {
    const s = new Session(ctx)
    const tables: TableView[] = prepared.map(p => {
      const key = tableKey(p.raw)
      const result = p.skip ? { key, file: p.raw.file, sheet: p.raw.sheet, entity: p.rec.entity, entityLabel: 'Saltada', counts: emptyCounts(), rows: [], warnings: [] } as TableResult
        : p.card ? runCard(s, p) : runTable(s, key, p.rec, { defaultDate })
      return {
        key, file: p.raw.file, sheet: p.raw.sheet, skip: p.skip,
        entity: p.card ? 'recipe_card' : p.rec.entity, entityLabel: result.entityLabel,
        headers: p.rec.columns.map(c => ({ index: c.index, header: String(p.raw.rows[p.rec.headerRow]?.[c.index] ?? c.header), field: c.field })),
        sample: (p.card ? p.raw.rows : p.rec.rows).slice(0, 8), totalRows: p.card ? 1 : p.rec.rows.length,
        alternatives: p.rec.alternatives.map(a => ({ entity: a.entity, label: ENTITY_LABEL[a.entity] })),
        result: { ...result, rows: result.rows.filter(r => r.status !== 'skip' || result.rows.length <= 200).slice(0, 500) },
      }
    })
    const totals = emptyCounts()
    for (const t of tables) for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += t.result.counts[k]
    report = { tables, warnings, totals }
    if (!commit) throw new Rollback()
    if (!s.touched.length) return
    const b = ctx.db.prepare('INSERT INTO import_batches (org_id, user_id, profile, files_json, report_json) VALUES (?, ?, ?, ?, ?)')
      .run(ctx.orgId, ctx.userId ?? null, d.profile, JSON.stringify(d.files.map(f => f.name)), JSON.stringify({ totals, tables: tables.map(t => ({ sheet: t.sheet, file: t.file, entity: t.entityLabel, counts: t.result.counts })) }))
    const batchId = Number(b.lastInsertRowid)
    const ins = ctx.db.prepare('INSERT INTO import_batch_items (batch_id, entity, entity_id, action, before_json) VALUES (?, ?, ?, ?, ?)')
    for (const t of s.touched) ins.run(batchId, t.entity, t.id, t.action, t.before ? JSON.stringify(t.before) : null)
    report.batchId = batchId
  })
  try { work() } catch (e) { if (!(e instanceof Rollback)) throw e }
  return report
}

export const previewImport = (ctx: Ctx, input: unknown, ai: { llm?: Llm; vision?: VisionJson } = {}) => run(ctx, input, ai, false)
export const applyImport = (ctx: Ctx, input: unknown, ai: { llm?: Llm; vision?: VisionJson } = {}) => run(ctx, input, ai, true)

export function listBatches(ctx: Ctx) {
  return (ctx.db.prepare(`SELECT b.id, b.profile, b.files_json, b.report_json, b.status, b.created_at, b.undone_at, u.name AS user_name,
                                 (SELECT COUNT(*) FROM import_batch_items i WHERE i.batch_id = b.id) AS items
                          FROM import_batches b LEFT JOIN users u ON u.id = b.user_id WHERE b.org_id = ? ORDER BY b.id DESC LIMIT 50`).all(ctx.orgId) as any[])
    .map(b => ({ ...b, files: JSON.parse(b.files_json), report: JSON.parse(b.report_json), files_json: undefined, report_json: undefined }))
}

/**
 * Deshace un lote: lo creado se borra (o se desactiva si ya se usa en otro
 * sitio, por ejemplo un ingrediente que ya sale en un albarán) y lo
 * actualizado vuelve a como estaba antes del lote.
 */
export function undoBatch(ctx: Ctx, batchId: number) {
  const b = ctx.db.prepare('SELECT id, status FROM import_batches WHERE org_id = ? AND id = ?').get(ctx.orgId, batchId) as any
  if (!b) throw new NotFoundError('Importación no encontrada')
  if (b.status === 'undone') throw new ValidationError('Esta importación ya se deshizo')
  const items = ctx.db.prepare('SELECT entity, entity_id, action, before_json FROM import_batch_items WHERE batch_id = ? ORDER BY id DESC').all(batchId) as any[]
  const out = { deleted: 0, restored: 0, deactivated: 0, missing: 0 }
  ctx.db.transaction(() => {
    for (const it of items) {
      const meta = TABLES[it.entity]
      if (!meta) continue
      const exists = ctx.db.prepare(`SELECT 1 FROM ${meta.table} WHERE org_id = ? AND id = ?`).get(ctx.orgId, it.entity_id)
      if (!exists) { out.missing++; continue }
      if (it.action === 'create') {
        try {
          ctx.db.transaction(() => ctx.db.prepare(`DELETE FROM ${meta.table} WHERE org_id = ? AND id = ?`).run(ctx.orgId, it.entity_id))()
          out.deleted++
        } catch {
          if (meta.active) { ctx.db.prepare(`UPDATE ${meta.table} SET active = 0 WHERE org_id = ? AND id = ?`).run(ctx.orgId, it.entity_id); out.deactivated++ }
          else out.missing++
        }
      } else if (it.before_json) {
        const before = JSON.parse(it.before_json) as Record<string, unknown>
        const cols = Object.keys(before).filter(c => !['id', 'org_id', 'created_at'].includes(c))
        if (cols.length) ctx.db.prepare(`UPDATE ${meta.table} SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE org_id = ? AND id = ?`).run(...cols.map(c => before[c] as any), ctx.orgId, it.entity_id)
        out.restored++
      }
    }
    ctx.db.prepare("UPDATE import_batches SET status = 'undone', undone_at = ? WHERE id = ?").run(nowIso(), batchId)
  })()
  return out
}

export type { Touched }
