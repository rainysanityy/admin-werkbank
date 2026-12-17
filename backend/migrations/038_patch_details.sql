-- Patch-Stand ausführlicher (Agent ab 1.3): Angaben je Server neben der Paketliste
-- (automatische Updates, Gründe für den Neustart, neu zu startende Dienste, installierte Kernel, Paketquellen, Update-Verlauf).
-- Je Paket kommen optional Quelle, Hinweis-ID (Advisory), Schweregrad, CVEs und Titel hinzu (in packages, JSONB).
ALTER TABLE patch_reports ADD COLUMN details JSONB NOT NULL DEFAULT '{}'::jsonb;
