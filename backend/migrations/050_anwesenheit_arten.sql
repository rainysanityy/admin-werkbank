-- Anwesenheit & Vertretung: nur noch drei Arten der Anwesenheit (Wunsch Dezember 2026) plus Rufbereitschaft.
--   persoenlich  = persönlich abwesend (vorher Urlaub, Abwesend) – nennt keinen Grund
--   dienstlich   = dienstlich abwesend (vorher Dienstreise, Fortbildung)
--   mobil        = mobiles Arbeiten (unverändert)
SET search_path TO werkbank;

ALTER TABLE team_calendar DROP CONSTRAINT IF EXISTS team_calendar_kind_check;
ALTER TABLE team_calendar DROP CONSTRAINT IF EXISTS team_calendar_deputy_chk;
UPDATE team_calendar SET kind = 'persoenlich' WHERE kind IN ('urlaub','abwesend');
UPDATE team_calendar SET kind = 'dienstlich' WHERE kind IN ('dienstreise','fortbildung');
ALTER TABLE team_calendar ADD CONSTRAINT team_calendar_kind_check CHECK (kind IN ('persoenlich','dienstlich','mobil','rufbereitschaft'));
ALTER TABLE team_calendar ADD CONSTRAINT team_calendar_deputy_chk CHECK (kind NOT IN ('mobil','rufbereitschaft') OR (deputy_name = '' AND deputy_sub IS NULL));
