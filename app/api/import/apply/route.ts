import { openaiLlm, openaiVision } from '@/server/adapters/openai'
import { route } from '@/server/http/route'
import { meteredLlm, meteredVision } from '@/server/services/ai-usage'
import { applyImport, importSchema } from '@/server/services/import'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const ai = (ctx: any) => (process.env.OPENAI_API_KEY ? { llm: meteredLlm(ctx, 'import', openaiLlm), vision: meteredVision(ctx, 'import', openaiVision) } : {})

export const POST = route({ role: 'manager', maxBody: 60_000_000, body: importSchema }, ({ ctx, body }) => applyImport(ctx, body, ai(ctx)))
