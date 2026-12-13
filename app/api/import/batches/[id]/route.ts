import { route } from '@/server/http/route'
import { undoBatch } from '@/server/services/import'

export const dynamic = 'force-dynamic'

/** Deshacer una importación. */
export const DELETE = route({ role: 'manager' }, ({ ctx, params }) => undoBatch(ctx, Number(params.id)))
