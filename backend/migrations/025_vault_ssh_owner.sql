-- SSH-Schlüssel im Vault gehören der Person, die sie hochgeladen hat: nur sie darf sie nutzen (Web-SSH).
-- Bestehende Schlüssel: Besitz über den Anmeldenamen der anlegenden Person (werkbank_people) zuordnen.
-- Nicht zuordenbare Schlüssel bleiben ohne Besitz und sind damit für niemanden nutzbar (neu hochladen).
SET search_path TO werkbank;
ALTER TABLE vault_items ADD COLUMN owner_sub TEXT CHECK (owner_sub IS NULL OR char_length(owner_sub) BETWEEN 1 AND 100);
ALTER TABLE vault_items ADD COLUMN owner_name TEXT CHECK (owner_name IS NULL OR char_length(owner_name) <= 160);
UPDATE vault_items v SET owner_sub = p.sub, owner_name = p.name
  FROM werkbank_people p WHERE v.kind = 'ssh' AND p.username = v.created_by;
CREATE INDEX vault_items_owner_idx ON vault_items(owner_sub) WHERE owner_sub IS NOT NULL;
