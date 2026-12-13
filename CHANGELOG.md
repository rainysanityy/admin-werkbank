# Änderungsprotokoll

Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/).

## [Unveröffentlicht]

### Neu
- Netz-Übersicht zeigt je VLAN/Netz alle Server darin (mit Uptime-Status), Suche über Netze, VLANs, Server und IPs, Karte „Ohne erfasstes Netz“.
- Demo-Datei: zusätzliche Tresor-Sperre standardmäßig aus (`?gesperrt` zeigt sie).
- Tresor-Sperre mit eigenem TOTP: Der Tresor muss zusätzlich zur Anmeldung mit einem Einmalcode entsperrt werden (je Konto und Sitzung, Standard 10 Minuten). Einrichtung per QR-Code, Schutz gegen Wiederverwendung, Sperre nach 5 Fehlversuchen, Zurücksetzen nur durch eine andere Person. Alles protokolliert.
- Dokumentation als Markdown und PDF: Benutzerhandbuch, Installationsanleitung, Informationssicherheitskonzept, Datenschutzkonzept, Betriebskonzept, Kryptokonzept, Rollen- und Berechtigungskonzept.
- 23 Screenshots der Oberfläche (hell, dunkel, mobil) unter `docs/screenshots/`.
- `scripts/restore.sh`: Wiederherstellung von Datenbank, Schlüsseldatei und OpenBao-Snapshot.

### Geändert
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
