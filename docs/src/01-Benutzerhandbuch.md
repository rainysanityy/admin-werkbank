---
title: "Benutzerhandbuch"
subtitle: "Admin-Werkbank – Bedienung für Administratorinnen und Administratoren"
version: "1.5"
date: "Dezember 2026"
classification: "Intern"
audience: "Administratorinnen und Administratoren mit Werkbank-Rolle"
---

# Einleitung

Die **Admin-Werkbank** ist das Werkzeug der IT-Administration für alltägliche Aufgaben, die bisher in Skripten, Tabellen und Notizen verteilt waren:

* **Start:** das Wichtigste auf einen Blick, dazu die **Glocke** für Benachrichtigungen.
* **Uptime:** Erreichbarkeit von Servern und Diensten automatisch prüfen, auf Wunsch mit öffentlicher **Statusseite** für alle Beschäftigten.
* **Server & IPs:** Netze und Server mit festen IP-Adressen dokumentieren.
* **Vault:** Kennwörter, TLS- und E-Mail-Zertifikate (S/MIME), SSH-Schlüssel und vertrauliche Notizen verschlüsselt ablegen.
* **Remote Access:** per SSH und RDP im Browser auf Server verbinden (nur Admins).
* **Infrastruktur:** vCenter, ISP, ISP Plus und Proxy im Management-Netz öffnen, sofern freigegeben.
* **Lager:** Laptops, Monitore und Zubehör ein- und ausbuchen (auch für den User-Help-Desk).
* **Links:** persönliche Linksammlung statt Browser-Favoriten.
* **Sicherheit:** Härtung aller Server, auffällige Anmeldungen (SSH, sudo) und die Zugriffsüberprüfung je Quartal.
* **Einstellungen:** Nutzerverwaltung (Zugang, Kennwort, 2FA) und Härtungsstand des Servers.
* **Werkzeuge:** CSV-Ersteller, gemeinsames **Whiteboard**, Zertifikats-Decoder und Firewall-Antrag, dazu für die Leitungsebene **Besprechungen** (Protokolle mit Anwesenheitsliste, Aufgaben direkt ins Kanban) und **Anwesenheit & Vertretung** (wer ist da, wer vertritt wen, Rufbereitschaft). Welche Rolle welches Werkzeug nutzt, legen Admins fest.
* **Protokoll:** nachvollziehen, wer wann was getan hat.

Die Werkbank sieht aus und bedient sich wie das IT-Service-Portal. Sie ist aber eine eigene Anwendung auf einem eigenen Server und nur für Konten mit der Rolle `werkbank-admin` freigeschaltet.

::: tip
**Kurz gesagt:** Mit dem Portal-Konto und Einmalcode anmelden. Links (am Handy unten) zwischen Start, Uptime, Server & IPs, Vault, Lager, Werkzeuge, Links, Protokoll und Einstellungen wechseln. Neues meldet die Glocke oben rechts. Alles, was Geheimnisse berührt, wird protokolliert.
:::

## Begriffe

| Begriff | Bedeutung |
|---|---|
| **Monitor** | Eine automatische Prüfung, z. B. „Webseite liefert HTTP 200“ oder „Port 22 ist offen“. |
| **Online / Warnung / Ausfall** | Status eines Monitors. *Warnung* heißt erreichbar, aber z. B. Zertifikat läuft bald ab. |
| **Fehlerschwelle** | So viele Fehlschläge in Folge, bis ein Monitor als *Ausfall* gilt. Verhindert Fehlalarme. |
| **Netz** | Ein IP-Bereich in CIDR-Schreibweise, z. B. `10.20.30.0/24`. |
| **Vault-Eintrag** | Ein Geheimnis mit öffentlichen Metadaten (Name, Benutzer, Server) und verschlüsseltem Inhalt. |
| **Versiegelt** | Zustand des Vaults nach einem Neustart des Servers. Er muss erst von mehreren Admins entsperrt werden. |
| **Gesperrt / entsperrt** | Der Vault ist für jede Person zusätzlich mit einem eigenen Einmalcode gesperrt und wird damit für 10 Minuten entsperrt. |
| **OpenBao** | Die Schlüsselverwaltung hinter dem Vault. |

# Anmeldung

1. Die Adresse der Werkbank aufrufen, z. B. `https://werkbank.example.local`.
2. Die Anmeldeseite des Service-Portals erscheint. Mit dem gewohnten Konto anmelden.
3. Den **Einmalcode** aus der Authenticator-App eingeben.

Die Werkbank prüft danach selbst, ob das Konto die Rolle `werkbank-admin` hat und ob mit zweitem Faktor angemeldet wurde.

| Meldung | Bedeutung und Abhilfe |
|---|---|
| **Kein Zugriff auf die Werkbank** | Dem Konto fehlt die Rolle. Freischaltung über die Gruppe `Werkbank-Admins` in Keycloak beantragen. |
| **Zweiter Faktor erforderlich** | Anmeldung ohne Einmalcode. **Neu anmelden** wählen. Ist noch keine Authenticator-App eingerichtet, **Zweiten Faktor einrichten** wählen und danach neu anmelden. |
| **Anmeldung nicht möglich** | Keycloak oder Werkbank nicht erreichbar. Später erneut versuchen, sonst Betrieb informieren. |

Abmelden über das Kürzel oben rechts. Nach Ablauf der Sitzung in Keycloak ist eine neue Anmeldung nötig.

## Oberfläche und Darstellung

Links befindet sich die Navigation, auf dem Handy unten. Oben rechts stellt der Knopf mit dem Sonnensymbol die Darstellung um: *Hell*, *Dunkel* oder *System* (folgt dem Betriebssystem).

![Uptime-Übersicht im dunklen Modus](../screenshots/02-uptime-dunkel.png)

## Suche (Strg+K)

Oben in der Kopfleiste steht **Suchen …**. Mit **Strg+K** (Mac: ⌘K) oder **/** öffnet sich die Suche von überall. Sie findet Seiten und Werkzeuge sofort und ab zwei Zeichen auch Daten: Server (Hostname, IP, MAC, Zweck), Netze und VLANs, Monitore, Aufgaben, Geräte (Seriennummer, Person, Lagerort/Raum/Regal/Fach), Lagerartikel, Dokumente, Whiteboards und die eigenen Links. Admins finden zusätzlich Vault-Einträge, aber nur deren Namen, nie Geheimnisse.

Mit den Pfeiltasten auswählen, mit **Enter** öffnen. Treffer erscheinen nur aus Bereichen, die die eigene Rolle sehen darf.

![Globale Suche](../screenshots/78-suche.png)

# Startseite

Nach der Anmeldung öffnet sich die **Startseite**. Sie fasst zusammen, was gerade Aufmerksamkeit braucht:

* **Kacheln:** Dienste online (mit Ausfällen und Warnungen), Zertifikate, die in 30 Tagen ablaufen, Lagerartikel unter Mindestbestand und der Härtungsgrad des Servers. Ein Klick führt in den jeweiligen Bereich.
* **Aktuelle Störungen** mit Dauer und Meldung, **Zertifikate**, die bald ablaufen, und **Lager knapp**.
* Rechts: **ungelesene Benachrichtigungen**, der **Bestand** (Server, Netze, Vault-Einträge, offene Freigaben) und die **letzte Aktivität** aus dem Protokoll.
* Unten: die ersten **eigenen Links**.

![Startseite](../screenshots/38-startseite.png)

Die Seite aktualisiert sich jede Minute von selbst.

**Startseite anpassen:** Jede Person stellt ihre Startseite selbst zusammen. **Startseite anpassen** schaltet in den Bearbeitungsmodus: Karten mit der Maus an eine andere Stelle ziehen oder mit den Pfeilen verschieben, zwischen *halber* und *voller Breite* wechseln oder mit **×** ausblenden. Ausgeblendete Karten stehen oben und lassen sich mit einem Klick zurückholen. **Fertig** speichert für das eigene Konto (auf jedem Gerät gleich), **Standard** stellt die Vorgabe der eigenen Rolle wieder her. Es gibt nur Karten zu Bereichen, die für die eigene Rolle freigegeben sind.

![Startseite anpassen](../screenshots/100-startseite-anpassen.png)

## Startseite je Rolle

Jede Rolle startet mit einer eigenen Übersicht. Welche Karten erscheinen, hängt außerdem von den Seitenfreigaben ab (ohne *Anwesenheit* z. B. keine Karte *Heute im Team*).

* **Abteilungsleitung:** Kacheln *Offene Aufgaben*, *Überfällig*, *Heute nicht da* und *Dienste online*, dazu **Heute im Team** (Rufbereitschaft, wer abwesend ist und wer vertritt, wer mobil arbeitet), **Aufgaben im Team** (Balken nach Status, laufende Projekte mit Fortschritt, offene Aufgaben je Person, wiederkehrende Aufgaben der nächsten 14 Tage), **Besprechungen** (nächste Termine, offene Aufgaben aus Protokollen) und **Doku überprüfen** (Seiten, deren Prüfdatum in 7 Tagen fällig oder überschritten ist).
* **User-Help-Desk:** Benachrichtigungen, **Lager knapp**, **Letzte Lagerbuchungen** (Geräte im Lager, ausgegeben, letzte Buchungen mit Person und Ticket), *Heute im Team*, Werkzeuge und Links.
* **Admins** und **Externe** behalten ihre bisherige Startseite; Admins sehen zusätzlich *Doku überprüfen*.

![Startseite der Abteilungsleitung](../screenshots/211-startseite-abteilungsleitung.png)

![Startseite des User-Help-Desks](../screenshots/212-startseite-uhd.png)

Admins können die Vorgabe jeder Rolle unter **Einstellungen → Rollen → Startseite je Rolle** anpassen (siehe dort). Jede Person kann ihre Startseite danach weiter selbst anpassen; **Standard** führt zur Vorgabe der Rolle zurück.

## Glocke (Benachrichtigungen)

Die **Glocke** oben rechts zeigt die Zahl der ungelesenen Meldungen, wie im Service-Portal. Ein Klick öffnet die Liste; ein Klick auf eine Meldung springt an die passende Stelle und markiert sie als gelesen. **Alle als gelesen** leert den Zähler. Mit dem **×** an einer Meldung (erscheint beim Darüberfahren) wird sie entfernt, **Gelesene löschen** entfernt alle gelesenen und **Alle löschen** (mit Rückfrage) die ganze Liste. Entfernen gilt nur für das eigene Konto – andere Empfänger sehen die Meldung weiterhin. Auf Wunsch zeigt der Browser zusätzlich Desktop-Hinweise, wenn die Werkbank im Hintergrund ist.

![Glocke](../screenshots/41-glocke.png)

| Meldung | Wer sieht sie |
|---|---|
| Ausfall, Warnung, wieder erreichbar (Monitor) | Admins der Dienststelle und der Haupt-Dienststelle |
| Zertifikat läuft in 30, 14 bzw. 7 Tagen ab oder ist abgelaufen (Vault, TLS-Prüfungen, RDP-Zertifikate) | Admins der Dienststelle; bei TLS-Prüfungen und RDP auch die der Haupt-Dienststelle |
| Übergabe an eine Dienststelle (neu, angenommen, abgelehnt, zurückgezogen, abgelaufen) | Admins der betroffenen Dienststelle |
| Person einer Dienststelle zugeordnet oder entfernt, neue Dienststelle aus dem Portal, neue Person ohne Dienststelle | Admins der Haupt-Dienststelle; bei Zuordnungen auch die Admins der Dienststelle |
| Lager knapp oder leer | Admins und UHD der Dienststelle |
| Lager reicht laut Prognose nur noch ≤ 14 Tage (einmal pro Woche) | Admins und UHD der Dienststelle |
| Abweichungen bei der Härtung, auffällige Anmeldungen, Honeypot-Treffer, überfällige Updates, geänderte Host-Schlüssel und RDP-Zertifikate eines Servers | Admins der Dienststelle und der Haupt-Dienststelle |
| Freigabe abgeholt oder nach falschen PINs gesperrt | die Person, die bereitgestellt hat |

Meldungen werden nach 90 Tagen gelöscht.

# Aufgaben

Nur für Admins. Hier steht, was im Team ansteht: Zertifikate erneuern, Patchday, Restore-Tests, Störungen nacharbeiten. Bewusst einfacher als ein großes Projektwerkzeug: keine Projekte, Phasen oder Formulare, sondern ein **Kanban-Board** mit Spalten, die das Team selbst festlegt. Jede Spalte gehört zu einem von **vier Status**.

![Aufgaben-Board](../screenshots/55-aufgaben-board.png)

| Status | Bedeutung |
|---|---|
| **Offen** | angelegt, noch niemand arbeitet daran |
| **In Arbeit** | wird gerade erledigt |
| **Wartet** | hängt an jemand anderem (Dienstleister, Freigabe, Lieferung) |
| **Erledigt** | fertig; auf dem Board 14 Tage sichtbar, in der Liste mit „Erledigte zeigen“ |

Der Status bestimmt, was als offen, in Arbeit, wartend oder erledigt zählt (Startseite, Glocke, Fälligkeiten). Mehrere Spalten dürfen denselben Status haben, z. B. *In Arbeit* und *Review*.

## Kanban-Board und Liste

* **Kanban-Board:** Karten mit der Maus in eine andere Spalte oder an eine andere Stelle ziehen. Auf dem Handy oder per Tastatur in der Aufgabe die **Spalte** wählen. Unter jeder Spalte legt **+ Aufgabe** schnell eine Karte nur mit Titel an (Enter speichert).
* **WIP-Limit:** Im Spaltenkopf steht die Zahl der Karten, bei einem Limit z. B. *3 / max. 2*. Ist das Limit erreicht, färbt sich die Zahl gelb; darüber wird die Spalte rot. Verschieben bleibt trotzdem möglich – das Limit ist ein Hinweis, keine Sperre. Bei aktiven Filtern zeigt der Kopf *gezeigt/gesamt*.
* **Spalten einklappen:** Der Pfeil im Spaltenkopf klappt eine Spalte zu einem schmalen Streifen ein (z. B. *Erledigt*). Die Einstellung merkt sich der Browser.
* **Bahnen (Swimlanes):** Die Auswahl *Keine Bahnen* teilt das Board auf Wunsch nach **Projekt**, **Zuständigen**, **Priorität** oder **Server** in Zeilen. Wer eine Karte in eine andere Bahn zieht, ändert damit auch Zuständige, Priorität bzw. Server (steht im Verlauf, die neue Person bekommt eine Glocke). **+ Aufgabe** in einer Bahn legt die Karte gleich mit diesem Wert an. Jede Bahn lässt sich über ihren Titel zuklappen.
* **Liste:** alle Aufgaben als Tabelle, sortierbar nach Fälligkeit, Priorität, letzter Änderung oder Nummer.
* Die farbigen Kacheln oben filtern mit einem Klick: *mir zugewiesen*, *überfällig*, *ohne Zuständige*. Dazu Suche (Titel, `#Nummer`, Server, Ticket, Schlagwort) und Filter für Zuständige, Priorität und Schlagwort.
* Karten zeigen Nummer, Priorität (roter Rand = dringend, oranger Rand = hoch), Server und Monitor, Schlagworte, Fälligkeit (rot = überfällig), Fortschritt der Checkliste, Anzahl Kommentare und die zuständige Person.

![Bahnen nach Zuständigen](../screenshots/171-kanban-bahnen.png)

![WIP-Limit überschritten, Spalte „Erledigt“ eingeklappt](../screenshots/173-kanban-wip-eingeklappt.png)

![Aufgaben als Liste](../screenshots/59-aufgaben-liste.png)

## Zeitstrahl: Projekte planen

Der Reiter **Zeitstrahl** zeigt alle **Projekte** und ihre Aufgaben nebeneinander auf einer Zeitlinie – so sieht man, was gleichzeitig läuft, wo es sich staut und was als Nächstes kommt.

![Zeitstrahl in der Monatsansicht](../screenshots/174-zeitstrahl-monat.png)

* **Projekte** bündeln Aufgaben, z. B. *Patchday Dezember* oder *Keycloak-Update*. **Neues Projekt** legt eines an: Name, Farbe, Start, Ende, Beschreibung. Ohne Start oder Ende ergibt sich der Zeitraum aus den Aufgaben des Projekts (gestreifter Balken). Ein Klick auf den Projektnamen öffnet es zum Bearbeiten oder Archivieren; Löschen dürfen nur Admins, die Aufgaben bleiben dann ohne Projekt erhalten.
* **Aufgaben** liegen unter ihrem Projekt, Aufgaben ohne Projekt unter *Ohne Projekt*. Der Balken reicht vom **Start** bis zur **Fälligkeit**; eine Aufgabe nur mit Fälligkeit erscheint als **Raute** (Meilenstein). Erledigte Aufgaben sind blass und durchgestrichen, überfällige rot umrandet, dringende und hohe Priorität haben einen farbigen Rand links.
* **Ziehen:** einen Balken verschieben ändert Start und Fälligkeit, an seinem linken oder rechten Rand ziehen ändert nur Start oder Ende. Während des Ziehens steht der neue Zeitraum über dem Balken. Wer einen **Projektbalken** verschiebt, verschiebt alle offenen Aufgaben des Projekts mit; die Ränder ändern nur den Zeitraum des Projekts.
* **Tastatur:** Balken mit Tab ansteuern, **Alt+←/→** verschiebt um einen Tag, **Alt+Umschalt+←/→** ändert das Ende, Enter öffnet.
* **Zoom:** *Woche* (Tage), *Monat* (Kalenderwochen) und *Quartal* (Monate). **Heute** springt zur roten Heute-Linie. Wochenenden sind grau hinterlegt.
* **Ohne Termin:** Die Schaltfläche *+N ohne Termin* am Projekt blendet Aufgaben ohne Start und Fälligkeit ein; ein Klick in ihre Zeile plant sie ab diesem Tag für drei Tage ein.
* Alle Filter oben (Suche, Zuständige, Priorität, Projekt, Schlagwort) gelten auch hier. Jede Terminänderung steht im Verlauf der Aufgabe und im Protokoll (`task.schedule`, `task.project.*`).

![Balken ziehen](../screenshots/175-zeitstrahl-ziehen.png)

![Quartalsansicht](../screenshots/176-zeitstrahl-quartal.png)

![Neues Projekt](../screenshots/177-projekt-anlegen.png)

In der Aufgabe stehen rechts **Projekt** und **Start** neben der Fälligkeit; beim Anlegen lassen sie sich gleich mit setzen. Auf dem Kanban-Board trägt jede Karte ihr Projekt als farbiges Schild, und die Bahnen lassen sich auch **nach Projekt** bilden (Ziehen in eine andere Bahn ordnet die Aufgabe dem Projekt zu).

![Aufgabe mit Projekt und Start](../screenshots/178-aufgabe-projekt.png)

![Kanban mit Bahnen nach Projekt](../screenshots/179-kanban-bahnen-projekt.png)

![Zeitstrahl im Darkmode](../screenshots/180-zeitstrahl-dunkel.png)

## Spalten anpassen (nur Admins)

**Spalten anpassen** über dem Board öffnet die Spaltenliste. Je Spalte: **Name**, **Status** und **WIP-Limit** (leer = kein Limit); mit den Pfeilen die Reihenfolge ändern, mit **Spalte hinzufügen** weitere anlegen (höchstens 12).

* Jeder Status braucht mindestens eine Spalte. Die letzte Spalte eines Status lässt sich deshalb nicht entfernen.
* Wird eine Spalte entfernt, wandern ihre Karten in die erste verbleibende Spalte mit demselben Status. Der Dialog sagt vorher, wie viele Karten wohin gehen.
* Bekommt eine Spalte einen anderen Status, ziehen ihre Karten mit (z. B. werden sie erledigt).
* Jede Änderung steht im Protokoll (`task.columns`).

![Spalten anpassen](../screenshots/172-kanban-spalten.png)

## Aufgabe anlegen

**Neue Aufgabe** öffnet ein kurzes Formular. Pflicht ist nur der Titel; vorbelegt ist die eigene Person als zuständig. Optional: Projekt, Start, Fälligkeit, Spalte, Priorität, Beschreibung, eine Checkliste (ein Schritt pro Zeile) und unter *Server, Monitore, Schlagworte, Ticket* der Bezug zu **einem oder mehreren Servern und Monitoren** (je bis zu 20, z. B. alle Server eines Patchdays), Schlagworte (z. B. *Backup*, *Patchday*) und die Ticketnummer aus dem Service-Portal.

![Neue Aufgabe](../screenshots/58-aufgabe-anlegen.png)

## Aufgaben je Dienststelle

Jede Aufgabe, jedes Projekt und jede wiederkehrende Aufgabe gehört zu einer **Dienststelle**. Zuerst erscheint die eigene, oben wählt man eine andere; bei *Alle Dienststellen* steht der Name an jeder Karte. Zur Auswahl stehen je Aufgabe nur Zuständige, Projekte, Server und Monitore dieser Dienststelle.

* **Ansehen und ändern:** Die Haupt-Dienststelle sieht alle Aufgaben und ändert nur dort, wo man eingetragen ist. Alle anderen sehen nur ihre eigenen.
* **Übergeben:** Wer an mehreren Dienststellen eingetragen ist, ändert rechts in der Aufgabe das Feld **Dienststelle**. Kommentare, Checkliste und Verlauf gehen mit; Server, Monitore und Projekt entfallen, die zuständige Person bleibt nur, wenn sie auch dort eingetragen ist.
* **Spalten des Boards** gelten für alle Dienststellen. Ändern können sie nur Admins der Haupt-Dienststelle.
* **Umgezogener Server:** Kommt ein Server zu einer anderen Dienststelle, verschwindet er aus den Aufgaben der bisherigen. Nur Aufgaben der Haupt-Dienststelle zeigen ihn weiter.
* Aus **Besprechungen** übernommene Aufgaben gehören zur Dienststelle der Besprechung.

## Wiederkehrende Aufgaben

Regelmäßige Arbeiten wie die monatliche Zertifikatsprüfung, den Restore-Test oder den Patchday legt man einmal als **wiederkehrende Aufgabe** an; die Werkbank stellt sie dann zum richtigen Zeitpunkt selbst als Karte ins Board. Der Reiter **Wiederkehrend** (`/aufgaben/wiederkehrend`) listet alle Regeln mit Rhythmus, nächster Fälligkeit, zuletzt angelegter Aufgabe und Zähler.

![Wiederkehrende Aufgaben](../screenshots/204-aufgaben-wiederkehrend.png)

**Neue wiederkehrende Aufgabe** bietet Vorlagen (*Zertifikatsprüfung*, *Backup-Restore-Test*, *Patchday* am 2. Dienstag, *Zugriffsprüfung* vierteljährlich, *Härtungsbericht* wöchentlich, *Notfallhandbuch prüfen* jährlich) oder ein leeres Formular:

* **Rhythmus:** täglich, wöchentlich (Wochentag), monatlich (fester Tag, *letzter Tag* oder z. B. *2. Dienstag*), vierteljährlich oder jährlich, jeweils *alle 1–12*. Die Vorschau zeigt die nächsten Termine.
* **Anlegen … Tage vorher:** die Karte erscheint so viele Tage vor der Fälligkeit (0–60), Fälligkeit ist der Termin.
* **Überspringen, solange die letzte offen ist:** ist die vorige Aufgabe noch nicht erledigt, entsteht keine zweite; die Regel zählt den Termin als übersprungen.
* Dazu wie bei jeder Aufgabe: Zuständige, Priorität, Projekt, ein oder mehrere Server und Monitore, Schlagworte, Beschreibung und Checkliste.

![Regel anlegen](../screenshots/205-wiederkehrend-dialog.png)

Die Werkbank prüft stündlich, ob Aufgaben fällig sind (im Bastion-Cluster legt nur ein Knoten an). Liegt die Werkbank länger still, entsteht nur die jüngste versäumte Aufgabe, nicht eine je verpasstem Termin. **Jetzt anlegen** erzeugt die nächste Aufgabe sofort, **Pausieren** hält die Regel an, **Löschen** dürfen Admins und wer die Regel angelegt hat; schon angelegte Aufgaben bleiben. Im Board tragen solche Karten ein Wiederholungs-Symbol, in der Aufgabe führt *Wiederkehrend* zur Regel. Anlegen, Ändern, Löschen, jede erzeugte und jede übersprungene Aufgabe stehen im Protokoll (`task.recurrence.*`). Wer *Aufgaben* nur lesen darf, sieht die Regeln, ändert aber nichts.

![Karten aus wiederkehrenden Aufgaben](../screenshots/206-aufgaben-wiederkehrend-karte.png)

## In der Aufgabe arbeiten

Ein Klick auf eine Karte öffnet die Aufgabe. Rechts stehen die Eigenschaften; jede Änderung wird **sofort gespeichert** (Spalte, Zuständig, Priorität, Fälligkeit, Server, Monitor, Ticket, Schlagworte). **Ich übernehme** setzt sich selbst als zuständig, **Erledigt** schließt die Aufgabe ab (erste Spalte mit Status *Erledigt*).

![Aufgabe mit Checkliste, Kommentaren und Verlauf](../screenshots/57-aufgabe-detail.png)

* **Titel und Beschreibung** über den Stift bearbeiten. Adressen mit `https://` werden zu Links.
* **Checkliste:** Schritte abhaken, ergänzen oder entfernen; daneben steht, wer abgehakt hat.
* **Kommentare:** für Zwischenstände und Absprachen (Strg+Enter sendet). Kommentare lassen sich nicht ändern oder löschen – so bleibt nachvollziehbar, wer was wann geschrieben hat.
* **Änderungen zeigen** blendet den Verlauf ein: wer Status, Spalte, Zuständigkeit, Fälligkeit usw. von was auf was geändert hat. Von der Beschreibung wird nur „geändert“ vermerkt, nicht der Inhalt.

::: warning
In Aufgaben gehören **keine Kennwörter, Schlüssel oder andere Geheimnisse** – dafür ist der Vault da. Im Kommentar auf den Vault-Eintrag verweisen.
:::

## Benachrichtigungen und Startseite

Die Glocke meldet sich, wenn

* dir jemand eine Aufgabe **zuweist**,
* jemand eine Aufgabe **kommentiert**, für die du zuständig bist oder die du angelegt hast,
* eine Aufgabe **morgen** oder **heute fällig** ist oder **überfällig** wird (danach höchstens einmal pro Woche). Aufgaben ohne Zuständige melden sich bei den Admins der Dienststelle und der Haupt-Dienststelle.

Auf der Startseite stehen unter **Meine Aufgaben** die eigenen offenen Aufgaben nach Fälligkeit und die Zahl der offenen, überfälligen und noch nicht verteilten Aufgaben im Team.

![Meine Aufgaben auf der Startseite](../screenshots/60-startseite-aufgaben.png)

## Aufgaben an Servern und Monitoren

Eine Aufgabe kann **mehrere Server und mehrere Monitore** haben. Im Formular und rechts in der Aufgabe stehen die gewählten als Schildchen; **+ Server hinzufügen** bzw. **+ weiterer Server** nimmt einen dazu, **×** entfernt ihn. Unter der Auswahl führt je Server ein Link zu *Alle Aufgaben zu …*, je Monitor zu seinen Details. Auf den Karten stehen die ersten zwei, dahinter „+n“ (Name beim Darüberfahren); die Liste zeigt alle. Der Verlauf hält jede Änderung mit allen Namen fest.

![Aufgabe mit mehreren Servern und Monitoren](../screenshots/216-aufgabe-mehrere-server.png)

![Mehrere Server beim Anlegen](../screenshots/217-aufgabe-anlegen-mehrere-server.png)

In den **Monitor-Details**, im **Server-Dialog** und im **Steckbrief** steht der Kasten *Offene Aufgaben* mit allen offenen Aufgaben, die diesen Server bzw. Monitor enthalten – eine Aufgabe für drei Server erscheint also bei allen dreien. Filter und Suche finden sie über jeden ihrer Server. **+ Aufgabe** legt direkt eine neue an, mit dem Bezug schon ausgefüllt. Wird ein Server oder Monitor gelöscht, bleibt die Aufgabe erhalten, nur dieser Eintrag entfällt.

**Bahnen nach Server:** Eine Karte steht in der Bahn ihres **ersten** Servers. Wer sie in die Bahn eines anderen Servers zieht, macht diesen zum ersten; die übrigen bleiben. *Ohne Server* entfernt alle Server der Aufgabe.

![Aufgaben im Darkmode](../screenshots/56-aufgaben-board-dunkel.png)

Auf dem Handy und bei vielen Spalten liegen die Spalten nebeneinander und werden seitlich gewischt.

![Aufgaben auf dem Handy](../screenshots/61-mobil-aufgaben.png)

# Uptime

Die Seite **Uptime** zeigt alle Monitore, gruppiert (z. B. *Anwendungen*, *Infrastruktur*, *Netzwerk*). Oben stehen die Zähler **Online**, **Warnung**, **Ausfall** und **Pausiert/ausstehend**. Rechts stehen die letzten Statuswechsel und Zertifikate, die bald ablaufen (aus Monitoren und Vault).

![Uptime-Übersicht](../screenshots/01-uptime-hell.png)

Jede Karte zeigt eine **Herzschlag-Leiste** der letzten Prüfungen (grün = erreichbar, gelb = Warnung, rot = Ausfall), die Verfügbarkeit der letzten 24 Stunden und die letzte Antwortzeit. **Nur Probleme** blendet alles aus, was online ist. **Aktualisieren** lädt die Ansicht neu.

## Monitor anlegen

**Monitor hinzufügen** öffnet das Formular. Zuerst die Art wählen:

| Art | Prüft | Typische Ziele |
|---|---|---|
| **HTTP(S)** | Statuscode (Standard 200–399), optional ein Stichwort im Inhalt, bei HTTPS auch das Zertifikat | Webanwendungen, `…/health`-Endpunkte |
| **TCP-Port** | ob eine Verbindung aufgebaut werden kann | SSH 22, SMB 445, PostgreSQL 5432 |
| **Ping** | ICMP-Echo | Switches, Router, Server ohne Dienst |
| **Zertifikat** | TLS-Handshake und Ablaufdatum an einem Port | LDAPS 636, SMTPS 465, IMAPS 993 |

![Monitor hinzufügen](../screenshots/04-monitor-anlegen.png)

| Feld | Hinweis |
|---|---|
| Name, Gruppe | Frei wählbar. Gleiche Gruppen werden zusammen angezeigt. |
| Intervall | 20 Sekunden bis 24 Stunden. Für die meisten Dienste reicht 1 Minute. |
| Ausfall nach | Fehlerschwelle, Standard 2 Fehlschläge. |
| Zertifikatswarnung ab | Ab so vielen Tagen vor Ablauf steht der Monitor auf *Warnung*. |
| Zertifikatskette prüfen | Nur für Testsysteme mit selbstsigniertem Zertifikat ausschalten. |
| Zugehöriger Server | Verknüpft den Monitor mit einem Eintrag unter *Server & IPs*. |
| Prüfung aktiv | Ausgeschaltet = pausiert (z. B. während einer Wartung). |
| Öffentliche Statusseite | Zeigt den Dienst unter einem **öffentlichen Namen** und einer **öffentlichen Gruppe** auf der Statusseite (siehe unten). |

::: note
Die Prüfungen laufen vom Werkbank-Server aus. Ein Ziel muss also von dort erreichbar sein. Gegebenenfalls Firewall-Freigaben vom Werkbank-Server zu den Zielen einrichten.
:::

## Monitor-Details

Ein Klick auf eine Karte öffnet die Details: Verfügbarkeit über 24 Stunden, 7 und 30 Tage, die Antwortzeit der letzten 24 Stunden, die Verfügbarkeit je Tag, die letzten Prüfungen mit Meldung und alle Statuswechsel. **Jetzt prüfen** startet sofort eine Prüfung. Über **Bearbeiten** und **Löschen** wird der Monitor geändert oder entfernt.

![Monitor-Details](../screenshots/03-monitor-detail.png)

## Wartungsfenster

Geplante Arbeiten (Updates, Neustarts, Umbauten) werden unter *Uptime → Wartungsfenster* eingetragen. Während eines Wartungsfensters gilt für die betroffenen Monitore:

* Sie zeigen **Wartung** (violett) statt Ausfall.
* Es gibt **keine Benachrichtigungen** und keine Statuswechsel-Meldungen.
* Die Zeit zählt **nicht** gegen die Verfügbarkeit (24 h, 7 und 30 Tage, Statusseite).
* Nach dem Ende wird sofort wieder geprüft.

![Wartungsfenster](../screenshots/79-wartungsfenster.png)

**Wartung planen**: Titel, Beginn, Ende (höchstens 14 Tage), betroffene Monitore oder *Alle Monitore*, optional eine Beschreibung. **Auf der Statusseite ankündigen** zeigt die Wartung ab dem gewählten Vorlauf (z. B. 72 Stunden vorher) auf der öffentlichen Statusseite, mit den öffentlichen Namen der betroffenen Dienste. Laufende Wartungen lassen sich **jetzt beenden**, geplante **absagen**. Alle Änderungen stehen im Protokoll.

![Wartung planen](../screenshots/80-wartung-planen.png)

## Öffentliche Statusseite

Unter `https://<werkbank>/status` gibt es eine **Statusseite ohne Anmeldung** für alle Beschäftigten. Sie beantwortet nur die Frage „Läuft E-Mail / das Portal / die Dateiablage gerade?“:

* Es erscheinen **nur Monitore, bei denen „Auf der öffentlichen Statusseite zeigen“ eingeschaltet ist**, und zwar unter ihrem öffentlichen Namen (z. B. *E-Mail* statt *Mailserver SMTP*).
* Je Dienst: Status (*In Betrieb*, *Eingeschränkt*, *Störung*, *Wartung*), 30 Tagesbalken und die Verfügbarkeit in Prozent.
* **Nicht** zu sehen: Hostnamen, IP-Adressen, Ports, URLs, Fehlermeldungen, Antwortzeiten, interne Namen.

![Monitor öffentlich schalten](../screenshots/49-monitor-oeffentlich.png)

![Öffentliche Statusseite](../screenshots/50-statusseite.png)

Welche Netze die Statusseite erreichen, legt der Betrieb fest (`STATUS_ALLOW_CIDR`). Texte, Hinweis-Banner, Reihenfolge und Anzeige stellen Admins unter *Einstellungen → Statusseite* ein (siehe dort).

# Server & IPs

## Server

Die Liste enthält alle dokumentierten Server und Geräte mit fester IP-Adresse: Hostname, IP, MAC, Art (Server, VM, Container, Netzwerk, Storage, Drucker, Appliance), Umgebung (Produktion, Test, Entwicklung), Betriebssystem, Zweck, Ort und Verantwortliche. Gehört die Person zu mehreren Dienststellen oder zur Haupt-Dienststelle, zeigt die Liste zuerst die eigene Dienststelle. Oben wählt man eine andere oder *Alle Dienststellen*.

![Server-Liste](../screenshots/05-server-liste.png)

* **Suchen** durchsucht alle Felder.
* **Server hinzufügen** legt einen Eintrag an. Jede IP-Adresse darf an einer Dienststelle nur einmal vorkommen. Eine doppelte Adresse wird abgelehnt.
* **CSV** lädt die Liste für Excel herunter (Semikolon, UTF-8).

![Server anlegen](../screenshots/06-server-anlegen.png)

## Server-Steckbrief

Ein Klick auf einen Server in der Liste öffnet seinen **Steckbrief**: alles zu diesem Server auf einer Seite. Oben stehen die Kacheln *Uptime*, *Patch-Stand*, *Offene Aufgaben* und *Zertifikate*, darunter:

* **Uptime**: alle Monitore des Servers mit Status, Verfügbarkeit über 7 und 30 Tage und Antwortzeit,
* **Patch-Stand**: offene Updates und Sicherheitsupdates, Neustartbedarf, Kernel, letzte Meldung. Ein roter Hinweis erscheint, wenn Sicherheitsupdates länger als die eingestellte Frist (Standard 7 Tage) offen sind oder der Agent sich nicht meldet,
* **Dokumentation**: Doku-Seiten, die den Hostnamen oder die IP-Adresse als **Schlagwort** tragen oder im Titel nennen,
* **Letzte Sitzungen**: die letzten fünf SSH- und RDP-Sitzungen (nur Admins),
* **Stammdaten**: Zweck, Netz und VLAN, MAC, Ort, Verantwortliche, Schlagwörter, Notizen,
* **Wartungsfenster**, die gerade laufen oder geplant sind und einen Monitor dieses Servers betreffen,
* **Zertifikate** des Servers (aus Vault, TLS-Prüfung und Remotedesktop) mit Restlaufzeit (nur Admins),
* **Offene Aufgaben** zum Server; *+ Aufgabe* legt eine neue mit diesem Server an.

![Server-Steckbrief](../screenshots/125-server-steckbrief.png)

**Stammdaten** öffnet den bisherigen Dialog zum Bearbeiten, Admins starten von hier aus **SSH-Terminal** bzw. **Remotedesktop**. Die globale Suche (Strg+K) führt bei Servern direkt zum Steckbrief.

![Steckbrief mit überfälligen Sicherheitsupdates](../screenshots/126-steckbrief-patch-faellig.png)

UHD, Abteilungsleiter und Externe sehen den Steckbrief, wenn ihnen *Server & IPs* freigegeben ist, und darin nur die Abschnitte, deren Seiten sie auch sonst sehen dürfen (Uptime, Aufgaben, Doku). Sitzungen und Zertifikate sehen nur Admins.

## Netze

Unter **Netze** steht je Netz eine Karte, sortiert nach VLAN: CIDR, VLAN, Gateway, eine Leiste für die Belegung und darunter **alle Server in diesem Netz** mit IP-Adresse und Uptime-Status (grün, gelb, rot; leerer Kreis = kein Monitor). Nicht-produktive Server sind markiert. Ab 12 Servern führt „+ N weitere“ zur Detailseite. Die Suche findet Netze, VLAN-Nummern, Hostnamen und IP-Adressen. Server, deren IP in keinem erfassten Netz liegt, stehen in der Karte **Ohne erfasstes Netz**.

![Netze](../screenshots/07-netze.png)

Die Detailseite eines Netzes zeigt alle Server darin, die Belegung und die **nächsten freien Adressen**. Gateway und Broadcast werden dabei nie als frei angeboten.

![Netz-Detail mit freien Adressen](../screenshots/08-netz-detail.png)

## Patch-Stand

Unter *Sicherheit → Patch-Stand* steht für jeden Server, wie aktuell er ist. (Bis Dezember 2026 lag der Patch-Stand unter *Server & IPs*; alte Links leiten weiter.) Die Daten liefert ein kleiner **Patch-Agent** auf dem Server (Linux: dnf, apt, zypper; Windows: Windows Update), der stündlich meldet:

* offene Updates und davon **Sicherheitsupdates** (mit Paketliste: installierte und verfügbare Version),
* ob ein **Neustart nötig** ist (z. B. neuer Kernel installiert, aber alter läuft),
* laufender und installierter Kernel, Laufzeit, letzte Aktualisierung.

Oben stehen die Zähler *Sicherheitsupdates*, *Neustart nötig*, *Meldet nicht* und *Aktuell*; der Filter *Handlungsbedarf* zeigt nur Server mit offenen Sicherheitsupdates, Neustartbedarf oder ohne Meldung. Ein Klick öffnet die Details mit allen offenen Paketen.

![Patch-Stand](../screenshots/139-sicherheit-patch-stand.png)

**Ausführliche Details (ab Agent 1.3).** Der Dialog eines Servers zeigt zusätzlich:

| Angabe | Woher (Linux / Windows) |
|---|---|
| **Hinweis** je Paket (z. B. `ALSA-2026:1234`, `RHSA-2026:1234`, `FEDORA-2026-…`) und **Schweregrad** *Kritisch / Wichtig / Mittel / Niedrig* | `dnf updateinfo` bzw. `dnf advisory` / MSRC-Schweregrad |
| **CVEs**, die das Update behebt (Zähler oben, je Paket die ersten zwei, alle beim Überfahren) | `dnf … --with-cve` / Windows Update |
| **Quelle** je Paket (Repository bzw. Update-Kategorie, Windows: Titel des Updates) | dnf, apt, zypper / Windows Update |
| **Grund für den Neustart** (neuer Kernel, seit dem Start aktualisierte Kernbibliotheken, verlangende Pakete) | `needs-restarting -r`, `/var/run/reboot-required.pkgs` / Registry |
| **Dienste neu starten**: laufen noch mit alten Bibliotheken, ein Neustart des Dienstes genügt | `needs-restarting -s`, `needrestart`, `zypper ps` |
| **Automatische Updates** (z. B. *dnf5-automatic, security, installiert*, *unattended-upgrades*, WSUS-Richtlinie) | Timer bzw. Konfiguration / Richtlinie |
| **Installierte Kernel**, **Paketquellen**, **Update-Verlauf** (Pakete je Tag, letzte 10 Tage mit Änderungen) | RPM-Datenbank, `dpkg.log` / Update-Verlauf |

Die Pakete sind nach Schweregrad sortiert, durchsuchbar (Paket, Quelle, Hinweis, CVE) und lassen sich als **CSV** speichern, z. B. für ein Change-Ticket. Ältere Agenten melden nur die Grundangaben; der Dialog sagt dann, dass sich ein Update lohnt (Schnellbefehl *Patch-Agent neu laden*). Für apt gibt es Quelle, Neustart-Grund, Dienste und Verlauf, aber keine Hinweise und CVEs (die liefert apt ohne Zusatzdienste nicht).

![Patch-Stand – Details eines Servers](../screenshots/143-patch-stand-details.png)

![Patch-Details eines Servers](../screenshots/83-patch-detail.png)

**Agent einrichten (Admins):** Server öffnen → **Agent einrichten**. Bequemer im SSH-Terminal mit dem Schnellbefehl *Patch-Agent installieren* (siehe *Schnellbefehle*), dann nur das Token einfügen. Die Werkbank erzeugt ein Token und zeigt es **einmalig** zusammen mit den Befehlen für Linux bzw. Windows an. Die Befehle laden das Skript von der Werkbank, legen das Token geschützt ab (Linux `/etc/werkbank-agent/token` mit Rechten 0600, Windows nur für SYSTEM und Administratoren) und richten den stündlichen Timer bzw. die Aufgabe ein. **Token erneuern** macht das alte sofort ungültig, **Token widerrufen** stoppt die Meldungen.

![Agent einrichten](../screenshots/84-patch-agent-einrichten.png)

**Per SSH einrichten (Linux, Admins):** Statt die Befehle abzutippen, im Patch-Dialog **Per SSH einrichten** wählen. Der Knopf steht da, solange der Server noch kein Token hat (nach **Token widerrufen** wieder); direkt nach **Token erneuern** gibt es ihn im Token-Kasten. Die Werkbank erzeugt das Token, öffnet den SSH-Verbindungsdialog für diesen Server und schlägt nach dem Verbinden die Einrichtung vor: zuerst *Werkbank-Zertifikat vertrauen* (nimmt die CA-Kette des Werkbank-Zertifikats auf, Prüfsumme wird automatisch verglichen; solange die Werkbank noch ihr vorläufiges selbstsigniertes Zertifikat nutzt, stattdessen dieses), dann *Patch-Agent installieren*. Nach **Einrichten** laufen die Befehle in der Sitzung; fragt `sudo` nach dem Kennwort, dieses im Terminal eingeben. Das Token tippt die Werkbank selbst ein, sobald der Server unsichtbar danach fragt – es steht nicht im Befehl, nicht in der Shell-History und nicht in der Aufzeichnung und bleibt nur bis zu 15 Minuten im geöffneten Browser-Tab. Ist der Vault gesperrt, geht es nach dem Entsperren automatisch weiter.

![Per SSH einrichten](../screenshots/153-patch-per-ssh-einrichten.png)

![Einrichtung im Terminal bestätigen](../screenshots/154-ssh-agent-einrichten-dialog.png)

![Agent eingerichtet](../screenshots/155-ssh-agent-eingerichtet.png)

Meldungen werden standardmäßig nur von der **im Inventar hinterlegten IP-Adresse** angenommen. Die Glocke meldet Sicherheitsupdates, die länger als 7 Tage offen sind, nötige Neustarts und Server, die seit 48 Stunden nicht gemeldet haben (Werte einstellbar, siehe Installationsanleitung).

## SSH-Terminal (nur Admins)

Admins können sich direkt aus der Werkbank per SSH auf einen Server verbinden, ohne lokalen SSH-Client und ohne den privaten Schlüssel auf den eigenen Rechner zu holen.

1. Vault entsperren (eigener TOTP-Code, siehe *Vault*), denn die SSH-Schlüssel liegen im Vault. Ist er gesperrt, führt der Hinweis im Verbindungsdialog zum Vault; nach dem Entsperren springt die Werkbank automatisch zurück und öffnet den Verbindungsdialog für denselben Server wieder (gilt genauso für Remotedesktop, *Mehrere Server* und Aufzeichnungen).

   ![Nach dem Entsperren zurück zu SSH](../screenshots/152-vault-zurueck.png)
2. Links im Menü **Remote Access** wählen (nur für Admins sichtbar), Reiter **SSH**. Der Menüpunkt öffnet immer die zuletzt genutzte Seite, SSH oder RDP. Dann Server suchen und **Verbinden** klicken – oder unter *Zuletzt verbunden* direkt wieder auf einen Server gehen. Alternativ im Server-Dialog **SSH-Terminal**. Schlüssel aus dem Vault wählen (Schlüssel, die dem Server zugeordnet sind, stehen oben), Benutzer und Port prüfen, **Verbinden**.
3. Beim **ersten Verbinden** zeigt die Werkbank den Fingerabdruck des Server-Schlüssels. Vorher auf dem Server vergleichen (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) und dann **Fingerabdruck stimmt** wählen. Danach gilt er fest. Ändert er sich später, bricht die Verbindung ab und alle Admins werden benachrichtigt.

![Remote Access, Reiter SSH: Server wählen](../screenshots/97-ssh-start.png)

**Favoriten und Reihenfolge:** Mit dem **Stern** auf einer Karte kommt ein Server in den Abschnitt *Favoriten* ganz oben. **Anordnen** schaltet in den Sortiermodus: Karten mit der Maus ziehen oder mit **Nach vorn**/**Nach hinten** verschieben (geht auch auf dem Tablet), **Fertig** beendet ihn. *Standardreihenfolge* setzt die Reihenfolge zurück, die Favoriten bleiben. Reihenfolge und Favoriten gelten nur für das eigene Konto und getrennt für SSH und RDP. Enter im Suchfeld verbindet mit dem ersten Treffer, Favoriten zuerst.

![SSH-Terminal öffnen](../screenshots/85-ssh-verbinden.png)

![Fingerabdruck bestätigen](../screenshots/87-ssh-hostkey.png)

![SSH-Terminal](../screenshots/86-ssh-terminal.png)

Das Terminal verhält sich wie ein normales SSH-Fenster (Farben, Größe passt sich an, Kopieren mit Markieren). **Trennen** beendet die Sitzung. Nach 15 Minuten ohne Eingabe und spätestens nach 8 Stunden trennt die Werkbank automatisch.

::: warning
Jede Sitzung wird **aufgezeichnet** (Bildschirmausgabe, verschlüsselt, Standard 180 Tage, siehe *Aufbewahrung*). Eingaben, die der Server nicht anzeigt (z. B. Kennwörter bei `sudo`), werden nicht aufgezeichnet. Der rote Punkt *Aufzeichnung* oben weist darauf hin.
:::

### Schnellbefehle

Häufige Befehle liegen als **Schnellbefehle** bereit. Im Terminal öffnet **Schnellbefehle** die Seitenleiste (Suche, Kategorien, mehrere Befehle als Kette); angeheftete Befehle (★) stehen als Knöpfe direkt über dem Terminal. Ein Klick führt den Befehl in der laufenden Sitzung aus, als wäre er getippt; die Ausgabe steht wie immer in der Aufzeichnung.

![Schnellbefehle im Terminal](../screenshots/148-ssh-schnellbefehle-seitenleiste.png)

**Vorab verwalten, ohne Verbindung:** *SSH → Schnellbefehle* (oder das Zahnrad in der Seitenleiste, öffnet einen neuen Tab, die Sitzung bleibt offen). Dort:

* **Neuer Schnellbefehl**: Name, Kategorie, Beschreibung, **Gilt für** (*Alle Server* oder *Nur* ein bestimmter Server), ein oder mehrere Schritte (verbunden mit `&&` = bei Fehler stoppen oder `;` = immer weiter), *vor dem Ausführen nachfragen*, *nur einfügen*.
* **Sortieren** mit den Pfeilen (innerhalb der Kategorie), **Umbenennen** benennt eine Kategorie für alle ihre Befehle um, ★ heftet an.
* Suche und Filter *Nur für alle Server* bzw. *Nur* ein Server.

Schnellbefehle gehören der eigenen Person; andere Admins sehen sie nicht.

![SSH → Schnellbefehle](../screenshots/145-ssh-schnellbefehle-verwalten.png)

**Platzhalter:** `{{Name}}` in einem Befehl wird vor dem Ausführen abgefragt (z. B. `journalctl -u {{Dienst}} -n 50`). `{{WERKBANK_URL}}`, `{{WERKBANK_HOST}}`, `{{WERKBANK_NAME}}` und `{{WERKBANK_SHA256}}` (Fingerabdruck des aktiven Werkbank-Zertifikats) setzt die Werkbank selbst ein. Platzhalter beginnen mit einem Großbuchstaben; Go-Vorlagen von Docker/Podman wie `{{.Names}}` bleiben unverändert.

![Wert für einen Platzhalter](../screenshots/150-ssh-schnellbefehl-platzhalter.png)

**Mitgelieferte Schnellbefehle:** Beim ersten Öffnen bekommt jede Person fertige Befehle in den Kategorien *Patch-Agent* und *Härtung prüfen*:

| Befehl | Was er tut |
|---|---|
| Patch-Agent installieren | lädt den Agent von der Werkbank, fragt das Token aus *Patch-Stand → Agent einrichten* im Terminal **unsichtbar** ab (es steht weder im Befehl noch in der Shell-History), legt es mit Rechten 0600 ab, richtet den stündlichen Timer ein und meldet sofort |
| Patch-Agent neu laden | holt die aktuelle Agent-Version und die Härtungsprüfung, richtet den Timer neu ein und meldet sofort (Token bleibt) |
| Patch-Agent jetzt melden | meldet sofort, ohne auf den Timer zu warten |
| Patch-Agent: Status und Timer | Version, nächster Lauf, letzte Ausgabe, Quelle des Härtungsberichts |
| Patch-Agent: Probelauf | zeigt, was gemeldet würde, ohne zu senden |
| Werkbank-Zertifikat vertrauen | holt die **CA-Kette** des Werkbank-Zertifikats (z. B. Bw-PKI) von `/api/agent/ca.pem`, vergleicht ihre SHA-256-Prüfsumme automatisch mit der Werkbank und nimmt sie nur bei Übereinstimmung in den Zertifikatsspeicher auf (AlmaLinux/RHEL/Fedora `update-ca-trust`, Debian/Ubuntu `update-ca-certificates`); entfernt dabei das alte selbstsignierte Werkbank-Zertifikat und einen veralteten `WERKBANK_CA`-Eintrag |
| Patch-Agent auf neues Werkbank-Zertifikat umstellen | für schon eingerichtete Server nach dem Zertifikatswechsel: wie oben, danach sofort melden; geht auch unter *Mehrere Server* für bis zu 10 Server auf einmal |
| Selbstsigniertes Werkbank-Zertifikat vertrauen | nur solange die Werkbank ihr vorläufiges selbstsigniertes Zertifikat nutzt: vergleicht den Fingerabdruck und übernimmt dieses Zertifikat |
| Härtungsprüfung laden, ausführen und melden | lädt die Härtungsprüfung der Werkbank auf den Server (AlmaLinux/RHEL/Fedora, Ubuntu/Debian; **ändert nichts**), zeigt das Ergebnis im Terminal und meldet es über den Patch-Agent an *Sicherheit → Härtung aller Server*; danach stündlich automatisch |
| Härtung: Schnellcheck | nur lesend, auf AlmaLinux/RHEL/Fedora und Ubuntu: SSH-Vorgaben, Firewall, automatische Updates, auditd, SELinux/AppArmor, Zeit, Konten, sudo, Neustart – je Zeile *OK* oder *OFFEN* |
| Härtung: Gesamtprüfung (verify.sh) | alle Prüfungen der BSI-Härtung; nur auf Servern, die mit `harden.sh` gehärtet sind |
| SSH-Konfiguration, Firewall, Offene Ports, Fehlgeschlagene SSH-Anmeldungen | nur lesend |

![Agent installieren: Werkbank-Adresse eingesetzt, ändernde Schritte werden bestätigt](../screenshots/147-ssh-agent-installieren.png)

Mitgelieferte Befehle lassen sich wie eigene anpassen, anheften und **ausblenden**. Angepasste behält die Werkbank so, wie sie sind; unveränderte werden bei Updates der Werkbank automatisch nachgezogen. Unten auf der Seite unter **Mitgeliefert** steht der Stand je Befehl (*aktiv*, *angepasst*, *ausgeblendet*) mit **Wiederherstellen** bzw. **Original**.

![Mitgelieferter Befehl bearbeiten](../screenshots/146-ssh-schnellbefehl-mitgeliefert.png)

![Mitgelieferte Befehle](../screenshots/149-ssh-mitgelieferte-befehle.png)

::: tip
Steht ein Server unter *Sicherheit* als „ohne Bericht“, einmal *Härtungsprüfung laden, ausführen und melden* ausführen (oder *Patch-Agent neu laden*). Ab dann meldet er stündlich. *Patch-Agent installieren*, *neu laden* und die *Härtungsprüfung* richten auf einem frischen Server die CA-Kette der Werkbank selbst ein, wenn er ihr noch nicht vertraut, und verbinden sich ohne Web-Proxy direkt mit der Werkbank. Nach einem Zertifikatswechsel der Werkbank auf schon eingerichteten Servern *Patch-Agent auf neues Werkbank-Zertifikat umstellen* ausführen.
:::

![Werkbank-Zertifikat vertrauen](../screenshots/151-ssh-zertifikat-vertrauen.png)

## SSH auf mehreren Servern (nur Admins)

Unter *SSH → Mehrere Server* läuft ein Befehl auf **bis zu 10 Servern gleichzeitig**, die Ausgaben stehen nebeneinander. Typisch: `df -h`, `systemctl --failed`, `dnf check-update`.

1. Vault entsperren (die SSH-Schlüssel liegen im Vault).
2. **Server wählen**: Kacheln anklicken (mindestens 2, höchstens 10). Die Suche filtert nach Name, IP, System und Schlagwort.
3. **Befehl**: einen eigenen **Schnellbefehl** „für alle Server“ wählen oder den Befehl eintippen. Mehrere Zeilen laufen nacheinander. Platzhalter wie die Werkbank-Adresse setzt die Werkbank ein; andere `{{Name}}` vor dem Start im Befehl ersetzen.
4. Eigenen **SSH-Schlüssel** und **Benutzer** wählen. *Nach dem Befehl abmelden* (Standard) schließt jede Sitzung danach; ausgeschaltet bleiben die Sitzungen offen, man kann in jedem Fenster weitertippen.
5. **Auf N Servern ausführen** zeigt Befehl und Server noch einmal zur Kontrolle.

![Server und Befehl wählen](../screenshots/129-ssh-mehrere-auswahl.png)

![Vor dem Ausführen bestätigen](../screenshots/130-ssh-mehrere-bestaetigen.png)

Jeder Server bekommt eine **eigene, normale SSH-Sitzung**: gleicher Schlüssel aus dem Vault (nur eigene Schlüssel), Prüfung des Host-Schlüssels (ein unbekannter Server fragt im eigenen Fenster nach dem Fingerabdruck), verschlüsselte Aufzeichnung, Eintrag unter *SSH-Sitzungen*. Der Lauf selbst steht mit Befehl und Serverliste im **Protokoll** (`ssh.batch.run`). Der Status je Fenster zeigt *verbindet*, *läuft*, *fertig* oder *Fehler*; **Alle trennen** beendet alle offenen Sitzungen, **Neuer Lauf** führt zurück zur Auswahl (die Server bleiben gewählt).

![Ausgaben nebeneinander](../screenshots/131-ssh-mehrere-ausgaben.png)

::: warning
**Riskante Befehle** – Neustart oder Herunterfahren, Dienste stoppen oder neu starten, Pakete aktualisieren oder entfernen, rekursives Löschen, Benutzer, Firewall, Dateisysteme – erkennt die Werkbank und verlangt zusätzlich das Häkchen **Ich habe Befehl und Server geprüft**. Das gilt auch für Schnellbefehle mit *Vor dem Ausführen nachfragen*. Die Prüfung ist ein Schutz vor dem versehentlichen Klick, kein Sicherheitsfilter.
:::

![Riskanter Befehl](../screenshots/132-ssh-mehrere-riskant.png)

## SSH-Sitzungen und Aufzeichnungen

*Sicherheit → SSH-Sitzungen* listet alle Sitzungen: wer, wann, auf welchem Server, mit welchem Schlüssel und Benutzer, Dauer und Grund des Endes. Laufende Sitzungen kann eine Admin-Person **beenden**. **Abspielen** zeigt die Aufzeichnung wie ein Video (Pause, Geschwindigkeit bis 8×); dafür muss der Vault entsperrt sein, und jedes Abspielen steht im Protokoll.

![SSH-Sitzungen](../screenshots/140-sicherheit-ssh-sitzungen.png)

### Aufbewahrung

Damit der Speicher nicht vollläuft, löscht die Werkbank alte Sitzungen samt Aufzeichnung **stündlich automatisch**. Der Kasten **Aufbewahrung** über den Listen *SSH-Sitzungen* und *RDP-Sitzungen* zeigt Anzahl, Größe und älteste Aufzeichnung sowie die Belegung aller Aufzeichnungen (SSH und RDP zusammen).

![Aufbewahrung der Aufzeichnungen](../screenshots/160-aufzeichnungen-aufbewahrung.png)

**Ändern** stellt ein:

* **Aufbewahrung in Tagen**, getrennt für SSH und RDP (Standard 180). Ältere Sitzungen werden gelöscht.
* **Speichergrenze** aller Aufzeichnungen in GB (Standard 20 GB, 0 = keine). Liegt die Summe darüber, löscht die Werkbank die **ältesten beendeten Sitzungen zuerst**, bis sie wieder darunter liegt. Laufende Sitzungen bleiben immer.

**Jetzt aufräumen** führt den Löschlauf sofort aus. **Standard aus der Installation** setzt die Werte aus `.env` zurück. Jede Löschung und jede Änderung steht im **Protokoll** (`recording.purge`, `recording.retention.update`). Die Glocke meldet, wenn die Grenze erreicht wurde und Aufzeichnungen deshalb gelöscht wurden, und warnt ab 90 % Belegung.

![Aufbewahrung ändern](../screenshots/161-aufzeichnungen-aufbewahrung-dialog.png)

::: note
Gelöschte Aufzeichnungen geben ihren Platz in der Datenbank frei; PostgreSQL nutzt ihn für neue Daten wieder, die Datei auf der Platte schrumpft dabei aber nicht von selbst.
:::

![Aufzeichnung abspielen](../screenshots/89-ssh-aufzeichnung.png)

## Remotedesktop – RDP (nur Admins)

Windows-Server lassen sich direkt aus der Werkbank per Remotedesktop bedienen – ohne `mstsc`, ohne Kennwort zum Abtippen und ohne dass das Kennwort den Browser erreicht.

1. Vault entsperren (eigener TOTP-Code), denn die Zugangsdaten liegen im Vault als eigener **RDP-Zugang** (Kennwort-Eintrag, (Benutzer z. B. `ZSAN\adm-name` oder `Administrator`, Kennwort; optional dem Server zugeordnet).
2. Links im Menü **Remote Access** und den Reiter **RDP** wählen: Die Seite zeigt alle Server, bei denen unter *Betriebssystem* „Windows“ steht (mit *auch andere Systeme* alle). **Verbinden** klicken – oder im Server-Dialog **Remotedesktop**. Zugangsdaten wählen (dem Server zugeordnete stehen oben), Benutzer und Domäne prüfen. Steht im Vault `DOMÄNE\benutzer`, trennt die Werkbank das automatisch.
3. Die Werkbank holt das **TLS-Zertifikat** des Servers und zeigt es an. Beim ersten Mal: Fingerabdruck auf dem Server vergleichen – in PowerShell `Get-ChildItem 'Cert:\LocalMachine\Remote Desktop'`, die Spalte *Thumbprint* entspricht der Zeile *SHA-1* – und **Fingerabdruck stimmt** wählen. Danach gilt es fest. Zertifikate aus der internen PKI mit passendem Namen übernimmt die Werkbank ohne Rückfrage.
4. **Verbinden**: Der Bildschirm des Servers erscheint im Browser, die Auflösung passt sich dem Fenster an.

::: warning
Ein Kennwort, das einmal für RDP genutzt wurde, wird zum **eigenen RDP-Zugang**: nur man selbst sieht und nutzt ihn, und das Kennwort ist im Vault **nicht mehr anzeigbar** (siehe *Vault → RDP-Zugänge*). Der Dialog weist beim ersten Verbinden darauf hin. Zur Auswahl stehen nur eigene Einträge.
:::

![Remote Access, Reiter RDP: Windows-Server wählen](../screenshots/113-rdp-start.png)

Favoriten (Stern) und **Anordnen** funktionieren wie auf der SSH-Seite; ein Favorit erscheint auch dann, wenn er kein Windows-Server ist.

![Server anordnen und Favoriten](../screenshots/121-rdp-anordnen.png)

![Unbekanntes Zertifikat bestätigen](../screenshots/114-rdp-zertifikat.png)

![Verbinden mit bekanntem Zertifikat](../screenshots/115-rdp-verbinden.png)

![Remotedesktop im Browser](../screenshots/116-rdp-sitzung.png)

In der Sitzung:

* **Tastatur und Maus** wirken, sobald man ins Bild klickt (deutsche Tastaturbelegung). **Strg+Alt+Entf** schickt die Tastenkombination an den Server (die echte Kombination fängt der eigene Rechner ab).
* **Zwischenablage** (Symbol neben Strg+Alt+Entf): Text zum Server schicken und dort mit Strg+V einfügen; was auf dem Server kopiert wird, erscheint dort und – sofern der Browser es erlaubt – direkt in der eigenen Zwischenablage. Dateien, Laufwerke, Drucker und Ton werden **nicht** übertragen.
* **Vollbild** über das Symbol mit den vier Ecken, zurück mit Esc.
* **Trennen** meldet nicht ab, sondern trennt nur (wie das Schließen von `mstsc`). Zum Abmelden im Startmenü *Abmelden* wählen. Nach 15 Minuten ohne Eingabe und spätestens nach 8 Stunden trennt die Werkbank automatisch.

![Zwischenablage](../screenshots/117-rdp-zwischenablage.png)

Hat sich das Zertifikat geändert, zeigt der Dialog alt und neu nebeneinander. Windows erneuert sein selbst signiertes RDP-Zertifikat von sich aus (etwa alle 6–12 Monate); dann den neuen Fingerabdruck auf dem Server prüfen und bestätigen. Alle Admins erhalten dazu eine Meldung in der Glocke. Ist der Wechsel nicht erklärbar, **nicht** bestätigen und den IT-Sicherheitsbeauftragten informieren.

::: warning
Jede Sitzung wird **aufgezeichnet** (nur das Bild, verschlüsselt, Standard 180 Tage, siehe *Aufbewahrung*). Tastatureingaben – auch Kennwörter – werden nicht aufgezeichnet. Der rote Punkt *Aufzeichnung* oben weist darauf hin.
:::

## RDP-Sitzungen und Aufzeichnungen

*Sicherheit → RDP-Sitzungen* listet alle RDP-Sitzungen: wer, wann, auf welchem Server, mit welchem Konto und welchem Vault-Eintrag, Dauer, Größe der Aufzeichnung und Grund des Endes. Laufende Sitzungen kann eine Admin-Person **beenden**. **Abspielen** zeigt die Aufzeichnung wie ein Video; ein Klick in den Fortschrittsbalken springt an die Stelle. Dafür muss der Vault entsperrt sein, und jedes Abspielen steht im Protokoll.

![RDP-Sitzungen](../screenshots/141-sicherheit-rdp-sitzungen.png)

![RDP-Aufzeichnung abspielen](../screenshots/119-rdp-aufzeichnung.png)

![Server-Dialog mit Remotedesktop](../screenshots/120-server-remotedesktop.png)

# Vault

Der Vault nimmt Geheimnisse auf, die bisher in Kennwortdateien, Mails oder auf Zetteln lagen.

![Vault](../screenshots/09-tresor.png)

Der Hinweis oben zeigt, wie verschlüsselt wird:

* **Über OpenBao** (Normalfall): Der Schlüssel liegt nur in OpenBao, je Eintrag wird ein eigener Schlüssel abgeleitet.
* **Lokal** (Übergang): AES-256-GCM mit einer Schlüsseldatei außerhalb der Datenbank.
* **Vault versiegelt** (rot): Nach einem Neustart des Servers. Admins mit Schlüsselteil entsperren ihn direkt auf der Vault-Seite (Abschnitt „Vault nach Neustart entsperren“).

## Vault entsperren (TOTP)

Auch nach der Anmeldung ist der Vault zunächst **gesperrt**. Er wird mit einem eigenen Einmalcode geöffnet, der unabhängig vom Anmeldecode ist.

**Beim ersten Mal:** **Einrichten** wählen, den QR-Code mit der Authenticator-App scannen (es entsteht ein Eintrag „Admin-Werkbank“) und den angezeigten Code eingeben. Ohne Kamera lässt sich der Schlüssel unter dem QR-Code abtippen.

![Vault-Code einrichten](../screenshots/25-tresor-code-einrichten.png)

Der Schlüssel lässt sich mit **Schlüssel kopieren** oder **otpauth-Link** in die Zwischenablage übernehmen, etwa für KeePassXC (Eintrag → TOTP → Einrichten) oder KeePass 2 (Feld `TimeOtp-Secret-Base32`). Einstellungen: SHA-1, 6 Ziffern, 30 Sekunden.

**Danach:** den aktuellen Code eingeben. Bei 6 Ziffern wird automatisch entsperrt, **Enter** oder **Entsperren** gehen auch.

![Vault gesperrt](../screenshots/24-tresor-gesperrt.png)

**Mit KeePass Auto-Type:** Das Codefeld ist ein einfaches Textfeld und hat beim Öffnen den Fokus. Solange der Code abgefragt wird, heißt das Browserfenster „Vault entsperren – Admin-Werkbank“. Im KeePass-Eintrag mit dem TOTP-Schlüssel:

| Einstellung | Wert |
|---|---|
| Fenster-Zuordnung (Auto-Type) | `*Vault entsperren*` |
| Sequenz KeePassXC | `{TOTP}{ENTER}` |
| Sequenz KeePass 2 | `{TIMEOTP}{ENTER}` |

Die Standardsequenz `{USERNAME}{TAB}{PASSWORD}{ENTER}` passt hier nicht, weil es kein Benutzerfeld gibt. Für die Anmeldung bei Keycloak bleibt ein eigener Eintrag mit der Standardsequenz.

* Der Vault bleibt **10 Minuten** entsperrt. Die Restzeit steht oben neben den Knöpfen. Danach sperrt er sich von selbst.
* **Sperren** schließt ihn sofort (für alle eigenen Sitzungen).
* Die Entsperrung gilt nur für die aktuelle Anmeldung. Nach einer neuen Anmeldung oder an einem anderen Gerät ist ein neuer Code nötig.
* Jeder Code gilt nur einmal. Nach 5 falschen Codes ist das Entsperren 15 Minuten gesperrt.
* Neues Telefon oder App verloren: Eine **andere** Person mit Werkbank-Rolle setzt den Code unter **TOTP-Zugänge** zurück. Danach richtet man ihn beim nächsten Öffnen neu ein. Das eigene Konto kann man nicht selbst zurücksetzen.

![TOTP-Zugänge](../screenshots/26-tresor-totp-zugaenge.png)

Einrichten, Entsperren, Fehlversuche, Sperren und Zurücksetzen stehen im Protokoll.

## OpenBao einrichten

Solange OpenBao noch nicht eingerichtet ist, verschlüsselt der Vault mit einer lokalen Schlüsseldatei, und es gibt nichts zu versiegeln (der Knopf **Versiegeln** ist ausgegraut). Admins sehen dann auf der Vault-Seite die Karte **OpenBao einrichten**.

1. Mit den Personen absprechen, die die Schlüsselteile verwahren (Standard: 5 Teile, 3 zum Entsperren nötig).
2. Zahlen prüfen, eigenen **Vault-Code** eingeben (falls eingerichtet) und bestätigen, dass die Teile jetzt sicher weitergegeben werden können.
3. **OpenBao jetzt einrichten**. Die Werkbank initialisiert und entsperrt OpenBao, legt Transit-Schlüssel, Rechte (auch zum Versiegeln) und ihre Zugangsdaten an und widerruft das Root-Token.
4. Die Schlüsselteile erscheinen **genau einmal**. Jeden Teil anzeigen oder kopieren, der verwahrenden Person übergeben (z. B. versiegelter Umschlag) und **übergeben** abhaken. Erst wenn alle abgehakt sind, schließt **Alle Teile übergeben – Anzeige schließen** die Anzeige. Die Werkbank speichert die Teile nicht.

![OpenBao einrichten](../screenshots/168-openbao-einrichten.png)

![Schlüsselteile einmal anzeigen](../screenshots/169-openbao-schluesselteile.png)

Danach werden neue Einträge über OpenBao verschlüsselt; bestehende bleiben mit der lokalen Schlüsseldatei lesbar. Ein Neustart ist nicht nötig. **Versiegeln** ist sofort möglich.

![Nach der Einrichtung](../screenshots/170-openbao-eingerichtet.png)

* Nur Admins, nur mit Pflicht zum zweiten Faktor. Im Protokoll stehen `vault.openbao.init` und `vault.openbao.shares_distributed`, nie die Teile.
* Scheitert ein Schritt nach der Initialisierung, zeigt die Seite die Teile trotzdem (unbedingt verteilen!) und danach die Karte **OpenBao-Einrichtung abschließen**: drei Admins geben dort ihre Teile ein, die Werkbank holt die fehlenden Schritte nach. Dieselbe Karte erscheint, wenn OpenBao mit dem Skript eingerichtet wurde, die Werkbank aber keine Zugangsdaten hat.
* Alternativ auf dem Server: `sudo werkbank-ctl ./scripts/openbao-init.sh`.

## Vault nach Neustart entsperren (OpenBao)

Nach jedem Neustart von Server oder OpenBao ist der Vault **versiegelt**. Dann zeigt die Vault-Seite statt der Code-Abfrage die Karte **Vault versiegelt**. Gebraucht werden 3 der 5 Schlüsselteile aus der Ersteinrichtung.

![Vault versiegelt](../screenshots/109-vault-versiegelt.png)

1. Jede Person mit Schlüsselteil meldet sich normal an (mit zweitem Faktor) und öffnet **Vault**.
2. Den eigenen Teil in **Dein Schlüsselteil** einfügen oder abtippen (Leerzeichen und Zeilenumbrüche stören nicht) und **Teil eingeben** wählen.
3. Der Fortschritt (z. B. **2 von 3**) und wer schon eingegeben hat, sind für alle sichtbar und aktualisieren sich von selbst. Die Personen können nacheinander an verschiedenen Rechnern eingeben.
4. Nach dem dritten Teil ist der Vault entsperrt, danach kommt wie gewohnt die eigene Code-Abfrage.

![Teil eingegeben](../screenshots/110-vault-entsperren-teil.png)

* Jedes Konto kann je Vorgang **nur einen** Teil eingeben (Vier-Augen-Prinzip).
* Passen die Teile nicht zusammen (ein falscher dabei), verwirft OpenBao den Vorgang. Dann von vorn beginnen. **Vorgang verwerfen** bricht einen angefangenen Vorgang bewusst ab.
* Der Teil wird nicht gespeichert und nicht protokolliert. Im Protokoll steht nur, wer wann einen Teil eingegeben hat, und ob entsperrt wurde.
* Nur Admins sehen die Karte. Ohne Pflicht zum zweiten Faktor oder mit `VAULT_WEB_UNSEAL=0` geht es nur auf dem Server mit `scripts/openbao-unseal.sh`.

## Vault versiegeln (OpenBao)

Bei Verdacht auf ein kompromittiertes Konto, vor Wartungsarbeiten oder auf Anweisung kann ein Admin OpenBao sofort **versiegeln**. Danach geht nichts mehr, was Vault-Schlüssel braucht, bis drei Schlüsselverwahrende wieder entsperren (siehe oben).

1. **Vault** öffnen (mit eigenem Vault-Code entsperrt) und oben **Versiegeln** wählen.
2. Der Dialog zeigt, was danach stillsteht, und wie viele SSH- und RDP-Sitzungen gerade laufen. Laufende Sitzungen bleiben verbunden; neue Verbindungen mit Vault-Zugangsdaten gehen erst nach dem Entsperren. Sitzungen bei Bedarf vorher unter *Sicherheit → SSH-/RDP-Sitzungen* beenden.
3. Einen **Grund** eintragen (steht im Protokoll und in der Glocke aller Admins), das Häkchen setzen und den eigenen **Vault-Code** aus der Authenticator-App eingeben.
4. **Jetzt versiegeln**. Die Seite zeigt sofort die Karte *Vault versiegelt* mit Name, Zeit und Grund.

![Vault versiegeln](../screenshots/162-vault-versiegeln.png)

![Von Hand versiegelt](../screenshots/164-vault-von-hand-versiegelt.png)

Solange der Vault versiegelt ist, sehen Admins auf jeder Seite einen roten Hinweis mit **Zum Entsperren**.

![Hinweis auf allen Seiten](../screenshots/165-hinweis-vault-versiegelt.png)

* Nur Admins, nur mit Pflicht zum zweiten Faktor (`REQUIRE_MFA=1`) und abschaltbar mit `VAULT_WEB_SEAL=0`. Falsche Codes zählen wie beim Entsperren (Sperre nach 5 Fehlversuchen).
* Beim Versiegeln enden alle Vault-Entsperrungen; nach dem Entsperren von OpenBao gibt jede Person wieder ihren Vault-Code ein.
### Einmalig: Recht zum Versiegeln einrichten

Erscheint im Dialog *Die Werkbank darf OpenBao noch nicht versiegeln*, fehlt in OpenBao noch das Recht dazu. Es wird einmalig direkt im Dialog eingerichtet, mit drei Schlüsselverwahrenden (wie beim Entsperren):

1. Ein Admin öffnet **Vault → Versiegeln** und wählt **Einrichten beginnen**.
2. Er gibt seinen Schlüsselteil ein. Die beiden anderen öffnen an ihrem Rechner ebenfalls **Vault → Versiegeln** und geben je ihren Teil ein. Fortschritt und Namen aktualisieren sich von selbst; je Konto zählt ein Teil.
3. Nach dem dritten Teil richtet die Werkbank das Recht ein und widerruft das dafür erzeugte Root-Token sofort. Der Dialog zeigt danach die normale Versiegeln-Ansicht, alle Admins bekommen eine Meldung in der Glocke.

![Recht fehlt noch](../screenshots/163-vault-versiegeln-ohne-recht.png)

![Teile eingeben](../screenshots/166-siegelrecht-teile-eingeben.png)

* **Vorgang verwerfen** bricht ab; ein falscher Teil verwirft den Vorgang ebenfalls. Läuft in OpenBao schon ein anderer Vorgang (z. B. vom Skript auf dem Server), bietet der Dialog **Verwerfen und neu beginnen** an.
* Die Teile werden weder gespeichert noch protokolliert. Im Protokoll steht, wer wann einen Teil eingegeben hat und dass das Recht eingerichtet wurde.
* Alternativ auf dem Server: `sudo werkbank-ctl ./scripts/openbao-seal-recht.sh`.

## Vault je Dienststelle

Jeder Vault-Eintrag gehört zu einer **Dienststelle**. Nur deren Admins sehen ihn, auch in der Suche, auf der Startseite, am Server und im Zertifikats-Ablauf. Das gilt auch für Admins der Haupt-Dienststelle: Sie sehen die übrige Werkbank, aber keine Vault-Einträge anderer Dienststellen. Eigene SSH-Schlüssel und RDP-Zugänge sieht man immer. Wer zu mehreren Dienststellen gehört, wählt die Dienststelle beim Anlegen und filtert die Liste oben. Wer wozu gehört, steht unter *Einstellungen → Dienststellen* (siehe Abschnitt „Dienststellen“).

## Austausch zwischen Dienststellen

Zertifikate (TLS, S/MIME) samt privatem Schlüssel, Kennwörter und Notizen lassen sich an eine andere Dienststelle übergeben. SSH-Schlüssel und RDP-Zugänge gehören einer Person und bleiben bei ihr.

1. Eintrag öffnen, **An Dienststelle übergeben** wählen, Dienststelle, Zweck und Frist (1, 3 oder 7 Tage) angeben.
2. Die Admins der anderen Dienststelle bekommen eine Meldung. Unter **Vault → Austausch** sehen sie Name, Art, Zweck, Absender und Frist, aber nicht den Inhalt.
3. **Annehmen** legt bei ihnen einen eigenen Eintrag an. **Ablehnen** geht mit oder ohne Grund. Bis dahin kann der Absender **zurückziehen**.

![Eintrag übergeben](../screenshots/231-vault-uebergeben.png)

![Austausch](../screenshots/232-vault-austausch.png)

* Nach Annahme, Ablehnung, Zurückziehen oder Ablauf der Frist löscht die Werkbank das verschlüsselte Paket. Der Absender erfährt das Ergebnis über die Glocke.
* **Nach der Annahme bei mir löschen** entfernt das Original nur, wenn es seit der Übergabe unverändert und nirgends ausgerollt ist. Sonst bleibt es, und der Absender wird darauf hingewiesen.
* Beide Einträge sind danach unabhängig. Ein erneuertes Zertifikat oder ein neues Kennwort muss neu übergeben werden.
* Ein angenommenes Zertifikat wird **nicht automatisch ausgerollt**, sondern erst, wenn man das Ziel im Eintrag auswählt.
* Der abgeschlossene Verlauf bleibt 365 Tage sichtbar, ohne Inhalte.

## Eintrag anlegen

**Neuer Eintrag** und dann die Art wählen:

| Art | Geheimer Inhalt | Öffentlich sichtbar |
|---|---|---|
| **Kennwort** | Kennwort | Name, Benutzer, URL/Host, Server, Schlagwörter |
| **TLS** | PKCS#12 (`.p12`/`.pfx`) mit Kennwort, oder Zertifikat und privater Schlüssel als PEM | Betreff, Aussteller, Seriennummer, Fingerabdruck, Ablaufdatum, SAN |
| **S/MIME** | wie TLS | wie TLS, zusätzlich E-Mail-Adresse |
| **SSH** | privater Schlüssel (OpenSSH oder PEM; RSA, ECDSA, Ed25519), optional Passphrase | Name, Benutzer, Server; über *Öffentlichen Schlüssel anzeigen* öffentlicher Schlüssel und SHA-256-Fingerabdruck |
| **Notiz** | Freitext (z. B. Wiederanlaufreihenfolge) | Name, Schlagwörter |

**SSH-Schlüssel gehören der Person, die sie hochgeladen hat.** Nur sie kann sie im SSH-Terminal auswählen und nutzen. Andere Admins sehen den Eintrag (Name, Server, wem er gehört, öffentlicher Schlüssel) und können ihn löschen, aber nicht nutzen. Wird das Konto der Person gelöscht, löscht die Werkbank ihre SSH-Schlüssel mit. Schlüssel aus der Zeit vor dieser Regel werden über den Anmeldenamen zugeordnet; lässt sich niemand zuordnen, ist der Schlüssel für niemanden nutzbar und muss neu hochgeladen werden.

**Private SSH-Schlüssel sind nach dem Speichern nicht mehr abrufbar**, auch nicht für Admins und auch nicht über die Schnittstelle. Nur das SSH-Terminal nutzt sie intern. *Anzeigen* liefert bei SSH-Einträgen den öffentlichen Schlüssel (zum Eintragen in `authorized_keys`) und den Fingerabdruck. Wer den privaten Schlüssel woanders braucht, muss ihn dort aus der Originalquelle einspielen oder einen neuen Schlüssel erzeugen. Beim Speichern prüft die Werkbank, ob der Schlüssel lesbar ist (bei PEM mit Passphrase muss sie stimmen).

![SSH-Eintrag: nur öffentlicher Schlüssel](../screenshots/111-vault-ssh-oeffentlich.png)

**RDP-Zugänge (eigene Windows-Konten):** Jede Person hat eigene RDP-Zugänge. Ein Kennwort-Eintrag wird zum **RDP-Zugang**, wenn man ihn beim Anlegen als *Mein RDP-Zugang* markiert, mit **Als meinen RDP-Zugang sperren** umstellt (nur bei selbst angelegten Einträgen) oder zum ersten Mal für RDP nutzt. Danach gilt: Nur diese Person **sieht** den Eintrag (Vault-Liste, Suche, Server-Dialog) und kann ihn für RDP **nutzen**; anderen Admins bleibt er verborgen. Das Kennwort ist **nicht mehr anzeigbar** – auch nicht für die Person selbst und nicht über die Schnittstelle; nur das RDP-Gateway bekommt es beim Verbinden. Die Sperre lässt sich nicht aufheben (auch nicht in der Datenbank); ein neues Kennwort lässt sich über *Bearbeiten* setzen (es bleibt unsichtbar). Im RDP-Dialog stehen nur eigene RDP-Zugänge und selbst angelegte Kennwörter zur Auswahl. Wird das Konto einer Person gelöscht, löscht die Werkbank ihre RDP-Zugänge mit. RDP-Zugänge aus der Zeit vor dieser Regel ordnet die Werkbank der Person zu, die sie angelegt hat (spätestens bei deren nächster Anmeldung); bis dahin sehen alle Admins sie als *RDP-Zugang ohne Besitz*.

![Eigener RDP-Zugang](../screenshots/122-vault-rdp-gesperrt.png)

![Neuer Vault-Eintrag](../screenshots/11-tresor-neuer-eintrag.png)

**Erzeugen** neben dem Kennwortfeld schlägt ein starkes Kennwort vor. Bei Zertifikaten liest die Werkbank Laufzeit und Betreff selbst aus. Ein PKCS#12-Container wird nur mit richtigem Kennwort angenommen.

::: warning
Die **Beschreibung** ist **nicht** verschlüsselt und durchsuchbar. Geheimnisse gehören ausschließlich in die geheimen Felder.
:::

## Anzeigen, Herunterladen, Ändern

Ein Klick auf einen Eintrag öffnet ihn. **Anzeigen (wird protokolliert)** entschlüsselt den Inhalt. Er verschwindet nach 30 Sekunden wieder. Kopieren geht über das Symbol neben dem Wert.

![Kennwort-Eintrag](../screenshots/12-tresor-kennwort.png)

Bei Zertifikaten gibt es zusätzlich **Zertifikat herunterladen** (öffentlicher Teil als PEM). Der Ablauf wird farbig angezeigt: *Gültig*, *Läuft in N T. ab* (unter 30 Tagen) oder *Abgelaufen*.

![Zertifikat im Vault](../screenshots/13-tresor-zertifikat.png)

Jedes Anzeigen, Herunterladen, Ändern und Löschen steht mit Name und Zeit im Protokoll.

## Vault-Hygiene

Über der Liste prüft die Werkbank alle **Kennwörter**, die man sehen darf:

* **alt**: seit mehr als 180 Tagen nicht geändert (Frist einstellbar, `VAULT_PASSWORD_MAX_DAYS`). Maßgeblich ist, wann das **Kennwort** zuletzt gesetzt wurde – nicht, wann Name oder Beschreibung geändert wurden. Der Eintrag zeigt das Datum unter *Kennwort gesetzt*.
* **mehrfach**: dasselbe Kennwort steht in mehreren Einträgen.

Betroffene Einträge tragen die Markierung *N T. alt* bzw. *mehrfach (N×)*; **Nur diese zeigen** filtert die Liste darauf. Ein neues Kennwort über **Bearbeiten** setzen – danach verschwinden die Markierungen.

![Vault-Hygiene](../screenshots/128-vault-hygiene.png)

Für den Vergleich zeigt die Werkbank **kein Kennwort an**: Sie bildet auf dem Server einen geheimen Fingerabdruck (HMAC) je Kennwort und vergleicht nur diese. **RDP-Zugänge anderer Personen** zählen nicht mit – sonst ließe sich über „mehrfach“ auf ein fremdes, nicht anzeigbares Kennwort schließen. Eigene RDP-Zugänge werden mitgeprüft. SSH-Schlüssel, Zertifikate und Notizen sind keine Kennwörter und werden nicht geprüft. Jede Prüfung steht im Protokoll (`vault.hygiene.check`).

## Zertifikats-Ablauf

**Zertifikats-Ablauf** (Knopf oben im Vault, Link im Ablauf-Hinweis, Abschnitt im Server-Steckbrief) listet **alle bekannten Zertifikate** sortiert nach Ablaufdatum:

* Zertifikate im **Vault** (TLS und S/MIME),
* Zertifikate, die eine **TLS-Prüfung** (Uptime-Monitor) zuletzt gesehen hat,
* bestätigte **RDP-Zertifikate** der Windows-Server.

Die Kacheln zählen *abgelaufen*, *≤ 7 Tage*, *8–14 Tage*, *15–30 Tage* und *länger gültig*. Filter: Zeitraum (30 Tage, 90 Tage, alle), Quelle und Suche. Ein Klick auf den Namen führt zum Vault-Eintrag, zum Monitor bzw. zum Server. Die Seite zeigt nur öffentliche Zertifikatsdaten und braucht deshalb keine Vault-Entsperrung (nur Admins).

![Zertifikats-Ablauf](../screenshots/127-zertifikats-ablauf.png)

Die **Glocke** warnt **30, 14 und 7 Tage** vor Ablauf und nach dem Ablauf, je Zertifikat und Stufe einmal.

## Zertifikat automatisch ausrollen

Die Werkbank rollt TLS-Zertifikate aus dem Vault **selbst** aus: auf sich selbst und auf das Service-Portal.

**So geht's bei der Erneuerung:** neuen Vault-Eintrag **TLS** anlegen und die `.p12`-Datei (mit privatem Schlüssel und Kette) hochladen – fertig. Die Werkbank prüft, für welches Ziel das Zertifikat gilt (Hostname im Zertifikat), und rollt es dort aus, wenn es länger gültig ist als das bisherige. Die Meldung nach dem Speichern nennt die Ziele, das Ergebnis kommt in die **Glocke**.

![Neues Zertifikat wird automatisch ausgerollt](../screenshots/158-zertifikat-hochgeladen-ausrollen.png)

Je Ziel läuft das so ab:

1. Zertifikat und Schlüssel werden im Backend entschlüsselt und wie beim Upload geprüft (Schlüssel passt, Hostname, Laufzeit, Schlüsselstärke, Verwendungszweck *TLS-Server*).
2. **Werkbank:** Ablage im Volume `tls`, der Proxy übernimmt es nach `nginx -t` in wenigen Sekunden. **Service-Portal:** Übergabe per HTTPS an das Portal (angemeldet mit dem Keycloak-Dienstkonto der Werkbank, nur von ihrer IP); das Portal prüft noch einmal und installiert es.
3. Die Werkbank baut eine TLS-Verbindung zum Ziel auf und vergleicht den Fingerabdruck. Erst dann gilt es als **ausgerollt**.
4. Kommt das neue Zertifikat innerhalb von 2 Minuten nicht an, wird **automatisch zurückgerollt** (Werkbank: vorheriger Stand, Portal: vorheriges Zertifikat aus dem Vault).

Im Vault-Eintrag zeigt **Automatisch ausrollen**, auf welche Ziele das Zertifikat geht und mit welchem Ergebnis. Dort lässt sich ein Ziel auch von Hand an- oder abwählen (z. B. ein Wildcard-Zertifikat für beide). Ein Ziel hat immer genau ein Zertifikat; wählt man ein anderes, wird das bisherige abgelöst.

![Ziele im Vault-Eintrag](../screenshots/157-vault-automatisch-ausrollen.png)

Die Übersicht steht unter **Einstellungen → Zertifikat** (ohne Vault-Entsperrung lesbar): je Ziel das zugewiesene Zertifikat, das letzte Ergebnis mit Hinweis, **Erneut ausrollen** und **Zurückrollen** (auf das Zertifikat vor dem letzten Ausrollen, solange es noch im Vault liegt; beides braucht den entsperrten Vault) sowie der **Verlauf**. Jeder Vorgang steht im Protokoll (`cert.rollout.*`), Schlüssel und Kennwörter nie.

![Übersicht Ausrollen](../screenshots/156-zertifikat-ausrollen.png)

![Ausrollen läuft](../screenshots/159-zertifikat-ausrollen-laeuft.png)

| Ergebnis | Bedeutung |
|---|---|
| *ausgerollt* | Ziel liefert das neue Zertifikat aus (per TLS-Handshake geprüft). |
| *zurückgerollt* | Neues Zertifikat kam nicht an; der vorherige Stand ist wieder aktiv. Hinweis lesen (z. B. Proxy-Log des Ziels). |
| *fehlgeschlagen* | Zertifikat passt nicht (Hostname, Laufzeit …) oder das Ziel war nicht erreichbar. Am Ziel hat sich nichts geändert. |
| *wartet auf Abholung* | Im Portal ist der Empfang nicht eingeschaltet; ein Portal mit alter Einstellung holt es selbst ab. Abhilfe: im Portal `./scripts/werkbank-kopplung.sh --zertifikat`. |

**Verbindung prüfen** (beim Service-Portal) testet ohne Zertifikat Schritt für Schritt: Token der Werkbank von Keycloak, Anmeldung und IP-Freigabe am Empfang des Portals, TLS-Verbindung zum Portal. Jeder Schritt nennt bei einem Fehler die Ursache und den Befehl zur Abhilfe.

![Verbindung zum Portal prüfen](../screenshots/160-portal-verbindung-pruefen.png)

Ein älteres oder gleich lange gültiges Zertifikat wird nie automatisch ausgerollt (nur von Hand über die Ziele im Eintrag). Abschalten der Automatik: `CERT_AUTO_ROLLOUT=0` in der `.env`.

## Zertifikat an Personen ohne Konto bereitstellen

Für Dienstleister oder Kolleginnen ohne Werkbank-Zugang: Zertifikat öffnen und **Bereitstellen** wählen.

![Bereitstellen](../screenshots/27-tresor-bereitstellen.png)

* **Format:** `.p12` (Zertifikat + privater Schlüssel), *PEM* (Schlüssel + Kette als Text) oder *Nur Zertifikat* (`.crt`, ohne Schlüssel).
* **Gültig für:** 24 Stunden, 3 Tage oder 7 Tage. **Abrufe:** einmal (empfohlen) bis fünfmal.
* Optional das Kennwort der `.p12` auf der Abholseite anzeigen. Sonst teilen Sie es separat mit.
* **Empfänger** steht nur im Protokoll. Der **Hinweis** erscheint auf der Abholseite.

Nach **Link erzeugen** sehen Sie Link und PIN **nur dieses eine Mal**:

![Link und PIN](../screenshots/28-bereitstellen-link-pin.png)

::: warning
Link und PIN immer auf **zwei verschiedenen Wegen** übermitteln: den Link per E-Mail, die PIN telefonisch oder per SMS. Nie beides in dieselbe Nachricht.
:::

Die empfangende Person öffnet den Link, gibt die PIN ein und bekommt die Datei. Entschlüsselt wird erst in ihrem Browser.

![Abholseite](../screenshots/29-abholseite.png)

![Nach dem Abruf](../screenshots/30-abholseite-fertig.png)

Unter *Bisherige Bereitstellungen* sehen Sie den Stand (*Offen*, *Abgerufen*, *Abgelaufen*, *Zurückgezogen*, *Gesperrt*). **Zurückziehen** macht einen offenen Link sofort unbrauchbar. Nach fünf falschen PINs ist die Bereitstellung gesperrt. Dann eine neue anlegen.

# Infrastruktur

Unter **Infrastruktur** liegen die Verwaltungsoberflächen des Management-Netzes als Kacheln, zum Beispiel vCenter, ISP, ISP Plus und Proxy. Der Menüpunkt erscheint nur, wenn für Ihr Konto mindestens eine Oberfläche freigegeben ist, und zeigt nur die freigegebenen.

![Infrastruktur](../screenshots/234-infrastruktur.png)

1. Kachel anklicken. Die Oberfläche öffnet sich in einem **neuen Tab**.
2. Am vCenter-Bastion mit Kennwort und zweitem Faktor anmelden.
3. Danach in der Oberfläche selbst wie gewohnt anmelden.

Schneller geht es über die Suche (**Strg+K**): *vcenter*, *isp* oder *squid* eingeben und mit Enter öffnen. Freigaben vergeben Admins je Person unter *Einstellungen → Nutzer* oder je Rolle unter *Einstellungen → Rollen*.

# Sicherheit (nur Admins)

Der Menüpunkt **Sicherheit** bündelt die Nachweise über alle Server und Konten: den Härtungsstand jedes Servers, den **Patch-Stand**, auffällige Anmeldungen, die Zugriffsüberprüfung je Quartal und die aufgezeichneten **SSH- und RDP-Sitzungen**. Er ist nur für Admins und lässt sich unter *Einstellungen → Rollen* nicht freigeben. Oben rechts führt **Zertifikats-Ablauf** zur Ablaufübersicht.

## Server-Härtung aller Server

Der **Patch-Agent ab Version 1.1** schickt bei jedem stündlichen Lauf zusätzlich den Bericht der BSI-Härtung mit (`security-report.sh`, wie ihn `harden.sh` auf Werkbank- und Portal-Server einrichtet). Die Übersicht zeigt je Server das Ergebnis in Prozent, die Zahl der Abweichungen, Hinweise und bewusst nicht umgesetzten Maßnahmen, das Alter des Berichts und die Anmeldungen der letzten 24 Stunden. Ab **Version 1.2** melden auch Server ohne `harden.sh` (z. B. Ubuntu): Der Agent führt dort die **Härtungsprüfung** `werkbank-security-check` aus (nur lesend, angelehnt an SYS.1.3 und TR-02102-4: SSH-Vorgaben und -Algorithmen, Paketfilter, Netz-Kernelparameter, automatische Updates, Neustart, auditd, Journal, Konten und sudo, SELinux/AppArmor, Kernel-Schutz, `/tmp`, Zeit, Plattenplatz, Fehlanmeldungen). Eingerichtet wird sie mit dem Schnellbefehl *Härtungsprüfung laden, ausführen und melden*, mit *Patch-Agent neu laden* oder automatisch bei *Patch-Agent installieren*. Gibt es einen Bericht von `harden.sh`, hat dieser Vorrang. Server ohne beides stehen als *ohne Bericht*.

::: note
Die Härtungsprüfung **ändert nichts** am Server. Das eigentliche Härten mit `harden.sh` ist auf Werkbank- und Portal-Server zugeschnitten (rootless Podman, eigene Firewall-Zone, Portweiterleitung) und wird deshalb nicht per Schnellbefehl auf beliebige Server verteilt.
:::

![Härtung aller Server](../screenshots/133-sicherheit-haertung-alle.png)

* Ein Klick auf den Servernamen öffnet alle Prüfungen dieses Servers, gefiltert nach *Abweichungen & Hinweise*. Dort gibt es den Export wie unter *Einstellungen → Härtung*: **PDF / Drucken**, **CSV** und **JSON**.
* **Jede Prüfung lässt sich aufklappen** (auch unter *Einstellungen → Härtung*): **Ist / Befund** (was der Server gemeldet hat, bei SSH der wirksame Wert aus `sshd -T`), **Bezug** (BSI-Baustein bzw. TR-02102, z. B. *SYS.1.3.A8*), **Warum** die Vorgabe wichtig ist und **Behebung** mit dem konkreten Befehl bzw. der Einstellung (Kopieren-Knopf). *Alle aufklappen* öffnet alles, die Suche findet Prüfungen auch nach Bezug oder Befehl. Die Erläuterungen kommen aus der Werkbank, gelten also sofort für alle Server, auch mit älterem Agent. Im **PDF** stehen bei Abweichungen und Hinweisen Befund, Warum und Behebung, bei allen Prüfungen der Bezug; die **CSV** hat die Spalten *Bezug*, *Warum* und *Behebung*.
* **PDF alle Server** erzeugt einen Bericht mit der Übersichtstabelle und für jeden Server den Abweichungen, Hinweisen und bewusst nicht umgesetzten Maßnahmen samt Begründung, mit Unterschriftszeile.
* Meldet ein Server Abweichungen, kommt ein Hinweis in die **Glocke** (je Server und Tag einmal, erneut, wenn sich die Zahl ändert).
* **Heap-Härtung:** Die Spalte zeigt je Server, ob GrapheneOS **hardened_malloc** läuft: *aktiv 5/5* (alle Dienste und Container), *teilweise* (ein Dienst noch nicht neu gestartet oder ein altes Container-Image), *fehlt*, *bewusst aus*. In den Prüfungen eines Servers steht darüber ein eigener Kasten mit jedem Dienst (sshd, chronyd, rsyslog, nginx, Patroni, Wazuh …) und den Containern; im PDF steht der Stand in der Zusammenfassung. Server ohne `harden.sh` (Agent mit Prüfskript ab 1.3.0) richten es mit dem Schnellbefehl **hardened_malloc einrichten** (*Härtung einstellen*) ein.

![Härtung eines Servers](../screenshots/134-sicherheit-haertung-server.png)

![Heap-Härtung je Server](../screenshots/230-heap-haertung.png)

![Härtung – aufgeklappte Prüfung mit Bezug, Warum und Behebung](../screenshots/144-haertung-pruefung-details.png)

::: tip
Den Agenten auf 1.1 bringen: auf dem Server den Einrichtungsbefehl aus *Sicherheit → Patch-Stand → Agent einrichten* erneut ausführen oder das Skript neu laden (siehe Installationsanleitung). Das Token bleibt gültig.
:::

## Anmeldungen

Unter *Sicherheit → Anmeldungen* stehen die Anmeldeereignisse, die der Agent aus dem Journal des Servers liest:

* **SSH fehlgeschlagen:** falsches Kennwort, unbekanntes Konto oder abgebrochene Anmeldung mit falschem Schlüssel,
* **sudo fehlgeschlagen:** sudo mit falschem Kennwort abgebrochen,
* **SSH angemeldet:** erfolgreiche Anmeldung, mit Hinweis *außerhalb der Arbeitszeit*.

Gespeichert werden nur Zeitpunkt, Art, Konto und Quell-IP, **nie Kennwörter oder Befehle**. Filter: Server, Art, Zeitraum (24 Stunden bis 90 Tage) und Konto; ein Klick auf Server oder Konto filtert danach. Oben stehen die häufigsten Quellen von Fehlversuchen mit den versuchten Konten.

![Anmeldungen](../screenshots/135-sicherheit-anmeldungen.png)

Die **Glocke** meldet

* eine **Häufung**: 10 oder mehr Fehlversuche in 15 Minuten auf einem Server (je Server und Stunde einmal),
* jedes fehlgeschlagene **sudo** (je Server, Konto und Tag einmal),
* eine **SSH-Anmeldung außerhalb der Arbeitszeit** (Standard Mo–Fr 6–20 Uhr; je Server, Konto und Tag einmal).

![Hinweis in der Glocke](../screenshots/137-glocke-anmeldungen.png)

Schwellen, Arbeitszeit und Aufbewahrung (Standard 180 Tage) stellt der Betrieb in der `.env` ein (siehe Installationsanleitung).

## Honeypot

Honeypots sind Lockmittel, die niemand im normalen Betrieb berührt. Wer sie anfasst, ist sehr wahrscheinlich ein Angreifer, der nach Zugangsdaten sucht. Unter *Sicherheit → Honeypot* stehen:

* **Treffer:** Zeitpunkt, Server, Art, Konto bzw. Programm und Quell-IP. Jeder neue Treffer meldet sich sofort in der Glocke aller Admins („ALARM …“). Nach der Klärung **Erledigt** setzen; das wird mit Name und Zeit vermerkt.
* **Honeypot:** Honeypot-Konten (jeder Anmeldeversuch mit diesem Namen an einem Server ist ein Treffer; `svc-sicherung` ist schon angelegt) und Honeypot-Einträge im Vault (Anzeigen, Herunterladen, Bereitstellen oder Nutzen für SSH/RDP ist ein Treffer). Über **Honeypot auslegen** kommen weitere dazu.
* **Honeypot-Datei:** Auf jedem Server liegt unter `/root` eine Datei mit einem erfundenen Zugang. Jeder Lesezugriff ist ein Treffer (Meldung über den Patch-Agent ab Version 1.4).

Honeypot-Einträge im Vault unauffällig benennen (z. B. „Altes Sicherungskonto Fileserver“) und ohne echtes Kennwort anlegen. **Bitte keine Honeypots selbst öffnen** – auch Admins lösen den Alarm aus.

## Zugriffsüberprüfung (quartalsweise)

Einmal im Quartal wird geprüft, ob alle Personen ihre Zugänge noch brauchen. Ist für das laufende Quartal noch keine Überprüfung angelegt, erinnert die Glocke daran.

1. *Sicherheit → Zugriffsprüfung* → **Überprüfung starten**. Die Werkbank liest aus Keycloak, wer in welcher Gruppe ist und welche Rolle hat: **Werkbank** (Gruppen und Rollen `werkbank-…`), **Bastion** (Oberflächen am vCenter-Bastion, Gruppen `/Bastion/…`), **Service-Portal** (übrige Gruppen und Rollen im gemeinsamen Realm) und **Keycloak** selbst (Adminrechte wie `realm-admin`, `manage-users`). Je Person steht eine Zeile mit allen Zugängen.
2. Je Person **bleibt** oder **entziehen** ankreuzen, bei *entziehen* den Grund als Bemerkung eintragen. Gespeichert wird sofort, mit Name und Zeitpunkt. Der Filter *Offen* zeigt, was noch fehlt.
3. **Abschließen**, sobald alle entschieden sind. Danach ist die Liste nicht mehr änderbar.
4. **PDF / Drucken** erzeugt den Nachweis mit Ankreuzfeldern, Bemerkungen, den Rechten der Werkbank-Rollen (Seiten und Werkzeuge) und Unterschriftszeilen für Prüfer und Leitung.

![Zugriffsüberprüfung](../screenshots/136-zugriffspruefung.png)

Die Werkbank **ändert dabei nichts selbst**. Entzüge setzt ihr um: Werkbank-Zugänge und Oberflächen am vCenter-Bastion unter *Einstellungen → Nutzer*, Portal-Rollen im Portal bzw. in Keycloak. Die Liste ist eine Momentaufnahme beim Anlegen; jede Entscheidung steht im Protokoll (`access_review.*`).

::: note
Die Überprüfung braucht die Nutzerverwaltung (Keycloak-Client `werkbank-admin-api`). Fehlt dem Client ein Recht, z. B. zum Lesen der Keycloak-Adminrollen, steht das als Hinweis über der Liste und im PDF.
:::

# Dienststellen

Mehrere Dienststellen nutzen dieselbe Werkbank, ohne die Daten der anderen zu sehen. Die Dienststellen selbst stehen unter **Einstellungen → Dienststellen**. Wer zu welcher gehört, legt die Haupt-Dienststelle unter **Einstellungen → Nutzer** fest.

![Dienststellen, ihre Admins und Mitglieder](../screenshots/233-standorte.png)

Für die Haupt-Dienststelle ist das die Übersicht über alle: je Dienststelle eine Karte mit Servern, gestörten Diensten, Lagerartikeln, Nachbestellungen, ausgegebenen Geräten, Vault-Einträgen, bald ablaufenden Zertifikaten und wartenden Übergaben. Ein Hinweis zeigt, was noch fehlt (kein Admin, leeres Lager) und wer zusätzlich zur Haupt-Dienststelle gehört und deshalb alles sieht. **Personen zuordnen** öffnet die Nutzerliste dieser Dienststelle, **Lager öffnen** und **Server öffnen** springen in den Bereich dieser Dienststelle. Aus dem Vault sieht man nur die Anzahl.

**Wer sieht was**

| | Haupt-Dienststelle (ohne Einschränkung) | alle anderen Dienststellen |
|---|---|---|
| Lager, Transponder, Auswertungen | alle ansehen, buchen nur bei eigener Zuordnung | nur eigene |
| Server & IPs, Netze, Uptime, Wartungsfenster, Zertifikats-Ablauf | alle ansehen, ändern nur bei eigener Zuordnung | nur eigene |
| Vault | nur eigene Dienststellen | nur eigene Dienststellen |
| Protokoll | alles | nur Einträge der eigenen Dienststelle und eigene Handlungen |
| Öffentliche Statusseite | verwalten und Wartungen ankündigen | – |
| SSH und RDP (Admins) | Sitzungen und Aufzeichnungen aller ansehen, verbinden und beenden nur bei eigener Zuordnung | nur eigene Server und Sitzungen |
| Patch-Stand, Härtung, Anmeldungen, Honeypot (Admins) | alle ansehen, ändern nur bei eigener Zuordnung | nur eigene |
| Aufbewahrung der Aufzeichnungen, Zugriffsprüfung | verwalten | – |
| Aufgaben, Projekte, wiederkehrende Aufgaben | alle ansehen, ändern nur bei eigener Zuordnung; Spalten des Boards einstellen | nur eigene |
| Dokumentation | alle ansehen, ändern nur bei eigener Zuordnung | nur eigene |
| Abteilungs-Links | je Dienststelle eine eigene Liste, andere nach Auswahl ansehen | nur eigene |
| Besprechungen | alle ansehen, ändern nur bei eigener Zuordnung | nur eigene |
| Anwesenheit & Vertretung | je Dienststelle eine eigene Übersicht, andere nach Auswahl ansehen | nur eigene |
| On- und Offboarding | alle ansehen, ändern nur bei eigener Zuordnung | nur eigene |
| Whiteboard | alle ansehen, zeichnen nur bei eigener Zuordnung | nur eigene |
| CSV-Ersteller | Adresslisten aller ansehen, feste Felder nur bei eigener Zuordnung | nur eigene |
| Nutzer, Rollen, Werkzeug-Berechtigungen, Härtung, Zertifikat der Werkbank | verwalten | – |
| Werkzeuge | alle freigegebenen | alle freigegebenen, mit eigenen Daten |

Was die ganze Werkbank betrifft (Nutzer, Rollen, Härtung, Zugriffsprüfung), sperrt der Server für alle außerhalb der Haupt-Dienststelle. Welche Rolle welche Seite nutzen darf, gilt damit an allen Dienststellen gleich. Die Namen der Dienststellen sehen alle, weil sie als Ziel im Vault-Austausch zur Auswahl stehen.

![Ansicht einer Dienststelle, die nur die Werkbank nutzt](../screenshots/236-dienststelle-ansicht.png)

**Welche Dienststelle steht zuerst da?** Wer mehrere Dienststellen sieht, bekommt auf jeder Seite mit Auswahl zuerst die eigene. Wer an mehreren eingetragen ist, bekommt die Haupt-Dienststelle, sonst die erste eigene der Liste.

* **Andere ansehen:** Oben eine andere Dienststelle oder *Alle Dienststellen* wählen. Die Auswahl gilt beim Wechsel zwischen den Seiten weiter. Nach dem Neuladen oder erneuten Öffnen der Werkbank steht wieder die eigene da.
* **Störungen anderswo:** Fällt an einer anderen sichtbaren Dienststelle ein Dienst aus, nennt die Uptime-Seite sie über den Kennzahlen; **Alle anzeigen** schaltet um. Glocke und Startseite melden weiterhin alles.
* **Glocke, Suche und Direktlinks:** Führen sie in eine Liste, zeigt diese vorübergehend alle Dienststellen, damit der Eintrag nicht fehlt. Danach gilt wieder die vorherige Auswahl.

**Server und Uptime je Dienststelle:** Server, Netze, Monitore und Wartungsfenster gehören zu einer Dienststelle. Zwei Dienststellen dürfen denselben Adressbereich nutzen. Ein Monitor gehört immer zur Dienststelle seines Servers, und *Alle Monitore* in einem Wartungsfenster meint nur die der eigenen Dienststelle.

![Server aller Dienststellen](../screenshots/238-server-dienststellen.png)

Vorhandene Server ordnet man über **Netze → Bearbeiten → Dienststelle** zu: Auf Wunsch wandern alle Server des Netzes samt Monitoren mit. Einzelne Server wechseln über **Stammdaten → Dienststelle**. Das geht nur zwischen Dienststellen, an denen man selbst eingetragen ist. Vault-Einträge bleiben, wo sie sind.

![Netz mit seinen Servern in eine andere Dienststelle verschieben](../screenshots/239-netz-verschieben.png)

**SSH, RDP und Sicherheit je Dienststelle:** Verbinden geht nur zu Servern der eigenen Dienststellen. Eine Sitzung bleibt bei der Dienststelle, in der sie stattfand, auch wenn der Server später umzieht. Patch-Stand, Härtungsbericht und Anmeldungen wandern dagegen mit dem Server mit, samt der bisherigen Einträge. Ein Honeypot-Konto der Haupt-Dienststelle gilt auf allen Servern, jedes andere nur auf den eigenen; die anderen sehen es nicht in ihrer Liste, einen Treffer auf ihrem Server aber schon.

Hat ein Server dieselbe IP-Adresse wie ein Server der Haupt-Dienststelle, lehnt die Werkbank SSH und RDP dorthin ab, denn sie erreicht unter einer Adresse nur einen Rechner.

![Patch-Stand aller Dienststellen](../screenshots/139-sicherheit-patch-stand.png)

**Wer vom Hauptstandort darf die anderen sehen?** Ohne Einstellung sieht jede Person der Haupt-Dienststelle alle anderen Dienststellen. Zugehörigkeit und Sicht stehen im selben Dialog:

1. *Einstellungen → Nutzer*, in der Zeile der Person **Ändern** wählen. Beim Vergeben eines Zugangs und beim Anlegen eines Kontos fragt die Werkbank die Dienststelle gleich mit ab.
2. Unter **Gehört zu** die Dienststellen anhaken, in denen die Person arbeitet. Dort darf sie auch ändern.
3. Gehört sie zur Haupt-Dienststelle, unter **Sieht außerdem** *Alle Dienststellen, auch neue* oder *Nur ausgewählte* wählen und anhaken. Ohne Haken bleiben nur die eigenen.
4. **Speichern.** Beides wird zusammen übernommen oder, wenn etwas nicht geht, gar nicht.

![Dienststellen und Sicht einer Person](../screenshots/241-dienststellen-sicht-person.png)

![Dienststelle beim Vergeben eines Zugangs](../screenshots/240-zugang-mit-dienststelle.png)

Die Einschränkung gilt sofort und überall: in Listen, Suche, Zahlen, Glocke und Protokoll. Verweist eine Aufgabe der Haupt-Dienststelle auf einen verborgenen Server, fehlt sein Name. Wo jemand selbst eingetragen ist, sieht er oder sie weiterhin alles.

* **Eingeschränkte Admins** verwalten nur noch ihre eigenen Dienststellen. Nutzer, Rollen, Härtung und Zugriffsprüfung betreffen alle und sind für sie gesperrt.
* **Ändern** können die Einstellung nur Admins der Haupt-Dienststelle, die selbst alles sehen, und nie für sich selbst. Der letzte von ihnen lässt sich nicht austragen.
* **Mit Service-Portal** genügt es, die Sicht dort einzustellen: Das Portal schickt sie der Werkbank, solche Personen tragen in der Nutzerliste den Hinweis *(Portal)*. Hier lässt sich die Sicht dann nur weiter einschränken. Dienststellen ohne Ticketsystem kennt das Portal nicht; wer dort eingeschränkt ist, sieht sie erst, wenn sie hier angehakt sind.

**Nach dem Update** gehören Lager, Buchungen, Transponder, Vault-Einträge, Server, Netze, Monitore, Wartungsfenster, Sitzungen und Honeypots zum *Hauptstandort*, und alle bekannten Personen sind beiden Dienststellen zugeordnet. Es ändert sich also zunächst nichts. Die Trennung wirkt für eine Person, sobald sie aus der Haupt-Dienststelle entfernt ist.

**Neue Dienststelle anlegen**

1. **Neue Dienststelle** wählen und den Namen eingeben. Sie bekommt sofort ein eigenes, leeres Lager und einen eigenen Vault sowie leere Listen für Server und Uptime.
2. Im selben Fenster beantworten: **Hat diese Dienststelle ein eigenes Ticketsystem?**
   * **Ja:** Sie entsteht gleichzeitig im Service-Portal, mit Ticket-Warteschlange, UHD-Rolle, Servicezeiten und SLA-Fristen (Startwerte der ersten Dienststelle). Dazu lassen sich die Telefonnummer des UHD eintragen und die Startwerte bestätigen. Über **Ticketsystem einrichten** auf der Karte ordnet man danach im Portal die Konten zu.
   * **Nein, nur Werkbank:** Das Service-Portal kennt sie nicht und ändert sie nicht. Sie trägt den Hinweis *nur Werkbank*.
3. Unter *Einstellungen → Nutzer* den ersten Admin zuordnen, danach UHD und andere Rollen.
4. Wer nur dort arbeitet, darf nicht zusätzlich in der Haupt-Dienststelle stehen, sonst sieht die Person die ganze Werkbank.

![Neue Dienststelle mit der Frage nach dem Ticketsystem](../screenshots/242-dienststelle-anlegen.png)

Beides wird zusammen gespeichert oder gar nicht: Lehnt das Portal ab oder ist es nicht erreichbar, bleibt auch in der Werkbank nichts zurück, und das Fenster nennt den Grund.

**Umbenennen und ändern:** **Name und Ticketsystem ändern** öffnet dasselbe Fenster. So lassen sich alle Dienststellen umbenennen, auch *Hauptstandort* und *Nebenstandort*. Der neue Name steht sofort überall (Auswahl der Dienststelle, Listen, Suche, neue PDFs) und auch im Portal; Zuordnungen, Rechte, Vault und Tickets bleiben, denn sie hängen nicht am Namen. Ältere Meldungen und Protokolleinträge behalten den früheren Namen. Ein Ticketsystem lässt sich später einschalten oder wieder entfernen. Entfernen löscht die Einstellungen der Dienststelle im Portal endgültig und geht nur, solange es dort keine Tickets gibt. Lager, Vault und Server bleiben.

Ist die Verbindung zum Service-Portal nicht eingerichtet, legt man Dienststellen mit Ticketsystem weiter im Portal an und benennt sie dort um; die Werkbank übernimmt das von selbst.

Ohne Ticketsystem: Ausgeben, Zurücknehmen und Übernahmeprotokoll gehen ohne Ticketnummer.

**Regeln**

* **Andere Dienststellen:** Ihre Admins haben keinen Zugriff auf *Nutzer*. Sie tragen Personen auf der Karte ihrer eigenen Dienststelle ein (**Personen ändern**). Ebenso geht es, solange die Nutzerverwaltung nicht eingerichtet ist.
* **Neue Konten** lassen sich schon vor der ersten Anmeldung zuordnen. Ein Zugang ohne Dienststelle lässt sich nicht vergeben.
* **Rollenwechsel:** Der Dialog zeigt die bisherigen Dienststellen angehakt. Mit *Kein Zugang* entfällt die Zuordnung.
* **Admins eintragen:** Jede berechtigte Admin-Person kann andere eintragen, aber **nicht sich selbst**, sobald die Dienststelle Admins hat. Hat sie noch keine, darf man auch sich selbst wählen.
* **Admins entfernen** können nur Admins der Dienststelle. Der letzte Admin bleibt, solange die Dienststelle Vault-Einträge hat.
* **Ohne Zuordnung** sieht eine neue Person keine Daten. Die Admins der Haupt-Dienststelle bekommen eine Meldung in der Glocke.
* **Hat die Haupt-Dienststelle keinen Admin,** sehen alle Admins alles, damit sich niemand aussperrt.
* **Dienststellen mit Ticketsystem** lassen sich hier und im Service-Portal umbenennen und deaktivieren, es gilt die letzte Änderung. Heißt eine reine Werkbank-Dienststelle genauso wie eine neue im Portal, werden beide verbunden; Lager und Vault bleiben erhalten.

# Lager

Das Lager führt Laptops, Monitore, Dockingstationen, Tastaturen, Mäuse, Headsets und Zubehör sowie die ausgegebenen Türtransponder. Es ist für Admins und für die Rolle **User-Help-Desk (UHD)** freigegeben. Der UHD sieht nur das Lager.

![Lager – Bestand](../screenshots/31-lager-bestand.png)

**Lager je Dienststelle:** Jede Dienststelle hat eigene Artikel, Geräte, Buchungen, Transponder und Auswertungen. Wer mehrere sieht, bekommt zuerst das eigene und wählt oben eine andere Dienststelle oder *Alle Dienststellen*. Die Haupt-Dienststelle kann alle Lager ansehen, buchen kann nur, wer dort eingetragen ist. Mit **Umlagern** wechselt eine Menge oder ein Gerät in ein anderes Lager, wenn man in beiden buchen darf. Beide Buchungen stehen im Journal.

![Lager mit Auswahl der Dienststelle](../screenshots/237-lager-dienststellen.png)

![Gerät in eine andere Dienststelle umlagern](../screenshots/235-lager-umlagern.png)

**Artikel** gibt es in zwei Arten:

* **Mit Seriennummer** (Laptops, Monitore, Docks, Smartphones): jedes Gerät einzeln mit Seriennummer.
* **Nur Menge** (Tastaturen, Mäuse, Kabel): nur die Stückzahl.

Der **Lagerort** wird genau erfasst, in vier Feldern: *Lagerort / Gebäude* (z. B. „IT-Lager Haus B“), *Raum*, *Regal / Schrank* und *Fach / Ebene / Kiste*. Alle Felder sind optional; die Liste zeigt sie zusammen an („IT-Lager Haus B · Raum 0.12 · Regal R1 · Fach Ebene 2“), und die Suche findet jedes davon. Ein Gerät liegt automatisch am Lagerort seines Artikels; nur wenn es woanders liegt (z. B. in der Werkstatt), trägt man beim Gerät einen eigenen Lagerort ein.

![Lagerort mit Raum, Regal und Fach](../screenshots/162-lager-lagerort.png)

Mit dem **Mindestbestand** markiert die Werkbank Artikel zum Nachbestellen. Ein Klick auf die rote Kachel *Nachbestellen* filtert die Liste.

## Buchen

* **Gerät einbuchen**: neues Gerät mit Seriennummer erfassen. *Speichern + nächstes* hilft bei Lieferungen mit vielen Geräten.
* **Buchen** (Mengenartikel): *Ausgabe* (an wen, Ticket), *Eingang* (Lieferung) oder *Korrektur* (z. B. nach Inventur, mit Grund).

**An wen?** Im Feld *Ausgegeben an* (Geräte, Mengenartikel, Transponder) sucht die Werkbank ab zwei Buchstaben in den **Keycloak-Konten** (Name, Anmeldename, E-Mail) und unter den Namen, die schon im Lager stehen. Mit einem Konto aus der Liste ist die Ausgabe mit der Person verknüpft („Mit Konto *emuster* verknüpft“); sie erscheint dann unter *Personen*, auch wenn sich der Name später ändert. Für Personen ohne Konto (Fremdfirma, Schulungsraum) einfach den Namen eintippen.

![Person bei der Ausgabe suchen](../screenshots/189-lager-ausgabe-person-suchen.png)

![Menge buchen](../screenshots/34-lager-buchen.png)

## Übernahme digital bestätigen (Unterschrift)

Bei jeder **Ausgabe** (und bei der **Rücknahme** eines Geräts) kann die Person direkt am Bildschirm, Tablet oder mit dem Stift **unterschreiben**. Der Schalter *Digital unterschreiben lassen* ist bei Ausgaben schon an. Die Werkbank zeigt die Erklärung („Ich, …, bestätige, … erhalten zu haben …“) mit Gerät, Seriennummer und Vorgang; darunter wird unterschrieben, **Neu** löscht die Unterschrift.

Gespeichert werden Name, Erklärungstext, Unterschrift (Bild), Zeitpunkt und wer ausgehändigt hat – **unveränderlich** und mit einer **Prüfsumme (SHA-256)** über Erklärung und Unterschrift. Im **Journal** steht dann *Unterschrieben*; ein Klick zeigt das **Übernahmeprotokoll** mit Prüfergebnis, **Drucken / PDF** erzeugt den Nachweis zum Ablegen. *Nur mit Unterschrift* filtert das Journal.

![Ausgabe mit Unterschrift](../screenshots/101-lager-unterschrift.png)

![Übernahmeprotokoll](../screenshots/102-lager-uebernahmeprotokoll.png)

## Geräte

Die Liste *Geräte* zeigt alle Geräte mit Status, Seriennummer und bei wem sie sind (mit Ticket der Ausgabe) bzw. wo sie liegen (Lagerort, Raum, Regal, Fach). Die Suche findet auch Ticketnummern und Anmeldenamen. Ein Klick öffnet das Gerät mit Verlauf.

Bei einem ausgegebenen Gerät führt ein Klick auf die Person zu ihrer Übersicht (*Personen*), ein Klick auf das Ticket zur Ticketansicht. **Zuordnung** ändert nur, bei wem und zu welchem Ticket das Gerät geführt wird, ohne Rücknahme: Konto nachtragen, Tippfehler im Namen, Ticket nachtragen oder Weitergabe an eine Kollegin. Im Journal steht dafür eine *Korrektur* mit altem und neuem Stand.

![Gerät mit Person und Ticket](../screenshots/188-lager-geraet-person-ticket.png)

![Geräte](../screenshots/32-lager-geraete.png)

![Gerät](../screenshots/33-lager-geraet.png)

| Status | Mögliche Buchungen |
|---|---|
| Auf Lager | Ausgeben, Reparatur, Ausmustern |
| Ausgegeben | Zurücknehmen, Reparatur |
| Reparatur | Zurücknehmen (wieder auf Lager), Ausmustern |
| Ausgemustert | keine (Datenträger vorher löschen bzw. vernichten) |

**Gerät löschen:** Für Fehlerfassungen (doppelt erfasst, falsche Seriennummer) gibt es im Gerät **Löschen** – mit Pflichtangabe eines Grundes. Ausgegebene Geräte müssen vorher zurückgenommen werden. Das Gerät verschwindet aus Bestand und Liste; Journal (Eintrag *Gelöscht* mit Grund), Protokoll und Übernahmeprotokolle bleiben erhalten. Für reguläre Abgänge ist *Ausmustern* der richtige Weg.

## Personen

Der Reiter **Personen** zeigt, **wer gerade was aus dem Lager hat**: je Person die Zahl der Geräte und Transponder, seit wann und zu welchen Tickets. Personen mit Keycloak-Konto werden über das Konto zusammengefasst, alle anderen über den Namen (Groß-/Kleinschreibung egal).

![Lager – Personen](../screenshots/183-lager-personen.png)

Die Spalte **Konto** fragt Keycloak (über die Nutzerverwaltung, Client `werkbank-admin-api`):

| Anzeige | Bedeutung |
|---|---|
| Konto aktiv | Konto vorhanden und aktiv |
| Konto gesperrt / Konto gelöscht | Person hat noch Geräte, ist aber vermutlich nicht mehr da: **Rücknahme klären** |
| ohne Konto | nur als Name erfasst (Altbestand, externe Person) |

Die Kachel **Rücknahme klären** filtert auf gesperrte oder gelöschte Konten und auf verlorene Transponder; **ohne Konto** auf Einträge, die nur einen Namen haben. **CSV** lädt die gefilterte Liste, z. B. für die Inventur oder als Liste zum Austritt.

Ein Klick öffnet die Person: was sie gerade hat (Gerät, seit wann, Ticket), Transponder und der **Verlauf** aller Ausgaben und Rücknahmen, auch von Zubehör (Mengenartikel) und mit Übernahmeprotokollen.

![Person mit gesperrtem Konto](../screenshots/184-lager-person-gesperrt.png)

**Zurücknehmen …** nimmt mehrere Geräte und Transponder auf einmal zurück, etwa beim Austritt. Alles ist vorausgewählt; Häkchen entfernen, was (noch) nicht zurückkommt. Ticket leer lassen übernimmt das Ticket der jeweiligen Ausgabe. Mit *Digital unterschreiben lassen* unterschreibt die Person einmal; die Werkbank legt **je Gerät ein eigenes Rückgabeprotokoll** mit dieser Unterschrift an. Ist ein Gerät inzwischen schon zurück, bucht die Werkbank nichts davon und meldet es.

![Sammelrücknahme mit einer Unterschrift](../screenshots/185-lager-sammelruecknahme.png)

**Mit Konto verknüpfen:** Geräte, die vor dieser Funktion oder ohne Konto ausgegeben wurden, stehen nur unter dem Namen. Findet die Werkbank in Keycloak ein passendes Konto, schlägt sie es vor. *Verknüpfen* hängt alles, was unter diesem Namen gerade ausgegeben ist (Geräte und Transponder), an das Konto. Status und Ticket bleiben, im Journal steht eine *Korrektur* („Person mit Konto verknüpft“), im Transponder-Verlauf *Mit Konto verknüpft*. Frühere Buchungen unter dem Namen erscheinen danach weiter im Verlauf der Person.

![Altbestand mit Konto verknüpfen](../screenshots/186-lager-person-verknuepfen.png)

## Tickets

Jede Ticketnummer im Lager (Geräte, Personen, Journal, Transponder) ist anklickbar. Die **Ticketansicht** zeigt, was zu diesem Ticket noch ausgegeben ist und den ganzen Verlauf (Ausgaben, Rücknahmen, Reparatur, Korrekturen, Transponder) mit den Personen. **Im Service-Portal öffnen** springt in die Support-Übersicht des Portals mit der Ticketnummer als Suche; der Knopf erscheint, wenn die Adresse des Portals bekannt ist (`PORTAL_URL`, sonst `CERT_PORTAL_URL` oder bei eingeschalteter Kopplung der Ursprung von `OIDC_ISSUER`).

![Alles zu einem Ticket](../screenshots/187-lager-ticket.png)

Wird im Service-Portal aus einem Ticket ausgebucht und bleibt die antragstellende Person als Empfänger stehen, verknüpft die Werkbank das Gerät automatisch mit deren Konto. Im Ticket zeigt das Portal umgekehrt die Karte *Lager*: was zu diesem Ticket ausgegeben wurde und was die Person gerade aus dem Lager hat.

## Prognose

Der Reiter **Prognose** rechnet hoch, **wann ein Artikel voraussichtlich leer ist** und wann er unter den Mindestbestand fällt. Grundlage sind Ausgaben minus Rücknahmen der letzten 120 Tage, die letzten 30 Tage zählen doppelt (so wirken sich aktuelle Entwicklungen stärker aus). Ohne mindestens zwei Ausgaben gibt es keine Prognose; die Spalte *Sicherheit* (grob, mittel, gut) zeigt, auf wie vielen Ausgaben sie beruht.

Die Balken *Reicht noch* sind rot bei ≤ 14 Tagen, gelb bei ≤ 30 Tagen. Dieselbe Angabe steht im Reiter *Bestand* in der Spalte *Reicht noch*. Reicht ein Artikel voraussichtlich nur noch 14 Tage, meldet sich die Glocke (einmal pro Woche) – rechtzeitig zum Nachbestellen.

![Prognose](../screenshots/103-lager-prognose.png)

## Journal

Jede Buchung steht im **Journal** (Zeit, Art, Artikel, Seriennummer, Menge, Person, Ticket, gebucht von). Person und Ticket sind anklickbar (Personen- bzw. Ticketansicht). Das Journal lässt sich nicht ändern. Fehler werden mit einer *Korrektur* ausgeglichen.

![Journal](../screenshots/35-lager-journal.png)

## Türtransponder

Der Reiter **Transponder** zeigt, welche Türtransponder, Zutrittskarten und Schlüssel an wen ausgegeben sind. Oben stehen die Zahlen *Ausgegeben*, *Im Lager*, *Verloren, noch nicht gesperrt* und *Rückgabe überfällig*; ein Klick auf eine Kachel filtert die Liste.

![Türtransponder](../screenshots/99-transponder.png)

* **Transponder erfassen**: eine oder mehrere Nummern (eine pro Zeile, z. B. eine ganze Lieferung), Art (*Transponder*, *Karte*, *Schlüssel*) und das **Schließprofil** (welche Türen bzw. Bereiche). Jede Nummer gibt es nur einmal.
* **Ausgeben**: Person (Suche in Keycloak-Konten wie bei Geräten), Abteilung, Ticket und optional *Rückgabe bis* (z. B. bei Praktikum, Fremdfirma, befristetem Vertrag). Ist das Datum überschritten, steht der Transponder rot in der Liste und unter *Handlungsbedarf*.
* **Zurücknehmen**: der Transponder ist wieder im Lager.
* **Verlust melden**: Status *Verloren – sperren!*. Den Transponder **sofort im Schließsystem sperren** und danach **Gesperrt bestätigen**. Bis dahin erinnert die Glocke täglich.
* **Ausmustern** für defekte Transponder. Löschen dürfen nur Admins und nur, solange ein Transponder nicht ausgegeben oder verloren ist.

Ein Klick auf eine Zeile öffnet den Transponder mit seinem **Verlauf** (wer, wann, an wen, Ticket). Der Verlauf lässt sich nicht ändern. **CSV** lädt die gefilterte Liste herunter, z. B. für die jährliche Prüfung der Zutrittsberechtigungen mit den Abteilungsleitungen.

![Transponder mit Verlauf](../screenshots/100-transponder-detail.png)

::: warning
Die Werkbank ersetzt nicht die Schließanlagen-Software: Sie dokumentiert nur, wer welchen Transponder hat. Berechtigungen werden weiterhin im Schließsystem gesetzt und entzogen.
:::

## Ansicht für den User-Help-Desk

Mitglieder der Gruppe `/Werkbank-UHD` sehen nach der Anmeldung eine eigene Startseite (Lagerstand, knappe Artikel, Benachrichtigungen, eigene Links), das Lager und ihre Links, dazu weitere Seiten, wenn sie unter *Einstellungen → Rollen* freigegeben sind. Vault, Protokoll und Einstellungen sind für sie gesperrt, auch direkt über die Schnittstelle. Werkzeuge sehen sie nur, wenn eine Admin-Person sie für den UHD freigegeben hat (Abschnitt „Berechtigungen je Rolle“).

![UHD-Ansicht](../screenshots/36-uhd-ansicht.png)

![Startseite für den UHD](../screenshots/40-startseite-uhd.png)

# Dokumentation

Unter **Werkzeuge → Dokumentation** liegt die Dokumentation der IT: Konzepte (z. B. Informationssicherheitskonzept), Betriebs- und Notfallhandbücher, Verträge und Nachweise. Links stehen die **Ordner** (auch Unterordner), rechts die Dokumente mit Status, Einstufung und Schlagwörtern. Die Suche durchsucht Titel, Text, Schlagwörter und Dateinamen.

::: note
**Keine Datei-Uploads.** Damit keine infizierten Dateien in die Werkbank gelangen, lassen sich in der Werkbank keine Dateien hochladen: weder in der Dokumentation (Datei ablegen, Bilder) noch in den Werkzeugen. Inhalte entstehen nur im Editor, Skizzen über *Zeichnen*. Einzige Ausnahme sind Zertifikate (.p12/.pfx) im Vault und unter *Einstellungen → Zertifikat*; sie werden nur geprüft und verschlüsselt abgelegt, nie ausgeführt oder im Browser geöffnet.
:::

![Dokumentation](../screenshots/90-doku.png)

**Seiten** werden direkt in der Werkbank mit einem **Texteditor wie Word** geschrieben. **Neue Seite** bietet Vorlagen mit fertiger Gliederung: *Serverdokumentation* (Steckbrief, Dienste, Netz, Zugänge, Datensicherung, Wartung, Wiederanlauf; mit Server-Auswahl werden Name, IP, Betriebssystem und Rolle vorausgefüllt), *Betriebshandbuch* (Aufgaben, Abläufe, Überwachung, Datensicherung, Ansprechpartner), *Störungsbericht* (Zeitleiste, Auswirkung, Ursache, Maßnahmen, Lehren), *Informationssicherheitskonzept* (BSI-Standard 200-2), *Notfallhandbuch* (BSI 200-4) oder leer.

![Vorlagen für neue Seiten](../screenshots/207-doku-vorlagen.png)

**Verantwortlich und Prüfdatum:** Jede Seite hat eine **verantwortliche Person** (Auswahl aus den Konten oder freier Name) und ein **Prüfintervall** (z. B. alle 6 oder 12 Monate, oder keins). Vorlagen schlagen ein Intervall vor (Serverdoku, Betriebshandbuch, ISK jährlich, Notfallhandbuch halbjährlich). Rechts in der Seite stehen Verantwortliche, nächstes Prüfdatum, *Zuletzt geprüft* und die Liste der **Überprüfungen**.

![Serverdokumentation mit Verantwortlichen und Prüfdatum](../screenshots/208-doku-serverdoku.png)

**Überprüfung bestätigen** hält fest, dass die Seite noch stimmt (optional mit Notiz) und setzt das nächste Prüfdatum: nach Intervall oder auf ein gewähltes Datum. Bestätigungen lassen sich nicht ändern oder löschen und stehen im Protokoll (`doc.review`). Sieben Tage vor dem Prüfdatum meldet die Glocke es der verantwortlichen Person (hat die Seite kein Konto als Verantwortliche, allen Admins), danach einmal pro Woche, solange es überschritten ist.

![Überprüfung bestätigen](../screenshots/209-doku-ueberpruefung.png)

Die Liste hat die Filter **Überprüfung in 30 Tagen** und **Ich bin verantwortlich**.

![Seiten mit fälliger Überprüfung](../screenshots/210-doku-pruefung-faellig.png)

Früher abgelegte **Dateien** (PDF, Office usw.) bleiben in der Liste: Sie lassen sich weiter herunterladen (immer als Download, nie im Browser geöffnet), in den Eigenschaften umbenennen und von Admins löschen. Eine neue Version oder neue Dateien lassen sich nicht mehr hochladen; den Inhalt bei Bedarf als Seite neu anlegen.

![Neue Seite mit Vorlage](../screenshots/93-doku-neue-seite.png)

## Ordner für bestimmte Gruppen

Admins können einzelne Ordner auf bestimmte Gruppen beschränken: Ordner anklicken, dann das **Schild** neben dem Ordner (*Wer darf den Ordner sehen?*). Zur Wahl stehen **Alle mit Zugriff auf die Dokumentation** oder **Nur bestimmte Gruppen** mit *User-Help-Desk*, *Abteilungsleitung* und *Extern*; ohne Haken sieht den Ordner nur, wer Admin ist. Admins sehen immer alles.

![Ordner beschränken](../screenshots/202-doku-ordnerrechte.png)

Die Beschränkung gilt für **alle Unterordner und Dokumente** darin. Ein beschränkter Ordner trägt im Baum ein **Schloss**, oben in der Liste steht, wer ihn sieht. Für alle anderen Gruppen gibt es den Ordner nicht: Er fehlt im Baum, in der Suche, im Serverprofil, und ein direkter Link führt ins Leere. Ist ein Unterordner zusätzlich beschränkt, sehen ihn nur Gruppen, die **beide** Ordner sehen dürfen; eine Beschränkung oben lässt sich weiter unten nicht wieder öffnen.

![Beschränkter Ordner](../screenshots/201-doku-ordner-beschraenkt.png)

Wer kein Admin ist, aber die Dokumentation bearbeiten darf, kann Dokumente und Ordner nur dorthin verschieben, wo höchstens dieselben Gruppen Zugriff haben; so wird nichts aus Versehen für mehr Leute sichtbar. Jede Änderung der Ordnerrechte steht im Protokoll (*doc.folder.access*, vorher/nachher).

## Dokumentation je Dienststelle

Jeder Ordner und jedes Dokument gehört zu einer **Dienststelle**. Alles in einem Ordner gehört zur Dienststelle des Ordners. Die Haupt-Dienststelle sieht alle und wählt oben, welche; ändern kann man nur dort, wo man eingetragen ist. Alle anderen sehen nur ihre eigene Dokumentation.

* **Verantwortlich** können nur Personen sein, die an der Dienststelle des Dokuments eingetragen sind. Ohne Person gehen die Erinnerungen an deren Admins.
* **Übergeben:** Admins, die an beiden Dienststellen eingetragen sind, ändern unter *Eigenschaften* das Feld **Dienststelle**. Die neue Dienststelle sieht dann auch alle früheren Versionen, die alte das Dokument nicht mehr (außer sie ist die Haupt-Dienststelle).
* **Ordner** bleiben bei ihrer Dienststelle, verschieben lassen sich nur einzelne Dokumente.
* Die **mitgelieferte Dokumentation** liegt bei der Haupt-Dienststelle. Andere Dienststellen sehen sie nicht; das Benutzerhandbuch kann man ihnen als PDF geben.

## Mitgelieferte Dokumentation

Der Ordner **Werkbank-Dokumentation** füllt sich von selbst: Beim Start spielt die Werkbank das **Benutzerhandbuch**, die **Installationsanleitung** und die Konzepte (**Informationssicherheits-**, **Datenschutz-**, **Betriebs-**, **Krypto-** sowie **Rollen- und Berechtigungskonzept**) in der Fassung ein, die zum installierten Stand gehört. Sie tragen den Chip **Mitgeliefert**, sind freigegeben und haben die Einstufung aus ihrem Dokumentkopf (ISK und Kryptokonzept *vertraulich*, die übrigen *intern*).

![Mitgelieferte Dokumentation](../screenshots/181-doku-mitgeliefert.png)

Bringt ein Update eine geänderte Fassung, entsteht automatisch eine **neue Version** (Notiz *Mitgeliefert: Fassung …*); ältere Fassungen bleiben unter **Versionen**. Abbildungen stehen nur im PDF: **PDF** lädt die gesetzte Fassung mit allen Bildern herunter (bei *vertraulich* steht der Abruf im Protokoll).

![Konzept mit PDF-Abruf](../screenshots/182-doku-konzept-pdf.png)

::: note
Eigene Änderungen an einem mitgelieferten Dokument sind möglich, werden aber mit der nächsten geänderten Fassung als neue Version überschrieben. Dauerhafte Änderungen gehören in `docs/src` im Repository. Ein gelöschtes mitgeliefertes Dokument wird beim nächsten Start wieder angelegt; in einen anderen Ordner verschoben bleibt es dort.
:::


**Schreiben:** **Bearbeiten** öffnet den Editor. Er sieht aus wie eine Seite in Word, was Sie sehen, wird auch so gespeichert. Die Leiste oben bietet:

* **Formatvorlage**: *Standard*, *Überschrift 1–4*, *Hinweis / Zitat*, *Befehl / Code*. Die Überschriften bilden das Inhaltsverzeichnis.
* **Fett** (Strg+B), **Kursiv** (Strg+I), **Unterstrichen** (Strg+U), durchgestrichen, Code im Text, **Schriftfarbe** und **Texthervorhebung** (feste Farbpalette), *Formatierung entfernen*.
* **Ausrichtung**: links, zentriert, rechts, Blocksatz (Strg+Umschalt+L/E/R/J).
* **Aufzählung**, **Nummerierung**, **Checkliste**, Einzug mit Tab bzw. Umschalt+Tab.
* **Link** (Strg+K), **Tabelle** (Größe im Raster wählen; in einer Tabelle: Zeilen/Spalten einfügen und löschen, Kopfzeile, Zellen verbinden) und **Trennlinie**.
* Rückgängig/Wiederholen (Strg+Z / Strg+Y). Unten stehen Wörter und Zeichen.

Text aus Word, Outlook oder Webseiten kann mit Formatierung eingefügt werden; was der Editor nicht kennt (z. B. Schriftarten), fällt weg. **Bilder und Dateien** lassen sich weder über einen Knopf noch durch Ziehen oder aus der Zwischenablage einfügen (Schutz vor Schadsoftware); eingefügte Bilder aus Word oder Webseiten werden entfernt. Für Skizzen gibt es **Zeichnen** (siehe unten). Bilder in älteren Seiten bleiben erhalten. **Strg+S** speichert. Ältere Seiten, die noch in Markdown geschrieben waren, öffnet der Editor automatisch formatiert und speichert sie ab dann als formatierten Text. **Eigenschaften** (eigener Knopf neben *Bearbeiten*, ohne den Text zu öffnen): Titel, Ordner, Einstufung (Freitext; vorgeschlagen werden *offen*, *intern*, *vertraulich* und alle schon verwendeten Einstufungen, z. B. „nur Admins“), Verantwortlich, nächste Überprüfung und Schlagwörter. Die Einstufung steht auch rechts neben dem Dokument. Eine kurze Änderungsnotiz erscheint in den Versionen.

![Einstufung als Freitext](../screenshots/163-doku-einstufung-freitext.png)

**Zeichnen und Whiteboard:** Der Stift in der Leiste öffnet eine **Zeichenfläche** mit den Werkzeugen des Whiteboards (Stift, Linie, Pfeil, Rechteck, Ellipse, Text, Radierer, Farben, Strichstärke, Rückgängig) – mit Maus, Finger oder Stift. **Vom Whiteboard übernehmen** holt eine Tafel als Kopie in die Zeichenfläche, wo sie ergänzt werden kann (die Tafel selbst bleibt unverändert). **Einfügen** setzt die Zeichnung als Bild in die Seite (Größe *Klein* bis *Volle Breite*). Ist eine Zeichnung im Text markiert, heißt der Knopf **Zeichnung bearbeiten** und öffnet sie wieder zum Weiterzeichnen.

![Zeichnen in der Doku](../screenshots/104-doku-zeichnen.png)

![Editor wie Word](../screenshots/92-doku-editor.png)

![Tabelle bearbeiten](../screenshots/98-doku-tabelle.png)

**Versionen und Freigabe:** Jede Änderung am Inhalt ist eine neue Version; alte Versionen lassen sich ansehen bzw. herunterladen. **Version N freigeben** markiert genau diese Version als freigegeben (mit Name und Datum). Wird eine freigegebene Seite danach geändert, ist die neue Version wieder **Entwurf**. Überholte Dokumente werden **als veraltet markiert** statt gelöscht. Ist das Datum *Nächste Überprüfung* erreicht, meldet die Glocke das Dokument; oben in der Liste steht die Zahl der fälligen Dokumente.

![Seite mit Inhaltsverzeichnis](../screenshots/91-doku-seite.png)

**Drucken / PDF** druckt eine Seite ohne Navigation; **Word** lädt die Seite als Word-Datei (.doc) herunter, die sich in Word oder LibreOffice weiterbearbeiten lässt (ältere Markdown-Seiten bis zur ersten Änderung als **Markdown**). Löschen dürfen nur Admins. Wer die Dokumentation sieht oder bearbeitet, legen Admins unter *Einstellungen → Rollen* fest (Seite *Dokumentation*).

::: warning
Keine Kennwörter in Dokumente schreiben – dafür ist der Vault da. Dokumente liegen nicht verschlüsselt wie der Vault in der Datenbank. Abrufe von Dokumenten stehen im Protokoll, sobald die Einstufung etwas anderes als *offen* oder *intern* ist (z. B. *vertraulich*). Verschlusssachen gehören weiterhin nicht in die Werkbank.
:::

# Links

Unter **Links** gibt es zwei Reiter: **Abteilung** mit den gemeinsamen Links für alle und **Meine Links** mit den persönlichen.

## Abteilungs-Links

Jede Dienststelle hat ihre eigenen Abteilungs-Links mit eigenen Kategorien. **Alle** Personen der Dienststelle (Admins, User-Help-Desk, Abteilungsleitung) sehen sie gleich, auf der Seite *Links* und oben auf der Startseite. Wer zur Haupt-Dienststelle gehört, kann oben auch die Links einer anderen ansehen. Typisch: Microsoft-365-Admin, Firewall, vCenter, Backup-Konsole, Ticketsystem, Herstellerportale. Nur **Admins** dieser Dienststelle pflegen sie (anlegen, ändern, löschen); jede Änderung steht im Protokoll. Für alle anderen ist die Liste nur lesbar.

![Abteilungs-Links](../screenshots/101-links-abteilung.png)

## Meine Links

Unter **Meine Links** legt jede Person ihre häufig genutzten Seiten ab: Admin-Oberflächen von Firewall, Switches und Hypervisor, Wiki, Herstellerportale. So braucht es keine Browser-Favoriten, und die Sammlung ist an jedem Rechner gleich.

![Meine Links](../screenshots/42-meine-links.png)

* **Link hinzufügen**: Titel, Adresse (`http://` oder `https://`), Kategorie (z. B. *Netzwerk* oder *Abteilung → Admins*), eine Notiz und ein **Symbol** aus den Symbolen der Werkbank (Suche auf Englisch, z. B. *server*, *mail*, *lock*). Ohne Symbol zeigt die Kachel den Anfangsbuchstaben. Das gilt genauso für Abteilungs-Links.
* Links öffnen sich in einem neuen Tab. Zum Bearbeiten oder Löschen auf den Stift an der Kachel klicken.
* Die Links unter *Meine Links* sind **persönlich**: Niemand sonst sieht sie, auch keine Admins über die Oberfläche.

![Link anlegen](../screenshots/43-link-anlegen.png)

## Kategorien, Unterkategorien und Farben

Links lassen sich in **Kategorien** und eine Ebene **Unterkategorien** ordnen, z. B. *Abteilung* mit den Unterkategorien *Admins* und *UHD*. Das gilt für *Meine Links* (eigene Kategorien, nur für das eigene Konto) und für die *Abteilungs-Links* (gemeinsame Kategorien, nur Admins ändern sie; jede Änderung steht im Protokoll).

![Abteilungs-Links mit Unterkategorien (dunkel)](../screenshots/115-links-abteilung-dunkel.png)

* **Kategorien** (Knopf oben rechts) zeigt alle Kategorien als Baum: Pfeile ändern die Reihenfolge, das Ordner-Symbol legt eine Unterkategorie an, der Stift öffnet Name, Farbe und Ebene. *Kategorie anlegen* legt eine neue oberste Kategorie an.
* Am Kopf jeder Kategorie: **Link hier hinzufügen** (Kategorie ist vorgewählt), **Unterkategorie anlegen** und **Farbe/Name** (Paletten-Symbol).
* **Farbe**: *Auto* wählt wie bisher einen Farbton aus dem Namen; dazu sechs Farbtöne des Designs, die sich hell/dunkel anpassen, elf feste Farben und *Eigene* mit freiem Farbwähler. Unterkategorien ohne eigene Farbe übernehmen die Farbe der Oberkategorie. Die Farbe gilt für Überschrift, Symbol und Rahmen der Kacheln, auch auf der Startseite.
* **Liegt in** verschiebt eine Kategorie unter eine andere oder zurück auf die oberste Ebene. Eine Kategorie mit eigenen Unterkategorien bleibt oben (nur zwei Ebenen).
* Im Link-Fenster legt **Neue Kategorie …** direkt eine Kategorie an und wählt sie für den Link aus.
* **Löschen** einer Kategorie löscht keine Links: Links einer Unterkategorie wandern in die Oberkategorie, Links einer obersten Kategorie (samt ihrer Unterkategorien) nach *Ohne Kategorie*.

![Kategorie bearbeiten: Farbe wählen](../screenshots/113-link-kategorie-farbe.png)

![Kategorien sortieren](../screenshots/114-link-kategorien.png)

Beim Update auf diese Version werden die bisherigen Gruppen automatisch zu Kategorien (Farbe *Auto*, also wie vorher); kein Link geht verloren.

::: warning
Keine Zugangsdaten in Adresse oder Notiz speichern. Adressen mit Benutzername/Kennwort (`https://user:pw@…`) lehnt die Werkbank ab; Kennwörter gehören in den Vault.
:::

# Werkzeuge

![Werkzeuge](../screenshots/14-werkzeuge.png)

## CSV-Ersteller

Der CSV-Ersteller ersetzt das bisherige PowerShell-Skript zur Erstellung der Import-Datei für das Card-Management-Tool.

1. **Feste Felder** (einmalig): die Werte, die hinter jeder E-Mail-Adresse stehen, z. B. Profil, Laufzeit und Sperrkennwort. Sie werden in der Werkbank gespeichert, nicht im Programmcode.
2. **Adressliste importieren:** den Inhalt der bisherigen CSV-Datei mit den Spalten `Name` und `Email` (Semikolon-getrennt) als Text einfügen (Datei z. B. im Editor öffnen, alles markieren, kopieren). Eine Datei kann nicht gewählt werden. *Ergänzen* fügt neue Adressen hinzu und aktualisiert vorhandene, *Komplette Liste ersetzen* tauscht die Liste aus.
3. **Postfächer auswählen:** suchen und anhaken.
4. **CSV erstellen:** Die Datei `JJJJMMTT-HHMMSS.csv` wird heruntergeladen. Jede Zeile hat das Format `email;Feld1;Feld2;…`, kodiert in UTF-8 ohne BOM, mit Windows-Zeilenenden.

**Je Dienststelle:** Adressliste und feste Felder gibt es je Dienststelle einmal. Die Felder sieht nur, wer dort Admin ist, weil ein Kennwort darin stehen kann.

![CSV-Ersteller](../screenshots/15-csv-ersteller.png)

## Weitere Werkzeuge

| Werkzeug | Zweck |
|---|---|
| **Zertifikat auslesen** | PEM-Zertifikat oder Kette einfügen: Betreff, Aussteller, SAN, Laufzeit, SHA-256-Fingerabdruck. Private Schlüssel werden abgelehnt. |
| **Firewall-Antrag** | Regelwerksantrag für das Sicherheits-Gateway (ZSAN) per Formular ausfüllen, Download als Original-Excelvorlage (siehe unten). |

![Zertifikat auslesen](../screenshots/20-zertifikat-auslesen.png)

Ein zufälliges Kennwort für einen neuen Vault-Eintrag erzeugt der Knopf *Erzeugen* neben dem Kennwortfeld im Vault-Formular (24 Zeichen, nur im Browser).

## Firewall-Antrag (nH-Secure)

Füllt den **Regelwerksantrag nH-Secure** (Vorlage *Request-Template-SG-nH-Secure-Bw-ZSAN.xlsx*, Version 9.6 der BWI) über ein Formular aus. Heruntergeladen wird **die Original-Vorlage**: alle fünf Blätter, Formatierung, verbundene Zellen, Auswahllisten, Farben je Aktion, Kopf- und Fußzeilen bleiben unverändert, nur die Eingabefelder sind befüllt. Alles läuft im Browser; der Entwurf liegt nur im Sitzungsspeicher des Tabs und ist nach dem Schließen weg.

| Abschnitt | Was eintragen |
|---|---|
| **Deckblatt** | Datum, Genehmiger der Stufe I (Name, Vorname, Telefon, E-Mail, SAP-Personalnummer 8-stellig, OrgBereich), HNR und Liegenschaft, Strukturreform ja/nein, Ansprechpartner vor Ort (Haken *wie Genehmiger* übernimmt dessen Angaben), Funktionspostfach, Bemerkung. Die Beispielwerte der Vorlage (*Bernd Beispiel* …) werden überschrieben. |
| **Standard-Dienste** | Nur bei Änderungen: je Dienst *wird benötigt / wird nicht mehr benötigt* bzw. *ist vorhanden / ist nicht (mehr) vorhanden*, dazu nH-Secure-Kontext/VLAN und – wo nicht BWI zuständig ist – der Standort der Server. Dann ist die *Beschreibung der Änderung* Pflicht. |
| **Weitere Freischaltungen** | Antragsteller (leer = angemeldete Person), Funktionspostfach (leer = wie Deckblatt), Regeln mit Aktion, Source, Source-Port (Vorgabe `> 1024`), Destination, Port, Protokoll (TCP/UDP/ICMP/IPSec oder anderes), Anwendung, Laufzeit (*1 Jahr* oder Datum, höchstens 1 Jahr) und Bemerkung. **Aus Excel einfügen** übernimmt kopierte Zeilen (Tabulator oder Semikolon). Mehr als 26 Regeln: die Zeilen werden so eingefügt, wie es die Vorlage verlangt. |
| **Deny-Regeln** | Hosts/Netze, die ihren Sicherheitskontext nicht verlassen dürfen; Ziel Kontext, Host/Netz, `WANBw` oder `any`. |
| **Freigabe IT-Sicherheit** | Ja / nein / keine Angaben, bei *Ja* Datum, Telefon, Name und Dienststelle des ISB. |

Die Werkbank prüft Pflichtfelder (*) und Adressen: IPv4 **immer mit Maske** (z. B. `10.1.17.4/32`), die Netzadresse muss zur Maske passen. Fehlt etwas, kommt vor dem Download ein Hinweis; *Trotzdem herunterladen* geht, z. B. wenn der ISB die Freigabe selbst einträgt.

![Firewall-Antrag: Deckblatt](../screenshots/111-firewall-antrag.png)

![Firewall-Antrag: Freischaltungen](../screenshots/112-firewall-antrag-regeln.png)

## Whiteboard

Eine digitale Tafel, an der mehrere Personen **gleichzeitig** arbeiten – für Netzpläne, Abläufe, Störungsanalysen oder Besprechungen.

![Whiteboard – Übersicht der Tafeln](../screenshots/66-whiteboard-uebersicht.png)

1. *Werkzeuge → Whiteboard* öffnen, **Neues Whiteboard** wählen und einen Namen vergeben. Alle an der Dienststelle mit Zugriff auf das Whiteboard sehen die Tafel in der Liste. Die Haupt-Dienststelle sieht auch die Tafeln der anderen, zeichnet dort aber nur, wer eingetragen ist.
2. Werkzeug in der Leiste wählen: **Auswählen/Verschieben**, **Hand** (Ansicht verschieben), **Stift**, **Linie**, **Pfeil**, **Rechteck**, **Ellipse**, **Text**, **Notizzettel** und **Radierer**. Farbe und Strichstärke darunter.
3. Text und Notizzettel: an die gewünschte Stelle klicken und schreiben; Klick daneben beendet die Eingabe. Doppelklick auf einen vorhandenen Text ändert ihn.
4. Mit dem Mausrad zoomen, mit der Hand-Taste oder gedrückter Leertaste die Ansicht verschieben. **Rückgängig/Wiederholen** wirkt auf die eigenen Schritte.
5. **Icons einfügen**: Werkzeug *Icon einfügen* (Taste I) öffnet die Auswahl mit denselben Symbolen wie in der Werkbank, sortiert nach *Server & Netz*, *Geräte*, *Systeme*, *Sicherheit*, *Personen*, *Markierungen* und *Dateien* und mit Suche. Icon wählen, auf die Tafel tippen. Farbe und Strichstärke gelten wie beim Zeichnen; bei ausgewähltem Icon ändern **S/M/L** die Größe. Ideal für Netzpläne.
6. **Export** als SVG oder PNG, z. B. für die Doku oder ein Ticket.
7. **Dunkle Tafel** (Mond-Symbol): dunkler Hintergrund, helle Zeichnung. Farben werden nur in der Anzeige umgerechnet; die anderen sehen die Tafel weiter in ihrer eigenen Einstellung. Der Export nutzt die gewählte Ansicht. Standard ist das Farbschema der Werkbank.

![Whiteboard mit Netzplan](../screenshots/67-whiteboard.png)

Änderungen der anderen erscheinen nach etwa einer Sekunde, ihre Mauszeiger mit Namen ebenfalls. Oben rechts steht, wer gerade auf der Tafel ist. Der Name der Tafel lässt sich oben direkt ändern.

![Notizzettel schreiben](../screenshots/68-whiteboard-zeichnen.png)

![Icons einfügen](../screenshots/94-whiteboard-icons.png)

::: warning
Keine Kennwörter oder personenbezogenen Daten auf die Tafel schreiben – Inhalte sind nicht verschlüsselt wie der Vault und für alle an der Dienststelle mit Whiteboard-Zugriff sichtbar, dazu für die Haupt-Dienststelle. Löschen darf eine Tafel nur, wer sie angelegt hat, oder eine Admin-Person; Anlegen, Umbenennen und Löschen stehen im Protokoll, einzelne Striche nicht.
:::

![Whiteboard dunkel](../screenshots/76-whiteboard-dunkel.png)

**Tablet:** Mit einem Finger zeichnen, mit **zwei Fingern** verschieben und zoomen. **Doppeltipp** auf einen Text oder Notizzettel bearbeitet ihn (Auswahlwerkzeug). Knöpfe sind groß genug für die Fingerbedienung.

![Whiteboard am Tablet](../screenshots/77-tablet-whiteboard.png)

![Whiteboard am Handy](../screenshots/72-mobil-whiteboard.png){width=40%}

## Berechtigungen je Rolle

Admins legen unter *Werkzeuge → Berechtigungen* fest, welche Werkzeuge der **User-Help-Desk**, die **Abteilungsleiter** und **Externe** nutzen dürfen. Ohne Haken sieht die Rolle das Werkzeug nicht (Admins haben immer alle). Die Änderung gilt nach spätestens 15 Sekunden und steht im Protokoll. Werkzeuge mit eigener Seite (**Dokumentation**, **Onboarding intern**, **Offboarding**, **Besprechungen**, **Anwesenheit & Vertretung**) stehen darunter mit *Aus*, *Lesen* oder *Bearbeiten*; das ist dieselbe Freigabe wie unter *Einstellungen → Rollen*.

![Werkzeug-Berechtigungen](../screenshots/203-werkzeuge-berechtigungen.png)

![Werkzeug-Berechtigungen](../screenshots/69-werkzeug-berechtigungen.png)

Die festen Felder des CSV-Erstellers ändern nur Admins; andere Rollen sehen sie maskiert und erzeugen nur Dateien.

## Ansicht für Abteilungsleiter

Mitglieder der Gruppe `/Werkbank-Abteilungsleiter` sehen eine eigene Startseite mit ihren freigegebenen Werkzeugen, Benachrichtigungen und eigenen Links, außerdem den Werkzeugkasten und die Seiten, die unter *Einstellungen → Rollen* freigegeben sind. Vault, Protokoll und Einstellungen sind für sie immer gesperrt – auch direkt über die Schnittstelle.

Ist eine Seite nur **lesend** freigegeben, fehlen dort alle Knöpfe zum Anlegen, Ändern und Löschen, und oben steht *Nur lesend freigegeben*.

![Abteilungsleiter: Uptime nur lesend](../screenshots/75-abteilungsleiter-uptime-lesen.png)

![Startseite für Abteilungsleiter](../screenshots/70-abteilungsleiter-start.png)

![Werkzeuge für Abteilungsleiter](../screenshots/71-abteilungsleiter-werkzeuge.png)

# Onboarding intern

Unter **Werkzeuge → Onboarding intern** (Admins, andere Rollen nach Freigabe unter *Einstellungen → Rollen*) laufen die Einarbeitungen neuer Kolleginnen und Kollegen als **Ablauf zum Abhaken**: für **Admins**, den **User-Help-Desk** und die **Abteilungsleitung** je eine eigene Vorlage. Die Schritte sind in vier Phasen gegliedert: *Vor dem ersten Tag*, *Erster Tag*, *Erste Woche*, *Erster Monat*. Jeder Schritt sagt, **wer** zuständig ist (*IT*, *Neue Person*, *Pate/Patin*, *Führungskraft*) und führt bei Bedarf mit **Öffnen** direkt auf die passende Seite der Werkbank (z. B. Transponder ausgeben).

![Onboarding-Übersicht](../screenshots/105-onboarding.png)

**Onboarding starten**: Rolle wählen, Name, erster Arbeitstag, optional Anmeldename und Pate/Patin. Die Schritte kommen aus der Vorlage der Rolle. Direkt nach **Nutzer anlegen** (*Einstellungen → Nutzer*) bietet der Dialog **Onboarding starten** mit vorausgefüllten Angaben an.

Die Übersicht zeigt je Person den Fortschritt als Ring, den Stand je Phase und den nächsten offenen Schritt. In der Detailansicht werden Schritte abgehakt (mit Name und Zeit), eigene Schritte ergänzt oder entfernt. Sind alle Schritte erledigt, **Abschließen**; abgeschlossene Onboardings stehen unter *Abgeschlossen*.

![Onboarding einer Person](../screenshots/106-onboarding-detail.png)

**Für die neue Person:** Ist der Anmeldename eingetragen, sieht die Person ihr Onboarding oben auf ihrer **Startseite** und hakt die Schritte ab, für die sie selbst zuständig ist (*Neue Person*, z. B. Authenticator einrichten, Handbuch lesen). Alle anderen Schritte hakt die IT ab.

![Onboarding auf der Startseite der neuen Person](../screenshots/107-onboarding-startseite.png)

**Vorlagen:** Unter *Onboarding intern → Vorlagen* passen Admins die Schritte je Rolle an (hinzufügen, ändern, verschieben, löschen); **Standard** stellt die mitgelieferte Vorlage wieder her. Änderungen wirken nur auf **neue** Onboardings. Links in Schritten dürfen nur auf Seiten der Werkbank zeigen.

![Onboarding-Vorlagen](../screenshots/108-onboarding-vorlagen.png)

**Je Dienststelle:** Jedes Onboarding gehört zu einer Dienststelle, und jede hat ihre eigenen Vorlagen. Ohne Anpassung gilt die mitgelieferte. Konten legt weiterhin die Haupt-Dienststelle an.

# Offboarding

Unter **Werkzeuge → Offboarding** (Admins, andere Rollen nach Freigabe unter *Einstellungen → Rollen*, Standard *Aus*) wird der **Austritt** einer Person abgearbeitet: das Gegenstück zum Onboarding. Ein Offboarding hat zwei Teile:

* **Was die Person noch hat:** Die Werkbank sucht bei jedem Aufruf **live** alles zusammen, was noch an der Person hängt: ausgegebene **Geräte** und **Transponder** (auch als verloren gemeldete), **offene Aufgaben** und **wiederkehrende Aufgaben**, **Doku**, für die sie verantwortlich ist, eigene **Vault-Einträge** (persönliche SSH-Schlüssel, RDP-Zugänge), **Vertretungen**, **Rufbereitschaft** und **wiederkehrende Einträge** der *Anwesenheit* nach dem letzten Tag, Patenschaften in laufenden **Onboardings** und den Status des **Keycloak-Kontos**. Jeder Bereich zeigt eine Zahl; grün heißt erledigt.
* **Checkliste** in drei Phasen: *Vor dem letzten Tag*, *Letzter Tag*, *Danach*. Jeder Schritt sagt, wer zuständig ist (*IT*, *User-Help-Desk*, *Führungskraft*), und führt mit **Öffnen** auf die passende Seite.

![Offboarding-Übersicht: laufende Austritte mit offenen Punkten](../screenshots/218-offboarding.png)

**Offboarding starten:** Person suchen (Werkbank-Personen und Keycloak-Konten, auch ohne Werkbank-Zugang), letzten Arbeitstag und optional die **Nachfolge** eintragen. Mit Konto findet die Werkbank Aufgaben, Doku, Vault-Einträge und den Konto-Status; ohne Konto (z. B. Externe) nur Lager und Doku über den Namen. Für ein Konto läuft immer nur ein Offboarding.

![Offboarding starten mit Person und Nachfolge](../screenshots/224-offboarding-starten.png)

Die Übersicht zeigt je Person den letzten Tag, den Fortschritt der Checkliste und die Punkte, die noch bei der Person sind. Ist der letzte Tag erreicht, wird der Rand der Karte rot.

![Offboarding einer Person: was sie noch hat und Checkliste](../screenshots/219-offboarding-detail.png)

**In der Detailansicht:**

* **Im Lager zurücknehmen** öffnet *Lager → Personen* mit der Person; dort geht die **Sammelrücknahme** mit einer Unterschrift.
* **An … übertragen** (bei Aufgaben und Doku) gibt alle offenen und wiederkehrenden Aufgaben bzw. die Doku-Verantwortung an die Nachfolge. Übertragen werden nur Aufgaben der Dienststellen, an denen beide eingetragen sind; der Rest bleibt in der Liste. Die Nachfolge bekommt einen Hinweis in der **Glocke**, der Verlauf jeder Aufgabe zeigt die Übergabe. Dafür braucht es zusätzlich *Aufgaben: Bearbeiten* bzw. *Dokumentation: Bearbeiten*.
* **Konto sperren** (nur Admins) sperrt das Keycloak-Konto und beendet alle Sitzungen, für Werkbank und Service-Portal. Entsperren geht unter *Einstellungen → Nutzer*.
* Vault-Einträge löschen Admins im **Vault**; andere Rollen sehen nur die Anzahl, keine Namen.

![Aufgaben an die Nachfolge übertragen](../screenshots/221-offboarding-uebertragen.png)

![Konto direkt aus dem Offboarding sperren](../screenshots/222-offboarding-konto-sperren.png)

**Abschließen:** Ist nichts mehr offen, schließt **Abschließen** das Offboarding sofort. Ist noch etwas offen (z. B. ein Laptop kommt per Post), geht es nur mit **Begründung**; der offene Stand wird mit dem Abschluss festgehalten und steht im Protokoll. **Abbrechen** ist für Austritte, die doch nicht stattfinden. Beides lässt sich **wieder öffnen**.

![Abschließen mit offenen Punkten nur mit Begründung](../screenshots/223-offboarding-abschliessen.png)

**Glocke:** 3 Tage vor dem letzten Tag einmal, ab dem letzten Tag wöchentlich, solange Schritte offen sind; an die Admins der Dienststelle und der Haupt-Dienststelle und an die Person, die das Offboarding angelegt hat.

**Vorlage:** Unter *Offboarding → Vorlage* passen Admins und Rollen mit *Offboarding: Bearbeiten* die Schritte an; **Standard** stellt die mitgelieferte Vorlage wieder her. Änderungen wirken nur auf neue Offboardings.

![Offboarding-Vorlage](../screenshots/225-offboarding-vorlage.png)

**Aufbewahrung:** Abgeschlossene und abgebrochene Offboardings löscht die Werkbank **400 Tage** nach dem Abschluss selbst. Löschen von Hand bleibt Admins vorbehalten.

**Je Dienststelle:** Ein Offboarding gehört zu einer Dienststelle und zeigt nur, was die Person **dort** noch hat; ein Offboarding der Haupt-Dienststelle zeigt alles. Arbeitet jemand an mehreren Dienststellen, startet die Haupt-Dienststelle das Offboarding. Person und Nachfolge wählt man aus den Personen der Dienststelle, nur die Haupt-Dienststelle durchsucht alle Konten. **Konto sperren** erscheint nur für Admins der Haupt-Dienststelle; andere bitten sie darum. Die Vorlage gibt es je Dienststelle.

# Besprechungen

Unter **Werkzeuge → Besprechungen** wird jede Runde mitgeschrieben: **Anwesenheitsliste**, Tagesordnung, **Beschlüsse**, **Aufgaben** und **Informationen**, dazu freie Notizen. Aufgaben gehen per Knopf **direkt ins Kanban** (Seite *Aufgaben*). Gedacht für die Abteilungsleitung und wiederkehrende Runden wie den Jour fixe; Die Kachel erscheint unter *Werkzeuge*, sobald die Rolle die Seite hat; Admins geben sie unter *Werkzeuge → Berechtigungen* oder *Einstellungen → Rollen* frei (*Besprechungen*: Lesen oder Bearbeiten).

![Werkzeuge der Abteilungsleitung: Besprechungen und Anwesenheit als Kacheln](../screenshots/199-werkzeuge-abteilungsleitung.png)

![Besprechungen: Übersicht nach Monaten, mit Reihe, Anwesenheit und offenen Aufgaben](../screenshots/190-besprechungen.png)

**Neue Besprechung:** Titel, Datum, Uhrzeit, Ort und optional eine **Reihe** (z. B. *Abteilungsrunde IT*). Gibt es in der Reihe schon eine Besprechung, bietet der Dialog den **Folgetermin** an: Er übernimmt Teilnehmende (Teilnahme wieder *offen*), Leitung, Protokollführung, Tagesordnung und **alle noch offenen Aufgaben** der letzten Runde. Übernommene Kanban-Aufgaben zeigen auch im Folgetermin ihren aktuellen Stand. Den Folgetermin gibt es auch als Knopf in jeder Besprechung.

![Folgetermin anlegen](../screenshots/195-besprechung-folgetermin.png)

**Anwesenheitsliste** (rechts): Personen hinzufügen (Vorschläge aus den Werkbank-Konten, freie Namen für Gäste), Funktion oder Bereich eintragen und je Person **anwesend**, **entschuldigt** oder **fehlt** setzen; ein zweiter Klick setzt zurück auf *offen*. **Alle offenen anwesend** spart Klicks. Die Übersicht zeigt die Teilnahme als Balken.

![Besprechung mit Anwesenheitsliste](../screenshots/191-besprechung-anwesenheitsliste.png)

**Ergebnisse:** mit **+ Beschluss**, **+ Aufgabe** und **+ Information** Punkte anlegen, Reihenfolge mit den Pfeilen ändern. Beschlüsse und Aufgaben haben eine **verantwortliche Person**, Aufgaben zusätzlich eine **Fälligkeit**. **Speichern** (oder Strg+S) sichert alles; ungespeicherte Änderungen zeigt ein Hinweis unten rechts.

**Ins Kanban:** Wer Aufgaben bearbeiten darf (Admins oder *Aufgaben: Bearbeiten*), übernimmt eine Aufgabe mit **Ins Kanban** oder alle auf einmal mit **… ins Kanban** oben. Im Dialog: Zuständig (*wie im Protokoll*, *niemand* oder eine Person), Priorität und optional ein Projekt. Die Aufgabe landet in der ersten Spalte *Offen*, mit Schlagwort *Besprechung*, Fälligkeit und einem Hinweis auf die Besprechung in der Beschreibung. Danach zeigt der Punkt Nummer, Spalte und Zuständige der Karte und führt per Klick dorthin.

![Aufgaben ins Kanban übernehmen](../screenshots/192-besprechung-ins-kanban.png)

![Übernommene Aufgaben mit Stand aus dem Kanban](../screenshots/193-besprechung-aufgaben-im-kanban.png)

**Abschließen:** macht die Besprechung unveränderlich (Name und Zeit stehen am Protokoll). Aufgaben lassen sich danach weiter ins Kanban übernehmen. **Wieder öffnen** und **Löschen** dürfen Admins und wer die Besprechung angelegt hat; beim Löschen bleiben Kanban-Aufgaben erhalten.

**Drucken / PDF:** druckt nur das Protokoll (Kopfdaten, Teilnehmende mit Teilnahme, Tagesordnung, Notizen, Beschlüsse, Aufgaben mit Kanban-Stand, Informationen). Im Druckdialog *Als PDF speichern* wählen.

![Druckansicht des Protokolls](../screenshots/194-besprechung-protokoll-druck.png)

Die Suche oben findet Titel, Notizen, Punkte und Teilnehmende; die Chips filtern nach Reihe, rechts nach *Entwurf* und *Abgeschlossen*.

**Je Dienststelle:** Jede Besprechung gehört zu einer Dienststelle, ein Folgetermin bleibt bei der seines Vorgängers. Vorgeschlagen werden nur Personen dieser Dienststelle, und übernommene Aufgaben landen auf ihrem Board. Die Haupt-Dienststelle liest alle Besprechungen und ändert nur dort, wo man eingetragen ist. Wurde eine Aufgabe später an eine andere Dienststelle übergeben, steht am Punkt nur *an andere Dienststelle übergeben*.

# Anwesenheit & Vertretung

Unter **Werkzeuge → Anwesenheit & Vertretung** steht, **wer da ist, wer wen vertritt und wer Rufbereitschaft hat**. Freigabe unter *Einstellungen → Rollen* (*Anwesenheit & Vertretung*: Lesen oder Bearbeiten).

![Anwesenheit & Vertretung: heute, nächste 14 Tage und Monatsübersicht](../screenshots/196-anwesenheit.png)

Oben vier Karten: **Rufbereitschaft jetzt** (Person, Erreichbarkeit, bis wann, wer danach), **Heute anwesend** mit allen Personen der gewählten Dienststelle, die für heute keine Abwesenheit eingetragen haben (mobil Arbeitende getrennt unter *Mobil erreichbar*, Personen mit eigener Kategorie, die als anwesend zählt, mit deren Bezeichnung; die Zahl zählt alle), **Heute nicht da** mit Vertretung, und **Nächste 14 Tage** mit geplanten Abwesenheiten. Darunter die **Monatsübersicht**: eine Zeile je Person, oben die Zeile *Rufbereitschaft*, Wochenenden grau, heute markiert. Mit den Pfeilen den Monat wechseln, **Liste** zeigt dieselben Einträge als Tabelle mit Arbeitstagen. Die Chips der Legende filtern nach Art; jede eigene Kategorie des Monats hat dort einen eigenen Chip.

**Eintrag anlegen:** **+ Eintrag** oder in der Monatsübersicht auf einen freien Tag einer Person klicken (Person und Datum sind dann vorausgefüllt). Einen bestehenden Balken anklicken zum Ändern oder Löschen. Ein Klick auf eine Person unter *Heute anwesend* öffnet einen neuen Eintrag für heute.

**Wiederkehrend eintragen:** Unter *Wiederholung* **Wöchentlich** wählen, z. B. für *jeden Freitag Mobiles Arbeiten*. Dann einen oder mehrere **Wochentage** antippen, den **Abstand** angeben (alle 1 bis 12 Wochen, gezählt ab dem ersten Termin) und auf Wunsch ein **Ende**; ohne Ende läuft die Reihe weiter. Darunter stehen die nächsten Termine zur Kontrolle. Das geht bei jeder Art, auch bei *Freitext* und *Rufbereitschaft*. In der Monatsübersicht tragen solche Termine ein Kreispfeil-Zeichen, in der Liste steht der Rhythmus dabei.

![Jeden Freitag Mobiles Arbeiten eintragen](../screenshots/243-anwesenheit-wiederkehrend.png)

Einen Termin der Reihe anklicken und oben festlegen, was geändert wird:

| Auswahl | Ändern | Löschen |
|---|---|---|
| **Nur dieser Tag** | der Termin wird ein einmaliger Eintrag, die Reihe läuft sonst weiter | *Ausfallen lassen*: nur dieser Termin entfällt |
| **Ab diesem Termin** | frühere Termine bleiben, ab hier gilt die neue Regel | die Reihe endet am Tag davor |
| **Ganze Reihe** | alle Termine, auch vergangene | alle Termine, auch vergangene |

Ausgefallene oder einzeln geänderte Tage stehen im selben Fenster unter *Ab diesem Termin* und *Ganze Reihe* und lassen sich dort mit einem Klick wieder aufnehmen. **Einmalige Einträge gehen vor:** Liegt Urlaub auf einem Homeoffice-Freitag, zählt die Person als abwesend; nach dem Löschen des Urlaubs ist der Termin wieder da. Zwei Reihen derselben Person dürfen nicht auf denselben Tag fallen (Rufbereitschaft ausgenommen).

**Eigene Kategorie:** Passt keine Art, **Freitext** wählen und die Bezeichnung selbst eingeben, z. B. *Schulung* (bis 40 Zeichen; schon verwendete werden vorgeschlagen). Unter *Person zählt als* festlegen, ob die Person damit **abwesend** (dann mit Vertretung) oder **anwesend** ist. Die Bezeichnung steht überall als Art des Eintrags, auch auf der Startseite.

**Bemerkung:** Jede Art hat ein freiwilliges, mehrzeiliges Textfeld (bis 300 Zeichen), z. B. für Übergaben oder Zeiten. Der Text steht in den Karten oben, in der Liste und im Balken der Monatsübersicht; bei eintägigen Einträgen zeigt dort ein Punkt, dass es einen Text gibt (vollständig beim Überfahren). Alle mit Zugriff auf die Seite können ihn lesen, auf der Startseite erscheint er nicht.

![Eintrag mit Vertretung](../screenshots/197-anwesenheit-eintrag.png)

| Art | Bedeutung | Zusatzfeld |
|---|---|---|
| Persönlich abwesend | nicht da, **ohne Grund** (Urlaub, Krankheit, Gleitzeit …) | Vertretung |
| Dienstlich abwesend | dienstlich unterwegs (Dienstreise, Fortbildung, Außentermin) | Vertretung |
| Mobiles Arbeiten | erreichbar, aber nicht vor Ort | – |
| Rufbereitschaft | zuständig außerhalb der Arbeitszeit | Erreichbar über (z. B. Bereitschaftshandy) |
| Freitext | eigene Kategorie mit selbst eingegebener Bezeichnung (z. B. Schulung, Messe, Inventur) | Bezeichnung, zählt als abwesend oder anwesend; bei abwesend Vertretung |

* Abwesenheiten derselben Person dürfen sich nicht überschneiden (die Werkbank nennt den vorhandenen Eintrag). Rufbereitschaften dürfen parallel laufen (z. B. Linux und Windows).
* Ist die **Vertretung in der Zeit selbst abwesend**, wird trotzdem gespeichert, aber ein Hinweis erscheint.
* **Keine Gründe:** *Persönlich abwesend* nennt bewusst keinen Grund (auch nicht Urlaub oder Krankheit). Gesundheitsangaben gehören nicht in die Werkbank, auch nicht in die Bemerkung oder die Bezeichnung einer eigenen Kategorie.
* **Heute anwesend** richtet sich nur nach den Einträgen: Feiertage kennt die Werkbank nicht, am Wochenende steht ein Hinweis dabei.
* Einträge werden **400 Tage nach ihrem Ende** automatisch gelöscht. Bei laufenden Reihen verschwinden Termine, die länger als 400 Tage zurückliegen.

**Je Dienststelle:** Die Seite zeigt immer genau eine Dienststelle; wer mehrere sieht, wählt sie oben. Zur Auswahl stehen die Konten dieser Dienststelle, andere Namen lassen sich frei eintragen. Wer an zwei Dienststellen arbeitet, braucht an beiden einen Eintrag. Die Startseite zeigt nur die eigenen Dienststellen.

![Anwesenheit im Darkmode](../screenshots/198-anwesenheit-dunkel.png)

# Einstellungen

Nur für Admins. Reiter: **Nutzer**, **Rollen**, **Dienststellen**, **Protokoll**, **Härtung**, **Statusseite** und **Zertifikat**.

## Nutzer

Die Konten kommen aus dem Keycloak des Service-Portals. Die Werkbank vergibt hier den **Werkbank-Zugang** und hilft bei Kennwort und zweitem Faktor, ähnlich wie die Benutzerverwaltung im Portal.

![Nutzerverwaltung](../screenshots/44-nutzerverwaltung.png)

| Aktion | Wirkung |
|---|---|
| **Zugang** (Admin / User-Help-Desk / Abteilungsleiter / Extern / Kein Zugang) | setzt die Gruppe `/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter` bzw. `/Werkbank-Extern`. Laufende Sitzungen werden beendet, damit die Änderung sofort gilt. Ohne Authenticator-App muss die Person sie bei der nächsten Anmeldung einrichten. |
| **Dienststellen** (**Ändern** unter dem Zugang, bei allen Konten mit Werkbank-Zugang; nur für die Haupt-Dienststelle) | legt fest, zu welchen Dienststellen die Person gehört und welche anderen sie sieht, siehe Kapitel *Dienststellen*. Über der Liste lässt sich nach Dienststelle filtern, auch *Ohne Dienststelle*. |
| **vCenter, ISP, Proxy …** (Häkchen, eine Spalte je Oberfläche; nur wenn der vCenter-Bastion angebunden ist) | erlaubt der Person diese eine Oberfläche, siehe *Oberflächen am vCenter-Bastion*. |
| **Kennwort zurücksetzen** (Schlüssel) | erzeugt ein temporäres Kennwort, das **nur einmal** angezeigt wird. Bei der nächsten Anmeldung muss ein eigenes vergeben werden. |
| **Zweiten Faktor zurücksetzen** (Handy) | entfernt die Authenticator-App, z. B. bei Handyverlust. Die Einrichtung wird bei der nächsten Anmeldung verlangt. |
| **Sitzungen beenden** | meldet die Person überall ab. |
| **Sperren / Entsperren** | Das Konto kann sich danach nirgends mehr anmelden, auch nicht im Portal. |
| **Konto löschen** (Papierkorb) | löscht das Konto endgültig, siehe unten. |

Über das Suchfeld lassen sich auch Konten **ohne** Werkbank-Zugang finden, um ihnen einen Zugang zu geben.

### Oberflächen am vCenter-Bastion

Das vCenter und weitere Weboberflächen des Management-Netzes (z. B. IBM Storage Protect, Proxy) sind nur über den **vCenter-Bastion** erreichbar. Wer hineindarf, legen Admins hier je Person fest, für ganze Rollen unter *Einstellungen → Rollen* (Abschnitt *Infrastruktur je Rolle*):

1. *Einstellungen → Nutzer*, in der Zeile der Person die Spalte der Oberfläche anhaken und bestätigen. Die Person braucht einen Werkbank-Zugang; am eigenen Konto geht es nicht, das übernimmt eine andere Admin-Person.
2. Die Person sieht die Oberfläche spätestens nach einer Minute (Seite neu laden) unter **Infrastruktur** im Menü. Ein Klick auf die Kachel öffnet sie in einem **neuen Tab**.
3. Am Bastion meldet sie sich mit Kennwort und zweitem Faktor an, danach im vCenter selbst wie gewohnt.

Steht unter einem Häkchen *über Rolle*, kommt die Oberfläche über die Rolle der Person und lässt sich nur dort abschalten.

Häkchen entfernen entzieht genau diese Oberfläche und beendet die Sitzungen. *Kein Zugang* zur Werkbank entzieht alle Oberflächen. Fehlt der Menüpunkt *Infrastruktur* oder die Kachel oder erscheint „Kein Zugang zu dieser Oberfläche“, fehlt das Häkchen.

### Nutzer anlegen

**Nutzer anlegen** öffnet einen Dialog für Vorname, Nachname, Anmeldename (wird aus dem Namen vorgeschlagen, z. B. `jana.koehler`), optional E-Mail und den **Werkbank-Zugang**. Standard ist *Kein Zugang*: Das Konto kann sich dann im Service-Portal anmelden, sieht in der Werkbank aber nichts. Mit Zugang wählt man gleich die Dienststelle. Mit *Admin* oder *User-Help-Desk* muss die Person bei der ersten Anmeldung zusätzlich die Authenticator-App einrichten.

![Nutzer anlegen](../screenshots/63-nutzer-anlegen.png)

Danach erscheint **einmalig** das temporäre Kennwort; bei der ersten Anmeldung verlangt Keycloak ein eigenes. Die Werkbank prüft direkt nach dem Anlegen, ob das Konto **mehr** Rechte hat als vergeben (z. B. weil im Realm eine Werkbank-Rolle als Standardrolle hinterlegt ist), und warnt dann rot.

![Konto angelegt](../screenshots/64-nutzer-angelegt.png)

### Konto löschen

Der Papierkorb in der Zeile löscht ein Konto **endgültig** in Keycloak. Weil sich Werkbank und Service-Portal ein Keycloak teilen, kann sich die Person danach **auch im Portal nicht mehr anmelden**. Zur Bestätigung den Anmeldenamen eintippen.

![Konto löschen](../screenshots/102-konto-loeschen.png)

* Löschen geht nur für Konten **mit Werkbank-Zugang** und für Konten, die **in der Werkbank angelegt** wurden. Reine Portal-Konten verwaltet das Service-Portal.
* Das **eigene Konto** und der **letzte Admin** lassen sich nicht löschen.
* Entfernt werden außerdem die Werkbank-Daten der Person: persönliche Links, Gelesen-Vermerke, Vault-TOTP und der Eintrag in der Auswahl „Zuständig“. Ihre **offenen Aufgaben** werden frei (ohne Zuständige), der Verlauf der Aufgabe vermerkt das.
* **Bleiben** als Nachweis: Protokoll, Aufgabenverlauf und Kommentare, Lagerjournal, Transponder-Verlauf.

Nur vorübergehend abwesend (Elternzeit, Krankheit)? Dann **sperren** statt löschen.

### Selbst registrierte Konten

Die Selbstregistrierung gehört dem Service-Portal und bleibt dort an. Solche Konten haben in der Werkbank **keine Rechte**, bis eine Admin-Person ihnen hier *User-Help-Desk* oder *Admin* gibt. Der grüne Hinweis oben in der Nutzerliste bestätigt das laufend: Er prüft, dass weder Standardrollen noch Standardgruppen des Realms Werkbank-Zugang geben. Ist er rot, `WERKBANK_USER_ADMIN=1 node scripts/keycloak-client.mjs` erneut ausführen; das Skript nimmt Werkbank-Rollen und -Gruppen aus den Standards heraus.

![Temporäres Kennwort](../screenshots/45-nutzer-kennwort.png)

::: note
Schutzregeln: Das **eigene Konto** lässt sich hier nicht ändern, der **letzte Admin** kann weder entfernt noch gesperrt werden. Kennwort, 2FA und Sperre gehen nur bei Konten mit Werkbank-Zugang; alle anderen Konten verwaltet das Service-Portal. Jede Aktion steht im Protokoll, das temporäre Kennwort nicht. Es bitte persönlich oder telefonisch weitergeben, nicht per E-Mail.
:::

## Rollen

Hier legen Admins fest, welche Seiten der **User-Help-Desk**, die **Abteilungsleiter** und **Externe** sehen: je Seite *Aus*, *Lesen* oder *Bearbeiten*. Darunter stehen die Werkzeug-Freigaben (wie unter *Werkzeuge → Berechtigungen*). **Speichern** übernimmt beides; die Änderung gilt nach spätestens 15 Sekunden und steht im Protokoll.

![Rollenverwaltung](../screenshots/74-rollen.png)

Vault, Protokoll, Einstellungen, **Sicherheit**, **SSH** und **Remote Desktop** sind grau markiert und bleiben **nur Admin** – der Grund steht daneben (SSH und RDP brauchen eigene Schlüssel bzw. Zugangsdaten im Vault). Auch auf freigegebenen Seiten sehen andere Rollen keine Vault-Einträge; Aufgaben löschen und die öffentlichen Felder der Statusseite ändern können nur Admins.

Freigeben lassen sich außerdem **Zertifikats-Ablauf** (nur *Lesen*) und **Onboarding intern**. Standard ist *Aus*. *Onboarding intern* trägt einen orangefarbenen Hinweis, weil dort Namen und Notizen neuer Kolleginnen und Kollegen stehen.

![Neue freigebbare Seiten](../screenshots/138-rollen-sicherheit-onboarding.png)

* **Sicherheit** (Härtung, Patch-Stand-Übersicht, Anmeldungen, Zugriffsprüfung, Sitzungen) sehen nur Admins. Wer *Server & IPs* hat, sieht den Patch-Stand eines Servers im **Steckbrief**.
* **Zertifikats-Ablauf** erscheint als eigener Menüpunkt *Zertifikate*; Verweise in den Vault fehlen dort.
* **Onboarding intern: Bearbeiten** erlaubt starten, abhaken und Vorlagen pflegen, Löschen bleibt Admins.

### Infrastruktur je Rolle

Im Abschnitt **Infrastruktur** lassen sich vCenter, ISP, ISP Plus, Proxy und weitere Oberflächen am vCenter-Bastion für User-Help-Desk, Abteilungsleiter und Externe freigeben.

![Infrastruktur je Rolle freigeben](../screenshots/235-rollen-infrastruktur.png)

* Mit **Speichern** bekommen alle Personen der Rolle aus der **Haupt-Dienststelle** den Zugang, auch wer später dazukommt (spätestens nach fünf Minuten). Fehlt der zweite Faktor, wird er bei der nächsten Anmeldung verlangt.
* **Abschalten** entzieht den Zugang und beendet die Sitzungen. Wer die Oberfläche zusätzlich einzeln bekommen hat, behält sie.
* Personen anderer Dienststellen bekommen Oberflächen nur einzeln unter *Einstellungen → Nutzer*.
* Wechselt eine Person die Rolle, gelten die Oberflächen der neuen Rolle. Wird sie Admin, fallen die der alten Rolle weg.
* **Admins** bekommen Oberflächen nur einzeln durch eine andere Admin-Person (*Einstellungen → Nutzer*). So kann sich niemand selbst freischalten.
* Meldet die Seite, dass Keycloak noch nicht alles übernommen hat, versucht die Werkbank es alle fünf Minuten erneut. Danach unter *Nutzer* prüfen.
* „Noch nicht eingerichtet“ heißt: `BASTION_URL` fehlt (Installationsanleitung).

### Rolle Extern

Für **Dienstleister und Partner** (z. B. die Firma, die das Netzwerk betreut) gibt es die Rolle **Extern** (Gruppe `/Werkbank-Extern`). Externe sehen nur die Startseite, ihre eigenen Links, die Glocke und **genau die Seiten und Werkzeuge**, die unter *Einstellungen → Rollen* in der Spalte *Extern* freigegeben sind, z. B. *Server & IPs* nur lesen für den Netzwerkdienstleister. Die **Abteilungs-Links**, Vault, Protokoll und Einstellungen sehen sie nie.

![Startseite für Externe](../screenshots/104-extern-start.png)

Externe Zugänge möglichst befristen: nach Ende des Auftrags den Zugang entziehen oder das Konto löschen; bei der halbjährlichen Rezertifizierung die Gruppe `/Werkbank-Extern` besonders prüfen.

### Startseite je Rolle

Der Abschnitt **Startseite je Rolle** zeigt für Admin, User-Help-Desk, Abteilungsleitung und Extern, ob die Werkbank-Vorgabe gilt oder eine eigene, wer sie zuletzt geändert hat und wie viele Personen ihre Startseite selbst angepasst haben.

![Startseite je Rolle](../screenshots/213-rollen-startseite.png)

**Gestalten** öffnet die Startseite so, wie die Rolle sie sieht (mit den Daten des eigenen Kontos). Karten wie gewohnt verschieben, verbreitern oder ausblenden, dann **Vorgabe speichern**. Mit **Auch persönliche Anpassungen zurücksetzen** bekommen alle Personen der Rolle die neue Vorgabe, sonst nur die, die nichts selbst angepasst haben. **Werkbank-Standard** verwirft die eigene Vorgabe. Karten zu Seiten, die der Rolle nicht freigegeben sind, erscheinen trotzdem nicht. Änderungen stehen im Protokoll (`home.role_layout`).

![Vorgabe einer Rolle gestalten](../screenshots/214-startseite-rolle-gestalten.png)

## Härtung

Zeigt, wie gut der Server gehärtet ist: oben der Anteil erfüllter Prüfungen, Abweichungen, Hinweise und **nicht umgesetzte** Maßnahmen, darunter alle Prüfungen nach Bereichen (System, SSH, Netz, Konten, Protokollierung, Updates & Integrität, Container, Betrieb) und die Prüfungen der Anwendungskonfiguration (2FA-Pflicht, Vault-TOTP, OpenBao, Kopplung, Statusseite). Neu sind der Bereich *Dateien* (weltweit beschreibbare und herrenlose Dateien, SUID), Kernel-Bootparameter, Container-Laufzeit, TLS-Prüfung, offene Ports, Backup-Alter, die **Heap-Härtung** (GrapheneOS hardened_malloc je Dienst und in den Containern, oben als eigener Kasten mit allen Diensten) sowie Live-Prüfungen der Keycloak-Anmeldung (Brute-Force-Schutz, HTTPS, Kennwortlänge, Token- und Sitzungsdauer, Ereignisprotokoll) und des Protokoll-Checkpoints.

![Härtung](../screenshots/47-haertung.png)

Der Bericht entsteht **stündlich auf dem Server** (root-Timer, `verify.sh` aus der BSI-Härtung). Die Werkbank liest ihn nur. Der Filter *Abweichungen & Hinweise* blendet alles Erfüllte aus.

**Nicht umgesetzt** (lila) sind BSI-Maßnahmen, die bewusst nicht automatisch umgesetzt werden – z. B. GRUB-Passwort, eigene Partitionen, Festplattenverschlüsselung, Virenschutz, zentraler Log-Server oder Signaturprüfung der Container-Images. Jede Zeile nennt den Grund und die Kompensation. Sie zählen nicht als Abweichung. Ein Klick auf die lila Kachel oder den Filter *Nicht umgesetzt* zeigt nur diese Liste. Wird eine Maßnahme nachgerüstet, erkennt die Prüfung das und zeigt sie als erfüllt.

![Härtung – nicht umgesetzte Maßnahmen mit Begründung](../screenshots/73-haertung-nicht-umgesetzt.png)

 Bei neuen Abweichungen meldet sich die Glocke. Ist der Bericht älter als drei Stunden, steht *veraltet* daneben.

**Exportieren (Nachweis für Audits):** *PDF / Drucken* öffnet die Druckansicht des Browsers mit dem vollständigen Bericht, unabhängig vom gewählten Filter: Server, Zeitpunkt der Prüfung, Exportdatum und exportierende Person, Ergebnis, zuerst Abweichungen und Hinweise, dann alle bewusst nicht umgesetzten Maßnahmen mit Begründung, danach alle Prüfungen und eine Zeile für Prüfvermerk und Unterschrift. Als Drucker *Als PDF speichern* wählen. *CSV* liefert dieselben Zeilen für Excel (Semikolon, UTF-8), *JSON* die Rohdaten. Der Export entsteht im Browser aus dem angezeigten Bericht; vorher ggf. *Neu laden*.

## Statusseite

Hier wird die öffentliche Statusseite gestaltet. Links steht der Editor, rechts eine **Live-Vorschau**, die genau zeigt, was Nutzerinnen und Nutzer sehen (umschaltbar zwischen *Desktop* und *Handy*). Änderungen sind zunächst nur ein Entwurf: Öffentlich werden sie erst mit **Speichern**, **Verwerfen** stellt den gespeicherten Stand wieder her.

| Bereich | Was sich einstellen lässt |
|---|---|
| Texte | Überschrift (leer = Standard aus `PUBLIC_STATUS_TITLE`), Einleitung (bis 500 Zeichen), Kontakt in der Fußzeile (z. B. Funktionspostfach und Hotline) |
| Hinweis-Banner | Text oben auf der Seite (bis 300 Zeichen) mit Art *Information*, *Wartung*, *Warnung* oder *Störung*, z. B. für angekündigte Wartungen. Leer = kein Banner |
| Anzeige | 30-Tage-Balken und Verfügbarkeit in Prozent einzeln ein- oder ausblenden |
| Dienste | je Monitor öffentlich ja/nein, öffentlicher Name, öffentliche Gruppe und Reihenfolge (Pfeile) |

Die Vorschau rechnet mit den echten Statuswerten, zeigt aber nie mehr als die öffentliche Seite. Jede gespeicherte Änderung steht im Protokoll (`statuspage.update`). Ist die Statusseite auf dem Server ausgeschaltet (`PUBLIC_STATUS_ENABLED=0`), lässt sie sich trotzdem vorbereiten.

![Statusseite gestalten mit Live-Vorschau](../screenshots/48-statusseite-verwaltung.png)

![Vorschau in Handy-Breite (dunkel)](../screenshots/54-statusseite-vorschau-handy.png)

**Tipp:** In den Kontakt gehören Funktionsadressen (IT-Service, Hotline), keine Namen einzelner Beschäftigter – die Seite ist ohne Anmeldung lesbar.

## Zertifikat

Hier wird das **TLS-Zertifikat der Werkbank** ausgetauscht – ohne Anmeldung am Server, genau wie im Service-Portal. Links steht das Zertifikat, das der Proxy gerade ausliefert (Aussteller, Laufzeit, Schlüssel, Kette, Fingerabdruck), rechts der Upload.

![TLS-Zertifikat hochladen](../screenshots/62-zertifikat-hochladen.png)

1. **.p12/.pfx-Datei** mit Serverzertifikat, privatem Schlüssel und Zwischenzertifikaten wählen, Passwort der Datei eingeben, Begründung bzw. Change-Nummer eintragen.
2. **Prüfen:** Die Werkbank prüft, ob Schlüssel und Zertifikat zusammenpassen, ob der Hostname der Werkbank enthalten ist, die Laufzeit, die Schlüsselstärke (BSI TR-02102) und den Verwendungszweck. Fehler und Warnungen stehen darunter.
3. **Zertifikat aktivieren:** Nach der Bestätigung übernimmt der Proxy das Zertifikat innerhalb von etwa 15 Sekunden ohne Unterbrechung. Ist es fehlerhaft, bleibt das bisherige aktiv.

**Server-Zertifikat wiederherstellen** entfernt das hochgeladene Zertifikat; dann gilt wieder `proxy/certs/tls.crt` vom Server. Hochladen und Entfernen stehen im Protokoll (ohne Passwort und Schlüssel).

# Protokoll

Das Protokoll liegt unter **Einstellungen → Protokoll** (die alte Adresse `/protokoll` leitet dorthin um). Es zeigt jede Änderung und jeden Zugriff auf Geheimnisse: Zeit, Person, Aktion, Objekt und Ergebnis. Auch abgewiesene Zugriffe (fehlende Rolle, fehlender zweiter Faktor) stehen darin. Über den Filter lässt sich nach Bereich eingrenzen.

![Protokoll](../screenshots/21-protokoll.png)

Einträge können weder geändert noch gelöscht werden. Nach der Aufbewahrungsfrist (Standard 365 Tage) werden sie automatisch entfernt.

## Hashkette prüfen

Jeder Eintrag trägt den SHA-256-Hash seines Vorgängers; die Spalte **Hash** zeigt den Anfang, der Tooltip den ganzen Hash und den Vorgänger. **Kette prüfen** rechnet alle Einträge nach und meldet:

| Meldung | Bedeutung |
|---|---|
| geändert | Inhalt eines Eintrags passt nicht mehr zu seinem Hash |
| Lücke | ein Eintrag fehlt (gelöscht), ohne dass die Aufbewahrung ihn entfernt hat |
| eingeschoben | zwei Einträge verweisen auf denselben Vorgänger |
| Checkpoint | ein signierter Zwischenstand passt nicht mehr (z. B. Ende abgeschnitten oder Kette komplett neu berechnet) |

![Hashkette geprüft](../screenshots/65-protokoll-hashkette.png)

Ist die Kette intakt, setzt die Werkbank einen **signierten Checkpoint** (HMAC mit einem Schlüssel außerhalb der Datenbank). Dieselbe Prüfung läuft täglich automatisch; bei Abweichungen kommt eine rote Meldung in die Glocke aller Admins.

**Exportieren** lädt das Protokoll als JSON-Lines-Datei. Damit kann z. B. die Revision die Kette **ohne Zugang zur Werkbank** prüfen:

```bash
node scripts/verify-audit.mjs werkbank-protokoll-2026-12-14-10-32-00.jsonl --key secrets/werkbank_audit_key
```

Ohne `--key` prüft das Skript die Hashkette, mit Schlüssel zusätzlich die Signaturen der Checkpoints. Exit-Code 0 = intakt.

# Mobil

Die Werkbank funktioniert auch auf dem Smartphone. Die Navigation liegt dann unten.

![Startseite mobil](../screenshots/52-mobil-startseite.png){width=32%} ![Uptime mobil](../screenshots/22-mobil-uptime.png){width=32%} ![Statusseite mobil](../screenshots/53-mobil-statusseite.png){width=32%}

Die Navigation lässt sich am Handy seitlich wischen, wenn nicht alle Bereiche nebeneinander passen.

# Häufige Fragen

**Eine Kollegin hat ihr Handy verloren und kommt nicht mehr rein.**
*Einstellungen → Nutzer*, beim Konto **Zweiten Faktor zurücksetzen**. Bei der nächsten Anmeldung richtet sie die App neu ein. Das geht nur durch eine andere Admin-Person, nicht am eigenen Konto.

**Die Härtung zeigt „Noch kein Bericht vom Server“.**
Der Timer ist noch nicht eingerichtet (Installationsanleitung, Schritt 2) oder `SECURITY_REPORT_DIR` fehlt in der `.env`.

**Warum ist ein Monitor rot, obwohl der Dienst läuft?**
Meist fehlt eine Firewall-Freigabe vom Werkbank-Server zum Ziel, oder das Zertifikat ist nicht vertrauenswürdig. Die Meldung in den Details nennt den Grund.

**Der Vault fragt nach einem Code, obwohl ich angemeldet bin.**
Das ist gewollt: Der Vault hat einen eigenen Einmalcode (Abschnitt „Vault entsperren“). Er gilt 10 Minuten.

**Der Vault sagt „versiegelt“.**
Der Server wurde neu gestartet. Drei Personen mit Schlüsselteil geben ihren Teil auf der Vault-Seite ein (Abschnitt „Vault nach Neustart entsperren“) oder auf dem Server mit dem Skript (Betriebskonzept).

**KeePass Auto-Type tippt nichts oder das Falsche in die Code-Abfrage.**
Im KeePass-Eintrag die Sequenz `{TOTP}{ENTER}` (KeePass 2: `{TIMEOTP}{ENTER}`) und die Fenster-Zuordnung `*Vault entsperren*` setzen. Vor Auto-Type einmal ins Browserfenster klicken, das Codefeld bekommt den Fokus dann von selbst.

**Ich habe ein Kennwort versehentlich in die Beschreibung geschrieben.**
Beschreibung sofort ändern und das Kennwort am Zielsystem wechseln, denn die Beschreibung ist unverschlüsselt in Datenbank und Backups.

**Kann ich Einträge mit Kolleginnen und Kollegen teilen?**
Alle Konten mit der Werkbank-Rolle sehen alle Einträge. Feinere Freigaben sind in der Roadmap.

**Eine Kollegin sieht das Whiteboard (oder ein anderes Werkzeug) nicht.**
Für ihre Rolle ist das Werkzeug nicht freigegeben. Admin: *Werkzeuge → Berechtigungen* den Haken setzen.

**Ein Server meldet seinen Patch-Stand nicht.**
Auf dem Server `werkbank-patch-agent` von Hand starten (Windows: `C:\ProgramData\WerkbankAgent\werkbank-patch-agent.ps1`); die Meldung nennt den Grund. Häufig: Token widerrufen (401), Meldung von einer anderen IP als im Inventar (403) oder Firewall/`AGENT_ALLOW_CIDR`.

**Das SSH-Terminal sagt „Vault gesperrt“.**
Erst im Vault mit dem TOTP-Code entsperren; die Entsperrung gilt 10 Minuten, eine laufende Sitzung bleibt danach bestehen.

**RDP: „Anmeldung fehlgeschlagen“.**
Benutzer, Domäne und Kennwort im Vault-Eintrag prüfen. Das Konto muss sich per Remotedesktop anmelden dürfen (Gruppe *Remotedesktopbenutzer* bzw. Administratoren, GPO *Anmelden über Remotedesktopdienste zulassen*).

**RDP: „Der Server bietet keine Anmeldung auf Netzwerkebene (NLA) an“.**
Auf dem Server unter *Systemeigenschaften → Remote* „Verbindungen nur von Computern zulassen, auf denen Remotedesktop mit Authentifizierung auf Netzwerkebene ausgeführt wird“ einschalten. Nur für Altsysteme ohne NLA kann der Betrieb `RDP_SECURITY=tls` setzen.

**RDP: Das Bild bleibt schwarz oder die Verbindung bricht sofort ab.**
Meist passt das gespeicherte Zertifikat nicht mehr (der Dialog zeigt dann *geändert*) oder TCP 3389 ist vom Werkbank-Server aus gesperrt. Den Dialog erneut öffnen; er ruft das Zertifikat jedes Mal frisch ab und nennt den Grund.

**Ein Monitor zeigt „Wartung“, obwohl nichts geplant ist.**
*Uptime → Wartungsfenster* prüfen; ein Fenster mit *Alle Monitore* betrifft alles. **Jetzt beenden** hebt es auf.
