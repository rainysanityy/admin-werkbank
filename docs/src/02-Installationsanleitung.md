---
title: "Installationsanleitung"
subtitle: "Admin-Werkbank – Erstinstallation auf AlmaLinux 10 mit rootless Podman"
version: "1.5"
date: "Dezember 2026"
classification: "Intern"
audience: "IT-Betrieb, Linux-Administration"
---

# Überblick

Diese Anleitung führt von einem frisch installierten AlmaLinux 10 (Minimal), bei dem nur der Proxy für `dnf` eingerichtet ist, zur betriebsbereiten Werkbank. Die meiste Arbeit erledigt das Installationsskript `install/werkbank-install.sh`; von Hand bleiben die Konfigurationsdatei, Keycloak, OpenBao (mit den Schlüsselverwahrenden) und das Backup. Reine Arbeitszeit etwa eine Stunde, dazu 20–40 Minuten Laufzeit des Skripts.

| Schritt | Inhalt | Dauer |
|---|---|---|
| 1 | Vorbereiten: Admin-Konto mit SSH-Schlüssel, DNS, Firewall, Zertifikate | 15 min |
| 2 | Repository klonen | 5 min |
| 3 | `sudo ./install.sh` starten, Fragen beantworten | 10 min |
| 4 | Installation läuft (Härtung, Podman, Werkbank) | 20–40 min Laufzeit |
| 5 | Keycloak einrichten | 5 min |
| 6 | OpenBao mit den Schlüsselverwahrenden | 20 min |
| 7 | Backup | 10 min |
| 8 | Neustart, OpenBao entsperren, Prüfung | 10 min |
| 9 | Abnahme | 30 min |

Nach Schritt 8 läuft die Werkbank, Schritt 9 ist die Abnahme. Was darüber hinausgeht, steht im Kapitel *Weitere Funktionen einrichten*: die Kopplung mit dem Service-Portal, Patch-Agenten, Web-SSH, Web-RDP, die Schutzmaßnahmen des Hosts und der Betrieb auf zwei Knoten. Anhang A beschreibt dieselben Schritte ohne Installationsskript (zum Nachvollziehen oder bei Fehlern), Anhang B alle Einstellungen der `.env`, Anhang C den Umzug einer bisherigen Werkbank von Fedora mit Docker.

::: info
Soll die Werkbank auf zwei Knoten laufen, vor Schritt 3 den Abschnitt *Bastion-Cluster* lesen: Die Angaben dazu gehören in die Konfigurationsdatei, bevor die Installation startet.
:::

![Architektur](img/architektur.svg)

# Voraussetzungen

| Bereich | Anforderung |
|---|---|
| Server | Eigene VM, **nicht** der Portal-Server. 4 vCPU, 8 GB RAM, 40 GB Systemplatte und 100 GB für Daten (`/srv`, `/home`). Ohne Web-RDP genügen 2 vCPU, 4 GB RAM und 60 GB für Daten. CPU mindestens x86-64-v3 (vSphere-EVC „Haswell“ oder neuer). AlmaLinux 10 (Minimal), Fedora 41+ wird übergangsweise noch unterstützt. |
| Sicherung und Aufzeichnungen | SSH-/RDP-Aufzeichnungen liegen in der Datenbank und damit in **jeder** täglichen Sicherung. Die 100 GB reichen mit VM-Sicherung (`BACKUP_MODE=vm`) oder mit `RECORDING_MAX_MB=2048`. Rechnung: Betriebskonzept, *Kapazität und Performance*. |
| Speicher | LUKS2 für `/srv` und Swap (oder Swap aus), getrennte Mountpoints `/var/log`, `/var/log/audit`, `/home`. |
| Netz | DNS-Name (z. B. `werkbank.example.local`), feste IP im Admin-Netz. |
| Firewall | Eingehend 443 aus dem Admin-Netz, SSH aus dem Admin-Netz. Ausgehend: Keycloak des Portals (443), Paketquellen, und alle Ziele, die überwacht werden sollen. |
| Keycloak | Admin-Zugang zum Realm `itportal` des Service-Portals. |
| PKI | Serverzertifikat für den DNS-Namen, Kette der internen CA. |
| Werkzeuge | keine; `jq`, `age`, Podman usw. installiert das Skript. Nur der Proxy für `dnf` muss eingerichtet sein. |
| Personen | Fünf Verwahrende für die OpenBao-Schlüsselteile (siehe Kryptokonzept). |

# Schritt 1 – Vorbereiten

Auf dem Server (Konsole oder SSH, mit dem Konto aus der AlmaLinux-Installation):

1. **Persönliches Admin-Konto mit SSH-Schlüssel.** Nach der Härtung ist SSH nur noch mit Schlüssel möglich; das Skript bricht ab, wenn ein Konto aus `ADMIN_USERS` keinen Schlüssel hat.
   ```bash
   sudo useradd -m -G wheel vorname.nachname      # falls noch nicht vorhanden
   sudo passwd vorname.nachname                   # Kennwort für sudo
   # vom eigenen Rechner aus:
   ssh-copy-id -i ~/.ssh/id_ed25519.pub vorname.nachname@<server>
   ```
   Danach testen, dass `ssh vorname.nachname@<server>` ohne Kennwortabfrage klappt und `sudo -v` geht.
2. **Konsolenzugang** (VM-Konsole) für den Notfall bereithalten.
3. **DNS:** Der Name der Werkbank (z. B. `werkbank.example.local`) zeigt auf die IP des Servers.
4. **Firewall im Netz:**
   * eingehend zum Server: TCP 443 (und 80, leitet auf 443 um) aus dem Admin-Netz, TCP 22 aus dem Admin-Netz,
   * ausgehend vom Server: der Proxy (Container-Images und npm-Pakete werden darüber geladen: `registry-1.docker.io`, `auth.docker.io`, `production.cloudflare.docker.com`, `quay.io` mit `*.quay.io`, `registry.npmjs.org`, `dl-cdn.alpinelinux.org`, für `dnf` die AlmaLinux- und EPEL-Spiegel), der Keycloak des Portals (TCP 443) und alle Ziele, die überwacht werden sollen.
5. **Zertifikate:** Die CA-Kette der Bw-PKI (PCA3), mit der das Keycloak des Portals signiert ist, ist mitgeliefert (`install/ca/bw-pki-pca3.pem`, Fingerabdrücke in `install/ca/README.md`). Zusätzlich nur bei Bedarf: weitere CAs als PEM (z. B. die der TLS-Inspektion des Proxys) und – falls schon vorhanden – Serverzertifikat und Schlüssel für den Werkbank-Namen als PEM. Ohne Serverzertifikat erzeugt das Skript ein vorläufiges; das echte lässt sich später in der Werkbank als `.p12` hochladen.
6. **Keycloak des Portals:** Ein Master-Admin-Konto muss bereitstehen. Der Portal-Proxy muss `/auth/admin` und `/auth/realms/master` von der IP der Werkbank zulassen (`ADMIN_ALLOW_CIDR` im Portal, Standard `all`).

# Schritt 2 – Repository klonen

```bash
sudo dnf -y install git
git -c http.proxy="$(sed -n 's/^proxy *= *//p' /etc/dnf/dnf.conf)" \
    clone https://github.com/rainysanityy/admin-werkbank.git
cd admin-werkbank
```

Der Proxy wird hier nur für diesen einen Befehl aus `/etc/dnf/dnf.conf` übernommen; danach richtet ihn die Installation für git, curl und Podman dauerhaft ein. Wird das Repository einmal privat gestellt, holt der Server es mit einem nur lesenden **Deploy-Key**: `fedora-hardening/scripts/github-zugang.sh`, Anleitung in `fedora-hardening/GITHUB-ZUGANG.md`. Ohne GitHub-Zugang vom Server geht es auch mit dem Paket aus `./scripts/make-release.sh` (`scp`, `sha256sum -c`, `tar xzf`, dann wie unten).

# Schritt 3 – Installation starten

```bash
sudo ./install.sh
```

`install.sh` fragt die Angaben ab und schlägt passende Werte vor (Enter übernimmt den Vorschlag):

| Frage | Vorschlag / Beispiel |
|---|---|
| Name der Werkbank im DNS | `hostname -f` des Servers |
| Adresse des Service-Portals | z. B. `https://portal.example.local` (ohne `/auth`) |
| Keycloak-Realm | `itportal` |
| Admin-Konten mit SSH-Schlüssel | das Konto, mit dem `sudo` aufgerufen wurde; ohne Schlüssel bricht es mit Hinweis ab |
| Netz für SSH / für den Browser | das Netz der Server-IP, z. B. `10.10.0.0/24`; `all` = alle |
| Interne Ziele ohne Proxy | Domäne des Servers und die privaten Netze |
| Weitere CA-Datei | erste eigene Datei unter `/etc/pki/ca-trust/source/anchors/`, sonst leer. Die Bw-PKI-Kette (PCA3) ist mitgeliefert und muss hier nicht angegeben werden. |
| Serverzertifikat und Schlüssel | leer = vorläufig selbstsigniert (später als `.p12` in der Werkbank tauschen) |
| Interne Zeitserver | z. B. die Domänencontroller; ohne erreichbare Zeitquelle warnt die Installation |
| age-Schlüssel fürs Backup | leer = später (Schritt 7) |
| TLS-Inspektion im Proxy, RSA-2048 | nur mit *j* beantworten, wenn das zutrifft |

Nach der Zusammenfassung und *J* speichert es die Angaben in `/root/werkbank-install.conf` und startet die Installation (Schritt 4). Wird `install.sh` erneut aufgerufen, nimmt es die gespeicherten Angaben (`--neu` fragt neu). Kennwörter werden dabei nicht abgefragt; alle Secrets erzeugt die Installation selbst.

Ohne Rückfragen geht es mit einer ausgefüllten Vorlage: `install/install.conf.example` nach `/root/werkbank-install.conf` kopieren, anpassen, `sudo ./install/werkbank-install.sh /root/werkbank-install.conf`.

# Schritt 4 – Was die Installation macht

`install.sh` startet `install/werkbank-install.sh`. Das Skript arbeitet acht Schritte ab und zeigt jeden mit Nummer an:

1. **Vorprüfung:** AlmaLinux 10 (oder Fedora), Konfiguration, SSH-Schlüssel der Admins.
2. **Proxy:** übernimmt `proxy=` aus `/etc/dnf/dnf.conf` und setzt ihn für curl, git und Podman (Image-Pulls und Builds des Dienstkontos).
3. **Interne CA** in den Vertrauensspeicher: immer die mitgelieferte Bw-PKI-Kette (`/etc/pki/ca-trust/source/anchors/werkbank-bw-pki-pca3.pem`, abschaltbar mit `BW_PKI_CA=0`) und zusätzlich `CA_FILE`, falls gesetzt. Läuft auch bei `--update`. Über `CA_BUNDLE` vertrauen damit Backend (`NODE_EXTRA_CA_CERTS`) und `keycloak-setup.sh` dem Keycloak des Portals; die TLS-Prüfung bleibt immer eingeschaltet. Danach prüft das Skript die Zertifikate von Docker Hub, Quay und npm: Bricht der Proxy TLS auf, nennt es den Aussteller (dessen CA gehört in die CA-Datei). Haben die Zertifikate RSA-Schlüssel unter 3072 Bit (TLS-Inspektion), setzt es die dokumentierte Ausnahme `CRYPTO_MIN_RSA=2048`, weil die BSI-Crypto-Policy sonst curl, dnf und git sperrt. Dann Test, ob Docker Hub, Quay, npm und Keycloak erreichbar sind. Bricht ab, bevor etwas geändert wird, wenn das Internet über den Proxy nicht geht.
4. **Härtung** mit `fedora-hardening/scripts/harden.sh` (SELinux, SSH nur mit Schlüssel, firewalld-Zone `werkbank`, auditd, AIDE, automatische Sicherheitsupdates, Kernel-Parameter, Dienstkonto `werkbank` mit rootless Podman, Backup-Timer, stündlicher Härtungsbericht). Dauert 5–15 Minuten.
5. **Anwendung** nach `/srv/werkbank/app`, Eigentümer `werkbank`; installiert `werkbank-ctl` (siehe unten).
6. **`.env` und Secrets:** schreibt die Werte aus der Konfiguration in `.env` und erzeugt mit `init-secrets.sh` Datenbank-Kennwörter, Vault-Schlüssel, Protokoll-Schlüssel, SSH- und RDP-Gateway-Token und die OpenBao-CA.
7. **TLS-Zertifikat:** eingespielt (Schlüssel und Name werden geprüft) oder vorläufig selbstsigniert.
8. **Bauen und starten:** `quadlet-ctl build` (Images mit Podman), `quadlet-ctl units` (erzeugt aus `docker-compose.yml` die systemd-Units) und `quadlet-ctl up`, wartet, bis alle Dienste `healthy` sind (`openbao` bleibt bis Schritt 6 absichtlich `unhealthy`).

Am Ende zeigt das Skript die offenen Schritte. Bricht es ab, steht die Ursache in der letzten Zeile; Protokolle unter `/var/log/werkbank-install.log`, `/var/log/werkbank-hardening.log` und `/var/log/werkbank-build.log`. Nach der Korrektur einfach `sudo ./install.sh` erneut starten: Die Härtung läuft nur einmal (erneut mit `--redo-hardening`), alles andere ist wiederholbar und überschreibt keine Secrets.

::: warning
Die SSH-Sitzung während der Installation offen lassen und vor dem Schließen in einem **zweiten** Fenster prüfen, dass die Anmeldung per Schlüssel noch klappt.
:::

**werkbank-ctl.** Das Dienstkonto `werkbank` hat keine Anmelde-Shell. Alle Befehle für die Container laufen deshalb über `sudo werkbank-ctl …` (wechselt nach `/srv/werkbank/app`, setzt die Umgebung von rootless Podman), z. B. `sudo werkbank-ctl status`. Ohne Befehl öffnet es eine Shell als `werkbank`.

**Container als systemd-Dienste (Quadlet).** Die Container laufen mit rootless Podman unter dem Dienstkonto `werkbank`, jeder als eigener systemd-Benutzerdienst `werkbank-<dienst>.service`. `docker-compose.yml` bleibt die Beschreibung der Dienste; `install/quadlet-ctl` erzeugt daraus die Units unter `~werkbank/.config/containers/systemd/werkbank/` und startet nur, was sich geändert hat (OpenBao wird so nicht unnötig versiegelt). Der Proxy nimmt die Ports 8443/8080 per systemd-Socket an, damit nginx die echte Client-IP sieht. Wichtige Befehle:

| Befehl | Wirkung |
|---|---|
| `sudo werkbank-ctl status` | alle Dienste mit Zustand (`healthy`, `starting`, …) |
| `sudo werkbank-ctl logs backend` | Protokoll eines Dienstes (aus dem Journal) |
| `sudo werkbank-ctl restart backend` | Dienst neu starten |
| `sudo werkbank-ctl quadlet-ctl up` | Units neu erzeugen und Geändertes neu starten |
| `sudo werkbank-ctl quadlet-ctl exec db psql …` | Befehl im Container |

Gewohnte Befehle wie `sudo werkbank-ctl docker compose ps|logs|restart|up|exec` werden auf AlmaLinux automatisch übersetzt.

# Schritt 5 – Keycloak einrichten

Am Ende fragt `install.sh`, ob Keycloak gleich eingerichtet werden soll. Später oder erneut:

```bash
sudo /srv/werkbank/app/install/keycloak-setup.sh
```

Das Skript fragt verdeckt nach Master-Admin und Kennwort von Keycloak, nach dem eigenen Anmeldenamen (wird in `/Werkbank-Admins` aufgenommen), ob die Nutzerverwaltung eingerichtet werden soll (empfohlen: *J*) und – falls das Master-Admin-Konto TOTP hat – nach dem aktuellen Einmalcode. Es läuft in einem Node-Container, Node muss nicht installiert sein. Angelegt werden Rollen, Gruppen und Clients wie in Anhang A.6 beschrieben; das Secret der Nutzerverwaltung landet direkt in `secrets/`.

Meldet das Skript `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` oder `self-signed certificate in certificate chain`, kennt der Container die CA des Keycloak-Zertifikats nicht. Das Skript vertraut dem Vertrauensspeicher des Hosts plus der mitgelieferten Bw-PKI-Kette; außerdem `CA_FILE` aus `/root/werkbank-install.conf`. Eine andere CA gibt man als Argument mit (`sudo /srv/werkbank/app/install/keycloak-setup.sh /pfad/kette.pem`) oder trägt sie dauerhaft als `CA_FILE` in `/root/werkbank-install.conf` ein (danach `sudo ./install.sh --update`, damit auch das Backend sie kennt). Welche CA fehlt, zeigt `openssl s_client -connect PORTAL:443 -showcerts </dev/null`.

Meldet das Skript HTTP 403, lässt der Portal-Proxy die IP der Werkbank nicht an die Admin-Schnittstelle: dort `ADMIN_ALLOW_CIDR` erweitern oder `keycloak-client.mjs` auf dem Portal-Server ausführen (Anhang A.6).

Danach `https://WERKBANK_HOSTNAME` aufrufen und anmelden. Zeigt der Browser **421 Misdirected Request**, wurde ein anderer Name aufgerufen als `WERKBANK_HOSTNAME` (z. B. ein DNS-Alias statt `hostname -f`). Die Werkbank antwortet bewusst nur unter einem Namen, weil Keycloak-Client und TLS-Zertifikat daran hängen. Abhilfe: den eingestellten Namen aufrufen (`grep WERKBANK_HOSTNAME /root/werkbank-install.conf`) oder den Namen ändern: in `/root/werkbank-install.conf` eintragen, `sudo ./install.sh --update` (erzeugt das vorläufige Zertifikat für den neuen Namen neu) und `sudo /srv/werkbank/app/install/keycloak-setup.sh` (gleicht den Keycloak-Client auf den neuen Namen ab). Das eigene Konto braucht TOTP in Keycloak, sonst lehnt die Werkbank ab.

# Schritt 6 – OpenBao einrichten

::: warning
Diesen Schritt nur mit den fünf Verwahrenden durchführen. Die Schlüsselteile erscheinen **einmalig** auf dem Bildschirm und werden nirgends gespeichert.
:::

**Über die Oberfläche (empfohlen):** Als Admin anmelden, **Vault** öffnen. Die Karte **OpenBao einrichten** erscheint, solange OpenBao noch nicht eingerichtet ist. Teile und Schwelle prüfen (Standard 5 und 3), eigenen Vault-Code eingeben (falls schon eingerichtet), bestätigen, **OpenBao jetzt einrichten**. Danach zeigt die Seite die Schlüsselteile **einmal** an; jeden Teil der verwahrenden Person übergeben und abhaken, erst dann lässt sich die Anzeige schließen. Kein Neustart nötig; Benutzerhandbuch, Abschnitt „OpenBao einrichten“.

**Auf dem Server (Alternative):**

```bash
sudo werkbank-ctl ./scripts/openbao-init.sh
sudo werkbank-ctl restart backend
```

Beide Wege

1. initialisiert OpenBao mit fünf Schlüsselteilen, von denen drei zum Entsperren nötig sind,
2. entsperrt OpenBao,
3. legt den Transit-Schlüssel `werkbank-tresor` an (abgeleitet, nicht exportierbar, nicht löschbar, jährliche Rotation),
4. legt die AppRoles `werkbank` (nur Ver- und Entschlüsseln; über die Oberfläche zusätzlich Versiegeln) und `werkbank-backup` (nur Snapshot) an,
5. widerruft das Root-Token,
6. zeigt die fünf Schlüsselteile an.

Jede verwahrende Person notiert **ihren** Teil handschriftlich oder druckt ihn aus und legt ihn in einen versiegelten, beschrifteten Umschlag. Die Übergabe wird im Übergabeprotokoll (Kryptokonzept, Anhang) quittiert. Danach Terminal schließen und Verlauf löschen.

Prüfung: In der Werkbank unter **Vault** steht „Geheime Daten werden über OpenBao verschlüsselt“.

# Schritt 7 – Backup einrichten

Auf einem **Offline-Rechner** ein age-Schlüsselpaar erzeugen:

```bash
age-keygen -o werkbank-backup.key      # privater Schlüssel: offline im Tresorschrank, nicht auf dem Server
```

Den öffentlichen Schlüssel (`age1…`) in `/srv/werkbank/app/.env` als `BACKUP_AGE_RECIPIENT` eintragen (`sudo vi /srv/werkbank/app/.env`), falls nicht schon in der Konfiguration. Dann:

```bash
sudo werkbank-ctl ./scripts/backup.sh                    # Probelauf
sudo systemctl enable --now werkbank-backup.timer
```

# Schritt 8 – Neustart und Prüfung

```bash
sudo systemctl reboot                                     # Kernel-Bootparameter der Härtung
# nach dem Neustart, mit drei Schlüsselverwahrenden:
sudo werkbank-ctl ./scripts/openbao-unseal.sh
# einmalig, ebenfalls mit drei Verwahrenden: Versiegeln über die Vault-Seite erlauben
sudo werkbank-ctl ./scripts/openbao-seal-recht.sh
sudo werkbank-ctl status                       # alle Dienste healthy
sudo /srv/werkbank/app/fedora-hardening/scripts/verify.sh # Exit-Code 0, SKIP = bewusst nicht umgesetzt
```

Unter *Einstellungen → Härtung* erscheint spätestens nach einer Stunde der Bericht des Servers.

# Schritt 9 – Abnahme

Die Tabelle deckt auch die optionalen Funktionen ab. Die Zeilen zu Patch-Agent, Web-SSH und Web-RDP gelten erst, wenn die Funktion eingerichtet ist (Kapitel *Weitere Funktionen einrichten*); bis dahin entfallen sie und werden bei der Einrichtung nachgeholt.

| Prüfung | Erwartung |
|---|---|
| `https://WERKBANK_HOSTNAME` aus dem Admin-Netz | Anmeldeseite von Keycloak |
| Aufruf aus einem anderen Netz | keine Verbindung (Firewall) bzw. 403 (`ALLOW_CIDR`) |
| Anmeldung ohne Rolle | „Kein Zugriff auf die Werkbank“, Eintrag `auth.denied` im Protokoll |
| Anmeldung ohne Einmalcode | „Zweiter Faktor erforderlich“ |
| Anmeldung mit Rolle und Einmalcode | Startseite mit Kacheln, Glocke oben rechts |
| *Einstellungen → Nutzer* | Liste der Konten mit Werkbank-Rolle; bei Testkonto Kennwort zurücksetzen → temporäres Kennwort, Eintrag `user.password_reset` |
| *Einstellungen → Härtung* | Bericht vom Server, nicht älter als eine Stunde |
| `https://WERKBANK_HOSTNAME/status` aus dem Nutzernetz | Statusseite ohne Anmeldung, nur Dienste mit öffentlichem Namen |
| Monitor auf `https://WERKBANK_HOSTNAME/healthz` anlegen | nach 1 Minute *Online* |
| Vault öffnen | Sperrbildschirm; nach Einrichtung des TOTP-Codes entsperrt, Restzeit läuft |
| Vault-Eintrag anlegen, anzeigen, löschen | funktioniert, drei Einträge im Protokoll |
| „Sperren“, dann falschen Code 5-mal | „Zu viele Fehlversuche“, Einträge `vault.unlock` (denied) im Protokoll |
| `sudo werkbank-ctl restart openbao` | Vault zeigt „versiegelt“ mit Fortschritt 0 von 3; nach drei Teilen auf der Vault-Seite (oder `openbao-unseal.sh`) wieder bereit |
| `sudo werkbank-ctl ./scripts/backup.sh` | `✓ Backup abgeschlossen (ok)` |
| `sudo /srv/werkbank/app/fedora-hardening/scripts/verify.sh` | Exit-Code 0 |
| Patch-Agent auf einem Testserver, `werkbank-patch-agent` | „gemeldet: …“; Server erscheint unter *Sicherheit → Patch-Stand* |
| Nur mit `PATCH_STRICT_IP=1`: Agent von fremder IP (Token kopiert) | HTTP 403, Eintrag `patch.report` (denied, `ip_mismatch`) im Protokoll |
| SSH-Terminal auf Testserver, danach *Sicherheit → SSH-Sitzungen → Abspielen* | Sitzung läuft; Aufzeichnung abspielbar, Einträge `ssh.session.*` und `ssh.recording.view` |
| RDP auf einen Windows-Testserver (Zertifikat bestätigen), danach *Sicherheit → RDP-Sitzungen → Abspielen* | Desktop erscheint, Tastatur/Maus/Strg+Alt+Entf wirken; Aufzeichnung abspielbar; Einträge `rdp.cert.accept`, `rdp.session.*`, `rdp.recording.view` |
| Gespeichertes RDP-Zertifikat absichtlich falsch (Fingerabdruck in DB ändern) | Dialog zeigt *geändert*, Verbindung erst nach Bestätigung; `rdp.cert.mismatch` im Protokoll |
| UHD: Transponder ausgeben, Verlust melden; Abteilungs-Link als UHD anlegen | Ausgabe im Verlauf, Glocke meldet den Verlust; Link anlegen abgelehnt (HTTP 403) |
| Konto (Test-UHD) unter *Einstellungen → Nutzer* löschen | Anmeldung an Werkbank und Portal nicht mehr möglich; `user.delete` im Protokoll; eigenes Konto und letzter Admin nicht löschbar |
| Testkonto mit Rolle *Extern*, ein Werkzeug und *Server & IPs* (Lesen) freigeben | sieht nur dieses Werkzeug und die Server-Liste ohne Bearbeiten; `/api/team-links` und `/api/stock` antworten 403 |
| Onboarding mit Anmeldename starten, als diese Person anmelden | Onboarding auf der Startseite, nur eigene Schritte abhakbar |
| Abteilungsleitung: *Besprechungen* bearbeiten, *Aufgaben* aus; Besprechung mit Aufgabe anlegen, *Ins Kanban* | Besprechung gespeichert; Übernahme abgelehnt (HTTP 403 `tasks_not_granted`); als Admin übernommen, Karte im Kanban mit Schlagwort *Besprechung* |
| Wartungsfenster für einen Monitor, Dienst stoppen | Monitor zeigt *Wartung*, keine Benachrichtigung |
| Header-Prüfung (z. B. `curl -I`) | HSTS, CSP, `X-Content-Type-Options`, kein `Server`-Versionsstring |

Die Abnahme wird mit Datum und Namen im Betriebskonzept (Anhang „Prüfliste vor Produktivsetzung“) dokumentiert.

# Weitere Funktionen einrichten

Die Abschnitte dieses Kapitels hängen nicht voneinander ab und lassen sich jederzeit nachholen. Kopplung, Patch-Agenten, Web-SSH und Web-RDP sind optional. Die Schutzmaßnahmen im Abschnitt *Anwendungskontrolle, Honeypot und Geheimnisse mit TPM* richtet die Installation von selbst ein; dort steht, was danach zu tun ist. Der *Bastion-Cluster* ist eine eigene Art der Installation und wird vor Schritt 3 entschieden.

## Kopplung mit dem Service-Portal

Standardmäßig **aus**. Die Kopplung erlaubt dem Portal (Pull-Modell, kein Datenbankzugriff):

* dem UHD in der Support-Übersicht und im Ticket zu zeigen, welche Artikel leer oder unter Mindestbestand sind,
* aus einem Ticket ein Gerät oder eine Menge auszubuchen (idempotent über die Ticket-Referenz, im Journal mit Ticketnummer und `portal:<Anmeldename>`),
* die Fehlzeiten aus *Anwesenheit & Vertretung* für die Terminbuchung beim UHD zu lesen: nur Tage, an denen jemand nicht vor Ort ist (abwesend oder mobil), ohne Art, Bezeichnung oder Bemerkung,
* das TLS-Zertifikat aus dem Vault der Werkbank zu empfangen: **die Werkbank rollt es selbst aus** (Push an `/api/integration/werkbank/tls` des Portals). Dafür braucht es nur den Empfang im Portal, nicht die übrige Kopplung.

Das Portal nutzt dazu ein eigenes Dienstkonto, das **nur** `/api/integration/` erreicht, und nur von der IP des Portal-Servers; Personen können diesen Pfad nicht nutzen.

**Einschalten – zwei Skripte, eins je Server:**

1. **Werkbank** (nach `git pull && sudo ./install.sh --update`):

   ```bash
   sudo /srv/werkbank/app/install/portal-kopplung.sh
   ```

   Fragt die IP des Portal-Servers (Vorschlag: IP des Keycloak-Hosts), setzt `INTEGRATION_ENABLED=1` und `INTEGRATION_ALLOW_CIDR=<IP>/32`, legt über `install/keycloak-setup.sh` den vertraulichen Client `servicerequest-werkbank` mit der Rolle `werkbank-integration` an (einmal Master-Admin-Kennwort und Einmalcode), startet Backend und Proxy neu und zeigt am Ende das **Client-Secret** und, ob das Portal dem Zertifikat der Werkbank vertrauen kann (bei selbstsigniertem Zertifikat liegt die nötige Datei unter `/root/werkbank-ca-fuer-portal.pem`).

2. **Portal** (als `srp` in `/srv/srp/app`, Portal auf aktuellem Stand):

   ```bash
   ./scripts/werkbank-kopplung.sh
   ```

   Fragt Adresse der Werkbank, Client-Secret (verdeckt) und CA-Datei, prüft die Verbindung und schaltet die Kopplung ein. Am Ende steht „Backend erreicht die Werkbank: n Lagerartikel gelesen“.

3. TLS-Zertifikat: Die Frage im Portal-Skript „TLS-Zertifikat des Portals von der Werkbank ausrollen lassen?“ mit *J* beantworten (Standard). Nur den Empfang einschalten, ohne die übrige Kopplung: `./scripts/werkbank-kopplung.sh --zertifikat` (fragt Adresse und IP der Werkbank). Danach genügt es, das neue Portal-Zertifikat in der Werkbank in den Vault zu laden (Benutzerhandbuch, „Zertifikat automatisch ausrollen“).

   Voraussetzungen: In der Werkbank ist die Nutzerverwaltung eingerichtet (Client `werkbank-admin-api`, `secrets/werkbank_kc_admin_secret`) – mit dessen Token meldet sich die Werkbank beim Portal an. Das Portal nimmt nur Tokens dieses Clients aus seinem Realm an und nur von `WERKBANK_PUSH_ALLOW_CIDR` (IP der Werkbank). Die Werkbank erreicht das Portal unter dem Ursprung von `OIDC_ISSUER` (anders: `CERT_PORTAL_URL`) und vertraut seinem Zertifikat über den CA-Speicher des Servers.

   | Einstellung (Werkbank `.env`) | Standard | Wirkung |
   |---|---|---|
   | `CERT_AUTO_ROLLOUT` | `1` | neues Zertifikat mit passendem Hostnamen automatisch zuweisen und ausrollen |
   | `CERT_PORTAL_PUSH` | `1` | Push an das Portal (`0` = Portal holt selbst ab, alter Weg) |
   | `CERT_PORTAL_URL` | Ursprung von `OIDC_ISSUER` | Adresse des Portals |
   | `CERT_VERIFY_SECONDS` | `120` | so lange auf das neue Zertifikat am Ziel warten, sonst zurückrollen |
   | `PORTAL_URL` | `CERT_PORTAL_URL`, sonst bei Kopplung Ursprung von `OIDC_ISSUER` | nur für Links „Im Service-Portal öffnen“ in der Ticketansicht des Lagers (https) |

| Befehl (Werkbank) | Wirkung |
|---|---|
| `sudo …/install/portal-kopplung.sh --secret` | Client-Secret noch einmal anzeigen |
| `sudo …/install/portal-kopplung.sh --keycloak` | Dienstkonto in Keycloak neu einrichten |
| `sudo …/install/portal-kopplung.sh --aus` | Schnittstelle abschalten (404); im Portal danach `./scripts/werkbank-kopplung.sh --aus` |

Fehlersuche: HTTP 403 im Portal-Skript → falsche IP in `INTEGRATION_ALLOW_CIDR` (Skript erneut ausführen). TLS-Fehler → CA-Datei im Portal passt nicht. „Anmeldung an der Werkbank fehlgeschlagen“ → Client-Secret falsch (`--secret`).

## Patch-Agenten auf den Servern

Der Patch-Stand je Server kommt von einem kleinen Agenten auf jedem Server, der stündlich per HTTPS an die Werkbank meldet (Push, die Werkbank braucht keinen Zugang zu den Servern).

1. Nichts zu tun: Standard `AGENT_ALLOW_CIDR=all`, Schutz über das Token je Server. Optional auf ein Servernetz einschränken (`/root/werkbank-install.conf`, dann `sudo ./install.sh --update`).
2. Firewall: Server → Werkbank **TCP 443** freigeben.
3. **Vorher das PKI-Zertifikat der Werkbank hochladen** (*Einstellungen → Zertifikat*). Mit dem vorläufigen selbstsignierten Zertifikat brechen curl und PowerShell auf den Servern mit „self-signed certificate“ ab; die Werkbank warnt dann im Dialog. Die Server müssen die ausstellende CA kennen (Bw-PKI: `install/ca/bw-pki-pca3.pem` nach `/etc/pki/ca-trust/source/anchors/`, `update-ca-trust`).
4. In der Werkbank den Server öffnen → **Agent einrichten**. Das Token wird einmal angezeigt, mit den passenden Befehlen:
   * **Linux** (AlmaLinux/RHEL/Rocky/Fedora: dnf; Debian/Ubuntu: apt; SUSE: zypper; benötigt `curl`): Der Block beginnt mit `sudo bash -s <<'WERKBANK_AGENT'` und läuft als Ganzes als root – komplett einfügen, mit einem sudo-berechtigten Konto. Skript nach `/usr/local/sbin/werkbank-patch-agent`, Token nach `/etc/werkbank-agent/token` (0600), `werkbank-patch-agent --install-timer` legt einen gehärteten systemd-Timer an. Interne CA: `WERKBANK_CA=/pfad/ca.pem` in `/etc/werkbank-agent/agent.conf`. Test: `werkbank-patch-agent --dry-run`.
   * **Windows Server** (PowerShell 5.1 als Administrator): Skript und Token nach `C:\ProgramData\WerkbankAgent`, `-Install -Url https://WERKBANK_HOSTNAME` setzt die Rechte (nur SYSTEM und Administratoren) und legt eine stündliche Aufgabe als SYSTEM an.
5. Nach einigen Minuten steht der Server unter *Sicherheit → Patch-Stand* als *Aktuell*, *Updates offen* usw.

**Was der Agent meldet.** Jede Stunde gehen zwei Meldungen an die Werkbank: der Patch-Stand an `/api/agent/patch-report` und, nur unter Linux, der Sicherheitsstand an `/api/agent/security-report` (Seite *Sicherheit*). Der Windows-Agent meldet nur den Patch-Stand.

| Meldung | Inhalt | Abschalten in `agent.conf` |
|---|---|---|
| Patch-Stand (Linux, Windows) | offene Updates und Sicherheitsupdates, Neustart-Bedarf und Kernel-Stand; je Paket Quelle, Hinweis (Advisory), Schweregrad und CVEs (dnf bzw. Windows Update; bei apt nur die Quelle); je Server automatische Updates, Gründe für den Neustart, neu zu startende Dienste (`needs-restarting -s`, `needrestart` falls installiert, `zypper ps`), installierte Kernel, Paketquellen und Update-Verlauf | – |
| Härtungsbericht (Linux) | Ergebnis von `security-report.sh`, wenn es auf dem Server läuft (`/var/lib/werkbank-security/report.json` bzw. `/var/lib/srp-security/report.json` auf dem Portal-Server); sonst das Ergebnis der Härtungsprüfung `werkbank-security-check`, sofern sie installiert ist | `SECURITY_REPORT=aus`; anderer Pfad: `SECURITY_REPORT=/pfad/report.json` |
| Anmeldeereignisse (Linux) | aus dem Journal (sshd/sshd-session und sudo): Zeitpunkt, Art, Konto, Quell-IP. Der Agent merkt sich die Stelle im Journal in `/var/lib/werkbank-agent/journal.cursor`; beim ersten Lauf liest er die letzten 24 Stunden | `LOGINS=0` |
| Zugriffe auf die Honeypot-Datei (Linux) | aus dem Audit-Protokoll, wenn die Härtung die Datei angelegt hat (Abschnitt *Anwendungskontrolle, Honeypot und Geheimnisse mit TPM*) | `LOGINS=0` |

Der Proxy der Werkbank nimmt für `/api/agent/patch-report` bis zu 512 KB an; steht ein eigener Proxy davor, dort denselben Wert einstellen.

**Härtungsprüfung auf Servern ohne `security-report.sh`.** `/usr/local/sbin/werkbank-security-check` liest nur und ändert nichts (AlmaLinux/RHEL/Fedora und Ubuntu/Debian). Am einfachsten per Web-SSH mit dem Schnellbefehl *Härtungsprüfung laden, ausführen und melden*, oder von Hand:

```bash
sudo curl -fsS --proto '=https' -o /usr/local/sbin/werkbank-security-check https://WERKBANK_HOSTNAME/agent/werkbank-security-check.sh
sudo chmod 0755 /usr/local/sbin/werkbank-security-check
sudo werkbank-security-check        # lesbare Ausgabe, ändert nichts
```

**Agent aktualisieren.** Ältere Agenten melden unverändert weiter, nur mit weniger Angaben. Unter Linux genügt der Schnellbefehl *Patch-Agent neu laden*. Von Hand: den Einrichtungsbefehl aus *Agent einrichten* mit neuem Token erneut ausführen, oder ohne neues Token nur das Skript ersetzen und den Timer neu anlegen (die Unit bekommt dabei `StateDirectory=werkbank-agent`). Unter Windows das Skript neu herunterladen.

```bash
sudo curl -fsS --proto '=https' -o /usr/local/sbin/werkbank-patch-agent https://WERKBANK_HOSTNAME/agent/werkbank-patch-agent.sh
sudo chmod 0755 /usr/local/sbin/werkbank-patch-agent
sudo werkbank-patch-agent --install-timer
sudo werkbank-patch-agent --dry-run | tail -n 30   # zeigt Härtung (Zahl der Prüfungen) und Anmeldungen
```

Für viele Server lässt sich der Ablauf per Ansible/GPO verteilen; das Token ist je Server verschieden und wird in der Werkbank erzeugt.

### Zertifikat der Werkbank gewechselt: Agenten umstellen

Sobald die Werkbank ein Zertifikat aus der PKI hat (*Einstellungen → Zertifikat*), vertrauen die Agenten der **ausstellenden CA** statt dem früheren selbstsignierten Zertifikat. Die Werkbank liefert die CA-Kette ihres aktiven Zertifikats unter `https://WERKBANK_HOSTNAME/api/agent/ca.pem` aus (nur CA-Zertifikate, keine Geheimnisse; erreichbar aus `ALLOW_CIDR` und `AGENT_ALLOW_CIDR`). Die Kette baut das Backend mit seinem Vertrauensspeicher (u. a. Bw-PKI aus `install/ca/`); die Prüfsumme zeigt *Sicherheit → Patch-Stand → Server → Agent einrichten*.

**Linux, schon eingerichtete Server:** *Remote Access → SSH → Mehrere Server*, Server wählen (bis 10), Schnellbefehl *Patch-Agent auf neues Werkbank-Zertifikat umstellen*. Er lädt die CA-Kette, prüft die Prüfsumme, entfernt `/etc/pki/ca-trust/source/anchors/werkbank.crt` bzw. `/usr/local/share/ca-certificates/werkbank.crt` (das alte selbstsignierte), nimmt die Kette auf (`update-ca-trust` bzw. `update-ca-certificates`), streicht ein `WERKBANK_CA=…werkbank.crt` aus `agent.conf` und meldet sofort. Von Hand: Befehle unter *Sicherheit → Patch-Stand → Server → Agent einrichten → Zertifikatsfehler?*.

**Windows:** Domänen-Server vertrauen der Bw-PKI meist schon per GPO; dann genügt `Start-ScheduledTask 'Werkbank Patch-Agent'`. Sonst den PowerShell-Block unter *Sicherheit → Patch-Stand → Server → Agent einrichten → Zertifikatsfehler?* als Administrator ausführen: Er prüft die Prüfsumme, legt die Wurzel unter *Vertrauenswürdige Stammzertifizierungsstellen* und die Zwischen-CAs unter *Zwischenzertifizierungsstellen* (Computer) ab und entfernt ein früher importiertes selbstsigniertes Werkbank-Zertifikat.

Die Schnellbefehle und der Agent (ab 1.3.1) verbinden sich **ohne Web-Proxy** direkt mit der Werkbank, auch wenn auf dem Server `https_proxy` gesetzt ist (ein TLS-prüfender Proxy zeigt sonst ein fremdes Zertifikat, curl 60, oder sperrt die Anfrage, 403). Muss der Weg doch über den Proxy gehen: `USE_PROXY=1` in `/etc/werkbank-agent/agent.conf`. Ein 403 direkt von der Werkbank heißt: Server-IP liegt nicht in `ALLOW_CIDR`/`AGENT_ALLOW_CIDR`.

Prüfen: `sudo werkbank-patch-agent` meldet ohne Fehler; unter *Sicherheit → Patch-Stand* ist *Letzte Meldung* aktuell.

## Web-SSH-Terminal

Das Gateway (`sshgw`, eigener Container ohne Datenbankzugang) baut die SSH-Verbindungen auf. Voraussetzungen:

1. `secrets/werkbank_sshgw_token` vorhanden (`init-secrets.sh`), dann `sudo werkbank-ctl quadlet-ctl build && sudo werkbank-ctl quadlet-ctl up`.
2. Firewall: Werkbank-Host → Zielserver **TCP 22** (oder abweichender Port) freigeben, nur für die Netze in `SSH_ALLOW_CIDR`.
3. Auf den Zielservern einen persönlichen oder Funktions-Account mit öffentlichem Schlüssel einrichten; den privaten Schlüssel als Vault-Eintrag *SSH-Schlüssel* ablegen (optional dem Server zuordnen).
4. Prüfen: *Remote Access → SSH*, Server wählen → Fingerabdruck mit `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` vergleichen und bestätigen.

Erlaubte Verfahren (TR-02102-4): Ed25519/ECDSA/RSA ≥ 3072 Bit Host-Schlüssel, curve25519/ECDH-Schlüsseltausch, AES-GCM/ChaCha20-Poly1305. Ältere Server (z. B. nur `ssh-rsa` mit SHA-1) werden abgewiesen.

## Web-RDP (Remotedesktop)

Zwei Container bauen die RDP-Verbindungen auf: `rdpgw` (Gateway, nimmt die WebSocket-Verbindung des Browsers an, ohne Datenbankzugang) und `guacd` (offizielles Image von Apache Guacamole 1.6.0, spricht RDP mit den Servern; erreichbar nur vom Gateway). Voraussetzungen:

1. `secrets/werkbank_rdpgw_token` vorhanden – `init-secrets.sh` legt es an, auch beim Update (`git pull && sudo ./install.sh --update`). Das Image `guacamole/guacd:1.6.0` lädt `quadlet-ctl pull` bei Installation und Update über den Proxy von Docker Hub (wie die anderen Basis-Images).
2. Firewall: Werkbank-Host → Windows-Server **TCP 3389** (oder abweichender Port) freigeben, sowohl für `guacd` (Sitzung) als auch für das Backend (Zertifikatsabruf vor jeder Sitzung). Optional `RDP_ALLOW_CIDR` setzen.
3. Auf den Windows-Servern: Remotedesktop an, **NLA** an (Standard ab Server 2012), Konten in der Gruppe *Remotedesktopbenutzer* bzw. Administratoren. Die Zugangsdaten als Vault-Eintrag *Kennwort* ablegen (Benutzer `DOMÄNE\name` oder nur `name`, optional dem Server zuordnen). Unter *Server & IPs* beim Server als *Betriebssystem* „Windows …“ eintragen, dann erscheint er unter *Remote Access → RDP*.
4. Prüfen: *Remote Access → RDP* → Server → Zertifikat mit `Get-ChildItem 'Cert:\LocalMachine\Remote Desktop'` (Thumbprint = SHA-1) vergleichen, bestätigen, verbinden.

Einstellungen in `.env` (Standard in Klammern): `RDP_SECURITY` (`nla`; `tls` nur für Altsysteme ohne NLA), `RDP_CLIPBOARD` (`both`; `to-server`, `from-server` oder `off`), `RDP_KEYBOARD` (`de-de-qwertz`), `RDP_RECORDING` (`1`), `RDP_RECORDING_DAYS` (180), `RDP_MAX_RECORDING_MB` (2000 je Sitzung), `RDP_IDLE_MINUTES` (15), `RDP_MAX_HOURS` (8), `RDP_MAX_SESSIONS` (10 gleichzeitig), `RDP_ALLOW_CIDR` (leer = alle Server im Inventar). Abschalten: `secrets/werkbank_rdpgw_token` leeren (nicht löschen) und `sudo werkbank-ctl restart backend rdpgw`.

Ressourcen: Eine RDP-Sitzung braucht in `guacd` etwa 50–150 MB Arbeitsspeicher und spürbar CPU beim Bildaufbau; das Limit des Containers liegt bei 1,5 GB / 2 CPUs. Aufzeichnungen belegen je nach Bildinhalt etwa 1–20 MB je Stunde in der Datenbank und zusätzlich in jeder täglichen Sicherung (Betriebskonzept, *Kapazität und Performance*).

## Anwendungskontrolle, Honeypot und Geheimnisse mit TPM

Die Installation richtet drei weitere Schutzmaßnahmen ein (Einstellungen in `/root/werkbank-install.conf`):

* **Anwendungskontrolle (fapolicyd)** – `ANWENDUNGSKONTROLLE=` (Standard: Beobachtungsmodus). Es wird nichts gesperrt, nur protokolliert. Nach etwa einer Woche Normalbetrieb prüfen und scharf schalten:

  ```bash
  sudo anwendungskontrolle bericht     # leer? dann:
  sudo anwendungskontrolle erzwingen
  ```

  Steht etwas im Bericht, das gebraucht wird (eigenes Werkzeug unter `/home` o. Ä.): an einen festen Ort legen und `sudo anwendungskontrolle vertrauen /pfad` ausführen. Der Schnellbefehl *Anwendungskontrolle: Bericht* (*Remote Access → SSH → Schnellbefehle*) zeigt dasselbe für alle Server.
* **Honeypot-Datei** – `KOEDER=` (Standard: an). Unter `/root` liegt eine Datei mit einem erfundenen Zugang; jeder Lesezugriff ist ein Alarm in der Werkbank (*Sicherheit → Honeypot*, Glocke). Die Audit-Regel greift nach dem nächsten Neustart. Bitte die Datei nicht öffnen – auch ein Admin löst den Alarm aus.
* **Geheimnisse mit TPM** – `GEHEIMNISSE=auto` (Standard). Hat die VM ein TPM 2.0 bzw. vTPM und ist `BACKUP_AGE_RECIPIENT` gesetzt, liegen die Dateien in `secrets/` nur noch verschlüsselt auf der Platte und werden beim Start in den Arbeitsspeicher entschlüsselt. Ohne vTPM bleibt alles wie bisher (Ordner nur für das Dienstkonto). Nachrüsten: vTPM in VMware hinzufügen, dann `sudo ./install/werkbank-install.sh --update`. Den privaten age-Schlüssel offline aufbewahren – er öffnet auch die Notfallkopie, falls das TPM wegfällt (`sudo geheimnisse notfall werkbank /var/lib/geheimnisse/werkbank/notfall.tar.age schluessel.txt`).

## Bastion-Cluster (zwei Knoten + Zeuge)

Statt eines einzelnen Servers kann die Werkbank auf **zwei Knoten** laufen, die sich gegenseitig absichern. Fällt der aktive Knoten aus, übernimmt der andere in etwa 30–60 Sekunden selbsttätig; die Werkbank bleibt unter derselben Adresse erreichbar. Ein dritter kleiner Server (**Zeuge**, nur etcd) gibt die entscheidende Stimme und verhindert, dass beide Knoten gleichzeitig schreiben. Es darf die Zeugen-VM des Keycloak-Clusters sein (eigene etcd-Instanz auf 2479/2480).

| Baustein | Aufgabe |
|---|---|
| Patroni + PostgreSQL (Host) | Datenbank von Werkbank und OpenBao, synchrone Kopie auf dem Partner, automatische Umschaltung |
| etcd auf knoten1, knoten2, Zeuge | Abstimmung (2 von 3 Stimmen) |
| Wächter `werkbank-ha-waechter` | Werkbank-Container laufen nur auf dem Knoten mit der Leader-Datenbank |
| keepalived | gemeinsame Adresse `HA_VIP` (DNS-Name der Werkbank) liegt auf dem aktiven Knoten |
| OpenBao | auf beiden Knoten, Speicher in der Cluster-Datenbank (aktiv/bereit) |

**Größe:** knoten1 und knoten2 je wie der Einzelserver (4 vCPU, 8 GB RAM, 40 GB System, 100 GB Daten), denn jeder Knoten muss die Werkbank allein tragen. Die Datenbank liegt hier auf dem Host (`/var/lib/pgsql`), die Datenplatte dort entsprechend einplanen. Zeuge: 1–2 vCPU, 2 GB RAM, 20 GB.

**Einrichtung** (Kurzfassung, ausführlich in `ha/README.md`):

1. In `/root/werkbank-install.conf` den Abschnitt *Bastion-Cluster* ausfüllen (`HA_ROLLE=knoten1`, `HA_KNOTEN1_IP`, `HA_KNOTEN2_IP`, `HA_ZEUGE_IP`, `HA_VIP`) und `install/werkbank-install.sh` wie gewohnt ausführen.
2. `sudo werkbank-ha paket zeuge` → auf den Zeugen kopieren → dort `sudo ./ha/werkbank-ha.sh /root/werkbank-ha.conf --paket …`. Danach legt Patroni die Datenbank an und die Werkbank startet.
3. Optional Umzug der bisherigen Werkbank: dort `sudo ./ha/umzug-export.sh`, auf knoten1 `sudo werkbank-ha umzug-import DATEI`, dann OpenBao entsperren. Datenbank, Vault (OpenBao mit den bisherigen Schlüsselteilen), Schlüssel, Tokens und Zertifikat ziehen mit um.
4. `sudo werkbank-ha paket knoten2` → auf knoten2 dieselbe Konfiguration mit `HA_ROLLE=knoten2` und `HA_PAKET=…`, Installation ausführen, OpenBao entsperren.
5. DNS-Name der Werkbank auf `HA_VIP` umstellen. Prüfen: `sudo werkbank-ha status` auf beiden Knoten.

**Wichtig:** OpenBao muss nach jedem Neustart auf **jedem** Knoten entsperrt werden (`sudo werkbank-ha entsperren` oder Vault-Seite auf dem aktiven Knoten); ein versiegeltes OpenBao auf dem bereiten Knoten fällt erst bei einer Umschaltung auf. Offene Web-SSH-/RDP-Sitzungen brechen bei einer Umschaltung ab.

# Anhang A – Manuelle Installation

Dieselben Schritte, die `install/werkbank-install.sh` und `install/keycloak-setup.sh` ausführen, einzeln zum Nachvollziehen oder zur Fehlersuche. Hinter einem Proxy vorher `PROXY_URL` (siehe A.2) setzen.

## A.1 – Server bereitstellen

AlmaLinux 10 als Minimalinstallation aufsetzen, Partitionierung mit LUKS2 wie oben. Ein personalisiertes Admin-Konto mit SSH-Public-Key anlegen. Konsolenzugang (VM-Konsole) für den Notfall sicherstellen.

## A.2 – Host härten

```bash
tar xzf admin-werkbank-<version>-<commit>.tar.gz && mv admin-werkbank-<version>-<commit> /tmp/admin-werkbank
cd /tmp/admin-werkbank/fedora-hardening
sudo PROXY_URL="http://proxy.example.local:3128" NO_PROXY_EXTRA=".example.local,10.0.0.0/8" \
     ADMIN_USERS="vorname.nachname" ADMIN_CIDR="10.10.0.0/24" \
     NTP_SERVERS="11.192.113.138 158.32.128.47" \
     LOG_SERVER="log.example.local" \
     ./scripts/harden.sh
sudo ./scripts/verify.sh       # Exit-Code 0 = keine Abweichungen; SKIP = bewusst nicht umgesetzt
sudo systemctl reboot
```

`harden.sh` richtet außerdem die **stündliche Server-Prüfung** für *Einstellungen → Härtung* ein (`werkbank-security-report.timer`, Bericht unter `/var/lib/werkbank-security/report.json`, SELinux-Typ `container_ro_file_t`, für die Werkbank nur lesbar). Nachträglich oder nach Updates: `sudo fedora-hardening/scripts/install-security-report.sh`.

**Heap-Härtung (hardened_malloc):** `harden.sh` (dort Schritt 14d) und `install.sh --update` bauen GrapheneOS hardened_malloc aus `fedora-hardening/files/hardened_malloc` (braucht kurz `gcc`, `gcc-c++`, `make`, die danach wieder entfernt werden) und binden es in `sshd`, `chronyd`, `rsyslog` und – falls vorhanden – `nginx`, `keepalived`, `patroni-werkbank` ein; die Dienste werden einmal neu gestartet (offene SSH-Sitzungen bleiben). Die Container-Images bringen es selbst mit (`quadlet-ctl build`). Stand: `sudo fedora-hardening/scripts/hardened-malloc.sh --status`. Abschalten: `HARDENED_MALLOC=no` in `/root/werkbank-install.conf`.

Der Neustart ist auch nötig, damit die Kernel-Bootparameter wirken (`harden.sh` setzt sie per `grubby`, Liste in `/etc/werkbank/boot-args.env`; eigene Werte über `BOOT_ARGS=…`). Der stündliche Bericht braucht `jq` (installiert `harden.sh`). Für Ansible: `ansible-galaxy collection install -r ansible/requirements.yml` (jetzt mit `community.general`).

`LOG_SERVER` (host oder host:port, Standard-Port 6514) ist optional und leitet alle Protokolle per rsyslog über TLS an den zentralen Log-Server weiter (Einrichtung des Log-Servers und Zertifikatsantrag: README im Repo `logserver`; ohne eingespieltes Zertifikatspaket wird die Weiterleitung übersprungen und als Hinweis gemeldet); ohne `LOG_SERVER` erscheint die Maßnahme in der Härtung als *nicht umgesetzt*. `SHELL_TIMEOUT` (Standard 900 s) meldet inaktive Shells ab. Maßnahmen, die das Skript bewusst nicht umsetzt (GRUB-Passwort, eigene Partitionen, LUKS, Secure Boot, USBGuard u. a.), stehen mit Begründung in `fedora-hardening/README.md` und unter *Einstellungen → Härtung*; nachgerüstete Maßnahmen erkennt die Prüfung automatisch.

**Cockpit (optional):** Mit `COCKPIT=yes` gibt `harden.sh` (bzw. der Installer mit `COCKPIT=yes` in `/root/werkbank-install.conf`) die Cockpit-Weboberfläche auf `https://<server>:9090` frei (nur TLS, Anmeldung mit dem lokalen Konto und Kennwort, `root` gesperrt, faillock). Ohne Angabe bleibt Cockpit aus und Port 9090 zu. Optional nur aus einem Netz: `COCKPIT_CIDR=10.10.0.0/24`. Die Einstellung steht in `/etc/werkbank/hardening.env`; `verify.sh` prüft dann TLS und die Root-Sperre statt „Cockpit nicht erreichbar“.

Die Härtung setzt u. a. SELinux enforcing, SSH nur mit Schlüssel, firewalld-Zone `werkbank`, auditd, AIDE, automatische Sicherheitsupdates und legt das Dienstkonto `werkbank` mit rootless Podman an. Details stehen in `fedora-hardening/README.md` und im Informationssicherheitskonzept.

## A.3 – Projekt bereitstellen

```bash
sudo cp -r /tmp/admin-werkbank/. /srv/werkbank/app/
sudo chown -R werkbank: /srv/werkbank/app
sudo install -m 0755 /srv/werkbank/app/install/werkbank-ctl /usr/local/sbin/werkbank-ctl
sudo werkbank-ctl            # Shell als Dienstkonto werkbank in /srv/werkbank/app
```

Alle weiteren Befehle laufen als Dienstkonto `werkbank` im Verzeichnis `/srv/werkbank/app` (Shell über `sudo werkbank-ctl`, das Konto hat keine Anmelde-Shell).

## A.4 – Secrets und Konfiguration

```bash
./scripts/init-secrets.sh
vi .env
./scripts/init-secrets.sh      # zweiter Lauf schreibt config/frontend-config.json
```

Bedeutung der Einstellungen: Anhang B.

`init-secrets.sh` erzeugt unter `secrets/` die Datenbankkennwörter, die lokale Vault-Schlüsseldatei, den Schlüssel für die Protokoll-Checkpoints (`werkbank_audit_key`), das Token zwischen Backend und SSH-Gateway (`werkbank_sshgw_token`; bei einem Update einfach `init-secrets.sh` erneut ausführen – ohne Token bleibt Web-SSH aus), das Token zwischen Backend und RDP-Gateway (`werkbank_rdpgw_token`; eine leere Datei bleibt leer, dann ist Web-RDP aus) und unter `secrets/openbao/` eine eigene CA mit TLS-Zertifikat für OpenBao. Vorhandene Dateien werden nie überschrieben.

::: warning
Die interne CA muss im `CA_BUNDLE` des Hosts stehen, sonst kann das Backend die Schlüssel von Keycloak nicht abrufen: `install/ca/bw-pki-pca3.pem` (Bw-PKI, PCA3) und ggf. weitere CAs nach `/etc/pki/ca-trust/source/anchors/` legen, `sudo update-ca-trust` ausführen und das Backend neu starten.
:::

## A.5 – TLS-Zertifikat

Zertifikat der internen PKI mit vollständiger Kette als `proxy/certs/tls.crt` und den Schlüssel als `proxy/certs/tls.key` ablegen (`chmod 0444`, Verzeichnis `0700`). Übergangsweise:

```bash
./scripts/gen-selfsigned-cert.sh
```

Später lässt sich das Zertifikat ohne Anmeldung am Server unter *Einstellungen → Zertifikat* als `.p12`/`.pfx` austauschen. Das hochgeladene Zertifikat liegt im Volume `werkbank_tls` (Backend schreibt, Proxy liest nur) und hat Vorrang; `proxy/certs` bleibt die Rückfallebene. Der Proxy prüft alle 15 Sekunden (`TLS_WATCH_INTERVAL`) auf ein neues Zertifikat, übernimmt es nur nach erfolgreichem `nginx -t` und lädt ohne Unterbrechung neu.

## A.6 – Keycloak vorbereiten

Auf dem Portal-Server (dort ist Keycloak lokal erreichbar):

```bash
KC_URL=http://127.0.0.1:8080/auth KC_ADMIN_USER=… KC_ADMIN_PASSWORD=… \
WERKBANK_HOSTNAME=werkbank.example.local \
ADD_USER=vorname.nachname node scripts/keycloak-client.mjs
```

Das Skript ist idempotent und legt an:

* Realm-Rolle `werkbank-admin` und Gruppe `/Werkbank-Admins` mit dieser Rolle,
* Realm-Rolle `werkbank-uhd` und Gruppe `/Werkbank-UHD` (User-Help-Desk: freigegebene Seiten und Werkzeuge),
* Realm-Rolle `werkbank-abteilungsleiter` und Gruppe `/Werkbank-Abteilungsleiter` (nur freigegebene Seiten und Werkzeuge),
* Realm-Rolle `werkbank-extern` und Gruppe `/Werkbank-Extern` (Externe und Dienstleister: nur einzeln freigegebene Seiten und Werkzeuge),
* Client `werkbank-api` (nur Audience),
* Client `werkbank-frontend` (öffentlich, Authorization Code mit PKCE S256, Redirect nur auf `https://WERKBANK_HOSTNAME/*`),
* Mapper für Audience und AMR (Nachweis des zweiten Faktors im Token).

Die Rollennamen lassen sich über `WERKBANK_UHD_ROLE`, `WERKBANK_LEAD_ROLE` und `WERKBANK_EXTERN_ROLE` ändern (in `.env` und beim Aufruf des Skripts gleich setzen); ein leerer Wert schaltet die Rolle ab. Neue Konten bekommen keine dieser Rollen von selbst: Das Skript nimmt die Werkbank-Rollen und -Gruppen aus den Standardrollen und Standardgruppen des Realms.

**Nutzerverwaltung (empfohlen):** mit `WERKBANK_USER_ADMIN=1` legt das Skript zusätzlich den vertraulichen Client `werkbank-admin-api` an. Sein Dienstkonto bekommt nur die Rechte `query-users`, `view-users`, `query-groups`, `manage-users` und – nur lesend – `view-realm` aus `realm-management` (keine Realm-, Client- oder Rollenverwaltung). Außerdem nimmt das Skript Werkbank-Rollen und -Gruppen aus den Standardrollen/-gruppen des Realms, damit neue oder selbst registrierte Konten nichts in der Werkbank dürfen; die Selbstregistrierung des Portals bleibt unverändert. Das Secret landet in `secrets/werkbank_kc_admin_secret` und wird nicht ausgegeben. Läuft das Skript auf dem Portal-Server, die Datei per `scp` in `secrets/` der Werkbank kopieren (`chmod 0444`, Verzeichnis `0700`). Ohne diese Datei ist *Einstellungen → Nutzer* abgeschaltet.

```bash
WERKBANK_USER_ADMIN=1 KC_URL=… KC_ADMIN_USER=… KC_ADMIN_PASSWORD=… WERKBANK_HOSTNAME=werkbank.example.local node scripts/keycloak-client.mjs
```

**Freigaben nach der Einrichtung:** Was UHD, Abteilungsleitung und Externe sehen, legt eine Admin-Person in der Werkbank fest: Seiten unter *Einstellungen → Rollen*, Werkzeuge unter *Werkzeuge → Berechtigungen*. Vorgabe nach der Installation: Der UHD darf das Lager bearbeiten; alle anderen Seiten und alle Werkzeuge bleiben für diese Rollen gesperrt, bis sie freigegeben sind.

**Bestehende Installation aktualisieren:** Das Skript nach einem Update einmal erneut ausführen (mit `WERKBANK_USER_ADMIN=1`, falls die Nutzerverwaltung genutzt wird), damit neu hinzugekommene Rollen und Gruppen entstehen. Datenbank-Migrationen laufen beim Start des Backends von selbst. Ändert ein Update die Kernel-Bootparameter, danach `harden.sh` erneut ausführen und den Server neu starten.

Alle Mitglieder von `/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter` und `/Werkbank-Extern` brauchen eingerichtetes TOTP. Ohne Einmalcode weist die Werkbank die Anmeldung ab.

## A.7 – Bauen und starten

```bash
install/quadlet-ctl build --pull
install/quadlet-ctl up
install/quadlet-ctl ps
```

(Als Benutzer `werkbank`, z. B. über `sudo werkbank-ctl`. Auf einem Entwicklungsrechner mit Docker gehen weiterhin `docker compose build` und `up -d`.)

OpenBao, Backup, Neustart und Abnahme danach wie in den Schritten 6–9.

Alle Dienste außer `openbao` müssen nach etwa einer Minute `healthy` sein. `openbao` ist bis Schritt 6 `unhealthy`, weil es noch nicht initialisiert ist. Das ist richtig so.

# Anhang B – Einstellungen in .env

| Variable | Bedeutung |
|---|---|
| `WERKBANK_HOSTNAME` | DNS-Name der Werkbank |
| `KEYCLOAK_ORIGIN` | Adresse des Portal-Keycloaks ohne `/auth`, z. B. `https://portal.example.local` |
| `KEYCLOAK_REALM` | Standard `itportal` |
| `ALLOW_CIDR` | Netz, aus dem die Werkbank erreichbar ist (zusätzlich zur Firewall), z. B. `10.10.0.0/24` |
| `SHARE_ALLOW_CIDR` | Netz, aus dem Personen **ohne Konto** bereitgestellte Zertifikate abholen dürfen. Gilt nur für `/abholen/…`, `/api/public/` und die statischen Dateien. Leer = wie `ALLOW_CIDR`. Beispiel: `10.0.0.0/8` |
| `STATUS_ALLOW_CIDR` | Netz, aus dem die **öffentliche Statusseite** `/status` erreichbar ist (nur `/status`, `/api/public/status` und die statischen Dateien). Leer = wie `ALLOW_CIDR`. Für alle Beschäftigten z. B. `10.0.0.0/8` |
| `PUBLIC_STATUS_ENABLED`, `PUBLIC_STATUS_TITLE` | Statusseite an/aus (Standard `1`) und Überschrift (Standard *IT-Systemstatus*) |
| `SECURITY_REPORT_DIR` | Verzeichnis des Härtungsberichts, `/var/lib/werkbank-security` |
| `WERKBANK_ROLE` | Realm-Rolle für den vollen Zugang (Administration), Standard `werkbank-admin` |
| `WERKBANK_UHD_ROLE` | Realm-Rolle des User-Help-Desks (freigegebene Seiten und Werkzeuge), Standard `werkbank-uhd`; leer = abgeschaltet |
| `WERKBANK_LEAD_ROLE` | Realm-Rolle der Abteilungsleiter (nur freigegebene Seiten und Werkzeuge), Standard `werkbank-abteilungsleiter`; leer = abgeschaltet |
| `WERKBANK_EXTERN_ROLE` | Realm-Rolle für Externe/Dienstleister (nur einzeln freigegebene Seiten und Werkzeuge), Standard `werkbank-extern`; leer = abgeschaltet. Nach dem Update `scripts/keycloak-client.mjs` erneut ausführen (legt Rolle und Gruppe `/Werkbank-Extern` an) |
| `BASTION_URL`, `BASTION_GROUP` | Oberflächen hinter dem **vCenter-Bastion** (eigenes Repository `vcenter-bastion`: vCenter, ISP, ISP Plus, Proxy …), z. B. `https://bastion.mgmt.example.local/`. Leer (Standard) = aus. Gesetzt: Die Werkbank liest die Oberflächen aus `BASTION_URL/apps.json`, zeigt unter *Einstellungen → Nutzer* eine Spalte je Oberfläche (vergibt/entzieht die Gruppe `BASTION_GROUP/<name>`, Standard `/Bastion/vcenter`, `/Bastion/isp` …) und unter *Infrastruktur* je Konto nur die freigegebenen Oberflächen. Gruppen, Rolle und Anmelde-Flow legt `install.sh` im Repo `vcenter-bastion` an; die Nutzerverwaltung der Werkbank braucht dafür keine weiteren Rechte. Der Werkbank-Server muss den Bastion per HTTPS (443) erreichen und dessen Zertifikat vertrauen (`CA_BUNDLE`); `install.sh` am Bastion gibt dafür die IP hinter dem Namen der Werkbank frei. Im Bastion-Cluster der Werkbank dort bei *Netze der Admin-PCs* zusätzlich die IPs **beider Knoten** angeben (ausgehend nutzt jeder Knoten seine eigene Adresse, nicht die gemeinsame). Der vCenter-Bastion ist ein **eigener Server**: Er belegt Port 443 und hat einen eigenen Paketfilter, läuft also nicht auf den Werkbank-Knoten. Nach dem Eintragen: `sudo werkbank-ctl quadlet-ctl up` (im Cluster die `.env` auf beiden Knoten ändern) |
| `CA_BUNDLE` | Vertrauensspeicher des Hosts mit der internen CA (für das Keycloak-Zertifikat) |
| `REQUIRE_MFA` | `1` = zweiter Faktor Pflicht (nicht ändern) |
| `VAULT_REQUIRE_TOTP` | `1` = Vault zusätzlich mit eigenem TOTP entsperren (nicht ändern) |
| `VAULT_UNLOCK_MINUTES` | Dauer der Entsperrung, Standard 10, höchstens 60 |
| `VAULT_PASSWORD_MAX_DAYS` | Vault-Hygiene: Kennwörter gelten nach so vielen Tagen ohne Änderung als alt, Standard 180 |
| `VAULT_WEB_UNSEAL` | `1` = OpenBao nach Neustart auf der Vault-Seite entsperren (nur Admins mit 2FA), `0` = nur per Skript |
| `VAULT_UNSEAL_DISTINCT` | `1` = je Konto nur ein Schlüsselteil pro Vorgang (Vier-Augen-Prinzip); `0` nur, wenn eine Person mehrere Teile verwahrt |
| `VAULT_WEB_SEAL` | `1` = OpenBao auf der Vault-Seite versiegeln (nur Admins mit 2FA und Vault-Code; braucht einmalig `scripts/openbao-seal-recht.sh`, Schritt 8), `0` = aus |
| `OPENBAO_IMAGE`, `BAO_TRANSIT_KEY` | Image von OpenBao (Standard `quay.io/openbao/openbao:2.7.3`) und Name des Transit-Schlüssels (Standard `werkbank-tresor`); nicht ändern |
| `BAO_SUBNET` | internes Netz Backend ↔ OpenBao, Standard `172.31.250.0/28` (nur ändern bei Überschneidung) |
| `WB_NET_PREFIX` | feste Container-Netze `<prefix>.0/28` bis `.96/28`, Standard `198.18.0` – ändern, wenn Clients in diesem Bereich liegen (sonst hängt der Aufruf beim TLS-Handshake) |
| `RETENTION_CHECK_DAYS`, `RETENTION_AUDIT_DAYS` | Aufbewahrung der Messwerte der Monitore (Standard 90 Tage) und des Protokolls (Standard 365 Tage) |
| `BACKUP_MODE`, `BACKUP_MODE_REASON` | `app` (Standard) = tägliches verschlüsseltes App-Backup; `vm` = kein App-Backup, die ganze VM wird täglich gesichert (die Begründung erscheint im Härtungsbericht) |
| `BACKUP_AGE_RECIPIENT` | öffentlicher age-Schlüssel für Backups (Schritt 7) |
| `BACKUP_DIR`, `BACKUP_RETENTION_DAYS` | Ablageort der Backups (Standard `/srv/backup/werkbank`) und Aufbewahrung (Standard 30 Tage) |
| `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` | Proxy für den Bau der Images; die Installation trägt die Werte aus `/etc/dnf/dnf.conf` ein |
| `INTEGRATION_ENABLED`, `INTEGRATION_CLIENT_ID`, `INTEGRATION_ALLOW_CIDR` | Kopplung mit dem Service-Portal: an/aus (Standard `0`), Client des Portals (Standard `servicerequest-werkbank`) und Netz, aus dem das Portal `/api/integration/` erreicht (Standard niemand). Setzt `install/portal-kopplung.sh` |
| `CERT_DEPLOY_TARGETS`, `CERT_AUTO_ROLLOUT`, `CERT_PORTAL_PUSH`, `CERT_PORTAL_URL`, `CERT_VERIFY_SECONDS` | Zertifikate aus dem Vault ausrollen, siehe Abschnitt *Kopplung mit dem Service-Portal* |
| `AGENT_ALLOW_CIDR` | Servernetze, aus denen **Patch-Agenten** melden und das Agent-Skript laden dürfen (nur `/api/agent/patch-report`, `/api/agent/security-report` und `/agent/`), ein Netz in CIDR-Schreibweise oder `all`. Standard `all` (Schutz über das Token je Server) |
| `PATCH_STRICT_IP` | `1` = Meldung nur von der im Inventar hinterlegten IP des Servers; Standard `0` (Token genügt) |
| `PATCH_STALE_HOURS`, `PATCH_SECURITY_DAYS` | Glocke, wenn ein Server so lange nicht meldet (Standard 48 h) bzw. Sicherheitsupdates so lange offen sind (Standard 7 Tage) |
| `LOGIN_FAIL_BURST`, `LOGIN_FAIL_WINDOW_MIN` | *Sicherheit → Anmeldungen*: Glocke bei so vielen fehlgeschlagenen SSH-/sudo-Anmeldungen je Server im Zeitfenster (Standard 10 in 15 Minuten) |
| `LOGIN_HOURS`, `LOGIN_WORKDAYS`, `LOGIN_TZ` | Arbeitszeit für den Hinweis „SSH-Anmeldung außerhalb der Arbeitszeit“: Stunden `06-20`, Wochentage `1-5` (1 = Montag), Zeitzone `Europe/Berlin` |
| `LOGIN_EVENTS_DAYS` | Aufbewahrung der Anmeldeereignisse, Standard 180 Tage |
| `SSH_ALLOW_CIDR` | Zielnetze für das **Web-SSH-Terminal**, z. B. `10.20.30.0/24`; leer = jede im Inventar erfasste IP |
| `SSH_IDLE_MINUTES`, `SSH_MAX_HOURS` | Leerlauf-Abbruch (Standard 15 min) und Höchstdauer einer Sitzung (Standard 8 h) |
| `SSH_RECORDING_DAYS` | Aufbewahrung der verschlüsselten Sitzungsaufzeichnungen, Standard 180 Tage (in der Oberfläche überschreibbar: *Sicherheit → SSH-Sitzungen → Aufbewahrung*) |
| `RECORDING_MAX_MB` | Speichergrenze aller SSH-/RDP-Aufzeichnungen, Standard 20480 MB (20 GB), 0 = keine; darüber werden die ältesten beendeten Sitzungen zuerst gelöscht (überschreibbar wie oben) |
| `RDP_ALLOW_CIDR` | Zielnetze für **Web-RDP**; leer = jede im Inventar erfasste IP |
| `RDP_SECURITY` | `nla` (Standard, Anmeldung auf Netzwerkebene + TLS), `tls` (nur TLS, für Altsysteme), `nla-ext` |
| `RDP_CLIPBOARD`, `RDP_KEYBOARD` | Zwischenablage `both`/`to-server`/`from-server`/`off` (Standard `both`); Tastaturbelegung (Standard `de-de-qwertz`) |
| `RDP_RECORDING`, `RDP_RECORDING_DAYS`, `RDP_MAX_RECORDING_MB` | Aufzeichnung an (1), Aufbewahrung 180 Tage, höchstens 2000 MB je Sitzung (danach endet sie) |
| `RDP_IDLE_MINUTES`, `RDP_MAX_HOURS`, `RDP_MAX_SESSIONS` | Leerlauf-Abbruch 15 min, Höchstdauer 8 h, höchstens 10 gleichzeitige Sitzungen |
| `TRANSPONDER_HISTORY_DAYS` | Aufbewahrung des Transponder-Verlaufs (an wen wann ausgegeben), Standard 1095 Tage (3 Jahre), mindestens 365 |
| `SSH_MAX_SESSIONS` | gleichzeitige Sitzungen im Gateway, Standard 20 (je Person höchstens 5) |

# Anhang C – Umstieg von Fedora/Docker auf AlmaLinux 10/Podman

Zielsystem ist **AlmaLinux 10 mit rootless Podman**. Eine Werkbank, die noch auf Fedora mit Docker läuft, lässt sich nicht im laufenden Betrieb umstellen: Die neue Werkbank entsteht auf einer **neuen VM**, die Daten ziehen um, die alte VM wird danach abgeschaltet.

1. Neue VM mit AlmaLinux 10 (Minimal, LUKS2 wie oben), Proxy in `/etc/dnf/dnf.conf`, Repository klonen, `sudo ./install.sh` wie in Schritt 3. Im Bastion-Cluster ist die neue VM `knoten1` (Kapitel *Weitere Funktionen einrichten*, Abschnitt *Bastion-Cluster*); dafür muss der Zeuge laufen, sonst startet die Datenbank nicht.
2. Auf der **bisherigen** Werkbank (Fedora, Docker) den aktuellen Stand holen (`git pull`) und `sudo ./ha/umzug-export.sh` ausführen. Das Skript erkennt Docker selbst, hält die Werkbank an und schreibt `/root/werkbank-umzug-<datum>.tar` (Datenbank, OpenBao-Daten, Schlüssel, Tokens, Zertifikat).
3. Datei auf die neue VM kopieren (`scp`) und dort einspielen: `sudo werkbank-ha umzug-import DATEI` (Bastion-Cluster). Wird die neue VM ein **Einzelserver**, stattdessen auf der alten VM ein Backup ziehen (`sudo werkbank-ctl ./scripts/backup.sh`) und auf der neuen VM einspielen: `sudo werkbank-ctl ./scripts/restore.sh <backup-verzeichnis> <age-identity-datei>` (spielt OpenBao auf das leere Volume ein).
4. OpenBao mit den **bisherigen** Schlüsselteilen entsperren (Vault-Seite oder `openbao-unseal.sh`).
5. DNS bzw. IP auf die neue VM umstellen, Abnahme wie in Schritt 9, alte VM abschalten (nicht löschen, bis die Abnahme durch ist).

Was sich im Betrieb ändert: Es gibt keinen Docker-Dienst mehr. Jeder Container ist ein systemd-Benutzerdienst des Kontos `werkbank` (`werkbank-backend.service` usw.), Protokolle stehen im Journal, Befehle laufen über `sudo werkbank-ctl status|logs|restart` oder `sudo werkbank-ctl quadlet-ctl …`. Alte `docker compose`-Befehle übersetzt `werkbank-ctl`.
