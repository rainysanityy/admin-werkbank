-- Startseite, persönliche Links, Benachrichtigungen (Glocke), öffentliche Statusseite
SET search_path TO werkbank;

-- Persönliche Links je Konto (nur die eigene Person sieht sie)
CREATE TABLE user_links (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_sub   TEXT NOT NULL CHECK (char_length(owner_sub) BETWEEN 1 AND 100),
  title       TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  url         TEXT NOT NULL CHECK (char_length(url) BETWEEN 8 AND 1000 AND url ~ '^https?://'),
  group_name  TEXT NOT NULL DEFAULT '' CHECK (char_length(group_name) <= 60),
  note        TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX user_links_owner_idx ON user_links (owner_sub, group_name, sort_order);

-- Benachrichtigungen: Zielgruppe 'admin', 'stock' (Admin + UHD) oder 'user:<Anmeldename>'
CREATE TABLE notifications (
  id          BIGSERIAL PRIMARY KEY,
  audience    TEXT NOT NULL CHECK (audience IN ('admin','stock') OR audience ~ '^user:.{1,120}$'),
  kind        TEXT NOT NULL CHECK (kind ~ '^[a-z_.]{2,40}$'),
  severity    TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','success','warning','error')),
  title       TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  body        TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 500),
  link        TEXT NOT NULL DEFAULT '' CHECK (link = '' OR link ~ '^/[A-Za-z0-9/_?=&#.-]*$'),
  dedupe_key  TEXT CHECK (dedupe_key IS NULL OR char_length(dedupe_key) <= 200),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX notifications_dedupe_uniq ON notifications (dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX notifications_time_idx ON notifications (created_at DESC);

CREATE TABLE notification_reads (
  notification_id BIGINT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_sub        TEXT NOT NULL,
  read_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_sub)
);

-- Öffentliche Statusseite: nur Monitore mit öffentlichem Namen erscheinen dort (ohne Ziel, ohne Meldungstext)
ALTER TABLE monitors ADD COLUMN public_name TEXT CHECK (public_name IS NULL OR char_length(public_name) BETWEEN 1 AND 80);
ALTER TABLE monitors ADD COLUMN public_group TEXT NOT NULL DEFAULT '' CHECK (char_length(public_group) <= 60);

REVOKE ALL ON user_links, notifications, notification_reads FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_links, notification_reads TO werkbank_app;
GRANT SELECT, INSERT, DELETE ON notifications TO werkbank_app;
GRANT USAGE ON SEQUENCE notifications_id_seq TO werkbank_app;
