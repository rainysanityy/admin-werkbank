#!/usr/bin/env bash
# =============================================================================
#  AIDE-Prüfung mit Abgleich nach Paketupdates (SI-7, SYS.1.3, DER.1)
#
#  Nach jedem Update meldet AIDE die neuen Programmdateien als „verändert“ – die Härtungsprüfung zeigte
#  dann eine Warnung, bis jemand von Hand `aide --update` ausführte. Dieses Skript übernimmt solche
#  Änderungen selbst, aber NUR, wenn jede einzelne gemeldete Datei nachweislich aus einem Paketupdate stammt:
#
#    • Datei gehört zu einem Paket, das nach dem letzten AIDE-Stand installiert wurde,
#      das Paket ist signiert und `rpm -V` bestätigt Inhalt, Größe, Rechte und Eigentümer, oder
#    • Datei wird von Paketskripten erzeugt (ld.so.cache, initramfs, SELinux-Richtlinie, CA-Liste …) und
#      das dafür zuständige Paket wurde gerade aktualisiert, oder
#    • Verzeichnis eines installierten Pakets (nicht für alle beschreibbar), oder
#    • entfernte Datei, die zu keinem installierten Paket mehr gehört (alte Paketversion), oder
#    • Datei, die ein Installationsskript der Werkbank selbst eingespielt hat und deren SHA-256 dabei
#      festgehalten wurde (`aide-abgleich --eigene DATEI…`, z. B. verify.sh nach install-security-report.sh).
#
#  Ist auch nur EINE Änderung nicht so erklärbar (z. B. /etc/passwd, sshd_config, eine Datei unter
#  /usr/local, eine von Hand veränderte Paketdatei), wird NICHTS übernommen: Die alte Datenbank bleibt,
#  die Prüfung bleibt Warnung, und die offenen Dateien stehen im Protokoll. Nach der Kontrolle übernimmt
#  `sudo aide-abgleich --uebernehmen` den Stand von Hand.
#
#  Jeder Lauf mit Änderungen schreibt ein Protokoll nach /var/log/aide-abgleich/ (nur root, 180 Tage):
#  jede Datei mit Entscheidung, Paket und Grund, dazu der vollständige AIDE-Bericht. Eine Zusammenfassung
#  geht ins Journal (Kennung aide-abgleich) und damit auch an den zentralen Log-Server.
#
#  Aufruf (als root):
#    aide-abgleich                 Prüfung + Abgleich (aide-check.service, täglich und nach Updates)
#    aide-abgleich --warten        wartet, bis dnf/rpm fertig sind (aide-nach-update.service)
#    aide-abgleich --uebernehmen   aktuellen Stand nach eigener Kontrolle von Hand übernehmen (fragt nach)
#    aide-abgleich --status        letztes Ergebnis anzeigen
#    aide-abgleich --eigene DATEI… Prüfsummen selbst eingespielter Dateien festhalten (nur Installationsskripte)
# =============================================================================
set -uo pipefail
export LC_ALL=C
umask 077

AIDE_BIN="${AIDE_BIN:-/usr/sbin/aide}"
AIDE_DB="${AIDE_DB:-/var/lib/aide/aide.db.gz}"
AIDE_DB_NEW="${AIDE_DB_NEW:-/var/lib/aide/aide.db.new.gz}"
STATE_DIR="${STATE_DIR:-/var/lib/aide-abgleich}"
LOG_DIR="${LOG_DIR:-/var/log/aide-abgleich}"
KEEP_DAYS="${KEEP_DAYS:-180}"
RPMDB_DIR="${RPMDB_DIR:-$(rpm --eval '%_dbpath' 2>/dev/null || echo /usr/lib/sysimage/rpm)}"
STATUS="$STATE_DIR/status"
MANIFEST="$STATE_DIR/eigene-dateien.sha256"

[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo ausführen."; exit 2; }
install -d -m 0755 "$STATE_DIR"
install -d -m 0700 "$LOG_DIR"

say() { echo "$*"; logger -t aide-abgleich -- "$*" 2>/dev/null || true; }

# Statusdatei für den Härtungsbericht (security-report.sh liest sie zeilenweise, sie wird NIE als Shell
# eingelesen – Dateinamen aus dem AIDE-Bericht können beliebige Zeichen enthalten).
write_status() { # ergebnis geaendert uebernommen offen pakete beispiele protokoll
  local tmp; tmp=$(mktemp "$STATE_DIR/.status.XXXXXX")
  {
    printf 'ZEIT=%s\n' "$(date +%s)"
    printf 'ERGEBNIS=%s\n' "$1"
    printf 'GEAENDERT=%s\n' "$2"
    printf 'UEBERNOMMEN=%s\n' "$3"
    printf 'OFFEN=%s\n' "$4"
    printf 'PAKETE=%s\n' "$5"
    printf 'OFFEN_BEISPIELE=%s\n' "$(printf '%s' "$6" | tr -d '\000-\037')"
    printf 'PROTOKOLL=%s\n' "$7"
  } > "$tmp"
  chmod 0644 "$tmp"; mv -f "$tmp" "$STATUS"
}

db_stand() { # Zeitpunkt, auf den sich die aktuelle AIDE-Datenbank bezieht
  # db-stand: "<Start des Laufs> <mtime der damit übernommenen Datenbank>". Wurde die Datenbank seitdem
  # anders ersetzt (z. B. von Hand mit aide --init), gilt deren Änderungszeit.
  local start="" mt="" cur
  [[ -f "$STATE_DIR/db-stand" ]] && read -r start mt < "$STATE_DIR/db-stand"
  cur=$(stat -c %Y "$AIDE_DB" 2>/dev/null || echo 0)
  if [[ "$start" =~ ^[0-9]+$ && "$mt" == "$cur" ]]; then echo "$start"; else echo "$cur"; fi
}

rpmdb_mtime() { # letzte Schreibänderung der Paketdatenbank (sqlite oder altes Berkeley-DB-Format)
  local f m=0 t
  for f in "$RPMDB_DIR/rpmdb.sqlite" "$RPMDB_DIR/Packages"; do
    [[ -f "$f" ]] && t=$(stat -c %Y "$f") && (( t > m )) && m=$t
  done
  echo "$m"
}

pkg_busy() { pgrep -x 'dnf|dnf5|dnf-3|yum|rpm|rpm-ostree|dnf-automatic|dnf5-automatic' >/dev/null 2>&1; }

# --- --warten: bis Paketverwaltung ruht (rpmdb 2 Minuten unverändert, kein dnf/rpm), höchstens 1 Stunde
wait_quiet() {
  local deadline=$(( $(date +%s) + 3600 )) last now
  last=$(rpmdb_mtime)
  while (( $(date +%s) < deadline )); do
    sleep 120
    now=$(rpmdb_mtime)
    if [[ "$now" == "$last" ]] && ! pkg_busy; then return 0; fi
    last="$now"
  done
  say "Paketverwaltung nach 1 Stunde noch aktiv – Prüfung läuft trotzdem."
}

# --- Bericht zerlegen: Zeilen "A|R|C<TAB>Typ<TAB>Pfad" -------------------------------------------------
parse_report() {
  awk '
    /^Added entries:/   { s = "A"; next }
    /^Removed entries:/ { s = "R"; next }
    /^Changed entries:/ { s = "C"; next }
    /^Detailed information about changes:/ || /^The attributes of the/ || /^Summary:/ { s = ""; next }
    s != "" {
      i = index($0, ": /"); if (i < 2) next
      print s "\t" substr($0, 1, 1) "\t" substr($0, i + 2)
    }' "$1"
}

cleanup_logs() { find "$LOG_DIR" -maxdepth 1 -type f -name '*.log' -mtime +"$KEEP_DAYS" -delete 2>/dev/null || true; }

run_aide_update() { # schreibt Bericht nach $1, liefert AIDE-Exitcode
  rm -f "$AIDE_DB_NEW"
  "$AIDE_BIN" --update -A "report_url=file:$1" >/dev/null 2>&1
}

accept_db() { # $1 = Zeitpunkt des Laufs
  [[ -f "$AIDE_DB_NEW" ]] || return 1
  cp -p "$AIDE_DB" "$STATE_DIR/aide.db.vorher.gz" 2>/dev/null || true
  mv -f "$AIDE_DB_NEW" "$AIDE_DB" || return 1
  command -v restorecon >/dev/null && restorecon -F "$AIDE_DB" 2>/dev/null
  echo "$1 $(stat -c %Y "$AIDE_DB")" > "$STATE_DIR/db-stand"
}

# --- Kernstück: jede gemeldete Änderung einordnen ------------------------------------------------------
# Ausgabe je Eintrag: "ok|offen<TAB>A|R|C<TAB>Typ<TAB>Pfad<TAB>Paket<TAB>Grund"
classify() { # entries ref work
  local entries="$1" ref="$2" w="$3" updated=0 p sig
  : > "$w/fresh"; : > "$w/fresh.names"; : > "$w/unsigned"
  rpm -qa --qf '%{INSTALLTIME}\t%{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}\t%{NAME}\n' 2>/dev/null \
    | awk -F'\t' -v r="$ref" -v OFS='\t' '$1 > r && $3 !~ /^gpg-pubkey/ { print $2, $3 }' > "$w/fresh.all"
  # Nur signierte Pakete zählen (dnf prüft Signaturen beim Installieren; per rpm -i ohne Signatur
  # eingespielte Pakete werden hier nicht als Erklärung akzeptiert).
  local name
  while IFS=$'\t' read -r p name; do
    [[ -n "$p" ]] || continue
    sig=$(rpm -q --qf '%{RSAHEADER:pgpsig}|%{DSAHEADER:pgpsig}|%{SIGPGP:pgpsig}|%{SIGGPG:pgpsig}' "$p" 2>/dev/null)
    sig+="|$(rpm -q --qf '%{OPENPGP}' "$p" 2>/dev/null)"
    if [[ "$sig" =~ (RSA|DSA|EdDSA|ECDSA|Key\ ID|[A-Za-z0-9+/]{40}) ]]; then echo "$p" >> "$w/fresh"; echo "$name" >> "$w/fresh.names"
    else echo "$p" >> "$w/unsigned"; fi
  done < "$w/fresh.all"
  [[ -s "$w/fresh" ]] && updated=1
  (( $(rpmdb_mtime) > ref )) && updated=1

  : > "$w/files"; : > "$w/failed"
  if [[ -s "$w/fresh" ]]; then
    # Datei → Paket der frisch installierten Pakete
    xargs -r -d '\n' rpm -q --qf '[%{FILENAMES}\t%{=NAME}\t%{FILEVERIFYFLAGS}\t%{FILEFLAGS:fflags}\n]' < "$w/fresh" > "$w/files" 2>/dev/null
    # rpm -V: Inhalt (5), Größe (S), Rechte (M), Link (L), Eigentümer (U/G), Capabilities (P), fehlt
    xargs -r -d '\n' rpm -V --nomtime --nodeps --noscripts < "$w/fresh" 2>/dev/null \
      | awk '{ f = $1; i = index($0, " /"); if (i == 0) next; p = substr($0, i + 1)
               if (f == "missing" || f ~ /[SM5LUGP]/) print p }' > "$w/failed"
  fi
  rpm -qal 2>/dev/null > "$w/owned"
  # Selbst eingespielte Dateien: aktuelle Prüfsumme muss der beim Einspielen festgehaltenen entsprechen
  : > "$w/self"
  if [[ -s "$MANIFEST" ]]; then
    awk -F'\t' 'NR == FNR { m[substr($0, 67)] = 1; next } ($3 in m) { print $3 }' "$MANIFEST" "$entries" \
      | xargs -r -d '\n' sha256sum 2>/dev/null | grep -Fxf "$MANIFEST" | cut -c67- > "$w/self"
  fi

  awk -F'\t' -v updated="$updated" -v OFS='\t' '
    # vf: rpm-Prüfmerkmale (Bit 1 = Inhalt/Prüfsumme), ff: Dateiart (c=Konfiguration, g=%ghost)
    FILENAME == ARGV[1] { pkg[$1] = $2; vf[$1] = $3 + 0; ff[$1] = $4; next }
    FILENAME == ARGV[2] { bad[$0] = 1; next }
    FILENAME == ARGV[3] { own[$0] = 1; next }
    FILENAME == ARGV[4] { fresh[$0] = 1; next }
    FILENAME == ARGV[5] { self[$0] = 1; next }
    function freshpkg(re,   n) { for (n in fresh) if (n ~ re) return n; return "" }
    # Dateien, die Paketskripte erzeugen. Zweite Spalte: welches aktualisierte Paket sie erklärt.
    function generated(path,   n) {
      if (path ~ /\.rpm(new|save)$/)                                    return "Paketkonfiguration (.rpmnew/.rpmsave)"
      if (path ~ /^\/(usr\/lib\/sysimage|var\/lib)\/(rpm|dnf|libdnf5|rpm-state)\//) return "Paketdatenbank"
      if (path ~ /^\/etc\/ld\.so\.cache$/)                               return "ldconfig"
      if (path ~ /^\/(etc|var\/lib)\/alternatives\//)                    return "alternatives"
      if (path ~ /^\/usr\/lib\/modules\/[^\/]+\/modules\./)              return "depmod"
      if (path ~ /^\/(etc|usr\/lib)\/udev\/hwdb\.bin$/)                  return "systemd-hwdb"
      if (path ~ /^\/usr\/share\/info\/dir$/ || path ~ /^\/var\/cache\// || path ~ /^\/usr\/lib\/fontconfig\/cache\// \
          || path ~ /^\/usr\/share\/mime\// || path ~ /\/icon-theme\.cache$/ || path ~ /\/(giomodule|loaders)\.cache$/ \
          || path ~ /\/gschemas\.compiled$/)                             return "Cache-Datei"
      if (path ~ /^\/boot\/(initramfs|vmlinuz|System\.map|config|symvers)-/ || path ~ /^\/boot\/loader\/entries\// \
          || path ~ /\/grubenv$/ || path ~ /^\/boot\/grub2\/grub\.cfg$/ || path ~ /^\/boot\/efi\/EFI\/[^\/]+\/grub\.cfg$/) {
        n = freshpkg("^(kernel|dracut|systemd|grub2|shim|linux-firmware|microcode_ctl|kmod)"); if (n != "") return "Kernel/Bootloader (" n ")"; return "" }
      if (path ~ /^\/etc\/pki\/ca-trust\/extracted\//) {
        n = freshpkg("^(ca-certificates|p11-kit)"); if (n != "") return "CA-Liste (" n ")"; return "" }
      if (path ~ /^\/etc\/selinux\/[^\/]+\// || path ~ /^\/var\/lib\/selinux\//) {
        n = freshpkg("selinux"); if (n != "") return "SELinux-Richtlinie (" n ")"; return "" }
      if (path ~ /^\/etc\/crypto-policies\/back-ends\//) {
        n = freshpkg("^crypto-policies"); if (n != "") return "Krypto-Richtlinie (" n ")"; return "" }
      return ""
    }
    {
      k = $1; t = $2; p = $3
      if (k != "R" && (p in self)) { print "ok", k, t, p, "-", "von Werkbank-Installation eingespielt (SHA-256 bekannt)"; next }
      # Protokolle: neue Dateien/Verzeichnisse und gewachsene Verzeichnisse sind normal (sudo-I/O-Mitschnitte,
      # Rotation); weggefallen dürfen nur rotierte Altdateien sein. Inhalte gehen zusätzlich an den Log-Server.
      if (p ~ /^\/var\/log\//) {
        if (k == "A")              { print "ok", k, t, p, "-", "neue Protokolldatei"; next }
        if (k == "C" && t == "d")  { print "ok", k, t, p, "-", "Protokollverzeichnis"; next }
        if (k == "R" && (p ~ /^\/var\/log\/sudo-io\// || p ~ /(-[0-9]{8}|\.[0-9]+)(\.(gz|xz|zst|bz2))?$/))
                                   { print "ok", k, t, p, "-", "rotierte Protokolldatei"; next }
      }
      if (!updated)            { print "offen", k, t, p, "-", "kein Paketupdate seit dem letzten AIDE-Stand"; next }
      if (k == "R") {
        if (p in own)          { print "offen", k, t, p, "-", "fehlt, gehört aber zu einem installierten Paket"; next }
        print "ok", k, t, p, "-", "mit Paketupdate entfernt (zu keinem installierten Paket mehr gehörig)"; next
      }
      if (p ~ /^\/etc\/(passwd|shadow|group|gshadow|sudoers)(-|\+)?$/ || p ~ /^\/etc\/sudoers\.d\//) {
                                 print "offen", k, t, p, ((p in pkg) ? pkg[p] : "-"), "Konten/sudo – immer von Hand prüfen"; next }
      if (p in bad)            { print "offen", k, t, p, ((p in pkg) ? pkg[p] : "-"), "weicht vom Paketinhalt ab (rpm -V)"; next }
      if ((p in pkg) && (t == "d" || (vf[p] % 2 == 1 && ff[p] !~ /g/)))
                               { print "ok", k, t, p, pkg[p], "Paketdatei, rpm -V bestätigt Inhalt und Rechte"; next }
      g = generated(p)
      if (g != "")             { print "ok", k, t, p, "-", "von Paketskript erzeugt: " g; next }
      if (p in pkg)            { print "offen", k, t, p, pkg[p], "Paketdatei, deren Inhalt das Paket nicht festlegt (Konfiguration/%ghost)"; next }
      if (t == "d" && (p in own)) { print "ok?", k, t, p, "-", "Verzeichnis eines installierten Pakets"; next }
      print "offen", k, t, p, "-", "keinem aktualisierten, signierten Paket zuzuordnen"
    }' "$w/files" "$w/failed" "$w/owned" "$w/fresh.names" "$w/self" "$entries" > "$w/decided.tmp"

  # Verzeichnisse: nicht für alle beschreibbar (ohne Sticky-Bit) – sonst offen
  : > "$w/decided"
  local d k t path pk why
  while IFS=$'\t' read -r d k t path pk why; do
    if [[ "$d" == "ok?" ]]; then
      if [[ -d "$path" && -z "$(find "$path" -maxdepth 0 -perm -0002 ! -perm -1000 2>/dev/null)" ]]; then d=ok
      else d=offen; why="Verzeichnis ist für alle beschreibbar"; fi
    fi
    printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$d" "$k" "$t" "$path" "$pk" "$why" >> "$w/decided"
  done < "$w/decided.tmp"
}

write_protocol() { # datei titel work report
  {
    echo "AIDE-Abgleich $(uname -n) – $(date '+%Y-%m-%d %H:%M:%S %Z')"
    echo "Ergebnis: $2"
    echo "AIDE-Stand vorher: $(date -d "@$(db_stand)" '+%Y-%m-%d %H:%M:%S' 2>/dev/null)"
    echo
    echo "== Seitdem installierte/aktualisierte signierte Pakete =="
    cat "$3/fresh" 2>/dev/null
    if [[ -s "$3/unsigned" ]]; then echo; echo "== Ohne Signatur (nicht als Erklärung akzeptiert) =="; cat "$3/unsigned"; fi
    echo
    echo "== Entscheidung je Eintrag (ok/offen, A=neu R=entfernt C=geändert, Typ, Pfad, Paket, Grund) =="
    sort -t$'\t' -k1,1r -k4,4 "$3/decided" 2>/dev/null
    echo
    echo "== Vollständiger AIDE-Bericht =="
    cat "$4"
  } > "$1"
  chmod 0600 "$1"
}

check() {
  local work="$WORK" rpt rc start entries n_all n_ok n_open n_pkg sample proto
  rpt="$work/report"; entries="$work/entries"
  start=$(date +%s)
  if [[ ! -f "$AIDE_DB" ]]; then
    "$AIDE_BIN" --init >/dev/null 2>&1 && accept_db "$start" \
      && { say "AIDE-Datenbank neu angelegt."; write_status sauber 0 0 0 0 "" ""; return 0; }
    say "AIDE-Datenbank konnte nicht angelegt werden."; write_status fehler 0 0 0 0 "" ""; return 3
  fi
  run_aide_update "$rpt"; rc=$?
  if (( rc == 0 )); then
    write_status sauber 0 0 0 0 "" ""
    echo "AIDE: keine Veränderungen."
    return 0
  fi
  if (( rc > 7 )); then
    say "AIDE-Fehler (Exitcode $rc) – siehe: sudo aide --check"
    write_status fehler 0 0 0 0 "AIDE-Exitcode $rc" ""
    return "$rc"
  fi

  parse_report "$rpt" > "$entries"
  classify "$entries" "$(db_stand)" "$work"
  n_all=$(wc -l < "$work/decided"); n_ok=$(grep -c '^ok' "$work/decided"); n_open=$(( n_all - n_ok ))
  n_pkg=$(grep -c . "$work/fresh")
  cleanup_logs
  if (( n_all == 0 )); then  # Bericht nicht lesbar – lieber nichts übernehmen
    proto="$LOG_DIR/$(date +%Y%m%d-%H%M%S)-unlesbar.log"; write_protocol "$proto" "Bericht nicht auswertbar" "$work" "$rpt"
    say "AIDE meldet Veränderungen, der Bericht ließ sich aber nicht auswerten – nichts übernommen. Protokoll: $proto"
    write_status offen 0 0 0 "$n_pkg" "Bericht nicht auswertbar" "$proto"
    return 1
  fi
  if (( n_open == 0 )); then
    proto="$LOG_DIR/$(date +%Y%m%d-%H%M%S)-uebernommen.log"
    write_protocol "$proto" "übernommen – alle $n_all Änderungen erklärbar (signierte Paketupdates: $n_pkg)" "$work" "$rpt"
    if accept_db "$start"; then
      say "AIDE: $n_all Änderung(en) geprüft und übernommen (signierte Paketupdates seit letztem Stand: $n_pkg). Protokoll: $proto"
      write_status uebernommen "$n_all" "$n_ok" 0 "$n_pkg" "" "$proto"
      return 0
    fi
    say "AIDE: neue Datenbank konnte nicht übernommen werden."; write_status fehler "$n_all" 0 0 "$n_pkg" "" "$proto"; return 3
  fi
  sample=$(awk -F'\t' '$1 == "offen" { print $4 }' "$work/decided" | head -5 | paste -sd'|' - | sed 's/|/, /g')
  proto="$LOG_DIR/$(date +%Y%m%d-%H%M%S)-offen.log"
  write_protocol "$proto" "NICHT übernommen – $n_open von $n_all Änderungen nicht durch Paketupdates erklärbar" "$work" "$rpt"
  say "AIDE: $n_open von $n_all Änderung(en) nicht durch Paketupdates erklärbar – nichts übernommen, bitte prüfen: $proto"
  awk -F'\t' '$1 == "offen" { print "  offen: " $4 " – " $6 }' "$work/decided" | head -50
  write_status offen "$n_all" "$n_ok" "$n_open" "$n_pkg" "$sample" "$proto"
  return 1
}

manual_accept() {
  local work="$WORK" rpt rc start n proto ans who="${SUDO_USER:-root}"
  rpt="$work/report"; start=$(date +%s)
  echo "AIDE prüft den aktuellen Stand (dauert einige Minuten) …"
  run_aide_update "$rpt"; rc=$?
  if (( rc == 0 )); then echo "Keine Veränderungen – nichts zu übernehmen."; write_status sauber 0 0 0 0 "" ""; return 0; fi
  (( rc > 7 )) && { echo "AIDE-Fehler (Exitcode $rc)."; return "$rc"; }
  parse_report "$rpt" > "$work/entries"
  classify "$work/entries" "$(db_stand)" "$work"
  n=$(wc -l < "$work/decided")
  echo "Nicht durch Paketupdates erklärbare Änderungen:"
  awk -F'\t' '$1 == "offen" { print "  " $2 " " $4 " – " $6 }' "$work/decided" | head -100
  echo "Insgesamt $n Änderung(en), Details: sudo less $rpt (nur während dieser Abfrage vorhanden)."
  if [[ "${2:-}" != "--ja" ]]; then
    read -r -p "Diesen Stand als neue Referenz übernehmen? Nur nach eigener Kontrolle! [j/N] " ans
    [[ "$ans" =~ ^[jJyY]$ ]] || { echo "Abgebrochen – nichts übernommen."; return 1; }
  fi
  proto="$LOG_DIR/$(date +%Y%m%d-%H%M%S)-manuell.log"
  write_protocol "$proto" "von Hand übernommen durch $who ($n Änderungen)" "$work" "$rpt"
  accept_db "$start" || { echo "Übernahme fehlgeschlagen."; return 3; }
  say "AIDE: $n Änderung(en) von Hand übernommen durch $who. Protokoll: $proto"
  write_status manuell "$n" "$n" 0 0 "" "$proto"
  # Ergebnis der täglichen Prüfung (aide-check.service) auf den neuen Stand bringen
  systemctl start --no-block aide-check.service 2>/dev/null || true
}

exec 9> "$STATE_DIR/lock"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
case "${1:-}" in
  --warten)       wait_quiet; exit 0 ;;
  --status)       cat "$STATUS" 2>/dev/null || echo "Noch kein Lauf."; exit 0 ;;
  --eigene)       flock 9; shift
                  touch "$MANIFEST"; chmod 0600 "$MANIFEST"
                  for f in "$@"; do
                    f=$(readlink -f -- "$f") && [[ -f "$f" ]] || continue
                    awk -v p="$f" 'substr($0, 67) != p' "$MANIFEST" > "$WORK/m"
                    sha256sum -- "$f" >> "$WORK/m" && cat "$WORK/m" > "$MANIFEST"
                  done
                  exit 0 ;;
  --uebernehmen)  flock 9; manual_accept "$@"; rc=$?; rm -f "$AIDE_DB_NEW"; exit $rc ;;
  ""|--pruefen)   flock 9; check; rc=$?; rm -f "$AIDE_DB_NEW"; exit $rc ;;
  *)              sed -n '2,/^# =====/p' "$0" | sed 's/^# \{0,1\}//' | head -40; exit 2 ;;
esac
