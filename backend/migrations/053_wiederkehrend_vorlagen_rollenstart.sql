-- 1. Wiederkehrende Aufgaben: Regeln, die sich selbst im Kanban anlegen (z. B. monatliche Zertifikatsprüfung).
-- 2. Dokumentation: Prüfintervall, verantwortliche Person (Konto) und Nachweis jeder Überprüfung.
-- 3. Startseite je Rolle: Vorgabe für Admin, User-Help-Desk, Abteilungsleitung und Extern (Personen passen weiter selbst an).
SET search_path TO werkbank;

-- ---------------------------------------------------------------- 1. Wiederkehrende Aufgaben
CREATE TABLE task_recurrences (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title              TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description        TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  priority           TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assignee_sub       TEXT CHECK (assignee_sub IS NULL OR char_length(assignee_sub) <= 100),
  host_id            UUID REFERENCES hosts(id) ON DELETE SET NULL,
  monitor_id         UUID REFERENCES monitors(id) ON DELETE SET NULL,
  project_id         UUID REFERENCES task_projects(id) ON DELETE SET NULL,
  labels             TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(labels) <= 8),
  checklist          TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(checklist) <= 30),
  -- Rhythmus: alle <every> Tage/Wochen/Monate/Quartale/Jahre
  freq               TEXT NOT NULL CHECK (freq IN ('daily','weekly','monthly','quarterly','yearly')),
  every              SMALLINT NOT NULL DEFAULT 1 CHECK (every BETWEEN 1 AND 12),
  -- wöchentlich: Wochentag (1 = Montag … 7 = Sonntag)
  weekday            SMALLINT CHECK (weekday BETWEEN 1 AND 7),
  -- monatlich/quartalsweise/jährlich: fester Tag (31 = letzter Tag des Monats) oder n-ter Wochentag (5 = letzter)
  month_day          SMALLINT CHECK (month_day BETWEEN 1 AND 31),
  month_week         SMALLINT CHECK (month_week BETWEEN 1 AND 5),
  -- jährlich: Monat
  month              SMALLINT CHECK (month BETWEEN 1 AND 12),
  -- so viele Tage vor der Fälligkeit wird die Aufgabe angelegt
  lead_days          SMALLINT NOT NULL DEFAULT 0 CHECK (lead_days BETWEEN 0 AND 60),
  -- nicht doppelt anlegen, solange die letzte Aufgabe der Regel noch offen ist
  skip_if_open       BOOLEAN NOT NULL DEFAULT true,
  next_due           DATE NOT NULL,
  active             BOOLEAN NOT NULL DEFAULT true,
  last_task_id       UUID REFERENCES tasks(id) ON DELETE SET NULL,
  last_run_at        TIMESTAMPTZ,
  created_count      INTEGER NOT NULL DEFAULT 0,
  skipped_count      INTEGER NOT NULL DEFAULT 0,
  last_skipped_due   DATE,
  version            INTEGER NOT NULL DEFAULT 1,
  created_by_sub     TEXT NOT NULL,
  created_by         TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by         TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT task_recurrences_weekly_chk CHECK (freq <> 'weekly' OR weekday IS NOT NULL),
  CONSTRAINT task_recurrences_month_chk CHECK (freq NOT IN ('monthly','quarterly','yearly')
    OR (month_day IS NOT NULL AND month_week IS NULL) OR (month_day IS NULL AND month_week IS NOT NULL AND weekday IS NOT NULL)),
  CONSTRAINT task_recurrences_year_chk CHECK (freq <> 'yearly' OR month IS NOT NULL)
);
CREATE INDEX task_recurrences_due_idx ON task_recurrences (next_due) WHERE active;

ALTER TABLE tasks ADD COLUMN recurrence_id UUID REFERENCES task_recurrences(id) ON DELETE SET NULL;
CREATE INDEX tasks_recurrence_idx ON tasks (recurrence_id) WHERE recurrence_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON task_recurrences TO werkbank_app;

-- ---------------------------------------------------------------- 2. Dokumentation: Prüfdatum und Verantwortliche
ALTER TABLE docs
  ADD COLUMN owner_sub TEXT CHECK (owner_sub IS NULL OR char_length(owner_sub) <= 100),
  ADD COLUMN review_months SMALLINT CHECK (review_months BETWEEN 1 AND 60),
  ADD COLUMN reviewed_at TIMESTAMPTZ,
  ADD COLUMN reviewed_by TEXT NOT NULL DEFAULT '' CHECK (char_length(reviewed_by) <= 160);
CREATE INDEX docs_review_idx ON docs (review_due) WHERE review_due IS NOT NULL;

-- Nachweis: wer hat wann welche Version geprüft (unveränderlich, wie der Verlauf der Aufgaben)
CREATE TABLE doc_reviews (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_id       UUID NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  version      INTEGER NOT NULL,
  reviewed_by  TEXT NOT NULL CHECK (char_length(reviewed_by) BETWEEN 1 AND 160),
  reviewed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  next_due     DATE
);
CREATE INDEX doc_reviews_doc_idx ON doc_reviews (doc_id, reviewed_at DESC);
-- append-only: die App darf nur lesen und anlegen; gelöscht wird nur mit dem Dokument (ON DELETE CASCADE)
GRANT SELECT, INSERT ON doc_reviews TO werkbank_app;

-- Bestehende Verantwortliche mit Konten verknüpfen, wo der Name eindeutig passt
UPDATE docs d SET owner_sub = p.sub
  FROM (SELECT lower(name) AS lname, min(sub) AS sub FROM werkbank_people GROUP BY lower(name) HAVING count(*) = 1) p
 WHERE d.owner <> '' AND d.owner_sub IS NULL AND lower(d.owner) = p.lname;

-- ---------------------------------------------------------------- 3. Startseite je Rolle
CREATE TABLE role_home_layout (
  role        TEXT PRIMARY KEY CHECK (role IN ('admin','uhd','lead','extern')),
  layout      JSONB NOT NULL CHECK (jsonb_typeof(layout) = 'array' AND octet_length(layout::text) <= 8192),
  updated_by  TEXT NOT NULL CHECK (char_length(updated_by) <= 160),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON role_home_layout FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON role_home_layout TO werkbank_app;
