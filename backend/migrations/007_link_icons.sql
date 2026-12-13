-- Meine Links: Symbol je Link (Name aus dem Symbolsatz der Oberfläche, leer = Anfangsbuchstabe)
SET search_path TO werkbank;
ALTER TABLE user_links ADD COLUMN icon TEXT NOT NULL DEFAULT '' CHECK (icon ~ '^[a-z0-9_]{0,40}$');
