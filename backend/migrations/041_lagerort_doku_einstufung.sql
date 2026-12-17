-- 1) Doku: Einstufung als Freitext statt fester Auswahl (offen/intern/vertraulich bleiben gültig).
-- 2) Lager: Lagerort genauer erfassen (Lagerort, Raum, Regal, Fach) für Artikel und Geräte.
--    Inventarnummer, Kaufdatum und Garantie werden in der Oberfläche nicht mehr geführt; die Spalten
--    bleiben mit ihren bisherigen Werten erhalten (Nachvollziehbarkeit, Kopplung zum Portal), werden aber
--    nicht mehr geschrieben.
SET search_path TO werkbank;

ALTER TABLE docs DROP CONSTRAINT IF EXISTS docs_classification_check;
ALTER TABLE docs ADD CONSTRAINT docs_classification_check CHECK (char_length(classification) BETWEEN 1 AND 60);

ALTER TABLE stock_articles
  ADD COLUMN IF NOT EXISTS room  TEXT NOT NULL DEFAULT '' CHECK (char_length(room)  <= 60),
  ADD COLUMN IF NOT EXISTS shelf TEXT NOT NULL DEFAULT '' CHECK (char_length(shelf) <= 60),
  ADD COLUMN IF NOT EXISTS bin   TEXT NOT NULL DEFAULT '' CHECK (char_length(bin)   <= 60);
ALTER TABLE stock_devices
  ADD COLUMN IF NOT EXISTS room  TEXT NOT NULL DEFAULT '' CHECK (char_length(room)  <= 60),
  ADD COLUMN IF NOT EXISTS shelf TEXT NOT NULL DEFAULT '' CHECK (char_length(shelf) <= 60),
  ADD COLUMN IF NOT EXISTS bin   TEXT NOT NULL DEFAULT '' CHECK (char_length(bin)   <= 60);
