#!/usr/bin/env bash
# Admin-Werkbank – Härtungsprüfung für beliebige Linux-Server (Fedora/RHEL/Alma/Rocky, Ubuntu/Debian, SUSE)
#
# Prüft nur, ändert nichts. Angelehnt an BSI IT-Grundschutz SYS.1.3 / SYS.1.1 und TR-02102-4 (SSH).
# Für Server ohne die Werkbank-Härtung (harden.sh): Der Patch-Agent ab 1.2 ruft dieses Skript stündlich auf
# und meldet das Ergebnis auf der Seite „Sicherheit“ – solange kein Bericht von security-report.sh existiert.
#
#   werkbank-security-check              lesbare Ausgabe (OK / FEHLER / WARNUNG …), Exit 1 bei Fehlern
#   werkbank-security-check --json DATEI einzeiliger JSON-Bericht für den Agent (Format wie security-report.sh)
#
# Als root ausführen (sshd -T, /etc/shadow, sudoers). Ohne root werden diese Prüfungen übersprungen.
# Soll-Zeitserver: NTP_SERVERS (Umgebung oder /etc/werkbank-agent/agent.conf), sonst nur Anzeige ohne Soll;
# NTP_SERVERS=aus schaltet diese Prüfung ab.
set -uo pipefail
export LC_ALL=C
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

VERSION="1.3.0"
JSON_OUT=""
case "${1:-}" in
  --json) JSON_OUT="${2:-}"; [ -n "$JSON_OUT" ] || { echo "Aufruf: $0 --json DATEI" >&2; exit 2; } ;;
  --version) echo "$VERSION"; exit 0 ;;
  -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  "") ;;
  *) echo "Unbekannte Option: $1 (--json DATEI, --version)" >&2; exit 2 ;;
esac

tmp="$(mktemp)"; trap 'rm -f "$tmp" "$tmp.json"' EXIT
ROOT=0; [ "$(id -u)" -eq 0 ] && ROOT=1
FAILS=0

jesc() { local v="${1//\\/\\\\}"; v="${v//\"/\\\"}"; v="${v//[$'\t\r\n']/ }"; printf '%s' "$v" | tr -d '\000-\037'; }
add() { # Bereich Titel Status Detail
  printf '{"section":"%s","title":"%s","status":"%s","detail":"%s"}\n' "$(jesc "$1")" "$(jesc "$2")" "$3" "$(jesc "${4:0:1900}")" >> "$tmp"
  [ "$3" = "fail" ] && FAILS=$((FAILS + 1))
  if [ -z "$JSON_OUT" ]; then
    local l
    case "$3" in pass) l="OK      " ;; fail) l="FEHLER  " ;; warn) l="WARNUNG " ;; info) l="INFO    " ;; na) l="N/A     " ;; *) l="SKIP    " ;; esac
    printf '%s %-10s %s%s\n' "$l" "$1" "$2" "${4:+ – $4}"
  fi
}
have() { command -v "$1" >/dev/null 2>&1; }
sysctl_v() { local f="/proc/sys/${1//.//}"; [ -r "$f" ] && tr -d '\n' < "$f"; }

OS_ID=""; OS_LIKE=""; OS_PRETTY="$(uname -s)"
if [ -r /etc/os-release ]; then
  OS_ID="$(. /etc/os-release && printf '%s' "${ID:-}")"
  OS_LIKE="$(. /etc/os-release && printf '%s' "${ID_LIKE:-}")"
  OS_PRETTY="$(. /etc/os-release && printf '%s' "${PRETTY_NAME:-$ID}")"
fi
FAMILY=other
case " $OS_ID $OS_LIKE " in
  *" debian "*|*" ubuntu "*) FAMILY=debian ;;
  *" fedora "*|*" rhel "*|*" centos "*) FAMILY=rhel ;;
  *" suse "*|*" opensuse "*|*" sles "*) FAMILY=suse ;;
esac
add "System" "Betriebssystem" info "$OS_PRETTY, Kernel $(uname -r), Prüfskript $VERSION"
[ "$ROOT" = 1 ] || add "System" "Ausführung als root" warn "ohne root fehlen SSH-, Konten- und sudo-Prüfungen"

# ---------------------------------------------------------------- SSH (TR-02102-4)
SSHD_CFG=""
if [ "$ROOT" = 1 ] && have sshd; then
  SSHD_CFG="$(sshd -T 2>/dev/null | tr 'A-Z' 'a-z')"
  if [ -z "$SSHD_CFG" ]; then # z. B. fehlende Hostkeys im Container: Konfiguration selbst lesen (erster Wert gewinnt)
    SSHD_CFG="$(cat /etc/ssh/sshd_config.d/*.conf /etc/ssh/sshd_config 2>/dev/null | sed 's/#.*//' | awk 'NF>=2 && tolower($1)!="match" && !seen[tolower($1)]++ {k=tolower($1); $1=""; sub(/^ +/,""); print k, tolower($0)}')"
    [ -n "$SSHD_CFG" ] && add "SSH" "sshd -T" warn "nicht ausführbar – Werte aus sshd_config gelesen (Standardwerte fehlen)"
  fi
fi
sv() { awk -v k="$1" '$1==k {sub(/^[^ ]+ /,""); print; exit}' <<<"$SSHD_CFG"; }
if ! have sshd && [ ! -e /etc/ssh/sshd_config ]; then
  add "SSH" "SSH-Server" na "kein sshd installiert"
elif [ -z "$SSHD_CFG" ]; then
  add "SSH" "SSH-Konfiguration" skip "nur als root prüfbar"
else
  v="$(sv permitrootlogin)"
  case "$v" in no) add "SSH" "Root-Anmeldung gesperrt" pass "PermitRootLogin no" ;;
    prohibit-password|without-password) add "SSH" "Root-Anmeldung gesperrt" warn "PermitRootLogin $v (nur Schlüssel) – besser no" ;;
    *) add "SSH" "Root-Anmeldung gesperrt" fail "PermitRootLogin ${v:-yes (Standard)}" ;; esac
  v="$(sv passwordauthentication)"
  [ "$v" = no ] && add "SSH" "Kennwort-Anmeldung aus" pass "PasswordAuthentication no" \
    || add "SSH" "Kennwort-Anmeldung aus" warn "PasswordAuthentication ${v:-yes (Standard)} – nur Schlüssel empfohlen"
  v="$(sv kbdinteractiveauthentication)"; [ -z "$v" ] && v="$(sv challengeresponseauthentication)"
  [ "$v" = yes ] && [ "$(sv passwordauthentication)" = no ] && add "SSH" "Keyboard-Interactive aus" warn "KbdInteractiveAuthentication yes (Kennwort über PAM weiter möglich)"
  v="$(sv permitemptypasswords)"
  [ "$v" = yes ] && add "SSH" "Leere Kennwörter verboten" fail "PermitEmptyPasswords yes" || add "SSH" "Leere Kennwörter verboten" pass "PermitEmptyPasswords ${v:-no}"
  v="$(sv x11forwarding)"
  [ "$v" = yes ] && add "SSH" "X11-Weiterleitung aus" warn "X11Forwarding yes" || add "SSH" "X11-Weiterleitung aus" pass "X11Forwarding ${v:-no}"
  v="$(sv maxauthtries)"
  if [ -n "$v" ] && [ "$v" -le 4 ] 2>/dev/null; then add "SSH" "MaxAuthTries ≤ 4" pass "$v"; else add "SSH" "MaxAuthTries ≤ 4" warn "${v:-6 (Standard)}"; fi
  v="$(sv logingracetime)"
  if [ -n "$v" ] && [ "${v%s}" -le 60 ] 2>/dev/null; then add "SSH" "LoginGraceTime ≤ 60 s" pass "$v"; else add "SSH" "LoginGraceTime ≤ 60 s" warn "${v:-120 (Standard)}"; fi
  v="$(sv clientaliveinterval)"
  if [ -n "$v" ] && [ "$v" -gt 0 ] 2>/dev/null; then add "SSH" "Leerlauf-Trennung" pass "ClientAliveInterval $v, CountMax $(sv clientalivecountmax)"; else add "SSH" "Leerlauf-Trennung" warn "ClientAliveInterval ${v:-0} (aus)"; fi
  weak=""
  for k in ciphers macs kexalgorithms; do
    v="$(sv "$k")"; [ -z "$v" ] && continue
    w="$(tr ',' '\n' <<<"$v" | grep -E -- '-cbc$|^arcfour|^3des|hmac-md5|hmac-sha1($|-)|umac-64|diffie-hellman-group(1|14)-sha1|diffie-hellman-group-exchange-sha1' | paste -sd, -)"
    [ -n "$w" ] && weak+="${weak:+; }$k: $w"
  done
  [ -z "$weak" ] && add "SSH" "Keine schwachen Algorithmen (TR-02102-4)" pass "kein CBC, SHA-1, MD5" || add "SSH" "Keine schwachen Algorithmen (TR-02102-4)" fail "$weak"
  au="$(sv allowusers)"; ag="$(sv allowgroups)"
  [ -n "$au$ag" ] && add "SSH" "Anmeldung auf Benutzer/Gruppen beschränkt" pass "${au:+AllowUsers $au }${ag:+AllowGroups $ag}" \
    || add "SSH" "Anmeldung auf Benutzer/Gruppen beschränkt" warn "weder AllowUsers noch AllowGroups gesetzt"
fi

# ---------------------------------------------------------------- Netz
fw=""
if have firewall-cmd && [ "$(firewall-cmd --state 2>/dev/null)" = running ]; then fw="firewalld (Zone $(firewall-cmd --get-default-zone 2>/dev/null))"
elif have ufw && [ -r /etc/ufw/ufw.conf ] && grep -q '^ENABLED=yes' /etc/ufw/ufw.conf && systemctl is-active -q ufw 2>/dev/null; then fw="ufw"
elif have systemctl && systemctl is-active -q nftables 2>/dev/null; then fw="nftables"
elif [ "$ROOT" = 1 ] && have nft && [ "$(nft list ruleset 2>/dev/null | grep -c 'policy drop')" -gt 0 ]; then fw="nftables-Regeln mit policy drop"
fi
[ -n "$fw" ] && add "Netz" "Paketfilter aktiv" pass "$fw" || add "Netz" "Paketfilter aktiv" fail "weder firewalld, ufw noch nftables aktiv"
for s in "net.ipv4.conf.all.accept_redirects 0" "net.ipv4.conf.all.send_redirects 0" "net.ipv4.conf.all.accept_source_route 0" \
         "net.ipv4.tcp_syncookies 1" "net.ipv4.icmp_echo_ignore_broadcasts 1" "net.ipv6.conf.all.accept_redirects 0"; do
  k="${s% *}"; want="${s#* }"; v="$(sysctl_v "$k")"
  if [ -z "$v" ]; then add "Netz" "$k = $want" na "nicht vorhanden"
  elif [ "$v" = "$want" ]; then add "Netz" "$k = $want" pass "$v"
  else add "Netz" "$k = $want" warn "ist $v"; fi
done
v="$(sysctl_v net.ipv4.conf.all.rp_filter)"
case "$v" in 1|2) add "Netz" "Reverse-Path-Filter" pass "rp_filter $v" ;; "") ;; *) add "Netz" "Reverse-Path-Filter" warn "rp_filter $v" ;; esac
v="$(sysctl_v net.ipv4.ip_forward)"
[ "$v" = 1 ] && add "Netz" "IP-Weiterleitung" info "an (bei Docker, rootful Podman oder Routern normal)" || add "Netz" "IP-Weiterleitung" pass "aus"
if have ss; then
  p="$(ss -Htlnu 2>/dev/null | awk '{print $1"/"$5}' | grep -vE '(127\.0\.0\.[0-9]+|\[::1\]|%lo):' | sed -E 's#^(tcp|udp)/.*:([0-9]+)$#\2/\1#' | sort -un -t/ -k1,1 | paste -sd' ' -)"
  add "Netz" "Offene Ports (nicht nur localhost)" info "${p:-keine}"
fi

# ---------------------------------------------------------------- Updates
case "$FAMILY" in
  rhel)
    if systemctl is-enabled -q dnf-automatic.timer 2>/dev/null || systemctl is-enabled -q dnf-automatic-install.timer 2>/dev/null || systemctl is-enabled -q dnf5-automatic.timer 2>/dev/null; then
      add "Updates" "Automatische Sicherheitsupdates" pass "dnf-automatic aktiv"
    else add "Updates" "Automatische Sicherheitsupdates" warn "dnf-automatic nicht aktiv (Patch-Stand der Werkbank zeigt offene Updates)"; fi ;;
  debian)
    if [ -r /etc/apt/apt.conf.d/20auto-upgrades ] && grep -qE 'Unattended-Upgrade\s+"1"' /etc/apt/apt.conf.d/20auto-upgrades && dpkg -s unattended-upgrades >/dev/null 2>&1; then
      add "Updates" "Automatische Sicherheitsupdates" pass "unattended-upgrades aktiv"
    else add "Updates" "Automatische Sicherheitsupdates" warn "unattended-upgrades nicht aktiv"; fi ;;
  *) add "Updates" "Automatische Sicherheitsupdates" skip "für $OS_PRETTY nicht geprüft" ;;
esac
if [ -e /var/run/reboot-required ]; then add "Updates" "Kein Neustart offen" warn "/var/run/reboot-required vorhanden"
elif have needs-restarting; then needs-restarting -r >/dev/null 2>&1 && add "Updates" "Kein Neustart offen" pass "" || add "Updates" "Kein Neustart offen" warn "needs-restarting -r meldet Neustart"
fi

# ---------------------------------------------------------------- Protokollierung
if have systemctl && systemctl is-active -q auditd 2>/dev/null; then add "Protokoll" "auditd läuft" pass ""
else add "Protokoll" "auditd läuft" warn "auditd nicht aktiv (Nachvollziehbarkeit von Admin-Aktionen)"; fi
if [ -d /var/log/journal ] || grep -qsE '^\s*Storage\s*=\s*persistent' /etc/systemd/journald.conf /etc/systemd/journald.conf.d/*.conf; then
  add "Protokoll" "Journal bleibt nach Neustart erhalten" pass ""
else add "Protokoll" "Journal bleibt nach Neustart erhalten" warn "Journal nur im RAM (/var/log/journal fehlt)"; fi
# Zentrale Protokollierung (OPS.1.1.5.A6/DER.1): Weiterleitung per werkbank-log-client.sh (TLS, Zertifikatsprüfung)
RFWD=/etc/rsyslog.d/90-werkbank-remote.conf
if [ -s /etc/logserver/logserver.env ]; then
  add "Protokoll" "Protokolle an zentralen Log-Server" pass "dieser Server ist der zentrale Log-Server"
elif [ -s "$RFWD" ] && grep -q 'StreamDriverMode="1"' "$RFWD" && grep -q 'x509/name' "$RFWD"; then
  if have systemctl && ! systemctl is-active -q rsyslog 2>/dev/null; then
    add "Protokoll" "Protokolle an zentralen Log-Server" fail "eingerichtet, aber rsyslog läuft nicht"
  else
    add "Protokoll" "Protokolle an zentralen Log-Server" pass "$(sed -n 's/.*target="\([^"]*\)" port="\([0-9]*\)".*/\1:\2/p' "$RFWD" | head -1), TLS mit gegenseitiger Zertifikatsprüfung"
  fi
elif [ -s "$RFWD" ]; then
  add "Protokoll" "Protokolle an zentralen Log-Server" warn "Weiterleitung ohne TLS (alte Einrichtung) – neu mit werkbank-log-client.sh"
elif grep -qsE '^[^#]*(omfwd|@@?[A-Za-z0-9])' /etc/rsyslog.conf /etc/rsyslog.d/*.conf 2>/dev/null || { [ -d /etc/syslog-ng ] && grep -qsr 'destination' /etc/syslog-ng 2>/dev/null; }; then
  add "Protokoll" "Protokolle an zentralen Log-Server" info "eigene Weiterleitung gefunden (nicht über werkbank-log-client.sh) – Verschlüsselung selbst prüfen"
else
  add "Protokoll" "Protokolle an zentralen Log-Server" warn "Protokolle nur lokal – ein Angreifer mit root kann sie löschen"
fi

# ---------------------------------------------------------------- Konten
u0="$(awk -F: '$3==0 {print $1}' /etc/passwd | paste -sd' ' -)"
[ "$u0" = root ] && add "Konten" "Nur root hat UID 0" pass "" || add "Konten" "Nur root hat UID 0" fail "UID 0: $u0"
if [ "$ROOT" = 1 ]; then
  e="$(awk -F: '$2=="" {print $1}' /etc/shadow | paste -sd' ' -)"
  [ -z "$e" ] && add "Konten" "Keine Konten ohne Kennwort" pass "" || add "Konten" "Keine Konten ohne Kennwort" fail "$e"
  r="$(awk -F: '$1=="root" {print $2}' /etc/shadow)"
  case "$r" in '!'*|'*'*) add "Konten" "root-Kennwort gesperrt" pass "Anmeldung nur über sudo" ;;
    *) add "Konten" "root-Kennwort gesperrt" info "root hat ein Kennwort (für Konsole/Notfall ggf. gewollt)" ;; esac
  n="$(cat /etc/sudoers /etc/sudoers.d/* 2>/dev/null | sed 's/#.*//' | grep -c 'NOPASSWD')"
  [ "$n" -eq 0 ] && add "Konten" "sudo nur mit Kennwort" pass "" || add "Konten" "sudo nur mit Kennwort" warn "$n NOPASSWD-Regel(n) in sudoers"
  m="$(stat -c %a /etc/shadow 2>/dev/null)"
  case "$m" in 0|400|600|640) add "Konten" "/etc/shadow geschützt" pass "Rechte $m" ;; *) add "Konten" "/etc/shadow geschützt" fail "Rechte $m" ;; esac
fi

# ---------------------------------------------------------------- System
if have getenforce; then
  v="$(getenforce 2>/dev/null)"
  [ "$v" = Enforcing ] && add "System" "SELinux erzwingend" pass "" || add "System" "SELinux erzwingend" fail "SELinux $v"
elif [ -d /sys/kernel/security/apparmor ]; then
  if have aa-status && [ "$ROOT" = 1 ]; then n="$(aa-status --enforced 2>/dev/null || echo 0)"; else n="?"; fi
  [ "$n" != 0 ] && add "System" "AppArmor aktiv" pass "${n} Profil(e) erzwingend" || add "System" "AppArmor aktiv" warn "keine Profile erzwingend"
else add "System" "SELinux/AppArmor" fail "keine Mandatory Access Control aktiv"; fi
for s in "kernel.randomize_va_space 2" "kernel.kptr_restrict 1" "kernel.dmesg_restrict 1" "fs.protected_hardlinks 1" "fs.protected_symlinks 1" "fs.suid_dumpable 0"; do
  k="${s% *}"; want="${s#* }"; v="$(sysctl_v "$k")"
  if [ -z "$v" ]; then continue
  elif [ "$v" -ge "$want" ] 2>/dev/null && { [ "$k" != fs.suid_dumpable ] || [ "$v" = 0 ]; }; then add "System" "$k = $want" pass "$v"
  else add "System" "$k = $want" warn "ist $v"; fi
done
if have systemctl; then
  v="$(systemctl is-enabled ctrl-alt-del.target 2>/dev/null)"
  [ "$v" = masked ] || [ "$(readlink -f /etc/systemd/system/ctrl-alt-del.target 2>/dev/null)" = /dev/null ] \
    && add "System" "Strg+Alt+Entf ohne Neustart" pass "" || add "System" "Strg+Alt+Entf ohne Neustart" warn "ctrl-alt-del.target nicht maskiert"
fi
o="$(findmnt -no OPTIONS /tmp 2>/dev/null)"
if [ -z "$o" ]; then add "System" "/tmp eigene Partition (noexec,nosuid)" warn "/tmp liegt auf dem Wurzeldateisystem"
elif [[ ",$o," == *",noexec,"* && ",$o," == *",nosuid,"* ]]; then add "System" "/tmp eigene Partition (noexec,nosuid)" pass "$o"
else add "System" "/tmp eigene Partition (noexec,nosuid)" warn "Optionen: $o"; fi

# Heap-Härtung: GrapheneOS hardened_malloc in Netz- und Systemdiensten (SSH-Schnellbefehl „hardened_malloc einrichten“)
if [ "$ROOT" = 1 ] && have systemctl; then
  hm_n=0; hm_y=0; hm_with=""; hm_without=""
  for u in sshd rsyslog chronyd nginx; do
    pid=$(systemctl show -p MainPID --value "$u.service" 2>/dev/null)
    [ -n "$pid" ] && [ "$pid" != 0 ] || continue
    hm_n=$((hm_n+1))
    if grep -q libhardened_malloc "/proc/$pid/maps" 2>/dev/null; then hm_y=$((hm_y+1)); hm_with="$hm_with $u"; else hm_without="$hm_without $u"; fi
  done
  if [ "$hm_n" -gt 0 ]; then
    if [ "$hm_y" -eq "$hm_n" ]; then add "System" "Heap-Härtung (hardened_malloc)" pass "aktiv in:${hm_with}"
    elif [ "$hm_y" -gt 0 ]; then add "System" "Heap-Härtung (hardened_malloc)" warn "aktiv in:${hm_with}; ohne:${hm_without}"
    else add "System" "Heap-Härtung (hardened_malloc)" warn "nicht eingerichtet (${hm_without# }) – SSH-Schnellbefehl hardened_malloc einrichten"; fi
  fi
fi

# ---------------------------------------------------------------- Betrieb
if have timedatectl; then
  [ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" = yes ] && add "Betrieb" "Uhrzeit synchronisiert" pass "" \
    || add "Betrieb" "Uhrzeit synchronisiert" warn "NTP nicht synchronisiert"
fi
# Interne Zeitserver eingetragen? (chrony oder systemd-timesyncd)
NTP_WANT="${NTP_SERVERS:-}"
[ -n "$NTP_WANT" ] || NTP_WANT="$(sed -n 's/^NTP_SERVERS=//p' /etc/werkbank-agent/agent.conf 2>/dev/null | tail -n1 | tr -d "\"'")"
if [ "$NTP_WANT" != aus ]; then
  ntp_svc=""; ntp_have=""
  if have systemctl && { systemctl is-active -q chronyd 2>/dev/null || systemctl is-active -q chrony 2>/dev/null; }; then
    ntp_svc=chrony
    ntp_have="$(cat /etc/chrony.conf /etc/chrony.d/*.conf /etc/chrony/chrony.conf /etc/chrony/conf.d/*.conf /etc/chrony/sources.d/*.sources 2>/dev/null \
      | awk '$1=="server"||$1=="pool"||$1=="peer" {print $2}' | sort -u | tr '\n' ' ')"
  elif have systemctl && systemctl is-active -q systemd-timesyncd 2>/dev/null; then
    ntp_svc=timesyncd
    ntp_have="$(timedatectl show-timesync -p SystemNTPServers --value 2>/dev/null)"
    [ -n "$ntp_have" ] || ntp_have="$(cat /etc/systemd/timesyncd.conf /etc/systemd/timesyncd.conf.d/*.conf 2>/dev/null | sed -n 's/^[[:space:]]*NTP=//p' | tail -n1)"
  fi
  if [ -z "$ntp_svc" ]; then
    add "Betrieb" "Interne Zeitserver (NTP)" warn "weder chrony noch systemd-timesyncd aktiv${NTP_WANT:+ – Soll: $NTP_WANT}"
  elif [ -z "$NTP_WANT" ]; then
    # kein Soll hinterlegt: nur öffentliche oder fehlende Quellen beanstanden
    case " $ntp_have" in
      *[!\ ]*) case "$ntp_have" in
          *pool.ntp.org*|*ubuntu.com*|*debian.*) add "Betrieb" "Interne Zeitserver (NTP)" warn "$ntp_svc nutzt öffentliche Quellen: ${ntp_have% } – SSH-Schnellbefehl Interne Zeitserver eintragen" ;;
          *) add "Betrieb" "Interne Zeitserver (NTP)" pass "$ntp_svc: ${ntp_have% } (kein Soll in agent.conf hinterlegt)" ;;
        esac ;;
      *) add "Betrieb" "Interne Zeitserver (NTP)" warn "$ntp_svc ohne Quelle – SSH-Schnellbefehl Interne Zeitserver eintragen" ;;
    esac
  else
    ntp_miss=""
    for n in $NTP_WANT; do case " $ntp_have " in *" $n "*) ;; *) ntp_miss+="$n " ;; esac; done
    ntp_extra=""
    for n in $ntp_have; do case " $NTP_WANT " in *" $n "*) ;; *) ntp_extra+="$n " ;; esac; done
    if [ -z "$ntp_miss" ]; then
      add "Betrieb" "Interne Zeitserver (NTP)" pass "$ntp_svc: ${NTP_WANT}${ntp_extra:+ (zusätzlich: ${ntp_extra% })}"
    else
      add "Betrieb" "Interne Zeitserver (NTP)" warn "$ntp_svc nutzt ${ntp_have:-keine Quelle}; fehlt: ${ntp_miss% } – SSH-Schnellbefehl Interne Zeitserver eintragen"
    fi
  fi
fi
full=""; warnfs=""
while read -r pct mnt; do
  pct="${pct%\%}"; [ -n "$pct" ] || continue
  if [ "$pct" -ge 90 ]; then full+="$mnt $pct % "; elif [ "$pct" -ge 80 ]; then warnfs+="$mnt $pct % "; fi
done < <(df -P -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null | awk 'NR>1 {print $5, $6}')
if [ -n "$full" ]; then add "Betrieb" "Plattenplatz" fail "$full"
elif [ -n "$warnfs" ]; then add "Betrieb" "Plattenplatz" warn "$warnfs"
else add "Betrieb" "Plattenplatz" pass "alle Dateisysteme unter 80 %"; fi
if [ "$ROOT" = 1 ] && have journalctl; then
  n="$(journalctl -q --no-pager --since -24h -t sshd -t sshd-session 2>/dev/null | grep -cE 'Failed (password|publickey)|Invalid user')"
  if [ "$n" -ge 100 ]; then add "Betrieb" "Fehlgeschlagene SSH-Anmeldungen (24 h)" warn "$n – fail2ban oder Quell-IP-Beschränkung prüfen"
  else add "Betrieb" "Fehlgeschlagene SSH-Anmeldungen (24 h)" info "$n"; fi
fi

# ---------------------------------------------------------------- Ausgabe
if [ -n "$JSON_OUT" ]; then
  {
    printf '{"generatedAt":"%s","hostname":"%s","checks":[' "$(date -Is)" "$(jesc "$(hostname -f 2>/dev/null || hostname)")"
    paste -sd, "$tmp" | tr -d '\n'
    printf ']}\n'
  } > "$tmp.json"
  install -m 0600 "$tmp.json" "$JSON_OUT" || exit 1
else
  echo
  p=$(grep -c '"status":"pass"' "$tmp"); f=$(grep -c '"status":"fail"' "$tmp"); w=$(grep -c '"status":"warn"' "$tmp")
  echo "Ergebnis: $p OK, $f Fehler, $w Warnungen. Nichts wurde geändert."
fi
[ "$FAILS" -eq 0 ]
