#!/usr/bin/env bash
# =============================================================================
# Richtet OpenBao für den Vault der Admin-Werkbank ein – EINMALIG nach dem ersten Start.
#
#   quadlet-ctl up openbao && ./scripts/openbao-init.sh
#
# Was passiert:
#   1. Initialisierung mit Shamir-Teilung: 5 Schlüsselteile, 3 nötig zum Entsperren
#      (Mehr-Augen-Prinzip; Anzahl über BAO_SHARES / BAO_THRESHOLD änderbar).
#   2. Entsperren. Das Audit-Log (Volume werkbank_bao_audit) steht fest in openbao/config.hcl.
#   3. Transit-Engine mit abgeleitetem Schlüssel (derived, Kontext = Eintrags-ID),
#      nicht exportierbar, nicht löschbar, jährliche automatische Rotation.
#   4. AppRole "werkbank" mit einer Policy, die NUR encrypt/decrypt auf diesem Schlüssel erlaubt,
#      gebunden an das interne Netz BAO_SUBNET. role_id/secret_id → secrets/openbao/.
#   5. Zweite AppRole "werkbank-backup" (nur Raft-Snapshot) für scripts/backup.sh.
#   6. Root-Token wird widerrufen. Ein neues lässt sich nur mit dem Quorum erzeugen
#      (bao operator generate-root).
#
# Die Schlüsselteile werden NUR auf dem Terminal ausgegeben und nirgends gespeichert.
# Jeden Teil an eine andere berechtigte Person geben (z. B. versiegelter Umschlag / Vault).
# Voraussetzungen auf dem Host: Podman (install/quadlet-ctl) oder docker compose, jq.
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."
QC="${PWD}/install/quadlet-ctl"   # Podman (Quadlet); ohne Units: docker compose

SHARES="${BAO_SHARES:-5}"
THRESHOLD="${BAO_THRESHOLD:-3}"
[[ -f .env ]] && { set -a; source .env; set +a; }
SUBNET="${BAO_SUBNET:-172.31.250.0/28}"
KEY="${BAO_TRANSIT_KEY:-werkbank-tresor}"

command -v jq >/dev/null || { echo "jq fehlt (sudo dnf install jq)"; exit 1; }
[[ -d secrets/openbao ]] || { echo "secrets/openbao fehlt – zuerst scripts/init-secrets.sh ausführen"; exit 1; }

bao() { "$QC" exec openbao bao "$@"; }
# Befehle mit Root-Token: das Token geht über stdin in den Container, nicht über die Kommandozeile
bao_root() { printf '%s\n' "$ROOT_TOKEN" | "$QC" exec openbao sh -c 'read -r BAO_TOKEN; export BAO_TOKEN; exec bao "$@"' sh "$@"; }

status="$(bao status -format=json || true)"
if [[ "$(jq -r '.initialized' <<<"$status")" == "true" ]]; then
  echo "OpenBao ist bereits initialisiert. Zum Entsperren: scripts/openbao-unseal.sh"
  exit 1
fi

echo "→ Initialisiere OpenBao (${SHARES} Schlüsselteile, ${THRESHOLD} zum Entsperren) …"
init="$(bao operator init -key-shares="$SHARES" -key-threshold="$THRESHOLD" -format=json)"
ROOT_TOKEN="$(jq -r '.root_token' <<<"$init")"
mapfile -t SHARE_LIST < <(jq -r '.unseal_keys_b64[]' <<<"$init")
unset init

echo "→ Entsperre …"
for ((i = 0; i < THRESHOLD; i++)); do
  printf '%s' "${SHARE_LIST[$i]}" | bao write -format=json sys/unseal key=- >/dev/null
done
for _ in $(seq 1 30); do
  [[ "$(bao status -format=json 2>/dev/null | jq -r '.sealed')" == "false" ]] && break
  sleep 1
done

echo "→ Transit-Schlüssel, Policy, AppRole … (Audit-Log ist in openbao/config.hcl festgelegt)"
bao_root secrets enable transit >/dev/null
bao_root write -f "transit/keys/${KEY}" type=aes256-gcm96 derived=true exportable=false allow_plaintext_backup=false >/dev/null
bao_root write "transit/keys/${KEY}/config" deletion_allowed=false auto_rotate_period=8760h >/dev/null

printf 'path "transit/encrypt/%s" { capabilities = ["update"] }\npath "transit/decrypt/%s" { capabilities = ["update"] }\n' "$KEY" "$KEY" \
  | bao_root policy write werkbank-tresor - >/dev/null

bao_root auth enable approle >/dev/null
bao_root write auth/approle/role/werkbank \
  token_policies=werkbank-tresor token_no_default_policy=true \
  token_ttl=1h token_max_ttl=4h token_type=service \
  secret_id_bound_cidrs="$SUBNET" token_bound_cidrs="$SUBNET" secret_id_ttl=0 >/dev/null

role_id="$(bao_root read -format=json auth/approle/role/werkbank/role-id | jq -r '.data.role_id')"
secret_id="$(bao_root write -f -format=json auth/approle/role/werkbank/secret-id | jq -r '.data.secret_id')"
umask 077
chmod 0600 secrets/openbao/role_id secrets/openbao/secret_id 2>/dev/null || true
printf '%s\n' "$role_id" > secrets/openbao/role_id
printf '%s\n' "$secret_id" > secrets/openbao/secret_id
chmod 0444 secrets/openbao/role_id secrets/openbao/secret_id   # Schutz über das Verzeichnis (0700)
unset secret_id

# Zweite AppRole nur für das Backup (Raft-Snapshot), nur aus dem Container selbst nutzbar.
# Ein Snapshot ist mit dem OpenBao-Barrier-Schlüssel verschlüsselt (Wiederherstellung nur mit Schlüsselteilen).
printf 'path "sys/storage/raft/snapshot" { capabilities = ["read"] }\n' | bao_root policy write werkbank-backup - >/dev/null
bao_root write auth/approle/role/werkbank-backup \
  token_policies=werkbank-backup token_no_default_policy=true token_ttl=10m token_max_ttl=15m \
  secret_id_bound_cidrs=127.0.0.1/32 token_bound_cidrs=127.0.0.1/32 secret_id_ttl=0 >/dev/null
b_role="$(bao_root read -format=json auth/approle/role/werkbank-backup/role-id | jq -r '.data.role_id')"
b_secret="$(bao_root write -f -format=json auth/approle/role/werkbank-backup/secret-id | jq -r '.data.secret_id')"
printf '%s\n%s\n' "$b_role" "$b_secret" > secrets/openbao/backup_approle   # nur Host (Backup-Skript), 0600
chmod 0600 secrets/openbao/backup_approle
unset b_secret

echo "→ Widerrufe das Root-Token …"
bao_root token revoke -self >/dev/null
unset ROOT_TOKEN

cat <<TXT

✓ OpenBao ist eingerichtet. Backend neu starten, damit es die AppRole lädt:
    "$QC" restart backend

═══════════════════════════════════════════════════════════════════════════════
  SCHLÜSSELTEILE – jetzt verteilen, danach Terminal-Verlauf/Scrollback löschen!
  Zum Entsperren nach jedem Neustart werden ${THRESHOLD} von ${SHARES} Teilen gebraucht.
  Geht die Mehrheit verloren, ist der Vault NICHT wiederherstellbar.
═══════════════════════════════════════════════════════════════════════════════
TXT
for i in "${!SHARE_LIST[@]}"; do
  printf '  Teil %d: %s\n' "$((i + 1))" "${SHARE_LIST[$i]}"
done
unset SHARE_LIST
echo
