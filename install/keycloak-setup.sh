#!/usr/bin/env bash
# =============================================================================
#  Richtet die Werkbank im zentralen Keycloak ein – vom Werkbank-Server aus.
#  Führt scripts/keycloak-client.mjs in einem Node-Container aus (Node muss nicht
#  installiert sein) und fragt Admin-Kennwort und Einmalcode verdeckt ab.
#
#    sudo /srv/werkbank/app/install/keycloak-setup.sh
#    sudo /srv/werkbank/app/install/keycloak-setup.sh /root/zusatz-ca.pem   # weitere CA (PEM)
#  Ohne Argument gilt CA_FILE aus /root/werkbank-install.conf.
#
#  Voraussetzungen:
#    - install/werkbank-install.sh ist gelaufen (.env, rootless Podman)
#    - der Keycloak lässt /auth/realms/master und /auth/admin von dieser IP zu
#      (KC_ADMIN_CIDR auf den Keycloak-Knoten; Keycloak im Portal: ADMIN_ALLOW_CIDR)
#    - der Realm besteht schon (zentraler Keycloak: sudo keycloak-ctl realm-anlegen)
#    - ein Master-Admin-Konto des zentralen Keycloak
#  Wiederholbar (idempotent). Das Kennwort landet weder in der Shell-Historie noch in Dateien.
# =============================================================================
set -euo pipefail
WB_USER=werkbank
APP_DIR="${APP_DIR:-/srv/werkbank/app}"
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo ausführen"; exit 1; }
[[ -f "${APP_DIR}/.env" ]] || { echo "${APP_DIR}/.env fehlt – zuerst install/werkbank-install.sh"; exit 1; }
command -v werkbank-ctl >/dev/null || { echo "werkbank-ctl fehlt – zuerst install/werkbank-install.sh"; exit 1; }

envval() { sed -n "s/^$1=//p" "${APP_DIR}/.env" | tail -n1; }
HOST="$(envval WERKBANK_HOSTNAME)"; ORIGIN="$(envval KEYCLOAK_ORIGIN)"; REALM="$(envval KEYCLOAK_REALM)"
NODE_IMAGE="docker.io/library/node:22-alpine"
# Zusätzliche CA: 1. Argument, sonst CA_FILE aus der Umgebung, sonst aus /root/werkbank-install.conf
CA_FILE="${1:-${CA_FILE:-}}"
if [[ -z "$CA_FILE" && -f /root/werkbank-install.conf ]]; then
  # shellcheck disable=SC1091
  CA_FILE="$(source /root/werkbank-install.conf >/dev/null 2>&1; echo "${CA_FILE:-}")"
fi
if [[ -n "${CA_FILE:-}" ]]; then
  [[ -r "$CA_FILE" ]] && grep -q 'BEGIN CERTIFICATE' "$CA_FILE" || { echo "CA_FILE=${CA_FILE}: nicht lesbar oder kein PEM-Zertifikat"; exit 1; }
fi

echo "Werkbank:  https://${HOST}"
echo "Keycloak:  ${ORIGIN}/auth  (Realm ${REALM:-itportal})"
echo
# Gemerkte Angaben (nur Anmeldenamen, NIE Kennwörter) aus dem letzten Lauf
MEM=/var/lib/werkbank-install/keycloak.env
M_USER="" M_ADD="" M_UA=1
# shellcheck disable=SC1090
[[ -f "$MEM" ]] && source "$MEM"
KC_USER="${KC_ADMIN_USER:-}"
if [[ -z "$KC_USER" ]]; then
  read -rp "Master-Admin von Keycloak (Anmeldename)${M_USER:+ [$M_USER]}: " KC_USER; KC_USER="${KC_USER:-$M_USER}"
fi
[[ -n "$KC_USER" ]] || { echo "Anmeldename fehlt"; exit 1; }
if [[ -n "${KC_ADMIN_PASSWORD:-}" ]]; then KC_PW="$KC_ADMIN_PASSWORD"
else read -rsp "Kennwort von ${KC_USER} (wird nicht gespeichert): " KC_PW; echo; fi
if [[ -f "$MEM" ]]; then
  ADD="$M_ADD"; UA="$M_UA"
  echo "Wie beim letzten Mal: Konto in /Werkbank-Admins: ${ADD:-keins} · Nutzerverwaltung: $([[ $UA == 1 ]] && echo ja || echo nein)  (neu fragen: rm ${MEM})"
else
  read -rp "Eigenes Konto in /Werkbank-Admins aufnehmen (Anmeldename im Realm ${REALM:-itportal}, leer = nein): " ADD
  read -rp "Nutzerverwaltung in der Werkbank einrichten (Client werkbank-admin-api)? [J/n] " UA
  [[ "${UA,,}" == n* ]] && UA=0 || UA=1
fi
KC_OTP="${KC_ADMIN_OTP:-}"
[[ -n "$KC_OTP" || -n "${KC_ADMIN_PASSWORD:-}" ]] || read -rp "Einmalcode von ${KC_USER} (nur falls TOTP eingerichtet, sonst leer): " KC_OTP
[[ -z "$KC_OTP" || "$KC_OTP" =~ ^[0-9]{6,8}$ ]] || { echo "Einmalcode: 6–8 Ziffern"; exit 1; }

# Zugangsdaten nur über eine kurzlebige Datei (0600, Dienstkonto) an den Container – nicht über die Prozessliste
WB_HOME="$(getent passwd "$WB_USER" | cut -d: -f6)"
ENVTMP="$(runuser -u "$WB_USER" -- mktemp "${WB_HOME}/.kc-env.XXXXXX")"
trap 'shred -u "$ENVTMP" 2>/dev/null || rm -f "$ENVTMP"' EXIT
{
  printf 'KC_URL=%s/auth\nKC_REALM=%s\nWERKBANK_HOSTNAME=%s\n' "$ORIGIN" "${REALM:-itportal}" "$HOST"
  printf 'KC_ADMIN_USER=%s\nKC_ADMIN_PASSWORD=%s\n' "$KC_USER" "$KC_PW"
  [[ -n "$KC_OTP" ]] && printf 'KC_ADMIN_OTP=%s\n' "$KC_OTP"
  [[ -n "$ADD" ]] && printf 'ADD_USER=%s\n' "$ADD"
  printf 'WERKBANK_USER_ADMIN=%s\n' "$UA"
  # Kopplung mit dem Service-Portal (install/portal-kopplung.sh setzt INTEGRATION_ENABLED=1): Dienstkonto mit anlegen
  if [[ "$(envval INTEGRATION_ENABLED)" == 1 ]]; then
    printf 'INTEGRATION=1\n'
    grep -qE '^INTEGRATION_ROLE=' "${APP_DIR}/.env" && printf 'INTEGRATION_ROLE=%s\n' "$(envval INTEGRATION_ROLE)"
  fi
  for k in WERKBANK_ROLE WERKBANK_UHD_ROLE WERKBANK_LEAD_ROLE WERKBANK_EXTERN_ROLE; do
    grep -qE "^${k}=" "${APP_DIR}/.env" && printf '%s=%s\n' "$k" "$(envval "$k")"
  done
  printf 'NODE_EXTRA_CA_CERTS=/ca.pem\n'
} > "$ENVTMP"
unset KC_PW

# Vertrauensspeicher für den Node-Container: Host-Bündel (enthält nach werkbank-install.sh die
# Bw-PKI-Kette und CA_FILE) plus mitgelieferte Bw-PKI-Kette und die zusätzliche CA (s. o.) – so
# klappt es auch, wenn der Installer seit dem Update noch nicht wieder lief. TLS-Prüfung bleibt an.
HOST_CA="$(envval CA_BUNDLE)"
[[ -r "$HOST_CA" ]] || HOST_CA=/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem
CA="$(runuser -u "$WB_USER" -- mktemp "${WB_HOME}/.kc-ca.XXXXXX")"
trap 'shred -u "$ENVTMP" 2>/dev/null || rm -f "$ENVTMP"; rm -f "$CA"' EXIT
{
  cat "$HOST_CA"
  [[ -s "${APP_DIR}/install/ca/bw-pki-pca3.pem" ]] && cat "${APP_DIR}/install/ca/bw-pki-pca3.pem"
  [[ -n "${CA_FILE:-}" ]] && cat "$CA_FILE"
} > "$CA"
chmod 0644 "$CA"
# Podman (AlmaLinux) oder – bei einer früheren Installation – Docker; z = SELinux-Etikett für Container
if command -v podman >/dev/null 2>&1; then RT=(podman run); NET=(); Z=",z"; else RT=(docker run); NET=(--network bridge); Z=""; fi
werkbank-ctl "${RT[@]}" --rm "${NET[@]}" --env-file "$ENVTMP" \
  --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  -v "${APP_DIR}/scripts/keycloak-client.mjs:/work/keycloak-client.mjs:ro${Z}" \
  -v "${APP_DIR}/secrets:/work/secrets${Z:+:z}" -v "${CA}:/ca.pem:ro${Z}" -w /work \
  "$NODE_IMAGE" node keycloak-client.mjs

# Erfolgreich: Anmeldenamen und Stand des Skripts merken. install.sh fragt danach nur noch,
# wenn sich keycloak-client.mjs geändert hat (neue Keycloak-Einstellungen nötig).
install -d -m 0700 /var/lib/werkbank-install
umask 077
printf 'M_USER=%q\nM_ADD=%q\nM_UA=%q\nM_SCRIPT=%q\n' "$KC_USER" "$ADD" "$UA" \
  "$(sha256sum "${APP_DIR}/scripts/keycloak-client.mjs" | cut -c1-64)" > "$MEM"

if [[ "$UA" == 1 ]]; then
  werkbank-ctl restart backend >/dev/null
  echo "✓ Backend neu gestartet (Nutzerverwaltung aktiv)"
fi
cat <<EOF

Fertig. Nächste Schritte in Keycloak (${ORIGIN}/auth/admin, Realm ${REALM:-itportal}):
  - Weitere Admins in die Gruppe /Werkbank-Admins, UHD in /Werkbank-UHD aufnehmen
    (oder später in der Werkbank unter Einstellungen → Nutzer).
  - Alle Mitglieder brauchen TOTP – ohne Einmalcode lehnt die Werkbank die Anmeldung ab.
Test: https://${HOST} im Browser öffnen und anmelden.
EOF
