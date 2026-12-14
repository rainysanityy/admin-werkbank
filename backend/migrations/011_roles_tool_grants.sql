-- Rolle Abteilungsleiter und einstellbare Werkzeug-Freigaben je Rolle.
-- Admins dürfen immer alle Werkzeuge. Für UHD und Abteilungsleiter gilt Default-Deny:
-- ein Werkzeug ist nur nutzbar, wenn hier eine Zeile (Werkzeug, Rolle) steht.
SET search_path TO werkbank;

ALTER TABLE werkbank_people DROP CONSTRAINT IF EXISTS werkbank_people_role_check;
ALTER TABLE werkbank_people ADD CONSTRAINT werkbank_people_role_check CHECK (role IN ('admin','uhd','lead'));

CREATE TABLE tool_grants (
  tool        TEXT NOT NULL CHECK (tool ~ '^[a-z0-9-]{2,40}$'),
  role        TEXT NOT NULL CHECK (role IN ('uhd','lead')),
  granted_by  TEXT NOT NULL CHECK (char_length(granted_by) BETWEEN 1 AND 120),
  granted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tool, role)
);
GRANT SELECT, INSERT, DELETE ON tool_grants TO werkbank_app;
