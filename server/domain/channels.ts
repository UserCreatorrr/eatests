// Precio y food cost de un plato en un canal. La comisión (plataforma de
// delivery, agencia de catering) se descuenta del precio; el envase se suma
// al coste. El food cost se mide sobre lo que de verdad cobra la cocina.
import { foodCostPct } from './costing'

export interface ChannelResult {
  price: number | null       // precio de venta en el canal
  inherited: boolean         // true si usa el PVP general del plato
  commission: number | null  // € que se queda el canal
  net: number | null         // lo que cobra la cocina
  cost: number               // coste por ración + envase
  margin: number | null      // net - cost
  foodCostPct: number | null // cost / net
}

const r2 = (n: number) => Math.round(n * 100) / 100

export function channelResult(a: { costPerPortion: number; basePrice: number | null; commissionPct: number; price?: number | null; packagingCost?: number | null }): ChannelResult {
  const own = a.price != null && a.price >= 0
  const price = own ? a.price! : a.basePrice
  const cost = r2(a.costPerPortion + (a.packagingCost ?? 0))
  if (price == null || price <= 0) return { price: price ?? null, inherited: !own, commission: null, net: null, cost, margin: null, foodCostPct: null }
  const commission = r2(price * a.commissionPct / 100)
  const net = r2(price - commission)
  return { price, inherited: !own, commission, net, cost, margin: r2(net - cost), foodCostPct: foodCostPct(cost, net) }
}
