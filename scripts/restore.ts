// Restaura una copia sobre la base de datos en uso.
//
//   npx tsx scripts/restore.ts <copia.db.gz> [destino.db]
//
// 1. Comprueba que la copia esté sana.
// 2. Guarda la BD actual como /data/backups/marginbite-<fecha>-pre-restore.db.gz.
// 3. Copia la copia encima de la BD con la API de backup de SQLite (segura
//    aunque la app esté abierta).
// Después hay que reiniciar el servicio en Easypanel. Ver docs/OPERACION.md.
import fs from 'fs'
import os from 'os'
import path from 'path'
import Database from 'better-sqlite3'
import { backupNow, unpackBackup } from '../server/services/backup'

async function main() {
  const [src, dest = process.env.DB_PATH || '/data/marginbite-v2.db'] = process.argv.slice(2)
  if (!src || !fs.existsSync(src)) { console.error('Uso: npx tsx scripts/restore.ts <copia.db.gz> [destino.db]'); process.exit(1) }
  const tmp = path.join(os.tmpdir(), `restore-${Date.now()}.db`)
  unpackBackup(src, tmp)
  console.log('Copia sana:', src)

  if (fs.existsSync(dest)) {
    const live = new Database(dest)
    const pre = await backupNow(live, { label: 'pre-restore', upload: false })
    live.close()
    console.log('BD actual guardada en', pre.file)
  }
  const from = new Database(tmp, { readonly: true })
  await from.backup(dest)
  from.close()
  fs.unlinkSync(tmp)
  const check = new Database(dest, { readonly: true })
  const m = check.prepare('SELECT MAX(id) AS v FROM schema_migrations').get() as { v: number }
  console.log(`Restaurada en ${dest} (esquema ${m.v}). Reinicia el servicio en Easypanel.`)
  check.close()
}

main().catch(e => { console.error(e); process.exit(1) })
