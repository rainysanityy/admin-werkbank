-- Anwesenheit & Vertretung: wiederkehrende Einträge (z. B. jeden Freitag mobiles Arbeiten).
--   team_calendar_series  Regel: Wochentage, alle n Wochen (gezählt ab der Woche von start_date), end_date NULL = ohne Ende
--   team_calendar_skips   einzelne Termine einer Reihe, die ausfallen oder durch einen eigenen Eintrag ersetzt sind
-- Die Termine selbst werden nicht gespeichert, sondern von team_calendar_all() berechnet. Ein einmaliger Eintrag
-- derselben Person (z. B. Urlaub) geht dem Termin der Reihe an diesem Tag vor.
SET search_path TO werkbank;

CREATE TABLE team_calendar_series (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id      UUID NOT NULL DEFAULT werkbank.main_site() REFERENCES sites(id) ON DELETE RESTRICT,
  kind         TEXT NOT NULL CHECK (kind IN ('persoenlich','dienstlich','mobil','rufbereitschaft','freitext')),
  label        TEXT NOT NULL DEFAULT '' CHECK (char_length(label) <= 40),
  away         BOOLEAN NOT NULL DEFAULT false,
  person_name  TEXT NOT NULL CHECK (char_length(person_name) BETWEEN 1 AND 160),
  person_sub   TEXT CHECK (person_sub IS NULL OR char_length(person_sub) <= 100),
  -- 1 = Montag … 7 = Sonntag
  weekdays     SMALLINT[] NOT NULL CHECK (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
  every        SMALLINT NOT NULL DEFAULT 1 CHECK (every BETWEEN 1 AND 12),
  start_date   DATE NOT NULL,
  end_date     DATE,
  deputy_name  TEXT NOT NULL DEFAULT '' CHECK (char_length(deputy_name) <= 160),
  deputy_sub   TEXT CHECK (deputy_sub IS NULL OR char_length(deputy_sub) <= 100),
  contact      TEXT NOT NULL DEFAULT '' CHECK (char_length(contact) <= 80),
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_by   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by   TEXT NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT team_calendar_series_dates_chk CHECK (end_date IS NULL OR end_date >= start_date),
  CONSTRAINT team_calendar_series_contact_chk CHECK (kind = 'rufbereitschaft' OR contact = ''),
  CONSTRAINT team_calendar_series_label_chk CHECK ((kind = 'freitext') = (label <> '') AND (kind = 'freitext' OR NOT away)),
  CONSTRAINT team_calendar_series_deputy_chk CHECK (kind IN ('persoenlich','dienstlich') OR (kind = 'freitext' AND away) OR (deputy_name = '' AND deputy_sub IS NULL))
);
CREATE INDEX team_calendar_series_site_idx ON team_calendar_series (site_id, start_date);

CREATE TABLE team_calendar_skips (
  series_id   UUID NOT NULL REFERENCES team_calendar_series(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (series_id, day)
);

-- Fällt ein Tag auf die Regel? Ausgefallene Termine und Vorrang einmaliger Einträge prüft team_calendar_all().
CREATE FUNCTION team_series_on(p_start DATE, p_end DATE, p_weekdays SMALLINT[], p_every INT, p_day DATE) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT p_day >= p_start AND (p_end IS NULL OR p_day <= p_end)
     AND extract(isodow FROM p_day)::smallint = ANY(p_weekdays)
     AND (((p_day - extract(isodow FROM p_day)::int) - (p_start - extract(isodow FROM p_start)::int)) / 7) % p_every = 0
$$;

-- Alle Einträge eines Zeitraums: einmalige (series_id NULL) und die Termine der Reihen (id = Reihe, ein Tag je Zeile).
-- Termine, die länger als 400 Tage zurückliegen, erscheinen nicht mehr (gleiche Frist wie bei einmaligen Einträgen).
CREATE FUNCTION team_calendar_all(p_from DATE, p_to DATE, p_sites UUID[])
RETURNS TABLE (id UUID, series_id UUID, site_id UUID, kind TEXT, label TEXT, away BOOLEAN, person_name TEXT, person_sub TEXT, start_date DATE, end_date DATE,
  deputy_name TEXT, deputy_sub TEXT, contact TEXT, note TEXT, created_by TEXT, created_at TIMESTAMPTZ, updated_by TEXT, updated_at TIMESTAMPTZ)
LANGUAGE sql STABLE AS $$
  SELECT t.id, NULL::uuid, t.site_id, t.kind, t.label, t.away, t.person_name, t.person_sub, t.start_date, t.end_date,
         t.deputy_name, t.deputy_sub, t.contact, t.note, t.created_by, t.created_at, t.updated_by, t.updated_at
    FROM werkbank.team_calendar t
   WHERE t.start_date <= p_to AND t.end_date >= p_from AND t.site_id = ANY(p_sites)
  UNION ALL
  SELECT s.id, s.id, s.site_id, s.kind, s.label, s.away, s.person_name, s.person_sub, d.day, d.day,
         s.deputy_name, s.deputy_sub, s.contact, s.note, s.created_by, s.created_at, s.updated_by, s.updated_at
    FROM werkbank.team_calendar_series s
    CROSS JOIN LATERAL (
      SELECT greatest(p_from, s.start_date, current_date - 400) + i AS day
        FROM generate_series(0, least(p_to, s.end_date) - greatest(p_from, s.start_date, current_date - 400)) AS i) d
   WHERE s.site_id = ANY(p_sites) AND s.start_date <= p_to AND (s.end_date IS NULL OR s.end_date >= p_from)
     AND werkbank.team_series_on(s.start_date, s.end_date, s.weekdays, s.every, d.day)
     AND NOT EXISTS (SELECT 1 FROM werkbank.team_calendar_skips k WHERE k.series_id = s.id AND k.day = d.day)
     AND NOT EXISTS (SELECT 1 FROM werkbank.team_calendar t
                      WHERE t.site_id = s.site_id AND d.day BETWEEN t.start_date AND t.end_date
                        AND (t.kind = 'rufbereitschaft') = (s.kind = 'rufbereitschaft')
                        AND ((t.person_sub IS NOT NULL AND t.person_sub = s.person_sub) OR lower(t.person_name) = lower(s.person_name)))
$$;

REVOKE ALL ON team_calendar_series, team_calendar_skips FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON team_calendar_series, team_calendar_skips TO werkbank_app;
