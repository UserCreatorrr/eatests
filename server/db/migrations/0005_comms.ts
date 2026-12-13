// Fase 2 de producción: planificador, informe diario por correo, avisos con
// preferencias por usuario, mensajes de pedidos (WhatsApp de entrada) y
// consumo de IA por organización.
export const sql = `
-- Cada trabajo corre una sola vez por periodo: la clave primaria lo garantiza.
CREATE TABLE jobs_runs (
  job         TEXT NOT NULL,
  period_key  TEXT NOT NULL,
  started_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at TEXT,
  ok          INTEGER CHECK (ok IS NULL OR ok IN (0,1)),
  detail      TEXT,
  PRIMARY KEY (job, period_key)
);

ALTER TABLE organizations ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Europe/Madrid';
ALTER TABLE organizations ADD COLUMN report_hour INTEGER NOT NULL DEFAULT 8 CHECK (report_hour BETWEEN 0 AND 23);
ALTER TABLE organizations ADD COLUMN ai_monthly_tokens INTEGER;

-- El GET del brief escribía una fila nueva en cada visita: se deja la última.
DELETE FROM report_briefs WHERE id NOT IN (
  SELECT MAX(id) FROM report_briefs GROUP BY org_id, scope, IFNULL(location_id, 0), brief_date
);
CREATE UNIQUE INDEX report_briefs_unique ON report_briefs(org_id, scope, IFNULL(location_id, 0), brief_date);

-- Sin fila, valen los valores por defecto: campana sí, push solo lo urgente, correo no.
CREATE TABLE notification_prefs (
  user_id    TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id     INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  alert_type TEXT    NOT NULL,
  in_app     INTEGER NOT NULL DEFAULT 1 CHECK (in_app IN (0,1)),
  push       INTEGER NOT NULL DEFAULT 1 CHECK (push IN (0,1)),
  email      INTEGER NOT NULL DEFAULT 0 CHECK (email IN (0,1)),
  PRIMARY KEY (user_id, org_id, alert_type)
);

-- Conversación con el proveedor sobre un pedido: lo que sale y lo que contesta.
CREATE TABLE order_messages (
  id          INTEGER PRIMARY KEY,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  order_id    INTEGER NOT NULL,
  direction   TEXT    NOT NULL CHECK (direction IN ('out','in')),
  channel     TEXT    NOT NULL CHECK (channel IN ('email','whatsapp','manual')),
  body        TEXT,
  status      TEXT,
  external_id TEXT,
  outbox_id   INTEGER REFERENCES outbox(id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (org_id, order_id) REFERENCES purchase_orders(org_id, id) ON DELETE CASCADE
);
CREATE INDEX order_messages_order ON order_messages(org_id, order_id);
CREATE INDEX order_messages_ext ON order_messages(external_id);

CREATE TABLE ai_usage (
  org_id     INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day        TEXT    NOT NULL,
  kind       TEXT    NOT NULL,
  calls      INTEGER NOT NULL DEFAULT 0,
  tokens_in  INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, day, kind)
);
`
