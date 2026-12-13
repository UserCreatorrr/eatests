// Planificador interno: un bucle por minuto dentro del único contenedor.
// Cada trabajo declara su periodo (hora, día) y `jobs_runs` impide que corra
// dos veces en el mismo periodo, aunque el proceso se reinicie a mitad.
import type { DB } from '@/server/db/connection'
import { nowIso } from '@/server/domain/dates'

export interface Job {
  name: string
  /** Clave del periodo actual, o null si ahora no toca. */
  period: (now: Date) => string | null
  run: (db: DB, now: Date) => Promise<string | void> | string | void
}

/** Ejecuta los trabajos que toquen ahora. Devuelve los que corrieron. */
export async function tick(db: DB, jobs: Job[], now = new Date()): Promise<{ job: string; ok: boolean; detail?: string }[]> {
  const out: { job: string; ok: boolean; detail?: string }[] = []
  for (const j of jobs) {
    const key = j.period(now)
    if (!key) continue
    const claimed = db.prepare('INSERT OR IGNORE INTO jobs_runs (job, period_key) VALUES (?, ?)').run(j.name, key).changes
    if (!claimed) continue
    try {
      const detail = (await j.run(db, now)) ?? undefined
      db.prepare('UPDATE jobs_runs SET finished_at = ?, ok = 1, detail = ? WHERE job = ? AND period_key = ?').run(nowIso(), detail ? String(detail).slice(0, 1000) : null, j.name, key)
      out.push({ job: j.name, ok: true, detail: detail ?? undefined })
    } catch (e: any) {
      const msg = String(e?.stack ?? e?.message ?? e).slice(0, 1000)
      console.error(`[job ${j.name}]`, e)
      db.prepare('UPDATE jobs_runs SET finished_at = ?, ok = 0, detail = ? WHERE job = ? AND period_key = ?').run(nowIso(), msg, j.name, key)
      out.push({ job: j.name, ok: false, detail: msg })
    }
  }
  return out
}

// Periodos habituales (en hora de Madrid, que es donde están los clientes).
export function madridParts(d: Date, tz = 'Europe/Madrid') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) }
}

export const everyMinutes = (n: number) => (now: Date) => {
  const slot = Math.floor(now.getTime() / (n * 60_000))
  return String(slot)
}

/** Una vez al día a partir de la hora indicada (hora de Madrid). */
export const dailyAt = (hour: number) => (now: Date) => {
  const m = madridParts(now)
  return m.hour >= hour ? m.date : null
}

export function recentRuns(db: DB, limit = 50) {
  return db.prepare('SELECT job, period_key, started_at, finished_at, ok, detail FROM jobs_runs ORDER BY started_at DESC LIMIT ?').all(limit)
}

/** Borra el historial de más de 30 días. */
export function cleanupRuns(db: DB): number {
  const cutoff = new Date(Date.now() - 30 * 86400_000).toISOString()
  return db.prepare('DELETE FROM jobs_runs WHERE started_at < ?').run(cutoff).changes
}
