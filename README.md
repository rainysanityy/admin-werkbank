# Admin-Werkbank

Werkzeugkasten für Linux-Admins im gleichen Design wie das IT-Service-Request-Portal:
Aufgabenverwaltung für das Admin-Team (Kanban-Board mit eigenen Spalten, WIP-Limits und Bahnen, Liste, Projekte auf dem Zeitstrahl), Uptime-Überwachung, Server- und IP-Dokumentation, Vault für Kennwörter und Zertifikate,
kleine Admin-Werkzeuge (u. a. CSV-Ersteller, Firewall-Antrag und ein gemeinsames Whiteboard), ein Lager mit Türtransponder-Übersicht für den User-Help-Desk und ein unveränderliches Protokoll.
Neu: **SSH-Terminal und Remotedesktop (RDP) im Browser** (Schlüssel bzw. Kennwort aus dem Vault, Zertifikat geprüft, Aufzeichnung), **Patch-Stand je Server** (Agent für Linux und Windows), **Wartungsfenster**, **Dokumentation** (Markdown, Versionen, Freigabe) und eine **globale Suche** (Strg+K).
Dazu: Startseite mit dem Wichtigsten, Glocke für Benachrichtigungen, persönliche Links, Nutzerverwaltung
(Zugang, Kennwort, 2FA), Härtungsübersicht des Servers und eine öffentliche Statusseite für alle Beschäftigten.
Zertifikate lassen sich per Einmal-Link + PIN sicher an Personen ohne Konto geben. Eine Kopplung mit dem
Service-Portal (Lager im Ticket, Zertifikate automatisch ausrollen) ist vorbereitet und standardmäßig aus.
Zugang über den zentralen Keycloak, mit zweitem Faktor: Rolle `werkbank-admin` (alles), `werkbank-uhd` (Lager), `werkbank-extern` (einzelne Werkzeuge) oder
`werkbank-abteilungsleiter`; welche Werkzeuge UHD und Abteilungsleiter nutzen, legen Admins je Rolle fest.

**Status:** 0.1.0 (MVP, in Aufbau)

[![CI](https://github.com/rainysanityy/admin-werkbank/actions/workflows/ci.yml/badge.svg)](https://github.com/rainysanityy/admin-werkbank/actions/workflows/ci.yml)

## Ausprobieren ohne Installation

`admin-werkbank-demo.html` herunterladen und per Doppelklick im Browser öffnen. Die Datei enthält die komplette Oberfläche mit Beispieldaten und braucht weder Server noch Internet. Der Knopf *Ansicht* unten rechts wechselt zwischen Beispielkonten (Administration, Administration Außenstelle Nord, User-Help-Desk, Abteilungsleitung, Extern); direkt beim Öffnen geht das mit `admin-werkbank-demo.html?uhd`, `?lead`, `?extern` oder `?nord`. Weitere Ansichten: die öffentliche Statusseite `admin-werkbank-demo.html#/status`. Die zusätzliche TOTP-Sperre des Vaults ist in der Demo ausgeschaltet (zum Ansehen: `admin-werkbank-demo.html?gesperrt`, dann entsperrt jeder 6-stellige Code; versiegelter Vault nach Neustart: `?versiegelt`). Eingaben gehen beim Neuladen verloren.

Die Datei liegt bei jedem CI-Lauf als Artefakt „admin-werkbank-demo“ bereit ([Actions](https://github.com/rainysanityy/admin-werkbank/actions)) oder wird selbst gebaut: `cd frontend && npm ci && npm run build:standalone`.

## Screenshots

Aufgenommen im Demo-Modus mit Beispieldaten (`npm run demo`).

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/125-server-steckbrief.png" alt="Server-Steckbrief"><br><sub><b>Server-Steckbrief</b> – Uptime, Patch-Stand, Doku, Aufgaben, Sitzungen, Wartung und Zertifikate auf einer Seite</sub></td>
    <td width="50%"><img src="docs/screenshots/131-ssh-mehrere-ausgaben.png" alt="SSH auf mehreren Servern"><br><sub><b>SSH auf mehreren Servern</b> – ein Befehl, Ausgaben nebeneinander, jede Sitzung aufgezeichnet</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/127-zertifikats-ablauf.png" alt="Zertifikats-Ablauf"><br><sub><b>Zertifikats-Ablauf</b> – Vault, TLS-Prüfungen und RDP, Glocke 30/14/7 Tage vorher</sub></td>
    <td width="50%"><img src="docs/screenshots/128-vault-hygiene.png" alt="Vault-Hygiene"><br><sub><b>Vault-Hygiene</b> – alte und mehrfach verwendete Kennwörter, ohne sie anzuzeigen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/116-rdp-sitzung.png" alt="Remotedesktop"><br><sub><b>Remotedesktop im Browser</b> – Windows-Server, Kennwort aus dem Vault, Sitzung wird aufgezeichnet</sub></td>
    <td width="50%"><img src="docs/screenshots/114-rdp-zertifikat.png" alt="RDP-Zertifikat"><br><sub><b>RDP-Zertifikat prüfen</b> – Fingerabdruck einmal bestätigen, danach fest</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/86-ssh-terminal.png" alt="SSH-Terminal"><br><sub><b>SSH-Terminal im Browser</b> – Schlüssel aus dem Vault, Sitzung wird aufgezeichnet</sub></td>
    <td width="50%"><img src="docs/screenshots/139-sicherheit-patch-stand.png" alt="Patch-Stand"><br><sub><b>Patch-Stand je Server</b> (unter Sicherheit) – offene Updates, Sicherheitsupdates, Neustart nötig</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/92-doku-editor.png" alt="Dokumentation"><br><sub><b>Dokumentation</b> – Texteditor wie Word, Versionen und Freigabe</sub></td>
    <td width="50%"><img src="docs/screenshots/79-wartungsfenster.png" alt="Wartungsfenster"><br><sub><b>Wartungsfenster</b> – keine Alarme, optional auf der Statusseite</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/78-suche.png" alt="Suche"><br><sub><b>Globale Suche</b> – Strg+K über Server, Monitore, Aufgaben, Doku</sub></td>
    <td width="50%"><img src="docs/screenshots/111-firewall-antrag.png" alt="Firewall-Antrag"><br><sub><b>Firewall-Antrag</b> – nH-Secure-Regelwerksantrag als Original-Excelvorlage</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/94-whiteboard-icons.png" alt="Whiteboard-Icons"><br><sub><b>Whiteboard mit Icons</b> – Server, Netz, Firewall für Skizzen</sub></td>
    <td width="50%"><img src="docs/screenshots/97-ssh-start.png" alt="SSH"><br><sub><b>Remote Access → SSH</b> – Server wählen und verbinden</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/111-firewall-antrag.png" alt="Firewall-Antrag"><br><sub><b>Firewall-Antrag</b> – Formular statt Excel, Download als Original-Vorlage</sub></td>
    <td width="50%"><img src="docs/screenshots/112-firewall-antrag-regeln.png" alt="Firewall-Antrag: Regeln"><br><sub><b>Freischaltungen</b> – Regeln mit Prüfung, aus Excel einfügen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/105-onboarding.png" alt="Onboarding"><br><sub><b>Onboarding</b> – Abläufe je Rolle mit Fortschritt</sub></td>
    <td width="50%"><img src="docs/screenshots/106-onboarding-detail.png" alt="Onboarding-Detail"><br><sub><b>Onboarding einer Person</b> – Phasen zum Abhaken, Zuständigkeit je Schritt</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/107-onboarding-startseite.png" alt="Mein Onboarding"><br><sub><b>Mein Onboarding</b> – die neue Person hakt eigene Schritte ab</sub></td>
    <td width="50%"><img src="docs/screenshots/102-konto-loeschen.png" alt="Konto löschen"><br><sub><b>Konto löschen</b> – mit Bestätigung, eigene Daten werden aufgeräumt</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/218-offboarding.png" alt="Offboarding"><br><sub><b>Offboarding</b> – laufende Austritte mit dem, was noch offen ist</sub></td>
    <td width="50%"><img src="docs/screenshots/219-offboarding-detail.png" alt="Offboarding einer Person"><br><sub><b>Offboarding einer Person</b> – was sie noch hat, Übergabe an die Nachfolge, Checkliste</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/191-besprechung-anwesenheitsliste.png" alt="Besprechung"><br><sub><b>Besprechungen</b> – Anwesenheitsliste, Beschlüsse, Aufgaben direkt ins Kanban</sub></td>
    <td width="50%"><img src="docs/screenshots/196-anwesenheit.png" alt="Anwesenheit"><br><sub><b>Anwesenheit &amp; Vertretung</b> – wer ist da, wer vertritt, Rufbereitschaft</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/99-transponder.png" alt="Türtransponder"><br><sub><b>Türtransponder</b> – wer hat welchen, Rückgabe, Verlust sperren</sub></td>
    <td width="50%"><img src="docs/screenshots/101-links-abteilung.png" alt="Abteilungs-Links"><br><sub><b>Abteilungs-Links</b> – Kategorien mit Unterkategorien (z. B. Admins, UHD)</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/113-link-kategorie-farbe.png" alt="Kategoriefarbe wählen"><br><sub><b>Link-Kategorien</b> – Farbe frei wählbar, Unterkategorien erben sie</sub></td>
    <td width="50%"><img src="docs/screenshots/114-link-kategorien.png" alt="Kategorien sortieren"><br><sub><b>Kategorien verwalten</b> – sortieren, verschachteln, umbenennen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/138-rollen-sicherheit-onboarding.png" alt="Rollen"><br><sub><b>Rollenverwaltung</b> – Seiten je Rolle: Aus, Lesen, Bearbeiten (auch Sicherheit, Zertifikats-Ablauf, Onboarding)</sub></td>
    <td width="50%"><img src="docs/screenshots/75-abteilungsleiter-uptime-lesen.png" alt="Nur lesen"><br><sub><b>Nur lesend freigegeben</b> – Abteilungsleiter sieht Uptime ohne Bearbeiten</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/76-whiteboard-dunkel.png" alt="Whiteboard dunkel"><br><sub><b>Whiteboard dunkel</b> – dunkler Hintergrund, helle Zeichnung</sub></td>
    <td width="50%"><img src="docs/screenshots/77-tablet-whiteboard.png" alt="Whiteboard Tablet"><br><sub><b>Whiteboard am Tablet</b> – zwei Finger zoomen, Doppeltipp bearbeitet</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/55-aufgaben-board.png" alt="Aufgaben"><br><sub><b>Aufgaben</b> – Kanban-Board mit eigenen Spalten, WIP-Limit, Bahnen, Drag & Drop</sub></td>
    <td width="50%"><img src="docs/screenshots/57-aufgabe-detail.png" alt="Aufgabe"><br><sub><b>Aufgabe</b> – Checkliste, Kommentare, Verlauf, Bezug zu Server/Monitor</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/174-zeitstrahl-monat.png" alt="Zeitstrahl"><br><sub><b>Zeitstrahl</b> – Projekte und Aufgaben auf einer Zeitlinie planen, Balken ziehen</sub></td>
    <td width="50%"><img src="docs/screenshots/62-zertifikat-hochladen.png" alt="Zertifikat hochladen"><br><sub><b>TLS-Zertifikat hochladen</b> – .p12 prüfen und ohne Unterbrechung aktivieren</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/67-whiteboard.png" alt="Whiteboard"><br><sub><b>Whiteboard</b> – gemeinsam zeichnen, Notizen, Pfeile, Export als SVG/PNG</sub></td>
    <td width="50%"><img src="docs/screenshots/69-werkzeug-berechtigungen.png" alt="Berechtigungen"><br><sub><b>Werkzeug-Berechtigungen</b> – je Rolle festlegen (Default-Deny)</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/73-haertung-nicht-umgesetzt.png" alt="Nicht umgesetzt"><br><sub><b>Härtung: nicht umgesetzt</b> – jede bewusst ausgelassene BSI-Maßnahme mit Grund und Kompensation</sub></td>
    <td width="50%"><img src="docs/screenshots/70-abteilungsleiter-start.png" alt="Abteilungsleiter"><br><sub><b>Abteilungsleiter</b> – eigene Startseite mit freigegebenen Werkzeugen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/65-protokoll-hashkette.png" alt="Hashkette"><br><sub><b>Protokoll mit Hashkette</b> – nachrechnen, signierte Checkpoints, Export für die Revision</sub></td>
    <td width="50%"><img src="docs/screenshots/63-nutzer-anlegen.png" alt="Nutzer anlegen"><br><sub><b>Nutzer anlegen</b> – ohne Zugang als Standard, temporäres Kennwort</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/38-startseite.png" alt="Startseite"><br><sub><b>Startseite</b> – Störungen, Zertifikate, Lager, Härtung auf einen Blick</sub></td>
    <td width="50%"><img src="docs/screenshots/41-glocke.png" alt="Glocke"><br><sub><b>Glocke</b> – Benachrichtigungen wie im Service-Portal</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/44-nutzerverwaltung.png" alt="Nutzerverwaltung"><br><sub><b>Nutzerverwaltung</b> – Zugang, Kennwort, 2FA, Sperre</sub></td>
    <td width="50%"><img src="docs/screenshots/47-haertung.png" alt="Härtung"><br><sub><b>Härtung</b> – stündlicher Bericht vom Server (BSI), über 80 Prüfungen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/42-meine-links.png" alt="Meine Links"><br><sub><b>Meine Links</b> – statt Browser-Favoriten</sub></td>
    <td width="50%"><img src="docs/screenshots/50-statusseite.png" alt="Statusseite"><br><sub><b>Öffentliche Statusseite</b> – nur freigegebene Dienste, ohne Ziele</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/48-statusseite-verwaltung.png" alt="Statusseite gestalten"><br><sub><b>Statusseite gestalten</b> – Texte, Hinweis-Banner, Reihenfolge mit Live-Vorschau</sub></td>
    <td width="50%"><img src="docs/screenshots/54-statusseite-vorschau-handy.png" alt="Vorschau Handy"><br><sub><b>Vorschau in Handy-Breite</b> – Darkmode</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/01-uptime-hell.png" alt="Uptime"><br><sub><b>Uptime</b> – Übersicht mit Herzschlag-Leisten</sub></td>
    <td width="50%"><img src="docs/screenshots/02-uptime-dunkel.png" alt="Uptime"><br><sub><b>Uptime</b> – Darkmode</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/03-monitor-detail.png" alt="Monitor-Details"><br><sub><b>Monitor-Details</b> – Verfügbarkeit, Antwortzeit, Statuswechsel</sub></td>
    <td width="50%"><img src="docs/screenshots/04-monitor-anlegen.png" alt="Monitor anlegen"><br><sub><b>Monitor anlegen</b> – HTTP(S), TCP, Ping, Zertifikat</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/05-server-liste.png" alt="Server & IPs"><br><sub><b>Server & IPs</b> – Server mit fester IP</sub></td>
    <td width="50%"><img src="docs/screenshots/06-server-anlegen.png" alt="Server anlegen"><br><sub><b>Server anlegen</b> – IP eindeutig, MAC, Umgebung</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/07-netze.png" alt="Netze"><br><sub><b>Netze</b> – je VLAN alle Server im Netz</sub></td>
    <td width="50%"><img src="docs/screenshots/08-netz-detail.png" alt="Netz-Detail"><br><sub><b>Netz-Detail</b> – freie Adressen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/24-tresor-gesperrt.png" alt="Vault gesperrt"><br><sub><b>Vault gesperrt</b> – Entsperren mit eigenem TOTP-Code</sub></td>
    <td width="50%"><img src="docs/screenshots/25-tresor-code-einrichten.png" alt="Vault-Code einrichten"><br><sub><b>Vault-Code einrichten</b> – einmalig per QR-Code</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/109-vault-versiegelt.png" alt="Vault versiegelt"><br><sub><b>Vault versiegelt</b> – nach Neustart mit Schlüsselteilen mehrerer Admins entsperren</sub></td>
    <td width="50%"><img src="docs/screenshots/110-vault-entsperren-teil.png" alt="Entsperren"><br><sub><b>Fortschritt 2 von 3</b> – jede Person gibt ihren eigenen Teil ein</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/09-tresor.png" alt="Vault"><br><sub><b>Vault</b> – OpenBao-Verschlüsselung, Ablaufwarnungen</sub></td>
    <td width="50%"><img src="docs/screenshots/10-tresor-dunkel.png" alt="Vault"><br><sub><b>Vault</b> – Darkmode</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/11-tresor-neuer-eintrag.png" alt="Neuer Vault-Eintrag"><br><sub><b>Neuer Vault-Eintrag</b> – Kennwort, TLS, S/MIME, SSH, Notiz</sub></td>
    <td width="50%"><img src="docs/screenshots/12-tresor-kennwort.png" alt="Kennwort anzeigen"><br><sub><b>Kennwort anzeigen</b> – wird protokolliert</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/13-tresor-zertifikat.png" alt="Zertifikat im Vault"><br><sub><b>Zertifikat im Vault</b> – Laufzeit, Fingerabdruck, Download</sub></td>
    <td width="50%"><img src="docs/screenshots/28-bereitstellen-link-pin.png" alt="Bereitstellen"><br><sub><b>Bereitstellen</b> – Einmal-Link + PIN für Personen ohne Konto</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/29-abholseite.png" alt="Abholseite"><br><sub><b>Abholseite</b> – Entschlüsselung erst im Browser</sub></td>
    <td width="50%"><img src="docs/screenshots/31-lager-bestand.png" alt="Lager"><br><sub><b>Lager</b> – Bestand, Mindestbestand, Nachbestellen</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/32-lager-geraete.png" alt="Geräte"><br><sub><b>Geräte</b> – Seriennummer, bei wem oder wo (Raum, Regal, Fach)</sub></td>
    <td width="50%"><img src="docs/screenshots/33-lager-geraet.png" alt="Gerät"><br><sub><b>Gerät</b> – Ausgeben, Zurücknehmen, Reparatur, Verlauf</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/35-lager-journal.png" alt="Journal"><br><sub><b>Lagerjournal</b> – jede Buchung, unveränderlich</sub></td>
    <td width="50%"><img src="docs/screenshots/36-uhd-ansicht.png" alt="UHD"><br><sub><b>User-Help-Desk</b> – sieht nur Start, Lager und Links</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/14-werkzeuge.png" alt="Werkzeuge"><br><sub><b>Werkzeuge</b> – Übersicht</sub></td>
  <tr>
    <td width="50%"><img src="docs/screenshots/15-csv-ersteller.png" alt="CSV-Ersteller"><br><sub><b>CSV-Ersteller</b> – ersetzt das PowerShell-Skript</sub></td>
    <td width="50%"><img src="docs/screenshots/20-zertifikat-auslesen.png" alt="Zertifikat auslesen"><br><sub><b>Zertifikat auslesen</b></sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/21-protokoll.png" alt="Protokoll"><br><sub><b>Protokoll</b> – unveränderlich, hash-verkettet</sub></td>
    <td width="50%"><img src="docs/screenshots/26-tresor-totp-zugaenge.png" alt="TOTP-Zugänge"><br><sub><b>TOTP-Zugänge</b> – Zurücksetzen nur durch andere Admins</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="docs/screenshots/52-mobil-startseite.png" alt="Startseite mobil" width="260"><br><sub><b>Mobil</b> – Startseite</sub></td>
    <td width="50%" align="center"><img src="docs/screenshots/23-mobil-tresor.png" alt="Vault mobil" width="260"><br><sub><b>Mobil</b> – Vault im Darkmode</sub></td>
  </tr>
</table>

## Dokumentation

| Dokument | Inhalt |
|---|---|
| [Benutzerhandbuch](docs/pdf/Benutzerhandbuch.pdf) | Bedienung aller Bereiche mit Screenshots |
| [Installationsanleitung](docs/pdf/Installationsanleitung.pdf) | Erstinstallation Schritt für Schritt, Abnahme |
| [Informationssicherheitskonzept](docs/pdf/Infosicherheitskonzept.pdf) | Schutzbedarf, Risikoanalyse, Maßnahmen (BSI 200-2/200-3, NIST) |
| [Datenschutzkonzept](docs/pdf/Datenschutzkonzept.pdf) | DSGVO, Löschfristen, VVT-Entwurf |
| [Betriebskonzept](docs/pdf/Betriebskonzept.pdf) | Betrieb, Entsperren, Backup/Restore, Runbooks |
| [Kryptokonzept](docs/pdf/Kryptokonzept.pdf) | Verfahren, OpenBao, Verwahrung der Schlüsselteile (BSI CON.1) |
| [Rollen- und Berechtigungskonzept](docs/pdf/Rollen-und-Berechtigungskonzept.pdf) | Rollen, Vergabe, Rezertifizierung (BSI ORP.4) |

Quellen in `docs/src/` (Markdown), Screenshots in `docs/screenshots/`. PDFs neu bauen: `docs/build-docs.sh` (pandoc, Python mit playwright, pypdf, pdfplumber, pillow). Der Bau bettet die Screenshots mit 1600 Pixeln Breite ein, damit das Benutzerhandbuch bei rund 42 MB bleibt (`PDF_IMG_MAX_WIDTH=0` nimmt die Originale). Deckblatt, Einstufung, Version, Status, Verantwortliche, Freigabe und Verteiler stehen zentral in [`docs/eigenschaften.conf`](docs/eigenschaften.conf) – dort anpassen, nicht in den Markdown-Dateien.

Screenshots neu aufnehmen: [`frontend/screenshots/capture.mjs`](frontend/screenshots/capture.mjs) nimmt alle Bilder aus dem Demo-Modus auf, mit festem Beispieltag, deutschen Datumsfeldern und ohne die Sätze, die nur die Demo zeigt. Es braucht Playwright mit Chromium (siehe Kopf der Datei).

```bash
cd frontend && npm run build:demo
npx vite preview --outDir dist-demo --port 5176 &                                       # läuft im Hintergrund weiter
node screenshots/capture.mjs http://localhost:5176 /tmp/bilder                          # alle Bilder, rund 12 Minuten
ONLY=24-,168- node screenshots/capture.mjs http://localhost:5176 ../docs/screenshots    # nur diese Bilder
```

Die Dateinamen sind dieselben wie in `docs/screenshots/`. Ein Teil der Bilder dort stammt aus früheren Aufnahmen mit anderer Fensterhöhe oder Rollposition. Deshalb zuerst in einen eigenen Ordner aufnehmen, ansehen und nur die Bilder übernehmen, die sich ändern sollen.

## Funktionen

| Bereich | Inhalt |
|---|---|
| **Uptime** | Ping, TCP-Port, HTTP(S) mit Statuscode und Stichwort, Ablauf von TLS-Zertifikaten. Herzschlag-Leiste, Antwortzeiten, Verfügbarkeit 24 h / 7 T / 30 T, Ereignisse. Fehlerschwelle gegen Flattern. |
| **Server & IPs** | Netze (CIDR, VLAN, Gateway, DNS) mit Belegung und freien Adressen, Hosts mit fester IP (eindeutig), MAC, Umgebung, Zweck. CSV-Export (Excel). **Patch-Stand** je Server über einen nur lesenden Agenten (dnf/apt/zypper, Windows Update). **Server-Steckbrief**: alles zu einem Server auf einer Seite (Uptime, Patch-Stand, Doku, Aufgaben, Sitzungen, Wartung, Zertifikate). |
| **Zertifikats-Ablauf** | Alle Zertifikate aus Vault, TLS-Prüfungen und RDP nach Ablaufdatum; Glocke 30, 14 und 7 Tage vorher. |
| **Web-SSH** | Menüpunkt *Remote Access* für Admins, Reiter *SSH* (Server suchen, zuletzt verbunden), Terminal im Browser über eigenen Gateway-Container, Schlüssel aus dem Vault, Host-Schlüssel-Prüfung, Algorithmen nach TR-02102-4, verschlüsselte Aufzeichnung, nur Admins. **Mehrere Server**: ein (Schnell-)Befehl auf bis zu 10 Servern gleichzeitig, Ausgaben nebeneinander, riskante Befehle nur mit Bestätigung. |
| **Wartungsfenster** | Monitore zeitweise ohne Alarm und ohne Einfluss auf die Verfügbarkeit, optional vorab auf der Statusseite. |
| **Dokumentation** | Seiten mit **Texteditor wie Word** (Formatvorlagen, Farben, Tabellen, Zeichnungen, Checklisten, Export als .doc) in Ordnern, Vorlagen (z. B. ISK, Betriebs- und Notfallhandbuch), Versionen, Status Entwurf/Freigegeben, Prüfdatum, Druck. **Keine Datei-Uploads** (Schutz vor Schadsoftware). |
| **Türtransponder** | Unter *Lager → Transponder*: Transponder, Karten und Schlüssel mit Schließprofil; Ausgabe an Person/Abteilung mit Ticket und optionaler Rückgabefrist, Zurücknehmen, Verlust melden mit Erinnerung bis zur bestätigten Sperre, unveränderlicher Verlauf, CSV für die jährliche Prüfung. |
| **Links** | **Abteilungs-Links** für alle (nur Admins pflegen, protokolliert) und persönliche **Meine Links**, beide auch auf der Startseite. |
| **Onboarding** | Einarbeitung je Rolle (Admin, UHD, Abteilungsleitung) als Ablauf zum Abhaken in vier Phasen, Fortschrittsring, Zuständigkeit je Schritt, Sprung auf die passende Seite; die neue Person sieht ihr Onboarding auf der Startseite und hakt eigene Schritte ab; Vorlagen anpassbar. |
| **Offboarding** | Austritt als Checkliste in drei Phasen; zeigt live, was die Person noch hat (Geräte, Transponder, Aufgaben, Doku, Vault, Vertretungen, Konto), überträgt Aufgaben und Doku an die Nachfolge, sperrt das Konto; Abschluss mit offenen Punkten nur mit Begründung. |
| **Besprechungen** | Protokoll je Termin mit **Anwesenheitsliste** (anwesend, entschuldigt, fehlt), Tagesordnung, Beschlüssen, Aufgaben und Informationen; Aufgaben per Knopf **ins Kanban** (Zuständige, Fälligkeit, Projekt) mit Live-Stand; Reihen und **Folgetermin** mit offenen Aufgaben; Abschließen, Drucken/PDF. Für die Leitungsebene freigebbar. |
| **Anwesenheit & Vertretung** | Wer ist heute da, wer vertritt wen, wer hat **Rufbereitschaft** (mit Erreichbarkeit); Monatsübersicht je Person, Liste mit Arbeitstagen; persönlich abwesend (ohne Grund), dienstlich abwesend, mobiles Arbeiten; Hinweis, wenn die Vertretung selbst fehlt; Löschung nach 400 Tagen. |
| **Rollen** (Ergänzung) | Rolle **Extern** für Dienstleister: nur einzeln freigegebene Werkzeuge, keine Seiten, keine Abteilungs-Links. **Konten löschen** mit Bestätigung; Protokoll unter *Einstellungen*. |
| **Suche** | Strg+K / ⌘K: Seiten, Werkzeuge, Server, Monitore, Aufgaben, Doku, Lager – je Rolle gefiltert. |
| **Vault** | Kennwörter, TLS- und S/MIME-Zertifikate (PKCS#12 oder PEM), SSH-Schlüssel, Notizen. Verschlüsselt über **OpenBao** (Transit) oder lokal mit AES-256-GCM. **Zusätzlich mit eigenem TOTP-Code zu entsperren** (10 Minuten je Sitzung). Ablaufwarnungen. **Vault-Hygiene**: alte (180 Tage) und mehrfach verwendete Kennwörter per HMAC erkennen, ohne sie anzuzeigen. Jedes Anzeigen und Herunterladen steht im Protokoll. |
| **Werkzeuge** | CSV-Ersteller, **Whiteboard** (mehrere Personen gleichzeitig, Notizen, Formen, Pfeile, Export), Zertifikats-Decoder, **Firewall-Antrag** (Regelwerksantrag Sicherheits-Gateway per Formular, Download als Original-Excelvorlage). Whiteboard mit Icons aus dem Symbolsatz. Freigabe je Rolle (UHD, Abteilungsleiter) unter *Werkzeuge → Berechtigungen*. Whiteboard mit dunkler Tafel und Tablet-Gesten. |
| **Rollen** | *Einstellungen → Rollen*: Seiten (Aufgaben, Uptime, Server & IPs, Lager, Dokumentation) je Rolle *Aus*, *Lesen* oder *Bearbeiten*; Vault, Protokoll und Einstellungen bleiben Admins vorbehalten. Backend prüft jede Anfrage (Default-Deny). |
| **Protokoll** | Append-only, verkettet per Hash, durch Trigger gegen Ändern und Löschen geschützt. |

## Aufbau

```
Browser ─TLS─> proxy (nginx) ──> frontend (statisch)
                     └──────────> backend (Fastify) ──> db (PostgreSQL 17)
                                     ├──> openbao (Transit)        Netz "vault", intern
                                     └──> überwachte Server, zentraler Keycloak   Netz "probe"
```

Alle Container laufen rootless, ohne Root-Rechte im Container, mit read-only Dateisystem, `cap_drop: ALL`,
`no-new-privileges` und Ressourcenlimits. Netze `app`, `data` und `vault` sind intern.
Ping funktioniert ohne `CAP_NET_RAW` über unprivilegierte ICMP-Sockets (`net.ipv4.ping_group_range`).

## Installation (AlmaLinux 10, rootless Podman mit Quadlet)

Für ein frisch installiertes AlmaLinux 10 (Minimal; Fedora 41+ übergangsweise), bei dem nur der Proxy für `dnf` eingerichtet ist (Details und Abnahme: [Installationsanleitung](docs/pdf/Installationsanleitung.pdf)):

```bash
# github-zugang.sh vorher vom eigenen PC auf den Server kopieren (fedora-hardening/GITHUB-ZUGANG.md)
sudo dnf -y install git nmap-ncat
chmod +x ~/github-zugang.sh && ~/github-zugang.sh klonen rainysanityy/admin-werkbank ~/admin-werkbank   # Deploy-Key
cd ~/admin-werkbank && sudo ./install.sh                    # fragt Hostname, Portal, Admins, Netze ab und installiert
sudo werkbank-ctl ./scripts/openbao-init.sh                # mit den fünf Schlüsselverwahrenden
sudo werkbank-ctl restart backend
sudo systemctl reboot
# Update:  git pull && sudo ./install.sh --update
```

`install.sh` fragt die Angaben ab (mit Vorschlägen) und startet `install/werkbank-install.sh`. Das übernimmt den Proxy aus `/etc/dnf/dnf.conf`, prüft die Erreichbarkeit von Docker Hub, Quay, npm und Keycloak, härtet den Host ([`fedora-hardening/`](fedora-hardening/README.md)), installiert rootless Podman, kopiert die Anwendung nach `/srv/werkbank/app`, schreibt `.env`, erzeugt Secrets und Zertifikat, baut und startet. Es ist wiederholbar; Keycloak richtet es am Ende auf Wunsch gleich mit ein. `werkbank-ctl` führt Befehle als Dienstkonto `werkbank` aus (das Konto hat keine Anmelde-Shell).

## Anmeldung und zweiter Faktor

Die Werkbank nutzt den zentralen Keycloak (Realm `itportal`, Client `werkbank-frontend`, Audience `werkbank-api`).
Das Backend prüft jedes Token selbst: Aussteller, Audience, Client, Signatur, Rolle `werkbank-admin`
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
gemeinsam oder nacheinander:

```bash
./scripts/openbao-unseal.sh
```

Solange OpenBao nicht eingerichtet ist, verschlüsselt die Werkbank lokal mit `secrets/werkbank_vault_keys`
(AES-256-GCM, Schlüssel außerhalb der Datenbank). Diese Einträge bleiben nach der Umstellung lesbar, neue Einträge gehen an OpenBao.

> Der Vault ist kein zugelassenes Produkt für Verschlusssachen (VS-NfD). Für eingestufte Daten das zugelassene Verfahren der Organisation nutzen.

## Backup

`scripts/backup.sh` sichert Datenbank, OpenBao-Snapshot, lokale Vault-Schlüsseldatei und Konfiguration,
verschlüsselt mit [age](https://age-encryption.org) an `BACKUP_AGE_RECIPIENT`. Der private age-Schlüssel und
die OpenBao-Schlüsselteile gehören **nicht** auf den Server. Täglicher Lauf über `werkbank-backup.timer` (fedora-hardening).

## CSV-Ersteller

Web-Version des PowerShell-Skripts: Adressliste (CSV mit Spalten `Name;Email`) importieren, Postfächer auswählen,
Datei `JJJJMMTT-HHMMSS.csv` mit Zeilen `email;Feld1;Feld2;…` herunterladen (UTF-8 ohne BOM, CRLF).
Die festen Felder werden in der Oberfläche eingestellt und stehen nie im Code oder im Repository.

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
