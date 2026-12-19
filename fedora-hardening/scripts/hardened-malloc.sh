#!/usr/bin/env bash
# =============================================================================
#  hardened_malloc (GrapheneOS) für Netz- und Systemdienste (SYS.1.3, NIST SI-16 Memory Protection)
#
#  Ersetzt in den unten genannten Diensten den Speicher-Allokator von glibc. Heap-Fehler wie
#  Use-after-free, Double-free und Pufferüberläufe auf dem Heap führen dann zum sofortigen Abbruch
#  des Dienstes statt zu ausnutzbarem Code (Schutzseiten, Quarantäne, Kanarienwerte, getrennte Bereiche).
#
#  Eingebunden je Dienst per systemd-Drop-in (Environment=LD_PRELOAD=…), nicht global über
#  /etc/ld.so.preload: dnf, systemd, PAM/Anmeldung und alle übrigen Programme bleiben unberührt.
#  Container bringen hardened_malloc im Image mit (Bau-Stufe in den Dockerfiles).
#
#  Aufruf (root):
#     hardened-malloc.sh                 bauen (falls nötig) und alle vorhandenen Dienste einbinden
#     hardened-malloc.sh --status        zeigen, welche Dienste es nutzen
#     hardened-malloc.sh --entfernen     Drop-ins und Bibliothek entfernen, Dienste neu starten
#
#  Optionen (Umgebungsvariablen):
#     HARDENED_MALLOC_DIENSTE   zusätzliche systemd-Dienste (Leerzeichen-getrennt)
#     HARDENED_MALLOC_OHNE      Dienste, die ausgenommen bleiben (Leerzeichen-getrennt)
#  Läuft auch auf Servern ohne diese Härtung (Fedora/RHEL, Ubuntu/Debian): die Werkbank liefert das Skript
#  unter /agent/hardened-malloc.sh aus (SSH-Schnellbefehl „hardened_malloc einrichten“).
#
#     HARDENED_MALLOC_QUELLE    Pfad zur Quelle (Standard: ../files/hardened_malloc; fehlt sie,
#                               wird der feste Stand von GitHub geholt und der Commit geprüft)
#
#  Nicht kritisch: Schlägt der Bau fehl oder startet ein Dienst damit nicht, wird gewarnt, der Dienst
#  ohne hardened_malloc wieder gestartet und weitergemacht (Exit-Code 0).
# =============================================================================
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="${HARDENED_MALLOC_QUELLE:-${HERE}/../files/hardened_malloc}"
GIT_URL="https://github.com/GrapheneOS/hardened_malloc.git"
GIT_TAG="2026121600"
GIT_COMMIT="d84693b1e0cf48f1308d672da9824205a967d97b"
LIB_DIR=/usr/local/lib64
LIB="${LIB_DIR}/libhardened_malloc.so"
STATE=/etc/hardened-malloc
DROPIN=90-hardened-malloc.conf
SYSCTL=/etc/sysctl.d/91-hardened-malloc.conf
# Dienste, die – falls vorhanden – eingebunden werden. Alle getestet (glibc, Fedora/RHEL):
#   sshd, rsyslog (Log-Server: TLS-Empfang), chronyd, nginx, keepalived (Keycloak-Knoten),
#   patroni, patroni-werkbank (startet PostgreSQL als Kindprozess – erbt die Einstellung), postgresql,
#   wazuh-manager, wazuh-indexer (Java), wazuh-dashboard (Node), wazuh-agent
# Bewusst NICHT: auditd (Abbruch → Kernel-Fehlermodus), systemd-journald, NetworkManager, firewalld,
#   dbus (Absturz trennt Netz bzw. Protokollierung), Go-Programme (docker, etcd, OpenBao: kein malloc).
DEFAULT_DIENSTE="sshd rsyslog chronyd nginx keepalived patroni patroni-werkbank postgresql wazuh-manager wazuh-indexer wazuh-dashboard wazuh-agent"
# Zusätzliche Dienste und Ausnahmen werden gespeichert, damit spätere Läufe (Update) sie beibehalten
[[ -n "${HARDENED_MALLOC_DIENSTE+x}" ]] || HARDENED_MALLOC_DIENSTE="$(cat "$STATE/dienste-zusatz" 2>/dev/null)"
[[ -n "${HARDENED_MALLOC_OHNE+x}" ]] || HARDENED_MALLOC_OHNE="$(cat "$STATE/dienste-ohne" 2>/dev/null)"
DIENSTE="${DEFAULT_DIENSTE} ${HARDENED_MALLOC_DIENSTE}"
OHNE=" ${HARDENED_MALLOC_OHNE} "

ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*"; }
[[ $EUID -eq 0 ]] || { echo "Bitte als root ausführen"; exit 1; }

uses_hm() { # pid → nutzt der Prozess hardened_malloc?
  [[ -n "$1" && "$1" != 0 && -r "/proc/$1/maps" ]] && grep -q 'libhardened_malloc' "/proc/$1/maps"
}
unit_exists() { systemctl cat "$1.service" &>/dev/null; }
# Hauptprozess des Dienstes; bei forkenden Diensten ohne MainPID (z. B. wazuh-manager) der erste Prozess der cgroup
main_pid() {
  local p cg
  p=$(systemctl show -p MainPID --value "$1.service" 2>/dev/null)
  if [[ -z "$p" || "$p" == 0 ]]; then
    cg=$(systemctl show -p ControlGroup --value "$1.service" 2>/dev/null)
    [[ -n "$cg" && -r "/sys/fs/cgroup${cg}/cgroup.procs" ]] && p=$(head -1 "/sys/fs/cgroup${cg}/cgroup.procs")
  fi
  echo "${p:-0}"
}

status() {
  local u pid
  if [[ -f "$LIB" ]]; then ok "Bibliothek $LIB ($(cat "$STATE/version" 2>/dev/null || echo 'Version unbekannt'))"
  else warn "Bibliothek fehlt ($LIB)"; fi
  for u in $DIENSTE; do
    unit_exists "$u" || continue
    pid=$(main_pid "$u")
    if ! systemctl is-active -q "$u.service"; then echo "   – $u: nicht aktiv"
    elif uses_hm "$pid"; then ok "$u nutzt hardened_malloc"
    elif [[ -f "/etc/systemd/system/$u.service.d/$DROPIN" ]]; then warn "$u: eingerichtet, aber noch nicht neu gestartet"
    else warn "$u: ohne hardened_malloc"; fi
  done
}

remove_all() {
  local u
  for u in $DIENSTE; do
    [[ -f "/etc/systemd/system/$u.service.d/$DROPIN" ]] || continue
    rm -f "/etc/systemd/system/$u.service.d/$DROPIN"
    systemctl daemon-reload
    systemctl is-active -q "$u.service" && systemctl restart "$u.service"
    ok "$u ohne hardened_malloc neu gestartet"
  done
  rm -f "$LIB" "$SYSCTL"; touch "$STATE/aus" 2>/dev/null || true
  ok "hardened_malloc entfernt (verify.sh weist es als bewusst nicht umgesetzt aus)"
}

case "${1:-}" in
  --status) status; exit 0 ;;
  --entfernen) install -d -m 0755 "$STATE"; remove_all; exit 0 ;;
  ""|--installieren) ;;
  *) echo "Aufruf: $0 [--installieren|--status|--entfernen]"; exit 1 ;;
esac

install -d -m 0755 "$STATE"
rm -f "$STATE/aus"
printf '%s\n' "$HARDENED_MALLOC_DIENSTE" > "$STATE/dienste-zusatz"; printf '%s\n' "$HARDENED_MALLOC_OHNE" > "$STATE/dienste-ohne"

# --- 1. Bibliothek bauen (nur bei neuer Version) ------------------------------
WANT="${GIT_TAG}-${GIT_COMMIT:0:7}"
[[ -f "$SRC/VERSION" ]] && WANT="$(tr -d '[:space:]' < "$SRC/VERSION")"
if [[ -f "$LIB" && "$(cat "$STATE/version" 2>/dev/null)" == "$WANT" ]]; then
  ok "hardened_malloc $WANT bereits gebaut"
else
  # /var/tmp: dort darf root auch bei scharfer Anwendungskontrolle (fapolicyd) bauen und die Bibliothek testen
  BUILD="$(mktemp -d -p /var/tmp hardened-malloc.XXXXXX)"; trap 'rm -rf "$BUILD"' EXIT
  if [[ -f "$SRC/h_malloc.c" ]]; then
    cp -a "$SRC/." "$BUILD/"
  else
    # Ohne mitgelieferte Quelle (z. B. Aufruf über die Werkbank auf fremden Servern): festen Stand holen
    command -v git >/dev/null || dnf -y -q install git >/dev/null 2>&1 || apt-get -y -qq install git >/dev/null 2>&1 || true
    if ! git clone -q --depth 1 --branch "$GIT_TAG" "$GIT_URL" "$BUILD/src" 2>/dev/null \
       || [[ "$(git -C "$BUILD/src" rev-parse HEAD)" != "$GIT_COMMIT" ]]; then
      warn "Quelle von GitHub nicht ladbar oder Commit stimmt nicht (erwartet ${GIT_COMMIT:0:12}) – hardened_malloc übersprungen"; exit 0
    fi
    BUILD="$BUILD/src"
  fi
  # Compiler nur für den Bau – danach werden die dafür installierten Pakete wieder entfernt (CM-7)
  NEW_PKGS=()
  if command -v dnf >/dev/null; then
    for p in gcc gcc-c++ make; do rpm -q "$p" &>/dev/null || NEW_PKGS+=("$p"); done
    pkg_add() { dnf -y -q install "$@" >/dev/null 2>&1; }; pkg_del() { dnf -y -q remove "$@" >/dev/null 2>&1; }
  else
    for p in gcc g++ make libc6-dev; do dpkg -s "$p" &>/dev/null || NEW_PKGS+=("$p"); done
    pkg_add() { DEBIAN_FRONTEND=noninteractive apt-get -y -qq install --no-install-recommends "$@" >/dev/null 2>&1; }
    pkg_del() { DEBIAN_FRONTEND=noninteractive apt-get -y -qq purge --auto-remove "$@" >/dev/null 2>&1; }
  fi
  if (( ${#NEW_PKGS[@]} )); then
    pkg_add "${NEW_PKGS[@]}" || { warn "Compiler nicht installierbar (${NEW_PKGS[*]}) – hardened_malloc übersprungen"; exit 0; }
  fi
  # Der Stand braucht C23 (gcc >= 14: Fedora 41+, RHEL 10, Debian 13, Ubuntu 25.04+)
  if make -C "$BUILD" -s -j"$(nproc)" CONFIG_NATIVE=false VARIANT=default >"$STATE/bau.log" 2>&1 \
     && [[ -f "$BUILD/out/libhardened_malloc.so" ]] \
     && LD_PRELOAD="$BUILD/out/libhardened_malloc.so" grep -q libhardened_malloc /proc/self/maps; then
    install -D -m 0755 -o root -g root "$BUILD/out/libhardened_malloc.so" "$LIB"
    restorecon -F "$LIB" 2>/dev/null || true
    [[ -x /usr/local/sbin/aide-abgleich ]] && /usr/local/sbin/aide-abgleich --eigene "$LIB" 2>/dev/null || true
    # Anwendungskontrolle (fapolicyd): neue Bibliothek in die Vertrauensliste, sonst wird sie im scharfen Modus nicht geladen
    [[ -x /usr/local/sbin/anwendungskontrolle ]] && /usr/local/sbin/anwendungskontrolle vertrauen >/dev/null 2>&1 || true
    echo "$WANT" > "$STATE/version"
    ok "hardened_malloc $WANT gebaut: $LIB"
  else
    warn "Bau fehlgeschlagen (Protokoll: $STATE/bau.log; braucht gcc >= 14) – hardened_malloc übersprungen"
  fi
  if (( ${#NEW_PKGS[@]} )); then
    pkg_del "${NEW_PKGS[@]}" && ok "Bau-Werkzeuge wieder entfernt (${NEW_PKGS[*]})" \
      || warn "Bau-Werkzeuge konnten nicht entfernt werden: ${NEW_PKGS[*]}"
  fi
  [[ -f "$LIB" ]] || exit 0
fi

# --- 2. Kernel: viele Speicherbereiche (Schutzseiten) -------------------------
printf '# hardened_malloc: Schutzseiten und Quarantäne brauchen viele Speicherbereiche je Prozess\nvm.max_map_count = 1048576\n' > "$SYSCTL"
chmod 0644 "$SYSCTL"; restorecon -F "$SYSCTL" 2>/dev/null || true
sysctl -q -p "$SYSCTL" >/dev/null 2>&1 && ok "vm.max_map_count = 1048576" || warn "vm.max_map_count nicht setzbar"

# --- 3. Dienste einbinden (Drop-in, Neustart, Prüfung, sonst zurück) ----------
: > "$STATE/ausgenommen"   # "dienst grund" – verify.sh weist diese als bewusst ausgenommen aus
rollback() { # unit grund
  echo "$1 $2" >> "$STATE/ausgenommen"
  rm -f "/etc/systemd/system/$1.service.d/$DROPIN"; systemctl daemon-reload
  systemctl restart "$1.service" 2>/dev/null || true
  warn "$1: $2 – läuft ohne hardened_malloc weiter (ausnehmen: HARDENED_MALLOC_OHNE=\"$1\")"
}
n_ok=0
for u in $DIENSTE; do
  if [[ "$OHNE" == *" $u "* ]]; then
    echo "$u ausgenommen (HARDENED_MALLOC_OHNE)" >> "$STATE/ausgenommen"
    [[ -f "/etc/systemd/system/$u.service.d/$DROPIN" ]] && { rm -f "/etc/systemd/system/$u.service.d/$DROPIN"; systemctl daemon-reload; systemctl try-restart "$u.service"; }
    continue
  fi
  unit_exists "$u" || continue
  d="/etc/systemd/system/$u.service.d"; f="$d/$DROPIN"
  new='[Service]
# hardened_malloc (fedora-hardening/scripts/hardened-malloc.sh) – Heap-Härtung
Environment=LD_PRELOAD='"$LIB"
  changed=no
  if [[ "$(cat "$f" 2>/dev/null)" != "$new" ]]; then
    install -d -m 0755 "$d"; printf '%s\n' "$new" > "$f"; chmod 0644 "$f"; restorecon -F "$f" 2>/dev/null || true
    systemctl daemon-reload; changed=yes
  fi
  if ! systemctl is-active -q "$u.service"; then ok "$u: eingerichtet (wirkt beim nächsten Start)"; continue; fi
  if uses_hm "$(main_pid "$u")"; then ok "$u nutzt hardened_malloc"; n_ok=$((n_ok+1)); continue; fi
  # sshd: Konfiguration vorher mit hardened_malloc prüfen – bestehende Sitzungen bleiben beim Neustart erhalten
  if [[ "$u" == sshd ]] && ! LD_PRELOAD="$LIB" /usr/sbin/sshd -t >/dev/null 2>&1; then rollback sshd "sshd -t schlug fehl"; continue; fi
  systemctl restart "$u.service" 2>/dev/null
  for _ in 1 2 3 4 5 6 7 8 9 10; do systemctl is-active -q "$u.service" && uses_hm "$(main_pid "$u")" && break; sleep 1; done
  if systemctl is-active -q "$u.service" && uses_hm "$(main_pid "$u")"; then
    ok "$u nutzt hardened_malloc$([[ $changed == yes ]] && echo ' (neu gestartet)')"; n_ok=$((n_ok+1))
  else
    rollback "$u" "startet mit hardened_malloc nicht"
  fi
done
ok "hardened_malloc aktiv in ${n_ok} Dienst(en)"
exit 0
