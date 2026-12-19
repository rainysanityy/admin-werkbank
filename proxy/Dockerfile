# -----------------------------------------------------------------------------
# hardened_malloc (GrapheneOS): Heap-Härtung für nginx (Proxy). Gebaut auf derselben Basis wie die
# Laufzeit (musl), Quelle aus fedora-hardening/files/hardened_malloc (Build-Kontext „hardened_malloc“).
# -----------------------------------------------------------------------------
FROM docker.io/nginxinc/nginx-unprivileged:1.31-alpine AS hardened-malloc
USER root
ARG APK_HTTP=0
RUN --mount=type=secret,id=build_ca,required=false \
    if [ "$APK_HTTP" = 1 ]; then sed -i 's#^https://#http://#' /etc/apk/repositories; fi; \
    if [ -s /run/secrets/build_ca ]; then export SSL_CERT_FILE=/run/secrets/build_ca; fi; \
    apk add --no-cache build-base
COPY --from=hardened_malloc . /src
RUN make -C /src -s -j"$(nproc)" CONFIG_NATIVE=false CONFIG_CXX_ALLOCATOR=false VARIANT=default \
 && install -D -m 0755 /src/out/libhardened_malloc.so /out/libhardened_malloc.so

FROM docker.io/nginxinc/nginx-unprivileged:1.31-alpine
LABEL org.opencontainers.image.title="werkbank-proxy" org.opencontainers.image.version="0.1.0"
COPY nginx.conf /etc/nginx/nginx.conf
COPY snippets/ /etc/nginx/snippets/
# envsubst-Template, beim Start nach /etc/nginx/conf.d gerendert (conf.d ist tmpfs)
COPY templates/ /etc/nginx/templates/
ENV NGINX_ENVSUBST_OUTPUT_DIR=/etc/nginx/conf.d
# Zertifikatsauswahl + Austausch im Betrieb (läuft nach dem Rendern der Templates)
COPY --chmod=0755 entrypoint/35-tls.sh /docker-entrypoint.d/35-tls.sh
# hardened_malloc für alle Prozesse im Container (Prüfung: verify.sh → „hardened_malloc: Container“)
COPY --from=hardened-malloc /out/libhardened_malloc.so /usr/local/lib/libhardened_malloc.so
ENV LD_PRELOAD=/usr/local/lib/libhardened_malloc.so
USER 101
EXPOSE 8080 8443
