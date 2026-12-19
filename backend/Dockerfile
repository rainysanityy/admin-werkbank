# -----------------------------------------------------------------------------
# Stage 1: Build (TypeScript, Tests)
# -----------------------------------------------------------------------------
FROM docker.io/library/node:22-alpine AS build
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
COPY package.json package-lock.json ./
ARG NPM_REGISTRY=https://registry.npmjs.org/
# Proxy mit TLS-Inspektion: CA-Bündel des Hosts als Build-Secret, landet nicht im Image
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    npm ci --ignore-scripts --no-audit --registry="$NPM_REGISTRY"
COPY tsconfig.json vitest.config.ts ./
COPY src ./src
COPY test ./test
COPY migrations ./migrations
RUN npm run build && npm test && npm prune --omit=dev
# Ablage für hochgeladene TLS-Zertifikate (Volume "werkbank_tls"): Backend schreibt, Proxy (Gruppe 101) liest
RUN mkdir -p /out/tls && chmod 0750 /out/tls

# -----------------------------------------------------------------------------
# hardened_malloc (GrapheneOS): Heap-Härtung für Node (Backend). Gebaut auf derselben Basis wie die
# Laufzeit (musl), Quelle aus fedora-hardening/files/hardened_malloc (Build-Kontext „hardened_malloc“).
# -----------------------------------------------------------------------------
FROM docker.io/library/node:22-alpine AS hardened-malloc
USER root
ARG APK_HTTP=0
RUN --mount=type=secret,id=build_ca,required=false \
    if [ "$APK_HTTP" = 1 ]; then sed -i 's#^https://#http://#' /etc/apk/repositories; fi; \
    if [ -s /run/secrets/build_ca ]; then export SSL_CERT_FILE=/run/secrets/build_ca; fi; \
    apk add --no-cache build-base \
    || echo "WARNUNG: Alpine-Paketquelle nicht erreichbar – hardened_malloc wird NICHT eingebaut (verify.sh meldet es)"
COPY --from=hardened_malloc . /src
RUN mkdir -p /out && if command -v make >/dev/null; then \
      make -C /src -s -j"$(nproc)" CONFIG_NATIVE=false CONFIG_CXX_ALLOCATOR=false VARIANT=default \
      && install -m 0755 /src/out/libhardened_malloc.so /out/libhardened_malloc.so; fi

# -----------------------------------------------------------------------------
# Stage 2: Runtime – Alpine (enthält busybox "ping" für ICMP-Prüfungen), npm/yarn entfernt, non-root.
# ICMP ohne Root: unprivilegierte Ping-Sockets (net.ipv4.ping_group_range, siehe docker-compose.yml).
# -----------------------------------------------------------------------------
FROM docker.io/library/node:22-alpine
ARG APK_HTTP=0
RUN --mount=type=secret,id=build_ca,required=false \
    if [ "$APK_HTTP" = 1 ]; then sed -i 's#^https://#http://#' /etc/apk/repositories; fi; \
    if [ -s /run/secrets/build_ca ]; then export SSL_CERT_FILE=/run/secrets/build_ca; fi; \
    { apk upgrade --no-cache || echo "WARNUNG: apk upgrade nicht möglich – Basis-Image unverändert"; } \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn*
LABEL org.opencontainers.image.title="werkbank-backend" \
      org.opencontainers.image.description="Admin-Werkbank API" \
      org.opencontainers.image.version="0.1.0"
WORKDIR /app
ENV NODE_ENV=production NODE_OPTIONS="--disable-proto=delete"
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
# Mitgelieferte Doku aus docs/ des Repositorys (Build-Kontext „docs“ in docker-compose.yml): Markdown + gebaute PDFs.
# Das Backend spielt sie beim Start in den Doku-Ordner „Werkbank-Dokumentation“ ein.
COPY --from=docs src/ /app/werkbank-docs/
COPY --from=docs pdf/ /app/werkbank-docs/pdf/
COPY --from=build --chown=65532:101 /out/tls /tls
# Volume-Ziel für OpenBao-Zugangsdaten (Einrichtung über die Oberfläche), nur für das Dienstkonto
RUN mkdir -p /var/lib/werkbank-bao && chown 65532:65532 /var/lib/werkbank-bao && chmod 700 /var/lib/werkbank-bao
# hardened_malloc für alle Prozesse im Container (Prüfung: verify.sh → „hardened_malloc: Container“)
# (fehlt die Bibliothek, weil die Paketquelle nicht erreichbar war, ignoriert der Lader LD_PRELOAD)
COPY --from=hardened-malloc /out/ /usr/local/lib/
ENV LD_PRELOAD=/usr/local/lib/libhardened_malloc.so
USER 65532:65532
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/node"]
CMD ["dist/server.js"]
