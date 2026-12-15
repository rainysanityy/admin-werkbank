-- Web-RDP: Sitzungen (Ticket nur als Hash), gepinnte RDP-Zertifikate, verschlüsselte Aufzeichnung
SET search_path TO werkbank;

-- Ein vertrautes RDP-Zertifikat je Server (SHA-256 wie FreeRDP: „aa:bb:…“)
CREATE TABLE rdp_certs (
  host_id     UUID PRIMARY KEY REFERENCES hosts(id) ON DELETE CASCADE,
  sha256      TEXT NOT NULL CHECK (sha256 ~ '^([0-9a-f]{2}:){31}[0-9a-f]{2}$'),
  sha1        TEXT NOT NULL DEFAULT '' CHECK (sha1 = '' OR sha1 ~ '^([0-9a-f]{2}:){19}[0-9a-f]{2}$'),
  subject     TEXT NOT NULL DEFAULT '' CHECK (char_length(subject) <= 500),
  issuer      TEXT NOT NULL DEFAULT '' CHECK (char_length(issuer) <= 500),
  valid_to    TIMESTAMPTZ,
  -- 'confirmed' = von einer Person bestätigt, 'ca' = gültige Kette zu einer vertrauten CA
  mode        TEXT NOT NULL DEFAULT 'confirmed' CHECK (mode IN ('confirmed','ca')),
  accepted_by TEXT NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON rdp_certs TO werkbank_app;

CREATE TABLE rdp_sessions (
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
  login_user     TEXT NOT NULL CHECK (char_length(login_user) BETWEEN 1 AND 104),
  login_domain   TEXT NOT NULL DEFAULT '' CHECK (char_length(login_domain) <= 255),
  vault_id       UUID REFERENCES vault_items(id) ON DELETE SET NULL,
  vault_name     TEXT NOT NULL DEFAULT '',
  client_ip      INET,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','ended','failed','expired')),
  kill_requested BOOLEAN NOT NULL DEFAULT false,
  cert_sha256    TEXT NOT NULL,
  width          INTEGER NOT NULL CHECK (width BETWEEN 320 AND 8192),
  height         INTEGER NOT NULL CHECK (height BETWEEN 200 AND 8192),
  dpi            INTEGER NOT NULL DEFAULT 96 CHECK (dpi BETWEEN 48 AND 480),
  -- Aufzeichnungsschlüssel der Sitzung (AES-256), selbst verschlüsselt wie ein Vault-Eintrag (Umschlagverfahren)
  rec_key_id     TEXT,
  rec_key_iv     BYTEA,
  rec_key_tag    BYTEA,
  rec_key_data   BYTEA,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at     TIMESTAMPTZ,
  ended_at       TIMESTAMPTZ,
  end_reason     TEXT NOT NULL DEFAULT '' CHECK (char_length(end_reason) <= 200),
  bytes_out      BIGINT NOT NULL DEFAULT 0,
  rec_chunks     INTEGER NOT NULL DEFAULT 0,
  rec_bytes      BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX rdp_sessions_created_idx ON rdp_sessions(created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON rdp_sessions TO werkbank_app;

-- Aufzeichnung: Bildstrom (Guacamole-Format, gzip), je Block AES-256-GCM mit dem Sitzungsschlüssel; keine Tastatureingaben
CREATE TABLE rdp_recordings (
  session_id UUID NOT NULL REFERENCES rdp_sessions(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL CHECK (seq >= 0),
  iv         BYTEA NOT NULL CHECK (octet_length(iv) = 12),
  tag        BYTEA NOT NULL CHECK (octet_length(tag) = 16),
  data       BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, seq)
);
-- unveränderlich: kein UPDATE für die App
GRANT SELECT, INSERT, DELETE ON rdp_recordings TO werkbank_app;
