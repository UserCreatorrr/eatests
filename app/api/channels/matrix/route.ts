import { route } from '@/server/http/route'
import { channelMatrix } from '@/server/services/channels'

export const dynamic = 'force-dynamic'

export const GET = route({}, ({ ctx }) => channelMatrix(ctx))
