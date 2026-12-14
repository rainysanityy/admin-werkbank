# Änderungsprotokoll

Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/).

## [Unveröffentlicht]

### Neu
- **Startseite selbst anpassen**: Karten ziehen oder verschieben, halbe/volle Breite, ausblenden und wieder einblenden; gespeichert je Konto (Migration 022).
- **Glocke**: Meldungen einzeln, alle gelesenen oder alle entfernen – nur für das eigene Konto (Migration 021).
- **Lager → Prognose**: wann ein Artikel voraussichtlich leer ist bzw. unter Mindestbestand fällt (Ausgaben minus Rücknahmen, letzte 30 Tage doppelt gewichtet), Spalte *Reicht noch* im Bestand, Glocke bei ≤ 14 Tagen.
- **Lager: Übernahme digital unterschreiben** bei Ausgabe und Rücknahme; unveränderliches Übernahmeprotokoll mit SHA-256-Prüfsumme, im Journal ansehen und drucken (Migration 023).
- **Lager: Gerät löschen** mit Pflichtgrund (nicht bei ausgegebenen Geräten); Journal-Eintrag *Gelöscht*, Protokolle bleiben.
- **Doku: Zeichnen** direkt im Editor und **Whiteboard-Tafeln übernehmen**; Zeichnungen bleiben bearbeitbar. Eigener Knopf **Eigenschaften** (Einstufung usw.) ohne den Text zu öffnen.
- **PDF-Dokumentation**: Eigenschaften (Einstufung, Status, Verantwortlich, Freigabe, nächste Prüfung, Verteiler …) zentral in `docs/eigenschaften.conf`; lange Titel auf dem Deckblatt werden getrennt statt abgeschnitten.
- **Onboarding** (Menüpunkt für Admins): Abläufe für neue Admins, UHD und Abteilungsleitungen aus Vorlagen je Rolle, vier Phasen (vor dem ersten Tag, Tag 1, Woche 1, Monat 1), Zuständigkeit je Schritt (IT, neue Person, Pate/Patin, Führungskraft), Sprung auf die passende Seite, Fortschrittsring, Abschließen. Die neue Person sieht ihr Onboarding auf der Startseite und hakt eigene Schritte ab. Vorlagen unter *Onboarding → Vorlagen* anpassbar. Start direkt nach *Nutzer anlegen*. Migration 019.
- **Rolle Extern** (`werkbank-extern`, Gruppe `/Werkbank-Extern`, `WERKBANK_EXTERN_ROLE`) für Dienstleister: nur einzeln freigegebene Werkzeuge (*Einstellungen → Rollen*), keine Seiten, keine Abteilungs-Links. Migration 020. **Update:** `scripts/keycloak-client.mjs` erneut ausführen.
- **Konten löschen** unter *Einstellungen → Nutzer* (Bestätigung per Anmeldename; nur Konten mit Werkbank-Zugang oder in der Werkbank angelegte; eigenes Konto und letzter Admin geschützt; Werkbank-Daten der Person werden entfernt, offene Aufgaben frei). Migration 018.
- **Protokoll** ist jetzt ein Reiter unter *Einstellungen* (`/protokoll` leitet um).
- **Türtransponder** im Lager (Reiter *Transponder*): Transponder, Zutrittskarten und Schlüssel mit Schließprofil erfassen (mehrere Nummern auf einmal), an Person/Abteilung mit Ticket und optional *Rückgabe bis* ausgeben, zurücknehmen, Verlust melden (Glocke erinnert täglich bis *Gesperrt bestätigen*), überfällige Rückgaben wöchentlich, Verlauf append-only (Löschfrist `TRANSPONDER_HISTORY_DAYS`, Standard 3 Jahre), CSV-Export, Suche. Gleiche Freigabe wie *Lager*. Migration 017.
- **Abteilungs-Links**: gemeinsame Linkliste für alle Rollen unter *Links → Abteilung* und auf der Startseite; anlegen, ändern, sortieren und löschen nur Admins (`teamlink.*` im Protokoll).
- **Dokumentation mit Texteditor wie Word** statt Markdown: Formatvorlagen (Überschrift 1–4, Hinweis, Code), fett/kursiv/unterstrichen/durchgestrichen, Schriftfarbe und Hervorhebung, Ausrichtung, Listen und Checklisten mit Einzug, Tabellen (Zeilen/Spalten, Kopfzeile, Zellen verbinden), Links, Bilder (einfügen, ziehen, verkleinert eingebettet), Einfügen aus Word mit Formatierung, Wort-/Zeichenzähler. Gespeichert als geprüftes JSON (Positivliste im Backend, kein HTML), CSP unverändert. Ältere Markdown-Seiten werden automatisch übernommen. Download als Word (.doc). Migration 016, Proxy-Pfad für Seiten bis 10 MB.
- **Menüpunkt SSH** für Admins: Server suchen und mit einem Klick verbinden, *Zuletzt verbunden*, Enter verbindet mit dem ersten Treffer.
- **SSH-Terminal im Browser**: xterm.js, eigener Container `sshgw` im Netz `ssh`, Schlüssel aus dem Tresor (Tresor muss entsperrt sein), Einmal-Ticket (30 s), Host-Schlüssel beim ersten Mal bestätigen und danach fest prüfen, Algorithmen nach BSI TR-02102-4, Leerlauf-/Höchstdauer, Sitzungsliste und verschlüsselte Aufzeichnung (Transit) zum Abspielen. Nur Admins. **Update:** `scripts/init-secrets.sh` (Gateway-Token), `docker compose up -d`.
- **Patch-Stand je Server**: Agent `werkbank-patch-agent.sh` (dnf, apt, zypper) und `werkbank-patch-agent.ps1` (Windows Update) melden stündlich offene Updates, Sicherheitsupdates, Neustart nötig, Kernel; nur lesend. Token je Server (nur als Hash gespeichert), Proxy-Freigabe `AGENT_ALLOW_CIDR`, optional IP-Bindung. Hinweis in der Glocke bei alten Sicherheitsupdates oder fehlender Meldung.
- **Wartungsfenster** für Monitore: keine Benachrichtigungen, Status *Wartung*, zählt nicht in die Verfügbarkeit, optional öffentlich auf der Statusseite.
- **Dokumentation**: Markdown-Seiten in Ordnern mit Vorlagen (Infosicherheitskonzept, Betriebshandbuch, Notfallhandbuch), Vorschau, Versionen mit Wiederherstellen, Status Entwurf/Freigegeben, Prüfdatum, Upload beliebiger Dateien (Drag & Drop), Inhaltsverzeichnis, Druckansicht. Seite `doku` in der Rollenverwaltung. Migration 015.
- **Globale Suche** (Strg+K / ⌘K oder `/`): Seiten, Werkzeuge, Server, Monitore, Aufgaben, Doku, Lager, Tresor-Titel (nur Admin), je Rolle gefiltert.
- **Datei-Konverter** als Werkzeug (nur im Browser): Bilder (PNG/JPEG/WebP, Größe, Qualität), CSV ↔ JSON (Trennzeichen, Excel-tauglich), Base64/Hex/URL, Text (Kodierung, Zeilenenden), Zertifikate PEM ↔ DER.
- **Whiteboard**: Icons aus dem Symbolsatz der Werkbank einfügen (Server, Netz, Firewall, Cloud …) in drei Größen.

### Entfernt
- Design „Omarchy“ (Farbpaletten und Stil); es gibt nur noch das Werkbank-Design.

### Neu (davor)
- **Rollenverwaltung** unter *Einstellungen → Rollen*: Seiten (Aufgaben, Uptime, Server & IPs, Lager) für UHD und Abteilungsleiter je *Aus*, *Lesen* oder *Bearbeiten*, dazu die Werkzeug-Freigaben in einer Ansicht. Backend prüft jede Anfrage (Default-Deny, *Lesen* = nur GET), Abweisungen und Änderungen im Protokoll (`auth.denied` mit Seite, `role.pages`). Tresor, Protokoll und Einstellungen sind fest Admin. Auf freigegebenen Seiten bleiben Tresor-Bezüge und Statusseiten-Felder verborgen, Aufgaben löschen nur Admins. Startseite und Navigation folgen den Freigaben, Nur-Lesen-Hinweis in der Oberfläche. Migration 013 (übernimmt UHD → Lager).
- **Whiteboard dunkel**: dunkle Tafel mit hellen Strichen (Farben nur in der Anzeige umgerechnet), Umschalter in der Leiste, Export in der gewählten Ansicht.
- **Whiteboard am Tablet**: zwei Finger verschieben und zoomen, Doppeltipp bearbeitet Text/Notiz, größere Bedienelemente, kein Seiten-Scrollen beim Zeichnen.
- **Härtung weiter ausgebaut**: Kernel-Bootparameter (grubby), weitere sysctl (io_uring aus, mmap_min_addr, ARP, userfaultfd), Paketsignaturen erzwungen, `su` nur wheel, Kennwort-Historie, System-Konten ohne Shell, Home-Rechte, debug-shell maskiert. Neue Prüfungen: SSH-Details, SELinux `unconfined_service_t`, Bereich *Dateien* (world-writable, Sticky, herrenlos, SUID), sudo NOPASSWD, Container-Laufzeit, TLS 8443, offene Ports, Backup-Alter, Live-Prüfung der Keycloak-Realm-Einstellungen und des Protokoll-Checkpoints. Ansible braucht `community.general`.
- **Whiteboard** als Werkzeug: mehrere Personen zeichnen gleichzeitig auf einer Tafel (Stift, Linie, Pfeil, Rechteck, Ellipse, Text, Notizzettel, Radierer, Farben, Strichstärken, Zoom, Rückgängig/Wiederholen), Mauszeiger und Anwesenheit der anderen, Export als SVG/PNG, auch am Handy. Abgleich per Long-Polling (keine Proxy-Änderung), strenge Prüfung jedes Elements, Löschen nur durch Ersteller oder Admin. Migration 012.
- **Rolle Abteilungsleiter** (`werkbank-abteilungsleiter`, Gruppe `/Werkbank-Abteilungsleiter`, `WERKBANK_LEAD_ROLE`): eigene Startseite, nur freigegebene Werkzeuge, Links, Benachrichtigungen. In *Einstellungen → Nutzer* vergebbar. **Update:** `scripts/keycloak-client.mjs` erneut ausführen.
- **Werkzeug-Berechtigungen je Rolle** unter *Werkzeuge → Berechtigungen* (Default-Deny für UHD und Abteilungsleiter, Admins immer alles); Werkzeuge mit Server-Anteil prüft das Backend (403 + Protokoll), Änderungen protokolliert (`tool.permissions`). Feste Felder des CSV-Erstellers nur für Admins änderbar, sonst maskiert. Migration 011.
- **Härtung erweitert**: über 80 Prüfungen (jeder Kernelparameter einzeln, gesperrte Module, weitere SSH-Optionen, Crypto-Policy, Konten, Dateirechte, Docker-Daemon), neue Maßnahmen in `harden.sh`/Ansible (Shell-Timeout, cron/at nur root, Dateirechte, lokaler Anmeldehinweis, optional `LOG_SERVER` per rsyslog). Neuer Status **„nicht umgesetzt“** mit Begründung und Kompensation (u. a. GRUB-Passwort, LUKS, Partitionen, Secure Boot, USBGuard, Virenschutz, WAF, Image-Signaturen) – eigene Kachel und Filter in *Einstellungen → Härtung*, zählt nicht als Abweichung.
- **Nutzer anlegen** unter *Einstellungen → Nutzer* (Vorname, Nachname, Anmeldename, E-Mail, Werkbank-Zugang; Standard „Kein Zugang“). Temporäres Kennwort einmal angezeigt, Keycloak verlangt beim ersten Login ein eigenes, mit Zugang zusätzlich TOTP. Gegenprobe der effektiven Rollen direkt nach dem Anlegen.
- **Selbst registrierte Konten ohne Rechte**: `keycloak-client.mjs` nimmt Werkbank-Rollen/-Gruppen aus den Standardrollen/-gruppen des Realms (Selbstregistrierung des Portals bleibt), die Nutzerliste zeigt laufend, ob neue Konten automatisch etwas bekommen. `werkbank-admin-api` erhält dafür `view-realm` (nur lesend).
- **Protokoll nachvollziehbar per Hashkette**: Hash v2 über alle Felder, ID-Vergabe unter der Kettensperre, Aufbewahrungs-Anker, signierte Checkpoints (HMAC-SHA256, Schlüssel `secrets/werkbank_audit_key` außerhalb der DB), „Kette prüfen“ und Export (JSON Lines) im Protokoll, tägliche Prüfung mit Alarm in der Glocke, Offline-Prüfer `scripts/verify-audit.mjs`. Migration 010. **Update:** `scripts/init-secrets.sh` erneut ausführen (legt den Schlüssel an).
- **Aufgaben** für das Admin-Team, deutlich einfacher als ein Projektwerkzeug: vier Status (Offen, In Arbeit, Wartet, Erledigt) als **Board mit Drag & Drop** oder als **Liste**, Zuständige, Fälligkeit, Priorität, Schlagworte, Ticketnummer, Checkliste, Kommentare und Verlauf (append-only), Bezug zu Server und Monitor (Kasten „Offene Aufgaben“ in Monitor-Details und Server-Dialog), Schnellfilter (mir zugewiesen, überfällig, ohne Zuständige). Glocke bei Zuweisung, Kommentar und Fälligkeit; „Meine Aufgaben“ auf der Startseite. Nur Rolle Admin, jede Änderung im Protokoll. Migration 009 (`tasks`, `task_checklist`, `task_comments`, `task_activity`, `werkbank_people`).
- **TLS-Zertifikat hochladen** unter *Einstellungen → Zertifikat* (wie im Service-Portal): .p12/.pfx prüfen und aktivieren, der Proxy übernimmt es ohne Unterbrechung (`proxy/entrypoint/35-tls.sh`, Volume `werkbank_tls`), Rücknahme auf das Server-Zertifikat.
- Mobile Navigation scrollt bei vielen Bereichen waagerecht statt abzuschneiden.
- **Startseite** mit dem Wichtigsten: Störungen, ablaufende Zertifikate, Lager knapp, Härtungsgrad, ungelesene Meldungen, Bestand, letzte Aktivität, eigene Links. Uptime liegt jetzt unter `/uptime`. Für den UHD eine eigene Startseite (Lager, Meldungen, Links).
- **Glocke** wie im Service-Portal: Ausfälle und Wiederanläufe, ablaufende Zertifikate (30/7 Tage), Lager knapp/leer (auch UHD), Abweichungen der Server-Härtung, abgeholte oder gesperrte Freigaben (nur für die bereitstellende Person). Gelesen je Konto, optional Desktop-Hinweise, Löschung nach 90 Tagen.
- **Statusseite gestalten** unter *Einstellungen → Statusseite*: Überschrift, Einleitung, Kontakt, Hinweis-Banner (Information/Wartung/Warnung/Störung), Balken und Prozentwerte ein/aus, öffentliche Dienste mit Name, Gruppe und Reihenfolge – mit Live-Vorschau (Desktop/Handy), erst mit „Speichern“ öffentlich, protokolliert. Neue Tabelle `status_page` (Migration 008).
- **Meine Links**: persönliche Linksammlung in Gruppen statt Browser-Favoriten (nur `http(s)`, keine Zugangsdaten in der Adresse), mit frei wählbarem Symbol aus dem Symbolsatz der Werkbank, für Admins und UHD.
- **Einstellungen → Nutzer**: Werkbank-Zugang (Admin, UHD, keiner) vergeben/entziehen, Kennwort zurücksetzen (temporär, einmal angezeigt), zweiten Faktor zurücksetzen, sperren/entsperren, Sitzungen beenden. Über den neuen vertraulichen Client `werkbank-admin-api` mit minimalen Rechten (`scripts/keycloak-client.mjs` mit `WERKBANK_USER_ADMIN=1`). Nie am eigenen Konto, letzter Admin geschützt, alles protokolliert.
- **Einstellungen → Härtung**: stündlicher Bericht vom Server (`fedora-hardening/scripts/security-report.sh`, Timer `werkbank-security-report.timer`, von `harden.sh` eingerichtet) plus Prüfungen der Anwendungskonfiguration.
- **Öffentliche Statusseite** `/status` ohne Anmeldung: nur Monitore mit öffentlichem Namen, mit Status und 30 Tagesbalken, ohne Ziele, IPs oder Meldungen. Im Monitor-Formular „Auf der öffentlichen Statusseite zeigen“; im Proxy eigene Freigabe `STATUS_ALLOW_CIDR`.
- **Kopplung mit dem Service-Portal** (vorbereitet, `INTEGRATION_ENABLED=0`): Dienstkonto `servicerequest-werkbank` nur für `/api/integration/` (Proxy-Freigabe `INTEGRATION_ALLOW_CIDR`), Lagerstand lesen, per Ticket idempotent ausbuchen, im Tresor gewähltes TLS-Zertifikat abholen („Automatisch ausrollen“).
- **Zertifikate bereitstellen** für Personen ohne Konto: Einmal-Link (Schlüssel nur im #-Teil, Ende-zu-Ende verschlüsselt, Entschlüsselung im Browser) plus 8-stellige PIN über einen zweiten Weg. Formate .p12, PEM oder nur Zertifikat; Ablauf 24 h bis 7 Tage, 1–5 Abrufe, Sperre nach 5 falschen PINs, Zurückziehen, alles protokolliert. Öffentliche Abholseite `/abholen/<id>`, im Proxy eigene Freigabe `SHARE_ALLOW_CIDR`.
- **Rolle User-Help-Desk** (`werkbank-uhd`, Gruppe `/Werkbank-UHD`): sieht nur das Lager; das Backend weist alles andere per Positivliste ab.
- **Lager**: Artikel mit Seriennummer (Laptops, Monitore, Docks …) oder als Menge (Tastaturen, Mäuse, Kabel), Mindestbestand mit „Nachbestellen“, Geräte ausgeben/zurücknehmen/Reparatur/ausmustern, unveränderliches Lagerjournal.
- Netz-Übersicht: je VLAN dieselbe Servertabelle wie die Serverliste (Status, Typ, Umgebung, Betriebssystem, Zweck, Verantwortlich).
- Netz-Übersicht zeigt je VLAN/Netz alle Server darin (mit Uptime-Status), Suche über Netze, VLANs, Server und IPs, Karte „Ohne erfasstes Netz“.
- Demo-Datei: zusätzliche Tresor-Sperre standardmäßig aus (`?gesperrt` zeigt sie).
- Tresor-Sperre mit eigenem TOTP: Der Tresor muss zusätzlich zur Anmeldung mit einem Einmalcode entsperrt werden (je Konto und Sitzung, Standard 10 Minuten). Einrichtung per QR-Code, Schutz gegen Wiederverwendung, Sperre nach 5 Fehlversuchen, Zurücksetzen nur durch eine andere Person. Alles protokolliert.
- Dokumentation als Markdown und PDF: Benutzerhandbuch, Installationsanleitung, Informationssicherheitskonzept, Datenschutzkonzept, Betriebskonzept, Kryptokonzept, Rollen- und Berechtigungskonzept.
- 53 Screenshots der Oberfläche (hell, dunkel, mobil) unter `docs/screenshots/`.
- `scripts/restore.sh`: Wiederherstellung von Datenbank, Schlüsseldatei und OpenBao-Snapshot.

### Geändert
- Protokoll: Bezeichnungen für Lager-, Freigabe-, Nutzer- und Kopplungsaktionen, Filter „Lager“.
- Mobile Navigation lässt sich seitlich wischen.
- Proxy: `GET /api/vault` (Tresor-Liste) wurde vom Proxy abgewiesen; jetzt erlaubt. CI prüft die nginx-Konfiguration mit `nginx -t`.
- Die festen Felder des CSV-Erstellers (enthalten ein Sperrkennwort) werden jetzt verschlüsselt gespeichert wie Tresor-Einträge. Ist der Tresor versiegelt, bleibt die Adressliste sichtbar und der Export gesperrt.
- Backup sichert zusätzlich die AppRole-Zugangsdaten von OpenBao.

## [0.1.0] – 2026-12-13

### Neu
- Uptime-Überwachung (Ping, TCP, HTTP(S), TLS-Ablauf) mit Dashboard, Detailseite und Ereignissen.
- Server- und IP-Dokumentation: Netze mit Belegung und freien Adressen, Hosts mit fester IP, CSV-Export.
- Tresor für Kennwörter, TLS- und S/MIME-Zertifikate, SSH-Schlüssel und Notizen; Verschlüsselung über OpenBao (Transit) oder lokal (AES-256-GCM).
- OpenBao-Container mit Init- und Entsperr-Skript (Shamir 3 von 5, Root-Token widerrufen, AppRole mit minimalen Rechten).
- Werkzeuge: CSV-Ersteller, Subnetz-Rechner, chmod-Rechner, Cron-Helfer, Kennwort-Generator, Zertifikats-Decoder.
- Unveränderliches, verkettetes Protokoll.
- Anmeldung über den Keycloak des Portals, Rolle `werkbank-admin`, zweiter Faktor Pflicht.
- Demo-Modus der Oberfläche (`npm run demo`).
- Härtungsskripte für Fedora Server, verschlüsseltes Backup.
