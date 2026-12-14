-- Konten löschen (Einstellungen → Nutzer): Person aus der Auswahlliste der Aufgaben entfernen
SET search_path TO werkbank;
GRANT DELETE ON werkbank_people TO werkbank_app;
