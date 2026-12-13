// Gestión de la cuenta: recuperar y cambiar contraseña, verificar correo,
// equipo (invitar, cambiar rol, quitar) y baja de la organización.
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import type { DB } from '@/server/db/connection'
import { nowIso } from '@/server/domain/dates'
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '@/server/domain/errors'
import type { Ctx, Role } from '@/server/http/context'
import { revokeAllSessions } from './auth'
import { appUrl, renderEmail } from './email-templates'
import { createInvitation, findInvitation, listInvitations, revokeInvitation } from './invitations'
import { enqueueAndSend } from './outbox'
import { consumeToken, issueToken } from './tokens'

const password = z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(200)
const email = z.string().trim().toLowerCase().email('Email no válido').max(200)

function audit(db: DB, orgId: number | null, userId: string | null, action: string, entity: string, entityId?: string | number, data?: unknown) {
  db.prepare('INSERT INTO audit_log (org_id, user_id, action, entity, entity_id, data_json) VALUES (?, ?, ?, ?, ?, ?)')
    .run(orgId, userId, action, entity, entityId != null ? String(entityId) : null, data ? JSON.stringify(data) : null)
}

// ─── Contraseña ───────────────────────────────────────────────────────────

export const forgotSchema = z.object({ email })

/** Siempre responde igual, exista o no el correo: no se revela quién tiene cuenta. */
export async function forgotPassword(db: DB, input: unknown): Promise<void> {
  const { email: e } = forgotSchema.parse(input)
  const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(e) as { id: string; email: string } | undefined
  if (!user) return
  const token = issueToken(db, user.id, 'reset', 60 * 60_000)
  const mail = renderEmail({
    title: 'Cambia tu contraseña',
    intro: 'Has pedido cambiar la contraseña de tu cuenta de Marginbite.',
    paragraphs: ['El enlace vale durante una hora y solo se puede usar una vez. Si no lo has pedido tú, ignora este correo: tu contraseña sigue igual.'],
    button: { label: 'Elegir contraseña nueva', url: `${appUrl()}/restablecer?token=${token}` },
  })
  await enqueueAndSend(db, { orgId: null, channel: 'email', to: user.email, subject: 'Cambia tu contraseña de Marginbite', payload: mail, ref: { type: 'user', id: user.id } })
}

export const resetSchema = z.object({ token: z.string().min(10).max(200), password })

/** Cambia la contraseña con el enlace del correo y cierra todas las sesiones. */
export function resetPassword(db: DB, input: unknown): void {
  const { token, password: pw } = resetSchema.parse(input)
  const userId = consumeToken(db, token, 'reset')
  if (!userId) throw new ValidationError('El enlace ha caducado o ya se usó: pide otro')
  db.prepare('UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?').run(bcrypt.hashSync(pw, 10), nowIso(), nowIso(), userId)
  revokeAllSessions(db, userId)
  audit(db, null, userId, 'reset', 'password')
}

export const changePasswordSchema = z.object({ current: z.string().max(200).optional().nullable(), password })

/** Cambio estando dentro. Se pide la actual si la cuenta tiene una. Cierra las demás sesiones. */
export function changePassword(ctx: Ctx, input: unknown): void {
  const { current, password: pw } = changePasswordSchema.parse(input)
  const u = ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(ctx.userId) as { password_hash: string | null }
  if (u.password_hash && (!current || !bcrypt.compareSync(current, u.password_hash))) throw new UnauthorizedError('La contraseña actual no es correcta')
  ctx.db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(bcrypt.hashSync(pw, 10), nowIso(), ctx.userId)
  revokeAllSessions(ctx.db, ctx.userId, ctx.sessionId)
  audit(ctx.db, ctx.orgId, ctx.userId, 'change', 'password')
}

/** Cierra todas las sesiones del usuario menos la actual. */
export function logoutOtherDevices(ctx: Ctx): number {
  return revokeAllSessions(ctx.db, ctx.userId, ctx.sessionId)
}

// ─── Verificación de correo ───────────────────────────────────────────────

export async function sendVerification(db: DB, userId: string, token?: string): Promise<void> {
  const u = db.prepare('SELECT email, email_verified_at FROM users WHERE id = ?').get(userId) as { email: string; email_verified_at: string | null } | undefined
  if (!u || u.email_verified_at) return
  const t = token ?? issueToken(db, userId, 'verify', 7 * 86400_000)
  const mail = renderEmail({
    title: 'Confirma tu correo',
    intro: 'Bienvenido a Marginbite. Confirma que este correo es tuyo para poder recuperar la cuenta si olvidas la contraseña.',
    button: { label: 'Confirmar correo', url: `${appUrl()}/verificar?token=${t}` },
  })
  await enqueueAndSend(db, { orgId: null, channel: 'email', to: u.email, subject: 'Confirma tu correo en Marginbite', payload: mail, ref: { type: 'user', id: userId } })
}

export function verifyEmail(db: DB, token: string): boolean {
  const userId = consumeToken(db, token, 'verify')
  if (!userId) return false
  db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').run(nowIso(), userId)
  return true
}

// ─── Equipo ───────────────────────────────────────────────────────────────

export const ROLE_LABEL: Record<Role, string> = { owner: 'Propietario', manager: 'Encargado', staff: 'Equipo de cocina' }

export function listMembers(ctx: Ctx) {
  const members = ctx.db.prepare(`SELECT u.id, u.email, u.name, m.role, m.created_at,
                                         (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id AND s.org_id = m.org_id) AS last_login
                                    FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY m.created_at`).all(ctx.orgId)
  return { members, invitations: listInvitations(ctx.db, ctx.orgId) }
}

export const inviteSchema = z.object({ email, role: z.enum(['owner', 'manager', 'staff']) })

export async function inviteMember(ctx: Ctx, input: unknown): Promise<{ id: number; sent: boolean; link: string }> {
  const d = inviteSchema.parse(input)
  if (d.role === 'owner' && ctx.role !== 'owner') throw new ForbiddenError('Solo un propietario puede invitar a otro propietario')
  const already = ctx.db.prepare('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND u.email = ?').get(ctx.orgId, d.email)
  if (already) throw new ConflictError('Esa persona ya está en el equipo')
  const { id, token } = createInvitation(ctx.db, { orgId: ctx.orgId, email: d.email, role: d.role, invitedBy: ctx.userId })
  const link = `${appUrl()}/invitacion?token=${token}`
  const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ctx.orgId) as { name: string }
  const inviter = ctx.db.prepare('SELECT COALESCE(name, email) AS n FROM users WHERE id = ?').get(ctx.userId) as { n: string }
  const mail = renderEmail({
    title: `Te han invitado a ${org.name}`,
    intro: `${inviter.n} te invita a unirte a ${org.name} en Marginbite como ${ROLE_LABEL[d.role].toLowerCase()}.`,
    paragraphs: ['La invitación vale 14 días. Puedes entrar con tu cuenta de Google o crear una contraseña.'],
    button: { label: 'Aceptar invitación', url: link },
  })
  const r = await enqueueAndSend(ctx.db, { orgId: ctx.orgId, channel: 'email', to: d.email, subject: `Invitación a ${org.name} en Marginbite`, payload: mail, ref: { type: 'invitation', id } })
  audit(ctx.db, ctx.orgId, ctx.userId, 'invite', 'member', id, { email: d.email, role: d.role })
  return { id, sent: r.sent, link }
}

export function cancelInvitation(ctx: Ctx, id: number): void {
  revokeInvitation(ctx.db, ctx.orgId, id)
}

function owners(db: DB, orgId: number): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM memberships WHERE org_id = ? AND role = 'owner'`).get(orgId) as { n: number }).n
}

export function changeMemberRole(ctx: Ctx, userId: string, role: Role): void {
  const m = ctx.db.prepare('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?').get(ctx.orgId, userId) as { role: Role } | undefined
  if (!m) throw new NotFoundError('Esa persona no está en el equipo')
  if (m.role === 'owner' && role !== 'owner' && owners(ctx.db, ctx.orgId) <= 1) throw new ValidationError('Tiene que quedar al menos un propietario')
  ctx.db.prepare('UPDATE memberships SET role = ? WHERE org_id = ? AND user_id = ?').run(role, ctx.orgId, userId)
  audit(ctx.db, ctx.orgId, ctx.userId, 'role', 'member', userId, { from: m.role, to: role })
}

export function removeMember(ctx: Ctx, userId: string): void {
  const m = ctx.db.prepare('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?').get(ctx.orgId, userId) as { role: Role } | undefined
  if (!m) throw new NotFoundError('Esa persona no está en el equipo')
  if (m.role === 'owner' && owners(ctx.db, ctx.orgId) <= 1) throw new ValidationError('No puedes quitar al único propietario')
  ctx.db.transaction(() => {
    ctx.db.prepare('DELETE FROM memberships WHERE org_id = ? AND user_id = ?').run(ctx.orgId, userId)
    ctx.db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND org_id = ? AND revoked_at IS NULL').run(nowIso(), userId, ctx.orgId)
  })()
  audit(ctx.db, ctx.orgId, ctx.userId, 'remove', 'member', userId)
}

export function myOrganizations(ctx: Ctx) {
  return ctx.db.prepare(`SELECT o.id, o.name, m.role FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = ? ORDER BY o.name`).all(ctx.userId)
}

export function invitationInfo(db: DB, token: string) {
  const inv = findInvitation(db, token)
  if (!inv) return null
  const hasAccount = !!db.prepare('SELECT 1 FROM users WHERE email = ?').get(inv.email)
  return { email: inv.email, role: inv.role, orgName: inv.org_name, hasAccount }
}
