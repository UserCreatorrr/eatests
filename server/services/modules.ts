// Módulos contratables. Un módulo apagado no se ve en el menú y su API
// responde 403: los datos siguen ahí y vuelven al activarlo.
import type { DB } from '@/server/db/connection'
import { AppError, ValidationError } from '@/server/domain/errors'

export const MODULES = ['inventory'] as const
export type Module = (typeof MODULES)[number]

export const MODULE_LABEL: Record<Module, string> = { inventory: 'Inventario y movimientos de stock' }

export class ModuleDisabledError extends AppError {
  constructor(module: Module) { super(`El módulo "${MODULE_LABEL[module]}" no está activo en tu cuenta`, 'MODULE_DISABLED', 403, { module }) }
}

export function disabledModules(db: DB, orgId: number): Module[] {
  const rows = db.prepare('SELECT module FROM org_disabled_modules WHERE org_id = ?').all(orgId) as { module: string }[]
  return rows.map(r => r.module).filter((m): m is Module => (MODULES as readonly string[]).includes(m))
}

export const moduleEnabled = (db: DB, orgId: number, module: Module): boolean => !disabledModules(db, orgId).includes(module)

export function requireModule(ctx: { db: DB; orgId: number }, module: Module): void {
  if (!moduleEnabled(ctx.db, ctx.orgId, module)) throw new ModuleDisabledError(module)
}

/** Estado de todos los módulos, para el frontend. */
export function moduleMap(db: DB, orgId: number): Record<Module, boolean> {
  const off = disabledModules(db, orgId)
  return Object.fromEntries(MODULES.map(m => [m, !off.includes(m)])) as Record<Module, boolean>
}

export function setModule(db: DB, orgId: number, module: string, enabled: boolean): void {
  if (!(MODULES as readonly string[]).includes(module)) throw new ValidationError(`Módulo desconocido: ${module}`)
  if (enabled) db.prepare('DELETE FROM org_disabled_modules WHERE org_id = ? AND module = ?').run(orgId, module)
  else db.prepare('INSERT OR IGNORE INTO org_disabled_modules (org_id, module) VALUES (?, ?)').run(orgId, module)
  db.prepare(`INSERT INTO audit_log (org_id, user_id, action, entity, entity_id, data_json) VALUES (?, NULL, ?, 'module', ?, NULL)`)
    .run(orgId, enabled ? 'enable' : 'disable', module)
}
