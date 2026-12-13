// Consumo de IA por organización y tope mensual. Con registro abierto o con
// muchos clientes, sin tope una sola cuenta podría disparar la factura de OpenAI.
import type { Llm, Transcribe, Usage, VisionJson } from '@/server/adapters/openai'
import type { DB } from '@/server/db/connection'
import { AppError } from '@/server/domain/errors'
import type { Ctx } from '@/server/http/context'

export class AiQuotaError extends AppError {
  constructor() { super('Tu cuenta ha llegado al límite de uso de IA de este mes. Escríbenos para ampliarlo', 'AI_QUOTA', 429) }
}

const month = (d = new Date()) => d.toISOString().slice(0, 7)
const day = (d = new Date()) => d.toISOString().slice(0, 10)

export function recordUsage(db: DB, orgId: number, kind: string, u: Usage | undefined): void {
  db.prepare(`INSERT INTO ai_usage (org_id, day, kind, calls, tokens_in, tokens_out) VALUES (?, ?, ?, 1, ?, ?)
              ON CONFLICT(org_id, day, kind) DO UPDATE SET calls = calls + 1, tokens_in = tokens_in + excluded.tokens_in, tokens_out = tokens_out + excluded.tokens_out`)
    .run(orgId, day(), kind, u?.in ?? 0, u?.out ?? 0)
}

export function monthUsage(db: DB, orgId: number, m = month()) {
  return db.prepare(`SELECT COALESCE(SUM(calls), 0) AS calls, COALESCE(SUM(tokens_in), 0) AS tokens_in, COALESCE(SUM(tokens_out), 0) AS tokens_out
                       FROM ai_usage WHERE org_id = ? AND substr(day, 1, 7) = ?`).get(orgId, m) as { calls: number; tokens_in: number; tokens_out: number }
}

/** Tope en tokens: el de la organización o el general (AI_MONTHLY_TOKENS). Sin ninguno, sin tope. */
export function monthlyLimit(db: DB, orgId: number): number | null {
  const o = db.prepare('SELECT ai_monthly_tokens FROM organizations WHERE id = ?').get(orgId) as { ai_monthly_tokens: number | null } | undefined
  if (o?.ai_monthly_tokens != null) return o.ai_monthly_tokens
  const g = Number(process.env.AI_MONTHLY_TOKENS)
  return Number.isFinite(g) && g > 0 ? g : null
}

export function checkQuota(db: DB, orgId: number): void {
  const limit = monthlyLimit(db, orgId)
  if (limit == null) return
  const u = monthUsage(db, orgId)
  if (u.tokens_in + u.tokens_out >= limit) throw new AiQuotaError()
}

/** Envuelve el modelo de chat: comprueba el tope antes y apunta el consumo después. */
export function meteredLlm(ctx: Ctx, kind: string, llm: Llm): Llm {
  return async req => {
    checkQuota(ctx.db, ctx.orgId)
    const r = await llm(req)
    recordUsage(ctx.db, ctx.orgId, kind, r.usage)
    return r
  }
}

export function meteredVision(ctx: Ctx, kind: string, vision: VisionJson): VisionJson {
  return async (prompt, images, opts = {}) => {
    checkQuota(ctx.db, ctx.orgId)
    let usage: Usage | undefined
    const r = await vision(prompt, images, { ...opts, onUsage: u => { usage = u; opts.onUsage?.(u) } })
    recordUsage(ctx.db, ctx.orgId, kind, usage)
    return r
  }
}

export function meteredTranscribe(ctx: Ctx, t: Transcribe): Transcribe {
  return async file => {
    checkQuota(ctx.db, ctx.orgId)
    const r = await t(file)
    // Whisper cobra por minuto: se apunta la llamada con tokens a 0.
    recordUsage(ctx.db, ctx.orgId, 'voice', { in: 0, out: 0 })
    return r
  }
}
