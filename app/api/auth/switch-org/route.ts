import { NextResponse } from 'next/server'
import { z } from 'zod'
import { clientIp, route } from '@/server/http/route'
import { COOKIE_NAME, SESSION_DAYS, cookieOptions, switchOrganization } from '@/server/services/auth'

export const dynamic = 'force-dynamic'

export const POST = route({ body: z.object({ orgId: z.number().int().positive() }) }, async ({ ctx, body, req }) => {
  const s = await switchOrganization(ctx.db, ctx, body.orgId, { ua: req.headers.get('user-agent') ?? undefined, ip: clientIp(req) })
  const res = NextResponse.json({ ok: true, orgId: s.orgId })
  res.cookies.set(COOKIE_NAME, s.token, { ...cookieOptions(), maxAge: SESSION_DAYS * 86400 })
  return res
})
