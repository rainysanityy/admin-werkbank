-- Lager je Dienststelle: Artikel (mit ihren Geräten), Buchungen und Transponder gehören zu einer Dienststelle.
-- Sehen und buchen dürfen nur dessen Leute: Admins über site_admins, alle anderen Rollen über site_members.
SET search_path TO werkbank;

-- Die Haupt-Dienststelle: ihre Leute dürfen das Lager und das Protokoll der anderen ansehen, umgekehrt nicht. Vault-Inhalte bleiben getrennt.
ALTER TABLE sites ADD COLUMN is_main BOOLEAN NOT NULL DEFAULT false;
UPDATE sites SET is_main = true WHERE id = (SELECT id FROM sites ORDER BY sort_order, created_at, id LIMIT 1);
CREATE UNIQUE INDEX sites_main_uniq ON sites (is_main) WHERE is_main;

-- Personen ohne Admin-Rolle (User-Help-Desk, Leitung, Externe) je Dienststelle. Alle bisherigen kommen zu allen Dienststellen, damit sich zuerst nichts ändert.
CREATE TABLE site_members (
  site_id     UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  sub         TEXT NOT NULL CHECK (char_length(sub) BETWEEN 1 AND 100),
  added_by    TEXT NOT NULL,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, sub)
);
CREATE INDEX site_members_sub_idx ON site_members (sub);
INSERT INTO site_members (site_id, sub, added_by)
SELECT s.id, p.sub, 'system' FROM sites s CROSS JOIN werkbank_people p WHERE p.role <> 'admin';
REVOKE ALL ON site_members FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON site_members TO werkbank_app;

ALTER TABLE stock_articles     ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE stock_movements    ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE transponders       ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE transponder_events ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;

-- Bisheriger Bestand gehört der ersten Dienststelle der Liste (Hauptstandort)
DO $$
DECLARE main UUID := (SELECT id FROM sites WHERE is_main);
BEGIN
  UPDATE stock_articles SET site_id = main;
  UPDATE stock_movements SET site_id = main;
  UPDATE transponders SET site_id = main;
  UPDATE transponder_events SET site_id = main;
  -- Glocke: Lager-Hinweise gehen an die Leute der Dienststelle („stock:<id>“). „main:<id>“ = Admins der Haupt-Dienststelle,
  -- die nicht ohnehin zu <id> gehören
  ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_audience_check;
  UPDATE notifications SET audience = 'stock:' || main WHERE audience = 'stock';
END $$;
ALTER TABLE notifications ADD CONSTRAINT notifications_audience_check
  CHECK (audience = 'admin' OR audience ~ '^user:.{1,120}$' OR audience ~ '^(site|main|stock):[0-9a-f-]{36}$');

ALTER TABLE stock_articles     ALTER COLUMN site_id SET NOT NULL;
ALTER TABLE stock_movements    ALTER COLUMN site_id SET NOT NULL;
ALTER TABLE transponders       ALTER COLUMN site_id SET NOT NULL;
ALTER TABLE transponder_events ALTER COLUMN site_id SET NOT NULL;

-- Artikelnamen und Transpondernummern sind je Dienststelle eindeutig
DROP INDEX stock_articles_name_uniq;
CREATE UNIQUE INDEX stock_articles_name_uniq ON stock_articles (site_id, category, lower(manufacturer), lower(name));
DROP INDEX transponders_number_uniq;
CREATE UNIQUE INDEX transponders_number_uniq ON transponders (site_id, lower(number));
CREATE INDEX stock_movements_site_idx ON stock_movements (site_id, created_at DESC);
