// Fase 6: ficha de receta por foto o texto con IA (con un doble de la IA).
import { describe, expect, it } from 'vitest'
import { createIngredient } from '@/server/services/catalog'
import { commitImport } from '@/server/services/recipe-import'
import { normalizeAiRecipes, readRecipesWithAi } from '@/server/services/recipe-ai'
import { recipeCost } from '@/server/services/recipes'
import { testCtx } from '../helpers'

const ANSWER = {
  recipes: [{
    name: 'Tortilla de patata', portions: 4, salePrice: 12,
    procedure: [{ text: 'Pochar la patata y la cebolla' }, { text: 'Cuajar con el huevo' }],
    lines: [
      { name: 'Patata', qty: 1, unit: 'kg' },
      { name: 'Huevo', qty: 6, unit: 'ud', unitWeightG: 60 },
      { name: 'Cebolla', qty: 200, unit: 'g' },
      { name: 'Sal', qty: null, unit: null },
    ],
  }],
}
const fakeAi = (answer: any) => ({
  llm: async () => ({ content: JSON.stringify(answer), toolCalls: [], finishReason: 'stop' }),
  vision: async () => answer,
})

describe('receta por foto o texto', () => {
  it('normaliza la respuesta de la IA y avisa de lo que falta', () => {
    const [r] = normalizeAiRecipes(ANSWER, 'Texto')
    expect(r.name).toBe('Tortilla de patata')
    expect(r.portions).toBe(4)
    expect(r.lines).toHaveLength(4)
    expect(r.lines[1].unitWeightG).toBe(60)
    expect(r.lines[0].unitWeightG).toBeNull()
    expect(r.procedure).toHaveLength(2)
    expect(r.warnings.some(w => w.includes('Sal'))).toBe(true)
    expect(normalizeAiRecipes({ nada: 1 }, 'Foto')).toEqual([])
  })

  it('cruza con el catálogo y usa el peso medio por unidad', async () => {
    const ctx = testCtx()
    createIngredient(ctx, { name: 'Patata', baseUnit: 'kg', cost: 1.2 })
    const huevo = createIngredient(ctx, { name: 'Huevo', baseUnit: 'kg', cost: 3 })
    const review = await readRecipesWithAi(ctx, { text: 'Tortilla: 1 kg patata, 6 huevos, 200 g cebolla, sal' }, fakeAi(ANSWER) as any)
    const r = review.recipes[0]
    const h = r.lines.find(l => l.name === 'Huevo')!
    expect(h.action).toBe('link')
    expect(h.ingredientId).toBe(huevo.id)
    expect(h.unitMismatch).toBe(false)
    expect(h.unitWeightG).toBe(60)

    const res = commitImport(ctx, { source: 'ai', recipes: [{ ...r, lines: r.lines.map(l => ({ ...l, action: l.action })) }] })
    expect(res.recipes).toBe(1)
    expect(res.lines).toBe(3) // la sal sin cantidad se salta
    const row = ctx.db.prepare('SELECT id, source FROM recipes WHERE org_id = ? AND name = ?').get(ctx.orgId, 'Tortilla de patata') as any
    expect(row.source).toBe('ai')
    const w = ctx.db.prepare('SELECT avg_unit_weight_g FROM ingredients WHERE id = ?').get(huevo.id) as any
    expect(w.avg_unit_weight_g).toBe(60)
    // 6 huevos × 60 g = 0,36 kg × 3 €/kg = 1,08 € dentro del coste.
    const cost = recipeCost(ctx, row.id)
    expect(cost.total).toBeCloseTo(1.08 + 1.2, 2)
  })

  it('sin foto ni texto no llama a la IA', async () => {
    const ctx = testCtx()
    await expect(readRecipesWithAi(ctx, {}, fakeAi(ANSWER) as any)).rejects.toThrow()
  })
})
