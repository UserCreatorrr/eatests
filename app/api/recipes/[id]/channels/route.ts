import { route } from '@/server/http/route'
import { channelPriceSchema, recipeChannels, setChannelPrice } from '@/server/services/channels'

export const dynamic = 'force-dynamic'

export const GET = route({}, ({ ctx, params }) => recipeChannels(ctx, Number(params.id)))

export const PUT = route({ role: 'manager', body: channelPriceSchema }, ({ ctx, params, body }) => setChannelPrice(ctx, Number(params.id), body))
