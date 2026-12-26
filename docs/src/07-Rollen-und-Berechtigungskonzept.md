---
title: "Rollen- und Berechtigungskonzept"
subtitle: "Admin-Werkbank – Rollen, Vergabe, Rezertifizierung (BSI ORP.4)"
version: "3.8"
date: "Dezember 2026"
classification: "Intern"
audience: "IT-Leitung, ISB, Keycloak-Administration, Linux-Administration"
---

# Grundsätze

* **Least Privilege:** Jede Rolle hat nur die Rechte, die sie für ihre Aufgabe braucht.
* **Need to know:** Zugang zur Werkbank nur für Personen, die ihn für ihre Aufgabe brauchen: Administration, User-Help-Desk, Abteilungsleitung und einzelne Externe. Jede Rolle außer Admin sieht nur, was ausdrücklich freigegeben ist.
* **Funktionstrennung:** Wer den Server betreibt, kann den Vault nicht allein entsperren.
* **Nachvollziehbarkeit:** Vergabe, Entzug und Nutzung von Rechten werden protokolliert.
* **Keine Sammelkonten:** Jede Person nutzt ihr persönliches Konto mit zweitem Faktor.

# Rollen

## Fachliche Rollen

| Rolle | Wo | Rechte |
|---|---|---|
| **Werkbank-Admin** | Realm-Rolle `werkbank-admin` (über Gruppe `/Werkbank-Admins`) | alle Funktionen der Werkbank, darunter als einzige Rolle Remote Access (SSH, RDP), Vault, Sicherheit und Einstellungen (Nutzer, Rollen, Protokoll, Härtung, Statusseite, Zertifikat) |
| **User-Help-Desk (UHD)** | Realm-Rolle `werkbank-uhd` (über Gruppe `/Werkbank-UHD`, Name per `WERKBANK_UHD_ROLE` änderbar) | Startseite, eigene Links, Abteilungs-Links (lesen), eigene Benachrichtigungen und **nur die freigegebenen Seiten und Werkzeuge** (Default-Deny). Vorgabe nach der Installation: *Lager: Bearbeiten* (Artikel und Geräte anlegen, ausgeben, zurücknehmen, Journal lesen) |
| **Abteilungsleiter** | Realm-Rolle `werkbank-abteilungsleiter` (über Gruppe `/Werkbank-Abteilungsleiter`, Name per `WERKBANK_LEAD_ROLE` änderbar) | wie UHD, aber ohne Vorgabe: zunächst nur Startseite, Links und Benachrichtigungen. Gedacht für *Besprechungen*, *Anwesenheit & Vertretung* und einzelne Werkzeuge, die eine Admin-Person freigibt |
| **Extern** | Realm-Rolle `werkbank-extern` (über Gruppe `/Werkbank-Extern`, Name per `WERKBANK_EXTERN_ROLE` änderbar) | für Dienstleister und Partner: Startseite, eigene Links, Benachrichtigungen und **nur die einzeln freigegebenen Seiten und Werkzeuge** (Default-Deny). Nie Abteilungs-Links, Vault, Protokoll oder Einstellungen |
| Oberflächen hinter dem vCenter-Bastion (vCenter, ISP, ISP Plus, Proxy …) | je Oberfläche eine Gruppe `/Bastion/<name>`; die Elterngruppe `/Bastion` trägt die Realm-Rolle `bastion-zugang`. Nur wenn `BASTION_URL` gesetzt | kein Recht in der Werkbank selbst: der Menüpunkt *Infrastruktur* zeigt nur die freigegebenen Oberflächen; den Zugriff prüft der Bastion je Oberfläche (Gruppe + Kennwort + TOTP bei jeder Anmeldung, sonst Seite „Kein Zugang zu dieser Oberfläche“). Vergabe je Oberfläche, einzeln je Person oder je Rolle, nur an Konten mit Werkbank-Zugang |
| Service-Portal (Kopplung) | Dienstkonto `servicerequest-werkbank`, Rolle `werkbank-integration`; nur wenn `INTEGRATION_ENABLED=1` | nur `/api/integration/`: Lagerstand lesen, per Ticket ausbuchen, zu einem Ticket und zur antragstellenden Person die ausgegebenen Geräte lesen, Tage mit Fehlzeiten ohne Art oder Grund lesen, freigegebenes Zertifikat abholen |
| Öffentlichkeit im Nutzernetz | keine Anmeldung, Proxy-Freigabe `STATUS_ALLOW_CIDR` | nur die Statusseite: öffentliche Namen, Status und Verfügbarkeit freigegebener Dienste |
| Empfangende ohne Konto | keine Rolle; Einmal-Link + PIN | genau eine bereitgestellte Datei, zeitlich und in der Zahl der Abrufe begrenzt |
| Kein Zugang | alle übrigen Konten des Realms | keine; Versuche werden protokolliert |

Hat ein Konto mehrere Rollen, gilt die stärkste (Admin vor UHD vor Abteilungsleiter vor Extern). Vault, Protokoll, Einstellungen, Sicherheit, SSH und Remote Desktop bekommt keine dieser drei Rollen, auch nicht per Freigabe.

Für UHD, Abteilungsleiter und Externe prüft das Backend bei jeder Anfrage eine **Positivliste**. Fest erlaubt sind `/api/me`, `/api/home`, `/api/links`, `/api/notifications`, `/api/search`, das eigene Onboarding (`/api/onboarding/mine`) sowie als Tür zu den Werkzeugen `/api/tools/` und `/api/whiteboards`; welches Werkzeug eine Rolle wirklich nutzen darf, entscheidet die Werkzeug-Freigabe. UHD und Abteilungsleiter lesen außerdem die Abteilungs-Links (`/api/team-links`), Externe nicht. Dazu kommen die Seiten, die unter *Einstellungen → Rollen* freigegeben sind. Alles andere wird abgewiesen und protokolliert (`auth.denied`, Grund `admin_only`, `page_not_granted`, `read_only` oder `tool_not_granted`), auch wenn neue Bereiche dazukommen.

## Seiten-Freigaben je Rolle (Rollenverwaltung)

Unter *Einstellungen → Rollen* legt eine Admin-Person je Seite und Rolle die Stufe fest: **Aus**, **Lesen** oder **Bearbeiten** (Tabelle `page_grants`). Grundsatz **Default-Deny**: Was nicht freigegeben ist, sieht die Rolle nicht und die Schnittstelle weist es ab. Admins haben immer alles. Jede Änderung wird protokolliert (`role.pages`, z. B. `uptime|lead: aus → read`) und wirkt nach spätestens 15 Sekunden. Die Härtungsübersicht zeigt die aktuellen Freigaben als Hinweis.

### Freigebbare Seiten

| Seite | Schnittstellen | Vorgabe UHD | Vorgabe Abteilungsleiter | Vorgabe Extern |
|---|---|---|---|---|
| Aufgaben | `/api/tasks` | Aus | Aus | Aus |
| Uptime (mit Wartungsfenstern) | `/api/monitors`, `/api/dashboard`, `/api/maintenance` | Aus | Aus | Aus |
| Server & IPs (mit Patch-Stand im Server-Steckbrief) | `/api/hosts`, `/api/subnets`, `/api/patches` | Aus | Aus | Aus |
| Lager (mit Türtranspondern) | `/api/stock` | Bearbeiten | Aus | Aus |
| Dokumentation | `/api/docs` | Aus | Aus | Aus |
| Zertifikats-Ablauf (nur *Aus* oder *Lesen*) | `/api/certs` | Aus | Aus | Aus |
| Onboarding intern | `/api/onboarding`, `/api/onboarding-templates` | Aus | Aus | Aus |
| Besprechungen | `/api/meetings` | Aus | Aus | Aus |
| Anwesenheit & Vertretung | `/api/team-calendar` | Aus | Aus | Aus |
| Offboarding | `/api/offboarding`, `/api/offboarding-template` | Aus | Aus | Aus |

* **Lesen** erlaubt nur `GET`/`HEAD`; jede ändernde Anfrage wird mit 403 (`read_only`) abgewiesen und protokolliert. Die Oberfläche blendet die Bearbeiten-Knöpfe aus und zeigt einen Hinweis.
* Auch auf freigegebenen Seiten bleiben Admin-Daten verborgen: Vault-Einträge an Servern und im Zertifikatsüberblick, die Felder der öffentlichen Statusseite an Monitoren. Aufgaben und Doku-Seiten löschen darf nur eine Admin-Person; Agent-Token für den Patch-Stand ausstellen oder widerrufen ebenfalls.
* Die globale Suche (`/api/search`) liefert je Rolle nur Treffer aus freigegebenen Seiten; Vault-Einträge findet sie nur für Admins, Geheimnisse nie.
* „Zuständig“ in den Aufgaben kann nur werden, wer Admin ist oder eine Rolle mit *Aufgaben: Bearbeiten* hat; eine Aufgabe kann mehrere Zuständige haben. Der Knopf *Anwesenheit einblenden* über den Aufgaben erscheint nur mit der Freigabe *Anwesenheit & Vertretung*. Lager-Hinweise der Glocke gehen an Rollen mit Lager-Freigabe. Die Glocke für Härtung, Anmeldungen, Zertifikate und die Quartalserinnerung geht nur an Admins.
* Den Patch-Stand eines einzelnen Servers sehen Rollen mit *Server & IPs* im Server-Steckbrief; die Übersicht *Sicherheit → Patch-Stand* sehen nur Admins.

Vier Seiten enthalten Angaben über Personen; die Oberfläche markiert sie:

* *Zertifikats-Ablauf* enthält keine Geheimnisse (Name, Aussteller, Server, Ablaufdatum) und kann nur gelesen werden. Verweise in den Vault erscheinen nur für Admins.
* *Onboarding intern* enthält Namen, Startdatum und Notizen neuer Kolleginnen und Kollegen. Löschen bleibt Admins vorbehalten.
* *Besprechungen* und *Anwesenheit & Vertretung* sind Werkzeuge für die Leitungsebene. Beide sind personenbezogen (Teilnahme je Person; Abwesenheiten und Erreichbarkeit in der Rufbereitschaft).
* *Offboarding* ist personenbezogen (Austritt, letzter Tag, was die Person noch hat). Wer es lesen darf, sieht Geräte, Transponder, Aufgaben, Doku-Titel (nur aus sichtbaren Ordnern), Vertretungen und den Konto-Status der Person; **Vault-Einträge nur als Anzahl**, Namen sehen nur Admins. **Übertragen** an die Nachfolge braucht zusätzlich *Aufgaben: Bearbeiten* bzw. *Dokumentation: Bearbeiten* (Prüfung im Backend). **Konto sperren** bleibt Admins vorbehalten (gleiche Schnittstelle wie *Einstellungen → Nutzer*). Die Nachfolge muss ein Konto mit Werkbank-Zugang sein; Aufgaben übernimmt nur, wer Aufgaben bearbeiten darf.

### Nicht freigebbare Bereiche

Diese Bereiche sind fest an Admins gebunden (Funktionstrennung, ORP.4.A2). In der Liste unter *Einstellungen → Rollen* stehen sie nur zur Information, mit Begründung.

| Bereich | Schnittstellen | Warum nur Admins |
|---|---|---|
| Vault | – | Geheimnisse; die Entsperrung mit persönlichem TOTP und OpenBao ist nur für Admins vorgesehen |
| Protokoll | – | enthält alle Aktionen aller Personen (personenbezogen, Revision) |
| Einstellungen | – | Nutzer, Rollen, Zertifikat: Wer hier ändern darf, kann sich selbst mehr Rechte geben |
| Sicherheit (Server-Härtung, Patch-Stand-Übersicht, Anmeldungen, Zugriffsprüfung, Honeypot, SSH-/RDP-Sitzungen) | `/api/security`, `/api/access-reviews` | zeigt Anmeldungen mit Konto und Quell-IP, alle Gruppen und Rollen aus Keycloak, die Schwachstellen der Server und die Sitzungsaufzeichnungen |
| Web-SSH (auch Mehrere Server), SSH-Sitzungen und Aufzeichnungen | `/api/ssh` | eine Sitzung braucht einen **eigenen** SSH-Schlüssel im Vault, und der Vault ist nur für Admins vorgesehen |
| Web-RDP, RDP-Sitzungen, Zertifikate und Aufzeichnungen | `/api/rdp` | eine Sitzung braucht eigene RDP-Zugangsdaten im Vault |

### Externe

Für die Rolle **Extern** gelten dieselben Stufen. Empfehlung: Externen nur die Seiten freigeben, die der Auftrag wirklich braucht (z. B. *Server & IPs* lesen für den Netzwerkdienstleister), bevorzugt nur *Lesen*, und die Freigabe mit dem Auftragsende wieder auf *Aus* setzen. Abteilungs-Links bleiben für Externe immer gesperrt (interne Admin-Adressen).

### Vault je Dienststelle

Die Trennung der Werkbank nach Dienststellen ist zurückgestellt und ausgeschaltet (`SITES_ENABLED`, Vorgabe aus). Im Vault wirkt eine früher gespeicherte Zuordnung trotzdem weiter: Sind Admins in der Datenbank verschiedenen Dienststellen zugeordnet, sehen und nutzen sie nur die Vault-Einträge ihrer Dienststelle, auch in Suche, Zertifikats-Ablauf, Glocke und Honeypot-Liste. Admins ohne Zuordnung gehören zur Haupt-Dienststelle. Verliert eine Dienststelle ihre letzte Admin-Person, fallen ihre Einträge an die Haupt-Dienststelle. Das Protokoll sehen Admins der Haupt-Dienststelle vollständig, einschließlich der Namen aller Einträge; für die übrigen fehlen fremde Vault-Vorgänge, der Export ist für sie gesperrt. In einer neu installierten Werkbank gibt es keine Zuordnungen, dort sehen alle Admins alle Einträge.

## Bastion je Rolle

Unter *Einstellungen → Rollen → Bastion* gibt eine Admin-Person Oberflächen am vCenter-Bastion für UHD, Abteilungsleiter oder Extern frei (Vorgabe *Aus*).

* **Wirkung:** Die Werkbank nimmt alle Personen der Rolle in `/Bastion/<name>` auf. Menüpunkt und Zugriff am Bastion hängen an derselben Gruppe, beides stimmt also immer überein.
* **Herkunft:** `bastion_role_members` hält fest, was über eine Rolle kam. Abschalten, Rollenwechsel und *Kein Zugang* entziehen genau das; einzeln vergebene Rechte bleiben (außer bei *Kein Zugang*).
* **Admins** sind ausgenommen und bekommen Oberflächen nur einzeln durch eine andere Admin-Person. Wer selbst Mitglied einer Rolle ist, kann ihr nichts freigeben.
* **Abgleich** nach jeder Änderung und alle fünf Minuten. Wer eine Person direkt in Keycloak aus der Gruppe nimmt, muss auch die Rollenfreigabe abschalten, sonst wird sie wieder eingetragen.
* **Protokoll:** `role.infrastructure` (Vorgabe), `user.bastion_grant` und `user.bastion_revoke` je Person mit `via: rolle`. Der Nachweis der Zugriffsprüfung listet die Freigaben je Rolle.
* **Empfehlung:** vCenter und Sicherungssysteme nur einzeln vergeben; je Rolle nur, was wirklich alle brauchen.

## Werkzeug-Freigaben je Rolle

Unter *Werkzeuge → Berechtigungen* legt eine Admin-Person fest, welche Werkzeuge UHD, Abteilungsleiter und Externe nutzen dürfen (Tabelle `tool_grants`). Grundsatz **Default-Deny**: ohne Freigabe sieht die Rolle das Werkzeug nicht. Admins haben immer alle Werkzeuge.

* **Werkzeuge mit Server-Anteil** (CSV-Ersteller, Whiteboard, Zertifikat auslesen) prüft das Backend bei jedem Aufruf; fehlt die Freigabe, antwortet es mit 403 und protokolliert `auth.denied` (Grund `tool_not_granted`).
* **Reine Browser-Werkzeuge** (Firewall-Antrag) arbeiten nur im Browser und verarbeiten keine Daten der Werkbank; hier blendet die Freigabe sie nur aus.
* Die Felder des CSV-Erstellers (fester Inhalt der Zeilen) ändert nur eine Admin-Person; anderen Rollen zeigt die Werkbank sie maskiert.
* Jede Änderung wird protokolliert (`tool.permissions`, mit hinzugefügten und entzogenen Freigaben). Änderungen wirken nach spätestens 15 Sekunden.

## Technische Rollen

| Rolle | System | Rechte | Inhaber |
|---|---|---|---|
| `werkbank_migrator` | PostgreSQL | Eigentümer des Schemas, DDL | Migrations-Container |
| `werkbank_app` | PostgreSQL | DML auf Fachtabellen; Protokoll nur INSERT/SELECT; Löschung nur über `apply_retention` | Backend |
| `postgres` | PostgreSQL | Superuser | nur Betrieb (Backup, Notfall) |
| AppRole `werkbank` | OpenBao | nur Ver- und Entschlüsseln mit `werkbank-tresor`; nach `openbao-seal-recht.sh` zusätzlich Versiegeln (Policy `werkbank-seal`) | Backend |
| AppRole `werkbank-backup` | OpenBao | nur Raft-Snapshot lesen | Backup-Skript |
| Root-Token | OpenBao | alles | existiert nicht dauerhaft; nur mit Quorum erzeugbar |
| Dienstkonto `werkbank` | AlmaLinux | rootless Podman, keine Login-Shell, kein sudo | Container-Laufzeit |
| Admin-Konten | AlmaLinux | SSH mit Schlüssel, sudo nach Härtungsvorgabe | Linux-Administration |
| Schlüsselverwahrende | OpenBao | je ein Schlüsselteil | 5 benannte Personen |

## Keycloak-Clients

| Client | Typ | Zweck |
|---|---|---|
| `werkbank-frontend` | öffentlich, PKCE S256, Redirect nur auf die Werkbank | Anmeldung im Browser |
| `werkbank-api` | nur Audience (bearer-only) | Zielgruppe der Tokens |
| `werkbank-admin-api` | vertraulich, nur Service-Account (optional) | Nutzerverwaltung. Rechte aus `realm-management`: nur `query-users`, `view-users`, `query-groups`, `manage-users` und, nur lesend, `view-realm`. Keine Realm-, Client-, Rollen- oder Gruppenverwaltung |
| `servicerequest-werkbank` | vertraulich, nur Service-Account (optional) | Kopplung mit dem Service-Portal, Rolle `werkbank-integration` |

# Berechtigungsmatrix

Die Tabellen folgen der Seitenleiste der Werkbank. Die Spalte *UHD, Abteilungsleiter, Extern* gilt für alle drei Rollen gleich, denn maßgeblich ist allein die Freigabe: der Seite unter *Einstellungen → Rollen*, des Werkzeugs unter *Werkzeuge → Berechtigungen*. „mit *Lager: Bearbeiten*“ heißt: nur mit dieser Freigabe; ohne sie ist die Funktion nicht sichtbar und die Schnittstelle weist sie ab. Wo für Externe etwas anderes gilt, steht es in der Zeile. Was Personen ohne Rolle in der Werkbank technisch können, steht in der letzten Tabelle.

## Startseite, Links, Suche und Benachrichtigungen

| Funktion | Admin | UHD, Abteilungsleiter, Extern |
|---|---|---|
| Startseite (je Konto anpassbar: Reihenfolge, Breite, ausblenden) | ✓ (alles) | ✓ (Karten der freigegebenen Seiten und Werkzeuge, Benachrichtigungen) |
| Startseite je Rolle festlegen | ✓ (protokolliert `home.role_layout`) | – |
| Eigene Links | ✓ (nur eigene) | ✓ (nur eigene) |
| Abteilungs-Links lesen | ✓ | ✓ (UHD und Abteilungsleiter); Extern nie |
| Abteilungs-Links anlegen, ändern, löschen | ✓ (protokolliert) | – |
| Globale Suche | ✓ | nur Treffer aus freigegebenen Seiten |
| Benachrichtigungen (je Konto entfernen) | Uptime, Zertifikate, Lager, Härtung, eigene Freigaben, eigene Aufgaben (zugewiesen, kommentiert, fällig) | an das eigene Konto gerichtete (z. B. zugewiesene Aufgaben); Lager-Hinweise mit Freigabe *Lager* |

## Aufgaben

| Funktion | Admin | UHD, Abteilungsleiter, Extern |
|---|---|---|
| Aufgaben ansehen | ✓ | mit *Aufgaben: Lesen* |
| Aufgaben anlegen, ändern, kommentieren, verschieben | ✓ | mit *Aufgaben: Bearbeiten* |
| Aufgabe übernehmen bzw. zuweisen | ✓ (nur an Personen, die Aufgaben bearbeiten dürfen und sich schon angemeldet haben) | mit *Aufgaben: Bearbeiten* (gleiche Einschränkung) |
| Aufgabe löschen (mit Kommentaren und Verlauf) | ✓ (protokolliert) | – |
| Projekt löschen, Spalten des Kanban ändern | ✓ | – |
| Kommentare und Verlauf ändern oder löschen | – (append-only) | – |
| Wiederkehrende Aufgaben: ansehen | ✓ | mit *Aufgaben: Lesen* |
| Wiederkehrende Aufgaben: anlegen, ändern, pausieren, jetzt anlegen | ✓ (protokolliert `task.recurrence.*`) | mit *Aufgaben: Bearbeiten* |
| Wiederkehrende Aufgabe löschen | ✓ | wer sie angelegt hat (mit *Aufgaben: Bearbeiten*) |

## Uptime

| Funktion | Admin | UHD, Abteilungsleiter, Extern |
|---|---|---|
| Uptime ansehen | ✓ | mit *Uptime: Lesen* |
| Monitore pflegen | ✓ | mit *Uptime: Bearbeiten* |
| Wartungsfenster planen, beenden | ✓ | mit *Uptime: Bearbeiten* |
| Monitor auf öffentlicher Statusseite zeigen | ✓ | – |

## Server & IPs

| Funktion | Admin | UHD, Abteilungsleiter, Extern |
|---|---|---|
| Server und Netze ansehen, als CSV exportieren (protokolliert `host.export`) | ✓ | mit *Server & IPs: Lesen* |
| Server und Netze pflegen | ✓ | mit *Server & IPs: Bearbeiten* |
| Server-Steckbrief ansehen | ✓ (alle Abschnitte) | mit Freigabe *Server & IPs*; Uptime, Aufgaben, Doku, Zertifikate nur mit deren Freigabe; Sitzungen nie |
| Patch-Stand ansehen | ✓ (Übersicht unter *Sicherheit*) | nur im Server-Steckbrief, mit Freigabe *Server & IPs* |
| Patch-Agent-Token ausstellen / widerrufen | ✓ (protokolliert) | – |

## Remote Access

Nur Admins, nicht freigebbar.

| Funktion | Admin | UHD, Abteilungsleiter, Extern |
|---|---|---|
| Web-SSH-Terminal öffnen (Schlüssel aus dem Vault) | ✓ nur mit **eigenen** SSH-Schlüsseln (selbst hochgeladen; Vault entsperrt, protokolliert, aufgezeichnet) | – |
| SSH auf mehreren Servern (bis 10 gleichzeitig) | ✓ wie Web-SSH je Server; Lauf protokolliert (`ssh.batch.run`), riskante Befehle nur mit Bestätigung | – |
| Remotedesktop öffnen (Kennwort aus dem Vault), RDP-Zertifikat bestätigen | ✓ (Vault entsperrt, protokolliert, aufgezeichnet; Zertifikatswechsel an alle Admins gemeldet) | – |
| RDP-Zugang sehen und nutzen | ✓ nur eigene (Besitz wie SSH-Schlüssel; fremde unsichtbar) | – |
| RDP-Kennwort im Vault anzeigen | ✗ für niemanden (nach erster RDP-Nutzung oder Sperre; nur das RDP-Gateway erhält es) | – |
| Reihenfolge und Favoriten auf SSH-/RDP-Startseite | ✓ nur für das eigene Konto | – |

## Vault und Zertifikate

| Funktion | Admin | UHD, Abteilungsleiter, Extern |
|---|---|---|
| Vault entsperren (eigenes TOTP) | ✓ (je Sitzung, 10 min) | – |
| Vault: Metadaten sehen | ✓ (nach Entsperren) | – |
| Vault: Geheimnis anzeigen | ✓ (protokolliert) | – |
| Vault-Hygiene (alte und mehrfache Kennwörter, nur Namen) | ✓ (Vault entsperrt, ohne fremde RDP-Zugänge, protokolliert `vault.hygiene.check`) | – |
| Vault-TOTP anderer zurücksetzen | ✓ (nie das eigene) | – |
| Zertifikat bereitstellen (Link + PIN), zurückziehen | ✓ (protokolliert) | – |
| OpenBao entsperren (Schlüsselteil eingeben) | ✓ nur mit zweitem Faktor; je Konto ein Teil pro Vorgang | – |
| OpenBao versiegeln (Vault-Seite) | ✓ nur mit zweitem Faktor und eigenem Vault-Code; Protokoll und Glocke an alle Admins | – |
| Zertifikats-Ablauf (Vault, TLS-Prüfungen, RDP) | ✓ (ohne Vault-Entsperrung, nur öffentliche Daten) | mit *Zertifikats-Ablauf: Lesen* (ohne Verweise in den Vault) |

## Sicherheit

Nur Admins, nicht freigebbar.

| Funktion | Admin | UHD, Abteilungsleiter, Extern |
|---|---|---|
| Server-Härtung, Patch-Stand-Übersicht, Anmeldungen, Zugriffsprüfung, Honeypot | ✓ | – |
| SSH-/RDP-Sitzungen und Aufzeichnungen, Host-Schlüssel zurücksetzen | ✓ (protokolliert) | – |

## Lager

| Funktion | Admin | UHD, Abteilungsleiter, Extern |
|---|---|---|
| Lager (Bestand, Geräte, Personen, Tickets, Prognose, Journal) | ✓ | mit Freigabe *Lager* (*Lesen* = nur ansehen; Vorgabe für den UHD: *Bearbeiten*) |
| Personen-Suche in Keycloak bei der Ausgabe, Konto-Status je Person, Altbestand mit Konto verknüpfen, Sammelrücknahme | ✓ | mit Freigabe *Lager*; Verknüpfen und Rücknahme nur mit *Bearbeiten* |
| Gerät löschen (mit Grund), Übernahmeprotokoll mit Unterschrift erfassen und ansehen | ✓ | mit *Lager: Bearbeiten*; *Lesen* = Protokolle nur ansehen |
| Türtransponder ansehen, erfassen, ausgeben, zurücknehmen, Verlust melden | ✓ | mit Freigabe *Lager*; *Lesen* = nur ansehen |
| Transponder löschen (nicht ausgegeben/verloren) | ✓ (protokolliert) | – |
| Transponder-Verlauf ändern oder löschen | – (append-only, Löschfrist automatisch) | – |

## Werkzeuge

| Funktion | Admin | UHD, Abteilungsleiter, Extern |
|---|---|---|
| Dokumentation lesen | ✓ | mit *Dokumentation: Lesen* |
| Dokumentation schreiben, freigeben (Hochladen von Dateien gibt es für keine Rolle) | ✓ | mit *Dokumentation: Bearbeiten* |
| Doku: Verantwortliche, Prüfintervall, Überprüfung bestätigen | ✓ (protokolliert `doc.review`) | mit *Dokumentation: Bearbeiten*, wenn der Ordner sichtbar ist |
| Ordner der Dokumentation auf Gruppen beschränken | ✓ | – (sieht beschränkte Ordner nur, wenn freigegeben) |
| Doku-Seite löschen | ✓ (protokolliert) | – |
| Onboarding: ansehen | ✓ | mit *Onboarding intern: Lesen* |
| Onboarding: starten, abhaken, Vorlagen pflegen | ✓ (protokolliert `onboarding.*`) | mit *Onboarding intern: Bearbeiten*; sonst eigene Schritte im eigenen Onboarding abhaken (alle Rollen) |
| Onboarding löschen | ✓ (protokolliert) | – |
| Offboarding: ansehen (was die Person noch hat, Checkliste) | ✓ (mit Vault-Namen) | mit *Offboarding: Lesen* (Vault nur Anzahl) |
| Offboarding: starten, abhaken, abschließen, Vorlage pflegen | ✓ (protokolliert `offboarding.*`) | mit *Offboarding: Bearbeiten*; Abschluss mit offenen Punkten nur mit Begründung |
| Offboarding: Aufgaben und Doku an die Nachfolge übertragen | ✓ (protokolliert `offboarding.transfer`) | mit *Offboarding: Bearbeiten* **und** *Aufgaben* bzw. *Dokumentation: Bearbeiten* |
| Offboarding: Konto sperren, löschen | ✓ (protokolliert `user.disable`, `offboarding.delete`) | – |
| Besprechungen: ansehen, drucken | ✓ | mit *Besprechungen: Lesen* |
| Besprechungen: anlegen, mitschreiben, abschließen | ✓ (protokolliert `meeting.*`) | mit *Besprechungen: Bearbeiten* |
| Besprechung wieder öffnen, löschen | ✓ | wer sie angelegt hat (mit *Besprechungen: Bearbeiten*) |
| Besprechung: Aufgaben ins Kanban übernehmen | ✓ (protokolliert `task.create`, `meeting.tasks`) | nur mit *Besprechungen: Bearbeiten* **und** *Aufgaben: Bearbeiten* |
| Anwesenheit & Vertretung: ansehen | ✓ | mit *Anwesenheit & Vertretung: Lesen* |
| Anwesenheit & Vertretung: Einträge für alle anlegen, ändern, löschen | ✓ (protokolliert `team_calendar.*`) | mit *Anwesenheit & Vertretung: Bearbeiten* |
| CSV-Ersteller (Zeilen erzeugen) | ✓ | wenn das Werkzeug freigegeben ist |
| CSV-Ersteller: feste Felder ändern | ✓ | – |
| Whiteboard: Tafeln ansehen, anlegen, gemeinsam zeichnen | ✓ | wenn das Werkzeug freigegeben ist |
| Whiteboard: Tafel löschen | ✓ (alle) | nur selbst angelegte (wenn das Werkzeug freigegeben ist) |
| Firewall-Antrag, Zertifikat auslesen | ✓ | wenn das Werkzeug freigegeben ist |
| Werkzeug-Freigaben je Rolle festlegen | ✓ (protokolliert) | – |

## Einstellungen

Nur Admins, nicht freigebbar.

| Funktion | Admin | UHD, Abteilungsleiter, Extern |
|---|---|---|
| Nutzer: Werkbank-Zugang vergeben/entziehen | ✓ (nie das eigene Konto; letzter Admin geschützt) | – |
| Nutzer: Kennwort/2FA zurücksetzen, sperren, abmelden | ✓ (nur Konten mit Werkbank-Zugang, nie das eigene) | – |
| Nutzer: Konto endgültig löschen | ✓ (Bestätigung per Anmeldename; nur Konten mit Werkbank-Zugang oder in der Werkbank angelegte; nie das eigene, nie der letzte Admin; protokolliert `user.delete`) | – |
| Seiten-Freigaben je Rolle festlegen (UHD, Abteilungsleiter, Extern) | ✓ (protokolliert `role.pages`) | – |
| Protokoll lesen | ✓ | – |
| Härtungsübersicht | ✓ (lesen) | – |
| Statusseite gestalten (Texte, Hinweis, Reihenfolge, Vorschau) | ✓ | – |
| TLS-Zertifikat der Werkbank hochladen / zurücknehmen | ✓ (protokolliert) | – |

## Ohne Rolle in der Werkbank

Wer den Host betreut oder einen Schlüsselteil verwahrt, braucht dafür keine Rolle in der Werkbank. Die Tabelle nennt, was diese Personen technisch können, und was bewusst nicht.

| Wer | Technisch möglich | Nicht möglich |
|---|---|---|
| Linux-Administration des Hosts | Zugriff auf die Datenbank: Aufgaben, Türtransponder, Dokumentation, Links, Whiteboard, Metadaten des Vaults und das Protokoll liegen dort lesbar, Vault-Inhalte nur als Chiffrat. Im Notfall das Vault-TOTP einer Person in der Datenbank zurücksetzen. Patch-Agent auf den Servern einrichten (root bzw. Administrator). Den Härtungsbericht erzeugt ein root-Timer. TLS-Zertifikat in `proxy/certs` auf dem Host ablegen. Backup und Restore | Geheimnisse des Vaults entschlüsseln; OpenBao allein entsperren |
| Schlüsselverwahrende | OpenBao entsperren, drei gemeinsam | alles andere, solange sie keine Werkbank-Rolle haben |

# Prozesse

## Vergabe

1. Antrag der vorgesetzten Stelle (Ticket im Service-Portal) mit Begründung.
2. Freigabe durch die IT-Leitung.
3. Prüfung, dass das Konto TOTP eingerichtet hat.
4. Konto bei Bedarf unter *Einstellungen → Nutzer → Nutzer anlegen* erzeugen (Standard: *Kein Zugang*; temporäres Kennwort persönlich übergeben). Zugang unter *Einstellungen → Nutzer* durch eine Werkbank-Admin-Person (setzt die Gruppe `/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter` bzw. `/Werkbank-Extern`; ohne TOTP wird die Einrichtung bei der nächsten Anmeldung erzwungen). Ohne Nutzerverwaltung: Gruppe in Keycloak setzen.
5. Oberflächen hinter dem Bastion (vCenter, ISP, ISP Plus, Proxy …; nur die benötigten und gesondert beantragten): unter *Einstellungen → Nutzer* je Oberfläche die eigene Spalte anhaken, für ganze Rollen unter *Einstellungen → Rollen → Infrastruktur*. Nur für Konten mit Werkbank-Zugang; die TOTP-Einrichtung wird erzwungen. Protokoll `user.bastion_grant` (mit Name der Oberfläche).
6. Einweisung (Benutzerhandbuch, Hinweis zur Protokollierung).
7. Die Person richtet am selben Tag ihr Vault-TOTP ein (Benutzerhandbuch, „Vault entsperren“).
8. Das **Onboarding intern** der Rolle starten; es enthält Verpflichtung, 2FA, Einweisung und Feedback als Schritte.

## Neue und selbst registrierte Konten

Neue Konten haben **keinen** Werkbank-Zugang – egal ob in der Werkbank angelegt oder im Service-Portal selbst registriert (die Selbstregistrierung ist eine Funktion des Portals und bleibt dort). Zugang entsteht ausschließlich durch die Mitgliedschaft in `/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter` bzw. `/Werkbank-Extern`, die nur eine Werkbank-Admin-Person vergibt (Default-Deny im Backend). Absicherung:

* `scripts/keycloak-client.mjs` entfernt Werkbank-Rollen aus der Standardrolle `default-roles-<realm>` und Werkbank-Gruppen aus den Standardgruppen.
* *Einstellungen → Nutzer* prüft das laufend (Recht `view-realm`, nur lesend) und warnt rot bei Abweichung.
* Beim Anlegen prüft die Werkbank die **effektiven** Rollen des neuen Kontos; mehr als vergeben → Warnung und Protokolleintrag `user.create` mit Ergebnis *failure*.

## Entzug

* Bei Austritt oder Auftragsende zuerst unter *Werkzeuge → Offboarding* ein Offboarding starten; es zeigt, was die Person noch hat (Geräte, Transponder, Aufgaben, Doku, Vault, Vertretungen), überträgt Aufgaben und Doku an die Nachfolge und sperrt das Konto. Danach Zugang entziehen oder Konto löschen. Löschen wirkt auch im Service-Portal (gemeinsames Keycloak); bei nur vorübergehender Abwesenheit sperren.
* Bei Wechsel der Aufgabe oder Austritt am letzten Arbeitstag: unter *Einstellungen → Nutzer* den Zugang auf *Kein Zugang* setzen (beendet die Sitzungen sofort). Das entzieht auch alle Oberflächen des Bastions (Gruppen `/Bastion/<name>`); eine offene Sitzung am vCenter-Bastion endet bei der nächsten Erneuerung (höchstens 4 Minuten).
* Nur einzelne Oberflächen des Bastions entziehen: deren Spalte abwählen (Protokoll `user.bastion_revoke`, Sitzungen werden beendet, andere Oberflächen bleiben).
* Prüfen, welche Geheimnisse die Person angezeigt hat (Protokoll, Filter `vault`), und kritische Zugangsdaten am Zielsystem ändern.
* Vault-TOTP der Person unter „TOTP-Zugänge“ zurücksetzen.
* War die Person schlüsselverwahrend: Rekey (Kryptokonzept).

## Kennwort und zweiter Faktor (Helpdesk)

* Identität vorher sicher prüfen (Rückruf über die bekannte Nummer oder persönlich). Nie auf Zuruf per E-Mail.
* Das temporäre Kennwort persönlich oder telefonisch weitergeben, nicht per E-Mail oder Chat.
* Das eigene Konto kann niemand selbst zurücksetzen; dafür ist immer eine zweite Admin-Person nötig (Vier-Augen-Prinzip).
* Jede Aktion steht im Protokoll (`user.create`, `user.password_reset`, `user.otp_reset`, `user.disable`, `user.access`, `user.delete`).

## Rezertifizierung

**Vierteljährliche Zugriffsprüfung:** Unter *Sicherheit → Zugriffsprüfung* legt ein Admin je Quartal eine Überprüfung an. Die Werkbank liest dafür nur lesend aus Keycloak, wer in welcher Gruppe ist und welche Realm-Rolle direkt hat (Werkbank- und Portal-Rollen liegen im gemeinsamen Realm), dazu Keycloak-Adminrechte (`realm-management`), soweit sie über Gruppen vergeben sind. Je Person wird *bleibt* oder *entziehen* mit Bemerkung entschieden; abschließen geht erst, wenn alle entschieden sind, danach ist die Liste unveränderlich. Das PDF mit Ankreuzfeldern, Werkbank-Rollenrechten und Unterschriften ist der Nachweis (ORP.4.A2/A8, NIST AC-2(3), AC-6(7)). Entzüge setzt der Admin in *Einstellungen → Nutzer*, im Portal bzw. in Keycloak um. Die Werkbank bekommt dafür **kein** zusätzliches Recht: `view-clients` wird bewusst nicht vergeben, weil es Client-Secrets lesbar machen würde; direkt (nicht über eine Gruppe) zugewiesene Keycloak-Adminrechte sind deshalb in der Liste als „nicht prüfbar“ vermerkt und werden in der Keycloak-Konsole geprüft.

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
| 1.3 | Dezember 2026 | Sicherheit, Zertifikats-Ablauf und Onboarding intern freigebbar (Standard Aus, Migration 035); SSH und Remote Desktop in der Rollenliste, fest Admin; Patch-Stand und SSH-/RDP-Sitzungen unter *Sicherheit*; Zugriffsüberprüfung nie über den eigenen Zugriff |
| 1.4 | Dezember 2026 | *Sicherheit* wieder fest nur Admin (nicht freigebbar, Migration 037); Patch-Stand für andere Rollen nur im Server-Steckbrief |
| 1.5 | Dezember 2026 | Datei-Konverter entfernt (Freigaben gelöscht, Migration 042); kein Datei-Upload in der Dokumentation |
| 1.6 | Dezember 2026 | Lager je Person und Ticket: Keycloak-Suche und Konto-Status über die Freigabe *Lager* (Lesen-Zugriff auf Namen, Anmeldenamen und E-Mail aller Konten des Realms) |
| 1.7 | Dezember 2026 | Neue Seiten *Besprechungen* und *Anwesenheit & Vertretung* (Standard Aus, Migration 049); Übernahme ins Kanban nur mit *Aufgaben: Bearbeiten* |
| 1.8 | Dezember 2026 | Ordner der Dokumentation auf Gruppen beschränkbar (nur Admins, Migration 052); Dokumentation und Onboarding unter *Werkzeuge* |
| 1.9 | Dezember 2026 | Wiederkehrende Aufgaben unter *Aufgaben*, Doku-Überprüfung unter *Dokumentation*, Startseite je Rolle nur Admins (Migration 053) |
| 2.0 | Dezember 2026 | Offboarding als freigebbare Seite (Standard Aus, Migration 055): Vault nur Anzahl, Übertragen nur mit Aufgaben- bzw. Doku-Recht, Konto sperren nur Admins |
| 2.1 | Dezember 2026 | Betriebssystem AlmaLinux 10 |
| 2.2 | Dezember 2026 | Vault je Dienststelle (Zuordnung der Admins, Migration 057), Übergabe zwischen Dienststellen |
| 2.3 | Dezember 2026 | Oberflächen am vCenter-Bastion (Gruppen `/Bastion/<name>`): Vergabe, Entzug, Zugriffsprüfung |
| 2.4 | Dezember 2026 | Lager und Protokoll je Dienststelle, Mitglieder, Sperre aller übrigen Bereiche außerhalb der Haupt-Dienststelle (Migration 058) |
| 2.5 | Dezember 2026 | Server, Netze, Uptime, Wartungsfenster und Zertifikats-Ablauf je Dienststelle (Migration 059); Statusseite nur Haupt-Dienststelle |
| 2.6 | Dezember 2026 | SSH, RDP, Patch-Stand, Härtung, Anmeldungen und Honeypot je Dienststelle (Migration 060) |
| 2.7 | Dezember 2026 | Aufgaben, Projekte und wiederkehrende Aufgaben je Dienststelle (Migration 061) |
| 2.8 | Dezember 2026 | Dokumentation und Abteilungs-Links je Dienststelle (Migration 062) |
| 2.9 | Dezember 2026 | Besprechungen und Anwesenheit je Dienststelle (Migration 063) |
| 3.0 | Dezember 2026 | On- und Offboarding, Whiteboards und CSV-Ersteller je Dienststelle (Migration 064) |
| 3.1 | Dezember 2026 | Infrastruktur je Rolle (Migration 065) |
| 3.2 | Dezember 2026 | Sicht der Haupt-Dienststelle je Person einschränken, Übernahme aus dem Portal (Migration 067) |
| 3.3 | Dezember 2026 | Ticketsystem einer Dienststelle aus der Werkbank anlegen und ändern |
| 3.4 | Dezember 2026 | Dienststellen und Sicht je Person unter *Einstellungen → Nutzer* |
| 3.5 | Dezember 2026 | Trennung nach Dienststellen zurückgestellt (Schalter `SITES_ENABLED`, Vorgabe aus): Es gilt wieder allein die Rolle |
| 3.6 | Dezember 2026 | Vault: Sind Admins verschiedenen Standorten zugeordnet, sehen sie nur die Einträge ihres Standorts |
| 3.7 | Dezember 2026 | Dienstkonto des Service-Portals liest Tage mit Fehlzeiten (ohne Art oder Grund) |
| 3.8 | Dezember 2026 | Überarbeitung: Rollen und Positivliste auf dem Stand des Codes (Extern, Suche, eigenes Onboarding), Vorgaben je Rolle auch für Extern, nicht freigebbare Bereiche mit Begründung, Berechtigungsmatrix nach Bereichen neu geordnet (Aufgaben, Uptime und Server & IPs sind über Freigaben erreichbar; Zuständige in Aufgaben, Anwesenheit über den Aufgaben; Abteilungs-Links nie für Externe); Abschnitt *Bastion je Rolle* nach dem umbenannten Menüpunkt |
