#!/usr/bin/env bash
# =============================================================================
# Wiederherstellung der Admin-Werkbank aus einem verschlüsselten Backup (scripts/backup.sh).
#
#   ./scripts/restore.sh <backup-verzeichnis> <age-identity-datei>
#
# Ablauf:
#   1. Prüfsummen prüfen, Bestätigung abfragen
#   2. Datenbank zurückspielen, lokale Tresor-Schlüsseldatei zurücklegen
#   3. OpenBao: nur wenn das OpenBao-Volume LEER ist (neuer Server / Totalausfall).
#      Dann wird ein Hilfs-Init gemacht, der Snapshot eingespielt, und OpenBao ist danach
#      mit den ALTEN Schlüsselteilen versiegelt → scripts/openbao-unseal.sh.
#      Ist OpenBao noch intakt (nur die Datenbank war kaputt), bleibt es unangetastet.
#
# ACHTUNG: überschreibt die Werkbank-Datenbank. Wartungsfenster ankündigen.
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source .env; set +a

SRC="${1:?Backup-Verzeichnis angeben}"
KEY="${2:?age-Identity-Datei (privater Schlüssel) angeben}"
command -v age >/dev/null || { echo "age fehlt (sudo dnf install age)"; exit 1; }
command -v jq >/dev/null || { echo "jq fehlt (sudo dnf install jq)"; exit 1; }

( cd "$SRC" && sha256sum -c --quiet SHA256SUMS ) || { echo "Prüfsummen ungültig – Abbruch"; exit 1; }

read -r -p "Werkbank-Datenbank wirklich überschreiben? Tippe RESTORE: " c
[[ "$c" == "RESTORE" ]] || { echo "Abgebrochen"; exit 1; }

docker compose stop proxy backend
docker compose up -d db openbao

echo "→ Datenbank"
age -d -i "$KEY" "${SRC}/werkbank.dump.age" \
  | docker compose exec -T db pg_restore -U postgres -d werkbank --clean --if-exists --single-transaction --no-owner --role=werkbank_migrator

echo "→ Lokale Tresor-Schlüsseldatei"
umask 077
chmod 0600 secrets/werkbank_vault_keys 2>/dev/null || true
age -d -i "$KEY" "${SRC}/werkbank_vault_keys.age" > secrets/werkbank_vault_keys
chmod 0444 secrets/werkbank_vault_keys
if [[ -f "${SRC}/werkbank_audit_key.age" ]]; then
  chmod 0600 secrets/werkbank_audit_key 2>/dev/null || true
  age -d -i "$KEY" "${SRC}/werkbank_audit_key.age" > secrets/werkbank_audit_key
  chmod 0444 secrets/werkbank_audit_key
fi

if [[ -f "${SRC}/openbao.snap.age" ]]; then
  bao() { docker compose exec -T openbao bao "$@"; }
  st="$(bao status -format=json || true)"
  if [[ "$(jq -r '.initialized' <<<"$st")" == "false" ]]; then
    echo "→ OpenBao ist leer – spiele den Snapshot ein"
    tmp="$(bao operator init -key-shares=1 -key-threshold=1 -format=json)"
    printf '%s' "$(jq -r '.unseal_keys_b64[0]' <<<"$tmp")" | bao write -format=json sys/unseal key=- >/dev/null
    sleep 3
    age -d -i "$KEY" "${SRC}/openbao.snap.age" \
      | { printf '%s\n' "$(jq -r '.root_token' <<<"$tmp")"; cat; } \
      | docker compose exec -T openbao sh -c 'read -r BAO_TOKEN; export BAO_TOKEN; cat > /tmp/restore.snap; bao operator raft snapshot restore -force /tmp/restore.snap; rc=$?; rm -f /tmp/restore.snap; exit $rc'
    unset tmp
    mkdir -p secrets/openbao
    chmod 0600 secrets/openbao/role_id secrets/openbao/secret_id secrets/openbao/backup_approle 2>/dev/null || true
    age -d -i "$KEY" "${SRC}/openbao-approle.tar.age" | tar -C secrets/openbao -xf -
    chmod 0444 secrets/openbao/role_id secrets/openbao/secret_id; chmod 0600 secrets/openbao/backup_approle
    echo "✓ Snapshot eingespielt. OpenBao ist jetzt mit den ALTEN Schlüsselteilen versiegelt:"
    echo "    ./scripts/openbao-unseal.sh"
  else
    echo "• OpenBao ist bereits initialisiert – Snapshot NICHT eingespielt (Daten in OpenBao bleiben, wie sie sind)."
    echo "  Für einen kompletten Rücksprung siehe Betriebskonzept, Abschnitt "OpenBao wiederherstellen"."
  fi
fi

docker compose run --rm migrate
docker compose up -d
echo "✓ Wiederherstellung abgeschlossen – Funktionstest gemäß Betriebskonzept (Abnahme) durchführen"
