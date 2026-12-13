// Invitaciones: la única puerta de entrada cuando el registro está cerrado.
// Sirven igual para un empleado que entra en un equipo que para el dueño de
// un cliente nuevo que Pablo da de alta desde el panel de administración.
import type { DB } from '@/server/db/connection'
import { nowIso } from '@/server/domain/dates'
import { ValidationError } from '@/server/domain/errors'
import type { Role } from '@/server/http/context'
import { hashToken, newToken } from './tokens'

export const INVITE_DAYS = 14

export interface Invitation { id: number; org_id: number; email: string; role: Role; expires_at: string; accepted_at: string | null; revoked_at: string | null; org_name?: string }

export const openRegistration = () => process.env.OPEN_REGISTRATION === 'true'

export function createInvitation(db: DB, input: { orgId: number; email: string; role: Role; invitedBy: string | null }): { id: number; token: string } {
  const email = input.email.trim().toLowerCase()
  // Si ya había una invitación viva para ese correo, se anula: vale la última.
  db.prepare('UPDATE invitations SET revoked_at = ? WHERE org_id = ? AND email = ? AND accepted_at IS NULL AND revoked_at IS NULL').run(nowIso(), input.orgId, email)
  const token = newToken()
  const r = db.prepare('INSERT INTO invitations (token_hash, org_id, email, role, invited_by, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(hashToken(token), input.orgId, email, input.role, input.invitedBy, new Date(Date.now() + INVITE_DAYS * 86400_000).toISOString())
  return { id: Number(r.lastInsertRowid), token }
}

/** Invitación viva por token, o null. No la gasta. */
export function findInvitation(db: DB, token: string | null | undefined): Invitation | null {
  if (!token) return null
  const inv = db.prepare(`SELECT i.id, i.org_id, i.email, i.role, i.expires_at, i.accepted_at, i.revoked_at, o.name AS org_name
                            FROM invitations i JOIN organizations o ON o.id = i.org_id WHERE i.token_hash = ?`).get(hashToken(token)) as Invitation | undefined
  if (!inv || inv.accepted_at || inv.revoked_at || inv.expires_at < nowIso()) return null
  return inv
}

/** Une al usuario a la organización de la invitación y la marca aceptada. */
export function acceptInvitation(db: DB, inv: Invitation, userId: string, email: string): void {
  if (inv.email.toLowerCase() !== email.toLowerCase()) throw new ValidationError(`Esta invitación es para ${inv.email}`)
  db.prepare(`INSERT INTO memberships (org_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT(org_id, user_id) DO UPDATE SET role = excluded.role`).run(inv.org_id, userId, inv.role)
  db.prepare('UPDATE invitations SET accepted_at = ? WHERE id = ?').run(nowIso(), inv.id)
}

export function listInvitations(db: DB, orgId: number) {
  return db.prepare(`SELECT id, email, role, expires_at, created_at FROM invitations
                      WHERE org_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC`).all(orgId, nowIso())
}

export function revokeInvitation(db: DB, orgId: number, id: number): void {
  db.prepare('UPDATE invitations SET revoked_at = ? WHERE id = ? AND org_id = ? AND accepted_at IS NULL').run(nowIso(), id, orgId)
}
