// Módulos apagados por organización. Sin fila, el módulo está activo: así las
// cuentas existentes no cambian y solo se apaga lo que no está contratado.
export const sql = `
CREATE TABLE org_disabled_modules (
  org_id     INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  module     TEXT    NOT NULL CHECK (length(trim(module)) > 0),
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (org_id, module)
);
`
