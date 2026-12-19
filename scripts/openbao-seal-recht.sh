#!/usr/bin/env bash
# =============================================================================
# Erlaubt der Werkbank, OpenBao über die Vault-Seite zu VERSIEGELN (Knopf „Versiegeln“).
# EINMALIG, mit den Schlüsselverwahrenden (3 von 5 Teilen), weil das Root-Token nach der
# Einrichtung widerrufen wurde und Policies nur mit einem neuen Quorum-Token änderbar sind.
#
#   sudo werkbank-ctl ./scripts/openbao-seal-recht.sh              # Recht einrichten
#   sudo werkbank-ctl ./scripts/openbao-seal-recht.sh --pruefen    # nur anzeigen, ob es schon da ist
#   sudo werkbank-ctl ./scripts/openbao-seal-recht.sh --entfernen  # Recht wieder entziehen
#
# Was passiert:
#   1. Ein kurzlebiges Root-Token wird mit `bao operator generate-root` aus 3 Schlüsselteilen
#      erzeugt (jede Person gibt ihren Teil verdeckt ein; nichts wird gespeichert).
#   2. Policy „werkbank-seal“: NUR sys/seal (update+sudo) und sys/capabilities-self (damit die
#      Oberfläche anzeigen kann, ob das Recht da ist). Kein Entsperren, kein Lesen von Geheimnissen.
#   3. Die AppRole „werkbank“ bekommt diese Policy zusätzlich zu „werkbank-tresor“.
#   4. Das Root-Token wird sofort widerrufen.
# Danach greift das Recht nach spätestens einer Stunde (Token-Laufzeit) oder sofort mit
#   sudo werkbank-ctl restart backend
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."
QC="${PWD}/install/quadlet-ctl"   # Podman (Quadlet); ohne Units: docker compose
command -v jq >/dev/null || { echo "jq fehlt (sudo dnf install jq)"; exit 1; }

MODE=add
case "${1:-}" in
  --entfernen) MODE=remove ;;
  --pruefen) MODE=check ;;
  ""|--einrichten) ;;
  -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
  *) echo "Unbekannte Option: $1 (--pruefen, --entfernen)"; exit 1 ;;
esac

bao() { "$QC" exec openbao bao "$@"; }
ROOT_TOKEN=""
# Befehle mit Root-Token: das Token geht über stdin in den Container, nicht über die Kommandozeile
bao_root() { printf '%s\n' "$ROOT_TOKEN" | "$QC" exec openbao sh -c 'read -r BAO_TOKEN; export BAO_TOKEN; exec bao "$@"' sh "$@"; }

cleanup() {
  if [[ -n "$ROOT_TOKEN" ]]; then
    bao_root token revoke -self >/dev/null 2>&1 && echo "→ Root-Token widerrufen." || echo "! Root-Token konnte nicht widerrufen werden – bitte sofort prüfen (bao token revoke)."
    ROOT_TOKEN=""
  fi
  if [[ -n "${GEN_STARTED:-}" ]]; then bao operator generate-root -cancel >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

st="$(bao status -format=json || true)"
[[ -n "$st" ]] || { echo "OpenBao ist nicht erreichbar (sudo werkbank-ctl status)"; exit 1; }
[[ "$(jq -r '.initialized' <<<"$st")" == "true" ]] || { echo "OpenBao ist noch nicht initialisiert → scripts/openbao-init.sh"; exit 1; }
[[ "$(jq -r '.sealed' <<<"$st")" == "false" ]] || { echo "OpenBao ist versiegelt. Zuerst entsperren (Vault-Seite oder scripts/openbao-unseal.sh)."; exit 1; }

if [[ "$MODE" == check ]]; then
  # Prüfen mit dem Token der Werkbank selbst (AppRole, an das interne Netz gebunden → aus dem Backend-Container)
  caps="$("$QC" exec backend node -e '
    const fs = require("fs"), https = require("https"), e = process.env;
    const rd = (f) => fs.readFileSync(f, "utf8").trim(); const ca = e.BAO_CA_FILE ? fs.readFileSync(e.BAO_CA_FILE) : undefined;
    const req = (m, p, b, t) => new Promise((ok, no) => { const d = b ? JSON.stringify(b) : undefined;
      const q = https.request(new URL(e.BAO_ADDR + "/v1/" + p), { method: m, ca, headers: { ...(t ? { "X-Vault-Token": t } : {}), ...(d ? { "Content-Type": "application/json" } : {}) } },
        (res) => { let x = ""; res.on("data", (c) => x += c); res.on("end", () => { let j = {}; try { j = x ? JSON.parse(x) : {}; } catch {} ok({ status: res.statusCode, data: j }); }); });
      q.on("error", no); if (d) q.write(d); q.end(); });
    (async () => {
      const any = (f, g) => { try { const v = rd(f); if (v) return v; } catch {} try { return rd(g); } catch { return ""; } };
      const l = await req("POST", "auth/approle/login", { role_id: any(e.BAO_ROLE_ID_FILE, "/var/lib/werkbank-bao/role_id"), secret_id: any(e.BAO_SECRET_ID_FILE, "/var/lib/werkbank-bao/secret_id") });
      const t = l.data.auth && l.data.auth.client_token; if (!t) { console.log("anmeldung-fehlgeschlagen"); return; }
      const c = await req("POST", "sys/capabilities-self", { paths: ["sys/seal"] }, t);
      console.log(c.status === 200 ? (c.data["sys/seal"] || c.data.capabilities || []).join(",") : "keine");
    })().catch(() => console.log("fehler"));' 2>/dev/null || echo fehler)"
  if [[ "$caps" == *sudo* && "$caps" == *update* ]]; then echo "✓ Die Werkbank darf OpenBao versiegeln (werkbank-seal ist aktiv)."; exit 0; fi
  echo "✗ Die Werkbank darf OpenBao noch nicht versiegeln (Antwort: ${caps}). Einrichten: sudo werkbank-ctl ./scripts/openbao-seal-recht.sh"; exit 2
fi

T="$(jq -r '.t' <<<"$st")"
echo "Für diese Änderung wird ein kurzlebiges Root-Token aus ${T} Schlüsselteilen erzeugt und danach sofort widerrufen."
echo "Jede verwahrende Person gibt ihren Teil verdeckt ein (die Eingabe wird nicht angezeigt und nicht gespeichert)."
echo

# laufenden Vorgang verwerfen, neuen beginnen (OTP verschlüsselt das Ergebnis, nur dieses Skript kennt es)
bao operator generate-root -cancel >/dev/null 2>&1 || true
init="$(bao operator generate-root -init -format=json)"
GEN_STARTED=1
NONCE="$(jq -r '.nonce' <<<"$init")"
OTP="$(jq -r '.otp' <<<"$init")"
unset init
[[ -n "$NONCE" && -n "$OTP" && "$OTP" != null ]] || { echo "OpenBao hat keinen Einmalschlüssel geliefert (generate-root -init)."; exit 1; }

ENCODED=""
while [[ -z "$ENCODED" ]]; do
  prog="$(bao operator generate-root -status -format=json | jq -r '"\(.progress) von \(.required)"')"
  read -rsp "Schlüsselteil eingeben (Fortschritt ${prog}, leer = abbrechen): " share; echo
  [[ -n "$share" ]] || { echo "Abgebrochen. Es wurde nichts geändert."; exit 1; }
  if ! out="$(printf '%s' "$share" | bao operator generate-root -nonce="$NONCE" -format=json - 2>/dev/null)"; then
    unset share
    echo "✗ Teil wurde abgelehnt (falsch oder schon eingegeben)."; continue
  fi
  unset share
  [[ "$(jq -r '.complete' <<<"$out")" == "true" ]] && ENCODED="$(jq -r '.encoded_token // .encoded_root_token' <<<"$out")"
done
unset out
ROOT_TOKEN="$(printf '%s' "$ENCODED" | bao operator generate-root -decode=- -otp="$OTP" -format=json | jq -r '.token')"
unset ENCODED OTP GEN_STARTED
[[ -n "$ROOT_TOKEN" && "$ROOT_TOKEN" != null ]] || { ROOT_TOKEN=""; echo "Root-Token konnte nicht entschlüsselt werden."; exit 1; }

current="$(bao_root read -format=json auth/approle/role/werkbank | jq -r '.data.token_policies | join(",")')"
if [[ "$MODE" == add ]]; then
  echo "→ Policy werkbank-seal (nur sys/seal und Selbstauskunft) …"
  printf '%s\n%s\n' \
    'path "sys/seal" { capabilities = ["update", "sudo"] }' \
    'path "sys/capabilities-self" { capabilities = ["update"] }' | bao_root policy write werkbank-seal - >/dev/null
  if [[ ",${current}," != *",werkbank-seal,"* ]]; then
    bao_root write auth/approle/role/werkbank token_policies="${current:+${current},}werkbank-seal" >/dev/null
  fi
  echo "✓ Die Werkbank darf OpenBao jetzt versiegeln (Knopf „Versiegeln“ auf der Vault-Seite, nur Admins mit Vault-Code)."
  echo "  Sofort wirksam nach: sudo werkbank-ctl restart backend"
else
  echo "→ Entziehe werkbank-seal …"
  newp="$(tr ',' '\n' <<<"$current" | grep -vx 'werkbank-seal' | paste -sd, -)"
  bao_root write auth/approle/role/werkbank token_policies="${newp:-werkbank-tresor}" >/dev/null
  bao_root policy delete werkbank-seal >/dev/null || true
  echo "✓ Versiegeln über die Oberfläche ist in OpenBao nicht mehr erlaubt (bestehende Tokens laufen nach max. 4 h ab; sofort: Backend neu starten)."
fi
