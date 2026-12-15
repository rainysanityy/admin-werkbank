#!/usr/bin/env bash
# =============================================================================
# Erzeugt zufällige Secrets und die Laufzeitkonfiguration – einmalig vor dem 1. Start.
# Vorhandene Dateien werden NICHT überschrieben.
#
# WICHTIG: secrets/werkbank_vault_keys ist der Schlüssel des Vaults. Geht er verloren,
# sind alle Vault-Einträge unwiederbringlich verloren. Das Backup (scripts/backup.sh)
# sichert ihn verschlüsselt mit; zusätzlich offline (z. B. versiegelt) hinterlegen.
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."

umask 077
mkdir -p secrets config
chmod 700 secrets

gen() { openssl rand -base64 48 | tr -d '/+=\n' | cut -c1-40; }

for name in postgres_superuser_password werkbank_migrator_db_password werkbank_app_db_password; do
  f="secrets/${name}"
  if [[ -s "$f" ]]; then echo "• $f existiert bereits – unverändert"; else gen > "$f"; echo "✓ $f erzeugt"; fi
  chmod 0444 "$f"   # rootless: Container-UIDs müssen lesen können, Schutz über das Verzeichnis (0700)
done

f=secrets/werkbank_vault_keys
if [[ -s "$f" ]]; then
  echo "• $f existiert bereits – unverändert"
else
  printf '# Vault-Schlüssel (erste Zeile = aktiv). Rotation: neue Zeile OBEN einfügen, alte behalten.\nk%s:%s\n' \
    "$(date +%Y%m%d)" "$(openssl rand -base64 32)" > "$f"
  echo "✓ $f erzeugt – bitte zusätzlich offline sichern!"
fi
chmod 0444 "$f"

# --- OpenBao: interne TLS-CA + Serverzertifikat, Platzhalter für die AppRole ---
mkdir -p secrets/openbao
chmod 700 secrets/openbao
if [[ -s secrets/openbao/tls.crt ]]; then
  echo "• secrets/openbao/tls.crt existiert bereits – unverändert"
else
  ( cd secrets/openbao
    openssl ecparam -name prime256v1 -genkey -noout -out ca.key
    openssl req -x509 -new -key ca.key -sha256 -days 3650 -subj "/CN=Werkbank OpenBao CA" \
      -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" -out ca.crt
    openssl ecparam -name prime256v1 -genkey -noout -out tls.key
    openssl req -new -key tls.key -subj "/CN=openbao" -out tls.csr
    printf 'subjectAltName=DNS:openbao,DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature\nbasicConstraints=critical,CA:FALSE\n' > tls.ext
    openssl x509 -req -in tls.csr -CA ca.crt -CAkey ca.key -CAcreateserial -sha256 -days 825 -extfile tls.ext -out tls.crt
    rm -f tls.csr tls.ext ca.srl
    chmod 0400 ca.key            # nur für Neuausstellung, wird in keinen Container gemountet
    chmod 0444 ca.crt tls.crt tls.key )
  echo "✓ secrets/openbao: CA und TLS-Zertifikat für OpenBao erzeugt"
fi
for name in role_id secret_id; do
  f="secrets/openbao/${name}"
  [[ -e "$f" ]] || { : > "$f"; chmod 0444 "$f"; }   # leer = OpenBao noch nicht eingerichtet
done

f=secrets/werkbank_audit_key
if [[ -s "$f" ]]; then
  echo "• $f existiert bereits – unverändert"
else
  # Signiert die Checkpoints der Protokoll-Hashkette (HMAC-SHA256); liegt bewusst NICHT in der Datenbank
  printf '# Protokoll-Checkpoints (HMAC-SHA256). Nicht rotieren ohne neuen Checkpoint; offline sichern.\na%s:%s\n' \
    "$(date +%Y%m%d)" "$(openssl rand -base64 32)" > "$f"
  chmod 0444 "$f"
  echo "✓ $f erzeugt"
fi

f=secrets/werkbank_sshgw_token
if [[ -s "$f" ]]; then
  echo "• $f existiert bereits – unverändert"
else
  # Gemeinsames Token von Backend und SSH-Gateway (Web-Terminal). Leere Datei = Web-SSH aus.
  openssl rand -base64 48 | tr -d '\n=+/' > "$f"
  chmod 0444 "$f"
  echo "✓ $f erzeugt (Web-SSH an; zum Abschalten Datei leeren)"
fi

f=secrets/werkbank_rdpgw_token
if [[ -e "$f" ]]; then
  echo "• $f existiert bereits – unverändert"
else
  # Gemeinsames Token von Backend und RDP-Gateway. Leere Datei = Web-RDP aus.
  openssl rand -base64 48 | tr -d '\n=+/' > "$f"
  chmod 0444 "$f"
  echo "✓ $f erzeugt (Web-RDP an; zum Abschalten Datei leeren)"
fi

# Optionale Clients (scripts/keycloak-client.mjs): leer = Funktion aus
f=secrets/werkbank_kc_admin_secret
[[ -e "$f" ]] || { : > "$f"; chmod 0444 "$f"; }

if [[ ! -f .env ]]; then
  cp .env.example .env
  chmod 600 .env
  echo "✓ .env aus Vorlage erstellt → WERKBANK_HOSTNAME, KEYCLOAK_ORIGIN, ALLOW_CIDR, BACKUP_AGE_RECIPIENT anpassen!"
fi

set -a; source .env; set +a
cat > config/frontend-config.json <<JSON
{
  "keycloakUrl": "${KEYCLOAK_ORIGIN}/auth",
  "realm": "${KEYCLOAK_REALM:-itportal}",
  "clientId": "werkbank-frontend"
}
JSON
chmod 0644 config/frontend-config.json
echo "✓ config/frontend-config.json geschrieben (Keycloak: ${KEYCLOAK_ORIGIN}/auth)"
