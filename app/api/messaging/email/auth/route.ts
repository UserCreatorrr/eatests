import { NextResponse } from 'next/server'
import { route } from '@/server/http/route'
import { oauthClient } from '@/server/services/messaging'
import { OAUTH_COOKIE, createOAuthState, oauthCookieOptions } from '@/server/services/oauth-state'

export const dynamic = 'force-dynamic'

// Solo el propietario conecta la cuenta de Gmail de su organización.
export const GET = route({ role: 'owner' }, async ({ ctx }) => {
  const { client } = oauthClient()
  const { state, nonce } = await createOAuthState('gmail', { org: ctx.orgId, uid: ctx.userId })
  const res = NextResponse.redirect(client.generateAuthUrl({ access_type: 'offline', scope: ['https://www.googleapis.com/auth/gmail.send'], prompt: 'consent', state }))
  res.cookies.set(OAUTH_COOKIE, nonce, oauthCookieOptions())
  return res
})
