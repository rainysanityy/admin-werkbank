-- =============================================================================
-- 001_schema.sql – Grundschema Admin-Werkbank
-- Ausgeführt als werkbank_migrator (Schema-Owner). Die Laufzeitrolle werkbank_app
-- erhält nur die nötigen DML-Rechte; das Audit-Log ist append-only.
-- =============================================================================
SET search_path = werkbank;

-- ---------------------------------------------------------------------------
-- Audit-Log (append-only, Hash-verkettet)
-- ---------------------------------------------------------------------------
CREATE TABLE audit_log (
  id          BIGSERIAL PRIMARY KEY,
  ts          TIMESTAMPTZ NOT NULL DEFAULT now(),
  request_id  TEXT,
  actor_sub   TEXT,
  actor_name  TEXT,
  action      TEXT NOT NULL CHECK (action ~ '^[a-z_.]{3,64}$'),
  entity_type TEXT NOT NULL,
  entity_id   TEXT,
  outcome     TEXT NOT NULL DEFAULT 'success' CHECK (outcome IN ('success','denied','failure')),
  client_ip   INET,
  details     JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_hash   TEXT,
  row_hash    TEXT
);
CREATE INDEX audit_log_ts_idx     ON audit_log(ts DESC);
CREATE INDEX audit_log_entity_idx ON audit_log(entity_type, entity_id);
CREATE INDEX audit_log_actor_idx  ON audit_log(actor_sub);

CREATE OR REPLACE FUNCTION audit_log_chain() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  last_hash TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(424243);
  SELECT row_hash INTO last_hash FROM audit_log ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := COALESCE(last_hash, 'GENESIS');
  NEW.row_hash := encode(sha256(convert_to(
      NEW.prev_hash || '|' || (NEW.ts AT TIME ZONE 'UTC')::text || '|' || COALESCE(NEW.actor_sub,'') || '|' ||
      NEW.action || '|' || NEW.entity_type || '|' || COALESCE(NEW.entity_id,'') || '|' ||
      NEW.outcome || '|' || NEW.details::text, 'UTF8')), 'hex');
  RETURN NEW;
END $$;
CREATE TRIGGER audit_log_chain_trg BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_chain();

CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('werkbank.retention', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'audit_log ist unveränderlich (append-only)';
END $$;
CREATE TRIGGER audit_log_immutable_trg BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

-- ---------------------------------------------------------------------------
-- Uptime: Monitore, Einzelergebnisse, Statuswechsel
-- ---------------------------------------------------------------------------
CREATE TABLE monitors (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  group_name      TEXT NOT NULL DEFAULT '' CHECK (char_length(group_name) <= 80),
  kind            TEXT NOT NULL CHECK (kind IN ('ping','tcp','http','tls')),
  -- Host/IP (ping, tcp, tls) oder URL (http)
  target          TEXT NOT NULL CHECK (char_length(target) BETWEEN 1 AND 500),
  port            INTEGER CHECK (port BETWEEN 1 AND 65535),
  interval_s      INTEGER NOT NULL DEFAULT 60 CHECK (interval_s BETWEEN 20 AND 86400),
  timeout_ms      INTEGER NOT NULL DEFAULT 5000 CHECK (timeout_ms BETWEEN 500 AND 30000),
  -- erst nach so vielen Fehlschlägen in Folge gilt der Monitor als "down"
  fail_threshold  INTEGER NOT NULL DEFAULT 2 CHECK (fail_threshold BETWEEN 1 AND 10),
  -- HTTP: erwartete Statuscodes, optionales Stichwort, TLS-Prüfung
  expect_status   TEXT NOT NULL DEFAULT '200-399' CHECK (expect_status ~ '^[0-9]{3}(-[0-9]{3})?(,[0-9]{3}(-[0-9]{3})?)*$'),
  keyword         TEXT NOT NULL DEFAULT '' CHECK (char_length(keyword) <= 200),
  verify_tls      BOOLEAN NOT NULL DEFAULT TRUE,
  -- Zertifikat läuft in weniger als n Tagen ab -> "warn"
  cert_warn_days  INTEGER NOT NULL DEFAULT 21 CHECK (cert_warn_days BETWEEN 0 AND 365),
  enabled         BOOLEAN NOT NULL DEFAULT TRUE,
  notes           TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  host_id         UUID,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','up','warn','down','paused')),
  status_since    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_checked_at TIMESTAMPTZ,
  last_message    TEXT NOT NULL DEFAULT '',
  last_latency_ms INTEGER,
  cert_expires_at TIMESTAMPTZ,
  fail_count      INTEGER NOT NULL DEFAULT 0,
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX monitors_due_idx ON monitors(last_checked_at) WHERE enabled;

CREATE TABLE monitor_checks (
  id          BIGSERIAL PRIMARY KEY,
  monitor_id  UUID NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  ts          TIMESTAMPTZ NOT NULL DEFAULT now(),
  ok          BOOLEAN NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('up','warn','down')),
  latency_ms  INTEGER,
  message     TEXT NOT NULL DEFAULT ''
);
CREATE INDEX monitor_checks_monitor_ts_idx ON monitor_checks(monitor_id, ts DESC);

CREATE TABLE monitor_events (
  id          BIGSERIAL PRIMARY KEY,
  monitor_id  UUID NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  ts          TIMESTAMPTZ NOT NULL DEFAULT now(),
  from_status TEXT NOT NULL,
  to_status   TEXT NOT NULL,
  message     TEXT NOT NULL DEFAULT ''
);
CREATE INDEX monitor_events_ts_idx ON monitor_events(ts DESC);
CREATE INDEX monitor_events_monitor_idx ON monitor_events(monitor_id, ts DESC);

-- ---------------------------------------------------------------------------
-- Server- und IP-Dokumentation
-- ---------------------------------------------------------------------------
CREATE TABLE subnets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cidr        CIDR NOT NULL UNIQUE,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  vlan        INTEGER CHECK (vlan BETWEEN 1 AND 4094),
  gateway     INET,
  dns_servers TEXT NOT NULL DEFAULT '' CHECK (char_length(dns_servers) <= 200),
  location    TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 120),
  notes       TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  updated_by  TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE hosts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hostname    TEXT NOT NULL CHECK (hostname ~ '^[A-Za-z0-9]([A-Za-z0-9.-]{0,252})$'),
  ip          INET NOT NULL,
  mac         MACADDR,
  kind        TEXT NOT NULL DEFAULT 'server' CHECK (kind IN ('server','vm','container','network','storage','printer','appliance','other')),
  environment TEXT NOT NULL DEFAULT 'prod' CHECK (environment IN ('prod','test','dev','other')),
  os          TEXT NOT NULL DEFAULT '' CHECK (char_length(os) <= 120),
  purpose     TEXT NOT NULL DEFAULT '' CHECK (char_length(purpose) <= 300),
  location    TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 120),
  responsible TEXT NOT NULL DEFAULT '' CHECK (char_length(responsible) <= 120),
  tags        TEXT[] NOT NULL DEFAULT '{}',
  notes       TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 4000),
  updated_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Eine statische IP darf nur einmal vergeben sein
CREATE UNIQUE INDEX hosts_ip_uniq ON hosts(ip);
CREATE INDEX hosts_hostname_idx ON hosts(lower(hostname));
ALTER TABLE monitors ADD CONSTRAINT monitors_host_fk FOREIGN KEY (host_id) REFERENCES hosts(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- Tresor: Kennwörter, TLS-/S/MIME-Zertifikate, Schlüssel
-- Geheimnisse liegen nur verschlüsselt vor (AES-256-GCM, Schlüssel außerhalb der DB).
-- Öffentliche Zertifikatsdaten (Betreff, Aussteller, Ablauf) stehen im Klartext für Übersicht und Ablaufwarnung.
-- ---------------------------------------------------------------------------
CREATE TABLE vault_items (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           TEXT NOT NULL CHECK (kind IN ('password','tls','smime','ssh','note')),
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  username       TEXT NOT NULL DEFAULT '' CHECK (char_length(username) <= 200),
  url            TEXT NOT NULL DEFAULT '' CHECK (char_length(url) <= 500),
  host_id        UUID REFERENCES hosts(id) ON DELETE SET NULL,
  tags           TEXT[] NOT NULL DEFAULT '{}',
  description    TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  -- Zertifikat (öffentlich)
  cert_subject   TEXT,
  cert_issuer    TEXT,
  cert_serial    TEXT,
  cert_sha256    TEXT,
  cert_not_before TIMESTAMPTZ,
  cert_not_after TIMESTAMPTZ,
  cert_san       TEXT,
  -- Geheimer Teil (JSON, verschlüsselt): Kennwort, privater Schlüssel, PKCS#12, Notiz
  enc_key_id     TEXT NOT NULL,
  enc_iv         BYTEA NOT NULL,
  enc_tag        BYTEA NOT NULL,
  enc_data       BYTEA NOT NULL,
  secret_fields  TEXT[] NOT NULL DEFAULT '{}',
  created_by     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by     TEXT,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX vault_items_expiry_idx ON vault_items(cert_not_after) WHERE cert_not_after IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Werkzeuge: CSV-Ersteller (Adressliste + feste Felder)
-- ---------------------------------------------------------------------------
CREATE TABLE csv_addresses (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  email      TEXT NOT NULL CHECK (email ~ '^[^@\s;]+@[^@\s;]+$' AND char_length(email) <= 254),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX csv_addresses_email_uniq ON csv_addresses(lower(email));

CREATE TABLE tool_settings (
  key        TEXT PRIMARY KEY CHECK (key ~ '^[a-z0-9_.-]{2,64}$'),
  value      JSONB NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Aufbewahrung: Prüfergebnisse und Audit-Log (SECURITY DEFINER, die App löscht nicht direkt)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION apply_retention(check_days INTEGER, audit_days INTEGER)
RETURNS TABLE(deleted_checks INTEGER, deleted_events INTEGER, deleted_audit INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = werkbank AS $$
DECLARE
  c INTEGER; e INTEGER; a INTEGER;
BEGIN
  IF check_days < 7 OR audit_days < 30 THEN
    RAISE EXCEPTION 'Aufbewahrungsfristen unterhalb des Minimums';
  END IF;
  DELETE FROM monitor_checks WHERE ts < now() - make_interval(days => check_days);
  GET DIAGNOSTICS c = ROW_COUNT;
  DELETE FROM monitor_events WHERE ts < now() - make_interval(days => GREATEST(check_days, 365));
  GET DIAGNOSTICS e = ROW_COUNT;
  PERFORM set_config('werkbank.retention', 'on', true);
  DELETE FROM audit_log WHERE ts < now() - make_interval(days => audit_days);
  GET DIAGNOSTICS a = ROW_COUNT;
  PERFORM set_config('werkbank.retention', 'off', true);
  RETURN QUERY SELECT c, e, a;
END $$;

-- ---------------------------------------------------------------------------
-- Rechte der Laufzeitrolle (Least Privilege)
-- ---------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA werkbank FROM PUBLIC;
GRANT SELECT, INSERT ON audit_log TO werkbank_app;
GRANT USAGE ON SEQUENCE audit_log_id_seq TO werkbank_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON monitors, subnets, hosts, vault_items, csv_addresses, tool_settings TO werkbank_app;
GRANT SELECT, INSERT ON monitor_checks, monitor_events TO werkbank_app;
GRANT USAGE ON SEQUENCE monitor_checks_id_seq, monitor_events_id_seq TO werkbank_app;
REVOKE ALL ON FUNCTION apply_retention(INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_retention(INTEGER, INTEGER) TO werkbank_app;
