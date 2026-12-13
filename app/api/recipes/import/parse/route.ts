import { route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { parseSchema, parseSheets } from '@/server/services/recipe-import'

export const dynamic = 'force-dynamic'

export const POST = route({ role: 'manager', maxBody: 20_000_000, body: parseSchema }, ({ ctx, body }) => { rateLimit(`recipe-import:${ctx.orgId}`, 30, 60 * 60_000, 'Demasiadas importaciones seguidas. Espera un rato'); return parseSheets(ctx, body) })
