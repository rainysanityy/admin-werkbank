#!/usr/bin/env bash
# Admin-Werkbank – Patch-Agent für Linux (dnf, apt, zypper)
#
# Meldet stündlich offene Updates, Sicherheitsupdates, Neustart-Bedarf und Kernel-Stand an die Werkbank.
# Ab 1.1 zusätzlich (Seite „Sicherheit“): den Bericht der BSI-Härtung (security-report.sh, falls vorhanden) und
# Ab 1.2: Server ohne diese Härtung melden das Ergebnis der Härtungsprüfung werkbank-security-check (nur lesend).
# Anmeldungen aus dem Journal – fehlgeschlagene SSH- und sudo-Anmeldungen, erfolgreiche SSH-Anmeldungen.
# Übertragen werden nur Zeitpunkt, Art, Benutzername und Quell-IP, nie Kennwörter oder Befehle.
# Der Agent pusht nur (HTTPS, Token je Server); die Werkbank bekommt keinen Zugang zum Server.
#
#   /etc/werkbank-agent/token       Token aus der Werkbank (0600 root)
#   /etc/werkbank-agent/agent.conf  WERKBANK_URL=https://werkbank.example.local
#                                   optional: WERKBANK_CA=/etc/pki/tls/certs/interne-ca.pem
#                                             APT_UPDATE=1 (Paketlisten vorher aktualisieren, Standard 1)
#                                             SECURITY_REPORT=auto|aus|/pfad/report.json (Härtungsbericht, Standard auto:
#                                               /var/lib/werkbank-security bzw. /var/lib/srp-security; fehlt der,
#                                               läuft ab 1.2 die Härtungsprüfung /usr/local/sbin/werkbank-security-check)
#                                             LOGINS=1 (Anmeldungen aus dem Journal melden, 0 = aus)
#   /var/lib/werkbank-agent/journal.cursor  bis wohin das Journal schon gemeldet ist
#
#   werkbank-patch-agent                 einmal melden
#   werkbank-patch-agent --dry-run       nur anzeigen, was gemeldet würde
#   werkbank-patch-agent --install-timer systemd-Timer einrichten (stündlich)
#   werkbank-patch-agent --uninstall     Timer entfernen
set -euo pipefail
umask 077
export LC_ALL=C

VERSION="1.2.0"
STATE_DIR="${WERKBANK_AGENT_STATE_DIR:-/var/lib/werkbank-agent}"
MAX_LOGINS=2000
CONF_DIR="${WERKBANK_AGENT_CONF_DIR:-/etc/werkbank-agent}"
MAX_PKGS=500
SELF="$(readlink -f "$0")"

die() { echo "werkbank-patch-agent: $*" >&2; exit 1; }
log() { echo "werkbank-patch-agent: $*" >&2; }
# Kein stiller Abbruch durch set -e: Zeile, Befehl und Exit-Code ins Journal
trap 'rc=$?; echo "werkbank-patch-agent: Abbruch in Zeile ${LINENO} (Exit ${rc}): ${BASH_COMMAND}" >&2' ERR

install_timer() {
  [ "$(id -u)" -eq 0 ] || die "bitte als root ausführen"
  [ -r "$CONF_DIR/token" ] || die "$CONF_DIR/token fehlt"
  [ -r "$CONF_DIR/agent.conf" ] || die "$CONF_DIR/agent.conf fehlt"
  chmod 0700 "$CONF_DIR"; chmod 0600 "$CONF_DIR/token" "$CONF_DIR/agent.conf"; chown -R root:root "$CONF_DIR"
  cat > /etc/systemd/system/werkbank-patch-agent.service <<UNIT
[Unit]
Description=Admin-Werkbank Patch-Agent (meldet Update-Stand)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=$SELF
Nice=10
IOSchedulingClass=idle
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
StateDirectory=werkbank-agent
StateDirectoryMode=0700
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
RestrictSUIDSGID=yes
RestrictRealtime=yes
LockPersonality=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
SystemCallArchitectures=native
CapabilityBoundingSet=CAP_DAC_OVERRIDE CAP_DAC_READ_SEARCH CAP_CHOWN CAP_FOWNER CAP_SETUID CAP_SETGID
UNIT
  cat > /etc/systemd/system/werkbank-patch-agent.timer <<'UNIT'
[Unit]
Description=Admin-Werkbank Patch-Agent stündlich

[Timer]
# Kalenderbasiert statt OnUnitActiveSec: läuft auch weiter, wenn ein Lauf scheitert oder
# der Dienst seit dem Boot nie lief (sonst "n/a" als nächster Termin)
OnCalendar=hourly
OnBootSec=5min
RandomizedDelaySec=10min
Persistent=true

[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload
  systemctl enable --now werkbank-patch-agent.timer
  systemctl start werkbank-patch-agent.service || true
  systemctl restart werkbank-patch-agent.timer
  journalctl -u werkbank-patch-agent.service -n 5 --no-pager -o cat 2>/dev/null || true
  systemctl list-timers werkbank-patch-agent.timer --no-pager || true
}

uninstall() {
  systemctl disable --now werkbank-patch-agent.timer 2>/dev/null || true
  rm -f /etc/systemd/system/werkbank-patch-agent.service /etc/systemd/system/werkbank-patch-agent.timer
  systemctl daemon-reload
  echo "Timer entfernt. Token löschen: rm -rf $CONF_DIR (und in der Werkbank widerrufen)."
}

DRY=0
case "${1:-}" in
  --install-timer) install_timer; exit 0 ;;
  --uninstall) uninstall; exit 0 ;;
  --dry-run) DRY=1 ;;
  --version) echo "$VERSION"; exit 0 ;;
  "") ;;
  *) die "unbekannte Option: $1" ;;
esac

# ---------------------------------------------------------------- Konfiguration (nur KEY=VALUE, nicht ausführen)
WERKBANK_URL=""; WERKBANK_CA=""; APT_UPDATE="1"; SECURITY_REPORT="auto"; LOGINS="1"
if [ -r "$CONF_DIR/agent.conf" ]; then
  while IFS='=' read -r k v; do
    v="${v%$'\r'}"; v="${v#\"}"; v="${v%\"}"; v="${v#\'}"; v="${v%\'}"
    case "$k" in
      WERKBANK_URL) WERKBANK_URL="$v" ;;
      WERKBANK_CA) WERKBANK_CA="$v" ;;
      APT_UPDATE) APT_UPDATE="$v" ;;
      SECURITY_REPORT) SECURITY_REPORT="$v" ;;
      LOGINS) LOGINS="$v" ;;
    esac
  done < <(grep -E '^[A-Z_]+=' "$CONF_DIR/agent.conf")
fi
[[ "$WERKBANK_URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?/?$ ]] || die "WERKBANK_URL fehlt oder ist nicht https://host[:port]"
WERKBANK_URL="${WERKBANK_URL%/}"
if [ "$DRY" -eq 0 ]; then
  [ -r "$CONF_DIR/token" ] || die "$CONF_DIR/token fehlt"
  TOKEN="$(tr -d ' \r\n' < "$CONF_DIR/token")"
  [[ "$TOKEN" =~ ^wbp_[A-Za-z0-9_-]{43}$ ]] || die "Token hat ein ungültiges Format"
fi

# ---------------------------------------------------------------- Helfer
# Nur Zeichen, die das Backend erlaubt (Paketname/Version); alles andere wird verworfen
clean() { printf '%s' "$1" | tr -cd 'A-Za-z0-9._+:~-' | cut -c1-"${2:-80}"; }
json_str() { local s="$1"; s="${s//\\/\\\\}"; s="${s//\"/\\\"}"; s="$(printf '%s' "$s" | tr -d '\000-\037')"; printf '"%s"' "$s"; }

OS_NAME=""; OS_VERSION=""
if [ -r /etc/os-release ]; then
  OS_NAME="$(. /etc/os-release && printf '%s' "${NAME:-}")"
  OS_VERSION="$(. /etc/os-release && printf '%s' "${VERSION:-${VERSION_ID:-}}")"
fi
KERNEL_RUNNING="$(clean "$(uname -r)" 120)"
UPTIME_S="$(cut -d. -f1 /proc/uptime 2>/dev/null || echo 0)"
REBOOT=false
KERNEL_LATEST=""
LAST_UPDATE=""
declare -a PKGS=()          # name|from|to|security
TOTAL=0; SECURITY=0

PMERR="$(mktemp)"; HDR=""; CHECK_JSON=""
trap 'rm -f "$PMERR" ${HDR:+"$HDR"} ${CHECK_JSON:+"$CHECK_JSON"}' EXIT
# Fehlerausgabe des Paketmanagers zeigen, wenn er wirklich scheitert (dnf: 100 = Updates vorhanden)
pm_fail() { log "$1 fehlgeschlagen (Exit $2): $(tail -n 5 "$PMERR" | tr '\n' ' ')"; }

latest_vmlinuz() { ls -1 /boot/vmlinuz-* 2>/dev/null | sed 's#^/boot/vmlinuz-##' | { grep -v rescue || true; } | sort -V | tail -n1 || true; }

if command -v dnf >/dev/null 2>&1; then
  PM="dnf"
  log "$VERSION: prüfe Updates mit dnf"
  declare -A SEC=()
  rc=0; sec_out="$(dnf -q check-update --security 2>"$PMERR")" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 100 ] || pm_fail "dnf check-update --security" "$rc"
  while read -r name _rest; do [ -n "$name" ] && SEC["${name%.*}"]=1; done < <(awk 'NF>=3 && $1 ~ /\./ {print $1}' <<<"$sec_out" || true)
  rc=0; all_out="$(dnf -q check-update 2>"$PMERR")" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 100 ] || { pm_fail "dnf check-update" "$rc"; die "Update-Stand nicht ermittelbar – nichts gemeldet"; }
  while read -r na ver _repo; do
    name="${na%.*}"
    from="$(rpm -q --qf '%{VERSION}-%{RELEASE}\n' "$name" 2>/dev/null | tail -n1 || true)"
    s=false; [ -n "${SEC[$name]:-}" ] && s=true
    PKGS+=("$(clean "$name" 120)|$(clean "$from")|$(clean "$ver")|$s")
  done < <(awk 'NF==3 && $1 ~ /\./ && $1 !~ /^(Obsoleting|Security:)/ {print $1, $2, $3}' <<<"$all_out" || true)
  if command -v needs-restarting >/dev/null 2>&1; then needs-restarting -r >/dev/null 2>&1 || REBOOT=true
  elif dnf needs-restarting --help >/dev/null 2>&1; then dnf -q needs-restarting -r >/dev/null 2>&1 || REBOOT=true
  fi
  # "|| true": head schließt die Pipe (rpm Exit 141), "kernel" kann fehlen (rpm Exit 1) – beides kein Fehler
  KERNEL_LATEST="$(rpm -q --last kernel-core kernel 2>/dev/null | head -n1 | awk '{print $1}' | sed -E 's/^kernel(-core)?-//' || true)"
  LAST_UPDATE="$(rpm -qa --last 2>/dev/null | head -n1 | sed -E 's/^[^ ]+ +//' || true)"
elif command -v apt-get >/dev/null 2>&1; then
  PM="apt"
  if [ "$APT_UPDATE" = "1" ]; then
    lists_age=$(( $(date +%s) - $(stat -c %Y /var/lib/apt/lists 2>/dev/null || echo 0) ))
    [ "$lists_age" -gt 21600 ] && { apt-get update -qq >/dev/null 2>"$PMERR" || pm_fail "apt-get update" "$?"; }
  fi
  while read -r line; do
    # Inst paket [alt] (neu quelle [arch])
    name="$(awk '{print $2}' <<<"$line")"
    from="$(sed -nE 's/^Inst [^ ]+ \[([^]]+)\].*/\1/p' <<<"$line")"
    to="$(sed -nE 's/^Inst [^ ]+ (\[[^]]+\] )?\(([^ ]+) .*/\2/p' <<<"$line")"
    s=false; grep -qiE -- '-security|/security' <<<"$line" && s=true
    PKGS+=("$(clean "$name" 120)|$(clean "$from")|$(clean "$to")|$s")
  done < <(apt-get -s -o Debug::NoLocking=1 dist-upgrade 2>/dev/null | grep '^Inst ' || true)
  [ -f /var/run/reboot-required ] && REBOOT=true
  KERNEL_LATEST="$(latest_vmlinuz)"
  [ -f /var/log/dpkg.log ] && LAST_UPDATE="$({ grep -E ' (upgrade|install) ' /var/log/dpkg.log || true; } | tail -n1 | awk '{print $1" "$2}')"
elif command -v zypper >/dev/null 2>&1; then
  PM="zypper"
  declare -A SEC=()
  while read -r p; do [ -n "$p" ] && SEC["$p"]=1; done < <(zypper -q --non-interactive lp -g security 2>/dev/null | awk -F'|' 'NR>2 {gsub(/ /,"",$2); print $2}' || true)
  while IFS='|' read -r _s _repo name from to _arch; do
    name="$(xargs <<<"$name")"; [ -z "$name" ] && continue
    s=false; [ -n "${SEC[$name]:-}" ] && s=true
    PKGS+=("$(clean "$name" 120)|$(clean "$(xargs <<<"$from")")|$(clean "$(xargs <<<"$to")")|$s")
  done < <(zypper -q --non-interactive lu 2>/dev/null | awk 'NR>2' || true)
  rc=0; zypper needs-rebooting >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 102 ] && REBOOT=true
  KERNEL_LATEST="$(latest_vmlinuz)"
  LAST_UPDATE="$(rpm -qa --last 2>/dev/null | head -n1 | sed -E 's/^[^ ]+ +//' || true)"
else
  die "kein unterstützter Paketmanager (dnf, apt, zypper)"
fi

# Laufender Kernel älter als der installierte → Neustart nötig
if [ -n "$KERNEL_LATEST" ] && [ "$KERNEL_LATEST" != "$KERNEL_RUNNING" ] && [ "$(printf '%s\n%s\n' "$KERNEL_RUNNING" "$KERNEL_LATEST" | sort -V | tail -n1)" = "$KERNEL_LATEST" ]; then
  REBOOT=true
fi

LAST_ISO="null"
if [ -n "$LAST_UPDATE" ]; then
  d="$(date -d "$LAST_UPDATE" --iso-8601=seconds 2>/dev/null || true)"
  [ -n "$d" ] && LAST_ISO="$(json_str "$d")"
fi

# ---------------------------------------------------------------- JSON
TOTAL=${#PKGS[@]}
pk=""; n=0
for p in "${PKGS[@]}"; do
  IFS='|' read -r name from to s <<<"$p"
  [ -z "$name" ] && continue
  [ "$s" = "true" ] && SECURITY=$((SECURITY + 1))
  [ "$n" -ge "$MAX_PKGS" ] && continue
  [ -n "$pk" ] && pk+=","
  pk+="{\"name\":$(json_str "$name"),\"from\":$(json_str "$from"),\"to\":$(json_str "$to"),\"security\":$s}"
  n=$((n + 1))
done
BODY="{\"agent_version\":$(json_str "$VERSION"),\"os_name\":$(json_str "${OS_NAME:0:120}"),\"os_version\":$(json_str "${OS_VERSION:0:60}"),\"pkg_manager\":\"$PM\",\"kernel_running\":$(json_str "$KERNEL_RUNNING"),\"kernel_latest\":$(json_str "$(clean "$KERNEL_LATEST" 120)"),\"reboot_required\":$REBOOT,\"updates_total\":$TOTAL,\"updates_security\":$SECURITY,\"last_update_at\":$LAST_ISO,\"uptime_s\":${UPTIME_S:-0},\"packages\":[${pk}]}"

# ---------------------------------------------------------------- Sicherheit (ab 1.1): Härtungsbericht + Anmeldungen
HARD_JSON="null"
if [ "$SECURITY_REPORT" != "aus" ] && [ "$SECURITY_REPORT" != "0" ]; then
  rep=""
  if [ "$SECURITY_REPORT" = "auto" ] || [ -z "$SECURITY_REPORT" ]; then
    for f in /var/lib/werkbank-security/report.json /var/lib/srp-security/report.json; do [ -r "$f" ] && { rep="$f"; break; }; done
    # ab 1.2: ohne Härtungsbericht die allgemeine Prüfung (nur lesend) ausführen, falls installiert
    if [ -z "$rep" ] && [ -x /usr/local/sbin/werkbank-security-check ]; then
      CHECK_JSON="$(mktemp)"
      if timeout 180 /usr/local/sbin/werkbank-security-check --json "$CHECK_JSON" >/dev/null 2>"$PMERR" || [ -s "$CHECK_JSON" ]; then
        rep="$CHECK_JSON"
      else log "werkbank-security-check fehlgeschlagen: $(head -c 200 "$PMERR" | tr -d '\n')"; fi
    fi
  else
    rep="$SECURITY_REPORT"; [ -r "$rep" ] || log "SECURITY_REPORT=${rep} nicht lesbar – Härtung wird nicht gemeldet"
  fi
  # nur ein einzeiliges JSON-Objekt bis 900 KB (security-report.sh schreibt genau so eins); das Backend prüft den Inhalt
  if [ -n "$rep" ] && [ -r "$rep" ] && [ "$(stat -c %s "$rep")" -le 921600 ]; then
    h="$(tr -d '\r' < "$rep")"
    if [[ "$h" == \{\"generatedAt\"* ]] && [ "$(printf '%s' "$h" | wc -l)" -le 1 ]; then HARD_JSON="${h%$'\n'}"; else log "$rep hat kein gültiges Format – übersprungen"; fi
  fi
fi

# Journal seit dem letzten Lauf: sshd/sshd-session und sudo. Je SSH-Verbindung (PID) zählen die einzelnen
# „Failed …“-Zeilen; gibt es keine (nur Schlüssel erlaubt), zählt „Invalid user“ bzw. ein Abbruch vor der
# Anmeldung als ein Fehlversuch. sudo: „incorrect password attempts“ (ein Eintrag je abgebrochenem sudo).
LOGIN_JSON=""; LOGIN_ERR=""; NEW_CURSOR=""; LOGIN_N=0
if [ "$LOGINS" = "1" ]; then
  if ! command -v journalctl >/dev/null 2>&1; then
    LOGIN_ERR="journalctl nicht vorhanden"
  else
    cur=""; [ -r "$STATE_DIR/journal.cursor" ] && cur="$(head -c 400 "$STATE_DIR/journal.cursor" | tr -d '\r\n')"
    jargs=(--no-pager -q -o short-iso --show-cursor -t sshd -t sshd-session -t sudo)
    if [ -n "$cur" ]; then jargs+=(--after-cursor "$cur"); else jargs+=(--since "-24h"); fi
    jout="$(journalctl "${jargs[@]}" 2>"$PMERR")" || { LOGIN_ERR="journalctl: $(head -c 150 "$PMERR" | tr -d '\n"\\')"; jout=""; }
    NEW_CURSOR="$(sed -n 's/^-- cursor: //p' <<<"$jout" | tail -n1)"
    LOGIN_JSON="$(awk '
      function iso(t,  z) { # 2026-12-15T10:11:12+0100 → …+01:00
        if (t ~ /[+-][0-9][0-9][0-9][0-9]$/) t = substr(t, 1, length(t) - 2) ":" substr(t, length(t) - 1)
        return t }
      function u(x) { gsub(/[^A-Za-z0-9._@$-]/, "?", x); return substr(x, 1, 64) }
      function ip(x) { if (x !~ /^[0-9A-Fa-f:.]+$/) return ""; return substr(x, 1, 45) }
      function ev(t, k, user, addr) { out[++n] = "{\"at\":\"" iso(t) "\",\"kind\":\"" k "\",\"user\":\"" u(user) "\",\"ip\":\"" ip(addr) "\"}" }
      /^-- / { next }
      {
        ts = $1; ident = $3; pid = ident; sub(/^[^[]*\[/, "", pid); sub(/\]:$/, "", pid)
        msg = $0; sub(/^[^ ]+ [^ ]+ [^ ]+ /, "", msg)
        if (ident ~ /^sudo/) {
          if (msg ~ / incorrect password attempts? ;/) { user = msg; sub(/^ */, "", user); sub(/ .*/, "", user); ev(ts, "sudo_fail", user, "") }
          next
        }
        if (match(msg, /^Accepted [^ ]+ for [^ ]+ from [^ ]+/)) {
          split(msg, w, " "); ev(ts, "ssh_ok", w[4], w[6]); ok[pid] = 1; next
        }
        if (msg ~ /^Failed [^ ]+ for /) {
          m = msg; sub(/^Failed [^ ]+ for (invalid user )?/, "", m); split(m, w, " ")
          ev(ts, "ssh_fail", w[1], w[3]); failed[pid] = 1; next
        }
        if (msg ~ /^Invalid user /) { m = msg; sub(/^Invalid user /, "", m); split(m, w, " ")
          if (w[2] == "from") { pu[pid] = w[1]; pi[pid] = w[3] } else { pu[pid] = ""; pi[pid] = w[2] }
          pt[pid] = ts; pend[pid] = 1; next }
        if (msg ~ /^(Connection closed|Disconnected) by (authenticating|invalid) user .*\[preauth\]/) {
          m = msg; sub(/^(Connection closed|Disconnected) by (authenticating|invalid) user /, "", m); split(m, w, " ")
          if (!(pid in pend)) { pu[pid] = w[1]; pi[pid] = w[2]; pt[pid] = ts; pend[pid] = 1 }
          next
        }
      }
      END {
        for (p in pend) if (!(p in failed) && !(p in ok)) ev(pt[p], "ssh_fail", pu[p], pi[p])
        for (i = 1; i <= n; i++) print out[i]
      }' <<<"$jout" | sort | tail -n "$MAX_LOGINS" | paste -sd, -)"
    [ -n "$LOGIN_JSON" ] && LOGIN_N=$(( $(tr -cd '{' <<<"$LOGIN_JSON" | wc -c) ))
  fi
fi
SEC_BODY="{\"agent_version\":$(json_str "$VERSION"),\"hardening\":${HARD_JSON},\"logins\":[${LOGIN_JSON}],\"logins_error\":$(json_str "${LOGIN_ERR:0:200}")}"

if [ "$DRY" -eq 1 ]; then
  if command -v jq >/dev/null 2>&1; then jq . <<<"$BODY"; jq '.hardening |= (if . then {generatedAt, hostname, checks: (.checks | length)} else . end)' <<<"$SEC_BODY"
  else printf '%s\n%s\n' "$BODY" "$SEC_BODY"; fi
  exit 0
fi

# ---------------------------------------------------------------- Senden (Token nicht in der Prozessliste: Header aus Datei)
HDR="$(mktemp)"
printf 'Authorization: Bearer %s\n' "$TOKEN" > "$HDR"
CA_OPT=()
[ -n "$WERKBANK_CA" ] && CA_OPT=(--cacert "$WERKBANK_CA")
[ -z "$WERKBANK_CA" ] || [ -r "$WERKBANK_CA" ] || die "WERKBANK_CA=${WERKBANK_CA} nicht lesbar"
# curl meldet Ursache selbst auf stderr (-sS): Zertifikat, DNS, Proxy, Zeitüberschreitung
rc=0; code="$(printf '%s' "$BODY" | curl -sS -o /dev/null -w '%{http_code}' --proto '=https' --tlsv1.2 --max-time 30 "${CA_OPT[@]}" \
  -H @"$HDR" -H 'Content-Type: application/json' --data-binary @- "$WERKBANK_URL/api/agent/patch-report")" || rc=$?
[ "$rc" -eq 0 ] || die "Werkbank ${WERKBANK_URL} nicht erreichbar (curl Exit ${rc}; 60 = Zertifikat nicht vertrauenswürdig, 6 = DNS, 7 = keine Verbindung, 28 = Zeitüberschreitung, 5/56 = Proxy)"
case "$code" in
  200) echo "gemeldet: $TOTAL Updates, davon $SECURITY Sicherheit, Neustart nötig: $REBOOT" ;;
  401) die "Token abgelehnt (widerrufen oder falsch) – in der Werkbank neu erzeugen" ;;
  403) die "abgelehnt: Meldung nur von der im Inventar hinterlegten IP-Adresse bzw. aus erlaubten Netzen" ;;
  *) die "Werkbank antwortet mit HTTP $code" ;;
esac

# Sicherheitsbericht: Fehler hier brechen den Patch-Stand nicht ab; 404 = ältere Werkbank ohne Seite „Sicherheit“
rc=0; code="$(printf '%s' "$SEC_BODY" | curl -sS -o /dev/null -w '%{http_code}' --proto '=https' --tlsv1.2 --max-time 30 "${CA_OPT[@]}" \
  -H @"$HDR" -H 'Content-Type: application/json' --data-binary @- "$WERKBANK_URL/api/agent/security-report")" || rc=$?
if [ "$rc" -ne 0 ]; then log "Sicherheitsbericht nicht gesendet (curl Exit ${rc}) – nächster Lauf versucht es erneut"
else
  case "$code" in
    200) echo "Sicherheit: Härtung $([ "$HARD_JSON" = null ] && echo 'kein Bericht' || echo gemeldet), ${LOGIN_N} Anmeldeereignisse${LOGIN_ERR:+ (Journal: $LOGIN_ERR)}"
         if [ -n "$NEW_CURSOR" ]; then install -d -m 0700 "$STATE_DIR"; printf '%s\n' "$NEW_CURSOR" > "$STATE_DIR/journal.cursor"; fi ;;
    404) log "Werkbank kennt den Sicherheitsbericht noch nicht (älter als 1.1) – nur Patch-Stand gemeldet" ;;
    *) log "Sicherheitsbericht: Werkbank antwortet mit HTTP $code" ;;
  esac
fi
