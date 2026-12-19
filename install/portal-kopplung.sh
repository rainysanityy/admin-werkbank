#!/usr/bin/env bash
# =============================================================================
#  Kopplung mit dem Service-Portal einschalten (Lager im Ticket, optional TLS-Zertifikat).
#
#    sudo /srv/werkbank/app/install/portal-kopplung.sh             # einschalten / IP ändern
#    sudo /srv/werkbank/app/install/portal-kopplung.sh --secret    # Client-Secret noch einmal zeigen
#    sudo /srv/werkbank/app/install/portal-kopplung.sh --keycloak  # Dienstkonto in Keycloak neu einrichten
#    sudo /srv/werkbank/app/install/portal-kopplung.sh --aus       # abschalten
#
#  Ablauf:
#    1. fragt die IP des Portal-Servers (nur sie darf /api/integration/ aufrufen)
#    2. setzt INTEGRATION_ENABLED=1 und INTEGRATION_ALLOW_CIDR in .env
#    3. legt in Keycloak das Dienstkonto servicerequest-werkbank (Rolle werkbank-integration,
#       Audience werkbank-api) an – über install/keycloak-setup.sh, einmal Master-Admin-Kennwort
#    4. startet Backend und Proxy neu und zeigt das Client-Secret für das Portal
#  Danach auf dem Portal-Server (als srp in /srv/srp/app): ./scripts/werkbank-kopplung.sh
# =============================================================================
set -euo pipefail
APP_DIR="${APP_DIR:-/srv/werkbank/app}"
ENVF="${APP_DIR}/.env"
SECRET="${APP_DIR}/secrets/servicerequest_werkbank_secret"
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo ausführen"; exit 1; }
[[ -f "$ENVF" ]] || { echo "${ENVF} fehlt – zuerst ./install.sh"; exit 1; }
command -v werkbank-ctl >/dev/null || { echo "werkbank-ctl fehlt – zuerst ./install.sh"; exit 1; }

b()    { printf '\033[1m%s\033[0m' "$*"; }
ok()   { printf '\033[1;32m✓\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!\033[0m %s\n' "$*"; }
envval() { sed -n "s/^$1=//p" "$ENVF" | tail -n1; }
set_env() { # KEY VALUE – ersetzt oder ergänzt; Eigentümer und Rechte der Datei bleiben
  local tmp; tmp="$(mktemp)"
  awk -v k="$1" -v v="$2" 'BEGIN{d=0} $0 ~ "^"k"=" {print k"="v; d=1; next} {print} END{if(!d) print k"="v}' "$ENVF" > "$tmp"
  cat "$tmp" > "$ENVF"; rm -f "$tmp"
}
show_secret() {
  [[ -s "$SECRET" ]] || { warn "Noch kein Client-Secret – sudo $0 --keycloak"; return 1; }
  echo
  echo "$(b 'Client-Secret für das Portal') (nur für ./scripts/werkbank-kopplung.sh dort, nirgends sonst ablegen):"
  echo
  echo "    $(tr -d '[:space:]' < "$SECRET")"
  echo
}
restart() {
  # neue Einstellungen aus .env in die Units übernehmen, dann Backend und Proxy neu starten
  werkbank-ctl quadlet-ctl units >/dev/null
  werkbank-ctl restart backend proxy >/dev/null
  for _ in $(seq 1 30); do
    sleep 2
    [[ "$(werkbank-ctl quadlet-ctl health backend 2>/dev/null)" == healthy ]] && { ok "Backend und Proxy neu gestartet"; return 0; }
  done
  warn "Backend ist noch nicht healthy – sudo werkbank-ctl logs -n 50 backend"
}

case "${1:-}" in
  --secret) show_secret; exit ;;
  --aus)
    set_env INTEGRATION_ENABLED 0; set_env INTEGRATION_ALLOW_CIDR 127.0.0.1/32
    restart
    ok "Kopplung aus. Im Portal danach: ./scripts/werkbank-kopplung.sh --aus"
    echo "  Dienstkonto in Keycloak bleibt bestehen (bei Bedarf: Clients → servicerequest-werkbank → deaktivieren)."
    exit 0 ;;
  --keycloak) FORCE_KC=1 ;;
  "") FORCE_KC=0 ;;
  *) sed -n '2,18p' "$0"; exit 2 ;;
esac

echo "$(b 'Kopplung Admin-Werkbank ↔ Service-Portal')"
echo
# Vorschlag: IP des Portals = IP des Keycloak-Hosts (Keycloak läuft auf dem Portal-Server)
kc_host="$(envval KEYCLOAK_ORIGIN)"; kc_host="${kc_host#https://}"; kc_host="${kc_host%%[:/]*}"
cur="$(envval INTEGRATION_ALLOW_CIDR)"; [[ "$cur" == 127.0.0.1/32 ]] && cur=""
guess="${cur%/32}"
[[ -n "$guess" ]] || guess="$(getent ahostsv4 "$kc_host" 2>/dev/null | awk 'NR==1{print $1}')"
read -rp "$(b "IP-Adresse des Portal-Servers") (${kc_host})${guess:+ [$guess]}: " ip
ip="${ip:-$guess}"
[[ "$ip" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}(/(3[0-2]|[12]?[0-9]))?$ ]] || { echo "Bitte eine IPv4-Adresse angeben, z. B. 10.1.2.3"; exit 1; }
[[ "$ip" == */* ]] || ip="${ip}/32"

set_env INTEGRATION_ENABLED 1
set_env INTEGRATION_ALLOW_CIDR "$ip"
ok ".env: INTEGRATION_ENABLED=1, INTEGRATION_ALLOW_CIDR=${ip}"

# Dienstkonto in Keycloak (keycloak-setup.sh liest INTEGRATION_ENABLED aus .env und legt es mit an)
if [[ "$FORCE_KC" == 1 || ! -s "$SECRET" ]] || grep -q CHANGE_ME "$SECRET" 2>/dev/null; then
  echo
  echo "Jetzt wird das Dienstkonto servicerequest-werkbank in Keycloak angelegt (Master-Admin-Anmeldung)."
  "${APP_DIR}/install/keycloak-setup.sh"
else
  ok "Dienstkonto ist schon eingerichtet (neu: sudo $0 --keycloak)"
fi
restart

# Welche CA braucht das Portal? Ausgeliefertes Zertifikat der Werkbank ansehen
host="$(envval WERKBANK_HOSTNAME)"
port="$(envval PROXY_HTTPS_PORT)"; port="${port:-8443}"
pem="$(openssl s_client -connect "127.0.0.1:${port}" -servername "$host" -showcerts </dev/null 2>/dev/null | sed -n '/BEGIN CERT/,/END CERT/p' || true)"
if [[ -n "$pem" ]]; then
  subj="$(openssl x509 -noout -subject -nameopt RFC2253 <<< "$pem" | sed 's/^subject=//')"
  iss="$(openssl x509 -noout -issuer -nameopt RFC2253 <<< "$pem" | sed 's/^issuer=//')"
  if [[ "$subj" == "$iss" ]]; then
    out=/root/werkbank-ca-fuer-portal.pem
    openssl x509 <<< "$pem" > "$out"
    warn "Die Werkbank nutzt noch ein selbstsigniertes Zertifikat. Das Portal muss genau diesem vertrauen:"
    echo "    ${out} auf den Portal-Server kopieren und dort bei 'CA-Datei' angeben."
    echo "    Besser: echtes Zertifikat einspielen (Einstellungen → Zertifikat), dann genügt dort der Vorschlag."
  else
    ok "Zertifikat der Werkbank ausgestellt von: ${iss}"
    echo "    Im Portal-Skript bei 'CA-Datei' den Vorschlag übernehmen, wenn der Portal-Server dieser CA vertraut."
  fi
fi

show_secret
cat <<EOF
$(b 'Weiter auf dem Portal-Server') (als srp in /srv/srp/app, nach dem Update auf den aktuellen Stand):
    ./scripts/werkbank-kopplung.sh
    Adresse der Werkbank: https://${host}

TLS: Im Portal-Skript die Frage zum Zertifikat mit J beantworten (oder ./scripts/werkbank-kopplung.sh --zertifikat).
     Danach neues Portal-Zertifikat hier in den Tresor laden – die Werkbank rollt es selbst aus.
Prüfen: Protokoll der Werkbank zeigt Zugriffe als 'dienst:service-account-servicerequest-werkbank'.
EOF
