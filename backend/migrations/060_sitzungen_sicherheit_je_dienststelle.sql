-- SSH-/RDP-Sitzungen und Honeypots gehören zu einer Dienststelle. Patch-Stand, Härtung und Anmeldungen hängen am Server und brauchen keine eigene Spalte.
SET search_path TO werkbank;

-- Eine Sitzung bleibt bei der Dienststelle, in der sie stattfand, auch wenn der Server später umzieht. Bisherige: Haupt-Dienststelle.
ALTER TABLE ssh_sessions ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE rdp_sessions ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
UPDATE ssh_sessions SET site_id = main_site();
UPDATE rdp_sessions SET site_id = main_site();
ALTER TABLE ssh_sessions ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE rdp_sessions ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
CREATE INDEX ssh_sessions_site_idx ON ssh_sessions (site_id, created_at DESC);
CREATE INDEX rdp_sessions_site_idx ON rdp_sessions (site_id, created_at DESC);

-- Honeypot-Konten je Dienststelle (Honeypots im Vault gehören zu der ihres Eintrags, dort bleibt die Spalte leer)
ALTER TABLE honeytokens ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
UPDATE honeytokens SET site_id = main_site() WHERE kind = 'ssh_user';
ALTER TABLE honeytokens ADD CONSTRAINT honeytokens_site_check CHECK ((kind = 'ssh_user') = (site_id IS NOT NULL));
DROP INDEX honeytokens_user_uniq;
CREATE UNIQUE INDEX honeytokens_user_uniq ON honeytokens (site_id, lower(username)) WHERE kind = 'ssh_user';

-- Treffer: Dienststelle des Servers bzw. des Vault-Eintrags zum Zeitpunkt des Treffers
ALTER TABLE honeytoken_hits ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
UPDATE honeytoken_hits x SET site_id = coalesce(
  (SELECT v.site_id FROM honeytokens h JOIN vault_items v ON v.id = h.vault_item_id WHERE h.id = x.token_id), main_site());
ALTER TABLE honeytoken_hits ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
