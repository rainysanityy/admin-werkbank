-- Nachbesserung zu 025: SSH-Schlüssel ohne (gültigen) Besitz der hochladenden Person zuordnen.
-- 025 nahm bei mehreren Keycloak-IDs zum selben Anmeldenamen (z. B. Realm neu eingerichtet) eine beliebige,
-- verglich den Anmeldenamen mit Groß-/Kleinschreibung und ließ Schlüssel ohne Treffer leer.
-- Jetzt: jüngste Anmeldung zum Anmeldenamen gewinnt. Fehlt die Person noch, übernimmt sie den Schlüssel
-- bei der nächsten Anmeldung selbst (backend/src/sshOwner.ts).
SET search_path TO werkbank;
UPDATE vault_items v SET owner_sub = p.sub, owner_name = p.name
  FROM (SELECT DISTINCT ON (lower(username)) sub, name, lower(username) AS uname
          FROM werkbank_people ORDER BY lower(username), last_seen_at DESC) p
 WHERE v.kind = 'ssh' AND lower(v.created_by) = p.uname AND v.owner_sub IS DISTINCT FROM p.sub
   AND (v.owner_sub IS NULL OR EXISTS (SELECT 1 FROM werkbank_people o WHERE o.sub = v.owner_sub AND lower(o.username) = p.uname)
        OR NOT EXISTS (SELECT 1 FROM werkbank_people o WHERE o.sub = v.owner_sub));
