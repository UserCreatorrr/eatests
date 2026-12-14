// Canales de venta y precio por canal de cada plato.
import { z } from 'zod'
import { channelResult, type ChannelResult } from '@/server/domain/channels'
import { ConflictError, NotFoundError } from '@/server/domain/errors'
import type { Ctx } from '@/server/http/context'
import { getRecipe, listRecipes, recipeCosts } from './recipes'

export interface Channel { id: number; name: string; commission_pct: number; sort_order: number; active: number }

const DEFAULTS: [string, number][] = [['Sala', 0], ['Delivery', 30], ['Catering', 0]]

export function listChannels(ctx: Ctx, opts: { includeInactive?: boolean } = {}): Channel[] {
  const q = () => ctx.db.prepare(`SELECT id, name, commission_pct, sort_order, active FROM sales_channels WHERE org_id = ? ${opts.includeInactive ? '' : 'AND active = 1'} ORDER BY sort_order, id`).all(ctx.orgId) as Channel[]
  let rows = q()
  // Cuentas nuevas (creadas después de la migración): se les dan los tres de siempre.
  if (!rows.length && !(ctx.db.prepare('SELECT 1 FROM sales_channels WHERE org_id = ? LIMIT 1').get(ctx.orgId))) {
    const ins = ctx.db.prepare('INSERT INTO sales_channels (org_id, name, commission_pct, sort_order) VALUES (?, ?, ?, ?)')
    ctx.db.transaction(() => DEFAULTS.forEach(([n, c], i) => ins.run(ctx.orgId, n, c, i + 1)))()
    rows = q()
  }
  return rows
}

export const channelSchema = z.object({
  name: z.string().trim().min(1, 'Ponle nombre al canal').max(60),
  commissionPct: z.number().min(0, 'La comisión no puede ser negativa').max(99, 'La comisión tiene que ser menor del 100%'),
  active: z.boolean().optional(),
})

function getChannel(ctx: Ctx, id: number): Channel {
  const c = ctx.db.prepare('SELECT id, name, commission_pct, sort_order, active FROM sales_channels WHERE org_id = ? AND id = ?').get(ctx.orgId, id) as Channel | undefined
  if (!c) throw new NotFoundError('Canal no encontrado')
  return c
}

function assertName(ctx: Ctx, name: string, exceptId?: number) {
  const dup = ctx.db.prepare('SELECT id FROM sales_channels WHERE org_id = ? AND name = ? COLLATE NOCASE').get(ctx.orgId, name) as { id: number } | undefined
  if (dup && dup.id !== exceptId) throw new ConflictError(`Ya existe el canal "${name}"`)
}

export function createChannel(ctx: Ctx, input: unknown): Channel {
  const d = channelSchema.parse(input)
  listChannels(ctx)
  assertName(ctx, d.name)
  const max = (ctx.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM sales_channels WHERE org_id = ?').get(ctx.orgId) as { m: number }).m
  const r = ctx.db.prepare('INSERT INTO sales_channels (org_id, name, commission_pct, sort_order) VALUES (?, ?, ?, ?)').run(ctx.orgId, d.name, d.commissionPct, max + 1)
  return getChannel(ctx, Number(r.lastInsertRowid))
}

export function updateChannel(ctx: Ctx, id: number, input: unknown): Channel {
  getChannel(ctx, id)
  const d = channelSchema.partial().parse(input)
  if (d.name) assertName(ctx, d.name, id)
  const sets: string[] = [], vals: unknown[] = []
  if (d.name !== undefined) { sets.push('name = ?'); vals.push(d.name) }
  if (d.commissionPct !== undefined) { sets.push('commission_pct = ?'); vals.push(d.commissionPct) }
  if (d.active !== undefined) { sets.push('active = ?'); vals.push(d.active ? 1 : 0) }
  if (sets.length) ctx.db.prepare(`UPDATE sales_channels SET ${sets.join(', ')} WHERE org_id = ? AND id = ?`).run(...vals, ctx.orgId, id)
  return getChannel(ctx, id)
}

/** Borra el canal y sus precios. Si es el último, se desactiva para no quedarse sin ninguno. */
export function removeChannel(ctx: Ctx, id: number): { deleted: boolean } {
  getChannel(ctx, id)
  const n = (ctx.db.prepare('SELECT COUNT(*) AS n FROM sales_channels WHERE org_id = ?').get(ctx.orgId) as { n: number }).n
  if (n <= 1) { ctx.db.prepare('UPDATE sales_channels SET active = 0 WHERE org_id = ? AND id = ?').run(ctx.orgId, id); return { deleted: false } }
  ctx.db.prepare('DELETE FROM sales_channels WHERE org_id = ? AND id = ?').run(ctx.orgId, id)
  return { deleted: true }
}

export const channelPriceSchema = z.object({
  channelId: z.number().int().positive(),
  price: z.number().min(0).max(100000).nullable(),
  packagingCost: z.number().min(0).max(10000).nullable().optional(),
})

export function setChannelPrice(ctx: Ctx, recipeId: number, input: unknown) {
  const d = channelPriceSchema.parse(input)
  getRecipe(ctx, recipeId); getChannel(ctx, d.channelId)
  const pack = d.packagingCost ?? null
  if (d.price == null && pack == null) {
    ctx.db.prepare('DELETE FROM recipe_channel_prices WHERE org_id = ? AND recipe_id = ? AND channel_id = ?').run(ctx.orgId, recipeId, d.channelId)
  } else {
    ctx.db.prepare(`INSERT INTO recipe_channel_prices (org_id, recipe_id, channel_id, price, packaging_cost) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT (org_id, recipe_id, channel_id) DO UPDATE SET price = excluded.price, packaging_cost = excluded.packaging_cost, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
      .run(ctx.orgId, recipeId, d.channelId, d.price, pack)
  }
  return recipeChannels(ctx, recipeId)
}

export interface DishChannels {
  id: number; name: string; category: string | null; salePrice: number | null; costPerPortion: number; incomplete: number
  channels: (ChannelResult & { channelId: number; ownPrice: number | null; packagingCost: number | null })[]
}

function overrides(ctx: Ctx) {
  const rows = ctx.db.prepare('SELECT recipe_id, channel_id, price, packaging_cost FROM recipe_channel_prices WHERE org_id = ?').all(ctx.orgId) as { recipe_id: number; channel_id: number; price: number | null; packaging_cost: number | null }[]
  return new Map(rows.map(r => [`${r.recipe_id}:${r.channel_id}`, r]))
}

/** Tabla de platos por canal: precio, comisión, lo que se cobra, coste, margen y food cost. */
export function channelMatrix(ctx: Ctx): { channels: Channel[]; dishes: DishChannels[] } {
  const channels = listChannels(ctx)
  const costs = recipeCosts(ctx)
  const ov = overrides(ctx)
  const dishes = listRecipes(ctx, { kind: 'dish' }).map(r => {
    const c = costs.get(r.id)
    const costPerPortion = c?.perPortion ?? 0
    return {
      id: r.id, name: r.name, category: r.category, salePrice: r.sale_price, costPerPortion, incomplete: c?.incomplete ?? 0,
      channels: channels.map(ch => {
        const o = ov.get(`${r.id}:${ch.id}`)
        return { channelId: ch.id, ownPrice: o?.price ?? null, packagingCost: o?.packaging_cost ?? null,
          ...channelResult({ costPerPortion, basePrice: r.sale_price, commissionPct: ch.commission_pct, price: o?.price, packagingCost: o?.packaging_cost }) }
      }),
    }
  })
  return { channels, dishes }
}

export function recipeChannels(ctx: Ctx, recipeId: number): DishChannels {
  const d = channelMatrix(ctx).dishes.find(x => x.id === recipeId)
  if (!d) throw new NotFoundError('Plato no encontrado')
  return d
}
