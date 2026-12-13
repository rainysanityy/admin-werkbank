-- Zusätzliche Entsperrung des Tresors mit TOTP (eigener Faktor je Admin, unabhängig von Keycloak)
SET search_path TO werkbank;

CREATE TABLE vault_totp (
  sub           TEXT PRIMARY KEY,
  username      TEXT NOT NULL,
  -- TOTP-Geheimnis, verschlüsselt wie Tresor-Einträge (OpenBao/lokal)
  enc_key_id    TEXT NOT NULL,
  enc_iv        BYTEA NOT NULL,
  enc_tag       BYTEA NOT NULL,
  enc_data      BYTEA NOT NULL,
  confirmed_at  TIMESTAMPTZ,
  last_step     BIGINT,
  failed_count  INTEGER NOT NULL DEFAULT 0,
  locked_until  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Entsperrt bis … (je Konto und Keycloak-Sitzung)
CREATE TABLE vault_unlocks (
  sub         TEXT NOT NULL,
  sid         TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (sub, sid)
);
CREATE INDEX vault_unlocks_expires_idx ON vault_unlocks(expires_at);

REVOKE ALL ON vault_totp, vault_unlocks FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON vault_totp, vault_unlocks TO werkbank_app;
