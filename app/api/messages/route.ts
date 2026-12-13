import { z } from 'zod'
import { route } from '@/server/http/route'
import { listOutbox } from '@/server/services/outbox'

export const dynamic = 'force-dynamic'

// "Mensajes enviados": lo que ha salido de la cuenta y si llegó a salir.
export const GET = route({ role: 'manager', query: z.object({ refType: z.string().max(40).optional(), refId: z.string().max(40).optional() }) }, ({ ctx, query }) =>
  ({ data: listOutbox(ctx.db, ctx.orgId, { ref: query.refType && query.refId ? { type: query.refType, id: query.refId } : undefined }) }))
