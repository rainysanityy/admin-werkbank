-- Glocke: Meldungen je Konto entfernen. Die Meldung selbst bleibt für andere Empfänger erhalten,
-- für das Konto wird sie nur ausgeblendet (gilt zugleich als gelesen).
SET search_path TO werkbank;

ALTER TABLE notification_reads ADD COLUMN IF NOT EXISTS dismissed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS notification_reads_user_idx ON notification_reads (user_sub);
