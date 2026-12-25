---
title: "Rollen- und Berechtigungskonzept"
subtitle: "Admin-Werkbank – Rollen, Vergabe, Rezertifizierung (BSI ORP.4)"
version: "3.4"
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
| Oberflächen hinter dem vCenter-Bastion (vCenter, ISP, ISP Plus, Proxy …) | je Oberfläche eine Gruppe `/Bastion/<name>`; die Elterngruppe `/Bastion` trägt die Realm-Rolle `bastion-zugang`. Nur wenn `BASTION_URL` gesetzt | kein Recht in der Werkbank selbst: der Menüpunkt *Infrastruktur* zeigt nur die freigegebenen Oberflächen; den Zugriff prüft der Bastion je Oberfläche (Gruppe + Kennwort + TOTP bei jeder Anmeldung, sonst Seite „Kein Zugang zu dieser Oberfläche“). Vergabe je Oberfläche, einzeln je Person oder je Rolle, nur an Konten mit Werkbank-Zugang |
| Service-Portal (Kopplung) | Dienstkonto `servicerequest-werkbank`, Rolle `werkbank-integration`; nur wenn `INTEGRATION_ENABLED=1` | nur `/api/integration/`: Lagerstand lesen, per Ticket ausbuchen, zu einem Ticket und zur antragstellenden Person die ausgegebenen Geräte lesen, freigegebenes Zertifikat abholen |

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
| Zertifikats-Ablauf (nur *Aus* oder *Lesen*) | `/api/certs` | Aus | Aus |
| Onboarding intern | `/api/onboarding`, `/api/onboarding-templates` | Aus | Aus |
| Besprechungen | `/api/meetings` | Aus | Aus |
| Anwesenheit & Vertretung | `/api/team-calendar` | Aus | Aus |
| Offboarding | `/api/offboarding`, `/api/offboarding-template` | Aus | Aus |
| Sicherheit (Härtung aller Server, Patch-Stand-Übersicht, Anmeldungen, Zugriffsprüfung, SSH-/RDP-Sitzungen) | `/api/security`, `/api/access-reviews` | **nur Admin, nicht freigebbar** | **nur Admin, nicht freigebbar** |
| Web-SSH (auch Mehrere Server), SSH-Sitzungen und Aufzeichnungen | `/api/ssh` | **nur Admin, nicht freigebbar** | **nur Admin, nicht freigebbar** |
| Web-RDP, RDP-Sitzungen, Zertifikate und Aufzeichnungen | `/api/rdp` | **nur Admin, nicht freigebbar** | **nur Admin, nicht freigebbar** |
| Vault, Protokoll, Einstellungen | – | **nur Admin, nicht freigebbar** | **nur Admin, nicht freigebbar** |

* **Lesen** erlaubt nur `GET`/`HEAD`; jede ändernde Anfrage wird mit 403 (`read_only`) abgewiesen und protokolliert. Die Oberfläche blendet die Bearbeiten-Knöpfe aus und zeigt einen Hinweis.
* Auch auf freigegebenen Seiten bleiben Admin-Daten verborgen: Vault-Einträge an Servern und im Zertifikatsüberblick, die Felder der öffentlichen Statusseite an Monitoren. Aufgaben und Doku-Seiten löschen darf nur eine Admin-Person; Agent-Token für den Patch-Stand ausstellen oder widerrufen ebenfalls.
* Die globale Suche (`/api/search`) liefert je Rolle nur Treffer aus freigegebenen Seiten; Vault-Einträge findet sie nur für Admins, Geheimnisse nie.
* „Zuständig“ in den Aufgaben kann nur werden, wer Admin ist oder eine Rolle mit *Aufgaben: Bearbeiten* hat. Lager-Hinweise der Glocke gehen an Rollen mit Lager-Freigabe.
* Vault, Protokoll und Einstellungen sind fest an Admins gebunden (Funktionstrennung, ORP.4.A2); sie erscheinen in der Liste nur zur Information.
* **SSH und Remote Desktop** stehen seit Version 1.3 ebenfalls in der Liste, bleiben aber fest bei Admins: Eine Sitzung braucht einen **eigenen** SSH-Schlüssel bzw. eigene RDP-Zugangsdaten im Vault, und der Vault mit persönlicher TOTP-Entsperrung ist nur für Admins vorgesehen (Entscheidung Dezember 2026). Die aufgezeichneten SSH- und RDP-Sitzungen liegen unter *Sicherheit* und sind dort nur für Admins sichtbar.
* **Sicherheit** ist fest an Admins gebunden (Entscheidung Dezember 2026, Version 1.4, Migration 037 entfernt etwaige Freigaben): Die Seite zeigt Anmeldungen mit Konto und Quell-IP, alle Gruppen und Rollen aus Keycloak, die Schwachstellen der Server und die Sitzungsaufzeichnungen. Der Patch-Stand eines einzelnen Servers bleibt für Rollen mit *Server & IPs* im Server-Steckbrief sichtbar; die Übersicht *Sicherheit → Patch-Stand* sehen nur Admins.
* **Zertifikats-Ablauf, Onboarding intern** sind seit Version 1.3 (Migration 035) freigebbar; Standard bleibt *Aus*, also wie vorher nur Admins. Die Oberfläche markiert die personenbezogenen Seiten:
  * *Zertifikats-Ablauf* enthält keine Geheimnisse (Name, Aussteller, Server, Ablaufdatum) und kann nur gelesen werden. Verweise in den Vault erscheinen nur für Admins.
  * *Onboarding intern* enthält Namen, Startdatum und Notizen neuer Kolleginnen und Kollegen. Löschen bleibt Admins vorbehalten.
  * *Besprechungen* und *Anwesenheit & Vertretung* (seit Version 1.7, Migration 049) sind Werkzeuge für die Leitungsebene; Standard *Aus*. Beide sind personenbezogen (Teilnahme je Person; Abwesenheiten und Erreichbarkeit in der Rufbereitschaft) und werden in der Oberfläche markiert.
  * *Offboarding* (seit Version 2.0, Migration 055) ist personenbezogen (Austritt, letzter Tag, was die Person noch hat). Wer es lesen darf, sieht Geräte, Transponder, Aufgaben, Doku-Titel (nur aus sichtbaren Ordnern), Vertretungen und den Konto-Status der Person; **Vault-Einträge nur als Anzahl**, Namen sehen nur Admins. **Übertragen** an die Nachfolge braucht zusätzlich *Aufgaben: Bearbeiten* bzw. *Dokumentation: Bearbeiten* (Prüfung im Backend). **Konto sperren** bleibt Admins vorbehalten (gleiche Schnittstelle wie *Einstellungen → Nutzer*). Die Nachfolge muss ein Konto mit Werkbank-Zugang sein; Aufgaben übernimmt nur, wer Aufgaben bearbeiten darf.
  * Die Glocke für Härtung, Anmeldungen, Zertifikate und die Quartalserinnerung geht nur an Admins.
* Jede Änderung wird protokolliert (`role.pages`, z. B. `uptime|lead: aus → read`) und wirkt nach spätestens 15 Sekunden. Die Härtungsübersicht zeigt die aktuellen Freigaben als Hinweis.

## Infrastruktur je Rolle

Unter *Einstellungen → Rollen → Infrastruktur* gibt eine Admin-Person Oberflächen am vCenter-Bastion für UHD, Abteilungsleiter oder Extern frei (Migration 065, Standard *Aus*).

* **Wirkung:** Die Werkbank nimmt alle Personen der Rolle in `/Bastion/<name>` auf. Menüpunkt und Zugriff am Bastion hängen an derselben Gruppe, beides stimmt also immer überein.
* **Nur Haupt-Dienststelle:** Die Freigabe gilt für Personen der Rolle, die der Haupt-Dienststelle zugeordnet sind. Andere Dienststellen bekommen Oberflächen nur mit ausdrücklichem Recht der einzelnen Person.
* **Herkunft:** `bastion_role_members` hält fest, was über eine Rolle kam. Abschalten, Rollenwechsel und *Kein Zugang* entziehen genau das; einzeln vergebene Rechte bleiben (außer bei *Kein Zugang*).
* **Admins** sind ausgenommen und bekommen Oberflächen nur einzeln durch eine andere Admin-Person. Wer selbst Mitglied einer Rolle ist, kann ihr nichts freigeben.
* **Abgleich** nach jeder Änderung und alle fünf Minuten. Wer eine Person direkt in Keycloak aus der Gruppe nimmt, muss auch die Rollenfreigabe abschalten, sonst wird sie wieder eingetragen.
* **Protokoll:** `role.infrastructure` (Vorgabe), `user.bastion_grant` und `user.bastion_revoke` je Person mit `via: rolle`. Der Nachweis der Zugriffsprüfung listet die Freigaben je Rolle.
* **Empfehlung:** vCenter und Sicherungssysteme nur einzeln vergeben; je Rolle nur, was wirklich alle brauchen.

## Dienststellen

Zusätzlich zur Rolle entscheidet die Dienststelle, welche Daten eine Person sieht (Zuordnung unter *Einstellungen → Nutzer*, Migrationen 057 bis 064 und 067). Genau eine Dienststelle ist die Haupt-Dienststelle.

* **Haupt-Dienststelle:** sieht die ganze Werkbank im Rahmen ihrer Rolle, auch Lager, Server, Uptime, Aufgaben, Dokumentation, Abteilungs-Links, Besprechungen, Anwesenheit, On- und Offboarding, Whiteboards, Patch-Stand, Sicherheit, SSH-/RDP-Aufzeichnungen und Protokoll der anderen. Ändern und buchen darf sie dort nur bei eigener Zuordnung. Vault-Einträge anderer Dienststellen sieht sie nicht.
* **Eingeschränkte Sicht:** Je Person der Haupt-Dienststelle lässt sich festlegen, welche anderen Dienststellen sie sieht (Tabellen `site_view_limits`, `site_view_grants`). Vorgabe ist alles; mit Einschränkung bleiben die eigenen und die freigegebenen, neue Dienststellen kommen nicht von selbst dazu. Eine eingeschränkte Person ist für das Backend keine Person mit Sicht auf die ganze Werkbank: Verwaltung, vollständiges Protokoll und alle Schnittstellen außerhalb von `siteGate.ts` sind gesperrt. Verweise auf verborgene Server, Monitore und Aufgaben liefert es nicht aus.
* **Wer einschränkt:** nur Admins der Haupt-Dienststelle, die selbst alles sehen, nie für sich selbst (403 `site_view_self`). Eingeschränkte Admins können auch niemanden in die Haupt-Dienststelle eintragen oder daraus entfernen (403 `site_main_only`). Protokoll: `site.view`, abgelehnte Versuche eingeschlossen.
* **Ein Schritt:** Zugehörigkeit und Sicht setzt `PUT /api/sites/people/:sub` in einer Transaktion. Niemand trägt sich selbst ein (403 `site_self`), der letzte Admin der Haupt-Dienststelle mit voller Sicht und der letzte Admin einer Dienststelle mit Vault-Einträgen bleiben (409 `site_last_admin`).
* **Aus dem Portal:** Das Service-Portal schickt mit der Liste der Dienststellen auch die dort eingeschränkten Personen (`views`, Protokoll `site.view.sync`). Es gilt die engere der beiden Einstellungen, das Portal kann also nie mehr freigeben als hier eingestellt.
* **Alle anderen:** sehen nur Lager, Transponder, Server, Netze, Uptime, Wartung, Zertifikats-Ablauf, Aufgaben, Dokumentation, Abteilungs-Links, Besprechungen, Anwesenheit, On- und Offboarding, Whiteboards, CSV-Ersteller, Vault und Protokoll der eigenen Dienststelle, Admins dazu SSH, RDP, Patch-Stand und Sicherheit, nichts von der Haupt-Dienststelle.
* **Standardmäßig gesperrt:** Das Backend lässt Personen außerhalb der Haupt-Dienststelle nur zu den Schnittstellen in `backend/src/siteGate.ts`. Alles Übrige (Aufbewahrung der Aufzeichnungen, Zugriffsprüfung, Zertifikat der Werkbank, Härtung, Nutzer, Rollen, Werkzeug-Berechtigungen und jede künftige Schnittstelle) beantwortet es mit 403 `site_scope`, unabhängig von Rolle und Freigabe. Fremde Einträge in den offenen Bereichen gibt es für sie nicht (404).
* **Vault:** nur Admins der Dienststelle, dazu eigene SSH-Schlüssel und RDP-Zugänge. User-Help-Desk, Abteilungsleiter und Externe haben keinen Zugang.
* **Bestand:** Beim Update gehören alle Daten zum *Hauptstandort* und alle bekannten Personen zu beiden Dienststellen. Die IT-Leitung passt die Zuordnung danach an; erst dann wirkt die Trennung.
* **Statusseite:** Welche Dienste und Wartungen öffentlich erscheinen, legt nur die Haupt-Dienststelle fest.
* **Grenze der Trennung bei Uptime:** Die Werkbank prüft alle Monitore von ihrem eigenen Server aus. Wer Monitore anlegen darf, kann damit auch testen, ob ein Ziel einer anderen Dienststelle antwortet, sofern die Firewall es zulässt. Dokumentierte Server und Monitore der anderen sieht er nicht.
* **SSH und RDP:** Verbinden nur zu Servern der eigenen Dienststelle. Ist die IP-Adresse eines Servers auch bei der Haupt-Dienststelle eingetragen, lehnt das Backend die Verbindung ab (403 `host_ip_shared`).
* **Aufgaben:** Zuständig werden kann nur, wer an der Dienststelle der Aufgabe eingetragen ist. Server, Monitore und Projekte anderer Dienststellen lehnt das Backend ab; nur Aufgaben der Haupt-Dienststelle dürfen auf Server und Monitore aller verweisen. Wer die Dienststelle verlassen hat, bekommt keine Erinnerungen mehr. Die Spalten des Boards legt die Haupt-Dienststelle fest.
* **Dokumentation:** Die Beschränkung eines Ordners auf Gruppen gilt zusätzlich zur Dienststelle. Ein Dokument an eine andere Dienststelle übergeben können nur Admins, die an beiden eingetragen sind (protokolliert `doc.update` mit `from_site`); damit gehen auch alle früheren Versionen über. Mitgelieferte Dokumente bleiben bei der Haupt-Dienststelle. Dass ein Dokument und seine Unterordner zur Dienststelle des Ordners gehören, erzwingt die Datenbank.
* **Besprechungen und Anwesenheit:** Protokolle, Abwesenheiten und Rufbereitschaft anderer Dienststellen sieht nur die Haupt-Dienststelle. Konten lassen sich nur eintragen, wenn sie zur Dienststelle gehören; Gäste stehen als freier Name im Protokoll. Aufgaben aus einer Besprechung bekommen deren Dienststelle.
* **On- und Offboarding:** Ein Offboarding zeigt nur Geräte, Aufgaben, Dokumente, Vault-Einträge und Termine seiner Dienststelle, das der Haupt-Dienststelle alles. Andere Dienststellen verknüpfen nur Konten, die bei ihnen eingetragen sind; Keycloak durchsuchen und Konten sperren kann nur die Haupt-Dienststelle. Vorlagen gelten je Dienststelle.
* **CSV-Ersteller:** Adressliste und feste Felder je Dienststelle. Die Felder können ein Sperrkennwort enthalten und sind wie Vault-Einträge nur für Admins der eigenen Dienststelle lesbar, auch nicht für die Haupt-Dienststelle.
* **Rollen-Freigaben** (Seiten und Werkzeuge) legt die Haupt-Dienststelle für alle Dienststellen gemeinsam fest.
* **Honeypot-Konten** der Haupt-Dienststelle gelten auf allen Servern. Einen Treffer sehen die Dienststelle des Servers und die Haupt-Dienststelle; dabei wird der Kontoname sichtbar.
* **Neue Personen** ohne Zuordnung sehen keine Daten. Die Admins der Haupt-Dienststelle werden benachrichtigt.
* **Zuordnen:** Niemand kann sich selbst zu einer Dienststelle hinzufügen, die schon Admins hat. Entfernen dürfen nur Admins der Dienststelle, den letzten bei vorhandenen Vault-Einträgen niemand. Jede Änderung steht im Protokoll und in der Glocke.
* **Notfall:** Hat die Haupt-Dienststelle keinen Admin, sehen alle Admins alles, außer ihre Sicht ist eingeschränkt. Ist niemand mehr übrig, der alles sieht, hilft in der Datenbank `DELETE FROM werkbank.site_view_limits WHERE sub = '<Konto-ID>'`.
* **Entzug der Admin-Rolle** oder Löschen des Kontos über die Werkbank entfernt auch die Zuordnungen.
* **Portal:** Bei eingeschalteter Kopplung liefert das Service-Portal Namen und Aktivstatus seiner Dienststellen (`POST /api/integration/sites`), nie Zuordnungen von Personen. Dienststellen, die nur die Werkbank nutzen, legt man in der Werkbank an; das Portal erhält sie nicht. Admins der Haupt-Dienststelle können beim Anlegen und Bearbeiten ein Ticketsystem mit einrichten, umbenennen, deaktivieren oder (nur ohne Tickets) wieder entfernen, auch ohne eigene Rolle im Portal. Konten, UHD-Rechte und Einsicht in andere Dienststellen vergibt nur das Portal; beide Seiten protokollieren den Vorgang mit dem Anmeldenamen.
* **Für alle sichtbar:** die Namen der Dienststellen (Ziel im Vault-Austausch). Innerhalb der Haupt-Dienststelle sieht man Namen fremder Vault-Einträge weiterhin im Protokoll, beim Ausrollen, bei Honeypots und im *Zertifikats-Ablauf*, Inhalte nie.

## Werkzeug-Freigaben je Rolle

Unter *Werkzeuge → Berechtigungen* legt eine Admin-Person fest, welche Werkzeuge UHD und Abteilungsleiter nutzen dürfen (Tabelle `tool_grants`). Grundsatz **Default-Deny**: ohne Freigabe sieht die Rolle das Werkzeug nicht. Admins haben immer alle Werkzeuge.

* **Werkzeuge mit Server-Anteil** (CSV-Ersteller, Whiteboard, Zertifikat lesen) prüft das Backend bei jedem Aufruf; fehlt die Freigabe, antwortet es mit 403 und protokolliert `auth.denied` (Grund `tool_not_granted`).
* **Reine Browser-Werkzeuge** (Firewall-Antrag) arbeiten nur im Browser und verarbeiten keine Daten der Werkbank; hier blendet die Freigabe sie nur aus.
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
| Dienstkonto `werkbank` | AlmaLinux | rootless Podman, keine Login-Shell, kein sudo | Container-Laufzeit |
| Admin-Konten | AlmaLinux | SSH mit Schlüssel, sudo nach Härtungsvorgabe | Linux-Administration |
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
| Lager (Bestand, Geräte, Personen, Tickets, Prognose, Journal) | ✓ | ✓ | – | – |
| Lager: Personen-Suche in Keycloak bei der Ausgabe, Konto-Status je Person, Altbestand mit Konto verknüpfen, Sammelrücknahme | ✓ | ✓ (mit Freigabe *Lager*; Verknüpfen und Rücknahme nur mit *Bearbeiten*) | – | – |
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
| Patch-Stand ansehen (Übersicht unter *Sicherheit*) | ✓ | nur im Server-Steckbrief, wenn *Server & IPs* freigegeben | – | – |
| Server-Steckbrief ansehen | ✓ (alle Abschnitte) | wenn *Server & IPs* freigegeben; Uptime, Aufgaben, Doku, Zertifikate nur mit deren Freigabe; Sitzungen nie | – | – |
| OpenBao versiegeln (Vault-Seite) | ✓ nur mit zweitem Faktor und eigenem Vault-Code; Protokoll und Glocke an alle Admins | – | – | – |
| OpenBao entsperren (Schlüsselteil eingeben) | ✓ nur mit zweitem Faktor; je Konto ein Teil pro Vorgang | – | – | – |
| Zertifikats-Ablauf (Vault, TLS-Prüfungen, RDP) | ✓ (ohne Vault-Entsperrung, nur öffentliche Daten) | wenn *Zertifikats-Ablauf: Lesen* (ohne Verweise in den Vault) | – | – |
| Härtung aller Server, Anmeldungen, Zugriffsüberprüfung | ✓ | – (nicht freigebbar) | – | – |
| Patch-Agent-Token ausstellen / widerrufen | ✓ (protokolliert) | – | Agent einrichten (root/Administrator) | – |
| Web-SSH-Terminal öffnen (Schlüssel aus dem Vault) | ✓ nur mit **eigenen** SSH-Schlüsseln (selbst hochgeladen; Vault entsperrt, protokolliert, aufgezeichnet) | – | – | – |
| SSH auf mehreren Servern (bis 10 gleichzeitig) | ✓ wie Web-SSH je Server; Lauf protokolliert (`ssh.batch.run`), riskante Befehle nur mit Bestätigung | – | – | – |
| Remotedesktop öffnen (Kennwort aus dem Vault), RDP-Zertifikat bestätigen | ✓ (Vault entsperrt, protokolliert, aufgezeichnet; Zertifikatswechsel an alle Admins gemeldet) | – | – | – |
| RDP-Kennwort im Vault anzeigen | ✗ für niemanden (nach erster RDP-Nutzung oder Sperre; nur das RDP-Gateway erhält es) | – | – | – |
| RDP-Zugang sehen und nutzen | ✓ nur eigene (Besitz wie SSH-Schlüssel; fremde unsichtbar) | – | – | – |
| Reihenfolge und Favoriten auf SSH-/RDP-Startseite | ✓ nur für das eigene Konto | – | – | – |
| SSH-/RDP-Sitzungen und Aufzeichnungen (unter *Sicherheit*), Host-Schlüssel zurücksetzen | ✓ (protokolliert) | – (nicht freigebbar) | – | – |
| Dokumentation lesen | ✓ | wenn *Dokumentation: Lesen* | Datenbank (technisch) | – |
| Dokumentation schreiben, freigeben (Hochladen von Dateien gibt es für keine Rolle) | ✓ | wenn *Dokumentation: Bearbeiten* | – | – |
| Ordner der Dokumentation auf Gruppen beschränken | ✓ | – (sieht beschränkte Ordner nur, wenn freigegeben) | – | – |
| Doku-Seite löschen | ✓ (protokolliert) | – | – | – |
| Globale Suche | ✓ | nur freigegebene Seiten | – | – |
| Server & IPs pflegen, exportieren | ✓ | – | – | – |
| Vault entsperren (eigenes TOTP) | ✓ (je Sitzung, 10 min) | – | – | – |
| Vault-TOTP anderer zurücksetzen | ✓ (nie das eigene) | – | Datenbank (Notfall) | – |
| Vault: Metadaten sehen | ✓ (nach Entsperren, nur eigene Dienststellen) | – | Datenbank (technisch) | – |
| Vault: Eintrag an andere Dienststelle übergeben, Übergabe zurückziehen | ✓ nur Admins der abgebenden Dienststelle (nicht SSH-Schlüssel und RDP-Zugänge; protokolliert) | – | – | – |
| Vault: Übergabe annehmen oder ablehnen | ✓ nur Admins der Ziel-Dienststelle (Vault entsperrt, protokolliert) | – | – | – |
| Dienststellen: Admins und Mitglieder zuordnen | ✓ (nie sich selbst, außer die Dienststelle hat keine Admins; außerhalb der Haupt-Dienststelle nur die eigene) | – | Datenbank (Notfall) | – |
| Vault: Geheimnis anzeigen | ✓ (nur eigene Dienststellen, protokolliert) | – | – (nur Chiffrat) | – |
| Vault-Hygiene (alte und mehrfache Kennwörter, nur Namen) | ✓ (Vault entsperrt, ohne fremde RDP-Zugänge, protokolliert `vault.hygiene.check`) | – | – | – |
| Zertifikat bereitstellen (Link + PIN), zurückziehen | ✓ (protokolliert) | – | – | – |
| CSV-Ersteller (Zeilen erzeugen) | ✓ | wenn freigegeben | – | – |
| CSV-Ersteller: feste Felder ändern | ✓ | – | – | – |
| Whiteboard: Tafeln ansehen, anlegen, gemeinsam zeichnen | ✓ | wenn freigegeben | Datenbank (technisch) | – |
| Whiteboard: Tafel löschen | ✓ (alle) | nur selbst angelegte (wenn freigegeben) | – | – |
| Firewall-Antrag, Zertifikat lesen | ✓ | wenn freigegeben | – | – |
| Werkzeug-Freigaben je Rolle festlegen | ✓ (protokolliert) | – | – | – |
| Startseite (je Konto anpassbar: Reihenfolge, Breite, ausblenden) | ✓ (alles) | ✓ (UHD: Lager; Abteilungsleiter: freigegebene Werkzeuge; Benachrichtigungen) | – | – |
| Eigene Links | ✓ (nur eigene) | ✓ (nur eigene) | Datenbank (technisch) | – |
| Abteilungs-Links lesen | ✓ | ✓ (alle Rollen) | – | – |
| Abteilungs-Links anlegen, ändern, löschen | ✓ (protokolliert) | – | – | – |
| Benachrichtigungen (je Konto entfernen) | Uptime, Zertifikate, Lager, Härtung, eigene Freigaben, eigene Aufgaben (zugewiesen, kommentiert, fällig) | Lager | – | – |
| Nutzer: Werkbank-Zugang vergeben/entziehen | ✓ (nie das eigene Konto; letzter Admin geschützt) | – | – | – |
| Nutzer: Konto endgültig löschen | ✓ (Bestätigung per Anmeldename; nur Konten mit Werkbank-Zugang oder in der Werkbank angelegte; nie das eigene, nie der letzte Admin; protokolliert `user.delete`) | – | – | – |
| Onboarding: ansehen | ✓ | wenn *Onboarding intern: Lesen* | – | – |
| Onboarding: starten, abhaken, Vorlagen pflegen | ✓ (protokolliert `onboarding.*`) | wenn *Onboarding intern: Bearbeiten*; sonst eigene Schritte im eigenen Onboarding abhaken (alle Rollen) | – | – |
| Onboarding löschen | ✓ (protokolliert) | – | – | – |
| Offboarding: ansehen (was die Person noch hat, Checkliste) | ✓ (mit Vault-Namen) | wenn *Offboarding: Lesen* (Vault nur Anzahl) | – | – |
| Offboarding: starten, abhaken, abschließen, Vorlage pflegen | ✓ (protokolliert `offboarding.*`) | wenn *Offboarding: Bearbeiten*; Abschluss mit offenen Punkten nur mit Begründung | – | – |
| Offboarding: Aufgaben und Doku an die Nachfolge übertragen | ✓ (protokolliert `offboarding.transfer`) | mit *Offboarding: Bearbeiten* **und** *Aufgaben* bzw. *Dokumentation: Bearbeiten* | – | – |
| Offboarding: Konto sperren, löschen | ✓ (protokolliert `user.disable`, `offboarding.delete`) | – | – | – |
| Besprechungen: ansehen, drucken | ✓ | wenn *Besprechungen: Lesen* | – | – |
| Besprechungen: anlegen, mitschreiben, abschließen | ✓ (protokolliert `meeting.*`) | wenn *Besprechungen: Bearbeiten* | – | – |
| Besprechung wieder öffnen, löschen | ✓ | wer sie angelegt hat (mit *Besprechungen: Bearbeiten*) | – | – |
| Besprechung: Aufgaben ins Kanban übernehmen | ✓ (protokolliert `task.create`, `meeting.tasks`) | nur mit *Besprechungen: Bearbeiten* **und** *Aufgaben: Bearbeiten* | – | – |
| Wiederkehrende Aufgaben: ansehen | ✓ | wenn *Aufgaben: Lesen* | – | – |
| Wiederkehrende Aufgaben: anlegen, ändern, pausieren, jetzt anlegen | ✓ (protokolliert `task.recurrence.*`) | wenn *Aufgaben: Bearbeiten* | – | – |
| Wiederkehrende Aufgabe löschen | ✓ | wer sie angelegt hat (mit *Aufgaben: Bearbeiten*) | – | – |
| Doku: Verantwortliche, Prüfintervall, Überprüfung bestätigen | ✓ (protokolliert `doc.review`) | wenn *Dokumentation: Bearbeiten* und der Ordner sichtbar ist | – | – |
| Startseite je Rolle festlegen | ✓ (protokolliert `home.role_layout`) | – | – | – |
| Anwesenheit & Vertretung: ansehen | ✓ | wenn *Anwesenheit & Vertretung: Lesen* | – | – |
| Anwesenheit & Vertretung: Einträge für alle anlegen, ändern, löschen | ✓ (protokolliert `team_calendar.*`) | wenn *Anwesenheit & Vertretung: Bearbeiten* | – | – |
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
5. Oberflächen hinter dem Bastion (vCenter, ISP, ISP Plus, Proxy …; nur die benötigten und gesondert beantragten): unter *Einstellungen → Nutzer* je Oberfläche die eigene Spalte anhaken, für ganze Rollen unter *Einstellungen → Rollen → Infrastruktur*. Nur für Konten mit Werkbank-Zugang; die TOTP-Einrichtung wird erzwungen. Protokoll `user.bastion_grant` (mit Name der Oberfläche).
6. Einweisung (Benutzerhandbuch, Hinweis zur Protokollierung).
7. Die Person richtet am selben Tag ihr Vault-TOTP ein (Benutzerhandbuch, „Vault entsperren“).

## Neue und selbst registrierte Konten

Neue Konten haben **keinen** Werkbank-Zugang – egal ob in der Werkbank angelegt oder im Service-Portal selbst registriert (die Selbstregistrierung ist eine Funktion des Portals und bleibt dort). Zugang entsteht ausschließlich durch die Mitgliedschaft in `/Werkbank-Admins`, `/Werkbank-UHD` bzw. `/Werkbank-Abteilungsleiter`, die nur eine Werkbank-Admin-Person vergibt (Default-Deny im Backend). Absicherung:

* `scripts/keycloak-client.mjs` entfernt Werkbank-Rollen aus der Standardrolle `default-roles-<realm>` und Werkbank-Gruppen aus den Standardgruppen.
* *Einstellungen → Nutzer* prüft das laufend (Recht `view-realm`, nur lesend) und warnt rot bei Abweichung.
* Beim Anlegen prüft die Werkbank die **effektiven** Rollen des neuen Kontos; mehr als vergeben → Warnung und Protokolleintrag `user.create` mit Ergebnis *failure*.

## Entzug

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
* **Austritt bzw. Auftragsende:** Unter *Werkzeuge → Offboarding* ein Offboarding starten; es zeigt, was die Person noch hat (Geräte, Transponder, Aufgaben, Doku, Vault, Vertretungen), überträgt Aufgaben und Doku an die Nachfolge und sperrt das Konto. Danach Zugang entziehen oder Konto löschen. Löschen wirkt auch im Service-Portal (gemeinsames Keycloak); bei nur vorübergehender Abwesenheit sperren.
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
