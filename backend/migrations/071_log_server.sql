-- Lesezugang zum zentralen Log-Server (Sicherheit → Log-Server). Höchstens einer.
-- Der private SSH-Schlüssel entsteht in der Werkbank und liegt verschlüsselt wie ein Vault-Eintrag; der Log-Server lässt mit ihm
-- nur seinen Lesedienst zu. Der Host-Schlüssel des Servers steht wie bei Web-SSH in ssh_host_keys.
SET search_path TO werkbank;

CREATE TABLE logserver_access (
  id          SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  host_id     UUID NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
  port        INTEGER NOT NULL DEFAULT 22 CHECK (port BETWEEN 1 AND 65535),
  -- Adressen, von denen die Werkbank kommt (für den Befehl auf dem Log-Server)
  from_ips    TEXT NOT NULL CHECK (char_length(from_ips) BETWEEN 2 AND 200),
  public_key  TEXT NOT NULL CHECK (char_length(public_key) <= 1000),
  enc_key_id  TEXT NOT NULL,
  enc_iv      BYTEA NOT NULL,
  enc_tag     BYTEA NOT NULL,
  enc_data    BYTEA NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON logserver_access TO werkbank_app;
