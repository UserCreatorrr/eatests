import { openaiVision } from '@/server/adapters/openai'
import { route } from '@/server/http/route'
import { meteredLlm, meteredVision } from '@/server/services/ai-usage'
import { rateLimit } from '@/server/http/ratelimit'
import { imagesSchema, parseMenu } from '@/server/services/onboarding'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export const POST = route({ role: 'manager', maxBody: 60_000_000, body: imagesSchema }, ({ ctx, body }) => { rateLimit(`onboarding:${ctx.orgId}`, 20, 60 * 60_000, 'Demasiadas lecturas seguidas. Espera un rato'); return parseMenu(ctx, body, meteredVision(ctx, 'onboarding', openaiVision)) })
