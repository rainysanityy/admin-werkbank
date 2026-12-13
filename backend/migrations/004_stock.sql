-- Lager für den User-Help-Desk (UHD): Laptops, Monitore, Tastaturen, Zubehör.
-- Artikel mit Seriennummer werden als einzelne Geräte geführt, Zubehör nur als Menge.
-- Jede Buchung landet im Lagerjournal (nur INSERT, keine Änderung/Löschung durch die Anwendung).
SET search_path TO werkbank;

CREATE TABLE stock_articles (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category      TEXT NOT NULL CHECK (category IN ('laptop','desktop','monitor','dock','keyboard','mouse','headset','phone','tablet','cable','printer','other')),
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  manufacturer  TEXT NOT NULL DEFAULT '' CHECK (char_length(manufacturer) <= 120),
  serialized    BOOLEAN NOT NULL DEFAULT false,
  -- nur bei serialized = false: Bestand als Menge
  quantity      INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  min_quantity  INTEGER NOT NULL DEFAULT 0 CHECK (min_quantity BETWEEN 0 AND 100000),
  location      TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 120),
  notes         TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  created_by    TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT stock_articles_qty_chk CHECK (serialized = false OR quantity = 0)
);
CREATE UNIQUE INDEX stock_articles_name_uniq ON stock_articles (category, lower(manufacturer), lower(name));

CREATE TABLE stock_devices (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id     UUID NOT NULL REFERENCES stock_articles(id) ON DELETE RESTRICT,
  serial_no      TEXT NOT NULL CHECK (char_length(serial_no) BETWEEN 1 AND 120),
  asset_tag      TEXT NOT NULL DEFAULT '' CHECK (char_length(asset_tag) <= 60),
  status         TEXT NOT NULL DEFAULT 'stock' CHECK (status IN ('stock','issued','repair','retired')),
  assigned_to    TEXT NOT NULL DEFAULT '' CHECK (char_length(assigned_to) <= 160),
  assigned_at    TIMESTAMPTZ,
  location       TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 120),
  purchase_date  DATE,
  warranty_until DATE,
  notes          TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  created_by     TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by     TEXT NOT NULL,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT stock_devices_assign_chk CHECK ((status = 'issued') = (assigned_to <> ''))
);
CREATE UNIQUE INDEX stock_devices_serial_uniq ON stock_devices (article_id, lower(serial_no));
CREATE UNIQUE INDEX stock_devices_asset_uniq ON stock_devices (lower(asset_tag)) WHERE asset_tag <> '';
CREATE INDEX stock_devices_status_idx ON stock_devices (status, article_id);

CREATE TABLE stock_movements (
  id           BIGSERIAL PRIMARY KEY,
  article_id   UUID REFERENCES stock_articles(id) ON DELETE SET NULL,
  device_id    UUID REFERENCES stock_devices(id) ON DELETE SET NULL,
  article_name TEXT NOT NULL,
  serial_no    TEXT NOT NULL DEFAULT '',
  kind         TEXT NOT NULL CHECK (kind IN ('in','out','return','repair','retire','correct')),
  quantity     INTEGER NOT NULL,
  person       TEXT NOT NULL DEFAULT '' CHECK (char_length(person) <= 160),
  ticket       TEXT NOT NULL DEFAULT '' CHECK (char_length(ticket) <= 60),
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_by   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_time_idx ON stock_movements (created_at DESC);
CREATE INDEX stock_movements_article_idx ON stock_movements (article_id, created_at DESC);

REVOKE ALL ON stock_articles, stock_devices, stock_movements FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON stock_articles, stock_devices TO werkbank_app;
-- Journal: nur lesen und anhängen
GRANT SELECT, INSERT ON stock_movements TO werkbank_app;
GRANT USAGE ON SEQUENCE stock_movements_id_seq TO werkbank_app;
