import { route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { sendExistingOrder, sendExistingSchema } from '@/server/services/messaging'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Envía (o reenvía) el pedido que ya existe. No crea otro.
export const POST = route({ role: 'manager', body: sendExistingSchema }, ({ ctx, body, params }) => {
  rateLimit(`order-send:${ctx.orgId}`, 60, 60 * 60_000, 'Demasiados envíos seguidos. Espera un rato')
  return sendExistingOrder(ctx, Number(params.id), body)
})
