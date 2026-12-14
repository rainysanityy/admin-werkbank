-- Protokoll nachvollziehbar machen: Hashkette v2 und Ankerpunkte.
--
-- v1 (seit 001) verkettete nur einen Teil der Felder, und die ID wurde vor der Sperre vergeben
-- (bei gleichzeitigen Einträgen konnte die Kettenreihenfolge von der ID-Reihenfolge abweichen).
-- v2 deckt ALLE Felder ab (inkl. ID, Name, Request-ID, IP) und vergibt die ID unter der Sperre.
-- Kanonische Form v2: für jedes Feld "<Bytes>:<Wert>;" bzw. "-;" für NULL – eindeutig, auch wenn
-- Werte Trennzeichen enthalten. Prüfung in der Anwendung (src/auditChain.ts) und offline
-- (scripts/verify-audit.mjs) aus einem Export.
--
-- audit_anchor: Ankerpunkte, ebenfalls append-only
--  - retention:  vor dem Löschen alter Einträge der Hash des letzten gelöschten Eintrags (neuer Kettenanfang)
--  - checkpoint: Kopf der Kette (ID + Hash), von der Anwendung mit HMAC-SHA256 signiert; der Schlüssel liegt
--                außerhalb der Datenbank (Docker-Secret werkbank_audit_key). Wer nur die Datenbank ändern kann,
--                kann die Kette zwar neu berechnen, aber keine passenden Checkpoints erzeugen.
SET search_path TO werkbank;

ALTER TABLE audit_log ADD COLUMN chain_v SMALLINT NOT NULL DEFAULT 1 CHECK (chain_v IN (1, 2));

CREATE OR REPLACE FUNCTION audit_field(v TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN v IS NULL THEN '-;' ELSE octet_length(v)::text || ':' || v || ';' END
$$;

CREATE OR REPLACE FUNCTION audit_canon_v2(prev TEXT, id BIGINT, ts TIMESTAMPTZ, request_id TEXT, actor_sub TEXT, actor_name TEXT,
  action TEXT, entity_type TEXT, entity_id TEXT, outcome TEXT, client_ip INET, details JSONB) RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT audit_field('werkbank-audit-v2') || audit_field(prev) || audit_field(id::text)
      || audit_field(to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
      || audit_field(request_id) || audit_field(actor_sub) || audit_field(actor_name)
      || audit_field(action) || audit_field(entity_type) || audit_field(entity_id) || audit_field(outcome)
      || audit_field(client_ip::text) || audit_field(details::text)
$$;

CREATE OR REPLACE FUNCTION audit_log_chain() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  last_hash TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(424243);
  -- ID erst unter der Sperre: Reihenfolge der IDs = Reihenfolge der Kette
  NEW.id := nextval('audit_log_id_seq');
  SELECT row_hash INTO last_hash FROM audit_log ORDER BY id DESC LIMIT 1;
  IF last_hash IS NULL THEN
    -- Tabelle leer: an den letzten Aufbewahrungs-Anker anschließen (falls vorhanden)
    SELECT a.last_hash INTO last_hash FROM audit_anchor a WHERE a.kind = 'retention' ORDER BY a.id DESC LIMIT 1;
  END IF;
  NEW.chain_v := 2;
  NEW.prev_hash := COALESCE(last_hash, 'GENESIS');
  NEW.row_hash := encode(sha256(convert_to(audit_canon_v2(NEW.prev_hash, NEW.id, NEW.ts, NEW.request_id, NEW.actor_sub, NEW.actor_name,
      NEW.action, NEW.entity_type, NEW.entity_id, NEW.outcome, NEW.client_ip, NEW.details), 'UTF8')), 'hex');
  RETURN NEW;
END $$;

CREATE TABLE audit_anchor (
  id         BIGSERIAL PRIMARY KEY,
  ts         TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind       TEXT NOT NULL CHECK (kind IN ('retention','checkpoint')),
  last_id    BIGINT NOT NULL,
  last_hash  TEXT NOT NULL CHECK (last_hash ~ '^[0-9a-f]{64}$'),
  entries    BIGINT NOT NULL DEFAULT 0,
  -- nur checkpoint: HMAC-SHA256 (hex) und Schlüssel-ID; signierter Zeitpunkt als Text (genau so signiert)
  signed_at  TEXT,
  mac        TEXT CHECK (mac IS NULL OR mac ~ '^[0-9a-f]{64}$'),
  key_id     TEXT CHECK (key_id IS NULL OR key_id ~ '^[a-z0-9-]{1,32}$')
);
CREATE INDEX audit_anchor_kind_idx ON audit_anchor(kind, id DESC);

CREATE OR REPLACE FUNCTION audit_anchor_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_anchor ist unveränderlich (append-only)';
END $$;
CREATE TRIGGER audit_anchor_immutable_trg BEFORE UPDATE OR DELETE ON audit_anchor
  FOR EACH ROW EXECUTE FUNCTION audit_anchor_immutable();

-- Aufbewahrung: vor dem Löschen den neuen Kettenanfang verankern
CREATE OR REPLACE FUNCTION apply_retention(check_days INTEGER, audit_days INTEGER)
RETURNS TABLE(deleted_checks INTEGER, deleted_events INTEGER, deleted_audit INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = werkbank AS $$
DECLARE
  c INTEGER; e INTEGER; a INTEGER;
  cut BIGINT; cut_hash TEXT;
BEGIN
  IF check_days < 7 OR audit_days < 30 THEN
    RAISE EXCEPTION 'Aufbewahrungsfristen unterhalb des Minimums';
  END IF;
  DELETE FROM monitor_checks WHERE ts < now() - make_interval(days => check_days);
  GET DIAGNOSTICS c = ROW_COUNT;
  DELETE FROM monitor_events WHERE ts < now() - make_interval(days => GREATEST(check_days, 365));
  GET DIAGNOSTICS e = ROW_COUNT;
  -- Gelöscht wird ein zusammenhängender Anfang der Kette (bis zur letzten zu alten ID)
  PERFORM pg_advisory_xact_lock(424243);
  SELECT max(id) INTO cut FROM audit_log WHERE ts < now() - make_interval(days => audit_days);
  a := 0;
  IF cut IS NOT NULL THEN
    SELECT row_hash INTO cut_hash FROM audit_log WHERE id = cut;
    INSERT INTO audit_anchor (kind, last_id, last_hash, entries)
      VALUES ('retention', cut, cut_hash, (SELECT count(*) FROM audit_log WHERE id <= cut));
    PERFORM set_config('werkbank.retention', 'on', true);
    DELETE FROM audit_log WHERE id <= cut;
    GET DIAGNOSTICS a = ROW_COUNT;
    PERFORM set_config('werkbank.retention', 'off', true);
  END IF;
  RETURN QUERY SELECT c, e, a;
END $$;
REVOKE ALL ON FUNCTION apply_retention(INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_retention(INTEGER, INTEGER) TO werkbank_app;

GRANT SELECT, INSERT ON audit_anchor TO werkbank_app;
GRANT USAGE ON SEQUENCE audit_anchor_id_seq TO werkbank_app;
