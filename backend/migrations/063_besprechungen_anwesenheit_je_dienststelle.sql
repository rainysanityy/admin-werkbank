-- Besprechungen und Anwesenheit gehören zu einer Dienststelle. Vorhandenes kommt zur Haupt-Dienststelle.
SET search_path TO werkbank;

ALTER TABLE meetings      ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE team_calendar ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;

UPDATE meetings SET site_id = main_site();
UPDATE team_calendar SET site_id = main_site();

ALTER TABLE meetings      ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE team_calendar ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();

CREATE INDEX meetings_site_idx ON meetings (site_id, meeting_date DESC);
CREATE INDEX team_calendar_site_idx ON team_calendar (site_id, start_date, end_date);
