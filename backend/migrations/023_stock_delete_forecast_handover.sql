-- Lager: Geräte löschen (Journal-Eintrag „gelöscht“), Übernahmeprotokolle mit Unterschrift.
SET search_path TO werkbank;

ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_kind_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_kind_check
  CHECK (kind IN ('in','out','return','repair','retire','correct','delete'));

-- Digitaler Nachweis: Wer hat was wann übernommen/zurückgegeben, mit handschriftlicher Unterschrift (PNG).
-- Nur anhängen (kein UPDATE/DELETE für die App); sha256 über Erklärungstext + Unterschrift für die Integrität.
CREATE TABLE stock_handovers (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  movement_id   BIGINT NOT NULL UNIQUE REFERENCES stock_movements(id) ON DELETE RESTRICT,
  direction     TEXT NOT NULL CHECK (direction IN ('out','return')),
  signer_name   TEXT NOT NULL CHECK (char_length(signer_name) BETWEEN 2 AND 160),
  statement     TEXT NOT NULL CHECK (char_length(statement) BETWEEN 10 AND 2000),
  signature_png BYTEA NOT NULL CHECK (octet_length(signature_png) BETWEEN 100 AND 204800),
  sha256        TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  signed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  witnessed_by  TEXT NOT NULL
);
CREATE INDEX stock_handovers_time_idx ON stock_handovers (signed_at DESC);
REVOKE ALL ON stock_handovers FROM PUBLIC;
GRANT SELECT, INSERT ON stock_handovers TO werkbank_app;
