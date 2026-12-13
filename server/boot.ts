// Arranque en el runtime de Node: comprueba el entorno, abre la BD
// (migraciones al arrancar, no en la primera petición) y lanza el planificador.
import { checkEnv } from './env'
import { getDb } from './db/connection'
import { startScheduler } from './jobs/runner'

export function boot() {
  if (process.env.NEXT_PHASE === 'phase-production-build') return
  const env = checkEnv()
  for (const d of env.disabled) console.warn(`[arranque] apagado: ${d}`)
  if (!env.ok) {
    console.error(`[arranque] faltan variables obligatorias:\n  ${env.errors.join('\n  ')}`)
    process.exit(1)
  }
  const db = getDb()
  console.info('[arranque] BD lista')
  if (process.env.SCHEDULER_DISABLED !== 'true') startScheduler(db)
}
