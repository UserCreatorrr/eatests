import { z } from 'zod'
import { route } from '@/server/http/route'
import { channelSchema, createChannel, listChannels } from '@/server/services/channels'

export const dynamic = 'force-dynamic'

export const GET = route({ query: z.object({ all: z.string().optional() }) }, ({ ctx, query }) => ({ data: listChannels(ctx, { includeInactive: query.all === '1' }) }))

export const POST = route({ role: 'manager', body: channelSchema }, ({ ctx, body }) => createChannel(ctx, body))
