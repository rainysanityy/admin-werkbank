-- RDP-Zugänge gehören wie SSH-Schlüssel einer Person: jede sieht und nutzt nur ihre eigenen.
-- Besitz für schon gesperrte RDP-Kennwörter (029) über die anlegende Person (created_by) zuordnen,
-- wie 028: jüngste Anmeldung je Anmeldename, ohne Groß-/Kleinschreibung. Ohne Treffer bleibt der Eintrag
-- ohne Besitz (für alle Admins sichtbar, für niemanden nutzbar) und die anlegende Person übernimmt ihn
-- bei der nächsten Anmeldung selbst (backend/src/sshOwner.ts, claimLegacyRdpCredentials).
SET search_path TO werkbank;
UPDATE vault_items v SET owner_sub = p.sub, owner_name = p.name
  FROM (SELECT DISTINCT ON (lower(username)) sub, name, lower(username) AS uname
          FROM werkbank_people ORDER BY lower(username), last_seen_at DESC) p
 WHERE v.kind = 'password' AND v.rdp_only AND v.owner_sub IS NULL AND lower(v.created_by) = p.uname;
