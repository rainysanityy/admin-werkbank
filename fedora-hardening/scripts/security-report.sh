#!/usr/bin/env bash
# =============================================================================
#  Server-Prüfung für Einstellungen → Härtung der Werkbank (läuft als root per systemd-Timer, nur lesend).
#  Führt verify.sh aus, ergänzt Betriebsprüfungen und schreibt /var/lib/werkbank-security/report.json.
#  Das Backend bindet den Ordner nur lesend ein – der Container erhält dadurch keinen Zugriff auf den Host.
#  Läuft aus /usr/local/libexec/werkbank (root-eigen): Das Dienstkonto werkbank kann das als root ausgeführte
#  Skript und den Berichtsordner nicht verändern.
# =============================================================================
set -uo pipefail
OUT_DIR="${OUT_DIR:-/var/lib/werkbank-security}"
HERE="$(cd "$(dirname "$0")" && pwd)"
umask 022
install -d -m 0755 "$OUT_DIR"
tmp="$(mktemp)"; trap 'rm -f "$tmp" "$tmp.json"' EXIT

VERIFY_JSON="$tmp" "$HERE/verify.sh" >/dev/null 2>&1 || true

# --- Zusätzliche Betriebsprüfungen --------------------------------------------
jesc() { local v="${1//\\/\\\\}"; v="${v//\"/\\\"}"; v="${v//[$'\t\r\n']/ }"; printf '%s' "$v" | tr -d '\000-\037'; }
add() { printf '{"section":"%s","title":"%s","status":"%s","detail":"%s"}\n' "$1" "$(jesc "$2")" "$3" "$(jesc "${4:-}")" >> "$tmp"; }

# Neustart nach Kernel-/Bibliotheks-Update nötig?
if command -v needs-restarting >/dev/null 2>&1; then
  if needs-restarting -r >/dev/null 2>&1; then add "Updates & Integrität" "Neustart nach Updates" pass "nicht erforderlich"
  else add "Updates & Integrität" "Neustart nach Updates" warn "erforderlich – Server zu einem passenden Zeitpunkt neu starten"; fi
fi
# Ausstehende Sicherheitsupdates: dnf check-upgrade --security (Exit 100 = Updates vorhanden, 0 = keine).
# Gezählt werden nur Paketzeilen (name.arch version repo) – keine Kopf- oder Hinweiszeilen.
if command -v dnf >/dev/null 2>&1; then
  out=$(dnf -q check-upgrade --security 2>/dev/null); rc=$?
  if [[ $rc -eq 0 ]]; then
    add "Updates & Integrität" "Sicherheitsupdates" pass "alle installiert"
  elif [[ $rc -eq 100 ]]; then
    pk=$(awk 'NF>=3 && $1 ~ /\.[a-z0-9_]+$/ {print $1}' <<<"$out" | sort -u)
    n=$(grep -c . <<<"$pk")
    names=$(head -5 <<<"$pk" | sed 's/\.[^.]*$//' | paste -sd, - | sed 's/,/, /g')
    add "Updates & Integrität" "Sicherheitsupdates" warn "${n} Paket(e) mit Sicherheitsupdate offen (${names}$( (( n > 5 )) && echo ', …')) – installieren mit: sudo dnf upgrade --security"
  else
    add "Updates & Integrität" "Sicherheitsupdates" info "nicht prüfbar (Paketquellen nicht erreichbar)"
  fi
fi
# Plattenplatz
for m in / /srv /home /var /var/log /var/log/audit /var/log/remote; do
  mountpoint -q "$m" 2>/dev/null || [[ "$m" == / ]] || continue
  use=$(df -P "$m" | awk 'NR==2{gsub("%","",$5); print $5}')
  st=pass; (( use >= 80 )) && st=warn; (( use >= 90 )) && st=fail
  add "Betrieb" "Plattenplatz $m" "$st" "${use} % belegt (Hinweis ab 80 %, Abweichung ab 90 %)"
done
# Uhrzeit synchron (für TOTP und Protokolle)
off=$(chronyc tracking 2>/dev/null | awk -F': ' '/System time/{print $2}' | awk '{print $1}')
if [[ -n "$off" ]]; then
  st=$(awk -v o="$off" 'BEGIN{print (o<1 && o>-1) ? "pass" : "fail"}')
  add "Betrieb" "Uhrzeit (NTP)" "$st" "Abweichung ${off} s (Soll: unter 1 s)"
fi
# Fehlgeschlagene SSH-Anmeldungen der letzten 24 h
if command -v journalctl >/dev/null 2>&1; then
  ssh_fail=$(journalctl -u sshd --since "-24h" -q 2>/dev/null | grep -cE "Failed|Invalid user" || true)
  st=pass; (( ssh_fail > 50 )) && st=warn
  add "SSH" "Fehlgeschlagene SSH-Anmeldungen (24 h)" "$st" "${ssh_fail} Fehlversuch(e)"
fi
# Letzter AIDE-Lauf ohne Abweichung. aide-abgleich übernimmt Änderungen aus signierten Paketupdates selbst
# und schreibt sein Ergebnis nach /var/lib/aide-abgleich/status (zeilenweise gelesen, nie als Shell eingelesen).
AIDE_STATUS=/var/lib/aide-abgleich/status
aide_st() { sed -n "s/^$1=//p" "$AIDE_STATUS" 2>/dev/null | head -1; }
if [[ -f "$AIDE_STATUS" ]] && systemctl list-unit-files aide-check.service >/dev/null 2>&1; then
  a_erg=$(aide_st ERGEBNIS); a_n=$(aide_st GEAENDERT); a_off=$(aide_st OFFEN); a_pk=$(aide_st PAKETE)
  a_bsp=$(aide_st OFFEN_BEISPIELE); a_prot=$(aide_st PROTOKOLL); a_zeit=$(aide_st ZEIT)
  a_wann=$(date -d "@${a_zeit:-0}" '+%d.%m.%Y %H:%M' 2>/dev/null)
  case "$a_erg" in
    sauber)      add "Updates & Integrität" "Letzte AIDE-Integritätsprüfung" pass "keine Veränderungen gefunden (${a_wann})" ;;
    uebernommen) add "Updates & Integrität" "Letzte AIDE-Integritätsprüfung" pass "${a_n} Änderung(en) nach Paketupdates geprüft (rpm -V, ${a_pk} signierte Pakete) und am ${a_wann} übernommen – Protokoll: sudo less ${a_prot}" ;;
    manuell)     add "Updates & Integrität" "Letzte AIDE-Integritätsprüfung" pass "Stand am ${a_wann} von Hand übernommen – Protokoll: sudo less ${a_prot}" ;;
    offen)       add "Updates & Integrität" "Letzte AIDE-Integritätsprüfung" warn "${a_off} von ${a_n} Änderung(en) nicht durch Paketupdates erklärbar (${a_bsp}) – prüfen: sudo less ${a_prot}; nach Kontrolle übernehmen: sudo aide-abgleich --uebernehmen" ;;
    *)           add "Updates & Integrität" "Letzte AIDE-Integritätsprüfung" warn "AIDE-Prüfung fehlgeschlagen (${a_wann}) – sudo journalctl -u aide-check" ;;
  esac
elif systemctl list-unit-files aide-check.service >/dev/null 2>&1; then
  res=$(systemctl show aide-check.service -p Result --value 2>/dev/null)
  case "$res" in
    success) add "Updates & Integrität" "Letzte AIDE-Integritätsprüfung" pass "keine Veränderungen gefunden" ;;
    exit-code)
      if [[ -x /usr/local/sbin/aide-abgleich ]]; then
        add "Updates & Integrität" "Letzte AIDE-Integritätsprüfung" warn "Letzter Lauf (vor dem Abgleich) fand Änderungen – einmalig ansehen und übernehmen: sudo aide-abgleich --uebernehmen (danach gleicht sich AIDE nach Updates selbst ab)"
      else
        add "Updates & Integrität" "Letzte AIDE-Integritätsprüfung" warn "Dateien wurden verändert – prüfen mit: sudo journalctl -u aide-check (nach Updates normal; Abgleich nach Paketupdates einrichten: sudo fedora-hardening/scripts/install-aide-abgleich.sh)"
      fi ;;
    *) add "Updates & Integrität" "Letzte AIDE-Integritätsprüfung" info "noch nicht gelaufen" ;;
  esac
fi

# Laufende Container prüfen (rootless Podman des Dienstkontos): kein privileged, read-only, cap_drop ALL,
# no-new-privileges, kein Root-Nutzer im Container
WB_USER="${WB_USER:-werkbank}"
if id "$WB_USER" >/dev/null 2>&1 && command -v jq >/dev/null 2>&1; then
  WB_UID=$(id -u "$WB_USER")
  dk() { runuser -u "$WB_USER" -- env XDG_RUNTIME_DIR="/run/user/$WB_UID" podman "$@"; }
  ids=$(dk ps -q 2>/dev/null)
  if [[ -n "$ids" ]]; then
    # shellcheck disable=SC2086
    dk inspect $ids 2>/dev/null | jq -r '.[] | [ (.Name|ltrimstr("/")), (.HostConfig.Privileged|tostring), ((.HostConfig.ReadonlyRootfs // .Config.ReadOnly // false)|tostring),
        (((.HostConfig.CapDrop // []) | map(ascii_upcase)) as $d | (($d | index("ALL") != null) or ((["CAP_CHOWN","CAP_DAC_OVERRIDE","CAP_FOWNER","CAP_KILL","CAP_NET_BIND_SERVICE","CAP_SETGID","CAP_SETUID"] - $d) | length == 0)) and ((.HostConfig.CapAdd // []) | length == 0) | tostring),
        (((.HostConfig.SecurityOpt // []) | map(select(startswith("no-new-privileges"))) | length > 0) or (.Config.NoNewPrivileges // false) | tostring),
        (.Config.User // "") ] | @tsv' |
    while IFS=$'\t' read -r name priv ro capall nnp user; do
      probs=()
      [[ $priv == true ]] && probs+=("privileged")
      [[ $ro != true ]] && probs+=("Dateisystem beschreibbar")
      [[ $capall != true ]] && probs+=("Capabilities nicht entzogen")
      [[ $nnp != true ]] && probs+=("ohne no-new-privileges")
      [[ -z "$user" || "$user" == root || "$user" == 0 || "$user" == 0:* ]] && probs+=("Prozess als root im Container (durch rootless Podman auf dem Host unprivilegiert)")
      if (( ${#probs[@]} == 0 )); then add "Container" "Container $name" pass "read-only, cap_drop ALL, no-new-privileges, Nutzer $user"
      elif [[ ${#probs[@]} -eq 1 && "${probs[0]}" == Prozess* ]]; then add "Container" "Container $name" warn "${probs[0]}"
      else add "Container" "Container $name" fail "$(IFS=', '; echo "${probs[*]}")"; fi
    done
  else
    add "Container" "Laufende Container" info "keine Container gestartet"
  fi
fi
# TLS der Werkbank: alte Protokolle abgelehnt, Zertifikat gültig
if command -v openssl >/dev/null 2>&1 && (exec 3<>/dev/tcp/127.0.0.1/8443) 2>/dev/null; then
  if timeout 5 openssl s_client -connect 127.0.0.1:8443 -tls1_1 </dev/null >/dev/null 2>&1; then add "Netz" "TLS 1.0/1.1 abgelehnt" fail "Proxy akzeptiert TLS 1.1"
  else add "Netz" "TLS 1.0/1.1 abgelehnt" pass "nur TLS 1.2/1.3 (TR-02102-2)"; fi
  end=$(timeout 5 openssl s_client -connect 127.0.0.1:8443 </dev/null 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  if [[ -n "$end" ]]; then
    days=$(( ( $(date -d "$end" +%s) - $(date +%s) ) / 86400 ))
    st=pass; (( days < 30 )) && st=warn; (( days < 7 )) && st=fail
    add "Netz" "TLS-Zertifikat der Werkbank" "$st" "gültig noch ${days} Tage (bis $(date -d "$end" +%d.%m.%Y))"
  fi
fi
# Offene Ports: nur SSH, Werkbank (8080/8443) und lokale Dienste erwartet
if command -v ss >/dev/null 2>&1; then
  ports=$(ss -Hltn 2>/dev/null | awk '{print $4}' | grep -vE '^(127\.|\[::1\]|::1)' | sed -E 's/.*:([0-9]+)$/\1/' | sort -nu | paste -sd' ' -)
  okports='22|8080|8443'; what='SSH, Werkbank'
  if grep -qs '^SERVER_ROLE=logserver' /etc/werkbank/hardening.env; then
    okports="22|$(awk -F= '$1=="LOG_PORT"{v=$2} END{print v}' /etc/werkbank/hardening.env)"; what='SSH, Syslog-TLS'
  fi
  grep -qs '^COCKPIT=yes' /etc/werkbank/hardening.env && okports+='|9090'
  extra=$(tr ' ' '\n' <<<"$ports" | grep -vxE "$okports" | paste -sd' ' -)
  if [[ -z "$extra" ]]; then add "Netz" "Offene TCP-Ports" pass "nur ${ports:-keine} (${what}$([[ $okports == *9090* ]] && echo ', Cockpit'))"
  else add "Netz" "Offene TCP-Ports" warn "zusätzlich offen: ${extra} – prüfen, ob benötigt (firewalld lässt sie trotzdem nicht durch, außer freigegeben)"; fi
fi
# Letzte Datensicherung
if systemctl list-unit-files werkbank-backup.service >/dev/null 2>&1; then
  res=$(systemctl show werkbank-backup.service -p Result --value 2>/dev/null)
  ts=$(systemctl show werkbank-backup.service -p ExecMainExitTimestamp --value 2>/dev/null)
  envf=$(systemctl show werkbank-backup.service -p WorkingDirectory --value 2>/dev/null)/.env
  rcp=$(sed -n 's/^BACKUP_AGE_RECIPIENT=//p' "$envf" 2>/dev/null | tail -n1 | tr -d "\"' ")
  bmode=$(sed -n 's/^BACKUP_MODE=//p' "$envf" 2>/dev/null | tail -n1 | tr -d "\"' ")
  breason=$(sed -n 's/^BACKUP_MODE_REASON=//p' "$envf" 2>/dev/null | tail -n1 | tr -d "\"'")
  if [[ "$bmode" == vm ]]; then
    add "Betrieb" "Letzte Datensicherung" skip "Kein App-Backup (BACKUP_MODE=vm): ${breason:-die ganze VM wird täglich gesichert}. Wiederherstellung = VM-Sicherung zurückspielen; OpenBao-Schlüsselteile werden zusätzlich benötigt."
  elif [[ -f "$envf" && ( -z "$rcp" || "$rcp" == age1replace* ) ]]; then
    add "Betrieb" "Letzte Datensicherung" fail "nicht eingerichtet: BACKUP_AGE_RECIPIENT fehlt in ${envf} – Schlüssel erzeugen mit: age-keygen -o werkbank-backup.key (privaten Schlüssel offline aufbewahren), Public Key (age1…) eintragen, dann: sudo systemctl start werkbank-backup"
  elif [[ -z "$ts" || "$ts" == "n/a" ]]; then add "Betrieb" "Letzte Datensicherung" warn "noch nicht gelaufen"
  else
    age=$(( ( $(date +%s) - $(date -d "$ts" +%s) ) / 3600 ))
    if [[ "$res" != success ]]; then add "Betrieb" "Letzte Datensicherung" fail "fehlgeschlagen ($res) am $(date -d "$ts" '+%d.%m.%Y %H:%M') – prüfen mit: journalctl -u werkbank-backup"
    elif (( age > 30 )); then add "Betrieb" "Letzte Datensicherung" warn "vor ${age} Stunden – Timer prüfen"
    else add "Betrieb" "Letzte Datensicherung" pass "erfolgreich vor ${age} Stunden"; fi
  fi
fi

# --- Bericht schreiben (atomar) -----------------------------------------------
{
  printf '{"generatedAt":"%s","hostname":"%s","checks":[' "$(date -Is)" "$(jesc "$(hostname -f 2>/dev/null || hostname)")"
  paste -sd, "$tmp"
  printf ']}\n'
} > "$tmp.json"
install -m 0644 "$tmp.json" "$OUT_DIR/report.json"
