---
title: "Rollen- und Berechtigungskonzept"
subtitle: "Admin-Werkbank – Rollen, Vergabe, Rezertifizierung (BSI ORP.4)"
version: "3.9"
date: "Januar 2027"
classification: "Intern"
audience: "IT-Leitung, ISB, Keycloak-Administration, Linux-Administration"
---

# Grundsätze

* **Least Privilege:** Jede Rolle hat nur die Rechte, die sie für ihre Aufgabe braucht.
* **Need to know:** Zugang zur Werkbank bekommt nur, wer ihn für die Arbeit braucht. Alles außerhalb der Rolle Admin muss ausdrücklich freigegeben werden (Default-Deny).
* **Funktionstrennung:** Wer den Server betreibt, kann den Vault nicht allein entsperren. Niemand ändert die eigenen Rechte.
* **Nachvollziehbarkeit:** Vergabe, Entzug und Nutzung von Rechten stehen im Protokoll.
* **Keine Sammelkonten:** Jede Person nutzt ihr persönliches Konto mit zweitem Faktor.

# Rollen

## Rollen für Personen

Die Konten liegen im Keycloak des Service-Portals. Eine Rolle bekommt ein Konto über die Mitgliedschaft in einer Gruppe, die die gleichnamige Realm-Rolle trägt.

| Rolle | Gruppe und Realm-Rolle | Rechte |
|---|---|---|
| **Admin** | `/Werkbank-Admins`, Rolle `werkbank-admin` | alle Funktionen der Werkbank. Nur Admins nutzen Vault, Remote Access (SSH, RDP), Sicherheit, Protokoll und Einstellungen |
| **User-Help-Desk (UHD)** | `/Werkbank-UHD`, Rolle `werkbank-uhd` | Startseite, eigene Links, Abteilungs-Links, Benachrichtigungen, Suche. Dazu die freigegebenen Seiten und Werkzeuge. Vorgabe: *Lager* mit *Bearbeiten*, sonst nichts |
| **Abteilungsleitung** (in der Oberfläche *Abteilungsleiter*) | `/Werkbank-Abteilungsleiter`, Rolle `werkbank-abteilungsleiter` | wie UHD, aber ohne Vorgabe: Seiten und Werkzeuge nur nach Freigabe |
| **Extern** | `/Werkbank-Extern`, Rolle `werkbank-extern` | für Dienstleister und Partner: Startseite, eigene Links, Benachrichtigungen, Suche und **nur die einzeln freigegebenen Seiten und Werkzeuge**. Nie Abteilungs-Links |
| Kein Zugang | alle übrigen Konten des Realms | keine; Versuche werden protokolliert (`auth.denied`, Grund `missing_role`) |

Die Namen der Realm-Rollen lassen sich in der `.env` ändern (`WERKBANK_ROLE`, `WERKBANK_UHD_ROLE`, `WERKBANK_LEAD_ROLE`, `WERKBANK_EXTERN_ROLE`); eine leere Angabe schaltet die jeweilige Rolle ab.

## Zugänge ohne Rolle

| Zugang | Voraussetzung | Umfang |
|---|---|---|
| Öffentliche Statusseite | keine Anmeldung; Netze aus `STATUS_ALLOW_CIDR` | nur öffentliche Namen, Status und Verfügbarkeit der freigegebenen Dienste |
| Empfangende einer Bereitstellung | Einmal-Link und PIN; Netze aus `SHARE_ALLOW_CIDR` | genau eine bereitgestellte Datei, zeitlich und in der Zahl der Abrufe begrenzt |
| Service-Portal (Kopplung) | Dienstkonto `servicerequest-werkbank` mit Rolle `werkbank-integration`; nur wenn `INTEGRATION_ENABLED=1`; nur von `INTEGRATION_ALLOW_CIDR` | nur `/api/integration/`: Lagerstand lesen, per Ticket ausbuchen, zu einem Ticket und zur antragstellenden Person die ausgegebenen Geräte lesen, Tage mit Fehlzeiten ohne Art oder Grund lesen, freigegebenes Zertifikat abholen |
| Patch-Agenten der Server | Token je Server; Netze aus `AGENT_ALLOW_CIDR` | nur melden (`/api/agent/patch-report`, `/api/agent/security-report`): Patch-Stand, Härtungsbericht, Anmeldeereignisse, Honeypot-Zugriffe. Kein lesender Zugriff auf Daten der Werkbank; nur die Agent-Skripte und das CA-Zertifikat sind ohne Token abrufbar |
| Oberflächen am vCenter-Bastion (vCenter, ISP, ISP Plus, Proxy …) | je Oberfläche eine Gruppe `/Bastion/<name>`; die Elterngruppe `/Bastion` trägt die Realm-Rolle `bastion-zugang`. Nur wenn `BASTION_URL` gesetzt ist | kein Recht in der Werkbank selbst: Der Menüpunkt *Bastion* zeigt nur die freigegebenen Oberflächen. Den Zugriff prüft der Bastion je Oberfläche (Gruppe, Kennwort und TOTP bei jeder Anmeldung) |

## Wie das Backend prüft

Jede Anfrage an die Schnittstelle braucht ein gültiges Token mit einer Werkbank-Rolle und zweitem Faktor. Danach gilt:

1. **Rangfolge:** Hat ein Konto mehrere Rollen, gilt die weitreichendste: Admin vor UHD vor Abteilungsleitung vor Extern.
2. **Positivliste für alle Rollen:** eigenes Konto (`/api/me`), Startseite (`/api/home`), eigene Links (`/api/links`), Benachrichtigungen (`/api/notifications`), Suche (`/api/search`), das eigene Onboarding (`/api/onboarding/mine`) und die Türen zu Werkzeugen und Whiteboard (`/api/tools/`, `/api/whiteboards`). Die Abteilungs-Links (`/api/team-links`) lesen alle außer Extern.
3. **Seiten:** Alles Weitere erreichen UHD, Abteilungsleitung und Extern nur, wenn die Seite für ihre Rolle freigegeben ist (nächstes Kapitel).
4. **Werkzeuge:** Hinter den Türen prüft das Backend je Werkzeug die Freigabe der Rolle.
5. **Alles andere** wird abgewiesen und protokolliert (`auth.denied` mit Grund `admin_only`, `page_not_granted`, `read_only` oder `tool_not_granted`). Das gilt auch für Bereiche, die später dazukommen.

Das Dienstkonto des Service-Portals erreicht ausschließlich `/api/integration/`; Personen erreichen diesen Pfad nie (Grund `integration_scope`).

# Freigaben

## Seiten je Rolle

Unter *Einstellungen → Rollen* legt eine Admin-Person je Seite und Rolle die Stufe fest: **Aus**, **Lesen** oder **Bearbeiten** (Tabelle `page_grants`). Was nicht freigegeben ist, sieht die Rolle nicht, und die Schnittstelle weist es ab. Admins haben immer alles.

| Seite | Schnittstellen | Vorgabe UHD | Vorgabe Abteilungsleitung | Vorgabe Extern |
|---|---|---|---|---|
| Aufgaben (mit Projekten und wiederkehrenden Aufgaben) | `/api/tasks` | Aus | Aus | Aus |
| Uptime (mit Wartungsfenstern) | `/api/monitors`, `/api/dashboard`, `/api/maintenance` | Aus | Aus | Aus |
| Server & IPs (mit Patch-Stand im Steckbrief) | `/api/hosts`, `/api/subnets`, `/api/patches` | Aus | Aus | Aus |
| Lager (mit Türtranspondern) | `/api/stock` | **Bearbeiten** | Aus | Aus |
| Dokumentation | `/api/docs` | Aus | Aus | Aus |
| Zertifikats-Ablauf (nur *Aus* oder *Lesen*) | `/api/certs` | Aus | Aus | Aus |
| Onboarding intern | `/api/onboarding`, `/api/onboarding-templates` | Aus | Aus | Aus |
| Besprechungen | `/api/meetings` | Aus | Aus | Aus |
| Anwesenheit & Vertretung | `/api/team-calendar` | Aus | Aus | Aus |
| Offboarding | `/api/offboarding`, `/api/offboarding-template` | Aus | Aus | Aus |

**Fest nur für Admins, nicht freigebbar:**

| Bereich | Grund |
|---|---|
| Vault | Geheimnisse; die Entsperrung mit persönlichem TOTP und OpenBao ist nur für Admins vorgesehen |
| Protokoll | enthält alle Aktionen aller Personen (personenbezogen, Revision) |
| Einstellungen | Nutzer, Rollen, Zertifikat: Wer hier ändern darf, kann sich selbst mehr Rechte geben |
| Sicherheit | Härtung, Patch-Stand, Anmeldungen mit Quell-IP, Zugriffsprüfung über alle Keycloak-Rollen, Honeypot und Sitzungsaufzeichnungen |
| SSH (auch *Mehrere Server*) und Remote Desktop | Anmeldung auf Servern mit **eigenem** Schlüssel bzw. eigenen Zugangsdaten aus dem Vault |

Diese Bereiche erscheinen in der Rollenverwaltung nur zur Information, mit dem Grund daneben.

**Regeln zu den Stufen:**

* **Lesen** erlaubt nur `GET` und `HEAD`. Jede ändernde Anfrage wird mit 403 (`read_only`) abgewiesen und protokolliert. Die Oberfläche blendet die Knöpfe zum Bearbeiten aus und zeigt einen Hinweis.
* Jede Änderung der Freigaben wird protokolliert (`role.pages`, z. B. `uptime|lead: aus → read`) und wirkt nach spätestens 15 Sekunden. Die Härtungsübersicht zeigt die aktuellen Freigaben als Hinweis.
* Die Oberfläche markiert die personenbezogenen Seiten (*Onboarding intern*, *Offboarding*, *Besprechungen*, *Anwesenheit & Vertretung*).

**Was auch auf freigegebenen Seiten Admins vorbehalten bleibt:**

* Aufgaben, Projekte, Doku-Seiten, Onboardings, Offboardings und Transponder **löschen**; die Spalten des Kanban-Boards anpassen.
* Ordner der Dokumentation auf Gruppen beschränken.
* Agent-Token für den Patch-Stand ausstellen oder widerrufen.
* Die Felder der öffentlichen Statusseite an Monitoren.
* Vault-Einträge an Servern und im Zertifikats-Ablauf: Andere Rollen sehen keine Verweise in den Vault.
* Konto sperren im Offboarding (gleiche Schnittstelle wie *Einstellungen → Nutzer*).

**Besonderheiten einzelner Seiten:**

* **Aufgaben:** „Zuständig“ kann nur werden, wer Admin ist oder eine Rolle mit *Aufgaben: Bearbeiten* hat und sich schon einmal an der Werkbank angemeldet hat. Eine Aufgabe kann bis zu 20 Zuständige haben; die Regel gilt für jede einzelne Person.
* **Anwesenheit in den Aufgaben:** Die Schaltfläche *Anwesenheit einblenden* auf der Seite *Aufgaben* zeigt Einträge aus *Anwesenheit & Vertretung*. Sie erscheint nur mit der Freigabe *Anwesenheit & Vertretung* (Lesen genügt), und die Schnittstelle `/api/team-calendar` prüft dieselbe Freigabe. Die Freigabe *Aufgaben* allein zeigt also keine Abwesenheiten.
* **Server & IPs:** Den Patch-Stand eines einzelnen Servers zeigt der Steckbrief. Die Übersicht *Sicherheit → Patch-Stand* sehen nur Admins. Im Steckbrief erscheinen Uptime, Aufgaben und Doku nur mit der jeweiligen Freigabe, Sitzungen und Zertifikate nie.
* **Lager:** Die Freigabe umfasst die Suche in den Keycloak-Konten bei der Ausgabe (Name, Anmeldename, E-Mail aller Konten des Realms) und den Konto-Status je Person. Lager-Hinweise der Glocke gehen an Admins und alle Rollen mit Lager-Freigabe.
* **Zertifikats-Ablauf:** enthält keine Geheimnisse (Name, Aussteller, Server, Ablaufdatum) und kann nur gelesen werden.
* **Onboarding intern:** enthält Namen, Startdatum und Notizen neuer Kolleginnen und Kollegen. Die eigenen Schritte im eigenen Onboarding kann jede Rolle abhaken, auch ohne Freigabe.
* **Offboarding:** Wer es lesen darf, sieht Geräte, Transponder, Aufgaben, Doku-Titel (nur aus sichtbaren Ordnern), Vertretungen und den Konto-Status der Person, **Vault-Einträge nur als Anzahl**. Übertragen an die Nachfolge braucht zusätzlich *Aufgaben: Bearbeiten* bzw. *Dokumentation: Bearbeiten*. Die Nachfolge muss ein Konto mit Werkbank-Zugang sein. Bei Aufgaben mit mehreren Zuständigen ersetzt sie nur die ausscheidende Person.
* **Besprechungen:** Aufgaben ins Kanban übernehmen kann nur, wer zusätzlich *Aufgaben: Bearbeiten* hat.
* **Suche:** liefert je Rolle nur Treffer aus freigegebenen Seiten. Vault-Einträge findet sie nur für Admins, Geheimnisse nie.
* **Glocke:** Hinweise zu Härtung, Anmeldungen, Honeypot, Zertifikaten und die Erinnerung an die Zugriffsprüfung gehen nur an Admins.

**Empfehlung für Extern:** nur die Seiten freigeben, die der Auftrag wirklich braucht (z. B. *Server & IPs* lesend für den Netzwerkdienstleister), bevorzugt nur *Lesen*, und die Freigabe mit dem Auftragsende wieder auf *Aus* setzen.

## Werkzeuge je Rolle

Unter *Werkzeuge → Berechtigungen* (und gleichlautend unter *Einstellungen → Rollen*) legt eine Admin-Person fest, welche Werkzeuge UHD, Abteilungsleitung und Extern nutzen dürfen (Tabelle `tool_grants`). Ohne Freigabe sieht die Rolle das Werkzeug nicht. Admins haben immer alle Werkzeuge.

* **Werkzeuge mit Server-Anteil** (CSV-Ersteller, Whiteboard, Zertifikat auslesen) prüft das Backend bei jedem Aufruf. Fehlt die Freigabe, antwortet es mit 403 und protokolliert `auth.denied` (Grund `tool_not_granted`).
* **Reine Browser-Werkzeuge** (Firewall-Antrag) arbeiten nur im Browser und verarbeiten keine Daten der Werkbank. Hier blendet die Freigabe sie nur aus.
* Die festen Felder des CSV-Erstellers ändert nur eine Admin-Person; anderen Rollen zeigt die Werkbank sie maskiert.
* Whiteboard-Tafeln löscht, wer sie angelegt hat, oder eine Admin-Person.
* Jede Änderung wird protokolliert (`tool.permissions`, mit hinzugefügten und entzogenen Freigaben) und wirkt nach spätestens 15 Sekunden.

Werkzeuge mit eigener Seite (Dokumentation, Onboarding intern, Offboarding, Besprechungen, Anwesenheit & Vertretung) sind Seiten-Freigaben und stehen in der Tabelle oben.

## Bastion je Rolle

Unter *Einstellungen → Rollen* gibt eine Admin-Person im Abschnitt *Bastion* Oberflächen am vCenter-Bastion für UHD, Abteilungsleitung oder Extern frei (Vorgabe *Aus*). Einzelne Personen bekommen Oberflächen unter *Einstellungen → Nutzer*.

* **Wirkung:** Die Werkbank nimmt alle Personen der Rolle in `/Bastion/<name>` auf. Menüpunkt und Zugriff am Bastion hängen an derselben Gruppe und stimmen deshalb immer überein.
* **Herkunft:** Die Tabelle `bastion_role_members` hält fest, was über eine Rolle kam. Abschalten, Rollenwechsel und *Kein Zugang* entziehen genau das; einzeln vergebene Rechte bleiben (außer bei *Kein Zugang*).
* **Admins** sind ausgenommen und bekommen Oberflächen nur einzeln durch eine andere Admin-Person. Wer selbst Mitglied einer Rolle ist, kann ihr nichts freigeben.
* **Abgleich** nach jeder Änderung und alle fünf Minuten. Wer eine Person direkt in Keycloak aus der Gruppe nimmt, muss auch die Rollenfreigabe abschalten, sonst wird sie wieder eingetragen.
* **Protokoll:** `role.infrastructure` (Vorgabe), `user.bastion_grant` und `user.bastion_revoke` je Person mit `via: rolle`. Der Nachweis der Zugriffsprüfung listet die Freigaben je Rolle.
* **Empfehlung:** vCenter und Sicherungssysteme nur einzeln vergeben; je Rolle nur, was wirklich alle brauchen.

## Vault nach Dienststellen

Die Trennung der Werkbank nach Dienststellen (Standorten) ist zurückgestellt und ausgeschaltet (`SITES_ENABLED`, Vorgabe aus): Es gilt allein die Rolle, und Neues gehört zur Haupt-Dienststelle. Eine Ausnahme ist der Vault. Hat eine Werkbank aus der Zeit mit eingeschalteter Trennung gespeicherte Zuordnungen von Admins zu Dienststellen, wirken sie dort weiter:

* Admins sehen und nutzen nur die Vault-Einträge ihrer Dienststellen. Das gilt auch für Suche, Zertifikats-Ablauf, Glocke, Startseite, Honeypot-Liste und das Ausrollen von Zertifikaten.
* Admins ohne Zuordnung gehören zur Haupt-Dienststelle. Ist dort niemand eingetragen, zählt jede Admin-Person dazu.
* Hat eine Dienststelle keine Admins mehr, sieht die Haupt-Dienststelle deren Einträge. Sonst käme niemand mehr daran.
* Das Protokoll sehen Admins der Haupt-Dienststelle vollständig, einschließlich der Namen aller Vault-Einträge. Für die übrigen Admins fehlen fremde Vault-Vorgänge, und der Export ist gesperrt.
* Ausgeschaltet lassen sich die Zuordnungen in der Oberfläche nicht ändern. Verliert eine Person die Rolle Admin, wird ihre Zuordnung gelöscht.

Gibt es nur die Haupt-Dienststelle, also bei jeder neu installierten Werkbank, sehen alle Admins alle Einträge, ausgenommen die persönlichen (siehe Matrix). Die Trennung ist eine Zugriffsregel der Anwendung, keine eigene Verschlüsselung je Dienststelle. Alle Regeln stehen in `docs/dienststellen-zurueckgestellt.md` im Repository.

# Technische Rollen und Konten

## Technische Rollen

| Rolle | System | Rechte | Inhaber |
|---|---|---|---|
| `werkbank_migrator` | PostgreSQL | Eigentümer des Schemas, DDL | Migrations-Container |
| `werkbank_app` | PostgreSQL | DML auf Fachtabellen; Protokoll nur INSERT und SELECT; Löschung nur über `apply_retention` | Backend |
| `postgres` | PostgreSQL | Superuser | nur Betrieb (Backup, Notfall) |
| AppRole `werkbank` | OpenBao | nur Ver- und Entschlüsseln mit `werkbank-tresor`; mit eingerichtetem Recht zusätzlich Versiegeln (`werkbank-seal`) | Backend |
| AppRole `werkbank-backup` | OpenBao | nur Raft-Snapshot lesen (Einzelserver) | Backup-Skript |
| Root-Token | OpenBao | alles | existiert nicht dauerhaft; nur mit Quorum erzeugbar |
| Dienstkonto `werkbank` | AlmaLinux | rootless Podman, keine Login-Shell, kein sudo | Container-Laufzeit |
| Admin-Konten | AlmaLinux | SSH mit Schlüssel, sudo nach Härtungsvorgabe | Linux-Administration |
| Schlüsselverwahrende | OpenBao | je ein Schlüsselteil | 5 benannte Personen |

Im Bastion-Cluster kommen die Datenbankrollen `replicator`, `rewinder` und `openbao` hinzu (Replikation und Speicher von OpenBao); sie werden vom Cluster-Skript angelegt und nur zwischen den Knoten verwendet.

## Keycloak-Clients

| Client | Typ | Zweck |
|---|---|---|
| `werkbank-frontend` | öffentlich, PKCE S256, Redirect nur auf die Werkbank | Anmeldung im Browser |
| `werkbank-api` | nur Audience (bearer-only) | Zielgruppe der Tokens |
| `werkbank-admin-api` | vertraulich, nur Service-Account (optional) | Nutzerverwaltung, Zugriffsprüfung, Lager-Personensuche und Push von Zertifikaten an das Portal. Rechte aus `realm-management`: `query-users`, `view-users`, `query-groups`, `manage-users` und nur lesend `view-realm`. Keine Realm-, Client- oder Rollenverwaltung; `view-clients` wird bewusst nicht vergeben, weil es Client-Secrets lesbar machen würde |
| `servicerequest-werkbank` | vertraulich, nur Service-Account (optional) | Kopplung mit dem Service-Portal, Rolle `werkbank-integration` |

# Berechtigungsmatrix

Die Spalte **Andere Rollen** gilt für UHD, Abteilungsleitung und Extern gleichermaßen: Maßgeblich ist die Freigabe der Seite bzw. des Werkzeugs für die jeweilige Rolle. „–“ heißt: für keine dieser Rollen möglich. Die Spalten **Host** (Linux-Administration ohne Werkbank-Rolle) und **Schlüsselteil** (Schlüsselverwahrende ohne Werkbank-Rolle) zeigen, was außerhalb der Anwendung möglich ist.

## Persönliches und Startseite

| Funktion | Admin | Andere Rollen | Host | Schlüsselteil |
|---|---|---|---|---|
| Startseite, je Konto anpassbar | ✓ | ✓ (nur Karten zu freigegebenen Bereichen) | – | – |
| Startseite je Rolle festlegen | ✓ (protokolliert `home.role_layout`) | – | – | – |
| Eigene Links | ✓ (nur eigene) | ✓ (nur eigene) | Datenbank (technisch) | – |
| Abteilungs-Links lesen | ✓ | ✓ außer Extern | – | – |
| Abteilungs-Links anlegen, ändern, löschen | ✓ (protokolliert) | – | – | – |
| Benachrichtigungen, je Konto entfernen | ✓ (alle Arten) | ✓ (eigene Aufgaben und Freigaben, Hinweise freigegebener Seiten wie Lager) | – | – |
| Globale Suche | ✓ | nur freigegebene Seiten | – | – |

## Aufgaben, Uptime, Server & IPs

| Funktion | Admin | Andere Rollen | Host | Schlüsselteil |
|---|---|---|---|---|
| Aufgaben und Projekte ansehen | ✓ | mit *Aufgaben: Lesen* | Datenbank (technisch) | – |
| Aufgaben anlegen, ändern, kommentieren, verschieben, übernehmen, zuweisen; Projekte anlegen und ändern | ✓ | mit *Aufgaben: Bearbeiten* | – | – |
| Aufgabe oder Projekt löschen, Spalten anpassen | ✓ (protokolliert) | – | – | – |
| Anwesenheit über Board, Liste und Zeitstrahl einblenden | ✓ | mit *Aufgaben: Lesen* **und** *Anwesenheit & Vertretung: Lesen* | – | – |
| Kommentare und Verlauf ändern oder löschen | – (nur anfügen) | – | – | – |
| Wiederkehrende Aufgaben ansehen | ✓ | mit *Aufgaben: Lesen* | – | – |
| Wiederkehrende Aufgaben anlegen, ändern, pausieren, jetzt anlegen | ✓ (protokolliert `task.recurrence.*`) | mit *Aufgaben: Bearbeiten* | – | – |
| Wiederkehrende Aufgabe löschen | ✓ | wer sie angelegt hat (mit *Aufgaben: Bearbeiten*) | – | – |
| Uptime ansehen | ✓ | mit *Uptime: Lesen* | – | – |
| Monitore pflegen, Wartungsfenster planen und beenden | ✓ | mit *Uptime: Bearbeiten* (ohne die Felder der Statusseite) | – | – |
| Monitor auf der öffentlichen Statusseite zeigen, Statusseite gestalten | ✓ | – | – | – |
| Server, Netze und Steckbrief ansehen | ✓ (alle Abschnitte) | mit *Server & IPs: Lesen*; Abschnitte je Freigabe, Sitzungen und Zertifikate nie | – | – |
| Server und Netze pflegen, exportieren | ✓ | mit *Server & IPs: Bearbeiten* | – | – |
| Patch-Agent-Token ausstellen oder widerrufen | ✓ (protokolliert) | – | richtet den Agenten ein (root bzw. Administrator) | – |

## Remote Access

| Funktion | Admin | Andere Rollen | Host | Schlüsselteil |
|---|---|---|---|---|
| Web-SSH-Terminal öffnen | ✓ nur mit **eigenen** SSH-Schlüsseln (Vault entsperrt, protokolliert, aufgezeichnet) | – | – | – |
| SSH auf mehreren Servern (bis 10 je Lauf) | ✓ wie Web-SSH je Server; Lauf protokolliert (`ssh.batch.run`), riskante Befehle nur mit Bestätigung | – | – | – |
| Remotedesktop öffnen, RDP-Zertifikat bestätigen | ✓ nur mit **eigenen** RDP-Zugängen (Vault entsperrt, protokolliert, aufgezeichnet; Zertifikatswechsel an alle Admins gemeldet) | – | – | – |
| Schnellbefehle, Reihenfolge und Favoriten | ✓ nur für das eigene Konto | – | – | – |
| SSH- und RDP-Sitzungen ansehen, laufende beenden, Aufzeichnungen abspielen, Host-Schlüssel zurücksetzen | ✓ (unter *Sicherheit*; Abspielen nur mit entsperrtem Vault, protokolliert) | – | – | – |
| Aufbewahrung der Aufzeichnungen ändern | ✓ (protokolliert `recording.retention.update`) | – | Vorgabe in `.env` | – |

## Vault und OpenBao

| Funktion | Admin | Andere Rollen | Host | Schlüsselteil |
|---|---|---|---|---|
| Vault entsperren (eigenes TOTP) | ✓ (je Anmeldung, 10 Minuten) | – | – | – |
| Vault-TOTP anderer zurücksetzen | ✓ (nie das eigene) | – | Datenbank (Notfall) | – |
| Metadaten der Einträge sehen | ✓ (nach dem Entsperren; nur Einträge der eigenen Dienststellen) | – | Datenbank (technisch) | – |
| Geheimnis anzeigen, herunterladen | ✓ (protokolliert) | – | – (nur Chiffrat) | – |
| SSH-Schlüssel nutzen | ✓ nur die Person, die ihn hochgeladen hat. Der private Schlüssel ist für niemanden abrufbar | – | – | – |
| RDP-Zugang sehen und nutzen | ✓ nur die besitzende Person. Das Kennwort ist nach der ersten Nutzung für niemanden anzeigbar | – | – | – |
| Vault-Hygiene (alte und mehrfache Kennwörter) | ✓ (Vault entsperrt, ohne fremde RDP-Zugänge, protokolliert `vault.hygiene.check`) | – | – | – |
| Zertifikat bereitstellen (Link und PIN), zurückziehen | ✓ (protokolliert) | – | – | – |
| Zertifikat ausrollen, zurückrollen | ✓ (Vault entsperrt, protokolliert `cert.rollout.*`) | – | – | – |
| Zertifikats-Ablauf | ✓ (ohne Vault-Entsperrung, nur öffentliche Daten) | mit *Zertifikats-Ablauf: Lesen* (ohne Verweise in den Vault) | – | – |
| OpenBao über die Oberfläche einrichten | ✓ mit zweitem Faktor und Vault-Code | – | Skript `openbao-init.sh` | erhält einen Teil |
| OpenBao entsperren | ✓ gibt den eigenen Teil auf der Vault-Seite ein (zweiter Faktor; je Konto ein Teil pro Vorgang) | – | Skript `openbao-unseal.sh`; allein nicht möglich | 3 von 5 gemeinsam |
| OpenBao versiegeln | ✓ mit zweitem Faktor und eigenem Vault-Code; Protokoll und Glocke an alle Admins | – | Neustart des Containers | – |
| Recht zum Versiegeln einrichten oder entfernen | ✓ zusammen mit drei Teilen | – | Skript `openbao-seal-recht.sh` | 3 von 5 gemeinsam |

## Sicherheit, Protokoll, Einstellungen

| Funktion | Admin | Andere Rollen | Host | Schlüsselteil |
|---|---|---|---|---|
| Härtung aller Server, Patch-Stand-Übersicht, Anmeldungen | ✓ | – | – | – |
| Honeypot: Treffer ansehen und bewerten, Honeypots und Ausnahmen pflegen | ✓ (protokolliert) | – | legt die Honeypot-Datei aus (`koeder.sh`) | – |
| Log-Server: Zustand sehen, Protokolle durchsuchen und exportieren | ✓ (nur Haupt-Dienststelle; mit Anlass, protokolliert `logserver.*`) | – | `logserver-ctl` auf dem Log-Server | – |
| Log-Server verbinden oder Verbindung entfernen | ✓ (protokolliert) | – | Freigabe mit `logserver-ctl werkbank-freigeben` auf dem Log-Server | – |
| Zugriffsüberprüfung anlegen, entscheiden, abschließen | ✓ (protokolliert `access_review.*`) | – | – | – |
| Härtungsübersicht des Werkbank-Servers | ✓ (lesen) | – | erzeugt den Bericht (root-Timer) | – |
| Protokoll lesen, Hashkette prüfen, exportieren | ✓ (Export nur Haupt-Dienststelle) | – | Datenbank (technisch) | – |
| Nutzer anlegen, Zugang vergeben oder entziehen | ✓ (nie das eigene Konto; letzter Admin geschützt) | – | – | – |
| Kennwort oder zweiten Faktor zurücksetzen, sperren, abmelden | ✓ (nur Konten mit Werkbank-Zugang, nie das eigene) | – | – | – |
| Konto endgültig löschen | ✓ (Bestätigung per Anmeldename; nur Konten mit Werkbank-Zugang oder in der Werkbank angelegte; nie das eigene, nie der letzte Admin; protokolliert `user.delete`) | – | – | – |
| Oberflächen am vCenter-Bastion vergeben | ✓ (nie am eigenen Konto und nie für die eigene Rolle) | – | – | – |
| Seiten- und Werkzeug-Freigaben festlegen | ✓ (protokolliert) | – | – | – |
| TLS-Zertifikat der Werkbank hochladen oder zurücknehmen | ✓ (protokolliert) | – | `proxy/certs` auf dem Host | – |
| Backup und Wiederherstellung | – | – | ✓ | Teile für die Wiederherstellung von OpenBao |

## Lager und Türtransponder

| Funktion | Admin | Andere Rollen | Host | Schlüsselteil |
|---|---|---|---|---|
| Bestand, Geräte, Personen, Tickets, Prognose, Journal ansehen | ✓ | mit *Lager: Lesen* | – | – |
| Artikel und Geräte anlegen, buchen, ausgeben, zurücknehmen, Zuordnung ändern | ✓ | mit *Lager: Bearbeiten* | – | – |
| Personen-Suche in Keycloak bei der Ausgabe, Konto-Status je Person | ✓ | mit Freigabe *Lager* | – | – |
| Altbestand mit Konto verknüpfen, Sammelrücknahme | ✓ | mit *Lager: Bearbeiten* | – | – |
| Gerät löschen (mit Grund) | ✓ | mit *Lager: Bearbeiten* | – | – |
| Übernahmeprotokoll mit Unterschrift erfassen | ✓ | mit *Lager: Bearbeiten* (*Lesen*: nur ansehen) | – | – |
| Transponder ansehen | ✓ | mit *Lager: Lesen* | Datenbank (technisch) | – |
| Transponder erfassen, ausgeben, zurücknehmen, Verlust melden | ✓ | mit *Lager: Bearbeiten* | – | – |
| Transponder löschen (nicht ausgegeben, nicht verloren) | ✓ (protokolliert) | – | – | – |
| Journal oder Transponder-Verlauf ändern oder löschen | – (nur anfügen; der Verlauf wird nach Frist automatisch gelöscht) | – | – | – |

## Dokumentation und Werkzeuge

| Funktion | Admin | Andere Rollen | Host | Schlüsselteil |
|---|---|---|---|---|
| Dokumentation lesen | ✓ | mit *Dokumentation: Lesen*; beschränkte Ordner nur, wenn für die Rolle freigegeben | Datenbank (technisch) | – |
| Dokumentation schreiben, freigeben | ✓ | mit *Dokumentation: Bearbeiten* | – | – |
| Verantwortliche und Prüfintervall setzen, Überprüfung bestätigen | ✓ (protokolliert `doc.review`) | mit *Dokumentation: Bearbeiten*, wenn der Ordner sichtbar ist | – | – |
| Ordner auf Gruppen beschränken, Doku-Seite löschen | ✓ (protokolliert) | – | – | – |
| Dateien hochladen | – (gibt es für keine Rolle; Ausnahme: Zertifikate im Vault und unter *Einstellungen → Zertifikat*) | – | – | – |
| CSV-Ersteller: Dateien erzeugen | ✓ | wenn freigegeben | – | – |
| CSV-Ersteller: feste Felder ändern | ✓ | – | – | – |
| Whiteboard: Tafeln ansehen, anlegen, gemeinsam zeichnen | ✓ | wenn freigegeben | Datenbank (technisch) | – |
| Whiteboard: Tafel löschen | ✓ (alle) | nur selbst angelegte | – | – |
| Firewall-Antrag, Zertifikat auslesen | ✓ | wenn freigegeben | – | – |

## Onboarding, Offboarding, Besprechungen, Anwesenheit

| Funktion | Admin | Andere Rollen | Host | Schlüsselteil |
|---|---|---|---|---|
| Onboarding ansehen | ✓ | mit *Onboarding intern: Lesen* | – | – |
| Onboarding starten, abhaken, Vorlagen pflegen | ✓ (protokolliert `onboarding.*`) | mit *Onboarding intern: Bearbeiten*; die eigenen Schritte im eigenen Onboarding immer | – | – |
| Onboarding löschen | ✓ (protokolliert) | – | – | – |
| Offboarding ansehen (was die Person noch hat, Checkliste) | ✓ (mit Namen der Vault-Einträge) | mit *Offboarding: Lesen* (Vault nur als Anzahl) | – | – |
| Offboarding starten, abhaken, abschließen, Vorlage pflegen | ✓ (protokolliert `offboarding.*`) | mit *Offboarding: Bearbeiten*; Abschluss mit offenen Punkten nur mit Begründung | – | – |
| Aufgaben und Doku an die Nachfolge übertragen | ✓ (protokolliert `offboarding.transfer`) | mit *Offboarding: Bearbeiten* **und** *Aufgaben* bzw. *Dokumentation: Bearbeiten* | – | – |
| Konto im Offboarding sperren, Offboarding löschen | ✓ (protokolliert `user.disable`, `offboarding.delete`) | – | – | – |
| Besprechungen ansehen, drucken | ✓ | mit *Besprechungen: Lesen* | – | – |
| Besprechungen anlegen, mitschreiben, abschließen | ✓ (protokolliert `meeting.*`) | mit *Besprechungen: Bearbeiten* | – | – |
| Besprechung wieder öffnen, löschen | ✓ | wer sie angelegt hat (mit *Besprechungen: Bearbeiten*) | – | – |
| Aufgaben einer Besprechung ins Kanban übernehmen | ✓ (protokolliert `task.create`, `meeting.tasks`) | mit *Besprechungen: Bearbeiten* **und** *Aufgaben: Bearbeiten* | – | – |
| Anwesenheit & Vertretung ansehen | ✓ | mit *Anwesenheit & Vertretung: Lesen* | – | – |
| Einträge für alle anlegen, ändern, löschen | ✓ (protokolliert `team_calendar.*`) | mit *Anwesenheit & Vertretung: Bearbeiten* | – | – |

# Prozesse

## Vergabe

1. Antrag der vorgesetzten Stelle (Ticket im Service-Portal) mit Begründung und gewünschter Rolle.
2. Freigabe durch die IT-Leitung.
3. Konto bei Bedarf unter *Einstellungen → Nutzer → Nutzer anlegen* erzeugen (Vorgabe *Kein Zugang*). Das temporäre Kennwort persönlich oder telefonisch übergeben.
4. Zugang unter *Einstellungen → Nutzer* durch eine Admin-Person setzen. Das trägt das Konto in `/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter` bzw. `/Werkbank-Extern` ein. Hat das Konto noch keine Authenticator-App, erzwingt Keycloak die Einrichtung bei der nächsten Anmeldung. Ohne Nutzerverwaltung in der Werkbank: Gruppe in Keycloak setzen.
5. Oberflächen am vCenter-Bastion nur, soweit benötigt und gesondert beantragt: unter *Einstellungen → Nutzer* je Oberfläche die eigene Spalte anhaken, für ganze Rollen unter *Einstellungen → Rollen* im Abschnitt *Bastion*. Nur für Konten mit Werkbank-Zugang. Protokoll `user.bastion_grant` mit dem Namen der Oberfläche.
6. Einweisung (Benutzerhandbuch, Hinweis zur Protokollierung und Aufzeichnung). Dafür das **Onboarding intern** der Rolle starten; es enthält Verpflichtung, zweiten Faktor, Einweisung und Rückmeldung als Schritte.
7. Admins richten am selben Tag ihr Vault-TOTP ein (Benutzerhandbuch, *Vault entsperren*).

## Neue und selbst registrierte Konten

Neue Konten haben **keinen** Werkbank-Zugang, gleich ob sie in der Werkbank angelegt oder im Service-Portal selbst registriert wurden. Die Selbstregistrierung ist eine Funktion des Portals und bleibt dort. Zugang entsteht ausschließlich durch die Mitgliedschaft in einer der vier Werkbank-Gruppen, die nur eine Admin-Person vergibt. Absicherung:

* Die Keycloak-Einrichtung (`install/keycloak-setup.sh`) entfernt Werkbank-Rollen aus der Standardrolle `default-roles-<realm>` und Werkbank-Gruppen aus den Standardgruppen.
* *Einstellungen → Nutzer* prüft das laufend (Recht `view-realm`, nur lesend) und warnt rot bei Abweichung.
* Beim Anlegen prüft die Werkbank die **effektiven** Rollen des neuen Kontos. Hat es mehr als vergeben, erscheint eine Warnung, und im Protokoll steht `user.create` mit Ergebnis *failure*.

## Entzug und Austritt

* **Austritt oder Auftragsende:** unter *Werkzeuge → Offboarding* ein Offboarding starten. Es zeigt, was die Person noch hat (Geräte, Transponder, Aufgaben, Doku, Vault-Einträge, Vertretungen), überträgt Aufgaben und Doku an die Nachfolge und sperrt das Konto.
* **Zugang entziehen:** bei Wechsel der Aufgabe oder am letzten Arbeitstag unter *Einstellungen → Nutzer* den Zugang auf *Kein Zugang* setzen. Das beendet die Sitzungen sofort und entzieht alle Oberflächen des Bastions (Gruppen `/Bastion/<name>`). Eine offene Sitzung am vCenter-Bastion endet bei der nächsten Erneuerung, laut Einstellung des Bastions nach höchstens 4 Minuten.
* **Nur einzelne Oberflächen des Bastions entziehen:** deren Spalte abwählen (Protokoll `user.bastion_revoke`; die Sitzungen werden beendet, andere Oberflächen bleiben).
* **Konto löschen** wirkt auch im Service-Portal (gemeinsames Keycloak). Bei nur vorübergehender Abwesenheit sperren statt löschen. Mit dem Konto löscht die Werkbank die persönlichen Daten der Person: Links, Schnellbefehle, Vault-TOTP, eigene SSH-Schlüssel und RDP-Zugänge. Aus offenen Aufgaben wird die Person ausgetragen; weitere Zuständige bleiben.
* **Geheimnisse:** prüfen, welche Geheimnisse die Person angezeigt hat (Protokoll, Filter `vault`), und kritische Zugangsdaten am Zielsystem ändern.
* **Vault-TOTP** der Person unter *TOTP-Zugänge* zurücksetzen, wenn das Konto bestehen bleibt.
* **Schlüsselverwahrende:** War die Person schlüsselverwahrend, ist ein Rekey nötig (Kryptokonzept).

## Kennwort und zweiter Faktor

* Identität vorher sicher prüfen (Rückruf über die bekannte Nummer oder persönlich). Nie auf Zuruf per E-Mail.
* Das temporäre Kennwort persönlich oder telefonisch weitergeben, nicht per E-Mail oder Chat.
* Das eigene Konto kann niemand selbst zurücksetzen; dafür ist immer eine zweite Admin-Person nötig (Vier-Augen-Prinzip).
* Jede Aktion steht im Protokoll (`user.create`, `user.password_reset`, `user.otp_reset`, `user.disable`, `user.enable`, `user.logout`, `user.access`, `user.delete`).

## Rezertifizierung

**Quartalsweise Zugriffsüberprüfung:** Unter *Sicherheit → Zugriffsprüfung* legt eine Admin-Person je Quartal eine Überprüfung an; die Glocke erinnert daran. Die Werkbank liest dafür nur lesend aus Keycloak, wer in welcher Gruppe ist und welche Realm-Rolle direkt hat (Werkbank-, Bastion- und Portal-Rollen liegen im gemeinsamen Realm), dazu Keycloak-Adminrechte aus `realm-management`, soweit sie über Gruppen vergeben sind.

* Je Person wird *bleibt* oder *entziehen* mit Bemerkung entschieden. Abschließen geht erst, wenn alle entschieden sind; danach ist die Liste unveränderlich.
* Das PDF mit Ankreuzfeldern, den Rechten der Werkbank-Rollen und Unterschriftszeilen ist der Nachweis (ORP.4.A2/A8, NIST AC-2(3), AC-6(7)).
* Die Werkbank ändert dabei nichts selbst. Entzüge setzt die Admin-Person unter *Einstellungen → Nutzer*, im Portal bzw. in Keycloak um.
* Direkt, also nicht über eine Gruppe zugewiesene Keycloak-Adminrechte kann die Werkbank nicht lesen, weil sie `view-clients` bewusst nicht bekommt. Sie sind in der Liste als „nicht prüfbar“ vermerkt und werden in der Keycloak-Konsole geprüft.

**Halbjährliche Prüfung durch die IT-Leitung:**

* Mitglieder von `/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter` und `/Werkbank-Extern` (bei Externen: Läuft der Auftrag noch?),
* Seiten-, Werkzeug- und Bastion-Freigaben je Rolle,
* die Auswahlliste „Zuständig“ der Aufgaben (Tabelle `werkbank_people`),
* die Liste der TOTP-Zugänge zum Vault (keine fremden oder verwaisten Einträge),
* die Liste der Schlüsselverwahrenden.

Das Ergebnis wird dokumentiert:

| Datum | Prüfende Person | Mitglieder bestätigt | entzogen | Bemerkung |
|---|---|---|---|---|
| | | | | |

## Notfallzugang

Ist Keycloak kurz nicht erreichbar, bleiben angemeldete Personen auf ihrer Seite; die Werkbank erneuert die Anmeldung im Hintergrund, sobald Keycloak wieder antwortet. Neue Anmeldungen sind in dieser Zeit nicht möglich, und nach Ablauf des Tokens antwortet die Schnittstelle nicht mehr.

Fällt Keycloak länger aus, ist die Werkbank nicht nutzbar. Für diesen Fall liegen die wichtigsten Zugangsdaten (Hypervisor, Domänencontroller, Keycloak-Admin, Firewall) im **Notfallumschlag** im Tresorschrank der IT-Leitung. Geöffnet wird er nur im Vier-Augen-Prinzip mit Vermerk; danach werden die Kennwörter geändert und der Umschlag erneuert.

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
| 0.8 | Dezember 2026 | Seite Dokumentation, Wartungsfenster und Patch-Stand in bestehenden Freigaben, Web-SSH nur Admin, globale Suche |
| 0.9 | Dezember 2026 | Türtransponder unter der Freigabe *Lager*, Abteilungs-Links (lesen alle, ändern Admins) |
| 1.0 | Dezember 2026 | Web-RDP nur Admin (nicht freigebbar); Rolle Extern, Konten löschen, Onboarding je Rolle, Protokoll unter Einstellungen |
| 1.1 | Dezember 2026 | Seite *Sicherheit* nur Admin; quartalsweise Zugriffsüberprüfung für Werkbank, Portal und Keycloak mit PDF-Nachweis; Rolle Extern mit Seiten-Freigaben wie UHD und Abteilungsleitung |
| 1.2 | Dezember 2026 | Server-Steckbrief (Abschnitte je Freigabe), Zertifikats-Ablauf, SSH auf mehreren Servern, Vault-Hygiene (nur Admins) |
| 1.3 | Dezember 2026 | Zertifikats-Ablauf und Onboarding intern freigebbar; SSH und Remote Desktop in der Rollenliste, fest Admin; Patch-Stand und SSH-/RDP-Sitzungen unter *Sicherheit* |
| 1.4 | Dezember 2026 | *Sicherheit* wieder fest nur Admin; Patch-Stand für andere Rollen nur im Server-Steckbrief |
| 1.5 | Dezember 2026 | Datei-Konverter entfernt; kein Datei-Upload in der Dokumentation |
| 1.6 | Dezember 2026 | Lager je Person und Ticket: Keycloak-Suche und Konto-Status über die Freigabe *Lager* |
| 1.7 | Dezember 2026 | Neue Seiten *Besprechungen* und *Anwesenheit & Vertretung*; Übernahme ins Kanban nur mit *Aufgaben: Bearbeiten* |
| 1.8 | Dezember 2026 | Ordner der Dokumentation auf Gruppen beschränkbar (nur Admins); Dokumentation und Onboarding unter *Werkzeuge* |
| 1.9 | Dezember 2026 | Wiederkehrende Aufgaben unter *Aufgaben*, Doku-Überprüfung unter *Dokumentation*, Startseite je Rolle nur Admins |
| 2.0 | Dezember 2026 | Offboarding als freigebbare Seite: Vault nur Anzahl, Übertragen nur mit Aufgaben- bzw. Doku-Recht, Konto sperren nur Admins |
| 2.1 | Dezember 2026 | Betriebssystem AlmaLinux 10 |
| 2.2–3.4 | Dezember 2026 | Trennung nach Dienststellen in mehreren Schritten (Vault, Lager, Protokoll, Server, Uptime, Sitzungen, Aufgaben, Dokumentation, Besprechungen, On- und Offboarding, Werkzeuge); dazwischen 2.3 Oberflächen am vCenter-Bastion und 3.1 Infrastruktur je Rolle |
| 3.5 | Dezember 2026 | Trennung nach Dienststellen zurückgestellt (Schalter `SITES_ENABLED`, Vorgabe aus): Es gilt wieder allein die Rolle |
| 3.6 | Dezember 2026 | Vault: Sind Admins verschiedenen Dienststellen zugeordnet, sehen sie nur die Einträge ihrer Dienststelle |
| 3.7 | Dezember 2026 | Dienstkonto des Service-Portals liest Tage mit Fehlzeiten (ohne Art oder Grund) |
| 3.8 | Dezember 2026 | Gesamtdurchsicht gegen den Stand des Codes: Rollentabelle berichtigt (Rangfolge mit Extern, Vorgaben je Rolle, Positivliste vollständig), Spalte *Extern* bei den Seiten, Berechtigungsmatrix nach Bereichen gegliedert und mit den Seiten-Freigaben in Einklang gebracht, Client `werkbank-admin-api` mit `view-realm`, Patch-Agenten als Zugang ohne Rolle, Verhalten bei Keycloak-Ausfall, Verweise auf Dokumentversionen und Migrationen aus dem Regeltext entfernt. Menüpunkt *Bastion* statt *Infrastruktur*. Aufgaben mit mehreren Zuständigen; *Anwesenheit einblenden* nur mit der Freigabe *Anwesenheit & Vertretung* |
| 3.9 | Januar 2027 | Sicherheit: Log-Server durchsuchen und verbinden |
