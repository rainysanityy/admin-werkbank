#!/usr/bin/env bash
# Patroni post_bootstrap (läuft einmalig als postgres auf dem ersten Leader):
# Rollen und Datenbanken der Werkbank (wie db/init/01-roles.sh im Einzelbetrieb) und für OpenBao.
# Aufruf durch Patroni: db-einrichten.sh <Verbindungs-URL des Superusers>
set -euo pipefail
CONN="$1"
G=/etc/werkbank-ha/geheim
pw() { local v; v="$(cat "${G}/$1")"; [[ "$v" =~ ^[A-Za-z0-9+/=_-]{24,}$ ]] || { echo "db-einrichten: ${1} ungültig" >&2; exit 1; }; printf '%s' "$v"; }
MIG="$(pw db-migrator)"
APP="$(pw db-app)"
BAO="$(pw db-openbao)"
# PostgreSQL-Programme der vom Installer gewählten Version (cluster.env: PGBIN)
PGBIN="$(sed -n 's/^PGBIN=//p' /etc/werkbank-ha/cluster.env 2>/dev/null | tail -n1)"
"${PGBIN:-/usr/bin}/psql" "$CONN" -v ON_ERROR_STOP=1 -q -v mig="$MIG" -v app="$APP" -v bao="$BAO" <<'SQL'
SELECT format('CREATE ROLE werkbank_migrator LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE', :'mig')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'werkbank_migrator')\gexec
SELECT format('CREATE ROLE werkbank_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE', :'app')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'werkbank_app')\gexec
SELECT format('CREATE ROLE openbao LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION', :'bao')
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'openbao')\gexec
SELECT 'CREATE DATABASE werkbank ENCODING UTF8 TEMPLATE template0'
  WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'werkbank')\gexec
SELECT 'CREATE DATABASE openbao OWNER openbao ENCODING UTF8 TEMPLATE template0'
  WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'openbao')\gexec
REVOKE ALL ON DATABASE werkbank FROM PUBLIC;
REVOKE ALL ON DATABASE openbao FROM PUBLIC;
GRANT CONNECT ON DATABASE werkbank TO werkbank_migrator, werkbank_app;
GRANT CONNECT ON DATABASE openbao TO openbao;
ALTER ROLE werkbank_migrator SET search_path = werkbank;
ALTER ROLE werkbank_app      SET search_path = werkbank;
ALTER ROLE werkbank_app      SET statement_timeout = '15s';
ALTER ROLE werkbank_app      SET idle_in_transaction_session_timeout = '30s';
\c werkbank
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA IF NOT EXISTS werkbank AUTHORIZATION werkbank_migrator;
GRANT USAGE ON SCHEMA werkbank TO werkbank_app;
\c openbao
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO openbao;
SQL
echo "db-einrichten: Rollen und Datenbanken werkbank, openbao angelegt"
