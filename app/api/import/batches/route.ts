import { route } from '@/server/http/route'
import { listBatches } from '@/server/services/import'

export const dynamic = 'force-dynamic'

export const GET = route({ role: 'manager' }, ({ ctx }) => ({ data: listBatches(ctx) }))
