-- Sicherheit über alle Server (Daten kommen vom Patch-Agent, kein Zugang der Werkbank zu den Servern):
--  * host_hardening: letzter Härtungsbericht je Server (security-report.sh der BSI-Härtung, JSON)
--  * login_events:   fehlgeschlagene SSH-/sudo-Anmeldungen und erfolgreiche SSH-Anmeldungen aus dem Journal
--  * access_reviews: Zugriffsüberprüfung (Rezertifizierung) – Momentaufnahme der Rollen mit Entscheidung je Person
SET search_path TO werkbank;

CREATE TABLE IF NOT EXISTS host_hardening (
  host_id       UUID PRIMARY KEY REFERENCES hosts(id) ON DELETE CASCADE,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  generated_at  TIMESTAMPTZ,
  hostname      TEXT NOT NULL DEFAULT '' CHECK (char_length(hostname) <= 255),
  checks        JSONB NOT NULL DEFAULT '[]',
  pass          INTEGER NOT NULL DEFAULT 0,
  fail          INTEGER NOT NULL DEFAULT 0,
  warn          INTEGER NOT NULL DEFAULT 0,
  skip          INTEGER NOT NULL DEFAULT 0,
  na            INTEGER NOT NULL DEFAULT 0
);
GRANT SELECT, INSERT, UPDATE, DELETE ON host_hardening TO werkbank_app;

CREATE TABLE IF NOT EXISTS login_events (
  id        BIGSERIAL PRIMARY KEY,
  host_id   UUID NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  at        TIMESTAMPTZ NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('ssh_fail','ssh_ok','sudo_fail')),
  username  TEXT NOT NULL DEFAULT '' CHECK (char_length(username) <= 64),
  src_ip    INET,
  -- gleicher Eintrag aus zwei Meldungen (Überlappung) nur einmal
  fp        BYTEA NOT NULL CHECK (octet_length(fp) = 16),
  UNIQUE (host_id, fp)
);
CREATE INDEX IF NOT EXISTS login_events_host_at ON login_events (host_id, at DESC);
CREATE INDEX IF NOT EXISTS login_events_at ON login_events (at DESC);
GRANT SELECT, INSERT, DELETE ON login_events TO werkbank_app;
GRANT USAGE ON SEQUENCE login_events_id_seq TO werkbank_app;

CREATE TABLE IF NOT EXISTS access_reviews (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period        TEXT NOT NULL CHECK (period ~ '^[0-9]{4}-Q[1-4]$'),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by    TEXT NOT NULL,
  -- Momentaufnahme: [{ key, username, name, email, enabled, entries: [{ system, access, via }], decision, comment, decided_by, decided_at }]
  items         JSONB NOT NULL DEFAULT '[]',
  sources       JSONB NOT NULL DEFAULT '{}',
  completed_at  TIMESTAMPTZ,
  completed_by  TEXT
);
CREATE INDEX IF NOT EXISTS access_reviews_created ON access_reviews (created_at DESC);
GRANT SELECT, INSERT, UPDATE ON access_reviews TO werkbank_app;
