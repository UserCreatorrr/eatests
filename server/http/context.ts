// Contexto de una petición autenticada: quién es, en qué organización y con
// qué rol. Los servicios reciben esto, nunca la petición HTTP.
import type { DB } from '@/server/db/connection'

export type Role = 'owner' | 'manager' | 'staff'

export interface Ctx {
  db: DB
  userId: string
  email: string
  orgId: number
  role: Role
  sessionId: string
  /** Cuenta en baja o suspendida: solo lectura. */
  readOnly?: boolean
}

/** Contexto para trabajos del sistema (planificador): actúa como propietario de la organización. */
export function systemCtx(db: DB, orgId: number): Ctx {
  return { db, userId: 'system', email: 'system@marginbite', orgId, role: 'owner', sessionId: 'system' }
}
