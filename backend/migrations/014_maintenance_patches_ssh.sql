-- Wartungsfenster, Patch-Stand je Server (Agent), Web-SSH-Terminal (Sitzungen, Host-Schlüssel, Aufzeichnung)
SET search_path TO werkbank;

-- ---------------------------------------------------------------------------
-- Wartungsfenster: Monitore im Zeitraum „in Wartung“ – keine Alarme, zählt nicht gegen die Verfügbarkeit
-- ---------------------------------------------------------------------------
CREATE TABLE maintenance_windows (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  description   TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  starts_at     TIMESTAMPTZ NOT NULL,
  ends_at       TIMESTAMPTZ NOT NULL,
  all_monitors  BOOLEAN NOT NULL DEFAULT false,
  monitor_ids   UUID[] NOT NULL DEFAULT '{}' CHECK (cardinality(monitor_ids) <= 500),
  -- auf der öffentlichen Statusseite ankündigen (nur Titel, öffentliche Beschreibung, Zeitraum, öffentliche Dienstnamen)
  public        BOOLEAN NOT NULL DEFAULT true,
  announce_hours INTEGER NOT NULL DEFAULT 48 CHECK (announce_hours BETWEEN 0 AND 720),
  created_by    TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by    TEXT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_at  TIMESTAMPTZ,
  CHECK (ends_at > starts_at),
  CHECK (ends_at - starts_at <= interval '14 days'),
  CHECK (all_monitors OR cardinality(monitor_ids) > 0)
);
CREATE INDEX maintenance_windows_time_idx ON maintenance_windows(starts_at, ends_at) WHERE cancelled_at IS NULL;
GRANT SELECT, INSERT, UPDATE, DELETE ON maintenance_windows TO werkbank_app;

ALTER TABLE monitors DROP CONSTRAINT IF EXISTS monitors_status_check;
ALTER TABLE monitors ADD CONSTRAINT monitors_status_check CHECK (status IN ('pending','up','warn','down','paused','maintenance'));
-- Prüfungen während einer Wartung werden gespeichert, aber nicht für die Verfügbarkeit gezählt
ALTER TABLE monitor_checks ADD COLUMN maint BOOLEAN NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- Patch-Stand: ein Agent je Server meldet offene Updates (Token nur als SHA-256-Hash gespeichert)
-- ---------------------------------------------------------------------------
CREATE TABLE patch_agents (
  host_id      UUID PRIMARY KEY REFERENCES hosts(id) ON DELETE CASCADE,
  token_hash   BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  token_hint   TEXT NOT NULL CHECK (char_length(token_hint) <= 12),
  created_by   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ,
  last_ip      INET
);
GRANT SELECT, INSERT, UPDATE, DELETE ON patch_agents TO werkbank_app;

CREATE TABLE patch_reports (
  host_id          UUID PRIMARY KEY REFERENCES hosts(id) ON DELETE CASCADE,
  reported_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  os_name          TEXT NOT NULL DEFAULT '' CHECK (char_length(os_name) <= 120),
  os_version       TEXT NOT NULL DEFAULT '' CHECK (char_length(os_version) <= 60),
  pkg_manager      TEXT NOT NULL DEFAULT '' CHECK (pkg_manager IN ('', 'dnf', 'apt', 'zypper', 'windows')),
  kernel_running   TEXT NOT NULL DEFAULT '' CHECK (char_length(kernel_running) <= 120),
  kernel_latest    TEXT NOT NULL DEFAULT '' CHECK (char_length(kernel_latest) <= 120),
  reboot_required  BOOLEAN NOT NULL DEFAULT false,
  updates_total    INTEGER NOT NULL DEFAULT 0 CHECK (updates_total BETWEEN 0 AND 100000),
  updates_security INTEGER NOT NULL DEFAULT 0 CHECK (updates_security BETWEEN 0 AND 100000),
  packages         JSONB NOT NULL DEFAULT '[]',
  last_update_at   TIMESTAMPTZ,
  uptime_s         BIGINT CHECK (uptime_s >= 0),
  agent_version    TEXT NOT NULL DEFAULT '' CHECK (char_length(agent_version) <= 20),
  -- seit wann ununterbrochen Sicherheitsupdates offen sind (für die Frist)
  security_since   TIMESTAMPTZ
);
GRANT SELECT, INSERT, UPDATE, DELETE ON patch_reports TO werkbank_app;

-- ---------------------------------------------------------------------------
-- Web-SSH: Sitzungen (Ticket nur als Hash), bekannte Host-Schlüssel, verschlüsselte Aufzeichnung
-- ---------------------------------------------------------------------------
CREATE TABLE ssh_host_keys (
  host_id     UUID NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  key_type    TEXT NOT NULL CHECK (char_length(key_type) BETWEEN 1 AND 60),
  fingerprint TEXT NOT NULL CHECK (fingerprint ~ '^SHA256:[A-Za-z0-9+/]{43}$'),
  accepted_by TEXT NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (host_id, key_type)
);
GRANT SELECT, INSERT, DELETE ON ssh_host_keys TO werkbank_app;

CREATE TABLE ssh_sessions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_hash    BYTEA NOT NULL UNIQUE CHECK (octet_length(ticket_hash) = 32),
  ticket_expires TIMESTAMPTZ NOT NULL,
  sub            TEXT NOT NULL,
  sid            TEXT NOT NULL,
  username       TEXT NOT NULL,
  display_name   TEXT NOT NULL DEFAULT '',
  host_id        UUID REFERENCES hosts(id) ON DELETE SET NULL,
  hostname       TEXT NOT NULL,
  target_ip      INET NOT NULL,
  port           INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  login_user     TEXT NOT NULL CHECK (login_user ~ '^[a-z_][a-z0-9_.-]{0,31}$'),
  vault_id       UUID REFERENCES vault_items(id) ON DELETE SET NULL,
  vault_name     TEXT NOT NULL DEFAULT '',
  client_ip      INET,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','ended','failed','expired')),
  kill_requested BOOLEAN NOT NULL DEFAULT false,
  host_key_fp    TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at     TIMESTAMPTZ,
  ended_at       TIMESTAMPTZ,
  end_reason     TEXT NOT NULL DEFAULT '' CHECK (char_length(end_reason) <= 200),
  bytes_out      BIGINT NOT NULL DEFAULT 0,
  rec_chunks     INTEGER NOT NULL DEFAULT 0,
  rec_bytes      BIGINT NOT NULL DEFAULT 0,
  cols           INTEGER NOT NULL DEFAULT 120,
  rows           INTEGER NOT NULL DEFAULT 32
);
CREATE INDEX ssh_sessions_created_idx ON ssh_sessions(created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON ssh_sessions TO werkbank_app;

-- Aufzeichnung: nur Bildschirmausgabe (keine Tastatureingaben), je Block verschlüsselt wie der Tresor
CREATE TABLE ssh_recordings (
  session_id UUID NOT NULL REFERENCES ssh_sessions(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL CHECK (seq >= 0),
  enc_key_id TEXT NOT NULL,
  enc_iv     BYTEA NOT NULL,
  enc_tag    BYTEA NOT NULL,
  enc_data   BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, seq)
);
-- Aufzeichnungen sind unveränderlich: kein UPDATE für die App
GRANT SELECT, INSERT, DELETE ON ssh_recordings TO werkbank_app;
