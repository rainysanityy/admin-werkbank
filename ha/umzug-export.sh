#!/usr/bin/env bash
# =============================================================================
#  Umzug der bisherigen Werkbank (Einzelserver) in den Bastion-Cluster – Teil 1: Export
#
#  Auf dem BISHERIGEN Werkbank-Server ausführen (aus einem aktuellen Clone oder Paket). Funktioniert mit
#  der früheren Installation (rootless Docker, Fedora) und mit Podman/Quadlet (AlmaLinux):
#    sudo ./ha/umzug-export.sh
#
#  Hält die Werkbank an (Backend, Oberfläche, Gateways – damit nichts mehr geschrieben wird) und schreibt
#  /root/werkbank-umzug-<datum>.tar mit:
#    werkbank.dump  Datenbank (pg_dump -Fc)
#    bao-raft.tar   OpenBao-Daten (Raft) – OpenBao wird dafür kurz angehalten; Schlüsselteile bleiben gültig
#    secrets.tar    Tresor-, Protokoll-Schlüssel, Gateway-Tokens, Keycloak-Dienstkonto, OpenBao-Zugang
#    tls.tar        hochgeladenes Zertifikat (Einstellungen → Zertifikat), falls vorhanden
#
#  Die Datei enthält ALLE Schlüssel der Werkbank: nur per scp direkt auf knoten1 kopieren, danach hier
#  und dort löschen (shred -u). Teil 2 auf knoten1 (Leader):  sudo werkbank-ha umzug-import /tmp/werkbank-umzug-….tar
#
#  Die bisherige Werkbank bleibt danach angehalten (sonst laufen zwei Werkbanken mit getrennten Daten).
#  Wieder starten, falls der Umzug abgebrochen wird:  sudo werkbank-ctl docker compose up -d   (Docker)
#                                                     sudo werkbank-ctl quadlet-ctl up         (Podman)
# =============================================================================
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo ausführen"; exit 1; }
command -v werkbank-ctl >/dev/null || { echo "werkbank-ctl fehlt – ist das der Werkbank-Server?"; exit 1; }
ok()  { printf '  \033[32m✓\033[0m %s\n' "$*"; }
die() { printf '\033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }
APP_DIR=/srv/werkbank/app
wb() { werkbank-ctl "$@"; }
# Laufzeit: frühere Installation (rootless Docker) oder Podman/Quadlet
if command -v docker >/dev/null 2>&1 && wb docker compose version >/dev/null 2>&1; then
  RT=docker
  cfg="$(wb docker compose config --format json)" || die "docker compose config fehlgeschlagen"
  jq -e '.services.db' >/dev/null <<<"$cfg" || die "Dieser Server ist bereits ein Cluster-Knoten (kein Dienst db) – Export nur auf der bisherigen Werkbank."
  img="$(jq -r '.services.backend.image' <<<"$cfg")"
  vol()   { jq -r --arg v "$1" '.volumes[$v].name' <<<"$cfg"; }
  stop()  { wb docker compose stop "$@"; }
  xc()    { local s="$1"; shift; wb docker compose exec -T "$s" "$@"; }
  run()   { wb docker run "$@"; }
  NEUSTART="sudo werkbank-ctl docker compose up -d"
else
  RT=podman
  grep -qx db <<<"$(wb quadlet-ctl services 2>/dev/null)" \
    || die "Dieser Server ist bereits ein Cluster-Knoten (kein Dienst db) – Export nur auf der bisherigen Werkbank."
  img="$(wb quadlet-ctl image backend)"
  vol()   { wb quadlet-ctl volume "$1"; }
  stop()  { wb quadlet-ctl stop "$@"; }
  xc()    { wb quadlet-ctl exec "$@"; }
  run()   { wb podman run "$@"; }
  NEUSTART="sudo werkbank-ctl quadlet-ctl up"
fi
ok "Laufzeit: ${RT}"

read -r -p "Die Werkbank auf diesem Server wird angehalten und exportiert – zum Fortfahren JA eingeben: " a
[[ "$a" == JA ]] || die "Abgebrochen."

out="/root/werkbank-umzug-$(date +%Y%m%d-%H%M).tar"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT; chmod 700 "$tmp"
umask 077

stop proxy frontend backend sshgw rdpgw guacd >/dev/null 2>&1 || true
ok "Werkbank angehalten (Datenbank und OpenBao laufen noch)"

# Zugang der Werkbank zu OpenBao, falls über die Vault-Seite eingerichtet (Backend-Volume)
bao_cred="$(vol werkbank_bao_cred)"
install -d -m 0700 "${tmp}/sec/bao_cred"
run --rm --user 0:0 --entrypoint sh -v "${bao_cred}:/c:ro" "$img" -c 'cd /c && tar -cf - .' 2>/dev/null \
  | tar -xf - -C "${tmp}/sec/bao_cred" 2>/dev/null || true
# -h: secrets/ kann ein Verweis in den Arbeitsspeicher sein (verschlüsselte Ablage, geheimnisse.sh)
tar -C "$APP_DIR" -chf - secrets | tar -xf - -C "${tmp}/sec"
tar -C "${tmp}/sec" -cf "${tmp}/secrets.tar" .
ok "Schlüssel und Tokens gesichert"

xc db pg_dump -U postgres -Fc werkbank > "${tmp}/werkbank.dump" || die "pg_dump fehlgeschlagen"
ok "Datenbank exportiert ($(du -h "${tmp}/werkbank.dump" | cut -f1))"

tls="$(vol werkbank_tls)"
run --rm --user 0:0 --entrypoint sh -v "${tls}:/t:ro" "$img" -c 'cd /t && [ -s meta.json ] && tar -cf - tls.key tls.crt meta.json' \
  > "${tmp}/tls.tar" 2>/dev/null && [[ -s "${tmp}/tls.tar" ]] && ok "hochgeladenes Zertifikat gesichert" || rm -f "${tmp}/tls.tar"

if [[ -s "${APP_DIR}/secrets/openbao/role_id" || -s "${tmp}/sec/bao_cred/role_id" ]]; then
  stop openbao >/dev/null
  raft="$(vol werkbank_bao_data)"
  run --rm --user 0:0 --entrypoint sh -v "${raft}:/r:ro" "$img" -c 'cd /r && tar -cf - .' > "${tmp}/bao-raft.tar" \
    || die "OpenBao-Daten konnten nicht gelesen werden"
  ok "OpenBao-Daten gesichert ($(du -h "${tmp}/bao-raft.tar" | cut -f1)) – OpenBao bleibt angehalten"
else
  ok "OpenBao war nicht eingerichtet – nur die lokale Schlüsseldatei wird übernommen"
fi

teile=(); for f in werkbank.dump secrets.tar bao-raft.tar tls.tar; do [[ -s "${tmp}/${f}" ]] && teile+=("$f"); done
tar -C "$tmp" -cf "$out" "${teile[@]}"
chmod 0600 "$out"
ok "Umzugspaket: ${out} ($(du -h "$out" | cut -f1))"
cat <<EOF

Weiter:
  scp ${out} <admin>@<knoten1>:/tmp/
  shred -u ${out}
Auf knoten1 (Leader):
  sudo werkbank-ha umzug-import /tmp/$(basename "$out")
Danach den DNS-Namen der Werkbank auf die gemeinsame Adresse (HA_VIP) umstellen.
Diese Werkbank bleibt angehalten. Abbruch/zurück:  ${NEUSTART}
EOF
