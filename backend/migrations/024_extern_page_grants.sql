-- Rolle „Extern“: Seiten (Aufgaben, Uptime, Server & IPs, Lager, Dokumentation) wie bei UHD und
-- Abteilungsleitern einzeln freigeben – lesen oder bearbeiten. Standard bleibt: nichts freigegeben.
SET search_path TO werkbank;
ALTER TABLE page_grants DROP CONSTRAINT IF EXISTS page_grants_role_check;
ALTER TABLE page_grants ADD CONSTRAINT page_grants_role_check CHECK (role IN ('uhd','lead','extern'));
