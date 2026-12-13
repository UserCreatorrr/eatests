import { z } from 'zod'
import { route } from '@/server/http/route'
import { changeMemberRole, removeMember } from '@/server/services/accounts'

export const dynamic = 'force-dynamic'

export const PATCH = route({ role: 'owner', body: z.object({ role: z.enum(['owner', 'manager', 'staff']) }) }, ({ ctx, params, body }) => {
  changeMemberRole(ctx, params.userId, body.role)
  return { ok: true }
})

export const DELETE = route({ role: 'owner' }, ({ ctx, params }) => { removeMember(ctx, params.userId); return { ok: true } })
