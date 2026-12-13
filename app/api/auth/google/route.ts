import { NextResponse } from 'next/server'
import { OAUTH_COOKIE, createOAuthState, oauthCookieOptions } from '@/server/services/oauth-state'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin
  if (!clientId) return NextResponse.redirect(new URL('/login?error=google_not_configured', appUrl))

  // La invitación (si la hay) viaja firmada dentro del state.
  const invite = new URL(req.url).searchParams.get('invite')
  const { state, nonce } = await createOAuthState('login', invite ? { inv: invite.slice(0, 200) } : {})
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${appUrl}/api/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    prompt: 'select_account',
    state,
  })
  const res = NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`)
  res.cookies.set(OAUTH_COOKIE, nonce, oauthCookieOptions())
  return res
}
