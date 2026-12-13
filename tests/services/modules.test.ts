// Módulos contratables: apagado por organización, sin afectar a las demás.
import { describe, expect, it } from 'vitest'
import { openDatabase } from '@/server/db/connection'
import { ModuleDisabledError, moduleMap, requireModule, setModule } from '@/server/services/modules'
import { testCtx } from '../helpers'

describe('módulos por organización', () => {
  it('todo activo por defecto; apagar afecta solo a esa organización y se puede volver a activar', () => {
    const db = openDatabase(':memory:')
    const a = testCtx(db, 'A'), b = testCtx(db, 'B')
    expect(moduleMap(db, a.orgId)).toEqual({ inventory: true })
    setModule(db, a.orgId, 'inventory', false)
    setModule(db, a.orgId, 'inventory', false)
    expect(moduleMap(db, a.orgId)).toEqual({ inventory: false })
    expect(moduleMap(db, b.orgId)).toEqual({ inventory: true })
    expect(() => requireModule(a, 'inventory')).toThrow(ModuleDisabledError)
    expect(() => requireModule(b, 'inventory')).not.toThrow()
    setModule(db, a.orgId, 'inventory', true)
    expect(() => requireModule(a, 'inventory')).not.toThrow()
    expect(db.prepare("SELECT action FROM audit_log WHERE entity = 'module' ORDER BY id").all().map((r: any) => r.action)).toEqual(['disable', 'disable', 'enable'])
  })
  it('rechaza un módulo que no existe', () => {
    const a = testCtx()
    expect(() => setModule(a.db, a.orgId, 'nope', false)).toThrow(/desconocido/)
  })
})
