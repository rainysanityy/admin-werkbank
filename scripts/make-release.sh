#!/usr/bin/env bash
# =============================================================================
# Erzeugt ein Installationspaket aus dem Git-Stand (für Server ohne Zugriff auf das
# private Repository):  admin-werkbank-<version>.tar.gz  +  .sha256
#
#   ./scripts/make-release.sh [Zielordner]       # Standard: ./release
#
# Auf dem Server:  sha256sum -c admin-werkbank-<version>.tar.gz.sha256
#                  tar xzf admin-werkbank-<version>.tar.gz && cd admin-werkbank-<version>
#                  sudo ./install/werkbank-install.sh /root/werkbank-install.conf
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-release}"
VER="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' backend/package.json | head -n1)"
REV="$(git rev-parse --short HEAD)"
NAME="admin-werkbank-${VER}-${REV}"
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || echo "! Ungespeicherte Änderungen werden NICHT eingepackt (nur der Commit ${REV})."
mkdir -p "$OUT"
git archive --format=tar.gz --prefix="${NAME}/" -o "${OUT}/${NAME}.tar.gz" HEAD
( cd "$OUT" && sha256sum "${NAME}.tar.gz" > "${NAME}.tar.gz.sha256" )
echo "✓ ${OUT}/${NAME}.tar.gz"
cat "${OUT}/${NAME}.tar.gz.sha256"
