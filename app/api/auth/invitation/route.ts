import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/server/db/connection'
import { ValidationError } from '@/server/domain/errors'
import { clientIp, route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { invitationInfo } from '@/server/services/accounts'
import { COOKIE_NAME, SESSION_DAYS, cookieOptions, issueSession } from '@/server/services/auth'
import { acceptInvitation, findInvitation } from '@/server/services/invitations'

export const dynamic = 'force-dynamic'

/** Datos de la invitación para pintar la pantalla de aceptar (sin sesión). */
export const GET = route({ public: true, query: z.object({ token: z.string().min(10).max(200) }) }, ({ req, query }) => {
  rateLimit(`inv-info:${clientIp(req)}`, 30, 15 * 60_000)
  const info = invitationInfo(getDb(), query.token)
  if (!info) throw new ValidationError('La invitación ha caducado o ya se usó: pide una nueva')
  return info
})

/** Aceptar estando ya dentro con la cuenta del correo invitado. */
export const POST = route({ body: z.object({ token: z.string().min(10).max(200) }) }, async ({ ctx, body, req }) => {
  const inv = findInvitation(ctx.db, body.token)
  if (!inv) throw new ValidationError('La invitación ha caducado o ya se usó: pide una nueva')
  acceptInvitation(ctx.db, inv, ctx.userId, ctx.email)
  const s = await issueSession(ctx.db, { id: ctx.userId, email: ctx.email }, inv.org_id, inv.role, { ua: req.headers.get('user-agent') ?? undefined, ip: clientIp(req) })
  const res = NextResponse.json({ ok: true, orgId: inv.org_id })
  res.cookies.set(COOKIE_NAME, s.token, { ...cookieOptions(), maxAge: SESSION_DAYS * 86400 })
  return res
})
