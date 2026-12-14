-- Rolle „Extern“ (Dienstleister, Partner): nur einzeln freigegebene Werkzeuge (tool_grants), keine Seiten-Freigaben.
SET search_path TO werkbank;
ALTER TABLE tool_grants DROP CONSTRAINT IF EXISTS tool_grants_role_check;
ALTER TABLE tool_grants ADD CONSTRAINT tool_grants_role_check CHECK (role IN ('uhd','lead','extern'));
ALTER TABLE werkbank_people DROP CONSTRAINT IF EXISTS werkbank_people_role_check;
ALTER TABLE werkbank_people ADD CONSTRAINT werkbank_people_role_check CHECK (role IN ('admin','uhd','lead','extern'));
