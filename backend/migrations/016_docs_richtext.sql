-- Dokumentation: formatierter Text (Editor wie Word, geprüftes JSON) neben Markdown; Suchtext; größere Seiten wegen eingebetteter Bilder.
SET search_path TO werkbank;

ALTER TABLE doc_versions ADD COLUMN format TEXT NOT NULL DEFAULT 'markdown' CHECK (format IN ('markdown','richtext'));
ALTER TABLE doc_versions ADD COLUMN content_text TEXT CHECK (content_text IS NULL OR octet_length(content_text) <= 2097152);
ALTER TABLE doc_versions DROP CONSTRAINT IF EXISTS doc_versions_content_check;
ALTER TABLE doc_versions ADD CONSTRAINT doc_versions_content_check CHECK (content IS NULL OR octet_length(content) <= 10485760);
