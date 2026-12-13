import { route } from '@/server/http/route'
import { listPrefs, prefsSchema, savePrefs } from '@/server/services/notifications'

export const dynamic = 'force-dynamic'

export const GET = route({}, ({ ctx }) => ({ data: listPrefs(ctx) }))
export const PUT = route({ body: prefsSchema }, ({ ctx, body }) => { savePrefs(ctx, body); return { ok: true } })
