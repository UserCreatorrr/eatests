import { getDb } from '@/server/db/connection'
import { clientIp, route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { forgotPassword, forgotSchema } from '@/server/services/accounts'

export const dynamic = 'force-dynamic'

// Misma respuesta exista o no el correo.
export const POST = route({ public: true, body: forgotSchema }, async ({ req, body }) => {
  rateLimit(`forgot:${clientIp(req)}`, 5, 15 * 60_000, 'Demasiadas peticiones. Espera unos minutos')
  rateLimit(`forgot-acct:${body.email}`, 3, 60 * 60_000, 'Ya te hemos enviado varios correos. Revisa tu bandeja y la carpeta de spam')
  await forgotPassword(getDb(), body)
  return { ok: true }
})
