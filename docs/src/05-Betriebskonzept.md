---
title: "Betriebskonzept"
subtitle: "Admin-Werkbank – Betrieb, Datensicherung, Wartung und Störungsbehebung"
version: "2.5"
date: "Dezember 2026"
classification: "Intern"
audience: "IT-Betrieb, Linux-Administration, Schlüsselverwahrende"
---

# Einleitung

Dieses Betriebskonzept beschreibt den laufenden Betrieb der Admin-Werkbank: Komponenten, Routinen, Datensicherung, Wiederherstellung, Updates und Störungsbehebung. Die Erstinstallation steht in der Installationsanleitung, die Sicherheitsarchitektur im Informationssicherheitskonzept, die Schlüsselverwaltung im Kryptokonzept.

## Betriebsparameter

| Parameter | Wert |
|---|---|
| Betriebszeit | 24/7 automatisch, Betreuung zu Dienstzeiten |
| Tolerierbare Ausfallzeit | 24 Stunden (Notfallumschlag als Rückfall) |
| Wiederherstellungsziel (RPO) | 24 Stunden (tägliches App-Backup oder tägliche VM-Sicherung) |
| Wiederanlaufzeit (RTO) | 4 Stunden bei vorhandenem Server, 1 Arbeitstag bei Neuaufbau |
| Nutzende | Personen mit einer Werkbank-Rolle: Admins, UHD, Abteilungsleitung, Externe (erwartet unter 30) |
| Wartungsfenster | nach Absprache, Ankündigung an die Admins |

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
| `proxy` | nginx (Alpine) | TLS, Header, Ratenbegrenzung, IP-Filter | keine |
| `frontend` | nginx (Alpine) | statische Oberfläche | keine |
| `backend` | Node 22 (Alpine) | API, Token-Prüfung, Uptime-Scheduler, Aufbewahrung | keine |
| `migrate` | wie backend | Schema-Migrationen beim Start | keine |
| `db` | PostgreSQL 17 (Alpine) | Datenbank `werkbank` | Volume `werkbank_db_data` |
| `openbao` | OpenBao 2.7.3 | Transit-Verschlüsselung des Vaults | Volumes `werkbank_bao_data`, `werkbank_bao_audit` |
| `sshgw` | Node 22 (Alpine) | Web-SSH-Gateway (Browser ↔ SSH), Aufzeichnung über das Backend | keine (Aufzeichnungen verschlüsselt in der DB) |
| `rdpgw` | Node 22 (Alpine) | Web-RDP-Gateway (Browser ↔ guacd), Eingabefilter, Aufzeichnung über das Backend | keine |
| `guacd` | `guacamole/guacd:1.6.0` (offiziell) | RDP-Client (FreeRDP) für die Windows-Server | keine |

## Netze und Ports

| Netz | Teilnehmer | Art |
|---|---|---|
| `edge` | proxy | veröffentlicht 8443/8080, Firewall leitet 443/80 um |
| `app` | proxy, frontend, backend | intern |
| `data` | backend, migrate, db | intern |
| `vault` | backend, openbao | intern, festes Subnetz `BAO_SUBNET` |
| `probe` | backend | ausgehend zu Zielsystemen und Keycloak |
| `ssh` | sshgw | ausgehend Port 22 (bzw. Host-Port) zu den Servern; optional eingeschränkt durch `SSH_ALLOW_CIDR` |
| `rdpint` | rdpgw, guacd | intern (kein Ausgang) |
| `rdp` | guacd | ausgehend Port 3389 zu den Windows-Servern; optional eingeschränkt durch `RDP_ALLOW_CIDR` |

**Abholung ohne Konto:** Der Proxy lässt aus `SHARE_ALLOW_CIDR` nur `/abholen/<id>`, `/api/public/` sowie `/assets/`, `/fonts/` und `/favicon.svg` zu (Rate-Limit 20/min je IP). Alles andere bleibt auf `ALLOW_CIDR` beschränkt. Liegen die Empfangenden außerhalb des Admin-Netzes, muss die vorgelagerte Firewall Port 443 aus diesem Netz zur Werkbank erlauben. Aus dem Internet sollte die Werkbank nie erreichbar sein.

**Statusseite für alle Beschäftigten:** aus `STATUS_ALLOW_CIDR` nur `/status`, `/api/public/status` und die statischen Dateien (Rate-Limit 20/min je IP mit Puffer, Antwort 30 s zwischengespeichert). Erreichen viele Clients die Werkbank über eine gemeinsame NAT-Adresse, die Freigabe auf das Nutzernetz begrenzen und bei Bedarf die Zone `share` in `proxy/nginx.conf` anheben.

**Patch-Agenten:** aus `AGENT_ALLOW_CIDR` (Standard `all`) nur `/agent/` (Skripte zum Herunterladen, nur GET) und `/api/agent/patch-report` (POST mit Agent-Token, Rate-Limit). Schutz über das Token je Server; wer will, schränkt auf ein Servernetz ein. Mit `PATCH_STRICT_IP=1` (Standard `0`) nimmt das Backend Berichte zusätzlich nur von der in der Inventarliste hinterlegten IP an.

**Kopplung mit dem Service-Portal** (nur wenn `INTEGRATION_ENABLED=1`): aus `INTEGRATION_ALLOW_CIDR` nur `/api/integration/`. Das Portal ruft die Werkbank auf. Einzige Gegenrichtung: der **Zertifikats-Push** – die Werkbank (Backend) ruft `POST /api/integration/werkbank/tls` des Portals auf, um ein TLS-Zertifikat aus dem Vault auszurollen, angemeldet mit ihrem Keycloak-Dienstkonto `werkbank-admin-api`; das Portal nimmt das nur von der IP der Werkbank an (`WERKBANK_PUSH_ALLOW_CIDR`). Danach prüft die Werkbank per TLS-Handshake auf Port 443 des Portals. Für die Ticketansicht im Portal liest das Portal `GET /api/integration/stock/issued` (Ticketnummer, Keycloak-ID der antragstellenden Person; nur lesend).

## Verzeichnisse auf dem Server

| Pfad | Inhalt |
|---|---|
| `/srv/werkbank/app` | Repository, `.env`, Konfiguration |
| `/srv/werkbank/app/secrets/` | Datenbankkennwörter, lokale Vault-Schlüsseldatei (0700) |
| `/srv/werkbank/app/secrets/openbao/` | OpenBao-CA, TLS, AppRole-Zugangsdaten |
| `/srv/werkbank/app/proxy/certs/` | TLS-Zertifikat der Werkbank |
| `/srv/backup/werkbank/` | verschlüsselte Backups (0700) |
| `/var/lib/werkbank-security/report.json` | Härtungsbericht (root-Timer `werkbank-security-report.timer`, stündlich; im Backend nur lesend) |
| `/usr/local/libexec/werkbank/` | `verify.sh` und `security-report.sh` (root-eigen) |
| `/srv/werkbank/app/secrets/werkbank_kc_admin_secret` | Secret des Clients `werkbank-admin-api` (leer = Nutzerverwaltung aus) |
| `~werkbank/.local/share/containers/storage/volumes/` | Volumes (Datenbank, OpenBao) |
| `~werkbank/.config/containers/systemd/werkbank/` | systemd-Units der Container (Quadlet, von `quadlet-ctl` aus `docker-compose.yml` erzeugt, nicht von Hand ändern) |

## Kapazität und Performance

| Größe | Richtwert |
|---|---|
| Monitore | bis ca. 500 bei 1-Minuten-Intervall (`MONITOR_CONCURRENCY=10`) |
| Datenbank | ca. 50 MB je 100 Monitore und 90 Tage, dazu SSH-/RDP-Aufzeichnungen bis zur Speichergrenze (Standard 20 GB) |
| OpenBao | wenige MB |
| Backup | ohne Aufzeichnungen wenige MB je Tag; Aufzeichnungen sind in jeder Sicherung vollständig enthalten, 30 Tage aufbewahrt |

### Speicher- und CPU-Limits der Container

| Dienst | Limit (`docker-compose.yml`) |
|---|---|
| Backend | 1 CPU / 384 MB |
| Datenbank | 1 CPU / 512 MB |
| Proxy | 1 CPU / 256 MB |
| Frontend | 0,5 CPU / 128 MB |
| OpenBao | 0,5 CPU / 256 MB |
| Web-SSH (`sshgw`) | 0,5 CPU / 192 MB |
| Web-RDP (`rdpgw` + `guacd`) | 3 CPU / 1,8 GB |
| **Summe** | 7,5 CPU / rund 3,5 GB, ohne Web-RDP 4,5 CPU / rund 1,7 GB |

Dazu kommen Betriebssystem, Härtungsdienste, Dateicache und das Bauen der Images bei Updates (*Schätzung* 2–3 GB). Daraus folgen 8 GB RAM, ohne Web-RDP 4 GB. Die 4 vCPU decken zehn gleichzeitige RDP-Sitzungen (`guacd` bis 2 CPU) neben dem übrigen Betrieb ab (*Schätzung*).

### Aufzeichnungen und Sicherungen

Aufzeichnungen sind verschlüsselt und lassen sich in der Sicherung nicht weiter komprimieren. Der Platz für die lokalen Sicherungen ist deshalb etwa **Aufzeichnungen × 31** (Standard 30 Tage).

| Einstellung | Bedarf auf der Datenplatte (berechnet, aufgerundet) |
|---|---|
| `RECORDING_MAX_MB=2048`, Sicherung durch die Werkbank | 100 GB |
| Standard 20 GB Aufzeichnungen, `BACKUP_MODE=vm` | 100 GB |
| Standard 20 GB Aufzeichnungen, Sicherung durch die Werkbank, 30 Tage | **rund 700 GB**, sobald die Speichergrenze erreicht ist |

::: warning
Mit den Standardwerten (20 GB Aufzeichnungen, 30 Tage lokale Sicherung) läuft eine 100-GB-Platte auf Dauer voll. Vor dem Produktivstart eine der ersten beiden Varianten wählen oder die Platte entsprechend vergrößern.
:::

### Empfohlene Ausstattung aller Server

| Server | CPU und RAM | Platten | Grundlage |
|---|---|---|---|
| Service-Portal | 4 vCPU, 8 GB | System 40 GB, Daten 100 GB | Container-Limits 4,4 GB; Sicherungen mit Dateien der Fahrzeugbuchung (Betriebskonzept des Portals) |
| Admin-Werkbank (Einzelserver oder je Clusterknoten) | 4 vCPU, 8 GB | System 40 GB, Daten 100 GB | Limits und Rechnung oben |
| Admin-Werkbank ohne Web-RDP | 2 vCPU, 4 GB | System 40 GB, Daten 60 GB | Limits rund 1,7 GB |
| Zeuge des Werkbank- bzw. Keycloak-Clusters (ein Server für beide möglich) | 1–2 vCPU, 2 GB | 20 GB | nur etcd |
| Keycloak-Cluster, je Knoten | 4 vCPU, 8 GB | 80 GB (eine Platte) | Keycloak-Container 2 GB, dazu PostgreSQL, etcd, nginx; 14 Tage Sicherung |
| Log-Server | 2 vCPU, 4 GB | System 40 GB, Daten 200 GB für 50 Server | 1–3 GB Rohdaten je Server und Monat, 180 Tage, abgeschlossene Tage komprimiert (*Schätzung* rund 90 % kleiner) |
| Wazuh bis 25 Server | 4 vCPU, 8 GB | System 50 GB, Daten 100 GB | Herstellerangabe (120 GB insgesamt) |
| Wazuh 26–100 Server | 8 vCPU, 16 GB | System 50 GB, Daten 200 GB | Herstellerangabe (160 bzw. 230 GB insgesamt bei 90 Tagen) |
| vCenter-Bastion | 2 vCPU, 4 GB | 20 GB | OpenSCAP-Prüfung braucht laut Red Hat mindestens 2 GB, dazu nginx und Betriebssystem |

Alle Server: AlmaLinux 10, CPU mindestens x86-64-v3 (vSphere-EVC „Haswell“ oder neuer). **Woher die Werte stammen:** Container-Limits, Aufbewahrungsfristen und Speichergrenzen stehen im Code, der Rest ist Herstellerangabe oder Schätzung. Auf Produktivservern ist noch nichts gemessen; nach dem Pilotbetrieb mit `podman stats --no-stream`, `free -h` und `df -h` abgleichen.

# Laufender Betrieb

## Wichtige Befehle

Das Dienstkonto `werkbank` hat keine Anmelde-Shell (Härtung). Befehle für die Container laufen deshalb über `sudo werkbank-ctl …`; das Werkzeug wechselt in `/srv/werkbank/app` und setzt die Umgebung von rootless Podman. Ohne Befehl öffnet es eine Shell als `werkbank`.

```bash
sudo werkbank-ctl status                         # Zustand
sudo werkbank-ctl logs -f --tail=100 backend # Logs
sudo werkbank-ctl quadlet-ctl restart backend            # Neustart einzelner Dienst
sudo werkbank-ctl ./scripts/openbao-unseal.sh               # Vault entsperren
sudo werkbank-ctl ./scripts/backup.sh                       # Backup sofort
sudo werkbank-ctl quadlet-ctl exec openbao bao status    # OpenBao-Zustand
systemctl list-timers werkbank-backup.timer werkbank-security-report.timer
sudo systemctl start werkbank-security-report.service       # Härtungsbericht sofort neu
```

In den folgenden Abschnitten steht `./scripts/…` kurz für `sudo werkbank-ctl ./scripts/…`. Die Container sind systemd-Benutzerdienste des Kontos `werkbank` (`werkbank-<dienst>.service`), einen Docker-Dienst gibt es auf dem Server nicht. `quadlet-ctl up <dienst>` startet gestoppte Dienste und solche mit geänderter Einstellung oder neuem Image; `quadlet-ctl up --force <dienst>` startet in jedem Fall neu. Befehle aus älteren Anleitungen (`docker compose ps|logs|up|restart|stop|start|down|exec`) übersetzt `werkbank-ctl` weiterhin.

## Routinetätigkeiten

### Automatische Läufe

Diese Läufe brauchen keinen Eingriff. Schlägt einer fehl, erscheint ein Hinweis in der Glocke oder unter *Einstellungen → Härtung*.

| Intervall | Tätigkeit |
|---|---|
| stündlich | Härtungsbericht, Hinweise für die Glocke (Zertifikate, Lager, Härtung, Prüfdatum der Doku), fällige **wiederkehrende Aufgaben** anlegen (*Aufgaben → Wiederkehrend*), Löschung alter Benachrichtigungen |
| täglich | Backup 02:15, Aufbewahrungslauf, Prüfung der Protokoll-Hashkette mit signiertem Checkpoint (Alarm in der Glocke bei Abweichung), Sicherheitsupdates, AIDE-Prüfung (zusätzlich nach jedem Paketupdate; Änderungen aus signierten Paketen gleicht `aide-abgleich` per `rpm -V` selbst ab, alles andere bleibt Warnung in der Härtung) |
| täglich | Löschung von SSH-/RDP-Sitzungen und -Aufzeichnungen nach Frist (Standard 180 Tage, *Sicherheit → SSH-Sitzungen → Aufbewahrung*) und oberhalb der Speichergrenze (Standard 20 GB, älteste zuerst; läuft stündlich), des Transponder-Verlaufs nach `TRANSPONDER_HISTORY_DAYS` (Standard 1095 Tage), Ende abgelaufener Wartungsfenster |
| täglich | Löschung von Einträgen unter *Anwesenheit & Vertretung* 400 Tage nach ihrem Ende |
| täglich | Löschung abgeschlossener oder abgebrochener Offboardings 400 Tage nach dem Abschluss |

### Aufgaben des Betriebs

| Intervall | Tätigkeit |
|---|---|
| täglich | Startseite und Glocke ansehen; Abweichungen unter *Einstellungen → Härtung* bearbeiten (*nicht umgesetzte* Maßnahmen sind akzeptiert und keine Störung) |
| täglich | *Sicherheit → Anmeldungen*: Hinweise der Glocke zu Häufungen, sudo-Fehlern und Anmeldungen außerhalb der Arbeitszeit klären (bekannte Ursache? sonst Störung nach Runbook) |
| wöchentlich | Backup-Log und Uptime der Werkbank selbst prüfen |
| wöchentlich | *Sicherheit → Server-Härtung*: Server mit Abweichungen oder veraltetem Bericht klären |
| wöchentlich | *Sicherheit → Patch-Stand*: Server mit *meldet nicht* (älter als `PATCH_STALE_HOURS`) oder offenen Sicherheitsupdates älter als `PATCH_SECURITY_DAYS` klären |
| wöchentlich | *Lager → Transponder → Handlungsbedarf*: überfällige Rückgaben nachhalten, verlorene Transponder im Schließsystem sperren und *Gesperrt bestätigen* |
| wöchentlich | *Werkzeuge → Offboarding*: laufende Austritte mit erreichtem letzten Tag abschließen (Glocke erinnert wöchentlich) |
| wöchentlich | *Anwesenheit*: Rufbereitschaft der nächsten Wochen besetzt? Vertretungen für geplante Abwesenheiten eingetragen? |
| monatlich | Container-Updates prüfen (Kapitel Wartung), `npm audit` in der CI ansehen |
| monatlich | *Dokumentation → Überprüfung in 30 Tagen*: fällige Seiten prüfen und *Überprüfung bestätigen*; Seiten ohne Verantwortliche nachtragen |
| monatlich | *Werkzeuge → Dokumentation*: Seiten mit überschrittenem Prüfdatum überarbeiten oder neu freigeben. *Uptime → Wartungsfenster*: Fenster für Patch-Tage vorab eintragen |
| monatlich | *Lager → Personen → Rücknahme klären*: Personen mit gesperrtem oder gelöschtem Konto, die noch Geräte haben; *ohne Konto*: Altbestand mit dem passenden Konto verknüpfen |
| vierteljährlich | Probe-Wiederherstellung auf Testsystem; Protokoll exportieren und mit `scripts/verify-audit.mjs --key` außerhalb des Servers prüfen (Revision) |
| vierteljährlich | *Sicherheit → Zugriffsprüfung*: Überprüfung anlegen, je Person entscheiden, abschließen, PDF unterschreiben lassen und ablegen; Entzüge umsetzen (Glocke erinnert) |
| halbjährlich | Rezertifizierung der Gruppen `/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter` und `/Werkbank-Extern` (*Einstellungen → Nutzer*) sowie der Seiten- und Werkzeug-Freigaben (*Einstellungen → Rollen*); Liste *nicht umgesetzt* der Härtung mit dem ISB durchgehen, Liste der öffentlichen Dienste (*Einstellungen → Statusseite*) |
| jährlich | Kontrolle der Schlüsselteile (Umschläge unversehrt), Konzepte überprüfen, OpenBao-Audit-Log archivieren |
| jährlich | *Aufgaben → Wiederkehrend*: Regeln noch nötig, Zuständige aktuell? Viele *übersprungen* deuten auf zu knappen Rhythmus oder liegengebliebene Aufgaben |
| jährlich | abgeschlossene Onboardings älter als ein Jahr löschen; Besprechungen nach Aktenplan durchsehen (alte Entwürfe abschließen oder löschen) |
| jährlich | Transponder-Liste als CSV an die Abteilungsleitungen zur Prüfung der Zutrittsberechtigungen; Abteilungs-Links auf tote oder veraltete Adressen durchsehen |
| bei Eintritt | Konto anlegen und direkt das **Onboarding intern** der Rolle starten; Pate/Patin eintragen |
| bei Austritt / Auftragsende | **Offboarding** starten (*Werkzeuge → Offboarding*, Nachfolge eintragen), Aufgaben und Doku übertragen, Konto am letzten Tag sperren; danach Zugang entziehen bzw. Konto löschen (wirkt auch im Service-Portal), Geräte und Transponder zurücknehmen (*Lager → Personen* → Person → *Zurücknehmen …*, eine Unterschrift für alles) |

## Monitoring und Logging

* Die Werkbank überwacht sich selbst: Monitor „Werkbank“ auf `https://WERKBANK_HOSTNAME/healthz` und Monitor „Werkbank-Zertifikat“ (Art *Zertifikat*, Port 443).
* Zusätzlich empfiehlt sich eine Überwachung von außen (z. B. durch das Monitoring des Portals), damit ein Ausfall des Werkbank-Servers auffällt.
* `sudo werkbank-ctl status` zeigt `openbao` als `unhealthy`, solange OpenBao versiegelt ist.
* Logs: `journalctl` für den Host, `sudo werkbank-ctl logs <dienst>` für die Container (Journal des Kontos `werkbank`), `werkbank-backup` im Journal für das Backup.

## Zentrale Protokollierung

Der gehärtete Log-Server wird mit `logserver-install.sh` (Repo `logserver`) eingerichtet (Anleitung, Betrieb und Restrisiken: README im Repo `logserver`). Jeder Server wird mit `werkbank-log-client.sh` angebunden (Zertifikatsantrag → `logserver-ctl client-signieren NAME IP` auf dem Log-Server → Block zurück einfügen; SSH-Schnellbefehl *Log-Weiterleitung: Antrag erzeugen*). Bei der Werkbank zusätzlich `LOG_SERVER=<log-server>` in `/root/werkbank-install.conf`. rsyslog puffert bei Ausfall bis zu 1 GB und sendet nach.

* **Täglich/laufend (automatisch):** Timer `logserver-wartung` versiegelt die Vortage, löscht nach `LOG_RETENTION_DAYS` (Standard 180 Tage) und warnt bei voller Platte (ab 80 %) und bei Servern, die seit 24 h nichts gesendet haben.
* **Wöchentlich (automatisch):** Vollprüfung der Siegelkette (`logserver-pruefung`). *Sicherheit* zeigt das Ergebnis.
* **Monatlich:** `sudo logserver-ctl clients` – alle Server angebunden? Zertifikate laufen in 2 Jahren ab (Warnung 30 Tage vorher).
* **Abweichung in der Siegelkette:** Sicherheitsvorfall – Log-Server nicht neu starten, Befund sichern, ISB informieren (README, Abschnitt Betrieb).

## OpenBao entsperren

Nach **jedem** Neustart von Server oder OpenBao-Container ist OpenBao versiegelt. Die Werkbank läuft weiter, nur Vault und CSV-Export sind gesperrt.

**Über die Oberfläche (Normalfall):** Drei Schlüsselverwahrende mit Rolle Admin melden sich an (mit zweitem Faktor), öffnen **Vault** und geben dort je ihren Teil ein. Fortschritt und Namen sind für alle sichtbar; ein Konto kann je Vorgang nur einen Teil geben (`VAULT_UNSEAL_DISTINCT=1`). Danach Umschläge neu versiegeln und im Betriebsbuch vermerken. Das Protokoll enthält `vault.unseal.share` je Teil und `vault.unseal` beim Abschluss.

**Auf dem Server (immer möglich, z. B. wenn Keycloak nicht läuft oder `VAULT_WEB_UNSEAL=0`):**

1. Linux-Admin meldet sich per SSH an und informiert drei Schlüsselverwahrende.
2. Jede Person öffnet ihren Umschlag und gibt ihren Teil verdeckt ein:
   ```bash
   sudo werkbank-ctl ./scripts/openbao-unseal.sh
   ```
   Die Eingabe kann nacheinander am selben Terminal oder in getrennten Sitzungen erfolgen.
3. Nach dem dritten Teil meldet das Skript „OpenBao ist entsperrt“.
4. Umschläge neu versiegeln und Entsperrung im Betriebsbuch vermerken (Datum, Personen, Anlass).

`./scripts/openbao-unseal.sh --reset` verwirft eine angefangene Entsperrung (z. B. nach einer Falscheingabe). Oberfläche und Skript arbeiten auf demselben Vorgang: Teile aus beiden Wegen zählen zusammen.

Verwahrt in einer kleinen Umgebung eine Person mehrere Teile, kann `VAULT_UNSEAL_DISTINCT=0` gesetzt werden. Das hebt das Vier-Augen-Prinzip auf und erscheint in der Härtungsübersicht als Warnung.

## OpenBao versiegeln

**Wann:** Verdacht auf kompromittiertes Admin-Konto oder Server, Verlust eines Schlüsselteils mit Verdacht auf Missbrauch, vor Arbeiten an OpenBao oder auf Anweisung der IT-Sicherheit.

**Über die Oberfläche:** Admin öffnet **Vault → Versiegeln**, trägt den Grund ein und bestätigt mit dem eigenen Vault-Code. Protokoll `vault.seal` (Grund, Zahl laufender SSH-/RDP-Sitzungen), Glocke an alle Admins. Danach wie unter *OpenBao entsperren* drei Verwahrende zusammenrufen, sobald die Ursache geklärt ist. Im Betriebsbuch: wer, wann, Grund, wann wieder entsperrt.

**Voraussetzung (einmalig):** Die AppRole der Werkbank braucht die Policy `werkbank-seal`. Weil das Root-Token widerrufen ist, geht das nur mit drei Verwahrenden. Normalfall: im Dialog **Vault → Versiegeln** geben drei Admins ihre Teile ein (*Einrichten beginnen*), sofort wirksam. Auf dem Server:

```bash
sudo werkbank-ctl ./scripts/openbao-seal-recht.sh            # einrichten (3 Teile, Root-Token wird sofort widerrufen)
sudo werkbank-ctl quadlet-ctl restart backend             # sofort wirksam (sonst nach spätestens 1 h)
sudo werkbank-ctl ./scripts/openbao-seal-recht.sh --pruefen  # Stand anzeigen (ohne Teile)
sudo werkbank-ctl ./scripts/openbao-seal-recht.sh --entfernen # Recht wieder entziehen (3 Teile)
```

`install.sh --update` zeigt am Ende, ob das Recht eingerichtet ist. **Auf dem Server** (ohne Oberfläche) bleibt `bao operator seal` mit einem Quorum-Token möglich.

# Betrieb der einzelnen Bereiche

Hinweise zum Betrieb einzelner Bereiche, in der Reihenfolge der Navigation der Werkbank.

## Aufgaben

Der stündliche Hinweis-Job meldet fällige (morgen, heute) und überfällige Aufgaben in der Glocke; überfällige höchstens einmal pro Woche. Kommentare und Verlauf wachsen nur mit der Nutzung und werden mit der Aufgabe gelöscht. Erledigte Aufgaben einmal im Quartal durchsehen und nicht mehr benötigte löschen.

## Uptime: Wartungsfenster

Während eines aktiven Fensters laufen die Prüfungen der betroffenen Monitore weiter, lösen aber keine Benachrichtigung aus und zählen nicht in die Verfügbarkeit; der Status heißt *Wartung*. Fenster mit *öffentlich* erscheinen vorab auf der Statusseite. Fenster rechtzeitig eintragen (Patch-Tage, Neustarts nach `harden.sh`) und nach Ende kontrollieren, ob alle Monitore wieder grün sind.

## Remote Access: Web-SSH

Web-SSH ist nur aktiv, wenn `secrets/werkbank_sshgw_token` gefüllt ist. Das Gateway trennt Sitzungen nach `SSH_IDLE_MINUTES` Leerlauf und spätestens nach `SSH_MAX_HOURS`; höchstens `SSH_MAX_SESSIONS` gleichzeitig. Host-Schlüssel werden beim ersten Verbinden bestätigt (TOFU) und danach fest geprüft. Nach einer geplanten Neuinstallation eines Servers den gespeicherten Host-Schlüssel im Verbinden-Dialog unter *Remote Access → SSH* zurücksetzen (*Zurücksetzen (nach Neuinstallation)*) – bei einem **unerwarteten** Wechsel nicht zurücksetzen, sondern wie einen Sicherheitsvorfall behandeln. Aufzeichnungen sind verschlüsselt (Transit) und nur für Admins abspielbar; jeder Abruf wird protokolliert. Bei Störung des Gateways: `sudo werkbank-ctl logs sshgw`, `sudo werkbank-ctl restart sshgw`.

## Remote Access: Web-RDP

Web-RDP ist nur aktiv, wenn `secrets/werkbank_rdpgw_token` gefüllt ist (legt `init-secrets.sh` an; leere Datei = aus). Leerlauf-Abbruch nach `RDP_IDLE_MINUTES`, spätestens nach `RDP_MAX_HOURS`, höchstens `RDP_MAX_SESSIONS` gleichzeitig, je Person 3. RDP-Zertifikate werden je Server gepinnt. Windows erneuert sein selbst signiertes RDP-Zertifikat regelmäßig – dann fragt die Werkbank erneut und meldet die Bestätigung allen Admins. Dauerhaft ruhiger wird es mit RDP-Zertifikaten aus der internen PKI (GPO *Vorlage für Serverauthentifizierungszertifikat*), die übernimmt die Werkbank automatisch. Gepinntes Zertifikat zurücksetzen: Verbinden-Dialog → *Zurücksetzen*.

Updates von `guacd`: neue Version nur mit einem Werkbank-Release (feste Version in `docker-compose.yml`, `GUACD_IMAGE` zum Übersteuern). Bei Störung: `sudo werkbank-ctl logs guacd rdpgw`, `sudo werkbank-ctl quadlet-ctl up --force guacd rdpgw`. Speicher: Aufzeichnungen liegen in der Datenbank (`rdp_recordings`), Größe je Sitzung in der Sitzungsliste; das Backup wächst entsprechend.

## Vault: Bereitstellungen

Bereitstellungen: abgelaufene verschlüsselte Dateien löscht das Backend stündlich; die Liste je Zertifikat zeigt den Stand. Im Verdachtsfall (Link an falsche Person) die Bereitstellung **zurückziehen** und das Protokoll auf `share.open` prüfen.

## Sicherheit: Patch-Stand und Agent

Der Agent (`werkbank-patch-agent.sh` für dnf/apt/zypper, `werkbank-patch-agent.ps1` für Windows) **liest nur** den Update-Stand und meldet ihn stündlich; er installiert nichts. Token je Server unter *Sicherheit → Patch-Stand* (Server öffnen → *Agent einrichten* bzw. *Token erneuern*); das Token liegt beim Agent nur für root bzw. SYSTEM/Administratoren lesbar. Bei Austausch eines Servers das alte Token **widerrufen**. Läuft ein Agent nicht mehr: unter Linux `systemctl status werkbank-patch-agent.timer`, unter Windows die Aufgabe *Werkbank Patch-Agent* in der Aufgabenplanung prüfen; manueller Test mit `--dry-run` bzw. `-DryRun`.

Ab Agent 1.1 meldet der Linux-Agent zusätzlich Härtungsbericht und Anmeldeereignisse (*Sicherheit*). Fehlen auf einem Server die Anmeldungen: `sudo werkbank-patch-agent --dry-run | tail` zeigt, ob das Journal lesbar ist; der Merker liegt in `/var/lib/werkbank-agent/journal.cursor` (löschen = beim nächsten Lauf die letzten 24 Stunden erneut, doppelte werden verworfen).

## Sicherheit: Härtung, Anwendungskontrolle, Honeypot und Geheimnisse

**Heap-Härtung (hardened_malloc):** Nach Updates prüfen, ob *Sicherheit → Server-Härtung* in der Spalte *Heap-Härtung* „aktiv“ zeigt. „teilweise“ heißt meist, dass ein Dienst nach dem Einrichten noch nicht neu gestartet wurde (`sudo systemctl restart <dienst>`) oder ein Container-Image noch das alte ist (Update der Anwendung). Bricht ein Dienst mit `hardened_malloc`-Meldung im Journal ab, ist das ein erkannter Speicherfehler: als Sicherheitsvorfall behandeln (Version des Dienstes, Journal sichern), nicht einfach abschalten. Ausnahme nur begründet: `HARDENED_MALLOC_OHNE="<dienst>" sudo ./hardened-malloc.sh`. Neue Version der Quelle kommt mit dem Repository; `install.sh --update` baut dann neu.

**Anwendungskontrolle (fapolicyd):** Startet im Beobachtungsmodus. Wöchentlich bis zum Scharfschalten *Sicherheit → Server-Härtung* ansehen (Zeile *Anwendungskontrolle*, WARN mit den häufigsten Dateien) oder den Schnellbefehl *Anwendungskontrolle: Bericht* auf allen Servern ausführen. Leer über 7 Tage → `sudo anwendungskontrolle erzwingen` (Schnellbefehl *Anwendungskontrolle scharf schalten*). Nach dem Scharfschalten: Startet ein eigenes Werkzeug nicht („Operation not permitted“), zuerst `sudo anwendungskontrolle bericht 1`, dann bewusst vertrauen (`sudo anwendungskontrolle vertrauen /pfad`) – nicht einfach abschalten. Im Notfall `sudo anwendungskontrolle beobachten`.

**Honeypot:** Jeder Treffer ist ein möglicher Sicherheitsvorfall (Playbook *Honeypot-Alarm* im Infosicherheitskonzept). Honeypot-Datei unter `/root` nicht öffnen, nicht löschen, nicht in Sicherungsausnahmen aufnehmen. Liest ein Backup, Virenscanner oder Schwachstellen-Scan sie regelmäßig, dafür eine enge Ausnahme unter *Sicherheit → Honeypot → Einstellungen* anlegen (Programm und Server bzw. Quell-IP). Ob die Datei auf jedem Server aktiv ist, zeigt *Honeypot → Server*; nach Neuinstallationen und Agent-Updates dort nachsehen. Neue Honeypot-Konten/-Einträge unter *Sicherheit → Honeypot*; Honeypot-Einträge im Vault unauffällig benennen (z. B. „Altes Sicherungskonto“) und ohne echtes Kennwort.

**Geheimnisse mit TPM:** `sudo geheimnisse status` zeigt Stand und Zeit der letzten Verschlüsselung. Startet die Anwendung nach einem Neustart nicht und `systemctl status geheimnisse@werkbank` meldet einen Entschlüsselungsfehler (TPM getauscht, VM ohne vTPM wiederhergestellt): `sudo geheimnisse notfall werkbank /var/lib/geheimnisse/werkbank/notfall.tar.age <age-Schlüssel>` – dafür den offline verwahrten age-Schlüssel holen (wie bei der Wiederherstellung einer Sicherung).

Nach dem ersten Lauf von `harden.sh` mit den Bootparametern zeigt die Härtung *Neustart nötig*, bis der Server neu gestartet ist (Wartungsfenster). Neue Abweichungen bei *Container*, *TLS*, *offene Ports* oder *Backup* (älter als 26 h oder fehlgeschlagen) sind wie Störungen zu behandeln. Die Keycloak-Prüfungen brauchen das Recht `view-realm` des Clients `werkbank-admin-api`; ohne es erscheinen sie als *nicht prüfbar*. Änderungen am Realm sprechen Admins mit dem Betrieb des Service-Portals ab (gemeinsamer Realm).

## Werkzeuge: Dokumentation

Die Doku-Seiten liegen versioniert in der Datenbank (jede Speicherung erzeugt eine Version), damit im normalen Backup. Dateien und Bilder lassen sich nicht hochladen; Zeichnungen vom Whiteboard liegen in der Seite selbst. Eine Seite darf dadurch bis 10 MB groß werden (eigener Proxy-Pfad mit `client_max_body_size 11m`). Für Notfälle die wichtigsten Seiten (Notfallhandbuch, Wiederanlauf) zusätzlich **ausgedruckt oder als PDF außerhalb der Werkbank** aufbewahren – bei einem Totalausfall ist die Werkbank selbst nicht erreichbar.

## Werkzeuge: Whiteboard

Zusammenarbeit läuft über normale HTTPS-Anfragen (Long-Polling, je offene Tafel eine wartende Anfrage bis 25 s); Proxy und Firewall brauchen keine Änderung. Anwesenheit liegt nur im Speicher des Backends und ist nach einem Neustart weg – Inhalte nicht. Entfernte Elemente löscht der tägliche Aufbewahrungslauf nach einem Tag. Grenzen: 5000 Elemente je Tafel. Einmal im Jahr nicht mehr benötigte Tafeln löschen.

# Datensicherung und Wiederherstellung

## Backup

`scripts/backup.sh` läuft täglich über `werkbank-backup.timer` und legt unter `/srv/backup/werkbank/<Zeitstempel>/` ab:

| Datei | Inhalt |
|---|---|
| `werkbank.dump.age` | Datenbank (pg_dump, Custom-Format) |
| `openbao.snap.age` | Raft-Snapshot von OpenBao (zusätzlich mit dem OpenBao-Barrier verschlüsselt) |
| `openbao-approle.tar.age` | AppRole-Zugangsdaten der Werkbank |
| `werkbank_vault_keys.age` | lokale Vault-Schlüsseldatei |
| `werkbank_audit_key.age` | Schlüssel der Protokoll-Checkpoints |
| `config.tar.gz.age` | `docker-compose.yml`, `.env`, OpenBao- und Proxy-Konfiguration, OpenBao-CA |
| `SHA256SUMS` | Prüfsummen |

Alles ist mit age an den öffentlichen Schlüssel `BACKUP_AGE_RECIPIENT` verschlüsselt. Der private Schlüssel liegt **offline** (Kryptokonzept). Das Backup-Verzeichnis muss zusätzlich auf ein anderes System übertragen werden (z. B. durch die zentrale Datensicherung), sonst schützt es nicht vor Verlust des Servers.

## Alternative: Sicherung über die VM (BACKUP_MODE=vm)

Wird die ganze VM täglich durch die zentrale Datensicherung (Hypervisor/Backup-Software) gesichert, kann das App-Backup entfallen. Dann in `/srv/werkbank/app/.env`:

```bash
BACKUP_MODE=vm
BACKUP_MODE_REASON="Ganze VM wird täglich durch die zentrale Datensicherung gesichert"
```

und den Timer abschalten: `sudo systemctl disable --now werkbank-backup.timer`. `backup.sh` beendet sich in diesem Modus ohne Fehler; *Einstellungen → Härtung* zeigt *Letzte Datensicherung* als **bewusst nicht umgesetzt** mit der Begründung.

Bedingungen und Grenzen:

* Die VM-Sicherung muss alle Platten der VM umfassen (Datenbank, OpenBao und Schlüssel liegen in den Podman-Volumes unter `/home/werkbank/.local/share/containers`).
* Eine VM-Sicherung im laufenden Betrieb ist **absturzkonsistent**: PostgreSQL und OpenBao (Raft) starten danach wie nach einem Stromausfall und stellen sich selbst wieder her. Sicherer ist ein Snapshot mit Gastagent (Quiescing, z. B. VMware Tools); ein Probe-Restore in ein isoliertes Netz gehört in die Abnahme (Anhang A, Punkt 8).
* Einzelne Daten (z. B. ein versehentlich gelöschter Vault-Eintrag) lassen sich nur durch Zurückspielen der ganzen VM bzw. durch einen Restore in eine Kopie zurückholen. Wer das braucht, lässt zusätzlich `BACKUP_MODE=app` mit age-Schlüssel laufen.
* Nach dem Zurückspielen ist OpenBao versiegelt: **drei Schlüsselteile** sind weiterhin nötig.

::: warning
Ohne **drei OpenBao-Schlüsselteile** ist der OpenBao-Snapshot wertlos und alle Vault-Einträge, die über OpenBao verschlüsselt sind, sind verloren. Backup und Schlüsselteile gehören zusammen zur Wiederherstellung.
:::

## Restore

```bash
# 1. Backup-Verzeichnis und privaten age-Schlüssel bereitstellen (z. B. USB-Stick aus dem Tresorschrank)
# 2. Wiederherstellen
./scripts/restore.sh /srv/backup/werkbank/20261213T021500Z /media/usb/werkbank-backup.key
# 3. Falls OpenBao neu war: mit drei ALTEN Schlüsselteilen entsperren
./scripts/openbao-unseal.sh
```

Das Skript prüft die Prüfsummen, spielt die Datenbank zurück und legt die lokale Schlüsseldatei zurück. Den OpenBao-Snapshot spielt es **nur** ein, wenn OpenBao leer ist (neuer Server, gelöschtes Volume). Ist OpenBao intakt, bleibt es unverändert.

## OpenBao wiederherstellen

| Lage | Vorgehen |
|---|---|
| Nur Datenbank beschädigt | `restore.sh`, OpenBao bleibt, Einträge sind sofort lesbar |
| OpenBao-Volume beschädigt | `sudo werkbank-ctl quadlet-ctl stop openbao`, Volume `werkbank_bao_data` löschen (den Podman-Namen nennt `sudo werkbank-ctl quadlet-ctl volume werkbank_bao_data`, gelöscht wird als Konto `werkbank` mit `podman volume rm`), `sudo werkbank-ctl quadlet-ctl up openbao`, `restore.sh` |
| Server verloren | Neuaufbau nach Installationsanleitung, Schritte 1 bis 5 (ohne Schritt 6 *OpenBao einrichten*), dann `restore.sh`, dann entsperren mit alten Teilen |
| Rücksprung bei intaktem OpenBao (z. B. Schlüssel versehentlich gelöscht) | nicht möglich: Der Transit-Schlüssel ist gegen Löschen gesperrt. Andernfalls Volume löschen wie oben |

## Wiederanlauf nach Totalausfall

1. Neuen Server nach Installationsanleitung bis Schritt 5 aufsetzen (Schritt 6 *OpenBao einrichten* entfällt, die Schlüssel kommen aus der Sicherung).
2. `config.tar.gz.age` entschlüsseln und `.env` sowie Konfiguration übernehmen.
3. `restore.sh` ausführen.
4. Drei Verwahrende entsperren OpenBao.
5. Abnahme nach Installationsanleitung, Schritt 9 (*Abnahme*); danach Schritt 7 (*Backup einrichten*) prüfen.
6. Prüfen, ob ein Rekey nötig ist (falls Schlüsselteile während des Vorfalls offengelegt wurden).

# Wartung und Updates

## Update-Arten

| Art | Vorgehen | Ausfall |
|---|---|---|
| Sicherheitsupdates des Betriebssystems (AlmaLinux) | automatisch (dnf-automatic), Neustart nach Ankündigung | Neustart: Vault danach entsperren |
| Werkbank-Version | `git pull`, Build, Start (siehe unten) | ca. 1 Minute |
| PostgreSQL-Minor (17.x) | Image neu bauen (`sudo werkbank-ctl quadlet-ctl build --pull db`), `sudo werkbank-ctl quadlet-ctl up db` | ca. 30 Sekunden |
| OpenBao-Version | Versionshinweise lesen, Backup, `OPENBAO_IMAGE` in `.env` anpassen, `sudo werkbank-ctl quadlet-ctl pull`, `sudo werkbank-ctl quadlet-ctl up openbao`, **entsperren** | bis zur Entsperrung |
| PostgreSQL-Major | eigenes Verfahren mit Dump/Restore, Testsystem | geplant |

## Standard-Deployment

Im geklonten Repository (z. B. `~/admin-werkbank` des Admin-Kontos):

```bash
sudo werkbank-ctl ./scripts/backup.sh
cd ~/admin-werkbank && git pull --ff-only
sudo ./install.sh --update
```

Ohne GitHub-Zugang: Paket aus `scripts/make-release.sh` kopieren, `sha256sum -c`, entpacken und darin `sudo ./install.sh --update` ausführen.

`install.sh --update` nutzt die gespeicherten Angaben, überspringt die Härtung, kopiert die neuen Dateien nach `/srv/werkbank/app`, ergänzt neue Einstellungen aus `.env.example` in `.env` (vorhandene Werte bleiben), erzeugt fehlende Secrets, baut die Images und wartet, bis alle Dienste `healthy` sind. `.env`, `secrets/` und das Zertifikat bleiben unverändert; Datenbank-Migrationen laufen beim Start automatisch. Danach kurz prüfen: Anmeldung, Uptime-Seite, Vault-Status. Versionshinweise (CHANGELOG) beachten, z. B. ob `install/keycloak-setup.sh` erneut laufen muss.

**Zurück auf die vorige Version:** Ändert ein Update das Datenbankschema (zuletzt Migration 070, mehrere Zuständige je Aufgabe), passt der alte Programmstand nicht mehr zur Datenbank. Ein Zurück gelingt dann nur mit der Sicherung von vor dem Update; deshalb steht `backup.sh` an erster Stelle.

## Change-Management

Änderungen am Code laufen über das Repository mit CI (Typprüfung, Tests, Build, Migrationstest, Skriptprüfung). Sicherheitsrelevante Änderungen (Authentisierung, Kryptografie, Härtung) werden vor dem Einspielen mit der/dem ISB abgestimmt. Jede Produktivsetzung wird im Betriebsbuch vermerkt.

## Zertifikate und Secrets

Das TLS-Zertifikat der Werkbank wird im Regelfall unter *Einstellungen → Zertifikat* als `.p12`/`.pfx` getauscht (Prüfung vor dem Aktivieren, Übernahme durch den Proxy ohne Unterbrechung, Protokolleintrag `admin.tls.install`). Übernimmt der Proxy es nicht: `sudo werkbank-ctl logs proxy | grep tls:` – bei Fehlern bleibt das bisherige Zertifikat aktiv. Rückfall: *Server-Zertifikat wiederherstellen* oder Volume leeren (`sudo werkbank-ctl quadlet-ctl exec backend sh -c 'rm -f /tls/meta.json /tls/tls.*'`, danach `sudo werkbank-ctl restart proxy`). Das Volume `werkbank_tls` gehört ins Backup.

| Objekt | Gültigkeit | Erneuerung |
|---|---|---|
| TLS-Zertifikat der Werkbank | nach PKI | unter *Einstellungen → Zertifikat* (siehe oben); ohne Oberfläche: neues Zertifikat nach `proxy/certs/`, `sudo werkbank-ctl restart proxy` |
| OpenBao-TLS und -CA | 825 Tage / 10 Jahre | `secrets/openbao/ca.*` und `tls.*` löschen, `init-secrets.sh` (erzeugt CA und Zertifikat neu), `sudo werkbank-ctl quadlet-ctl up --force openbao backend`, entsperren |
| AppRole-`secret_id` | unbegrenzt | bei Verdacht: mit Quorum-Token neu erzeugen (Kryptokonzept) |
| Gateway-Token `werkbank_sshgw_token` | unbegrenzt | jährlich oder bei Verdacht: Datei mit `openssl rand -hex 32` neu füllen, `sudo werkbank-ctl restart backend sshgw` |
| Gateway-Token `werkbank_rdpgw_token` | unbegrenzt | jährlich oder bei Verdacht: Datei mit `openssl rand -hex 32` neu füllen, `sudo werkbank-ctl restart backend rdpgw` |
| Agent-Token je Server | bis Widerruf | bei Verdacht oder Serveraustausch: unter *Patch-Stand* widerrufen und neu ausstellen |
| Datenbankkennwörter | – | bei Verdacht: `ALTER ROLE … PASSWORD`, Datei in `secrets/` anpassen, Neustart |

### Secret der Nutzerverwaltung erneuern

Das Secret von `werkbank-admin-api` jährlich oder bei Verdacht erneuern: in Keycloak unter *Clients → werkbank-admin-api → Credentials* neu erzeugen, danach `sudo /srv/werkbank/app/install/keycloak-setup.sh` (Nutzerverwaltung mit *J* bestätigen; schreibt die Datei neu) und `sudo werkbank-ctl restart backend`. Bis zum Neustart zeigt *Einstellungen → Nutzer* einen Fehler; die übrige Werkbank ist nicht betroffen.

## Bastion-Cluster (zwei Knoten)

Läuft die Werkbank als Bastion-Cluster (Installationsanleitung, *Bastion-Cluster*; `ha/README.md`), gilt zusätzlich:

| Aufgabe | Vorgehen |
|---|---|
| Zustand prüfen | `sudo werkbank-ha status` – Mehrheit (etcd), Leader/Kopie, Werkbank, OpenBao, Lage der gemeinsamen Adresse |
| Updates / Neustart eines Knotens | `sudo werkbank-ha wartung-start`, Update/Neustart, `sudo werkbank-ha entsperren`, `sudo werkbank-ha wartung-ende` – der Partner bedient solange |
| Neue Werkbank-Version | zuerst auf der Kopie `--update`, dann `sudo werkbank-ha umschalten`, dann auf dem anderen Knoten `--update` |
| Nach jedem Neustart | OpenBao auf diesem Knoten entsperren (3 von 5 Teilen) – sonst kann er den Vault nicht übernehmen |
| Ausfall des Zeugen | kein Eingriff nötig (2 von 3 Stimmen); Zeugen zeitnah wiederherstellen, sonst steht die Werkbank beim nächsten Knotenausfall |

Wiederanlaufzeit bei Ausfall des aktiven Knotens: etwa 30–60 Sekunden (Patroni-TTL 30 s, Start der Container, VRRP). Datenverlust: keiner, solange die Kopie synchron war (`synchronous_mode`); war der Partner schon vorher weg, schreibt der Leader allein weiter.

# Störungs- und Eskalationsmanagement

## Prioritäten

| Priorität | Beispiel | Reaktion |
|---|---|---|
| 1 | Verdacht auf Kompromittierung | sofort, ISB einbeziehen (Informationssicherheitskonzept) |
| 2 | Werkbank komplett nicht erreichbar | innerhalb von 4 Stunden zu Dienstzeiten |
| 3 | Vault versiegelt | am selben Arbeitstag entsperren |
| 4 | einzelne Funktion gestört | nächster Arbeitstag |

## Runbooks (typische Störungen)

| Symptom | Ursache | Abhilfe |
|---|---|---|
| „Anmeldung nicht möglich“ für alle | Keycloak nicht erreichbar oder CA fehlt | `sudo werkbank-ctl logs backend` (JWKS-Fehler), `CA_BUNDLE` prüfen, Keycloak des Portals prüfen |
| Hinweis „Anmeldung gerade nicht erreichbar“ unten auf der Seite | Keycloak antwortet nicht (Neustart, Netz) | Seite offen lassen: Eingaben sowie SSH- und RDP-Sitzungen bleiben erhalten, die Werkbank versucht es alle 3 bis 30 Sekunden erneut. Abgemeldet wird nur, wenn Keycloak die Sitzung ablehnt. Hält es an: Keycloak des Portals prüfen |
| „Änderungen sind noch nicht gespeichert“ im Whiteboard | Verbindung oder Backend gestört | Seite offen lassen, gesendet wird automatisch; Backend prüfen (`werkbank-ctl status`) |
| „Zweiter Faktor erforderlich“ trotz Einmalcode | AMR-Mapper fehlt oder Ablauf setzt keinen AMR-Wert | `keycloak-client.mjs` erneut ausführen, Token prüfen (README) |
| Vault „versiegelt“ | Neustart | Abschnitt *OpenBao entsperren* |
| Vault „nicht erreichbar“ | OpenBao-Container gestoppt oder TLS-Fehler | `sudo werkbank-ctl status`, `sudo werkbank-ctl logs openbao` |
| „Anmeldung der Werkbank an OpenBao fehlgeschlagen“ | `role_id`/`secret_id` falsch oder leer | Dateien in `secrets/openbao/` prüfen, Backend neu starten (`sudo werkbank-ctl restart backend`) |
| Alle Ping-Monitore rot | `ping_group_range` nicht gesetzt | `sudo werkbank-ctl quadlet-ctl up --force backend` |
| Monitor rot, Dienst läuft | Firewall vom Werkbank-Server zum Ziel | Meldung in den Details, Freigabe beantragen |
| Transponder verloren gemeldet | Person hat Transponder verloren | **Sofort** im Schließsystem sperren, in der Werkbank *Verlust melden* und *Gesperrt bestätigen*; neuen Transponder ausgeben. Bei Generalschlüsseln ISB informieren (Sicherheitsvorfall) |
| Admin hat Telefon/Authenticator verloren | Vault-TOTP nicht verfügbar | Eine andere Person: Vault → TOTP-Zugänge → Zurücksetzen. Die betroffene Person richtet beim nächsten Öffnen neu ein |
| „Zu viele Fehlversuche“ | 5 falsche Codes | 15 Minuten warten; bei Verdacht Protokoll prüfen (`vault.unlock`, denied) |
| Alle haben ihr Vault-TOTP verloren | keine Person kann zurücksetzen | Datenbank: `DELETE FROM werkbank.vault_totp;` als `postgres` (im Betriebsbuch vermerken, ISB informieren) |
| Admin hat Telefon verloren, kommt nicht in die Werkbank | Keycloak-TOTP fehlt | Eine andere Person: *Einstellungen → Nutzer → Zweiten Faktor zurücksetzen*, danach auch das Vault-TOTP zurücksetzen |
| *Einstellungen → Nutzer*: „nicht eingerichtet“ | Secret-Datei leer oder fehlt | Installationsanleitung, Schritt 5 *Keycloak einrichten* (`sudo /srv/werkbank/app/install/keycloak-setup.sh`, Nutzerverwaltung mit *J* bestätigen), Backend neu starten |
| *Einstellungen → Nutzer*: Fehler 502 | Secret abgelaufen/erneuert oder Keycloak nicht erreichbar | Secret erneuern (siehe oben), Erreichbarkeit von Keycloak aus dem Netz `probe` prüfen |
| Spalte für vCenter oder Menüpunkt *Bastion* fehlt | `BASTION_URL` leer, vCenter-Bastion nicht erreichbar oder Zertifikat nicht vertraut | `.env` prüfen; vom Werkbank-Server `curl https://<bastion>/apps.json` (Zeitüberschreitung: Werkbank-IP am Bastion nicht freigegeben, im Cluster beide Knoten nötig, `install.sh config`; TLS-Fehler: `CA_BUNDLE`). Neuer Versuch nach höchstens einer Minute |
| Häkchen für eine Oberfläche: „Gruppe /Bastion fehlt in Keycloak“ | Keycloak-Einrichtung des Bastions fehlt | am vCenter-Bastion `sudo /opt/vcenter-bastion/install.sh keycloak` |
| *Einstellungen → Rollen*, Abschnitt *Bastion*: Hinweis „Keycloak hat noch nicht alle … übernommen“ | Keycloak nicht erreichbar oder Client-Recht `manage-users` fehlt | Abgleich läuft alle fünf Minuten; Log `infrastructure role sync` prüfen. Entzug eilig: Person in Keycloak aus `/Bastion/<name>` entfernen und Sitzungen beenden, vorher die Freigabe in der Werkbank abschalten (sonst trägt der Abgleich sie wieder ein) |
| Härtung: „kein Bericht“ oder „veraltet“ | Timer nicht eingerichtet, `SECURITY_REPORT_DIR` fehlt oder SELinux-Label falsch | `sudo fedora-hardening/scripts/install-security-report.sh`, `.env` prüfen, `ls -Z /var/lib/werkbank-security` (Typ `container_ro_file_t`) |
| Statusseite liefert 403 | Client nicht in `STATUS_ALLOW_CIDR` | `.env` anpassen, `sudo werkbank-ctl quadlet-ctl up proxy` |
| Backup meldet `partial` | OpenBao versiegelt beim Backup | entsperren, `./scripts/backup.sh` erneut |
| Patch-Agent: HTTP 403 | `AGENT_ALLOW_CIDR` eingeschränkt und Server-IP nicht darin, oder `PATCH_STRICT_IP=1` und die IP weicht von der unter *Server & IPs* hinterlegten ab | `.env` anpassen und `sudo werkbank-ctl quadlet-ctl up proxy`, IP unter *Server & IPs* korrigieren |
| Patch-Agent: HTTP 401 | Token widerrufen, falsch kopiert oder anderer Server | neues Token ausstellen, Agent mit `--install-timer` bzw. `-Install` neu einrichten |
| Server zeigt *meldet nicht* | Timer/Aufgabe gestoppt, Server aus, Proxy nicht erreichbar | Abschnitt *Sicherheit: Patch-Stand und Agent* |
| Web-SSH: „nicht eingerichtet“ | Gateway-Token leer | `init-secrets.sh` (füllt das Token), `sudo werkbank-ctl restart backend sshgw` |
| Web-SSH: „Host-Schlüssel geändert“ | Neuinstallation – oder Angriff | Vor dem Zurücksetzen mit der zuständigen Person klären; ungeklärt: ISB, Priorität 1 |
| Web-SSH: Aufzeichnung lässt sich nicht abspielen | Vault versiegelt | OpenBao entsperren |
| Web-RDP: „nicht eingerichtet“ | Gateway-Token leer | Datei `secrets/werkbank_rdpgw_token` löschen, `init-secrets.sh`, `sudo werkbank-ctl restart backend rdpgw` |
| Web-RDP: Zertifikat „geändert“ | Windows hat das selbst signierte Zertifikat erneuert – oder Angriff | Fingerabdruck auf dem Server prüfen (`Get-ChildItem 'Cert:\LocalMachine\Remote Desktop'`); ungeklärt: nicht bestätigen, ISB |
| Web-RDP: „nicht erreichbar“ / Zeitüberschreitung | Firewall TCP 3389, Server aus | vom Host `nc -vz <ip> 3389`; Netz `rdp` braucht Ausgang |
| Web-RDP: „Anmeldung fehlgeschlagen“ | Kennwort im Vault veraltet, Konto gesperrt oder nicht in *Remotedesktopbenutzer* | AD prüfen; das RDP-Kennwort ist nicht anzeigbar: neues Kennwort im Vault über *Bearbeiten* setzen |
| Dienste starten nach Neustart nicht | Benutzer-systemd von `werkbank` läuft nicht | `loginctl show-user werkbank -p Linger` (muss `yes` sein), `sudo werkbank-ctl status`, `sudo werkbank-ctl logs <dienst>` |

# Anhang

## A. Prüfliste vor Produktivsetzung

| Nr. | Prüfpunkt | Erledigt (Datum, Name) |
|---|---|---|
| 1 | Härtung durchgeführt, `verify.sh` ohne Abweichung | |
| 2 | TLS-Zertifikat der PKI eingespielt | |
| 3 | `ALLOW_CIDR` und Firewall auf Admin-Netz beschränkt | |
| 4 | Keycloak-Clients angelegt, alle Admins mit TOTP | |
| 5 | OpenBao initialisiert, fünf Teile übergeben und quittiert | |
| 6 | Root-Token widerrufen (`openbao-init.sh` Ausgabe) | |
| 7 | Backup eingerichtet, Probelauf erfolgreich, Übertragung auf Fremdsystem | |
| 8 | Probe-Wiederherstellung auf Testsystem | |
| 9 | Abnahmetests (Installationsanleitung, Schritt 9 *Abnahme*) | |
| 10 | Datenschutzkonzept von DSB, ISK von ISB freigegeben | |
| 11 | Personalvertretung beteiligt | |
| 12 | Notfallumschlag mit Kern-Zugangsdaten angelegt | |

## B. Betriebsbuch (Vorlage)

| Datum | Ereignis (Entsperren, Update, Restore, Rekey) | Beteiligte | Bemerkung |
|---|---|---|---|
| | | | |

# Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| 0.1 | Dezember 2026 | Erstfassung zu Werkbank 0.1.0 |
| 0.2 | Dezember 2026 | Bereitstellung, Lager/UHD, Statusseite, Härtungsbericht, Nutzerverwaltung, Kopplung, Benachrichtigungen |
| 0.3 | Dezember 2026 | Aufgaben-Hinweise, TLS-Zertifikat per Oberfläche tauschen, Volume `werkbank_tls` im Backup |
| 0.4 | Dezember 2026 | Nutzer anlegen, tägliche Prüfung der Protokoll-Hashkette, Revision mit `verify-audit.mjs` |
| 0.5 | Dezember 2026 | Whiteboard, Rolle Abteilungsleiter und Werkzeug-Freigaben in der Rezertifizierung, zentrale Protokollierung, nicht umgesetzte Härtungsmaßnahmen |
| 0.6 | Dezember 2026 | Seiten-Freigaben in der Rezertifizierung, Neustart nach Bootparametern, Prüfungen für Container, TLS, Ports, Backup und Keycloak |
| 0.7 | Dezember 2026 | Web-SSH-Gateway, Patch-Agent, Wartungsfenster, Dokumentation, neue Runbooks und Secrets |
| 0.8 | Dezember 2026 | Türtransponder (Routinen, Runbook Verlust, Löschfrist), Abteilungs-Links |
| 0.9 | Dezember 2026 | Ein- und Austritt (Onboarding, Konten löschen), Rolle Extern in der Rezertifizierung; Update: `keycloak-client.mjs` erneut ausführen (Gruppe `/Werkbank-Extern`) |
| 1.0 | Dezember 2026 | Web-RDP: Container `rdpgw` und `guacd`, Netze, Zertifikatswechsel, Runbooks, Gateway-Token |
| 1.1 | Dezember 2026 | Datensicherung über die VM (`BACKUP_MODE=vm`) als Alternative zum App-Backup |
| 1.2 | Dezember 2026 | Seite *Sicherheit*: Härtung aller Server, Anmeldungen (Routinen, Aufbewahrung), quartalsweise Zugriffsprüfung |
| 1.3 | Dezember 2026 | Lager je Person und Ticket: Routine *Rücknahme klären*, Altbestand mit Konten verknüpfen, `PORTAL_URL`, Abruf `/api/integration/stock/issued` |
| 1.4 | Dezember 2026 | Besprechungen (jährliche Durchsicht), Anwesenheit & Vertretung (Löschlauf, wöchentliche Prüfung der Rufbereitschaft) |
| 1.5 | Dezember 2026 | Wiederkehrende Aufgaben (stündlicher Lauf, jährliche Durchsicht), monatliche Doku-Überprüfung |
| 1.6 | Dezember 2026 | Offboarding beim Austritt, wöchentliche Durchsicht, Löschlauf nach 400 Tagen |
| 1.7 | Dezember 2026 | Heap-Härtung (hardened_malloc): Kontrolle nach Updates, Abbruch als Sicherheitsvorfall |
| 1.8 | Dezember 2026 | Betrieb mit AlmaLinux 10 und Podman/Quadlet (werkbank-ctl status/logs/restart, Pfade, Störungen) |
| 1.9 | Dezember 2026 | Anwendungskontrolle (Scharfschalten, Ausnahmen), Honeypot-Alarm, Geheimnisse mit TPM (Notfallkopie) |
| 2.0 | Dezember 2026 | Verhalten bei Keycloak-Störung und nicht gespeicherten Whiteboard-Änderungen; Abschnitt Dokumentation ohne Datei-Uploads |
| 2.1 | Dezember 2026 | vCenter-Bastion: Runbooks zu Anbindung und Gruppen |
| 2.2 | Dezember 2026 | Runbook Infrastruktur je Rolle |
| 2.3 | Dezember 2026 | Kapazität neu hergeleitet: Container-Limits, Platzbedarf der Aufzeichnungen in den Sicherungen, empfohlene Ausstattung aller Server |
| 2.4 | Dezember 2026 | Honeypot: Ausnahmen und Übersicht je Server |
| 2.5 | Dezember 2026 | Überarbeitung: Routinen nach Intervall sortiert und in automatische Läufe und Aufgaben des Betriebs getrennt; Betrieb der einzelnen Bereiche als eigenes Kapitel; Befehle durchgehend mit `werkbank-ctl` statt `docker compose`; Menüpfade (unter anderem *Bastion*) und Verweise auf die Installationsanleitung berichtigt; Hinweis zum Zurück auf die vorige Version |
