#!/usr/bin/env bash
# =============================================================================
#  Admin-Werkbank – Installation auf AlmaLinux 10 (Minimal, frisch installiert, nur dnf-Proxy).
#  Fedora Server geht weiterhin (Übergang).
#
#  sudo ./install/werkbank-install.sh /root/werkbank-install.conf
#
#  Ablauf (jeder Schritt ist wiederholbar; das Skript kann nach einem Fehler einfach
#  erneut gestartet werden, fertige Schritte werden übersprungen):
#    1  Vorprüfung (root, AlmaLinux/Fedora, Konfiguration, SSH-Schlüssel der Admins)
#    2  Proxy übernehmen (aus der Konfiguration oder /etc/dnf/dnf.conf) und testen
#    3  Interne CA in den Vertrauensspeicher des Hosts
#    4  Host härten (fedora-hardening/scripts/harden.sh, inkl. rootless Podman)
#    5  Anwendung nach /srv/werkbank/app kopieren (Dienstkonto werkbank)
#    6  .env schreiben, Secrets erzeugen
#    7  TLS-Zertifikat einspielen oder vorläufig selbst signieren
#    8  Images bauen (podman build), Quadlet-Units erzeugen, starten, auf "healthy" warten
#
#  Optionen:
#    --redo-hardening   Schritt 4 erneut ausführen (z. B. nach Änderung von ADMIN_CIDR)
#    --update           nur Schritte 5–8 (neue Version einspielen; .env/Secrets/Zertifikat bleiben)
#
#  Danach (nicht automatisiert, weil Personen beteiligt sind):
#    install/keycloak-setup.sh               – Rollen/Clients im zentralen Keycloak
#    werkbank-ctl ./scripts/openbao-init.sh  – mit den fünf Schlüsselverwahrenden
#    Neustart des Servers (Kernel-Bootparameter der Härtung)
# =============================================================================
set -euo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"
STATE=/var/lib/werkbank-install
LOG=/var/log/werkbank-install.log
WB_USER=werkbank
APP_DIR=/srv/werkbank/app

CONF="" REDO_HARDEN=no UPDATE=no
for a in "$@"; do
  case "$a" in
    --redo-hardening) REDO_HARDEN=yes ;;
    --update) UPDATE=yes ;;
    -h|--help) sed -n '2,27p' "$0"; exit 0 ;;
    -*) echo "Unbekannte Option: $a"; exit 2 ;;
    *) CONF="$a" ;;
  esac
done

step() { printf '\n\033[1;35m[%s] %s\033[0m\n' "$1" "$2"; }
ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*"; }
die()  { printf '   \033[31m✗ %s\033[0m\n' "$*"; exit 1; }
done_mark() { install -d -m 0700 "$STATE"; date -Is > "${STATE}/$1"; }
is_done() { [[ -f "${STATE}/$1" ]]; }

# -----------------------------------------------------------------------------
step 1 "Vorprüfung"
[[ $EUID -eq 0 ]] || die "Bitte als root ausführen (sudo)."
# shellcheck disable=SC1091
OS_ID="$(. /etc/os-release && echo "${ID:-}")"; OS_VER="$(. /etc/os-release && echo "${VERSION_ID:-0}")"
case "$OS_ID" in
  almalinux|rocky|rhel) [[ "${OS_VER%%.*}" -ge 10 ]] || die "AlmaLinux ab Version 10 nötig (gefunden: ${OS_VER})." ;;
  fedora) ;;
  *) die "Nur für AlmaLinux 10 (bzw. Rocky/RHEL 10) oder Fedora Server vorgesehen." ;;
esac
[[ -f "${SRC}/docker-compose.yml" && -x "${SRC}/fedora-hardening/scripts/harden.sh" ]] \
  || die "Skript aus dem entpackten Werkbank-Ordner starten (docker-compose.yml fehlt)."
[[ -n "$CONF" ]] || die "Konfigurationsdatei angeben: $0 /root/werkbank-install.conf"
[[ -f "$CONF" ]] || die "Konfiguration ${CONF} nicht gefunden (Vorlage: install/install.conf.example)."
[[ "$(stat -c %u "$CONF")" == 0 ]] || die "${CONF} muss root gehören (chown root: ${CONF})."
(( 8#$(stat -c %a "$CONF") & 8#022 )) && die "${CONF} darf nur für root schreibbar sein (chmod 600 ${CONF})."
exec > >(tee -a "$LOG") 2>&1
echo "=== $(date -Is) werkbank-install aus ${SRC} ==="

# shellcheck disable=SC1090
source "$CONF"
: "${WERKBANK_HOSTNAME:?fehlt in der Konfiguration}" "${KEYCLOAK_ORIGIN:?fehlt in der Konfiguration}"
KEYCLOAK_REALM="${KEYCLOAK_REALM:-itportal}"
ADMIN_USERS="${ADMIN_USERS:-}" ADMIN_CIDR="${ADMIN_CIDR:-all}" ALLOW_CIDR="${ALLOW_CIDR:-all}"
PROXY_URL="${PROXY_URL:-}" NO_PROXY_EXTRA="${NO_PROXY_EXTRA:-}" CRYPTO_MIN_RSA="${CRYPTO_MIN_RSA:-}"
CA_FILE="${CA_FILE:-}" BW_PKI_CA="${BW_PKI_CA:-1}" TLS_CERT="${TLS_CERT:-}" TLS_KEY="${TLS_KEY:-}"
NTP_SERVERS="${NTP_SERVERS:-}" LOG_SERVER="${LOG_SERVER:-}" BACKUP_AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
BACKUP_MODE="${BACKUP_MODE:-}" BACKUP_MODE_REASON="${BACKUP_MODE_REASON:-}" RECORDING_MAX_MB="${RECORDING_MAX_MB:-}"
[[ "$BACKUP_MODE" =~ ^(app|vm)?$ ]] || die "BACKUP_MODE muss app oder vm sein (oder leer)."
[[ "$RECORDING_MAX_MB" =~ ^[0-9]{0,7}$ ]] || die "RECORDING_MAX_MB muss eine Zahl sein (oder leer)."
LOG_CLIENT_PAKET="${LOG_CLIENT_PAKET:-}"
STATUS_ALLOW_CIDR="${STATUS_ALLOW_CIDR:-}" SHARE_ALLOW_CIDR="${SHARE_ALLOW_CIDR:-}"
AGENT_ALLOW_CIDR="${AGENT_ALLOW_CIDR:-}" SSH_ALLOW_CIDR="${SSH_ALLOW_CIDR:-}"
COCKPIT="${COCKPIT:-no}" COCKPIT_CIDR="${COCKPIT_CIDR:-all}"
HARDENED_MALLOC="${HARDENED_MALLOC:-}"   # leer = wie bisher (Standard: an), no = aus
RDP_ALLOW_CIDR="${RDP_ALLOW_CIDR:-}" RDP_SECURITY="${RDP_SECURITY:-}"
# Bastion-Cluster (ha/werkbank-ha.sh): leer = Einzelserver
HA_ROLLE="${HA_ROLLE:-}" HA_PAKET="${HA_PAKET:-}"
[[ -z "$HA_ROLLE" || "$HA_ROLLE" =~ ^(knoten1|knoten2)$ ]] || die "HA_ROLLE muss leer, knoten1 oder knoten2 sein (Zeuge: ha/werkbank-ha.sh)."
[[ "$HA_ROLLE" != knoten2 || -s /etc/pki/werkbank-ha/knoten.pem || -r "$HA_PAKET" ]] \
  || die "knoten2 braucht das Paket von knoten1: dort 'sudo werkbank-ha paket knoten2', Datei kopieren, HA_PAKET=/tmp/werkbank-ha-knoten2.tar.gz setzen."

[[ "$WERKBANK_HOSTNAME" =~ ^[A-Za-z0-9.-]+$ && "$WERKBANK_HOSTNAME" != *example* ]] \
  || die "WERKBANK_HOSTNAME ist leer, ungültig oder noch der Beispielwert."
[[ "$KEYCLOAK_ORIGIN" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ && "$KEYCLOAK_ORIGIN" != *example* ]] \
  || die "KEYCLOAK_ORIGIN muss https://host sein (ohne /auth, kein Beispielwert)."
cidr_ok() { [[ "$1" == all || "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]]; }
cidr_ok "$ADMIN_CIDR" || die "ADMIN_CIDR muss ein Netz (10.10.0.0/24) oder 'all' sein."
cidr_ok "$ALLOW_CIDR" || die "ALLOW_CIDR muss ein Netz (10.10.0.0/24) oder 'all' sein."
# Nicht kritische Angaben: ungültige oder Beispielwerte werden übergangen (Warnung + Hinweis am Ende),
# die Installation bzw. das Update läuft weiter.
HINTS=()
if [[ -n "$BACKUP_AGE_RECIPIENT" && ! "$BACKUP_AGE_RECIPIENT" =~ ^age1[0-9a-z]{58}$ ]]; then
  warn "BACKUP_AGE_RECIPIENT ist kein gültiger age-Schlüssel (age1…) – wird ignoriert."
  HINTS+=("BACKUP_AGE_RECIPIENT in ${CONF} ist ungültig (Beispielwert?) und wurde ignoriert. Echten Schlüssel (age1…) eintragen oder Zeile leeren.")
  BACKUP_AGE_RECIPIENT=""
fi
if [[ -n "$LOG_SERVER" && ( ! "$LOG_SERVER" =~ ^[A-Za-z0-9.-]+(:[0-9]{1,5})?$ || "$LOG_SERVER" =~ (deine|firma\.|example|beispiel) ) ]]; then
  warn "LOG_SERVER '${LOG_SERVER}' ist kein gültiger Log-Server – wird ignoriert (lokale Protokolle bleiben)."
  HINTS+=("LOG_SERVER in ${CONF} ist ungültig und wurde ignoriert. Format host oder host:port (z. B. logserver.firma.local, Port 6514) oder Zeile leeren.")
  LOG_SERVER=""
fi
# Zeitserver: leer oder nur Beispielwerte (z. B. dc01.deine.domäne) = interne Standard-Zeitserver.
# Beispielwerte werden in der Konfiguration gleich ersetzt, damit sie dort nicht stehen bleiben.
DEFAULT_NTP_SERVERS="11.192.113.138 158.32.128.47"
ntp_ok=() ntp_bad=() NTP_CHANGED=no
if [[ ! "$NTP_SERVERS" =~ ^[[:space:]]*(oeffentlich|öffentlich|public|fedora)[[:space:]]*$ ]]; then
  for s in $NTP_SERVERS; do
    if [[ "$s" =~ ^[A-Za-z0-9.-]+$ && ! "$s" =~ (deine|firma|example|beispiel) ]]; then ntp_ok+=("$s"); else ntp_bad+=("$s"); fi
  done
  if (( ${#ntp_bad[@]} )); then
    warn "NTP_SERVERS: Beispielwert ${ntp_bad[*]} übergangen."
    if (( ! ${#ntp_ok[@]} )); then
      sed -i -E "s|^NTP_SERVERS=.*|NTP_SERVERS=\"${DEFAULT_NTP_SERVERS}\"|" "$CONF" \
        && ok "NTP_SERVERS in ${CONF} auf die internen Zeitserver gesetzt: ${DEFAULT_NTP_SERVERS}"
    fi
  fi
  NTP_SERVERS="${ntp_ok[*]}"
  [[ -n "$NTP_SERVERS" ]] || NTP_SERVERS="$DEFAULT_NTP_SERVERS"
  # geänderte Zeitserver gegenüber dem System: Härtung muss die chrony-Quellen neu schreiben
  ntp_now="$(sed -n 's/^[[:space:]]*server[[:space:]]\+\([^[:space:]]*\).*/\1/p' /etc/chrony.d/90-werkbank-sources.conf 2>/dev/null | tr '\n' ' ' | sed 's/ $//' || true)"   # fehlt auf einem frischen Server
  [[ "$ntp_now" == "$NTP_SERVERS" ]] || NTP_CHANGED=yes
fi
NTP_SERVERS_RAW="$NTP_SERVERS"
for f in "$CA_FILE" "$TLS_CERT" "$TLS_KEY"; do [[ -z "$f" || -r "$f" ]] || die "Datei ${f} nicht lesbar."; done
[[ -n "$TLS_CERT" && -z "$TLS_KEY" || -z "$TLS_CERT" && -n "$TLS_KEY" ]] && die "TLS_CERT und TLS_KEY nur gemeinsam angeben."

if [[ "$UPDATE" == no ]]; then
  [[ -n "$ADMIN_USERS" && "$ADMIN_USERS" != *vorname.nachname* ]] || die "ADMIN_USERS mit den echten Admin-Konten füllen."
  for u in $ADMIN_USERS; do
    id "$u" &>/dev/null || die "Konto ${u} existiert nicht (useradd -m -G wheel ${u})."
    h="$(getent passwd "$u" | cut -d: -f6)"
    [[ -s "${h}/.ssh/authorized_keys" ]] \
      || die "${u} hat keinen SSH-Schlüssel (${h}/.ssh/authorized_keys). Nach der Härtung ist nur Schlüssel-Login möglich."
  done
  ok "Admin-Konten mit SSH-Schlüssel: ${ADMIN_USERS}"
fi
ok "Konfiguration geprüft (${WERKBANK_HOSTNAME}, Keycloak ${KEYCLOAK_ORIGIN}/auth, Realm ${KEYCLOAK_REALM})"

# -----------------------------------------------------------------------------
step 2 "Proxy"
if [[ -z "$PROXY_URL" ]]; then
  PROXY_URL="$(sed -n 's/^[[:space:]]*proxy[[:space:]]*=[[:space:]]*//p' /etc/dnf/dnf.conf | tail -n1 | tr -d '[:space:]')"
  if [[ -n "$PROXY_URL" ]]; then
    [[ "$PROXY_URL" =~ ^https?:// ]] || PROXY_URL="http://${PROXY_URL}"
    PROXY_URL="${PROXY_URL%/}"
    if grep -qE '^[[:space:]]*proxy_username' /etc/dnf/dnf.conf; then
      die "dnf nutzt einen Proxy mit Anmeldung. PROXY_URL=http://benutzer:kennwort@host:port in ${CONF} setzen."
    fi
    ok "Proxy aus /etc/dnf/dnf.conf übernommen: ${PROXY_URL}"
  else
    warn "Kein Proxy gefunden – direkter Internetzugang wird angenommen."
  fi
else
  ok "Proxy aus der Konfiguration: ${PROXY_URL%%://*}://…@${PROXY_URL##*@}"
fi
NO_PROXY_LIST="localhost,127.0.0.1,::1,.local,proxy,frontend,backend,db,openbao,sshgw,rdpgw,guacd${NO_PROXY_EXTRA:+,${NO_PROXY_EXTRA}}"
kc_host="${KEYCLOAK_ORIGIN#https://}"; kc_host="${kc_host%%:*}"
[[ ",${NO_PROXY_LIST}," == *",${kc_host},"* ]] || NO_PROXY_LIST="${NO_PROXY_LIST},${kc_host}"
if [[ -n "$PROXY_URL" ]]; then
  export http_proxy="$PROXY_URL" https_proxy="$PROXY_URL" HTTP_PROXY="$PROXY_URL" HTTPS_PROXY="$PROXY_URL"
  export no_proxy="$NO_PROXY_LIST" NO_PROXY="$NO_PROXY_LIST"
fi

# -----------------------------------------------------------------------------
step 3 "Interne CA"
# Mitgelieferte CA-Kette der Bw-PKI (PCA3), mit der der zentrale Keycloak signiert ist –
# immer (auch bei --update), damit Backend und install/keycloak-setup.sh ihr vertrauen.
# Abschalten mit BW_PKI_CA=0. Eigene CAs (z. B. TLS-Inspektion des Proxys) zusätzlich über CA_FILE.
ANCHORS=/etc/pki/ca-trust/source/anchors
if [[ "${BW_PKI_CA:-1}" != 0 ]]; then
  [[ -s "${SRC}/install/ca/bw-pki-pca3.pem" ]] || die "${SRC}/install/ca/bw-pki-pca3.pem fehlt – Paket unvollständig."
  install -m 0644 -o root -g root "${SRC}/install/ca/bw-pki-pca3.pem" "${ANCHORS}/werkbank-bw-pki-pca3.pem"
  restorecon -F "${ANCHORS}/werkbank-bw-pki-pca3.pem" 2>/dev/null || true
  ok "CA-Kette der Bw-PKI (PCA3) in den Vertrauensspeicher übernommen"
else
  rm -f "${ANCHORS}/werkbank-bw-pki-pca3.pem"
  warn "BW_PKI_CA=0 – mitgelieferte Bw-PKI-Kette nicht installiert."
fi
if [[ -n "$CA_FILE" ]]; then
  grep -q 'BEGIN CERTIFICATE' "$CA_FILE" || die "${CA_FILE} enthält kein PEM-Zertifikat."
  install -m 0644 -o root -g root "$CA_FILE" "${ANCHORS}/werkbank-internal-ca.pem"
  restorecon -F "${ANCHORS}/werkbank-internal-ca.pem" 2>/dev/null || true
  ok "Zusätzliche CA aus ${CA_FILE} in den Vertrauensspeicher übernommen"
fi
update-ca-trust extract

# TLS-Inspektion und schwache Server-Schlüssel erkennen: Die BSI-Crypto-Policy der Härtung lehnt
# RSA < 3072 ab. Proxys mit TLS-Inspektion (und manche öffentlichen Dienste) nutzen RSA 2048 –
# dann brechen curl, dnf und git nach der Härtung ab. Deshalb VOR der Härtung prüfen.
proxy_hp=""
if [[ -n "$PROXY_URL" ]]; then proxy_hp="${PROXY_URL#*://}"; proxy_hp="${proxy_hp%/}"; [[ "$proxy_hp" == *@* ]] && proxy_hp="-"; fi
weak=() issuers=()
if [[ "$proxy_hp" != "-" ]]; then
  for h in registry-1.docker.io quay.io registry.npmjs.org; do
    pem="$(timeout 20 openssl s_client ${proxy_hp:+-proxy "$proxy_hp"} -connect "${h}:443" -servername "$h" \
             -cipher 'DEFAULT:@SECLEVEL=0' </dev/null 2>/dev/null | openssl x509 2>/dev/null || true)"
    [[ -n "$pem" ]] || continue
    txt="$(openssl x509 -noout -text <<<"$pem" 2>/dev/null || true)"
    iss="$(openssl x509 -noout -issuer <<<"$pem" 2>/dev/null | sed 's/^issuer= *//')"
    issuers+=("$iss")
    bits="$(sed -n 's/.*Public-Key: (\([0-9]*\) bit).*/\1/p' <<<"$txt" | head -n1)"
    if grep -q 'rsaEncryption' <<<"$txt" && [[ -n "$bits" && "$bits" -lt 3072 ]]; then weak+=("${h}: RSA ${bits} bit, ausgestellt von ${iss}"); fi
  done
fi
if [[ ${#issuers[@]} -ge 2 && "$(printf '%s\n' "${issuers[@]}" | sort -u | wc -l)" == 1 ]]; then
  warn "Alle Zertifikate stammen von ${issuers[0]} – der Proxy bricht TLS auf (TLS-Inspektion). Dessen CA muss in CA_FILE stehen."
fi
if [[ ${#weak[@]} -gt 0 ]]; then
  for w in "${weak[@]}"; do warn "$w"; done
  if [[ -z "$CRYPTO_MIN_RSA" ]]; then
    CRYPTO_MIN_RSA=2048
    if grep -qE '^CRYPTO_MIN_RSA=' "$CONF"; then sed -i 's/^CRYPTO_MIN_RSA=.*/CRYPTO_MIN_RSA=2048/' "$CONF"; else echo 'CRYPTO_MIN_RSA=2048' >> "$CONF"; fi
    warn "Die BSI-Crypto-Policy (RSA ≥ 3072) würde diese Verbindungen sperren → Ausnahme CRYPTO_MIN_RSA=2048 gesetzt und in ${CONF} gespeichert (dokumentierte Abweichung, siehe Härtung)."
  fi
fi
# Ausnahme sofort wirksam machen, falls eine frühere (abgebrochene) Härtung die strenge Policy schon gesetzt hat
if [[ "$CRYPTO_MIN_RSA" == 2048 ]] && command -v update-crypto-policies >/dev/null; then
  cur="$(update-crypto-policies --show 2>/dev/null || true)"
  if [[ "$cur" == BSI* || "$cur" == *NO-SHA1* ]] && [[ "$cur" != *WBRSA* ]]; then
    install -d -m 0755 /etc/crypto-policies/policies/modules
    printf 'min_rsa_size = 2048\nmin_dh_size = 2048\n' > /etc/crypto-policies/policies/modules/WBRSA.pmod
    chmod 0644 /etc/crypto-policies/policies/modules/WBRSA.pmod
    update-crypto-policies --set "${cur}:WBRSA" >/dev/null && ok "Crypto-Policy ${cur}:WBRSA aktiv (RSA 2048 erlaubt)"
  fi
fi

# Erreichbarkeit (vor der Härtung, damit Fehler früh auffallen)
reach() { curl -fs -o /dev/null --max-time 20 --retry 1 "$1"; }
for u in https://registry-1.docker.io/v2/ https://registry.npmjs.org/ https://quay.io/v2/; do
  if reach "$u" || [[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$u")" == 401 ]]; then ok "erreichbar: ${u%%/v2/*}"
  else
    err="$(curl -sS -o /dev/null --max-time 20 "$u" 2>&1 || true)"
    case "$err" in
      *"too weak"*|*"too small"*) die "nicht erreichbar: ${u} – Schlüssel zu schwach für die Crypto-Policy. In ${CONF} CRYPTO_MIN_RSA=2048 setzen und erneut starten." ;;
      *"local issuer"*|*"self-signed"*|*"self signed"*) die "nicht erreichbar: ${u} – Zertifikat nicht vertrauenswürdig. Der Proxy bricht TLS auf: seine CA als PEM in CA_FILE (${CONF}) eintragen." ;;
      *) die "nicht erreichbar: ${u} – ${err:-keine Antwort}. Proxy/Firewall prüfen." ;;
    esac
  fi
done
code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "${KEYCLOAK_ORIGIN}/auth/realms/${KEYCLOAK_REALM}/.well-known/openid-configuration" || true)"
if [[ "$code" == 200 ]]; then ok "Keycloak erreichbar (Realm ${KEYCLOAK_REALM})"
else warn "Keycloak antwortet nicht mit 200 (HTTP ${code:-keine Verbindung}). Firewall, DNS, NO_PROXY_EXTRA und CA_FILE prüfen – Installation läuft weiter."; fi

# -----------------------------------------------------------------------------
step 4 "Host härten (dauert 5–15 Minuten)"
# Nur die Zeitserver nachziehen, wenn die Härtung sonst übersprungen wird (Update ohne --redo-hardening)
apply_ntp() {
  [[ "$NTP_CHANGED" == yes && -n "$NTP_SERVERS" ]] || return 0
  command -v chronyc >/dev/null || dnf -y -q install chrony >/dev/null || { warn "chrony fehlt – Zeitserver nicht gesetzt"; return 0; }
  install -d -m 0755 /etc/chrony.d
  printf 'server %s iburst\n' $NTP_SERVERS > /etc/chrony.d/90-werkbank-sources.conf
  chmod 0644 /etc/chrony.d/90-werkbank-sources.conf
  restorecon /etc/chrony.d/90-werkbank-sources.conf 2>/dev/null || true
  grep -qE '^\s*(confdir|include)\s+/etc/chrony\.d' /etc/chrony.conf || printf '\n# Admin-Werkbank: zusätzliche Zeitquellen\nconfdir /etc/chrony.d\n' >> /etc/chrony.conf
  sed -i -E 's/^(pool|server)\s/# \1 /' /etc/chrony.conf
  systemctl enable --now chronyd >/dev/null 2>&1; systemctl restart chronyd && ok "Zeitserver gesetzt: ${NTP_SERVERS}" || warn "chronyd konnte nicht neu starten"
}
# Log-Weiterleitung auch bei --update bzw. ohne erneute Härtung einrichten/aktualisieren (nicht kritisch)
apply_log() {
  [[ -n "$LOG_SERVER" ]] || return 0
  local lc=(--server "$LOG_SERVER"); [[ -n "$LOG_CLIENT_PAKET" ]] && lc+=(--paket "$LOG_CLIENT_PAKET")
  if bash "${SRC}/frontend/public/agent/werkbank-log-client.sh" "${lc[@]}"; then ok "Log-Weiterleitung an ${LOG_SERVER} aktiv (TLS)"
  else
    warn "Log-Weiterleitung an ${LOG_SERVER} nicht eingerichtet – Protokolle bleiben lokal."
    HINTS+=("Log-Server: Zertifikatspaket fehlt. Auf dem Log-Server 'sudo logserver-ctl client-neu ${WERKBANK_HOSTNAME%%.*} <IP>' ausführen, Paket kopieren, in ${CONF} LOG_CLIENT_PAKET=<pfad> setzen und erneut mit --update (siehe README im Repo logserver).")
  fi
}
# hardened_malloc auch bei --update nachziehen (neue Version der Quelle, neu hinzugekommene Dienste)
apply_hmalloc() {
  if [[ "${HARDENED_MALLOC:-}" =~ ^(no|nein|0)$ ]]; then
    [[ -f /etc/hardened-malloc/aus ]] || "${SRC}/fedora-hardening/scripts/hardened-malloc.sh" --entfernen
  elif [[ -n "${HARDENED_MALLOC:-}" || ! -f /etc/hardened-malloc/aus ]]; then
    "${SRC}/fedora-hardening/scripts/hardened-malloc.sh" || warn "hardened_malloc nicht eingerichtet"
  fi
}
# Anwendungskontrolle (fapolicyd) und Honeypot-Datei auch bei --update nachziehen; ohne Angabe bleibt der bisherige Zustand
apply_sec() {
  local ak="${ANWENDUNGSKONTROLLE:-}" p
  install -d -m 0755 /etc/anwendungskontrolle; touch /etc/anwendungskontrolle/pfade
  for p in "$SRC" "$APP_DIR"; do
    if ! grep -qxF "$p" /etc/anwendungskontrolle/pfade; then printf '%s\n' "$p" >> /etc/anwendungskontrolle/pfade; fi
  done
  if [[ "$ak" =~ ^(aus|no|nein)$ ]]; then "${SRC}/fedora-hardening/scripts/anwendungskontrolle.sh" aus || true
  else "${SRC}/fedora-hardening/scripts/anwendungskontrolle.sh" einrichten "$ak" || warn "Anwendungskontrolle nicht eingerichtet"; fi
  if [[ "${KOEDER:-}" =~ ^(no|nein|0)$ ]]; then [[ -f /etc/werkbank-koeder/aus ]] || "${SRC}/fedora-hardening/scripts/koeder.sh" --entfernen
  elif [[ -n "${KOEDER:-}" || ! -f /etc/werkbank-koeder/aus ]]; then
    "${SRC}/fedora-hardening/scripts/koeder.sh" --einrichten || warn "Honeypot-Datei nicht eingerichtet"
  fi
}
if [[ "$UPDATE" == yes ]]; then
  ok "übersprungen (--update)"; apply_ntp; apply_log; apply_hmalloc; apply_sec
elif is_done harden && [[ "$REDO_HARDEN" == no ]]; then
  ok "bereits erledigt am $(cat "${STATE}/harden") (erneut: --redo-hardening)"; apply_ntp; apply_log; apply_hmalloc; apply_sec
else
  env ADMIN_USERS="$ADMIN_USERS" ADMIN_CIDR="$ADMIN_CIDR" WB_USER="$WB_USER" APP_DIR="$APP_DIR" \
      INSTALL_PODMAN=yes PROXY_URL="$PROXY_URL" NO_PROXY_EXTRA="${NO_PROXY_LIST}" \
      CRYPTO_MIN_RSA="$CRYPTO_MIN_RSA" NTP_SERVERS="$NTP_SERVERS_RAW" LOG_SERVER="$LOG_SERVER" LOG_CLIENT_PAKET="$LOG_CLIENT_PAKET" \
      COCKPIT="$COCKPIT" COCKPIT_CIDR="$COCKPIT_CIDR" HARDENED_MALLOC="$HARDENED_MALLOC" \
      ANWENDUNGSKONTROLLE="${ANWENDUNGSKONTROLLE:-}" KOEDER="${KOEDER:-}" \
      "${SRC}/fedora-hardening/scripts/harden.sh"
  done_mark harden
  ok "Härtung abgeschlossen (Protokoll: /var/log/werkbank-hardening.log)"
fi
if command -v chronyc >/dev/null; then
  for _ in 1 2 3 4 5 6; do n="$(chronyc -n sources 2>/dev/null | grep -c '^\^' || true)"; [[ "$n" -gt 0 ]] && break; sleep 5; done
  if [[ "${n:-0}" -eq 0 ]]; then
    warn "Keine Zeitquelle erreichbar (${NTP_SERVERS:-öffentliche}). UDP 123 zu den Zeitservern freigeben oder NTP_SERVERS in ${CONF} anpassen, dann erneut mit --redo-hardening."
  else ok "Zeitquellen: ${n}"; fi
fi

id "$WB_USER" &>/dev/null || die "Dienstkonto ${WB_USER} fehlt – Härtung (Schritt 4) nicht gelaufen?"
WB_UID="$(id -u "$WB_USER")"
WB_HOME="$(getent passwd "$WB_USER" | cut -d: -f6)"
# Proxy auch für Podman (Pulls und Builds laufen im Prozess des Dienstkontos, es gibt keinen Daemon)
WB_PROXY_ENV=()
[[ -n "$PROXY_URL" ]] && WB_PROXY_ENV=(HTTP_PROXY="$PROXY_URL" HTTPS_PROXY="$PROXY_URL" http_proxy="$PROXY_URL" \
  https_proxy="$PROXY_URL" NO_PROXY="$NO_PROXY_LIST" no_proxy="$NO_PROXY_LIST")
as_wb() {
  runuser -u "$WB_USER" -- env -i HOME="$WB_HOME" USER="$WB_USER" LOGNAME="$WB_USER" \
    PATH="${APP_DIR}/install:/usr/local/bin:/usr/bin:/usr/sbin:/bin:/sbin" XDG_RUNTIME_DIR="/run/user/${WB_UID}" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/${WB_UID}/bus" "${WB_PROXY_ENV[@]}" "$@"
}
# quadlet-ctl im Anwendungsordner (Dienste steuern wie früher docker compose)
qc() { as_wb bash -c 'cd "$1" && shift && exec ./install/quadlet-ctl "$@"' qc "$APP_DIR" "$@"; }
systemctl start "user@${WB_UID}.service" 2>/dev/null || true
for _ in $(seq 1 20); do [[ -S "/run/user/${WB_UID}/bus" ]] && break; sleep 1; done
# Bestandsserver mit rootless Docker: hier nicht auf Podman umstellen (Umstieg = neue VM + Umzug)
if rpm -q docker-ce &>/dev/null && [[ -d "${WB_HOME}/.local/share/docker/volumes" && ! -d "${WB_HOME}/.config/containers/systemd/werkbank" ]] \
   && [[ "${PODMAN_TROTZ_DOCKER:-no}" != yes ]]; then
  die "Dieser Server läuft noch mit Docker (Fedora). Die neue Version braucht AlmaLinux 10 + Podman: neue VM aufsetzen und umziehen (Installationsanleitung, Abschnitt \"Umstieg von Fedora/Docker auf AlmaLinux 10/Podman\"). Export hier: sudo ./ha/umzug-export.sh"
fi
as_wb podman info >/dev/null 2>&1 || die "Rootless Podman des Dienstkontos läuft nicht (Protokoll: /var/log/werkbank-hardening.log)."
ok "Rootless Podman bereit (${WB_USER}, UID ${WB_UID}, $(as_wb podman version --format '{{.Client.Version}}' 2>/dev/null))"
if [[ -n "$PROXY_URL" ]]; then
  # Test: Image über den Proxy laden (dieselbe Strecke wie der Build)
  if as_wb podman pull -q docker.io/library/node:22-alpine >/dev/null 2>&1; then ok "Docker Hub über den Proxy erreichbar (podman pull)"
  else warn "podman pull node:22-alpine fehlgeschlagen – Build wird es zeigen (Proxy-Freigabe für auth.docker.io, registry-1.docker.io, production.cloudflare.docker.com?)"; fi
fi

# -----------------------------------------------------------------------------
step 5 "Anwendung nach ${APP_DIR}"
install -d -m 0750 -o "$WB_USER" -g "$WB_USER" /srv/werkbank "$APP_DIR"
if [[ "$(realpath "$SRC")" != "$(realpath "$APP_DIR")" ]]; then
  # Reine Quellcode-Verzeichnisse vorher leeren: tar überschreibt nur, löscht aber nichts. Im Repo entfernte
  # Dateien (z. B. frühere Werkzeuge) blieben sonst im Ziel liegen und brächen den Build (tsc findet alte Importe).
  # Hier liegen keine Laufzeitdaten; .env, Secrets, config und Zertifikate sind nicht betroffen.
  for d in frontend/src frontend/public frontend/scripts backend/src backend/test backend/migrations \
           sshgw/src sshgw/test rdpgw/src rdpgw/test docs/src docs/screenshots docs/pdf docs/assets \
           proxy/entrypoint proxy/snippets proxy/templates; do
    if [[ -d "${SRC}/${d}" && -d "${APP_DIR}/${d}" ]]; then rm -rf -- "${APP_DIR:?}/${d}"; fi
  done
  # .env, Secrets, Zertifikate und Laufzeitdateien im Ziel bleiben unangetastet
  tar -C "$SRC" --exclude=./.git --exclude=./.env --exclude=./secrets --exclude=./config \
      --exclude=./proxy/certs --exclude=./.build-ca.pem --exclude='*/node_modules' \
      --exclude=./frontend/dist-demo --exclude=./frontend/dist-standalone -cf - . \
    | tar -C "$APP_DIR" --no-same-owner -xf -
fi
install -d -m 0700 -o "$WB_USER" -g "$WB_USER" "${APP_DIR}/proxy/certs"
chown -R "$WB_USER:$WB_USER" "$APP_DIR"
# Quellcode für alle lesbar machen (nicht Secrets, .env, Zertifikate): Nach der Härtung (umask 027) legt
# "git pull" geänderte Dateien mit 0640/0750 an. Im Image sind sie dann für die Container-Nutzer
# (nginx 101, node 65532) unlesbar – z. B. 403 auf /agent/, fehlende Migrationen. Schutz bleibt über /srv/werkbank (0750).
find "$APP_DIR" -mindepth 1 \( -path "${APP_DIR}/secrets" -o -path "${APP_DIR}/config" -o -path "${APP_DIR}/proxy/certs" \
  -o -path "${APP_DIR}/.env" -o -path "${APP_DIR}/.git" \) -prune -o -exec chmod a+rX,go-w {} +
chmod 0750 "$APP_DIR"
restorecon -RF "$APP_DIR" 2>/dev/null || true
install -m 0755 -o root -g root "${APP_DIR}/install/werkbank-ctl" /usr/local/sbin/werkbank-ctl
restorecon -F /usr/local/sbin/werkbank-ctl 2>/dev/null || true
# Anwendungskontrolle: neue/geänderte Python-Skripte und Programme der Anwendung in die Vertrauensliste
[[ -x /usr/local/sbin/anwendungskontrolle ]] && /usr/local/sbin/anwendungskontrolle vertrauen >/dev/null 2>&1 || true
ok "Dateien kopiert (Version $(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "${APP_DIR}/backend/package.json" | head -n1))"

if [[ "$HA_ROLLE" == knoten2 && -n "$HA_PAKET" && -r "$HA_PAKET" ]]; then
  "${SRC}/ha/werkbank-ha.sh" "$CONF" --nur-paket "$HA_PAKET"
fi

# -----------------------------------------------------------------------------
step 6 ".env und Secrets"
ENVF="${APP_DIR}/.env"
if [[ ! -f "$ENVF" ]]; then
  install -m 0600 -o "$WB_USER" -g "$WB_USER" "${APP_DIR}/.env.example" "$ENVF"
  ok ".env aus Vorlage angelegt"
else
  # neue Schlüssel aus der Vorlage ergänzen (Update), vorhandene Werte bleiben
  added=0
  while IFS= read -r l; do
    k="${l%%=*}"; [[ "$l" =~ ^[A-Z0-9_]+= ]] || continue
    grep -qE "^${k}=" "$ENVF" || { printf '%s\n' "$l" >> "$ENVF"; added=$((added + 1)); }
  done < "${APP_DIR}/.env.example"
  ok ".env vorhanden (${added} neue Einstellungen aus der Vorlage ergänzt)"
fi
set_env() { # KEY VALUE – ersetzt oder ergänzt, Wert wörtlich
  local tmp; tmp="$(mktemp)"
  awk -v k="$1" -v v="$2" 'BEGIN{d=0} $0 ~ "^"k"=" {print k"="v; d=1; next} {print} END{if(!d) print k"="v}' "$ENVF" > "$tmp"
  cat "$tmp" > "$ENVF"; rm -f "$tmp"
}
set_env WERKBANK_HOSTNAME "$WERKBANK_HOSTNAME"
set_env KEYCLOAK_ORIGIN "$KEYCLOAK_ORIGIN"
set_env KEYCLOAK_REALM "$KEYCLOAK_REALM"
set_env ALLOW_CIDR "$ALLOW_CIDR"
# Bind-Mount des Härtungsberichts muss existieren, sonst startet das Backend nicht
srd="$(sed -n 's/^SECURITY_REPORT_DIR=//p' "$ENVF" | tail -n1)"
[[ "$srd" == /* && ! -d "$srd" ]] && install -d -m 0755 "$srd"
# Vertrauensspeicher des Hosts (Fedora 41+: der alte Pfad /etc/pki/tls/certs/ca-bundle.crt fehlt teils)
for ca in /etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem /etc/pki/tls/certs/ca-bundle.crt; do
  [[ -s "$ca" ]] && { set_env CA_BUNDLE "$(realpath "$ca")"; break; }
done
set_env WERKBANK_VERSION "$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "${APP_DIR}/backend/package.json" | head -n1)"
set_env HTTP_PROXY "$PROXY_URL"; set_env HTTPS_PROXY "$PROXY_URL"
set_env NO_PROXY "$( [[ -n "$PROXY_URL" ]] && echo "$NO_PROXY_LIST" )"
[[ -n "$BACKUP_AGE_RECIPIENT" ]] && set_env BACKUP_AGE_RECIPIENT "$BACKUP_AGE_RECIPIENT"
# Sicherung und Aufzeichnungen: leer = Wert in der .env bleibt
if [[ -n "$BACKUP_MODE" ]]; then
  set_env BACKUP_MODE "$BACKUP_MODE"
  [[ "$BACKUP_MODE" == vm && -z "$BACKUP_MODE_REASON" ]] && BACKUP_MODE_REASON="Ganze VM wird täglich durch die zentrale Datensicherung gesichert"
  # in Anführungszeichen, weil backup.sh die .env als Shell einliest
  if [[ -z "$BACKUP_MODE_REASON" ]]; then set_env BACKUP_MODE_REASON ""
  else set_env BACKUP_MODE_REASON "\"$(tr -d '"`$\\' <<<"$BACKUP_MODE_REASON")\""; fi
fi
[[ -n "$RECORDING_MAX_MB" ]] && set_env RECORDING_MAX_MB "$RECORDING_MAX_MB"
[[ -n "$STATUS_ALLOW_CIDR" ]] && set_env STATUS_ALLOW_CIDR "$STATUS_ALLOW_CIDR"
[[ -n "$SHARE_ALLOW_CIDR" ]] && set_env SHARE_ALLOW_CIDR "$SHARE_ALLOW_CIDR"
# Patch-Agenten: ohne Angabe aus allen Netzen (Token je Server). Alte Standardwerte (127.0.0.1/32, IP-Pflicht) ablösen.
if [[ -n "$AGENT_ALLOW_CIDR" ]]; then set_env AGENT_ALLOW_CIDR "$AGENT_ALLOW_CIDR"
elif grep -qE '^AGENT_ALLOW_CIDR=(127\.0\.0\.1/32)?$' "$ENVF"; then set_env AGENT_ALLOW_CIDR all; fi
grep -qE '^PATCH_STRICT_IP=1$' "$ENVF" && [[ "${PATCH_STRICT_IP:-}" != 1 ]] && set_env PATCH_STRICT_IP 0
[[ -n "$SSH_ALLOW_CIDR" ]] && set_env SSH_ALLOW_CIDR "$SSH_ALLOW_CIDR"
[[ -n "$RDP_ALLOW_CIDR" ]] && set_env RDP_ALLOW_CIDR "$RDP_ALLOW_CIDR"
if [[ -n "$RDP_SECURITY" ]]; then
  [[ "$RDP_SECURITY" =~ ^(nla|tls|nla-ext)$ ]] || die "RDP_SECURITY muss nla, tls oder nla-ext sein."
  set_env RDP_SECURITY "$RDP_SECURITY"
fi
chown "$WB_USER:$WB_USER" "$ENVF"; chmod 0600 "$ENVF"
ok ".env geschrieben"

as_wb bash -c "cd '${APP_DIR}' && ./scripts/build-ca.sh && ./scripts/init-secrets.sh" | sed 's/^/   /'
ok "Secrets unter ${APP_DIR}/secrets (Verzeichnis 0700, nur ${WB_USER})"

if [[ -n "$HA_ROLLE" ]]; then
  "${SRC}/ha/werkbank-ha.sh" "$CONF" || die "Einrichtung des Bastion-Clusters fehlgeschlagen (Ausgabe oben)"
fi

# -----------------------------------------------------------------------------
step 7 "TLS-Zertifikat"
CERTS="${APP_DIR}/proxy/certs"
if [[ -n "$TLS_CERT" ]]; then
  pub_c="$(openssl x509 -in "$TLS_CERT" -noout -pubkey 2>/dev/null | sha256sum)"
  pub_k="$(openssl pkey -in "$TLS_KEY" -pubout 2>/dev/null | sha256sum)"
  [[ "$pub_c" == "$pub_k" ]] || die "TLS_CERT und TLS_KEY passen nicht zusammen."
  openssl x509 -in "$TLS_CERT" -noout -checkhost "$WERKBANK_HOSTNAME" | grep -q 'does match' \
    || warn "Zertifikat enthält ${WERKBANK_HOSTNAME} nicht im SAN."
  rm -f "${CERTS}/tls.crt" "${CERTS}/tls.key"
  install -m 0444 -o "$WB_USER" -g "$WB_USER" "$TLS_CERT" "${CERTS}/tls.crt"
  install -m 0444 -o "$WB_USER" -g "$WB_USER" "$TLS_KEY" "${CERTS}/tls.key"
  ok "Zertifikat eingespielt (gültig bis $(openssl x509 -in "$TLS_CERT" -noout -enddate | cut -d= -f2))"
elif [[ -s "${CERTS}/tls.crt" ]] && { ! openssl x509 -in "${CERTS}/tls.crt" -noout -subject 2>/dev/null | grep -q 'vorlaeufig' \
       || openssl x509 -in "${CERTS}/tls.crt" -noout -checkhost "$WERKBANK_HOSTNAME" 2>/dev/null | grep -q 'does match'; }; then
  ok "vorhandenes Zertifikat bleibt (Austausch: Einstellungen → Zertifikat)"
  openssl x509 -in "${CERTS}/tls.crt" -noout -checkhost "$WERKBANK_HOSTNAME" 2>/dev/null | grep -q 'does match' \
    || warn "Vorhandenes Zertifikat enthält ${WERKBANK_HOSTNAME} nicht im SAN – passendes unter Einstellungen → Zertifikat hochladen."
else
  as_wb bash -c "cd '${APP_DIR}' && ./scripts/gen-selfsigned-cert.sh '${WERKBANK_HOSTNAME}'" | sed 's/^/   /'
  warn "Vorläufig selbstsigniert – später unter Einstellungen → Zertifikat das PKI-Zertifikat (.p12) hochladen."
fi
restorecon -RF "$CERTS" 2>/dev/null || true

# -----------------------------------------------------------------------------
step 8 "Images bauen und starten (erster Build 5–15 Minuten)"
BUILD_LOG=/var/log/werkbank-build.log
if ! { qc build --pull && qc pull; } > "$BUILD_LOG" 2>&1; then
  tail -n 30 "$BUILD_LOG" | sed 's/^/   /'
  die "Build fehlgeschlagen – vollständige Ausgabe: ${BUILD_LOG} (Proxy? npm/Docker Hub/quay.io erreichbar?)"
fi
ok "Images gebaut (Ausgabe: ${BUILD_LOG})"
qc units | sed 's/^/   Unit: /'
ok "Quadlet-Units in ${WB_HOME}/.config/containers/systemd/werkbank (systemd-Benutzerdienste des Kontos ${WB_USER})"
# Netz mit geändertem Subnetz (z. B. WB_NET_PREFIX): Podman legt ein vorhandenes Netz nicht neu an –
# dann alle Dienste anhalten, Netz entfernen, beim Start entsteht es mit dem neuen Subnetz.
net_changed=()
for nf in "${WB_HOME}"/.config/containers/systemd/werkbank/*.network; do
  [[ -e "$nf" ]] || continue
  name="$(sed -n 's/^NetworkName=//p' "$nf")"; want="$(sed -n 's/^Subnet=//p' "$nf")"
  cur="$(as_wb podman network inspect -f '{{range .Subnets}}{{.Subnet}}{{end}}' "$name" 2>/dev/null || true)"
  [[ -n "$cur" && -n "$want" && "$cur" != "$want" ]] && net_changed+=("$name")
done
if (( ${#net_changed[@]} )); then
  qc down 2>&1 | sed 's/^/   /' || true
  for n in "${net_changed[@]}"; do as_wb podman network rm -f "$n" >/dev/null 2>&1 || true; done
  ok "Container-Netze geändert (${net_changed[*]}) – werden neu angelegt (Daten bleiben)"
fi
HA_LEADER=yes
if [[ -n "$HA_ROLLE" ]]; then
  # Cluster: OpenBao läuft immer, die Werkbank startet der Wächter – nur auf dem Knoten mit der Leader-Datenbank
  /usr/local/sbin/werkbank-ha ist-leader || HA_LEADER=no
  if [[ "$HA_LEADER" == yes ]]; then
    # Leader: alle Dienste (geänderte neu starten), Migrationen laufen dabei
    qc up 2>&1 | sed 's/^/   /'
  else
    qc up openbao 2>&1 | sed 's/^/   /'
  fi
  systemctl restart werkbank-ha-waechter
  if [[ "$HA_LEADER" == no ]]; then
    if grep -q 'leader running' <<<"$(/usr/local/sbin/werkbank-ha db-kurz 2>/dev/null)"; then
      ok "Dieser Knoten ist Kopie – die Werkbank läuft auf dem Partner (Zustand: sudo werkbank-ha status)"
    else
      warn "Noch keine Leader-Datenbank: etcd braucht 2 von 3 Stimmen. Jetzt den Zeugen einrichten:"
      warn "  sudo werkbank-ha paket zeuge   → Datei auf den Zeugen kopieren, dort ha/werkbank-ha.sh … --paket …"
      warn "Danach startet die Werkbank hier von selbst (Wächter). Zustand: sudo werkbank-ha status"
    fi
  fi
else
  qc up 2>&1 | sed 's/^/   /'
fi

printf '   warte auf die Dienste'
healthy=no
[[ "$HA_LEADER" == no ]] && healthy=yes
for _ in $(seq 1 60); do
  [[ "$healthy" == yes ]] && break
  # alle laufenden Dienste außer openbao (vor openbao-init.sh absichtlich unhealthy) müssen healthy sein
  pending=0
  while read -r svc st _; do
    [[ "$svc" == DIENST || "$svc" == openbao || "$svc" == migrate ]] && continue
    [[ "$st" == healthy || "$st" == none ]] || pending=$((pending + 1))
  done < <(qc ps 2>/dev/null)
  if [[ "$pending" == 0 ]]; then healthy=yes; break; fi
  printf '.'; sleep 5
done
echo
qc ps | sed 's/^/   /'
[[ "$healthy" == yes ]] || die "Nicht alle Dienste sind healthy. Logs: sudo werkbank-ctl logs <dienst>"
done_mark app
ok "Werkbank läuft: https://${WERKBANK_HOSTNAME}"

# Audit-Log von OpenBao täglich rotieren (scripts/openbao-audit-rotieren.sh); auch bei --update
sed "s/@WB_UID@/$(id -u "$WB_USER")/g" "${SRC}/install/systemd/werkbank-bao-audit.service" > /etc/systemd/system/werkbank-bao-audit.service
install -m 0644 "${SRC}/install/systemd/werkbank-bao-audit.timer" /etc/systemd/system/werkbank-bao-audit.timer
chmod 0644 /etc/systemd/system/werkbank-bao-audit.service
restorecon -F /etc/systemd/system/werkbank-bao-audit.service /etc/systemd/system/werkbank-bao-audit.timer 2>/dev/null || true
systemctl daemon-reload
systemctl enable --now werkbank-bao-audit.timer >/dev/null 2>&1 && ok "Audit-Log von OpenBao wird täglich rotiert (00:20)" \
  || warn "werkbank-bao-audit.timer ließ sich nicht einschalten – das Audit-Log von OpenBao wächst unbegrenzt"

# -----------------------------------------------------------------------------
# Geheimnisse (secrets/) verschlüsselt ablegen: systemd-creds mit TPM, im Betrieb nur im Arbeitsspeicher
# (fedora-hardening/scripts/geheimnisse.sh). auto = nur mit TPM und BACKUP_AGE_RECIPIENT (Notfallkopie).
GEHEIMNISSE="${GEHEIMNISSE:-auto}"
if [[ -L "${APP_DIR}/secrets" ]]; then
  ok "Geheimnisse liegen verschlüsselt (TPM), im Betrieb im Arbeitsspeicher"
  install -m 0755 -o root -g root "${SRC}/fedora-hardening/scripts/geheimnisse.sh" /usr/local/sbin/geheimnisse; restorecon -F /usr/local/sbin/geheimnisse 2>/dev/null || true
elif [[ "$GEHEIMNISSE" =~ ^(nein|no|aus)$ ]]; then
  :
elif ! systemd-creds has-tpm2 &>/dev/null; then
  [[ "$GEHEIMNISSE" =~ ^(ja|yes)$ ]] && warn "GEHEIMNISSE=ja, aber kein TPM 2.0 – Geheimnisse bleiben im geschützten Ordner (vTPM der VM hinzufügen, dann --update)"
elif [[ -z "$BACKUP_AGE_RECIPIENT" || "$BACKUP_AGE_RECIPIENT" == age1replace* ]]; then
  HINTS+=("TPM vorhanden: Geheimnisse können verschlüsselt abgelegt werden. Dazu BACKUP_AGE_RECIPIENT in ${CONF} setzen (Notfallkopie) und erneut mit --update.")
else
  "${SRC}/fedora-hardening/scripts/geheimnisse.sh" einrichten werkbank "${APP_DIR}/secrets" "$WB_USER" --notfall "$BACKUP_AGE_RECIPIENT" \
    || warn "Geheimnisse konnten nicht verschlüsselt abgelegt werden – bleiben im geschützten Ordner"
fi

# -----------------------------------------------------------------------------
bao_ready=no
[[ -s "${APP_DIR}/secrets/openbao/role_id" ]] && bao_ready=yes
# oder über die Vault-Seite eingerichtet (Zugangsdaten im Backend-Volume)
[[ $bao_ready == no ]] && qc exec backend test -s /var/lib/werkbank-bao/role_id >/dev/null 2>&1 && bao_ready=yes
# Darf die Werkbank OpenBao versiegeln (Knopf „Versiegeln“ auf der Vault-Seite)? Nur prüfen, Einrichten braucht 3 Verwahrende.
seal_state=""
if [[ $bao_ready == yes ]]; then
  if as_wb bash -c "cd '${APP_DIR}' && timeout 30 ./scripts/openbao-seal-recht.sh --pruefen" >/dev/null 2>&1; then seal_state=ok
  else seal_state=missing; fi
fi
cat <<EOF

$(printf '\033[1;32m')Installation abgeschlossen.$(printf '\033[0m') Noch offen:

  1. Keycloak (Rollen, Clients, Nutzerverwaltung):
       sudo ${APP_DIR}/install/keycloak-setup.sh
  2. OpenBao einrichten – NUR mit den fünf Schlüsselverwahrenden, am einfachsten auf der Vault-Seite (OpenBao einrichten), sonst:$( [[ $bao_ready == yes ]] && printf ' (bereits erledigt)')
       sudo werkbank-ctl ./scripts/openbao-init.sh
       sudo werkbank-ctl restart backend
     Versiegeln über die Vault-Seite erlauben (einmalig, 3 Verwahrende, auch direkt im Dialog Vault → Versiegeln):$( [[ $seal_state == ok ]] && printf ' (bereits erledigt)')$( [[ $seal_state == missing ]] && printf ' (FEHLT)')
       sudo werkbank-ctl ./scripts/openbao-seal-recht.sh
  3. $( if grep -q '^BACKUP_MODE=vm' "$ENVF"; then printf 'Sicherung: Die ganze VM muss täglich gesichert werden (BACKUP_MODE=vm), Wiederherstellung einmal proben'
        else printf 'Backup: BACKUP_AGE_RECIPIENT in %s %s, dann\n       sudo werkbank-ctl ./scripts/backup.sh' "$CONF" "$( [[ -n "$BACKUP_AGE_RECIPIENT" ]] && echo '(gesetzt)' || echo '(FEHLT, danach sudo ./install.sh --update)')"; fi )
  4. Server neu starten (Bootparameter der Härtung):  systemctl reboot
     Nach jedem Neustart OpenBao entsperren (3 Verwahrende):
       sudo werkbank-ctl ./scripts/openbao-unseal.sh
  5. Prüfen:  ${APP_DIR}/fedora-hardening/scripts/verify.sh   und Abnahme laut Installationsanleitung

Protokoll dieser Installation: ${LOG}
EOF
if [[ -n "$HA_ROLLE" ]]; then
  cat <<EOF

$(printf '\033[1;36m')Bastion-Cluster (${HA_ROLLE}):$(printf '\033[0m')
  Zustand:            sudo werkbank-ha status
  Zeuge / knoten2:    sudo werkbank-ha paket zeuge | knoten2   (nur auf knoten1)
  Daten der alten Werkbank übernehmen: dort ha/umzug-export.sh, hier sudo werkbank-ha umzug-import DATEI
  Nach JEDEM Neustart OpenBao auf diesem Knoten entsperren: sudo werkbank-ha entsperren
  Wartung (Updates, Neustart) ohne Ausfall: sudo werkbank-ha wartung-start … wartung-ende
EOF
fi
if (( ${#HINTS[@]} )); then
  printf '\n\033[1;33mHinweise zur Konfiguration (nicht kritisch, Installation lief trotzdem durch):\033[0m\n'
  for h in "${HINTS[@]}"; do printf '   \033[33m!\033[0m %s\n' "$h"; done
fi
