import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/server/db/connection'
import { AppError } from '@/server/domain/errors'
import { clientIp } from '@/server/http/route'
import { COOKIE_NAME, SESSION_DAYS, cookieOptions, loginWithGoogle } from '@/server/services/auth'
import { OAUTH_COOKIE, verifyOAuthState } from '@/server/services/oauth-state'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin
  const fail = (code: string) => {
    const res = NextResponse.redirect(new URL(`/login?error=${code}`, appUrl))
    res.cookies.delete(OAUTH_COOKIE)
    return res
  }
  const code = req.nextUrl.searchParams.get('code')
  if (!code) return fail('google_failed')
  try {
    const st = await verifyOAuthState('login', req.nextUrl.searchParams.get('state'), req.cookies.get(OAUTH_COOKIE)?.value)
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, redirect_uri: `${appUrl}/api/auth/google/callback`, grant_type: 'authorization_code' }),
    })
    if (!tokenRes.ok) throw new Error('token exchange failed')
    const tokens = await tokenRes.json()
    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { Authorization: `Bearer ${tokens.access_token}` } })
    if (!userRes.ok) throw new Error('userinfo failed')
    const g = await userRes.json() as { id: string; email: string; name?: string; verified_email?: boolean }
    const s = await loginWithGoogle(getDb(), { sub: g.id, email: g.email, name: g.name ?? null, verified: g.verified_email === true, invite: typeof st.inv === 'string' ? st.inv : null }, { ua: req.headers.get('user-agent') ?? undefined, ip: clientIp(req) })
    const res = NextResponse.redirect(new URL('/dashboard', appUrl))
    res.cookies.set(COOKIE_NAME, s.token, { ...cookieOptions(), maxAge: SESSION_DAYS * 86400 })
    res.cookies.delete(OAUTH_COOKIE)
    return res
  } catch (e) {
    if (e instanceof AppError && e.code === 'GOOGLE_LINK_REQUIRED') return fail('google_link_required')
    if (e instanceof AppError && e.code === 'INVITE_REQUIRED') return fail('invite_required')
    console.error('[google oauth]', e)
    return fail('google_failed')
  }
}
