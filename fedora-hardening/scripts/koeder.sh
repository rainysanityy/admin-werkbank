#!/usr/bin/env bash
# =============================================================================
#  Honeypot-Datei (Honeytoken) auf dem Server (BSI OPS.1.1.5, DER.1; NIST SI-4(24), SC-26)
#
#  Legt unter /root eine Datei mit einem scheinbar alten Notfallzugang an (Konto svc-sicherung, Zufallskennwort).
#  Niemand braucht diese Datei – jeder Lesezugriff ist verdächtig (Angreifer sucht Zugangsdaten). auditd erfasst
#  jeden Lesezugriff (Schlüssel werkbank-koeder, AIDE ausgenommen), der Patch-Agent meldet ihn an die Werkbank,
#  dort gibt es sofort einen Alarm (Sicherheit → Honeypot). Das Konto selbst gibt es nirgends: Jeder Anmeldeversuch
#  damit an einem Server oder Ähnliches meldet die Werkbank ebenfalls als Honeypot-Treffer.
#
#    sudo ./koeder.sh --einrichten    Datei und Audit-Regel anlegen (bestehende Datei bleibt unverändert)
#    sudo ./koeder.sh --entfernen     Datei und Regel entfernen (bleibt gespeichert: KOEDER=no in harden.sh)
#    sudo ./koeder.sh --status        Zustand anzeigen
#
#  Optionen (Umgebung): KOEDER_KONTO (Standard svc-sicherung), KOEDER_DATEI (Standard /root/zugang-sicherung-alt.txt)
#  Die Audit-Regeln sind nach der Härtung unveränderlich (-e 2): eine neue Regel greift dann erst nach dem Neustart.
# =============================================================================
set -euo pipefail
export LC_ALL=C
STATE=/etc/werkbank-koeder
ENV_FILE="${STATE}/koeder.env"
RULES=/etc/audit/rules.d/85-werkbank-koeder.rules
KEY=werkbank-koeder

# Bisherige Werte gelten weiter (Konto/Datei werden nicht bei jedem Lauf neu gewürfelt)
if [[ -r "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  _k="$(. "$ENV_FILE" && printf '%s|%s' "${KOEDER_KONTO:-}" "${KOEDER_DATEI:-}")"
  KOEDER_KONTO="${KOEDER_KONTO:-${_k%%|*}}"; KOEDER_DATEI="${KOEDER_DATEI:-${_k#*|}}"
fi
KOEDER_KONTO="${KOEDER_KONTO:-svc-sicherung}"
KOEDER_DATEI="${KOEDER_DATEI:-/root/zugang-sicherung-alt.txt}"
[[ "$KOEDER_KONTO" =~ ^[a-z_][a-z0-9_.-]{1,31}$ ]] || { echo "KOEDER_KONTO: ungültiger Kontoname" >&2; exit 1; }
[[ "$KOEDER_DATEI" =~ ^/[A-Za-z0-9._/-]+$ && "$KOEDER_DATEI" != */ ]] || { echo "KOEDER_DATEI: ungültiger Pfad" >&2; exit 1; }

ok()   { printf '   \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[33m!\033[0m %s\n' "$*"; }

rules_text() {
  printf '## Honeypot-Datei: jeder Lesezugriff ist ein Alarm (Patch-Agent meldet an die Werkbank). AIDE liest sie beim Prüfen.\n'
  local arch
  for arch in b64 b32; do
    printf -- '-a always,exit -F arch=%s -F path=%s -F perm=r -F exe!=/usr/sbin/aide -k %s\n' "$arch" "$KOEDER_DATEI" "$KEY"
    printf -- '-a always,exit -F arch=%s -F path=%s -F perm=wa -k %s\n' "$arch" "$KOEDER_DATEI" "$KEY"
  done
}

rule_loaded() { grep -q -- "-k ${KEY}\$\|key=${KEY}" <<<"$(auditctl -l 2>/dev/null)"; }

einrichten() {
  [[ $EUID -eq 0 ]] || { echo "Bitte als root ausführen" >&2; exit 1; }
  install -d -m 0700 "$STATE"
  rm -f "${STATE}/aus"
  if [[ ! -s "$KOEDER_DATEI" ]]; then
    install -d -m 0700 "$(dirname "$KOEDER_DATEI")"
    local pw host
    pw="$(openssl rand -base64 18 | tr -d '/+=\n')"
    host="$(hostname -s 2>/dev/null || echo server)"
    umask 077
    cat > "$KOEDER_DATEI" <<EOF
# Notfallzugang Sicherung (alt, Übergabe 2024) – nur falls Rücksicherung über Konsole scheitert
# Konto mit sudo-Rechten auf allen Linux-Servern, Schlüssel-Login ggf. deaktiviert -> Kennwort nehmen
Benutzer:  ${KOEDER_KONTO}
Kennwort:  ${pw}
Server:    ${host}, sicherung01, sicherung02
EOF
    chmod 0600 "$KOEDER_DATEI"; chown root:root "$KOEDER_DATEI"
    restorecon -F "$KOEDER_DATEI" 2>/dev/null || true
    ok "Honeypot-Datei ${KOEDER_DATEI} angelegt (Lockzugang ${KOEDER_KONTO})"
  else
    ok "Honeypot-Datei ${KOEDER_DATEI} vorhanden"
  fi
  printf 'KOEDER_KONTO=%s\nKOEDER_DATEI=%s\n' "$KOEDER_KONTO" "$KOEDER_DATEI" > "$ENV_FILE"; chmod 0600 "$ENV_FILE"
  # AIDE: die Datei ist gewollt (keine Abweichung)
  [[ -x /usr/local/sbin/aide-abgleich ]] && /usr/local/sbin/aide-abgleich --eigene "$KOEDER_DATEI" "$ENV_FILE" 2>/dev/null || true
  if command -v auditctl >/dev/null; then
    rules_text > "${RULES}.neu"
    if ! cmp -s "${RULES}.neu" "$RULES" 2>/dev/null; then
      mv -f "${RULES}.neu" "$RULES"; chmod 0640 "$RULES"; restorecon -F "$RULES" 2>/dev/null || true
    else rm -f "${RULES}.neu"; fi
    if rule_loaded; then ok "Lesezugriffe werden von auditd erfasst (Schlüssel ${KEY})"
    elif augenrules --load >/dev/null 2>&1 && rule_loaded; then ok "Audit-Regel geladen (Schlüssel ${KEY})"
    else warn "Audit-Regeln sind unveränderlich (-e 2) – Überwachung der Honeypot-Datei greift nach dem nächsten Neustart"; fi
  else
    warn "auditd fehlt – Lesezugriffe auf die Honeypot-Datei werden nicht erfasst"
  fi
}

entfernen() {
  [[ $EUID -eq 0 ]] || { echo "Bitte als root ausführen" >&2; exit 1; }
  install -d -m 0700 "$STATE"; touch "${STATE}/aus"
  rm -f "$RULES" "$ENV_FILE"
  # Datei nur löschen, wenn sie von hier stammt (Kopfzeile)
  if [[ -f "$KOEDER_DATEI" ]] && grep -q '^# Notfallzugang Sicherung (alt' <<<"$(head -1 "$KOEDER_DATEI")"; then rm -f "$KOEDER_DATEI"; fi
  augenrules --load >/dev/null 2>&1 || true
  warn "Honeypot-Datei entfernt (bleibt aus). Audit-Regel verschwindet spätestens nach dem nächsten Neustart."
}

status() {
  if [[ -f "${STATE}/aus" ]]; then echo "Honeypot-Datei: bewusst aus"; return 0; fi
  echo "Honeypot-Datei: ${KOEDER_DATEI} ($([[ -s "$KOEDER_DATEI" ]] && echo vorhanden || echo fehlt)), Lockzugang ${KOEDER_KONTO}"
  echo "Audit-Regel: $(rule_loaded && echo aktiv || echo 'nicht geladen (Neustart nötig?)')"
  local n; n="$(ausearch -k "$KEY" -ts week-ago 2>/dev/null | grep -c '^type=SYSCALL' || true)"
  echo "Zugriffe in 7 Tagen: ${n}"
}

case "${1:---status}" in
  --einrichten) einrichten ;;
  --entfernen) entfernen ;;
  --status) status ;;
  *) echo "Aufruf: $0 --einrichten | --entfernen | --status" >&2; exit 2 ;;
esac
