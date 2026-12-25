-- Dokumentation und Abteilungs-Links gehören zu einer Dienststelle. Vorhandenes kommt zur Haupt-Dienststelle.
SET search_path TO werkbank;

ALTER TABLE doc_folders ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE docs        ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
ALTER TABLE team_links  ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;
-- Kategorien persönlicher Links gehören zum Konto, nicht zu einer Dienststelle
ALTER TABLE link_categories ADD COLUMN site_id UUID REFERENCES sites(id) ON DELETE RESTRICT;

UPDATE doc_folders SET site_id = main_site();
UPDATE docs SET site_id = main_site();
UPDATE team_links SET site_id = main_site();
UPDATE link_categories SET site_id = main_site() WHERE owner_sub IS NULL;

ALTER TABLE doc_folders ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE docs        ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE team_links  ALTER COLUMN site_id SET NOT NULL, ALTER COLUMN site_id SET DEFAULT werkbank.main_site();
ALTER TABLE link_categories ADD CONSTRAINT link_categories_site_check CHECK ((owner_sub IS NULL) = (site_id IS NOT NULL));

-- Ein Dokument und ein Unterordner gehören immer zur Dienststelle ihres Ordners
ALTER TABLE doc_folders ADD CONSTRAINT doc_folders_id_site_uq UNIQUE (id, site_id);
ALTER TABLE doc_folders ADD CONSTRAINT doc_folders_parent_site_fk FOREIGN KEY (parent_id, site_id) REFERENCES doc_folders (id, site_id);
ALTER TABLE docs        ADD CONSTRAINT docs_folder_site_fk FOREIGN KEY (folder_id, site_id) REFERENCES doc_folders (id, site_id);

CREATE INDEX docs_site_idx ON docs (site_id);
CREATE INDEX team_links_site_idx ON team_links (site_id);

-- Gleiche Ordner- und Kategorienamen sind an verschiedenen Dienststellen erlaubt
DROP INDEX doc_folders_name_uniq;
CREATE UNIQUE INDEX doc_folders_name_uniq ON doc_folders (site_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
DROP INDEX link_categories_name_uq;
CREATE UNIQUE INDEX link_categories_name_uq ON link_categories (coalesce(owner_sub, ''), coalesce(site_id::text, ''), coalesce(parent_id::text, ''), lower(name));
