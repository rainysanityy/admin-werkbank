-- Öffentliche Statusseite: Texte und Darstellung (eine Zeile), Reihenfolge der Dienste
SET search_path TO werkbank;

CREATE TABLE status_page (
  id            INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  title         TEXT NOT NULL DEFAULT '' CHECK (char_length(title) <= 80),
  intro         TEXT NOT NULL DEFAULT '' CHECK (char_length(intro) <= 500),
  notice        TEXT NOT NULL DEFAULT '' CHECK (char_length(notice) <= 300),
  notice_level  TEXT NOT NULL DEFAULT 'info' CHECK (notice_level IN ('info','maintenance','warning','error')),
  contact       TEXT NOT NULL DEFAULT '' CHECK (char_length(contact) <= 200),
  show_bars     BOOLEAN NOT NULL DEFAULT true,
  show_percent  BOOLEAN NOT NULL DEFAULT true,
  updated_by    TEXT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO status_page (id) VALUES (1);

ALTER TABLE monitors ADD COLUMN public_order INTEGER NOT NULL DEFAULT 0 CHECK (public_order BETWEEN 0 AND 100000);

REVOKE ALL ON status_page FROM PUBLIC;
GRANT SELECT, UPDATE ON status_page TO werkbank_app;
