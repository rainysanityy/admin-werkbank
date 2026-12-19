#!/usr/bin/env bash
# Admin-Werkbank – Protokolle an den zentralen Log-Server senden (Fedora/RHEL/Alma/Rocky, Ubuntu/Debian)
#
# rsyslog leitet Journal/Syslog, auditd (über das syslog-Plugin) und – falls vorhanden – Container-Protokolle
# (Podman mit journald: ohnehin im Journal; Docker json-file, auch rootless) samt OpenBao-Audit-Log per
# TLS 1.2/1.3 an den Log-Server weiter.
# Beide Seiten prüfen das Zertifikat der Gegenseite (eigene Log-CA, Namensprüfung). Fällt der Log-Server aus,
# puffert rsyslog bis zu 1 GB auf der Platte und sendet nach.
#
#   werkbank-log-client.sh --csr NAME            Schlüssel hier erzeugen, Zertifikatsantrag (CSR) ausgeben – empfohlen:
#                                                der private Schlüssel verlässt den Server nie
#   werkbank-log-client.sh --paket DATEI|-       Paket vom Log-Server einspielen und Weiterleitung einrichten
#                                                (DATEI = .tar.gz oder dessen Base64-Text; "-" = von der Eingabe lesen)
#   werkbank-log-client.sh --server HOST[:PORT]  Ziel festlegen/ändern (Standard-Port 6514), z. B. zusammen mit --paket
#   werkbank-log-client.sh                       mit eingespieltem Paket: Konfiguration neu schreiben (idempotent)
#   werkbank-log-client.sh --status              Zustand der Weiterleitung anzeigen
#   werkbank-log-client.sh --test                Testmeldung senden
#   werkbank-log-client.sh --entfernen           Weiterleitung abschalten (Zertifikate bleiben liegen)
#   Option --container-logs auto|aus             Container-Protokolle mitsenden (Standard: auto = wenn Docker oder
#                                                ein OpenBao-Audit-Log der Werkbank da ist; Podman-Protokolle stehen im Journal)
#
# Als root ausführen. Downloads der Werkbank ohne Web-Proxy: curl --noproxy '*' …
set -euo pipefail
export LC_ALL=C
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
VERSION="1.1.0"

DIR=/etc/rsyslog.d/werkbank-log              # unterhalb rsyslog.d: SELinux (syslog_conf_t) und AppArmor erlauben das Lesen
CONF=/etc/rsyslog.d/90-werkbank-remote.conf
ENVF="${DIR}/client.env"
SHIP=/usr/local/libexec/werkbank/log-container-ship
UNIT=/etc/systemd/system/werkbank-log-container.service

ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*" >&2; }
die()  { printf '   \033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

MODE=einrichten SERVER="" PAKET="" CSR_NAME="" CONTAINER=""
while (($#)); do
  case "$1" in
    --server) SERVER="${2:-}"; shift ;;
    --paket) PAKET="${2:-}"; shift ;;
    --csr) MODE=csr; CSR_NAME="${2:-}"; shift ;;
    --container-logs) CONTAINER="${2:-}"; shift ;;
    --status) MODE=status ;;
    --test) MODE="test" ;;
    --entfernen) MODE=entfernen ;;
    --version) echo "$VERSION"; exit 0 ;;
    -h|--help) sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "Unbekannte Option: $1 (--help zeigt die Aufrufe)" ;;
  esac
  shift
done
[[ $EUID -eq 0 ]] || die "Bitte als root ausführen (sudo)."
[[ -z "$CONTAINER" || "$CONTAINER" =~ ^(auto|aus)$ ]] || die "--container-logs muss auto oder aus sein"

# shellcheck disable=SC1090
[[ -f "$ENVF" ]] && source "$ENVF"
LOG_HOST="${LOG_HOST:-}" LOG_PORT="${LOG_PORT:-6514}" SERVER_NAME="${SERVER_NAME:-}" CONTAINER_LOGS="${CONTAINER:-${CONTAINER_LOGS:-auto}}"

pkg_install() { # Pakete nachinstallieren (dnf oder apt)
  if have dnf; then dnf -y -q install "$@" >/dev/null
  elif have yum; then yum -y -q install "$@" >/dev/null
  elif have apt-get; then DEBIAN_FRONTEND=noninteractive apt-get -y -qq install "$@" >/dev/null
  else return 1; fi
}
# rsyslog läuft unter Debian/Ubuntu als Nutzer syslog (PrivDropToUser) – dann braucht er Leserecht über die Gruppe
rsyslog_group() {
  if grep -qsiE '^\s*(\$PrivDropToGroup|\$PrivDropToUser|global\(.*privDropTo)' /etc/rsyslog.conf /etc/rsyslog.d/*.conf && getent group syslog >/dev/null; then echo syslog; else echo root; fi
}
fix_perms() {
  local g; g="$(rsyslog_group)"
  install -d -m 0750 -o root -g "$g" "$DIR"
  chown root:"$g" "$DIR"/* 2>/dev/null || true
  chmod 0644 "$DIR"/*.pem "$DIR"/client.env 2>/dev/null || true
  [[ -f "$DIR/client.key" ]] && chmod 0640 "$DIR/client.key"
  have restorecon && restorecon -RF "$DIR" 2>/dev/null || true
}
save_env() {
  umask 022
  printf 'LOG_HOST=%q\nLOG_PORT=%q\nSERVER_NAME=%q\nCONTAINER_LOGS=%q\n' "$LOG_HOST" "$LOG_PORT" "$SERVER_NAME" "$CONTAINER_LOGS" > "$ENVF"
}
parse_server() { # HOST[:PORT]
  [[ "$1" =~ ^([A-Za-z0-9.-]+)(:([0-9]{1,5}))?$ ]] || die "Log-Server '$1' ist nicht host oder host:port"
  LOG_HOST="${BASH_REMATCH[1]}"; LOG_PORT="${BASH_REMATCH[3]:-6514}"
}

# ------------------------------------------------------------------------------------------- CSR
if [[ "$MODE" == csr ]]; then
  [[ "$CSR_NAME" =~ ^[a-z0-9][a-z0-9.-]{0,62}$ ]] || die "Name muss klein geschrieben sein (a-z, 0-9, Punkt, Bindestrich), z. B. $(hostname -s | tr 'A-Z' 'a-z')"
  have openssl || pkg_install openssl || die "openssl fehlt"
  install -d -m 0750 "$DIR"
  if [[ ! -s "$DIR/client.key" ]]; then
    ( umask 077; openssl ecparam -name secp384r1 -genkey -noout -out "$DIR/client.key" )
    ok "Neuer Schlüssel (ECDSA P-384) in $DIR/client.key – verlässt diesen Server nicht"
  else ok "Vorhandener Schlüssel $DIR/client.key wird verwendet"; fi
  fix_perms
  openssl req -new -key "$DIR/client.key" -subj "/CN=${CSR_NAME}" -addext "subjectAltName=DNS:${CSR_NAME}" -sha384 -out "$DIR/client.csr"
  echo
  echo "Zertifikatsantrag – auf dem Log-Server signieren lassen:"
  echo "  sudo logserver-ctl client-signieren ${CSR_NAME} <IP-dieses-Servers>   und dann diesen Block einfügen:"
  echo
  cat "$DIR/client.csr"
  exit 0
fi

# ------------------------------------------------------------------------------------------- Entfernen
if [[ "$MODE" == entfernen ]]; then
  rm -f "$CONF"
  if [[ -f "$UNIT" ]]; then systemctl disable --now werkbank-log-container.service >/dev/null 2>&1 || true; rm -f "$UNIT"; systemctl daemon-reload; fi
  systemctl restart rsyslog 2>/dev/null || true
  ok "Weiterleitung abgeschaltet (Zertifikate in $DIR bleiben; Neu einrichten: $0)"
  exit 0
fi

# ------------------------------------------------------------------------------------------- Status / Test
if [[ "$MODE" == status || "$MODE" == test ]]; then
  [[ -f "$CONF" ]] || { echo "Weiterleitung nicht eingerichtet ($CONF fehlt)"; exit 1; }
  echo "Ziel:        ${LOG_HOST}:${LOG_PORT} (Zertifikatsname ${SERVER_NAME})"
  echo "rsyslog:     $(systemctl is-active rsyslog 2>/dev/null)"
  if [[ -f "$DIR/client.pem" ]]; then echo "Zertifikat:  $(openssl x509 -in "$DIR/client.pem" -noout -subject -enddate 2>/dev/null | tr '\n' ' ')"; fi
  if have ss; then
    if [[ -n "$(ss -Htn state established "( dport = :${LOG_PORT} )" 2>/dev/null)" ]]; then echo "Verbindung:  aufgebaut"
    else echo "Verbindung:  keine (Puffer wird gefüllt, sendet nach, sobald erreichbar)"; fi
  fi
  q=$(du -sh /var/lib/rsyslog/werkbank_fwd* /var/spool/rsyslog/werkbank_fwd* 2>/dev/null | awk '{print $1}' | paste -sd+ -)
  echo "Puffer:      ${q:-leer}"
  [[ -f "$UNIT" ]] && echo "Container:   $(systemctl is-active werkbank-log-container.service 2>/dev/null)"
  if [[ "$MODE" == test ]]; then
    logger -p auth.notice -t werkbank-log-test "Testmeldung von $(hostname) an den Log-Server ($(date -Is))"
    echo "Testmeldung gesendet – auf dem Log-Server: sudo logserver-ctl suche werkbank-log-test --tage 1"
  fi
  exit 0
fi

# ------------------------------------------------------------------------------------------- Einrichten
have rsyslogd || pkg_install rsyslog || die "rsyslog lässt sich nicht installieren"
ls /usr/lib*/rsyslog/lmnsd_gtls.so /usr/lib/*/rsyslog/lmnsd_gtls.so >/dev/null 2>&1 || pkg_install rsyslog-gnutls \
  || die "rsyslog-gnutls lässt sich nicht installieren (TLS-Treiber)"
install -d -m 0750 "$DIR"

if [[ -n "$PAKET" ]]; then
  tmpd="$(mktemp -d)"; trap 'rm -rf "$tmpd"' EXIT
  if [[ "$PAKET" == - ]]; then cat > "$tmpd/in"; else [[ -r "$PAKET" ]] || die "Paket $PAKET nicht lesbar"; cp "$PAKET" "$tmpd/in"; fi
  # tar.gz direkt oder als Base64-Text (Einfügen aus dem Terminal)
  if ! gzip -t "$tmpd/in" 2>/dev/null; then
    tr -d ' \r\n\t' < "$tmpd/in" | base64 -d > "$tmpd/in.tgz" 2>/dev/null || die "Paket ist weder .tar.gz noch Base64"
    mv "$tmpd/in.tgz" "$tmpd/in"
  fi
  mkdir "$tmpd/x"
  tar -xzf "$tmpd/in" -C "$tmpd/x" --no-same-owner --no-same-permissions ca.pem client.pem server.txt 2>/dev/null \
    || die "Paket unvollständig (ca.pem, client.pem, server.txt erwartet)"
  tar -xzf "$tmpd/in" -C "$tmpd/x" --no-same-owner client.key 2>/dev/null || true
  [[ -f "$tmpd/x/client.key" || -s "$DIR/client.key" ]] || die "Paket ohne Schlüssel und kein Schlüssel aus --csr vorhanden"
  key="${DIR}/client.key"; [[ -f "$tmpd/x/client.key" ]] && key="$tmpd/x/client.key"
  # Zertifikat muss zum Schlüssel passen und von der CA im Paket stammen
  [[ "$(openssl x509 -in "$tmpd/x/client.pem" -noout -pubkey | sha256sum)" == "$(openssl pkey -in "$key" -pubout | sha256sum)" ]] \
    || die "Zertifikat passt nicht zum Schlüssel (anderer CSR?)"
  openssl verify -CAfile "$tmpd/x/ca.pem" "$tmpd/x/client.pem" >/dev/null || die "Zertifikat nicht von der Log-CA im Paket signiert"
  install -m 0644 "$tmpd/x/ca.pem" "$DIR/ca.pem"
  install -m 0644 "$tmpd/x/client.pem" "$DIR/client.pem"
  [[ -f "$tmpd/x/client.key" ]] && install -m 0640 "$tmpd/x/client.key" "$DIR/client.key"
  rm -f "$DIR/client.csr"
  ps_srv="$(sed -n 's/^LOG_SERVER=//p' "$tmpd/x/server.txt" | tr -d '\r')"
  SERVER_NAME="$(sed -n 's/^SERVER_NAME=//p' "$tmpd/x/server.txt" | tr -d '\r')"
  [[ -z "$SERVER" && -n "$ps_srv" ]] && SERVER="$ps_srv"
  ok "Paket eingespielt: $(openssl x509 -in "$DIR/client.pem" -noout -subject | sed 's/^subject=//'), gültig bis $(openssl x509 -in "$DIR/client.pem" -noout -enddate | cut -d= -f2)"
fi
[[ -n "$SERVER" ]] && parse_server "$SERVER"
[[ -n "$LOG_HOST" ]] || die "Kein Log-Server angegeben (--server HOST[:PORT]) und kein Paket mit Serverangabe eingespielt"
for f in ca.pem client.pem client.key; do
  [[ -s "$DIR/$f" ]] || die "Zertifikatspaket fehlt (${DIR}/${f}). Erst --csr NAME bzw. auf dem Log-Server 'logserver-ctl client-neu', dann --paket …"
done
[[ -n "$SERVER_NAME" ]] || SERVER_NAME="$LOG_HOST"
[[ "$SERVER_NAME" =~ ^[A-Za-z0-9.*-]+$ ]] || die "SERVER_NAME ungültig"
fix_perms
save_env

# Zertifikat bald abgelaufen?
if ! openssl x509 -in "$DIR/client.pem" -noout -checkend $((30*86400)) >/dev/null; then
  warn "Client-Zertifikat läuft in weniger als 30 Tagen ab – auf dem Log-Server neu ausstellen (logserver-ctl client-signieren)"
fi

# rsyslog ab 8.2108 kennt Zertifikate je Aktion; ältere Versionen (Debian 11, Ubuntu 20.04) nur global
ver="$(rsyslogd -v 2>/dev/null | awk 'NR==1{print $2}')"
maj="${ver%%.*}"; rest="${ver#*.}"; min="${rest%%.*}"
if (( ${maj:-0} > 8 || ( ${maj:-0} == 8 && ${min:-0} >= 2108 ) )); then
  CERTS="streamDriver.CAFile=\"${DIR}/ca.pem\" streamDriver.CertFile=\"${DIR}/client.pem\" streamDriver.KeyFile=\"${DIR}/client.key\""
  GLOBAL=""
else
  others=(/etc/rsyslog.conf); for f in /etc/rsyslog.d/*.conf; do [[ "$f" == "$CONF" ]] || others+=("$f"); done
  grep -qsiE 'DefaultNetstreamDriverCAFile' "${others[@]}" \
    && die "rsyslog ${ver}: Es gibt schon globale TLS-Einstellungen – bitte von Hand zusammenführen"
  CERTS=""
  GLOBAL="global(DefaultNetstreamDriverCAFile=\"${DIR}/ca.pem\" DefaultNetstreamDriverCertFile=\"${DIR}/client.pem\" DefaultNetstreamDriverKeyFile=\"${DIR}/client.key\")"
fi
# Arbeitsverzeichnis für den Plattenpuffer
WORK="$(grep -hoiE '(\$WorkDirectory\s+\S+|workDirectory="[^"]+")' /etc/rsyslog.conf 2>/dev/null | head -1 | sed -E 's/.*[ "=]([^ "]+)"?$/\1/')"
[[ -n "$WORK" ]] || { WORK=/var/lib/rsyslog; GLOBAL+=$'\n'"global(workDirectory=\"${WORK}\")"; }
install -d -m 0700 "$WORK"
[[ "$(rsyslog_group)" == syslog ]] && chown syslog:syslog "$WORK" 2>/dev/null || true

umask 022
cat > "${CONF}.neu" <<EOF
# Admin-Werkbank – Weiterleitung an den zentralen Log-Server (BSI OPS.1.1.5, DER.1; NIST AU-4, AU-9(2))
# Erzeugt von werkbank-log-client.sh ${VERSION} am $(date -Is) – Änderungen dort, nicht hier.
# TLS 1.2/1.3 mit gegenseitiger Zertifikatsprüfung: Der Log-Server muss das Zertifikat "${SERVER_NAME}"
# der Log-CA vorzeigen. Bei Ausfall puffert rsyslog bis zu 1 GB auf der Platte (${WORK}).
${GLOBAL}
if \$syslogseverity <= 6 then {
  action(type="omfwd" name="werkbank-logserver" target="${LOG_HOST}" port="${LOG_PORT}" protocol="tcp"
         TCP_Framing="octet-counted" template="RSYSLOG_SyslogProtocol23Format"
         StreamDriver="gtls" StreamDriverMode="1" StreamDriverAuthMode="x509/name"
         StreamDriverPermittedPeers="${SERVER_NAME}"
         ${CERTS}
         action.resumeRetryCount="-1" action.resumeInterval="30" action.reportSuspension="on"
         queue.type="LinkedList" queue.filename="werkbank_fwd" queue.size="200000"
         queue.maxDiskSpace="1g" queue.saveOnShutdown="on" queue.dequeueBatchSize="512")
}
# auditd-Ereignisse (audisp-syslog) nur weiterleiten, nicht zusätzlich in /var/log/messages schreiben
if \$programname == "audisp-syslog" or \$syslogtag startswith "audispd" then stop
EOF
[[ -f "$CONF" ]] && cp -p "$CONF" "${CONF}.alt"
mv -f "${CONF}.neu" "$CONF"
if ! out="$(rsyslogd -N1 2>&1)"; then
  if [[ -f "${CONF}.alt" ]]; then mv -f "${CONF}.alt" "$CONF"; else rm -f "$CONF"; fi
  die "rsyslog lehnt die Konfiguration ab – nichts geändert: $(grep -iE 'error|fehler' <<<"$out" | head -3)"
fi
rm -f "${CONF}.alt"
have restorecon && restorecon -F "$CONF" 2>/dev/null || true
systemctl enable rsyslog >/dev/null 2>&1 || true
systemctl restart rsyslog
ok "rsyslog leitet an ${LOG_HOST}:${LOG_PORT} weiter (TLS, Gegenstelle ${SERVER_NAME}, Puffer 1 GB)"

# ------------------------------------------------------------------------------------------- auditd → syslog
if have auditctl; then
  plug=""
  for p in /etc/audit/plugins.d/syslog.conf /etc/audisp/plugins.d/syslog.conf; do [[ -f "$p" ]] && { plug="$p"; break; }; done
  if [[ -z "$plug" ]]; then pkg_install audispd-plugins >/dev/null 2>&1 || true
    for p in /etc/audit/plugins.d/syslog.conf /etc/audisp/plugins.d/syslog.conf; do [[ -f "$p" ]] && { plug="$p"; break; }; done
  fi
  if [[ -n "$plug" ]]; then
    if ! grep -qE '^\s*active\s*=\s*yes' "$plug"; then
      sed -i -E 's/^\s*active\s*=.*/active = yes/' "$plug"
      grep -qE '^\s*args\s*=' "$plug" || echo 'args = LOG_INFO' >> "$plug"
      # auditd lässt sich unter RHEL/Fedora nicht per systemctl neu starten (RefuseManualStop)
      { service auditd restart || systemctl restart auditd || pkill -HUP -x auditd; } >/dev/null 2>&1 || true
    fi
    ok "auditd-Ereignisse gehen mit (audisp-syslog)"
  else
    warn "auditd-Plugin syslog nicht gefunden (Paket audispd-plugins) – Audit-Log bleibt lokal"
  fi
fi

# ------------------------------------------------------------------------------------------- Container-Protokolle
container_dirs() {
  local d
  for d in /var/lib/docker/containers /home/*/.local/share/docker/containers /srv/*/.local/share/docker/containers \
           /home/*/.local/share/containers/storage/volumes/*bao_audit; do
    [[ -d "$d" ]] && echo "$d"
  done
}
if [[ "$CONTAINER_LOGS" == auto && -n "$(container_dirs)" ]]; then
  have jq || pkg_install jq || warn "jq fehlt – Container-Zeilen werden als JSON weitergegeben"
  install -d -m 0755 "$(dirname "$SHIP")"
  cat > "${SHIP}.neu" <<'SHIPEOF'
#!/usr/bin/env bash
# Admin-Werkbank: Docker-Protokolle (json-file, auch rootless) und das OpenBao-Audit-Log ins Journal geben
# (Podman schreibt Container-Protokolle selbst ins Journal, dann bleibt nur das Audit-Log),
# damit rsyslog sie an den zentralen Log-Server weiterleitet. Kennzeichen: ctr-<container>, openbao-audit.
# Liest nur (CAP_DAC_READ_SEARCH), schreibt nur ins Journal. Sucht alle 30 s nach neuen/entfernten Containern.
set -u
declare -A RUN=()
want() {
  local f d id n
  for f in /var/lib/docker/containers/*/*-json.log /home/*/.local/share/docker/containers/*/*-json.log /srv/*/.local/share/docker/containers/*/*-json.log; do
    [[ -f "$f" ]] || continue
    d="${f%/*}"; id="${d##*/}"
    n="$(jq -r '.Name // empty' "$d/config.v2.json" 2>/dev/null | tr -d '/')"; [[ -n "$n" ]] || n="${id:0:12}"
    printf '%s\tctr-%s\n' "$f" "${n//[^A-Za-z0-9_.-]/_}"
  done
  for f in /home/*/.local/share/docker/volumes/*bao_audit/_data/audit.log /var/lib/docker/volumes/*bao_audit/_data/audit.log \
           /srv/*/.local/share/docker/volumes/*bao_audit/_data/audit.log \
           /home/*/.local/share/containers/storage/volumes/*bao_audit/_data/audit.log; do
    [[ -f "$f" ]] && printf '%s\topenbao-audit\n' "$f"
  done
}
start() { # Datei Kennzeichen
  if [[ "$2" == ctr-* ]] && command -v jq >/dev/null; then
    tail -n0 -F --retry "$1" 2>/dev/null | jq --unbuffered -r '(.stream // "") + " " + ((.log // "") | rtrimstr("\n"))' | systemd-cat -t "$2" &
  else
    tail -n0 -F --retry "$1" 2>/dev/null | systemd-cat -t "$2" &
  fi
  RUN["$1"]="$!"
}
stop_all() { pkill -P $$ 2>/dev/null; exit 0; }
trap stop_all TERM INT
while :; do
  declare -A NOW=()
  while IFS=$'\t' read -r f tag; do NOW["$f"]="$tag"; [[ -n "${RUN[$f]:-}" ]] || start "$f" "$tag"; done < <(want)
  for f in "${!RUN[@]}"; do
    if [[ -z "${NOW[$f]:-}" ]]; then pkill -P "${RUN[$f]}" 2>/dev/null; kill "${RUN[$f]}" 2>/dev/null; unset "RUN[$f]"; fi
  done
  unset NOW
  # beendete Pipelines (z. B. nach Neustart des Journals) neu starten
  for f in "${!RUN[@]}"; do kill -0 "${RUN[$f]}" 2>/dev/null || unset "RUN[$f]"; done
  sleep 30
done
SHIPEOF
  install -m 0755 "${SHIP}.neu" "$SHIP"; rm -f "${SHIP}.neu"
  have restorecon && restorecon -F "$SHIP" 2>/dev/null || true
  cat > "$UNIT" <<EOF
[Unit]
Description=Admin-Werkbank: Container-Protokolle für den zentralen Log-Server
After=systemd-journald.service

[Service]
ExecStart=${SHIP}
KillMode=control-group
Restart=always
RestartSec=10
# Nur lesen: root ohne Schreib-/Admin-Rechte, kein Netz, keine Geräte
CapabilityBoundingSet=CAP_DAC_READ_SEARCH
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes
PrivateNetwork=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
RestrictAddressFamilies=AF_UNIX
LockPersonality=yes
MemoryDenyWriteExecute=yes
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallFilter=~@privileged @resources
UMask=0077
Nice=10

[Install]
WantedBy=multi-user.target
EOF
  chmod 0644 "$UNIT"
  systemctl daemon-reload
  systemctl enable werkbank-log-container.service >/dev/null 2>&1
  systemctl restart werkbank-log-container.service
  ok "Container-Protokolle und OpenBao-Audit-Log gehen mit (werkbank-log-container.service)"
elif [[ -f "$UNIT" ]]; then
  systemctl disable --now werkbank-log-container.service >/dev/null 2>&1 || true
  rm -f "$UNIT"; systemctl daemon-reload
  ok "Container-Protokolle: aus"
fi

logger -p auth.notice -t werkbank-log-test "Log-Weiterleitung eingerichtet auf $(hostname) → ${LOG_HOST}:${LOG_PORT} (Client ${VERSION})"
echo
echo "Fertig. Prüfen: sudo $0 --status   ·   auf dem Log-Server: sudo logserver-ctl clients"
