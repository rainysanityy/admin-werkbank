---
title: "Installationsanleitung"
subtitle: "Admin-Werkbank – Erstinstallation auf AlmaLinux 10 mit rootless Podman"
version: "1.9"
date: "Januar 2027"
classification: "Intern"
audience: "IT-Betrieb, Linux-Administration"
---

# Überblick

Diese Anleitung führt von einem frisch installierten AlmaLinux 10 (Minimal), bei dem nur der Proxy für `dnf` eingerichtet ist, zur betriebsbereiten Werkbank. Die meiste Arbeit erledigt das Installationsskript. Von Hand bleiben Keycloak, OpenBao (mit den Schlüsselverwahrenden), das Backup und die Abnahme. Die reine Arbeitszeit beträgt etwa eine Stunde, dazu kommen 20 bis 40 Minuten Laufzeit des Skripts und die Abnahme.

| Schritt | Inhalt | Dauer |
|---|---|---|
| 1 | Vorbereiten: Admin-Konto mit SSH-Schlüssel, DNS, Firewall, Zertifikate | 15 min |
| 2 | Repository klonen | 5 min |
| 3 | `sudo ./install.sh` starten, Fragen beantworten | 10 min |
| 4 | Installation läuft (Härtung, Podman, Werkbank) | 20–40 min Laufzeit |
| 5 | Keycloak einrichten | 5 min |
| 6 | OpenBao mit den Schlüsselverwahrenden einrichten | 20 min |
| 7 | Backup einrichten | 10 min |
| 8 | Neustart, OpenBao entsperren, Prüfung | 10 min |
| 9 | Abnahme | 30 min und mehr |

Die Kapitel mit *Optional* im Titel beschreiben, was danach je nach Bedarf dazukommt: Kopplung mit dem Service-Portal, Agenten auf den Servern, Web-SSH, Web-RDP, vCenter-Bastion, zentraler Log-Server, weitere Schutzmaßnahmen und der Bastion-Cluster. Anhang A beschreibt die Schritte ohne Installationsskript (zum Nachvollziehen oder bei Fehlern), Anhang B alle Einstellungen.

![Architektur](img/architektur.svg)

# Voraussetzungen

| Bereich | Anforderung |
|---|---|
| Server | Eigene VM, **nicht** der Portal-Server. 4 vCPU, 8 GB RAM, 40 GB Systemplatte und 100 GB für Daten (`/srv`, `/home`). Ohne Web-RDP genügen 2 vCPU, 4 GB RAM und 60 GB für Daten. CPU mindestens x86-64-v3 (vSphere-EVC „Haswell“ oder neuer). AlmaLinux 10 (Minimal); Fedora Server wird übergangsweise noch unterstützt. |
| Sicherung und Aufzeichnungen | SSH- und RDP-Aufzeichnungen liegen in der Datenbank und damit in **jeder** täglichen Sicherung. Die 100 GB reichen mit VM-Sicherung (`BACKUP_MODE=vm`) oder mit `RECORDING_MAX_MB=2048`. Die Rechnung steht im Betriebskonzept, *Kapazität und Performance*. |
| Speicher | Empfohlen: LUKS2 für `/srv` und Swap (oder Swap aus), getrennte Mountpoints `/var/log`, `/var/log/audit`, `/home`. Beides geht nur bei der Installation des Betriebssystems. Fehlt es, zeigt die Härtungsübersicht die Punkte als *nicht umgesetzt*. |
| Netz | DNS-Name (z. B. `werkbank.example.local`), feste IP im Admin-Netz. |
| Firewall | Eingehend 443 und SSH aus dem Admin-Netz. Ausgehend: zentraler Keycloak (443), Paketquellen über den Proxy und alle Ziele, die überwacht werden sollen. |
| Keycloak | Master-Admin-Konto am zentralen Keycloak (Realm `itportal`). |
| PKI | Serverzertifikat für den DNS-Namen mit der Kette der internen CA. Es kann auch nach der Installation in der Werkbank hochgeladen werden. |
| Werkzeuge | keine. `jq`, `age`, Podman usw. installiert das Skript. Nur der Proxy für `dnf` muss eingerichtet sein. |
| Personen | Fünf Verwahrende für die OpenBao-Schlüsselteile (Kryptokonzept). |

# Schritt 1 – Vorbereiten

Auf dem Server (Konsole oder SSH, mit dem Konto aus der AlmaLinux-Installation):

1. **Persönliches Admin-Konto mit SSH-Schlüssel.** Nach der Härtung ist SSH nur noch mit Schlüssel möglich. Das Skript bricht ab, wenn ein Konto aus `ADMIN_USERS` keinen Schlüssel hat.
   ```bash
   sudo useradd -m -G wheel vorname.nachname      # falls noch nicht vorhanden
   sudo passwd vorname.nachname                   # Kennwort für sudo
   # vom eigenen Rechner aus:
   ssh-copy-id -i ~/.ssh/id_ed25519.pub vorname.nachname@<server>
   ```
   Danach testen, dass `ssh vorname.nachname@<server>` ohne Kennwortabfrage klappt und `sudo -v` geht.
2. **Konsolenzugang** (VM-Konsole) für den Notfall bereithalten.
3. **DNS:** Der Name der Werkbank (z. B. `werkbank.firma.local`) zeigt auf die IP des Servers.
4. **Firewall im Netz:**
   * eingehend zum Server: TCP 443 (und 80, leitet auf 443 um) sowie TCP 22 aus dem Admin-Netz,
   * ausgehend vom Server: der Proxy, der zentrale Keycloak (TCP 443) und alle Ziele, die überwacht werden sollen. Über den Proxy lädt die Installation Container-Images und npm-Pakete: `registry-1.docker.io`, `auth.docker.io`, `production.cloudflare.docker.com`, `quay.io` mit `*.quay.io`, `registry.npmjs.org`, `dl-cdn.alpinelinux.org` und für `dnf` die AlmaLinux- und EPEL-Spiegel.
5. **Zertifikate:** Die CA-Kette der Bw-PKI (PCA3), mit der der zentrale Keycloak signiert ist, ist mitgeliefert (`install/ca/bw-pki-pca3.pem`, Fingerabdrücke in `install/ca/README.md`). Nur bei Bedarf zusätzlich: weitere CAs als PEM (z. B. die der TLS-Inspektion des Proxys) und, falls schon vorhanden, Serverzertifikat und Schlüssel für den Namen der Werkbank als PEM. Ohne Serverzertifikat erzeugt das Skript ein vorläufiges; das echte lässt sich später in der Werkbank als `.p12` hochladen.
6. **Zentraler Keycloak:** Ein Master-Admin-Konto muss bereitstehen (am Anfang das Startkonto `kc-bootstrap`). Der Keycloak muss `/auth/admin` und `/auth/realms/master` von der IP der Werkbank zulassen: `KC_ADMIN_CIDR` auf den Keycloak-Knoten. Die Werkbank braucht diese Freigabe auch im Betrieb, wenn die Nutzerverwaltung eingeschaltet ist. Läuft der Keycloak noch im Portal, heißt die Einstellung dort `ADMIN_ALLOW_CIDR` (Vorgabe `all`).

# Schritt 2 – Repository klonen

Das Repository ist privat. Der Server holt es mit einem nur lesenden **Deploy-Key**, das erledigt `github-zugang.sh` (auch über den Proxy aus `/etc/dnf/dnf.conf`). Das Skript zuerst am eigenen PC laden: bei GitHub anmelden, `fedora-hardening/scripts/github-zugang.sh` öffnen und **Download raw file** wählen. Dann auf den Server kopieren:

```bash
# am eigenen PC, im Ordner mit der Datei:
scp github-zugang.sh vorname.nachname@<server>:
```

```bash
# auf dem Server:
sudo dnf -y install git nmap-ncat
chmod +x ~/github-zugang.sh
~/github-zugang.sh klonen rainysanityy/admin-werkbank ~/admin-werkbank
cd ~/admin-werkbank
```

Das Skript zeigt einen öffentlichen Schlüssel und wartet. Im Repository unter *Settings → Deploy keys → Add deploy key* eintragen, **Allow write access** nicht ankreuzen, dann Enter drücken. Die Verbindung läuft über `ssh.github.com:443`; der Proxy muss sie ohne TLS-Inspektion durchlassen. Mehr dazu in `fedora-hardening/GITHUB-ZUGANG.md`. Ohne GitHub-Zugang vom Server geht es mit dem Paket aus `./scripts/make-release.sh`: per `scp` übertragen, mit `sha256sum -c` prüfen, mit `tar xzf` entpacken und dann weiter wie unten.

# Schritt 3 – Installation starten

```bash
sudo ./install.sh
```

`install.sh` fragt die Angaben ab und schlägt passende Werte vor. Enter übernimmt den Vorschlag.

| Frage | Vorschlag oder Beispiel |
|---|---|
| Name der Werkbank im DNS | `hostname -f` des Servers |
| Adresse des zentralen Keycloak | z. B. `https://login.firma.local` (ohne `/auth`) |
| Keycloak-Realm | `itportal` |
| Admin-Konten mit SSH-Schlüssel | das Konto, mit dem `sudo` aufgerufen wurde. Ohne Schlüssel bricht das Skript mit Hinweis ab |
| Netz für SSH und Netz für den Browser | das Netz der Server-IP, z. B. `10.10.0.0/24`; `all` = alle |
| Interne Ziele ohne Proxy | Domäne des Servers und die privaten Netze |
| Weitere CA-Datei | erste eigene Datei unter `/etc/pki/ca-trust/source/anchors/`, sonst leer. Die Bw-PKI-Kette ist mitgeliefert und muss hier nicht angegeben werden |
| Serverzertifikat und Schlüssel | leer = vorläufig selbstsigniert (später als `.p12` in der Werkbank tauschen) |
| Interne Zeitserver | z. B. die Domänencontroller. Ohne erreichbare Zeitquelle warnt die Installation |
| Sicherung (`app` oder `vm`) | `app` = die Werkbank sichert sich täglich selbst, verschlüsselt. `vm` = die ganze VM wird täglich gesichert |
| age-Schlüssel fürs Backup | nur bei `app`; leer = später (Schritt 7) |
| Platz für Aufzeichnungen in MB | 2048 bei `app`, 20480 bei `vm`. Darüber löscht die Werkbank die ältesten |
| TLS-Inspektion im Proxy, RSA-2048 | Enter = Nein. Nur mit *j* beantworten, wenn es zutrifft: Die RSA-Frage senkt die Mindestlänge für den ganzen Server |

Nach der Zusammenfassung und *J* speichert das Skript die Angaben in `/root/werkbank-install.conf` und startet die Installation (Schritt 4). Kennwörter fragt es nicht ab; alle Secrets erzeugt die Installation selbst.

| Aufruf | Wirkung |
|---|---|
| `sudo ./install.sh` | erneuter Lauf mit den gespeicherten Angaben |
| `sudo ./install.sh --neu` | Angaben neu abfragen |
| `sudo ./install.sh --update` | nach `git pull` eine neue Version einspielen; `.env`, Secrets und Zertifikat bleiben |
| `sudo ./install.sh --redo-hardening` | Härtung erneut ausführen, z. B. nach Änderung der Zeitserver |

Ohne Rückfragen geht es mit einer ausgefüllten Vorlage: `install/install.conf.example` nach `/root/werkbank-install.conf` kopieren, anpassen und `sudo ./install/werkbank-install.sh /root/werkbank-install.conf` aufrufen. Die Einstellungen der Vorlage erklärt Anhang B.

# Schritt 4 – Was die Installation macht

`install.sh` startet `install/werkbank-install.sh`. Das Skript arbeitet acht Schritte ab und zeigt jeden mit Nummer an:

1. **Vorprüfung:** AlmaLinux 10 (oder Fedora), Konfiguration, SSH-Schlüssel der Admins.
2. **Proxy:** übernimmt `proxy=` aus `/etc/dnf/dnf.conf` und setzt ihn für curl, git und Podman.
3. **Interne CA** in den Vertrauensspeicher: immer die mitgelieferte Bw-PKI-Kette (abschaltbar mit `BW_PKI_CA=0`) und zusätzlich `CA_FILE`, falls gesetzt. Damit vertrauen Backend und `keycloak-setup.sh` dem zentralen Keycloak; die TLS-Prüfung bleibt immer eingeschaltet. Danach prüft das Skript die Zertifikate von Docker Hub, Quay und npm. Bricht der Proxy TLS auf, nennt es den Aussteller, dessen CA in die CA-Datei gehört. Haben die Zertifikate RSA-Schlüssel unter 3072 Bit (TLS-Inspektion), setzt es die dokumentierte Ausnahme `CRYPTO_MIN_RSA=2048`, weil die BSI-Crypto-Policy sonst curl, dnf und git sperrt. Geht das Internet über den Proxy nicht, bricht das Skript ab, bevor es etwas ändert.
4. **Härtung** mit `fedora-hardening/scripts/harden.sh` (der Ordnername ist historisch): SELinux, SSH nur mit Schlüssel, firewalld-Zone `werkbank`, auditd, AIDE, automatische Sicherheitsupdates, Kernel-Parameter, Heap-Härtung, Anwendungskontrolle im Beobachtungsmodus, Honeypot-Datei, Dienstkonto `werkbank` mit rootless Podman, Backup-Timer und stündlicher Härtungsbericht. Dauer 5 bis 15 Minuten.
5. **Anwendung** nach `/srv/werkbank/app`, Eigentümer `werkbank`; installiert `werkbank-ctl` (siehe unten).
6. **`.env` und Secrets:** schreibt die Werte aus der Konfiguration in `.env` und erzeugt mit `init-secrets.sh` Datenbank-Kennwörter, Vault-Schlüssel, Protokoll-Schlüssel, die Token für SSH- und RDP-Gateway und die CA für OpenBao.
7. **TLS-Zertifikat:** eingespielt (Schlüssel und Name werden geprüft) oder vorläufig selbstsigniert.
8. **Bauen und starten:** `quadlet-ctl build --pull` und `quadlet-ctl pull` (Images mit Podman), `quadlet-ctl units` (erzeugt aus `docker-compose.yml` die systemd-Units) und `quadlet-ctl up`. Das Skript wartet, bis alle Dienste `healthy` sind. `openbao` bleibt bis Schritt 6 dieser Anleitung absichtlich `unhealthy`.

Hat die VM ein TPM 2.0 (vTPM) und ist der age-Schlüssel fürs Backup gesetzt, legt die Installation die Secret-Dateien am Ende verschlüsselt ab (Kapitel *Optional – Anwendungskontrolle, Honeypot und Geheimnisse mit TPM*).

Am Ende zeigt das Skript die offenen Schritte. Bricht es ab, steht die Ursache in der letzten Zeile. Die Protokolle liegen unter `/var/log/werkbank-install.log`, `/var/log/werkbank-hardening.log` und `/var/log/werkbank-build.log`. Nach der Korrektur `sudo ./install.sh` erneut starten: Die Härtung läuft nur einmal, alles andere ist wiederholbar und überschreibt keine Secrets.

::: warning
Die SSH-Sitzung während der Installation offen lassen. Vor dem Schließen in einem **zweiten** Fenster prüfen, dass die Anmeldung per Schlüssel noch klappt.
:::

## werkbank-ctl und die Container

Das Dienstkonto `werkbank` hat keine Anmelde-Shell. Alle Befehle für die Container laufen deshalb über `sudo werkbank-ctl …`. Der Befehl wechselt nach `/srv/werkbank/app` und setzt die Umgebung von rootless Podman. Ohne weitere Angabe öffnet er eine Shell als `werkbank`.

Die Container laufen mit rootless Podman unter dem Dienstkonto, jeder als eigener systemd-Benutzerdienst `werkbank-<dienst>.service` (Quadlet). `docker-compose.yml` bleibt die Beschreibung der Dienste. `install/quadlet-ctl` erzeugt daraus die Units unter `~werkbank/.config/containers/systemd/werkbank/` und startet nur neu, was sich geändert hat. Die Werte aus der `.env` stehen in den Units; eine Änderung der `.env` wirkt deshalb erst nach `quadlet-ctl up`. Der Proxy nimmt die Ports 8443 und 8080 per systemd-Socket an, damit nginx die echte Client-IP sieht.

| Befehl | Wirkung |
|---|---|
| `sudo werkbank-ctl status` | alle Dienste mit Zustand (`healthy`, `starting` …) |
| `sudo werkbank-ctl logs -n 100 backend` | die letzten 100 Zeilen eines Dienstes aus dem Journal; `-f` läuft mit |
| `sudo werkbank-ctl restart backend` | einen Dienst neu starten |
| `sudo werkbank-ctl quadlet-ctl up` | Units neu erzeugen und Geändertes neu starten, z. B. nach einer Änderung der `.env` |
| `sudo werkbank-ctl quadlet-ctl exec db psql …` | Befehl im Container |

::: warning
`sudo werkbank-ctl restart` **ohne** Dienstnamen startet alle Dienste neu, auch OpenBao. Danach ist der Vault versiegelt und braucht drei Schlüsselteile.
:::

Gewohnte Aufrufe wie `sudo werkbank-ctl docker compose ps`, `logs`, `restart`, `up` oder `exec` werden übersetzt.

# Schritt 5 – Keycloak einrichten

Am Ende fragt `install.sh`, ob Keycloak gleich eingerichtet werden soll. Später oder erneut:

```bash
sudo /srv/werkbank/app/install/keycloak-setup.sh
```

Das Skript fragt:

* verdeckt nach Master-Admin und Kennwort von Keycloak,
* nach dem eigenen Anmeldenamen (wird in `/Werkbank-Admins` aufgenommen),
* ob die Nutzerverwaltung eingerichtet werden soll (empfohlen: *J*),
* nach dem aktuellen Einmalcode, falls das Master-Admin-Konto TOTP hat.

Es läuft in einem Node-Container; Node muss nicht installiert sein. Angelegt werden Rollen, Gruppen und Clients wie in Anhang A.6 beschrieben. Das Secret der Nutzerverwaltung landet direkt in `secrets/`. Das Kennwort wird weder gespeichert noch in der Shell-Historie abgelegt.

Danach `https://WERKBANK_HOSTNAME` aufrufen und anmelden. Das eigene Konto braucht TOTP in Keycloak, sonst lehnt die Werkbank die Anmeldung ab.

| Meldung | Ursache und Abhilfe |
|---|---|
| `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` oder `self-signed certificate in certificate chain` | Der Container kennt die CA des Keycloak-Zertifikats nicht. Das Skript vertraut dem Vertrauensspeicher des Hosts, der mitgelieferten Bw-PKI-Kette und `CA_FILE` aus `/root/werkbank-install.conf`. Eine andere CA als Argument mitgeben (`sudo …/install/keycloak-setup.sh /pfad/kette.pem`) oder dauerhaft als `CA_FILE` eintragen und `sudo ./install.sh --update` ausführen, damit auch das Backend sie kennt. Welche CA fehlt, zeigt `openssl s_client -connect KEYCLOAK:443 -showcerts </dev/null` (`KEYCLOAK` = Name des zentralen Keycloak) |
| HTTP 403 | Der Keycloak lässt die IP der Werkbank nicht an die Admin-Schnittstelle. Auf den Keycloak-Knoten `KC_ADMIN_CIDR` erweitern (Keycloak im Portal: `ADMIN_ALLOW_CIDR`) |
| Browser zeigt **421 Misdirected Request** | Es wurde ein anderer Name aufgerufen als `WERKBANK_HOSTNAME`, z. B. ein DNS-Alias. Die Werkbank antwortet bewusst nur unter einem Namen, weil Keycloak-Client und TLS-Zertifikat daran hängen. Den eingestellten Namen aufrufen (`grep WERKBANK_HOSTNAME /root/werkbank-install.conf`) oder den Namen ändern: in `/root/werkbank-install.conf` eintragen, `sudo ./install.sh --update` (erzeugt das vorläufige Zertifikat neu) und `keycloak-setup.sh` erneut ausführen (gleicht den Client ab) |

# Schritt 6 – OpenBao einrichten

::: warning
Diesen Schritt nur mit den fünf Verwahrenden durchführen. Die Schlüsselteile erscheinen **einmalig** auf dem Bildschirm und werden nirgends gespeichert.
:::

**Über die Oberfläche (empfohlen):** Als Admin anmelden und **Vault** öffnen. Die Karte **OpenBao einrichten** erscheint, solange OpenBao noch nicht eingerichtet ist. Teile und Schwelle prüfen (Vorgabe 5 und 3), den eigenen Vault-Code eingeben (falls schon eingerichtet), bestätigen und **OpenBao jetzt einrichten** wählen. Danach zeigt die Seite die Schlüsselteile **einmal** an. Jeden Teil der verwahrenden Person übergeben und abhaken; erst dann lässt sich die Anzeige schließen. Ein Neustart ist nicht nötig. Die Bedienung beschreibt das Benutzerhandbuch, Abschnitt *OpenBao einrichten*.

**Auf dem Server (Alternative):**

```bash
sudo werkbank-ctl ./scripts/openbao-init.sh
sudo werkbank-ctl restart backend
```

Beide Wege

1. initialisieren OpenBao mit fünf Schlüsselteilen, von denen drei zum Entsperren nötig sind,
2. entsperren OpenBao,
3. legen den Transit-Schlüssel `werkbank-tresor` an (abgeleitet, nicht exportierbar, nicht löschbar, jährliche Rotation),
4. legen die AppRoles `werkbank` (nur Ver- und Entschlüsseln) und `werkbank-backup` (nur Snapshot) an,
5. widerrufen das Root-Token,
6. zeigen die fünf Schlüsselteile an.

Der Weg über die Oberfläche gibt der AppRole `werkbank` zusätzlich das Recht zum Versiegeln. Nach dem Weg über das Skript holt `openbao-seal-recht.sh` das nach (Schritt 8).

Jede verwahrende Person notiert **ihren** Teil handschriftlich oder druckt ihn aus und legt ihn in einen versiegelten, beschrifteten Umschlag. Die Übergabe wird im Übergabeprotokoll quittiert (Kryptokonzept, Anhang). Wurde das Skript benutzt: danach das Terminal schließen und den Verlauf löschen.

Prüfung: In der Werkbank steht unter **Vault** „Geheime Daten werden über OpenBao verschlüsselt“.

# Schritt 7 – Backup einrichten

Es gibt zwei Wege. Welcher gilt, legt das Betriebskonzept fest (*Datensicherung und Wiederherstellung*).

**App-Backup (Vorgabe):** Auf einem **Offline-Rechner** ein age-Schlüsselpaar erzeugen:

```bash
age-keygen -o werkbank-backup.key      # privater Schlüssel: bleibt offline
```

Den öffentlichen Schlüssel (`age1…`) in `/root/werkbank-install.conf` als `BACKUP_AGE_RECIPIENT` eintragen und übernehmen, falls er nicht schon bei der Installation angegeben wurde. Dann den Probelauf starten:

```bash
sudo ./install.sh --update                               # schreibt den Schlüssel in die .env
sudo werkbank-ctl ./scripts/backup.sh                    # Probelauf: ✓ Backup abgeschlossen (ok)
sudo systemctl enable --now werkbank-backup.timer        # täglich 02:15
```

Das Backup liegt verschlüsselt unter `/srv/backup/werkbank` und muss von dort auf ein Fremdsystem übertragen werden. Das TLS-Zertifikat der Werkbank mit seinem Schlüssel ist enthalten.

**Sicherung über die VM:** Wird die ganze VM täglich gesichert, bei der Installation `vm` wählen. Nachträglich: in `/root/werkbank-install.conf` `BACKUP_MODE=vm` setzen, `sudo ./install.sh --update` ausführen und den Timer abschalten (`sudo systemctl disable --now werkbank-backup.timer`). Im **Bastion-Cluster** ist das der einzige Weg, weil das App-Backup dort nicht funktioniert; die Einrichtung des Clusters setzt `BACKUP_MODE=vm` deshalb selbst.

# Schritt 8 – Neustart und Prüfung

```bash
sudo systemctl reboot                          # Kernel-Startparameter der Härtung
# nach dem Neustart, mit drei Schlüsselverwahrenden:
sudo werkbank-ctl ./scripts/openbao-unseal.sh
# einmalig, ebenfalls mit drei Verwahrenden, falls OpenBao per Skript eingerichtet wurde:
sudo werkbank-ctl ./scripts/openbao-seal-recht.sh
sudo werkbank-ctl status                       # alle Dienste healthy
sudo /srv/werkbank/app/fedora-hardening/scripts/verify.sh   # Exit-Code 0, SKIP = bewusst nicht umgesetzt
```

Entsperren geht auch auf der Vault-Seite: Drei Admins geben nacheinander je einen Teil ein. `openbao-seal-recht.sh` erlaubt der Werkbank, OpenBao über die Vault-Seite zu versiegeln; `--pruefen` zeigt, ob das Recht schon da ist.

Unter *Einstellungen → Härtung* erscheint spätestens nach einer Stunde der Bericht des Servers.

# Schritt 9 – Abnahme

Die Abnahme wird mit Datum und Namen im Betriebskonzept dokumentiert (Anhang *Prüfliste vor Produktivsetzung*). Zeilen zu Funktionen, die nicht eingerichtet sind, entfallen.

**Zugang und Anmeldung**

| Prüfung | Erwartung |
|---|---|
| `https://WERKBANK_HOSTNAME` aus dem Admin-Netz | Anmeldeseite von Keycloak |
| Aufruf aus einem anderen Netz | keine Verbindung (Firewall) bzw. 403 (`ALLOW_CIDR`) |
| Anmeldung ohne Werkbank-Rolle | „Kein Zugriff auf die Werkbank“, Eintrag `auth.denied` im Protokoll |
| Anmeldung ohne Einmalcode | „Zweiter Faktor erforderlich“ |
| Anmeldung mit Rolle und Einmalcode | Startseite mit Kacheln, Glocke oben rechts |
| Header-Prüfung, z. B. `curl -I` | HSTS, CSP, `X-Content-Type-Options`, keine Versionsangabe im `Server`-Header |
| `https://WERKBANK_HOSTNAME/status` aus dem Nutzernetz | Statusseite ohne Anmeldung, nur Dienste mit öffentlichem Namen |

**Vault und OpenBao**

| Prüfung | Erwartung |
|---|---|
| Vault öffnen | Sperrbildschirm; nach Einrichtung des TOTP-Codes entsperrt, die Restzeit läuft |
| Vault-Eintrag anlegen, anzeigen, löschen | funktioniert, drei Einträge im Protokoll |
| *Sperren*, dann fünfmal einen falschen Code eingeben | „Zu viele Fehlversuche“, Einträge `vault.unlock` (abgewiesen) im Protokoll |
| `sudo werkbank-ctl restart openbao` | Vault zeigt „versiegelt“ mit Fortschritt 0 von 3. Nach drei Teilen auf der Vault-Seite (oder `openbao-unseal.sh`) wieder bereit |

**Betrieb**

| Prüfung | Erwartung |
|---|---|
| *Einstellungen → Härtung* | Bericht vom Server, nicht älter als eine Stunde |
| `sudo /srv/werkbank/app/fedora-hardening/scripts/verify.sh` | Exit-Code 0 |
| `sudo werkbank-ctl ./scripts/backup.sh` | `✓ Backup abgeschlossen (ok)`. Entfällt mit `BACKUP_MODE=vm`; dann eine Wiederherstellung der VM proben |
| Monitor auf `https://WERKBANK_HOSTNAME/healthz` anlegen | nach einer Minute *Online* |
| Wartungsfenster für einen Monitor anlegen, Dienst stoppen | Monitor zeigt *Wartung*, keine Benachrichtigung |
| Nur Bastion-Cluster: `sudo werkbank-ha umschalten`, danach den aktiven Knoten ausschalten | Die Werkbank ist jeweils unter derselben Adresse wieder erreichbar. Dauer notieren; OpenBao muss auf beiden Knoten entsperrt sein |

**Rollen und Nutzerverwaltung**

| Prüfung | Erwartung |
|---|---|
| *Einstellungen → Nutzer* | Liste der Konten mit Werkbank-Zugang. Bei einem Testkonto das Kennwort zurücksetzen: temporäres Kennwort, Eintrag `user.password_reset` |
| Testkonto mit Rolle *Extern*; ein Werkzeug und *Server & IPs* (Lesen) freigeben | sieht nur dieses Werkzeug und die Server-Liste ohne Bearbeiten; `/api/team-links` und `/api/stock` antworten mit 403 |
| UHD: Transponder ausgeben, Verlust melden; Abteilungs-Link als UHD anlegen | Ausgabe im Verlauf, die Glocke meldet den Verlust; Link anlegen abgelehnt (HTTP 403) |
| Abteilungsleitung: *Besprechungen* bearbeiten, *Aufgaben* aus. Besprechung mit Aufgabe anlegen, *Ins Kanban* | Besprechung gespeichert; Übernahme abgelehnt (HTTP 403 `tasks_not_granted`). Als Admin übernommen: Karte im Kanban mit Schlagwort *Besprechung* |
| Onboarding mit Anmeldename starten, als diese Person anmelden | Onboarding auf der Startseite, nur eigene Schritte abhakbar |
| Testkonto unter *Einstellungen → Nutzer* löschen | Anmeldung in Werkbank und Portal nicht mehr möglich; `user.delete` im Protokoll. Das eigene Konto und der letzte Admin sind nicht löschbar |

**Agenten, Honeypot und Remote Access**

| Prüfung | Erwartung |
|---|---|
| Agent auf einem Testserver: `sudo werkbank-patch-agent` | meldet ohne Fehler; der Server erscheint unter *Sicherheit → Patch-Stand* |
| Nur mit `PATCH_STRICT_IP=1`: Agent mit kopiertem Token von einer fremden IP | HTTP 403, Eintrag `patch.report` (abgewiesen, `ip_mismatch`) im Protokoll |
| Honeypot-Datei auf einem Testserver lesen (`sudo cat` auf die Datei unter `/root`), danach `sudo werkbank-patch-agent` | Alarm in der Glocke aller Admins, Treffer unter *Sicherheit → Honeypot*. Als *Eigener Test* bewerten |
| SSH-Terminal auf einen Testserver, danach *Sicherheit → SSH-Sitzungen → Abspielen* | Sitzung läuft; Aufzeichnung abspielbar; Einträge `ssh.session.*` und `ssh.recording.view` |
| RDP auf einen Windows-Testserver (Zertifikat bestätigen), danach *Sicherheit → RDP-Sitzungen → Abspielen* | Desktop erscheint, Tastatur, Maus und Strg+Alt+Entf wirken; Aufzeichnung abspielbar; Einträge `rdp.cert.accept`, `rdp.session.*`, `rdp.recording.view` |
| Gespeichertes RDP-Zertifikat absichtlich verfälschen (Fingerabdruck in der Datenbank ändern) | Dialog zeigt *geändert*, Verbindung erst nach Bestätigung; `rdp.cert.mismatch` im Protokoll |

# Optional – Kopplung mit dem Service-Portal

Die Kopplung ist in der Vorgabe **aus**. Eingeschaltet erlaubt sie dem Portal (Pull-Modell, kein Datenbankzugriff),

* dem UHD in der Support-Übersicht und im Ticket zu zeigen, welche Artikel leer oder unter Mindestbestand sind,
* aus einem Ticket ein Gerät oder eine Menge auszubuchen (einmalig je Ticket-Referenz; im Journal mit Ticketnummer und `portal:<Anmeldename>`),
* die Fehlzeiten aus *Anwesenheit & Vertretung* für die Terminbuchung beim UHD zu lesen: nur Tage, an denen jemand nicht vor Ort ist, ohne Art, Bezeichnung oder Bemerkung.

Das Portal nutzt dazu ein eigenes Dienstkonto, das **nur** `/api/integration/` erreicht, und nur von der IP des Portal-Servers. Personen können diesen Pfad nicht nutzen.

Unabhängig davon kann die Werkbank das TLS-Zertifikat des Portals aus dem Vault **selbst ausrollen** (Push an `/api/integration/werkbank/tls` des Portals). Dafür braucht es nur den Empfang im Portal, nicht die übrige Kopplung.

## Einschalten

Je Server ein Skript:

1. **Werkbank:**

   ```bash
   sudo /srv/werkbank/app/install/portal-kopplung.sh
   ```

   Das Skript fragt die IP des Portal-Servers (Vorschlag: IP des Keycloak-Hosts), setzt `INTEGRATION_ENABLED=1` und `INTEGRATION_ALLOW_CIDR=<IP>/32` und legt über `keycloak-setup.sh` den vertraulichen Client `servicerequest-werkbank` mit der Rolle `werkbank-integration` an (einmal Master-Admin-Kennwort und Einmalcode). Dann startet es Backend und Proxy neu. Am Ende zeigt es das **Client-Secret** und ob das Portal dem Zertifikat der Werkbank vertrauen kann. Bei selbstsigniertem Zertifikat liegt die nötige Datei unter `/root/werkbank-ca-fuer-portal.pem`.

2. **Portal** (als `srp` in `/srv/srp/app`, Portal auf aktuellem Stand):

   ```bash
   ./scripts/werkbank-kopplung.sh
   ```

   Das Skript fragt Adresse der Werkbank, Client-Secret (verdeckt) und CA-Datei, prüft die Verbindung und schaltet die Kopplung ein. Am Ende steht „Backend erreicht die Werkbank: n Lagerartikel gelesen“.

3. **TLS-Zertifikat:** Die Frage im Portal-Skript „TLS-Zertifikat des Portals von der Werkbank ausrollen lassen?“ mit *J* beantworten (Vorgabe). Nur den Empfang einschalten, ohne die übrige Kopplung: `./scripts/werkbank-kopplung.sh --zertifikat` (fragt Adresse und IP der Werkbank). Danach genügt es, das neue Portal-Zertifikat in der Werkbank in den Vault zu laden (Benutzerhandbuch, *Zertifikat automatisch ausrollen*).

Voraussetzungen für den Push: In der Werkbank ist die Nutzerverwaltung eingerichtet (Client `werkbank-admin-api`, `secrets/werkbank_kc_admin_secret`); mit dessen Token meldet sich die Werkbank beim Portal an. Das Portal nimmt nur Token dieses Clients aus seinem Realm an und nur von `WERKBANK_PUSH_ALLOW_CIDR` (IP der Werkbank). Die Werkbank erreicht das Portal unter dem Ursprung des Keycloak (anders: `CERT_PORTAL_URL`) und vertraut seinem Zertifikat über den CA-Speicher des Servers.

| Einstellung (`.env` der Werkbank) | Vorgabe | Wirkung |
|---|---|---|
| `CERT_AUTO_ROLLOUT` | `1` | neues Zertifikat mit passendem Hostnamen automatisch zuweisen und ausrollen |
| `CERT_PORTAL_PUSH` | `1` | Push an das Portal; `0` = das Portal holt selbst ab |
| `CERT_PORTAL_URL` | Ursprung des Keycloak | Adresse des Portals; gilt auch für die Links „Im Service-Portal öffnen“ im Lager, wenn `PORTAL_URL` leer ist |
| `PORTAL_URL` | leer | eigene Adresse nur für die Links „Im Service-Portal öffnen“ im Lager. Nur nötig, wenn weder `CERT_PORTAL_URL` gesetzt noch die Kopplung eingeschaltet ist |
| `CERT_VERIFY_SECONDS` | `120` | so lange auf das neue Zertifikat am Ziel warten, sonst zurückrollen |

## Befehle und Fehlersuche

| Befehl (Werkbank) | Wirkung |
|---|---|
| `sudo …/install/portal-kopplung.sh --secret` | Client-Secret noch einmal anzeigen |
| `sudo …/install/portal-kopplung.sh --keycloak` | Dienstkonto in Keycloak neu einrichten |
| `sudo …/install/portal-kopplung.sh --aus` | Schnittstelle abschalten (404); im Portal danach `./scripts/werkbank-kopplung.sh --aus` |

| Meldung im Portal-Skript | Ursache |
|---|---|
| HTTP 403 | falsche IP in `INTEGRATION_ALLOW_CIDR`; das Skript auf der Werkbank erneut ausführen |
| TLS-Fehler | die CA-Datei im Portal passt nicht |
| „Anmeldung an der Werkbank fehlgeschlagen“ | Client-Secret falsch (`--secret`) |

# Optional – Agenten auf den Servern

Patch-Stand, Härtungsbericht, Anmeldeereignisse und Zugriffe auf die Honeypot-Datei kommen von einem kleinen Agenten auf jedem Server. Er meldet stündlich per HTTPS an die Werkbank (Push). Die Werkbank braucht keinen Zugang zu den Servern.

## Einrichten

1. **Netz:** In der Vorgabe dürfen Agenten aus allen Netzen melden (`AGENT_ALLOW_CIDR=all`); der Schutz ist das Token je Server. Empfohlen ist, auf die Servernetze einzuschränken: in `/root/werkbank-install.conf` eintragen, dann `sudo ./install.sh --update`.
2. **Firewall:** Server → Werkbank **TCP 443** freigeben.
3. **Vorher das PKI-Zertifikat der Werkbank hochladen** (*Einstellungen → Zertifikat*). Mit dem vorläufigen selbstsignierten Zertifikat brechen curl und PowerShell auf den Servern mit „self-signed certificate“ ab; die Werkbank warnt dann im Dialog. Die Server müssen die ausstellende CA kennen (Bw-PKI: `install/ca/bw-pki-pca3.pem` nach `/etc/pki/ca-trust/source/anchors/`, dann `update-ca-trust`).
4. In der Werkbank den Server öffnen und **Agent einrichten** wählen. Das Token wird einmal angezeigt, mit den passenden Befehlen:
   * **Linux** (AlmaLinux, RHEL, Rocky, Fedora: dnf; Debian, Ubuntu: apt; SUSE: zypper; braucht `curl`): Der Block beginnt mit `sudo bash -s <<'WERKBANK_AGENT'` und läuft als Ganzes als root. Komplett einfügen, mit einem sudo-berechtigten Konto. Das Skript liegt danach unter `/usr/local/sbin/werkbank-patch-agent`, das Token unter `/etc/werkbank-agent/token` (0600). `werkbank-patch-agent --install-timer` legt einen gehärteten systemd-Timer an. Test: `sudo werkbank-patch-agent --dry-run`.
   * **Windows Server** (PowerShell 5.1 als Administrator): Skript und Token nach `C:\ProgramData\WerkbankAgent`. `-Install -Url https://WERKBANK_HOSTNAME` setzt die Rechte (nur SYSTEM und Administratoren) und legt eine stündliche Aufgabe als SYSTEM an.
5. Nach einigen Minuten steht der Server unter *Sicherheit → Patch-Stand* als *Aktuell*, *Updates offen* usw.

Für viele Server lässt sich der Ablauf per Ansible oder GPO verteilen. Das Token ist je Server verschieden und wird in der Werkbank erzeugt.

## Was der Agent meldet

| Meldung | Inhalt | Einstellung in `/etc/werkbank-agent/agent.conf` |
|---|---|---|
| Patch-Stand (Linux und Windows) | offene Updates je Paket mit Quelle, Hinweis (Advisory), Schweregrad und CVEs (dnf, Windows Update; bei apt nur die Quelle); automatische Updates, Neustart-Bedarf mit Gründen, neu zu startende Dienste, installierte Kernel, Paketquellen, Update-Verlauf | – |
| Härtungsbericht (Linux) | Bericht von `security-report.sh`, wenn die Härtung dieses Projekts auf dem Server läuft. Sonst das Ergebnis der Härtungsprüfung `werkbank-security-check`, wenn sie installiert ist | `SECURITY_REPORT=aus` schaltet ab; `SECURITY_REPORT=/pfad/report.json` nennt einen anderen Bericht |
| Anmeldeereignisse (Linux) | aus dem Journal (sshd und sudo): Zeitpunkt, Art, Konto, Quell-IP. Beim ersten Lauf die letzten 24 Stunden, danach ab der gemerkten Stelle | `LOGINS=0` schaltet ab |
| Zugriffe auf die Honeypot-Datei (Linux) | aus dem Audit-Protokoll, wenn die Honeypot-Datei der Härtung eingerichtet ist | `LOGINS=0` schaltet ab |

Der Windows-Agent meldet nur den Patch-Stand. Die Meldung zum Patch-Stand darf bis 512 KB groß sein, die Sicherheitsmeldung bis 1 MB. Steht ein eigener Proxy vor der Werkbank, muss er dieselben Größen zulassen.

**Härtungsprüfung für Server ohne die Härtung dieses Projekts** (nur lesend; AlmaLinux, RHEL, Fedora, Ubuntu, Debian): am einfachsten per Web-SSH mit dem Schnellbefehl *Härtungsprüfung laden, ausführen und melden*, oder von Hand:

```bash
sudo curl -fsS --proto '=https' -o /usr/local/sbin/werkbank-security-check \
     https://WERKBANK_HOSTNAME/agent/werkbank-security-check.sh
sudo chmod 0755 /usr/local/sbin/werkbank-security-check
sudo werkbank-security-check        # lesbare Ausgabe, ändert nichts
```

## Agent aktualisieren

Eine neue Fassung des Agenten kommt mit einem Update der Werkbank. Auf den Servern wird sie mit dem Schnellbefehl *Patch-Agent neu laden* (Web-SSH) übernommen oder von Hand:

```bash
sudo curl -fsS --proto '=https' -o /usr/local/sbin/werkbank-patch-agent \
     https://WERKBANK_HOSTNAME/agent/werkbank-patch-agent.sh
sudo chmod 0755 /usr/local/sbin/werkbank-patch-agent
sudo werkbank-patch-agent --install-timer
sudo werkbank-patch-agent --dry-run | tail -n 30   # zeigt Härtung und Anmeldungen
```

Die Fassung zeigt `werkbank-patch-agent --version`. Unter Windows das Skript neu herunterladen und `-Install` erneut ausführen.

## Zertifikat der Werkbank gewechselt: Agenten umstellen

Sobald die Werkbank ein Zertifikat aus der PKI hat, vertrauen die Agenten der **ausstellenden CA** statt dem früheren selbstsignierten Zertifikat. Die Werkbank liefert die CA-Kette ihres aktiven Zertifikats unter `https://WERKBANK_HOSTNAME/api/agent/ca.pem` aus (nur CA-Zertifikate, keine Geheimnisse; erreichbar aus `ALLOW_CIDR` und `AGENT_ALLOW_CIDR`). Die Prüfsumme zeigt *Patch-Stand → Agent einrichten*.

* **Linux, schon eingerichtete Server:** *Remote Access → SSH → Mehrere Server*, Server wählen (bis 10), Schnellbefehl *Patch-Agent auf neues Werkbank-Zertifikat umstellen*. Er lädt die CA-Kette, prüft die Prüfsumme, entfernt das alte selbstsignierte Zertifikat aus dem Vertrauensspeicher, nimmt die Kette auf, streicht einen alten Eintrag `WERKBANK_CA=…werkbank.crt` aus `agent.conf` und meldet sofort. Von Hand: Befehle unter *Patch-Stand → Server → Agent einrichten → Zertifikatsfehler?*.
* **Windows:** Server in der Domäne vertrauen der Bw-PKI meist schon per GPO; dann genügt `Start-ScheduledTask 'Werkbank Patch-Agent'`. Sonst den PowerShell-Block unter *Patch-Stand → Server → Agent einrichten → Zertifikatsfehler?* als Administrator ausführen. Er prüft die Prüfsumme, legt die Wurzel unter *Vertrauenswürdige Stammzertifizierungsstellen* und die Zwischen-CAs unter *Zwischenzertifizierungsstellen* (Computer) ab und entfernt ein früher importiertes selbstsigniertes Zertifikat der Werkbank.

Der Agent und die Schnellbefehle verbinden sich **ohne Web-Proxy** direkt mit der Werkbank, auch wenn auf dem Server `https_proxy` gesetzt ist. Ein TLS-prüfender Proxy zeigt sonst ein fremdes Zertifikat (curl-Fehler 60) oder sperrt die Anfrage (403). Muss der Weg doch über den Proxy gehen: `USE_PROXY=1` in `agent.conf`. Eine eigene CA-Datei nennt `WERKBANK_CA=/pfad/ca.pem`. Ein 403 direkt von der Werkbank heißt: Die IP des Servers liegt nicht in `AGENT_ALLOW_CIDR`, oder sie weicht mit `PATCH_STRICT_IP=1` von der im Inventar hinterlegten ab.

Prüfen: `sudo werkbank-patch-agent` meldet ohne Fehler; im Patch-Stand ist *Letzte Meldung* aktuell.

# Optional – Web-SSH-Terminal

Das Gateway (`sshgw`, eigener Container ohne Zugang zu Datenbank und OpenBao) baut die SSH-Verbindungen auf. Nach der Installation ist es eingeschaltet. Es fehlen nur:

1. **Firewall:** Werkbank-Host → Zielserver **TCP 22** (oder der abweichende Port). Die Ziele lassen sich mit `SSH_ALLOW_CIDR` auf Netze einschränken.
2. **Schlüssel:** Auf den Zielservern ein persönliches Konto oder ein Funktionskonto mit öffentlichem Schlüssel einrichten. Den privaten Schlüssel als Vault-Eintrag *SSH-Schlüssel* ablegen, optional dem Server zugeordnet.
3. **Prüfen:** Server öffnen → **SSH-Terminal**. Den angezeigten Fingerabdruck mit `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` auf dem Server vergleichen und bestätigen.

Erlaubte Verfahren (TR-02102-4): Host-Schlüssel Ed25519, ECDSA oder RSA ab 3072 Bit; Schlüsseltausch mit curve25519 oder ECDH; AES-GCM oder ChaCha20-Poly1305. Ältere Server, z. B. nur mit `ssh-rsa` und SHA-1, werden abgewiesen.

Abschalten: `secrets/werkbank_sshgw_token` leeren (nicht löschen) und `sudo werkbank-ctl restart backend sshgw`.

# Optional – Web-RDP (Remotedesktop)

Zwei Container bauen die RDP-Verbindungen auf: `rdpgw` (Gateway, nimmt die WebSocket-Verbindung des Browsers an, ohne Zugang zu Datenbank und OpenBao) und `guacd` (offizielles Image von Apache Guacamole 1.6.0, spricht RDP mit den Servern, nur vom Gateway erreichbar). Nach der Installation ist Web-RDP eingeschaltet. Es fehlen nur:

1. **Firewall:** Werkbank-Host → Windows-Server **TCP 3389** (oder der abweichende Port), sowohl für `guacd` (Sitzung) als auch für das Backend (Abruf des Zertifikats vor jeder Sitzung). Die Ziele lassen sich mit `RDP_ALLOW_CIDR` einschränken.
2. **Windows-Server:** Remotedesktop an, **NLA** an (Vorgabe seit Server 2012), Konten in der Gruppe *Remotedesktopbenutzer* oder Administratoren.
3. **Zugangsdaten:** als Vault-Eintrag *Kennwort* ablegen (Benutzer `DOMÄNE\name` oder nur `name`), optional dem Server zugeordnet.
4. **Inventar:** unter *Betriebssystem* „Windows …“ eintragen. Dann erscheint der Server unter **Remote Access → RDP**.
5. **Prüfen:** Server wählen, das angezeigte Zertifikat mit `Get-ChildItem 'Cert:\LocalMachine\Remote Desktop'` vergleichen (Thumbprint = SHA-1), bestätigen und verbinden.

Die Einstellungen (`RDP_SECURITY`, `RDP_CLIPBOARD`, `RDP_KEYBOARD`, Aufzeichnung, Grenzen) stehen in Anhang B. Abschalten: `secrets/werkbank_rdpgw_token` leeren (nicht löschen) und `sudo werkbank-ctl restart backend rdpgw`.

**Ressourcen:** Eine RDP-Sitzung braucht in `guacd` etwa 50 bis 150 MB Arbeitsspeicher und beim Bildaufbau spürbar CPU. Das Limit des Containers liegt bei 1,5 GB und 2 CPUs. Aufzeichnungen belegen je nach Bildinhalt etwa 1 bis 20 MB je Stunde in der Datenbank und zusätzlich in jeder täglichen Sicherung (Betriebskonzept, *Kapazität und Performance*). Die Werte sind Schätzungen.

# Optional – vCenter-Bastion anbinden

Der vCenter-Bastion ist ein **eigener Server** (Repository `vcenter-bastion`) und der einzige Weg zu vCenter, ISP, ISP Plus, Proxy und weiteren Oberflächen des Management-Netzes. Er belegt Port 443 und hat einen eigenen Paketfilter; er läuft also nicht auf den Werkbank-Knoten. Die Werkbank vergibt nur die Rechte und verlinkt die Oberflächen.

1. In der `.env` der Werkbank `BASTION_URL` setzen, z. B. `https://bastion.mgmt.example.local/`. `BASTION_GROUP` bleibt in der Vorgabe `/Bastion`.
2. `sudo werkbank-ctl quadlet-ctl up`. Im Bastion-Cluster die `.env` auf beiden Knoten ändern.
3. Der Werkbank-Server muss den Bastion per HTTPS (443) erreichen und dessen Zertifikat vertrauen (`CA_BUNDLE`). `install.sh` am Bastion gibt dafür die IP hinter dem Namen der Werkbank frei. Im Bastion-Cluster der Werkbank dort bei *Netze der Admin-PCs* zusätzlich die IPs **beider Knoten** angeben: Ausgehend nutzt jeder Knoten seine eigene Adresse, nicht die gemeinsame.

Danach liest die Werkbank die Oberflächen aus `BASTION_URL/apps.json`. Unter *Einstellungen → Nutzer* erscheint je Oberfläche eine Spalte; sie vergibt und entzieht die Keycloak-Gruppe `/Bastion/<name>`. Unter *Einstellungen → Rollen* im Abschnitt *Bastion* lassen sich Oberflächen für ganze Rollen freigeben. Im Menü zeigt **Bastion** jedem Konto nur die freigegebenen Oberflächen. Gruppen, Rolle und Anmelde-Flow legt `install.sh` im Repository `vcenter-bastion` an; die Nutzerverwaltung der Werkbank braucht dafür keine weiteren Rechte.

# Optional – Zentraler Log-Server

Mit `LOG_SERVER` (Host oder `host:port`, Vorgabe-Port 6514) in `/root/werkbank-install.conf` leitet der Server Journal, auditd, Container-Protokolle und das OpenBao-Audit-Log per rsyslog über TLS an den zentralen Log-Server weiter. Einrichtung des Log-Servers: README im Repository `logserver`.

Empfohlen ist der Weg über einen Zertifikatsantrag: Der private Schlüssel verlässt den Werkbank-Server dabei nie, und was zwischen den Terminals kopiert wird, ist nicht geheim.

1. Auf dem Werkbank-Server den Antrag erzeugen: `sudo werkbank-log-client.sh --csr <name>`. Liegt das Skript noch nicht unter `/usr/local/sbin`, hilft der Schnellbefehl *Log-Weiterleitung: Antrag erzeugen*.
2. Auf dem Log-Server unterschreiben: `sudo logserver-ctl client-signieren <name> <IP>`, den Antrag einfügen und mit Strg+D abschließen.
3. Den ausgegebenen Block (`sudo werkbank-log-client.sh --paket - …`) auf dem Werkbank-Server einfügen.
4. In `/root/werkbank-install.conf` `LOG_SERVER=<log-server>` eintragen, `LOG_CLIENT_PAKET` leer lassen, dann `sudo ./install.sh --update`. So bleibt die Weiterleitung bei Updates erhalten.

Alternativ erzeugt `sudo logserver-ctl client-neu <name> <IP>` auf dem Log-Server ein fertiges Paket samt Schlüssel. Es wird kopiert, als `LOG_CLIENT_PAKET=/root/<name>.tar.gz` eingetragen und nach `sudo ./install.sh --update` auf beiden Seiten gelöscht.

Ohne eingespieltes Zertifikat überspringt die Installation die Weiterleitung und meldet das als Hinweis. Ohne `LOG_SERVER` erscheint die Maßnahme in der Härtungsübersicht als *nicht umgesetzt*.

**Protokolle in der Werkbank lesen (optional).** *Sicherheit → Log-Server* durchsucht die Protokolle über SSH. Auf dem Log-Server öffnet das keinen neuen Port und startet keinen Webserver. Voraussetzung: Web-SSH ist eingerichtet, und der Log-Server läuft mit einem Stand, der den Lesezugang kennt (`sudo ./logserver-install.sh --update`).

1. Den Log-Server unter *Server & IPs* mit seiner IP-Adresse anlegen.
2. *Sicherheit → Log-Server* öffnen, den Server wählen, die IP-Adresse der Werkbank eintragen (im Cluster beide Knoten, mit Komma) und auf *Weiter* klicken. Die Werkbank erzeugt ein eigenes Schlüsselpaar.
3. Den angezeigten Befehl auf dem Log-Server ausführen: `sudo logserver-ctl werkbank-freigeben <IP der Werkbank> '<Schlüssel>'`. Er legt das Konto `werkbank-lesen` an, das nur lesen kann, und öffnet SSH in der Firewall für genau diese Adresse.
4. In der Werkbank weiterklicken, den Fingerabdruck mit der Ausgabe des Befehls vergleichen und bestätigen.

Wieder entfernen: in der Werkbank *Verbindung entfernen*, auf dem Log-Server `sudo logserver-ctl werkbank-sperren`. Ist `SSH_ALLOW_CIDR` gesetzt, muss der Log-Server darin liegen.

# Optional – Anwendungskontrolle, Honeypot und Geheimnisse mit TPM

Die Installation richtet drei weitere Schutzmaßnahmen ein. Die Einstellungen stehen in `/root/werkbank-install.conf`.

**Anwendungskontrolle (fapolicyd)**, `ANWENDUNGSKONTROLLE=`: Vorgabe ist der Beobachtungsmodus. Er sperrt nichts und protokolliert nur. Nach etwa einer Woche Normalbetrieb prüfen und scharf schalten:

```bash
sudo anwendungskontrolle bericht     # leer? dann:
sudo anwendungskontrolle erzwingen
```

Steht etwas im Bericht, das gebraucht wird (z. B. ein eigenes Werkzeug unter `/home`): an einen festen Ort legen und `sudo anwendungskontrolle vertrauen /pfad` ausführen. `sudo anwendungskontrolle beobachten` schaltet zurück. Der Schnellbefehl *Anwendungskontrolle: Bericht* (Web-SSH) zeigt den Bericht für mehrere Server.

**Honeypot-Datei**, `KOEDER=`: Vorgabe an. Unter `/root` liegt eine Datei mit einem erfundenen Zugang. Jeder Lesezugriff erzeugt einen Alarm in der Werkbank (*Sicherheit → Honeypot*, Glocke). Die Audit-Regel greift nach dem nächsten Neustart. Die Datei bitte nicht öffnen: Auch Admins lösen den Alarm aus. `KOEDER=no` entfernt Datei und Regel.

**Geheimnisse mit TPM**, `GEHEIMNISSE=auto` (Vorgabe): Hat die VM ein TPM 2.0 (vTPM) und ist `BACKUP_AGE_RECIPIENT` gesetzt, liegen die Dateien in `secrets/` nur noch verschlüsselt auf der Platte und werden beim Start in den Arbeitsspeicher entschlüsselt. Ohne vTPM bleibt der Ordner, wie er ist (nur für das Dienstkonto lesbar). Nachrüsten: vTPM in VMware hinzufügen, dann `sudo ./install.sh --update`.

::: warning
Den privaten age-Schlüssel offline aufbewahren. Er öffnet auch die Notfallkopie der Geheimnisse, falls das TPM wegfällt, etwa nach der Wiederherstellung einer VM ohne vTPM: `sudo geheimnisse notfall werkbank /var/lib/geheimnisse/werkbank/notfall.tar.age schluessel.txt`.
:::

# Optional – Bastion-Cluster (zwei Knoten und Zeuge)

Statt auf einem einzelnen Server kann die Werkbank auf **zwei Knoten** laufen, die sich gegenseitig absichern. Fällt der aktive Knoten aus, übernimmt der andere selbsttätig; die Werkbank bleibt unter derselben Adresse erreichbar. Aus den Einstellungen ergibt sich eine Umschaltzeit von etwa 30 bis 60 Sekunden; gemessen wird sie in der Abnahme. Ein dritter kleiner Server (**Zeuge**, nur etcd) gibt die entscheidende Stimme und verhindert, dass beide Knoten gleichzeitig schreiben. Es darf die Zeugen-VM des Keycloak-Clusters sein (eigene etcd-Instanz auf den Ports 2479 und 2480).

| Baustein | Aufgabe |
|---|---|
| Patroni und PostgreSQL (auf dem Host) | Datenbank von Werkbank und OpenBao, synchrone Kopie auf dem Partner, automatische Umschaltung |
| etcd auf knoten1, knoten2 und Zeuge | Abstimmung (2 von 3 Stimmen) |
| Wächter `werkbank-ha-waechter` | Die Container der Werkbank laufen nur auf dem Knoten mit der Leader-Datenbank |
| keepalived | Die gemeinsame Adresse `HA_VIP` (DNS-Name der Werkbank) liegt auf dem aktiven Knoten |
| OpenBao | auf beiden Knoten, Speicher in der Cluster-Datenbank (aktiv und bereit) |

## Voraussetzungen für den Cluster

* Drei Server mit AlmaLinux 10 und festen IPv4-Adressen. knoten1 und knoten2 je wie der Einzelserver (4 vCPU, 8 GB RAM, 40 GB System, 100 GB Daten), denn jeder Knoten muss die Werkbank allein tragen. Die Datenbank liegt hier auf dem Host (`/var/lib/pgsql`); die Datenplatte dort einplanen. Zeuge: 1 bis 2 vCPU, 2 GB RAM, 20 GB.
* Eine freie Adresse `HA_VIP` im Netz der Knoten. Die VRRP-ID `HA_VRRP_ID` (Vorgabe 61) darf dort nicht belegt sein.
* Zwischen den drei Servern offen: 2479 und 2480 (etcd). Zwischen den Knoten zusätzlich 5432 (PostgreSQL), 8008 (Patroni), 8200 und 8201 (OpenBao) und VRRP (IP-Protokoll 112). Die Firewall auf den Servern setzen die Skripte selbst.
* Bei zwei Netzwerkkarten nur **eine** Standardroute (Dienstnetz). Die zweite Karte ohne Gateway: `sudo nmcli con mod <verbindung> ipv4.never-default yes && sudo nmcli con up <verbindung>`.

## Einrichtung

Die Kurzfassung; ausführlich in `ha/README.md`.

1. **knoten1:** In `/root/werkbank-install.conf` den Abschnitt *Bastion-Cluster* ausfüllen (`HA_ROLLE=knoten1`, `HA_KNOTEN1_IP`, `HA_KNOTEN2_IP`, `HA_ZEUGE_IP`, `HA_VIP`) und `sudo ./install/werkbank-install.sh /root/werkbank-install.conf` ausführen. Am Ende meldet das Skript „Noch keine Leader-Datenbank“. Das ist richtig so: Es fehlt die zweite Stimme.
2. **Zeuge:** Auf knoten1 `sudo werkbank-ha paket zeuge`, die Datei auf den Zeugen kopieren und dort `sudo ./ha/werkbank-ha.sh /root/werkbank-ha.conf --paket …` ausführen. Danach legt Patroni auf knoten1 die Datenbank an und der Wächter startet die Werkbank.
3. **Daten übernehmen** (optional, einmalig): auf der bisherigen Werkbank `sudo ./ha/umzug-export.sh`, auf knoten1 `sudo werkbank-ha umzug-import DATEI`, dann OpenBao mit den bisherigen Schlüsselteilen entsperren. Datenbank, OpenBao, Schlüssel, Token und Zertifikat ziehen mit um. Ohne Umzug: OpenBao wie in Schritt 6 einrichten.
4. **knoten2:** Auf knoten1 `sudo werkbank-ha paket knoten2`, die Datei mit `scp` auf knoten2 kopieren. Dort dieselbe Konfiguration mit `HA_ROLLE=knoten2` und `HA_PAKET=…`, Installation ausführen, `sudo werkbank-ha entsperren`.
5. **DNS:** den Namen der Werkbank auf `HA_VIP` umstellen. Prüfen: `sudo werkbank-ha status` auf beiden Knoten.
6. **Sicherung:** die tägliche VM-Sicherung für beide Knoten einrichten (Schritt 7). `BACKUP_MODE=vm` hat die Einrichtung schon in beide `.env` geschrieben.

::: warning
Das Paket für knoten2 enthält **alle Schlüssel** der Werkbank. Nur mit `scp` zwischen den Knoten übertragen und danach auf beiden Seiten mit `shred -u` löschen. Wird OpenBao später über die Vault-Seite neu eingerichtet, das Paket neu erstellen und auf knoten2 `--update` ausführen.
:::

## Was im Betrieb anders ist

* OpenBao muss nach jedem Neustart auf **jedem** Knoten entsperrt werden (`sudo werkbank-ha entsperren` oder die Vault-Seite auf dem aktiven Knoten). Ein versiegeltes OpenBao auf dem bereiten Knoten fällt sonst erst bei einer Umschaltung auf.
* Offene Web-SSH- und RDP-Sitzungen brechen bei einer Umschaltung ab. Anmeldungen bleiben gültig.
* Updates: erst auf der Kopie `--update`, dann `sudo werkbank-ha umschalten`, dann auf dem anderen Knoten.
* Die Anmeldung hängt weiter am zentralen Keycloak.

Befehle, Wartung und Störungen im Cluster beschreibt das Betriebskonzept.

# Umstieg von Fedora und Docker auf AlmaLinux 10 und Podman

Dieses Kapitel gilt nur für eine Werkbank, die noch auf Fedora mit Docker läuft. Eine Umstellung im laufenden Betrieb gibt es nicht: Die neue Werkbank entsteht auf einer **neuen VM**, die Daten ziehen um, die alte VM wird danach abgeschaltet.

1. Neue VM mit AlmaLinux 10 aufsetzen, Proxy in `/etc/dnf/dnf.conf` eintragen, Repository klonen, `sudo ./install.sh` wie in Schritt 3. Im Bastion-Cluster ist die neue VM `knoten1`; dafür muss der Zeuge laufen, sonst startet die Datenbank nicht.
2. Auf der **bisherigen** Werkbank den aktuellen Stand holen (`git pull`).
3. Daten übertragen:
   * **Ziel Bastion-Cluster:** auf der alten VM `sudo ./ha/umzug-export.sh`. Das Skript erkennt Docker selbst, hält die Werkbank an und schreibt `/root/werkbank-umzug-<datum>.tar` (Datenbank, OpenBao-Daten, Schlüssel, Token, Zertifikat). Die Datei mit `scp` auf knoten1 kopieren und dort `sudo werkbank-ha umzug-import DATEI` ausführen.
   * **Ziel Einzelserver:** auf der alten VM ein Backup ziehen (`sudo werkbank-ctl ./scripts/backup.sh`), auf die neue VM kopieren und dort einspielen: `sudo werkbank-ctl ./scripts/restore.sh <backup-verzeichnis> <age-schlüsseldatei>`. OpenBao darf auf der neuen VM vorher **nicht** eingerichtet sein; das Skript spielt den Stand auf das leere Volume ein. Das TLS-Zertifikat spielt das Skript mit ein, wenn es noch gilt und zum Namen der Werkbank passt; sonst wird es neu hochgeladen.
4. OpenBao mit den **bisherigen** Schlüsselteilen entsperren (Vault-Seite oder `openbao-unseal.sh`).
5. DNS bzw. IP auf die neue VM umstellen, Abnahme wie in Schritt 9. Die alte VM abschalten, aber erst löschen, wenn die Abnahme durch ist.

Im Betrieb gibt es danach keinen Docker-Dienst mehr. Jeder Container ist ein systemd-Benutzerdienst des Kontos `werkbank`, die Protokolle stehen im Journal, und die Befehle laufen über `sudo werkbank-ctl` (Schritt 4).

# Anhang A – Manuelle Installation

Dieselben Schritte, die `install/werkbank-install.sh` und `install/keycloak-setup.sh` ausführen, einzeln zum Nachvollziehen oder zur Fehlersuche.

## A.1 – Server bereitstellen

AlmaLinux 10 als Minimalinstallation aufsetzen, Partitionierung nach Möglichkeit mit LUKS2 und getrennten Mountpoints wie unter *Voraussetzungen*. Ein persönliches Admin-Konto mit öffentlichem SSH-Schlüssel anlegen. Konsolenzugang (VM-Konsole) für den Notfall sicherstellen.

## A.2 – Host härten

```bash
tar xzf admin-werkbank-<version>-<commit>.tar.gz
mv admin-werkbank-<version>-<commit> /tmp/admin-werkbank
cd /tmp/admin-werkbank/fedora-hardening
sudo PROXY_URL="http://proxy.firma.local:3128" NO_PROXY_EXTRA=".firma.local,10.0.0.0/8" \
     ADMIN_USERS="vorname.nachname" ADMIN_CIDR="10.10.0.0/24" \
     NTP_SERVERS="11.192.113.138 158.32.128.47" \
     ./scripts/harden.sh
sudo ./scripts/verify.sh       # Exit-Code 0 = keine Abweichungen; SKIP = bewusst nicht umgesetzt
sudo systemctl reboot
```

Die Härtung setzt unter anderem SELinux enforcing, SSH nur mit Schlüssel, die firewalld-Zone `werkbank`, auditd, AIDE und automatische Sicherheitsupdates und legt das Dienstkonto `werkbank` mit rootless Podman an. Einzelheiten stehen in `fedora-hardening/README.md` und im Informationssicherheitskonzept.

| Thema | Hinweis |
|---|---|
| Neustart | nötig, damit die Kernel-Startparameter wirken. `harden.sh` setzt sie per `grubby`; die Liste steht danach in `/etc/werkbank/boot-args.env` |
| Härtungsbericht | `harden.sh` richtet die stündliche Server-Prüfung für *Einstellungen → Härtung* ein (`werkbank-security-report.timer`, Bericht unter `/var/lib/werkbank-security/report.json`, für die Werkbank nur lesbar). Nachträglich oder nach Updates: `sudo fedora-hardening/scripts/install-security-report.sh` |
| Heap-Härtung | `harden.sh` und `install.sh --update` bauen hardened_malloc aus `fedora-hardening/files/hardened_malloc` (braucht kurz `gcc`, `gcc-c++` und `make`, die danach wieder entfernt werden) und binden es in `sshd`, `chronyd`, `rsyslog` und, falls vorhanden, `nginx`, `keepalived` und Patroni ein. Die Dienste starten einmal neu; offene SSH-Sitzungen bleiben. Die Container-Images bringen es selbst mit. Stand: `sudo fedora-hardening/scripts/hardened-malloc.sh --status`. Abschalten: `HARDENED_MALLOC=no` |
| Abmeldung inaktiver Shells | `SHELL_TIMEOUT` (Vorgabe 900 Sekunden) |
| Cockpit (optional) | `COCKPIT=yes` gibt die Weboberfläche auf `https://<server>:9090` frei (nur TLS, Anmeldung mit lokalem Konto und Kennwort, `root` gesperrt, faillock). Ohne Angabe bleibt Cockpit aus und Port 9090 zu. Nur aus einem Netz: `COCKPIT_CIDR=10.10.0.0/24`. `verify.sh` prüft dann TLS und die Root-Sperre |
| Nicht umgesetzte Maßnahmen | GRUB-Passwort, eigene Partitionen, LUKS, Secure Boot, USBGuard und weitere setzt das Skript bewusst nicht um. Sie stehen mit Begründung in `fedora-hardening/README.md` und unter *Einstellungen → Härtung*. Nachgerüstete Maßnahmen erkennt die Prüfung selbst |
| Ansible | `ansible-galaxy collection install -r ansible/requirements.yml` |

## A.3 – Projekt bereitstellen

```bash
sudo cp -r /tmp/admin-werkbank/. /srv/werkbank/app/
sudo chown -R werkbank: /srv/werkbank/app
sudo install -m 0755 /srv/werkbank/app/install/werkbank-ctl /usr/local/sbin/werkbank-ctl
sudo werkbank-ctl            # Shell als Dienstkonto werkbank in /srv/werkbank/app
```

Alle weiteren Befehle laufen als Dienstkonto `werkbank` im Verzeichnis `/srv/werkbank/app`.

## A.4 – Secrets und Konfiguration

```bash
./scripts/init-secrets.sh
vi .env
./scripts/init-secrets.sh      # zweiter Lauf schreibt config/frontend-config.json
```

Die Einstellungen erklärt Anhang B.

`init-secrets.sh` erzeugt unter `secrets/` die Datenbankkennwörter, die lokale Vault-Schlüsseldatei, den Schlüssel für die Protokoll-Checkpoints (`werkbank_audit_key`), die Token zwischen Backend und SSH-Gateway (`werkbank_sshgw_token`) sowie RDP-Gateway (`werkbank_rdpgw_token`) und unter `secrets/openbao/` eine eigene CA mit TLS-Zertifikat für OpenBao. Vorhandene Dateien überschreibt es nie. Eine leere Token-Datei bleibt leer; die Funktion ist dann aus.

::: warning
Die interne CA muss im `CA_BUNDLE` des Hosts stehen, sonst kann das Backend die Schlüssel von Keycloak nicht abrufen: `install/ca/bw-pki-pca3.pem` und gegebenenfalls weitere CAs nach `/etc/pki/ca-trust/source/anchors/` legen, `sudo update-ca-trust` ausführen und das Backend neu starten.
:::

## A.5 – TLS-Zertifikat

Das Zertifikat der internen PKI mit vollständiger Kette als `proxy/certs/tls.crt` und den Schlüssel als `proxy/certs/tls.key` ablegen (`chmod 0444`, Verzeichnis `0700`). Übergangsweise:

```bash
./scripts/gen-selfsigned-cert.sh
```

Später lässt sich das Zertifikat ohne Anmeldung am Server unter *Einstellungen → Zertifikat* als `.p12` oder `.pfx` austauschen. Das hochgeladene Zertifikat liegt im Volume `werkbank_tls` (das Backend schreibt, der Proxy liest nur) und hat Vorrang; `proxy/certs` bleibt die Rückfallebene. Der Proxy prüft alle 15 Sekunden auf ein neues Zertifikat, übernimmt es nur nach erfolgreichem `nginx -t` und lädt ohne Unterbrechung neu.

## A.6 – Keycloak vorbereiten

Üblich ist `install/keycloak-setup.sh` vom Werkbank-Server aus (Schritt 4). Das Skript dahinter lässt sich auch von Hand aufrufen, von jedem Rechner, den der Keycloak an seine Admin-Schnittstelle lässt:

```bash
KC_URL=https://login.example.local/auth KC_ADMIN_USER=… KC_ADMIN_PASSWORD=… \
WERKBANK_HOSTNAME=werkbank.example.local WERKBANK_USER_ADMIN=1 \
ADD_USER=vorname.nachname node scripts/keycloak-client.mjs
```

Das Skript lässt sich beliebig oft ausführen und legt an:

* Realm-Rolle `werkbank-admin` und Gruppe `/Werkbank-Admins`,
* Realm-Rolle `werkbank-uhd` und Gruppe `/Werkbank-UHD` (User-Help-Desk),
* Realm-Rolle `werkbank-abteilungsleiter` und Gruppe `/Werkbank-Abteilungsleiter`,
* Realm-Rolle `werkbank-extern` und Gruppe `/Werkbank-Extern` (Dienstleister),
* Client `werkbank-api` (nur Audience),
* Client `werkbank-frontend` (öffentlich, Authorization Code mit PKCE S256, Redirect nur auf `https://WERKBANK_HOSTNAME/*`),
* Mapper für Audience und AMR (Nachweis des zweiten Faktors im Token).

Die Rollennamen lassen sich über `WERKBANK_UHD_ROLE`, `WERKBANK_LEAD_ROLE` und `WERKBANK_EXTERN_ROLE` ändern, gleichlautend in der `.env` und beim Aufruf des Skripts. Leer schaltet die Rolle ab. Hat der Master-Admin TOTP, den Einmalcode als `KC_ADMIN_OTP` mitgeben.

**Nutzerverwaltung (empfohlen):** Mit `WERKBANK_USER_ADMIN=1` legt das Skript zusätzlich den vertraulichen Client `werkbank-admin-api` an. Sein Dienstkonto bekommt aus `realm-management` nur die Rechte `query-users`, `view-users`, `query-groups`, `manage-users` und, nur lesend, `view-realm`. Es kann weder Realm noch Clients oder Rollen verwalten. Außerdem nimmt das Skript die Werkbank-Rollen und -Gruppen aus den Standardrollen und Standardgruppen des Realms, damit neue oder selbst registrierte Konten nichts in der Werkbank dürfen. Die Selbstregistrierung des Portals bleibt unverändert. Das Secret landet in `secrets/werkbank_kc_admin_secret` und wird nicht ausgegeben. Läuft das Skript auf dem Portal-Server, die Datei per `scp` in `secrets/` der Werkbank kopieren (`chmod 0444`, Verzeichnis `0700`). Ohne diese Datei ist *Einstellungen → Nutzer* abgeschaltet.

Alle Mitglieder der vier Gruppen brauchen eingerichtetes TOTP. Ohne Einmalcode weist die Werkbank die Anmeldung ab. Nach der Einrichtung sehen UHD, Abteilungsleitung und Extern nur die Startseite und, als UHD, das Lager. Weitere Seiten und Werkzeuge gibt eine Admin-Person unter *Einstellungen → Rollen* und *Werkzeuge → Berechtigungen* frei.

## A.7 – Bauen und starten

```bash
install/quadlet-ctl build --pull
install/quadlet-ctl pull
install/quadlet-ctl up
install/quadlet-ctl ps
```

Die Befehle laufen als Benutzer `werkbank`, z. B. über `sudo werkbank-ctl`. Auf einem Entwicklungsrechner mit Docker gehen weiterhin `docker compose build` und `docker compose up -d`.

Alle Dienste außer `openbao` müssen nach etwa einer Minute `healthy` sein. `openbao` ist bis Schritt 6 `unhealthy`, weil es noch nicht initialisiert ist. Das ist richtig so.

OpenBao, Backup, Neustart und Abnahme danach wie in den Schritten 6 bis 9.

# Anhang B – Einstellungen

Es gibt zwei Dateien:

* `/root/werkbank-install.conf` liest das Installationsskript. Ihre Werte gelten für den Host und werden bei jedem Lauf in die `.env` übernommen. Ändern: Datei anpassen, dann `sudo ./install.sh --update`.
* `/srv/werkbank/app/.env` liest die Anwendung. Ändern: Datei anpassen, dann `sudo werkbank-ctl quadlet-ctl up`. Was in beiden Dateien steht, ändert man in `/root/werkbank-install.conf`.

## B.1 – Installation und Host (werkbank-install.conf)

| Einstellung | Bedeutung |
|---|---|
| `WERKBANK_HOSTNAME`, `KEYCLOAK_ORIGIN`, `KEYCLOAK_REALM` | Pflicht: DNS-Name der Werkbank, Adresse des zentralen Keycloak ohne `/auth`, Realm (Vorgabe `itportal`) |
| `ADMIN_USERS` | Pflicht: persönliche Admin-Konten auf dem Server, je mit SSH-Schlüssel |
| `ADMIN_CIDR` | Netz, aus dem SSH auf den Server erlaubt ist; `all` = alle |
| `ALLOW_CIDR` | Netz, aus dem die Werkbank im Browser erreichbar ist; `all` = alle |
| `PROXY_URL`, `NO_PROXY_EXTRA` | Proxy (leer = aus `/etc/dnf/dnf.conf`) und Ziele ohne Proxy: interne Domänen und Netze, mindestens der Keycloak-Host |
| `CRYPTO_MIN_RSA` | `2048` nur bei TLS-Inspektion mit RSA-2048-Zertifikaten; sonst leer (BSI-Policy, RSA ab 3072 Bit) |
| `BACKUP_MODE`, `BACKUP_MODE_REASON`, `RECORDING_MAX_MB` | Sicherung (`app` oder `vm`), Begründung für den Härtungsbericht und Platz für Aufzeichnungen in MB; landen in der `.env`. Leer = Wert dort bleibt |
| `BW_PKI_CA`, `CA_FILE` | mitgelieferte Bw-PKI-Kette übernehmen (Vorgabe `1`); zusätzliche CA-Datei als PEM |
| `TLS_CERT`, `TLS_KEY` | Serverzertifikat mit Kette und Schlüssel als PEM; leer = vorläufig selbstsigniert |
| `NTP_SERVERS` | Zeitserver, durch Leerzeichen getrennt; `oeffentlich` = öffentlicher Pool |
| `LOG_SERVER`, `LOG_CLIENT_PAKET` | zentraler Log-Server und Zertifikatspaket dafür |
| `COCKPIT`, `COCKPIT_CIDR` | Cockpit-Weboberfläche freigeben (Vorgabe `no`) |
| `HARDENED_MALLOC` | Heap-Härtung (Vorgabe `yes`) |
| `ANWENDUNGSKONTROLLE` | `beobachten`, `erzwingen` oder `aus`; leer = bisheriger Modus (bei der Erstinstallation `beobachten`) |
| `KOEDER` | Honeypot-Datei; leer oder `yes` = an, `no` = aus |
| `GEHEIMNISSE` | `auto` (Vorgabe), `ja` oder `nein`: Secret-Dateien mit TPM verschlüsselt ablegen |
| `BACKUP_AGE_RECIPIENT` | öffentlicher age-Schlüssel für Backup und Notfallkopie der Geheimnisse |
| `STATUS_ALLOW_CIDR`, `SHARE_ALLOW_CIDR`, `AGENT_ALLOW_CIDR`, `SSH_ALLOW_CIDR`, `RDP_ALLOW_CIDR`, `RDP_SECURITY` | werden in die `.env` übernommen, wenn gesetzt (Bedeutung in B.2) |
| `HA_ROLLE`, `HA_KNOTEN1_IP`, `HA_KNOTEN2_IP`, `HA_ZEUGE_IP`, `HA_VIP` | Bastion-Cluster: Rolle dieses Servers (`knoten1` oder `knoten2`), Cluster-Adressen und gemeinsame Adresse. Leer = Einzelserver |
| `HA_VIP_IFACE`, `HA_VIP_PREFIX`, `HA_VRRP_ID`, `HA_VRRP_PARTNER_IP`, `HA_PAKET` | Netzwerkkarte und Präfix der gemeinsamen Adresse (leer = automatisch), VRRP-ID (Vorgabe 61), Partneradresse bei getrennten Netzen, Paket von knoten1 (nur knoten2) |

## B.2 – Anwendung (.env)

**Grundangaben und Rollen**

| Einstellung | Bedeutung |
|---|---|
| `WERKBANK_HOSTNAME` | DNS-Name der Werkbank. Sie antwortet nur unter diesem Namen |
| `KEYCLOAK_ORIGIN`, `KEYCLOAK_REALM` | Adresse des zentralen Keycloak ohne `/auth`, z. B. `https://login.example.local`; Realm, Vorgabe `itportal` |
| `CA_BUNDLE` | Vertrauensspeicher des Hosts mit der internen CA (für das Keycloak-Zertifikat) |
| `WERKBANK_ROLE` | Realm-Rolle der Admins, Vorgabe `werkbank-admin` |
| `WERKBANK_UHD_ROLE`, `WERKBANK_LEAD_ROLE`, `WERKBANK_EXTERN_ROLE` | Realm-Rollen für User-Help-Desk, Abteilungsleitung und Extern (Vorgaben `werkbank-uhd`, `werkbank-abteilungsleiter`, `werkbank-extern`). Leer = Rolle abgeschaltet. Nach einer Änderung `keycloak-setup.sh` erneut ausführen |
| `WERKBANK_VERSION`, `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` | setzt die Installation; nicht von Hand ändern |

**Anmeldung und Vault**

| Einstellung | Bedeutung |
|---|---|
| `REQUIRE_MFA` | `1` = zweiter Faktor Pflicht (nicht ändern) |
| `VAULT_REQUIRE_TOTP` | `1` = Vault zusätzlich mit eigenem TOTP entsperren (nicht ändern) |
| `VAULT_UNLOCK_MINUTES` | Dauer der Entsperrung, Vorgabe 10, höchstens 60 |
| `VAULT_PASSWORD_MAX_DAYS` | Vault-Hygiene: Kennwörter gelten nach so vielen Tagen ohne Änderung als alt, Vorgabe 180 |
| `VAULT_WEB_UNSEAL` | `1` = OpenBao nach einem Neustart auf der Vault-Seite entsperren (nur Admins mit zweitem Faktor); `0` = nur per Skript |
| `VAULT_UNSEAL_DISTINCT` | `1` = je Konto nur ein Schlüsselteil pro Vorgang (Vier-Augen-Prinzip); `0` nur, wenn eine Person mehrere Teile verwahrt |
| `VAULT_WEB_SEAL` | `1` = OpenBao auf der Vault-Seite versiegeln (braucht einmalig das Recht aus `openbao-seal-recht.sh`); `0` = aus |

**Netzfreigaben am Proxy** (zusätzlich zur Firewall; ein Netz in CIDR-Schreibweise oder `all`)

| Einstellung | Bedeutung |
|---|---|
| `ALLOW_CIDR` | Netz, aus dem die Werkbank erreichbar ist, z. B. `10.10.0.0/24` |
| `SHARE_ALLOW_CIDR` | Netz, aus dem Personen **ohne Konto** bereitgestellte Geheimnisse abholen dürfen (nur `/abholen/…`, `/api/public/` und die statischen Dateien). Leer = wie `ALLOW_CIDR` |
| `STATUS_ALLOW_CIDR` | Netz, aus dem die **öffentliche Statusseite** erreichbar ist (nur `/status`, `/api/public/status` und die statischen Dateien). Leer = wie `ALLOW_CIDR`. Für alle Beschäftigten z. B. `10.0.0.0/8` |
| `AGENT_ALLOW_CIDR` | Servernetze, aus denen **Agenten** melden und ihre Skripte laden dürfen (nur `/api/agent/…` und `/agent/`). Vorgabe `all` |
| `INTEGRATION_ALLOW_CIDR` | Adresse des Portal-Servers für `/api/integration/`. Vorgabe `127.0.0.1/32` = niemand |

**Statusseite, Härtungsbericht, Netze der Container**

| Einstellung | Bedeutung |
|---|---|
| `PUBLIC_STATUS_ENABLED`, `PUBLIC_STATUS_TITLE` | Statusseite an oder aus (Vorgabe `1`) und Überschrift (Vorgabe *IT-Systemstatus*) |
| `SECURITY_REPORT_DIR` | Verzeichnis des Härtungsberichts, `/var/lib/werkbank-security` |
| `BAO_SUBNET` | internes Netz zwischen Backend und OpenBao, Vorgabe `172.31.250.0/28`. Nur bei Überschneidung ändern; die AppRole ist an dieses Netz gebunden |
| `WB_NET_PREFIX` | feste Container-Netze `<präfix>.0/28` bis `.96/28`, Vorgabe `198.18.0`. Ändern, wenn Clients oder Server in diesem Bereich liegen; sonst hängt der Aufruf beim TLS-Handshake |
| `OPENBAO_IMAGE`, `BAO_TRANSIT_KEY` | Image von OpenBao mit fester Version; Name des Transit-Schlüssels (nicht ändern) |

**Aufbewahrung**

| Einstellung | Bedeutung |
|---|---|
| `RETENTION_CHECK_DAYS` | einzelne Prüfergebnisse der Uptime-Überwachung, Vorgabe 90 Tage |
| `RETENTION_AUDIT_DAYS` | Protokoll, Vorgabe 365 Tage, mindestens 30 |
| `LOGIN_EVENTS_DAYS` | Anmeldeereignisse der Server, Vorgabe 180 Tage |
| `SSH_RECORDING_DAYS`, `RDP_RECORDING_DAYS` | verschlüsselte Sitzungsaufzeichnungen, Vorgabe 180 Tage. In der Oberfläche überschreibbar (*Sicherheit → SSH-Sitzungen → Aufbewahrung*) |
| `RECORDING_MAX_MB` | Speichergrenze aller Aufzeichnungen, Vorgabe 20480 MB (20 GB), `0` = keine. Darüber löscht die Werkbank die ältesten beendeten Sitzungen zuerst. In der Oberfläche überschreibbar |
| `TRANSPONDER_HISTORY_DAYS` | Verlauf der Transponder (an wen wann ausgegeben), Vorgabe 1095 Tage, mindestens 365 |

**Backup**

| Einstellung | Bedeutung |
|---|---|
| `BACKUP_MODE`, `BACKUP_MODE_REASON` | `app` (Vorgabe) = tägliches verschlüsseltes App-Backup. `vm` = kein App-Backup, die ganze VM wird gesichert; die Begründung erscheint im Härtungsbericht |
| `BACKUP_AGE_RECIPIENT` | öffentlicher age-Schlüssel (Schritt 7) |
| `BACKUP_DIR`, `BACKUP_RETENTION_DAYS` | Ablage (Vorgabe `/srv/backup/werkbank`) und Aufbewahrung der Backups (Vorgabe 30 Tage) |

**Kopplung, Zertifikate, vCenter-Bastion**

| Einstellung | Bedeutung |
|---|---|
| `INTEGRATION_ENABLED`, `INTEGRATION_CLIENT_ID` | Kopplung mit dem Service-Portal an oder aus (Vorgabe `0`); Client des Portals, Vorgabe `servicerequest-werkbank`. Setzt `portal-kopplung.sh` |
| `CERT_DEPLOY_TARGETS` | Ziele, auf die Zertifikate aus dem Vault ausgerollt werden dürfen, Vorgabe `portal`. Die Werkbank selbst ist immer Ziel |
| `CERT_AUTO_ROLLOUT`, `CERT_PORTAL_PUSH`, `CERT_PORTAL_URL`, `CERT_VERIFY_SECONDS`, `PORTAL_URL` | siehe *Optional – Kopplung mit dem Service-Portal* |
| `BASTION_URL`, `BASTION_GROUP` | Adresse des vCenter-Bastion (leer = aus) und Elterngruppe in Keycloak (Vorgabe `/Bastion`); siehe *Optional – vCenter-Bastion anbinden* |

**Agenten und Anmeldeereignisse**

| Einstellung | Bedeutung |
|---|---|
| `PATCH_STRICT_IP` | `1` = Meldung nur von der im Inventar hinterlegten IP des Servers; Vorgabe `0` (das Token genügt) |
| `PATCH_STALE_HOURS`, `PATCH_SECURITY_DAYS` | Hinweis in der Glocke, wenn ein Server so lange nicht meldet (Vorgabe 48 Stunden) oder Sicherheitsupdates so lange offen sind (Vorgabe 7 Tage) |
| `LOGIN_FAIL_BURST`, `LOGIN_FAIL_WINDOW_MIN` | Hinweis bei so vielen fehlgeschlagenen SSH- oder sudo-Anmeldungen je Server im Zeitfenster (Vorgabe 10 in 15 Minuten) |
| `LOGIN_HOURS`, `LOGIN_WORKDAYS`, `LOGIN_TZ` | Arbeitszeit für den Hinweis „SSH-Anmeldung außerhalb der Arbeitszeit“: Stunden `06-20`, Wochentage `1-5` (1 = Montag), Zeitzone `Europe/Berlin` |

**Web-SSH**

| Einstellung | Bedeutung |
|---|---|
| `SSH_ALLOW_CIDR` | Zielnetze, z. B. `10.20.30.0/24`; leer = jede im Inventar erfasste IP |
| `SSH_IDLE_MINUTES`, `SSH_MAX_HOURS` | Abbruch bei Leerlauf (Vorgabe 15 Minuten) und Höchstdauer einer Sitzung (Vorgabe 8 Stunden) |
| `SSH_MAX_SESSIONS` | gleichzeitige Sitzungen im Gateway, Vorgabe 20. Je Person sind es fest höchstens 15 |

**Web-RDP**

| Einstellung | Bedeutung |
|---|---|
| `RDP_ALLOW_CIDR` | Zielnetze; leer = jede im Inventar erfasste IP |
| `RDP_SECURITY` | `nla` (Vorgabe: Anmeldung auf Netzwerkebene und TLS), `nla-ext` oder `tls` (nur TLS, für Altsysteme ohne NLA) |
| `RDP_CLIPBOARD`, `RDP_KEYBOARD` | Zwischenablage `both`, `to-server`, `from-server` oder `off` (Vorgabe `both`); Tastaturbelegung (Vorgabe `de-de-qwertz`) |
| `RDP_RECORDING`, `RDP_MAX_RECORDING_MB` | Aufzeichnung an (Vorgabe `1`); höchstens 2000 MB je Sitzung, danach endet sie |
| `RDP_IDLE_MINUTES`, `RDP_MAX_HOURS` | Abbruch bei Leerlauf (Vorgabe 15 Minuten) und Höchstdauer (Vorgabe 8 Stunden) |
| `RDP_MAX_SESSIONS` | gleichzeitige Sitzungen im Gateway, Vorgabe 10. Je Person sind es fest höchstens 3 |

**Selten gebraucht** (stehen nicht in der Vorlage)

| Einstellung | Bedeutung |
|---|---|
| `LOG_LEVEL` | Protokollstufe des Backends, Vorgabe `info` |
| `MONITOR_CONCURRENCY` | gleichzeitige Prüfungen der Uptime-Überwachung, Vorgabe 10 |
| `POSTGRES_IMAGE`, `GUACD_IMAGE` | Images von PostgreSQL und guacd mit fester Version |
| `SITES_ENABLED` | mehrere Dienststellen; Vorgabe `0`. Die Funktion ist zurückgestellt und bleibt aus |

# Anhang C – Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| 1.0–1.4 | Dezember 2026 | Erstfassung und Ergänzungen: Installationsskript, Kopplung, Agenten, Web-SSH, Web-RDP, AlmaLinux 10 mit Podman, Bastion-Cluster, Anwendungskontrolle, Honeypot, Geheimnisse mit TPM |
| 1.5 | Dezember 2026 | Gesamtdurchsicht gegen den Stand der Skripte: Abnahme als Schritt 9 direkt nach Schritt 8 und nach Themen gegliedert; Befehle auf `werkbank-ctl` berichtigt (Warnung zu `restart` ohne Dienst); Backup mit beiden Wegen, im Bastion-Cluster nur über die VM; Agenten ohne Abschnitte je Fassung, mit Honeypot-Meldung; eigene Kapitel für vCenter-Bastion und Log-Server; Anhang B vollständig und in zwei Dateien getrennt; Rolle Extern in Anhang A.6; entfernt: Hinweise zu früheren Updates und die Einstellung `PORTAL_URL`, die nicht wirkt; Menüpunkt *Bastion* statt *Infrastruktur* |
| 1.6 | Dezember 2026 | TLS-Zertifikat ist im App-Backup enthalten; im Bastion-Cluster setzt die Einrichtung `BACKUP_MODE=vm` selbst; Einstellung `PORTAL_URL` |
| 1.7 | Januar 2027 | Zentraler Log-Server: Protokolle in der Werkbank lesen (Verbinden in vier Schritten) |
| 1.8 | Januar 2027 | Zentraler Log-Server: Anbindung per Zertifikatsantrag als empfohlener Weg; Prüfbefehl für die CA nennt den zentralen Keycloak |
| 1.9 | Januar 2027 | Repository per Deploy-Key; Installation fragt nach Art der Sicherung und Platz für Aufzeichnungen, TLS-Fragen stehen auf Nein |
