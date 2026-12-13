// `state` firmado para los flujos OAuth (login con Google y conectar Gmail).
// Lleva un nonce que también va en una cookie corta: el callback solo acepta
// la vuelta si ambos coinciden, así nadie puede colar su propio código.
import { randomBytes } from 'crypto'
import { SignJWT, jwtVerify } from 'jose'
import { ValidationError } from '@/server/domain/errors'
import { jwtSecret } from './auth'

export const OAUTH_COOKIE = 'mb_oauth'
export type OAuthPurpose = 'login' | 'gmail'

export async function createOAuthState(purpose: OAuthPurpose, extra: Record<string, string | number> = {}): Promise<{ state: string; nonce: string }> {
  const nonce = randomBytes(16).toString('base64url')
  const state = await new SignJWT({ p: purpose, n: nonce, ...extra })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(jwtSecret())
  return { state, nonce }
}

export async function verifyOAuthState(purpose: OAuthPurpose, state: string | null, cookieNonce: string | undefined): Promise<Record<string, unknown>> {
  if (!state || !cookieNonce) throw new ValidationError('Falta el estado de la autorización')
  let payload: Record<string, unknown>
  try { ({ payload } = await jwtVerify(state, jwtSecret())) } catch { throw new ValidationError('Autorización caducada o no válida') }
  if (payload.p !== purpose || payload.n !== cookieNonce) throw new ValidationError('Autorización no válida')
  return payload
}

export const oauthCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/api',
  maxAge: 600,
})
