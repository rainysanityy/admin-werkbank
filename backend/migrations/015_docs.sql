-- Dokumentation: Ordner, Dokumente (in der Werkbank geschrieben = Markdown, oder abgelegte Dateien), Versionen.
-- Versionen sind unveränderlich (nur INSERT/SELECT für die App); Löschen eines Dokuments nur durch Admins.
SET search_path TO werkbank;

ALTER TABLE page_grants DROP CONSTRAINT IF EXISTS page_grants_page_check;
ALTER TABLE page_grants ADD CONSTRAINT page_grants_page_check CHECK (page IN ('aufgaben','uptime','server','lager','doku'));

CREATE TABLE doc_folders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id   UUID REFERENCES doc_folders(id) ON DELETE RESTRICT,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (parent_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX doc_folders_name_uniq ON doc_folders (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
GRANT SELECT, INSERT, UPDATE, DELETE ON doc_folders TO werkbank_app;

CREATE TABLE docs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  folder_id       UUID REFERENCES doc_folders(id) ON DELETE RESTRICT,
  kind            TEXT NOT NULL CHECK (kind IN ('page','file')),
  title           TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  -- Einstufung nach Schutzbedarf; „streng vertraulich“ gehört nicht in die Werkbank (siehe Infosicherheitskonzept)
  classification  TEXT NOT NULL DEFAULT 'intern' CHECK (classification IN ('offen','intern','vertraulich')),
  status          TEXT NOT NULL DEFAULT 'entwurf' CHECK (status IN ('entwurf','freigegeben','veraltet')),
  tags            TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 20),
  owner           TEXT NOT NULL DEFAULT '' CHECK (char_length(owner) <= 120),
  review_due      DATE,
  version         INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  approved_by     TEXT,
  approved_at     TIMESTAMPTZ,
  created_by      TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by      TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX docs_folder_idx ON docs(folder_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON docs TO werkbank_app;

CREATE TABLE doc_versions (
  doc_id      UUID NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL CHECK (version >= 1),
  -- Seite: Markdown-Text; Datei: Inhalt + Metadaten
  content     TEXT CHECK (content IS NULL OR octet_length(content) <= 1048576),
  file_name   TEXT CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  file_mime   TEXT,
  file_size   INTEGER CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 26214400),
  file_sha256 TEXT CHECK (file_sha256 IS NULL OR file_sha256 ~ '^[0-9a-f]{64}$'),
  file_data   BYTEA,
  comment     TEXT NOT NULL DEFAULT '' CHECK (char_length(comment) <= 300),
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (doc_id, version),
  CHECK ((content IS NOT NULL AND file_data IS NULL) OR (content IS NULL AND file_data IS NOT NULL AND file_name IS NOT NULL))
);
-- Versionen unveränderlich: kein UPDATE; DELETE nur über das Löschen des Dokuments (Cascade, nur Admin)
GRANT SELECT, INSERT, DELETE ON doc_versions TO werkbank_app;
