-- Kopplung mit dem Service-Portal (standardmäßig ausgeschaltet, siehe INTEGRATION_ENABLED).
SET search_path TO werkbank;

-- Buchungen aus Tickets: externe Referenz (z. B. "SR-2026-0142:<Position>") macht Wiederholungen unschädlich
ALTER TABLE stock_movements ADD COLUMN external_ref TEXT CHECK (external_ref IS NULL OR char_length(external_ref) BETWEEN 1 AND 120);
CREATE UNIQUE INDEX stock_movements_external_uniq ON stock_movements (external_ref) WHERE external_ref IS NOT NULL;

-- Automatisches Ausrollen von Zertifikaten: je Ziel genau ein Tresor-Eintrag
CREATE TABLE cert_deployments (
  target            TEXT PRIMARY KEY CHECK (target ~ '^[a-z0-9-]{1,40}$'),
  vault_item_id     UUID NOT NULL REFERENCES vault_items(id) ON DELETE CASCADE,
  assigned_by       TEXT NOT NULL,
  assigned_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_fetch_at     TIMESTAMPTZ,
  last_fetch_sha256 TEXT
);
CREATE INDEX cert_deployments_item_idx ON cert_deployments (vault_item_id);

REVOKE ALL ON cert_deployments FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON cert_deployments TO werkbank_app;
