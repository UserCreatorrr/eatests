// Fase 3: importador universal. Ficheros reales de ejemplo en tests/fixtures/import.
import fs from 'fs'
import path from 'path'
import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { applyImport, listBatches, previewImport, undoBatch } from '@/server/services/import'
import { recognize } from '@/server/services/import/recognize'
import { toDate, toTime } from '@/server/services/import/apply'
import { decodeText, guessSeparator } from '@/server/services/import/read'
import { testCtx } from '../helpers'

const FIX = path.join(__dirname, '..', 'fixtures', 'import')
const file = (name: string) => ({ name, dataB64: fs.readFileSync(path.join(FIX, name)).toString('base64') })
const count = (ctx: ReturnType<typeof testCtx>, table: string) => (ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE org_id = ?`).get(ctx.orgId) as any).n

describe('lectura y reconocimiento', () => {
  it('detecta separador y codificación de CSV españoles', () => {
    expect(guessSeparator('a;b;c\n1;2;3')).toBe(';')
    expect(decodeText(Buffer.from('Poblaci\xf3n;Tel\xe9fono', 'latin1'))).toContain('Población')
  })

  it('reconoce tablas por sus cabeceras', () => {
    const t = (rows: any[][], sheet = 'Hoja1') => recognize({ file: 'x.xlsx', sheet, rows })
    expect(t([['Proveedor', 'NIF', 'Email'], ['A', 'B1', 'a@b.c']]).entity).toBe('suppliers')
    expect(t([['codi', 'descr', 'defecte', 'cost'], ['1', 'Tomate', 'kg', 2]]).entity).toBe('ingredients')
    expect(t([['Receta', 'Ingrediente', 'Cantidad', 'Unidad'], ['A', 'B', 1, 'g']]).entity).toBe('recipe_lines')
    expect(t([['Fecha', 'Empleado', 'Entrada', 'Salida'], ['01/12/2026', 'Ana', '9:00', '17:00']]).entity).toBe('shifts')
    expect(t([['Articulo', 'Unidades', 'Importe'], ['Café', 3, 4.5]], 'Ventas').entity).toBe('dish_sales')
    // Título y filas en blanco antes de la cabecera.
    const r = t([['Tarifa 2026'], ['Producto', 'Precio', 'Unidad'], ['Sal', '0,80', 'kg']])
    expect(r.entity).toBe('ingredients'); expect(r.headerRow).toBe(1)
  })

  it('normaliza fechas y horas de cualquier forma', () => {
    expect(toDate('01/12/2026')).toBe('2026-12-01')
    expect(toDate('2026-12-01 10:00')).toBe('2026-12-01')
    expect(toDate(46357)).toBe('2026-12-01')
    expect(toTime('9:00')).toBe('09:00')
    expect(toTime('17.30')).toBe('17:30')
    expect(toTime(0.375)).toBe('09:00')
    expect(toTime('9h')).toBe('09:00')
  })
})

describe('importar de verdad', () => {
  it('la vista previa no guarda nada y coincide con lo que se aplica', async () => {
    const ctx = testCtx()
    const input = { files: [file('proveedores.csv'), file('tspoonlab-ingredientes.csv')] }
    const pre = await previewImport(ctx, input)
    expect(count(ctx, 'suppliers')).toBe(0)
    expect(count(ctx, 'ingredients')).toBe(0)
    const done = await applyImport(ctx, input)
    expect(done.totals).toEqual(pre.totals)
    expect(done.batchId).toBeGreaterThan(0)
  })

  it('proveedores e ingredientes de tSpoonLab: enlaza, convierte precios y avisa', async () => {
    const ctx = testCtx()
    const r = await applyImport(ctx, { files: [file('tspoonlab-ingredientes.csv'), file('proveedores.csv')] })
    // Los proveedores se aplican antes aunque el fichero venga después.
    expect(r.tables[0].entity).toBe('suppliers')
    const sup = r.tables[0]
    expect(sup.result.counts.create).toBe(2)
    expect(sup.result.warnings.join(' ')).toMatch(/Email no válido/)
    const ing = (n: string) => ctx.db.prepare('SELECT i.*, s.name AS sup FROM ingredients i LEFT JOIN suppliers s ON s.id = i.supplier_id WHERE i.org_id = ? AND i.name = ?').get(ctx.orgId, n) as any
    expect(ing('Tomate pera')).toMatchObject({ code: 'T01', base_unit: 'kg', cost: 2.4, sup: 'Frutas García', vat_rate: 10 })
    expect(ing('Huevos')).toMatchObject({ base_unit: 'ud', cost: 0.3, sup: 'Granja Nova' })   // 3,60 €/docena → 0,30 €/ud
    expect(ing('Producto raro').base_unit).toBe('kg')
    expect(r.tables[1].result.warnings.join(' ')).toMatch(/Unidad "cajas" no reconocida/)
    expect(count(ctx, 'price_observations')).toBe(4)
  })

  it('reimportar el mismo fichero no duplica y detecta cambios de precio', async () => {
    const ctx = testCtx()
    await applyImport(ctx, { files: [file('tspoonlab-ingredientes.csv')] })
    const again = await previewImport(ctx, { files: [file('tspoonlab-ingredientes.csv')] })
    expect(again.totals.create).toBe(0)
    expect(again.totals.skip).toBe(4)
    const csv = fs.readFileSync(path.join(FIX, 'tspoonlab-ingredientes.csv'), 'utf8').replace('2,40', '2,90')
    const changed = await applyImport(ctx, { files: [{ name: 'tspoonlab-ingredientes.csv', dataB64: Buffer.from(csv).toString('base64') }] })
    expect(changed.totals.update).toBe(1)
    expect((ctx.db.prepare("SELECT cost FROM ingredients WHERE name = 'Tomate pera'").get() as any).cost).toBe(2.9)
  })

  it('escandallos: crea recetas, ingredientes que faltan y líneas; sin duplicar al repetir', async () => {
    const ctx = testCtx()
    await applyImport(ctx, { files: [file('tspoonlab-ingredientes.csv')] })
    const r = await applyImport(ctx, { files: [file('escandallos.csv')] })
    expect(r.tables[0].entity).toBe('recipe_lines')
    expect(count(ctx, 'recipes')).toBe(2)
    expect(count(ctx, 'recipe_lines')).toBe(4)
    const patata = ctx.db.prepare("SELECT base_unit FROM ingredients WHERE name = 'Patata'").get() as any
    expect(patata.base_unit).toBe('kg')
    expect((ctx.db.prepare("SELECT sale_price FROM recipes WHERE name = 'Tortilla de patatas'").get() as any).sale_price).toBe(12)
    const again = await applyImport(ctx, { files: [file('escandallos.csv')] })
    expect(again.totals.create).toBe(0)
    expect(count(ctx, 'recipe_lines')).toBe(4)
  })

  it('turnos: da de alta empleados nuevos y una fila mala no tumba el lote', async () => {
    const ctx = testCtx()
    const r = await applyImport(ctx, { files: [file('cuadrante.csv')] })
    expect(r.tables[0].result.counts).toMatchObject({ create: 2, error: 1 })
    expect(r.tables[0].result.rows.find(x => x.status === 'error')!.reason).toMatch(/fecha/)
    expect(count(ctx, 'employees')).toBe(2)
    expect(count(ctx, 'shifts')).toBe(2)
  })

  it('ventas del TPV: enlaza con recetas y usa la fecha indicada', async () => {
    const ctx = testCtx()
    await applyImport(ctx, { files: [file('tspoonlab-ingredientes.csv')] })
    await applyImport(ctx, { files: [file('escandallos.csv')] })
    const r = await applyImport(ctx, { files: [file('ventas-tpv.csv')], defaultDate: '2026-12-01' })
    expect(r.tables[0].entity).toBe('dish_sales')
    const rows = ctx.db.prepare('SELECT dish_name, recipe_id, qty, revenue, sale_date FROM dish_sales WHERE org_id = ? ORDER BY id').all(ctx.orgId) as any[]
    expect(rows).toHaveLength(3)
    expect(rows[0].recipe_id).toBeTruthy()
    expect(rows[2].recipe_id).toBeNull()
    expect(rows.every(x => x.sale_date === '2026-12-01')).toBe(true)
    expect(r.tables[0].result.warnings.join(' ')).toMatch(/Sin receta para "Café"/)
  })

  it('Excel con varias hojas y el usuario corrige una columna', async () => {
    const ctx = testCtx()
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Nombre', 'NIF', 'Mail'], ['Lácteos Sol', 'B11111111', 'sol@lacteos.es']]), 'Proveedores')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Nombre', 'Puesto', 'Coste hora'], ['Marta', 'Jefa de cocina', 15]]), 'Personal')
    const dataB64 = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })).toString('base64')
    const pre = await previewImport(ctx, { files: [{ name: 'datos.xlsx', dataB64 }] })
    const sheets = Object.fromEntries(pre.tables.map(t => [t.sheet, t.entity]))
    expect(sheets).toEqual({ Proveedores: 'suppliers', Personal: 'employees' })
    // El usuario dice que la columna "Puesto" no se use.
    const r = await applyImport(ctx, { files: [{ name: 'datos.xlsx', dataB64 }], choices: { 'datos.xlsx::Personal': { mapping: { '0': 'name', '1': null, '2': 'hourlyCost' } } } })
    expect(r.totals.create).toBe(2)
    expect(ctx.db.prepare('SELECT role, hourly_cost FROM employees WHERE org_id = ?').get(ctx.orgId)).toEqual({ role: null, hourly_cost: 15 })
  })

  it('deshacer: borra lo creado y devuelve lo cambiado a como estaba', async () => {
    const ctx = testCtx()
    const first = await applyImport(ctx, { files: [file('tspoonlab-ingredientes.csv')] })
    const csv = fs.readFileSync(path.join(FIX, 'tspoonlab-ingredientes.csv'), 'utf8').replace('2,40', '2,90')
    const second = await applyImport(ctx, { files: [{ name: 'v2.csv', dataB64: Buffer.from(csv).toString('base64') }, file('escandallos.csv')] })
    expect(listBatches(ctx)).toHaveLength(2)
    const out = undoBatch(ctx, second.batchId!)
    expect(out.restored).toBe(1)
    expect((ctx.db.prepare("SELECT cost FROM ingredients WHERE name = 'Tomate pera'").get() as any).cost).toBe(2.4)
    expect(count(ctx, 'recipes')).toBe(0)
    expect(count(ctx, 'recipe_lines')).toBe(0)
    expect(ctx.db.prepare("SELECT 1 FROM ingredients WHERE name = 'Patata'").get()).toBeUndefined()
    expect(() => undoBatch(ctx, second.batchId!)).toThrow(/ya se deshizo/)
    undoBatch(ctx, first.batchId!)
    expect(count(ctx, 'ingredients')).toBe(0)
    expect(count(ctx, 'suppliers')).toBe(0)
  })

  it('cada organización solo ve y deshace lo suyo', async () => {
    const a = testCtx(undefined, 'A')
    const b = testCtx(a.db, 'B')
    const r = await applyImport(a, { files: [file('proveedores.csv')] })
    expect(listBatches(b)).toHaveLength(0)
    expect(() => undoBatch(b, r.batchId!)).toThrow(/no encontrada/)
  })
})
