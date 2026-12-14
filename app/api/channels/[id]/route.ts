import { route } from '@/server/http/route'
import { channelSchema, removeChannel, updateChannel } from '@/server/services/channels'

export const dynamic = 'force-dynamic'

export const PATCH = route({ role: 'manager', body: channelSchema.partial() }, ({ ctx, params, body }) => updateChannel(ctx, Number(params.id), body))

export const DELETE = route({ role: 'manager' }, ({ ctx, params }) => removeChannel(ctx, Number(params.id)))
