// Límite de peticiones con ventana fija, guardado en SQLite: sobrevive a los
// reinicios y a los despliegues. Un único contenedor, así que basta.
import { getDb } from '@/server/db/connection'
import { RateLimitedError } from '@/server/domain/errors'

export function rateLimit(key: string, limit: number, windowMs: number, message?: string): void {
  const db = getDb()
  const now = Date.now()
  const row = db.prepare(`INSERT INTO rate_limits (key, n, reset_at) VALUES (?, 1, ?)
                          ON CONFLICT(key) DO UPDATE SET
                            n = CASE WHEN rate_limits.reset_at < ? THEN 1 ELSE rate_limits.n + 1 END,
                            reset_at = CASE WHEN rate_limits.reset_at < ? THEN excluded.reset_at ELSE rate_limits.reset_at END
                          RETURNING n`).get(key, now + windowMs, now, now) as { n: number }
  if (row.n > limit) throw new RateLimitedError(message)
}

/** Borra ventanas caducadas. La llama el planificador. */
export function cleanupRateLimits(): number {
  return getDb().prepare('DELETE FROM rate_limits WHERE reset_at < ?').run(Date.now()).changes
}
