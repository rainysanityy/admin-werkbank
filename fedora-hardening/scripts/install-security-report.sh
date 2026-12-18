#!/usr/bin/env bash
# =============================================================================
#  Richtet die stündliche Server-Prüfung für Einstellungen → Härtung ein (als root; harden.sh ruft
#  das automatisch auf, nach Updates erneut ausführen):
#    sudo /srv/werkbank/app/fedora-hardening/scripts/install-security-report.sh
#  - kopiert verify.sh und security-report.sh nach /usr/local/libexec/werkbank (root-eigen, 0755)
#  - Bericht nach /var/lib/werkbank-security/report.json (root-eigen, für das Backend nur lesend eingebunden)
#  - systemd-Timer werkbank-security-report.timer (stündlich), erster Bericht sofort
#  Danach in .env: SECURITY_REPORT_DIR=/var/lib/werkbank-security und Backend neu starten.
# =============================================================================
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo ausführen."; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
LIBEXEC=/usr/local/libexec/werkbank
OUT_DIR=/var/lib/werkbank-security

install -d -m 0755 -o root -g root "$LIBEXEC" "$OUT_DIR"
install -m 0755 -o root -g root "$HERE/verify.sh" "$LIBEXEC/verify.sh"
install -m 0755 -o root -g root "$HERE/security-report.sh" "$LIBEXEC/security-report.sh"
# AIDE-Prüfung mit Abgleich nach Paketupdates (Prüfsummen der eingespielten Skripte festhalten)
"$HERE/install-aide-abgleich.sh" || echo "WARN: AIDE-Abgleich konnte nicht eingerichtet werden"
[[ -x /usr/local/sbin/aide-abgleich ]] && /usr/local/sbin/aide-abgleich --eigene "$LIBEXEC/verify.sh" "$LIBEXEC/security-report.sh"

cat > /etc/systemd/system/werkbank-security-report.service <<UNIT
[Unit]
Description=Admin-Werkbank: Server-Prüfung für Einstellungen -> Härtung (nur lesend)
After=network-online.target

[Service]
Type=oneshot
Environment=OUT_DIR=$OUT_DIR
ExecStart=$LIBEXEC/security-report.sh
Nice=10
IOSchedulingClass=idle
PrivateTmp=yes
UNIT

cat > /etc/systemd/system/werkbank-security-report.timer <<'UNIT'
[Unit]
Description=Admin-Werkbank: Server-Prüfung stündlich

[Timer]
OnBootSec=5min
OnUnitActiveSec=1h
RandomizedDelaySec=5min
Persistent=true

[Install]
WantedBy=timers.target
UNIT

# SELinux: Container (rootless, container_t) dürfen den Bericht nur lesen – eigener Typ statt :Z-Umlabeln
if command -v semanage >/dev/null && ! semanage fcontext -l 2>/dev/null | grep -q '^/var/lib/werkbank-security'; then
  semanage fcontext -a -t container_ro_file_t "$OUT_DIR(/.*)?" || true
fi
command -v restorecon >/dev/null && restorecon -R "$LIBEXEC" "$OUT_DIR" /etc/systemd/system/werkbank-security-report.* 2>/dev/null || true
systemctl daemon-reload
systemctl enable --now werkbank-security-report.timer >/dev/null
systemctl start werkbank-security-report.service || true
echo "✓ Server-Prüfung eingerichtet – Bericht $OUT_DIR/report.json (stündlich)."
echo "  In /srv/werkbank/app/.env: SECURITY_REPORT_DIR=$OUT_DIR, dann Backend neu starten."
