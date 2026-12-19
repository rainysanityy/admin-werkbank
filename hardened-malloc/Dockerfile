# =============================================================================
#  Fremd-Image auf Alpine-Basis (postgres:17-alpine, guacamole/guacd) + hardened_malloc (GrapheneOS)
#  Das Basis-Image bleibt unverändert; ergänzt werden nur die Bibliothek und LD_PRELOAD.
#  Bau über docker-compose.yml (BASE_IMAGE, Build-Kontext „hardened_malloc“ = fedora-hardening/files/hardened_malloc).
#
#  Gebaut wird in einem aktuellen Alpine (HM_BUILDER, gcc >= 14 für C23), nicht im Basis-Image: guacd 1.6.0
#  beruht auf Alpine 3.18 (gcc 12). Die Bibliothek nutzt nur grundlegende musl-Funktionen und läuft auch dort
#  (geprüft in der CI). Ohne C++-Teil, weil nicht jedes Image libstdc++ hat.
# =============================================================================
ARG BASE_IMAGE
ARG HM_BUILDER=docker.io/library/node:22-alpine
FROM ${HM_BUILDER} AS hardened-malloc
ARG APK_HTTP=0
RUN --mount=type=secret,id=build_ca,required=false \
    if [ "$APK_HTTP" = 1 ]; then sed -i 's#^https://#http://#' /etc/apk/repositories; fi; \
    if [ -s /run/secrets/build_ca ]; then export SSL_CERT_FILE=/run/secrets/build_ca; fi; \
    apk add --no-cache build-base
COPY --from=hardened_malloc . /src
RUN make -C /src -s -j"$(nproc)" CONFIG_NATIVE=false CONFIG_CXX_ALLOCATOR=false VARIANT=default \
 && install -D -m 0755 /src/out/libhardened_malloc.so /out/libhardened_malloc.so

FROM ${BASE_IMAGE}
# hardened_malloc für alle Prozesse im Container (Prüfung: verify.sh → „hardened_malloc: Container“)
COPY --from=hardened-malloc /out/libhardened_malloc.so /usr/local/lib/libhardened_malloc.so
ENV LD_PRELOAD=/usr/local/lib/libhardened_malloc.so
