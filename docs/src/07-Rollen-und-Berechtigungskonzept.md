---
title: "Rollen- und Berechtigungskonzept"
subtitle: "Admin-Werkbank – Rollen, Vergabe, Rezertifizierung (BSI ORP.4)"
version: "1.0"
date: "Dezember 2026"
classification: "Intern"
audience: "IT-Leitung, ISB, Keycloak-Administration, Linux-Administration"
---

# Grundsätze

* **Least Privilege:** Jede Rolle hat nur die Rechte, die sie für ihre Aufgabe braucht.
* **Need to know:** Zugang zur Werkbank nur für Personen, die Server administrieren.
* **Funktionstrennung:** Wer den Server betreibt, kann den Vault nicht allein entsperren.
* **Nachvollziehbarkeit:** Vergabe, Entzug und Nutzung von Rechten werden protokolliert.
* **Keine Sammelkonten:** Jede Person nutzt ihr persönliches Konto mit zweitem Faktor.

# Rollen

## Fachliche Rollen

| Rolle | Wo | Rechte |
|---|---|---|
| **Werkbank-Admin** | Realm-Rolle `werkbank-admin` (über Gruppe `/Werkbank-Admins`) | alle Funktionen der Werkbank: Startseite, Uptime, Server & IPs, Vault (anlegen, anzeigen, ändern, löschen), Lager, Werkzeuge, Protokoll lesen, Einstellungen (Nutzerverwaltung, Härtung, Statusseite) |
| **User-Help-Desk (UHD)** | Realm-Rolle `werkbank-uhd` (über Gruppe `/Werkbank-UHD`) | Startseite (nur Lager), Lager: Artikel und Geräte anlegen, ausgeben, zurücknehmen, Journal lesen; eigene Links, eigene Benachrichtigungen |
| **Abteilungsleiter** | Realm-Rolle `werkbank-abteilungsleiter` (über Gruppe `/Werkbank-Abteilungsleiter`, Name per `WERKBANK_LEAD_ROLE` änderbar) | Startseite (freigegebene Werkzeuge, Benachrichtigungen), Werkzeugkasten mit den für die Rolle freigegebenen Werkzeugen, eigene Links, eigene Benachrichtigungen. Kein Vault, keine Server, kein Lager, keine Einstellungen |
| Öffentlichkeit im Nutzernetz | keine Anmeldung, Proxy-Freigabe `STATUS_ALLOW_CIDR` | nur die Statusseite: öffentliche Namen, Status und Verfügbarkeit freigegebener Dienste |
| Empfangende ohne Konto | keine Rolle; Einmal-Link + PIN | genau eine bereitgestellte Datei, zeitlich und in der Zahl der Abrufe begrenzt |
| Kein Zugang | alle übrigen Konten des Realms | keine; Versuche werden protokolliert |
| **Extern** | Realm-Rolle `werkbank-extern` (über Gruppe `/Werkbank-Extern`, Name per `WERKBANK_EXTERN_ROLE` änderbar) | für Dienstleister und Partner: Startseite, eigene Links, Benachrichtigungen und **nur die einzeln freigegebenen Seiten und Werkzeuge** (Default-Deny). Nie Abteilungs-Links, Vault, Protokoll oder Einstellungen |
| vCenter (über den vCenter-Bastion) | Realm-Rolle `vcenter-admin` über Gruppe `/vCenter-Admins`; nur wenn `VCENTER_URL` gesetzt | kein Recht in der Werkbank selbst: Eintrag *vCenter* in der Navigation; den Zugriff aufs vCenter prüft der Bastion (Rolle + Kennwort + TOTP bei jeder Anmeldung). Vergabe nur an Konten mit Werkbank-Zugang |
| Service-Portal (Kopplung) | Dienstkonto `servicerequest-werkbank`, Rolle `werkbank-integration`; nur wenn `INTEGRATION_ENABLED=1` | nur `/api/integration/`: Lagerstand lesen, per Ticket ausbuchen, freigegebenes Zertifikat abholen |

Hat ein Konto mehrere Rollen, gilt die stärkste (Admin vor UHD vor Abteilungsleiter). Für UHD und Abteilungsleiter prüft das Backend je eine **Positivliste**: gemeinsam `/api/me`, `/api/home`, `/api/links`, `/api/notifications`, `/api/tools/`, `/api/whiteboards`; dazu die Seiten, die unter *Einstellungen → Rollen* freigegeben sind (siehe unten). Alles andere wird abgewiesen und protokolliert (`auth.denied`, Grund `admin_only`, `page_not_granted` oder `read_only`), auch wenn neue Bereiche dazukommen.

## Seiten-Freigaben je Rolle (Rollenverwaltung)

Unter *Einstellungen → Rollen* legt eine Admin-Person je Seite und Rolle die Stufe fest: **Aus**, **Lesen** oder **Bearbeiten** (Tabelle `page_grants`). Grundsatz **Default-Deny**: Was nicht freigegeben ist, sieht die Rolle nicht und die Schnittstelle weist es ab. Admins haben immer alles.

Für die Rolle **Extern** gilt dasselbe (Migration 024). Empfehlung: Externen nur die Seiten freigeben, die der Auftrag wirklich braucht (z. B. *Server & IPs* lesen für den Netzwerkdienstleister), bevorzugt nur *Lesen*, und die Freigabe mit dem Auftragsende wieder auf *Aus* setzen. Abteilungs-Links bleiben für Externe immer gesperrt (interne Admin-Adressen).

| Seite | Schnittstellen | Standard UHD | Standard Abteilungsleiter |
|---|---|---|---|
| Aufgaben | `/api/tasks` | Aus | Aus |
| Uptime (mit Wartungsfenstern) | `/api/monitors`, `/api/dashboard`, `/api/maintenance` | Aus | Aus |
| Server & IPs (mit Patch-Stand) | `/api/hosts`, `/api/subnets`, `/api/patches` | Aus | Aus |
| Lager | `/api/stock` | Bearbeiten | Aus |
| Dokumentation | `/api/docs` | Aus | Aus |
| Web-SSH, SSH-Sitzungen und Aufzeichnungen | `/api/ssh` | **nur Admin, nicht freigebbar** | **nur Admin, nicht freigebbar** |
| Web-RDP, RDP-Sitzungen, Zertifikate und Aufzeichnungen | `/api/rdp` | **nur Admin, nicht freigebbar** | **nur Admin, nicht freigebbar** |
| Vault, Protokoll, Einstellungen | – | **nur Admin, nicht freigebbar** | **nur Admin, nicht freigebbar** |

* **Lesen** erlaubt nur `GET`/`HEAD`; jede ändernde Anfrage wird mit 403 (`read_only`) abgewiesen und protokolliert. Die Oberfläche blendet die Bearbeiten-Knöpfe aus und zeigt einen Hinweis.
* Auch auf freigegebenen Seiten bleiben Admin-Daten verborgen: Vault-Einträge an Servern und im Zertifikatsüberblick, die Felder der öffentlichen Statusseite an Monitoren. Aufgaben und Doku-Seiten löschen darf nur eine Admin-Person; Agent-Token für den Patch-Stand ausstellen oder widerrufen ebenfalls.
* Die globale Suche (`/api/search`) liefert je Rolle nur Treffer aus freigegebenen Seiten; Vault-Einträge findet sie nur für Admins, Geheimnisse nie.
* „Zuständig“ in den Aufgaben kann nur werden, wer Admin ist oder eine Rolle mit *Aufgaben: Bearbeiten* hat. Lager-Hinweise der Glocke gehen an Rollen mit Lager-Freigabe.
* Vault, Protokoll und Einstellungen sind fest an Admins gebunden (Funktionstrennung, ORP.4.A2); sie erscheinen in der Liste nur zur Information.
* Jede Änderung wird protokolliert (`role.pages`, z. B. `uptime|lead: aus → read`) und wirkt nach spätestens 15 Sekunden. Die Härtungsübersicht zeigt die aktuellen Freigaben als Hinweis.

## Werkzeug-Freigaben je Rolle

Unter *Werkzeuge → Berechtigungen* legt eine Admin-Person fest, welche Werkzeuge UHD und Abteilungsleiter nutzen dürfen (Tabelle `tool_grants`). Grundsatz **Default-Deny**: ohne Freigabe sieht die Rolle das Werkzeug nicht. Admins haben immer alle Werkzeuge.

* **Werkzeuge mit Server-Anteil** (CSV-Ersteller, Whiteboard, Zertifikat lesen) prüft das Backend bei jedem Aufruf; fehlt die Freigabe, antwortet es mit 403 und protokolliert `auth.denied` (Grund `tool_not_granted`).
* **Reine Browser-Werkzeuge** (Subnetz-, chmod-, Cron-Rechner, Kennwortgenerator, Datei-Konverter) rechnen nur im Browser und verarbeiten keine Daten der Werkbank; hier blendet die Freigabe sie nur aus.
* Die Felder des CSV-Erstellers (fester Inhalt der Zeilen) ändert nur eine Admin-Person; anderen Rollen zeigt die Werkbank sie maskiert.
* Jede Änderung wird protokolliert (`tool.permissions`, mit hinzugefügten und entzogenen Freigaben). Änderungen wirken nach spätestens 15 Sekunden.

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
| `werkbank-admin-api` | vertraulich, nur Service-Account (optional) | Nutzerverwaltung. Rechte aus `realm-management`: nur `query-users`, `view-users`, `query-groups`, `manage-users`. Keine Realm-, Client-, Rollen- oder Gruppenverwaltung |
| `servicerequest-werkbank` | vertraulich, nur Service-Account (optional) | Kopplung mit dem Service-Portal, Rolle `werkbank-integration` |

# Berechtigungsmatrix

Spalte „UHD“ gilt für Werkzeuge, Startseite, Links und Benachrichtigungen ebenso für **Abteilungsleiter**; Lager ist nur dem UHD erlaubt, Abteilungsleiter sehen es nicht.

| Funktion | Werkbank-Admin | UHD | Linux-Admin (Host) ohne Rolle | Schlüsselverwahrende/r ohne Rolle |
|---|---|---|---|---|
| Lager (Bestand, Geräte, Prognose, Journal) | ✓ | ✓ | – | – |
| Lager: Gerät löschen (mit Grund), Übernahmeprotokoll mit Unterschrift erfassen und ansehen | ✓ | ✓ (mit Freigabe *Lager: Bearbeiten*; *Lesen* = Protokolle nur ansehen) | – | – |
| Türtransponder ansehen, erfassen, ausgeben, zurücknehmen, Verlust melden | ✓ | ✓ (mit Freigabe *Lager*; *Lesen* = nur ansehen) | Datenbank (technisch) | – |
| Transponder löschen (nicht ausgegeben/verloren) | ✓ (protokolliert) | – | – | – |
| Transponder-Verlauf ändern oder löschen | – (append-only, Löschfrist automatisch) | – | – | – |
| Aufgaben ansehen, anlegen, ändern, kommentieren, verschieben | ✓ | – | Datenbank (technisch) | – |
| Aufgabe übernehmen bzw. zuweisen | ✓ (nur an Personen mit Admin-Zugang, die sich angemeldet haben) | – | – | – |
| Aufgabe löschen (mit Kommentaren und Verlauf) | ✓ (protokolliert) | – | – | – |
| Kommentare und Verlauf ändern oder löschen | – (append-only) | – | – | – |
| Uptime ansehen und pflegen | ✓ | – | – | – |
| Wartungsfenster planen, beenden | ✓ | wenn *Uptime: Bearbeiten* | – | – |
| Patch-Stand ansehen | ✓ | wenn *Server & IPs* freigegeben | – | – |
| Server-Steckbrief ansehen | ✓ (alle Abschnitte) | wenn *Server & IPs* freigegeben; Uptime, Aufgaben, Doku nur mit deren Freigabe; Sitzungen und Zertifikate nie | – | – |
| Zertifikats-Ablauf (Vault, TLS-Prüfungen, RDP) | ✓ (ohne Vault-Entsperrung, nur öffentliche Daten) | – | – | – |
| Patch-Agent-Token ausstellen / widerrufen | ✓ (protokolliert) | – | Agent einrichten (root/Administrator) | – |
| Web-SSH-Terminal öffnen (Schlüssel aus dem Vault) | ✓ nur mit **eigenen** SSH-Schlüsseln (selbst hochgeladen; Vault entsperrt, protokolliert, aufgezeichnet) | – | – | – |
| SSH auf mehreren Servern (bis 10 gleichzeitig) | ✓ wie Web-SSH je Server; Lauf protokolliert (`ssh.batch.run`), riskante Befehle nur mit Bestätigung | – | – | – |
| Remotedesktop öffnen (Kennwort aus dem Vault), RDP-Zertifikat bestätigen | ✓ (Vault entsperrt, protokolliert, aufgezeichnet; Zertifikatswechsel an alle Admins gemeldet) | – | – | – |
| RDP-Kennwort im Vault anzeigen | ✗ für niemanden (nach erster RDP-Nutzung oder Sperre; nur das RDP-Gateway erhält es) | – | – | – |
| RDP-Zugang sehen und nutzen | ✓ nur eigene (Besitz wie SSH-Schlüssel; fremde unsichtbar) | – | – | – |
| Reihenfolge und Favoriten auf SSH-/RDP-Startseite | ✓ nur für das eigene Konto | – | – | – |
| SSH-Aufzeichnungen abspielen, Host-Schlüssel zurücksetzen | ✓ (protokolliert) | – | – | – |
| Dokumentation lesen | ✓ | wenn *Dokumentation: Lesen* | Datenbank (technisch) | – |
| Dokumentation schreiben, hochladen, freigeben | ✓ | wenn *Dokumentation: Bearbeiten* | – | – |
| Doku-Seite löschen | ✓ (protokolliert) | – | – | – |
| Globale Suche | ✓ | nur freigegebene Seiten | – | – |
| Server & IPs pflegen, exportieren | ✓ | – | – | – |
| Vault entsperren (eigenes TOTP) | ✓ (je Sitzung, 10 min) | – | – | – |
| Vault-TOTP anderer zurücksetzen | ✓ (nie das eigene) | – | Datenbank (Notfall) | – |
| Vault: Metadaten sehen | ✓ (nach Entsperren) | – | Datenbank (technisch) | – |
| Vault: Geheimnis anzeigen | ✓ (protokolliert) | – | – (nur Chiffrat) | – |
| Vault-Hygiene (alte und mehrfache Kennwörter, nur Namen) | ✓ (Vault entsperrt, ohne fremde RDP-Zugänge, protokolliert `vault.hygiene.check`) | – | – | – |
| Zertifikat bereitstellen (Link + PIN), zurückziehen | ✓ (protokolliert) | – | – | – |
| CSV-Ersteller (Zeilen erzeugen) | ✓ | wenn freigegeben | – | – |
| CSV-Ersteller: feste Felder ändern | ✓ | – | – | – |
| Whiteboard: Tafeln ansehen, anlegen, gemeinsam zeichnen | ✓ | wenn freigegeben | Datenbank (technisch) | – |
| Whiteboard: Tafel löschen | ✓ (alle) | nur selbst angelegte (wenn freigegeben) | – | – |
| Browser-Werkzeuge (Subnetz, chmod, Cron, Kennwort, Zertifikat lesen, Datei-Konverter) | ✓ | wenn freigegeben | – | – |
| Werkzeug-Freigaben je Rolle festlegen | ✓ (protokolliert) | – | – | – |
| Startseite (je Konto anpassbar: Reihenfolge, Breite, ausblenden) | ✓ (alles) | ✓ (UHD: Lager; Abteilungsleiter: freigegebene Werkzeuge; Benachrichtigungen) | – | – |
| Eigene Links | ✓ (nur eigene) | ✓ (nur eigene) | Datenbank (technisch) | – |
| Abteilungs-Links lesen | ✓ | ✓ (alle Rollen) | – | – |
| Abteilungs-Links anlegen, ändern, löschen | ✓ (protokolliert) | – | – | – |
| Benachrichtigungen (je Konto entfernen) | Uptime, Zertifikate, Lager, Härtung, eigene Freigaben, eigene Aufgaben (zugewiesen, kommentiert, fällig) | Lager | – | – |
| Nutzer: Werkbank-Zugang vergeben/entziehen | ✓ (nie das eigene Konto; letzter Admin geschützt) | – | – | – |
| Nutzer: Konto endgültig löschen | ✓ (Bestätigung per Anmeldename; nur Konten mit Werkbank-Zugang oder in der Werkbank angelegte; nie das eigene, nie der letzte Admin; protokolliert `user.delete`) | – | – | – |
| Onboarding: starten, abhaken, Vorlagen pflegen | ✓ (protokolliert `onboarding.*`) | eigene Schritte im eigenen Onboarding abhaken (alle Rollen) | – | – |
| Seiten und Werkzeuge für Externe | ✓ freigeben | Extern: nur freigegebene Seiten und Werkzeuge | – | – |
| Nutzer: Kennwort/2FA zurücksetzen, sperren, abmelden | ✓ (nur Konten mit Werkbank-Zugang, nie das eigene) | – | – | – |
| Härtungsübersicht | ✓ (lesen) | – | erzeugt den Bericht (root-Timer) | – |
| Monitor auf öffentlicher Statusseite zeigen | ✓ | – | – | – |
| Statusseite gestalten (Texte, Hinweis, Reihenfolge, Vorschau) | ✓ | – | – | – |
| TLS-Zertifikat der Werkbank hochladen / zurücknehmen | ✓ (protokolliert) | – | `proxy/certs` auf dem Host | – |
| Protokoll lesen | ✓ | – | Datenbank (technisch) | – |
| OpenBao entsperren | – | – | – (allein nicht möglich) | ✓ (3 gemeinsam) |
| Backup/Restore | – | – | ✓ | – |

# Prozesse

## Vergabe

1. Antrag der vorgesetzten Stelle (Ticket im Service-Portal) mit Begründung.
2. Freigabe durch die IT-Leitung.
3. Prüfung, dass das Konto TOTP eingerichtet hat.
4. Konto bei Bedarf unter *Einstellungen → Nutzer → Nutzer anlegen* erzeugen (Standard: *Kein Zugang*; temporäres Kennwort persönlich übergeben). Zugang unter *Einstellungen → Nutzer* durch eine Werkbank-Admin-Person (setzt die Gruppe `/Werkbank-Admins`, `/Werkbank-UHD` bzw. `/Werkbank-Abteilungsleiter`; ohne TOTP wird die Einrichtung bei der nächsten Anmeldung erzwungen). Ohne Nutzerverwaltung: Gruppe in Keycloak setzen.
5. vCenter-Zugang (falls benötigt und gesondert beantragt): unter *Einstellungen → Nutzer*, Spalte *vCenter*. Nur für Konten mit Werkbank-Zugang; die TOTP-Einrichtung wird erzwungen. Protokoll `user.vcenter_grant`.
6. Einweisung (Benutzerhandbuch, Hinweis zur Protokollierung).
7. Die Person richtet am selben Tag ihr Vault-TOTP ein (Benutzerhandbuch, „Vault entsperren“).

## Neue und selbst registrierte Konten

Neue Konten haben **keinen** Werkbank-Zugang – egal ob in der Werkbank angelegt oder im Service-Portal selbst registriert (die Selbstregistrierung ist eine Funktion des Portals und bleibt dort). Zugang entsteht ausschließlich durch die Mitgliedschaft in `/Werkbank-Admins`, `/Werkbank-UHD` bzw. `/Werkbank-Abteilungsleiter`, die nur eine Werkbank-Admin-Person vergibt (Default-Deny im Backend). Absicherung:

* `scripts/keycloak-client.mjs` entfernt Werkbank-Rollen aus der Standardrolle `default-roles-<realm>` und Werkbank-Gruppen aus den Standardgruppen.
* *Einstellungen → Nutzer* prüft das laufend (Recht `view-realm`, nur lesend) und warnt rot bei Abweichung.
* Beim Anlegen prüft die Werkbank die **effektiven** Rollen des neuen Kontos; mehr als vergeben → Warnung und Protokolleintrag `user.create` mit Ergebnis *failure*.

## Entzug

* Bei Wechsel der Aufgabe oder Austritt am letzten Arbeitstag: unter *Einstellungen → Nutzer* den Zugang auf *Kein Zugang* setzen (beendet die Sitzungen sofort). Das entzieht auch den vCenter-Zugang (`/vCenter-Admins`); eine offene Sitzung am vCenter-Bastion endet bei der nächsten Erneuerung (höchstens 4 Minuten).
* Nur den vCenter-Zugang entziehen: Spalte *vCenter* abwählen (Protokoll `user.vcenter_revoke`, Sitzungen werden beendet).
* Prüfen, welche Geheimnisse die Person angezeigt hat (Protokoll, Filter `vault`), und kritische Zugangsdaten am Zielsystem ändern.
* Vault-TOTP der Person unter „TOTP-Zugänge“ zurücksetzen.
* War die Person schlüsselverwahrend: Rekey (Kryptokonzept).

## Kennwort und zweiter Faktor (Helpdesk)

* Identität vorher sicher prüfen (Rückruf über die bekannte Nummer oder persönlich). Nie auf Zuruf per E-Mail.
* Das temporäre Kennwort persönlich oder telefonisch weitergeben, nicht per E-Mail oder Chat.
* Das eigene Konto kann niemand selbst zurücksetzen; dafür ist immer eine zweite Admin-Person nötig (Vier-Augen-Prinzip).
* Jede Aktion steht im Protokoll (`user.create`, `user.password_reset`, `user.otp_reset`, `user.disable`, `user.access`, `user.delete`).
* **Austritt bzw. Auftragsende:** Zugang entziehen oder Konto löschen. Löschen wirkt auch im Service-Portal (gemeinsames Keycloak); bei nur vorübergehender Abwesenheit sperren.
* **Eintritt:** Nach dem Anlegen das **Onboarding intern** der Rolle starten; es enthält Verpflichtung, 2FA, Einweisung und Feedback als Schritte.

## Rezertifizierung

**Quartalsweise Zugriffsüberprüfung (ab Dezember 2026):** Unter *Sicherheit → Zugriffsprüfung* legt ein Admin je Quartal eine Überprüfung an. Die Werkbank liest dafür nur lesend aus Keycloak, wer in welcher Gruppe ist und welche Realm-Rolle direkt hat (Werkbank- und Portal-Rollen liegen im gemeinsamen Realm), dazu Keycloak-Adminrechte (`realm-management`), soweit sie über Gruppen vergeben sind. Je Person wird *bleibt* oder *entziehen* mit Bemerkung entschieden; abschließen geht erst, wenn alle entschieden sind, danach ist die Liste unveränderlich. Das PDF mit Ankreuzfeldern, Werkbank-Rollenrechten und Unterschriften ist der Nachweis (ORP.4.A2/A8, NIST AC-2(3), AC-6(7)). Entzüge setzt der Admin in *Einstellungen → Nutzer*, im Portal bzw. in Keycloak um. Die Werkbank bekommt dafür **kein** zusätzliches Recht: `view-clients` wird bewusst nicht vergeben, weil es Client-Secrets lesbar machen würde; direkt (nicht über eine Gruppe) zugewiesene Keycloak-Adminrechte sind deshalb in der Liste als „nicht prüfbar“ vermerkt und werden in der Keycloak-Konsole geprüft.

Halbjährlich prüft die IT-Leitung die Mitglieder von `/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter` und `/Werkbank-Extern` (Externe: läuft der Auftrag noch?), die Seiten- und Werkzeug-Freigaben je Rolle, die Auswahlliste „Zuständig“ der Aufgaben (Tabelle `werkbank_people`), die Liste der TOTP-Zugänge zum Vault (keine fremden oder verwaisten Einträge) und die Liste der Schlüsselverwahrenden. Das Ergebnis wird dokumentiert.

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
| 0.3 | Dezember 2026 | Nutzerverwaltung (Client `werkbank-admin-api`), Startseite, Links, Benachrichtigungen, Härtungsübersicht, öffentliche Statusseite, Kopplung mit dem Service-Portal |
| 0.4 | Dezember 2026 | Aufgabenverwaltung (Board, Liste, Kommentare, Verlauf), TLS-Zertifikat per Oberfläche hochladen |
| 0.5 | Dezember 2026 | Nutzer anlegen, selbst registrierte Konten ohne Werkbank-Rechte, Protokoll als Hashkette |
| 0.6 | Dezember 2026 | Rolle Abteilungsleiter, Werkzeug-Freigaben je Rolle (Default-Deny), Whiteboard |
| 0.7 | Dezember 2026 | Rollenverwaltung: Seiten-Freigaben je Rolle (Aus/Lesen/Bearbeiten), Vault/Protokoll/Einstellungen fest Admin |
| 0.8 | Dezember 2026 | Seite Dokumentation, Wartungsfenster und Patch-Stand in bestehenden Freigaben, Web-SSH nur Admin, globale Suche, Datei-Konverter |
| 0.9 | Dezember 2026 | Türtransponder unter der Freigabe *Lager*, Abteilungs-Links (lesen alle, ändern Admins) |
| 1.0 | Dezember 2026 | Web-RDP nur Admin (nicht freigebbar) |
| 1.0 | Dezember 2026 | Rolle Extern (nur einzelne Werkzeuge), Konten löschen, Onboarding je Rolle, Protokoll unter Einstellungen |
| 1.1 | Dezember 2026 | Seite *Sicherheit* nur Admin (nicht freigebbar); quartalsweise Zugriffsüberprüfung für Werkbank, Portal und Keycloak mit PDF-Nachweis |
| 1.1 | Dezember 2026 | Rolle Extern: Seiten wie bei UHD und Abteilungsleitern freigebbar (Aus/Lesen/Bearbeiten) |
| 1.2 | Dezember 2026 | Server-Steckbrief (Abschnitte je Freigabe), Zertifikats-Ablauf, SSH auf mehreren Servern, Vault-Hygiene (nur Admins) |
