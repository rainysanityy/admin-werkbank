-- Aufgaben und wiederkehrende Aufgaben: mehrere Zuständige statt einer Person.
-- Bisherige Zuständige werden übernommen, auch bei erledigten Aufgaben. Benutzername und Name bleiben je Zeile gespeichert,
-- damit erledigte Aufgaben ihre Zuständigen auch nach dem Löschen eines Kontos zeigen.
SET search_path TO werkbank;

CREATE TABLE task_assignees (
  task_id   UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  sub       TEXT NOT NULL CHECK (char_length(sub) BETWEEN 1 AND 100),
  username  TEXT NOT NULL CHECK (char_length(username) BETWEEN 1 AND 120),
  name      TEXT NOT NULL CHECK (char_length(name) <= 160),
  -- Reihenfolge wie gewählt
  position  SMALLINT NOT NULL,
  PRIMARY KEY (task_id, sub)
);
CREATE INDEX task_assignees_sub_idx ON task_assignees (sub);
GRANT SELECT, INSERT, UPDATE, DELETE ON task_assignees TO werkbank_app;

INSERT INTO task_assignees (task_id, sub, username, name, position)
  SELECT id, assignee_sub, assignee_username, assignee_name, 1 FROM tasks WHERE assignee_sub IS NOT NULL;

-- Fälligkeitshinweise gelten jetzt je Person: schon verschickte behalten ihre Gültigkeit und kommen nicht noch einmal
UPDATE notifications n SET dedupe_key = left(n.dedupe_key || ':' || t.assignee_sub, 200)
  FROM tasks t
 WHERE n.kind = 'task.due' AND n.dedupe_key LIKE 'task:' || t.id || ':%' AND n.audience = 'user:' || t.assignee_username;

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_assignee_chk;
ALTER TABLE tasks DROP COLUMN assignee_sub, DROP COLUMN assignee_username, DROP COLUMN assignee_name;

ALTER TABLE task_recurrences ADD COLUMN assignee_subs TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(assignee_subs) <= 20);
UPDATE task_recurrences SET assignee_subs = ARRAY[assignee_sub] WHERE assignee_sub IS NOT NULL;
ALTER TABLE task_recurrences DROP COLUMN assignee_sub;
