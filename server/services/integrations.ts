// Credenciales de servicios externos de cada organización (Gmail, WhatsApp),
// siempre cifradas. Una organización nunca ve ni usa las de otra.
import { decrypt, encrypt, isEncrypted } from '@/server/adapters/crypto'
import type { DB } from '@/server/db/connection'
import { nowIso } from '@/server/domain/dates'

export type IntegrationKind = 'gmail' | 'whatsapp'

export function getIntegration<T = any>(db: DB, orgId: number, kind: IntegrationKind): T | null {
  const row = db.prepare('SELECT data_enc FROM org_integrations WHERE org_id = ? AND kind = ?').get(orgId, kind) as { data_enc: string } | undefined
  if (!row) return null
  try {
    if (isEncrypted(row.data_enc)) return JSON.parse(decrypt(row.data_enc))
    // Heredado en claro: se cifra en cuanto se lee.
    const data = JSON.parse(row.data_enc)
    setIntegration(db, orgId, kind, data)
    return data
  } catch { return null }
}

export function setIntegration(db: DB, orgId: number, kind: IntegrationKind, data: unknown): void {
  db.prepare(`INSERT INTO org_integrations (org_id, kind, data_enc, updated_at) VALUES (?, ?, ?, ?)
              ON CONFLICT(org_id, kind) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at`)
    .run(orgId, kind, encrypt(JSON.stringify(data)), nowIso())
}

export function deleteIntegration(db: DB, orgId: number, kind: IntegrationKind): void {
  db.prepare('DELETE FROM org_integrations WHERE org_id = ? AND kind = ?').run(orgId, kind)
}
