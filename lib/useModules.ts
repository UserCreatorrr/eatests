'use client'
// Qué módulos tiene activos la cuenta. Una sola petición por carga de página,
// compartida por todos los componentes. Mientras carga se asume activo para
// no parpadear en las cuentas que lo tienen todo.
import { useEffect, useState } from 'react'
import { api } from './api'

export type Modules = { inventory: boolean }
const ALL: Modules = { inventory: true }
let cache: Promise<Modules> | null = null

export function useModules(): Modules & { loaded: boolean } {
  const [m, setM] = useState<Modules & { loaded: boolean }>({ ...ALL, loaded: false })
  useEffect(() => {
    cache ??= api.get('/api/auth/me').then(r => ({ ...ALL, ...(r.modules ?? {}) })).catch(() => { cache = null; return ALL })
    let alive = true
    cache.then(v => { if (alive) setM({ ...v, loaded: true }) })
    return () => { alive = false }
  }, [])
  return m
}
