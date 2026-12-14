// Ficha de receta por foto o por texto: la IA la lee y la deja en el mismo
// formato que una hoja de Excel, para pasar por la misma revisión y el mismo
// guardado (commitImport). La IA solo lee: nada se guarda sin revisar.
import { z } from 'zod'
import type { Llm, VisionJson } from '@/server/adapters/openai'
import type { ImportedLine, ImportedRecipe, ProcedureStep } from '@/server/domain/recipe-import'
import { parseNumber } from '@/server/domain/text'
import { ValidationError } from '@/server/domain/errors'
import type { Ctx } from '@/server/http/context'
import { reviewRecipes } from './recipe-import'

export const aiRecipeSchema = z.object({
  images: z.array(z.string().regex(/^data:(image\/[a-z+.-]+|application\/pdf);base64,/, 'Formato de archivo no admitido').max(12_000_000)).max(6).optional().default([]),
  text: z.string().trim().max(20_000).optional().default(''),
}).refine(d => d.images.length > 0 || d.text.length > 0, 'Sube una foto o pega el texto de la receta')

export const PROMPT = `Eres un jefe de cocina que pasa fichas técnicas de recetas a una base de datos.
Te doy una o varias fotos, un PDF o un texto con una o más recetas. Devuelve SOLO este JSON:
{"recipes":[{"name":string,"code":string|null,"family":string|null,"portions":number|null,"gramsPerPortion":number|null,"salePrice":number|null,
"description":string|null,"allergens":string|null,"conservation":string|null,"regeneration":string|null,"notes":string|null,
"procedure":[{"step":string|null,"text":string,"time":string|null,"temperature":string|null}],
"lines":[{"name":string,"qty":number|null,"unit":"kg"|"g"|"l"|"ml"|"ud"|"docena"|null,"wastePct":number|null,"price":number|null,"unitWeightG":number|null,"note":string|null}]}]}
Reglas:
- Una entrada en "recipes" por cada receta distinta. No juntes recetas.
- "lines" son los ingredientes con su cantidad NETA para el total de la receta (no por ración salvo que la ficha sea de 1 ración).
- Unidades: pasa "gr", "grs" a "g"; "cc" a "ml"; "unidad", "u", "pieza", "diente" a "ud"; "cucharada" ≈ 15 ml o 15 g, "cucharadita" ≈ 5. Si es "al gusto" o "c/s", qty null.
- No inventes cantidades ni precios. "price" solo si la ficha da el precio de compra en €/kg, €/l o €/ud.
- "unitWeightG": SOLO cuando la unidad es "ud", el peso medio aproximado de una unidad en gramos (1 huevo 60, 1 diente de ajo 5, 1 limón 120, 1 cebolla 150). Si no aplica, null.
- "wastePct": merma en % si la ficha la indica (0 a 95), si no null.
- "salePrice": precio de venta por ración si aparece.
- Los nombres de ingrediente en singular y sin la cantidad ("Cebolla", no "2 cebollas").
- Si no ves ninguna receta, devuelve {"recipes":[]}.`

const UNITS = new Set(['kg', 'g', 'l', 'ml', 'ud', 'docena'])
const str = (v: unknown, max = 4000): string | null => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max))
const num = (v: unknown): number | null => { const n = typeof v === 'number' ? v : parseNumber(v); return n != null && Number.isFinite(n) ? n : null }
const pos = (v: unknown): number | null => { const n = num(v); return n != null && n > 0 ? n : null }

/** Pasa la respuesta de la IA a recetas como las del Excel, descartando lo que no tiene sentido. */
export function normalizeAiRecipes(raw: any, label: string): ImportedRecipe[] {
  const list = Array.isArray(raw?.recipes) ? raw.recipes : []
  return list.slice(0, 30).map((r: any, i: number): ImportedRecipe => {
    const warnings: string[] = ['Leída con IA: revisa cantidades y unidades antes de guardar.']
    const lines: ImportedLine[] = (Array.isArray(r?.lines) ? r.lines : []).slice(0, 200).flatMap((l: any): ImportedLine[] => {
      const name = str(l?.name, 160)
      if (!name) return []
      const unit = str(l?.unit, 20)?.toLowerCase() ?? null
      const qty = pos(l?.qty)
      const waste = num(l?.wastePct)
      if (qty == null) warnings.push(`«${name}» sin cantidad: complétala o no se guardará.`)
      return [{
        name, unit: unit && UNITS.has(unit) ? unit : unit, grossQty: null, netQty: qty,
        wastePct: waste != null && waste >= 0 && waste <= 95 ? waste : null,
        price: pos(l?.price), supplier: null, allergen: null, note: str(l?.note, 500),
        unitWeightG: unit === 'ud' ? pos(l?.unitWeightG) : null,
      }]
    })
    const procedure: ProcedureStep[] = (Array.isArray(r?.procedure) ? r.procedure : []).slice(0, 60)
      .map((p: any, j: number) => ({ step: str(p?.step, 20) ?? String(j + 1), stage: null, text: str(p?.text, 2000), time: str(p?.time, 60), temperature: str(p?.temperature, 60), equipment: null, control: null }))
      .filter((p: ProcedureStep) => p.text)
    const name = str(r?.name, 160)
    if (!name) warnings.push('Sin nombre: ponle uno antes de guardar.')
    if (!lines.length) warnings.push('No se han encontrado ingredientes.')
    const portions = pos(r?.portions)
    return {
      sheet: list.length > 1 ? `${label} · receta ${i + 1}` : label,
      name, code: str(r?.code, 40), family: str(r?.family, 80),
      portions: portions ? Math.max(1, Math.round(portions)) : null, netYield: null,
      gramsPerPortion: pos(r?.gramsPerPortion), salePrice: pos(r?.salePrice),
      description: str(r?.description), allergens: str(r?.allergens, 500), conservation: str(r?.conservation, 1000), regeneration: str(r?.regeneration, 1000), notes: str(r?.notes),
      procedure, lines, warnings,
    }
  })
}

export async function readRecipesWithAi(ctx: Ctx, input: unknown, ai: { llm: Llm; vision: VisionJson }) {
  const d = aiRecipeSchema.parse(input)
  let raw: any
  if (d.images.length) {
    const prompt = d.text ? `${PROMPT}\n\nNotas del cocinero sobre estas fotos:\n${d.text}` : PROMPT
    raw = await ai.vision(prompt, d.images, { maxTokens: 6000 })
  } else {
    const r = await ai.llm({ json: true, maxTokens: 6000, temperature: 0.1, messages: [{ role: 'system', content: PROMPT }, { role: 'user', content: d.text }] })
    try { raw = JSON.parse(r.content || '{}') } catch { raw = {} }
  }
  const parsed = normalizeAiRecipes(raw, d.images.length ? 'Foto' : 'Texto')
  if (!parsed.length) throw new ValidationError('No he encontrado ninguna receta. Prueba con una foto más nítida o pega el texto.')
  return reviewRecipes(ctx, parsed)
}
