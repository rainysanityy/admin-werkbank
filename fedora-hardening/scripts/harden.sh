#!/usr/bin/env bash
# =============================================================================
#  AlmaLinux 10 / Fedora Server – Härtung nach BSI IT-Grundschutz (SYS.1.1, SYS.1.3, OPS.1.1.3,
#  OPS.1.1.5, NET.3.2, SYS.1.6) und NIST SP 800-53 (CM-6/7, AC-17, AU-2, SC-7/8/28, SI-2)
#
#  Idempotent – kann mehrfach ausgeführt werden. Als root ausführen:
#     sudo ADMIN_USERS="max.admin" ./harden.sh                         # SSH aus allen Netzen
#     sudo ADMIN_CIDR=10.10.0.0/24 ADMIN_USERS="max.admin" ./harden.sh # SSH nur aus dem Admin-Netz
#
#  Optionen (Umgebungsvariablen):
#     ADMIN_CIDR       Netz, aus dem SSH erlaubt ist; leer/"all" = alle Netze (Schlüssel-Login, Rate-Limit)
#     ADMIN_USERS      Leerzeichen-getrennte Admin-Konten (müssen authorized_keys haben)
#     WB_USER         Dienstkonto für rootless Podman (Default: werkbank)
#     APP_DIR          Installationsverzeichnis Werkbank (Default: /srv/werkbank/app)
#     INSTALL_PODMAN   yes|no – rootless Podman (Quadlet) für das Dienstkonto einrichten (Default: yes;
#                      der alte Name INSTALL_DOCKER wird weiter verstanden)
#     NTP_SERVERS      interne Zeitserver, Leerzeichen-getrennt; Pflicht beim ersten Lauf
#                      (danach leer = unverändert, "oeffentlich" = Pool der Distribution behalten)
#     SKIP_SSH         yes – SSH-Härtung überspringen (z. B. bei fehlenden Keys)
#     COCKPIT          yes – Cockpit-Weboberfläche auf Port 9090 freigeben (nur TLS; Default: no = aus)
#     COCKPIT_CIDR     optional: Cockpit nur aus diesem Netz (Default: all)
#     PROXY_URL        HTTP-Proxy für Internetzugang, z. B. http://proxy.example.local:8080
#                      (dnf, git, curl, Podman-Pulls und -Builds des Dienstkontos)
#     NO_PROXY_EXTRA   zusätzliche Ausnahmen, kommagetrennt (z. B. .firma.local,10.0.0.0/8)
#     CRYPTO_MIN_RSA   2048 = Ausnahme für Proxys mit SSL-Inspection und RSA-2048-Zertifikaten
#                      (Standard: BSI-Richtlinie, RSA >= 3072)
#     LOG_SERVER       zentraler Log-Server (host oder host:port, Standard-Port 6514, nur TLS mit
#                      Client-Zertifikat), z. B. logserver.firma.local – siehe README im Repo logserver.
#                      Das Zertifikatspaket des Log-Servers vorher einspielen (werkbank-log-client.sh
#                      --paket …) oder per LOG_CLIENT_PAKET=/pfad/paket.tar.gz übergeben.
#                      leer = keine Weiterleitung (Härtung → "nicht umgesetzt" mit Begründung)
#     SERVER_ROLE      werkbank (Standard) | logserver – Rolle "logserver" härtet den zentralen Log-Server
#                      (ohne Container/Dienstkonto, Firewall nur SSH + Syslog-TLS); wird von
#                      logserver-install.sh (Repo "logserver") gesetzt. fedora-hardening/ ist dort eine
#                      identische Kopie – Änderungen in beiden Repos übernehmen
#     LOG_CLIENT_CIDR  nur Rolle logserver: Netze, die Protokolle senden dürfen (Leerzeichen/Komma-getrennt,
#                      "all" = alle Netze; Standard: all)
#     SHELL_TIMEOUT    Abmeldung inaktiver Shells in Sekunden (Default: 900)
#     HARDENED_MALLOC  yes (Standard) | no – Heap-Härtung (GrapheneOS hardened_malloc) für sshd, rsyslog,
#                      chronyd, nginx, keepalived, patroni/PostgreSQL und Wazuh (hardened-malloc.sh);
#                      "no" entfernt sie wieder und bleibt gespeichert (/etc/hardened-malloc/aus)
#     ANWENDUNGSKONTROLLE beobachten (Standard beim ersten Mal) | erzwingen | aus – fapolicyd: nur Programme
#                      aus signierten Paketen bzw. der Vertrauensliste (anwendungskontrolle.sh); ohne Angabe
#                      bleibt der zuletzt gewählte Modus (/etc/anwendungskontrolle/modus)
#     KOEDER           yes (Standard) | no – Honeypot-Datei mit Lockzugang (svc-sicherung) unter /root, jeder
#                      Lesezugriff wird von auditd erfasst und vom Patch-Agenten als Alarm gemeldet
#     KOEDER_KONTO     Name des Lockzugangs (Standard: svc-sicherung; in der Werkbank als Honeypot eingetragen)
#
#  WSL2 (Fedora unter Windows) wird erkannt: alles, was der WSL-Kernel kann, wird
#  wie auf einem echten Server umgesetzt. Nicht möglich sind SELinux und auditd
#  (im WSL-Kernel nicht enthalten) – verify.sh weist diese als "N/A" aus.
#  Zusätzlich dürfen unprivilegierte Prozesse Port 80/443 binden, weil die
#  localhost-Weiterleitung von Windows die firewalld-Portumleitung umgeht.
# =============================================================================
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
FILES="${HERE}/../files"
IS_WSL=no
grep -qiE 'microsoft|wsl' /proc/sys/kernel/osrelease 2>/dev/null && IS_WSL=yes
# WSL: Windows-Host erreicht die VM über das NAT-Netz 172.16.0.0/12
[[ "$IS_WSL" == yes ]] && ADMIN_CIDR="${ADMIN_CIDR:-172.16.0.0/12}"
ADMIN_CIDR="${ADMIN_CIDR:-all}"
if [[ "$ADMIN_CIDR" != all && ! "$ADMIN_CIDR" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]]; then
  echo "ADMIN_CIDR muss ein IPv4-Netz (z. B. 10.10.0.0/24) oder 'all' sein"; exit 1
fi
ADMIN_USERS="${ADMIN_USERS:-}"
WB_USER="${WB_USER:-werkbank}"
APP_DIR="${APP_DIR:-/srv/werkbank/app}"
INSTALL_PODMAN="${INSTALL_PODMAN:-${INSTALL_DOCKER:-yes}}"
SKIP_SSH="${SKIP_SSH:-no}"
COCKPIT="${COCKPIT:-no}"            # yes = Cockpit-Weboberfläche (Port 9090, nur TLS) freigeben
COCKPIT_CIDR="${COCKPIT_CIDR:-all}"  # optional: nur aus diesem Netz (Default: alle Netze)
[[ "$COCKPIT" =~ ^(yes|no|1|0|ja|nein)$ ]] || { echo "COCKPIT muss yes oder no sein"; exit 1; }
[[ "$COCKPIT" =~ ^(1|ja)$ ]] && COCKPIT=yes; [[ "$COCKPIT" =~ ^(0|nein)$ ]] && COCKPIT=no
if [[ "$COCKPIT_CIDR" != all && ! "$COCKPIT_CIDR" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]]; then
  echo "COCKPIT_CIDR muss ein IPv4-Netz (z. B. 10.10.0.0/24) oder 'all' sein"; exit 1
fi
LOG_SERVER="${LOG_SERVER:-}"
SHELL_TIMEOUT="${SHELL_TIMEOUT:-900}"
SERVER_ROLE="${SERVER_ROLE:-werkbank}"
[[ "$SERVER_ROLE" =~ ^(werkbank|logserver)$ ]] || { echo "SERVER_ROLE muss werkbank oder logserver sein"; exit 1; }
LOG_PORT="${LOG_PORT:-6514}"
[[ "$LOG_PORT" =~ ^[0-9]{2,5}$ ]] || { echo "LOG_PORT muss eine Portnummer sein"; exit 1; }
LOG_CLIENT_CIDR="$(tr ',' ' ' <<<"${LOG_CLIENT_CIDR:-all}" | xargs)"
for c in $LOG_CLIENT_CIDR; do
  [[ "$c" == all || "$c" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]] || { echo "LOG_CLIENT_CIDR: '${c}' ist kein IPv4-Netz (z. B. 10.10.0.0/24) und nicht 'all'"; exit 1; }
done
[[ -n "$LOG_CLIENT_CIDR" ]] || LOG_CLIENT_CIDR=all
# Nicht kritisch: ungültige/Beispielwerte werden übergangen statt abzubrechen
if [[ -n "$LOG_SERVER" && ( ! "$LOG_SERVER" =~ ^[A-Za-z0-9.-]+(:[0-9]{1,5})?$ || "$LOG_SERVER" =~ (deine|firma\.|example|beispiel) ) ]]; then
  echo "WARNUNG: LOG_SERVER '${LOG_SERVER}' ist kein gültiger Log-Server (host oder host:port) – wird ignoriert"; LOG_SERVER=""
fi
[[ "$SERVER_ROLE" == logserver ]] && LOG_SERVER=""   # der Log-Server leitet nicht an sich selbst weiter
# Interne Zeitserver: Pflichtangabe, Beispielwerte zählen nicht
_ntp_ok=()
if [[ "${NTP_SERVERS:-}" =~ ^[[:space:]]*(oeffentlich|öffentlich|public|fedora)[[:space:]]*$ ]]; then
  NTP_SERVERS=""
else
  for s in ${NTP_SERVERS:-}; do
    if [[ "$s" =~ ^[A-Za-z0-9.-]+$ && ! "$s" =~ (deine|firma|example|beispiel) ]]; then _ntp_ok+=("$s")
    else echo "WARNUNG: NTP_SERVERS: '${s}' ist kein echter Zeitserver (Beispielwert?) – wird übergangen"; fi
  done
  NTP_SERVERS="${_ntp_ok[*]}"
  # Keine Zeitserver angegeben: bei einem erneuten Lauf die schon eingetragenen behalten
  [[ -n "$NTP_SERVERS" ]] || NTP_SERVERS="$(awk '$1=="server"{printf "%s%s", s, $2; s=" "}' /etc/chrony.d/90-werkbank-sources.conf 2>/dev/null || true)"
  # Datei da, aber ohne Server: beim letzten Lauf wurde "oeffentlich" gewählt
  [[ -n "$NTP_SERVERS" || -e /etc/chrony.d/90-werkbank-sources.conf ]] || { echo "NTP_SERVERS fehlt: interne Zeitserver angeben, z. B. NTP_SERVERS=\"<ntp1> <ntp2>\" (oeffentlich = Pool der Distribution)"; exit 1; }
fi
[[ "$SHELL_TIMEOUT" =~ ^[0-9]{2,5}$ ]] || { echo "SHELL_TIMEOUT muss eine Zahl (Sekunden) sein"; exit 1; }
LOG="/var/log/werkbank-hardening.log"

[[ $EUID -eq 0 ]] || { echo "Bitte als root ausführen"; exit 1; }
# Unterstützt: AlmaLinux/Rocky/RHEL ab 10 (Standard) und Fedora Server (Übergang)
# shellcheck disable=SC1091
OS_ID="$(. /etc/os-release && echo "${ID:-}")"; OS_VER="$(. /etc/os-release && echo "${VERSION_ID:-0}")"
case "$OS_ID" in
  almalinux|rocky|rhel) OS_FAMILY=el
    [[ "${OS_VER%%.*}" -ge 10 ]] || { echo "Nur für AlmaLinux/RHEL ab Version 10 vorgesehen (gefunden: ${OS_VER})"; exit 1; } ;;
  fedora) OS_FAMILY=fedora ;;
  *) echo "Nur für AlmaLinux 10 (bzw. Rocky/RHEL 10) oder Fedora Server vorgesehen"; exit 1 ;;
esac
exec > >(tee -a "$LOG") 2>&1

step() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*"; }
install_file() { # src dest mode
  install -D -m "${3:-0644}" -o root -g root "$1" "$2"
  restorecon -F "$2" 2>/dev/null || true
  # Prüfsumme für den AIDE-Abgleich festhalten: selbst eingespielte Dateien gelten dann nicht als Abweichung
  [[ -x /usr/local/sbin/aide-abgleich ]] && /usr/local/sbin/aide-abgleich --eigene "$2" 2>/dev/null || true
}

# -----------------------------------------------------------------------------
# Proxy (optional) – zuerst, damit dnf/Podman/git den Internetzugang finden
PROXY_URL="${PROXY_URL:-}"
NO_PROXY_LIST="localhost,127.0.0.1,::1,.local,proxy,frontend,backend,keycloak,db,keycloak-db${NO_PROXY_EXTRA:+,${NO_PROXY_EXTRA}}"
if [[ -n "$PROXY_URL" ]]; then
  [[ "$PROXY_URL" =~ ^https?://[A-Za-z0-9._@:%-]+:[0-9]{2,5}/?$ ]] || { echo "PROXY_URL muss so aussehen: http://proxy.example.local:8080"; exit 1; }
  export http_proxy="$PROXY_URL" https_proxy="$PROXY_URL" HTTP_PROXY="$PROXY_URL" HTTPS_PROXY="$PROXY_URL" \
         no_proxy="$NO_PROXY_LIST" NO_PROXY="$NO_PROXY_LIST"
  # dnf (dnf4 und dnf5 lesen [main] in /etc/dnf/dnf.conf)
  if grep -q '^proxy=' /etc/dnf/dnf.conf; then sed -i "s#^proxy=.*#proxy=${PROXY_URL}#" /etc/dnf/dnf.conf
  else sed -i "/^\[main\]/a proxy=${PROXY_URL}" /etc/dnf/dnf.conf; fi
  # Shells (Admins) und git (auch für das Dienstkonto)
  cat > /etc/profile.d/90-proxy.sh <<PEOF
export http_proxy="${PROXY_URL}" https_proxy="${PROXY_URL}" HTTP_PROXY="${PROXY_URL}" HTTPS_PROXY="${PROXY_URL}"
export no_proxy="${NO_PROXY_LIST}" NO_PROXY="${NO_PROXY_LIST}"
PEOF
  chmod 0644 /etc/profile.d/90-proxy.sh
  git config --system http.proxy "$PROXY_URL" 2>/dev/null || true
  # PackageKit (Cockpit → Aktualisierungen) liest den Proxy aus dnf.conf nicht – eigene Umgebung per Drop-in
  install -d -m 0755 /etc/systemd/system/packagekit.service.d
  printf '[Service]\nEnvironment="http_proxy=%s" "https_proxy=%s" "HTTP_PROXY=%s" "HTTPS_PROXY=%s" "no_proxy=%s" "NO_PROXY=%s"\n' \
    "$PROXY_URL" "$PROXY_URL" "$PROXY_URL" "$PROXY_URL" "$NO_PROXY_LIST" "$NO_PROXY_LIST" > /etc/systemd/system/packagekit.service.d/90-proxy.conf
  chmod 0644 /etc/systemd/system/packagekit.service.d/90-proxy.conf
  systemctl daemon-reload; systemctl try-restart packagekit.service 2>/dev/null || true
  chmod 0644 /etc/gitconfig 2>/dev/null || true   # umask 027 würde sie für Dienstkonten unlesbar machen
fi

echo "Start Härtung: $(date -Is) auf $(hostname -f 2>/dev/null || cat /etc/hostname)$([[ $IS_WSL == yes ]] && echo ' (WSL2)')"

# -----------------------------------------------------------------------------
step "1. System aktualisieren & Pakete minimieren (OPS.1.1.3, CM-7)"
# AlmaLinux: "age" (Backup-Verschlüsselung) gibt es nur in EPEL – EPEL einbinden (signiert, Schlüssel im Paket)
if [[ "$OS_FAMILY" == el ]]; then
  rpm -q epel-release &>/dev/null || dnf -y install epel-release
  # einige EPEL-Pakete brauchen Bibliotheken aus CRB (CodeReady Builder)
  dnf -y install dnf-plugins-core >/dev/null 2>&1 || true
  dnf config-manager --set-enabled crb 2>/dev/null || dnf config-manager setopt crb.enabled=1 2>/dev/null || true
  ok "EPEL und CRB aktiv (${OS_ID} ${OS_VER})"
fi
dnf -y upgrade --refresh
BASE_PKGS="policycoreutils-python-utils audit aide chrony firewalld openssh-server age openssl tar jq libpwquality shadow-utils iproute rsync sudo"
# Container-Laufzeit: rootless Podman mit pasta (Netz), Quadlet (systemd) und PyYAML für den Unit-Erzeuger
CONTAINER_PKGS="podman passt container-selinux python3-pyyaml"
if [[ "$SERVER_ROLE" == logserver ]]; then
  # Log-Server: keine Container-Laufzeit, dafür rsyslog mit TLS (GnuTLS)
  BASE_PKGS="${BASE_PKGS} rsyslog rsyslog-gnutls e2fsprogs"
elif [[ "$INSTALL_PODMAN" == yes ]]; then
  BASE_PKGS="${BASE_PKGS} ${CONTAINER_PKGS}"
fi
# shellcheck disable=SC2086
dnf -y install $BASE_PKGS setools-console dnf5-plugin-automatic || dnf -y install $BASE_PKGS dnf-automatic
for p in telnet telnet-server rsh rsh-server ypbind ypserv tftp tftp-server talk xinetd vsftpd; do
  rpm -q "$p" &>/dev/null && dnf -y remove "$p" && ok "entfernt: $p"
done
ok "Pakete aktualisiert"

# -----------------------------------------------------------------------------
step "2. Nicht benötigte Dienste deaktivieren (SYS.1.3)"
for s in avahi-daemon.service avahi-daemon.socket cups.service cups.socket bluetooth.service \
         ModemManager.service rpcbind.service rpcbind.socket nfs-server.service \
         cockpit.socket kdump.service; do
  [[ "$s" == cockpit.socket && "$COCKPIT" == yes ]] && continue
  if systemctl list-unit-files "$s" &>/dev/null && systemctl is-enabled "$s" &>/dev/null; then
    systemctl disable --now "$s" && ok "deaktiviert: $s"
  fi
done
# Strg+Alt+Entf: ctrl-alt-del.target ist unter Fedora ein Alias auf reboot.target – "systemctl mask" lehnt
# Aliase ab. Darum direkt auf /dev/null verlinken; zusätzlich 7x schnell hintereinander (Burst) wirkungslos.
ln -sfn /dev/null /etc/systemd/system/ctrl-alt-del.target
install -d -m 0755 /etc/systemd/system.conf.d
printf '[Manager]\nCtrlAltDelBurstAction=none\n' > /etc/systemd/system.conf.d/90-bsi-ctrlaltdel.conf
systemctl daemon-reload
ok "Strg+Alt+Entf deaktiviert"
install_file "${FILES}/modprobe/90-bsi-blacklist.conf" /etc/modprobe.d/90-bsi-blacklist.conf
# Namensauflösung per Multicast (LLMNR Port 5355, mDNS 5353) abschalten – im Servernetz unnötig, Spoofing-Risiko
if systemctl is-enabled systemd-resolved &>/dev/null; then
  install -d -m 0755 /etc/systemd/resolved.conf.d
  printf '[Resolve]\nLLMNR=no\nMulticastDNS=no\n' > /etc/systemd/resolved.conf.d/90-bsi.conf
  chmod 0644 /etc/systemd/resolved.conf.d/90-bsi.conf
  systemctl try-restart systemd-resolved && ok "LLMNR/mDNS deaktiviert (systemd-resolved)"
fi

# -----------------------------------------------------------------------------
step "3. SELinux enforcing (SYS.1.3, AC-3)"
if [[ "$IS_WSL" == yes ]]; then
  sed -i 's/^SELINUX=.*/SELINUX=enforcing/' /etc/selinux/config
  warn "WSL2: Der WSL-Kernel enthält kein SELinux – Konfiguration gesetzt, Durchsetzung nicht möglich (verify: N/A)"
elif [[ "$(getenforce)" == "Disabled" ]]; then
  warn "SELinux ist deaktiviert – Relabel beim nächsten Boot wird vorbereitet"
  sed -i 's/^SELINUX=.*/SELINUX=enforcing/' /etc/selinux/config
  touch /.autorelabel
else
  sed -i 's/^SELINUX=.*/SELINUX=enforcing/' /etc/selinux/config
  sed -i 's/^SELINUXTYPE=.*/SELINUXTYPE=targeted/' /etc/selinux/config
  setenforce 1
fi
# Container-Booleans restriktiv (nur was die Werkbank braucht – nichts davon)
for b in container_manage_cgroup=off container_use_devices=off virt_use_nfs=off virt_use_samba=off \
         container_connect_any=off selinuxuser_execheap=off selinuxuser_execstack=off \
         ssh_sysadm_login=off deny_ptrace=on; do
  name="${b%%=*}"; val="${b#*=}"
  if getsebool "$name" &>/dev/null; then setsebool -P "$name" "$val"; ok "SELinux-Boolean $name=$val"; fi
done
ok "SELinux: $(getenforce 2>/dev/null || echo n/a)"

# -----------------------------------------------------------------------------
step "4. Kryptorichtlinie (TR-02102 / SC-13)"
# Ausnahme (dokumentiert): Proxys mit SSL-Inspection stellen oft RSA-2048-Zertifikate aus, die die
# BSI-Richtlinie (RSA >= 3072) ablehnt. CRYPTO_MIN_RSA=2048 senkt nur die RSA-Mindestlänge.
SUB=""
if [[ -n "${CRYPTO_MIN_RSA:-}" ]]; then
  [[ "$CRYPTO_MIN_RSA" =~ ^(2048|3072)$ ]] || { echo "CRYPTO_MIN_RSA muss 2048 oder 3072 sein"; exit 1; }
  install -d -m 0755 /etc/crypto-policies/policies/modules
  printf 'min_rsa_size = %s\nmin_dh_size = %s\n' "$CRYPTO_MIN_RSA" "$CRYPTO_MIN_RSA" > /etc/crypto-policies/policies/modules/WBRSA.pmod
  chmod 0644 /etc/crypto-policies/policies/modules/WBRSA.pmod
  SUB=":WBRSA"
  warn "Abweichung von TR-02102: RSA/DH-Mindestlänge ${CRYPTO_MIN_RSA} bit (z. B. wegen SSL-Inspection des Proxys) – im Sicherheitskonzept dokumentieren"
fi
if [[ -f /usr/share/crypto-policies/policies/BSI.pol ]]; then
  update-crypto-policies --set "BSI${SUB}" && ok "Crypto-Policy BSI${SUB} aktiv"
else
  # Ab AlmaLinux/RHEL 10 gibt es die Unterrichtlinie NO-SHA1 nicht mehr: DEFAULT lässt dort schon keine SHA-1-Signaturen zu.
  POL="DEFAULT"
  for d in /usr/share/crypto-policies /etc/crypto-policies; do
    if [[ -f "$d/policies/modules/NO-SHA1.pmod" ]]; then POL="DEFAULT:NO-SHA1"; fi
  done
  if update-crypto-policies --set "${POL}${SUB}"; then ok "Crypto-Policy ${POL}${SUB} aktiv (BSI-Policy nicht verfügbar)"
  else warn "Crypto-Policy ${POL}${SUB} ließ sich nicht setzen – aktiv bleibt $(update-crypto-policies --show 2>/dev/null || echo unbekannt)"; fi
fi

# -----------------------------------------------------------------------------
step "5. Konten, Passwortqualität, Sperren, sudo (ORP.4, AC-2/AC-7)"
install_file "${FILES}/security/90-bsi-pwquality.conf" /etc/security/pwquality.conf.d/90-bsi.conf
install_file "${FILES}/security/faillock.conf" /etc/security/faillock.conf
authselect current &>/dev/null && authselect enable-feature with-faillock >/dev/null 2>&1 || true
sed -i 's/^UMASK.*/UMASK\t\t027/' /etc/login.defs
grep -q '^ENCRYPT_METHOD' /etc/login.defs && sed -i 's/^ENCRYPT_METHOD.*/ENCRYPT_METHOD YESCRYPT/' /etc/login.defs || echo 'ENCRYPT_METHOD YESCRYPT' >> /etc/login.defs
install_file "${FILES}/misc/umask.sh" /etc/profile.d/99-umask.sh
install_file "${FILES}/sudoers/90-bsi" /etc/sudoers.d/90-bsi 0440
visudo -cf /etc/sudoers.d/90-bsi >/dev/null && ok "sudo-Härtung geprüft"
mkdir -p /var/log/sudo-io && chmod 0700 /var/log/sudo-io
getent group sshusers >/dev/null || groupadd -r sshusers
for u in $ADMIN_USERS; do
  if id "$u" &>/dev/null; then usermod -aG sshusers,wheel "$u"; ok "Admin $u → sshusers, wheel"; else warn "Konto $u existiert nicht"; fi
done
passwd -l root >/dev/null 2>&1 && ok "Root-Passwort gesperrt (Konsole: sudo über personalisierte Konten)"

# -----------------------------------------------------------------------------
step "6. SSH-Härtung (TR-02102-4, AC-17)"
systemctl enable --now sshd >/dev/null 2>&1 || warn "sshd konnte nicht gestartet werden"
if [[ "$SKIP_SSH" == "yes" ]]; then
  warn "SSH-Härtung übersprungen (SKIP_SSH=yes)"
else
  has_key=no
  for u in $ADMIN_USERS; do
    h="$(getent passwd "$u" | cut -d: -f6)"
    [[ -s "${h}/.ssh/authorized_keys" ]] && has_key=yes
  done
  # WSL: kein Aussperr-Risiko (Konsole über "wsl" bleibt immer erreichbar)
  if [[ "$has_key" != "yes" && "$IS_WSL" == yes ]]; then
    warn "WSL2: kein authorized_keys gefunden – SSH-Härtung wird trotzdem angewendet (Login danach nur mit Schlüssel)"
    has_key=yes
  fi
  if [[ "$has_key" != "yes" ]]; then
    warn "Kein Admin mit authorized_keys gefunden – SSH-Härtung NICHT angewendet (Aussperr-Schutz)."
  else
    [[ -f /etc/ssh/ssh_host_ecdsa_key ]] || ssh-keygen -q -t ecdsa -b 384 -N '' -f /etc/ssh/ssh_host_ecdsa_key
    # Schwache RSA-Hostkeys ersetzen
    if [[ -f /etc/ssh/ssh_host_rsa_key ]] && (( $(ssh-keygen -lf /etc/ssh/ssh_host_rsa_key | awk '{print $1}') < 3072 )); then
      rm -f /etc/ssh/ssh_host_rsa_key*; ssh-keygen -q -t rsa -b 4096 -N '' -f /etc/ssh/ssh_host_rsa_key
    fi
    install_file "${FILES}/misc/issue.net" /etc/issue.net
    install_file "${FILES}/ssh/00-bsi-hardening.conf" /etc/ssh/sshd_config.d/00-bsi-hardening.conf 0600
    if sshd_err="$(sshd -t 2>&1)"; then systemctl reload sshd; ok "sshd neu geladen (Key-only, kein Root, starke Algorithmen)"
    else warn "sshd -t fehlgeschlagen – Konfiguration wird zurückgenommen: ${sshd_err}"; rm -f /etc/ssh/sshd_config.d/00-bsi-hardening.conf; fi
    # Wirkt die Härtung wirklich? (z. B. fehlt in manchen sshd_config das "Include sshd_config.d")
    if [[ -f /etc/ssh/sshd_config.d/00-bsi-hardening.conf ]] && ! sshd -T 2>/dev/null | grep -qix 'permitrootlogin no'; then
      if ! grep -qiE '^\s*Include\s+/etc/ssh/sshd_config\.d/' /etc/ssh/sshd_config; then
        sed -i '1i Include /etc/ssh/sshd_config.d/*.conf' /etc/ssh/sshd_config
        if sshd -t; then systemctl reload sshd; ok "sshd_config: Include für sshd_config.d ergänzt"
        else sed -i '1{/^Include \/etc\/ssh\/sshd_config.d/d}' /etc/ssh/sshd_config; warn "Include für sshd_config.d nicht möglich (sshd -t)"; fi
      else
        warn "sshd übernimmt die Härtung nicht – prüfen mit: sudo sshd -T | grep -i permitrootlogin"
      fi
    fi
  fi
fi

# -----------------------------------------------------------------------------
step "7. Firewall – firewalld/nftables, Default DROP (NET.3.2, SC-7)"
systemctl enable --now firewalld || { warn "firewalld startet nicht"; [[ "$IS_WSL" == yes ]] || exit 1; }
if [[ "$ADMIN_CIDR" == all ]]; then
  SSH_RULE='<rule><service name="ssh"/><log prefix="SSH " level="info"><limit value="10/m"/></log><accept><limit value="10/m"/></accept></rule>'
  warn "Kein Admin-Netz: SSH aus allen Netzen (nur Schlüssel, max. 10 neue Verbindungen/Minute, faillock)"
else
  SSH_RULE="<rule family=\"ipv4\"><source address=\"${ADMIN_CIDR}\"/><service name=\"ssh\"/><log prefix=\"SSH-ADMIN \" level=\"info\"><limit value=\"10/m\"/></log><accept/></rule>"
fi
if [[ "$SERVER_ROLE" == logserver ]]; then
  # Zone heißt auch auf dem Log-Server "werkbank" (gleiche Prüfungen); offen sind nur SSH und Syslog über TLS
  SYSLOG_RULE=""
  for c in $LOG_CLIENT_CIDR; do
    if [[ "$c" == all ]]; then SYSLOG_RULE="<port port=\"${LOG_PORT}\" protocol=\"tcp\"/>"; break; fi
    SYSLOG_RULE+="<rule family=\"ipv4\"><source address=\"${c}\"/><port port=\"${LOG_PORT}\" protocol=\"tcp\"/><accept/></rule>"
  done
  awk -v r="$SSH_RULE" -v s="$SYSLOG_RULE" '{ sub(/@SSH_RULE@/, r); sub(/@SYSLOG_RULE@/, s); print }' "${FILES}/firewalld/logserver.xml" > /etc/firewalld/zones/werkbank.xml
  [[ "$LOG_CLIENT_CIDR" == all ]] && warn "Syslog-TLS (${LOG_PORT}) aus allen Netzen – nur Clients mit Zertifikat der Log-CA werden angenommen. Enger: LOG_CLIENT_CIDR=…"
else
  awk -v r="$SSH_RULE" '{ sub(/@SSH_RULE@/, r); print }' "${FILES}/firewalld/werkbank.xml" > /etc/firewalld/zones/werkbank.xml
fi
install -d -m 0755 /etc/werkbank
printf 'ADMIN_CIDR=%s\nCOCKPIT=%s\nCOCKPIT_CIDR=%s\nSERVER_ROLE=%s\nLOG_CLIENT_CIDR=%s\nLOG_PORT=%s\n' "$ADMIN_CIDR" "$COCKPIT" "$COCKPIT_CIDR" "$SERVER_ROLE" "$LOG_CLIENT_CIDR" "$LOG_PORT" > /etc/werkbank/hardening.env
restorecon -F /etc/firewalld/zones/werkbank.xml || true
firewall-cmd --reload >/dev/null
if command -v nmcli >/dev/null; then
  IFACES="$(nmcli -t -f DEVICE,TYPE device status | awk -F: '$2=="ethernet"{print $1}')"
else
  IFACES="$(ip -o link show | awk -F': ' '{print $2}' | sed 's/@.*//' | grep -E '^(eth|en)' || true)"
fi
for ifc in $IFACES; do
  firewall-cmd --permanent --zone=werkbank --change-interface="$ifc" >/dev/null && ok "Interface $ifc → Zone werkbank"
done
firewall-cmd --set-default-zone=werkbank >/dev/null
firewall-cmd --permanent --remove-service=cockpit --zone=werkbank >/dev/null 2>&1 || true
# Cockpit (optional, COCKPIT=yes): Weboberfläche zur Serververwaltung auf 9090 – nur TLS, Anmeldung über PAM
# (lokales Kennwort, faillock, root gesperrt über /etc/cockpit/disallowed-users). Die Zonendatei wird oben
# neu geschrieben – eine frühere Freigabe ist damit entfernt, wenn COCKPIT nicht mehr yes ist.
if [[ "$COCKPIT" == yes ]]; then
  rpm -q cockpit-ws &>/dev/null || dnf -y install cockpit-ws cockpit-system cockpit-bridge
  install -d -m 0755 /etc/cockpit
  touch /etc/cockpit/cockpit.conf
  sed -i -E '/^\s*AllowUnencrypted\s*=/d' /etc/cockpit/cockpit.conf   # kein unverschlüsseltes HTTP
  grep -qx root /etc/cockpit/disallowed-users 2>/dev/null || echo root >> /etc/cockpit/disallowed-users
  systemctl enable --now cockpit.socket >/dev/null
  if [[ "$COCKPIT_CIDR" == all ]]; then
    firewall-cmd --permanent --zone=werkbank --add-service=cockpit >/dev/null
  else
    firewall-cmd --permanent --zone=werkbank --add-rich-rule="rule family=\"ipv4\" source address=\"${COCKPIT_CIDR}\" service name=\"cockpit\" accept" >/dev/null
  fi
  ok "Cockpit freigegeben: https://$(hostname -f 2>/dev/null || hostname):9090 (aus: ${COCKPIT_CIDR})"
fi
firewall-cmd --set-log-denied=unicast >/dev/null
firewall-cmd --reload >/dev/null
ok "Aktive Zone: $(firewall-cmd --get-default-zone) – $(firewall-cmd --zone=werkbank --list-services)"

# -----------------------------------------------------------------------------
step "8. Kernel/sysctl-Härtung (SYS.1.3, SC-5)"
install_file "${FILES}/sysctl/90-bsi-hardening.conf" /etc/sysctl.d/90-bsi-hardening.conf
if [[ "$IS_WSL" == yes ]]; then
  # Windows leitet localhost:443 direkt auf 127.0.0.1:443 in der VM weiter (ohne PREROUTING/forward-port)
  printf '# WSL2: Werkbank (rootless) bindet 80/443 direkt\nnet.ipv4.ip_unprivileged_port_start = 80\n' > /etc/sysctl.d/91-wsl.conf
  warn "WSL2: Kernel wird von allen WSL-Distributionen geteilt – sysctl-Werte (z. B. ip_forward=0) wirken auch dort"
fi
sysctl --system >/dev/null 2>&1 && ok "sysctl angewendet" || warn "sysctl: einzelne Parameter nicht setzbar (sysctl --system prüfen)"
mkdir -p /etc/systemd/coredump.conf.d
printf '[Coredump]\nStorage=none\nProcessSizeMax=0\n' > /etc/systemd/coredump.conf.d/90-bsi.conf
printf '* hard core 0\n' > /etc/security/limits.d/90-nocore.conf

# -----------------------------------------------------------------------------
step "9. Dateisysteme: /tmp & /dev/shm (SYS.1.3)"
install_file "${FILES}/misc/tmp.mount.conf" /etc/systemd/system/tmp.mount.d/90-bsi.conf
if ! grep -qE '^\S+\s+/dev/shm\s' /etc/fstab; then
  echo 'tmpfs /dev/shm tmpfs defaults,nosuid,nodev,noexec 0 0' >> /etc/fstab
fi
systemctl daemon-reload
mount -o remount,nosuid,nodev,noexec /dev/shm || true
ok "Mount-Optionen gesetzt (Neustart von tmp.mount beim nächsten Boot)"

# -----------------------------------------------------------------------------
step "10. Protokollierung: auditd & journald (OPS.1.1.5, AU-2/AU-9/AU-11)"
if [[ "$SERVER_ROLE" == logserver ]]; then
  # Log-Server: ohne Regeln für Werkbank und Container (die Pfade gibt es hier nicht), dafür Regeln für die
  # empfangenen Protokolle, die Zertifikate und die Siegelkette – vor "-e 2" (danach nimmt der Kernel nichts mehr an)
  { grep -vE '^-w /(srv|home)/werkbank/|-k container$|^-e 2' "${FILES}/audit/90-bsi.rules"
    # Repo "logserver" (files/) – dieses fedora-hardening/ liegt dort als identische Kopie
    cat "${HERE}/../../files/audit-logserver.rules"
    printf '\n## Regeln unveränderlich machen (Änderung nur nach Neustart) – MUSS letzte Zeile sein\n-e 2\n'
  } > /etc/audit/rules.d/90-bsi.rules
  chmod 0640 /etc/audit/rules.d/90-bsi.rules; restorecon -F /etc/audit/rules.d/90-bsi.rules 2>/dev/null || true
else
  install_file "${FILES}/audit/90-bsi.rules" /etc/audit/rules.d/90-bsi.rules 0640
fi
# Protokolldateien begrenzen: höchstens 3 GB, auf kleinen Partitionen 60 % davon; danach ersetzt auditd die älteste.
# Länger aufbewahrt werden sie auf dem zentralen Log-Server. Wird der Platz trotzdem knapp, warnt auditd im Journal
# (unter 20 % frei) und räumt auf (unter 5 %). "single" wäre hier eine Falle: root ist gesperrt, im Wartungsmodus
# käme niemand mehr auf den Server. Erst wenn gar nichts mehr geht, hält er an.
audit_conf() { # Schlüssel Wert
  if grep -qE "^$1[[:space:]]*=" /etc/audit/auditd.conf; then sed -i -E "s|^$1[[:space:]]*=.*|$1 = $2|" /etc/audit/auditd.conf
  else echo "$1 = $2" >> /etc/audit/auditd.conf; fi
}
AUDIT_MB="$(df -Pm /var/log/audit 2>/dev/null | awk 'NR==2{print int($2*0.6)}')"; AUDIT_MB="${AUDIT_MB:-3000}"
(( AUDIT_MB > 3000 )) && AUDIT_MB=3000
(( AUDIT_MB < 500 )) && AUDIT_MB=500
audit_conf max_log_file 50
audit_conf num_logs $(( AUDIT_MB / 50 ))
audit_conf max_log_file_action rotate
audit_conf space_left '20%'
audit_conf space_left_action syslog
audit_conf admin_space_left '5%'
audit_conf admin_space_left_action rotate
audit_conf disk_full_action halt
audit_conf log_group root
if [[ "$IS_WSL" == yes ]]; then
  warn "WSL2: Der WSL-Kernel enthält kein Audit-Subsystem – Regeln installiert, auditd nicht aktivierbar (verify: N/A)"
else
  systemctl enable auditd >/dev/null
  pkill -HUP -x auditd 2>/dev/null || true   # auditd.conf neu einlesen (Neustart per systemctl ist gesperrt)
  augenrules --check >/dev/null 2>&1 || true
  augenrules --load >/dev/null 2>&1 || warn "Audit-Regeln sind bereits immutable (-e 2) – werden nach Neustart aktiv"
fi
install_file "${FILES}/journald/90-bsi.conf" /etc/systemd/journald.conf.d/90-bsi.conf
mkdir -p /var/log/journal && systemd-tmpfiles --create --prefix /var/log/journal
systemctl restart systemd-journald
if [[ ! -f /var/log/journal/$(cat /etc/machine-id)/fss ]]; then
  journalctl --setup-keys --force > /root/journal-fss-verification-key.txt 2>&1 || true
  chmod 0400 /root/journal-fss-verification-key.txt
  warn "FSS-Verifikationsschlüssel in /root/journal-fss-verification-key.txt – OFFLINE sichern und Datei löschen!"
fi
ok "auditd & journald konfiguriert"

# -----------------------------------------------------------------------------
step "11. Zeitsynchronisation (chrony)"
install_file "${FILES}/misc/chrony-sources.conf" /etc/chrony.d/90-werkbank-sources.conf
# Nicht jede chrony.conf bindet /etc/chrony.d ein – sicherstellen
grep -qE '^\s*(confdir|include)\s+/etc/chrony\.d' /etc/chrony.conf || printf '\n# Admin-Werkbank: zusätzliche Zeitquellen\nconfdir /etc/chrony.d\n' >> /etc/chrony.conf
if [[ -n "${NTP_SERVERS:-}" ]]; then
  : > /etc/chrony.d/90-werkbank-sources.conf
  for s in $NTP_SERVERS; do echo "server $s iburst" >> /etc/chrony.d/90-werkbank-sources.conf; done
  # Interne Zeitquellen vorgegeben: öffentliche Pools abschalten (in abgeschotteten Netzen ohnehin unerreichbar)
  sed -i -E 's/^(pool|server)\s/# \1 /' /etc/chrony.conf
  ok "Zeitserver: ${NTP_SERVERS}"
else
  # NTP_SERVERS=oeffentlich: eigene Quellen leeren, Pool der Distribution wieder aktivieren
  : > /etc/chrony.d/90-werkbank-sources.conf
  sed -i -E 's/^# (pool|server)\s/\1 /' /etc/chrony.conf
  ok "Zeitserver: öffentliche (Pool der Distribution)"
fi
if systemctl enable --now chronyd >/dev/null 2>&1 && systemctl restart chronyd; then ok "chrony aktiv: $(chronyc -n sources 2>/dev/null | grep -c '^\^') Zeitquelle(n)"; else warn "chrony konnte nicht gestartet werden"; fi

# -----------------------------------------------------------------------------
step "12. Automatische Sicherheitsupdates (OPS.1.1.3, SI-2)"
install_file "${FILES}/dnf/automatic.conf" /etc/dnf/automatic.conf
# Alter Ablageort (dnf5 < 5.2.x): existiert die Datei, liest dnf5-automatic SIE statt /etc/dnf/automatic.conf und
# warnt "Configuration file location … is deprecated". Beiseitelegen, damit nur unsere Konfiguration gilt.
if [[ -f /etc/dnf/dnf5-plugins/automatic.conf ]]; then
  mv -f /etc/dnf/dnf5-plugins/automatic.conf /etc/dnf/dnf5-plugins/automatic.conf.veraltet
  ok "Veraltete /etc/dnf/dnf5-plugins/automatic.conf beiseitegelegt (gilt jetzt nur /etc/dnf/automatic.conf)"
fi
if systemctl list-unit-files dnf5-automatic.timer &>/dev/null; then
  systemctl enable --now dnf5-automatic.timer >/dev/null && ok "dnf5-automatic.timer aktiv"
else
  systemctl enable --now dnf-automatic.timer >/dev/null && ok "dnf-automatic.timer aktiv"
fi

# -----------------------------------------------------------------------------
step "13. Dateiintegrität – AIDE (SI-7)"
if [[ ! -f /var/lib/aide/aide.db.gz ]]; then
  aide --init >/dev/null 2>&1 && mv -f /var/lib/aide/aide.db.new.gz /var/lib/aide/aide.db.gz && ok "AIDE-Datenbank initialisiert"
fi
# Prüfung täglich und nach jedem Paketupdate; Änderungen aus signierten Paketupdates übernimmt aide-abgleich
# selbst (rpm -V), alles andere bleibt als Warnung in der Härtung stehen.
"${HERE}/install-aide-abgleich.sh" >/dev/null && ok "AIDE-Timer aktiv, Abgleich nach Paketupdates (aide-nach-update.path)" \
  || warn "AIDE-Abgleich konnte nicht eingerichtet werden"

# -----------------------------------------------------------------------------
step "14. Dienstkonto & rootless Podman (SYS.1.6)"
if [[ "$SERVER_ROLE" == logserver ]]; then
  ok "Rolle logserver: kein Dienstkonto, keine Container-Laufzeit, kein App-Backup (VM-Sicherung)"
else
if ! id "$WB_USER" &>/dev/null; then
  useradd --system --create-home --home-dir "/home/${WB_USER}" --shell /sbin/nologin "$WB_USER"
  ok "Dienstkonto $WB_USER angelegt (keine Login-Shell)"
fi
grep -q "^${WB_USER}:" /etc/subuid || usermod --add-subuids 200000-265535 "$WB_USER"
grep -q "^${WB_USER}:" /etc/subgid || usermod --add-subgids 200000-265535 "$WB_USER"
WB_UID="$(id -u "$WB_USER")"
install -d -m 0750 -o "$WB_USER" -g "$WB_USER" /srv/werkbank "$APP_DIR"
install -d -m 0700 -o "$WB_USER" -g "$WB_USER" /srv/backup/werkbank

# Rootless-Container brauchen delegierte cgroup-Controller (cpu/io für Ressourcenlimits)
if ! cmp -s "${FILES}/systemd/user-delegate.conf" /etc/systemd/system/user@.service.d/delegate.conf; then
  install_file "${FILES}/systemd/user-delegate.conf" /etc/systemd/system/user@.service.d/delegate.conf
  systemctl daemon-reload
  systemctl try-restart "user@${WB_UID}.service" 2>/dev/null || true
  ok "cgroup-Delegation (cpu, cpuset, io, memory, pids) für Benutzerdienste"
fi
if [[ ! -f /sys/fs/cgroup/cgroup.controllers ]]; then
  warn "cgroup v2 nicht aktiv – Ressourcenlimits der Container greifen rootless nicht."
  [[ "$IS_WSL" == yes ]] && warn "WSL2: in %UserProfile%\\.wslconfig unter [wsl2] 'kernelCommandLine = cgroup_no_v1=all' setzen, dann 'wsl --shutdown'"
fi

# Schutz für Bestandsserver: Läuft hier noch rootless Docker mit Daten, NICHT umstellen (würde die
# Anwendung anhalten). Der Umstieg auf Podman geschieht über eine neue VM und den Datenumzug.
if [[ "$INSTALL_PODMAN" == "yes" ]] && rpm -q docker-ce &>/dev/null && [[ "${PODMAN_TROTZ_DOCKER:-no}" != yes ]] \
   && [[ -d "$(getent passwd "$WB_USER" | cut -d: -f6)/.local/share/docker/volumes" ]]; then
  warn "Bestehende Docker-Installation mit Daten gefunden: Container-Laufzeit bleibt unverändert (Umstieg auf Podman nur über neue VM + Umzug, siehe Installationsanleitung). Erzwingen: PODMAN_TROTZ_DOCKER=yes"
  INSTALL_PODMAN=no
fi
if [[ "$INSTALL_PODMAN" == "yes" ]]; then
  # Rootless Podman (Quadlet): die Container laufen als systemd-Benutzerdienste des Dienstkontos
  # (~/.config/containers/systemd/, erzeugt von install/quadlet.py). Kein Daemon, kein Socket mit root-Rechten.
  # shellcheck disable=SC2086
  rpm -q $CONTAINER_PKGS &>/dev/null || dnf -y install $CONTAINER_PKGS
  # Docker aus früheren Installationen (Fedora): nicht automatisch entfernen – dort liegen ggf. noch Daten
  if rpm -q docker-ce &>/dev/null || rpm -q moby-engine &>/dev/null; then
    systemctl disable --now docker.service docker.socket containerd.service >/dev/null 2>&1 || true
    warn "Docker ist noch installiert (Altbestand). Nach dem Datenumzug entfernen: dnf remove docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin docker-ce-rootless-extras"
  fi
  rm -f /etc/modules-load.d/werkbank-docker.conf
  loginctl enable-linger "$WB_USER"
  sleep 2
  WB_HOME="$(getent passwd "$WB_USER" | cut -d: -f6)"
  # Konfigurationsordner gehören dem Dienstkonto (install -D würde sie als root anlegen)
  install -d -m 0750 -o "$WB_USER" -g "$WB_USER" "${WB_HOME}/.config" "${WB_HOME}/.config/containers" \
    "${WB_HOME}/.config/containers/systemd" "${WB_HOME}/.config/systemd" "${WB_HOME}/.config/systemd/user" \
    "${WB_HOME}/.config/environment.d"
  # containers.conf: journald-Protokolle, pasta, feste Adressbereiche außerhalb typischer Firmennetze (198.18.0.0/15),
  # laufende Container bekommen KEINEN Proxy (http_proxy=false)
  install -m 0644 -o "$WB_USER" -g "$WB_USER" "${FILES}/podman/containers.conf" "${WB_HOME}/.config/containers/containers.conf"
  # Kurznamen von Images (FROM node:22-alpine) nur gegen Docker Hub auflösen – ohne TTY sonst Abbruch
  install -m 0644 -o "$WB_USER" -g "$WB_USER" "${FILES}/podman/registries.conf" "${WB_HOME}/.config/containers/registries.conf"
  if [[ -n "$PROXY_URL" ]]; then
    # Proxy für Pulls/Builds (systemd-Benutzerdienste und werkbank-ctl); Container selbst erhalten ihn nicht
    printf 'HTTP_PROXY=%s\nHTTPS_PROXY=%s\nNO_PROXY=%s\nhttp_proxy=%s\nhttps_proxy=%s\nno_proxy=%s\n' \
      "$PROXY_URL" "$PROXY_URL" "$NO_PROXY_LIST" "$PROXY_URL" "$PROXY_URL" "$NO_PROXY_LIST" \
      | install -m 0644 -o "$WB_USER" -g "$WB_USER" /dev/stdin "${WB_HOME}/.config/environment.d/90-proxy.conf"
    ok "Proxy ${PROXY_URL} für Podman (${WB_USER}) gesetzt"
  else
    rm -f "${WB_HOME}/.config/environment.d/90-proxy.conf"
  fi
  # Reste von rootless Docker (frühere Läufe) entfernen, Daten in ~/.local/share/docker bleiben
  rm -f "${WB_HOME}/.config/systemd/user/docker.service" "${WB_HOME}/.config/systemd/user/default.target.wants/docker.service"
  rm -rf "${WB_HOME}/.config/systemd/user/docker.service.d"
  chown -R "$WB_USER:$WB_USER" "${WB_HOME}/.config"
  restorecon -RF "$WB_HOME" 2>/dev/null || true
  # Befehle als Dienstkonto mit vollständiger Benutzerumgebung (HOME, D-Bus der User-Session)
  as_wb() {
    runuser -u "$WB_USER" -- env -i HOME="$WB_HOME" USER="$WB_USER" LOGNAME="$WB_USER" \
      PATH=/usr/local/bin:/usr/bin:/usr/sbin:/bin:/sbin XDG_RUNTIME_DIR="/run/user/${WB_UID}" \
      DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/${WB_UID}/bus" "$@"
  }
  systemctl start "user@${WB_UID}.service" 2>/dev/null || true
  for _ in $(seq 1 15); do [[ -S "/run/user/${WB_UID}/bus" ]] && break; sleep 1; done
  as_wb systemctl --user stop docker >/dev/null 2>&1 || true
  as_wb systemctl --user daemon-reload
  # neue subuid/subgid-Bereiche übernehmen
  as_wb podman system migrate >/dev/null 2>&1 || true
  if ! as_wb podman info >/tmp/werkbank-podman.log 2>&1; then
    cat /tmp/werkbank-podman.log >>"$LOG"; tail -n 15 /tmp/werkbank-podman.log; rm -f /tmp/werkbank-podman.log
    warn "podman info als ${WB_USER} fehlgeschlagen"; exit 1
  fi
  rm -f /tmp/werkbank-podman.log
  ok "Rootless Podman $(as_wb podman version --format '{{.Client.Version}}' 2>/dev/null) für ${WB_USER} bereit (Quadlet, Netz pasta, Protokolle journald)"
fi

# Backup-Timer
sed "s/@WB_UID@/${WB_UID}/g" "${FILES}/systemd/werkbank-backup.service" > /etc/systemd/system/werkbank-backup.service
install_file "${FILES}/systemd/werkbank-backup.timer" /etc/systemd/system/werkbank-backup.timer
systemctl daemon-reload && systemctl enable werkbank-backup.timer >/dev/null && ok "Backup-Timer aktiviert (02:15)"
fi  # SERVER_ROLE werkbank

# -----------------------------------------------------------------------------
step "14b. Weitere Maßnahmen: Sitzungen, cron/at, Dateirechte, zentrale Protokolle (SYS.1.1, SYS.1.3, OPS.1.1.5)"
# Inaktive Shells automatisch abmelden (SYS.1.1 – Bildschirmsperre/Sitzungsende; NIST AC-12)
cat > /etc/profile.d/98-tmout.sh <<TEOF
# Abmeldung inaktiver interaktiver Shells (BSI SYS.1.1, NIST AC-12)
TMOUT=${SHELL_TIMEOUT}
readonly TMOUT
export TMOUT
TEOF
chmod 0644 /etc/profile.d/98-tmout.sh
ok "Inaktive Shells werden nach ${SHELL_TIMEOUT} s abgemeldet"
# cron/at nur für root (Allow-Liste statt Deny-Liste)
for f in cron at; do
  printf 'root\n' > "/etc/${f}.allow"; chmod 0600 "/etc/${f}.allow"; chown root:root "/etc/${f}.allow"
  rm -f "/etc/${f}.deny"
done
ok "cron/at nur für root (cron.allow, at.allow)"
# Restriktive Rechte für sicherheitsrelevante Dateien
for f in /etc/crontab /etc/ssh/sshd_config /boot/grub2/grub.cfg /boot/grub2/user.cfg; do
  [[ -f "$f" ]] && chmod 0600 "$f" && chown root:root "$f"
done
for d in /etc/cron.d /etc/cron.hourly /etc/cron.daily /etc/cron.weekly /etc/cron.monthly; do
  [[ -d "$d" ]] && chmod 0700 "$d" && chown root:root "$d"
done
chmod 0000 /etc/shadow /etc/gshadow 2>/dev/null || true
chmod 0644 /etc/passwd /etc/group
ok "Dateirechte gesetzt (crontab, cron-Verzeichnisse, sshd_config, GRUB, shadow)"
# Lokaler Anmeldehinweis wie bei SSH
install_file "${FILES}/misc/issue.net" /etc/issue
# Zentrale Protokollierung (optional): rsyslog leitet Journal, auditd und Container-Protokolle per TLS
# (gegenseitige Zertifikatsprüfung) an den Log-Server weiter – gemeinsames Skript für alle Server
# Werkbank-Repo: frontend/public/agent/, Repo "logserver": client/ (identische Kopie)
LOG_CLIENT="${HERE}/../../frontend/public/agent/werkbank-log-client.sh"
[[ -f "$LOG_CLIENT" ]] || LOG_CLIENT="${HERE}/../../client/werkbank-log-client.sh"
if [[ "$SERVER_ROLE" == logserver ]]; then
  ok "Rolle logserver: Protokolle werden hier empfangen (logserver-install.sh (Repo logserver))"
elif [[ -n "$LOG_SERVER" ]]; then
  lc_args=(--server "$LOG_SERVER")
  [[ -n "${LOG_CLIENT_PAKET:-}" ]] && lc_args+=(--paket "$LOG_CLIENT_PAKET")
  if bash "$LOG_CLIENT" "${lc_args[@]}"; then ok "Protokolle werden an ${LOG_SERVER} weitergeleitet (TLS, Puffer 1 GB)"
  else
    warn "Weiterleitung an ${LOG_SERVER} nicht eingerichtet (Zertifikatspaket fehlt?) – Protokolle bleiben lokal. Anleitung: README im Repo logserver, Abschnitt \"Server anbinden\""
  fi
else
  if grep -qs 'StreamDriverMode="1"' /etc/rsyslog.d/90-werkbank-remote.conf; then
    ok "Log-Weiterleitung (eingerichtet mit werkbank-log-client.sh) bleibt bestehen: $(sed -n 's/.*target="\([^"]*\)" port="\([0-9]*\)".*/\1:\2/p' /etc/rsyslog.d/90-werkbank-remote.conf | head -1)"
  else
    # alte, unverschlüsselte Weiterleitung früherer Versionen entfernen
    if [[ -f /etc/rsyslog.d/90-werkbank-remote.conf ]]; then rm -f /etc/rsyslog.d/90-werkbank-remote.conf; systemctl try-restart rsyslog 2>/dev/null || true; fi
    warn "Kein LOG_SERVER angegeben – Protokolle bleiben lokal (versiegelt). Härtung zeigt das als 'nicht umgesetzt'."
  fi
fi
printf 'LOG_SERVER=%s\nSHELL_TIMEOUT=%s\n' "$LOG_SERVER" "$SHELL_TIMEOUT" >> /etc/werkbank/hardening.env

# -----------------------------------------------------------------------------
step "14c. Kernel-Startparameter, su, Paketsignaturen, Konten (SYS.1.3, OPS.1.1.3, CIS)"
# Kernel-Startparameter: Speicher-Härtung, Audit ab Boot, kein vsyscall/debugfs (gilt nach dem nächsten Neustart)
BOOT_ARGS="slab_nomerge init_on_alloc=1 init_on_free=1 page_alloc.shuffle=1 pti=on randomize_kstack_offset=on vsyscall=none debugfs=off audit=1 audit_backlog_limit=8192"
if [[ "$IS_WSL" == yes ]]; then
  warn "WSL2: Kernel-Startparameter setzt Windows (.wslconfig) – übersprungen"
elif command -v grubby >/dev/null 2>&1; then
  grubby --update-kernel=ALL --args="$BOOT_ARGS" && ok "Kernel-Startparameter gesetzt (aktiv nach Neustart)"
  printf 'GRUB_CMDLINE_LINUX_DEFAULT_WB="%s"\n' "$BOOT_ARGS" > /etc/werkbank/boot-args.env
else
  warn "grubby fehlt – Kernel-Startparameter nicht gesetzt"
fi
# Paketsignaturen erzwingen
grep -q '^gpgcheck' /etc/dnf/dnf.conf && sed -i 's/^gpgcheck.*/gpgcheck=True/' /etc/dnf/dnf.conf || echo 'gpgcheck=True' >> /etc/dnf/dnf.conf
grep -q '^localpkg_gpgcheck' /etc/dnf/dnf.conf && sed -i 's/^localpkg_gpgcheck.*/localpkg_gpgcheck=True/' /etc/dnf/dnf.conf || echo 'localpkg_gpgcheck=True' >> /etc/dnf/dnf.conf
sed -i 's/^gpgcheck\s*=\s*0/gpgcheck=1/' /etc/yum.repos.d/*.repo 2>/dev/null || true
ok "Paketsignaturen werden geprüft (auch lokale Pakete)"
# su nur für Mitglieder von wheel
# (nach pam_rootok, damit root selbst weiterhin su nutzen kann; Fedora liefert die Zeile auskommentiert mit)
if [[ -f /etc/pam.d/su ]] && ! grep -qE '^auth\s+required\s+pam_wheel.so' /etc/pam.d/su; then
  if grep -qE '^#\s*auth\s+required\s+pam_wheel.so use_uid' /etc/pam.d/su; then
    sed -i -E 's/^#\s*(auth\s+required\s+pam_wheel.so use_uid)/\1/' /etc/pam.d/su
  else
    sed -i '/pam_rootok.so/a auth            required        pam_wheel.so use_uid' /etc/pam.d/su
  fi
fi
ok "su nur für die Gruppe wheel"
# Kennwort-Historie (letzte 5 nicht wiederverwenden) für lokale Konten
if authselect current &>/dev/null; then authselect enable-feature with-pwhistory >/dev/null 2>&1 || true; fi
mkdir -p /etc/security && printf 'remember = 5\nenforce_for_root\n' > /etc/security/pwhistory.conf
# Systemkonten ohne Anmelde-Shell (außer root, sync, shutdown, halt)
while IFS=: read -r u _ uid _ _ _ sh; do
  [[ "$uid" -lt 1000 && "$u" != root && "$u" != sync && "$u" != shutdown && "$u" != halt ]] || continue
  case "$sh" in /sbin/nologin|/usr/sbin/nologin|/bin/false|/usr/bin/false) ;; *) usermod -s /usr/sbin/nologin "$u" && ok "Systemkonto $u: keine Anmelde-Shell" ;; esac
done < /etc/passwd
# Home-Verzeichnisse nicht für andere lesbar
for h in /home/*; do [[ -d "$h" ]] && chmod o-rwx "$h"; done
# Notfall-Shell auf tty9 sperren
systemctl mask --now debug-shell.service >/dev/null 2>&1 || true
ok "Konten, Home-Verzeichnisse und debug-shell gehärtet"

# -----------------------------------------------------------------------------
step "14d. Speicherhärtung: hardened_malloc für Netz- und Systemdienste (SYS.1.3, SI-16)"
HARDENED_MALLOC="${HARDENED_MALLOC:-$([[ -f /etc/hardened-malloc/aus ]] && echo no || echo yes)}"
if [[ "$HARDENED_MALLOC" =~ ^(no|nein|0)$ ]]; then
  if [[ -f /usr/local/lib64/libhardened_malloc.so || ! -f /etc/hardened-malloc/aus ]]; then "${HERE}/hardened-malloc.sh" --entfernen; fi
  warn "hardened_malloc bewusst aus (HARDENED_MALLOC=no)"
else
  "${HERE}/hardened-malloc.sh" || warn "hardened_malloc konnte nicht eingerichtet werden"
fi

# -----------------------------------------------------------------------------
step "14e. Anwendungskontrolle: nur vertraute Programme (fapolicyd) (SYS.1.3.A10, OPS.1.1.4)"
AK_MODUS="${ANWENDUNGSKONTROLLE:-$(tr -cd 'a-z' < /etc/anwendungskontrolle/modus 2>/dev/null || true)}"
AK_MODUS="${AK_MODUS:-beobachten}"
case "$AK_MODUS" in yes|ja|an) AK_MODUS=beobachten ;; no|nein) AK_MODUS=aus ;; esac
if [[ "$IS_WSL" == yes ]]; then
  warn "WSL2: Anwendungskontrolle (fapolicyd) übersprungen"
elif [[ ! "$AK_MODUS" =~ ^(beobachten|erzwingen|aus)$ ]]; then
  warn "ANWENDUNGSKONTROLLE='${AK_MODUS}' unbekannt (beobachten|erzwingen|aus) – übersprungen"
else
  # Ordner mit eigenen Programmen/Python-Skripten: Anwendung und der Klon, aus dem die Härtung läuft
  install -d -m 0755 /etc/anwendungskontrolle
  touch /etc/anwendungskontrolle/pfade
  for p in "$(cd "${HERE}/../.." && pwd)" "$([[ "$SERVER_ROLE" == werkbank ]] && echo "$APP_DIR")"; do
    if [[ -n "$p" ]] && ! grep -qxF "$p" /etc/anwendungskontrolle/pfade; then printf '%s\n' "$p" >> /etc/anwendungskontrolle/pfade; fi
  done
  if [[ "$AK_MODUS" == aus ]]; then "${HERE}/anwendungskontrolle.sh" aus || true
  else "${HERE}/anwendungskontrolle.sh" einrichten "$AK_MODUS" || warn "Anwendungskontrolle konnte nicht eingerichtet werden"; fi
fi

# -----------------------------------------------------------------------------
step "14f. Honeypot-Datei: Lockzugang mit Alarm bei jedem Lesezugriff (OPS.1.1.5, DER.1)"
KOEDER="${KOEDER:-$([[ -f /etc/werkbank-koeder/aus ]] && echo no || echo yes)}"
"${HERE}/koeder.sh" "$([[ "$KOEDER" =~ ^(no|nein|0)$ ]] && echo --entfernen || echo --einrichten)" \
  || warn "Honeypot-Datei konnte nicht eingerichtet werden"

# -----------------------------------------------------------------------------
# Stündliche Server-Prüfung (Einstellungen → Härtung in der Werkbank)
"${HERE}/install-security-report.sh" && ok "Server-Prüfung eingerichtet (werkbank-security-report.timer)" || warn "Server-Prüfung konnte nicht eingerichtet werden"

# -----------------------------------------------------------------------------
step "15. Abschluss"
# Abschlussprüfung
"${HERE}/verify.sh" || true
echo
echo "Härtung abgeschlossen. Empfohlen: Neustart (Audit-Regeln immutable, tmp.mount, Kernelparameter)."
echo "Protokoll: $LOG"
