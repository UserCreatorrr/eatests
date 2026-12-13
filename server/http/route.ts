// Envoltorio de ruta: autentica, valida la entrada con zod y convierte
// cualquier AppError al sobre { error: { code, message, details } }.
// Las rutas quedan en tres líneas y no tocan SQL.
import { NextRequest, NextResponse } from 'next/server'
import type { ZodSchema } from 'zod'
import { getDb } from '@/server/db/connection'
import { AppError, ForbiddenError, PayloadTooLargeError, UnauthorizedError, ValidationError } from '@/server/domain/errors'
import { COOKIE_NAME, authenticate } from '@/server/services/auth'
import { requireModule, type Module } from '@/server/services/modules'
import type { Ctx, Role } from './context'

export interface RouteArgs<B, Q> {
  ctx: Ctx
  body: B
  query: Q
  params: Record<string, string>
  req: NextRequest
}

interface Options<B, Q> {
  body?: ZodSchema<B>
  query?: ZodSchema<Q>
  /** Permite llamar sin sesión (login, health). */
  public?: boolean
  /** Módulo contratable del que depende la ruta: apagado responde 403. */
  module?: Module
  /** Rol mínimo: staff < manager < owner. */
  role?: Role
  /** Tope del cuerpo en bytes (por defecto 1 MB; las rutas con imágenes lo suben). */
  maxBody?: number
  /** Se permite aunque la cuenta esté en solo lectura (cancelar la baja, cerrar sesión). */
  allowReadOnly?: boolean
}

const RANK: Record<Role, number> = { staff: 1, manager: 2, owner: 3 }
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
export const DEFAULT_MAX_BODY = 1_000_000

export function requireRole(ctx: Ctx, min: Role): void {
  if (RANK[ctx.role] < RANK[min]) {
    throw new ForbiddenError(min === 'owner' ? 'Solo el propietario de la cuenta puede hacer esto' : 'Necesitas permiso de encargado para hacer esto')
  }
}

/**
 * Freno CSRF: las escrituras solo se aceptan desde el propio origen. La cookie
 * ya es SameSite=Lax; esto cierra lo que Lax deja pasar (subdominios, GET raros).
 */
export function checkOrigin(req: NextRequest): void {
  if (!WRITE.has(req.method)) return
  const origin = req.headers.get('origin')
  if (!origin) return // fetch del mismo origen sin cabecera (algunos navegadores) o scripts del servidor
  const allowed = new Set([req.nextUrl.origin])
  if (process.env.NEXT_PUBLIC_APP_URL) allowed.add(new URL(process.env.NEXT_PUBLIC_APP_URL).origin)
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  if (host) { allowed.add(`https://${host}`); allowed.add(`http://${host}`) }
  if (!allowed.has(origin)) throw new ForbiddenError('Petición de otro origen rechazada')
}

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof AppError) {
    return NextResponse.json({ error: { code: e.code, message: e.message, details: e.details } }, { status: e.status })
  }
  const msg = String((e as any)?.message ?? e)
  // Las violaciones de la BD son errores de negocio, no 500: se traducen.
  if (/UNIQUE constraint failed/.test(msg)) {
    return NextResponse.json({ error: { code: 'CONFLICT', message: 'Ya existe un registro con esos datos', details: { constraint: msg.split('failed: ')[1] } } }, { status: 409 })
  }
  if (/FOREIGN KEY constraint failed/.test(msg)) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Referencia a un registro que no existe o no es tuyo', details: {} } }, { status: 400 })
  }
  if (/CHECK constraint failed|DELIVERY_NOTE_|STOCK_LEDGER/.test(msg)) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: traduceCheck(msg), details: { constraint: msg } } }, { status: 400 })
  }
  console.error('[unhandled]', e)
  return NextResponse.json({ error: { code: 'INTERNAL', message: 'Error interno', details: {} } }, { status: 500 })
}

function traduceCheck(msg: string): string {
  if (msg.includes('DELIVERY_NOTE_WITHOUT_LINES')) return 'El albarán no tiene líneas: añade al menos un producto antes de validarlo'
  if (msg.includes('DELIVERY_NOTE_LOCKED')) return 'El albarán está validado o facturado y no se puede modificar'
  if (msg.includes('STOCK_LEDGER')) return 'Los movimientos de stock no se editan: registra un ajuste'
  return 'Los datos no cumplen las reglas de la base de datos'
}

export function route<B = unknown, Q = unknown>(
  opts: Options<B, Q>,
  handler: (a: RouteArgs<B, Q>) => Promise<unknown> | unknown,
) {
  return async (req: NextRequest, context?: { params?: Record<string, string> }): Promise<NextResponse> => {
    try {
      checkOrigin(req)
      const db = getDb()
      const ctx = await authenticate(db, req.cookies.get(COOKIE_NAME)?.value)
      if (!ctx && !opts.public) throw new UnauthorizedError()
      if (ctx && opts.role) requireRole(ctx, opts.role)
      if (ctx && opts.module) requireModule(ctx, opts.module)
      if (ctx?.readOnly && WRITE.has(req.method) && !opts.allowReadOnly) throw new ForbiddenError('La cuenta está en solo lectura (baja programada o suspendida)')
      const len = Number(req.headers.get('content-length') ?? 0)
      if (len > (opts.maxBody ?? DEFAULT_MAX_BODY)) throw new PayloadTooLargeError()

      let body: B = undefined as B
      if (opts.body) {
        const ct = req.headers.get('content-type') ?? ''
        if (!ct.includes('application/json')) throw new ValidationError('La petición tiene que ser JSON')
        let raw: unknown
        try {
          const text = await req.text()
          if (text.length > (opts.maxBody ?? DEFAULT_MAX_BODY)) throw new PayloadTooLargeError()
          raw = JSON.parse(text)
        } catch (e) {
          if (e instanceof PayloadTooLargeError) throw e
          throw new ValidationError('Petición no válida: el cuerpo no es JSON')
        }
        const r = opts.body.safeParse(raw)
        if (!r.success) {
          const first = r.error.issues[0]
          throw new ValidationError(first ? `${first.path.join('.') || 'campo'}: ${first.message}` : 'Datos no válidos', { issues: r.error.issues.slice(0, 5) })
        }
        body = r.data
      }
      let query: Q = undefined as Q
      if (opts.query) {
        const r = opts.query.safeParse(Object.fromEntries(req.nextUrl.searchParams))
        if (!r.success) throw new ValidationError('Parámetros no válidos', { issues: r.error.issues.slice(0, 5) })
        query = r.data
      }
      const out = await handler({ ctx: ctx as Ctx, body, query, params: context?.params ?? {}, req })
      if (out instanceof NextResponse) return out
      return NextResponse.json(out ?? { ok: true })
    } catch (e) {
      return errorResponse(e)
    }
  }
}

/**
 * IP del cliente detrás del proxy de Easypanel (Traefik). Traefik añade la IP
 * real al final de X-Forwarded-For: se toma la última, que es la que puso el
 * proxy de confianza, no la primera, que la puede inventar cualquiera.
 */
export const clientIp = (req: NextRequest) => {
  const xff = req.headers.get('x-forwarded-for')
  if (xff) {
    const parts = xff.split(',').map(s => s.trim()).filter(Boolean)
    if (parts.length) return parts[parts.length - 1]
  }
  return req.headers.get('x-real-ip') || req.ip || 'unknown'
}
