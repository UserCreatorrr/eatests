import { getDb } from '@/server/db/connection'
import { clientIp, route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { resetPassword, resetSchema } from '@/server/services/accounts'

export const dynamic = 'force-dynamic'

export const POST = route({ public: true, body: resetSchema }, ({ req, body }) => {
  rateLimit(`reset:${clientIp(req)}`, 10, 15 * 60_000, 'Demasiados intentos. Espera unos minutos')
  resetPassword(getDb(), body)
  return { ok: true }
})
