#!/usr/bin/env bash
# =============================================================================
# Verschlüsseltes Backup der Admin-Werkbank (BSI CON.3 / OPS.1.2.2, NIST CP-9, SC-28)
#  - pg_dump der Werkbank-Datenbank (Custom-Format)
#  - OpenBao: Raft-Snapshot (zusätzlich durch OpenBao selbst verschlüsselt)
#  - lokale Vault-Schlüsseldatei (für Einträge aus der Zeit vor OpenBao)
#  - TLS-Zertifikat der Werkbank mit Schlüssel (proxy/certs und das über die Oberfläche hochgeladene)
#  - Konfiguration ohne Klartext-Passwörter
#  Alles wird mit age an BACKUP_AGE_RECIPIENT verschlüsselt (privater Schlüssel offline),
#  SHA-256-Prüfsummen, Rotation nach BACKUP_RETENTION_DAYS.
#
# NICHT im Backup: die OpenBao-Schlüsselteile. Ohne sie ist der Snapshot wertlos –
# sie liegen verteilt bei den berechtigten Personen.
# Aufruf: ./scripts/backup.sh (täglich per werkbank-backup.timer, siehe fedora-hardening)
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."
QC="${PWD}/install/quadlet-ctl"   # Podman (Quadlet); ohne Units: docker compose
set -a; source .env; set +a

# BACKUP_MODE=vm: Sicherung übernimmt die tägliche VM-Sicherung (Hypervisor) – dieses Skript tut nichts
if [[ "${BACKUP_MODE:-app}" == vm ]]; then
  echo "BACKUP_MODE=vm – Datensicherung über die VM-Sicherung, kein App-Backup"
  exit 0
fi
: "${BACKUP_DIR:?BACKUP_DIR fehlt}"
if [[ -z "${BACKUP_AGE_RECIPIENT:-}" || "$BACKUP_AGE_RECIPIENT" == age1replace* ]]; then
  echo "Backup nicht eingerichtet: BACKUP_AGE_RECIPIENT in .env fehlt (age-keygen auf einem Offline-Rechner, Public Key eintragen)"
  logger -t werkbank-backup "backup NICHT eingerichtet (BACKUP_AGE_RECIPIENT fehlt)" 2>/dev/null || true
  exit 1
fi
command -v age >/dev/null || { echo "age nicht installiert (sudo dnf install age)"; exit 1; }
[[ "$BACKUP_AGE_RECIPIENT" == age1* ]] || { echo "BACKUP_AGE_RECIPIENT ist kein age-Public-Key"; exit 1; }

RET="${BACKUP_RETENTION_DAYS:-30}"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="${BACKUP_DIR}/${TS}"
enc() { age -r "$BACKUP_AGE_RECIPIENT" -o "$1"; }

umask 077
mkdir -p "$DEST"
status=ok

echo "→ Sichere Datenbank"
"$QC" exec db pg_dump -U postgres -d werkbank --format=custom --compress=6 | enc "${DEST}/werkbank.dump.age"

echo "→ Sichere OpenBao (Raft-Snapshot)"
# Über die Vault-Seite eingerichtet: Zugangsdaten liegen im Backend-Volume → nach secrets/openbao übernehmen,
# damit Backup und scripts/restore.sh sie wie beim Skript finden.
if [[ ! -s secrets/openbao/backup_approle ]]; then
  for n in role_id secret_id backup_approle; do
    v="$("$QC" exec backend cat "/var/lib/werkbank-bao/${n}" 2>/dev/null || true)"
    [[ -n "$v" ]] || continue
    chmod 0600 "secrets/openbao/${n}" 2>/dev/null || true
    printf '%s\n' "$v" > "secrets/openbao/${n}"
  done
  chmod 0444 secrets/openbao/role_id secrets/openbao/secret_id 2>/dev/null || true
  chmod 0600 secrets/openbao/backup_approle 2>/dev/null || true
  unset v
fi
if [[ -s secrets/openbao/backup_approle ]]; then
  if "$QC" exec openbao sh -c '
      set -e
      read -r role; read -r secret
      export BAO_TOKEN="$(printf "%s" "$secret" | bao write -field=token auth/approle/login role_id="$role" secret_id=-)"
      bao operator raft snapshot save /tmp/bao.snap >/dev/null
      cat /tmp/bao.snap; rm -f /tmp/bao.snap
      bao token revoke -self >/dev/null' < secrets/openbao/backup_approle | enc "${DEST}/openbao.snap.age" \
     && [[ -s "${DEST}/openbao.snap.age" ]]; then
    :
  else
    echo "  ✗ Snapshot fehlgeschlagen (OpenBao versiegelt?)"; rm -f "${DEST}/openbao.snap.age"; status=partial
  fi
  # Zugangsdaten der Werkbank-AppRoles (wertlos ohne entsperrtes OpenBao, nur aus dem internen Netz nutzbar)
  tar -C secrets/openbao -cf - role_id secret_id backup_approle | enc "${DEST}/openbao-approle.tar.age"
else
  echo "  (übersprungen: OpenBao noch nicht eingerichtet)"
fi

echo "→ Sichere lokale Vault-Schlüsseldatei"
enc "${DEST}/werkbank_vault_keys.age" < secrets/werkbank_vault_keys
[[ -s secrets/werkbank_audit_key ]] && enc "${DEST}/werkbank_audit_key.age" < secrets/werkbank_audit_key

echo "→ Sichere TLS-Zertifikat der Werkbank"
if [[ -s proxy/certs/tls.crt && -s proxy/certs/tls.key ]]; then
  tar -C proxy/certs -cf - tls.key tls.crt | enc "${DEST}/tls-server.tar.age"
fi
# Über die Oberfläche hochgeladen oder aus dem Vault ausgerollt: liegt im Volume werkbank_tls (hat Vorrang).
# meta.json steht zuletzt im Archiv: an ihr erkennt der Proxy beim Zurückspielen, dass alles da ist.
if ! "$QC" exec backend true 2>/dev/null; then
  echo "  ✗ Backend läuft nicht – hochgeladenes Zertifikat nicht gesichert"; status=partial
elif "$QC" exec backend test -s /tls/meta.json; then
  if ! "$QC" exec backend tar -C /tls -cf - tls.key tls.crt meta.json | enc "${DEST}/tls-hochgeladen.tar.age"; then
    echo "  ✗ Hochgeladenes Zertifikat konnte nicht gelesen werden"; rm -f "${DEST}/tls-hochgeladen.tar.age"; status=partial
  fi
fi

echo "→ Sichere Konfiguration (ohne Passwörter)"
tar -C . -czf - docker-compose.yml .env openbao/config.hcl proxy/templates proxy/nginx.conf config secrets/openbao/ca.crt \
  | enc "${DEST}/config.tar.gz.age"

( cd "$DEST" && sha256sum ./* > SHA256SUMS )
echo "✓ Backup abgeschlossen (${status}): $DEST"

find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -mtime "+${RET}" -print -exec rm -rf {} +
logger -t werkbank-backup "backup ${status} ${DEST}" 2>/dev/null || true
[[ "$status" == ok ]]
