import { NextResponse } from 'next/server'
import { route } from '@/server/http/route'
import { rateLimit } from '@/server/http/ratelimit'
import { exportOrganization } from '@/server/services/privacy'

export const dynamic = 'force-dynamic'

export const GET = route({ role: 'owner' }, ({ ctx }) => {
  rateLimit(`export:${ctx.orgId}`, 5, 60 * 60_000, 'Ya has exportado varias veces. Espera un rato')
  const buf = exportOrganization(ctx)
  ctx.db.prepare(`INSERT INTO audit_log (org_id, user_id, action, entity) VALUES (?, ?, 'export', 'organization')`).run(ctx.orgId, ctx.userId)
  return new NextResponse(new Uint8Array(buf), { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="marginbite-datos-${new Date().toISOString().slice(0, 10)}.zip"` } })
})
