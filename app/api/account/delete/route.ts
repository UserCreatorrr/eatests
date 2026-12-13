import { z } from 'zod'
import { route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { cancelDeletion, confirmDeletion, requestDeletion } from '@/server/services/privacy'

export const dynamic = 'force-dynamic'

/** Paso 1: pide la baja; llega un correo para confirmarla. */
export const POST = route({ role: 'owner' }, async ({ ctx }) => {
  rateLimit(`delete-org:${ctx.orgId}`, 3, 60 * 60_000)
  await requestDeletion(ctx)
  return { ok: true }
})

/** Paso 2: confirma con el enlace del correo. */
export const PUT = route({ role: 'owner', body: z.object({ token: z.string().min(10).max(200) }) }, ({ ctx, body }) => confirmDeletion(ctx, body.token))

/** Cancela una baja programada. */
export const DELETE = route({ role: 'owner', allowReadOnly: true }, ({ ctx }) => { cancelDeletion(ctx); return { ok: true } })
