// Fase 6: precio y food cost por canal.
import { describe, expect, it } from 'vitest'
import { channelResult } from '@/server/domain/channels'
import { createIngredient } from '@/server/services/catalog'
import { channelMatrix, createChannel, listChannels, removeChannel, setChannelPrice, updateChannel } from '@/server/services/channels'
import { addLine, createRecipe } from '@/server/services/recipes'
import { testCtx } from '../helpers'

describe('cálculo por canal', () => {
  it('descuenta la comisión y suma el envase', () => {
    const r = channelResult({ costPerPortion: 3, basePrice: 12, commissionPct: 30, price: 14, packagingCost: 0.5 })
    expect(r.inherited).toBe(false)
    expect(r.commission).toBe(4.2)
    expect(r.net).toBe(9.8)
    expect(r.cost).toBe(3.5)
    expect(r.margin).toBe(6.3)
    expect(r.foodCostPct).toBeCloseTo(35.71, 2)
  })
  it('sin precio propio usa el PVP general', () => {
    const r = channelResult({ costPerPortion: 3, basePrice: 12, commissionPct: 0 })
    expect(r.inherited).toBe(true)
    expect(r.price).toBe(12)
    expect(r.foodCostPct).toBe(25)
  })
  it('sin ningún precio no inventa food cost', () => {
    expect(channelResult({ costPerPortion: 3, basePrice: null, commissionPct: 30 }).foodCostPct).toBeNull()
  })
})

describe('canales de una cuenta', () => {
  it('da los tres de siempre y deja editarlos', () => {
    const ctx = testCtx()
    const chs = listChannels(ctx)
    expect(chs.map(c => c.name)).toEqual(['Sala', 'Delivery', 'Catering'])
    const glovo = createChannel(ctx, { name: 'Glovo', commissionPct: 35 })
    expect(listChannels(ctx)).toHaveLength(4)
    expect(updateChannel(ctx, glovo.id, { commissionPct: 32 }).commission_pct).toBe(32)
    expect(() => createChannel(ctx, { name: 'glovo', commissionPct: 1 })).toThrow()
    expect(removeChannel(ctx, glovo.id).deleted).toBe(true)
  })

  it('calcula la tabla de platos por canal', () => {
    const ctx = testCtx()
    const ing = createIngredient(ctx, { name: 'Ternera', baseUnit: 'kg', cost: 20 })
    const r = createRecipe(ctx, { name: 'Hamburguesa', portions: 1, salePrice: 12 })
    addLine(ctx, r.id, { ingredientId: ing.id, qty: 150, unit: 'g' })
    const delivery = listChannels(ctx).find(c => c.name === 'Delivery')!
    setChannelPrice(ctx, r.id, { channelId: delivery.id, price: 14, packagingCost: 0.4 })

    const m = channelMatrix(ctx)
    const d = m.dishes.find(x => x.id === r.id)!
    expect(d.costPerPortion).toBe(3)
    const sala = d.channels.find(c => c.channelId === m.channels[0].id)!
    expect(sala.price).toBe(12); expect(sala.foodCostPct).toBe(25)
    const del = d.channels.find(c => c.channelId === delivery.id)!
    expect(del.ownPrice).toBe(14); expect(del.net).toBe(9.8); expect(del.cost).toBe(3.4)

    // Quitar el precio propio vuelve al PVP general.
    setChannelPrice(ctx, r.id, { channelId: delivery.id, price: null, packagingCost: null })
    const back = channelMatrix(ctx).dishes[0].channels.find(c => c.channelId === delivery.id)!
    expect(back.inherited).toBe(true); expect(back.price).toBe(12)
  })
})
