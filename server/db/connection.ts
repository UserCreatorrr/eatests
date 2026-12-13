// Única conexión a SQLite del proceso. Pragmas de producción y migraciones al
// abrir. `openDatabase(':memory:')` sirve para tests.
import Database from 'better-sqlite3'
import fs from 'fs'
import path from 'path'
import { runMigrations } from './migrate'
import { migrations } from './migrations'

export type DB = Database.Database

export function openDatabase(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  if (file !== ':memory:') backupBeforeMigrating(db, file)
  runMigrations(db)
  return db
}

/** Si hay migraciones pendientes sobre una BD con datos, copia antes de tocarla. */
function backupBeforeMigrating(db: DB, file: string): void {
  const has = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'`).get()
  if (!has) return
  const v = (db.prepare('SELECT MAX(id) AS v FROM schema_migrations').get() as { v: number | null }).v ?? 0
  if (v >= migrations.length) return
  const dir = process.env.BACKUP_DIR || path.join(path.dirname(path.resolve(file)), 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, `pre-migracion-${v}-a-${migrations.length}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`)
  db.prepare('VACUUM INTO ?').run(target)
  console.info(`[bd] copia antes de migrar: ${target}`)
}

const DB_PATH =
  process.env.DB_PATH ||
  (process.env.NODE_ENV === 'production' ? '/data/marginbite-v2.db' : './marginbite-v2.db')

declare global {
  // eslint-disable-next-line no-var
  var __mbdb: DB | undefined
}

/** Conexión compartida (sobrevive al hot reload de Next en desarrollo). */
export function getDb(): DB {
  if (!globalThis.__mbdb) globalThis.__mbdb = openDatabase(DB_PATH)
  return globalThis.__mbdb
}

/** Solo tests: sustituye la conexión compartida por una BD en memoria. */
export function useDatabase(db: DB | undefined): void {
  globalThis.__mbdb = db
}
