// Fase 1 de producción: correo del sistema, recuperar contraseña, verificar
// correo, invitaciones de equipo y baja de cuenta con periodo de gracia.
export const sql = `
ALTER TABLE users ADD COLUMN email_verified_at TEXT;
-- Las cuentas que ya existen se dan por verificadas: entraron con su correo.
UPDATE users SET email_verified_at = created_at;

-- Tokens de un solo uso (recuperar contraseña, verificar correo, borrar cuenta).
-- Solo se guarda el hash: quien lea la BD no puede usarlos.
CREATE TABLE auth_tokens (
  hash       TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('reset','verify','delete_org')),
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX auth_tokens_user ON auth_tokens(user_id, kind);

CREATE TABLE invitations (
  id          INTEGER PRIMARY KEY,
  token_hash  TEXT    NOT NULL UNIQUE,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email       TEXT    NOT NULL COLLATE NOCASE CHECK (email LIKE '%_@_%'),
  role        TEXT    NOT NULL CHECK (role IN ('owner','manager','staff')),
  invited_by  TEXT    REFERENCES users(id) ON DELETE SET NULL,
  expires_at  TEXT    NOT NULL,
  accepted_at TEXT,
  revoked_at  TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX invitations_org ON invitations(org_id);

-- Todo lo que sale (correo, WhatsApp, push) pasa por aquí: se reintenta y queda rastro.
CREATE TABLE outbox (
  id           INTEGER PRIMARY KEY,
  org_id       INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  channel      TEXT    NOT NULL CHECK (channel IN ('email','whatsapp','push')),
  recipient    TEXT    NOT NULL,
  subject      TEXT,
  payload_json TEXT    NOT NULL CHECK (json_valid(payload_json)),
  status       TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  next_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ref_type     TEXT,
  ref_id       TEXT,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at      TEXT
);
CREATE INDEX outbox_pending ON outbox(status, next_at);
CREATE INDEX outbox_org ON outbox(org_id, created_at);
CREATE INDEX outbox_ref ON outbox(ref_type, ref_id);

ALTER TABLE organizations ADD COLUMN delete_requested_at TEXT;
`
