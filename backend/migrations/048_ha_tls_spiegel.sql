-- Bastion-Cluster: Spiegel des hochgeladenen TLS-Zertifikats (Einstellungen → Zertifikat, Ausrollen aus dem Tresor).
-- Das Zertifikat liegt sonst nur im Docker-Volume des aktiven Knotens; nach einer Umschaltung schreibt das Backend des
-- neuen Knotens es aus dieser Zeile in sein Volume. Schlüssel nur verschlüsselt (Tresor-Verschlüsselung, AAD ha-tls-spiegel).
-- fingerprint NULL = kein hochgeladenes Zertifikat (Proxy nutzt das Server-Zertifikat).
SET search_path TO werkbank;

CREATE TABLE IF NOT EXISTS ha_tls_mirror (
  id          BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  fingerprint TEXT CHECK (fingerprint IS NULL OR char_length(fingerprint) BETWEEN 1 AND 200),
  enc_key_id  TEXT,
  enc_iv      BYTEA,
  enc_tag     BYTEA,
  enc_data    BYTEA,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT NOT NULL DEFAULT '' CHECK (char_length(updated_by) <= 60)
);

GRANT SELECT, INSERT, UPDATE ON ha_tls_mirror TO werkbank_app;
