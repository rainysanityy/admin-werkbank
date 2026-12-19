#!/bin/sh
# DNS-Server der Container-Netze für nginx ("resolver"): Podman (aardvark-dns) trägt je Netz die
# Gateway-Adresse in /etc/resolv.conf ein, Docker 127.0.0.11. Läuft vor dem Rendern der Templates.
set -eu
ns="$(awk '$1 == "nameserver" && $2 !~ /:/ { printf "%s ", $2 }' /etc/resolv.conf 2>/dev/null || true)"
[ -n "$ns" ] || ns="127.0.0.11 "
printf 'resolver %svalid=10s ipv6=off;\n' "$ns" > /etc/nginx/conf.d/00-resolver.conf
echo "resolver: ${ns}"
