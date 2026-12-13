import { z } from 'zod'
import { getDb } from '@/server/db/connection'
import { ValidationError } from '@/server/domain/errors'
import { route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { sendVerification, verifyEmail } from '@/server/services/accounts'

export const dynamic = 'force-dynamic'

export const POST = route({ public: true, body: z.object({ token: z.string().min(10).max(200) }) }, ({ body }) => {
  if (!verifyEmail(getDb(), body.token)) throw new ValidationError('El enlace ha caducado o ya se usó')
  return { ok: true }
})

/** Reenvía el correo de verificación al usuario de la sesión. */
export const PUT = route({}, async ({ ctx }) => {
  rateLimit(`verify-resend:${ctx.userId}`, 3, 60 * 60_000, 'Ya te hemos enviado varios correos. Revisa la carpeta de spam')
  await sendVerification(ctx.db, ctx.userId)
  return { ok: true }
})
