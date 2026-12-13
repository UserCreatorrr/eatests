// Copias de la base de datos. `VACUUM INTO` hace una copia consistente y
// compacta sin parar la app (incluye lo que está en el WAL). Se comprime, se
// guarda en /data/backups y, si hay bucket configurado, se sube fuera del
// servidor. Retención local: 14 diarias y 8 semanales (domingos).
import fs from 'fs'
import path from 'path'
import { gunzipSync, gzipSync } from 'zlib'
import { s3Config, s3Put } from '@/server/adapters/s3'
import type { DB } from '@/server/db/connection'

export const backupDir = () => process.env.BACKUP_DIR || (process.env.NODE_ENV === 'production' ? '/data/backups' : './backups')

export interface BackupResult { file: string; bytes: number; uploaded: boolean; uploadError?: string; pruned: number }

const stamp = (d = new Date()) => d.toISOString().slice(0, 19).replace(/[:T]/g, '-')

/** Copia consistente sin comprimir (para restaurar o descargar). */
export function snapshot(db: DB, target: string): void {
  fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true })
  if (fs.existsSync(target)) fs.unlinkSync(target)
  db.prepare('VACUUM INTO ?').run(target)
}

export async function backupNow(db: DB, opts: { label?: string; upload?: boolean } = {}): Promise<BackupResult> {
  const dir = backupDir()
  fs.mkdirSync(dir, { recursive: true })
  const name = `marginbite-${stamp()}${opts.label ? `-${opts.label}` : ''}.db`
  const raw = path.join(dir, name)
  snapshot(db, raw)
  const gz = `${raw}.gz`
  fs.writeFileSync(gz, gzipSync(fs.readFileSync(raw), { level: 9 }))
  fs.unlinkSync(raw)
  const bytes = fs.statSync(gz).size

  let uploaded = false, uploadError: string | undefined
  const cfg = opts.upload === false ? null : s3Config()
  if (cfg) {
    try { await s3Put(cfg, `${cfg.prefix}${path.basename(gz)}`, fs.readFileSync(gz), 'application/gzip'); uploaded = true }
    catch (e: any) { uploadError = String(e?.message ?? e).slice(0, 300) }
  }
  const pruned = pruneBackups(dir)
  return { file: gz, bytes, uploaded, uploadError, pruned }
}

/** Deja las 14 copias diarias más recientes y una por semana de las 8 últimas semanas. */
export function pruneBackups(dir = backupDir(), now = new Date()): number {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^marginbite-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.db\.gz$/.test(f)).sort().reverse() : []
  const keep = new Set<string>()
  const days = new Set<string>(), weeks = new Set<string>()
  for (const f of files) {
    const day = f.slice(11, 21)
    const date = new Date(`${day}T00:00:00Z`)
    const ageDays = (now.getTime() - date.getTime()) / 86400_000
    if (!days.has(day) && days.size < 14) { days.add(day); keep.add(f); continue }
    const monday = new Date(date); monday.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
    const wk = monday.toISOString().slice(0, 10)
    if (ageDays <= 8 * 7 && !weeks.has(wk) && weeks.size < 8) { weeks.add(wk); keep.add(f) }
  }
  let n = 0
  for (const f of files) if (!keep.has(f)) { fs.unlinkSync(path.join(dir, f)); n++ }
  return n
}

export function listBackups(dir = backupDir()) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(f => f.endsWith('.db.gz') || f.endsWith('.db')).sort().reverse()
    .map(f => ({ file: f, bytes: fs.statSync(path.join(dir, f)).size, at: fs.statSync(path.join(dir, f)).mtime.toISOString() }))
}

/** Descomprime una copia a un fichero .db y comprueba que esté sana. */
export function unpackBackup(src: string, target: string): void {
  const data = src.endsWith('.gz') ? gunzipSync(fs.readFileSync(src)) : fs.readFileSync(src)
  fs.writeFileSync(target, data)
  const Database = require('better-sqlite3')
  const check = new Database(target, { readonly: true })
  try {
    const r = check.pragma('integrity_check', { simple: true })
    if (r !== 'ok') throw new Error(`La copia está dañada: ${r}`)
  } finally { check.close() }
}
