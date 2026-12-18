#!/usr/bin/env bash
# =============================================================================
#  Zentraler Log-Server der Admin-Werkbank – Installation auf Fedora Server / RHEL 9+ (Alma, Rocky)
#
#  Was passiert (idempotent, kann erneut laufen):
#    1  Konfiguration prüfen (/root/logserver-install.conf, Vorlage: logserver.conf.example)
#    2  Ablage /var/log/remote prüfen (eigenes Dateisystem? chattr möglich?)
#    3  Werkzeuge und Verzeichnisse anlegen (logserver-ctl, Vorlagen, /etc/pki/logserver)
#    4  Härtung wie Werkbank (fedora-hardening/scripts/harden.sh, Rolle "logserver": ohne Docker,
#       Firewall nur SSH + Syslog-TLS, auditd mit Regeln für Protokolle/Zertifikate/Siegelkette)
#    5  Eigene Log-CA (ECDSA P-384, 10 Jahre) und Server-Zertifikat (825 Tage)
#    6  rsyslog als TLS-Empfänger (GnuTLS, TR-02102-2, gegenseitige Zertifikatsprüfung), systemd-Härtung
#    7  Timer: stündliche Wartung (append-only, Versiegeln, Aufbewahrung), wöchentliche Vollprüfung
#    8  AIDE-Datenbank erneuern, Abschlussprüfung
#
#  Aufruf:  sudo ./logserver-install.sh [-c /pfad/conf] [--update] [--redo-hardening]
#     --update          nur Schritte 3, 6, 7, 8 (neue Version der Skripte einspielen)
#     --redo-hardening  Härtung erneut ausführen (sonst nur beim ersten Lauf)
# =============================================================================
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "${HERE}/.." && pwd)"
CONF=/root/logserver-install.conf
UPDATE=no REDO_HARDEN=no
while (($#)); do
  case "$1" in
    -c) CONF="$2"; shift ;;
    --update) UPDATE=yes ;;
    --redo-hardening) REDO_HARDEN=yes ;;
    -h|--help) sed -n '3,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unbekannte Option: $1"; exit 2 ;;
  esac; shift
done

step() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*"; HINTS+=("$*"); }
die()  { printf '   \033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }
HINTS=()

[[ $EUID -eq 0 ]] || die "Bitte als root ausführen (sudo)."
# shellcheck disable=SC1091
. /etc/os-release
[[ " ${ID:-} ${ID_LIKE:-} " =~ \ (fedora|rhel)\  ]] || die "Nur für Fedora Server bzw. RHEL 9+ (Alma/Rocky) vorgesehen."
[[ -x "${REPO}/fedora-hardening/scripts/harden.sh" && -f "${HERE}/files/rsyslog-logserver.conf" ]] \
  || die "Bitte aus dem entpackten Werkbank-Paket bzw. Repository starten (log-server/ und fedora-hardening/ werden gebraucht)."

# ------------------------------------------------------------------------------------------- 1
step "1. Konfiguration (${CONF})"
if [[ ! -f "$CONF" ]]; then
  install -m 0600 "${HERE}/logserver.conf.example" "$CONF"
  die "Vorlage nach ${CONF} kopiert – bitte anpassen (mindestens LOGSERVER_NAME, ADMIN_USERS, ADMIN_CIDR, LOG_CLIENT_CIDR) und erneut starten."
fi
# shellcheck disable=SC1090
source "$CONF"
LOGSERVER_NAME="${LOGSERVER_NAME:-}" LOGSERVER_ADDR="${LOGSERVER_ADDR:-}"
ADMIN_USERS="${ADMIN_USERS:-}" ADMIN_CIDR="${ADMIN_CIDR:-all}" LOG_CLIENT_CIDR="${LOG_CLIENT_CIDR:-all}" LOG_PORT="${LOG_PORT:-6514}"
LOG_RETENTION_DAYS="${LOG_RETENTION_DAYS:-180}" DISK_WARN_PCT="${DISK_WARN_PCT:-80}" CLIENT_CERT_DAYS="${CLIENT_CERT_DAYS:-730}"
SILENT_HOURS="${SILENT_HOURS:-24}" NTP_SERVERS="${NTP_SERVERS:-}" PROXY_URL="${PROXY_URL:-}" NO_PROXY_EXTRA="${NO_PROXY_EXTRA:-}"
CRYPTO_MIN_RSA="${CRYPTO_MIN_RSA:-}" COCKPIT="${COCKPIT:-no}"
[[ "$LOGSERVER_NAME" =~ ^[a-z0-9][a-z0-9.-]+$ && ! "$LOGSERVER_NAME" =~ (deine|example|beispiel) ]] \
  || die "LOGSERVER_NAME ist leer, ungültig (nur Kleinbuchstaben) oder noch der Beispielwert."
[[ -n "$LOGSERVER_ADDR" ]] || LOGSERVER_ADDR="$LOGSERVER_NAME"
[[ "$LOGSERVER_ADDR" =~ ^[A-Za-z0-9.:-]+$ ]] || die "LOGSERVER_ADDR ungültig"
[[ "$LOG_PORT" =~ ^[0-9]{2,5}$ ]] || die "LOG_PORT ungültig"
for v in LOG_RETENTION_DAYS DISK_WARN_PCT CLIENT_CERT_DAYS SILENT_HOURS; do [[ "${!v}" =~ ^[0-9]+$ ]] || die "$v muss eine Zahl sein"; done
(( LOG_RETENTION_DAYS >= 7 )) || die "LOG_RETENTION_DAYS mindestens 7"
(( CLIENT_CERT_DAYS <= 825 )) || warn "CLIENT_CERT_DAYS ${CLIENT_CERT_DAYS} > 825 – kürzere Laufzeiten begrenzen den Schaden gestohlener Schlüssel"
ok "Log-Server ${LOGSERVER_NAME}, Clients senden an ${LOGSERVER_ADDR}:${LOG_PORT}, Aufbewahrung ${LOG_RETENTION_DAYS} Tage"

# ------------------------------------------------------------------------------------------- 2
step "2. Ablage /var/log/remote"
LOG_DIR=/var/log/remote
install -d -m 0700 -o root -g root "$LOG_DIR" "${LOG_DIR}/.siegel"
restorecon -RF "$LOG_DIR" 2>/dev/null || true
mnt="$(findmnt -n -o TARGET -T "$LOG_DIR")"
if [[ "$mnt" == "$LOG_DIR" ]]; then ok "eigenes Dateisystem: $(findmnt -n -o SOURCE,FSTYPE,SIZE -T "$LOG_DIR" 2>/dev/null | tr -s ' ' || df -hP "$LOG_DIR" | awk 'NR==2{print $1", "$2}')"
else warn "/var/log/remote liegt auf ${mnt} (kein eigenes Dateisystem). Volle Protokollplatte kann das System anhalten (auditd: disk_full_action=halt). Empfehlung: eigene Platte/LV einhängen (README, Platte vorbereiten)."; fi
tf="${LOG_DIR}/.chattr-test"; touch "$tf"
if chattr +a "$tf" 2>/dev/null && chattr -a "$tf"; then ok "Dateisystem unterstützt append-only/unveränderlich (chattr)"
else warn "chattr +a/+i wird vom Dateisystem nicht unterstützt – Schutz nur über Siegelkette und Audit"; fi
rm -f "$tf"

# ------------------------------------------------------------------------------------------- 3
step "3. Werkzeuge und Verzeichnisse"
install -d -m 0755 /etc/logserver /usr/local/share/logserver /var/lib/logserver
install -d -m 0700 /etc/pki/logserver
install -m 0750 -o root -g root "${HERE}/logserver-ctl" /usr/local/sbin/logserver-ctl
install -m 0644 "${HERE}/files/rsyslog-logserver.conf" /usr/local/share/logserver/rsyslog-logserver.conf
install -m 0644 "${HERE}/README.md" /usr/local/share/logserver/README.md 2>/dev/null || true
umask 022
cat > /etc/logserver/logserver.env <<EOF
# Erzeugt von logserver-install.sh am $(date -Is) aus ${CONF} – dort ändern und mit --update übernehmen
LOGSERVER_NAME=${LOGSERVER_NAME}
LOGSERVER_ADDR=${LOGSERVER_ADDR}
LOG_PORT=${LOG_PORT}
LOG_RETENTION_DAYS=${LOG_RETENTION_DAYS}
DISK_WARN_PCT=${DISK_WARN_PCT}
CLIENT_CERT_DAYS=${CLIENT_CERT_DAYS}
SILENT_HOURS=${SILENT_HOURS}
EOF
chmod 0644 /etc/logserver/logserver.env
touch /etc/logserver/clients.tsv; chmod 0600 /etc/logserver/clients.tsv
restorecon -RF /etc/logserver /etc/pki/logserver /usr/local/sbin/logserver-ctl /usr/local/share/logserver 2>/dev/null || true
ok "logserver-ctl, /etc/logserver, /etc/pki/logserver"

# ------------------------------------------------------------------------------------------- 4
step "4. Härtung (fedora-hardening, Rolle logserver)"
STATE=/var/lib/logserver/install.done
if [[ "$UPDATE" == yes ]]; then ok "übersprungen (--update)"
elif [[ -f "$STATE" && "$REDO_HARDEN" == no ]]; then ok "bereits erledigt am $(cat "$STATE") (erneut: --redo-hardening)"
else
  env SERVER_ROLE=logserver INSTALL_DOCKER=no ADMIN_USERS="$ADMIN_USERS" ADMIN_CIDR="$ADMIN_CIDR" \
      LOG_CLIENT_CIDR="$LOG_CLIENT_CIDR" LOG_PORT="$LOG_PORT" NTP_SERVERS="$NTP_SERVERS" \
      PROXY_URL="$PROXY_URL" NO_PROXY_EXTRA="$NO_PROXY_EXTRA" CRYPTO_MIN_RSA="$CRYPTO_MIN_RSA" COCKPIT="$COCKPIT" \
      "${REPO}/fedora-hardening/scripts/harden.sh"
  date -Is > "$STATE"
  ok "Härtung abgeschlossen (Protokoll: /var/log/werkbank-hardening.log)"
fi
rpm -q rsyslog rsyslog-gnutls >/dev/null 2>&1 || dnf -y -q install rsyslog rsyslog-gnutls >/dev/null

# ------------------------------------------------------------------------------------------- 5
step "5. Log-CA und Server-Zertifikat"
PKI=/etc/pki/logserver
if [[ ! -s "${PKI}/ca.key" ]]; then
  ( umask 077
    openssl ecparam -name secp384r1 -genkey -noout -out "${PKI}/ca.key"
    openssl req -x509 -new -key "${PKI}/ca.key" -sha384 -days 3650 -subj "/CN=Log-CA ${LOGSERVER_NAME}/O=Admin-Werkbank" \
      -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" \
      -addext "subjectKeyIdentifier=hash" -out "${PKI}/ca.pem" )
  chmod 0400 "${PKI}/ca.key"; chmod 0644 "${PKI}/ca.pem"
  ok "Log-CA erzeugt (ECDSA P-384, 10 Jahre) – nur für diesen Log-Server, vertraut sonst niemandem"
else ok "Log-CA vorhanden (gültig bis $(openssl x509 -in "${PKI}/ca.pem" -noout -enddate | cut -d= -f2))"; fi
if [[ ! -s "${PKI}/server.pem" ]] || ! openssl x509 -in "${PKI}/server.pem" -noout -checkend $((60*86400)) >/dev/null \
   || ! openssl x509 -in "${PKI}/server.pem" -noout -subject | grep -q "CN ?= ?${LOGSERVER_NAME}$"; then
  /usr/local/sbin/logserver-ctl server-zertifikat
else ok "Server-Zertifikat gültig bis $(openssl x509 -in "${PKI}/server.pem" -noout -enddate | cut -d= -f2)"; fi
restorecon -RF "$PKI" 2>/dev/null || true

# ------------------------------------------------------------------------------------------- 6
step "6. rsyslog als TLS-Empfänger"
[[ -f /etc/rsyslog.conf.vor-logserver ]] || cp -p /etc/rsyslog.conf /etc/rsyslog.conf.vor-logserver
if [[ "$LOG_PORT" != 6514 ]] && command -v semanage >/dev/null; then
  semanage port -a -t syslog_tls_port_t -p tcp "$LOG_PORT" 2>/dev/null || semanage port -m -t syslog_tls_port_t -p tcp "$LOG_PORT" 2>/dev/null || true
fi
install -d -m 0755 /etc/systemd/system/rsyslog.service.d
cat > /etc/systemd/system/rsyslog.service.d/90-logserver.conf <<'EOF'
# Log-Server: rsyslog zusätzlich abschotten (schreibt nur nach /var/log und /var/lib/rsyslog)
[Service]
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/log /var/lib/rsyslog /run
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
ProtectClock=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
RestrictNamespaces=yes
LockPersonality=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
SystemCallArchitectures=native
Restart=on-failure
RestartSec=5
EOF
chmod 0644 /etc/systemd/system/rsyslog.service.d/90-logserver.conf
install -d -m 0700 /var/lib/rsyslog
systemctl daemon-reload
systemctl enable rsyslog >/dev/null 2>&1
/usr/local/sbin/logserver-ctl neu-laden
ss -Hltn "( sport = :${LOG_PORT} )" | grep -q . && ok "lauscht auf ${LOG_PORT}/tcp (TLS)" || warn "Port ${LOG_PORT} lauscht nicht – journalctl -u rsyslog"

# ------------------------------------------------------------------------------------------- 7
step "7. Timer (Wartung stündlich, Vollprüfung wöchentlich)"
for u in logserver-wartung.service logserver-wartung.timer logserver-pruefung.service logserver-pruefung.timer; do
  install -m 0644 "${HERE}/files/${u}" "/etc/systemd/system/${u}"
done
systemctl daemon-reload
systemctl enable --now logserver-wartung.timer logserver-pruefung.timer >/dev/null
/usr/local/sbin/logserver-ctl wartung >/dev/null && ok "Wartung läuft (logserver-wartung.timer), Prüfung sonntags (logserver-pruefung.timer)"

# ------------------------------------------------------------------------------------------- 8
step "8. Abschluss"
# AIDE: empfangene Protokolle wachsen ständig – nicht in die Integritätsprüfung (sie haben die Siegelkette)
if [[ -f /etc/aide.conf ]] && ! grep -qx '!/var/log/remote' /etc/aide.conf; then echo '!/var/log/remote' >> /etc/aide.conf; fi
if command -v aide >/dev/null; then
  aide --init >/dev/null 2>&1 && mv -f /var/lib/aide/aide.db.new.gz /var/lib/aide/aide.db.gz && ok "AIDE-Datenbank erneuert (inkl. Log-Server-Dateien)"
fi
[[ -x /usr/local/libexec/werkbank/security-report.sh ]] && /usr/local/libexec/werkbank/security-report.sh >/dev/null 2>&1 || true
"${REPO}/fedora-hardening/scripts/verify.sh" | tail -25 || true
echo
/usr/local/sbin/logserver-ctl status || true
echo
echo "Nächste Schritte (README.md, Abschnitt \"Server anbinden\"):"
echo "  1. Auf jedem Server:  sudo werkbank-log-client.sh --csr <name>        (Skript von https://<werkbank>/agent/werkbank-log-client.sh)"
echo "  2. Hier:              sudo logserver-ctl client-signieren <name> <ip>  (Antrag einfügen, Block zurückkopieren)"
echo "  3. Auf dem Server:    Block einfügen → Weiterleitung aktiv;  Kontrolle hier: sudo logserver-ctl clients"
if (( ${#HINTS[@]} )); then
  echo; echo "Hinweise:"; for h in "${HINTS[@]}"; do printf '   \033[33m!\033[0m %s\n' "$h"; done
fi
