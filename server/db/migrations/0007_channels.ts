// Fase 6: precio y food cost por canal (sala, delivery, catering...).
// Cada canal tiene su comisión; cada plato puede tener su precio y su coste
// de envase por canal. Sin precio propio, el plato usa su PVP general.
export const sql = `
CREATE TABLE sales_channels (
  id             INTEGER PRIMARY KEY,
  org_id         INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name           TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
  commission_pct REAL    NOT NULL DEFAULT 0 CHECK (commission_pct >= 0 AND commission_pct < 100),
  sort_order     INTEGER NOT NULL DEFAULT 0,
  active         INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (org_id, name),
  UNIQUE (org_id, id)
);

CREATE TABLE recipe_channel_prices (
  org_id         INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  recipe_id      INTEGER NOT NULL,
  channel_id     INTEGER NOT NULL,
  price          REAL    CHECK (price IS NULL OR price >= 0),
  packaging_cost REAL    CHECK (packaging_cost IS NULL OR packaging_cost >= 0),
  updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (org_id, recipe_id, channel_id),
  FOREIGN KEY (org_id, recipe_id)  REFERENCES recipes(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, channel_id) REFERENCES sales_channels(org_id, id) ON DELETE CASCADE
);

INSERT INTO sales_channels (org_id, name, commission_pct, sort_order)
  SELECT id, 'Sala', 0, 1 FROM organizations;
INSERT INTO sales_channels (org_id, name, commission_pct, sort_order)
  SELECT id, 'Delivery', 30, 2 FROM organizations;
INSERT INTO sales_channels (org_id, name, commission_pct, sort_order)
  SELECT id, 'Catering', 0, 3 FROM organizations;
`
