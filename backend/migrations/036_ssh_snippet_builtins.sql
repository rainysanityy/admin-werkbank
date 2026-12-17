-- Mitgelieferte Schnellbefehle (Patch-Agent, Härtung prüfen) und Beschreibung je Schnellbefehl.
--  * builtin: Schlüssel des mitgelieferten Befehls, builtin_rev: Stand; NULL = von der Person angepasst (wird nicht mehr nachgezogen)
--  * ssh_snippet_builtins_seen: welche mitgelieferten Befehle eine Person schon bekommen hat –
--    gelöschte (ausgeblendete) kommen so nicht von selbst wieder, lassen sich aber wiederherstellen
SET search_path TO werkbank;
ALTER TABLE ssh_snippets ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 400);
ALTER TABLE ssh_snippets ADD COLUMN IF NOT EXISTS builtin TEXT CHECK (builtin IS NULL OR char_length(builtin) BETWEEN 1 AND 60);
ALTER TABLE ssh_snippets ADD COLUMN IF NOT EXISTS builtin_rev INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS ssh_snippets_builtin_uq ON ssh_snippets(owner_sub, builtin) WHERE builtin IS NOT NULL;

CREATE TABLE IF NOT EXISTS ssh_snippet_builtins_seen (
  owner_sub  TEXT NOT NULL CHECK (char_length(owner_sub) BETWEEN 1 AND 100),
  builtin    TEXT NOT NULL CHECK (char_length(builtin) BETWEEN 1 AND 60),
  seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_sub, builtin)
);
REVOKE ALL ON ssh_snippet_builtins_seen FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON ssh_snippet_builtins_seen TO werkbank_app;
