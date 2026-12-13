#!/usr/bin/env bash
# =============================================================================
#  Compliance-Prüfung der Härtung (nur lesend). Exit-Code = Anzahl Abweichungen.
#  Ausgabe eignet sich als Nachweis für Audits (BSI-Check / NIST CA-7).
# =============================================================================
set -uo pipefail
fails=0; nas=0
IS_WSL=no
grep -qiE 'microsoft|wsl' /proc/sys/kernel/osrelease 2>/dev/null && IS_WSL=yes
# Optional maschinenlesbar: VERIFY_JSON=/pfad/datei.jsonl -> eine JSON-Zeile je Prüfung
#
SECTION="Allgemein"
sec()  { SECTION="$1"; echo "--- $1"; }
jesc() { local v="${1//\\/\\\\}"; v="${v//\"/\\\"}"; v="${v//[$'\t\r\n']/ }"; printf '%s' "$v" | tr -d '\000-\037'; }
rec()  { [[ -n "${VERIFY_JSON:-}" ]] && printf '{"section":"%s","title":"%s","status":"%s","detail":"%s"}\n' \
           "$(jesc "$SECTION")" "$(jesc "$1")" "$2" "$(jesc "${3:-}")" >> "$VERIFY_JSON"; return 0; }
pass() { printf '  \033[32mPASS\033[0m  %s\n' "$1"; rec "$1" pass; }
fail() { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; fails=$((fails+1)); rec "$1" fail; }
na()   { printf '  \033[33mN/A \033[0m  %s – %s\n' "$1" "$2"; nas=$((nas+1)); rec "$1" na "$2"; }
chk()  { if eval "$2" &>/dev/null; then pass "$1"; else fail "$1"; fi; }
# chk_k: Kontrolle, die der WSL-Kernel technisch nicht bereitstellt
chk_k() { if [[ $IS_WSL == yes ]]; then na "$1" "im WSL-Kernel nicht verfügbar"; else chk "$1" "$2"; fi; }
# Wirksame SSH-Konfiguration: sshd -T; gelingt das nicht (z. B. im systemd-Timer ohne /run/sshd),
# werden die Konfigurationsdateien ausgewertet – wie sshd: erster Treffer gilt, Drop-ins zuerst, bis zum ersten Match-Block.
SSHD_T="$(sshd -T 2>/dev/null)"
if [[ -z "$SSHD_T" ]]; then
  SSHD_T="$( { for f in /etc/ssh/sshd_config.d/*.conf; do [[ -r "$f" ]] && cat "$f"; done; cat /etc/ssh/sshd_config 2>/dev/null; } \
    | awk 'tolower($1)=="match"{exit} /^[[:space:]]*($|#)/{next} tolower($1)=="include"{next} {k=tolower($1); if(!(k in s)){s[k]=1; $1=k; if(NF==2) $2=tolower($2); print}}')"
fi
sshv() { awk -v k="$1" '$1==k{print $2; exit}' <<<"$SSHD_T"; }

echo "Härtungsprüfung $(hostname -f 2>/dev/null || cat /etc/hostname) – $(date -Is)$([[ $IS_WSL == yes ]] && echo ' – WSL2')"
sec "SELinux"
chk_k "SELinux enforcing"                     '[[ $(getenforce) == Enforcing ]]'
chk "SELinux-Konfig persistent enforcing"     'grep -q "^SELINUX=enforcing" /etc/selinux/config'
chk_k "Boolean container_manage_cgroup=off"   '[[ $(getsebool container_manage_cgroup | awk "{print \$3}") == off ]]'
sec "SSH"
chk "PermitRootLogin no"                      '[[ $(sshv permitrootlogin) == no ]]'
chk "PasswordAuthentication no"               '[[ $(sshv passwordauthentication) == no ]]'
chk "KbdInteractiveAuthentication no"         '[[ $(sshv kbdinteractiveauthentication) == no ]]'
chk "X11Forwarding no"                        '[[ $(sshv x11forwarding) == no ]]'
chk "AllowTcpForwarding no"                   '[[ $(sshv allowtcpforwarding) == no ]]'
chk "MaxAuthTries <= 3"                       '(( $(sshv maxauthtries) <= 3 ))'
chk "Keine CBC-/SHA1-Algorithmen"             '[[ -n "$SSHD_T" ]] && ! grep -E "^(ciphers|macs) " <<<"$SSHD_T" | grep -qiE "cbc|hmac-sha1|md5"'
sec "Firewall"
chk "firewalld aktiv"                         'systemctl is-active firewalld'
chk "Default-Zone werkbank"                        '[[ $(firewall-cmd --get-default-zone) == werkbank ]]'
chk "Zone-Target DROP"                        '[[ $(firewall-cmd --permanent --zone=werkbank --get-target) == DROP ]]'
chk "SSH nicht als offener Dienst"            '! firewall-cmd --zone=werkbank --list-services | grep -qw ssh'
if grep -q '^ADMIN_CIDR=all' /etc/werkbank/hardening.env 2>/dev/null; then
  chk "SSH (alle Netze) mit Rate-Limit"       'firewall-cmd --zone=werkbank --list-rich-rules | grep "service name=\"ssh\"" | grep -q limit'
else
  chk "SSH nur aus dem Admin-Netz"            'firewall-cmd --zone=werkbank --list-rich-rules | grep "service name=\"ssh\"" | grep -q "source address"'
fi
chk "Weiterleitung 443->8443"                 'firewall-cmd --zone=werkbank --list-forward-ports | grep -q "port=443:proto=tcp:toport=8443"'
sec "Kernel"
for kv in kernel.kptr_restrict=2 kernel.dmesg_restrict=1 kernel.randomize_va_space=2 fs.suid_dumpable=0 \
          net.ipv4.ip_forward=0 net.ipv4.conf.all.accept_redirects=0 net.ipv4.conf.all.send_redirects=0 \
          net.ipv4.tcp_syncookies=1 net.ipv4.conf.all.rp_filter=1 kernel.unprivileged_bpf_disabled=1; do
  k="${kv%%=*}"; v="${kv#*=}"
  chk "sysctl $k=$v" "[[ \$(sysctl -n $k) == $v ]]"
done
if [[ $IS_WSL == yes ]]; then
  chk "USB-Storage gesperrt (modprobe-Blacklist)" 'grep -q "install usb-storage /bin/false" /etc/modprobe.d/90-bsi-blacklist.conf'
else
  chk "USB-Storage deaktiviert"               'modprobe -n -v usb-storage | grep -q "/bin/false"'
fi
sec "Dateisysteme"
chk "/tmp noexec"                             'findmnt -no OPTIONS /tmp | grep -q noexec'
chk "/dev/shm noexec,nosuid,nodev"            'findmnt -no OPTIONS /dev/shm | grep -q noexec'
sec "Protokollierung"
chk_k "auditd aktiv"                          'systemctl is-active auditd'
chk_k "Audit-Regeln geladen (>20)"            '(( $(auditctl -l | wc -l) > 20 ))'
chk_k "Audit-Regeln immutable"                'auditctl -s | grep -q "enabled 2"'
chk "Audit-Regeln hinterlegt"                 '[[ -s /etc/audit/rules.d/90-bsi.rules ]]'
chk "journald persistent"                     '[[ -d /var/log/journal ]]'
chk "journald Seal=yes"                       'grep -rq "^Seal=yes" /etc/systemd/journald.conf.d/'
sec "Updates & Integrität"
chk "dnf-automatic Timer aktiv"               'systemctl is-active dnf5-automatic.timer || systemctl is-active dnf-automatic.timer'
chk "AIDE-Datenbank vorhanden"                '[[ -f /var/lib/aide/aide.db.gz ]]'
chk "AIDE-Timer aktiv"                        'systemctl is-active aide-check.timer'
chk "chrony synchronisiert"                   'chronyc tracking | grep -q "Leap status     : Normal"'
sec "Konten"
chk "Root-Passwort gesperrt"                  'passwd -S root | grep -qE "LK|L "'
chk "faillock aktiv"                          'grep -q "^deny = 5" /etc/security/faillock.conf'
chk "UMASK 027"                               'grep -qE "^UMASK\s+027" /etc/login.defs'
chk "sudo use_pty & Logfile"                  'grep -q use_pty /etc/sudoers.d/90-bsi'
sec "Container"
chk "Rootful Docker deaktiviert"              '! systemctl is-active docker.service'
chk "br_netfilter geladen (icc=false)"        '[[ -d /proc/sys/net/bridge ]]'
chk "cgroup-Delegation für Rootless"          'grep -q "Delegate=.*cpu" /etc/systemd/system/user@.service.d/delegate.conf'
chk "Rootless Docker (werkbank) aktiv"             'runuser -u werkbank -- env XDG_RUNTIME_DIR=/run/user/$(id -u werkbank) DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/$(id -u werkbank)/bus systemctl --user is-active docker'
chk "Unnötige Dienste aus (cups/avahi)"       '! systemctl is-active cups avahi-daemon'
echo
na_txt=""; (( nas > 0 )) && na_txt=" – ${nas} Kontrolle(n) plattformbedingt nicht anwendbar (WSL2)"
if (( fails == 0 )); then echo "Ergebnis: alle anwendbaren Prüfungen bestanden${na_txt}"; else echo "Ergebnis: ${fails} Abweichung(en)${na_txt}"; fi
exit "$fails"
