#!/usr/bin/env bash
# =============================================================================
# Entsperrt OpenBao nach einem Neustart (Host, Docker oder Container).
# Jede berechtigte Person gibt ihren Schlüsselteil verdeckt ein. Das geht nacheinander
# am selben Terminal oder getrennt: OpenBao merkt sich den Fortschritt, bis die
# Schwelle erreicht ist. Die Eingabe wird weder angezeigt noch gespeichert.
#
#   ./scripts/openbao-unseal.sh            # einen oder mehrere Teile eingeben
#   ./scripts/openbao-unseal.sh --reset    # angefangenes Entsperren verwerfen
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."
QC="${PWD}/install/quadlet-ctl"   # Podman (Quadlet); ohne Units: docker compose
command -v jq >/dev/null || { echo "jq fehlt (sudo dnf install jq)"; exit 1; }

bao() { "$QC" exec openbao bao "$@"; }

if [[ "${1:-}" == "--reset" ]]; then
  bao write -format=json sys/unseal reset=true >/dev/null
  echo "Angefangenes Entsperren verworfen."
  exit 0
fi

while :; do
  st="$(bao status -format=json || true)"
  [[ -n "$st" ]] || { echo "OpenBao ist nicht erreichbar (sudo werkbank-ctl status)"; exit 1; }
  if [[ "$(jq -r '.initialized' <<<"$st")" != "true" ]]; then
    echo "OpenBao ist noch nicht initialisiert → scripts/openbao-init.sh"; exit 1
  fi
  if [[ "$(jq -r '.sealed' <<<"$st")" == "false" ]]; then
    echo "✓ OpenBao ist entsperrt. Der Vault der Werkbank ist wieder verfügbar."
    exit 0
  fi
  echo "Versiegelt – Fortschritt $(jq -r '.progress' <<<"$st") von $(jq -r '.t' <<<"$st") Teilen."
  read -rsp "Schlüsselteil eingeben (leer = abbrechen): " share; echo
  [[ -n "$share" ]] || { echo "Abgebrochen. Weitere Teile später mit diesem Skript eingeben."; exit 0; }
  if ! printf '%s' "$share" | bao write -format=json sys/unseal key=- >/dev/null; then
    echo "✗ Teil wurde abgelehnt (falsch oder schon eingegeben)."
  fi
  unset share
done
