#!/usr/bin/env bash
# =============================================================================
#  Richtet die AIDE-Prüfung mit Abgleich nach Paketupdates ein (als root; harden.sh und
#  install-security-report.sh rufen das automatisch auf):
#    sudo fedora-hardening/scripts/install-aide-abgleich.sh
#  - /usr/local/sbin/aide-abgleich (root-eigen, 0755)
#  - aide-check.service/.timer (täglich 04:30 und 20 min nach dem Start)
#  - aide-nach-update.path/.service: startet die Prüfung nach jeder Paketinstallation, sobald dnf/rpm fertig sind
#  Die AIDE-Datenbank wird dabei NICHT verändert. Einmalig nach der Einrichtung offene Altlasten ansehen und
#  übernehmen: sudo aide-abgleich --uebernehmen
# =============================================================================
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo ausführen."; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
UNITS="$HERE/../files/systemd"
BIN=/usr/local/sbin/aide-abgleich

command -v aide >/dev/null || dnf -y -q install aide
install -D -m 0755 -o root -g root "$HERE/aide-abgleich.sh" "$BIN"
for u in aide-check.service aide-check.timer aide-nach-update.path aide-nach-update.service; do
  install -m 0644 -o root -g root "$UNITS/$u" "/etc/systemd/system/$u"
done
command -v restorecon >/dev/null && restorecon -F "$BIN" /etc/systemd/system/aide-* 2>/dev/null || true
# sudo-I/O-Mitschnitte (/var/log/sudo-io) entstehen bei jedem sudo neu – nicht in die Integritätsprüfung
# (nur root lesbar, die Sitzungen stehen zusätzlich im Journal/auf dem Log-Server)
AIDE_CONF=/etc/aide.conf
if [[ -f "$AIDE_CONF" ]] && ! grep -qx '!/var/log/sudo-io' "$AIDE_CONF"; then
  printf '\n# Admin-Werkbank: sudo-I/O-Mitschnitte wachsen bei jedem sudo\n!/var/log/sudo-io\n' >> "$AIDE_CONF"
fi
# Selbst eingespielte Dateien mit Prüfsumme festhalten – der Abgleich erkennt sie dann als bekannt
"$BIN" --eigene "$BIN" "$AIDE_CONF" /etc/systemd/system/aide-check.service /etc/systemd/system/aide-check.timer \
  /etc/systemd/system/aide-nach-update.path /etc/systemd/system/aide-nach-update.service
systemctl daemon-reload
systemctl enable --now aide-check.timer aide-nach-update.path >/dev/null
echo "✓ AIDE-Abgleich nach Paketupdates eingerichtet (aide-nach-update.path, aide-check.timer)."
if [[ "$("$BIN" --status | sed -n 's/^ERGEBNIS=//p')" == "" ]]; then
  echo "  Einmalig: bisher aufgelaufene Änderungen ansehen und übernehmen: sudo aide-abgleich --uebernehmen"
  # Erster Lauf im Hintergrund, damit der Härtungsbericht nicht beim alten Ergebnis von aide-check stehen bleibt
  systemctl start --no-block aide-check.service || true
fi
