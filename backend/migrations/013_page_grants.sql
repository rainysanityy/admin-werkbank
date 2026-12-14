-- Rollenverwaltung: Seiten (Bereiche) je Rolle freigeben – lesen oder bearbeiten.
-- Admins dürfen immer alles. Für UHD und Abteilungsleiter gilt Default-Deny.
-- Tresor, Protokoll und Einstellungen sind nicht freigebbar (fest nur Admin, siehe Rollenkonzept).
SET search_path TO werkbank;

CREATE TABLE page_grants (
  page        TEXT NOT NULL CHECK (page IN ('aufgaben','uptime','server','lager')),
  role        TEXT NOT NULL CHECK (role IN ('uhd','lead')),
  level       TEXT NOT NULL CHECK (level IN ('read','write')),
  granted_by  TEXT NOT NULL CHECK (char_length(granted_by) BETWEEN 1 AND 120),
  granted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (page, role)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON page_grants TO werkbank_app;

-- Bisheriges Verhalten beibehalten: der UHD bearbeitet das Lager.
INSERT INTO page_grants (page, role, level, granted_by) VALUES ('lager', 'uhd', 'write', 'migration-013');
