// Registro ordenado de migraciones. Una migración aplicada no se edita jamás:
// su checksum queda guardado y un cambio posterior se detecta al arrancar.
import { sql as m0001 } from './0001_initial'
import { sql as m0002 } from './0002_org_modules'
import { sql as m0003 } from './0003_security'
import { sql as m0004 } from './0004_accounts'
import { sql as m0005 } from './0005_comms'
import { sql as m0006 } from './0006_import'
import { sql as m0007 } from './0007_channels'

export interface Migration {
  id: number
  name: string
  sql: string
}

export const migrations: Migration[] = [
  { id: 1, name: 'initial', sql: m0001 },
  { id: 2, name: 'org_modules', sql: m0002 },
  { id: 3, name: 'security', sql: m0003 },
  { id: 4, name: 'accounts', sql: m0004 },
  { id: 5, name: 'comms', sql: m0005 },
  { id: 6, name: 'import', sql: m0006 },
  { id: 7, name: 'channels', sql: m0007 },
]
