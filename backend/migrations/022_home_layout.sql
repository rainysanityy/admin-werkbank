-- Startseite je Konto anpassbar: Reihenfolge, Breite und Sichtbarkeit der Karten.
SET search_path TO werkbank;

CREATE TABLE IF NOT EXISTS user_home_layout (
  user_sub    TEXT PRIMARY KEY CHECK (char_length(user_sub) BETWEEN 1 AND 200),
  layout      JSONB NOT NULL CHECK (jsonb_typeof(layout) = 'array' AND octet_length(layout::text) <= 8192),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON user_home_layout FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_home_layout TO werkbank_app;
