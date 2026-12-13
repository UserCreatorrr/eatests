import { route } from '@/server/http/route'
import { commitImport, commitSchema } from '@/server/services/recipe-import'

export const dynamic = 'force-dynamic'

export const POST = route({ role: 'manager', maxBody: 20_000_000, body: commitSchema }, ({ ctx, body }) => commitImport(ctx, body))
