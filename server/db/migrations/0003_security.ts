// Fase 0 de producción: integraciones por organización (antes el token de
// Gmail era global y una cuenta enviaba los pedidos de todas) y límite de
// peticiones persistente (antes vivía en memoria y se perdía al reiniciar).
export const sql = `
CREATE TABLE org_integrations (
  org_id     INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN ('gmail','whatsapp')),
  data_enc   TEXT    NOT NULL,
  updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (org_id, kind)
);

-- El token global heredado de la v1 pasa a la organización 1 (la de Pablo, que
-- fue quien lo conectó). Si viene en claro, el servicio lo cifra al leerlo.
INSERT INTO org_integrations (org_id, kind, data_enc)
  SELECT 1, 'gmail', value FROM app_settings
   WHERE key = 'gmail_tokens' AND EXISTS (SELECT 1 FROM organizations WHERE id = 1);
DELETE FROM app_settings WHERE key = 'gmail_tokens';

CREATE TABLE rate_limits (
  key      TEXT    PRIMARY KEY,
  n        INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
`
