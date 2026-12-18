-- Werkzeuge aufgeräumt: Subnetz-Rechner, chmod-Rechner, Cron-Erklärer und Kennwort-Generator entfallen,
-- ihre Freigaben werden entfernt. „Kennwort erzeugen“ beim Anlegen eines Vault-Eintrags bleibt.
SET search_path TO werkbank;

DELETE FROM tool_grants WHERE tool IN ('subnetz', 'chmod', 'cron', 'kennwort');
