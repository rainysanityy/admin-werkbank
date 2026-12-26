#!/usr/bin/env bash
# =============================================================================
#  Admin-Werkbank – Bastion-Cluster (zwei Knoten + Zeuge) einrichten
#
#  Drei Server:  knoten1, knoten2  Werkbank (Podman) + PostgreSQL/Patroni + etcd + keepalived
#                zeuge             nur etcd (dritte Stimme). Kann die Zeugen-VM des Keycloak-Clusters sein:
#                                  die Werkbank nutzt eine EIGENE etcd-Instanz auf den Ports 2479/2480.
#
#  Ablauf der Umschaltung
#    - Patroni hält die Datenbank (synchrone Kopie auf dem anderen Knoten); etcd (3 Stimmen) entscheidet,
#      wer Leader ist. Fällt der Leader aus, wird die Kopie in ~30 s zum Leader.
#    - Der Wächter (werkbank-ha waechter) startet die Werkbank-Container nur auf dem Leader und stoppt sie
#      auf der Kopie. keepalived legt die gemeinsame Adresse (HA_VIP) auf den Knoten, dessen Werkbank antwortet.
#    - OpenBao läuft auf beiden Knoten (Speicher: dieselbe Datenbank, aktiv/bereit). Nach einem Neustart muss
#      OpenBao auf JEDEM Knoten entsperrt werden (3 von 5 Teilen), sonst kann dieser Knoten den Vault nicht übernehmen.
#
#  Aufruf (normalerweise durch install/werkbank-install.sh, wenn HA_ROLLE gesetzt ist):
#    sudo ./ha/werkbank-ha.sh /root/werkbank-install.conf [--paket DATEI]
#    sudo ./ha/werkbank-ha.sh /root/werkbank-install.conf --nur-paket DATEI    (nur Secrets der App übernehmen)
#  Auf dem Zeugen genügt ein Clone/Paket der Werkbank und eine Konfiguration mit HA_ROLLE=zeuge:
#    sudo ./ha/werkbank-ha.sh /root/werkbank-ha.conf --paket /tmp/werkbank-ha-zeuge.tar.gz
# =============================================================================
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
WB_USER=werkbank
APP_DIR=/srv/werkbank/app
ETC=/etc/werkbank-ha
PKI=/etc/pki/werkbank-ha
G="${ETC}/geheim"
PATRONI_VERSION_DEFAULT=4.1.6

CONF="" PAKET="" NUR_PAKET=no
while (($#)); do
  case "$1" in
    --paket) PAKET="$2"; shift ;;
    --nur-paket) PAKET="$2"; NUR_PAKET=yes; shift ;;
    -h|--help) sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "Unbekannte Option: $1"; exit 2 ;;
    *) CONF="$1" ;;
  esac; shift
done

step() { printf '\n\033[1;36m[HA] %s\033[0m\n' "$*"; }
ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*"; }
die()  { printf '   \033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Bitte als root ausführen (sudo)."
[[ -n "$CONF" && -f "$CONF" ]] || die "Konfiguration angeben: $0 /root/werkbank-install.conf"
# shellcheck disable=SC1090
source "$CONF"
HA_ROLLE="${HA_ROLLE:-}" HA_KNOTEN1_IP="${HA_KNOTEN1_IP:-}" HA_KNOTEN2_IP="${HA_KNOTEN2_IP:-}" HA_ZEUGE_IP="${HA_ZEUGE_IP:-}"
HA_VIP="${HA_VIP:-}" HA_VIP_PREFIX="${HA_VIP_PREFIX:-}" HA_VIP_IFACE="${HA_VIP_IFACE:-}" HA_VRRP_ID="${HA_VRRP_ID:-61}"
PATRONI_VERSION="${PATRONI_VERSION:-$PATRONI_VERSION_DEFAULT}" PROXY_URL="${PROXY_URL:-}"

IPRE='^([0-9]{1,3}\.){3}[0-9]{1,3}$'
[[ "$HA_ROLLE" =~ ^(knoten1|knoten2|zeuge)$ ]] || die "HA_ROLLE muss knoten1, knoten2 oder zeuge sein."
for v in HA_KNOTEN1_IP HA_KNOTEN2_IP HA_ZEUGE_IP; do [[ "${!v}" =~ $IPRE ]] || die "${v} fehlt oder ist keine IPv4-Adresse."; done
[[ "$HA_KNOTEN1_IP" != "$HA_KNOTEN2_IP" && "$HA_KNOTEN1_IP" != "$HA_ZEUGE_IP" && "$HA_KNOTEN2_IP" != "$HA_ZEUGE_IP" ]] \
  || die "HA_KNOTEN1_IP, HA_KNOTEN2_IP und HA_ZEUGE_IP müssen verschieden sein."
case "$HA_ROLLE" in
  knoten1) MY_IP="$HA_KNOTEN1_IP" PARTNER_IP="$HA_KNOTEN2_IP" PRIO=110 ;;
  knoten2) MY_IP="$HA_KNOTEN2_IP" PARTNER_IP="$HA_KNOTEN1_IP" PRIO=100 ;;
  zeuge)   MY_IP="$HA_ZEUGE_IP"   PARTNER_IP="" PRIO=0 ;;
esac
IS_NODE=yes; [[ "$HA_ROLLE" == zeuge ]] && IS_NODE=no
grep -qw "inet ${MY_IP}" <<<"$(ip -4 -o addr show)" \
  || die "Dieser Server hat die IP ${MY_IP} (${HA_ROLLE}) nicht – HA_ROLLE bzw. HA_*_IP in ${CONF} prüfen (ip -br a)."
if [[ "$IS_NODE" == yes ]]; then
  [[ "$HA_VIP" =~ $IPRE ]] || die "HA_VIP (gemeinsame Adresse der Werkbank im Dienstnetz) fehlt oder ist keine IPv4-Adresse."
  [[ -n "$HA_VIP_IFACE" ]] || HA_VIP_IFACE="$(ip -4 -o route get "$HA_VIP" 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -1)"
  ip link show "$HA_VIP_IFACE" >/dev/null 2>&1 || die "Netzwerkkarte für die gemeinsame Adresse nicht gefunden (HA_VIP_IFACE=${HA_VIP_IFACE})."
  if [[ -z "$HA_VIP_PREFIX" ]]; then
    HA_VIP_PREFIX="$(ip -4 -o addr show dev "$HA_VIP_IFACE" | awk '{split($4,a,"/"); print a[2]; exit}')"
  fi
  [[ "$HA_VIP_PREFIX" =~ ^[0-9]{1,2}$ ]] || die "HA_VIP_PREFIX ungültig"
  [[ "$HA_VRRP_ID" =~ ^[0-9]{1,3}$ ]] && (( HA_VRRP_ID >= 1 && HA_VRRP_ID <= 255 )) || die "HA_VRRP_ID muss 1–255 sein"
  # VRRP (Unicast) läuft über die Karte der VIP: eigene Adresse dort und die des Partners im selben Netz.
  # Liegen die Cluster-IPs in einem anderen Netz (z. B. Admin-Netz), HA_VRRP_PARTNER_IP setzen.
  VIP_SRC="$(ip -4 -o addr show dev "$HA_VIP_IFACE" | awk '{split($4,a,"/"); print a[1]; exit}')"
  VRRP_PEER="${HA_VRRP_PARTNER_IP:-}"
  if [[ -z "$VRRP_PEER" ]]; then
    [[ "$(ip -4 -o route get "$PARTNER_IP" 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p')" == "$HA_VIP_IFACE" ]] \
      && ! grep -q ' via ' <<<"$(ip -4 -o route get "$PARTNER_IP")" \
      || die "Der Partner ${PARTNER_IP} liegt nicht im Netz der gemeinsamen Adresse (${HA_VIP_IFACE}). HA_VRRP_PARTNER_IP = Adresse des Partners in diesem Netz setzen."
    VRRP_PEER="$PARTNER_IP"
  fi
  [[ "$VRRP_PEER" =~ $IPRE ]] || die "HA_VRRP_PARTNER_IP ist keine IPv4-Adresse"
fi
[[ "$PATRONI_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "PATRONI_VERSION ungültig"
NO_PROXY="localhost,127.0.0.1,${HA_KNOTEN1_IP},${HA_KNOTEN2_IP},${HA_ZEUGE_IP}${HA_VIP:+,${HA_VIP}}"
export NO_PROXY no_proxy="$NO_PROXY"
if [[ -n "$PROXY_URL" ]]; then export http_proxy="$PROXY_URL" https_proxy="$PROXY_URL" HTTP_PROXY="$PROXY_URL" HTTPS_PROXY="$PROXY_URL"; fi

as_wb() {
  local uid; uid="$(id -u "$WB_USER")"
  runuser -u "$WB_USER" -- env -i HOME="$(getent passwd "$WB_USER" | cut -d: -f6)" USER="$WB_USER" \
    PATH=/usr/local/bin:/usr/bin:/usr/sbin:/bin:/sbin XDG_RUNTIME_DIR="/run/user/${uid}" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/${uid}/bus" "$@"
}

# -----------------------------------------------------------------------------------------------
# Paket von knoten1 übernehmen (knoten2: Cluster-Schlüssel + alle Secrets der Werkbank; zeuge: nur etcd)
paket_entpacken() {
  [[ -r "$PAKET" ]] || die "Paket ${PAKET} nicht lesbar"
  [[ "$HA_ROLLE" != knoten1 ]] || die "knoten1 erzeugt die Cluster-CA selbst – --paket nur auf knoten2 und zeuge."
  local tmp; tmp="$(mktemp -d)"
  tar -xzf "$PAKET" -C "$tmp" --no-same-owner
  [[ -f "${tmp}/rolle" && "$(cat "${tmp}/rolle")" == "$HA_ROLLE" ]] \
    || { rm -rf "$tmp"; die "Das Paket ist für $(cat "${tmp}/rolle" 2>/dev/null || echo '?'), dieser Server ist ${HA_ROLLE}."; }
  install -d -m 0755 "$PKI"; install -d -m 0700 "$ETC" "$G"
  install -m 0644 "${tmp}/ca.pem" "${PKI}/ca.pem"
  install -m 0644 "${tmp}/knoten.pem" "${PKI}/knoten.pem"
  install -m 0600 "${tmp}/knoten.key" "${PKI}/knoten.key"
  for f in "${tmp}"/geheim/*; do [[ -e "$f" ]] && install -m 0600 "$f" "${G}/$(basename "$f")"; done
  if [[ "$HA_ROLLE" == knoten2 && -d "${tmp}/app" ]]; then
    id "$WB_USER" &>/dev/null || die "Dienstkonto ${WB_USER} fehlt – zuerst install/werkbank-install.sh (Härtung)"
    install -d -m 0750 -o "$WB_USER" -g "$WB_USER" "$APP_DIR"
    # Secrets (Datenbank, Vault-Schlüssel, Protokoll-Schlüssel, Tokens, OpenBao), Zertifikat der Werkbank
    ( cd "${tmp}/app" && tar -cf - . ) | tar -C "$APP_DIR" --no-same-owner -xf -
    chown -R "$WB_USER:$WB_USER" "${APP_DIR}/secrets" "${APP_DIR}/proxy" 2>/dev/null || true
    chmod 0700 "${APP_DIR}/secrets" "${APP_DIR}/secrets/openbao" 2>/dev/null || true
    ok "Secrets und Zertifikat der Werkbank von knoten1 übernommen"
  fi
  rm -rf "$tmp"
  ok "Paket übernommen – bitte ${PAKET} jetzt löschen (shred -u ${PAKET}) und auf knoten1 ebenfalls"
}

if [[ "$NUR_PAKET" == yes ]]; then paket_entpacken; exit 0; fi

# -----------------------------------------------------------------------------------------------
step "1. Werkzeuge und Pakete (${HA_ROLLE}, ${MY_IP})"
install -d -m 0755 "$ETC" "$PKI" /usr/local/libexec/werkbank-ha
install -d -m 0700 "$G"
install -m 0750 "${SRC}/ha/werkbank-ha-ctl" /usr/local/sbin/werkbank-ha
PKGS="openssl jq curl tar"
[[ "$IS_NODE" == yes ]] && PKGS+=" keepalived python3 python3-pip"
# shellcheck disable=SC2086
dnf -y -q install $PKGS >/dev/null || die "Pakete konnten nicht installiert werden: ${PKGS} (Proxy?)"
# PostgreSQL ab 17 (die Dumps stammen aus postgres:17 – pg_restore liest keine neueren Formate).
# AlmaLinux 10: Standardpaket ist 16, ab 10.1 gibt es postgresql18 in AppStream; Fedora: Standardpaket reicht.
pg_waehlen() {
  local p bin v
  for p in "postgresql18-server postgresql18-contrib" "postgresql-server postgresql-contrib"; do
    # shellcheck disable=SC2086
    dnf -y -q install $p >/dev/null 2>&1 || continue
    bin="$(rpm -ql "${p%% *}" 2>/dev/null | grep -m1 '/bin/postgres$' || true)"
    [[ -n "$bin" ]] || continue
    v="$("$bin" --version 2>/dev/null | grep -oE '[0-9]+' | head -n1)"
    if (( ${v:-0} >= 17 )); then PGBIN="$(dirname "$bin")"; PG_MAJOR="$v"; return 0; fi
  done
  return 1
}
PGBIN=/usr/bin
if [[ "$IS_NODE" == yes ]]; then
  pg_waehlen || die "Kein PostgreSQL ab Version 17 installierbar (AlmaLinux: ab 10.1 Paket postgresql18-server; dnf upgrade?)"
  ok "PostgreSQL ${PG_MAJOR} (${PGBIN})"
fi
# etcd: Fedora hat ein Paket, AlmaLinux/EPEL 10 nicht → offizielle Version von GitHub, Prüfsumme fest im Skript
# Anwendungskontrolle (fapolicyd, anwendungskontrolle.sh): neue eigene Programme/Python-Dateien in die Vertrauensliste
ak_vertrauen() { [[ -x /usr/local/sbin/anwendungskontrolle ]] && /usr/local/sbin/anwendungskontrolle vertrauen >/dev/null 2>&1 || true; }
ETCD_VERSION="${ETCD_VERSION:-3.6.18}"
declare -A ETCD_SHA256=(
  [amd64]=3482439e0971c6f538b477356fc86825c3a792d2a8d5e67b15550b552e35f3cb
  [arm64]=99804bec39d07ab315e28e37c0428d6da995908d81b8a21a5cfd91b2f3a5c577
)
if dnf -y -q install etcd >/dev/null 2>&1 && [[ -x /usr/bin/etcd ]]; then
  ETCD_BIN=/usr/bin/etcd
  ok "etcd aus dem Paket der Distribution ($(/usr/bin/etcd --version | head -n1))"
else
  ETCD_BIN=/usr/local/bin/etcd
  if [[ "$("$ETCD_BIN" --version 2>/dev/null | sed -n 's/^etcd Version: //p')" != "$ETCD_VERSION" ]]; then
    arch="$(uname -m)"; case "$arch" in x86_64) arch=amd64 ;; aarch64) arch=arm64 ;; esac
    sum="${ETCD_SHA256[$arch]:-}"; [[ -n "$sum" ]] || die "Keine Prüfsumme für etcd ${ETCD_VERSION} (${arch}) hinterlegt"
    [[ "$ETCD_VERSION" == 3.6.18 ]] || die "ETCD_VERSION ${ETCD_VERSION}: Prüfsumme im Skript ergänzen (ETCD_SHA256)"
    t="$(mktemp -d)"
    curl -fsSL --retry 3 -o "${t}/etcd.tgz" "https://github.com/etcd-io/etcd/releases/download/v${ETCD_VERSION}/etcd-v${ETCD_VERSION}-linux-${arch}.tar.gz" \
      || { rm -rf "$t"; die "etcd ${ETCD_VERSION} nicht ladbar (github.com über PROXY_URL erreichbar?)"; }
    echo "${sum}  ${t}/etcd.tgz" | sha256sum -c --quiet - || { rm -rf "$t"; die "Prüfsumme von etcd stimmt nicht – Abbruch"; }
    tar -xzf "${t}/etcd.tgz" -C "$t" --strip-components=1
    install -m 0755 -o root -g root "${t}/etcd" "${t}/etcdctl" /usr/local/bin/
    rm -rf "$t"
    restorecon -F /usr/local/bin/etcd /usr/local/bin/etcdctl 2>/dev/null || true
    ak_vertrauen
    [[ -x /usr/local/sbin/aide-abgleich ]] && /usr/local/sbin/aide-abgleich --eigene /usr/local/bin/etcd /usr/local/bin/etcdctl 2>/dev/null || true
  fi
  id etcd &>/dev/null || useradd --system --no-create-home --home-dir /var/lib/etcd-werkbank --shell /sbin/nologin etcd
  ok "etcd ${ETCD_VERSION} (offizielle Version, SHA-256 geprüft) in /usr/local/bin"
fi
cat > "${ETC}/cluster.env" <<EOF
# Erzeugt von ha/werkbank-ha.sh am $(date -Is) aus ${CONF} – dort ändern und Installation erneut ausführen
ROLLE=${HA_ROLLE}
PGBIN=${PGBIN}
MY_IP=${MY_IP}
PARTNER_IP=${PARTNER_IP}
KNOTEN1_IP=${HA_KNOTEN1_IP}
KNOTEN2_IP=${HA_KNOTEN2_IP}
ZEUGE_IP=${HA_ZEUGE_IP}
VIP=${HA_VIP}
VIP_IFACE=${HA_VIP_IFACE}
APP_DIR=${APP_DIR}
WB_USER=${WB_USER}
EOF
chmod 0644 "${ETC}/cluster.env"
restorecon -RF "$ETC" "$PKI" /usr/local/sbin/werkbank-ha /usr/local/libexec/werkbank-ha 2>/dev/null || true
ok "werkbank-ha, ${ETC}, Pakete: ${PKGS}"

# -----------------------------------------------------------------------------------------------
step "2. Cluster-Schlüssel und Geheimnisse"
if [[ -n "$PAKET" ]]; then
  paket_entpacken
elif [[ "$HA_ROLLE" == knoten1 ]]; then
  if [[ ! -s "${PKI}/ca.key" ]]; then
    ( umask 077
      openssl ecparam -name secp384r1 -genkey -noout -out "${PKI}/ca.key"
      openssl req -x509 -new -key "${PKI}/ca.key" -sha384 -days 3650 -subj "/CN=Werkbank-Bastion-Cluster-CA/O=Admin-Werkbank" \
        -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" \
        -addext "subjectKeyIdentifier=hash" -out "${PKI}/ca.pem" )
    chmod 0400 "${PKI}/ca.key"; chmod 0644 "${PKI}/ca.pem"
    ok "Cluster-CA erzeugt (ECDSA P-384, 10 Jahre) – nur für etcd/PostgreSQL/Patroni/OpenBao zwischen den drei Servern"
  else ok "Cluster-CA vorhanden (gültig bis $(openssl x509 -in "${PKI}/ca.pem" -noout -enddate | cut -d= -f2))"; fi
  gen() { [[ -s "${G}/$1" ]] || { (umask 077; openssl rand -base64 48 | tr -d '/+=\n' | cut -c1-40 > "${G}/$1"); ok "Geheimnis $1 erzeugt"; }; }
  for s in db-postgres db-replikation db-rewind db-openbao patroni-api; do gen "$s"; done
  [[ -s "${G}/etcd-token" ]] || (umask 077; echo "werkbank-$(openssl rand -hex 8)" > "${G}/etcd-token")
  # Container (rootless Podman) erreichen die Datenbank des eigenen Hosts als host.containers.internal –
  # ältere Zertifikate ohne diesen Namen neu ausstellen
  if [[ ! -s "${PKI}/knoten.pem" ]] || ! openssl x509 -in "${PKI}/knoten.pem" -noout -checkend $((60*86400)) >/dev/null \
     || ! openssl x509 -in "${PKI}/knoten.pem" -noout -ext subjectAltName 2>/dev/null | grep -q 'host.containers.internal'; then
    /usr/local/sbin/werkbank-ha knoten-zertifikat knoten1 "${PKI}/knoten.pem" "${PKI}/knoten.key"
  fi
else
  [[ -s "${PKI}/knoten.pem" && -s "${PKI}/ca.pem" ]] \
    || die "Kein Cluster-Paket: auf knoten1 'sudo werkbank-ha paket ${HA_ROLLE}' ausführen, Datei per scp hierher kopieren und mit --paket angeben (bzw. HA_PAKET in ${CONF})."
  ok "Cluster-Zertifikat vorhanden (gültig bis $(openssl x509 -in "${PKI}/knoten.pem" -noout -enddate | cut -d= -f2))"
  openssl x509 -in "${PKI}/knoten.pem" -noout -ext subjectAltName 2>/dev/null | grep -q 'host.containers.internal' \
    || die "Das Cluster-Zertifikat kennt host.containers.internal nicht (Paket von einer älteren Version). Auf knoten1 Installation erneut ausführen, dann 'sudo werkbank-ha paket ${HA_ROLLE}' und das neue Paket hier einspielen."
fi
openssl verify -CAfile "${PKI}/ca.pem" "${PKI}/knoten.pem" >/dev/null || die "Knotenzertifikat passt nicht zur Cluster-CA"
id etcd &>/dev/null || die "Konto etcd fehlt (Paket etcd?)"
install -m 0600 -o etcd -g etcd "${PKI}/knoten.key" "${PKI}/etcd.key"
[[ "$IS_NODE" == yes ]] && install -m 0600 -o postgres -g postgres "${PKI}/knoten.key" "${PKI}/postgres.key"
chmod 0600 "${G}"/* 2>/dev/null || true
restorecon -RF "$PKI" "$G" 2>/dev/null || true

# Datenbank-Kennwörter der Werkbank: dieselben wie im Einzelbetrieb (secrets/), für das Einrichten durch Patroni
if [[ "$IS_NODE" == yes ]]; then
  [[ -d "${APP_DIR}/secrets" ]] || die "${APP_DIR}/secrets fehlt – ha/werkbank-ha.sh nach Schritt 6 von werkbank-install.sh aufrufen"
  for p in migrator:werkbank_migrator_db_password app:werkbank_app_db_password; do
    src="${APP_DIR}/secrets/${p#*:}"; [[ -s "$src" ]] || die "${src} fehlt"
    install -m 0600 "$src" "${G}/db-${p%%:*}"
  done
fi

# -----------------------------------------------------------------------------------------------
step "3. etcd (eigene Instanz der Werkbank, Ports 2479/2480, 3 Mitglieder)"
install -d -m 0700 -o etcd -g etcd /var/lib/etcd-werkbank
STATE_FLAG=new; [[ -d /var/lib/etcd-werkbank/member ]] && STATE_FLAG=existing
etcd_vorher="$(sha256sum "${ETC}/etcd.env" 2>/dev/null || true)"
umask 077
cat > "${ETC}/etcd.env" <<EOF
# Erzeugt von ha/werkbank-ha.sh – nicht von Hand ändern
ETCD_NAME=${HA_ROLLE}
ETCD_DATA_DIR=/var/lib/etcd-werkbank
ETCD_LISTEN_PEER_URLS=https://${MY_IP}:2480
ETCD_LISTEN_CLIENT_URLS=https://${MY_IP}:2479,https://127.0.0.1:2479
ETCD_ADVERTISE_CLIENT_URLS=https://${MY_IP}:2479
ETCD_INITIAL_ADVERTISE_PEER_URLS=https://${MY_IP}:2480
ETCD_INITIAL_CLUSTER=knoten1=https://${HA_KNOTEN1_IP}:2480,knoten2=https://${HA_KNOTEN2_IP}:2480,zeuge=https://${HA_ZEUGE_IP}:2480
ETCD_INITIAL_CLUSTER_STATE=${STATE_FLAG}
ETCD_INITIAL_CLUSTER_TOKEN=$(cat "${G}/etcd-token")
ETCD_CERT_FILE=${PKI}/knoten.pem
ETCD_KEY_FILE=${PKI}/etcd.key
ETCD_TRUSTED_CA_FILE=${PKI}/ca.pem
ETCD_CLIENT_CERT_AUTH=true
ETCD_PEER_CERT_FILE=${PKI}/knoten.pem
ETCD_PEER_KEY_FILE=${PKI}/etcd.key
ETCD_PEER_TRUSTED_CA_FILE=${PKI}/ca.pem
ETCD_PEER_CLIENT_CERT_AUTH=true
ETCD_TLS_MIN_VERSION=TLS1.2
ETCD_CIPHER_SUITES=TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384,TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256
ETCD_AUTO_COMPACTION_MODE=periodic
ETCD_AUTO_COMPACTION_RETENTION=1h
ETCD_LOG_LEVEL=warn
EOF
umask 022
chown root:etcd "${ETC}/etcd.env"; chmod 0640 "${ETC}/etcd.env"
chmod 0711 "$ETC"   # etcd/postgres müssen ihre Dateien darin lesen; Geheimnisse liegen in geheim/ (0700)
sed "s#^ExecStart=/usr/bin/etcd#ExecStart=${ETCD_BIN}#" "${SRC}/ha/files/systemd/etcd-werkbank.service" > /etc/systemd/system/etcd-werkbank.service
chmod 0644 /etc/systemd/system/etcd-werkbank.service
restorecon -RF /etc/systemd/system/etcd-werkbank.service /var/lib/etcd-werkbank "$ETC" 2>/dev/null || true
# SELinux: etcd darf auf den zusätzlichen Ports lauschen (Richtlinie kennt nur 2379/2380)
if command -v semanage >/dev/null; then
  for p in 2479 2480; do semanage port -a -t etcd_port_t -p tcp "$p" 2>/dev/null || semanage port -m -t etcd_port_t -p tcp "$p" 2>/dev/null || true; done
fi
systemctl daemon-reload
systemctl enable etcd-werkbank >/dev/null
# nur bei geänderter Konfiguration neu starten (Update im laufenden Cluster)
if ! systemctl is-active -q etcd-werkbank || [[ "$etcd_vorher" != "$(sha256sum "${ETC}/etcd.env")" ]]; then
  systemctl restart --no-block etcd-werkbank
fi
sleep 5
if /usr/local/sbin/werkbank-ha etcd-gesund >/dev/null 2>&1; then ok "etcd gesund (Mehrheit vorhanden)"
else warn "etcd hat noch keine Mehrheit – normal, solange erst ein Server des Clusters eingerichtet ist (weiter mit dem Zeugen)."; fi

# -----------------------------------------------------------------------------------------------
step "4. Firewall (nur die Cluster-Partner)"
zone_of() { local ifc; ifc="$(ip -4 -o addr show | awk -v ip="$1" '{split($4,a,"/"); if (a[1]==ip) print $2}' | head -1)"
  firewall-cmd --get-zone-of-interface="$ifc" 2>/dev/null || firewall-cmd --get-default-zone; }
if systemctl is-active -q firewalld; then
  Z="$(zone_of "$MY_IP")"
  rule() { firewall-cmd --permanent --zone="$1" --add-rich-rule="rule family=\"ipv4\" source address=\"$2/32\" $3 accept" >/dev/null; }
  for peer in $HA_KNOTEN1_IP $HA_KNOTEN2_IP $HA_ZEUGE_IP; do
    [[ "$peer" == "$MY_IP" ]] && continue
    rule "$Z" "$peer" 'port port="2479-2480" protocol="tcp"'
  done
  if [[ "$IS_NODE" == yes ]]; then
    # PostgreSQL, Patroni-REST, OpenBao (API + Cluster) nur vom Partnerknoten
    rule "$Z" "$PARTNER_IP" 'port port="5432" protocol="tcp"'
    rule "$Z" "$PARTNER_IP" 'port port="8008" protocol="tcp"'
    rule "$Z" "$PARTNER_IP" 'port port="8200-8201" protocol="tcp"'
    # VRRP (keepalived, Unicast) im Netz der gemeinsamen Adresse
    ZV="$(firewall-cmd --get-zone-of-interface="$HA_VIP_IFACE" 2>/dev/null || echo "$Z")"
    rule "$ZV" "$VRRP_PEER" 'protocol value="vrrp"' 
  fi
  firewall-cmd --reload >/dev/null
  ok "Zone ${Z}: etcd$([[ $IS_NODE == yes ]] && echo ", PostgreSQL, Patroni, OpenBao, VRRP vom Partner ${PARTNER_IP}") freigegeben"
else
  warn "firewalld läuft nicht – Regeln nicht gesetzt"
fi

if [[ "$IS_NODE" == no ]]; then
  echo
  ok "Zeuge eingerichtet. Prüfen: sudo werkbank-ha status"
  exit 0
fi

# -----------------------------------------------------------------------------------------------
step "5. PostgreSQL + Patroni (synchrone Kopie, automatische Umschaltung)"
if [[ ! -x /opt/patroni/bin/patroni ]] || ! grep -q "$PATRONI_VERSION" <<<"$(/opt/patroni/bin/patroni --version 2>/dev/null)"; then
  python3 -m venv /opt/patroni
  ak_vertrauen   # pip im neuen venv muss bei scharfer Anwendungskontrolle laufen dürfen
  /opt/patroni/bin/pip install -q --upgrade pip >/dev/null
  ak_vertrauen
  /opt/patroni/bin/pip install -q "patroni[etcd3,psycopg3]==${PATRONI_VERSION}" "psycopg[binary]>=3.2,<4" \
    || die "Patroni ${PATRONI_VERSION} konnte nicht installiert werden (pip über PROXY_URL? pypi.org erreichbar?)"
  ak_vertrauen
  ok "Patroni $(/opt/patroni/bin/patroni --version | awk '{print $2}') in /opt/patroni"
else ok "Patroni ${PATRONI_VERSION} vorhanden"; fi
ln -sf /opt/patroni/bin/patronictl /usr/local/bin/patronictl
install -d -m 0700 -o postgres -g postgres /var/lib/pgsql/werkbank
install -d -m 0755 -o postgres -g postgres /run/postgresql
restorecon -RF /var/lib/pgsql 2>/dev/null || true
systemctl disable --now postgresql.service >/dev/null 2>&1 || true   # PostgreSQL startet nur über Patroni
install -m 0755 "${SRC}/ha/files/db-einrichten.sh" /usr/local/libexec/werkbank-ha/db-einrichten.sh
# Kennwörter für db-einrichten.sh (läuft als postgres)
chgrp postgres "$G" "${G}/db-migrator" "${G}/db-app" "${G}/db-openbao"; chmod 0710 "$G"
chmod 0640 "${G}/db-migrator" "${G}/db-app" "${G}/db-openbao"
hba=""
for ip in "$HA_KNOTEN1_IP" "$HA_KNOTEN2_IP"; do
  hba+="    - hostssl replication replicator ${ip}/32 scram-sha-256"$'\n'
  hba+="    - hostssl all rewinder ${ip}/32 scram-sha-256"$'\n'
  # Werkbank-Container erreichen die Datenbank des eigenen Hosts über host.containers.internal (rootless Podman,
  # pasta leitet das an die Adresse des Hosts weiter – die Verbindung kommt dann von dieser Adresse)
  hba+="    - hostssl werkbank werkbank_app,werkbank_migrator ${ip}/32 scram-sha-256"$'\n'
  hba+="    - hostssl openbao openbao ${ip}/32 scram-sha-256"$'\n'
done
umask 077
cat > "${ETC}/patroni.yml" <<EOF
# Erzeugt von ha/werkbank-ha.sh – nicht von Hand ändern (Konfiguration: ${CONF}, dann Installation erneut)
scope: werkbank
namespace: /werkbank/
name: ${HA_ROLLE}
log:
  level: INFO
restapi:
  listen: ${MY_IP}:8008
  connect_address: ${MY_IP}:8008
  certfile: ${PKI}/knoten.pem
  keyfile: ${PKI}/postgres.key
  cafile: ${PKI}/ca.pem
  verify_client: required
  authentication:
    username: patroni
    password: $(cat "${G}/patroni-api")
ctl:
  certfile: ${PKI}/knoten.pem
  keyfile: ${PKI}/postgres.key
  cacert: ${PKI}/ca.pem
etcd3:
  hosts: ${HA_KNOTEN1_IP}:2479,${HA_KNOTEN2_IP}:2479,${HA_ZEUGE_IP}:2479
  protocol: https
  cacert: ${PKI}/ca.pem
  cert: ${PKI}/knoten.pem
  key: ${PKI}/postgres.key
bootstrap:
  dcs:
    ttl: 30
    loop_wait: 10
    retry_timeout: 10
    maximum_lag_on_failover: 1048576
    # Synchron: Umschaltung nur auf eine Kopie ohne Datenverlust. Fällt die Kopie aus, schreibt der
    # Leader weiter (nicht "strict") – die Werkbank bleibt nutzbar.
    synchronous_mode: true
    synchronous_mode_strict: false
    postgresql:
      use_pg_rewind: true
      use_slots: true
      parameters:
        max_connections: 100
        wal_level: replica
        hot_standby: "on"
        wal_log_hints: "on"
        max_wal_senders: 5
        max_replication_slots: 5
        wal_keep_size: 1GB
        password_encryption: scram-sha-256
        ssl: "on"
        ssl_min_protocol_version: TLSv1.2
        ssl_ciphers: "ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-ECDSA-AES128-GCM-SHA256"
        log_connections: "on"
        log_disconnections: "on"
        log_line_prefix: "%m [%p] %q%u@%d %h "
  initdb:
    - encoding: UTF8
    - locale: C.UTF-8
    - data-checksums
  post_bootstrap: /usr/local/libexec/werkbank-ha/db-einrichten.sh
postgresql:
  listen: ${MY_IP}:5432
  connect_address: ${MY_IP}:5432
  use_unix_socket: true
  data_dir: /var/lib/pgsql/werkbank/data
  bin_dir: ${PGBIN}
  pgpass: /var/lib/pgsql/werkbank/.pgpass
  authentication:
    superuser:
      username: postgres
      password: $(cat "${G}/db-postgres")
    replication:
      username: replicator
      password: $(cat "${G}/db-replikation")
      sslmode: verify-full
      sslrootcert: ${PKI}/ca.pem
    rewind:
      username: rewinder
      password: $(cat "${G}/db-rewind")
      sslmode: verify-full
      sslrootcert: ${PKI}/ca.pem
  parameters:
    unix_socket_directories: /run/postgresql
    ssl_cert_file: ${PKI}/knoten.pem
    ssl_key_file: ${PKI}/postgres.key
    ssl_ca_file: ${PKI}/ca.pem
  pg_hba:
    - local all postgres peer
    - local all all reject
${hba}    - host all all 0.0.0.0/0 reject
    - host all all ::/0 reject
  create_replica_methods:
    - basebackup
  basebackup:
    - checkpoint: fast
watchdog:
  mode: off
tags:
  nofailover: false
  noloadbalance: false
  clonefrom: false
  nosync: false
EOF
umask 022
chown root:postgres "${ETC}/patroni.yml"; chmod 0640 "${ETC}/patroni.yml"
install -m 0644 "${SRC}/ha/files/systemd/patroni-werkbank.service" /etc/systemd/system/patroni-werkbank.service
restorecon -RF /etc/systemd/system/patroni-werkbank.service "$ETC" 2>/dev/null || true
systemctl daemon-reload
systemctl enable patroni-werkbank >/dev/null
if systemctl is-active -q patroni-werkbank; then systemctl reload patroni-werkbank; ok "Patroni-Konfiguration neu geladen"
else systemctl restart patroni-werkbank; ok "Patroni gestartet"; fi
for _ in $(seq 1 12); do grep -q 'leader running' <<<"$(/usr/local/sbin/werkbank-ha db-kurz 2>/dev/null)" && break; sleep 5; done
ok "Datenbank: $(/usr/local/sbin/werkbank-ha db-kurz 2>/dev/null || echo 'noch kein Leader – ohne Mehrheit in etcd (Zeuge eingerichtet?) legt Patroni nichts an')"

# -----------------------------------------------------------------------------------------------
step "6. OpenBao auf der gemeinsamen Datenbank, Container-Einstellungen der Werkbank"
SEC="${APP_DIR}/secrets"
# OpenBao-Serverzertifikat: zusätzlich die Knoten-IPs (Weiterleitung zwischen aktivem und bereitem OpenBao)
if [[ -s "${SEC}/openbao/ca.key" ]] && ! grep -q "IP Address:${HA_KNOTEN2_IP}" <<<"$(openssl x509 -in "${SEC}/openbao/tls.crt" -noout -ext subjectAltName 2>/dev/null)"; then
  tmp="$(mktemp -d)"
  openssl ecparam -name prime256v1 -genkey -noout -out "${tmp}/tls.key"
  openssl req -new -key "${tmp}/tls.key" -subj "/CN=openbao" -out "${tmp}/tls.csr"
  printf 'subjectAltName=DNS:openbao,DNS:localhost,IP:127.0.0.1,IP:%s,IP:%s\nextendedKeyUsage=serverAuth,clientAuth\nkeyUsage=critical,digitalSignature\nbasicConstraints=critical,CA:FALSE\n' \
    "$HA_KNOTEN1_IP" "$HA_KNOTEN2_IP" > "${tmp}/tls.ext"
  openssl x509 -req -in "${tmp}/tls.csr" -CA "${SEC}/openbao/ca.crt" -CAkey "${SEC}/openbao/ca.key" -CAcreateserial -sha256 -days 825 \
    -extfile "${tmp}/tls.ext" -out "${tmp}/tls.crt" 2>/dev/null
  install -m 0444 -o "$WB_USER" -g "$WB_USER" "${tmp}/tls.crt" "${SEC}/openbao/tls.crt"
  install -m 0444 -o "$WB_USER" -g "$WB_USER" "${tmp}/tls.key" "${SEC}/openbao/tls.key"
  rm -rf "$tmp" "${SEC}/openbao/ca.srl"
  ok "OpenBao-Zertifikat neu ausgestellt (mit ${HA_KNOTEN1_IP}, ${HA_KNOTEN2_IP})"
fi
install -m 0444 -o "$WB_USER" -g "$WB_USER" "${PKI}/ca.pem" "${SEC}/werkbank_ha_ca"
umask 077
# eigene Datenbank über host.containers.internal (pasta), die des Partners über seine Adresse
PARTNER_DB_IP="$HA_KNOTEN2_IP"; [[ "$MY_IP" == "$HA_KNOTEN2_IP" ]] && PARTNER_DB_IP="$HA_KNOTEN1_IP"
cat > "${SEC}/openbao/config-ha.hcl" <<EOF
# Erzeugt von ha/werkbank-ha.sh (${HA_ROLLE}) – OpenBao im Bastion-Cluster: Speicher = Cluster-Datenbank
# (aktiv/bereit über die Sperrtabelle, Leader-Datenbank über target_session_attrs=read-write).
ui            = false
log_level     = "info"
log_format    = "json"
api_addr      = "https://${MY_IP}:8200"
cluster_addr  = "https://${MY_IP}:8201"
default_lease_ttl = "1h"
max_lease_ttl     = "4h"

storage "postgresql" {
  connection_url = "postgres://openbao:$(cat "${G}/db-openbao")@host.containers.internal:5432,${PARTNER_DB_IP}:5432/openbao?sslmode=verify-full&sslrootcert=/run/secrets/werkbank_ha_ca&target_session_attrs=read-write&connect_timeout=5"
  ha_enabled     = "true"
  max_connect_retries = 0
  max_parallel        = "16"
}

listener "tcp" {
  address            = "0.0.0.0:8200"
  cluster_address    = "0.0.0.0:8201"
  tls_cert_file      = "/run/secrets/openbao_tls_crt"
  tls_key_file       = "/run/secrets/openbao_tls_key"
  tls_min_version    = "tls13"
  telemetry {
    unauthenticated_metrics_access = false
  }
}

audit "file" "werkbank-audit" {
  description = "Audit-Log der Admin-Werkbank"
  options {
    file_path = "/openbao/logs/audit.log"
    mode      = "0600"
  }
}
EOF
umask 022
chown "$WB_USER:$WB_USER" "${SEC}/openbao/config-ha.hcl"; chmod 0444 "${SEC}/openbao/config-ha.hcl"
ENVF="${APP_DIR}/.env"
[[ -f "$ENVF" ]] || die "${ENVF} fehlt – ha/werkbank-ha.sh nach Schritt 6 von werkbank-install.sh aufrufen"
set_env() { local tmp; tmp="$(mktemp)"
  awk -v k="$1" -v v="$2" 'BEGIN{d=0} $0 ~ "^"k"=" {print k"="v; d=1; next} {print} END{if(!d) print k"="v}' "$ENVF" > "$tmp"
  cat "$tmp" > "$ENVF"; rm -f "$tmp"; }
set_env COMPOSE_FILE docker-compose.yml:docker-compose.ha.yml
set_env HA_EIGENE_IP "$MY_IP"
set_env HA_ROLLE "$HA_ROLLE"
# Kein App-Backup im Cluster (kein Container "db", OpenBao ohne Raft): gesichert werden die VMs beider Knoten
set_env BACKUP_MODE vm
grep -qE '^BACKUP_MODE_REASON=.+' "$ENVF" || set_env BACKUP_MODE_REASON '"Bastion-Cluster: Die VMs beider Knoten werden täglich gesichert"'
chown "$WB_USER:$WB_USER" "$ENVF"; chmod 0600 "$ENVF"
restorecon -RF "$SEC" 2>/dev/null || true
ok "OpenBao: Speicher PostgreSQL (aktiv/bereit), Werkbank: docker-compose.ha.yml, Datenbank über host.containers.internal (${MY_IP})"

# -----------------------------------------------------------------------------------------------
step "7. keepalived (gemeinsame Adresse ${HA_VIP} auf ${HA_VIP_IFACE}) und Wächter"
install -m 0755 "${SRC}/ha/files/vip-pruefung.sh" /usr/local/libexec/werkbank-ha/vip-pruefung.sh
id keepalived_script &>/dev/null || useradd --system --no-create-home --shell /usr/sbin/nologin keepalived_script
ka_vorher="$(sha256sum /etc/keepalived/keepalived.conf 2>/dev/null || true)"
cat > /etc/keepalived/keepalived.conf <<EOF
# Erzeugt von ha/werkbank-ha.sh – gemeinsame Adresse folgt der laufenden Werkbank (Leader-Datenbank)
global_defs {
    router_id werkbank_${HA_ROLLE}
    enable_script_security
    script_user keepalived_script
}
vrrp_script werkbank_bereit {
    script "/usr/local/libexec/werkbank-ha/vip-pruefung.sh"
    interval 3
    timeout 2
    fall 2
    rise 2
}
vrrp_instance WERKBANK {
    state BACKUP
    nopreempt
    interface ${HA_VIP_IFACE}
    virtual_router_id ${HA_VRRP_ID}
    priority ${PRIO}
    advert_int 1
    # Unicast nur zum Partnerknoten (Firewall lässt VRRP nur von dort zu)
    unicast_src_ip ${VIP_SRC}
    unicast_peer {
        ${VRRP_PEER}
    }
    virtual_ipaddress {
        ${HA_VIP}/${HA_VIP_PREFIX} dev ${HA_VIP_IFACE}
    }
    track_script {
        werkbank_bereit
    }
}
EOF
chmod 0640 /etc/keepalived/keepalived.conf
restorecon -RF /etc/keepalived /usr/local/libexec/werkbank-ha 2>/dev/null || true
install -d -m 0755 /run/werkbank-ha
install -m 0644 "${SRC}/ha/files/systemd/werkbank-ha-waechter.service" /etc/systemd/system/werkbank-ha-waechter.service
printf 'd /run/werkbank-ha 0755 root root -\n' > /etc/tmpfiles.d/werkbank-ha.conf
restorecon -RF /etc/systemd/system/werkbank-ha-waechter.service /etc/tmpfiles.d/werkbank-ha.conf 2>/dev/null || true
systemctl daemon-reload
systemctl enable keepalived >/dev/null
# Neustart nur bei Änderung: ein Neustart auf dem aktiven Knoten nimmt die gemeinsame Adresse kurz weg
if ! systemctl is-active -q keepalived || [[ "$ka_vorher" != "$(sha256sum /etc/keepalived/keepalived.conf)" ]]; then systemctl restart keepalived; fi
# Wächter erst nach dem Start der Container durch werkbank-install.sh (Schritt 8)
systemctl enable werkbank-ha-waechter >/dev/null
ok "keepalived: VRRP-ID ${HA_VRRP_ID}, Priorität ${PRIO}, Partner ${VRRP_PEER}; Wächter eingerichtet"
