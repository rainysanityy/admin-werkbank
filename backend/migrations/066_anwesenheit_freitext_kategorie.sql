-- Anwesenheit & Vertretung: fünfte Art „freitext“ mit selbst eingegebener Bezeichnung (z. B. Schulung).
--   label = Bezeichnung (nur bei freitext, dort Pflicht)
--   away  = zählt die Person damit als abwesend? (nur bei freitext; sonst ergibt es sich aus der Art)
SET search_path TO werkbank;

ALTER TABLE team_calendar ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT '' CHECK (char_length(label) <= 40);
ALTER TABLE team_calendar ADD COLUMN IF NOT EXISTS away BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE team_calendar DROP CONSTRAINT IF EXISTS team_calendar_kind_check;
ALTER TABLE team_calendar ADD CONSTRAINT team_calendar_kind_check CHECK (kind IN ('persoenlich','dienstlich','mobil','rufbereitschaft','freitext'));
ALTER TABLE team_calendar DROP CONSTRAINT IF EXISTS team_calendar_label_chk;
ALTER TABLE team_calendar ADD CONSTRAINT team_calendar_label_chk CHECK ((kind = 'freitext') = (label <> '') AND (kind = 'freitext' OR NOT away));
ALTER TABLE team_calendar DROP CONSTRAINT IF EXISTS team_calendar_deputy_chk;
ALTER TABLE team_calendar ADD CONSTRAINT team_calendar_deputy_chk
  CHECK (kind IN ('persoenlich','dienstlich') OR (kind = 'freitext' AND away) OR (deputy_name = '' AND deputy_sub IS NULL));
