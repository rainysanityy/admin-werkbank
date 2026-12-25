-- Server, Netze, Monitore und Wartungsfenster gehören zu einer Dienststelle. Vorhandenes kommt zur Haupt-Dienststelle.
SET search_path TO werkbank;

-- Vorgabe, falls beim Anlegen keine Dienststelle steht: die Haupt-Dienststelle. Andere sehen den Eintrag dann nicht.
CREATE FUNCTION main_site() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT id FROM werkbank.sites WHERE is_main $$;

ALTER TABLE subnets             ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE hosts               ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE monitors            ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE maintenance_windows ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;

UPDATE subnets SET site_id = main_site();
UPDATE hosts SET site_id = main_site();
UPDATE monitors SET site_id = main_site();
UPDATE maintenance_windows SET site_id = main_site();

ALTER TABLE subnets             ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE hosts               ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE monitors            ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE maintenance_windows ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();

-- Netze und IP-Adressen sind je Dienststelle eindeutig: private Bereiche dürfen sich überschneiden
ALTER TABLE subnets DROP CONSTRAINT subnets_cidr_key;
CREATE UNIQUE INDEX subnets_cidr_uniq ON subnets (site_id, cidr);
DROP INDEX hosts_ip_uniq;
CREATE UNIQUE INDEX hosts_ip_uniq ON hosts (site_id, ip);
CREATE INDEX monitors_site_idx ON monitors (site_id);
CREATE INDEX maintenance_windows_site_idx ON maintenance_windows (site_id);

-- Vault-Einträge anderer Dienststellen dürfen nicht den Namen eines Servers der Haupt-Dienststelle zeigen
UPDATE vault_items SET host_id = NULL WHERE host_id IS NOT NULL AND site_id <> main_site();
