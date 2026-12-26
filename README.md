# Admin-Werkbank

Werkzeugkasten für das Admin-Team im gleichen Design wie das IT-Service-Request-Portal: Aufgaben (Kanban, Projekte, Zeitstrahl), Uptime-Überwachung mit öffentlicher Statusseite, Server- und IP-Dokumentation, SSH und Remotedesktop im Browser, ein Vault für Kennwörter, Zertifikate und SSH-Schlüssel, Sicherheitsnachweise über alle Server (Härtung, Patch-Stand, Anmeldungen, Zugriffsprüfung, Honeypot), ein Lager mit Türtranspondern, Dokumentation, Onboarding und Offboarding, Besprechungen, Anwesenheit und ein unveränderliches Protokoll.

Angemeldet wird über den Keycloak des Portals, immer mit zweitem Faktor. Es gibt vier Rollen: **Admin** (alles), **User-Help-Desk**, **Abteilungsleiter** und **Extern**. Was die drei anderen Rollen sehen, legen Admins je Seite (*Aus*, *Lesen*, *Bearbeiten*) und je Werkzeug fest. Vault, Remote Access, Sicherheit, Protokoll und Einstellungen bleiben Admins vorbehalten. Eine Kopplung mit dem Service-Portal (Lager im Ticket, Zertifikate automatisch ausrollen, Fehlzeiten für die Terminbuchung) ist vorbereitet und standardmäßig aus.

**Status:** 0.1.0 (MVP, im Aufbau)

[![CI](https://github.com/rainysanityy/admin-werkbank/actions/workflows/ci.yml/badge.svg)](https://github.com/rainysanityy/admin-werkbank/actions/workflows/ci.yml)

## Ausprobieren ohne Installation

`admin-werkbank-demo.html` herunterladen und per Doppelklick im Browser öffnen. Die Datei enthält die komplette Oberfläche mit Beispieldaten und braucht weder Server noch Internet. Der Knopf *Ansicht* unten rechts wechselt zwischen Beispielkonten (Administration, User-Help-Desk, Abteilungsleitung, Extern); direkt beim Öffnen geht das mit `admin-werkbank-demo.html?uhd`, `?lead` oder `?extern`. Die öffentliche Statusseite steht unter `admin-werkbank-demo.html#/status`. Die zusätzliche TOTP-Sperre des Vaults ist in der Demo ausgeschaltet (zum Ansehen: `admin-werkbank-demo.html?gesperrt`, dann entsperrt jeder 6-stellige Code; versiegelter Vault nach Neustart: `?versiegelt`). Eingaben gehen beim Neuladen verloren.

Die Datei liegt bei jedem CI-Lauf als Artefakt „admin-werkbank-demo“ bereit ([Actions](https://github.com/rainysanityy/admin-werkbank/actions)) oder wird selbst gebaut: `cd frontend && npm ci && npm run build:standalone`.

## Dokumentation

| Dokument | Inhalt |
|---|---|
| [Benutzerhandbuch](docs/pdf/Benutzerhandbuch.pdf) | Bedienung aller Bereiche mit Screenshots, für alle Rollen |
| [Installationsanleitung](docs/pdf/Installationsanleitung.pdf) | Erstinstallation Schritt für Schritt, Abnahme, weitere Funktionen einrichten |
| [Informationssicherheitskonzept](docs/pdf/Infosicherheitskonzept.pdf) | Schutzbedarf, Risikoanalyse, Maßnahmen (BSI 200-2/200-3, NIST) |
| [Datenschutzkonzept](docs/pdf/Datenschutzkonzept.pdf) | DSGVO, Löschfristen, Entwurf für das Verzeichnis der Verarbeitungstätigkeiten |
| [Betriebskonzept](docs/pdf/Betriebskonzept.pdf) | Betrieb, Entsperren, Backup/Restore, Kapazität, Runbooks |
| [Kryptokonzept](docs/pdf/Kryptokonzept.pdf) | Verfahren, OpenBao, Verwahrung der Schlüsselteile (BSI CON.1) |
| [Rollen- und Berechtigungskonzept](docs/pdf/Rollen-und-Berechtigungskonzept.pdf) | Rollen, Berechtigungsmatrix, Vergabe, Zugriffsprüfung (BSI ORP.4) |

Quellen in `docs/src/` (Markdown), Screenshots in `docs/screenshots/`. PDFs neu bauen: `docs/build-docs.sh` (pandoc, Python mit playwright, pypdf, pdfplumber, pillow). Deckblatt, Einstufung, Status, Verantwortliche, Freigabe und Verteiler stehen zentral in [`docs/eigenschaften.conf`](docs/eigenschaften.conf); die Version steht im Kopf der jeweiligen Markdown-Datei. Die Werkbank spielt dieselben Dokumente beim Start in ihre eigene Dokumentation ein (Ordner *Werkbank-Dokumentation*).

Die Bilder entstehen aus der Demo und lassen sich nach Änderungen an der Oberfläche neu aufnehmen, alle oder einzelne:

```bash
cd frontend
npm run build:demo && npx vite preview --outDir dist-demo --port 5176 &
node screenshots/capture.mjs http://localhost:5176 ../docs/screenshots          # alle Bilder
ONLY=55,174 node screenshots/capture.mjs http://localhost:5176 ../docs/screenshots   # nur diese
```

[`frontend/screenshots/capture.mjs`](frontend/screenshots/capture.mjs) braucht Playwright mit Chromium. Alle Bilder zeigen denselben erfundenen Tag (10.12.2026) im hellen Design, damit sich bei einer neuen Aufnahme nur ändert, was sich in der Oberfläche geändert hat.

## Funktionen

| Bereich | Inhalt |
|---|---|
| **Start und Glocke** | Startseite mit dem Wichtigsten, je Rolle eine eigene Vorgabe, von jeder Person anpassbar. Benachrichtigungen in der Glocke, auf Wunsch als Desktop-Hinweis. |
| **Aufgaben** | Kanban-Board mit eigenen Spalten, WIP-Limits und Bahnen, Liste, Projekte auf dem Zeitstrahl, wiederkehrende Aufgaben, mehrere Zuständige je Aufgabe, Anwesenheit des Teams einblendbar, Bezug zu Servern, Monitoren und Tickets. |
| **Uptime** | Ping, TCP-Port, HTTP(S) mit Statuscode und Stichwort, Ablauf von TLS-Zertifikaten. Herzschlag-Leiste, Antwortzeiten, Verfügbarkeit 24 h / 7 T / 30 T, Ereignisse, Fehlerschwelle gegen Flattern. **Wartungsfenster** ohne Alarm und ohne Einfluss auf die Verfügbarkeit. Öffentliche **Statusseite** mit Live-Vorschau. |
| **Server & IPs** | Netze (CIDR, VLAN, Gateway, DNS) mit Belegung und freien Adressen, Hosts mit fester, eindeutiger IP, MAC, Umgebung, Zweck. CSV-Export. **Server-Steckbrief**: alles zu einem Server auf einer Seite. |
| **Remote Access** | **SSH-Terminal** im Browser über einen eigenen Gateway-Container: Schlüssel aus dem Vault, Host-Schlüssel-Prüfung, Algorithmen nach TR-02102-4, Schnellbefehle, ein Befehl auf bis zu 10 Servern gleichzeitig. **Remotedesktop (RDP)** für Windows-Server: Zugangsdaten aus dem Vault, Zertifikat geprüft, Anmeldung auf Netzwerkebene. Jede Sitzung wird verschlüsselt aufgezeichnet. Nur Admins. |
| **Vault** | Kennwörter, TLS- und S/MIME-Zertifikate (PKCS#12 oder PEM), SSH-Schlüssel, Notizen. Verschlüsselt über **OpenBao** (Transit) oder übergangsweise lokal mit AES-256-GCM. Zusätzlich mit eigenem TOTP-Code zu entsperren (10 Minuten). **Vault-Hygiene** erkennt alte und mehrfach verwendete Kennwörter, ohne sie anzuzeigen. **Zertifikats-Ablauf** über Vault, TLS-Prüfungen und RDP. Zertifikate **automatisch ausrollen** (Werkbank, Service-Portal) und per Einmal-Link mit PIN an Personen ohne Konto **bereitstellen**. Nur Admins. |
| **Bastion** | Verwaltungsoberflächen des Management-Netzes (vCenter, ISP, Proxy …) hinter dem eigenständigen vCenter-Bastion, je Person oder Rolle freigegeben (optional, `BASTION_URL`). |
| **Sicherheit** | **Server-Härtung** aller Server (Bericht über den Patch-Agenten, Nachweis als PDF), **Patch-Stand** je Server (Agent für Linux und Windows, nur lesend), **Anmeldungen** (fehlgeschlagenes SSH und sudo, Anmeldungen außerhalb der Arbeitszeit), vierteljährliche **Zugriffsprüfung** über Werkbank, Bastion, Portal und Keycloak, **Honeypot** (Lockkonten, Lockeinträge im Vault, Lockdatei auf den Servern), Listen und Aufzeichnungen aller **SSH- und RDP-Sitzungen**. Nur Admins. |
| **Lager** | Artikel mit Mindestbestand, Geräte mit Seriennummer und Lagerort, Ausgabe und Rücknahme mit digitaler Unterschrift, Übersicht je Person und Ticket, Prognose, unveränderliches Journal. **Türtransponder** mit Schließprofil, Rückgabefrist und Verlustmeldung. |
| **Werkzeuge** | **Dokumentation** (Texteditor wie Word, Vorlagen, Versionen, Freigabe, Prüfdatum, Ordner je Gruppe; keine Datei-Uploads), **Onboarding** und **Offboarding** als Abläufe zum Abhaken, **Besprechungen** (Anwesenheitsliste, Beschlüsse, Aufgaben direkt ins Kanban), **Anwesenheit & Vertretung** (wer ist da, wer vertritt, Rufbereitschaft), **CSV-Ersteller**, **Whiteboard** für mehrere Personen gleichzeitig, **Zertifikat auslesen**, **Firewall-Antrag** (Formular, Download als Original-Excelvorlage). |
| **Links** | Links der Abteilung (nur Admins pflegen sie) und persönliche Links, beide mit Kategorien und auf der Startseite. |
| **Einstellungen** | **Nutzer** (Zugang, Kennwort, zweiter Faktor, Sperre, Löschen), **Rollen** (Seiten, Werkzeuge, Bastion und Startseite je Rolle; das Backend prüft jede Anfrage, Default-Deny), **Protokoll** (nur anfügbar, per Hash verkettet, signierte Checkpoints, durch Trigger gegen Ändern und Löschen geschützt), **Härtung** des Werkbank-Servers, **Statusseite**, **TLS-Zertifikat** der Werkbank. Nur Admins. |
| **Suche** | Strg+K / ⌘K: Seiten, Werkzeuge, Server, Monitore, Aufgaben, Doku, Lager – je Rolle gefiltert. |

## Screenshots

Aufgenommen im Demo-Modus mit Beispieldaten (`npm run demo`). Das Benutzerhandbuch zeigt alle Bereiche im Einzelnen.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/38-startseite.png" alt="Startseite"><br><sub><b>Startseite</b> – Störungen, Zertifikate, Lager und Härtung auf einen Blick, je Rolle eine eigene Vorgabe</sub></td>
    <td width="50%"><img src="docs/screenshots/41-glocke.png" alt="Glocke"><br><sub><b>Glocke</b> – Benachrichtigungen wie im Service-Portal</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/55-aufgaben-board.png" alt="Aufgaben"><br><sub><b>Aufgaben</b> – Kanban-Board mit eigenen Spalten, WIP-Limit, Bahnen, Drag & Drop</sub></td>
    <td width="50%"><img src="docs/screenshots/174-zeitstrahl-monat.png" alt="Zeitstrahl"><br><sub><b>Zeitstrahl</b> – Projekte und Aufgaben auf einer Zeitlinie planen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/01-uptime-hell.png" alt="Uptime"><br><sub><b>Uptime</b> – Übersicht mit Herzschlag-Leisten</sub></td>
    <td width="50%"><img src="docs/screenshots/79-wartungsfenster.png" alt="Wartungsfenster"><br><sub><b>Wartungsfenster</b> – keine Alarme, optional auf der Statusseite</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/50-statusseite.png" alt="Öffentliche Statusseite"><br><sub><b>Öffentliche Statusseite</b> – nur freigegebene Dienste, ohne Ziele</sub></td>
    <td width="50%"><img src="docs/screenshots/125-server-steckbrief.png" alt="Server-Steckbrief"><br><sub><b>Server-Steckbrief</b> – Uptime, Patch-Stand, Doku, Aufgaben, Sitzungen, Wartung und Zertifikate auf einer Seite</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/05-server-liste.png" alt="Server &amp; IPs"><br><sub><b>Server &amp; IPs</b> – Server mit fester IP</sub></td>
    <td width="50%"><img src="docs/screenshots/08-netz-detail.png" alt="Netz-Detail"><br><sub><b>Netz-Detail</b> – Belegung und freie Adressen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/86-ssh-terminal.png" alt="SSH-Terminal im Browser"><br><sub><b>SSH-Terminal im Browser</b> – Schlüssel aus dem Vault, Sitzung wird aufgezeichnet</sub></td>
    <td width="50%"><img src="docs/screenshots/131-ssh-mehrere-ausgaben.png" alt="SSH auf mehreren Servern"><br><sub><b>SSH auf mehreren Servern</b> – ein Befehl, Ausgaben nebeneinander</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/116-rdp-sitzung.png" alt="Remotedesktop im Browser"><br><sub><b>Remotedesktop im Browser</b> – Windows-Server, Kennwort aus dem Vault, Sitzung wird aufgezeichnet</sub></td>
    <td width="50%"><img src="docs/screenshots/114-rdp-zertifikat.png" alt="RDP-Zertifikat prüfen"><br><sub><b>RDP-Zertifikat prüfen</b> – Fingerabdruck einmal bestätigen, danach fest</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/09-tresor.png" alt="Vault"><br><sub><b>Vault</b> – Verschlüsselung über OpenBao, Ablaufwarnungen</sub></td>
    <td width="50%"><img src="docs/screenshots/128-vault-hygiene.png" alt="Vault-Hygiene"><br><sub><b>Vault-Hygiene</b> – alte und mehrfach verwendete Kennwörter, ohne sie anzuzeigen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/127-zertifikats-ablauf.png" alt="Zertifikats-Ablauf"><br><sub><b>Zertifikats-Ablauf</b> – Vault, TLS-Prüfungen und RDP, Glocke 30/14/7 Tage vorher</sub></td>
    <td width="50%"><img src="docs/screenshots/28-bereitstellen-link-pin.png" alt="Bereitstellen"><br><sub><b>Bereitstellen</b> – Einmal-Link und PIN für Personen ohne Konto</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/133-sicherheit-haertung-alle.png" alt="Server-Härtung"><br><sub><b>Server-Härtung</b> – Härtungsstand aller Server mit Bericht als PDF</sub></td>
    <td width="50%"><img src="docs/screenshots/139-sicherheit-patch-stand.png" alt="Patch-Stand"><br><sub><b>Patch-Stand</b> – offene Updates, Sicherheitsupdates, Neustart nötig</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/135-sicherheit-anmeldungen.png" alt="Anmeldungen"><br><sub><b>Anmeldungen</b> – fehlgeschlagene SSH- und sudo-Anmeldungen, Anmeldungen außerhalb der Arbeitszeit</sub></td>
    <td width="50%"><img src="docs/screenshots/244-honeypot-treffer.png" alt="Honeypot"><br><sub><b>Honeypot</b> – Treffer mit Verlauf, Bewertung und Ausnahmen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/136-zugriffspruefung.png" alt="Zugriffsprüfung"><br><sub><b>Zugriffsprüfung</b> – vierteljährlich je Person bestätigen oder entziehen, Nachweis als PDF</sub></td>
    <td width="50%"><img src="docs/screenshots/31-lager-bestand.png" alt="Lager"><br><sub><b>Lager</b> – Bestand, Mindestbestand, Nachbestellen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/183-lager-personen.png" alt="Lager: Personen"><br><sub><b>Lager: Personen</b> – wer gerade was hat, Sammelrücknahme mit Unterschrift</sub></td>
    <td width="50%"><img src="docs/screenshots/99-transponder.png" alt="Türtransponder"><br><sub><b>Türtransponder</b> – wer hat welchen, Rückgabe, Verlust sperren</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/90-doku.png" alt="Dokumentation"><br><sub><b>Dokumentation</b> – Ordner, Status, Einstufung, Prüfdatum</sub></td>
    <td width="50%"><img src="docs/screenshots/92-doku-editor.png" alt="Editor"><br><sub><b>Editor</b> – Texteditor wie Word, Versionen und Freigabe</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/105-onboarding.png" alt="Onboarding"><br><sub><b>Onboarding</b> – Abläufe je Rolle mit Fortschritt</sub></td>
    <td width="50%"><img src="docs/screenshots/219-offboarding-detail.png" alt="Offboarding"><br><sub><b>Offboarding</b> – was die Person noch hat, Übergabe an die Nachfolge, Checkliste</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/191-besprechung-anwesenheitsliste.png" alt="Besprechungen"><br><sub><b>Besprechungen</b> – Anwesenheitsliste, Beschlüsse, Aufgaben direkt ins Kanban</sub></td>
    <td width="50%"><img src="docs/screenshots/196-anwesenheit.png" alt="Anwesenheit &amp; Vertretung"><br><sub><b>Anwesenheit &amp; Vertretung</b> – wer ist da, wer vertritt, Rufbereitschaft</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/67-whiteboard.png" alt="Whiteboard"><br><sub><b>Whiteboard</b> – gemeinsam zeichnen, Notizen, Icons, Export als SVG/PNG</sub></td>
    <td width="50%"><img src="docs/screenshots/111-firewall-antrag.png" alt="Firewall-Antrag"><br><sub><b>Firewall-Antrag</b> – Formular statt Excel, Download als Original-Vorlage</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/101-links-abteilung.png" alt="Links"><br><sub><b>Links</b> – Links der Abteilung und persönliche Links, mit Kategorien</sub></td>
    <td width="50%"><img src="docs/screenshots/44-nutzerverwaltung.png" alt="Nutzer"><br><sub><b>Nutzer</b> – Zugang, Kennwort, zweiter Faktor, Sperre</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/74-rollen.png" alt="Rollen"><br><sub><b>Rollen</b> – Seiten je Rolle: Aus, Lesen, Bearbeiten</sub></td>
    <td width="50%"><img src="docs/screenshots/65-protokoll-hashkette.png" alt="Protokoll"><br><sub><b>Protokoll</b> – hash-verkettet, signierte Checkpoints, Export für die Revision</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/47-haertung.png" alt="Härtung"><br><sub><b>Härtung</b> – stündlicher Bericht vom Server der Werkbank (BSI)</sub></td>
    <td width="50%"><img src="docs/screenshots/62-zertifikat-hochladen.png" alt="TLS-Zertifikat"><br><sub><b>TLS-Zertifikat</b> – .p12 prüfen und ohne Unterbrechung aktivieren</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/52-mobil-startseite.png" alt="Startseite am Smartphone" width="260"><br><sub><b>Am Smartphone</b> – Startseite</sub></td>
    <td width="50%" align="center"><img src="docs/screenshots/23-mobil-tresor.png" alt="Vault am Smartphone" width="260"><br><sub><b>Am Smartphone</b> – Vault im dunklen Modus</sub></td>
  </tr>
</table>

## Aufbau

```
Browser ─TLS─> proxy (nginx) ──> frontend (statisch)
                  ├─────────────> backend (Fastify) ──> db (PostgreSQL 17)
                  │                  ├──> openbao (Transit)                        Netz "vault", intern
                  │                  └──> überwachte Server, Keycloak des Portals  Netz "probe"
                  ├─────────────> sshgw ──> Linux-Server (SSH)                     Netz "ssh"
                  └─────────────> rdpgw ──> guacd ──> Windows-Server (RDP)         Netz "rdp"
```

Alle Container laufen rootless, ohne Root-Rechte im Container, mit read-only Dateisystem, `cap_drop: ALL`,
`no-new-privileges` und Ressourcenlimits. Netze `app`, `data` und `vault` sind intern.
Ping funktioniert ohne `CAP_NET_RAW` über unprivilegierte ICMP-Sockets (`net.ipv4.ping_group_range`).

## Installation (AlmaLinux 10, rootless Podman mit Quadlet)

Für ein frisch installiertes AlmaLinux 10 (Minimal; Fedora 41+ übergangsweise), bei dem nur der Proxy für `dnf` eingerichtet ist (Details und Abnahme: [Installationsanleitung](docs/pdf/Installationsanleitung.pdf)):

```bash
sudo dnf -y install git
git -c http.proxy="$(sed -n 's/^proxy *= *//p' /etc/dnf/dnf.conf)" clone https://github.com/rainysanityy/admin-werkbank.git
cd admin-werkbank && sudo ./install.sh                    # fragt Hostname, Portal, Admins, Netze ab und installiert
sudo werkbank-ctl ./scripts/openbao-init.sh                # mit den fünf Schlüsselverwahrenden (oder in der Oberfläche unter Vault)
sudo werkbank-ctl restart backend
sudo systemctl reboot
# Update:  git pull && sudo ./install.sh --update
```

`install.sh` fragt die Angaben ab (mit Vorschlägen) und startet `install/werkbank-install.sh`. Das übernimmt den Proxy aus `/etc/dnf/dnf.conf`, prüft die Erreichbarkeit der Registrys (Docker Hub, Quay), von npm und Keycloak, härtet den Host ([`fedora-hardening/`](fedora-hardening/README.md)), installiert rootless Podman, kopiert die Anwendung nach `/srv/werkbank/app`, schreibt `.env`, erzeugt Secrets und Zertifikat, baut und startet. Es ist wiederholbar; Keycloak richtet es am Ende auf Wunsch gleich mit ein. `werkbank-ctl` führt Befehle als Dienstkonto `werkbank` aus (das Konto hat keine Anmelde-Shell).

## Anmeldung und zweiter Faktor

Die Werkbank nutzt den Keycloak des Portals (Realm `itportal`, Client `werkbank-frontend`, Audience `werkbank-api`).
Das Backend prüft jedes Token selbst: Aussteller, Audience, Client, Signatur, eine der Werkbank-Rollen
(`werkbank-admin`, `werkbank-uhd`, `werkbank-abteilungsleiter`, `werkbank-extern`)
und, solange `REQUIRE_MFA=1` gesetzt ist (Standard), einen zweiten Faktor im Claim `amr` (`otp`, WebAuthn `hwk`/`swk`).
Fehlt der zweite Faktor, zeigt die Oberfläche „Zweiter Faktor erforderlich“ mit den Knöpfen „Neu anmelden“ und „Zweiten Faktor einrichten“.

Prüfen, ob Keycloak `amr` liefert: anmelden, im Browser die Netzwerkanfrage an `/api/me` ansehen und das Token
z. B. mit `jq -R 'split(".")[1] | @base64d | fromjson'` dekodieren. Ohne `amr` den AMR-Mapper (legt `keycloak-client.mjs` an)
und im Anmeldeablauf die Referenzwerte der Schritte prüfen. `REQUIRE_MFA=0` nur vorübergehend beim Einrichten.

## Vault und OpenBao

OpenBao ist der quelloffene Fork von HashiCorp Vault (MPL 2.0, Linux Foundation). Die Werkbank nutzt nur die **Transit-Engine**:
Der Schlüssel verlässt OpenBao nie, die Werkbank schickt Klartext hin und bekommt Chiffrat zurück.
Je Eintrag wird ein eigener Schlüssel abgeleitet (Kontext = Eintrags-ID), damit lässt sich ein Chiffrat nicht auf einen anderen Eintrag umhängen.

| Maßnahme | Umsetzung |
|---|---|
| Mehr-Augen-Prinzip | Shamir-Teilung, 5 Schlüsselteile, 3 zum Entsperren (`BAO_SHARES`, `BAO_THRESHOLD`) |
| Kein Root-Token | wird nach der Einrichtung widerrufen; neu nur mit Quorum (`bao operator generate-root`) |
| Minimale Rechte | AppRole `werkbank` darf nur `encrypt`/`decrypt` auf `werkbank-tresor`, gebunden an das interne Netz `BAO_SUBNET` |
| Schlüsselpflege | Schlüssel nicht exportierbar, nicht löschbar, automatische Rotation jährlich (alte Versionen bleiben lesbar) |
| Transport | TLS 1.3 mit eigener CA (`secrets/openbao/`), nur im internen Netz `vault`, kein Web-UI |
| Nachvollziehbarkeit | OpenBao-Audit-Log (Volume `werkbank_bao_audit`, Werte nur als HMAC) zusätzlich zum Werkbank-Protokoll |
| Speicher | kein Auslagern in Swap (`memswap_limit` = Speicherlimit); Host-Swap verschlüsselt oder aus |

**Nach jedem Neustart** (Host oder Container) ist OpenBao versiegelt. Die Werkbank läuft weiter, nur der Vault
zeigt „Vault versiegelt“ und sperrt Anzeigen und Anlegen. Entsperren: jede berechtigte Person gibt ihren Teil ein,
gemeinsam oder nacheinander, direkt auf der Vault-Seite oder auf dem Server:

```bash
sudo werkbank-ctl ./scripts/openbao-unseal.sh
```

Solange OpenBao nicht eingerichtet ist, verschlüsselt die Werkbank lokal mit `secrets/werkbank_vault_keys`
(AES-256-GCM, Schlüssel außerhalb der Datenbank). Diese Einträge bleiben nach der Umstellung lesbar, neue Einträge gehen an OpenBao.

> Der Vault ist kein zugelassenes Produkt für Verschlusssachen (VS-NfD). Für eingestufte Daten das zugelassene Verfahren der Organisation nutzen.

## Backup

`scripts/backup.sh` sichert Datenbank, OpenBao-Snapshot, lokale Vault-Schlüsseldatei und Konfiguration,
verschlüsselt mit [age](https://age-encryption.org) an `BACKUP_AGE_RECIPIENT`. Der private age-Schlüssel und
die OpenBao-Schlüsselteile gehören **nicht** auf den Server. Täglicher Lauf über `werkbank-backup.timer` (fedora-hardening).
Wird der ganze Server über die Virtualisierung gesichert, lässt sich das eigene Backup mit `BACKUP_MODE=vm` abschalten (Betriebskonzept).

## Entwicklung

```bash
cd frontend && npm install && npm run demo    # Oberfläche mit Beispieldaten, ohne Backend und Keycloak
cd backend  && npm install && npm test        # Tests
```

Lockfiles mit npm 11 erzeugen (`npx npm@11 install`).

## Härtung des Hosts

Siehe [`fedora-hardening/README.md`](fedora-hardening/README.md): SELinux enforcing, SSH nur mit Schlüssel,
firewalld mit Zone `werkbank`, auditd, AIDE, sysctl, automatische Sicherheitsupdates, Backup-Timer,
Shell-Timeout, cron/at nur root, optional zentraler Log-Server (eigene gehärtete VM, siehe Repo [`logserver`](https://github.com/rainysanityy/logserver)). Bewusst nicht umgesetzte Maßnahmen (GRUB-Passwort,
LUKS, eigene Partitionen, USBGuard …) erscheinen in *Einstellungen → Härtung* als „nicht umgesetzt“ mit Begründung.
