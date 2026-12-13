import { route } from '@/server/http/route'
import { deleteIntegration } from '@/server/services/integrations'
import { gmailConfigured } from '@/server/services/messaging'

export const dynamic = 'force-dynamic'

export const GET = route({}, ({ ctx }) => ({ configured: gmailConfigured(ctx.db, ctx.orgId) }))

/** Desconecta el Gmail de la organización. */
export const DELETE = route({ role: 'owner' }, ({ ctx }) => {
  deleteIntegration(ctx.db, ctx.orgId, 'gmail')
  ctx.db.prepare(`INSERT INTO audit_log (org_id, user_id, action, entity) VALUES (?, ?, 'disconnect', 'gmail')`).run(ctx.orgId, ctx.userId)
  return { ok: true }
})
