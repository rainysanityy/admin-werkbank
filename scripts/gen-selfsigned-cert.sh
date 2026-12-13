#!/usr/bin/env bash
# =============================================================================
# Erzeugt ein selbstsigniertes ECDSA-P-384-Zertifikat (Test oder vorläufig bis zum PKI-Zertifikat).
# Produktion: Zertifikat der Unternehmens-PKI (oder ACME) nach proxy/certs/
#             als tls.crt (inkl. Kette) und tls.key ablegen.
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck disable=SC1091
HOST="${1:-$(grep -E '^WERKBANK_HOSTNAME=' .env 2>/dev/null | cut -d= -f2 || true)}"
HOST="${HOST:-werkbank.example.local}"

if [[ "$HOST" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then SAN="IP:${HOST}"; else SAN="DNS:${HOST}"; fi
mkdir -p proxy/certs
# vorhandene Dateien sind 0444 (schreibgeschützt) -> vorher entfernen
rm -f proxy/certs/tls.key proxy/certs/tls.crt
umask 077
openssl req -x509 -nodes -newkey ec -pkeyopt ec_paramgen_curve:secp384r1 \
  -keyout proxy/certs/tls.key -out proxy/certs/tls.crt -days 365 -sha384 \
  -subj "/CN=${HOST}/O=Admin-Werkbank (vorlaeufig)" \
  -addext "subjectAltName=${SAN}" \
  -addext "keyUsage=critical,digitalSignature" \
  -addext "extendedKeyUsage=serverAuth"
# nginx läuft im Container als UID 101 (rootless: subuid) -> Lesbarkeit über Verzeichnisrechte schützen
chmod 0444 proxy/certs/tls.crt proxy/certs/tls.key
chmod 0700 proxy/certs
echo "✓ Selbstsigniertes Zertifikat für ${HOST} erstellt (gültig 365 Tage)"
