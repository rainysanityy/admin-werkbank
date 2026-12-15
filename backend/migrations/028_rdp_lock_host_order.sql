-- 1) Kennwörter für Remotedesktop: einmal für RDP gesperrt, nie mehr anzeigbar (wie private SSH-Schlüssel).
--    Nur das RDP-Gateway bekommt das Kennwort. Die Sperre lässt sich nicht zurücknehmen (Trigger).
-- 2) Reihenfolge und Favoriten der Server auf den Startseiten SSH und RDP, je Konto.
SET search_path TO werkbank;

ALTER TABLE vault_items ADD COLUMN rdp_only BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE vault_items ADD CONSTRAINT vault_items_rdp_only_kind CHECK (NOT rdp_only OR kind = 'password');

-- Kennwörter, die schon für RDP genutzt wurden, sofort sperren
UPDATE vault_items SET rdp_only = true
 WHERE kind = 'password' AND id IN (SELECT vault_id FROM rdp_sessions WHERE vault_id IS NOT NULL);

CREATE OR REPLACE FUNCTION vault_rdp_only_keep() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.rdp_only AND NOT NEW.rdp_only THEN
    RAISE EXCEPTION 'RDP-Sperre eines Vault-Eintrags kann nicht aufgehoben werden' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vault_rdp_only_keep ON vault_items;
CREATE TRIGGER vault_rdp_only_keep BEFORE UPDATE OF rdp_only ON vault_items
  FOR EACH ROW EXECUTE FUNCTION vault_rdp_only_keep();

CREATE TABLE IF NOT EXISTS user_host_order (
  user_sub   TEXT NOT NULL CHECK (char_length(user_sub) BETWEEN 1 AND 200),
  scope      TEXT NOT NULL CHECK (scope IN ('ssh', 'rdp')),
  host_ids   UUID[] NOT NULL DEFAULT '{}' CHECK (cardinality(host_ids) <= 5000),
  favorites  UUID[] NOT NULL DEFAULT '{}' CHECK (cardinality(favorites) <= 500),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_sub, scope)
);
REVOKE ALL ON user_host_order FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_host_order TO werkbank_app;
