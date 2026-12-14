-- Onboarding: Abläufe je Rolle (Admin, UHD, Abteilungsleitung) mit Schritten zum Abhaken.
-- Vorlagen je Rolle (von Admins änderbar); ein Onboarding kopiert die Schritte beim Anlegen (spätere Vorlagenänderungen wirken nicht zurück).
SET search_path TO werkbank;

CREATE TABLE onboarding_templates (
  role        TEXT PRIMARY KEY CHECK (role IN ('admin','uhd','lead')),
  steps       JSONB NOT NULL CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) <= 80),
  updated_by  TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE onboardings (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  person_name  TEXT NOT NULL CHECK (char_length(person_name) BETWEEN 1 AND 120),
  -- Anmeldename des Kontos (optional): die Person sieht dann ihr Onboarding auf der Startseite und hakt eigene Schritte ab
  username     TEXT NOT NULL DEFAULT '' CHECK (char_length(username) <= 120),
  role         TEXT NOT NULL CHECK (role IN ('admin','uhd','lead')),
  start_date   DATE NOT NULL,
  mentor       TEXT NOT NULL DEFAULT '' CHECK (char_length(mentor) <= 120),
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','cancelled')),
  created_by   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at    TIMESTAMPTZ,
  CONSTRAINT onboardings_closed_chk CHECK ((status = 'active') = (closed_at IS NULL))
);
CREATE INDEX onboardings_status_idx ON onboardings (status, start_date);
CREATE INDEX onboardings_user_idx ON onboardings (lower(username)) WHERE username <> '';

CREATE TABLE onboarding_steps (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  onboarding_id  UUID NOT NULL REFERENCES onboardings(id) ON DELETE CASCADE,
  position       INTEGER NOT NULL,
  phase          TEXT NOT NULL CHECK (phase IN ('before','day1','week1','month1')),
  title          TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  description    TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 600),
  owner          TEXT NOT NULL CHECK (owner IN ('it','person','mentor','lead')),
  link           TEXT NOT NULL DEFAULT '' CHECK (char_length(link) <= 120),
  done_at        TIMESTAMPTZ,
  done_by        TEXT NOT NULL DEFAULT '' CHECK (char_length(done_by) <= 160),
  CONSTRAINT onboarding_steps_done_chk CHECK ((done_at IS NULL) = (done_by = ''))
);
CREATE INDEX onboarding_steps_idx ON onboarding_steps (onboarding_id, position);

REVOKE ALL ON onboarding_templates, onboardings, onboarding_steps FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON onboarding_templates, onboardings, onboarding_steps TO werkbank_app;
