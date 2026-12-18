-- Aufgaben: Projekte und Zeitstrahl.
-- Projekte bündeln Aufgaben und haben einen Zeitraum (Start/Ende). Aufgaben bekommen ein Startdatum; zusammen
-- mit der Fälligkeit ergibt das ihren Balken auf dem Zeitstrahl.
SET search_path TO werkbank;

CREATE TABLE IF NOT EXISTS task_projects (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description  TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  color        TEXT NOT NULL DEFAULT 'indigo' CHECK (color IN ('indigo','blue','teal','green','amber','orange','red','pink','violet','slate')),
  start_date   DATE,
  end_date     DATE,
  archived     BOOLEAN NOT NULL DEFAULT false,
  version      INTEGER NOT NULL DEFAULT 1,
  created_by   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by   TEXT NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT task_projects_dates_chk CHECK (start_date IS NULL OR end_date IS NULL OR start_date <= end_date)
);
CREATE UNIQUE INDEX IF NOT EXISTS task_projects_name_uq ON task_projects (lower(name)) WHERE NOT archived;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES task_projects(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_date DATE;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_dates_chk;
ALTER TABLE tasks ADD CONSTRAINT tasks_dates_chk CHECK (start_date IS NULL OR due_date IS NULL OR start_date <= due_date);
CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks (project_id) WHERE project_id IS NOT NULL;

REVOKE ALL ON task_projects FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON task_projects TO werkbank_app;
