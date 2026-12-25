-- On- und Offboarding (samt Vorlagen), Whiteboards und die Adressliste des CSV-Erstellers gehören zu einer Dienststelle.
-- Vorhandenes kommt zur Haupt-Dienststelle. Alle anderen beginnen mit den Standardvorlagen und einer leeren Adressliste.
SET search_path TO werkbank;

ALTER TABLE onboardings           ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE offboardings          ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE whiteboards           ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE csv_addresses         ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE onboarding_templates  ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE CASCADE;
ALTER TABLE offboarding_templates ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE CASCADE;

UPDATE onboardings SET site_id = main_site();
UPDATE offboardings SET site_id = main_site();
UPDATE whiteboards SET site_id = main_site();
UPDATE csv_addresses SET site_id = main_site();
UPDATE onboarding_templates SET site_id = main_site();
UPDATE offboarding_templates SET site_id = main_site();

ALTER TABLE onboardings           ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE offboardings          ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE whiteboards           ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE csv_addresses         ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE onboarding_templates  ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE offboarding_templates ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();

ALTER TABLE onboarding_templates  DROP CONSTRAINT onboarding_templates_pkey, ADD PRIMARY KEY (site_id, role);
ALTER TABLE offboarding_templates DROP CONSTRAINT offboarding_templates_pkey, ADD PRIMARY KEY (site_id, key);

CREATE INDEX onboardings_site_idx ON onboardings (site_id, status, start_date);
CREATE INDEX offboardings_site_idx ON offboardings (site_id, status, last_day);
CREATE INDEX whiteboards_site_idx ON whiteboards (site_id, updated_at DESC);

-- Eindeutig je Dienststelle: sonst verriete die Fehlermeldung einen Eintrag der anderen
DROP INDEX offboardings_active_person_idx;
CREATE UNIQUE INDEX offboardings_active_person_idx ON offboardings (site_id, person_sub) WHERE status = 'active' AND person_sub IS NOT NULL;
DROP INDEX csv_addresses_email_uniq;
CREATE UNIQUE INDEX csv_addresses_email_uniq ON csv_addresses (site_id, lower(email));
