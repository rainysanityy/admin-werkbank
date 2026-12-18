-- Sicherheit (Härtung aller Server, Patch-Stand-Übersicht, Anmeldungen, Zugriffsprüfung, Sitzungen) wieder fest nur für Admins.
-- Freigaben aus Migration 035 für „sicherheit“ werden entfernt; Zertifikats-Ablauf und Onboarding bleiben freigebbar.
-- Der Patch-Stand eines Servers bleibt im Server-Steckbrief für Rollen mit „Server & IPs“ sichtbar (wie vor 035).
SET search_path TO werkbank;

DELETE FROM page_grants WHERE page = 'sicherheit';
ALTER TABLE page_grants DROP CONSTRAINT IF EXISTS page_grants_page_check;
ALTER TABLE page_grants ADD CONSTRAINT page_grants_page_check
  CHECK (page IN ('aufgaben','uptime','server','lager','doku','zertifikate','onboarding'));
