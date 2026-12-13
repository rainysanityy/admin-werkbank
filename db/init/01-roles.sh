#!/bin/sh
# -----------------------------------------------------------------------------
# Wird vom postgres-Entrypoint NUR bei leerem Datenverzeichnis ausgeführt.
# Getrennte Rollen (Least Privilege):
#   werkbank_migrator : Schema-Owner, führt Migrationen aus (DDL)
#   werkbank_app      : Laufzeitrolle der API (nur DML, Audit-Log append-only)
# Passwörter stammen aus Docker-Secrets, nicht aus Umgebungsvariablen.
# -----------------------------------------------------------------------------
set -eu

MIGRATOR_PW="$(cat /run/secrets/werkbank_migrator_db_password)"
APP_PW="$(cat /run/secrets/werkbank_app_db_password)"

psql -v ON_ERROR_STOP=1 \
     -v migrator_pw="$MIGRATOR_PW" \
     -v app_pw="$APP_PW" \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'EOSQL'
CREATE ROLE werkbank_migrator LOGIN PASSWORD :'migrator_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE werkbank_app      LOGIN PASSWORD :'app_pw'      NOSUPERUSER NOCREATEDB NOCREATEROLE;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;

CREATE SCHEMA IF NOT EXISTS werkbank AUTHORIZATION werkbank_migrator;
GRANT CONNECT ON DATABASE :"DBNAME" TO werkbank_migrator, werkbank_app;
GRANT USAGE ON SCHEMA werkbank TO werkbank_app;

ALTER ROLE werkbank_migrator SET search_path = werkbank;
ALTER ROLE werkbank_app      SET search_path = werkbank;
ALTER ROLE werkbank_app      SET statement_timeout = '15s';
ALTER ROLE werkbank_app      SET idle_in_transaction_session_timeout = '30s';
EOSQL
