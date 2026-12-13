import { route } from '@/server/http/route'
import { listMembers } from '@/server/services/accounts'

export const dynamic = 'force-dynamic'

export const GET = route({}, ({ ctx }) => listMembers(ctx))
