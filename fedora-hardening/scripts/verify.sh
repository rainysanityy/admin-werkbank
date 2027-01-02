#!/usr/bin/env bash
# =============================================================================
#  Compliance-Prüfung der Härtung (nur lesend). Exit-Code = Anzahl Abweichungen.
#  Ausgabe eignet sich als Nachweis für Audits (BSI-Check / NIST CA-7).
# =============================================================================
set -uo pipefail
fails=0; nas=0; skips=0
IS_WSL=no
grep -qiE 'microsoft|wsl' /proc/sys/kernel/osrelease 2>/dev/null && IS_WSL=yes
# Optional maschinenlesbar: VERIFY_JSON=/pfad/datei.jsonl -> eine JSON-Zeile je Prüfung
#
SECTION="Allgemein"
sec()  { SECTION="$1"; echo "--- $1"; }
jesc() { local v="${1//\\/\\\\}"; v="${v//\"/\\\"}"; v="${v//[$'\t\r\n']/ }"; printf '%s' "$v" | tr -d '\000-\037'; }
rec()  { [[ -n "${VERIFY_JSON:-}" ]] && printf '{"section":"%s","title":"%s","status":"%s","detail":"%s"}\n' \
           "$(jesc "$SECTION")" "$(jesc "$1")" "$2" "$(jesc "${3:-}")" >> "$VERIFY_JSON"; return 0; }
pass() { printf '  \033[32mPASS\033[0m  %s%s\n' "$1" "${2:+ – $2}"; rec "$1" pass "${2:-}"; }
fail() { printf '  \033[31mFAIL\033[0m  %s%s\n' "$1" "${2:+ – $2}"; fails=$((fails+1)); rec "$1" fail "${2:-}"; }
na()   { printf '  \033[33mN/A \033[0m  %s – %s\n' "$1" "$2"; nas=$((nas+1)); rec "$1" na "$2"; }
# warn: umgesetzt, aber noch nicht vollständig wirksam (z. B. Beobachtungsmodus, erst nach Neustart) – keine Abweichung
warn() { printf '  \033[33mWARN\033[0m  %s – %s\n' "$1" "$2"; rec "$1" warn "$2"; }
# skip: bewusst NICHT umgesetzte Anforderung – mit Begründung bzw. Kompensation (zählt nicht als Abweichung)
skip() { printf '  \033[36mSKIP\033[0m  %s – %s\n' "$1" "$2"; skips=$((skips+1)); rec "$1" skip "$2"; }
chk()  { if eval "$2" &>/dev/null; then pass "$1" "${3:-}"; else fail "$1" "${3:-}"; fi; }
# opt: optionale Maßnahme – erfüllt oder mit Begründung als "nicht umgesetzt" ausgewiesen
opt()  { if eval "$2" &>/dev/null; then pass "$1"; else skip "$1" "$3"; fi; }
# chk_k: Kontrolle, die der WSL-Kernel technisch nicht bereitstellt
chk_k() { if [[ $IS_WSL == yes ]]; then na "$1" "im WSL-Kernel nicht verfügbar"; else chk "$1" "$2"; fi; }
# Wirksame SSH-Konfiguration: sshd -T; gelingt das nicht (z. B. im systemd-Timer ohne /run/sshd),
# werden die Konfigurationsdateien ausgewertet – wie sshd: erster Treffer gilt, Drop-ins zuerst, bis zum ersten Match-Block.
# Nur Zeilen "schlüssel wert" übernehmen (Warnungen o. Ä. auf stdout ignorieren), Schlüssel klein, ohne CR.
SSHD_T="$(sshd -T 2>/dev/null | tr -d '\r' | awk 'NF>=2 && $1 ~ /^[A-Za-z][A-Za-z0-9]*$/ {$1=tolower($1); print}')"
if ! grep -q '^permitrootlogin ' <<<"$SSHD_T"; then
  SSHD_T="$( { for f in /etc/ssh/sshd_config.d/*.conf; do [[ -r "$f" ]] && cat "$f"; done; cat /etc/ssh/sshd_config 2>/dev/null; } \
    | awk 'tolower($1)=="match"{exit} /^[[:space:]]*($|#)/{next} tolower($1)=="include"{next} {k=tolower($1); if(!(k in s)){s[k]=1; $1=k; if(NF==2) $2=tolower($2); print}}')"
fi
sshv() { awk -v k="$1" '$1==k{print tolower($2); exit}' <<<"$SSHD_T"; }
# Ist-Werte für den Bericht (Werkbank zeigt sie je Prüfung): "Ist: schlüssel=wert, …"
ist() { local k o=""; for k in "$@"; do o+="${o:+, }$k=$(sshv "$k" | tr -d '"')"; [[ -z "$(sshv "$k")" ]] && o+="(nicht gesetzt)"; done; printf 'Ist: %s' "$o"; }

# Rolle aus harden.sh: werkbank (Standard) oder logserver (zentraler Log-Server, ohne Container)
ROLE=$(awk -F= '$1=="SERVER_ROLE"{v=$2} END{print v}' /etc/werkbank/hardening.env 2>/dev/null); ROLE="${ROLE:-werkbank}"
echo "Härtungsprüfung $(hostname -f 2>/dev/null || cat /etc/hostname) – $(date -Is)$([[ $IS_WSL == yes ]] && echo ' – WSL2')"
sec "SELinux"
chk_k "SELinux enforcing"                     '[[ $(getenforce) == Enforcing ]]'
chk "SELinux-Konfig persistent enforcing"     'grep -q "^SELINUX=enforcing" /etc/selinux/config'
if [[ $IS_WSL == yes ]]; then na "Keine Dienste ohne SELinux-Einschränkung" "im WSL-Kernel nicht verfügbar"
else
  # Eigene Prüfung auslassen: Läuft verify.sh per systemd-Timer (Einstellungen → Härtung), haben das Skript
  # und seine Hilfsprogramme (awk, ps, sort …) selbst unconfined_service_t. systemd startet jeden Dienst in
  # einer eigenen Sitzung – alles mit derselben Sitzungs-ID gehört zu dieser Prüfung.
  mysid=$(ps -o sid= -p $$ 2>/dev/null | tr -d ' ')
  # Ebenfalls ausgenommen: eigene, per systemd abgeschottete Hilfsdienste (nur lesend bzw. kurz laufend) –
  # werkbank-log-container (Container-Protokolle ins Journal) und die Log-Server-Timer.
  unc=$(ps -eo label=,sid=,unit=,comm= 2>/dev/null | awk -v me="${mysid:-x}" '$1 ~ /unconfined_service_t/ && $2 != me && $3 !~ /^(werkbank-log-container|logserver-wartung|logserver-pruefung|werkbank-security-report)\.service$/ {print $4}' | sort -u | paste -sd, -)
  if [[ -z "$unc" ]]; then pass "Keine Dienste ohne SELinux-Einschränkung"; else fail "Keine Dienste ohne SELinux-Einschränkung" "unconfined_service_t: $unc"; fi
fi
chk_k "Boolean container_manage_cgroup=off"   '[[ $(getsebool container_manage_cgroup | awk "{print \$3}") == off ]]'
sec "SSH"
chk "PermitRootLogin no"                      '[[ $(sshv permitrootlogin) == no ]]' "$(ist permitrootlogin)"
chk "PasswordAuthentication no"               '[[ $(sshv passwordauthentication) == no ]]' "$(ist passwordauthentication)"
chk "KbdInteractiveAuthentication no"         '[[ $(sshv kbdinteractiveauthentication) == no ]]' "$(ist kbdinteractiveauthentication)"
chk "X11Forwarding no"                        '[[ $(sshv x11forwarding) == no ]]' "$(ist x11forwarding)"
chk "AllowTcpForwarding no"                   '[[ $(sshv allowtcpforwarding) == no ]]' "$(ist allowtcpforwarding)"
chk "MaxAuthTries <= 3"                       '(( $(sshv maxauthtries) <= 3 ))' "$(ist maxauthtries)"
chk "Keine CBC-/SHA1-Algorithmen"             '[[ -n "$SSHD_T" ]] && ! grep -E "^(ciphers|macs) " <<<"$SSHD_T" | grep -qiE "cbc|hmac-sha1|md5"' "$(grep -E '^(ciphers|macs) ' <<<"$SSHD_T" | tr -s ' ' | paste -sd';' - | sed 's/;/; /g' | cut -c1-400)"
chk "PermitEmptyPasswords no"                 '[[ $(sshv permitemptypasswords) == no ]]' "$(ist permitemptypasswords)"
chk "AllowAgentForwarding no"                 '[[ $(sshv allowagentforwarding) == no ]]' "$(ist allowagentforwarding)"
chk "PermitUserEnvironment no"                '[[ $(sshv permituserenvironment) == no ]]' "$(ist permituserenvironment)"
chk "MaxSessions <= 4"                        '(( $(sshv maxsessions) <= 4 ))' "$(ist maxsessions)"
chk "LoginGraceTime <= 60 s"                  '(( $(sshv logingracetime) <= 60 ))' "$(ist logingracetime)"
chk "Leerlauf-Trennung (ClientAlive)"         '(( $(sshv clientaliveinterval) > 0 && $(sshv clientaliveinterval) <= 300 && $(sshv clientalivecountmax) <= 3 ))' "$(ist clientaliveinterval clientalivecountmax)"
chk "Nur Gruppe sshusers darf sich anmelden"  '[[ $(sshv allowgroups) == sshusers ]]' "$(ist allowgroups)"
chk "LogLevel VERBOSE (Schlüssel-Fingerprint im Log)" '[[ $(sshv loglevel) == verbose ]]' "$(ist loglevel)"
chk "Anmeldehinweis (Banner)"                 '[[ $(sshv banner) == /etc/issue.net && -s /etc/issue.net ]]' "$(ist banner)"
chk "RSA-Schlüssel >= 3072 Bit"               '(( $(sshv requiredrsasize) >= 3072 ))' "$(ist requiredrsasize)"
chk "HostbasedAuthentication no, IgnoreRhosts yes" '[[ $(sshv hostbasedauthentication) == no && $(sshv ignorerhosts) == yes ]]' "$(ist hostbasedauthentication ignorerhosts)"
chk "Kein Tunnel/GatewayPorts/Kompression"     '[[ $(sshv permittunnel) == no && $(sshv gatewayports) == no && $(sshv compression) == no ]]' "$(ist permittunnel gatewayports compression)"
chk "StrictModes yes"                         '[[ $(sshv strictmodes) == yes ]]' "$(ist strictmodes)"
chk "Private Host-Schlüssel nur für root"     '! find /etc/ssh -maxdepth 1 -name "ssh_host_*_key" -perm /037 | grep -q .'
chk "sshd_config nur für root (0600)"         '[[ $(stat -c %a /etc/ssh/sshd_config) == 600 ]]'
# Zweiter Faktor: FIDO2-Hardwareschlüssel (sk-…) sind zugelassen; erfüllt, wenn alle Admin-Schlüssel solche sind
ssh_soft=0
for u in $(getent group sshusers | cut -d: -f4 | tr , ' '); do
  h="$(getent passwd "$u" | cut -d: -f6)"; [[ -r "$h/.ssh/authorized_keys" ]] || continue
  ssh_soft=$(( ssh_soft + $(grep -vE '^\s*(#|$)' "$h/.ssh/authorized_keys" | grep -vc 'sk-' || true) ))
done
if (( ssh_soft == 0 )); then pass "SSH mit zweitem Faktor (FIDO2-Schlüssel)"
else skip "SSH mit zweitem Faktor (FIDO2-Schlüssel)" "${ssh_soft} Admin-Schlüssel ohne Hardware-Token. Nicht erzwungen, damit der Notfallzugang ohne Token möglich bleibt; Kompensation: nur Schlüssel-Login, nur Gruppe sshusers, Admin-Netz/Rate-Limit, MaxAuthTries 3. Empfehlung: ssh-keygen -t ed25519-sk"; fi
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
if [[ "$ROLE" == logserver ]]; then
  LPORT=$(awk -F= '$1=="LOG_PORT"{v=$2} END{print v}' /etc/werkbank/hardening.env 2>/dev/null); LPORT="${LPORT:-6514}"
  ls_fw_ok() { local all; all="$(firewall-cmd --zone=werkbank --list-all 2>/dev/null)"
    ! firewall-cmd --zone=werkbank --list-services | grep -qwE "https?|cockpit" && [[ -z "$(firewall-cmd --zone=werkbank --list-forward-ports)" ]] \
      && grep -qE "(ports:.*\b${LPORT}/tcp|port=\"${LPORT}\")" <<<"$all"; }
  chk "Log-Server: nur SSH und Syslog-TLS offen"   'ls_fw_ok' "Port ${LPORT}/tcp, Netze: $(awk -F= '$1=="LOG_CLIENT_CIDR"{v=$2} END{print v}' /etc/werkbank/hardening.env 2>/dev/null)"
else
  chk "Weiterleitung 443->8443"                 'firewall-cmd --zone=werkbank --list-forward-ports | grep -q "port=443:proto=tcp:toport=8443"'
fi
# Cockpit: nur wenn bewusst freigegeben (COCKPIT=yes in /etc/werkbank/hardening.env), dann nur per TLS
if grep -q '^COCKPIT=yes' /etc/werkbank/hardening.env 2>/dev/null; then
  chk "Cockpit (9090) freigegeben, nur TLS"   'systemctl is-active cockpit.socket && ! grep -qiE "^\s*AllowUnencrypted\s*=\s*true" /etc/cockpit/cockpit.conf 2>/dev/null' "bewusst freigegeben (COCKPIT=yes)"
  chk "Cockpit: root-Anmeldung gesperrt"      'grep -qx root /etc/cockpit/disallowed-users'
else
  chk "Cockpit nicht von außen erreichbar"     '! firewall-cmd --zone=werkbank --list-services | grep -qw cockpit && ! firewall-cmd --zone=werkbank --list-rich-rules | grep -q "service name=\"cockpit\""'
fi
sec "Kernel"
# Alle Kernelparameter aus der installierten Härtungsdatei prüfen (Soll = Datei, Ist = laufender Kernel)
SYSCTL_FILE=/etc/sysctl.d/90-bsi-hardening.conf
if [[ -r $SYSCTL_FILE ]]; then
  while IFS='=' read -r k v; do
    k="$(xargs <<<"$k")"; v="$(xargs <<<"$v")"
    [[ -z "$k" || "$k" == \#* ]] && continue
    if ! cur="$(sysctl -n "$k" 2>/dev/null)"; then
      na "sysctl $k=$v" "Parameter im laufenden Kernel nicht vorhanden"; continue
    fi
    if [[ "$(xargs <<<"$cur")" == "$v" ]]; then pass "sysctl $k=$v"; else fail "sysctl $k=$v" "aktuell: $cur"; fi
  done < "$SYSCTL_FILE"
else
  fail "Kernel-Härtung installiert" "$SYSCTL_FILE fehlt"
fi
# Gesperrte Kernelmodule: Eintrag vorhanden und Modul nicht geladen
MOD_FILE=/etc/modprobe.d/90-bsi-blacklist.conf
if [[ -r $MOD_FILE ]]; then
  mods=$(awk '$1=="install" && $3=="/bin/false"{print $2}' "$MOD_FILE")
  n=$(wc -w <<<"$mods"); loaded=""
  for m in $mods; do lsmod 2>/dev/null | awk '{print $1}' | grep -qx "${m//-/_}" && loaded+="$m "; done
  if [[ -z "$loaded" ]]; then pass "Unnötige Kernelmodule gesperrt" "${n} Module (Dateisysteme, Protokolle, Bluetooth, FireWire, Thunderbolt, USB-Speicher)"
  else fail "Unnötige Kernelmodule gesperrt" "trotz Sperre geladen: ${loaded}– Neustart nötig"; fi
else
  fail "Unnötige Kernelmodule gesperrt" "$MOD_FILE fehlt"
fi
chk "Coredumps deaktiviert"                   'grep -rqs "^Storage=none" /etc/systemd/coredump.conf.d/ && grep -qs "hard core 0" /etc/security/limits.d/90-nocore.conf'
chk "Strg+Alt+Entf deaktiviert"               '[[ $(systemctl is-enabled ctrl-alt-del.target 2>/dev/null) == masked || $(readlink /etc/systemd/system/ctrl-alt-del.target) == /dev/null ]]'
if [[ $IS_WSL == yes ]]; then
  na "Kernel-Startparameter (Speicher-Härtung, Audit ab Boot)" "WSL2: Startparameter setzt Windows"
else
  missing=""
  for a in slab_nomerge init_on_alloc=1 init_on_free=1 page_alloc.shuffle=1 pti=on randomize_kstack_offset=on vsyscall=none debugfs=off audit=1; do
    grep -qw -- "$a" /proc/cmdline || missing+="$a "
  done
  if [[ -z "$missing" ]]; then pass "Kernel-Startparameter (Speicher-Härtung, Audit ab Boot)"
  elif [[ -f /etc/werkbank/boot-args.env ]]; then fail "Kernel-Startparameter (Speicher-Härtung, Audit ab Boot)" "gesetzt, aber noch nicht aktiv: ${missing}– Neustart nötig"
  else fail "Kernel-Startparameter (Speicher-Härtung, Audit ab Boot)" "fehlen: ${missing}"; fi
fi
skip "Unprivilegierte User-Namespaces sperren" "Nicht gesperrt: rootless Podman braucht sie (darauf beruht, dass Container ohne Root laufen). Kompensation: SELinux, seccomp-Standardprofil, io_uring und unprivilegiertes BPF/userfaultfd gesperrt."
chk "debug-shell gesperrt"                    '[[ $(systemctl is-enabled debug-shell.service 2>/dev/null) == masked ]]'
skip "Nachladen von Kernelmodulen sperren (kernel.modules_disabled)" "Nicht gesetzt: würde bis zum Neustart jedes Nachladen verhindern (Podman braucht overlay/tun, Updates neue Treiber). Kompensation: Modul-Sperrliste, SELinux, Secure Boot (falls aktiv) erzwingt signierte Module."
if [[ $IS_WSL == yes ]]; then
  chk "USB-Storage gesperrt (modprobe-Blacklist)" 'grep -q "install usb-storage /bin/false" /etc/modprobe.d/90-bsi-blacklist.conf'
else
  chk "USB-Storage deaktiviert"               'modprobe -n -v usb-storage | grep -q "/bin/false"'
fi
sec "Dateisysteme"
chk "/tmp noexec"                             'findmnt -no OPTIONS /tmp | grep -q noexec'
chk "/dev/shm noexec,nosuid,nodev"            'findmnt -no OPTIONS /dev/shm | grep -q noexec'
for mp in /var /var/log /var/log/audit /home; do
  opt "Eigene Partition $mp" "findmnt -n $mp" \
    "Partitionierung wird bei der Installation festgelegt; nachträglich nur per Neuinstallation. Kompensation: journald-Größenlimits (SystemMaxUse/SystemKeepFree), auditd begrenzt seine Protokolle auf höchstens 3 GB, Plattenplatz-Überwachung in diesem Bericht."
done
if [[ $IS_WSL == yes ]]; then
  na "Festplattenverschlüsselung (LUKS)" "WSL2: Verschlüsselung über BitLocker des Windows-Hosts"
else
  opt "Festplattenverschlüsselung (LUKS)" 'lsblk -rno TYPE | grep -qx crypt' \
    "Nur bei der Installation einrichtbar und verhindert unbeaufsichtigte Neustarts (Passphrase/TPM nötig). Bei VMs verschlüsselt der Hypervisor bzw. das Storage; Geheimnisse der Werkbank liegen zusätzlich verschlüsselt im Vault (OpenBao/AES-256-GCM), Backups mit age."
fi
sec "Dateien"
# Speicher der Container (rootless Docker/Podman) auslassen: Image-Schichten und Volumes gehören den
# Sub-UIDs des Dienstkontos (ohne passwd-Eintrag) und enthalten Dateien aus den Images – sonst Fehlalarm
CPRUNE=( \( -path "/home/*/.local/share/docker" -o -path "/home/*/.local/share/containers" -o -path "/var/lib/docker" -o -path "/var/lib/containers" \) -prune -o )
ww=$(timeout 120 find / -xdev "${CPRUNE[@]}" -type f -perm -0002 -print 2>/dev/null | head -20)
if [[ -z "$ww" ]]; then pass "Keine für alle schreibbaren Dateien"; else fail "Keine für alle schreibbaren Dateien" "$(paste -sd, - <<<"$ww")"; fi
wd=$(timeout 120 find / -xdev "${CPRUNE[@]}" -type d -perm -0002 ! -perm -1000 -print 2>/dev/null | head -20)
if [[ -z "$wd" ]]; then pass "Für alle schreibbare Verzeichnisse mit Sticky-Bit"; else fail "Für alle schreibbare Verzeichnisse mit Sticky-Bit" "ohne Sticky-Bit: $(paste -sd, - <<<"$wd")"; fi
uo=$(timeout 120 find / -xdev "${CPRUNE[@]}" \( -nouser -o -nogroup \) -print 2>/dev/null | head -20)
if [[ -z "$uo" ]]; then pass "Keine Dateien ohne Besitzer"; else fail "Keine Dateien ohne Besitzer" "$(paste -sd, - <<<"$uo")"; fi
suid=$(timeout 120 find / -xdev "${CPRUNE[@]}" -type f \( -perm -4000 -o -perm -2000 \) -print 2>/dev/null | wc -l)
pass "SUID/SGID-Programme erfasst" "${suid} Programme (Veränderungen meldet AIDE)"
chk "/etc/passwd, /etc/group 0644"             '[[ $(stat -c %a /etc/passwd) == 644 && $(stat -c %a /etc/group) == 644 ]]'

sec "Protokollierung"
chk_k "auditd aktiv"                          'systemctl is-active auditd'
chk_k "Audit-Regeln geladen (>20)"            '(( $(auditctl -l | wc -l) > 20 ))'
if [[ $IS_WSL == yes ]]; then na "Audit-Regeln vollständig geladen" "auditd im WSL-Kernel nicht verfügbar"
else
  ar_soll=$(cat /etc/audit/rules.d/*.rules 2>/dev/null | grep -cE '^-[wa] '); ar_liste=$(auditctl -l 2>/dev/null); ar_ist=$(grep -cE '^-[wa] ' <<<"$ar_liste")
  if (( ar_soll > 0 && ar_ist >= ar_soll )); then pass "Audit-Regeln vollständig geladen" "${ar_ist} Regeln"
  else
    ar_fehlt=$(cat /etc/audit/rules.d/*.rules 2>/dev/null | sed -nE 's/^-w ([^ ]+).*/\1/p' | sort -u | while read -r p; do grep -qE -- "^-w ${p%/}/? " <<<"$ar_liste" || echo "$p"; done | paste -sd' ' -)
    fail "Audit-Regeln vollständig geladen" "${ar_ist} von ${ar_soll} geladen${ar_fehlt:+, es fehlen: ${ar_fehlt}} – gibt es die Pfade, genügt ein Neustart"
  fi
fi
chk_k "Audit-Regeln immutable"                'auditctl -s | grep -q "enabled 2"'
chk "Audit-Regeln hinterlegt"                 '[[ -s /etc/audit/rules.d/90-bsi.rules ]]'
chk "journald persistent"                     '[[ -d /var/log/journal ]]'
chk "journald Seal=yes"                       'grep -rq "^Seal=yes" /etc/systemd/journald.conf.d/'
chk "journald Größen- und Aufbewahrungslimit"  'grep -rqs "^SystemMaxUse=" /etc/systemd/journald.conf.d/ && grep -rqs "^MaxRetentionSec=" /etc/systemd/journald.conf.d/'
chk_k "auditd: Anhalten bei voller Platte"    'grep -qE "^disk_full_action\s*=\s*halt" /etc/audit/auditd.conf'
chk_k "auditd: Alte Protokolle werden ersetzt" 'grep -qiE "^max_log_file_action\s*=\s*rotate" /etc/audit/auditd.conf'
LOG_SERVER=$(awk -F= '$1=="LOG_SERVER"{v=$2} END{print v}' /etc/werkbank/hardening.env 2>/dev/null)
RFWD=/etc/rsyslog.d/90-werkbank-remote.conf
if [[ "$ROLE" == logserver ]]; then
  pass "Weiterleitung an zentralen Log-Server" "dieser Server IST der zentrale Log-Server"
elif [[ -s "$RFWD" ]]; then
  # Eingerichtet (über LOG_SERVER oder werkbank-log-client.sh): nur TLS mit Prüfung des Log-Server-Zertifikats zählt
  chk "Weiterleitung an zentralen Log-Server" 'systemctl is-active rsyslog && grep -q "StreamDriverMode=\"1\"" "$RFWD" && grep -q "x509/name" "$RFWD"' \
    "$(sed -n 's/.*target="\([^"]*\)" port="\([0-9]*\)".*/\1:\2/p' "$RFWD" | head -1), TLS mit Zertifikatsprüfung"
elif [[ -n "$LOG_SERVER" ]]; then
  fail "Weiterleitung an zentralen Log-Server" "LOG_SERVER=${LOG_SERVER} gesetzt, aber nicht eingerichtet (Zertifikatspaket fehlt) – README im Repo logserver, Server anbinden"
else
  skip "Weiterleitung an zentralen Log-Server" "Kein Log-Server angegeben (harden.sh mit LOG_SERVER=host erneut ausführen, siehe README im Repo logserver). Bis dahin: Protokolle lokal, gegen Manipulation versiegelt (journald FSS, auditd immutable, Werkbank-Hashkette) und im täglichen Backup."
fi
sec "Updates & Integrität"
chk "dnf-automatic Timer aktiv"               'systemctl is-active dnf5-automatic.timer || systemctl is-active dnf-automatic.timer'
chk "Paketsignaturen geprüft (gpgcheck)"      'grep -qiE "^gpgcheck\s*=\s*(1|true|yes)" /etc/dnf/dnf.conf && ! grep -rqsE "^gpgcheck\s*=\s*0" /etc/yum.repos.d/'
chk "Auch lokale Pakete signiert (localpkg_gpgcheck)" 'grep -qiE "^localpkg_gpgcheck\s*=\s*(1|true|yes)" /etc/dnf/dnf.conf'
chk "AIDE-Datenbank vorhanden"                '[[ -f /var/lib/aide/aide.db.gz ]]'
chk "AIDE-Timer aktiv"                        'systemctl is-active aide-check.timer'
chk "chrony synchronisiert"                   'chronyc tracking | grep -q "Leap status     : Normal"'
sec "Konten"
chk "Nur root hat UID 0"                      '[[ $(awk -F: "\$3==0" /etc/passwd | wc -l) -eq 1 ]]'
chk "Keine Konten ohne Passwort"              '! awk -F: "\$2==\"\"" /etc/shadow | grep -q .'
chk "/etc/shadow nicht lesbar (0000)"         '[[ $(stat -c %a /etc/shadow) == 0 ]]'
chk "Passwort-Mindestlänge >= 14"             '(( $(awk -F= "/^minlen/{gsub(/ /,\"\",\$2); print \$2}" /etc/security/pwquality.conf.d/90-bsi.conf) >= 14 ))'
chk "Passwort-Hash yescrypt"                  'grep -qE "^ENCRYPT_METHOD\s+YESCRYPT" /etc/login.defs'
chk "Abmeldung inaktiver Shells (TMOUT)"      'grep -qsE "^TMOUT=[0-9]+" /etc/profile.d/98-tmout.sh' "$(awk -F= '/^TMOUT=/{print $2" s"}' /etc/profile.d/98-tmout.sh 2>/dev/null)"
chk "cron/at nur für root"                    '[[ -f /etc/cron.allow && -f /etc/at.allow && ! -e /etc/cron.deny ]]'
chk "Rechte crontab/cron-Verzeichnisse"       '[[ $(stat -c %a /etc/crontab) == 600 && $(stat -c %a /etc/cron.d) == 700 ]]'
chk "su nur für die Gruppe wheel"             'grep -qE "^auth\s+required\s+pam_wheel.so" /etc/pam.d/su'
chk "Kennwort-Historie (5)"                    'grep -qsE "^remember\s*=\s*([5-9]|[1-9][0-9])" /etc/security/pwhistory.conf'
chk "sudo ohne NOPASSWD"                       '! grep -rqsE "^[^#]*NOPASSWD" /etc/sudoers /etc/sudoers.d/'
syslogin=$(awk -F: '$3<1000 && $1!="root" && $1!="sync" && $1!="shutdown" && $1!="halt" && $7!~/(nologin|false)$/ {print $1}' /etc/passwd | paste -sd, -)
if [[ -z "$syslogin" ]]; then pass "Systemkonten ohne Anmelde-Shell"; else fail "Systemkonten ohne Anmelde-Shell" "mit Shell: $syslogin"; fi
openhome=$(find /home -mindepth 1 -maxdepth 1 -type d -perm /007 2>/dev/null | paste -sd, -)
if [[ -z "$openhome" ]]; then pass "Home-Verzeichnisse nicht für andere lesbar"; else fail "Home-Verzeichnisse nicht für andere lesbar" "$openhome"; fi
chk "Keine .rhosts/.netrc/.shosts"             '! find /root /home -maxdepth 2 \( -name .rhosts -o -name .netrc -o -name .shosts \) 2>/dev/null | grep -q .'
skip "Regelmäßiger Passwortwechsel (Ablaufdatum)" "Bewusst nicht gesetzt: BSI ORP.4 und NIST SP 800-63B raten von anlasslosen Wechseln ab (führen zu schwächeren Passwörtern). Wechsel nur bei Verdacht; Anmeldung ohnehin per SSH-Schlüssel."
chk "Root-Passwort gesperrt"                  'passwd -S root | grep -qE "LK|L "'
chk "faillock aktiv"                          'grep -q "^deny = 5" /etc/security/faillock.conf'
chk "UMASK 027"                               'grep -qE "^UMASK\s+027" /etc/login.defs'
chk "sudo use_pty & Logfile"                  'grep -q use_pty /etc/sudoers.d/90-bsi'
sec "Speicherhärtung"
# GrapheneOS hardened_malloc (hardened-malloc.sh): je Dienst per systemd-Drop-in, in Containern über das Image
HM_LIB=/usr/local/lib64/libhardened_malloc.so
hm_uses() { [[ -n "$1" && "$1" != 0 && -r "/proc/$1/maps" ]] && grep -q libhardened_malloc "/proc/$1/maps"; }
hm_pid() { local p cg; p=$(systemctl show -p MainPID --value "$1.service" 2>/dev/null)
  if [[ -z "$p" || "$p" == 0 ]]; then cg=$(systemctl show -p ControlGroup --value "$1.service" 2>/dev/null)
    [[ -n "$cg" && -r "/sys/fs/cgroup${cg}/cgroup.procs" ]] && p=$(head -1 "/sys/fs/cgroup${cg}/cgroup.procs"); fi; echo "${p:-0}"; }
if [[ -f /etc/hardened-malloc/aus ]]; then
  skip "hardened_malloc für Netz- und Systemdienste" "bewusst aus (HARDENED_MALLOC=no) – Heap-Schutz von glibc (Standard) bleibt"
else
  chk "hardened_malloc installiert" '[[ -f $HM_LIB ]]' "$( [[ -f $HM_LIB ]] && echo "Version $(cat /etc/hardened-malloc/version 2>/dev/null), $HM_LIB" || echo "fehlt – sudo ./hardened-malloc.sh")"
  chk "vm.max_map_count >= 1048576" '(( $(sysctl -n vm.max_map_count) >= 1048576 ))' "Ist: $(sysctl -n vm.max_map_count 2>/dev/null)"
  for u in sshd rsyslog chronyd nginx keepalived patroni patroni-werkbank postgresql wazuh-manager wazuh-indexer wazuh-dashboard wazuh-agent \
           $(cat /etc/hardened-malloc/dienste-zusatz 2>/dev/null); do
    systemctl is-active -q "$u.service" 2>/dev/null || continue
    why=$(awk -v u="$u" '$1==u{$1=""; sub(/^ /,""); print; exit}' /etc/hardened-malloc/ausgenommen 2>/dev/null)
    if [[ -n "$why" ]]; then skip "hardened_malloc: $u" "$why"
    elif hm_uses "$(hm_pid "$u")"; then pass "hardened_malloc: $u"
    elif [[ -f "/etc/systemd/system/$u.service.d/90-hardened-malloc.conf" ]]; then fail "hardened_malloc: $u" "eingerichtet, Dienst läuft aber noch ohne – sudo systemctl restart $u"
    else fail "hardened_malloc: $u" "nicht eingerichtet – sudo ./hardened-malloc.sh"; fi
  done
  # Container (Werkbank, Portal, Keycloak): Anwendungsprozesse mit eigenem malloc (Node, nginx, PostgreSQL, guacd, Java)
  hm_all=0; hm_without=()
  for pd in /proc/[0-9]*; do
    c=$(cat "$pd/comm" 2>/dev/null) || continue
    [[ "$c" =~ ^(node|nginx|postgres|guacd|java)$ ]] || continue
    grep -qE 'docker|libpod|containerd' "$pd/cgroup" 2>/dev/null || continue
    hm_all=$((hm_all+1)); hm_uses "${pd#/proc/}" || hm_without+=("$c")
  done
  if (( hm_all > 0 )); then
    if (( ${#hm_without[@]} == 0 )); then pass "hardened_malloc: Container" "${hm_all} Prozess(e) (Node, nginx, PostgreSQL, guacd, Java)"
    else fail "hardened_malloc: Container" "${#hm_without[@]} von ${hm_all} Prozess(en) ohne: $(printf '%s\n' "${hm_without[@]}" | sort | uniq -c | awk '{print $2" ("$1")"}' | paste -sd, - | sed 's/,/, /g') – Images neu bauen (Update der Anwendung)"; fi
  fi
fi
sec "Boot & Kryptografie"
cp="$(update-crypto-policies --show 2>/dev/null)"
if [[ -f /usr/share/crypto-policies/policies/BSI.pol ]]; then
  chk "Crypto-Policy BSI (TR-02102)"          '[[ $cp == BSI* ]]' "$cp"
else
  skip "Crypto-Policy BSI (TR-02102)" "In der installierten crypto-policies-Version nicht enthalten. Ersatz aktiv: ${cp:-unbekannt} (kein SHA-1, SSH/TLS-Algorithmen separat nach TR-02102 eingeschränkt)."
fi
if [[ -d /sys/firmware/efi ]] && command -v mokutil >/dev/null; then
  opt "Secure Boot aktiv" 'mokutil --sb-state 2>/dev/null | grep -q "SecureBoot enabled"' \
    "In Firmware/Hypervisor ausgeschaltet – nur dort aktivierbar (UEFI-Einstellungen bzw. VM-Option 'Secure Boot'). Kompensation: AIDE-Integritätsprüfung, signierte Pakete."
else
  skip "Secure Boot aktiv" "Server startet ohne UEFI oder Prüfwerkzeug fehlt (BIOS-Boot/WSL2). Kompensation: AIDE-Integritätsprüfung, signierte Pakete."
fi
if [[ $IS_WSL == yes ]]; then
  na "GRUB-Passwort" "WSL2 hat keinen Bootloader"
else
  opt "GRUB-Passwort" 'grep -qs "GRUB2_PASSWORD=grub.pbkdf2" /boot/grub2/user.cfg' \
    "Nicht automatisch gesetzt: das Passwort wird interaktiv vergeben (sudo grub2-setpassword) und darf nicht im Skript stehen. Schützt nur bei physischem Zugriff bzw. Zugriff auf die VM-Konsole – dieser ist über Rechenzentrum/Hypervisor-Rechte abgesichert."
  chk "grub.cfg nur für root"                 '[[ ! -f /boot/grub2/grub.cfg || $(stat -c %a /boot/grub2/grub.cfg) == 600 ]]'
fi
# Geheimnisse der Anwendung verschlüsselt auf der Platte (geheimnisse.sh: systemd-creds, TPM), im Betrieb nur im Arbeitsspeicher
GH_TITLE="Geheimnisse verschlüsselt abgelegt (TPM)"
gh_confs=(/etc/geheimnisse/*.conf); [[ -e "${gh_confs[0]}" ]] || gh_confs=()
if (( ${#gh_confs[@]} )); then
  gh_bad=""; gh_host=""
  for c in "${gh_confs[@]}"; do
    n=$(basename "$c" .conf); o=$(awk -F= '$1=="ORDNER"{print $2}' "$c" | tr -d "'\"")
    { [[ -L "$o" ]] && mountpoint -q "/run/geheimnisse/$n"; } || gh_bad+=" $n"
    grep -q '^MIT_TPM=ja' "$c" || gh_host+=" $n"
  done
  if [[ -n "$gh_bad" ]]; then fail "$GH_TITLE" "nicht bereit:${gh_bad} – sudo systemctl status geheimnisse@NAME, Zustand: sudo geheimnisse status"
  elif [[ -n "$gh_host" ]]; then warn "$GH_TITLE" "nur mit Host-Schlüssel (Testbetrieb):${gh_host} – mit TPM neu einrichten"
  else pass "$GH_TITLE" "$(for c in "${gh_confs[@]}"; do basename "$c" .conf; done | paste -sd, - | sed 's/,/, /g'): auf der Platte nur verschlüsselt (TPM + Host-Schlüssel), im Betrieb im Arbeitsspeicher"; fi
elif [[ "$ROLE" != werkbank ]]; then
  na "$GH_TITLE" "Rolle ${ROLE}: kein secrets-Ordner einer Container-Anwendung – Dienstgeheimnisse liegen nur für root lesbar (Keycloak: DB-Passwort als Podman-Secret)"
elif systemd-creds has-tpm2 &>/dev/null; then
  warn "$GH_TITLE" "TPM vorhanden, Geheimnisse liegen noch als Klartext (nur für das Dienstkonto lesbar). Umstellen: sudo geheimnisse einrichten werkbank /srv/werkbank/app/secrets werkbank --notfall <age1…> (siehe Installationsanleitung)"
else
  skip "$GH_TITLE" "Kein TPM 2.0 (VM ohne vTPM): ohne TPM läge der Schlüssel auf derselben Platte. Kompensation: secrets/ nur für das Dienstkonto (0700), Sicherungen mit age verschlüsselt, VM-Sicherung mit Zugriffsschutz. Nachrüsten: vTPM in VMware hinzufügen, dann sudo geheimnisse einrichten …"
fi
skip "FIPS-Modus" "Vom BSI nicht gefordert. Die Crypto-Policy erzwingt TR-02102-konforme Verfahren; der FIPS-Modus würde Container-Images und Node.js-Kryptografie einschränken (z. B. yescrypt, Ed25519 in älteren Modulen)."

sec "Schutz vor Schadprogrammen & Angriffen"
skip "Virenschutz (ClamAV)" "Server ohne Dateiablage für Endnutzer und ohne E-Mail-Verarbeitung (OPS.1.1.4: Einsatz nach Bedarf). Kompensation: SELinux enforcing, noexec auf /tmp und /dev/shm, AIDE-Integritätsprüfung, nur signierte Pakete; keine Datei-Uploads, einzig Zertifikate (.p12) werden im Backend nur geparst, nie ausgeführt."
skip "fail2ban / IP-Sperren" "Nicht nötig: SSH nur per Schlüssel (kein Passwortraten möglich), MaxAuthTries 3, Rate-Limit bzw. nur Admin-Netz in firewalld; Web-Anmeldung über Keycloak mit Brute-Force-Erkennung und Rate-Limits im nginx."
opt "USBGuard (USB-Geräte freigeben)" 'systemctl is-active usbguard' \
  "Nicht eingerichtet: Server ohne wechselnde USB-Geräte, USB-Massenspeicher per Kernelmodul gesperrt; USBGuard würde im Notfall die Konsolen-Tastatur blockieren."
# Anwendungskontrolle (anwendungskontrolle.sh): Modus beobachten = fapolicyd protokolliert nur, was gesperrt würde
AK_M=$(tr -cd 'a-z' < /etc/anwendungskontrolle/modus 2>/dev/null)
if [[ $IS_WSL == yes ]]; then na "Anwendungskontrolle (fapolicyd)" "im WSL-Kernel nicht verlässlich verfügbar"
elif [[ "$AK_M" == aus ]]; then
  skip "Anwendungskontrolle (fapolicyd)" "Bewusst aus (ANWENDUNGSKONTROLLE=aus). Kompensation: SELinux enforcing, noexec auf /tmp und /dev/shm, AIDE-Integritätsprüfung, nur signierte Pakete."
elif ! systemctl is-active -q fapolicyd 2>/dev/null; then
  fail "Anwendungskontrolle (fapolicyd)" "fapolicyd läuft nicht$([[ -z "$AK_M" ]] && echo ' (nicht eingerichtet)') – Härtung erneut anwenden oder sudo anwendungskontrolle einrichten"
else
  ak_d=$(journalctl -q --no-pager -o cat -t fapolicyd --since -7d 2>/dev/null | grep 'dec=deny')
  ak_n=$(grep -c . <<<"$ak_d")
  ak_top=$(awk '{p=""; for(i=1;i<=NF;i++) if($i ~ /^path=/) p=substr($i,6); n[p]++} END{for(k in n) printf "%d\t%s\n", n[k], k}' <<<"$ak_d" | sort -rn | head -3 | cut -f2 | paste -sd, - | sed 's/,/, /g')
  if [[ "$AK_M" == erzwingen ]]; then
    pass "Anwendungskontrolle (fapolicyd)" "scharf: nur Programme aus signierten Paketen und der Vertrauensliste; ${ak_n} Sperre(n) in 7 Tagen${ak_top:+ (${ak_top})}"
  elif (( ak_n == 0 )); then
    warn "Anwendungskontrolle (fapolicyd)" "Beobachtungsmodus, keine möglichen Sperren in 7 Tagen – jetzt scharf schalten: sudo anwendungskontrolle erzwingen"
  else
    warn "Anwendungskontrolle (fapolicyd)" "Beobachtungsmodus: ${ak_n} Zugriff(e) wären in 7 Tagen gesperrt worden (${ak_top}). Prüfen: sudo anwendungskontrolle bericht"
  fi
fi
# Honeypot-Datei (koeder.sh): Lesezugriff = Alarm in der Werkbank
KD=$(awk -F= '$1=="KOEDER_DATEI"{print $2}' /etc/werkbank-koeder/koeder.env 2>/dev/null)
if [[ $IS_WSL == yes ]]; then na "Honeypot-Datei mit Alarm" "auditd im WSL-Kernel nicht verfügbar"
elif [[ -f /etc/werkbank-koeder/aus ]]; then skip "Honeypot-Datei mit Alarm" "Bewusst aus (KOEDER=no). Kompensation: Anmeldeüberwachung in der Werkbank, auditd-Regeln für Zugangsdaten."
elif [[ -z "$KD" || ! -s "$KD" ]]; then fail "Honeypot-Datei mit Alarm" "nicht eingerichtet – Härtung erneut anwenden oder sudo ./koeder.sh --einrichten (fedora-hardening/scripts)"
elif auditctl -l 2>/dev/null | grep -q 'werkbank-koeder'; then pass "Honeypot-Datei mit Alarm" "${KD}, jeder Lesezugriff wird gemeldet"
else warn "Honeypot-Datei mit Alarm" "${KD} angelegt, die Audit-Regel greift nach dem nächsten Neustart (Regeln sind unveränderlich)"; fi
if [[ $(sysctl -n net.ipv6.conf.all.disable_ipv6 2>/dev/null) == 1 ]]; then pass "IPv6 deaktiviert"
else skip "IPv6 deaktiviert" "IPv6 bleibt an (Standard der Distribution, localhost-Dienste der Container brauchen ::1). firewalld filtert IPv6 genauso (Zone DROP), Router-Advertisements und Redirects sind abgeschaltet."; fi

if [[ "$ROLE" == logserver ]]; then
sec "Log-Server"
LS_ENV=/etc/logserver/logserver.env; LS_PORT=$(awk -F= '$1=="LOG_PORT"{v=$2} END{print v}' "$LS_ENV" 2>/dev/null); LS_PORT="${LS_PORT:-6514}"
chk "rsyslog empfängt nur per TLS mit Client-Zertifikat" 'systemctl is-active rsyslog && grep -q "streamDriver.mode=\"1\"" /etc/rsyslog.conf && grep -q "x509/name" /etc/rsyslog.conf && ! grep -qE "imudp|imrelp|imptcp" /etc/rsyslog.conf' "Port ${LS_PORT}, GnuTLS, Namensliste der Log-CA"
chk "Port ${LS_PORT} lauscht"                   'ss -Hltn "( sport = :${LS_PORT} )" | grep -q .'
chk "TLS 1.0/1.1 abgelehnt (Log-Empfang)"       '! timeout 5 openssl s_client -connect 127.0.0.1:${LS_PORT} -tls1_1 </dev/null 2>/dev/null | grep -q "Cipher is [A-Z]"'
chk "Log-CA-Schlüssel nur für root"             '[[ -f /etc/pki/logserver/ca.key && $(stat -c %a /etc/pki/logserver/ca.key) =~ ^[46]00$ && $(stat -c %a /etc/pki/logserver) == 700 ]]'
chk "Server-Zertifikat noch > 30 Tage gültig"   'openssl x509 -in /etc/pki/logserver/server.pem -noout -checkend 2592000' "bis $(openssl x509 -in /etc/pki/logserver/server.pem -noout -enddate 2>/dev/null | cut -d= -f2)"
chk "Ablage nur für root (0700)"               '[[ $(stat -c %a /var/log/remote) == 700 ]]'
opt "Ablage auf eigenem Dateisystem"           '[[ $(findmnt -n -o TARGET -T /var/log/remote) == /var/log/remote ]]' \
  "Nicht eingerichtet: /var/log/remote liegt auf $(findmnt -n -o TARGET -T /var/log/remote 2>/dev/null). Risiko: volle Protokollplatte hält auditd/System an. Kompensation: Platzwarnung ab DISK_WARN_PCT, Aufbewahrungsfrist."
use=$(df -P /var/log/remote 2>/dev/null | awk 'NR==2{gsub("%","",$5); print $5}')
chk "Speicher für Protokolle unter 85 %"        '(( ${use:-100} < 85 ))' "${use:-?} % belegt"
chk "Wartung aktiv (append-only, Versiegeln, Aufbewahrung)" 'systemctl is-active logserver-wartung.timer && [[ $(systemctl show logserver-wartung.service -p Result --value) == success ]]'
chk "Laufende Tagesdateien append-only"         '! find /var/log/remote -mindepth 2 -maxdepth 2 -type f -name "$(date +%F).log" -mmin +70 -exec lsattr {} + 2>/dev/null | cut -d" " -f1 | grep -qv a'
chk "Siegelkette intakt (schnell)"              '/usr/local/sbin/logserver-ctl pruefen --schnell'
lp=$(cat /var/lib/logserver/letzte-pruefung 2>/dev/null)
if [[ -z "$lp" ]]; then skip "Vollprüfung der Siegelkette (wöchentlich)" "Noch nicht gelaufen (sonntags 03:40, sofort: sudo logserver-ctl pruefen)."
else chk "Vollprüfung der Siegelkette (wöchentlich)" '[[ $(cut -d"|" -f3 <<<"$lp") == 0 ]] && (( $(date +%s) - $(date -d "$(cut -d"|" -f1 <<<"$lp")" +%s) < 8*86400 ))' "$(cut -d'|' -f1 <<<"$lp"): $(cut -d'|' -f3 <<<"$lp") Abweichung(en)"; fi
chk "Audit-Regeln für empfangene Protokolle"    'auditctl -l 2>/dev/null | grep -q "logserver-loeschen"'
chk "Unnötige Dienste aus (cups/avahi)"       '! systemctl is-active cups avahi-daemon'
chk "Keine Container-Laufzeit"                 '! systemctl is-active docker.service podman.socket containerd.service'
else
sec "Container"
chk "Kein Docker-Dienst (rootful)"             '! systemctl is-active docker.service containerd.service'
chk "Kein rootful Podman-Socket"              '! systemctl is-active podman.socket'
chk "cgroup-Delegation für Rootless"          'grep -q "Delegate=.*cpu" /etc/systemd/system/user@.service.d/delegate.conf'
# CC wird in den Prüfausdrücken (chk) verwendet
# shellcheck disable=SC2034
WB_HOME="$(getent passwd werkbank | cut -d: -f6)"
# shellcheck disable=SC2034
CC="${WB_HOME:-/nonexistent}/.config/containers"
wbu() { runuser -u werkbank -- env XDG_RUNTIME_DIR="/run/user/$(id -u werkbank)" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$(id -u werkbank)/bus" "$@"; }
chk "Rootless Podman (werkbank) einsatzbereit" 'wbu podman info --format "{{.Host.Security.Rootless}}" | grep -qx true'
chk "Container als systemd-Dienste (Quadlet)"  'ls "$CC"/systemd/*/*.container >/dev/null 2>&1'
chk "Podman: Protokolle ins Journal"           'grep -qE "^log_driver *= *\"journald\"" "$CC/containers.conf"'
chk "Podman: kein Proxy in laufenden Containern" 'grep -qE "^http_proxy *= *false" "$CC/containers.conf"'
chk "Podman: SELinux-Trennung der Container"   '[[ "$(getenforce 2>/dev/null)" == Enforcing ]] && wbu podman info --format "{{.Host.Security.SELinuxEnabled}}" | grep -qx true'
chk "Quadlet: alle Units mit no-new-privileges, read-only, ohne Capabilities" '! grep -L "NoNewPrivileges=true" "$CC"/systemd/*/*.container | grep -q . && ! grep -L "DropCapability=all" "$CC"/systemd/*/*.container | grep -q . && ! grep -L "ReadOnly=true" "$CC"/systemd/*/*.container | grep -q .'
fi
echo
na_txt=""; (( nas > 0 )) && na_txt=" – ${nas} Kontrolle(n) nicht anwendbar"
(( skips > 0 )) && na_txt+=" – ${skips} Maßnahme(n) bewusst nicht umgesetzt (mit Begründung)"
if (( fails == 0 )); then echo "Ergebnis: alle anwendbaren Prüfungen bestanden${na_txt}"; else echo "Ergebnis: ${fails} Abweichung(en)${na_txt}"; fi
exit "$fails"
