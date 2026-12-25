-- Infrastruktur (Oberflächen am vCenter-Bastion) je Rolle freigeben.
-- bastion_role_grants:  Vorgabe unter Einstellungen → Rollen. Admins fehlen bewusst: Sie bekommen Oberflächen nur einzeln
--                       über eine andere Admin-Person, sonst könnte sich jemand über die Rolle selbst freischalten.
-- bastion_role_members: Mitgliedschaften in <BASTION_GROUP>/<app>, die die Werkbank wegen einer Rolle angelegt hat.
--                       Nur diese entfernt sie wieder; einzeln vergebene Rechte bleiben unberührt.
CREATE TABLE bastion_role_grants (
  app        TEXT NOT NULL CHECK (app ~ '^[a-z0-9-]{1,40}$'),
  role       TEXT NOT NULL CHECK (role IN ('uhd','lead','extern')),
  granted_by TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (app, role)
);
CREATE TABLE bastion_role_members (
  sub        TEXT NOT NULL,
  app        TEXT NOT NULL CHECK (app ~ '^[a-z0-9-]{1,40}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (sub, app)
);

REVOKE ALL ON bastion_role_grants, bastion_role_members FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON bastion_role_grants, bastion_role_members TO werkbank_app;
