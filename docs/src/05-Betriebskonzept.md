---
title: "Betriebskonzept"
subtitle: "Admin-Werkbank – Betrieb, Datensicherung, Wartung und Störungsbehebung"
version: "2.8"
date: "Januar 2027"
classification: "Intern"
audience: "IT-Betrieb, Linux-Administration, Schlüsselverwahrende"
---

# Einleitung

Dieses Betriebskonzept beschreibt den laufenden Betrieb der Admin-Werkbank: Komponenten, Routinen, Datensicherung, Wiederherstellung, Updates und Störungsbehebung. Die Erstinstallation steht in der Installationsanleitung, die Sicherheitsarchitektur im Informationssicherheitskonzept, die Schlüsselverwaltung im Kryptokonzept.

Die Werkbank läuft auf AlmaLinux 10 als rootless Podman-Container unter dem Dienstkonto `werkbank`, entweder auf einem **Einzelserver** oder als **Bastion-Cluster** aus zwei Knoten und einem Zeugen. Wo sich beide Betriebsarten unterscheiden, ist es vermerkt.

## Betriebsparameter

| Parameter | Wert |
|---|---|
| Betriebszeit | 24/7 automatisch, Betreuung zu Dienstzeiten |
| Tolerierbare Ausfallzeit | 24 Stunden (Notfallumschlag als Rückfall) |
| Wiederherstellungsziel (RPO) | 24 Stunden (tägliches App-Backup oder tägliche VM-Sicherung) |
| Wiederanlaufzeit (RTO) | 4 Stunden bei vorhandenem Server, 1 Arbeitstag bei Neuaufbau. Im Bastion-Cluster übernimmt der zweite Knoten von selbst |
| Nutzende | Admins, User-Help-Desk, Abteilungsleitung und Externe mit Werkbank-Rolle (erwartet unter 30) |
| Wartungsfenster | nach Absprache, Ankündigung an die Nutzenden |

## Verantwortlichkeiten (RACI)

| Tätigkeit | Linux-Admin | Schlüsselverwahrende | ISB | IT-Leitung |
|---|---|---|---|---|
| Updates einspielen | R/A | – | I | – |
| Backup prüfen | R/A | – | I | – |
| OpenBao entsperren | R | R (3 von 5) | I | – |
| Rekey bei Personalwechsel | R | R | C | A |
| Rollen vergeben | R | – | C | A |
| Wiederherstellung | R/A | R | I | I |
| Sicherheitsvorfall | R | C | A | I |

# Systemarchitektur

![Architektur](img/architektur.svg)

## Komponenten

| Dienst | Image / Basis | Aufgabe | Daten |
|---|---|---|---|
| `proxy` | nginx (Alpine) | TLS, Header, Ratenbegrenzung, IP-Filter | hochgeladenes Zertifikat (Volume `werkbank_tls`, nur lesend) |
| `frontend` | nginx (Alpine) | statische Oberfläche | keine |
| `backend` | Node 22 (Alpine) | API, Token-Prüfung, Uptime-Prüfungen, Löschläufe, Hinweise | keine |
| `migrate` | wie `backend` | Schema-Migrationen beim Start (läuft einmal) | keine |
| `db` | PostgreSQL 17 (Alpine) | Datenbank `werkbank` | Volume `werkbank_db_data` |
| `openbao` | OpenBao 2.7.3 | Transit-Verschlüsselung des Vaults | Volumes `werkbank_bao_data`, `werkbank_bao_audit` |
| `sshgw` | Node 22 (Alpine) | Web-SSH-Gateway (Browser ↔ SSH), Aufzeichnung über das Backend | keine (Aufzeichnungen verschlüsselt in der Datenbank) |
| `rdpgw` | Node 22 (Alpine) | Web-RDP-Gateway (Browser ↔ guacd), Eingabefilter, Aufzeichnung über das Backend | keine |
| `guacd` | `guacamole/guacd:1.6.0` | RDP-Client (FreeRDP) für die Windows-Server | keine |

Im Bastion-Cluster gibt es keinen Container `db`: PostgreSQL läuft mit Patroni auf dem Host, und OpenBao speichert in dieser Datenbank (Abschnitt *Bastion-Cluster*).

## Netze

| Netz | Teilnehmer | Art |
|---|---|---|
| `edge` | proxy | veröffentlicht 8443/8080; die Firewall leitet 443/80 um |
| `app` | proxy, frontend, backend, sshgw, rdpgw | intern |
| `data` | backend, migrate, db | intern |
| `vault` | backend, openbao | intern, festes Subnetz `BAO_SUBNET` |
| `probe` | backend | ausgehend zu Zielsystemen und Keycloak |
| `ssh` | sshgw | ausgehend Port 22 (bzw. Port des Servers); optional eingeschränkt durch `SSH_ALLOW_CIDR` |
| `rdpint` | rdpgw, guacd | intern (kein Ausgang) |
| `rdp` | guacd | ausgehend Port 3389 zu den Windows-Servern; optional eingeschränkt durch `RDP_ALLOW_CIDR` |

## Zugänge von außerhalb des Admin-Netzes

Grundsätzlich lässt der Proxy nur Adressen aus `ALLOW_CIDR` zu. Vier Ausnahmen sind eng begrenzt:

| Zugang | Freigabe | Erlaubte Pfade |
|---|---|---|
| Abholung ohne Konto | `SHARE_ALLOW_CIDR` | `/abholen/<id>`, `/api/public/` und die statischen Dateien; 20 Anfragen je Minute und IP |
| Statusseite für alle Beschäftigten | `STATUS_ALLOW_CIDR` | `/status`, `/api/public/status` und die statischen Dateien; Antwort 30 Sekunden zwischengespeichert |
| Patch-Agenten | `AGENT_ALLOW_CIDR` (Vorgabe `all`) | `/agent/` (Skripte, nur GET), `/api/agent/ca.pem`, `/api/agent/patch-report` und `/api/agent/security-report` (POST mit Agent-Token) |
| Kopplung mit dem Service-Portal | `INTEGRATION_ALLOW_CIDR`, nur mit `INTEGRATION_ENABLED=1` | `/api/integration/` |

* **Abholung:** Liegen die Empfangenden außerhalb des Admin-Netzes, muss die vorgelagerte Firewall Port 443 aus ihrem Netz zur Werkbank erlauben. Aus dem Internet darf die Werkbank nie erreichbar sein.
* **Statusseite:** Erreichen viele Clients die Werkbank über eine gemeinsame NAT-Adresse, die Freigabe auf das Nutzernetz begrenzen und bei Bedarf die Zone `share` in `proxy/nginx.conf` anheben.
* **Patch-Agenten:** Der Schutz liegt im Token je Server. Wer will, schränkt `AGENT_ALLOW_CIDR` auf die Servernetze ein. Mit `PATCH_STRICT_IP=1` (Vorgabe `0`) nimmt das Backend Meldungen zusätzlich nur von der IP an, die für den Server hinterlegt ist.
* **Kopplung:** Das Portal ruft die Werkbank auf. Einzige Gegenrichtung ist der **Zertifikats-Push**: Das Backend ruft `POST /api/integration/werkbank/tls` des Portals auf, angemeldet mit dem Keycloak-Dienstkonto `werkbank-admin-api`. Das Portal nimmt das nur von der IP der Werkbank an (`WERKBANK_PUSH_ALLOW_CIDR`). Danach prüft die Werkbank per TLS-Handshake auf Port 443 des Portals.

## Verzeichnisse auf dem Server

| Pfad | Inhalt |
|---|---|
| `/srv/werkbank/app` | Anwendung, `.env`, Konfiguration |
| `/srv/werkbank/app/secrets/` | Datenbankkennwörter, lokale Vault-Schlüsseldatei, Gateway-Token, Secret des Clients `werkbank-admin-api` (0700). Mit eingerichtetem TPM ein Verweis auf den Arbeitsspeicher; auf der Platte liegen dann nur verschlüsselte Dateien |
| `/srv/werkbank/app/secrets/openbao/` | OpenBao-CA, TLS, AppRole-Zugangsdaten |
| `/srv/werkbank/app/proxy/certs/` | TLS-Zertifikat der Werkbank aus der Installation |
| `/srv/backup/werkbank/` | verschlüsselte Backups (0700) |
| `/var/lib/werkbank-security/report.json` | Härtungsbericht (root-Timer `werkbank-security-report.timer`, stündlich; im Backend nur lesend) |
| `/usr/local/libexec/werkbank/` | `verify.sh` und `security-report.sh` (root-eigen) |
| `~werkbank/.local/share/containers/storage/volumes/` | Volumes (Datenbank, OpenBao, hochgeladenes Zertifikat) |
| `~werkbank/.config/containers/systemd/werkbank/` | systemd-Units der Container (Quadlet). `quadlet-ctl` erzeugt sie aus `docker-compose.yml`; nicht von Hand ändern |
| `/root/werkbank-install.conf` | Angaben der Installation (für `install.sh --update`) |

# Laufender Betrieb

## Wichtige Befehle

Das Dienstkonto `werkbank` hat keine Anmelde-Shell (Härtung). Befehle für die Container laufen deshalb über `sudo werkbank-ctl …`. Das Werkzeug wechselt nach `/srv/werkbank/app` und setzt die Umgebung von rootless Podman. Ohne Befehl öffnet es eine Shell als `werkbank`.

```bash
sudo werkbank-ctl status                            # Zustand aller Dienste
sudo werkbank-ctl logs -f -n 100 backend            # Protokoll eines Dienstes mitlesen
sudo werkbank-ctl restart backend                   # einen Dienst neu starten
sudo werkbank-ctl quadlet-ctl up                    # nach Änderungen an .env: Units neu erzeugen,
                                                    # nur geänderte Dienste neu starten
sudo werkbank-ctl quadlet-ctl up --force backend    # einen Dienst in jedem Fall neu erzeugen
sudo werkbank-ctl quadlet-ctl exec openbao bao status   # Befehl im Container
sudo werkbank-ctl ./scripts/openbao-unseal.sh       # OpenBao entsperren
sudo werkbank-ctl ./scripts/backup.sh               # Backup sofort
sudo werkbank-ctl ./scripts/openbao-audit-rotieren.sh   # Audit-Log von OpenBao sofort rotieren
systemctl list-timers 'werkbank-*'
sudo systemctl start werkbank-security-report.service   # Härtungsbericht sofort neu
```

::: warning
`sudo werkbank-ctl restart` **ohne Dienstnamen** startet alle laufenden Dienste neu, auch OpenBao. Danach ist der Vault versiegelt, und drei Schlüsselverwahrende müssen entsperren. Deshalb immer den Dienst nennen.
:::

Die Dienste heißen wie in der Tabelle *Komponenten*. Sie laufen als systemd-Benutzerdienste `werkbank-<dienst>.service` des Kontos `werkbank`. Alte Aufrufe der Form `sudo werkbank-ctl docker compose ps|logs|up -d|restart|stop|start|exec …` übersetzt `werkbank-ctl` weiter. Zwei Eigenheiten: `docker compose down` hält immer **alle** Dienste an, auch wenn ein Dienstname dahinter steht, und Optionen wie `--tail=100` in einem Wort versteht `logs` nicht (richtig: `-n 100`).

## Routinetätigkeiten

**Automatisch**

| Intervall | Tätigkeit |
|---|---|
| stündlich | Härtungsbericht; Hinweise für die Glocke (Zertifikate, Lager, Härtung, Prüfdatum der Doku, fällige Aufgaben, Offboardings); fällige **wiederkehrende Aufgaben** anlegen; Löschläufe für Benachrichtigungen, abgelaufene Bereitstellungen, SSH- und RDP-Aufzeichnungen (Frist und Speichergrenze), Anmeldeereignisse und Honeypot-Treffer |
| täglich | Rotation des OpenBao-Audit-Logs um 00:20; Backup um 02:15 (Einzelserver); Aufbewahrungslauf (Prüfergebnisse, Protokoll, Whiteboard, Anwesenheit, Offboardings, Transponder-Verlauf); Prüfung der Protokoll-Hashkette mit signiertem Checkpoint (Hinweis in der Glocke bei Abweichung); Sicherheitsupdates des Betriebssystems; AIDE-Prüfung um 04:30 |
| nach jedem Paketupdate | AIDE-Abgleich: Änderungen aus signierten Paketen gleicht `aide-abgleich` per `rpm -V` selbst ab; alles andere bleibt eine Warnung in der Härtung |
| alle 5 Minuten | Abgleich der Bastion-Freigaben je Rolle mit Keycloak (nur mit `BASTION_URL`) |

**Täglich und wöchentlich**

| Intervall | Tätigkeit |
|---|---|
| täglich | Startseite und Glocke ansehen. Abweichungen unter *Einstellungen → Härtung* bearbeiten (*nicht umgesetzte* Maßnahmen sind akzeptiert und keine Störung) |
| täglich | *Sicherheit → Anmeldungen*: Hinweise der Glocke zu Häufungen, sudo-Fehlern und Anmeldungen außerhalb der Arbeitszeit klären. Bekannte Ursache? Sonst wie eine Störung behandeln |
| wöchentlich | Backup-Protokoll und Uptime der Werkbank selbst prüfen |
| wöchentlich | *Sicherheit → Server-Härtung*: Server mit Abweichungen oder veraltetem Bericht klären |
| wöchentlich | *Sicherheit → Patch-Stand*: Server mit *meldet nicht* (älter als `PATCH_STALE_HOURS`) oder mit Sicherheitsupdates, die länger als `PATCH_SECURITY_DAYS` offen sind, klären |
| wöchentlich | *Lager → Transponder → Handlungsbedarf*: überfällige Rückgaben nachhalten, verlorene Transponder im Schließsystem sperren und *Gesperrt bestätigen* |
| wöchentlich | *Werkzeuge → Offboarding*: laufende Austritte mit erreichtem letzten Tag abschließen (die Glocke erinnert) |
| wöchentlich | *Anwesenheit & Vertretung*: Rufbereitschaft der nächsten Wochen besetzt? Vertretungen für geplante Abwesenheiten eingetragen? |

**Monatlich bis jährlich**

| Intervall | Tätigkeit |
|---|---|
| monatlich | Neue Werkbank-Version und Container-Updates prüfen (Kapitel *Wartung und Updates*); Ergebnis von `npm audit` in der CI ansehen |
| monatlich | *Lager → Personen → Rücknahme klären*: Personen mit gesperrtem oder gelöschtem Konto, die noch Geräte haben. *Ohne Konto*: Altbestand mit dem passenden Konto verknüpfen |
| monatlich | *Dokumentation*: fällige Seiten prüfen und *Überprüfung bestätigen*; Seiten ohne Verantwortliche nachtragen. Wartungsfenster für Patch-Tage vorab eintragen |
| vierteljährlich | Probe-Wiederherstellung auf einem Testsystem |
| vierteljährlich | Protokoll exportieren und mit `scripts/verify-audit.mjs --key` außerhalb des Servers prüfen (Revision) |
| vierteljährlich | *Sicherheit → Zugriffsprüfung*: Überprüfung anlegen, je Person entscheiden, abschließen, PDF unterschreiben lassen und ablegen; Entzüge umsetzen |
| vierteljährlich | Erledigte Aufgaben durchsehen und nicht mehr benötigte löschen |
| halbjährlich | Prüfung der Gruppen `/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter` und `/Werkbank-Extern` sowie der Seiten-, Werkzeug- und Bastion-Freigaben (*Einstellungen → Rollen*) |
| halbjährlich | Liste *nicht umgesetzt* der Härtung mit dem ISB durchgehen; Liste der öffentlichen Dienste prüfen (*Einstellungen → Statusseite*) |
| jährlich | Schlüsselteile kontrollieren (Umschläge unversehrt); Konzepte überprüfen |
| jährlich | Secret des Clients `werkbank-admin-api` und Gateway-Token erneuern (Abschnitt *Zertifikate und Secrets*) |
| jährlich | Abgeschlossene Onboardings älter als ein Jahr löschen; Besprechungen nach Aktenplan durchsehen; nicht mehr benötigte Whiteboard-Tafeln löschen |
| jährlich | *Aufgaben → Wiederkehrend*: Regeln noch nötig, Zuständige aktuell? Viele *übersprungen* deuten auf einen zu knappen Rhythmus oder liegengebliebene Aufgaben |
| jährlich | Transponder-Liste als CSV an die Abteilungsleitungen zur Prüfung der Zutrittsberechtigungen; Abteilungs-Links auf tote Adressen durchsehen |

**Anlassbezogen**

| Anlass | Tätigkeit |
|---|---|
| Eintritt | Konto anlegen und das **Onboarding intern** der Rolle starten; Pate oder Patin eintragen |
| Austritt, Auftragsende | **Offboarding** starten (*Werkzeuge → Offboarding*, Nachfolge eintragen), Aufgaben und Doku übertragen, Konto am letzten Tag sperren. Danach Zugang entziehen oder Konto löschen (wirkt auch im Service-Portal). Geräte und Transponder zurücknehmen (*Lager → Personen* → Person → *Zurücknehmen …*, eine Unterschrift für alles) |
| Bereitstellung an falsche Person | Bereitstellung **zurückziehen** und das Protokoll auf `share.open` prüfen |
| Neustart des Servers | OpenBao entsperren |

## Monitoring und Logging

* Die Werkbank überwacht sich selbst: Monitor „Werkbank“ auf `https://WERKBANK_HOSTNAME/healthz` und Monitor „Werkbank-Zertifikat“ (Art *Zertifikat*, Port 443).
* Zusätzlich empfiehlt sich eine Überwachung von außen, z. B. durch das Monitoring des Portals. Sonst fällt ein Ausfall des Werkbank-Servers nicht auf.
* `sudo werkbank-ctl status` zeigt `openbao` als `unhealthy`, solange OpenBao versiegelt ist.
* Protokolle: `journalctl` für den Host; `sudo werkbank-ctl logs <dienst>` für die Container (Journal des Kontos `werkbank`); `journalctl -t werkbank-backup` für das Backup.

## OpenBao entsperren

Nach **jedem** Neustart des Servers oder des OpenBao-Containers ist OpenBao versiegelt. Die Werkbank läuft weiter; gesperrt sind der Vault, der CSV-Export, Remote Access und das Abspielen von Aufzeichnungen.

**Über die Oberfläche (Normalfall):** Drei Schlüsselverwahrende mit der Rolle Admin melden sich an, öffnen **Vault** und geben dort je ihren Teil ein. Fortschritt und Namen sind für alle sichtbar. Ein Konto kann je Vorgang nur einen Teil geben (`VAULT_UNSEAL_DISTINCT=1`). Im Protokoll steht `vault.unseal.share` je Teil und `vault.unseal` beim Abschluss.

**Auf dem Server** (immer möglich, z. B. wenn Keycloak nicht läuft oder mit `VAULT_WEB_UNSEAL=0`):

1. Die Linux-Administration meldet sich per SSH an und informiert drei Schlüsselverwahrende.
2. Jede Person öffnet ihren Umschlag und gibt ihren Teil verdeckt ein, nacheinander am selben Terminal oder in getrennten Sitzungen:

    ```bash
    sudo werkbank-ctl ./scripts/openbao-unseal.sh
    ```

3. Nach dem dritten Teil meldet das Skript „OpenBao ist entsperrt“.

In beiden Fällen danach die Umschläge neu versiegeln und die Entsperrung im Betriebsbuch vermerken (Datum, Personen, Anlass).

* `./scripts/openbao-unseal.sh --reset` verwirft eine angefangene Entsperrung, z. B. nach einer Falscheingabe.
* Oberfläche und Skript arbeiten auf demselben Vorgang: Teile aus beiden Wegen zählen zusammen.
* Verwahrt in einer kleinen Umgebung eine Person mehrere Teile, kann `VAULT_UNSEAL_DISTINCT=0` gesetzt werden. Das hebt das Vier-Augen-Prinzip auf und erscheint in der Härtungsübersicht als Warnung.
* Im Bastion-Cluster muss OpenBao auf **jedem** Knoten entsperrt werden (`sudo werkbank-ha entsperren`).

## OpenBao versiegeln

**Wann:** Verdacht auf ein kompromittiertes Admin-Konto oder einen kompromittierten Server, Verlust eines Schlüsselteils mit Verdacht auf Missbrauch, vor Arbeiten an OpenBao oder auf Anweisung der IT-Sicherheit.

**Über die Oberfläche:** Eine Admin-Person öffnet **Vault → Versiegeln**, trägt den Grund ein und bestätigt mit dem eigenen Vault-Code. Im Protokoll steht `vault.seal` mit Grund und Zahl der laufenden SSH- und RDP-Sitzungen; alle Admins erhalten einen Hinweis in der Glocke. Ist die Ursache geklärt, rufen sich drei Verwahrende zum Entsperren zusammen. Ins Betriebsbuch gehören: wer, wann, Grund, wann wieder entsperrt.

**Voraussetzung (einmalig):** Die AppRole der Werkbank braucht die Policy `werkbank-seal`. Wurde OpenBao über die Oberfläche eingerichtet, ist sie von Anfang an vorhanden. Sonst geht es nur mit drei Verwahrenden, weil das Root-Token widerrufen ist. Normalfall: Im Dialog **Vault → Versiegeln** geben drei Admins ihre Teile ein (*Einrichten beginnen*); das wirkt sofort. Auf dem Server:

```bash
sudo werkbank-ctl ./scripts/openbao-seal-recht.sh             # einrichten (3 Teile; das Root-Token wird sofort widerrufen)
sudo werkbank-ctl restart backend                             # sofort wirksam (sonst nach spätestens 1 Stunde)
sudo werkbank-ctl ./scripts/openbao-seal-recht.sh --pruefen   # Stand anzeigen (ohne Teile)
sudo werkbank-ctl ./scripts/openbao-seal-recht.sh --entfernen # Recht wieder entziehen (3 Teile)
```

`install.sh --update` zeigt am Ende, ob das Recht eingerichtet ist. Ohne Oberfläche und ohne das Recht bleibt der Neustart des Containers: `sudo werkbank-ctl restart openbao` versiegelt ebenfalls.

::: warning
Im Bastion-Cluster versiegelt die Oberfläche nur OpenBao des Knotens, auf dem die Werkbank gerade läuft. OpenBao des Partners bleibt entsperrt und würde nach einer Umschaltung wieder Geheimnisse herausgeben. Bei einem Sicherheitsvorfall deshalb zusätzlich auf dem Partnerknoten `sudo werkbank-ctl restart openbao` ausführen.
:::

## Remote Access

**SSH** ist nur aktiv, wenn `secrets/werkbank_sshgw_token` gefüllt ist (legt `init-secrets.sh` an).

* **Grenzen:** Das Gateway trennt Sitzungen nach `SSH_IDLE_MINUTES` Leerlauf und spätestens nach `SSH_MAX_HOURS`. Es erlaubt höchstens `SSH_MAX_SESSIONS` gleichzeitig, je Person 15.
* **Host-Schlüssel** werden beim ersten Verbinden bestätigt und danach fest geprüft. Nach einer geplanten Neuinstallation eines Servers den gespeicherten Schlüssel im Verbinden-Dialog zurücksetzen. Bei einem **unerwarteten** Wechsel nicht zurücksetzen, sondern wie einen Sicherheitsvorfall behandeln.
* **Störung:** `sudo werkbank-ctl logs sshgw`, `sudo werkbank-ctl restart sshgw`.

**RDP** ist nur aktiv, wenn `secrets/werkbank_rdpgw_token` gefüllt ist.

* **Grenzen:** Abbruch nach `RDP_IDLE_MINUTES` Leerlauf, spätestens nach `RDP_MAX_HOURS`; höchstens `RDP_MAX_SESSIONS` gleichzeitig, je Person 3.
* **Zertifikate** werden je Server gepinnt. Windows erneuert sein selbst signiertes RDP-Zertifikat regelmäßig. Dann fragt die Werkbank erneut und meldet die Bestätigung allen Admins. Dauerhaft ruhiger wird es mit RDP-Zertifikaten aus der internen PKI (Gruppenrichtlinie *Vorlage für Serverauthentifizierungszertifikat*); die übernimmt die Werkbank automatisch. Ein gepinntes Zertifikat setzt der Verbinden-Dialog zurück (*Zurücksetzen*).
* **Updates von `guacd`** kommen nur mit einer Werkbank-Version (feste Version in `docker-compose.yml`; `GUACD_IMAGE` übersteuert sie).
* **Störung:** `sudo werkbank-ctl logs guacd rdpgw`, `sudo werkbank-ctl restart guacd rdpgw`.

**Aufzeichnungen** beider Arten liegen verschlüsselt in der Datenbank. Die Größe je Sitzung zeigt die Sitzungsliste unter *Sicherheit*; dort lässt sich auch die Aufbewahrung ändern (Vorgabe 180 Tage). Das Backup wächst entsprechend (Abschnitt *Kapazität und Performance*).

## Patch-Stand und Agent

Der Agent (`werkbank-patch-agent.sh` für dnf, apt und zypper; `werkbank-patch-agent.ps1` für Windows) **liest nur** den Update-Stand und meldet ihn stündlich. Er installiert nichts. Der Linux-Agent meldet zusätzlich den Härtungsbericht und die Anmeldeereignisse.

* **Token** je Server stellt eine Admin-Person im Server-Steckbrief aus. Beim Agenten ist es nur für root bzw. SYSTEM und Administratoren lesbar. Beim Austausch eines Servers das alte Token **widerrufen**.
* **Agent läuft nicht:** unter Linux `systemctl status werkbank-patch-agent.timer`, unter Windows die Aufgabe *Werkbank Patch-Agent* in der Aufgabenplanung prüfen. Manueller Test mit `--dry-run` bzw. `-DryRun`.
* **Anmeldungen fehlen:** `sudo werkbank-patch-agent --dry-run | tail` zeigt, ob das Journal lesbar ist. Der Merker liegt in `/var/lib/werkbank-agent/journal.cursor`. Wird er gelöscht, meldet der nächste Lauf die letzten 24 Stunden erneut; doppelte Ereignisse verwirft die Werkbank.

## Wartungsfenster

Während eines aktiven Fensters laufen die Prüfungen der betroffenen Monitore weiter. Sie lösen aber keine Benachrichtigung aus und zählen nicht in die Verfügbarkeit; der Status heißt *Wartung*. Fenster mit *öffentlich* erscheinen vorab auf der Statusseite. Fenster rechtzeitig eintragen (Patch-Tage, Neustarts nach der Härtung) und nach dem Ende kontrollieren, ob alle Monitore wieder grün sind.

## Härtung im Betrieb

**Härtungsübersicht:** Nach dem ersten Lauf von `harden.sh` mit den Bootparametern zeigt die Härtung *Neustart nötig*, bis der Server neu gestartet ist (Wartungsfenster). Neue Abweichungen bei *Container*, *TLS*, *offene Ports* oder *Backup* (älter als 30 Stunden oder fehlgeschlagen) sind wie Störungen zu behandeln. Die Keycloak-Prüfungen brauchen das Recht `view-realm` des Clients `werkbank-admin-api`; ohne es erscheinen sie als *nicht prüfbar*. Änderungen am Realm sprechen Admins mit dem Betrieb des Service-Portals ab (gemeinsamer Realm).

**Heap-Härtung (hardened_malloc):** Nach Updates prüfen, ob *Sicherheit → Server-Härtung* in der Spalte *Heap-Härtung* „aktiv“ zeigt.

* „teilweise“ heißt meist: Ein Dienst wurde nach dem Einrichten noch nicht neu gestartet (`sudo systemctl restart <dienst>`), oder ein Container-Image ist noch das alte (Update der Anwendung).
* Bricht ein Dienst mit einer Meldung von `hardened_malloc` im Journal ab, ist das ein erkannter Speicherfehler. Als Sicherheitsvorfall behandeln (Version des Dienstes notieren, Journal sichern), nicht einfach abschalten.
* Eine Ausnahme nur begründet: `sudo HARDENED_MALLOC_OHNE="<dienst>" ./fedora-hardening/scripts/hardened-malloc.sh` im Repository.
* Eine neue Version der Quelle kommt mit dem Repository; `install.sh --update` baut dann neu.

**Anwendungskontrolle (fapolicyd):** Sie startet im Beobachtungsmodus.

* Bis zum Scharfschalten wöchentlich *Sicherheit → Server-Härtung* ansehen (Zeile *Anwendungskontrolle*, Warnung mit den häufigsten Dateien) oder den Schnellbefehl *Anwendungskontrolle: Bericht* auf allen Servern ausführen.
* Bleibt der Bericht 7 Tage leer: `sudo anwendungskontrolle erzwingen` (Schnellbefehl *Anwendungskontrolle scharf schalten*).
* Startet danach ein eigenes Werkzeug nicht („Operation not permitted“): zuerst `sudo anwendungskontrolle bericht 1`, dann bewusst vertrauen (`sudo anwendungskontrolle vertrauen /pfad`). Nicht einfach abschalten.
* Im Notfall zurück in den Beobachtungsmodus: `sudo anwendungskontrolle beobachten`.

**Honeypot:** Jeder Treffer ist ein möglicher Sicherheitsvorfall (Informationssicherheitskonzept, *Honeypot-Alarm*).

* Die Honeypot-Datei unter `/root` nicht öffnen, nicht löschen und nicht in Sicherungsausnahmen aufnehmen.
* Liest ein Backup, Virenscanner oder Schwachstellen-Scan sie regelmäßig, dafür eine enge Ausnahme unter *Sicherheit → Honeypot → Einstellungen* anlegen (Programm und Server bzw. Quell-IP).
* Ob die Datei auf jedem Server aktiv ist, zeigt *Honeypot → Server*. Nach Neuinstallationen und Agent-Updates dort nachsehen.
* Honeypot-Einträge im Vault unauffällig benennen (z. B. „Altes Sicherungskonto“) und ohne echtes Kennwort anlegen.

**Geheimnisse mit TPM:** `sudo geheimnisse status` zeigt Stand und Zeit der letzten Verschlüsselung. Startet die Anwendung nach einem Neustart nicht und meldet `systemctl status geheimnisse@werkbank` einen Entschlüsselungsfehler (TPM getauscht, VM ohne vTPM wiederhergestellt), hilft die Notfallkopie:

```bash
sudo geheimnisse notfall werkbank /var/lib/geheimnisse/werkbank/notfall.tar.age <age-Schlüssel>
```

Dafür den offline verwahrten age-Schlüssel holen, wie bei der Wiederherstellung einer Sicherung.

## Zentrale Protokollierung

Der gehärtete Log-Server ist ein eigenes System (Repository `logserver`, eingerichtet mit `logserver-install.sh`; Anleitung, Betrieb und Restrisiken stehen in dessen README).

* **Anbinden:** Jeder Server wird mit `werkbank-log-client.sh` angebunden: Zertifikatsantrag erzeugen, auf dem Log-Server `logserver-ctl client-signieren NAME IP`, den Block zurück einfügen (SSH-Schnellbefehl *Log-Weiterleitung: Antrag erzeugen*). Bei der Werkbank zusätzlich `LOG_SERVER=<log-server>` in `/root/werkbank-install.conf`. Fällt der Log-Server aus, puffert rsyslog bis zu 1 GB und sendet nach.
* **Automatisch, stündlich:** Der Timer `logserver-wartung` versiegelt die Vortage, löscht nach `LOG_RETENTION_DAYS` (Vorgabe 180 Tage) und warnt bei voller Platte (ab 80 %) und bei Servern, die seit 24 Stunden nichts gesendet haben.
* **Automatisch, wöchentlich:** Vollprüfung der Siegelkette (`logserver-pruefung`). *Sicherheit* zeigt das Ergebnis.
* **Monatlich:** `sudo logserver-ctl clients`: Sind alle Server angebunden? Client-Zertifikate laufen nach gut zwei Jahren ab (Warnung 30 Tage vorher).
* **In der Werkbank ansehen (optional):** *Sicherheit → Log-Server* zeigt Zustand, angebundene Server und Siegelkette und durchsucht die Protokolle. Einrichtung: Installationsanleitung, Kapitel *Zentraler Log-Server*. Meldet die Seite *nicht zugelassen*, den dort gezeigten Befehl erneut ausführen; nach einer erneuten Härtung des Log-Servers öffnet `sudo logserver-ctl neu-laden` die Firewall wieder für die Werkbank. Nach einer Neuinstallation den Host-Schlüssel unter *Server & IPs* zurücksetzen.
* **Abweichung in der Siegelkette:** Sicherheitsvorfall. Log-Server nicht neu starten, Befund sichern, ISB informieren.

## Dokumentation, Whiteboard und Aufgaben

* **Dokumentation:** Die Seiten liegen versioniert in der Datenbank und damit im Backup. Dateien und Bilder lassen sich nicht hochladen; Zeichnungen vom Whiteboard liegen in der Seite selbst. Eine Seite darf dadurch bis 10 MB groß werden. Die wichtigsten Seiten (Notfallhandbuch, Wiederanlauf) zusätzlich **ausgedruckt oder als PDF außerhalb der Werkbank** aufbewahren: Bei einem Totalausfall ist die Werkbank selbst nicht erreichbar.
* **Mitgelieferte Dokumente:** Die sieben Dokumente dieser Reihe gleicht das Backend bei jedem Start mit dem Ordner *Werkbank-Dokumentation* ab. Geänderter Inhalt erzeugt dort eine neue Version.
* **Whiteboard:** Die Zusammenarbeit läuft über normale HTTPS-Anfragen (je offene Tafel eine wartende Anfrage bis 25 Sekunden). Proxy und Firewall brauchen keine Änderung. Anwesenheit auf der Tafel liegt nur im Speicher des Backends und ist nach einem Neustart weg, die Inhalte nicht. Grenze: 5000 Elemente je Tafel.
* **Aufgaben:** Der stündliche Lauf meldet fällige (morgen, heute) und überfällige Aufgaben in der Glocke, überfällige höchstens einmal pro Woche. Kommentare und Verlauf werden mit der Aufgabe gelöscht.

## Nutzerverwaltung: Secret erneuern

Das Secret von `werkbank-admin-api` jährlich oder bei Verdacht erneuern:

1. In Keycloak unter *Clients → werkbank-admin-api → Credentials* neu erzeugen.
2. `sudo /srv/werkbank/app/install/keycloak-setup.sh` ausführen und die Nutzerverwaltung mit *J* bestätigen; das schreibt die Datei neu.
3. `sudo werkbank-ctl restart backend`.

Bis zum Neustart zeigt *Einstellungen → Nutzer* einen Fehler. Die übrige Werkbank ist nicht betroffen.

## Kapazität und Performance

| Größe | Richtwert |
|---|---|
| Monitore | bis ca. 500 bei 1-Minuten-Intervall (`MONITOR_CONCURRENCY=10`) |
| Datenbank | ca. 50 MB je 100 Monitore und 90 Tage, dazu SSH- und RDP-Aufzeichnungen bis zur Speichergrenze (Vorgabe 20 GB) |
| OpenBao | wenige MB |
| Backup | ohne Aufzeichnungen wenige MB je Tag. Aufzeichnungen sind in jeder Sicherung vollständig enthalten; aufbewahrt werden 30 Tage |

Die Richtwerte für Monitore und Datenbank sind Schätzungen und nicht gemessen.

### Speicher- und CPU-Limits der Container

| Dienst | Limit (`docker-compose.yml`) |
|---|---|
| Backend | 1 CPU / 384 MB |
| Datenbank | 1 CPU / 512 MB |
| Proxy | 1 CPU / 256 MB |
| Frontend | 0,5 CPU / 128 MB |
| OpenBao | 0,5 CPU / 256 MB |
| Web-SSH (`sshgw`) | 0,5 CPU / 192 MB |
| Web-RDP (`rdpgw` und `guacd`) | 3 CPU / 1,8 GB |
| **Summe** | 7,5 CPU / rund 3,5 GB; ohne Web-RDP 4,5 CPU / rund 1,7 GB |

Dazu kommen Betriebssystem, Härtungsdienste, Dateicache und das Bauen der Images bei Updates (*Schätzung* 2–3 GB). Daraus folgen 8 GB RAM, ohne Web-RDP 4 GB. Die 4 vCPU decken zehn gleichzeitige RDP-Sitzungen (`guacd` bis 2 CPU) neben dem übrigen Betrieb ab (*Schätzung*).

### Aufzeichnungen und Sicherungen

Aufzeichnungen sind verschlüsselt und lassen sich in der Sicherung nicht weiter komprimieren. Der Platz für die lokalen Sicherungen ist deshalb etwa **Aufzeichnungen × 31** (Vorgabe 30 Tage).

| Einstellung | Bedarf auf der Datenplatte (berechnet, aufgerundet) |
|---|---|
| `RECORDING_MAX_MB=2048`, Sicherung durch die Werkbank | 100 GB |
| Vorgabe 20 GB Aufzeichnungen, `BACKUP_MODE=vm` | 100 GB |
| Vorgabe 20 GB Aufzeichnungen, Sicherung durch die Werkbank, 30 Tage | **rund 700 GB**, sobald die Speichergrenze erreicht ist |

::: warning
Mit den Vorgaben (20 GB Aufzeichnungen, 30 Tage lokale Sicherung) läuft eine 100-GB-Platte auf Dauer voll. Vor dem Produktivstart eine der ersten beiden Varianten wählen oder die Platte entsprechend vergrößern.
:::

### Empfohlene Ausstattung aller Server

| Server | CPU und RAM | Platten | Grundlage |
|---|---|---|---|
| Service-Portal | 4 vCPU, 8 GB | System 40 GB, Daten 100 GB | Container-Limits 4,4 GB mit eigenem, 2,4 GB mit zentralem Keycloak; Sicherungen mit Dateien der Fahrzeugbuchung (Betriebskonzept des Portals) |
| Admin-Werkbank (Einzelserver oder je Clusterknoten) | 4 vCPU, 8 GB | System 40 GB, Daten 100 GB | Limits und Rechnung oben |
| Admin-Werkbank ohne Web-RDP | 2 vCPU, 4 GB | System 40 GB, Daten 60 GB | Limits rund 1,7 GB |
| Zeuge des Werkbank- bzw. Keycloak-Clusters (ein Server für beide möglich) | 1–2 vCPU, 2 GB | 20 GB, 32 GB bei getrennten Partitionen | nur etcd |
| Keycloak-Cluster, je Knoten | 4 vCPU, 8 GB | 80 GB (eine Platte) | Keycloak-Container 2 GB, dazu PostgreSQL, etcd, nginx; 14 Tage Sicherung |
| Log-Server | 2 vCPU, 4 GB | System 40 GB, Daten 200 GB für 50 Server | 1–3 GB Rohdaten je Server und Monat, 180 Tage, abgeschlossene Tage komprimiert (*Schätzung* rund 90 % kleiner) |
| Wazuh bis 25 Server (zurückgestellt) | 4 vCPU, 8 GB | System 50 GB, Daten 100 GB | Herstellerangabe (120 GB insgesamt) |
| Wazuh 26–100 Server (zurückgestellt) | 8 vCPU, 16 GB | System 50 GB, Daten 200 GB | Herstellerangabe (160 bzw. 230 GB insgesamt bei 90 Tagen) |
| vCenter-Bastion | 2 vCPU, 4 GB | 20 GB, 40 GB bei getrennten Partitionen | OpenSCAP-Prüfung braucht laut Red Hat mindestens 2 GB, dazu nginx und Betriebssystem |

**Reihenfolge:** Der Keycloak-Cluster ist der erste Server, Portal, Werkbank und vCenter-Bastion melden sich von Anfang an dort an. Wazuh ist zurückgestellt und für den Betrieb der übrigen Server nicht nötig. Die größeren Platten bei *getrennten Partitionen* entsprechen der Aufteilung in der Installationsanleitung zum Abhaken.

Alle Server sind VMs im vCenter: AlmaLinux 10, CPU mindestens x86-64-v3 (vSphere-EVC „Haswell“ oder neuer).

**Woher die Werte stammen:** Container-Limits, Aufbewahrungsfristen und Speichergrenzen stehen im Code. Der Rest ist Herstellerangabe oder Schätzung. Auf Produktivservern ist noch nichts gemessen; nach dem Pilotbetrieb mit `podman stats --no-stream`, `free -h` und `df -h` abgleichen.

# Datensicherung und Wiederherstellung

Es gibt zwei Wege: das **App-Backup** der Werkbank (Vorgabe auf dem Einzelserver) und die **Sicherung der ganzen VM** durch die zentrale Datensicherung. Im Bastion-Cluster gibt es nur die VM-Sicherung.

## App-Backup (Einzelserver)

`scripts/backup.sh` läuft täglich um 02:15 über `werkbank-backup.timer` und legt unter `/srv/backup/werkbank/<Zeitstempel>/` ab:

| Datei | Inhalt |
|---|---|
| `werkbank.dump.age` | Datenbank (pg_dump, Custom-Format), einschließlich der verschlüsselten Aufzeichnungen |
| `openbao.snap.age` | Raft-Snapshot von OpenBao (zusätzlich mit dem OpenBao-Barrier verschlüsselt) |
| `openbao-approle.tar.age` | AppRole-Zugangsdaten der Werkbank |
| `werkbank_vault_keys.age` | lokale Vault-Schlüsseldatei |
| `werkbank_audit_key.age` | Schlüssel der Protokoll-Checkpoints |
| `tls-server.tar.age` | TLS-Zertifikat mit Schlüssel aus der Installation (`proxy/certs/`) |
| `tls-hochgeladen.tar.age` | über die Oberfläche hochgeladenes oder aus dem Vault ausgerolltes TLS-Zertifikat mit Schlüssel (Volume `werkbank_tls`), falls vorhanden |
| `config.tar.gz.age` | `docker-compose.yml`, `.env`, OpenBao- und Proxy-Konfiguration, OpenBao-CA |
| `SHA256SUMS` | Prüfsummen |

Alles ist mit age an den öffentlichen Schlüssel `BACKUP_AGE_RECIPIENT` verschlüsselt. Der private Schlüssel liegt **offline** (Kryptokonzept). Sicherungen älter als `BACKUP_RETENTION_DAYS` (Vorgabe 30 Tage) löscht das Skript.

**Nicht im App-Backup** und beim Neuaufbau neu zu beschaffen:

* Datenbankkennwörter und Gateway-Token (die Installation erzeugt neue),
* das Secret des Clients `werkbank-admin-api` (`keycloak-setup.sh` schreibt es neu).

::: warning
Das Backup-Verzeichnis liegt auf demselben Server. Es muss zusätzlich auf ein anderes System übertragen werden, z. B. durch die zentrale Datensicherung. Sonst schützt es nicht vor dem Verlust des Servers.
:::

## Sicherung über die VM (BACKUP_MODE=vm)

Wird die ganze VM täglich durch die zentrale Datensicherung gesichert (Hypervisor oder Backup-Software), kann das App-Backup entfallen. Dann in `/srv/werkbank/app/.env`:

```bash
BACKUP_MODE=vm
BACKUP_MODE_REASON="Ganze VM wird täglich durch die zentrale Datensicherung gesichert"
```

und den Timer abschalten: `sudo systemctl disable --now werkbank-backup.timer`. `backup.sh` beendet sich in diesem Modus ohne Fehler. *Einstellungen → Härtung* zeigt *Letzte Datensicherung* als **bewusst nicht umgesetzt** mit der Begründung.

Bedingungen und Grenzen:

* Die VM-Sicherung muss alle Platten der VM umfassen. Datenbank, OpenBao und Schlüssel liegen in den Podman-Volumes unter `/home/werkbank/.local/share/containers`.
* Eine VM-Sicherung im laufenden Betrieb ist **absturzkonsistent**: PostgreSQL und OpenBao starten danach wie nach einem Stromausfall und stellen sich selbst wieder her. Sicherer ist ein Snapshot mit Gastagent (Quiescing, z. B. VMware Tools). Eine Probe-Rücksicherung in ein isoliertes Netz gehört in die Abnahme (Anhang A).
* Einzelne Daten, etwa ein versehentlich gelöschter Vault-Eintrag, lassen sich nur durch Zurückspielen der ganzen VM oder durch eine Rücksicherung in eine Kopie zurückholen. Wer das braucht, lässt auf dem Einzelserver zusätzlich das App-Backup laufen.
* Nach dem Zurückspielen ist OpenBao versiegelt: **Drei Schlüsselteile** sind weiterhin nötig.

## Sicherung im Bastion-Cluster

Im Cluster funktioniert das App-Backup nicht: Es gibt keinen Container `db`, und OpenBao speichert in PostgreSQL statt in Raft. Gesichert wird deshalb über die **VM-Sicherung beider Knoten**.

* Die Einrichtung des Clusters (`ha/werkbank-ha.sh`, auch bei `install.sh --update`) setzt auf beiden Knoten `BACKUP_MODE=vm` mit Begründung. Der Backup-Timer darf eingeschaltet bleiben, er tut dann nichts. Bei einem Cluster von vor dieser Änderung einmal `--update` ausführen.
* Die VM-Sicherung muss die Platte mit der Datenbank umfassen (`/var/lib/pgsql/werkbank/data` auf dem Host) und die Schlüssel unter `/srv/werkbank/app/secrets`.
* Zurückgespielt wird nie ein einzelner alter Knoten neben einem laufenden Partner. Fällt ein Knoten aus, wird er neu aufgebaut und holt sich die Daten vom Leader (Abschnitt *Bastion-Cluster*). Die VM-Sicherung ist für den Verlust **beider** Knoten gedacht.
* Der Zeuge hält keine Daten der Werkbank und lässt sich jederzeit neu aufbauen.

## Restore aus dem App-Backup

```bash
# 1. Backup-Verzeichnis und privaten age-Schlüssel bereitstellen (z. B. USB-Stick aus dem Tresorschrank).
#    Beides muss für das Dienstkonto werkbank lesbar sein.
# 2. Wiederherstellen (fragt nach der Bestätigung RESTORE)
sudo werkbank-ctl ./scripts/restore.sh /srv/backup/werkbank/20261213T021500Z /media/usb/werkbank-backup.key
# 3. Falls OpenBao neu war: mit drei ALTEN Schlüsselteilen entsperren
sudo werkbank-ctl ./scripts/openbao-unseal.sh
```

Das Skript prüft die Prüfsummen, hält Proxy und Backend an, spielt die Datenbank zurück und legt die lokale Schlüsseldatei zurück. Den OpenBao-Snapshot spielt es **nur** ein, wenn OpenBao leer ist (neuer Server, gelöschtes Volume). Ist OpenBao intakt, bleibt es unverändert.

Das TLS-Zertifikat aus dem Backup spielt es ein, wenn es noch gilt und zum Namen der Werkbank passt. Ein vorhandenes Zertifikat bleibt; ersetzt wird nur ein fehlendes oder ein selbstsigniertes. Sicherungen aus der Zeit vor Fassung 2.6 enthalten kein Zertifikat.

::: warning
Ohne **drei OpenBao-Schlüsselteile** ist der OpenBao-Snapshot wertlos, und alle Vault-Einträge, die über OpenBao verschlüsselt sind, sind verloren. Backup und Schlüsselteile gehören zusammen zur Wiederherstellung.
:::

## OpenBao wiederherstellen

| Lage | Vorgehen |
|---|---|
| Nur die Datenbank ist beschädigt | `restore.sh`; OpenBao bleibt, die Einträge sind sofort lesbar |
| Das OpenBao-Volume ist beschädigt | OpenBao anhalten (`sudo werkbank-ctl quadlet-ctl stop openbao`), das Volume löschen (Name: `sudo werkbank-ctl quadlet-ctl volume werkbank_bao_data`, dann `sudo werkbank-ctl podman volume rm <Name>`), OpenBao starten (`sudo werkbank-ctl quadlet-ctl up openbao`), danach `restore.sh` |
| Der Server ist verloren | Abschnitt *Wiederanlauf nach Totalausfall* |
| Rücksprung bei intaktem OpenBao | nicht vorgesehen: Der Transit-Schlüssel ist gegen Löschen gesperrt. Wer wirklich zurück muss, löscht das Volume wie oben |

## Wiederanlauf nach Totalausfall

**Mit App-Backup:**

1. Neuen Server nach der Installationsanleitung aufsetzen, bis einschließlich *Keycloak einrichten*. **OpenBao nicht neu einrichten:** `restore.sh` spielt den Snapshot nur in ein leeres OpenBao ein.
2. `config.tar.gz.age` entschlüsseln und die Einstellungen aus der alten `.env` übernehmen.
3. `restore.sh` ausführen.
4. Drei Verwahrende entsperren OpenBao mit den alten Teilen.
5. TLS-Zertifikat prüfen (*Einstellungen → Zertifikat*). Ist das gesicherte abgelaufen oder passt der Name nicht, ein neues einspielen.
6. Abnahme nach der Installationsanleitung (*Abnahme*).
7. Prüfen, ob ein Rekey nötig ist, falls Schlüsselteile während des Vorfalls offengelegt wurden.

**Mit VM-Sicherung:** VM zurückspielen, starten, OpenBao entsperren, Abnahme. Bei einer VM ohne ursprüngliches vTPM zusätzlich die Geheimnisse aus der Notfallkopie holen (Abschnitt *Härtung im Betrieb*).

# Wartung und Updates

## Update-Arten

| Art | Vorgehen | Ausfall |
|---|---|---|
| Sicherheitsupdates des Betriebssystems | automatisch (dnf-automatic); Neustart nach Ankündigung | Neustart: Vault danach entsperren |
| Werkbank-Version | `git pull`, dann `install.sh --update` (unten) | ca. 1 Minute |
| Basis-Images (nginx, Node, PostgreSQL 17.x) | kommen mit jedem `install.sh --update`: Die Images werden mit aktuellen Basis-Images neu gebaut | wie oben |
| OpenBao-Version | Versionshinweise lesen, Backup, `OPENBAO_IMAGE` in `.env` anpassen, `sudo werkbank-ctl quadlet-ctl pull`, `sudo werkbank-ctl quadlet-ctl up openbao`, **entsperren** | bis zur Entsperrung |
| PostgreSQL-Hauptversion | eigenes Verfahren mit Dump und Restore auf einem Testsystem | geplant |

## Standard-Deployment

Im geklonten Repository (z. B. `~/admin-werkbank` des Admin-Kontos):

```bash
sudo werkbank-ctl ./scripts/backup.sh       # entfällt mit BACKUP_MODE=vm: dann vorher VM-Snapshot
cd ~/admin-werkbank && git pull --ff-only
sudo ./install.sh --update
```

Ohne GitHub-Zugang: Paket aus `scripts/make-release.sh` kopieren, mit `sha256sum -c` prüfen, entpacken und darin `sudo ./install.sh --update` ausführen.

`install.sh --update` nutzt die gespeicherten Angaben und überspringt die große Härtung. Es kopiert die neuen Dateien nach `/srv/werkbank/app`, ergänzt neue Einstellungen aus `.env.example` in `.env` (vorhandene Werte bleiben), erzeugt fehlende Secrets, baut die Images und wartet, bis alle Dienste `healthy` sind. `.env`, `secrets/` und das Zertifikat bleiben unverändert. Datenbank-Migrationen laufen beim Start automatisch. OpenBao wird nur neu gestartet, wenn sich seine Unit oder sein Image geändert hat; dann muss entsperrt werden.

Danach kurz prüfen: Anmeldung, Uptime-Seite, Vault-Status. Die Versionshinweise (`CHANGELOG.md`) beachten, z. B. ob `install/keycloak-setup.sh` erneut laufen muss.

## Change-Management

Änderungen am Code laufen über das Repository mit CI (Typprüfung, Tests, Build, Migrationstest, Skriptprüfung). Sicherheitsrelevante Änderungen (Authentisierung, Kryptografie, Härtung) werden vor dem Einspielen mit der/dem ISB abgestimmt. Jede Produktivsetzung wird im Betriebsbuch vermerkt.

## Zertifikate und Secrets

Das TLS-Zertifikat der Werkbank wird im Regelfall unter *Einstellungen → Zertifikat* als `.p12` oder `.pfx` getauscht. Die Werkbank prüft es vor dem Aktivieren; der Proxy übernimmt es ohne Unterbrechung; im Protokoll steht `admin.tls.install`.

* **Der Proxy übernimmt es nicht:** `sudo werkbank-ctl logs proxy | grep tls:`. Bei Fehlern bleibt das bisherige Zertifikat aktiv.
* **Rückfall:** *Server-Zertifikat wiederherstellen* in der Oberfläche. Geht das nicht, das Volume leeren und den Proxy neu starten:

    ```bash
    sudo werkbank-ctl quadlet-ctl exec backend sh -c 'rm -f /tls/meta.json /tls/tls.*'
    sudo werkbank-ctl restart proxy
    ```

| Objekt | Gültigkeit | Erneuerung |
|---|---|---|
| TLS-Zertifikat der Werkbank | nach PKI | über die Oberfläche; ersatzweise neues Zertifikat nach `proxy/certs/` und `sudo werkbank-ctl restart proxy` |
| OpenBao-TLS und -CA | 825 Tage / 10 Jahre | `secrets/openbao/ca.*` und `tls.*` löschen, `sudo werkbank-ctl ./scripts/init-secrets.sh` (erzeugt beide neu), `sudo werkbank-ctl quadlet-ctl up --force openbao backend`, entsperren |
| AppRole-`secret_id` | unbegrenzt | bei Verdacht mit Quorum-Token neu erzeugen (Kryptokonzept) |
| Gateway-Token `werkbank_sshgw_token`, `werkbank_rdpgw_token` | unbegrenzt | jährlich oder bei Verdacht: Datei mit `openssl rand -hex 32` neu füllen, dann `sudo werkbank-ctl quadlet-ctl up --force backend sshgw` bzw. `… backend rdpgw` |
| Secret des Clients `werkbank-admin-api` | unbegrenzt | jährlich oder bei Verdacht (Abschnitt *Nutzerverwaltung: Secret erneuern*) |
| Agent-Token je Server | bis Widerruf | bei Verdacht oder Serveraustausch im Server-Steckbrief widerrufen und neu ausstellen |
| Datenbankkennwörter | unbegrenzt | bei Verdacht: `ALTER ROLE … PASSWORD` in der Datenbank, Datei in `secrets/` anpassen, betroffene Dienste mit `quadlet-ctl up --force` neu erzeugen |

## Bastion-Cluster

Läuft die Werkbank als Bastion-Cluster (Installationsanleitung, *Bastion-Cluster*; `ha/README.md`), gilt zusätzlich:

| Aufgabe | Vorgehen |
|---|---|
| Zustand prüfen | `sudo werkbank-ha status`: Mehrheit (etcd), Leader und Kopie, Werkbank, OpenBao, Lage der gemeinsamen Adresse |
| Update oder Neustart eines Knotens | `sudo werkbank-ha wartung-start`, Update oder Neustart, `sudo werkbank-ha entsperren`, `sudo werkbank-ha wartung-ende`. Der Partner bedient solange |
| Neue Werkbank-Version | zuerst auf der Kopie `--update`, dann `sudo werkbank-ha umschalten`, dann auf dem anderen Knoten `--update`. Die Migrationen laufen beim Start auf dem Leader |
| Nach jedem Neustart | OpenBao auf diesem Knoten entsperren (3 von 5 Teilen). Sonst kann er den Vault nicht übernehmen |
| Ausfall des Zeugen | kein Eingriff nötig (2 von 3 Stimmen). Den Zeugen zeitnah wiederherstellen, sonst steht die Werkbank beim nächsten Knotenausfall |
| Ausfall beider Knoten | nach dem Hochfahren startet die Werkbank von selbst; OpenBao auf beiden entsperren |
| OpenBao über die Oberfläche neu eingerichtet | Paket für Knoten 2 neu erstellen (`sudo werkbank-ha paket knoten2`) und dort `--update` ausführen |

* **Umschaltung:** Bei Ausfall des aktiven Knotens übernimmt der andere rechnerisch in 30 bis 60 Sekunden (Patroni-TTL 30 Sekunden, Start der Container, Wechsel der gemeinsamen Adresse). Der Wert folgt aus den Einstellungen und ist auf den Produktivservern noch zu messen (Abnahme).
* **Sitzungen:** Offene SSH- und RDP-Sitzungen brechen bei einer Umschaltung ab und müssen neu verbunden werden. Anmeldungen an der Werkbank bleiben gültig.
* **Datenverlust:** keiner, solange die Kopie synchron war (`synchronous_mode`). War der Partner schon vorher weg, schreibt der Leader allein weiter.
* **Keycloak:** Die Anmeldung hängt am zentralen Keycloak. Volle Ausfallsicherheit braucht auch dort einen Cluster.

# Störungs- und Eskalationsmanagement

## Prioritäten

| Priorität | Beispiel | Reaktion |
|---|---|---|
| 1 | Verdacht auf Kompromittierung | sofort, ISB einbeziehen (Informationssicherheitskonzept) |
| 2 | Werkbank komplett nicht erreichbar | innerhalb von 4 Stunden zu Dienstzeiten |
| 3 | Vault versiegelt | am selben Arbeitstag entsperren |
| 4 | einzelne Funktion gestört | nächster Arbeitstag |

## Runbooks

**Anmeldung und Konten**

| Symptom | Ursache | Abhilfe |
|---|---|---|
| „Anmeldung nicht möglich“ für alle | Keycloak nicht erreichbar oder CA fehlt | `sudo werkbank-ctl logs backend` (JWKS-Fehler), `CA_BUNDLE` prüfen, zentralen Keycloak prüfen |
| Hinweis „Anmeldung gerade nicht erreichbar“ unten auf der Seite | Keycloak antwortet nicht (Neustart, Netz) | Seite offen lassen: Eingaben sowie SSH- und RDP-Sitzungen bleiben erhalten, die Werkbank versucht es alle 3 bis 30 Sekunden erneut. Abgemeldet wird nur, wenn Keycloak die Sitzung ablehnt. Hält es an: zentralen Keycloak prüfen |
| „Zweiter Faktor erforderlich“ trotz Einmalcode | AMR-Mapper fehlt, oder der Anmeldeablauf setzt keinen AMR-Wert | `sudo ./install/keycloak-setup.sh` erneut ausführen, Token prüfen (README) |
| Telefon verloren, Person kommt nicht in die Werkbank | Keycloak-TOTP fehlt | Eine andere Admin-Person: *Einstellungen → Nutzer → Zweiten Faktor zurücksetzen*, danach auch das Vault-TOTP zurücksetzen |
| *Einstellungen → Nutzer*: „nicht eingerichtet“ | Secret-Datei leer oder fehlt | `sudo ./install/keycloak-setup.sh` (Nutzerverwaltung mit *J* bestätigen), `sudo werkbank-ctl restart backend` |
| *Einstellungen → Nutzer*: Fehler 502 | Secret abgelaufen oder erneuert, oder Keycloak nicht erreichbar | Secret erneuern (*Nutzerverwaltung: Secret erneuern*); Erreichbarkeit von Keycloak aus dem Netz `probe` prüfen |

**Vault und OpenBao**

| Symptom | Ursache | Abhilfe |
|---|---|---|
| Vault „versiegelt“ | Neustart | *OpenBao entsperren* |
| Vault „nicht erreichbar“ | OpenBao-Container gestoppt oder TLS-Fehler | `sudo werkbank-ctl status`, `sudo werkbank-ctl logs openbao` |
| „Anmeldung der Werkbank an OpenBao fehlgeschlagen“ | `role_id` oder `secret_id` falsch oder leer | Dateien in `secrets/openbao/` prüfen, `sudo werkbank-ctl quadlet-ctl up --force backend` |
| Authenticator verloren | Vault-TOTP nicht verfügbar | Eine andere Admin-Person: *Vault → TOTP-Zugänge → Zurücksetzen*. Die betroffene Person richtet beim nächsten Öffnen neu ein |
| „Zu viele Fehlversuche“ | 5 falsche Codes | 15 Minuten warten; bei Verdacht das Protokoll prüfen (`vault.unlock`, abgelehnt) |
| Alle haben ihr Vault-TOTP verloren | niemand kann zurücksetzen | in der Datenbank als `postgres`: `DELETE FROM werkbank.vault_totp;` (im Betriebsbuch vermerken, ISB informieren) |
| Backup meldet `partial` | OpenBao war beim Backup versiegelt oder das Backend lief nicht (dann fehlt das hochgeladene Zertifikat) | entsperren bzw. Backend starten, `sudo werkbank-ctl ./scripts/backup.sh` erneut |

**Uptime, Agenten und Härtung**

| Symptom | Ursache | Abhilfe |
|---|---|---|
| Alle Ping-Monitore rot | `ping_group_range` nicht gesetzt | `sudo werkbank-ctl quadlet-ctl up --force backend` |
| Monitor rot, Dienst läuft | Firewall vom Werkbank-Server zum Ziel | Meldung in den Details lesen, Freigabe beantragen |
| Statusseite liefert 403 | Client nicht in `STATUS_ALLOW_CIDR` | `.env` anpassen, `sudo werkbank-ctl quadlet-ctl up proxy` |
| Patch-Agent: HTTP 403 | `AGENT_ALLOW_CIDR` eingeschränkt und Server-IP nicht darin; oder `PATCH_STRICT_IP=1` und die IP weicht von der hinterlegten ab | `.env` anpassen und `sudo werkbank-ctl quadlet-ctl up proxy`, bzw. die IP des Servers korrigieren |
| Patch-Agent: HTTP 401 | Token widerrufen, falsch kopiert oder von einem anderen Server | neues Token ausstellen, Agent mit `--install-timer` bzw. `-Install` neu einrichten |
| Server zeigt *meldet nicht* | Timer oder Aufgabe gestoppt, Server aus, Proxy nicht erreichbar | *Patch-Stand und Agent* |
| Härtung: „kein Bericht“ oder „veraltet“ | Timer nicht eingerichtet, `SECURITY_REPORT_DIR` fehlt oder SELinux-Label falsch | `sudo ./fedora-hardening/scripts/install-security-report.sh`, `.env` prüfen, `ls -Z /var/lib/werkbank-security` (Typ `container_ro_file_t`) |
| Dienste starten nach einem Neustart nicht | Benutzer-systemd von `werkbank` läuft nicht, oder die Geheimnisse sind nicht entschlüsselt | `loginctl show-user werkbank -p Linger` (muss `yes` sein), `sudo werkbank-ctl status`, `sudo werkbank-ctl logs <dienst>`, `systemctl status geheimnisse@werkbank` |

**Remote Access**

| Symptom | Ursache | Abhilfe |
|---|---|---|
| SSH: „nicht eingerichtet“ | Gateway-Token leer | `sudo werkbank-ctl ./scripts/init-secrets.sh` (füllt das Token), `sudo werkbank-ctl quadlet-ctl up --force backend sshgw` |
| SSH: „Host-Schlüssel geändert“ | Neuinstallation oder Angriff | vor dem Zurücksetzen mit der zuständigen Person klären; ungeklärt: ISB, Priorität 1 |
| Aufzeichnung lässt sich nicht abspielen | Vault versiegelt oder gesperrt | OpenBao entsperren, Vault entsperren |
| RDP: „nicht eingerichtet“ | Gateway-Token leer | Datei `secrets/werkbank_rdpgw_token` löschen, `sudo werkbank-ctl ./scripts/init-secrets.sh`, `sudo werkbank-ctl quadlet-ctl up --force backend rdpgw` |
| RDP: Zertifikat „geändert“ | Windows hat das selbst signierte Zertifikat erneuert, oder Angriff | Fingerabdruck auf dem Server prüfen (`Get-ChildItem 'Cert:\LocalMachine\Remote Desktop'`); ungeklärt: nicht bestätigen, ISB |
| RDP: „nicht erreichbar“ oder Zeitüberschreitung | Firewall TCP 3389, Server aus | vom Host `nc -vz <ip> 3389`; das Netz `rdp` braucht Ausgang |
| RDP: „Anmeldung fehlgeschlagen“ | Kennwort im Vault veraltet, Konto gesperrt oder nicht in *Remotedesktopbenutzer* | Verzeichnisdienst prüfen. Das RDP-Kennwort ist nicht anzeigbar: neues Kennwort im Vault über *Bearbeiten* setzen |

**Weitere**

| Symptom | Ursache | Abhilfe |
|---|---|---|
| „Änderungen sind noch nicht gespeichert“ im Whiteboard | Verbindung oder Backend gestört | Seite offen lassen, gesendet wird automatisch; Backend prüfen (`sudo werkbank-ctl status`) |
| Transponder verloren gemeldet | Person hat den Transponder verloren | **Sofort** im Schließsystem sperren, in der Werkbank *Verlust melden* und *Gesperrt bestätigen*; neuen Transponder ausgeben. Bei Generalschlüsseln ISB informieren (Sicherheitsvorfall) |
| Spalte für vCenter oder Menüpunkt *Bastion* fehlt | `BASTION_URL` leer, vCenter-Bastion nicht erreichbar oder Zertifikat nicht vertraut | `.env` prüfen; vom Werkbank-Server `curl https://<bastion>/apps.json`. Zeitüberschreitung: IP der Werkbank am Bastion nicht freigegeben (im Cluster beide Knoten). TLS-Fehler: `CA_BUNDLE`. Neuer Versuch nach höchstens einer Minute |
| Häkchen für eine Oberfläche: „Gruppe /Bastion fehlt in Keycloak“ | Keycloak-Einrichtung des Bastions fehlt | am vCenter-Bastion `sudo /opt/vcenter-bastion/install.sh keycloak` |
| Bastion je Rolle: „Keycloak hat noch nicht alle Bastion-Rechte übernommen“ | Keycloak nicht erreichbar, oder dem Client fehlt `manage-users` | Der Abgleich läuft alle fünf Minuten; Protokoll des Backends auf `infrastructure role sync` prüfen. Eiliger Entzug: zuerst die Freigabe in der Werkbank abschalten, dann die Person in Keycloak aus `/Bastion/<name>` entfernen und ihre Sitzungen beenden |

# Anhang

## A. Prüfliste vor Produktivsetzung

| Nr. | Prüfpunkt | Erledigt (Datum, Name) |
|---|---|---|
| 1 | Härtung durchgeführt; *Einstellungen → Härtung* ohne ungeklärte Abweichung | |
| 2 | TLS-Zertifikat der PKI eingespielt | |
| 3 | `ALLOW_CIDR` und Firewall auf das Admin-Netz beschränkt | |
| 4 | Keycloak-Clients angelegt, alle Konten mit zweitem Faktor | |
| 5 | OpenBao eingerichtet, fünf Teile übergeben und quittiert | |
| 6 | Root-Token widerrufen (Ausgabe der Einrichtung) | |
| 7 | Datensicherung eingerichtet: App-Backup mit Probelauf und Übertragung auf ein Fremdsystem, oder VM-Sicherung mit `BACKUP_MODE=vm` | |
| 8 | Probe-Wiederherstellung auf einem Testsystem bzw. Probe-Rücksicherung der VM in ein isoliertes Netz | |
| 9 | Abnahmetests (Installationsanleitung, *Abnahme*) | |
| 10 | Im Bastion-Cluster: geplante Umschaltung und Ausfall eines Knotens geprobt, Umschaltzeit gemessen | |
| 11 | Datenschutzkonzept von DSB, Informationssicherheitskonzept von ISB freigegeben | |
| 12 | Personalvertretung beteiligt | |
| 13 | Notfallumschlag mit Kern-Zugangsdaten angelegt | |

## B. Betriebsbuch (Vorlage)

| Datum | Ereignis (Entsperren, Versiegeln, Update, Restore, Rekey) | Beteiligte | Bemerkung |
|---|---|---|---|
| | | | |

## C. Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| 0.1 | Dezember 2026 | Erstfassung zu Werkbank 0.1.0 |
| 0.2 | Dezember 2026 | Bereitstellung, Lager und UHD, Statusseite, Härtungsbericht, Nutzerverwaltung, Kopplung, Benachrichtigungen |
| 0.3 | Dezember 2026 | Aufgaben-Hinweise, TLS-Zertifikat per Oberfläche tauschen |
| 0.4 | Dezember 2026 | Nutzer anlegen, tägliche Prüfung der Protokoll-Hashkette, Revision mit `verify-audit.mjs` |
| 0.5 | Dezember 2026 | Whiteboard, Rolle Abteilungsleiter und Werkzeug-Freigaben in der Rollenprüfung, zentrale Protokollierung, nicht umgesetzte Härtungsmaßnahmen |
| 0.6 | Dezember 2026 | Seiten-Freigaben in der Rollenprüfung, Neustart nach Bootparametern, Prüfungen für Container, TLS, Ports, Backup und Keycloak |
| 0.7 | Dezember 2026 | Web-SSH-Gateway, Patch-Agent, Wartungsfenster, Dokumentation, neue Runbooks und Secrets |
| 0.8 | Dezember 2026 | Türtransponder (Routinen, Runbook Verlust, Löschfrist), Abteilungs-Links |
| 0.9 | Dezember 2026 | Ein- und Austritt (Onboarding, Konten löschen), Rolle Extern in der Rollenprüfung |
| 1.0 | Dezember 2026 | Web-RDP: Container `rdpgw` und `guacd`, Netze, Zertifikatswechsel, Runbooks, Gateway-Token |
| 1.1 | Dezember 2026 | Datensicherung über die VM (`BACKUP_MODE=vm`) als Alternative zum App-Backup |
| 1.2 | Dezember 2026 | Seite *Sicherheit*: Härtung aller Server, Anmeldungen, quartalsweise Zugriffsprüfung |
| 1.3 | Dezember 2026 | Lager je Person und Ticket: Routine *Rücknahme klären*, Altbestand mit Konten verknüpfen |
| 1.4 | Dezember 2026 | Besprechungen (jährliche Durchsicht), Anwesenheit & Vertretung (Löschlauf, wöchentliche Prüfung der Rufbereitschaft) |
| 1.5 | Dezember 2026 | Wiederkehrende Aufgaben (stündlicher Lauf, jährliche Durchsicht), monatliche Doku-Überprüfung |
| 1.6 | Dezember 2026 | Offboarding beim Austritt, wöchentliche Durchsicht, Löschlauf nach 400 Tagen |
| 1.7 | Dezember 2026 | Heap-Härtung (hardened_malloc): Kontrolle nach Updates, Abbruch als Sicherheitsvorfall |
| 1.8 | Dezember 2026 | Betrieb mit AlmaLinux 10 und Podman/Quadlet (`werkbank-ctl`, Pfade, Störungen) |
| 1.9 | Dezember 2026 | Anwendungskontrolle (Scharfschalten, Ausnahmen), Honeypot-Alarm, Geheimnisse mit TPM (Notfallkopie) |
| 2.0 | Dezember 2026 | Verhalten bei Keycloak-Störung und nicht gespeicherten Whiteboard-Änderungen; Dokumentation ohne Datei-Uploads |
| 2.1–2.2 | Dezember 2026 | vCenter-Bastion: Runbooks zu Anbindung, Gruppen und Infrastruktur je Rolle |
| 2.3 | Dezember 2026 | Kapazität neu hergeleitet: Container-Limits, Platzbedarf der Aufzeichnungen in den Sicherungen, empfohlene Ausstattung aller Server |
| 2.4 | Dezember 2026 | Honeypot: Ausnahmen und Übersicht je Server |
| 2.5 | Dezember 2026 | Gesamtdurchsicht gegen den Stand des Codes: alle Befehle auf Podman und `werkbank-ctl` umgestellt (statt `docker compose`), Routinen nach Intervall geordnet, Sicherung im Bastion-Cluster über die VM (das App-Backup funktioniert dort nicht), Inhalt des App-Backups berichtigt (TLS-Zertifikat ist nicht enthalten), Wiederanlauf ohne veraltete Schrittnummern, Menüpfade auf *Sicherheit* und *Remote Access* berichtigt, Backup-Warnung ab 30 Stunden, Umschaltzeit im Cluster als noch zu messen gekennzeichnet. Menüpunkt *Bastion* statt *Infrastruktur* |
| 2.6 | Dezember 2026 | App-Backup und Restore mit TLS-Zertifikat; tägliche Rotation des OpenBao-Audit-Logs (`werkbank-bao-audit.timer`); im Bastion-Cluster setzt die Einrichtung `BACKUP_MODE=vm` selbst |
| 2.7 | Januar 2027 | Zentrale Protokollierung: Ansicht in der Werkbank |
| 2.8 | Januar 2027 | Ausstattung aller Server abgeglichen: Plattengrößen bei getrennten Partitionen, Portal mit zentralem Keycloak, Wazuh als zurückgestellt, Reihenfolge der Server |
