-- Keine Datei-Uploads mehr (Schutz vor Schadsoftware): der Datei-Konverter entfällt, seine Freigaben werden entfernt.
-- Bereits abgelegte Dokumentdateien und .p12-Einträge im Vault bleiben lesbar und herunterladbar; neue kommen nicht hinzu.
SET search_path TO werkbank;

DELETE FROM tool_grants WHERE tool = 'konverter';
