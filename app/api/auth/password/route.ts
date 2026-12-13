import { route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { changePassword, changePasswordSchema } from '@/server/services/accounts'

export const dynamic = 'force-dynamic'

export const POST = route({ body: changePasswordSchema }, ({ ctx, body }) => {
  rateLimit(`password:${ctx.userId}`, 5, 15 * 60_000, 'Demasiados intentos. Espera unos minutos')
  changePassword(ctx, body)
  return { ok: true }
})
