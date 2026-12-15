-- Schnellbefehle für das SSH-Terminal: je Person, für alle Server oder einen bestimmten Server.
-- Ein Klick schickt den Befehl als Eingabe in die laufende Sitzung (wie getippt; die Ausgabe steht in der Aufzeichnung).
SET search_path TO werkbank;
CREATE TABLE IF NOT EXISTS ssh_snippets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_sub   TEXT NOT NULL CHECK (char_length(owner_sub) BETWEEN 1 AND 100),
  host_id     UUID REFERENCES hosts(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  command     TEXT NOT NULL CHECK (char_length(command) BETWEEN 1 AND 4000),
  -- run: mit Enter ausführen; sonst nur einfügen (zum Ergänzen). confirm: vor dem Ausführen nachfragen
  run         BOOLEAN NOT NULL DEFAULT true,
  confirm     BOOLEAN NOT NULL DEFAULT false,
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ssh_snippets_owner_idx ON ssh_snippets(owner_sub, sort);
REVOKE ALL ON ssh_snippets FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON ssh_snippets TO werkbank_app;
