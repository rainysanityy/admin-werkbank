#!/usr/bin/env bash
# =============================================================================
#  Admin-Werkbank – Installation in einem Schritt (interaktiv)
#
#    git -c http.proxy="$(sed -n 's/^proxy *= *//p' /etc/dnf/dnf.conf)" clone https://github.com/rainysanityy/admin-werkbank.git
#    cd admin-werkbank && sudo ./install.sh
#
#  Fragt die nötigen Angaben ab (mit Vorschlägen), speichert sie in /root/werkbank-install.conf
#  und startet install/werkbank-install.sh. Danach optional gleich die Keycloak-Einrichtung.
#
#    sudo ./install.sh              # Erstinstallation oder Wiederholung nach einem Fehler
#    sudo ./install.sh --update     # nach "git pull": neue Version einspielen
#    sudo ./install.sh --neu        # Angaben neu abfragen
#    sudo ./install.sh --redo-hardening   # Härtung erneut (z. B. nach Änderung von NTP_SERVERS)
#
#  Kopplung mit dem Service-Portal (Lager im Ticket): sudo /srv/werkbank/app/install/portal-kopplung.sh
# =============================================================================
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
CONF=/root/werkbank-install.conf
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo starten: sudo ./install.sh"; exit 1; }

MODE=install EXTRA=()
case "${1:-}" in
  --update) MODE=update ;;
  --redo-hardening) EXTRA=(--redo-hardening) ;;
  --neu) rm -f "$CONF" ;;
  "") ;;
  *) sed -n '2,19p' "$0"; exit 2 ;;
esac

b() { printf '\033[1m%s\033[0m' "$*"; }
ask() { # Variable Frage Vorschlag
  local v; read -rp "$(b "$2")${3:+ [$3]}: " v; v="${v:-$3}"; printf -v "$1" '%s' "$v"
}
yes_no() { local v; read -rp "$(b "$1") [J/n]: " v; [[ ! "${v,,}" =~ ^n ]]; }
no_yes() { local v; read -rp "$(b "$1") [j/N]: " v; [[ "${v,,}" =~ ^(j|y) ]]; }   # Enter = Nein

if [[ "$MODE" == update ]]; then
  [[ -f "$CONF" ]] || { echo "$CONF fehlt – zuerst sudo ./install.sh"; exit 1; }
  "${HERE}/install/werkbank-install.sh" --update "$CONF"
fi

if [[ "$MODE" == update ]]; then
  :
elif [[ -f "$CONF" ]]; then
  echo "Gespeicherte Angaben aus ${CONF} werden verwendet (neu abfragen: sudo ./install.sh --neu)."
else
  echo
  echo "$(b 'Admin-Werkbank – Installation')"
  echo "Enter übernimmt den Vorschlag in [Klammern]. Die Angaben landen in ${CONF} (nur root)."
  echo

  # Vorschläge aus dem System
  fqdn="$(hostname -f 2>/dev/null || hostname)"
  domain="${fqdn#*.}"; [[ "$domain" == "$fqdn" ]] && domain=""
  admin="${SUDO_USER:-}"; [[ "$admin" == root ]] && admin=""
  addr="$(ip -4 -o addr show scope global 2>/dev/null | awk '{print $4; exit}' || true)"
  net=""
  if [[ "$addr" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)\.([0-9]+)/([0-9]+)$ ]]; then
    ipn=$(( (BASH_REMATCH[1] << 24) | (BASH_REMATCH[2] << 16) | (BASH_REMATCH[3] << 8) | BASH_REMATCH[4] ))
    pre=${BASH_REMATCH[5]}; mask=$(( pre == 0 ? 0 : (0xFFFFFFFF << (32 - pre)) & 0xFFFFFFFF ))
    n=$(( ipn & mask )); net="$(( n >> 24 & 255 )).$(( n >> 16 & 255 )).$(( n >> 8 & 255 )).$(( n & 255 ))/${pre}"
  fi
  dnf_proxy="$(sed -n 's/^[[:space:]]*proxy[[:space:]]*=[[:space:]]*//p' /etc/dnf/dnf.conf 2>/dev/null | tail -n1 || true)"

  ask HOST "Name der Werkbank im DNS" "$fqdn"
  while :; do
    ask KC "Adresse des zentralen Keycloak, z. B. https://login.${domain:-firma.local}" ""
    KC="${KC%/}"; KC="${KC%/auth}"
    [[ "$KC" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] && break
    echo "  → bitte in der Form https://login.firma.local"
  done
  ask REALM "Keycloak-Realm" "itportal"
  ask USERS "Admin-Konten auf diesem Server (Leerzeichen-getrennt, mit SSH-Schlüssel)" "$admin"
  for u in $USERS; do
    h="$(getent passwd "$u" | cut -d: -f6 || true)"
    if [[ -z "$h" ]]; then echo "  ! Konto $u gibt es nicht. Anlegen: useradd -m -G wheel $u && passwd $u"; exit 1; fi
    if [[ ! -s "$h/.ssh/authorized_keys" ]]; then
      echo "  ! $u hat noch keinen SSH-Schlüssel. Nach der Härtung geht SSH nur noch mit Schlüssel."
      echo "    Vom eigenen PC aus:  ssh-copy-id $u@${fqdn}   – dann ./install.sh erneut starten."
      exit 1
    fi
  done
  ask ADMIN_NET "Netz, aus dem SSH erlaubt ist (all = alle)" "${net:-all}"
  ask ALLOW_NET "Netz, aus dem die Werkbank im Browser erreichbar ist (all = alle)" "${ADMIN_NET}"
  echo "  Proxy aus dnf: ${dnf_proxy:-keiner}"
  ask NOPROXY "Interne Ziele ohne Proxy (Domänen/Netze, kommagetrennt)" "${domain:+.${domain},}10.0.0.0/8,172.16.0.0/12,192.168.0.0/16"
  CA=""
  for f in /etc/pki/ca-trust/source/anchors/*.pem /etc/pki/ca-trust/source/anchors/*.crt; do
    [[ -f "$f" && "$f" != */werkbank-* ]] && { CA="$f"; break; }; done
  echo "  Die CA-Kette der Bw-PKI (PCA3) für den zentralen Keycloak ist mitgeliefert (install/ca/)."
  ask CA "Weitere CA-Datei, z. B. TLS-Inspektion des Proxys (PEM, leer = keine)" "$CA"
  ask CERT "Serverzertifikat (PEM mit Kette, leer = vorläufig selbstsigniert)" ""
  KEY=""; [[ -n "$CERT" ]] && ask KEY "Schlüssel dazu (PEM)" ""
  ntp_now="$(sed -n 's/^[[:space:]]*server[[:space:]]\+\([^[:space:]]*\).*/\1/p' /etc/chrony.d/*.conf 2>/dev/null | grep -v 'pool.ntp\|fedora' | tr '\n' ' ' | sed 's/ $//' || true)"   # auf einem frischen Server gibt es hier nichts
  [[ "$ntp_now" =~ (deine|firma|example|beispiel) ]] && ntp_now=""
  NTP=""
  while [[ ! "$NTP" =~ ^[A-Za-z0-9.\ -]+$ || "$NTP" =~ (deine|firma|example|beispiel) ]]; do
    ask NTP "Interne Zeitserver (Pflicht, Leerzeichen-getrennt, oeffentlich = Pool der Distribution)" "$ntp_now"
  done
  echo "  Sicherung: app = die Werkbank sichert sich täglich selbst, verschlüsselt (braucht einen age-Schlüssel)"
  echo "             vm  = die ganze VM wird täglich gesichert, die Werkbank sichert nichts"
  while :; do
    ask BMODE "Wie wird gesichert (app oder vm)" "app"; BMODE="${BMODE,,}"
    [[ "$BMODE" =~ ^(app|vm)$ ]] && break
    echo "  → bitte app oder vm"
  done
  AGE="" BREASON=""
  if [[ "$BMODE" == app ]]; then ask AGE "Öffentlicher age-Schlüssel fürs Backup (age1…, leer = später)" ""; rec=2048
  else BREASON="Ganze VM wird täglich durch die zentrale Datensicherung gesichert"; rec=20480; fi
  [[ "$BMODE" == app ]] && echo "  SSH- und RDP-Aufzeichnungen stecken in jeder der 30 täglichen Sicherungen."
  while :; do
    ask RECMB "Platz für alle SSH- und RDP-Aufzeichnungen in MB, darüber wird die älteste gelöscht (0 = keine Grenze)" "$rec"
    [[ "$RECMB" =~ ^[0-9]{1,7}$ ]] && break
    echo "  → bitte eine Zahl in MB, z. B. ${rec}"
  done
  RSA=""
  # Enter = Nein: Die Ausnahme senkt die Mindestlänge für den ganzen Server. Wird sie gebraucht und hier übersehen,
  # merkt es die Installation in Schritt 3 selbst.
  if no_yes "Bricht der Proxy TLS auf (TLS-Inspektion mit eigenem Zertifikat)?"; then
    echo "  → CA des Proxys gehört in die CA-Datei oben."
    no_yes "Nutzt er dafür RSA-2048-Zertifikate? Ja senkt die Verschlüsselung des Servers unter die BSI-Vorgabe" && RSA=2048 || true
  fi

  echo
  echo "$(b 'Zusammenfassung')"
  printf '  %-22s %s\n' "Werkbank" "https://${HOST}" "Keycloak" "${KC}/auth (Realm ${REALM})" "Admins" "${USERS}" \
    "SSH aus" "${ADMIN_NET}" "Browser aus" "${ALLOW_NET}" "Proxy" "${dnf_proxy:-keiner}" "Interne CA" "Bw-PKI PCA3${CA:+ + ${CA}}" \
    "Zertifikat" "${CERT:-vorläufig selbstsigniert}" "Zeitserver" "$NTP" \
    "Sicherung" "$([[ "$BMODE" == vm ]] && echo 'ganze VM' || echo "Werkbank selbst, age-Schlüssel: ${AGE:-später}")" \
    "Aufzeichnungen" "$([[ "$RECMB" == 0 ]] && echo 'ohne Grenze' || echo "höchstens ${RECMB} MB")" \
    "Verschlüsselung" "$([[ -n "$RSA" ]] && echo 'RSA ab 2048 (Ausnahme für den Proxy)' || echo 'BSI-Vorgabe (RSA ab 3072)')"
  echo
  yes_no "So installieren?" || { echo "Abgebrochen, nichts geändert."; exit 0; }

  umask 077
  {
    echo "# Erzeugt von install.sh am $(date -Is). Neu abfragen: sudo ./install.sh --neu"
    for kv in "WERKBANK_HOSTNAME=$HOST" "KEYCLOAK_ORIGIN=$KC" "KEYCLOAK_REALM=$REALM" "ADMIN_USERS=$USERS" \
              "ADMIN_CIDR=$ADMIN_NET" "ALLOW_CIDR=$ALLOW_NET" "PROXY_URL=" "NO_PROXY_EXTRA=$NOPROXY" \
              "CRYPTO_MIN_RSA=$RSA" "NTP_SERVERS=$NTP" "CA_FILE=$CA" "TLS_CERT=$CERT" "TLS_KEY=$KEY" "BACKUP_AGE_RECIPIENT=$AGE" \
              "BACKUP_MODE=$BMODE" "BACKUP_MODE_REASON=$BREASON" "RECORDING_MAX_MB=$RECMB" \
              "COCKPIT=$(sed -n 's/^COCKPIT=//p' /etc/werkbank/hardening.env 2>/dev/null | tail -n1)" \
              "COCKPIT_CIDR=$(sed -n 's/^COCKPIT_CIDR=//p' /etc/werkbank/hardening.env 2>/dev/null | tail -n1)"; do
      printf '%s=%q\n' "${kv%%=*}" "${kv#*=}"
    done
  } > "$CONF"
  chmod 600 "$CONF"
fi

[[ "$MODE" == update ]] || "${HERE}/install/werkbank-install.sh" "${EXTRA[@]}" "$CONF"

echo
# Keycloak nur, wenn noch nie eingerichtet oder das Einrichtungsskript neue Einstellungen mitbringt
MEM=/var/lib/werkbank-install/keycloak.env
M_SCRIPT=""
# shellcheck disable=SC1090
[[ -f "$MEM" ]] && source "$MEM"
now="$(sha256sum /srv/werkbank/app/scripts/keycloak-client.mjs 2>/dev/null | cut -c1-64)"
if [[ -n "$M_SCRIPT" && "$M_SCRIPT" == "$now" ]]; then
  echo "Keycloak ist eingerichtet und aktuell – keine Anmeldung nötig."
elif [[ -n "$M_SCRIPT" ]]; then
  echo "Die neue Version bringt Keycloak-Einstellungen mit (einmal Master-Admin-Kennwort nötig)."
  if yes_no "Jetzt übernehmen?"; then /srv/werkbank/app/install/keycloak-setup.sh
  else echo "Später:  sudo /srv/werkbank/app/install/keycloak-setup.sh"; fi
elif yes_no "Keycloak jetzt einrichten (einmalig, braucht ein Master-Admin-Konto des Keycloak)?"; then
  /srv/werkbank/app/install/keycloak-setup.sh
else
  echo "Später:  sudo /srv/werkbank/app/install/keycloak-setup.sh"
fi
