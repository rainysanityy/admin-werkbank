---
title: "Rollen- und Berechtigungskonzept"
subtitle: "Admin-Werkbank – Rollen, Vergabe, Rezertifizierung (BSI ORP.4)"
version: "0.1"
date: "Dezember 2026"
classification: "Intern"
audience: "IT-Leitung, ISB, Keycloak-Administration, Linux-Administration"
---

# Grundsätze

* **Least Privilege:** Jede Rolle hat nur die Rechte, die sie für ihre Aufgabe braucht.
* **Need to know:** Zugang zur Werkbank nur für Personen, die Server administrieren.
* **Funktionstrennung:** Wer den Server betreibt, kann den Tresor nicht allein entsperren.
* **Nachvollziehbarkeit:** Vergabe, Entzug und Nutzung von Rechten werden protokolliert.
* **Keine Sammelkonten:** Jede Person nutzt ihr persönliches Konto mit zweitem Faktor.

# Rollen

## Fachliche Rollen

| Rolle | Wo | Rechte |
|---|---|---|
| **Werkbank-Admin** | Realm-Rolle `werkbank-admin` (über Gruppe `/Werkbank-Admins`) | alle Funktionen der Werkbank: Uptime, Server & IPs, Tresor (anlegen, anzeigen, ändern, löschen), Werkzeuge, Protokoll lesen |
| **User-Help-Desk (UHD)** | Realm-Rolle `werkbank-uhd` (über Gruppe `/Werkbank-UHD`) | nur Lager: Artikel und Geräte anlegen, ausgeben, zurücknehmen, Journal lesen |
| Empfangende ohne Konto | keine Rolle; Einmal-Link + PIN | genau eine bereitgestellte Datei, zeitlich und in der Zahl der Abrufe begrenzt |
| Kein Zugang | alle übrigen Konten des Realms | keine; Versuche werden protokolliert |

Hat ein Konto beide Rollen, gilt Admin. Für den UHD prüft das Backend eine **Positivliste** (`/api/me`, `/api/stock/`). Alles andere wird abgewiesen und protokolliert (`auth.denied`, Grund `admin_only`), auch wenn neue Bereiche dazukommen.

## Technische Rollen

| Rolle | System | Rechte | Inhaber |
|---|---|---|---|
| `werkbank_migrator` | PostgreSQL | Eigentümer des Schemas, DDL | Migrations-Container |
| `werkbank_app` | PostgreSQL | DML auf Fachtabellen; Protokoll nur INSERT/SELECT; Löschung nur über `apply_retention` | Backend |
| `postgres` | PostgreSQL | Superuser | nur Betrieb (Backup, Notfall) |
| AppRole `werkbank` | OpenBao | nur Ver- und Entschlüsseln mit `werkbank-tresor` | Backend |
| AppRole `werkbank-backup` | OpenBao | nur Raft-Snapshot lesen | Backup-Skript |
| Root-Token | OpenBao | alles | existiert nicht dauerhaft; nur mit Quorum erzeugbar |
| Dienstkonto `werkbank` | Fedora | rootless Docker, keine Login-Shell, kein sudo | Container-Laufzeit |
| Admin-Konten | Fedora | SSH mit Schlüssel, sudo nach Härtungsvorgabe | Linux-Administration |
| Schlüsselverwahrende | OpenBao | je ein Schlüsselteil | 5 benannte Personen |

## Keycloak-Clients

| Client | Typ | Zweck |
|---|---|---|
| `werkbank-frontend` | öffentlich, PKCE S256, Redirect nur auf die Werkbank | Anmeldung im Browser |
| `werkbank-api` | nur Audience (bearer-only) | Zielgruppe der Tokens |

# Berechtigungsmatrix

| Funktion | Werkbank-Admin | UHD | Linux-Admin (Host) ohne Rolle | Schlüsselverwahrende/r ohne Rolle |
|---|---|---|---|---|
| Lager (Bestand, Geräte, Journal) | ✓ | ✓ | – | – |
| Uptime ansehen und pflegen | ✓ | – | – | – |
| Server & IPs pflegen, exportieren | ✓ | – | – | – |
| Tresor entsperren (eigenes TOTP) | ✓ (je Sitzung, 10 min) | – | – | – |
| Tresor-TOTP anderer zurücksetzen | ✓ (nie das eigene) | – | Datenbank (Notfall) | – |
| Tresor: Metadaten sehen | ✓ (nach Entsperren) | – | Datenbank (technisch) | – |
| Tresor: Geheimnis anzeigen | ✓ (protokolliert) | – | – (nur Chiffrat) | – |
| Zertifikat bereitstellen (Link + PIN), zurückziehen | ✓ (protokolliert) | – | – | – |
| CSV-Ersteller | ✓ | – | – | – |
| Protokoll lesen | ✓ | – | Datenbank (technisch) | – |
| OpenBao entsperren | – | – | – (allein nicht möglich) | ✓ (3 gemeinsam) |
| Backup/Restore | – | – | ✓ | – |

# Prozesse

## Vergabe

1. Antrag der vorgesetzten Stelle (Ticket im Service-Portal) mit Begründung.
2. Freigabe durch die IT-Leitung.
3. Prüfung, dass das Konto TOTP eingerichtet hat.
4. Aufnahme in die Gruppe `/Werkbank-Admins` durch die Keycloak-Administration.
5. Einweisung (Benutzerhandbuch, Hinweis zur Protokollierung).
6. Die Person richtet am selben Tag ihr Tresor-TOTP ein (Benutzerhandbuch, „Tresor entsperren“).

## Entzug

* Bei Wechsel der Aufgabe oder Austritt am letzten Arbeitstag: Gruppe entfernen, Sitzungen in Keycloak beenden.
* Prüfen, welche Geheimnisse die Person angezeigt hat (Protokoll, Filter `vault`), und kritische Zugangsdaten am Zielsystem ändern.
* Tresor-TOTP der Person unter „TOTP-Zugänge“ zurücksetzen.
* War die Person schlüsselverwahrend: Rekey (Kryptokonzept).

## Rezertifizierung

Halbjährlich prüft die IT-Leitung die Mitglieder von `/Werkbank-Admins`, die Liste der TOTP-Zugänge zum Tresor (keine fremden oder verwaisten Einträge) und die Liste der Schlüsselverwahrenden. Das Ergebnis wird dokumentiert.

| Datum | Prüfende Person | Mitglieder bestätigt | entzogen | Bemerkung |
|---|---|---|---|---|
| | | | | |

## Notfallzugang

Fällt Keycloak aus, ist die Werkbank nicht nutzbar. Für diesen Fall liegen die wichtigsten Zugangsdaten (Hypervisor, Domänencontroller, Keycloak-Admin, Firewall) im **Notfallumschlag** im Tresorschrank der IT-Leitung. Öffnen nur im Vier-Augen-Prinzip mit Vermerk, danach Kennwörter ändern und Umschlag erneuern.

# Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| 0.1 | Dezember 2026 | Erstfassung zu Werkbank 0.1.0 |
| 0.2 | Dezember 2026 | Rolle User-Help-Desk (Lager), Bereitstellung an Empfangende ohne Konto |
