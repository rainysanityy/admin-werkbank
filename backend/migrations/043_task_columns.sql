-- Aufgaben als Kanban: eigene Spalten mit WIP-Limit.
-- Jede Spalte gehört zu einem der vier festen Zustände (offen, in Arbeit, wartet, erledigt). Der Zustand
-- einer Aufgabe folgt immer ihrer Spalte, damit Startseite, Glocke, Fälligkeiten und Suche unverändert
-- funktionieren. Bestehende Aufgaben landen in je einer Spalte pro Zustand.
SET search_path TO werkbank;

CREATE TABLE IF NOT EXISTS task_columns (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  status      TEXT NOT NULL CHECK (status IN ('open','progress','waiting','done')),
  -- höchstens so viele Karten sollen gleichzeitig in der Spalte liegen (nur Hinweis, keine Sperre)
  wip_limit   INTEGER CHECK (wip_limit IS NULL OR wip_limit BETWEEN 1 AND 99),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS task_columns_order_idx ON task_columns (sort_order);

INSERT INTO task_columns (name, status, sort_order)
SELECT v.name, v.status, v.ord FROM (VALUES ('Offen','open',0), ('In Arbeit','progress',1), ('Wartet','waiting',2), ('Erledigt','done',3)) AS v(name, status, ord)
WHERE NOT EXISTS (SELECT 1 FROM task_columns);

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS column_id UUID REFERENCES task_columns(id) ON DELETE RESTRICT;
UPDATE tasks t SET column_id = c.id
  FROM (SELECT DISTINCT ON (status) id, status FROM task_columns ORDER BY status, sort_order) c
 WHERE t.column_id IS NULL AND c.status = t.status;
ALTER TABLE tasks ALTER COLUMN column_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS tasks_column_idx ON tasks (column_id, sort_order);

-- Aufgaben ohne Spalte (z. B. von anderen Stellen angelegt) landen in der ersten Spalte ihres Status
CREATE OR REPLACE FUNCTION task_default_column() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.column_id IS NULL THEN
    SELECT id INTO NEW.column_id FROM task_columns WHERE status = NEW.status ORDER BY sort_order, created_at LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tasks_default_column ON tasks;
CREATE TRIGGER tasks_default_column BEFORE INSERT ON tasks FOR EACH ROW EXECUTE FUNCTION task_default_column();

REVOKE ALL ON task_columns FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON task_columns TO werkbank_app;
