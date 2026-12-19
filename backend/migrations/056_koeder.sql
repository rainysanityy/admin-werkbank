-- Köder (Honeytokens): Zugangsdaten, die niemand braucht. Jede Benutzung ist ein Alarm.
--  * honeytokens:     ssh_user = Kontoname, mit dem sich niemand anmelden darf (Anmeldeversuch an einem Server = Treffer)
--                     vault    = Vault-Eintrag, den niemand öffnen soll (Anzeigen, Teilen, SSH/RDP damit = Treffer)
--  * honeytoken_hits: Treffer, auch Lesezugriffe auf die Köderdatei der Server (koeder.sh, Art 'file', ohne Köder-Zeile)
-- Der Lockzugang der Köderdatei (svc-sicherung) ist als Standard-Köder eingetragen.
SET search_path TO werkbank;

CREATE TABLE honeytokens (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           TEXT NOT NULL CHECK (kind IN ('ssh_user','vault')),
  -- ssh_user: Kontoname (klein, wie im Journal); vault: leer, Bezug über vault_item_id
  username       TEXT CHECK (username IS NULL OR username ~ '^[A-Za-z0-9._@$-]{1,64}$'),
  vault_item_id  UUID REFERENCES vault_items(id) ON DELETE CASCADE,
  note           TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_by     TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'ssh_user' AND username IS NOT NULL AND vault_item_id IS NULL)
      OR (kind = 'vault' AND vault_item_id IS NOT NULL AND username IS NULL))
);
CREATE UNIQUE INDEX honeytokens_user_uniq ON honeytokens (lower(username)) WHERE kind = 'ssh_user';
CREATE UNIQUE INDEX honeytokens_vault_uniq ON honeytokens (vault_item_id) WHERE kind = 'vault';

CREATE TABLE honeytoken_hits (
  id            BIGSERIAL PRIMARY KEY,
  token_id      UUID REFERENCES honeytokens(id) ON DELETE SET NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('ssh_user','vault','file')),
  at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  host_id       UUID REFERENCES hosts(id) ON DELETE SET NULL,
  hostname      TEXT NOT NULL DEFAULT '' CHECK (char_length(hostname) <= 255),
  -- wer: Werkbank-Person, Konto auf dem Server bzw. versuchter Kontoname
  actor         TEXT NOT NULL DEFAULT '' CHECK (char_length(actor) <= 200),
  src_ip        INET,
  -- was: z. B. "Kennwort angezeigt", "SSH-Anmeldeversuch", "/root/… gelesen mit /usr/bin/cat"
  detail        TEXT NOT NULL DEFAULT '' CHECK (char_length(detail) <= 500),
  -- gleiche Meldung des Agenten (Überlappung) nur einmal
  fp            BYTEA UNIQUE CHECK (fp IS NULL OR octet_length(fp) = 16),
  acknowledged_at  TIMESTAMPTZ,
  acknowledged_by  TEXT
);
CREATE INDEX honeytoken_hits_at ON honeytoken_hits (at DESC);

INSERT INTO honeytokens (kind, username, note, created_by)
VALUES ('ssh_user', 'svc-sicherung', 'Lockzugang aus der Köderdatei der Server-Härtung (koeder.sh, KOEDER_KONTO)', 'system')
ON CONFLICT DO NOTHING;

REVOKE ALL ON honeytokens, honeytoken_hits FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON honeytokens TO werkbank_app;
-- Treffer sind Beweismittel: die Anwendung darf sie nur als erledigt markieren und nach 365 Tagen löschen
-- (stündlicher Aufräumjob, server.ts), nicht ändern
GRANT SELECT, INSERT, DELETE ON honeytoken_hits TO werkbank_app;
GRANT UPDATE (acknowledged_at, acknowledged_by) ON honeytoken_hits TO werkbank_app;
GRANT USAGE ON SEQUENCE honeytoken_hits_id_seq TO werkbank_app;
