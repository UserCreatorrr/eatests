// Fase 3 de producción: importador universal con historial de lotes y
// posibilidad de deshacer, y ventas por plato (alimentan el consumo teórico).
export const sql = `
CREATE TABLE import_batches (
  id          INTEGER PRIMARY KEY,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     TEXT,
  profile     TEXT    NOT NULL,
  files_json  TEXT    NOT NULL CHECK (json_valid(files_json)),
  report_json TEXT    NOT NULL CHECK (json_valid(report_json)),
  status      TEXT    NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','undone')),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  undone_at   TEXT
);
CREATE INDEX import_batches_org ON import_batches(org_id, created_at);

-- Qué tocó cada lote: lo creado se borra al deshacer y lo actualizado se
-- devuelve a como estaba (before_json).
CREATE TABLE import_batch_items (
  id          INTEGER PRIMARY KEY,
  batch_id    INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  entity      TEXT    NOT NULL,
  entity_id   INTEGER NOT NULL,
  action      TEXT    NOT NULL CHECK (action IN ('create','update')),
  before_json TEXT    CHECK (before_json IS NULL OR json_valid(before_json))
);
CREATE INDEX import_batch_items_batch ON import_batch_items(batch_id);

CREATE TABLE dish_sales (
  id          INTEGER PRIMARY KEY,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  sale_date   TEXT    NOT NULL CHECK (sale_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  -- Sin FK: si la receta se borra, la venta histórica se queda con su nombre.
  recipe_id   INTEGER,
  dish_name   TEXT    NOT NULL CHECK (length(trim(dish_name)) > 0),
  qty         REAL    NOT NULL CHECK (qty >= 0),
  revenue     REAL    CHECK (revenue IS NULL OR revenue >= 0),
  location_id INTEGER,
  source      TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (org_id, location_id) REFERENCES locations(org_id, id)
);
CREATE INDEX dish_sales_org_date ON dish_sales(org_id, sale_date);
`
