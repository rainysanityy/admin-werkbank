-- Aufgaben und wiederkehrende Aufgaben: mehrere Server und mehrere Monitore statt je einem.
-- Die bisherigen Spalten host_id/monitor_id werden in Listen übernommen und entfallen. Der erste Eintrag ist der
-- „Haupt-Server“ (Bahnen auf dem Board). Wird ein Server oder Monitor gelöscht, verschwindet er aus allen Listen
-- (wie bisher ON DELETE SET NULL); die Aufgabe bleibt.
SET search_path TO werkbank;

ALTER TABLE tasks
  ADD COLUMN host_ids    UUID[] NOT NULL DEFAULT '{}' CHECK (cardinality(host_ids) <= 20),
  ADD COLUMN monitor_ids UUID[] NOT NULL DEFAULT '{}' CHECK (cardinality(monitor_ids) <= 20);
UPDATE tasks SET host_ids = ARRAY[host_id] WHERE host_id IS NOT NULL;
UPDATE tasks SET monitor_ids = ARRAY[monitor_id] WHERE monitor_id IS NOT NULL;
DROP INDEX IF EXISTS tasks_host_idx;
DROP INDEX IF EXISTS tasks_monitor_idx;
ALTER TABLE tasks DROP COLUMN host_id, DROP COLUMN monitor_id;
CREATE INDEX tasks_host_ids_idx ON tasks USING gin (host_ids);
CREATE INDEX tasks_monitor_ids_idx ON tasks USING gin (monitor_ids);

ALTER TABLE task_recurrences
  ADD COLUMN host_ids    UUID[] NOT NULL DEFAULT '{}' CHECK (cardinality(host_ids) <= 20),
  ADD COLUMN monitor_ids UUID[] NOT NULL DEFAULT '{}' CHECK (cardinality(monitor_ids) <= 20);
UPDATE task_recurrences SET host_ids = ARRAY[host_id] WHERE host_id IS NOT NULL;
UPDATE task_recurrences SET monitor_ids = ARRAY[monitor_id] WHERE monitor_id IS NOT NULL;
ALTER TABLE task_recurrences DROP COLUMN host_id, DROP COLUMN monitor_id;

-- Gelöschte Server/Monitore aus den Listen entfernen (ersetzt den Fremdschlüssel)
CREATE OR REPLACE FUNCTION task_links_host_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tasks SET host_ids = array_remove(host_ids, OLD.id) WHERE host_ids @> ARRAY[OLD.id];
  UPDATE task_recurrences SET host_ids = array_remove(host_ids, OLD.id) WHERE host_ids @> ARRAY[OLD.id];
  RETURN OLD;
END $$;
CREATE OR REPLACE FUNCTION task_links_monitor_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE tasks SET monitor_ids = array_remove(monitor_ids, OLD.id) WHERE monitor_ids @> ARRAY[OLD.id];
  UPDATE task_recurrences SET monitor_ids = array_remove(monitor_ids, OLD.id) WHERE monitor_ids @> ARRAY[OLD.id];
  RETURN OLD;
END $$;
CREATE TRIGGER hosts_task_links AFTER DELETE ON hosts FOR EACH ROW EXECUTE FUNCTION task_links_host_deleted();
CREATE TRIGGER monitors_task_links AFTER DELETE ON monitors FOR EACH ROW EXECUTE FUNCTION task_links_monitor_deleted();
