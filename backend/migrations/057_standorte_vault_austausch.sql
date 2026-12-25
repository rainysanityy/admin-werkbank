-- Standorte: jeder Vault-Eintrag gehört zu einem Standort, sichtbar nur für dessen Admins.
-- Austausch: Zertifikate, Kennwörter und Notizen werden an einen anderen Standort übergeben und dort angenommen.
SET search_path TO werkbank;

CREATE TABLE sites (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Kennung im Service-Portal; sobald ein Standort eine hat, pflegt nur noch das Portal die Liste
  portal_id   UUID UNIQUE,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  active      BOOLEAN NOT NULL DEFAULT true,
  sort_order  INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX sites_name_uniq ON sites (lower(name));
INSERT INTO sites (name, sort_order) VALUES ('Hauptstandort', 1), ('Nebenstandort', 2);

-- Welche Admins zu welchem Standort gehören. Alle bisherigen Admins kommen zu beiden Standorten, damit sich zuerst nichts ändert.
CREATE TABLE site_admins (
  site_id     UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  sub         TEXT NOT NULL CHECK (char_length(sub) BETWEEN 1 AND 100),
  added_by    TEXT NOT NULL,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, sub)
);
CREATE INDEX site_admins_sub_idx ON site_admins (sub);
INSERT INTO site_admins (site_id, sub, added_by)
SELECT s.id, p.sub, 'system' FROM sites s CROSS JOIN werkbank_people p WHERE p.role = 'admin';

ALTER TABLE vault_items ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
UPDATE vault_items SET site_id = (SELECT id FROM sites WHERE name = 'Hauptstandort');
ALTER TABLE vault_items ALTER COLUMN site_id SET NOT NULL;
CREATE INDEX vault_items_site_idx ON vault_items (site_id);

-- Übergaben: das Paket ist ein eigenes Chiffrat (Kontext „transfer:<id>“) und wird bei jedem Abschluss sofort gelöscht.
CREATE TABLE vault_transfers (
  id                 UUID PRIMARY KEY,
  source_item_id     UUID REFERENCES vault_items(id) ON DELETE SET NULL,
  -- Stand des Eintrags bei der Übergabe: „danach löschen“ gilt nur, wenn er seitdem unverändert ist
  source_updated_at  TIMESTAMPTZ NOT NULL,
  new_item_id        UUID REFERENCES vault_items(id) ON DELETE SET NULL,
  item_name          TEXT NOT NULL CHECK (char_length(item_name) BETWEEN 1 AND 120),
  item_kind          TEXT NOT NULL CHECK (item_kind IN ('password','tls','smime','note')),
  from_site          UUID NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  to_site            UUID NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  purpose            TEXT NOT NULL CHECK (char_length(purpose) BETWEEN 1 AND 300),
  delete_source      BOOLEAN NOT NULL DEFAULT false,
  -- Ergebnis von „danach löschen“ (NULL = nicht gewünscht oder noch offen)
  source_deleted     BOOLEAN,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','revoked','expired')),
  enc_key_id         TEXT,
  enc_iv             BYTEA,
  enc_tag            BYTEA,
  enc_data           BYTEA,
  created_by_sub     TEXT NOT NULL,
  created_by         TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at         TIMESTAMPTZ NOT NULL,
  decided_by         TEXT,
  decided_at         TIMESTAMPTZ,
  decide_note        TEXT NOT NULL DEFAULT '' CHECK (char_length(decide_note) <= 300),
  CHECK (from_site <> to_site),
  CHECK (expires_at <= created_at + interval '7 days 1 minute'),
  -- abgeschlossen = kein Chiffrat mehr
  CHECK ((status = 'pending') = (enc_data IS NOT NULL)),
  CHECK (status = 'pending' OR (enc_key_id IS NULL AND enc_iv IS NULL AND enc_tag IS NULL))
);
CREATE INDEX vault_transfers_to_idx ON vault_transfers (to_site, created_at DESC);
CREATE INDEX vault_transfers_from_idx ON vault_transfers (from_site, created_at DESC);
CREATE UNIQUE INDEX vault_transfers_open_uniq ON vault_transfers (source_item_id, to_site) WHERE status = 'pending';

-- Glocke: zusätzlich Zielgruppe „Admins eines Standorts“
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_audience_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_audience_check
  CHECK (audience IN ('admin','stock') OR audience ~ '^user:.{1,120}$' OR audience ~ '^site:[0-9a-f-]{36}$');

REVOKE ALL ON sites, site_admins, vault_transfers FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON sites TO werkbank_app;
GRANT SELECT, INSERT, DELETE ON site_admins TO werkbank_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON vault_transfers TO werkbank_app;
