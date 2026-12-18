-- Lager: ausgegebene Geräte und Transponder mit Personen (Keycloak-Konto) und Tickets verknüpfen.
--  - assigned_sub / holder_sub: Keycloak-ID (sub) der Person, NULL = nur Name (z. B. externe Person, Altbestand)
--  - assigned_username: Anmeldename zum Zeitpunkt der Ausgabe (Anzeige, Suche)
--  - assigned_ticket: Ticket/Vorgang der aktuellen Ausgabe (bisher nur im Journal)
--  - person_sub im Journal und im Transponder-Verlauf: macht den Verlauf je Person auch nach Namensänderung auffindbar
-- Die Personenansicht gruppiert nach sub, sonst nach dem Namen (ohne Groß-/Kleinschreibung).
SET search_path TO werkbank;

ALTER TABLE stock_devices
  ADD COLUMN IF NOT EXISTS assigned_sub TEXT CHECK (assigned_sub IS NULL OR char_length(assigned_sub) BETWEEN 1 AND 64),
  ADD COLUMN IF NOT EXISTS assigned_username TEXT NOT NULL DEFAULT '' CHECK (char_length(assigned_username) <= 120),
  ADD COLUMN IF NOT EXISTS assigned_ticket TEXT NOT NULL DEFAULT '' CHECK (char_length(assigned_ticket) <= 60);

ALTER TABLE stock_movements
  ADD COLUMN IF NOT EXISTS person_sub TEXT CHECK (person_sub IS NULL OR char_length(person_sub) BETWEEN 1 AND 64);

ALTER TABLE transponders
  ADD COLUMN IF NOT EXISTS holder_sub TEXT CHECK (holder_sub IS NULL OR char_length(holder_sub) BETWEEN 1 AND 64),
  ADD COLUMN IF NOT EXISTS holder_username TEXT NOT NULL DEFAULT '' CHECK (char_length(holder_username) <= 120);

ALTER TABLE transponder_events
  ADD COLUMN IF NOT EXISTS holder_sub TEXT CHECK (holder_sub IS NULL OR char_length(holder_sub) BETWEEN 1 AND 64);

ALTER TABLE transponder_events DROP CONSTRAINT IF EXISTS transponder_events_kind_check;
ALTER TABLE transponder_events ADD CONSTRAINT transponder_events_kind_check
  CHECK (kind IN ('create','update','issue','return','lost','block','retire','delete','link'));

-- Altbestand: Ticket der letzten Ausgabe übernehmen
UPDATE stock_devices d SET assigned_ticket = m.ticket
  FROM (SELECT DISTINCT ON (device_id) device_id, ticket FROM stock_movements
         WHERE kind = 'out' AND device_id IS NOT NULL ORDER BY device_id, created_at DESC, id DESC) m
 WHERE m.device_id = d.id AND d.status = 'issued' AND d.assigned_ticket = '' AND m.ticket <> '';

CREATE INDEX IF NOT EXISTS stock_devices_holder_idx ON stock_devices (assigned_sub) WHERE status = 'issued';
CREATE INDEX IF NOT EXISTS stock_devices_holder_name_idx ON stock_devices (lower(btrim(assigned_to))) WHERE status = 'issued';
CREATE INDEX IF NOT EXISTS stock_devices_ticket_idx ON stock_devices (lower(assigned_ticket)) WHERE assigned_ticket <> '';
CREATE INDEX IF NOT EXISTS stock_movements_person_sub_idx ON stock_movements (person_sub, created_at DESC) WHERE person_sub IS NOT NULL;
CREATE INDEX IF NOT EXISTS stock_movements_person_idx ON stock_movements (lower(btrim(person)), created_at DESC) WHERE person <> '';
CREATE INDEX IF NOT EXISTS stock_movements_ticket_idx ON stock_movements (lower(ticket)) WHERE ticket <> '';
CREATE INDEX IF NOT EXISTS transponders_holder_idx ON transponders (holder_sub) WHERE holder_sub IS NOT NULL;
CREATE INDEX IF NOT EXISTS transponder_events_holder_idx ON transponder_events (lower(btrim(holder)), created_at DESC) WHERE holder <> '';
