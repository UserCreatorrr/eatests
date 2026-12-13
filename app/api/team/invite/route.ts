import { route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { inviteMember, inviteSchema } from '@/server/services/accounts'

export const dynamic = 'force-dynamic'

export const POST = route({ role: 'manager', body: inviteSchema }, ({ ctx, body }) => {
  rateLimit(`invite:${ctx.orgId}`, 30, 60 * 60_000, 'Demasiadas invitaciones seguidas. Espera un rato')
  return inviteMember(ctx, body)
})
