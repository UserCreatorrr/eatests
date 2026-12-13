// Tokens de un solo uso: se entrega el valor en claro (por correo) y se guarda
// solo su hash. Sirven para recuperar contraseña, verificar correo, invitar y
// confirmar la baja de una cuenta.
import { createHash, randomBytes } from 'crypto'
import type { DB } from '@/server/db/connection'
import { nowIso } from '@/server/domain/dates'

export type TokenKind = 'reset' | 'verify' | 'delete_org'

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex')
export const newToken = () => randomBytes(32).toString('base64url')

export function issueToken(db: DB, userId: string, kind: TokenKind, ttlMs: number): string {
  const t = newToken()
  // Un token vivo por tipo y usuario: pedir otro invalida el anterior.
  db.prepare('UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND kind = ? AND used_at IS NULL').run(nowIso(), userId, kind)
  db.prepare('INSERT INTO auth_tokens (hash, user_id, kind, expires_at) VALUES (?, ?, ?, ?)').run(hashToken(t), userId, kind, new Date(Date.now() + ttlMs).toISOString())
  return t
}

/** Gasta el token si es válido. Devuelve el usuario o null. */
export function consumeToken(db: DB, token: string, kind: TokenKind): string | null {
  const row = db.prepare('SELECT user_id, expires_at, used_at FROM auth_tokens WHERE hash = ? AND kind = ?').get(hashToken(token), kind) as { user_id: string; expires_at: string; used_at: string | null } | undefined
  if (!row || row.used_at || row.expires_at < nowIso()) return null
  db.prepare('UPDATE auth_tokens SET used_at = ? WHERE hash = ?').run(nowIso(), hashToken(token))
  return row.user_id
}

export function cleanupTokens(db: DB): number {
  const cutoff = new Date(Date.now() - 7 * 86400_000).toISOString()
  return db.prepare('DELETE FROM auth_tokens WHERE expires_at < ?').run(cutoff).changes
}
