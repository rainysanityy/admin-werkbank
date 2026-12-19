#!/usr/bin/env bash
# =============================================================================
#  Anwendungskontrolle mit fapolicyd (BSI SYS.1.3.A10, OPS.1.1.4; NIST CM-7(5), SI-7)
#
#  Nur Programme, Bibliotheken und Skripte aus signierten Paketen (RPM-Datenbank) oder aus der
#  Vertrauensliste dürfen laufen bzw. geladen werden. Alles andere (z. B. ein nachgeladenes Programm
#  in /tmp, /dev/shm oder im Home-Verzeichnis) wird gesperrt.
#
#  Start immer im Beobachtungsmodus: fapolicyd sperrt nichts, protokolliert aber jede Sperre, die es im
#  scharfen Modus gäbe. Erst wenn der Bericht über einige Tage leer ist: scharf schalten.
#
#    sudo anwendungskontrolle einrichten [beobachten|erzwingen]   installieren/aktualisieren (Standard: beobachten
#                                                                bzw. bisheriger Modus)
#    sudo anwendungskontrolle status                             Modus, Dienst, Verstöße der letzten 7 Tage
#    sudo anwendungskontrolle bericht [TAGE]                     Was wäre gesperrt worden (nach Programm/Datei)
#    sudo anwendungskontrolle vertrauen [PFAD …]                 Vertrauensliste neu aufbauen (nach Updates eigener
#                                                                Skripte/Programme), PFAD = zusätzlich dauerhaft
#    sudo anwendungskontrolle erzwingen [--trotzdem]             scharf schalten (nur ohne Verstöße in 7 Tagen)
#    sudo anwendungskontrolle beobachten                         zurück in den Beobachtungsmodus
#    sudo anwendungskontrolle aus                                fapolicyd anhalten (bleibt gespeichert)
#
#  Vertrauensliste (/etc/fapolicyd/trust.d/werkbank): alles unter /usr/local und /opt (eigene Werkzeuge,
#  hardened_malloc, etcd, Patroni) und ausführbare Dateien bzw. Python-Skripte in den Anwendungsordnern aus
#  /etc/anwendungskontrolle/pfade (harden.sh trägt dort Anwendung und Repo-Klon ein). Pakete aus dnf
#  vertraut fapolicyd selbst (RPM-Datenbank, signiert).
#  Container laufen auf overlay-Dateisystemen, die fapolicyd nicht überwacht; ihr Schutz kommt aus SELinux,
#  read-only-Images und no-new-privileges.
#
#  Identische Kopie: admin-werkbank und servicerequest (fedora-hardening/scripts/); logserver, keycloak, wazuh
#  übernehmen sie mit scripts/sync-from-werkbank.sh.
# =============================================================================
set -euo pipefail
export LC_ALL=C
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

STATE=/etc/anwendungskontrolle
MODE_FILE="${STATE}/modus"
PATHS_FILE="${STATE}/pfade"
RULES=/etc/fapolicyd/rules.d/05-werkbank-anwendungskontrolle.rules
TRUST=/etc/fapolicyd/trust.d/werkbank
CONF=/etc/fapolicyd/fapolicyd.conf
SELF_DEST=/usr/local/sbin/anwendungskontrolle
# Feste Bereiche mit eigenen (nicht paketierten) Programmen
TRUST_DIRS=(/usr/local/bin /usr/local/sbin /usr/local/lib /usr/local/lib64 /usr/local/libexec /opt)

say()  { printf '%s\n' "$*"; }
ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*" >&2; }
die()  { printf 'FEHLER: %s\n' "$*" >&2; exit 1; }
need_root() { [[ $EUID -eq 0 ]] || die "Bitte mit sudo ausführen."; }

mode_now() { local m; m="$(head -c 20 "$MODE_FILE" 2>/dev/null | tr -cd 'a-z')"; printf '%s' "${m:-}"; }
installed() { rpm -q fapolicyd &>/dev/null; }
is_wsl() { grep -qiE 'microsoft|wsl' /proc/sys/kernel/osrelease 2>/dev/null; }

# Regelwerk: wie die mitgelieferten "known-libs"-Regeln von fapolicyd, aber jede Sperre auch im Journal
# (deny_log statt deny_audit), damit der Beobachtungsmodus auswertbar ist. Eigener Makroname, damit die
# Paketdateien (10-languages.rules …) nicht kollidieren; sie werden nach diesen Regeln nie erreicht.
write_rules() {
  local py; py="$(readlink -f /usr/bin/python3 2>/dev/null || true)"
  install -d -m 0755 /etc/fapolicyd/rules.d
  {
    cat <<'EOF'
# Erzeugt von anwendungskontrolle (fedora-hardening) – nicht von Hand ändern.
# Erster Treffer gilt. Sperren werden im Journal protokolliert (deny_log) – auch im Beobachtungsmodus.

%wb_languages=application/x-bytecode.ocaml,application/x-bytecode.python,application/java-archive,text/x-java,application/x-java-applet,application/javascript,text/javascript,text/x-awk,text/x-gawk,text/x-lisp,application/x-elc,text/x-lua,text/x-m4,text/x-nftables,text/x-perl,text/x-php,text/x-script.python,text/x-python,text/x-R,text/x-ruby,text/x-script.guile,text/x-tcl,text/x-luatex,text/x-systemtap

# initramfs (dracut) und Paketverwaltung nie blockieren (sonst Verklemmung bei Updates)
allow perm=any uid=0 : dir=/var/tmp/
allow perm=open exe=/usr/bin/rpm : all
allow perm=open exe=/usr/bin/dnf5 : all
allow perm=open exe=/usr/libexec/packagekitd : all
EOF
    if [[ -n "$py" && -x "$py" ]]; then
      printf 'allow perm=open exe=%s comm=dnf : all\n' "$py"
      printf 'allow perm=open exe=%s comm=dnf-automatic : all\n' "$py"
    fi
    cat <<'EOF'

# Lader direkt aufrufen (ld.so ./programm) umgeht die Prüfung – immer sperren
deny_log perm=any pattern=ld_so : all
# Beschädigte ELF-Dateien nie, auch wenn vertraut
deny_log perm=any all : ftype=application/x-bad-elf
# Bibliotheken nur aus Paketen bzw. der Vertrauensliste
allow perm=open all : ftype=application/x-sharedlib trust=1
deny_log perm=open all : ftype=application/x-sharedlib
# Programme nur aus Paketen bzw. der Vertrauensliste
allow perm=execute all : trust=1
# Skriptsprachen (Python, Perl, …) nur vertraute Dateien
allow perm=open all : ftype=%wb_languages trust=1
deny_log perm=any all : ftype=%wb_languages
# Shell-Skripte erlaubt (Betrieb, Härtung); Ausführungsrechte regeln noexec auf /tmp, /dev/shm und SELinux
allow perm=any all : ftype=text/x-shellscript
# alles andere nicht ausführen
deny_log perm=execute all : all
# Lesen sonstiger Dateien ist frei
allow perm=open all : all
EOF
  } > "${RULES}.neu"
  chmod 0644 "${RULES}.neu"; mv -f "${RULES}.neu" "$RULES"
  restorecon -F "$RULES" 2>/dev/null || true
}

set_conf() { # schlüssel wert
  if grep -qE "^[[:space:]]*$1[[:space:]]*=" "$CONF"; then sed -i -E "s|^[[:space:]]*$1[[:space:]]*=.*|$1 = $2|" "$CONF"
  else printf '%s = %s\n' "$1" "$2" >> "$CONF"; fi
}

# Dateien, denen zusätzlich vertraut wird: alles unter den festen Bereichen; in den Anwendungsordnern nur
# ausführbare Dateien und Python-Dateien (ohne .git und node_modules)
trust_candidates() {
  local d p
  for d in "${TRUST_DIRS[@]}"; do
    [[ -d "$d" ]] && find "$d" -xdev -type f 2>/dev/null
  done
  [[ -r "$PATHS_FILE" ]] || return 0
  while IFS= read -r p; do
    p="${p%%#*}"; p="$(xargs <<<"$p" 2>/dev/null || true)"
    [[ -n "$p" && "$p" == /* ]] || continue
    if [[ -f "$p" ]]; then printf '%s\n' "$p"
    elif [[ -d "$p" ]]; then
      find "$p" -xdev \( -name .git -o -name node_modules \) -prune -o -type f \( -perm -u+x -o -name '*.py' -o -name '*.so' -o -name '*.so.*' \) -print 2>/dev/null
    fi
  done < "$PATHS_FILE"
}

rebuild_trust() {
  installed || return 0
  install -d -m 0755 /etc/fapolicyd/trust.d
  local list n=0 f
  list="$(mktemp)"
  trust_candidates | sort -u > "$list"
  # fapolicyd-cli --file add schreibt Größe und SHA-256; die Datei wird komplett neu erzeugt
  : > "${TRUST}.neu"; chmod 0644 "${TRUST}.neu"
  while IFS= read -r f; do
    [[ -f "$f" && ! -L "$f" ]] || continue
    # Pfade mit Leerzeichen kann die Vertrauensdatei nicht abbilden
    [[ "$f" =~ [[:space:]] ]] && continue
    printf '%s %s %s\n' "$f" "$(stat -c %s "$f")" "$(sha256sum "$f" | cut -d' ' -f1)" >> "${TRUST}.neu"
    n=$((n + 1))
  done < "$list"
  rm -f "$list"
  mv -f "${TRUST}.neu" "$TRUST"; restorecon -F "$TRUST" 2>/dev/null || true
  if systemctl is-active -q fapolicyd; then fapolicyd-cli --update >/dev/null 2>&1 || systemctl restart fapolicyd; fi
  ok "Vertrauensliste: ${n} eigene Dateien (${TRUST})"
}

# Mögliche bzw. tatsächliche Sperren aus dem Journal: "rule=… dec=deny_log perm=… auid=… pid=… exe=… : path=… ftype=…"
denials() { # TAGE
  journalctl -q --no-pager -o cat -t fapolicyd --since "-${1:-7}d" 2>/dev/null | grep -E 'dec=deny' || true
}
summarize() { # liest denials von stdin: Anzahl  perm  exe -> path
  awk '{
    perm = ""; exe = ""; path = ""
    for (i = 1; i <= NF; i++) {
      if ($i ~ /^perm=/) perm = substr($i, 6)
      else if ($i ~ /^exe=/) exe = substr($i, 5)
      else if ($i ~ /^path=/) path = substr($i, 6)
    }
    k = perm " " exe " -> " path; n[k]++
  } END { for (k in n) printf "%6d  %s\n", n[k], k }' | sort -rn
}

cmd_status() {
  local m d n
  m="$(mode_now)"
  if ! installed; then say "Anwendungskontrolle: nicht eingerichtet (sudo anwendungskontrolle einrichten)"; return 0; fi
  say "Anwendungskontrolle: Modus ${m:-unbekannt}, fapolicyd $(systemctl is-active fapolicyd 2>/dev/null || true)"
  say "  Regeln:   ${RULES}"
  say "  Vertraut: $(grep -c . "$TRUST" 2>/dev/null || echo 0) eigene Dateien (${TRUST}), dazu alle Pakete aus der RPM-Datenbank"
  d="$(denials 7)"; n=$(grep -c . <<<"$d" || true)
  if [[ "$m" == erzwingen ]]; then say "  Gesperrt in 7 Tagen: ${n}"; else say "  Wäre gesperrt worden (7 Tage): ${n}"; fi
  [[ "$n" -gt 0 ]] && summarize <<<"$d" | head -10 | sed 's/^/    /'
  return 0
}

cmd_bericht() {
  local tage="${1:-7}" d
  [[ "$tage" =~ ^[0-9]{1,3}$ ]] || die "TAGE muss eine Zahl sein"
  d="$(denials "$tage")"
  if [[ -z "$d" ]]; then say "Keine Sperren in den letzten ${tage} Tagen."; return 0; fi
  say "Sperren der letzten ${tage} Tage (Anzahl, Zugriff, Programm -> Datei):"
  summarize <<<"$d"
  say ""
  say "Eigene Programme/Skripte, die laufen sollen: Pfad dauerhaft aufnehmen mit"
  say "  sudo anwendungskontrolle vertrauen /pfad/zur/datei-oder/ordner"
}

cmd_einrichten() {
  need_root
  local want="${1:-}" cur; cur="$(mode_now)"
  [[ -n "$want" ]] || want="${cur:-beobachten}"
  [[ "$want" == aus ]] && { cmd_aus; return; }
  [[ "$want" =~ ^(beobachten|erzwingen)$ ]] || die "Modus muss beobachten, erzwingen oder aus sein"
  if is_wsl; then warn "WSL2: fanotify-Prüfung im WSL-Kernel nicht verlässlich – übersprungen"; return 0; fi
  if ! installed; then
    dnf -y -q install fapolicyd >/dev/null || die "Paket fapolicyd konnte nicht installiert werden"
    ok "fapolicyd installiert"
  fi
  # rpm-Plugin: Vertrauen für Pakete wird bei jeder Installation/Aktualisierung sofort nachgeführt
  rpm -q rpm-plugin-fapolicyd &>/dev/null || dnf -y -q install rpm-plugin-fapolicyd >/dev/null 2>&1 || true
  install -d -m 0755 "$STATE"
  [[ -f "$PATHS_FILE" ]] || printf '# Zusätzliche Ordner/Dateien mit eigenen Programmen (ein Pfad je Zeile)\n' > "$PATHS_FILE"
  # sich selbst als Befehl ablegen
  if [[ "$(readlink -f "$0")" != "$SELF_DEST" ]]; then install -m 0755 -o root -g root "$0" "$SELF_DEST"; restorecon -F "$SELF_DEST" 2>/dev/null || true; fi
  write_rules
  set_conf trust rpmdb,file
  set_conf integrity none
  set_conf syslog_format 'rule,dec,perm,auid,pid,exe,:,path,ftype,trust'
  set_conf permissive "$([[ "$want" == erzwingen ]] && echo 0 || echo 1)"
  fagenrules --load >/dev/null 2>&1 || fagenrules >/dev/null 2>&1 || true
  printf '%s\n' "$want" > "$MODE_FILE"
  systemctl enable fapolicyd >/dev/null 2>&1 || true
  systemctl restart fapolicyd || die "fapolicyd startet nicht – Protokoll: journalctl -u fapolicyd -n 30"
  rebuild_trust
  # AIDE: eigene Konfiguration gilt nicht als Abweichung
  [[ -x /usr/local/sbin/aide-abgleich ]] && /usr/local/sbin/aide-abgleich --eigene "$RULES" "$TRUST" "$CONF" "$SELF_DEST" 2>/dev/null || true
  if [[ "$want" == erzwingen ]]; then ok "Anwendungskontrolle scharf: nicht vertraute Programme werden gesperrt"
  else ok "Anwendungskontrolle im Beobachtungsmodus: nichts wird gesperrt, mögliche Sperren stehen im Bericht (sudo anwendungskontrolle bericht)"; fi
}

cmd_vertrauen() {
  need_root
  installed || die "fapolicyd ist nicht eingerichtet (sudo anwendungskontrolle einrichten)"
  install -d -m 0755 "$STATE"; touch "$PATHS_FILE"
  local p
  for p in "$@"; do
    [[ "$p" == /* ]] || die "Pfad muss absolut sein: $p"
    [[ -e "$p" ]] || die "Pfad existiert nicht: $p"
    grep -qxF "$p" "$PATHS_FILE" || { printf '%s\n' "$p" >> "$PATHS_FILE"; ok "dauerhaft aufgenommen: $p"; }
  done
  rebuild_trust
}

cmd_erzwingen() {
  need_root
  installed || die "fapolicyd ist nicht eingerichtet (sudo anwendungskontrolle einrichten)"
  local d n; d="$(denials 7)"; n=$(grep -c . <<<"$d" || true)
  if [[ "$n" -gt 0 && "${1:-}" != --trotzdem ]]; then
    say "In den letzten 7 Tagen wären ${n} Zugriffe gesperrt worden:"
    summarize <<<"$d" | head -15
    die "Erst klären (sudo anwendungskontrolle vertrauen PFAD), dann erneut. Erzwingen trotzdem: sudo anwendungskontrolle erzwingen --trotzdem"
  fi
  cmd_einrichten erzwingen
}

cmd_aus() {
  need_root
  install -d -m 0755 "$STATE"; printf 'aus\n' > "$MODE_FILE"
  if installed; then systemctl disable --now fapolicyd >/dev/null 2>&1 || true; fi
  warn "Anwendungskontrolle aus (fapolicyd angehalten). Wieder an: sudo anwendungskontrolle einrichten beobachten"
}

case "${1:-status}" in
  einrichten) shift; cmd_einrichten "${1:-}" ;;
  status) cmd_status ;;
  bericht) shift; cmd_bericht "${1:-7}" ;;
  vertrauen) shift; cmd_vertrauen "$@" ;;
  erzwingen) shift; cmd_erzwingen "${1:-}" ;;
  beobachten) need_root; cmd_einrichten beobachten ;;
  aus) cmd_aus ;;
  -h|--help|hilfe) sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "Unbekannter Befehl: $1 (einrichten, status, bericht, vertrauen, erzwingen, beobachten, aus)" ;;
esac
