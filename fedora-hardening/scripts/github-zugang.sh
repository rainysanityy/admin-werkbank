#!/usr/bin/env bash
# =============================================================================
# github-zugang.sh – Zugriff eines Servers auf ein privates GitHub-Repository
# per SSH-Deploy-Key (nur lesend, nur dieses eine Repository).
#
# Ein Deploy-Key gilt in GitHub für genau EIN Repository. Pro Server und Repo
# entsteht deshalb ein eigener Schlüssel und in ~/.ssh/config ein eigener
# Host-Alias "github-<repo>". Verbindung über ssh.github.com:443 (geht auch
# dort, wo nur 443 nach außen offen ist), über den Proxy per ncat (HTTP CONNECT).
# GitHubs Host-Schlüssel sind fest hinterlegt (kein "Trust on first use").
#
# Als das Konto ausführen, dem der Klon gehört (NICHT als root), z. B.:
#   ./github-zugang.sh einrichten ~/admin-werkbank                  # vorhandener Klon
#   sudo -u srp /usr/local/bin/github-zugang.sh klonen rainysanityy/servicerequest /srv/srp/app   # Portal-Dienstkonto
#   ./github-zugang.sh klonen rainysanityy/logserver ~/logserver    # neuer Server
#   ./github-zugang.sh pruefen ~/admin-werkbank
#
# Ablauf "einrichten":
#   1. Schlüssel ~/.ssh/github_<repo>_ed25519 erzeugen (falls nicht vorhanden)
#   2. ~/.ssh/config (Block "github-<repo>") und ~/.ssh/known_hosts_github schreiben
#   3. öffentlichen Schlüssel anzeigen – in GitHub eintragen:
#      Repo → Settings → Deploy keys → Add deploy key, "Allow write access" AUS
#   4. Verbindung testen (git ls-remote), erst dann origin auf SSH umstellen
#
# Optionen (vor dem Befehl): --proxy http://host:port   (sonst aus git/dnf.conf)
#                            --kein-proxy               (direkt verbinden)
#                            --ja                       (nicht auf Enter warten)
# =============================================================================
set -euo pipefail

die()  { echo "FEHLER: $*" >&2; exit 1; }
info() { echo "==> $*"; }

PROXY=""; PROXY_SET=no; YES=no
while [[ $# -gt 0 ]]; do
  case "$1" in
    --proxy) PROXY="${2:-}"; PROXY_SET=yes; shift 2 ;;
    --kein-proxy) PROXY=""; PROXY_SET=yes; shift ;;
    --ja) YES=yes; shift ;;
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    *) break ;;
  esac
done
CMD="${1:-}"; shift || true

[[ $(id -u) -eq 0 ]] && die "nicht als root ausführen – als Eigentümer des Klons (z. B. 'sudo -u srp $0 …')."
command -v git >/dev/null || die "git fehlt: sudo dnf -y install git"
command -v ssh >/dev/null || die "ssh fehlt: sudo dnf -y install openssh-clients"

HOME_DIR="$(getent passwd "$(id -un)" | cut -d: -f6)"
[[ -n "$HOME_DIR" && -d "$HOME_DIR" ]] || die "Heimatverzeichnis von $(id -un) nicht gefunden."
SSH_DIR="$HOME_DIR/.ssh"
KNOWN="$SSH_DIR/known_hosts_github"
CONF="$SSH_DIR/config"

# Proxy ermitteln: --proxy > git http.proxy > /etc/dnf/dnf.conf (von harden.sh gesetzt)
if [[ $PROXY_SET == no ]]; then
  PROXY="$(git config --get http.proxy 2>/dev/null || true)"
  [[ -z "$PROXY" && -r /etc/dnf/dnf.conf ]] && PROXY="$(sed -n 's/^proxy *= *//p' /etc/dnf/dnf.conf | head -1)"
fi
PROXY_HP=""
if [[ -n "$PROXY" ]]; then
  PROXY_HP="${PROXY#*://}"; PROXY_HP="${PROXY_HP%/}"; PROXY_HP="${PROXY_HP##*@}"
  [[ "$PROXY_HP" =~ ^[A-Za-z0-9._-]+:[0-9]{2,5}$ ]] || die "Proxy '$PROXY' nicht verstanden (erwartet http://host:port)."
  command -v ncat >/dev/null || die "Für den Proxy wird ncat gebraucht: sudo dnf -y install nmap-ncat"
fi

# Repo-Namen aus einer GitHub-URL (https oder ssh, auch Alias) holen: owner/repo
slug_from_url() {
  local u="$1"
  u="${u%.git}"; u="${u%/}"
  case "$u" in
    https://*github.com/*) u="${u#*github.com/}" ;;
    git@*:*)               u="${u#*:}" ;;
    ssh://*github*/*)      u="${u#ssh://}"; u="${u#*/}" ;;
    *) return 1 ;;
  esac
  [[ "$u" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || return 1
  echo "$u"
}

setup_ssh() {   # $1 = owner/repo
  local slug="$1" repo="${1#*/}" alias key tmp
  alias="github-$repo"; key="$SSH_DIR/github_${repo}_ed25519"
  install -d -m 0700 "$SSH_DIR"

  # GitHubs veröffentlichte Host-Schlüssel (docs.github.com → "GitHub's SSH key fingerprints"):
  #   SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU (Ed25519)
  #   SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM (ECDSA)
  cat > "$KNOWN" <<'EOF'
github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl
github.com ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=
EOF
  chmod 0600 "$KNOWN"

  if [[ ! -f "$key" ]]; then
    info "Erzeuge Schlüssel $key"
    ssh-keygen -q -t ed25519 -N '' -C "deploy:$(hostname -s):$(id -un):$repo" -f "$key"
  else
    info "Schlüssel $key ist schon vorhanden – wird weiterverwendet."
  fi

  # Block für diesen Alias in ~/.ssh/config ersetzen (alles andere bleibt)
  touch "$CONF"; chmod 0600 "$CONF"
  tmp="$(mktemp "$SSH_DIR/.config.XXXXXX")"
  awk -v b="# >>> $alias (github-zugang.sh)" -v e="# <<< $alias" '
    $0==b {skip=1; next} $0==e {skip=0; next} !skip {print}' "$CONF" > "$tmp"
  {
    echo "# >>> $alias (github-zugang.sh)"
    echo "Host $alias"
    echo "    HostName ssh.github.com"
    echo "    Port 443"
    echo "    User git"
    echo "    HostKeyAlias github.com"
    echo "    UserKnownHostsFile $KNOWN"
    echo "    StrictHostKeyChecking yes"
    echo "    IdentityFile $key"
    echo "    IdentitiesOnly yes"
    echo "    ServerAliveInterval 30"
    [[ -n "$PROXY_HP" ]] && echo "    ProxyCommand ncat --proxy $PROXY_HP --proxy-type http %h %p"
    echo "# <<< $alias"
  } >> "$tmp"
  mv -f "$tmp" "$CONF"; chmod 0600 "$CONF"
  command -v restorecon >/dev/null && restorecon -R "$SSH_DIR" 2>/dev/null || true

  echo
  echo "--------------------------------------------------------------------------"
  echo " In GitHub eintragen:  https://github.com/$slug/settings/keys  → Add deploy key"
  echo "   Title:  $(hostname -s) ($(id -un))"
  echo "   Key:    $(cat "$key.pub")"
  echo "   \"Allow write access\" NICHT ankreuzen."
  echo "--------------------------------------------------------------------------"
}

test_access() {   # $1 = owner/repo
  local slug="$1" url="git@github-${1#*/}:$1.git" out
  if out="$(GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=20" git ls-remote "$url" HEAD 2>&1)"; then
    info "Zugriff per SSH klappt ($url)."
    return 0
  fi
  echo "$out" >&2
  case "$out" in
    *"Permission denied"*|*"Repository not found"*|*"not appear to be a git repository"*)
      echo "    → Schlüssel noch nicht (oder im falschen Repo) als Deploy-Key eingetragen." >&2 ;;
    *"Host key verification failed"*|*"REMOTE HOST IDENTIFICATION"*)
      echo "    → Host-Schlüssel passt nicht. Bricht der Proxy TLS auf (TLS-Inspektion)? Dann Ausnahme für ssh.github.com:443 nötig." >&2 ;;
    *"kex_exchange_identification"*|*"Connection closed"*|*"Connection reset"*|*"timed out"*|*"Proxy"*|*"ncat"*)
      echo "    → Verbindung zu ssh.github.com:443 scheitert. Proxy lässt CONNECT/SSH nicht durch (TLS-Inspektion?) –" >&2
      echo "      Ausnahme für ssh.github.com:443 beim Proxy-Betreiber erfragen." >&2 ;;
  esac
  return 1
}

wait_enter() {
  [[ $YES == yes ]] && return 0
  [[ -t 0 ]] || return 0
  read -r -p "Deploy-Key in GitHub eingetragen? Weiter mit Enter (Strg+C bricht ab) " _
}

case "$CMD" in
  einrichten)
    dir="${1:-.}"
    git -C "$dir" rev-parse --git-dir >/dev/null 2>&1 || die "$dir ist kein git-Klon."
    url="$(git -C "$dir" remote get-url origin)"
    slug="$(slug_from_url "$url")" || die "origin ($url) ist keine GitHub-Adresse."
    setup_ssh "$slug"
    wait_enter
    test_access "$slug" || die "origin bleibt unverändert ($url). Nach dem Beheben erneut aufrufen."
    new="git@github-${slug#*/}:$slug.git"
    git -C "$dir" remote set-url origin "$new"
    info "origin: $url → $new"
    git -C "$dir" fetch -q origin && info "git fetch über SSH erfolgreich. Fertig."
    ;;
  klonen)
    slug="${1:-}"; dir="${2:-}"
    [[ "$slug" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && -n "$dir" ]] || die "Aufruf: $0 klonen <owner>/<repo> <zielordner>"
    # ein leerer Ordner ist erlaubt (harden.sh legt z. B. /srv/srp/app schon an)
    [[ ! -e "$dir" || ( -d "$dir" && -z "$(ls -A "$dir")" ) ]] || die "$dir existiert schon und ist nicht leer."
    setup_ssh "$slug"
    wait_enter
    test_access "$slug" || die "Klonen nicht möglich – siehe oben."
    git clone "git@github-${slug#*/}:$slug.git" "$dir"
    ;;
  pruefen)
    dir="${1:-.}"
    url="$(git -C "$dir" remote get-url origin)"
    slug="$(slug_from_url "$url")" || die "origin ($url) ist keine GitHub-Adresse."
    echo "origin: $url"
    [[ "$url" == git@github-* ]] || echo "Hinweis: origin nutzt noch nicht den Deploy-Key – '$0 einrichten $dir'."
    test_access "$slug"
    ;;
  *)
    sed -n '2,30p' "$0"; exit 1 ;;
esac
