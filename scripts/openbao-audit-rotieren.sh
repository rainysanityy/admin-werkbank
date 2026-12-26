#!/usr/bin/env bash
# =============================================================================
# Rotiert das Audit-Log von OpenBao (BSI OPS.1.1.5, NIST AU-4/AU-11).
#  - audit.log → audit-<Zeitstempel>.log, OpenBao legt per SIGHUP eine neue Datei an
#    (kein Neustart, der Vault bleibt entsperrt; es geht keine Zeile verloren)
#  - die abgelegte Datei wird mit gzip komprimiert
#  - Dateien älter als RETENTION_AUDIT_DAYS (Vorgabe 365 Tage) werden gelöscht
# Alles läuft im Container im Volume werkbank_bao_audit, auf Einzelserver und Bastion-Cluster gleich.
#
# Aufruf: ./scripts/openbao-audit-rotieren.sh (täglich per werkbank-bao-audit.timer)
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."
QC="${PWD}/install/quadlet-ctl"   # Podman (Quadlet); ohne Units: docker compose
set -a; source .env; set +a

DAYS="${RETENTION_AUDIT_DAYS:-365}"
[[ "$DAYS" =~ ^[0-9]+$ ]] || { echo "RETENTION_AUDIT_DAYS ist keine Zahl: ${DAYS}"; exit 1; }
if ! grep -qx openbao <<<"$("$QC" running)"; then
  echo "OpenBao läuft nicht – nichts zu rotieren"
  exit 0
fi

# shellcheck disable=SC2016  # $… wertet die Shell im Container aus
"$QC" exec openbao sh -c '
  set -eu
  cd /openbao/logs
  umask 077
  # Reste eines abgebrochenen Laufs nachholen
  for f in audit-*.log; do [ -f "$f" ] && gzip -f "$f"; done
  # Versiegelt hält OpenBao die Datei offen und öffnet sie erst nach dem Entsperren neu
  if ! bao status >/dev/null 2>&1; then
    echo "OpenBao ist versiegelt – rotiert wird beim nächsten Lauf nach dem Entsperren"
  elif [ -s audit.log ]; then
    ziel="audit-$(date -u +%Y%m%dT%H%M%SZ).log"
    offen() { ls -l /proc/1/fd 2>/dev/null | grep -qF "/openbao/logs/${ziel}"; }
    mv audit.log "$ziel"
    kill -HUP 1
    n=0; while offen && [ "$n" -lt 15 ]; do n=$((n + 1)); sleep 1; done
    if offen; then
      # OpenBao schreibt noch in die alte Datei: Namen zurückgeben, nichts komprimieren
      [ -e audit.log ] || mv "$ziel" audit.log
      echo "✗ OpenBao hat das Audit-Log nicht neu geöffnet"; exit 1
    fi
    gzip "$ziel"
    echo "✓ Audit-Log abgelegt: ${ziel}.gz"
  else
    echo "Audit-Log ist leer – nichts zu rotieren"
  fi
  find . -maxdepth 1 -type f -name "audit-*.log.gz" -mtime "+$1" -print -delete | sed "s/^/  gelöscht (Frist abgelaufen): /"
' sh "$DAYS"
