// Autorización de las llamadas de servicio (copias, cron externo) con
// ADMIN_SECRET por cabecera. Comparación en tiempo constante.
import { timingSafeEqual } from 'crypto'
import type { NextRequest } from 'next/server'

export function adminAuthorized(req: NextRequest): boolean {
  const expected = process.env.ADMIN_SECRET
  const given = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  if (!expected || !given) return false
  const a = Buffer.from(expected), b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}
