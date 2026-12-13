// Autenticación con sesiones revocables.
//
// El JWT lleva el id de sesión (jti). Cada petición comprueba que la sesión
// existe y no está revocada: cerrar sesión la revoca, y el token deja de valer
// aunque alguien lo hubiera copiado. (En la v1 un token robado servía 30 días.)
import bcrypt from 'bcryptjs'
import { randomUUID } from 'crypto'
import { SignJWT, jwtVerify } from 'jose'
import { z } from 'zod'
import type { DB } from '@/server/db/connection'
import { nowIso } from '@/server/domain/dates'
import { AppError, ConflictError, NotFoundError, UnauthorizedError, ValidationError } from '@/server/domain/errors'
import type { Ctx, Role } from '@/server/http/context'
import { acceptInvitation, findInvitation, openRegistration } from './invitations'
import { issueToken } from './tokens'

export const COOKIE_NAME = 'mb_session'
export const SESSION_DAYS = 30

const DEV_SECRET = 'dev-secret-change-me-in-production'

export function jwtSecret(): Uint8Array {
  const s = process.env.JWT_SECRET
  if (!s || s === DEV_SECRET) {
    if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET no configurado en producción')
    return new TextEncoder().encode(DEV_SECRET)
  }
  return new TextEncoder().encode(s)
}

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email('Email no válido').max(200),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(200),
})
export const registerSchema = credentialsSchema.extend({
  name: z.string().trim().max(120).optional().nullable(),
  orgName: z.string().trim().max(120).optional().nullable(),
  invite: z.string().trim().max(200).optional().nullable(),
})

export class InviteRequiredError extends AppError {
  constructor() { super('El alta es solo por invitación. Pide acceso a quien gestiona tu cuenta', 'INVITE_REQUIRED', 403) }
}

export interface SessionInfo { token: string; sessionId: string; userId: string; orgId: number; role: Role }

interface UserRow { id: string; email: string; password_hash: string | null; name: string | null }

export async function issueSession(db: DB, user: { id: string; email: string }, orgId: number, role: Role, meta: { ua?: string; ip?: string }): Promise<SessionInfo> {
  const sessionId = randomUUID()
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString()
  db.prepare(`INSERT INTO sessions (id, user_id, org_id, expires_at, user_agent, ip) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(sessionId, user.id, orgId, expires, meta.ua?.slice(0, 300) ?? null, meta.ip ?? null)
  const token = await new SignJWT({ sub: user.id, org: orgId, role })
    .setProtectedHeader({ alg: 'HS256' })
    .setJti(sessionId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(jwtSecret())
  return { token, sessionId, userId: user.id, orgId, role }
}

function primaryMembership(db: DB, userId: string): { org_id: number; role: Role } | undefined {
  return db.prepare(`SELECT org_id, role FROM memberships WHERE user_id = ? ORDER BY created_at LIMIT 1`).get(userId) as any
}

/**
 * Alta con contraseña. Con invitación, el usuario entra en la organización
 * que le invitó. Sin invitación solo si el registro está abierto, y entonces
 * se crea su propia organización.
 */
export async function register(db: DB, input: unknown, meta: { ua?: string; ip?: string } = {}): Promise<SessionInfo & { verifyToken: string | null }> {
  const parsed = registerSchema.safeParse(input)
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? 'Datos no válidos')
  const { email, password, name, orgName, invite } = parsed.data
  const inv = findInvitation(db, invite)
  if (invite && !inv) throw new ValidationError('La invitación ha caducado o ya se usó: pide una nueva')
  if (!inv && !openRegistration()) throw new InviteRequiredError()

  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new ConflictError('Este email ya está registrado: entra con tu contraseña')

  const userId = randomUUID()
  const hash = bcrypt.hashSync(password, 10)
  const { orgId, role } = db.transaction(() => {
    // Entrar por invitación prueba que el correo es suyo: queda verificado.
    db.prepare('INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES (?, ?, ?, ?, ?)').run(userId, email, hash, name ?? null, inv ? nowIso() : null)
    if (inv) {
      acceptInvitation(db, inv, userId, email)
      return { orgId: inv.org_id, role: inv.role }
    }
    const org = db.prepare('INSERT INTO organizations (name) VALUES (?)').run(orgName || name || email.split('@')[0])
    const id = Number(org.lastInsertRowid)
    db.prepare(`INSERT INTO memberships (org_id, user_id, role) VALUES (?, ?, 'owner')`).run(id, userId)
    return { orgId: id, role: 'owner' as Role }
  })()
  const verifyToken = inv ? null : issueToken(db, userId, 'verify', 7 * 86400_000)
  return { ...(await issueSession(db, { id: userId, email }, orgId, role, meta)), verifyToken }
}

export async function login(db: DB, input: unknown, meta: { ua?: string; ip?: string } = {}): Promise<SessionInfo> {
  const parsed = credentialsSchema.safeParse(input)
  if (!parsed.success) throw new ValidationError('Email y contraseña requeridos')
  const { email, password } = parsed.data
  const user = db.prepare('SELECT id, email, password_hash, name FROM users WHERE email = ?').get(email) as UserRow | undefined
  // Mismo mensaje exista o no el usuario: no se revela qué emails hay.
  if (!user?.password_hash || !bcrypt.compareSync(password, user.password_hash)) throw new UnauthorizedError('Credenciales incorrectas')
  // Con invitación válida, entrar con la cuenta de siempre la acepta y abre esa organización.
  const inv = findInvitation(db, typeof (input as any)?.invite === 'string' ? (input as any).invite : null)
  if (inv) {
    acceptInvitation(db, inv, user.id, user.email)
    return issueSession(db, user, inv.org_id, inv.role, meta)
  }
  const m = primaryMembership(db, user.id)
  if (!m) throw new UnauthorizedError('El usuario no pertenece a ninguna organización')
  return issueSession(db, user, m.org_id, m.role, meta)
}

/**
 * Entrada con Google. Reglas:
 * - El correo tiene que venir verificado por Google.
 * - Si ya hay una cuenta con contraseña y ese correo, no se enlaza sola: quien
 *   controle ese Gmail no debe poder quedarse con una cuenta ajena. Se entra
 *   con contraseña.
 * - Una cuenta nueva necesita invitación salvo que el registro esté abierto.
 */
export async function loginWithGoogle(db: DB, g: { sub: string; email: string; name: string | null; verified?: boolean; invite?: string | null }, meta: { ua?: string; ip?: string } = {}): Promise<SessionInfo> {
  if (g.verified === false) throw new ValidationError('Google no ha verificado este correo')
  const email = g.email.toLowerCase().trim()
  let user = db.prepare('SELECT id, email, password_hash, name FROM users WHERE google_sub = ?').get(g.sub) as UserRow | undefined
  const inv = findInvitation(db, g.invite)
  if (!user) {
    const byEmail = db.prepare('SELECT id, email, password_hash, name FROM users WHERE email = ?').get(email) as UserRow | undefined
    if (byEmail?.password_hash) throw new AppError('Esta cuenta entra con contraseña', 'GOOGLE_LINK_REQUIRED', 409)
    if (byEmail) {
      db.prepare('UPDATE users SET google_sub = ?, name = COALESCE(name, ?), email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?').run(g.sub, g.name, nowIso(), nowIso(), byEmail.id)
      user = byEmail
    }
  }
  if (user) {
    if (inv) acceptInvitation(db, inv, user.id, email)
  } else {
    if (!inv && !openRegistration()) throw new InviteRequiredError()
    const id = randomUUID()
    db.transaction(() => {
      db.prepare('INSERT INTO users (id, email, name, google_sub, email_verified_at) VALUES (?, ?, ?, ?, ?)').run(id, email, g.name, g.sub, nowIso())
      if (inv) acceptInvitation(db, inv, id, email)
      else {
        const org = db.prepare('INSERT INTO organizations (name) VALUES (?)').run(g.name || email.split('@')[0])
        db.prepare(`INSERT INTO memberships (org_id, user_id, role) VALUES (?, ?, 'owner')`).run(Number(org.lastInsertRowid), id)
      }
    })()
    user = { id, email, password_hash: null, name: g.name }
  }
  const m = inv ? { org_id: inv.org_id, role: inv.role } : primaryMembership(db, user.id)
  if (!m) throw new UnauthorizedError('El usuario no pertenece a ninguna organización')
  return issueSession(db, user, m.org_id, m.role, meta)
}

/** Cambia la sesión a otra organización del mismo usuario. */
export async function switchOrganization(db: DB, ctx: Ctx, orgId: number, meta: { ua?: string; ip?: string } = {}): Promise<SessionInfo> {
  const m = db.prepare('SELECT role FROM memberships WHERE user_id = ? AND org_id = ?').get(ctx.userId, orgId) as { role: Role } | undefined
  if (!m) throw new NotFoundError('No perteneces a esa organización')
  logout(db, ctx.sessionId)
  return issueSession(db, { id: ctx.userId, email: ctx.email }, orgId, m.role, meta)
}

export function cleanupSessions(db: DB): number {
  const cutoff = new Date(Date.now() - 7 * 86400_000).toISOString()
  return db.prepare('DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)').run(nowIso(), cutoff).changes
}

export function logout(db: DB, sessionId: string): void {
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(nowIso(), sessionId)
}

/** Revoca todas las sesiones del usuario (menos `exceptSessionId` si se da). */
export function revokeAllSessions(db: DB, userId: string, exceptSessionId?: string): number {
  return db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id != ?').run(nowIso(), userId, exceptSessionId ?? '').changes
}

/** Verifica el token y que su sesión siga viva. Devuelve el contexto o null. */
export async function authenticate(db: DB, token: string | undefined): Promise<Ctx | null> {
  if (!token) return null
  let payload: any
  try { ({ payload } = await jwtVerify(token, jwtSecret())) } catch { return null }
  const s = db.prepare(`SELECT s.id, s.user_id, s.org_id, s.expires_at, s.revoked_at, u.email, m.role, o.delete_requested_at
                          FROM sessions s JOIN users u ON u.id = s.user_id
                          JOIN organizations o ON o.id = s.org_id
                          LEFT JOIN memberships m ON m.user_id = s.user_id AND m.org_id = s.org_id
                         WHERE s.id = ?`).get(payload.jti) as any
  if (!s || s.revoked_at || s.expires_at < nowIso() || !s.role) return null
  return { db, userId: s.user_id, email: s.email, orgId: s.org_id, role: s.role, sessionId: s.id, readOnly: !!s.delete_requested_at }
}

export const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
})
