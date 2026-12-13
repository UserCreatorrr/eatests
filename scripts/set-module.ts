// Uso: npx tsx scripts/set-module.ts <ruta.db> <email del dueño> <módulo> on|off
// Activa o apaga un módulo contratable para la organización de ese usuario.
import { openDatabase } from '@/server/db/connection'
import { MODULES, moduleMap, setModule } from '@/server/services/modules'

const [file, email, module, state] = process.argv.slice(2)
if (!file || !email || !module || !['on', 'off'].includes(state ?? '')) {
  console.error(`Uso: set-module.ts <ruta.db> <email> <${MODULES.join('|')}> on|off`); process.exit(1)
}
const db = openDatabase(file)
const m = db.prepare(`SELECT m.org_id, o.name FROM users u JOIN memberships m ON m.user_id = u.id JOIN organizations o ON o.id = m.org_id
                      WHERE u.email = ? ORDER BY m.created_at LIMIT 1`).get(email.toLowerCase().trim()) as { org_id: number; name: string } | undefined
if (!m) { console.error('Usuario no encontrado'); process.exit(1) }
setModule(db, m.org_id, module, state === 'on')
console.log(`Organización ${m.org_id} (${m.name}):`, JSON.stringify(moduleMap(db, m.org_id)))
db.close()
