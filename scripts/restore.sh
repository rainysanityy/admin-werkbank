#!/usr/bin/env bash
# =============================================================================
# Wiederherstellung der Admin-Werkbank aus einem verschlüsselten Backup (scripts/backup.sh).
#
#   ./scripts/restore.sh <backup-verzeichnis> <age-identity-datei>
#
# Ablauf:
#   1. Prüfsummen prüfen, Bestätigung abfragen
#   2. Datenbank zurückspielen, lokale Vault-Schlüsseldatei zurücklegen
#   3. OpenBao: nur wenn das OpenBao-Volume LEER ist (neuer Server / Totalausfall).
#      Dann wird ein Hilfs-Init gemacht, der Snapshot eingespielt, und OpenBao ist danach
#      mit den ALTEN Schlüsselteilen versiegelt → scripts/openbao-unseal.sh.
#      Ist OpenBao noch intakt (nur die Datenbank war kaputt), bleibt es unangetastet.
#   4. TLS-Zertifikat der Werkbank: nur wenn es noch gilt und zum Hostnamen passt. Ein vorhandenes
#      Zertifikat bleibt; ersetzt wird nur ein fehlendes oder selbstsigniertes.
#
# ACHTUNG: überschreibt die Werkbank-Datenbank. Wartungsfenster ankündigen.
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."
QC="${PWD}/install/quadlet-ctl"   # Podman (Quadlet); ohne Units: docker compose
set -a; source .env; set +a

SRC="${1:?Backup-Verzeichnis angeben}"
KEY="${2:?age-Identity-Datei (privater Schlüssel) angeben}"
command -v age >/dev/null || { echo "age fehlt (sudo dnf install age)"; exit 1; }
command -v jq >/dev/null || { echo "jq fehlt (sudo dnf install jq)"; exit 1; }

( cd "$SRC" && sha256sum -c --quiet SHA256SUMS ) || { echo "Prüfsummen ungültig – Abbruch"; exit 1; }

read -r -p "Werkbank-Datenbank wirklich überschreiben? Tippe RESTORE: " c
[[ "$c" == "RESTORE" ]] || { echo "Abgebrochen"; exit 1; }

"$QC" stop proxy backend
"$QC" up db openbao

echo "→ Datenbank"
age -d -i "$KEY" "${SRC}/werkbank.dump.age" \
  | "$QC" exec db pg_restore -U postgres -d werkbank --clean --if-exists --single-transaction --no-owner --role=werkbank_migrator

echo "→ Lokale Vault-Schlüsseldatei"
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
  bao() { "$QC" exec openbao bao "$@"; }
  st="$(bao status -format=json || true)"
  if [[ "$(jq -r '.initialized' <<<"$st")" == "false" ]]; then
    echo "→ OpenBao ist leer – spiele den Snapshot ein"
    tmp="$(bao operator init -key-shares=1 -key-threshold=1 -format=json)"
    printf '%s' "$(jq -r '.unseal_keys_b64[0]' <<<"$tmp")" | bao write -format=json sys/unseal key=- >/dev/null
    sleep 3
    age -d -i "$KEY" "${SRC}/openbao.snap.age" \
      | { printf '%s\n' "$(jq -r '.root_token' <<<"$tmp")"; cat; } \
      | "$QC" exec openbao sh -c 'read -r BAO_TOKEN; export BAO_TOKEN; cat > /tmp/restore.snap; bao operator raft snapshot restore -force /tmp/restore.snap; rc=$?; rm -f /tmp/restore.snap; exit $rc'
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

# Zertifikat aus dem Backup verwenden? Nur gültig und passend zum Hostnamen
tls_passt() { # Datei
  local crt; crt="$(age -d -i "$KEY" "$1" | tar -xOf - tls.crt)" || return 1
  openssl x509 -noout -checkend 0 <<<"$crt" >/dev/null 2>&1 \
    && openssl x509 -noout -checkhost "${WERKBANK_HOSTNAME:-}" <<<"$crt" 2>/dev/null | grep 'does match' >/dev/null
}
selbstsigniert() { [[ "$(openssl x509 -in "$1" -noout -subject_hash 2>/dev/null)" == "$(openssl x509 -in "$1" -noout -issuer_hash 2>/dev/null)" ]]; }
if [[ -f "${SRC}/tls-server.tar.age" ]]; then
  echo "→ TLS-Zertifikat (proxy/certs)"
  if [[ -s proxy/certs/tls.crt ]] && ! selbstsigniert proxy/certs/tls.crt; then
    echo "• vorhandenes Zertifikat bleibt"
  elif tls_passt "${SRC}/tls-server.tar.age"; then
    mkdir -p proxy/certs
    rm -f proxy/certs/tls.crt proxy/certs/tls.key
    age -d -i "$KEY" "${SRC}/tls-server.tar.age" | tar -C proxy/certs -xf - tls.key tls.crt
    chmod 0444 proxy/certs/tls.crt proxy/certs/tls.key
  else
    echo "• Zertifikat aus dem Backup ist abgelaufen oder passt nicht zu ${WERKBANK_HOSTNAME:-?} – nicht eingespielt"
  fi
fi

"$QC" migrate
"$QC" up

if [[ -f "${SRC}/tls-hochgeladen.tar.age" ]]; then
  echo "→ TLS-Zertifikat (hochgeladen)"
  for _ in $(seq 1 30); do "$QC" exec backend true 2>/dev/null && break; sleep 2; done
  if ! "$QC" exec backend true 2>/dev/null; then
    echo "✗ Backend läuft nicht – Zertifikat unter Einstellungen → Zertifikat neu hochladen"
  elif "$QC" exec backend test -s /tls/meta.json; then
    echo "• vorhandenes Zertifikat bleibt"
  elif tls_passt "${SRC}/tls-hochgeladen.tar.age"; then
    # Der Proxy übernimmt es innerhalb von 15 Sekunden (proxy/entrypoint/35-tls.sh)
    age -d -i "$KEY" "${SRC}/tls-hochgeladen.tar.age" | "$QC" exec backend tar -C /tls -xf -
  else
    echo "• Zertifikat aus dem Backup ist abgelaufen oder passt nicht zu ${WERKBANK_HOSTNAME:-?} – nicht eingespielt"
  fi
fi
echo "✓ Wiederherstellung abgeschlossen – Funktionstest gemäß Betriebskonzept (Abnahme) durchführen"
