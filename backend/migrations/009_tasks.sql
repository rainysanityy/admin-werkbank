-- Aufgaben (einfaches Kanban für das Admin-Team): Aufgaben mit Status, Priorität, Zuständigen, Fälligkeit,
-- Checkliste, Kommentaren und Verlauf; optional mit einem Server oder Monitor verknüpft.
-- Kommentare und Verlauf sind append-only (die Anwendung darf sie nicht ändern oder löschen).
SET search_path TO werkbank;

-- Personen mit Werkbank-Zugang, die sich schon angemeldet haben (Auswahl „Zuständig“).
-- Wird bei der Anmeldung aktualisiert; keine weiteren Daten als im Token.
CREATE TABLE werkbank_people (
  sub           TEXT PRIMARY KEY CHECK (char_length(sub) BETWEEN 1 AND 100),
  username      TEXT NOT NULL CHECK (char_length(username) BETWEEN 1 AND 120),
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  role          TEXT NOT NULL CHECK (role IN ('admin','uhd')),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tasks (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number             SERIAL UNIQUE,
  title              TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description        TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','progress','waiting','done')),
  priority           TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assignee_sub       TEXT CHECK (assignee_sub IS NULL OR char_length(assignee_sub) <= 100),
  assignee_username  TEXT NOT NULL DEFAULT '' CHECK (char_length(assignee_username) <= 120),
  assignee_name      TEXT NOT NULL DEFAULT '' CHECK (char_length(assignee_name) <= 160),
  due_date           DATE,
  host_id            UUID REFERENCES hosts(id) ON DELETE SET NULL,
  monitor_id         UUID REFERENCES monitors(id) ON DELETE SET NULL,
  labels             TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(labels) <= 8),
  ticket             TEXT NOT NULL DEFAULT '' CHECK (char_length(ticket) <= 60),
  sort_order         DOUBLE PRECISION NOT NULL DEFAULT 0,
  version            INTEGER NOT NULL DEFAULT 1,
  created_by_sub     TEXT NOT NULL,
  created_by         TEXT NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by         TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at            TIMESTAMPTZ,
  CONSTRAINT tasks_assignee_chk CHECK ((assignee_sub IS NULL) = (assignee_username = '')),
  CONSTRAINT tasks_done_chk CHECK ((status = 'done') = (done_at IS NOT NULL))
);
CREATE INDEX tasks_board_idx ON tasks (status, sort_order);
CREATE INDEX tasks_assignee_idx ON tasks (assignee_sub) WHERE status <> 'done';
CREATE INDEX tasks_due_idx ON tasks (due_date) WHERE status <> 'done' AND due_date IS NOT NULL;
CREATE INDEX tasks_host_idx ON tasks (host_id) WHERE host_id IS NOT NULL;
CREATE INDEX tasks_monitor_idx ON tasks (monitor_id) WHERE monitor_id IS NOT NULL;

CREATE TABLE task_checklist (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id     UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  text        TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 300),
  done        BOOLEAN NOT NULL DEFAULT false,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  done_by     TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX task_checklist_task_idx ON task_checklist (task_id, sort_order);

CREATE TABLE task_comments (
  id           BIGSERIAL PRIMARY KEY,
  task_id      UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_sub   TEXT NOT NULL,
  author_name  TEXT NOT NULL,
  body         TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX task_comments_task_idx ON task_comments (task_id, created_at);

-- Verlauf: wer hat wann was geändert (Werte gekürzt, Beschreibung nur „geändert“)
CREATE TABLE task_activity (
  id          BIGSERIAL PRIMARY KEY,
  task_id     UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  actor_name  TEXT NOT NULL,
  field       TEXT NOT NULL CHECK (field ~ '^[a-z_]{2,30}$'),
  old_value   TEXT NOT NULL DEFAULT '' CHECK (char_length(old_value) <= 300),
  new_value   TEXT NOT NULL DEFAULT '' CHECK (char_length(new_value) <= 300),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX task_activity_task_idx ON task_activity (task_id, created_at);

REVOKE ALL ON werkbank_people, tasks, task_checklist, task_comments, task_activity FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON werkbank_people TO werkbank_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON tasks, task_checklist TO werkbank_app;
-- Kommentare und Verlauf: nur lesen und anhängen (Löschen nur mit der Aufgabe über ON DELETE CASCADE)
GRANT SELECT, INSERT ON task_comments, task_activity TO werkbank_app;
GRANT USAGE ON SEQUENCE tasks_number_seq, task_comments_id_seq, task_activity_id_seq TO werkbank_app;
