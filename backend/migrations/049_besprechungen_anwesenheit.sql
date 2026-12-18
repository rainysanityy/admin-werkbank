-- Besprechungen (Notizen mit Teilnahme, Beschlüssen und Aufgaben, die ins Kanban übernommen werden) und
-- Anwesenheit (Abwesenheiten mit Vertretung, mobiles Arbeiten, Rufbereitschaft).
-- Beide Seiten sind unter Einstellungen → Rollen freigebbar; es wird nichts freigegeben (Default-Deny, nur Admins).
SET search_path TO werkbank;

CREATE TABLE meetings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title           TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  -- Reihe, z. B. „Abteilungsrunde“ oder „Jour fixe IT“ (frei, Vorschläge aus bisherigen Reihen)
  series          TEXT NOT NULL DEFAULT '' CHECK (char_length(series) <= 80),
  meeting_date    DATE NOT NULL,
  start_time      TIME,
  end_time        TIME,
  location        TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 120),
  chair           TEXT NOT NULL DEFAULT '' CHECK (char_length(chair) <= 160),
  minute_taker    TEXT NOT NULL DEFAULT '' CHECK (char_length(minute_taker) <= 160),
  agenda          TEXT NOT NULL DEFAULT '' CHECK (char_length(agenda) <= 4000),
  notes           TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 20000),
  status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','final')),
  finalized_at    TIMESTAMPTZ,
  finalized_by    TEXT NOT NULL DEFAULT '' CHECK (char_length(finalized_by) <= 160),
  version         INTEGER NOT NULL DEFAULT 1,
  created_by_sub  TEXT NOT NULL,
  created_by      TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by      TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT meetings_final_chk CHECK ((status = 'final') = (finalized_at IS NOT NULL)),
  CONSTRAINT meetings_time_chk CHECK (start_time IS NULL OR end_time IS NULL OR end_time >= start_time)
);
CREATE INDEX meetings_date_idx ON meetings (meeting_date DESC);
CREATE INDEX meetings_series_idx ON meetings (lower(series)) WHERE series <> '';

-- Teilnahme je Besprechung: offen, anwesend, entschuldigt, fehlt
CREATE TABLE meeting_participants (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id  UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  person_sub  TEXT CHECK (person_sub IS NULL OR char_length(person_sub) <= 100),
  function    TEXT NOT NULL DEFAULT '' CHECK (char_length(function) <= 80),
  attendance  TEXT NOT NULL DEFAULT 'open' CHECK (attendance IN ('open','present','excused','absent'))
);
CREATE INDEX meeting_participants_idx ON meeting_participants (meeting_id, position);

-- Punkte: Beschluss, Aufgabe oder Information; eine Aufgabe kann ins Kanban übernommen werden (task_id)
CREATE TABLE meeting_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id  UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('decision','task','info')),
  text        TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 1000),
  owner_name  TEXT NOT NULL DEFAULT '' CHECK (char_length(owner_name) <= 160),
  owner_sub   TEXT CHECK (owner_sub IS NULL OR char_length(owner_sub) <= 100),
  due_date    DATE,
  task_id     UUID REFERENCES tasks(id) ON DELETE SET NULL,
  CONSTRAINT meeting_items_task_chk CHECK (task_id IS NULL OR kind = 'task')
);
CREATE INDEX meeting_items_idx ON meeting_items (meeting_id, position);
CREATE INDEX meeting_items_task_idx ON meeting_items (task_id) WHERE task_id IS NOT NULL;

-- Anwesenheit: wer ist wann nicht da (mit Vertretung), wer arbeitet mobil, wer hat Rufbereitschaft.
-- Bewusst ohne Krankmeldung als Grund (Gesundheitsdaten): „Abwesend“ nennt keinen Grund.
CREATE TABLE team_calendar (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         TEXT NOT NULL CHECK (kind IN ('urlaub','abwesend','dienstreise','fortbildung','mobil','rufbereitschaft')),
  person_name  TEXT NOT NULL CHECK (char_length(person_name) BETWEEN 1 AND 160),
  person_sub   TEXT CHECK (person_sub IS NULL OR char_length(person_sub) <= 100),
  start_date   DATE NOT NULL,
  end_date     DATE NOT NULL,
  deputy_name  TEXT NOT NULL DEFAULT '' CHECK (char_length(deputy_name) <= 160),
  deputy_sub   TEXT CHECK (deputy_sub IS NULL OR char_length(deputy_sub) <= 100),
  -- Erreichbarkeit (nur Rufbereitschaft), z. B. „Bereitschaftshandy 0170 …“
  contact      TEXT NOT NULL DEFAULT '' CHECK (char_length(contact) <= 80),
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_by   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by   TEXT NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT team_calendar_dates_chk CHECK (end_date >= start_date AND end_date - start_date <= 366),
  CONSTRAINT team_calendar_contact_chk CHECK (kind = 'rufbereitschaft' OR contact = ''),
  CONSTRAINT team_calendar_deputy_chk CHECK (kind NOT IN ('mobil','rufbereitschaft') OR (deputy_name = '' AND deputy_sub IS NULL))
);
CREATE INDEX team_calendar_range_idx ON team_calendar (start_date, end_date);

REVOKE ALL ON meetings, meeting_participants, meeting_items, team_calendar FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON meetings, meeting_participants, meeting_items, team_calendar TO werkbank_app;

ALTER TABLE page_grants DROP CONSTRAINT IF EXISTS page_grants_page_check;
ALTER TABLE page_grants ADD CONSTRAINT page_grants_page_check
  CHECK (page IN ('aufgaben','uptime','server','lager','doku','zertifikate','onboarding','besprechungen','anwesenheit'));
