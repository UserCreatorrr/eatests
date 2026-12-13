import { NextResponse } from 'next/server'
import { route } from '@/server/http/route'
import { oauthClient, storeGmailTokens } from '@/server/services/messaging'
import { OAUTH_COOKIE, verifyOAuthState } from '@/server/services/oauth-state'

export const dynamic = 'force-dynamic'

export const GET = route({ role: 'owner' }, async ({ ctx, req }) => {
  const back = (r: string) => {
    const res = NextResponse.redirect(new URL(`/dashboard/perfil?gmail=${r}`, process.env.NEXT_PUBLIC_APP_URL || req.url))
    res.cookies.delete(OAUTH_COOKIE)
    return res
  }
  const code = req.nextUrl.searchParams.get('code')
  if (!code || req.nextUrl.searchParams.get('error')) return back('error')
  try {
    const st = await verifyOAuthState('gmail', req.nextUrl.searchParams.get('state'), req.cookies.get(OAUTH_COOKIE)?.value)
    // El token se guarda en la organización que pidió conectar, y solo si es la misma sesión.
    if (st.org !== ctx.orgId || st.uid !== ctx.userId) return back('error')
    const { client } = oauthClient()
    const { tokens } = await client.getToken(code)
    storeGmailTokens(ctx.db, ctx.orgId, tokens)
    ctx.db.prepare(`INSERT INTO audit_log (org_id, user_id, action, entity) VALUES (?, ?, 'connect', 'gmail')`).run(ctx.orgId, ctx.userId)
    return back('ok')
  } catch (e) {
    console.error('[gmail oauth]', e)
    return back('error')
  }
})
