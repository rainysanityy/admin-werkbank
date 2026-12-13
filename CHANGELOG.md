# Änderungsprotokoll

Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/).

## [Unveröffentlicht]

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
