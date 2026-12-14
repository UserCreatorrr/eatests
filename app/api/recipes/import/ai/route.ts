import { AiNotConfiguredError, openaiLlm, openaiVision } from '@/server/adapters/openai'
import { route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { meteredLlm, meteredVision } from '@/server/services/ai-usage'
import { aiRecipeSchema, readRecipesWithAi } from '@/server/services/recipe-ai'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export const POST = route({ role: 'manager', maxBody: 60_000_000, body: aiRecipeSchema }, ({ ctx, body }) => {
  if (!process.env.OPENAI_API_KEY) throw new AiNotConfiguredError()
  rateLimit(`recipe-ai:${ctx.orgId}`, 40, 60 * 60_000, 'Demasiadas lecturas seguidas. Espera un rato')
  return readRecipesWithAi(ctx, body, { llm: meteredLlm(ctx, 'recipe-ai', openaiLlm), vision: meteredVision(ctx, 'recipe-ai', openaiVision) })
})
