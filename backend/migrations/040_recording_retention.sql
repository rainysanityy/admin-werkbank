-- Aufbewahrung der SSH-/RDP-Aufzeichnungen in der Oberfläche einstellbar (überschreibt .env),
-- dazu eine Speichergrenze: darüber werden die ältesten beendeten Sitzungen zuerst gelöscht.
CREATE TABLE IF NOT EXISTS recording_retention (
  id          BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  ssh_days    INTEGER CHECK (ssh_days BETWEEN 1 AND 3650),
  rdp_days    INTEGER CHECK (rdp_days BETWEEN 1 AND 3650),
  max_mb      INTEGER CHECK (max_mb BETWEEN 0 AND 10000000),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT NOT NULL DEFAULT ''
);
GRANT SELECT, INSERT, UPDATE ON recording_retention TO werkbank_app;
