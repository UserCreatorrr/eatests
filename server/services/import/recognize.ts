// Paso 2 del importador: averiguar qué es cada tabla y qué es cada columna.
// Se buscan las cabeceras por sinónimos (español, catalán, inglés y los
// nombres de tSpoonLab). Si no está claro, el cliente puede corregirlo en la
// vista previa; la IA solo se usa como ayuda cuando no se reconoce nada.
import { norm } from '@/server/domain/text'
import type { Cell, RawTable } from './read'

export type Entity = 'suppliers' | 'warehouses' | 'ingredients' | 'recipes' | 'recipe_lines' | 'employees' | 'shifts' | 'dish_sales' | 'stock'

export const ENTITY_LABEL: Record<Entity, string> = {
  suppliers: 'Proveedores', warehouses: 'Almacenes', ingredients: 'Ingredientes y precios', recipes: 'Recetas',
  recipe_lines: 'Escandallos (receta + ingredientes)', employees: 'Empleados', shifts: 'Turnos', dish_sales: 'Ventas por plato', stock: 'Inventario (recuento)',
}

/** Orden de aplicación: primero lo que otros necesitan para enlazarse. */
export const ENTITY_ORDER: Entity[] = ['suppliers', 'warehouses', 'ingredients', 'recipes', 'recipe_lines', 'employees', 'shifts', 'dish_sales', 'stock']

interface FieldDef { label: string; syn: string[]; weight?: number }
interface EntityDef { required: string[][]; fields: Record<string, FieldDef> }

// Sinónimos ya normalizados (minúsculas, sin acentos).
const NAME_GENERIC = ['nombre', 'descripcion', 'name', 'nom', 'descr', 'denominacion', 'description']
const F = {
  supplier: { label: 'Proveedor', syn: ['proveedor', 'proveidor', 'supplier', 'vendor', 'nombre proveedor', 'razon social', 'empresa', 'distribuidor'], weight: 2 },
  ingredient: { label: 'Ingrediente', syn: ['ingrediente', 'ingredient', 'producto', 'producte', 'articulo', 'article', 'item', 'product', 'materia prima', 'genero'], weight: 2 },
  recipe: { label: 'Receta', syn: ['receta', 'recepta', 'plato', 'plat', 'escandallo', 'elaboracion', 'recipe', 'dish', 'ficha', 'nombre receta', 'nombre plato'], weight: 2 },
  employee: { label: 'Empleado', syn: ['empleado', 'trabajador', 'treballador', 'employee', 'persona', 'nombre empleado', 'staff', 'colaborador'], weight: 2 },
  date: { label: 'Fecha', syn: ['fecha', 'data', 'date', 'dia', 'day', 'fecha venta', 'fecha turno'], weight: 2 },
  qty: { label: 'Cantidad', syn: ['cantidad', 'cant', 'qty', 'quantity', 'quantitat', 'peso', 'peso bruto', 'bruto', 'cantidad bruta', 'gramos', 'unidades', 'uds'] },
  unit: { label: 'Unidad', syn: ['unidad', 'unidades medida', 'ud medida', 'unit', 'unitat', 'um', 'u m', 'medida', 'formato', 'unidad medida', 'defecte', 'unitat per defecte', 'unidad compra'] },
  code: { label: 'Código', syn: ['codigo', 'codi', 'code', 'ref', 'referencia', 'sku', 'cod', 'id articulo', 'ean'] },
  category: { label: 'Familia', syn: ['familia', 'categoria', 'category', 'family', 'tipo', 'type', 'grupo', 'seccion'] },
  warehouse: { label: 'Almacén', syn: ['almacen', 'magatzem', 'warehouse', 'ubicacion', 'almacen principal', 'zona', 'camara', 'storage'] },
  price: { label: 'Precio', syn: ['precio', 'preu', 'price', 'coste', 'costo', 'cost', 'precio compra', 'precio unitario', 'precio kg', 'eur kg', 'tarifa', 'pvp compra', 'precio coste', 'coste unitario'], weight: 2 },
}

export const ENTITIES: Record<Entity, EntityDef> = {
  suppliers: {
    required: [['name']],
    fields: {
      name: { label: 'Nombre', syn: [...F.supplier.syn, ...NAME_GENERIC], weight: 1 },
      taxId: { label: 'NIF/CIF', syn: ['nif', 'cif', 'nif cif', 'cif nif', 'vat', 'tax id', 'dni', 'vat number', 'identificacion fiscal'], weight: 3 },
      email: { label: 'Email', syn: ['email', 'e mail', 'correo', 'mail', 'correo electronico', 'email pedidos'], weight: 2 },
      phone: { label: 'Teléfono', syn: ['telefono', 'tel', 'telf', 'movil', 'phone', 'whatsapp', 'telefon', 'mobile'], weight: 2 },
      contactName: { label: 'Contacto', syn: ['contacto', 'persona contacto', 'contact', 'comercial', 'persona de contacto'] , weight: 2 },
      address: { label: 'Dirección', syn: ['direccion', 'adreca', 'address', 'domicilio', 'calle'], weight: 2 },
      city: { label: 'Ciudad', syn: ['ciudad', 'poblacion', 'ciutat', 'poblacio', 'city', 'localidad', 'municipio'] },
      postalCode: { label: 'CP', syn: ['cp', 'codigo postal', 'postal', 'zip', 'codi postal', 'c p'] },
      website: { label: 'Web', syn: ['web', 'website', 'pagina web', 'url'] },
      notes: { label: 'Notas', syn: ['notas', 'observaciones', 'notes', 'comentarios'] },
    },
  },
  warehouses: {
    required: [['name']],
    fields: {
      name: { label: 'Nombre', syn: [...F.warehouse.syn.map(s => s), 'nombre almacen'], weight: 2 },
      kind: { label: 'Tipo', syn: ['tipo', 'temperatura', 'type', 'kind'] },
    },
  },
  ingredients: {
    required: [['name']],
    fields: {
      name: { label: 'Nombre', syn: [...F.ingredient.syn, ...NAME_GENERIC], weight: 1 },
      code: F.code, category: F.category, unit: F.unit, price: F.price,
      vat: { label: 'IVA', syn: ['iva', 'vat', 'iva %', 'tipo iva', 'impuesto', 'tax'] },
      supplier: { ...F.supplier, weight: 1 },
      supplierTaxId: { label: 'NIF proveedor', syn: ['nif proveedor', 'cif proveedor', 'nif'] },
      warehouse: F.warehouse,
      date: { label: 'Fecha del precio', syn: ['fecha', 'fecha precio', 'data', 'date', 'vigencia', 'desde'] },
      unitWeight: { label: 'Peso por unidad (g)', syn: ['peso unidad', 'peso medio', 'gramos unidad', 'peso por unidad', 'g ud'] },
    },
  },
  recipes: {
    required: [['name']],
    fields: {
      name: { label: 'Nombre', syn: [...F.recipe.syn, ...NAME_GENERIC], weight: 1 },
      code: F.code, category: F.category,
      salePrice: { label: 'PVP', syn: ['pvp', 'precio venta', 'precio de venta', 'sale price', 'preu venda', 'pvp con iva', 'precio carta', 'pvp sin iva'], weight: 3 },
      portions: { label: 'Raciones', syn: ['raciones', 'porciones', 'pax', 'portions', 'racions', 'n raciones', 'rendimiento'], weight: 2 },
      kind: { label: 'Tipo', syn: ['tipo', 'tipo receta', 'kind'] },
      allergens: { label: 'Alérgenos', syn: ['alergenos', 'allergens', 'al lergens', 'alergens'], weight: 2 },
      description: { label: 'Descripción', syn: ['descripcion larga', 'descripcion carta', 'description'] },
    },
  },
  recipe_lines: {
    required: [['recipe'], ['ingredient'], ['qty']],
    fields: {
      recipe: F.recipe, ingredient: F.ingredient, qty: { ...F.qty, weight: 2 }, unit: F.unit,
      wastePct: { label: '% Merma', syn: ['merma', '% merma', 'merma %', 'waste', 'perdida', 'mermes'] },
      cost: { label: 'Precio ingrediente', syn: ['precio', 'coste', 'precio unitario', 'cost', 'preu'] },
      portions: { label: 'Raciones', syn: ['raciones', 'porciones', 'pax', 'portions'] },
      salePrice: { label: 'PVP', syn: ['pvp', 'precio venta', 'sale price'] },
      category: { label: 'Familia', syn: ['familia', 'categoria', 'family'] },
    },
  },
  employees: {
    required: [['name']],
    fields: {
      name: { label: 'Nombre', syn: [...F.employee.syn, ...NAME_GENERIC, 'nombre y apellidos', 'nombre completo'], weight: 1 },
      code: { label: 'Código', syn: ['codigo', 'codigo empleado', 'n empleado', 'id empleado', 'numero empleado', 'codi'] },
      role: { label: 'Puesto', syn: ['puesto', 'rol', 'cargo', 'categoria profesional', 'role', 'position', 'lloc', 'departamento'], weight: 2 },
      contractType: { label: 'Contrato', syn: ['contrato', 'tipo contrato', 'tipo de contrato', 'contract'], weight: 2 },
      hourlyCost: { label: 'Coste hora', syn: ['coste hora', 'precio hora', 'eur hora', 'salario hora', 'hourly cost', 'coste por hora', 'cost hora'], weight: 3 },
      employerCost: { label: 'Coste empresa hora', syn: ['coste empresa', 'coste empresa hora', 'ss empresa'] },
      contractHoursWeek: { label: 'Horas semana', syn: ['horas contrato', 'horas semana', 'jornada', 'horas semanales', 'hores setmana'], weight: 2 },
    },
  },
  shifts: {
    required: [['date'], ['start'], ['end']],
    fields: {
      date: F.date, employee: { ...F.employee, syn: [...F.employee.syn, 'nombre'] },
      employeeCode: { label: 'Código empleado', syn: ['codigo empleado', 'n empleado', 'id empleado'] },
      start: { label: 'Entrada', syn: ['entrada', 'inicio', 'hora inicio', 'hora entrada', 'start', 'desde', 'de', 'start time', 'hora inici'], weight: 2 },
      end: { label: 'Salida', syn: ['salida', 'fin', 'hora fin', 'hora salida', 'end', 'hasta', 'a', 'end time', 'hora final'], weight: 2 },
      breakMinutes: { label: 'Descanso (min)', syn: ['descanso', 'pausa', 'break', 'descanso min', 'minutos descanso'] },
      role: { label: 'Puesto', syn: ['puesto', 'rol', 'role', 'cargo'] },
      service: { label: 'Servicio', syn: ['servicio', 'turno', 'service', 'shift', 'servei'] },
      hourlyCost: { label: 'Coste hora', syn: ['coste hora', 'precio hora', 'eur hora'] },
      actualHours: { label: 'Horas reales', syn: ['horas reales', 'horas trabajadas', 'horas', 'hours'] },
      location: { label: 'Local', syn: ['local', 'centro', 'tienda', 'location', 'restaurante'] },
    },
  },
  dish_sales: {
    required: [['dish'], ['qty', 'revenue']],
    fields: {
      date: F.date,
      dish: { label: 'Plato', syn: [...F.recipe.syn, 'articulo', 'producto', 'item', 'product', 'descripcion articulo', 'familia articulo'], weight: 2 },
      qty: { label: 'Unidades', syn: ['unidades', 'cantidad', 'uds', 'uds vendidas', 'vendidas', 'qty', 'quantity', 'unidades vendidas', 'n ventas'], weight: 2 },
      revenue: { label: 'Importe', syn: ['importe', 'total', 'ventas', 'facturacion', 'revenue', 'neto', 'importe neto', 'base imponible', 'venta neta', 'net sales'], weight: 2 },
      location: { label: 'Local', syn: ['local', 'centro', 'tienda', 'location'] },
    },
  },
  stock: {
    required: [['ingredient'], ['qty']],
    fields: {
      ingredient: F.ingredient,
      qty: { label: 'Cantidad contada', syn: ['stock', 'existencias', 'inventario', 'recuento', 'cantidad', 'stock actual', 'contado', 'qty', 'on hand'], weight: 2 },
      unit: F.unit, warehouse: F.warehouse,
      date: { label: 'Fecha', syn: ['fecha', 'fecha recuento', 'fecha inventario', 'date'] },
    },
  },
}

/** Pistas que inclinan la balanza cuando las columnas son parecidas. */
const HINTS: Record<Entity, string[]> = {
  suppliers: ['proveedor', 'proveedores', 'suppliers', 'proveidors'],
  warehouses: ['almacen', 'almacenes', 'magatzems'],
  ingredients: ['ingredientes', 'productos', 'articulos', 'catalogo', 'tarifa', 'precios', 'materias primas', 'ingredients'],
  recipes: ['recetas', 'platos', 'carta', 'receptes', 'recipes', 'menu'],
  recipe_lines: ['escandallos', 'escandallo', 'fichas', 'composicion', 'lineas receta'],
  employees: ['empleados', 'personal', 'plantilla', 'trabajadores', 'employees', 'equipo'],
  shifts: ['turnos', 'cuadrante', 'horarios', 'fichajes', 'shifts', 'torns'],
  dish_sales: ['ventas', 'tpv', 'ventas por articulo', 'sales', 'vendes'],
  stock: ['inventario', 'stock', 'recuento', 'existencias'],
}

export interface ColumnMap { index: number; header: string; field: string | null; confidence: number }
export interface Recognized {
  file: string; sheet: string; entity: Entity | null; headerRow: number; columns: ColumnMap[]
  rows: Cell[][]; score: number; alternatives: { entity: Entity; score: number }[]
}

const cleanHeader = (v: Cell) => norm(v).replace(/[()[\]{}:;.,/\\_*#º°€$%+-]+/g, ' ').replace(/\s+/g, ' ').trim()

function fieldScore(header: string, f: FieldDef): number {
  if (!header) return 0
  let best = 0
  for (const s of f.syn) {
    if (header === s) return 3
    // Palabra completa dentro de la cabecera: "precio kg (€)" contiene "precio".
    if (s.length >= 3 && (` ${header} `).includes(` ${s} `)) best = Math.max(best, s.includes(' ') ? 2.5 : 2)
  }
  return best
}

/** Columna → campo para una entidad. Cada campo se usa una sola vez. */
export function mapColumns(entity: Entity, headers: string[]): { columns: ColumnMap[]; score: number; ok: boolean } {
  const def = ENTITIES[entity]
  const cand: { col: number; field: string; s: number }[] = []
  headers.forEach((h, col) => {
    for (const [field, f] of Object.entries(def.fields)) {
      const s = fieldScore(h, f)
      if (s > 0) cand.push({ col, field, s: s * (f.weight ?? 1) })
    }
  })
  cand.sort((a, b) => b.s - a.s)
  const usedCol = new Set<number>(), usedField = new Set<string>()
  const columns: ColumnMap[] = headers.map((h, index) => ({ index, header: h, field: null, confidence: 0 }))
  let score = 0
  for (const c of cand) {
    if (usedCol.has(c.col) || usedField.has(c.field)) continue
    usedCol.add(c.col); usedField.add(c.field)
    columns[c.col].field = c.field; columns[c.col].confidence = Math.min(1, c.s / 3)
    score += c.s
  }
  const ok = def.required.every(alts => alts.some(f => usedField.has(f)))
  return { columns, score: ok ? score : 0, ok }
}

function findHeaderRow(rows: Cell[][]): number {
  let best = 0, bestHits = -1
  const allFields = Object.values(ENTITIES).flatMap(e => Object.values(e.fields))
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const cells = rows[r].map(cleanHeader).filter(Boolean)
    const textCells = rows[r].filter(c => typeof c === 'string').length
    if (textCells < 2) continue
    const hits = cells.filter(h => allFields.some(f => fieldScore(h, f) > 0)).length
    if (hits > bestHits) { best = r; bestHits = hits }
  }
  return best
}

export function recognize(t: RawTable, forced?: Entity | null): Recognized {
  const headerRow = findHeaderRow(t.rows)
  const headers = (t.rows[headerRow] ?? []).map(cleanHeader)
  const sheetName = norm(t.sheet) + ' ' + norm(t.file)
  const scored = ENTITY_ORDER.map(entity => {
    const m = mapColumns(entity, headers)
    const hint = HINTS[entity].some(h => sheetName.includes(h)) ? 4 : 0
    return { entity, ...m, score: m.ok ? m.score + hint : 0 }
  }).sort((a, b) => b.score - a.score)
  const pick = forced ? scored.find(s => s.entity === forced)! : scored[0].score > 0 ? scored[0] : null
  return {
    file: t.file, sheet: t.sheet, entity: pick ? pick.entity : null, headerRow,
    columns: pick ? pick.columns : headers.map((h, index) => ({ index, header: h, field: null, confidence: 0 })),
    rows: t.rows.slice(headerRow + 1), score: pick?.score ?? 0,
    alternatives: scored.filter(s => s.score > 0 && s.entity !== pick?.entity).slice(0, 3).map(s => ({ entity: s.entity, score: s.score })),
  }
}

/** Aplica un mapeo elegido por el usuario (columna → campo). */
export function withMapping(r: Recognized, entity: Entity, mapping: Record<number, string | null>): Recognized {
  const fields = ENTITIES[entity].fields
  return {
    ...r, entity,
    columns: r.columns.map(c => {
      const f = mapping[c.index]
      return { ...c, field: f && fields[f] ? f : null, confidence: f ? 1 : 0 }
    }),
  }
}

/** Fila → { campo: valor } según el mapeo. */
export function rowObject(columns: ColumnMap[], row: Cell[]): Record<string, Cell> {
  const o: Record<string, Cell> = {}
  for (const c of columns) if (c.field) o[c.field] = row[c.index] ?? null
  return o
}
