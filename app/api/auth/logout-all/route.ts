import { route } from '@/server/http/route'
import { logoutOtherDevices } from '@/server/services/accounts'

export const dynamic = 'force-dynamic'

// Cierra la sesión en todos los demás dispositivos; esta sigue abierta.
export const POST = route({}, ({ ctx }) => ({ revoked: logoutOtherDevices(ctx) }))
