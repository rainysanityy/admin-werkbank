-- Mitgelieferte Dokumentation: Benutzerhandbuch, Installationsanleitung und die Konzepte (ISK, DSK, Betrieb,
-- Krypto, Rollen) aus docs/src des Repositorys. Das Backend spielt sie beim Start in den Ordner
-- „Werkbank-Dokumentation“ ein und legt bei jeder geänderten Fassung eine neue Version an.
-- system_key kennzeichnet diese Dokumente/Ordner (NULL = von Menschen angelegt), system_sha den eingespielten Stand.
SET search_path TO werkbank;

ALTER TABLE doc_folders ADD COLUMN IF NOT EXISTS system_key TEXT CHECK (system_key IS NULL OR system_key ~ '^[a-z0-9-]{1,60}$');
CREATE UNIQUE INDEX IF NOT EXISTS doc_folders_system_key_uniq ON doc_folders (system_key) WHERE system_key IS NOT NULL;

ALTER TABLE docs ADD COLUMN IF NOT EXISTS system_key TEXT CHECK (system_key IS NULL OR system_key ~ '^[A-Za-z0-9-]{1,80}$');
ALTER TABLE docs ADD COLUMN IF NOT EXISTS system_sha TEXT CHECK (system_sha IS NULL OR system_sha ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX IF NOT EXISTS docs_system_key_uniq ON docs (system_key) WHERE system_key IS NOT NULL;
