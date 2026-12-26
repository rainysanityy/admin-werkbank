-- Honeypot: pausieren, Ausnahmen, Einstellungen, Bewertung der Treffer.
--   honeytokens            paused_at gesetzt = pausiert (paused_until: endet von selbst); solange zählt eine Benutzung nicht
--   honeytoken_hits        ack_result/ack_note: Ergebnis der Prüfung; suppressed_by: Grund der Ausnahme, die zutraf (kein Alarm, Treffer bleibt)
--   honeytoken_exceptions  bekannte Zugriffe (Backup, Virenscanner, Schwachstellen-Scan)
--   honeytoken_settings    Glocke, Zusammenfassen, Erinnerung, Aufbewahrung (eine Zeile)
SET search_path TO werkbank;

ALTER TABLE honeytokens
  ADD COLUMN paused_at    TIMESTAMPTZ,
  ADD COLUMN paused_until TIMESTAMPTZ,
  ADD COLUMN paused_by    TEXT,
  ADD CONSTRAINT honeytokens_paused_chk CHECK ((paused_at IS NULL) = (paused_by IS NULL) AND (paused_at IS NOT NULL OR paused_until IS NULL));
GRANT UPDATE (note, paused_at, paused_until, paused_by) ON honeytokens TO werkbank_app;

CREATE TABLE honeytoken_exceptions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id     UUID NOT NULL DEFAULT werkbank.main_site() REFERENCES sites(id) ON DELETE RESTRICT,
  -- Honeypots im Vault benutzen nur Personen, dafür gibt es bewusst keine Ausnahme
  kind        TEXT NOT NULL CHECK (kind IN ('ssh_user','file')),
  host_id     UUID REFERENCES hosts(id) ON DELETE CASCADE,
  -- leer = beliebig
  actor       TEXT NOT NULL DEFAULT '' CHECK (char_length(actor) <= 64),
  program     TEXT NOT NULL DEFAULT '' CHECK (char_length(program) <= 200),
  src         CIDR,
  note        TEXT NOT NULL CHECK (char_length(note) BETWEEN 1 AND 300),
  expires_at  TIMESTAMPTZ,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Datei: mindestens Programm oder Konto. Anmeldeversuch: immer mit Quelle.
  CONSTRAINT honeytoken_exceptions_scope_chk CHECK (
    (kind = 'file' AND src IS NULL AND (program <> '' OR actor <> '')) OR (kind = 'ssh_user' AND src IS NOT NULL AND program = ''))
);

ALTER TABLE honeytoken_hits
  -- wann die Meldung in der Werkbank ankam (der Agent meldet stündlich); ältere Treffer: unbekannt
  ADD COLUMN received_at   TIMESTAMPTZ,
  -- bleibt, wenn der Honeypot entfernt wird: daran hängt, wer den Namen des Eintrags sehen darf
  ADD COLUMN vault_item_id UUID REFERENCES vault_items(id) ON DELETE SET NULL,
  ADD COLUMN exception_id  UUID REFERENCES honeytoken_exceptions(id) ON DELETE SET NULL,
  ADD COLUMN suppressed_by TEXT CHECK (char_length(suppressed_by) <= 300),
  ADD COLUMN ack_result    TEXT CHECK (ack_result IN ('test','harmless','incident')),
  ADD COLUMN ack_note      TEXT NOT NULL DEFAULT '' CHECK (char_length(ack_note) <= 1000);
ALTER TABLE honeytoken_hits ALTER COLUMN received_at SET DEFAULT now();
UPDATE honeytoken_hits x SET vault_item_id = h.vault_item_id FROM honeytokens h WHERE h.id = x.token_id AND h.vault_item_id IS NOT NULL;
CREATE INDEX honeytoken_hits_open ON honeytoken_hits (at) WHERE acknowledged_at IS NULL AND suppressed_by IS NULL;
GRANT UPDATE (ack_result, ack_note) ON honeytoken_hits TO werkbank_app;

CREATE TABLE honeytoken_settings (
  id              BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  bell_ssh_user   BOOLEAN NOT NULL DEFAULT TRUE,
  bell_vault      BOOLEAN NOT NULL DEFAULT TRUE,
  bell_file       BOOLEAN NOT NULL DEFAULT TRUE,
  -- gleiche Treffer in diesem Zeitraum nur einmal in die Glocke (0 = jeder)
  group_minutes   INTEGER NOT NULL DEFAULT 0 CHECK (group_minutes BETWEEN 0 AND 1440),
  -- täglich erinnern, solange ein Treffer länger offen ist (0 = nie)
  remind_hours    INTEGER NOT NULL DEFAULT 0 CHECK (remind_hours BETWEEN 0 AND 720),
  retention_days  INTEGER NOT NULL DEFAULT 365 CHECK (retention_days BETWEEN 30 AND 3650),
  updated_by      TEXT NOT NULL DEFAULT '',
  updated_at      TIMESTAMPTZ
);
INSERT INTO honeytoken_settings DEFAULT VALUES;

REVOKE ALL ON honeytoken_exceptions, honeytoken_settings FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON honeytoken_exceptions TO werkbank_app;
GRANT SELECT, UPDATE ON honeytoken_settings TO werkbank_app;
