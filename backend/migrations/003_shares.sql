-- Bereitstellung von Zertifikaten an Personen ohne Konto: Einmal-Link + PIN.
-- Der Inhalt ist mit einem Zufallsschlüssel verschlüsselt, der NUR im Link (#-Teil) steht und nicht gespeichert wird.
SET search_path TO werkbank;

CREATE TABLE shares (
  id             UUID PRIMARY KEY,
  vault_item_id  UUID REFERENCES vault_items(id) ON DELETE SET NULL,
  item_name      TEXT NOT NULL,
  format         TEXT NOT NULL CHECK (format IN ('p12','pem','cert')),
  file_name      TEXT NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
  recipient      TEXT NOT NULL DEFAULT '' CHECK (char_length(recipient) <= 200),
  message        TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 500),
  pin_hash       TEXT NOT NULL,
  -- AES-256-GCM: iv + (Chiffrat || Tag); wird nach Ablauf, Widerruf oder letztem Abruf gelöscht
  enc_iv         BYTEA,
  enc_data       BYTEA,
  expires_at     TIMESTAMPTZ NOT NULL,
  max_downloads  INTEGER NOT NULL CHECK (max_downloads BETWEEN 1 AND 5),
  downloads      INTEGER NOT NULL DEFAULT 0,
  failed_pins    INTEGER NOT NULL DEFAULT 0,
  revoked_at     TIMESTAMPTZ,
  revoked_by     TEXT,
  last_access_at TIMESTAMPTZ,
  created_by     TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX shares_item_idx ON shares(vault_item_id, created_at DESC);
CREATE INDEX shares_expires_idx ON shares(expires_at);

REVOKE ALL ON shares FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON shares TO werkbank_app;
