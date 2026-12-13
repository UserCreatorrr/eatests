import { route } from '@/server/http/route'
import { getOrder } from '@/server/services/purchasing'
import { orderMessages } from '@/server/services/messaging'

export const dynamic = 'force-dynamic'

// Lo enviado al proveedor (con su estado de entrega) y lo que ha contestado.
export const GET = route({}, ({ ctx, params }) => { getOrder(ctx, Number(params.id)); return { data: orderMessages(ctx, Number(params.id)) } })
