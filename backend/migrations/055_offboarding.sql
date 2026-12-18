-- Offboarding: das Gegenstück zum Onboarding. Beim Austritt einer Person eine Checkliste in drei Phasen
-- (vor dem letzten Tag, letzter Tag, danach). Was die Person noch hat (Geräte, Transponder, Aufgaben, Doku,
-- Vault-Einträge, Vertretungen), ermittelt die Werkbank bei jedem Aufruf live; gespeichert werden nur Person,
-- Termin, Nachfolge, Schritte und der Abschluss.
-- Personenbezogen: abgeschlossene Offboardings werden 400 Tage nach dem Abschluss gelöscht (server.ts).
SET search_path TO werkbank;

-- Eine Vorlage für alle (Schlüssel 'default'); ohne Eintrag gilt die Standardvorlage aus dem Code
CREATE TABLE offboarding_templates (
  key         TEXT PRIMARY KEY CHECK (key = 'default'),
  steps       JSONB NOT NULL CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) <= 80),
  updated_by  TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE offboardings (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  person_name        TEXT NOT NULL CHECK (char_length(person_name) BETWEEN 1 AND 160),
  -- Keycloak-Konto (optional): damit findet die Werkbank Aufgaben, Doku, Vault-Einträge und den Konto-Status
  person_sub         TEXT CHECK (person_sub IS NULL OR char_length(person_sub) BETWEEN 1 AND 100),
  person_username    TEXT NOT NULL DEFAULT '' CHECK (char_length(person_username) <= 120),
  last_day           DATE NOT NULL,
  -- Nachfolge: übernimmt auf Knopfdruck Aufgaben, wiederkehrende Aufgaben und Doku-Verantwortung
  successor_sub      TEXT CHECK (successor_sub IS NULL OR char_length(successor_sub) BETWEEN 1 AND 100),
  successor_name     TEXT NOT NULL DEFAULT '' CHECK (char_length(successor_name) <= 160),
  note               TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','cancelled')),
  -- Abschluss trotz offener Punkte nur mit Begründung
  close_note         TEXT NOT NULL DEFAULT '' CHECK (char_length(close_note) <= 500),
  open_at_close      JSONB,
  created_by_sub     TEXT NOT NULL,
  created_by         TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_by          TEXT NOT NULL DEFAULT '',
  closed_at          TIMESTAMPTZ,
  version            INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT offboardings_closed_chk CHECK ((status = 'active') = (closed_at IS NULL)),
  CONSTRAINT offboardings_successor_chk CHECK (successor_sub IS NULL OR successor_sub IS DISTINCT FROM person_sub)
);
CREATE INDEX offboardings_status_idx ON offboardings (status, last_day);
CREATE UNIQUE INDEX offboardings_active_person_idx ON offboardings (person_sub) WHERE status = 'active' AND person_sub IS NOT NULL;

CREATE TABLE offboarding_steps (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offboarding_id   UUID NOT NULL REFERENCES offboardings(id) ON DELETE CASCADE,
  position         INTEGER NOT NULL,
  phase            TEXT NOT NULL CHECK (phase IN ('before','lastday','after')),
  title            TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  description      TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 600),
  owner            TEXT NOT NULL CHECK (owner IN ('it','uhd','lead')),
  link             TEXT NOT NULL DEFAULT '' CHECK (char_length(link) <= 120),
  done_at          TIMESTAMPTZ,
  done_by          TEXT NOT NULL DEFAULT '' CHECK (char_length(done_by) <= 160),
  CONSTRAINT offboarding_steps_done_chk CHECK ((done_at IS NULL) = (done_by = ''))
);
CREATE INDEX offboarding_steps_idx ON offboarding_steps (offboarding_id, position);

REVOKE ALL ON offboarding_templates, offboardings, offboarding_steps FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON offboarding_templates, offboardings, offboarding_steps TO werkbank_app;

-- Neue Seiten-Freigabe „Offboarding“ (Standard Aus, wie Onboarding)
ALTER TABLE page_grants DROP CONSTRAINT IF EXISTS page_grants_page_check;
ALTER TABLE page_grants ADD CONSTRAINT page_grants_page_check
  CHECK (page IN ('aufgaben','uptime','server','lager','doku','zertifikate','onboarding','besprechungen','anwesenheit','offboarding'));
