-- Vault-Hygiene: Kennwörter, die lange nicht geändert wurden oder mehrfach vorkommen.
--  * secret_changed_at: wann das Geheimnis zuletzt gesetzt wurde (nicht: wann Name oder Beschreibung geändert wurden).
--    Bestand: Anlage, oder die letzte Kennwortänderung laut Protokoll (vault.update mit secretChanged).
--  * secret_hmac: HMAC-SHA256 des Kennworts mit einem eigenen Schlüssel. Der Schlüssel liegt nur verschlüsselt
--    (wie jeder Vault-Eintrag, OpenBao Transit bzw. lokale Schlüsseldatei) in vault_hygiene_key. Gleiche HMACs
--    verraten nur „gleiches Kennwort“, nie das Kennwort selbst; die Werte verlassen das Backend nicht.
SET search_path TO werkbank;

ALTER TABLE vault_items ADD COLUMN IF NOT EXISTS secret_changed_at TIMESTAMPTZ;
ALTER TABLE vault_items ADD COLUMN IF NOT EXISTS secret_hmac BYTEA CHECK (secret_hmac IS NULL OR octet_length(secret_hmac) = 32);

UPDATE vault_items v SET secret_changed_at = GREATEST(v.created_at, COALESCE((
    SELECT max(a.ts) FROM audit_log a
     WHERE a.entity_type = 'vault' AND a.entity_id = v.id::text AND a.action = 'vault.update' AND a.details->>'secretChanged' = 'true'), v.created_at))
 WHERE v.secret_changed_at IS NULL;
ALTER TABLE vault_items ALTER COLUMN secret_changed_at SET DEFAULT now();
CREATE INDEX IF NOT EXISTS vault_items_hmac_idx ON vault_items(secret_hmac) WHERE secret_hmac IS NOT NULL;

CREATE TABLE IF NOT EXISTS vault_hygiene_key (
  id          SMALLINT PRIMARY KEY CHECK (id = 1),
  enc_key_id  TEXT NOT NULL,
  enc_iv      BYTEA NOT NULL,
  enc_tag     BYTEA NOT NULL,
  enc_data    BYTEA NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON vault_hygiene_key FROM PUBLIC;
-- Kein UPDATE/DELETE: der Schlüssel bleibt fest (sonst passen alte HMACs nicht mehr)
GRANT SELECT, INSERT ON vault_hygiene_key TO werkbank_app;
