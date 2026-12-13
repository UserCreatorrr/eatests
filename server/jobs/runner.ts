import type { DB } from '@/server/db/connection'
import { JOBS } from './index'
import { tick } from './scheduler'

declare global {
  // eslint-disable-next-line no-var
  var __mbScheduler: NodeJS.Timeout | undefined
}

/** Un tick por minuto. Sin solaparse: si uno tarda, el siguiente espera. */
export function startScheduler(db: DB): void {
  if (globalThis.__mbScheduler) return
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try { await tick(db, JOBS) } catch (e) { console.error('[planificador]', e) } finally { running = false }
  }
  globalThis.__mbScheduler = setInterval(run, 60_000)
  globalThis.__mbScheduler.unref?.()
  setTimeout(run, 15_000).unref?.()
  console.info('[planificador] en marcha')
}
