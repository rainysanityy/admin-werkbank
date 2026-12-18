-- Zertifikate aus dem Tresor selbst ausrollen (Push durch die Werkbank statt Abholung durch das Ziel).
--  - Ein Zertifikat darf jetzt mehrere Ziele haben (z. B. Wildcard für Werkbank und Portal); je Ziel weiterhin genau eines.
--  - cert_rollouts: jeder Ausroll-Vorgang mit Ergebnis der Prüfung (TLS-Handshake), Vorgänger für das Zurückrollen.
SET search_path TO werkbank;

CREATE TABLE cert_rollouts (
  id                 UUID PRIMARY KEY,
  target             TEXT NOT NULL CHECK (target ~ '^[a-z0-9-]{1,40}$'),
  vault_item_id      UUID REFERENCES vault_items(id) ON DELETE SET NULL,
  item_name          TEXT NOT NULL CHECK (char_length(item_name) <= 120),
  sha256             TEXT NOT NULL CHECK (char_length(sha256) <= 100),
  prev_vault_item_id UUID REFERENCES vault_items(id) ON DELETE SET NULL,
  prev_sha256        TEXT CHECK (prev_sha256 IS NULL OR char_length(prev_sha256) <= 100),
  kind               TEXT NOT NULL CHECK (kind IN ('auto','manual','retry','rollback')),
  -- running → ok | failed | rolled_back (automatisch zurück) | waiting (Ziel holt selbst ab)
  status             TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','ok','failed','rolled_back','waiting')),
  message            TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 1000),
  started_by         TEXT NOT NULL CHECK (char_length(started_by) <= 120),
  started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at        TIMESTAMPTZ
);
CREATE INDEX cert_rollouts_target_idx ON cert_rollouts (target, started_at DESC);
CREATE INDEX cert_rollouts_item_idx ON cert_rollouts (vault_item_id);

REVOKE ALL ON cert_rollouts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON cert_rollouts TO werkbank_app;
