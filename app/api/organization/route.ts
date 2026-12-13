import { z } from 'zod'
import { route } from '@/server/http/route'

export const dynamic = 'force-dynamic'

const SEL = 'SELECT id, name, timezone, report_hour, delete_requested_at FROM organizations WHERE id = ?'

export const GET = route({}, ({ ctx }) => ctx.db.prepare(SEL).get(ctx.orgId))

const schema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  timezone: z.string().trim().max(60).refine(tz => { try { new Intl.DateTimeFormat('es', { timeZone: tz }); return true } catch { return false } }, 'Zona horaria no válida').optional(),
  reportHour: z.number().int().min(0).max(23).optional(),
})

export const PATCH = route({ role: 'owner', body: schema }, ({ ctx, body }) => {
  ctx.db.prepare('UPDATE organizations SET name = COALESCE(?, name), timezone = COALESCE(?, timezone), report_hour = COALESCE(?, report_hour) WHERE id = ?')
    .run(body.name ?? null, body.timezone ?? null, body.reportHour ?? null, ctx.orgId)
  return ctx.db.prepare(SEL).get(ctx.orgId)
})
