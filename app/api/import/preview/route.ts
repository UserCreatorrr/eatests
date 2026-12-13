import { openaiLlm, openaiVision } from '@/server/adapters/openai'
import { route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { meteredLlm, meteredVision } from '@/server/services/ai-usage'
import { importSchema, previewImport } from '@/server/services/import'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const ai = (ctx: any) => (process.env.OPENAI_API_KEY ? { llm: meteredLlm(ctx, 'import', openaiLlm), vision: meteredVision(ctx, 'import', openaiVision) } : {})

export const POST = route({ role: 'manager', maxBody: 60_000_000, body: importSchema }, ({ ctx, body }) => {
  rateLimit(`import:${ctx.orgId}`, 60, 60 * 60_000, 'Demasiadas importaciones seguidas. Espera un rato')
  return previewImport(ctx, body, ai(ctx))
})
