-- Dokumentation: Ordner auf bestimmte Werkbank-Gruppen beschränken (UHD, Abteilungsleitung, Extern).
-- access_roles NULL = für alle mit Zugriff auf die Seite „Dokumentation“, leeres Array = nur Admins.
-- Die Beschränkung gilt für Unterordner und Dokumente darin mit; mehrere beschränkte Ebenen schneiden sich.
-- Admins sehen immer alles.
SET search_path TO werkbank;

ALTER TABLE doc_folders ADD COLUMN access_roles TEXT[]
  CHECK (access_roles IS NULL OR access_roles <@ ARRAY['uhd','lead','extern']::text[]);

/** Gruppen (außer Admin), die einen Ordner sehen dürfen – über alle übergeordneten Ordner */
CREATE OR REPLACE FUNCTION doc_folder_roles(fid UUID) RETURNS TEXT[]
LANGUAGE sql STABLE SET search_path = werkbank AS $$
  WITH RECURSIVE up AS (
    SELECT id, parent_id, access_roles, 1 AS depth FROM doc_folders WHERE id = fid
    UNION ALL SELECT f.id, f.parent_id, f.access_roles, up.depth + 1 FROM doc_folders f JOIN up ON f.id = up.parent_id WHERE up.depth < 50
  )
  SELECT coalesce(array_agg(x ORDER BY x), '{}') FROM unnest(ARRAY['extern','lead','uhd']) x
   WHERE NOT EXISTS (SELECT 1 FROM up WHERE up.access_roles IS NOT NULL AND NOT x = ANY(up.access_roles))
$$;
GRANT EXECUTE ON FUNCTION doc_folder_roles(UUID) TO werkbank_app;

CREATE OR REPLACE FUNCTION doc_folder_visible(fid UUID, r TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path = werkbank AS $$
  SELECT r = 'admin' OR fid IS NULL OR r = ANY(doc_folder_roles(fid))
$$;
GRANT EXECUTE ON FUNCTION doc_folder_visible(UUID, TEXT) TO werkbank_app;
