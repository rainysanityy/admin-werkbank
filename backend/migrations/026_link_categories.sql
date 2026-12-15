-- Links: echte Kategorien mit Unterkategorien (z. B. „Abteilung“ → „Admins“, „UHD“) und frei wählbarer Farbe.
-- owner_sub NULL = Kategorie der Abteilungs-Links, sonst persönliche Kategorie dieses Kontos.
-- Höchstens zwei Ebenen (Kategorie → Unterkategorie); das prüft die API.
SET search_path TO werkbank;

CREATE TABLE link_categories (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_sub   TEXT CHECK (owner_sub IS NULL OR char_length(owner_sub) BETWEEN 1 AND 100),
  parent_id   UUID REFERENCES link_categories(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- '' = automatisch (aus dem Namen bzw. von der übergeordneten Kategorie), Farbton des Designs oder #rrggbb
  color       TEXT NOT NULL DEFAULT '' CHECK (color ~ '^(|primary|secondary|tertiary|success|warning|error|#[0-9a-f]{6})$'),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX link_categories_name_uq ON link_categories (coalesce(owner_sub, ''), coalesce(parent_id::text, ''), lower(name));
CREATE INDEX link_categories_owner_idx ON link_categories (owner_sub, parent_id, sort_order);

ALTER TABLE user_links ADD COLUMN category_id UUID REFERENCES link_categories(id) ON DELETE SET NULL;
ALTER TABLE team_links ADD COLUMN category_id UUID REFERENCES link_categories(id) ON DELETE SET NULL;
CREATE INDEX user_links_category_idx ON user_links (category_id);
CREATE INDEX team_links_category_idx ON team_links (category_id);

-- Bisherige Freitext-Gruppen werden zu Kategorien (Farbe „automatisch“ = wie bisher), Links bleiben drin.
INSERT INTO link_categories (owner_sub, name, sort_order)
  SELECT owner_sub, g, row_number() OVER (PARTITION BY owner_sub ORDER BY lower(g))
    FROM (SELECT DISTINCT ON (owner_sub, lower(group_name)) owner_sub, group_name AS g FROM user_links WHERE group_name <> '' ORDER BY owner_sub, lower(group_name)) x;
INSERT INTO link_categories (owner_sub, name, sort_order)
  SELECT NULL, g, row_number() OVER (ORDER BY lower(g))
    FROM (SELECT DISTINCT ON (lower(group_name)) group_name AS g FROM team_links WHERE group_name <> '' ORDER BY lower(group_name)) x;
UPDATE user_links l SET category_id = c.id FROM link_categories c
 WHERE c.owner_sub = l.owner_sub AND c.parent_id IS NULL AND lower(c.name) = lower(l.group_name) AND l.group_name <> '';
UPDATE team_links l SET category_id = c.id FROM link_categories c
 WHERE c.owner_sub IS NULL AND c.parent_id IS NULL AND lower(c.name) = lower(l.group_name) AND l.group_name <> '';

REVOKE ALL ON link_categories FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON link_categories TO werkbank_app;
