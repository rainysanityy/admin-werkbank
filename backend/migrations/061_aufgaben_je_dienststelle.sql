-- Aufgaben, Projekte und wiederkehrende Aufgaben gehören zu einer Dienststelle. Vorhandenes kommt zur Haupt-Dienststelle.
-- Die Kanban-Spalten bleiben gemeinsam: Board und Status sind an allen Dienststellen gleich.
SET search_path TO werkbank;

ALTER TABLE tasks            ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE task_projects    ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE task_recurrences ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;

UPDATE tasks SET site_id = main_site();
UPDATE task_projects SET site_id = main_site();
UPDATE task_recurrences SET site_id = main_site();

ALTER TABLE tasks            ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE task_projects    ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE task_recurrences ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
CREATE INDEX tasks_site_idx ON tasks (site_id);

-- Zwei Dienststellen dürfen Projekte mit demselben Namen haben
DROP INDEX task_projects_name_uq;
CREATE UNIQUE INDEX task_projects_name_uq ON task_projects (site_id, lower(name)) WHERE NOT archived;
