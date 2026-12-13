import { openaiVision } from '@/server/adapters/openai'
import { route } from '@/server/http/route'
import { meteredLlm, meteredVision } from '@/server/services/ai-usage'
import { rateLimit } from '@/server/http/ratelimit'
import { imagesSchema, parseInvoices } from '@/server/services/onboarding'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export const POST = route({ role: 'manager', maxBody: 60_000_000, body: imagesSchema }, ({ ctx, body }) => { rateLimit(`onboarding:${ctx.orgId}`, 20, 60 * 60_000, 'Demasiadas lecturas seguidas. Espera un rato'); return parseInvoices(ctx, body, meteredVision(ctx, 'onboarding', openaiVision)) })
