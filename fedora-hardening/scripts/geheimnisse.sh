#!/usr/bin/env bash
# =============================================================================
#  Geheimnisse verschlüsselt ablegen (systemd-creds, an das TPM gebunden) – BSI CON.1, SYS.1.1; NIST SC-28, SC-12
#
#  Problem: Kennwörter, Schlüssel und Tokens der Anwendung (secrets/) liegen sonst als Klartext auf der Platte –
#  und damit auch in jeder VM-Sicherung, jedem Snapshot und jeder kopierten Platte.
#  Lösung: Auf der Platte liegen nur noch mit systemd-creds verschlüsselte Dateien (Schlüssel: TPM des Servers
#  plus Host-Schlüssel). Beim Start entschlüsselt ein Dienst sie in den Arbeitsspeicher (/run, tmpfs); der
#  bisherige Ordner wird ein Verweis dorthin. Ändert ein Skript eine Datei (Rotation, Wiederherstellung, neues
#  Token), verschlüsselt ein Pfad-Auslöser sie sofort neu. Anwendung und Skripte merken davon nichts.
#
#  Ohne TPM (bzw. vTPM der VM) bringt das nichts – der Host-Schlüssel läge auf derselben Platte. Das Skript
#  verweigert dann, außer mit --ohne-tpm (nur zum Testen).
#  Notfallkopie: Fällt das TPM weg (VM ohne vTPM wiederhergestellt, Hauptplatine getauscht), lassen sich die
#  Dateien nicht mehr entschlüsseln. Darum entsteht bei jeder Änderung eine mit age verschlüsselte Notfallkopie
#  (öffentlicher Schlüssel, z. B. BACKUP_AGE_RECIPIENT; der private Schlüssel liegt offline).
#
#    sudo geheimnisse einrichten NAME ORDNER KONTO --notfall age1… [--vor UNIT]…   umstellen (einmalig)
#    sudo geheimnisse status [NAME]                                               Zustand
#    sudo geheimnisse nachziehen NAME                                             von Hand neu verschlüsseln
#    sudo geheimnisse entsiegeln NAME                                             (beim Start, Dienst geheimnisse@NAME)
#    sudo geheimnisse zuruecknehmen NAME                                          wieder Klartext-Ordner
#    sudo geheimnisse notfall NAME DATEI.age SCHLUESSEL                           aus der Notfallkopie zurückholen
#
#  Beispiele:  Werkbank  sudo geheimnisse einrichten werkbank /srv/werkbank/app/secrets werkbank --notfall age1…
#              Portal    sudo geheimnisse einrichten srp /srv/srp/app/secrets srp --notfall age1…
#  Rootless-Konten: Die Container starten erst, wenn die Geheimnisse bereitstehen (Drop-in für user@UID.service).
#
#  Identische Kopie: admin-werkbank und servicerequest (fedora-hardening/scripts/); logserver, keycloak, wazuh
#  übernehmen sie mit scripts/sync-from-werkbank.sh.
# =============================================================================
set -euo pipefail
export LC_ALL=C
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

CONF_DIR=/etc/geheimnisse
STORE=/var/lib/geheimnisse
RUN=/run/geheimnisse
SELF_DEST=/usr/local/sbin/geheimnisse

ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*" >&2; }
die()  { printf 'FEHLER: %s\n' "$*" >&2; exit 1; }
need_root() { [[ $EUID -eq 0 ]] || die "Bitte mit sudo ausführen."; }
valid_name() { [[ "$1" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || die "NAME: nur Kleinbuchstaben, Ziffern, Bindestrich (z. B. werkbank)"; }

load() { # NAME → ORDNER KONTO NOTFALL MIT_TPM
  valid_name "$1"
  [[ -r "${CONF_DIR}/$1.conf" ]] || die "Für '$1' ist keine verschlüsselte Ablage eingerichtet (${CONF_DIR}/$1.conf fehlt)."
  ORDNER=""; KONTO=""; NOTFALL=""; MIT_TPM=ja
  # shellcheck disable=SC1090
  . "${CONF_DIR}/$1.conf"
  [[ -n "$ORDNER" && -n "$KONTO" ]] || die "${CONF_DIR}/$1.conf unvollständig"
  NAME="$1"; DATA="${STORE}/${NAME}"; LIVE="${RUN}/${NAME}"
}

key_opt() { if [[ "$MIT_TPM" == ja ]]; then printf '%s' '--with-key=host+tpm2'; else printf '%s' '--with-key=host'; fi; }
cred_name() { printf '%s' "${NAME}-${1//\//_}"; }   # Name ist Teil der Verschlüsselung (Datei nicht austauschbar)

# Alle Dateien und Ordner des Arbeitsordners neu erfassen; geänderte Dateien neu verschlüsseln.
# liste: "f MODUS UID GID SHA256 PFAD" bzw. "d MODUS UID GID - PFAD"
seal_from() { # QUELLORDNER
  local src="$1" rel f mode uid gid sum old changed=0
  install -d -m 0700 "${DATA}/dateien"
  local neu="${DATA}/liste.neu"; : > "$neu"
  declare -A prev=()
  if [[ -r "${DATA}/liste" ]]; then
    while read -r t m u g s p; do [[ "$t" == f ]] && prev["$p"]="$s"; done < "${DATA}/liste"
  fi
  while IFS= read -r -d '' f; do
    rel="${f#"$src"/}"
    [[ "$rel" =~ [[:space:]] ]] && { warn "übersprungen (Leerzeichen im Namen): $rel"; continue; }
    read -r mode uid gid < <(stat -c '%a %u %g' "$f")
    if [[ -d "$f" ]]; then printf 'd %s %s %s - %s\n' "$mode" "$uid" "$gid" "$rel" >> "$neu"; continue; fi
    [[ -f "$f" && ! -L "$f" ]] || continue
    sum="$(sha256sum "$f" | cut -d' ' -f1)"
    old="${prev[$rel]:-}"
    if [[ "$old" != "$sum" || ! -s "${DATA}/dateien/${rel}.cred" ]]; then
      install -d -m 0700 "$(dirname "${DATA}/dateien/${rel}.cred")"
      systemd-creds encrypt "$(key_opt)" --name="$(cred_name "$rel")" "$f" "${DATA}/dateien/${rel}.cred.neu" \
        || die "Verschlüsseln von ${rel} fehlgeschlagen"
      mv -f "${DATA}/dateien/${rel}.cred.neu" "${DATA}/dateien/${rel}.cred"
      changed=$((changed + 1))
    fi
    printf 'f %s %s %s %s %s\n' "$mode" "$uid" "$gid" "$sum" "$rel" >> "$neu"
  done < <(find "$src" -mindepth 1 -print0 | sort -z)
  # gelöschte Dateien auch in der Ablage entfernen
  local c
  while IFS= read -r -d '' c; do
    rel="${c#"${DATA}/dateien/"}"; rel="${rel%.cred}"
    awk -v r="$rel" '$1 == "f" && $6 == r { f = 1 } END { exit !f }' "$neu" || { rm -f "$c"; changed=$((changed + 1)); }
  done < <(find "${DATA}/dateien" -type f -name '*.cred' -print0)
  find "${DATA}/dateien" -mindepth 1 -type d -empty -delete 2>/dev/null || true
  mv -f "$neu" "${DATA}/liste"
  if (( changed > 0 )) || [[ ! -s "${DATA}/notfall.tar.age" ]]; then
    if [[ -n "$NOTFALL" ]]; then
      tar -C "$src" --numeric-owner -cf - . | age -r "$NOTFALL" -o "${DATA}/notfall.tar.age.neu" \
        && mv -f "${DATA}/notfall.tar.age.neu" "${DATA}/notfall.tar.age" \
        || warn "Notfallkopie konnte nicht geschrieben werden (age installiert?)"
    fi
    date -Is > "${DATA}/stand"
  fi
  CHANGED=$changed
}

unseal_to() { # ZIELORDNER (muss leer sein / wird angelegt)
  local dst="$1" t m u g s p
  [[ -r "${DATA}/liste" ]] || die "Keine verschlüsselte Ablage für ${NAME} (${DATA}/liste fehlt)"
  while read -r t m u g s p; do
    [[ -n "$p" ]] || continue
    if [[ "$t" == d ]]; then install -d -m "$m" -o "$u" -g "$g" "${dst}/${p}"; continue; fi
    install -d "$(dirname "${dst}/${p}")"
    systemd-creds decrypt --name="$(cred_name "$p")" "${DATA}/dateien/${p}.cred" "${dst}/${p}" \
      || die "Entschlüsseln von ${p} fehlgeschlagen (TPM verändert? Notfallkopie: sudo geheimnisse notfall ${NAME} …)"
    chown "$u:$g" "${dst}/${p}"; chmod "$m" "${dst}/${p}"
  done < "${DATA}/liste"
}

prepare_live() {
  install -d -m 0755 "$RUN"
  if ! mountpoint -q "$LIVE"; then
    install -d -m 0700 "$LIVE"
    # eigenes tmpfs: nie auf Platte, nicht auslagerbar über /run hinaus, nur für das Konto
    mount -t tmpfs -o "size=16m,mode=0700,uid=$(id -u "$KONTO"),gid=$(id -g "$KONTO"),nosuid,nodev,noexec" "geheimnisse-${NAME}" "$LIVE"
  fi
  fix_live
}
fix_live() { chown "$KONTO:$(id -gn "$KONTO")" "$LIVE"; chmod 0700 "$LIVE"; }

write_units() { # VOR-UNITS…
  install -m 0755 -o root -g root "$(readlink -f "$0")" "$SELF_DEST" 2>/dev/null || true
  restorecon -F "$SELF_DEST" 2>/dev/null || true
  cat > /etc/systemd/system/geheimnisse@.service <<'EOF'
[Unit]
Description=Geheimnisse %i aus der verschlüsselten Ablage bereitstellen (systemd-creds, TPM)
DefaultDependencies=no
After=local-fs.target tpm2.target systemd-tmpfiles-setup.service
Wants=tpm2.target
Before=shutdown.target
Conflicts=shutdown.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/geheimnisse entsiegeln %i
PrivateNetwork=yes

[Install]
WantedBy=multi-user.target
EOF
  cat > /etc/systemd/system/geheimnisse-nachziehen@.service <<'EOF'
[Unit]
Description=Geänderte Geheimnisse %i neu verschlüsseln
After=geheimnisse@%i.service
Requisite=geheimnisse@%i.service

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/geheimnisse nachziehen %i
PrivateNetwork=yes
EOF
  # Pfad-Auslöser: Hauptordner und jeder Unterordner (inotify ist nicht rekursiv); stündlich zusätzlich
  {
    printf '[Unit]\nDescription=Geheimnisse %s: Änderungen sofort verschlüsseln\nAfter=geheimnisse@%s.service\n\n[Path]\n' "$NAME" "$NAME"
    printf 'PathChanged=%s\n' "$LIVE"
    find "$LIVE" -mindepth 1 -type d -printf 'PathChanged=%p\n' 2>/dev/null || true
    printf 'Unit=geheimnisse-nachziehen@%s.service\n\n[Install]\nWantedBy=multi-user.target\n' "$NAME"
  } > "/etc/systemd/system/geheimnisse-nachziehen-${NAME}.path"
  cat > "/etc/systemd/system/geheimnisse-nachziehen-${NAME}.timer" <<EOF
[Unit]
Description=Geheimnisse ${NAME}: stündlicher Abgleich

[Timer]
OnBootSec=10min
OnUnitActiveSec=1h
Unit=geheimnisse-nachziehen@${NAME}.service

[Install]
WantedBy=timers.target
EOF
  local u
  for u in "$@"; do
    install -d -m 0755 "/etc/systemd/system/${u}.d"
    printf '# geheimnisse (fedora-hardening): erst starten, wenn die Geheimnisse bereitstehen\n[Unit]\nWants=geheimnisse@%s.service\nAfter=geheimnisse@%s.service\n' \
      "$NAME" "$NAME" > "/etc/systemd/system/${u}.d/50-geheimnisse-${NAME}.conf"
  done
  restorecon -RF /etc/systemd/system 2>/dev/null || true
  systemctl daemon-reload
}

cmd_einrichten() {
  need_root
  local name="${1:-}" ordner="${2:-}" konto="${3:-}"; shift 3 || die "Aufruf: geheimnisse einrichten NAME ORDNER KONTO --notfall age1… [--vor UNIT]"
  valid_name "$name"
  local notfall="" tpm=ja ohne_notfall=no vor=()
  while (( $# )); do
    case "$1" in
      --notfall) notfall="${2:-}"; shift 2 ;;
      --ohne-tpm) tpm=nein; shift ;;
      --ohne-notfallkopie) ohne_notfall=yes; shift ;;
      --vor) vor+=("${2:?Unit fehlt}"); shift 2 ;;
      *) die "Unbekannte Option: $1" ;;
    esac
  done
  [[ "$ordner" == /* && -d "$ordner" ]] || die "ORDNER muss ein vorhandener absoluter Pfad sein: $ordner"
  if [[ -L "$ordner" ]]; then
    [[ "$(readlink "$ordner")" == "${RUN}/${name}" ]] && { ok "${ordner} ist bereits verschlüsselt abgelegt"; return 0; }
    die "${ordner} ist ein Verweis auf $(readlink "$ordner") – bitte prüfen"
  fi
  id "$konto" &>/dev/null || die "Konto $konto gibt es nicht"
  command -v systemd-creds >/dev/null || die "systemd-creds fehlt (systemd ab 250)"
  if [[ "$tpm" == ja ]] && ! systemd-creds has-tpm2 >/dev/null 2>&1; then
    die "Kein nutzbares TPM 2.0 gefunden. Ohne TPM läge der Schlüssel auf derselben Platte – die Verschlüsselung brächte dann nichts.
       VMware: der VM ein vTPM hinzufügen (setzt VM-Verschlüsselung bzw. einen Key Provider voraus), dann erneut.
       Nur zum Testen: --ohne-tpm"
  fi
  if [[ -z "$notfall" && "$ohne_notfall" != yes ]]; then
    die "Notfallkopie fehlt: --notfall age1… (öffentlicher age-Schlüssel, privater Teil offline). Ohne TPM-Zugriff wären die Geheimnisse sonst verloren.
       Bewusst ohne: --ohne-notfallkopie"
  fi
  if [[ -n "$notfall" ]]; then
    [[ "$notfall" =~ ^age1[0-9a-z]{58}$ ]] || die "--notfall muss ein age-Empfänger (age1…) sein"
    command -v age >/dev/null || dnf -y -q install age >/dev/null 2>&1 || die "age fehlt (dnf install age, EPEL)"
  fi
  install -d -m 0755 "$CONF_DIR"
  printf 'ORDNER=%q\nKONTO=%q\nNOTFALL=%q\nMIT_TPM=%s\n' "$ordner" "$konto" "$notfall" "$tpm" > "${CONF_DIR}/${name}.conf"
  load "$name"
  install -d -m 0700 "$DATA"
  # 1. verschlüsseln, 2. Probe-Entschlüsselung vergleichen, 3. erst dann Klartext ersetzen
  seal_from "$ordner"
  local probe; probe="$(mktemp -d)"
  unseal_to "$probe"
  if ! diff -r "$ordner" "$probe" >/dev/null; then rm -rf "$probe"; die "Probe-Entschlüsselung weicht ab – nichts umgestellt"; fi
  rm -rf "$probe"
  ok "$(grep -c '^f ' "${DATA}/liste") Dateien verschlüsselt ($([[ $tpm == ja ]] && echo 'TPM + Host-Schlüssel' || echo 'NUR Host-Schlüssel – Test'))"
  prepare_live
  cp -a "${ordner}/." "${LIVE}/"; fix_live
  # Klartext überschreiben und entfernen (auf SSD/Copy-on-Write nicht garantiert – darum auch VM-Snapshots prüfen)
  find "$ordner" -type f -exec shred -u -z {} + 2>/dev/null || true
  rm -rf "$ordner"
  ln -s "$LIVE" "$ordner"
  ok "${ordner} → ${LIVE} (Arbeitsspeicher)"
  local uid; uid="$(id -u "$KONTO")"
  # rootless Podman (Konto mit linger): Container starten als Benutzerdienste – erst nach den Geheimnissen
  [[ -e "/var/lib/systemd/linger/${KONTO}" ]] && vor+=("user@${uid}.service")
  write_units "${vor[@]}"
  systemctl enable "geheimnisse@${NAME}.service" "geheimnisse-nachziehen-${NAME}.path" "geheimnisse-nachziehen-${NAME}.timer" >/dev/null 2>&1
  systemctl start "geheimnisse@${NAME}.service" "geheimnisse-nachziehen-${NAME}.path" "geheimnisse-nachziehen-${NAME}.timer"
  [[ -x /usr/local/sbin/aide-abgleich ]] && /usr/local/sbin/aide-abgleich --eigene "${CONF_DIR}/${NAME}.conf" "$SELF_DEST" 2>/dev/null || true
  ok "Verschlüsselte Ablage aktiv. Notfallkopie: ${DATA}/notfall.tar.age$([[ -z $NOTFALL ]] && echo ' (keine – bewusst ohne)')"
}

cmd_entsiegeln() {
  need_root; load "$1"
  prepare_live
  # schon bereit (z. B. zweiter Aufruf)? Dann nur nachziehen, was fehlt
  local tmp; tmp="$(mktemp -d -p "$LIVE" .entsiegeln.XXXXXX)"
  unseal_to "$tmp"
  cp -a "${tmp}/." "${LIVE}/"; rm -rf "$tmp"; fix_live
  restorecon -RF "$LIVE" 2>/dev/null || true
  [[ -L "$ORDNER" ]] || warn "${ORDNER} ist kein Verweis auf ${LIVE} – Anwendung liest noch den alten Ordner"
  echo "Geheimnisse ${NAME}: $(grep -c '^f ' "${DATA}/liste") Dateien bereitgestellt in ${LIVE}"
}

cmd_nachziehen() {
  need_root; load "$1"
  mountpoint -q "$LIVE" || die "${LIVE} ist nicht bereit (geheimnisse@${NAME} gelaufen?)"
  CHANGED=0
  seal_from "$LIVE"
  (( CHANGED > 0 )) && echo "Geheimnisse ${NAME}: ${CHANGED} Änderung(en) verschlüsselt" || true
  # neue Unterordner auch beobachten
  local want; want="$(find "$LIVE" -mindepth 1 -type d -printf 'PathChanged=%p\n' | sort)"
  if [[ "$want" != "$(grep '^PathChanged=' "/etc/systemd/system/geheimnisse-nachziehen-${NAME}.path" | grep -vx "PathChanged=${LIVE}" | sort)" ]]; then
    write_units; systemctl restart "geheimnisse-nachziehen-${NAME}.path" || true
  fi
}

cmd_status() {
  local n f
  if [[ -n "${1:-}" ]]; then set -- "${CONF_DIR}/$1.conf"; else set -- "${CONF_DIR}"/*.conf; fi
  for f in "$@"; do
    [[ -r "$f" ]] || { echo "Keine verschlüsselte Ablage eingerichtet."; return 0; }
    n="$(basename "$f" .conf)"; ( load "$n"
      echo "${NAME}: ${ORDNER} → ${LIVE}"
      echo "  Schlüssel:     $([[ $MIT_TPM == ja ]] && echo 'TPM 2.0 + Host-Schlüssel' || echo 'nur Host-Schlüssel (Test)')"
      echo "  Dateien:       $(grep -c '^f ' "${DATA}/liste" 2>/dev/null || echo 0), letzte Änderung $(cat "${DATA}/stand" 2>/dev/null || echo –)"
      echo "  Bereit:        $(mountpoint -q "$LIVE" && echo ja || echo NEIN), Verweis $([[ -L "$ORDNER" ]] && echo ok || echo FEHLT)"
      echo "  Notfallkopie:  $([[ -s "${DATA}/notfall.tar.age" ]] && echo "${DATA}/notfall.tar.age" || echo keine)"
      echo "  Auslöser:      $(systemctl is-active "geheimnisse-nachziehen-${NAME}.path" 2>/dev/null || true)" )
  done
}

cmd_zuruecknehmen() {
  need_root; load "$1"
  mountpoint -q "$LIVE" || cmd_entsiegeln "$NAME" >/dev/null
  [[ -L "$ORDNER" ]] || die "${ORDNER} ist kein Verweis – nichts zu tun"
  rm -f "$ORDNER"; install -d -m 0700 "$ORDNER"; cp -a "${LIVE}/." "${ORDNER}/"
  chown "$KONTO:$(id -gn "$KONTO")" "$ORDNER"
  systemctl disable --now "geheimnisse-nachziehen-${NAME}.path" "geheimnisse-nachziehen-${NAME}.timer" "geheimnisse@${NAME}.service" >/dev/null 2>&1 || true
  rm -f "/etc/systemd/system/geheimnisse-nachziehen-${NAME}."{path,timer} /etc/systemd/system/*.d/50-geheimnisse-"${NAME}".conf
  systemctl daemon-reload
  umount "$LIVE" 2>/dev/null || true
  rm -rf "$DATA" "${CONF_DIR}/${NAME}.conf"
  warn "${ORDNER} liegt wieder als Klartext auf der Platte."
}

cmd_notfall() {
  need_root; load "$1"
  local file="${2:?Notfallkopie (.age) angeben}" key="${3:?privaten age-Schlüssel angeben}"
  prepare_live
  age -d -i "$key" "$file" | tar -C "$LIVE" --same-owner -xf - || die "Notfallkopie nicht lesbar"
  fix_live
  ok "Geheimnisse ${NAME} aus der Notfallkopie in ${LIVE} zurückgeholt"
  [[ -L "$ORDNER" ]] || { rm -rf "$ORDNER"; ln -s "$LIVE" "$ORDNER"; }
  # mit dem aktuellen TPM neu verschlüsseln
  rm -f "${DATA}/liste"; rm -rf "${DATA}/dateien"
  CHANGED=0; seal_from "$LIVE"
  ok "Mit dem TPM dieses Servers neu verschlüsselt (${CHANGED} Dateien)"
}

case "${1:-status}" in
  einrichten) shift; cmd_einrichten "$@" ;;
  entsiegeln) cmd_entsiegeln "${2:?NAME}" ;;
  nachziehen) cmd_nachziehen "${2:?NAME}" ;;
  status) cmd_status "${2:-}" ;;
  zuruecknehmen) cmd_zuruecknehmen "${2:?NAME}" ;;
  notfall) shift; cmd_notfall "$@" ;;
  -h|--help|hilfe) sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "Unbekannter Befehl: $1 (einrichten, status, nachziehen, entsiegeln, zuruecknehmen, notfall)" ;;
esac
