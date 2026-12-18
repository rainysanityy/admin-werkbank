-- Rollenverwaltung: Sicherheit, Zertifikats-Ablauf und Onboarding intern sind jetzt unter Einstellungen → Rollen freigebbar.
-- Es wird nichts freigegeben: ohne Eintrag in page_grants bleibt es wie bisher nur für Admins (Default-Deny).
-- SSH und Remote Desktop bleiben fest bei Admins (Schlüssel bzw. Zugangsdaten liegen im Vault).
SET search_path TO werkbank;

ALTER TABLE page_grants DROP CONSTRAINT IF EXISTS page_grants_page_check;
ALTER TABLE page_grants ADD CONSTRAINT page_grants_page_check
  CHECK (page IN ('aufgaben','uptime','server','lager','doku','sicherheit','zertifikate','onboarding'));
-- Zertifikats-Ablauf hat keine schreibenden Funktionen
ALTER TABLE page_grants ADD CONSTRAINT page_grants_readonly_check CHECK (page <> 'zertifikate' OR level = 'read');
