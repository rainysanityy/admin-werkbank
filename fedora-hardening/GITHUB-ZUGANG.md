# GitHub-Zugang der Server per Deploy-Key

`logserver` und `keycloak` sind **privat**; `servicerequest` und `admin-werkbank` bleiben öffentlich (CI-Minuten sind bei
öffentlichen Repos frei) und lassen sich weiter per HTTPS klonen. Für private Repos holen sich Server Updates nur mit einem **Deploy-Key**: ein SSH-Schlüssel, der in GitHub an genau
**ein** Repository gebunden ist und dort nur **lesen** darf. Fällt ein Server weg, wird nur sein Schlüssel gelöscht.

Das Skript [`scripts/github-zugang.sh`](scripts/github-zugang.sh) (identische Kopie in allen vier Repos) erledigt
die Arbeit auf dem Server.

## Welcher Server braucht welchen Schlüssel?

| Server | Repository | Konto mit dem Klon | Ordner |
|---|---|---|---|
| Portal | `servicerequest` | Dienstkonto `srp` | `/srv/srp/app` (Updates: `git pull`, `scripts/update.sh`, `scripts/fetch-prebuilt.sh`) |
| Portal | `servicerequest` | Admin-Konto (nur falls dort noch ein Klon zum Härten liegt) | `~/servicerequest` |
| Werkbank / Bastion 1 / Bastion 2 | `admin-werkbank` | Admin-Konto, das `install.sh` aufruft | `~/admin-werkbank` |
| Log-Server | `logserver` | Admin-Konto | `~/logserver` (nur wenn per git statt Paket) |
| Keycloak knoten1/knoten2/zeuge | `keycloak` | Admin-Konto | `~/keycloak` (nur wenn per git statt Paket) |

Je **Server und Repository ein Schlüssel**. Ein Schlüssel kann in GitHub nicht für zwei Repos eingetragen werden;
deshalb bekommt jedes Repo in `~/.ssh/config` einen eigenen Namen (`github-servicerequest`, `github-admin-werkbank`, …).
Server, die per Paket (`tar.gz`) installiert werden, brauchen keinen Schlüssel.

## Reihenfolge (kein Server verliert den Zugang)

1. **Skript auf den Server holen** – solange das Repo noch öffentlich ist, reicht `git pull`.
2. **Auf jedem Server einrichten** (unten), Deploy-Key in GitHub eintragen, Test läuft automatisch.
3. Erst wenn alle Server `git fetch` über SSH schaffen: **Repo auf privat stellen**
   (*Repo → Settings → General → Danger Zone → Change visibility → Make private*).
4. Danach auf jedem Server einmal `git pull` als Kontrolle.

## Einrichtung auf einem Server

Einmalig als Admin (Fedora): `ncat` für den Weg über den Proxy.

```bash
sudo dnf -y install nmap-ncat
```

**Werkbank / Bastion** (Klon im eigenen Admin-Konto):

```bash
cd ~/admin-werkbank && git pull
fedora-hardening/scripts/github-zugang.sh einrichten ~/admin-werkbank
```

**Portal** (Klon gehört dem Dienstkonto `srp`):

```bash
sudo -u srp -s
cd /srv/srp/app && git pull
fedora-hardening/scripts/github-zugang.sh einrichten /srv/srp/app
exit
```

Das Skript

1. erzeugt `~/.ssh/github_<repo>_ed25519` (Ed25519, ohne Passphrase, nur Lesezugriff in GitHub),
2. schreibt in `~/.ssh/config` den Block `Host github-<repo>` → `ssh.github.com`, Port **443**, über den Proxy
   (`ProxyCommand ncat --proxy … --proxy-type http`, Proxy aus `git config http.proxy` bzw. `/etc/dnf/dnf.conf`),
3. hinterlegt GitHubs Host-Schlüssel fest in `~/.ssh/known_hosts_github`
   (Ed25519 `SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU`, ECDSA `SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM`),
4. zeigt den öffentlichen Schlüssel und wartet auf Enter.

Jetzt in GitHub eintragen: `https://github.com/rainysanityy/<repo>/settings/keys` → **Add deploy key**,
Titel z. B. `portal (srp)`, Schlüssel einfügen, **„Allow write access“ nicht ankreuzen** → *Add key*.
Dann Enter: Das Skript testet mit `git ls-remote` und stellt **erst bei Erfolg** `origin` um auf
`git@github-<repo>:rainysanityy/<repo>.git`. Klappt der Test nicht, bleibt alles wie vorher.

Prüfen jederzeit: `fedora-hardening/scripts/github-zugang.sh pruefen <ordner>`.
Ohne Proxy: `--kein-proxy` vor den Befehl; anderer Proxy: `--proxy http://host:port`.

## Neuer Server, wenn das Repo schon privat ist

Das Skript liegt dann noch nicht auf dem Server: per `scp` vom Admin-PC oder einem anderen Server kopieren
(es ist eine einzelne Datei), dann

```bash
./github-zugang.sh klonen rainysanityy/admin-werkbank ~/admin-werkbank
```

Von Hand geht es genauso (Beispiel `admin-werkbank`, Proxy `191.4.3.9:8080`):

```bash
ssh-keygen -t ed25519 -N '' -C "deploy:$(hostname -s):admin-werkbank" -f ~/.ssh/github_admin-werkbank_ed25519
cat >> ~/.ssh/config <<'EOF'
Host github-admin-werkbank
    HostName ssh.github.com
    Port 443
    User git
    HostKeyAlias github.com
    IdentityFile ~/.ssh/github_admin-werkbank_ed25519
    IdentitiesOnly yes
    ProxyCommand ncat --proxy 191.4.3.9:8080 --proxy-type http %h %p
EOF
chmod 600 ~/.ssh/config
cat ~/.ssh/github_admin-werkbank_ed25519.pub      # in GitHub als Deploy-Key (nur lesen) eintragen
ssh -T github-admin-werkbank                       # Fingerabdruck mit SHA256:+DiY3wvv… vergleichen, dann "yes"
git clone git@github-admin-werkbank:rainysanityy/admin-werkbank.git
```

Vorhandenen Klon von Hand umstellen: `git remote set-url origin git@github-<repo>:rainysanityy/<repo>.git`.

## Wenn es nicht klappt

| Meldung | Ursache / Abhilfe |
|---|---|
| `Permission denied (publickey)` / `Repository not found` | Schlüssel nicht oder im falschen Repo eingetragen. |
| `Host key verification failed` | Der Proxy bricht die Verbindung auf (TLS-Inspektion). Ausnahme für `ssh.github.com:443` beim Proxy-Betrieb beantragen. |
| `Proxy returned status code 403`, `kex_exchange_identification`, `Connection closed` | Proxy lässt `CONNECT ssh.github.com:443` nicht zu oder erwartet TLS → Freigabe für `ssh.github.com:443` (ohne TLS-Inspektion) beantragen. |
| `ncat: command not found` | `sudo dnf -y install nmap-ncat` |

**Ausweichweg ohne SSH:** HTTPS mit einem *Fine-grained Personal Access Token* (*Settings → Developer settings →
Fine-grained tokens*: nur dieses eine Repository, *Contents: Read-only*, mit Ablaufdatum). Läuft über denselben
Proxy wie bisher, muss aber vor Ablauf erneuert werden.

## Schlüssel entziehen

Server außer Betrieb oder Schlüssel kompromittiert: in GitHub unter *Settings → Deploy keys* den Eintrag löschen
(Titel = Servername). Auf dem Server `~/.ssh/github_<repo>_ed25519*` und den Block in `~/.ssh/config` entfernen.

## Was sich beim Umstellen auf privat sonst ändert

* **GitHub Actions** zählen bei privaten Repos gegen das Minuten-Kontingent des Kontos (GitHub Free: 2.000 Minuten
  im Monat). Ist es aufgebraucht, laufen CI und damit der Branch `prebuilt` (fertige Bündel für das Portal) bis
  Monatsende nicht mehr.
* Die CI-Plaketten im README zeigen nur noch angemeldeten Personen mit Zugriff den Status.
* Wer bisher ohne Konto geklont hat (z. B. Test-VMs, WSL-Demo), braucht ebenfalls einen Schlüssel oder ein Token.
