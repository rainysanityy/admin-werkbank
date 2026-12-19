# =============================================================================
#  Fremd-Image (z. B. postgres:17-alpine, guacamole/guacd) + hardened_malloc (GrapheneOS)
#  Das Basis-Image bleibt unverändert; ergänzt werden nur die Bibliothek und LD_PRELOAD.
#  Bau über docker-compose.yml (BASE_IMAGE, Build-Kontext „hardened_malloc“ = fedora-hardening/files/hardened_malloc).
#  Unterstützt Alpine (musl, apk) und Debian/Ubuntu (glibc, apt).
# =============================================================================
ARG BASE_IMAGE
FROM ${BASE_IMAGE} AS hardened-malloc
USER root
ARG APK_HTTP=0
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then export SSL_CERT_FILE=/run/secrets/build_ca; fi; \
    if command -v apk >/dev/null; then \
      if [ "$APK_HTTP" = 1 ]; then sed -i 's#^https://#http://#' /etc/apk/repositories; fi; \
      apk add --no-cache build-base; \
    else \
      apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends gcc g++ make libc6-dev; \
    fi
COPY --from=hardened_malloc . /src
RUN make -C /src -s -j"$(nproc)" CONFIG_NATIVE=false CONFIG_CXX_ALLOCATOR=false VARIANT=default \
 && install -D -m 0755 /src/out/libhardened_malloc.so /out/libhardened_malloc.so

FROM ${BASE_IMAGE}
# hardened_malloc für alle Prozesse im Container (Prüfung: verify.sh → „hardened_malloc: Container“)
COPY --from=hardened-malloc /out/libhardened_malloc.so /usr/local/lib/libhardened_malloc.so
ENV LD_PRELOAD=/usr/local/lib/libhardened_malloc.so
