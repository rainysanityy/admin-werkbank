#!/usr/bin/env bash
# Kopiert den Vertrauensspeicher des Hosts nach ./.build-ca.pem (nicht im Git) und trägt ihn in .env ein.
# Er wird beim Image-Build als Secret eingebunden (Proxy mit TLS-Inspektion) und landet nicht im Image.
# Innerhalb des Projektordners, weil Compose/Bake Dateien außerhalb nur mit --allow=fs.read liest.
set -euo pipefail
cd "$(dirname "$0")/.."
for ca in /etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem /etc/pki/tls/certs/ca-bundle.crt /etc/ssl/certs/ca-certificates.crt; do
  if [[ -r "$ca" ]]; then
    install -m 0644 "$ca" .build-ca.pem
    if grep -qE '^BUILD_CA_BUNDLE=' .env 2>/dev/null; then sed -i 's#^BUILD_CA_BUNDLE=.*#BUILD_CA_BUNDLE=./.build-ca.pem#' .env
    else echo 'BUILD_CA_BUNDLE=./.build-ca.pem' >> .env; fi
    exit 0
  fi
done
echo "  • kein CA-Bündel des Hosts gefunden – Build ohne zusätzliche Zertifikate"
