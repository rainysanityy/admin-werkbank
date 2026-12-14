-- Türtransponder (auch Zutrittskarten, Schlüssel): Bestand, Ausgabe an Personen, Rückgabe, Verlust und Sperre.
-- Gehört zur Seite „Lager“ (Rollenverwaltung). Verlauf ist append-only.
SET search_path TO werkbank;

CREATE TABLE transponders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number      TEXT NOT NULL CHECK (char_length(number) BETWEEN 1 AND 60),
  kind        TEXT NOT NULL DEFAULT 'transponder' CHECK (kind IN ('transponder','karte','schluessel')),
  profile     TEXT NOT NULL DEFAULT '' CHECK (char_length(profile) <= 200),
  status      TEXT NOT NULL DEFAULT 'stock' CHECK (status IN ('stock','issued','lost','blocked','retired')),
  holder      TEXT NOT NULL DEFAULT '' CHECK (char_length(holder) <= 160),
  department  TEXT NOT NULL DEFAULT '' CHECK (char_length(department) <= 120),
  issued_at   TIMESTAMPTZ,
  due_back    DATE,
  lost_at     TIMESTAMPTZ,
  ticket      TEXT NOT NULL DEFAULT '' CHECK (char_length(ticket) <= 60),
  notes       TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'issued' OR holder <> '')
);
CREATE UNIQUE INDEX transponders_number_uniq ON transponders (lower(number));
CREATE INDEX transponders_status_idx ON transponders (status);
GRANT SELECT, INSERT, UPDATE, DELETE ON transponders TO werkbank_app;

CREATE TABLE transponder_events (
  id              BIGSERIAL PRIMARY KEY,
  transponder_id  UUID REFERENCES transponders(id) ON DELETE SET NULL,
  number          TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('create','update','issue','return','lost','block','retire','delete')),
  holder          TEXT NOT NULL DEFAULT '',
  ticket          TEXT NOT NULL DEFAULT '',
  note            TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_by      TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX transponder_events_t_idx ON transponder_events (transponder_id, created_at DESC);
CREATE INDEX transponder_events_time_idx ON transponder_events (created_at DESC);
-- Verlauf nur anhängen; Löschen nur über die Aufbewahrung (siehe Datenschutzkonzept)
GRANT SELECT, INSERT ON transponder_events TO werkbank_app;
GRANT USAGE ON SEQUENCE transponder_events_id_seq TO werkbank_app;

-- Aufbewahrung des Verlaufs (Datenschutzkonzept): Einträge älter als die Frist löschen, aktuelle Ausgaben bleiben am Transponder selbst sichtbar
CREATE OR REPLACE FUNCTION purge_transponder_events(keep_days INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = werkbank AS $$
DECLARE n INTEGER;
BEGIN
  IF keep_days < 365 THEN RAISE EXCEPTION 'Aufbewahrungsfrist unterhalb des Minimums'; END IF;
  DELETE FROM transponder_events WHERE created_at < now() - make_interval(days => keep_days);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION purge_transponder_events(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_transponder_events(INTEGER) TO werkbank_app;

-- Abteilungs-Links: gemeinsame Linkliste für alle mit Werkbank-Zugang; pflegen nur Admins
CREATE TABLE team_links (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  url         TEXT NOT NULL CHECK (char_length(url) BETWEEN 8 AND 1000 AND url ~ '^https?://'),
  group_name  TEXT NOT NULL DEFAULT '' CHECK (char_length(group_name) <= 60),
  note        TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  icon        TEXT NOT NULL DEFAULT '' CHECK (icon ~ '^[a-z0-9_]{0,40}$'),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX team_links_order_idx ON team_links (group_name, sort_order);
GRANT SELECT, INSERT, UPDATE, DELETE ON team_links TO werkbank_app;
