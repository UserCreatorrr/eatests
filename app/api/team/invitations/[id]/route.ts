import { route } from '@/server/http/route'
import { cancelInvitation } from '@/server/services/accounts'

export const dynamic = 'force-dynamic'

export const DELETE = route({ role: 'manager' }, ({ ctx, params }) => { cancelInvitation(ctx, Number(params.id)); return { ok: true } })
