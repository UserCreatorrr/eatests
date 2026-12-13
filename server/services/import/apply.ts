// Paso 3 del importador: convertir filas en datos de Marginbite.
// Un solo camino para la vista previa y para guardar: la vista previa ejecuta
// lo mismo dentro de una transacción que se deshace al final. Así lo que se ve
// es exactamente lo que pasará. Cada fila va en su propio punto de guardado:
// una fila mala se apunta y se sigue, nunca tumba el lote.
import { parseDate, parseHm, today } from '@/server/domain/dates'
import { matchByName, norm, parseNumber } from '@/server/domain/text'
import { baseUnitOf, compatible, parseUnit, unitDef, type Unit } from '@/server/domain/units'
import type { Ctx } from '@/server/http/context'
import { createIngredient, createSupplier, findSupplier, getIngredient, listIngredients, normalizeTaxId, recordPrice, updateIngredient, updateSupplier } from '../catalog'
import { createEmployee, createShift, listEmployees, listLocations, updateEmployee } from '../labor'
import { addLine, createRecipe, listRecipes, recipeLines, updateRecipe } from '../recipes'
import { registerCount } from '../stock'
import { ENTITY_LABEL, rowObject, type Entity, type Recognized } from './recognize'
import type { Cell } from './read'

export type RowStatus = 'create' | 'update' | 'skip' | 'error'
export interface RowResult { row: number; status: RowStatus; label: string; reason?: string }
export interface TableResult {
  key: string; file: string; sheet: string; entity: Entity | 'recipe_card' | null; entityLabel: string
  counts: Record<RowStatus, number>; rows: RowResult[]; warnings: string[]
}
export interface Touched { entity: string; id: number; action: 'create' | 'update'; before: unknown | null }

/** Tablas que el deshacer sabe tocar, con su columna "active" si la tienen. */
export const TABLES: Record<string, { table: string; active: boolean }> = {
  suppliers: { table: 'suppliers', active: true }, warehouses: { table: 'warehouses', active: true },
  ingredients: { table: 'ingredients', active: true }, recipes: { table: 'recipes', active: true },
  recipe_lines: { table: 'recipe_lines', active: false }, employees: { table: 'employees', active: true },
  shifts: { table: 'shifts', active: false }, dish_sales: { table: 'dish_sales', active: false },
  price_observations: { table: 'price_observations', active: false }, stock_movements: { table: 'stock_movements', active: false },
}

class Session {
  touched: Touched[] = []
  private ingByName = new Map<string, number>()
  private ingByCode = new Map<string, number>()
  private recByName = new Map<string, number>()
  private empByName = new Map<string, number>()
  private empByCode = new Map<string, number>()
  private whByName = new Map<string, number>()
  private locs: { id: number; code: string; name: string }[]
  /** Recetas creadas en este lote: a esas sí se les añaden líneas. */
  newRecipes = new Set<number>()

  constructor(public ctx: Ctx) {
    for (const i of listIngredients(ctx, { includeInactive: true })) { this.ingByName.set(norm(i.name), i.id); if (i.code) this.ingByCode.set(norm(i.code), i.id) }
    for (const r of listRecipes(ctx, { includeInactive: true })) this.recByName.set(norm(r.name), r.id)
    for (const e of listEmployees(ctx, { includeInactive: true })) { this.empByName.set(norm(e.name), e.id); if (e.code) this.empByCode.set(norm(e.code), e.id) }
    for (const w of ctx.db.prepare('SELECT id, name FROM warehouses WHERE org_id = ?').all(ctx.orgId) as any[]) this.whByName.set(norm(w.name), w.id)
    this.locs = listLocations(ctx) as any
  }

  snapshot(entity: string, id: number) {
    return this.ctx.db.prepare(`SELECT * FROM ${TABLES[entity].table} WHERE org_id = ? AND id = ?`).get(this.ctx.orgId, id) ?? null
  }
  created(entity: string, id: number) { this.touched.push({ entity, id, action: 'create', before: null }) }
  updated(entity: string, id: number, before: unknown) {
    // Solo la foto más antigua cuenta: deshacer vuelve al estado previo al lote.
    if (!this.touched.some(t => t.entity === entity && t.id === id)) this.touched.push({ entity, id, action: 'update', before })
  }
  /** Lo creado en este mismo lote no necesita foto. */
  isNew(entity: string, id: number) { return this.touched.some(t => t.entity === entity && t.id === id && t.action === 'create') }

  supplier(name: string | null, taxId?: string | null): number | null {
    if (!name?.trim() && !taxId) return null
    const s = findSupplier(this.ctx, { name, taxId })
    if (s) return s.id
    if (!name?.trim()) return null
    const id = createSupplier(this.ctx, { name: name.trim(), taxId: taxId || null }).id
    this.created('suppliers', id)
    return id
  }
  warehouse(name: string | null): number | null {
    if (!name?.trim()) return null
    const k = norm(name)
    let id = this.whByName.get(k)
    if (!id) {
      const kind = /congel|frozen/.test(k) ? 'frozen' : /camara|nevera|frigo|refrig|frio/.test(k) ? 'refrigerated' : /seco|dry|despensa/.test(k) ? 'dry' : 'other'
      id = Number(this.ctx.db.prepare('INSERT INTO warehouses (org_id, name, kind) VALUES (?, ?, ?)').run(this.ctx.orgId, name.trim(), kind).lastInsertRowid)
      this.whByName.set(k, id); this.created('warehouses', id)
    }
    return id
  }
  ingredient(name: string | null, code?: string | null): number | null {
    if (code && this.ingByCode.has(norm(code))) return this.ingByCode.get(norm(code))!
    if (!name) return null
    return this.ingByName.get(norm(name)) ?? null
  }
  rememberIngredient(id: number, name: string, code?: string | null) { this.ingByName.set(norm(name), id); if (code) this.ingByCode.set(norm(code), id) }
  recipe(name: string | null) { return name ? this.recByName.get(norm(name)) ?? null : null }
  rememberRecipe(id: number, name: string) { this.recByName.set(norm(name), id) }
  employee(name: string | null, code?: string | null) {
    if (code && this.empByCode.has(norm(code))) return this.empByCode.get(norm(code))!
    return name ? this.empByName.get(norm(name)) ?? null : null
  }
  rememberEmployee(id: number, name: string, code?: string | null) { this.empByName.set(norm(name), id); if (code) this.empByCode.set(norm(code), id) }
  location(raw: string | null): number | null | undefined {
    if (!raw) return null
    const k = norm(raw)
    return this.locs.find(l => norm(l.code) === k || norm(l.name) === k)?.id
  }
}

// ─── Normalización de valores ───────────────────────────────────────────

const str = (v: Cell | undefined): string | null => (v == null ? null : String(v).trim() || null)
const num = (v: Cell | undefined): number | null => parseNumber(v)
const pct = (v: Cell | undefined): number | null => { const n = num(v); return n == null ? null : n > 0 && n < 1 && String(v).indexOf('%') < 0 ? Math.round(n * 1000) / 10 : n }
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Fecha: ISO, dd/mm/aaaa, con hora, o número de serie de Excel. */
export function toDate(v: Cell | undefined): string | null {
  if (v == null) return null
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000)
    return d.toISOString().slice(0, 10)
  }
  const s = String(v).trim().split(/[ T]/)[0]
  return parseDate(s) ?? parseDate(s.replace(/\./g, '/').replace(/-(?=\d{1,2}-\d{4}$)/, '/').replace(/^(\d{1,2})-(\d{1,2})-(\d{4})$/, '$1/$2/$3'))
}

/** Hora: "9:00", "09.30", "9h", fracción de día de Excel o "2026-01-01 09:00". */
export function toTime(v: Cell | undefined): string | null {
  if (v == null) return null
  if (typeof v === 'number') {
    if (v >= 0 && v < 1) { const m = Math.round(v * 1440); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
    if (v >= 0 && v <= 24) return `${String(Math.floor(v)).padStart(2, '0')}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`
    return null
  }
  const s = String(v).trim()
  const m = /(\d{1,2})[:.hH](\d{2})?/.exec(s.includes(' ') ? s.split(' ').pop()! : s)
  if (!m) return null
  return parseHm(`${m[1].padStart(2, '0')}:${m[2] ?? '00'}`)
}

const unitOf = (v: Cell | undefined): Unit | null => parseUnit(str(v))

/** Precio expresado en la unidad base: 0,012 €/g → 12 €/kg; 6 €/docena → 0,5 €/ud. */
function priceToBase(price: number, u: Unit): number { return Math.round((price / unitDef(u).toBase) * 10000) / 10000 }

// ─── Una tabla ──────────────────────────────────────────────────────────

type Handler = (s: Session, o: Record<string, Cell>, warn: (w: string) => void) => { status: RowStatus; label: string; reason?: string }

const supplierRow: Handler = (s, o, warn) => {
  const name = str(o.name)
  if (!name) return { status: 'skip', label: '(sin nombre)', reason: 'sin nombre' }
  let email = str(o.email)
  if (email && !EMAIL.test(email)) { warn(`Email no válido para "${name}" (${email}): se deja vacío`); email = null }
  const data: Record<string, unknown> = { taxId: str(o.taxId), contactName: str(o.contactName), email, phone: str(o.phone), address: str(o.address), city: str(o.city), postalCode: str(o.postalCode), website: str(o.website), notes: str(o.notes) }
  for (const k of Object.keys(data)) if (data[k] == null) delete data[k]
  const existing = findSupplier(s.ctx, { name, taxId: str(o.taxId) })
  if (existing) {
    const same = (k: string, v: unknown) => { const cur = (existing as any)[k.replace(/[A-Z]/g, c => '_' + c.toLowerCase())]; return k === 'taxId' ? normalizeTaxId(String(v)) === cur : cur === v }
    const changes = Object.fromEntries(Object.entries(data).filter(([k, v]) => !same(k, v)))
    if (!Object.keys(changes).length) return { status: 'skip', label: existing.name, reason: 'ya existe igual' }
    s.updated('suppliers', existing.id, s.snapshot('suppliers', existing.id))
    updateSupplier(s.ctx, existing.id, changes)
    return { status: 'update', label: existing.name, reason: `actualiza ${Object.keys(changes).length} dato(s)` }
  }
  const id = createSupplier(s.ctx, { name, ...data }).id
  s.created('suppliers', id)
  return { status: 'create', label: name }
}

const warehouseRow: Handler = (s, o) => {
  const name = str(o.name)
  if (!name) return { status: 'skip', label: '(sin nombre)', reason: 'sin nombre' }
  const before = s.touched.length
  s.warehouse(name)
  return s.touched.length > before ? { status: 'create', label: name } : { status: 'skip', label: name, reason: 'ya existe' }
}

const ingredientRow: Handler = (s, o, warn) => {
  const name = str(o.name)
  if (!name) return { status: 'skip', label: '(sin nombre)', reason: 'sin nombre' }
  const code = str(o.code)
  const rawUnit = str(o.unit)
  const u = unitOf(o.unit)
  if (rawUnit && !u) warn(`Unidad "${rawUnit}" no reconocida en "${name}": se usa kg (cámbiala en la ficha si no es así)`)
  const rawPrice = num(o.price)
  const price = rawPrice != null && rawPrice > 0 ? priceToBase(rawPrice, u ?? 'kg') : null
  const vat = pct(o.vat)
  const supplierId = s.supplier(str(o.supplier), str(o.supplierTaxId))
  const warehouseId = s.warehouse(str(o.warehouse))
  const observedOn = toDate(o.date) ?? today()
  const unitWeight = num(o.unitWeight)
  const id = s.ingredient(name, code)

  if (id) {
    const cur = getIngredient(s.ctx, id)
    const patch: Record<string, unknown> = {}
    if (code && code !== cur.code) patch.code = code
    const cat = str(o.category); if (cat && cat !== cur.category) patch.category = cat
    if (vat != null && vat !== cur.vat_rate && vat <= 100) patch.vatRate = vat
    if (warehouseId && warehouseId !== cur.warehouse_id) patch.warehouseId = warehouseId
    if (unitWeight && unitWeight !== cur.avg_unit_weight_g) patch.avgUnitWeightG = unitWeight
    if (supplierId && supplierId !== cur.supplier_id && (price || cur.cost)) patch.supplierId = supplierId
    if (u && !compatible(u, cur.base_unit)) warn(`"${cur.name}" se controla en ${cur.base_unit} y el fichero dice ${rawUnit}: no se cambia la unidad`)
    const priceChanged = price != null && (!u || compatible(u, cur.base_unit)) && Math.abs(price - (cur.cost ?? 0)) > 0.00005
    if (!Object.keys(patch).length && !priceChanged) return { status: 'skip', label: cur.name, reason: 'ya existe igual' }
    if (!s.isNew('ingredients', id)) s.updated('ingredients', id, s.snapshot('ingredients', id))
    if (priceChanged) {
      recordPrice(s.ctx, { ingredientId: id, supplierId: supplierId ?? cur.supplier_id, unitPrice: price!, unit: cur.base_unit, observedOn, sourceType: 'import', applyToIngredient: true })
      s.created('price_observations', lastId(s))
    }
    if (Object.keys(patch).length) updateIngredient(s.ctx, id, patch)
    const what = [priceChanged ? `precio ${cur.cost ?? '-'} → ${price}` : null, Object.keys(patch).length ? `${Object.keys(patch).length} dato(s)` : null].filter(Boolean).join(' y ')
    return { status: 'update', label: cur.name, reason: what }
  }

  if (supplierId && !price) warn(`"${name}" tiene proveedor pero no precio: se crea sin proveedor (sin precio el food cost saldría mal)`)
  const created = createIngredient(s.ctx, {
    name, code, category: str(o.category), baseUnit: baseUnitOf(u ?? 'kg'), cost: price, vatRate: vat != null && vat <= 100 ? vat : null,
    supplierId: price ? supplierId : null, warehouseId, avgUnitWeightG: unitWeight && unitWeight > 0 ? unitWeight : null,
  })
  s.created('ingredients', created.id); s.rememberIngredient(created.id, name, code)
  if (price) {
    s.ctx.db.prepare(`INSERT INTO price_observations (org_id, ingredient_id, supplier_id, description, unit, unit_price, observed_on, source_type) VALUES (?, ?, ?, ?, ?, ?, ?, 'import')`)
      .run(s.ctx.orgId, created.id, supplierId, name, created.base_unit, price, observedOn)
    s.created('price_observations', lastId(s))
  }
  return { status: 'create', label: name, reason: price ? `${price} €/${created.base_unit}` : 'sin precio' }
}

const lastId = (s: Session) => Number((s.ctx.db.prepare('SELECT last_insert_rowid() AS id').get() as any).id)

const recipeKind = (v: Cell | undefined) => (/elabor|prep|base|sub|intermed|semi/.test(norm(v)) ? 'preparation' : 'dish') as 'dish' | 'preparation'

function upsertRecipe(s: Session, o: Record<string, Cell>, name: string): { id: number; status: RowStatus; reason?: string } {
  const portions = num(o.portions)
  const data: Record<string, unknown> = {
    code: str(o.code), category: str(o.category), salePrice: num(o.salePrice), allergens: str(o.allergens), description: str(o.description),
    portions: portions && portions >= 1 ? Math.round(portions) : null, kind: o.kind != null ? recipeKind(o.kind) : null,
  }
  for (const k of Object.keys(data)) if (data[k] == null) delete data[k]
  const id = s.recipe(name)
  if (id) {
    if (s.isNew('recipes', id) || !Object.keys(data).length) return { id, status: 'skip', reason: 'ya existe' }
    const cur = s.snapshot('recipes', id) as any
    const changed = Object.entries(data).filter(([k, v]) => cur[k.replace(/[A-Z]/g, c => '_' + c.toLowerCase())] !== v)
    if (!changed.length) return { id, status: 'skip', reason: 'ya existe igual' }
    s.updated('recipes', id, cur)
    updateRecipe(s.ctx, id, Object.fromEntries(changed))
    return { id, status: 'update', reason: changed.map(([k]) => k === 'salePrice' ? 'PVP' : k).join(', ') }
  }
  const r = createRecipe(s.ctx, { name, ...data, source: 'excel' })
  s.created('recipes', r.id); s.rememberRecipe(r.id, name); s.newRecipes.add(r.id)
  return { id: r.id, status: 'create' }
}

const recipeRow: Handler = (s, o) => {
  const name = str(o.name)
  if (!name) return { status: 'skip', label: '(sin nombre)', reason: 'sin nombre' }
  const r = upsertRecipe(s, o, name)
  return { status: r.status, label: name, reason: r.reason }
}

const recipeLineRow: Handler = (s, o, warn) => {
  const recipeName = str(o.recipe), ingName = str(o.ingredient)
  if (!recipeName || !ingName) return { status: 'skip', label: ingName ?? '(vacía)', reason: 'falta receta o ingrediente' }
  const label = `${recipeName} · ${ingName}`
  const r = upsertRecipe(s, o, recipeName)
  // Reimportar el mismo escandallo no duplica líneas: solo se rellenan recetas nuevas o vacías.
  if (!s.newRecipes.has(r.id)) {
    if (recipeLines(s.ctx, r.id).length) return { status: 'skip', label, reason: 'la receta ya tiene ingredientes' }
    s.newRecipes.add(r.id)
  }
  const qty = num(o.qty)
  if (!(qty && qty > 0)) return { status: 'skip', label, reason: 'sin cantidad' }
  const rawUnit = str(o.unit)
  let u = unitOf(o.unit)
  let ingredientId = s.ingredient(ingName)
  if (!ingredientId) {
    const m = matchByName(ingName, listIngredients(s.ctx))
    if (m?.kind === 'exact') ingredientId = m.item.id
  }
  const subId = !ingredientId ? s.recipe(ingName) : null
  if (subId && subId !== r.id) {
    const sub = s.snapshot('recipes', subId) as any
    u = u ?? sub.yield_unit
    try {
      addLine(s.ctx, r.id, { subRecipeId: subId, qty, unit: u ?? 'g', wastePct: pct(o.wastePct) ?? 0 })
      s.created('recipe_lines', lastId(s))
      return { status: 'create', label, reason: 'elaboración' }
    } catch { /* sin producción definida: se trata como ingrediente libre más abajo */ }
  }
  if (!ingredientId) {
    if (rawUnit && !u) return { status: 'error', label, reason: `unidad "${rawUnit}" no reconocida` }
    u = u ?? 'g'
    const cost = num(o.cost)
    const ing = createIngredient(s.ctx, { name: ingName, baseUnit: baseUnitOf(u), cost: cost && cost > 0 ? cost : null })
    s.created('ingredients', ing.id); s.rememberIngredient(ing.id, ingName)
    ingredientId = ing.id
    if (!cost) warn(`Ingrediente nuevo sin precio: "${ingName}"`)
  }
  const ing = getIngredient(s.ctx, ingredientId)
  u = u ?? ing.base_unit
  addLine(s.ctx, r.id, { ingredientId, qty, unit: u, wastePct: Math.min(95, pct(o.wastePct) ?? 0) })
  s.created('recipe_lines', lastId(s))
  return { status: 'create', label, reason: `${qty} ${u}` }
}

const employeeRow: Handler = (s, o) => {
  const name = str(o.name)
  if (!name) return { status: 'skip', label: '(sin nombre)', reason: 'sin nombre' }
  const code = str(o.code)
  const data: Record<string, unknown> = { code, role: str(o.role), contractType: str(o.contractType), hourlyCost: num(o.hourlyCost), employerCost: num(o.employerCost), contractHoursWeek: num(o.contractHoursWeek) }
  for (const k of Object.keys(data)) if (data[k] == null) delete data[k]
  const id = s.employee(name, code)
  if (id) {
    const cur = s.snapshot('employees', id) as any
    const changed = Object.entries(data).filter(([k, v]) => cur[k.replace(/[A-Z]/g, c => '_' + c.toLowerCase())] !== v)
    if (!changed.length || s.isNew('employees', id)) return { status: 'skip', label: name, reason: 'ya existe igual' }
    s.updated('employees', id, cur)
    updateEmployee(s.ctx, id, Object.fromEntries(changed))
    return { status: 'update', label: name, reason: `${changed.length} dato(s)` }
  }
  const e = createEmployee(s.ctx, { name, ...data })
  s.created('employees', e.id); s.rememberEmployee(e.id, name, code)
  return { status: 'create', label: name }
}

const shiftRow: Handler = (s, o, warn) => {
  const date = toDate(o.date), start = toTime(o.start), end = toTime(o.end)
  const who = str(o.employee) ?? str(o.employeeCode) ?? ''
  const label = `${date ?? str(o.date) ?? '?'} ${who} ${start ?? ''}-${end ?? ''}`.trim()
  if (!date) return { status: 'error', label, reason: `fecha no válida (${str(o.date) ?? 'vacía'})` }
  if (!start || !end) return { status: 'error', label, reason: 'hora de entrada o salida no válida' }
  const loc = s.location(str(o.location))
  if (loc === undefined) warn(`Local desconocido "${str(o.location)}": los turnos quedan sin local`)
  let employeeId = s.employee(str(o.employee), str(o.employeeCode))
  // El cuadrante trae gente que aún no está en la plantilla: se da de alta.
  if (!employeeId && str(o.employee)) {
    const e = createEmployee(s.ctx, { name: str(o.employee)!, code: str(o.employeeCode), role: str(o.role), hourlyCost: num(o.hourlyCost) })
    s.created('employees', e.id); s.rememberEmployee(e.id, e.name, e.code)
    employeeId = e.id
  }
  const dup = s.ctx.db.prepare('SELECT id FROM shifts WHERE org_id = ? AND IFNULL(location_id,0) = ? AND shift_date = ? AND employee_name IS ? AND start_time = ? AND end_time = ?')
    .get(s.ctx.orgId, loc ?? 0, date, str(o.employee), start, end)
  if (dup) return { status: 'skip', label, reason: 'turno ya importado' }
  const r = createShift(s.ctx, {
    shiftDate: date, startTime: start, endTime: end, breakMinutes: Math.max(0, Math.round(num(o.breakMinutes) ?? 0)),
    employeeId, employeeName: str(o.employee), role: str(o.role), service: str(o.service), locationId: loc ?? null,
    hourlyCost: num(o.hourlyCost), actualHours: num(o.actualHours), source: 'import',
  })
  s.created('shifts', r.id)
  return { status: 'create', label }
}

const dishSaleRow = (defaultDate: string): Handler => (s, o, warn) => {
  const dish = str(o.dish)
  if (!dish) return { status: 'skip', label: '(sin plato)', reason: 'sin plato' }
  const date = toDate(o.date) ?? defaultDate
  const qty = num(o.qty), revenue = num(o.revenue)
  if (qty == null && revenue == null) return { status: 'skip', label: dish, reason: 'sin unidades ni importe' }
  if ((qty ?? 0) < 0 || (revenue ?? 0) < 0) return { status: 'skip', label: dish, reason: 'devolución o negativo' }
  const loc = s.location(str(o.location))
  const recipeId = s.recipe(dish) ?? matchByName(dish, listRecipes(s.ctx))?.item.id ?? null
  if (!recipeId) warn(`Sin receta para "${dish}": la venta se guarda pero no cuenta en el consumo teórico`)
  const dup = s.ctx.db.prepare('SELECT id FROM dish_sales WHERE org_id = ? AND sale_date = ? AND dish_name = ? COLLATE NOCASE AND IFNULL(location_id,0) = ?').get(s.ctx.orgId, date, dish, loc ?? 0)
  if (dup) return { status: 'skip', label: `${date} ${dish}`, reason: 'ya importado' }
  s.ctx.db.prepare('INSERT INTO dish_sales (org_id, sale_date, recipe_id, dish_name, qty, revenue, location_id, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(s.ctx.orgId, date, recipeId, dish, qty ?? 0, revenue, loc ?? null, 'import')
  s.created('dish_sales', lastId(s))
  return { status: 'create', label: `${date} ${dish}`, reason: `${qty ?? 0} ud${revenue != null ? ` · ${revenue} €` : ''}` }
}

const stockRow: Handler = (s, o) => {
  const name = str(o.ingredient)
  if (!name) return { status: 'skip', label: '(sin ingrediente)', reason: 'sin ingrediente' }
  const qty = num(o.qty)
  if (qty == null || qty < 0) return { status: 'skip', label: name, reason: 'sin cantidad' }
  const id = s.ingredient(name) ?? (matchByName(name, listIngredients(s.ctx))?.kind === 'exact' ? matchByName(name, listIngredients(s.ctx))!.item.id : null)
  if (!id) return { status: 'error', label: name, reason: 'ingrediente desconocido (impórtalo antes o créalo)' }
  const ing = getIngredient(s.ctx, id)
  const u = unitOf(o.unit) ?? ing.base_unit
  if (!compatible(u, ing.base_unit)) return { status: 'error', label: name, reason: `${ing.name} se controla en ${ing.base_unit}, no en ${u}` }
  const maxBefore = Number((s.ctx.db.prepare('SELECT IFNULL(MAX(id),0) AS m FROM stock_movements WHERE org_id = ?').get(s.ctx.orgId) as any).m)
  const [res] = registerCount(s.ctx, { warehouseId: s.warehouse(str(o.warehouse)), countedOn: toDate(o.date), lines: [{ ingredientId: id, qty, unit: u }] })
  for (const m of s.ctx.db.prepare('SELECT id FROM stock_movements WHERE org_id = ? AND id > ?').all(s.ctx.orgId, maxBefore) as any[]) s.created('stock_movements', m.id)
  return { status: 'create', label: ing.name, reason: `${qty} ${u}${res && res.deviation ? ` (desvío ${Math.round(res.deviation * 100) / 100})` : ''}` }
}

function handlerFor(entity: Entity, opts: { defaultDate: string }): Handler {
  switch (entity) {
    case 'suppliers': return supplierRow
    case 'warehouses': return warehouseRow
    case 'ingredients': return ingredientRow
    case 'recipes': return recipeRow
    case 'recipe_lines': return recipeLineRow
    case 'employees': return employeeRow
    case 'shifts': return shiftRow
    case 'dish_sales': return dishSaleRow(opts.defaultDate)
    case 'stock': return stockRow
  }
}

export function emptyCounts(): Record<RowStatus, number> { return { create: 0, update: 0, skip: 0, error: 0 } }

export function runTable(s: Session, key: string, t: Recognized, opts: { defaultDate: string }): TableResult {
  const res: TableResult = { key, file: t.file, sheet: t.sheet, entity: t.entity, entityLabel: t.entity ? ENTITY_LABEL[t.entity] : 'Sin reconocer', counts: emptyCounts(), rows: [], warnings: [] }
  if (!t.entity) return res
  const handle = handlerFor(t.entity, opts)
  const warnings = new Set<string>()
  t.rows.forEach((row, i) => {
    const o = rowObject(t.columns, row)
    if (Object.values(o).every(v => v == null)) return
    let r: { status: RowStatus; label: string; reason?: string }
    const mark = s.touched.length
    try {
      r = s.ctx.db.transaction(() => handle(s, o, w => warnings.add(w)))()
    } catch (e: any) {
      s.touched.length = mark   // lo de esta fila se deshizo con su punto de guardado
      r = { status: 'error', label: String(Object.values(o).find(v => v != null) ?? ''), reason: e?.message ?? String(e) }
    }
    res.counts[r.status]++
    res.rows.push({ row: t.headerRow + i + 2, ...r })
  })
  res.warnings = Array.from(warnings).slice(0, 30)
  if (warnings.size > 30) res.warnings.push(`… y ${warnings.size - 30} avisos más`)
  return res
}

export { Session }
