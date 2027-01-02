---
title: "Benutzerhandbuch"
subtitle: "Admin-Werkbank – Bedienung für Admins, User-Help-Desk, Abteilungsleitung und Externe"
version: "1.13"
date: "Januar 2027"
classification: "Intern"
audience: "Alle Personen mit Werkbank-Rolle"
---

# Einleitung

Die **Admin-Werkbank** ist das Werkzeug der IT-Abteilung für alltägliche Aufgaben, die bisher in Skripten, Tabellen und Notizen verteilt waren. Das Menü links (am Handy unten) führt zu den Bereichen:

| Menüpunkt | Inhalt |
|---|---|
| **Start** | das Wichtigste auf einen Blick; oben rechts die **Suche** und die **Glocke** für Benachrichtigungen |
| **Aufgaben** | Aufgaben und Projekte der Abteilung als Kanban-Board, Liste und Zeitstrahl |
| **Uptime** | Erreichbarkeit von Servern und Diensten automatisch prüfen, auf Wunsch mit öffentlicher **Statusseite** für alle Beschäftigten |
| **Server & IPs** | Server und Netze mit festen IP-Adressen dokumentieren |
| **Remote Access** | per SSH und RDP im Browser auf Server verbinden (nur Admins) |
| **Vault** | Kennwörter, TLS- und E-Mail-Zertifikate (S/MIME), SSH-Schlüssel und vertrauliche Notizen verschlüsselt ablegen (nur Admins) |
| **Bastion** | vCenter, ISP, ISP Plus, Proxy und weitere Oberflächen des Management-Netzes öffnen, soweit freigegeben |
| **Sicherheit** | Härtung und Patch-Stand aller Server, auffällige Anmeldungen, Zugriffsprüfung, Honeypot, Sitzungen mit Aufzeichnung (nur Admins) |
| **Lager** | Laptops, Monitore, Zubehör und Türtransponder ein- und ausbuchen |
| **Werkzeuge** | CSV-Ersteller, Whiteboard, Zertifikat auslesen und Firewall-Antrag; dazu Dokumentation, Onboarding, Offboarding, Besprechungen sowie Anwesenheit & Vertretung |
| **Links** | Linksammlung der Abteilung und eigene Links |
| **Einstellungen** | Nutzer, Rollen, Protokoll, Härtung dieses Servers, Statusseite und Zertifikat (nur Admins) |

Die Werkbank sieht aus und bedient sich wie das IT-Service-Portal. Sie ist aber eine eigene Anwendung auf einem eigenen Server.

Die Bilder in diesem Handbuch zeigen **Beispieldaten**: Personen, Server, Adressen und Zahlen sind erfunden.

::: tip
**Kurz gesagt:** Mit dem Portal-Konto und Einmalcode anmelden. Über das Menü links (am Handy unten) den Bereich wechseln. Neues meldet die Glocke oben rechts, **Strg+K** öffnet die Suche. Alles, was Geheimnisse berührt, wird protokolliert.
:::

## Wer sieht was?

Die Werkbank kennt vier Rollen. Welche Rolle ein Konto hat, legen Admins unter *Einstellungen → Nutzer* fest.

| Rolle | Sieht |
|---|---|
| **Admin** | alles |
| **User-Help-Desk (UHD)** | Start, Links und die Seiten und Werkzeuge, die Admins für die Rolle freigegeben haben. In der Vorgabe ist das Lager freigegeben |
| **Abteilungsleitung** (in der Oberfläche auch *Abteilungsleiter*) | Start, Links und die freigegebenen Seiten und Werkzeuge |
| **Extern** (Dienstleister) | Start, eigene Links und nur einzeln freigegebene Seiten und Werkzeuge; keine Links der Abteilung |

Freigeben lassen sich Aufgaben, Uptime, Server & IPs, Lager, Dokumentation, Zertifikats-Ablauf, Onboarding, Offboarding, Besprechungen und Anwesenheit, jeweils zum *Lesen* oder zum *Bearbeiten*. Vault, Remote Access, Sicherheit, Protokoll und Einstellungen bleiben immer Admins vorbehalten.

Menüpunkte und Knöpfe, die für die eigene Rolle nicht freigegeben sind, erscheinen nicht. Die Sperre gilt auch direkt an der Schnittstelle. Dieses Handbuch beschreibt alle Bereiche. Was nur Admins können, ist so gekennzeichnet.

![Menü einer Person im User-Help-Desk: nur die freigegebenen Bereiche](../screenshots/36-uhd-ansicht.png)

Ist eine Seite nur zum **Lesen** freigegeben, fehlen dort die Knöpfe zum Anlegen, Ändern und Löschen. Einige Seiten zeigen dazu den Hinweis *Nur ansehen: Ändern ist hier für Sie nicht freigegeben.*

![Monitor-Details mit Lesefreigabe: Die Knöpfe zum Bearbeiten und Löschen fehlen](../screenshots/75-abteilungsleiter-uptime-lesen.png)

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
| **Freigabe** | Recht einer Rolle auf eine Seite (*Lesen* oder *Bearbeiten*), ein Werkzeug oder eine Oberfläche am Bastion. |
| **Agent** | Kleines Skript auf einem Server, das stündlich Patch-Stand, Härtung und Anmeldungen an die Werkbank meldet. |

# Anmeldung

1. Die Adresse der Werkbank aufrufen, z. B. `https://werkbank.example.local`.
2. Die Anmeldeseite des Service-Portals erscheint. Mit dem gewohnten Konto anmelden.
3. Den **Einmalcode** aus der Authenticator-App eingeben.

Die Werkbank prüft danach selbst, ob das Konto eine Werkbank-Rolle hat und ob mit zweitem Faktor angemeldet wurde.

| Meldung | Bedeutung und Abhilfe |
|---|---|
| **Kein Zugriff auf die Werkbank** | Dem Konto fehlt eine Werkbank-Rolle. Den Zugang vergibt eine Admin-Person unter *Einstellungen → Nutzer*. |
| **Zweiter Faktor erforderlich** | Anmeldung ohne Einmalcode. **Neu anmelden** wählen. Ist noch keine Authenticator-App eingerichtet, **Zweiten Faktor einrichten** wählen und danach neu anmelden. |
| **Anmeldung nicht möglich** | Keycloak oder Werkbank nicht erreichbar. Später erneut versuchen, sonst den Betrieb informieren. |

Abmelden über das Kürzel oben rechts. Nach Ablauf der Sitzung in Keycloak ist eine neue Anmeldung nötig.

**Wenn die Anmeldung kurz ausfällt:** Ist Keycloak nicht erreichbar, während die Werkbank geöffnet ist, erscheint unten der Hinweis **Anmeldung gerade nicht erreichbar**. Die Seite bleibt stehen. Eingaben und offene SSH- und RDP-Sitzungen bleiben erhalten, und die Werkbank versucht es von selbst erneut; **Jetzt versuchen** stößt den Versuch sofort an. Erst wenn Keycloak die Sitzung ablehnt, erscheint **Sitzung beendet** mit dem Knopf **Neu anmelden**.

## Oberfläche und Darstellung

Links befindet sich die Navigation, auf dem Handy unten. Hell und Dunkel folgen von selbst dem Betriebssystem (*Automatisch*). Oben rechts wechselt ein Klick auf das Symbol zum jeweils anderen Modus, der nächste zurück zu *Automatisch*; im Benutzermenü lässt sich beides fest wählen.

Karten, Leisten, Menüs und Fenster sind leicht durchscheinend, Inhalte dahinter erscheinen weichgezeichnet. Mögen Sie das nicht oder reagiert die Werkbank auf Ihrem Rechner träge, schalten Sie im Benutzermenü (Initialen oben rechts) den **Blur-Effekt** aus. Alle Flächen sind dann einfarbig, sonst ändert sich nichts. Ihre Wahl wird in Ihrem Browser gespeichert. Ist in Ihrem Betriebssystem *Transparenz reduzieren* eingestellt, ist der Effekt von Anfang an aus. In Terminal und RDP wird nichts weichgezeichnet, damit die Sitzung flüssig bleibt.

Zwei weitere Schalter ergänzen ihn. Mit dem **Acryl-Effekt** wirken Flächen wie mattes Glas; er braucht den Blur-Effekt. Die **Körnung** legt ein feines Korn über den Hintergrund und funktioniert auch allein. Solange Sie die beiden nicht selbst umstellen, gehen sie mit dem Blur-Effekt an und aus.

![Uptime-Übersicht im dunklen Modus](../screenshots/02-uptime-dunkel.png)

## Suche (Strg+K)

Oben in der Kopfleiste steht **Suchen …**. Mit **Strg+K** (Mac: ⌘K) oder **/** öffnet sich die Suche von überall. Seiten, Werkzeuge und die Oberflächen am Bastion findet sie sofort. Ab zwei Zeichen findet sie auch Daten:

* Server (Hostname, IP, Betriebssystem, Zweck, Zuständige), Netze und VLANs, Monitore,
* Aufgaben (Titel, Nummer, Ticket, Schlagwort),
* Geräte (Seriennummer, Person, Lagerort), Lagerartikel und Transponder,
* Dokumente, Whiteboards und die eigenen Links.

Admins finden zusätzlich Vault-Einträge, aber nur deren Namen, nie Geheimnisse.

Mit den Pfeiltasten auswählen, mit **Enter** öffnen. Treffer erscheinen nur aus Bereichen, die die eigene Rolle sehen darf.

![Globale Suche](../screenshots/78-suche.png)

# Startseite

Nach der Anmeldung öffnet sich die **Startseite**. Sie fasst zusammen, was gerade Aufmerksamkeit braucht. Für Admins sind das in der Vorgabe:

* **Kennzahlen** als Kacheln: Dienste online (mit Ausfällen und Warnungen), Zertifikate, die in 30 Tagen ablaufen, Lagerartikel unter Mindestbestand und der Härtungsgrad des Servers. Ein Klick führt in den jeweiligen Bereich.
* **Aktuelle Störungen** mit Dauer und Meldung, **Zertifikate, die bald ablaufen**, und **Lager** mit knappen Artikeln.
* **Benachrichtigungen** (ungelesen), **Meine Aufgaben**, der **Bestand** (Server, Netze, Vault-Einträge, offene Freigaben) und die **Letzte Aktivität** aus dem Protokoll.
* **Links der Abteilung** und **Meine Links**.

![Startseite](../screenshots/38-startseite.png)

Die Seite aktualisiert sich jede Minute von selbst.

**Startseite anpassen:** Jede Person stellt ihre Startseite selbst zusammen. **Startseite anpassen** schaltet in den Bearbeitungsmodus: Karten mit der Maus an eine andere Stelle ziehen oder mit den Pfeilen verschieben, zwischen *halber* und *voller Breite* wechseln oder mit **×** ausblenden. Ausgeblendete Karten stehen oben und lassen sich mit einem Klick zurückholen. **Fertig** speichert für das eigene Konto (auf jedem Gerät gleich), **Standard** stellt die Vorgabe der eigenen Rolle wieder her. Es gibt nur Karten zu Bereichen, die für die eigene Rolle freigegeben sind.

![Startseite anpassen](../screenshots/100-startseite-anpassen.png)

## Startseite je Rolle

Jede Rolle startet mit einer eigenen Übersicht. Welche Karten erscheinen, hängt außerdem von den Freigaben ab: Ohne *Anwesenheit* gibt es z. B. keine Karte *Heute im Team*.

* **Abteilungsleitung:** Kacheln *Offene Aufgaben*, *Überfällig*, *Heute nicht da* und *Dienste online*. Dazu **Heute im Team** (Rufbereitschaft, wer abwesend ist und wer vertritt, wer mobil arbeitet), **Aufgaben im Team** (Balken nach Status, laufende Projekte mit Fortschritt, offene Aufgaben je Person, wiederkehrende Aufgaben der nächsten 14 Tage), **Besprechungen** (nächste Termine, offene Aufgaben aus Protokollen) und **Doku überprüfen** (Seiten, deren Prüfdatum in 7 Tagen fällig oder überschritten ist).
* **User-Help-Desk:** Benachrichtigungen, **Lager** mit knappen Artikeln, **Letzte Lagerbuchungen** (Geräte im Lager, ausgegeben, letzte Buchungen mit Person und Ticket), *Meine Aufgaben*, *Heute im Team*, *Doku überprüfen*, Werkzeuge und Links.
* **Extern:** Benachrichtigungen, *Meine Aufgaben*, *Doku überprüfen*, Werkzeuge und eigene Links, jeweils nur soweit freigegeben.
* **Admins:** die oben beschriebene Übersicht. Die Karten der anderen Rollen, z. B. *Heute im Team* oder *Doku überprüfen*, lassen sich über **Startseite anpassen** einblenden.

![Startseite der Abteilungsleitung](../screenshots/211-startseite-abteilungsleitung.png)

![Startseite des User-Help-Desks](../screenshots/212-startseite-uhd.png)

Admins können die Vorgabe jeder Rolle unter *Einstellungen → Rollen* im Abschnitt *Startseite je Rolle* anpassen (siehe *Startseite je Rolle*). Jede Person kann ihre Startseite danach weiter selbst anpassen; **Standard** führt zur Vorgabe der Rolle zurück.

## Glocke (Benachrichtigungen)

Die **Glocke** oben rechts zeigt die Zahl der ungelesenen Meldungen, wie im Service-Portal. Ein Klick öffnet die Liste. Ein Klick auf eine Meldung springt an die passende Stelle und markiert sie als gelesen.

* **Alle als gelesen** leert den Zähler.
* Das **×** an einer Meldung (erscheint beim Darüberfahren) entfernt sie.
* **Gelesene löschen** entfernt alle gelesenen, **Alle löschen** (mit Rückfrage) die ganze Liste.

Entfernen gilt nur für das eigene Konto; andere Empfänger sehen die Meldung weiterhin. Auf Wunsch zeigt der Browser zusätzlich Desktop-Hinweise, wenn die Werkbank im Hintergrund ist.

![Glocke](../screenshots/41-glocke.png)

| Meldung | Wer sieht sie |
|---|---|
| Monitor: Ausfall, Warnung, wieder erreichbar | Admins |
| Zertifikat läuft in 30, 14 oder 7 Tagen ab oder ist abgelaufen (Vault, TLS-Prüfungen, RDP-Zertifikate) | Admins |
| Zertifikat ausgerollt, Ausrollen fehlgeschlagen oder vom Ziel abgeholt | Admins |
| Vault versiegelt oder wieder entsperrt; OpenBao eingerichtet | Admins |
| Aufgabe zugewiesen oder kommentiert; morgen fällig, heute fällig, überfällig | alle Zuständigen der Aufgabe (Zuweisung: nur neu eingetragene; Kommentar: auch wer die Aufgabe angelegt hat); ohne Zuständige die Admins |
| Dokument überprüfen (7 Tage vorher, ab Fälligkeit wöchentlich) | die verantwortliche Person; ohne Verantwortliche die Admins |
| Lager knapp oder leer; Lager reicht laut Prognose nur noch 14 Tage oder weniger (einmal pro Woche) | Admins und Rollen mit Freigabe für das Lager |
| Transponder verloren oder Rückgabe überfällig | Admins und Rollen mit Freigabe für das Lager |
| Server: Sicherheitsupdates zu lange offen, Neustart nötig, Agent meldet sich nicht | Admins |
| Abweichungen bei der Härtung dieses Servers oder eines anderen Servers | Admins |
| Anmeldungen: Häufung von Fehlversuchen, sudo mit falschem Kennwort, SSH-Anmeldung außerhalb der Arbeitszeit | Admins |
| Honeypot: Treffer (Alarm); Treffer seit längerem nicht bewertet | Admins |
| SSH: Host-Schlüssel eines Servers hat sich geändert; RDP: neues Zertifikat bestätigt | Admins |
| Speichergrenze der Aufzeichnungen erreicht | Admins |
| Protokoll: Hashkette nicht intakt | Admins |
| Zugriffsprüfung fällig | Admins |
| Offboarding: letzter Tag steht bevor oder ist überschritten | Admins und die Person, die das Offboarding angelegt hat |
| Im Offboarding etwas übernommen (Aufgaben, Dokumente, Geräte) | die übernehmende Person |
| Freigabe abgeholt oder nach falschen PINs gesperrt | die Person, die bereitgestellt hat |

Meldungen werden nach 90 Tagen gelöscht.

# Aufgaben

Hier steht, was im Team ansteht: Zertifikate erneuern, Patchday, Restore-Tests, Störungen nacharbeiten. Kern ist ein **Kanban-Board** mit Spalten, die das Team selbst festlegt. Jede Spalte gehört zu einem von **vier Status**. **Projekte** bündeln Aufgaben und zeigen sie auf einem Zeitstrahl.

Die Seite sehen Admins und Rollen mit der Freigabe *Aufgaben*. Mit *Lesen* sieht man Board, Liste, Zeitstrahl und die wiederkehrenden Aufgaben. Mit *Bearbeiten* legt man Aufgaben und Projekte an und ändert sie. Aufgaben und Projekte löschen sowie die Spalten anpassen dürfen nur Admins.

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
* **WIP-Limit:** Im Spaltenkopf steht die Zahl der Karten, bei einem Limit z. B. *3 / max. 2*. Ist das Limit erreicht, färbt sich die Zahl gelb; darüber wird die Spalte rot. Verschieben bleibt trotzdem möglich: Das Limit ist ein Hinweis, keine Sperre. Bei aktiven Filtern zeigt der Kopf *gezeigt/gesamt*.
* **Spalten einklappen:** Der Pfeil im Spaltenkopf klappt eine Spalte zu einem schmalen Streifen ein (z. B. *Erledigt*). Die Einstellung merkt sich der Browser.
* **Bahnen (Swimlanes):** Die Auswahl *Keine Bahnen* teilt das Board auf Wunsch nach **Projekt**, **Zuständigen**, **Priorität** oder **Server** in Zeilen. Wer eine Karte in eine andere Bahn zieht, ändert damit auch Zuständige, Priorität bzw. Server (steht im Verlauf, eine neu eingetragene Person bekommt eine Glocke). **+ Aufgabe** in einer Bahn legt die Karte gleich mit diesem Wert an. Jede Bahn lässt sich über ihren Titel zuklappen.
* **Bahnen nach Zuständigen:** Eine Aufgabe mit mehreren Zuständigen steht in der Bahn **jeder** dieser Personen. Wer die Karte aus der Bahn einer Person in die Bahn einer anderen zieht, tauscht nur diese eine Person aus; die übrigen Zuständigen bleiben. Die Bahn *Ohne Zuständige* entfernt alle.
* **Liste:** alle Aufgaben als Tabelle, sortierbar nach Fälligkeit, Priorität, letzter Änderung oder Nummer.
* Die farbigen Kacheln oben filtern mit einem Klick: *mir zugewiesen*, *überfällig*, *ohne Zuständige*. Dazu Suche (Titel, `#Nummer`, Server, Ticket, Schlagwort) und Filter für Zuständige, Priorität und Schlagwort.
* Karten zeigen Nummer, Priorität (roter Rand = dringend, oranger Rand = hoch), Server und Monitor, Schlagworte, Fälligkeit (rot = überfällig), Fortschritt der Checkliste, Anzahl Kommentare und die Zuständigen als Kürzel: bis zu drei, bei mehr die ersten zwei und „+n“. Die Namen stehen beim Darüberfahren, die Liste nennt alle.

![Bahnen nach Zuständigen](../screenshots/171-kanban-bahnen.png)

![WIP-Limit überschritten, Spalte „Erledigt“ eingeklappt](../screenshots/173-kanban-wip-eingeklappt.png)

![Aufgaben als Liste](../screenshots/59-aufgaben-liste.png)

![Aufgaben im Darkmode](../screenshots/56-aufgaben-board-dunkel.png)

Auf dem Handy und bei vielen Spalten liegen die Spalten nebeneinander und werden seitlich gewischt.

![Aufgaben auf dem Handy](../screenshots/61-mobil-aufgaben.png){width=40%}

## Aufgabe anlegen

**Neue Aufgabe** öffnet ein kurzes Formular. Pflicht ist nur der Titel; vorbelegt ist die eigene Person als zuständig. Unter **Zuständig** lassen sich weitere Personen eintragen (siehe *Mehrere Zuständige*). Optional: Projekt, Start, Fälligkeit, Spalte, Priorität, Beschreibung, eine Checkliste (ein Schritt pro Zeile) und unter *Server, Monitore, Schlagworte, Ticket* der Bezug zu **einem oder mehreren Servern und Monitoren** (je bis zu 20, z. B. alle Server eines Patchdays), Schlagworte (z. B. *Backup*, *Patchday*) und die Ticketnummer aus dem Service-Portal.

![Neue Aufgabe](../screenshots/58-aufgabe-anlegen.png)

## In der Aufgabe arbeiten

Ein Klick auf eine Karte öffnet die Aufgabe. Rechts stehen die Eigenschaften; jede Änderung wird **sofort gespeichert** (Spalte, Zuständig, Priorität, Fälligkeit, Server, Monitor, Ticket, Schlagworte). **Ich übernehme** trägt die eigene Person als zuständig ein; hat die Aufgabe schon Zuständige, heißt die Schaltfläche **Mich auch eintragen**. **Erledigt** schließt die Aufgabe ab (erste Spalte mit Status *Erledigt*). **Löschen** steht nur Admins offen.

![Aufgabe mit Checkliste, Kommentaren und Verlauf](../screenshots/57-aufgabe-detail.png)

* **Titel und Beschreibung** über den Stift bearbeiten. Adressen mit `https://` werden zu Links.
* **Checkliste:** Schritte abhaken, ergänzen oder entfernen; daneben steht, wer abgehakt hat.
* **Kommentare:** für Zwischenstände und Absprachen (Strg+Enter sendet). Kommentare lassen sich nicht ändern oder löschen. So bleibt nachvollziehbar, wer was wann geschrieben hat.
* **Änderungen zeigen** blendet den Verlauf ein: wer Status, Spalte, Zuständigkeit, Fälligkeit usw. von was auf was geändert hat. Von der Beschreibung wird nur „geändert“ vermerkt, nicht der Inhalt.

::: warning
In Aufgaben gehören **keine Kennwörter, Schlüssel oder andere Geheimnisse**. Dafür ist der Vault da. Im Kommentar auf den Vault-Eintrag verweisen.
:::

## Mehrere Zuständige

Eine Aufgabe kann **bis zu 20 Zuständige** haben, zum Beispiel die beiden Personen, die einen Patchday gemeinsam fahren. Das gilt auch für wiederkehrende Aufgaben und für Aufgaben, die aus einer Besprechung entstehen.

* Im Formular und rechts in der Aufgabe stehen die gewählten Personen unter **Zuständig** als Schildchen. **+ Person hinzufügen** bzw. **+ weitere Person** trägt jemanden ein, **×** nimmt eine Person heraus. Ohne Zuständige steht dort *niemand*.
* Zur Auswahl stehen alle, deren Rolle Aufgaben bearbeiten darf (Admins und Rollen mit der Freigabe *Aufgaben* auf *Bearbeiten*) und die sich schon einmal an der Werkbank angemeldet haben.
* Die Kachel *mir zugewiesen*, der Filter nach Zuständigen und die Suche finden eine Aufgabe über jede ihrer Personen. Auf der Startseite steht sie bei allen Zuständigen unter *Meine Aufgaben*.
* Der Verlauf nennt bei jeder Änderung alle Namen vorher und nachher.
* Scheidet jemand aus, tritt die Nachfolge im Offboarding nur an die Stelle dieser Person; die übrigen Zuständigen bleiben (siehe *Offboarding*). Wird ein Konto gelöscht, entfällt die Person aus ihren offenen Aufgaben. Erledigte Aufgaben behalten ihre Namen.

![Aufgabe mit zwei Zuständigen; der Verlauf nennt die Namen vorher und nachher](../screenshots/247-aufgabe-mehrere-zustaendige.png)

## Aufgaben an Servern und Monitoren

Eine Aufgabe kann **mehrere Server und mehrere Monitore** haben. Im Formular und rechts in der Aufgabe stehen die gewählten als Schildchen; **+ Server hinzufügen** bzw. **+ weiterer Server** nimmt einen dazu, **×** entfernt ihn. Unter der Auswahl führt je Server ein Link zu *Alle Aufgaben zu …*, je Monitor zu seinen Details. Auf den Karten stehen die ersten zwei, dahinter „+n“ (Name beim Darüberfahren); die Liste zeigt alle. Der Verlauf hält jede Änderung mit allen Namen fest.

![Aufgabe mit mehreren Servern und Monitoren](../screenshots/216-aufgabe-mehrere-server.png)

![Mehrere Server beim Anlegen](../screenshots/217-aufgabe-anlegen-mehrere-server.png)

In den **Monitor-Details**, im **Server-Dialog** und im **Steckbrief** steht der Kasten *Offene Aufgaben* mit allen offenen Aufgaben, die diesen Server bzw. Monitor enthalten. Eine Aufgabe für drei Server erscheint also bei allen dreien. Filter und Suche finden sie über jeden ihrer Server. **+ Aufgabe** legt direkt eine neue an, mit dem Bezug schon ausgefüllt. Wird ein Server oder Monitor gelöscht, bleibt die Aufgabe erhalten, nur dieser Eintrag entfällt.

**Bahnen nach Server:** Eine Karte steht in der Bahn ihres **ersten** Servers. Wer sie in die Bahn eines anderen Servers zieht, macht diesen zum ersten; die übrigen bleiben. *Ohne Server* entfernt alle Server der Aufgabe.

## Zeitstrahl: Projekte planen

Der Reiter **Zeitstrahl** zeigt alle **Projekte** und ihre Aufgaben nebeneinander auf einer Zeitlinie. So sieht man, was gleichzeitig läuft, wo es sich staut und was als Nächstes kommt.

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

## Anwesenheit einblenden

Wer Arbeit verteilt, will wissen, ob die Zuständigen überhaupt da sind. Die Schaltfläche **Anwesenheit einblenden** oben auf der Seite legt die Einträge aus *Anwesenheit & Vertretung* über die Aufgaben. Sie erscheint nur für Personen, denen die Seite *Anwesenheit & Vertretung* freigegeben ist (Admins immer). Der Browser merkt sich die Wahl; **Anwesenheit ausblenden** schaltet die Anzeige wieder ab.

* **Board und Liste:** Über den Aufgaben steht die Leiste *Anwesenheit*. Sie nennt, wer heute und in den nächsten 14 Tagen abwesend ist, dazu wer heute mobil arbeitet oder Rufbereitschaft hat. An jeder offenen Aufgabe steht ein Hinweis, wenn eine zuständige Person bis zur Fälligkeit fehlt, z. B. *Lara Muster bis 18.12. abwesend*. Ohne Fälligkeit schaut die Werkbank 14 Tage voraus. Das Kürzel einer Person, die heute fehlt, ist schraffiert.
* **Zeitstrahl:** Die Gruppe *Anwesenheit* zeigt je Person eine Zeile mit ihren Einträgen; die Zuständigen der gezeigten Aufgaben stehen oben. Auf den Balken der Aufgaben sind die Tage schraffiert, an denen Zuständige fehlen: blass, wenn ein Teil fehlt, kräftig, wenn alle fehlen. Die Legende über dem Zeitstrahl erklärt Farben und Schraffur.
* Es zählen nur Abwesenheiten. Mobiles Arbeiten und Rufbereitschaft lösen an der Aufgabe keinen Hinweis aus.
* Beim Darüberfahren stehen dieselben Angaben wie auf der Seite *Anwesenheit & Vertretung* (Art, Zeitraum, Vertretung, Erreichbarkeit, Bemerkung). Ein Klick auf *Anwesenheit* öffnet diese Seite. Eingetragen und geändert wird nur dort.

![Board mit eingeblendeter Anwesenheit: Leiste oben, Hinweise an den Karten](../screenshots/248-aufgaben-anwesenheit.png)

![Zeitstrahl mit der Gruppe Anwesenheit; schraffiert sind Tage, an denen Zuständige fehlen](../screenshots/249-zeitstrahl-anwesenheit.png)

## Wiederkehrende Aufgaben

Regelmäßige Arbeiten wie die monatliche Zertifikatsprüfung, den Restore-Test oder den Patchday legt man einmal als **wiederkehrende Aufgabe** an. Die Werkbank stellt sie dann zum richtigen Zeitpunkt selbst als Karte ins Board. Der Reiter **Wiederkehrend** listet alle Regeln mit Rhythmus, nächster Fälligkeit, zuletzt angelegter Aufgabe und Zähler.

![Wiederkehrende Aufgaben](../screenshots/204-aufgaben-wiederkehrend.png)

**Neue wiederkehrende Aufgabe** bietet Vorlagen (*Zertifikatsprüfung*, *Backup-Restore-Test*, *Patchday* am 2. Dienstag, *Zugriffsprüfung* vierteljährlich, *Härtungsbericht* wöchentlich, *Notfallhandbuch prüfen* jährlich) oder ein leeres Formular:

* **Rhythmus:** täglich, wöchentlich (Wochentag), monatlich (fester Tag, *letzter Tag* oder z. B. *2. Dienstag*), vierteljährlich oder jährlich, jeweils *alle 1–12*. Die Vorschau zeigt die nächsten Termine.
* **Anlegen … Tage vorher:** die Karte erscheint so viele Tage vor der Fälligkeit (0–60), Fälligkeit ist der Termin.
* **Überspringen, solange die letzte offen ist:** ist die vorige Aufgabe noch nicht erledigt, entsteht keine zweite; die Regel zählt den Termin als übersprungen.
* Dazu wie bei jeder Aufgabe: eine oder mehrere Zuständige, Priorität, Projekt, ein oder mehrere Server und Monitore, Schlagworte, Beschreibung und Checkliste. Darf eine hinterlegte Person später keine Aufgaben mehr übernehmen (Rolle oder Freigabe entzogen), legt die Werkbank die Aufgabe ohne sie an und vermerkt das in der Beschreibung.

![Regel anlegen](../screenshots/205-wiederkehrend-dialog.png)

Die Werkbank prüft stündlich, ob Aufgaben fällig sind. Liegt sie länger still, entsteht nur die jüngste versäumte Aufgabe, nicht eine je verpasstem Termin.

* **Jetzt anlegen** erzeugt die nächste Aufgabe sofort, **Pausieren** hält die Regel an.
* **Löschen** dürfen Admins und wer die Regel angelegt hat. Schon angelegte Aufgaben bleiben.
* Im Board tragen solche Karten ein Wiederholungs-Symbol; in der Aufgabe führt *Wiederkehrend* zur Regel.
* Anlegen, Ändern, Löschen, jede erzeugte und jede übersprungene Aufgabe stehen im Protokoll (`task.recurrence.*`).

![Karten aus wiederkehrenden Aufgaben](../screenshots/206-aufgaben-wiederkehrend-karte.png)

## Benachrichtigungen und Startseite

Die Glocke meldet sich, wenn

* jemand Sie in einer Aufgabe als zuständig **einträgt** (wer schon eingetragen war, bekommt keinen zweiten Hinweis, wer sich selbst einträgt, auch nicht),
* jemand eine Aufgabe **kommentiert**, für die Sie zuständig sind oder die Sie angelegt haben,
* eine Aufgabe **morgen** oder **heute fällig** ist oder **überfällig** wird (danach höchstens einmal pro Woche). Der Hinweis geht an alle Zuständigen; Aufgaben ohne Zuständige melden sich bei allen Admins.

Auf der Startseite stehen unter **Meine Aufgaben** die eigenen offenen Aufgaben nach Fälligkeit und die Zahl der offenen, überfälligen und noch nicht verteilten Aufgaben im Team.

![Meine Aufgaben auf der Startseite](../screenshots/60-startseite-aufgaben.png)

## Spalten anpassen (nur Admins)

**Spalten anpassen** über dem Board öffnet die Spaltenliste. Je Spalte: **Name**, **Status** und **WIP-Limit** (leer = kein Limit); mit den Pfeilen die Reihenfolge ändern, mit **Spalte hinzufügen** weitere anlegen (höchstens 12).

* Jeder Status braucht mindestens eine Spalte. Die letzte Spalte eines Status lässt sich deshalb nicht entfernen.
* Wird eine Spalte entfernt, wandern ihre Karten in die erste verbleibende Spalte mit demselben Status. Der Dialog sagt vorher, wie viele Karten wohin gehen.
* Bekommt eine Spalte einen anderen Status, ziehen ihre Karten mit (z. B. werden sie erledigt).
* Jede Änderung steht im Protokoll (`task.columns`).

![Spalten anpassen](../screenshots/172-kanban-spalten.png)

# Uptime

Die Seite **Uptime** zeigt alle Monitore, gruppiert (z. B. *Anwendungen*, *Infrastruktur*, *Netzwerk*). Oben stehen die Zähler **Online**, **Warnung**, **Ausfall** und **Pausiert/ausstehend**. Rechts stehen die letzten Statuswechsel und Zertifikate, die bald ablaufen (aus Monitoren und Vault).

Die Seite sehen Admins und Rollen mit der Freigabe *Uptime*. Monitore und Wartungsfenster anlegen, ändern und löschen setzt *Bearbeiten* voraus.

![Uptime-Übersicht](../screenshots/01-uptime-hell.png)

Jede Karte zeigt eine **Herzschlag-Leiste** der letzten Prüfungen (grün = erreichbar, gelb = Warnung, rot = Ausfall), die Verfügbarkeit der letzten 24 Stunden und die letzte Antwortzeit. **Nur Probleme** blendet alles aus, was online ist. **Aktualisieren** lädt die Ansicht neu.

## Monitor anlegen

**Monitor hinzufügen** öffnet das Formular. Zuerst die Art wählen:

| Art | Prüft | Typische Ziele |
|---|---|---|
| **HTTP(S)** | Statuscode (Vorgabe 200–399), optional ein Stichwort im Inhalt, bei HTTPS auch das Zertifikat | Webanwendungen, `…/health`-Endpunkte |
| **TCP-Port** | ob eine Verbindung aufgebaut werden kann | SSH 22, SMB 445, PostgreSQL 5432 |
| **Ping** | ICMP-Echo | Switches, Router, Server ohne Dienst |
| **Zertifikat** | TLS-Handshake und Ablaufdatum an einem Port | LDAPS 636, SMTPS 465, IMAPS 993 |

![Monitor hinzufügen](../screenshots/04-monitor-anlegen.png)

| Feld | Hinweis |
|---|---|
| Name, Gruppe | Frei wählbar. Gleiche Gruppen werden zusammen angezeigt. |
| Intervall | 20 Sekunden bis 24 Stunden. Für die meisten Dienste reicht 1 Minute. |
| Ausfall nach | Fehlerschwelle, 1 bis 10 Fehlschläge in Folge (Vorgabe 2). |
| Zertifikatswarnung ab | Ab so vielen Tagen vor Ablauf steht der Monitor auf *Warnung* (Vorgabe 21). |
| Zertifikatskette prüfen | Nur für Testsysteme mit selbstsigniertem Zertifikat ausschalten. |
| Zugehöriger Server | Verknüpft den Monitor mit einem Eintrag unter *Server & IPs*. |
| Prüfung aktiv | Ausgeschaltet = pausiert (z. B. während einer Wartung). |
| Öffentliche Statusseite | Zeigt den Dienst unter einem **öffentlichen Namen** und einer **öffentlichen Gruppe** auf der Statusseite (siehe *Öffentliche Statusseite*). |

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

Welche Netze die Statusseite erreichen, legt der Betrieb fest (`STATUS_ALLOW_CIDR`). Texte, Hinweis-Banner, Reihenfolge und Anzeige stellen Admins unter *Einstellungen → Statusseite* ein (siehe *Statusseite* im Kapitel *Einstellungen*).

# Server & IPs

Die Seite hat die Reiter **Server** und **Netze**. Sie sehen Admins und Rollen mit der Freigabe *Server & IPs*; anlegen, ändern und löschen setzt *Bearbeiten* voraus.

## Server

Die Liste enthält alle dokumentierten Server und Geräte mit fester IP-Adresse: Hostname, IP, MAC, Art (Server, VM, Container, Netzwerk, Storage, Drucker, Appliance), Umgebung (Produktion, Test, Entwicklung), Betriebssystem, Zweck, Ort (z. B. Raum und Rack) und Verantwortliche.

![Server-Liste](../screenshots/05-server-liste.png)

* **Suchen** durchsucht alle Felder.
* **Server hinzufügen** legt einen Eintrag an. Jede IP-Adresse darf nur einmal vorkommen. Eine doppelte Adresse wird abgelehnt.
* **CSV** lädt die Liste für Excel herunter (Semikolon, UTF-8).

![Server anlegen](../screenshots/06-server-anlegen.png)

## Server-Steckbrief

Ein Klick auf einen Server in der Liste öffnet seinen **Steckbrief**: alles zu diesem Server auf einer Seite. Oben stehen die Kacheln *Uptime*, *Patch-Stand*, *Offene Aufgaben* und *Zertifikate*, darunter:

* **Uptime**: alle Monitore des Servers mit Status, Verfügbarkeit über 7 und 30 Tage und Antwortzeit,
* **Patch-Stand**: offene Updates und Sicherheitsupdates, Neustartbedarf, Kernel, letzte Meldung. Ein roter Hinweis erscheint, wenn Sicherheitsupdates länger als die eingestellte Frist (Vorgabe 7 Tage) offen sind oder der Agent sich nicht meldet,
* **Dokumentation**: Doku-Seiten, die den Hostnamen oder die IP-Adresse als **Schlagwort** tragen oder im Titel nennen,
* **Letzte Sitzungen**: die letzten fünf SSH- und RDP-Sitzungen (nur Admins),
* **Stammdaten**: Zweck, Netz und VLAN, MAC, Ort, Verantwortliche, Schlagwörter, Notizen,
* **Wartungsfenster**, die gerade laufen oder geplant sind und einen Monitor dieses Servers betreffen,
* **Zertifikate** des Servers (aus Vault, TLS-Prüfung und Remotedesktop) mit Restlaufzeit (nur Admins),
* **Offene Aufgaben** zum Server; *+ Aufgabe* legt eine neue mit diesem Server an.

![Server-Steckbrief](../screenshots/125-server-steckbrief.png)

**Stammdaten** öffnet den Dialog zum Bearbeiten. Admins starten von hier aus **SSH-Terminal** bzw. **Remotedesktop**. Die Suche (Strg+K) führt bei Servern direkt zum Steckbrief.

![Steckbrief mit überfälligen Sicherheitsupdates](../screenshots/126-steckbrief-patch-faellig.png)

User-Help-Desk, Abteilungsleitung und Externe sehen den Steckbrief, wenn ihnen *Server & IPs* freigegeben ist, und darin nur die Abschnitte, deren Seiten sie auch sonst sehen dürfen (Uptime, Aufgaben, Dokumentation). Sitzungen und Zertifikate sehen nur Admins.

## Netze

Unter **Netze** steht je Netz eine Karte, sortiert nach VLAN: CIDR, VLAN, Gateway, eine Leiste für die Belegung und darunter **alle Server in diesem Netz** mit IP-Adresse und Uptime-Status (grün, gelb, rot; leerer Kreis = kein Monitor). Nicht-produktive Server sind markiert. Ab 12 Servern führt „+ N weitere“ zur Detailseite. Die Suche findet Netze, VLAN-Nummern, Hostnamen und IP-Adressen. Server, deren IP in keinem erfassten Netz liegt, stehen in der Karte **Ohne erfasstes Netz**.

![Netze](../screenshots/07-netze.png)

Die Detailseite eines Netzes zeigt alle Server darin, die Belegung und die **nächsten freien Adressen**. Gateway und Broadcast werden dabei nie als frei angeboten.

![Netz-Detail mit freien Adressen](../screenshots/08-netz-detail.png)

# Remote Access (nur Admins)

Unter **Remote Access** verbinden sich Admins direkt aus der Werkbank mit Servern: im Reiter **SSH** mit einem Terminal, im Reiter **RDP** mit dem Remotedesktop von Windows-Servern. Der Menüpunkt öffnet die zuletzt genutzte der beiden Seiten. Schlüssel und Kennwörter kommen aus dem Vault und gelangen nicht auf den eigenen Rechner. Jede Sitzung wird aufgezeichnet. Die Listen der Sitzungen stehen unter *Sicherheit* (siehe *SSH-Sitzungen* und *RDP-Sitzungen*).

## SSH-Terminal

Das Terminal ersetzt den lokalen SSH-Client.

1. **Vault entsperren** (eigener Einmalcode, siehe *Vault entsperren*), denn die SSH-Schlüssel liegen im Vault. Ist er gesperrt, führt der Hinweis im Verbindungsdialog zum Vault. Nach dem Entsperren springt die Werkbank zurück und öffnet den Verbindungsdialog für denselben Server wieder. Das gilt genauso für Remotedesktop, *Mehrere Server* und Aufzeichnungen.

   ![Nach dem Entsperren zurück zu SSH](../screenshots/152-vault-zurueck.png)
2. **Server wählen:** Unter **Remote Access** den Reiter **SSH** öffnen, den Server suchen und **Verbinden** klicken. Unter *Zuletzt verbunden* stehen die zuletzt genutzten Server. Denselben Dialog öffnet **SSH-Terminal** im Steckbrief und in den Stammdaten eines Servers.
3. **Schlüssel und Benutzer wählen:** Schlüssel aus dem Vault wählen (Schlüssel, die dem Server zugeordnet sind, stehen oben), Benutzer und Port prüfen, **Verbinden**.
4. **Fingerabdruck prüfen:** Beim ersten Verbinden zeigt die Werkbank den Fingerabdruck des Server-Schlüssels. Vorher auf dem Server vergleichen (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) und dann **Fingerabdruck stimmt** wählen. Danach gilt er fest. Ändert er sich später, bricht die Verbindung ab und alle Admins werden benachrichtigt.

![Remote Access, Reiter SSH: Server wählen](../screenshots/97-ssh-start.png)

**Favoriten und Reihenfolge:** Mit dem **Stern** auf einer Karte kommt ein Server in den Abschnitt *Favoriten* ganz oben. **Anordnen** schaltet in den Sortiermodus: Karten mit der Maus ziehen oder mit **Nach vorn**/**Nach hinten** verschieben (geht auch auf dem Tablet), **Fertig** beendet ihn. *Standardreihenfolge* setzt die Reihenfolge zurück, die Favoriten bleiben. Reihenfolge und Favoriten gelten nur für das eigene Konto und getrennt für SSH und RDP. Enter im Suchfeld verbindet mit dem ersten Treffer, Favoriten zuerst.

![SSH-Terminal öffnen](../screenshots/85-ssh-verbinden.png)

![Fingerabdruck bestätigen](../screenshots/87-ssh-hostkey.png)

![SSH-Terminal](../screenshots/86-ssh-terminal.png)

Das Terminal ist ein einziges Fenster: oben Server, Zustand der Verbindung mit Dauer, der Hinweis *Aufzeichnung*, **Darstellung** und **Trennen**, darunter die Schnellbefehle, ganz unten eine Statuszeile mit der Größe des Terminals. Es verhält sich wie ein normales SSH-Fenster (Größe passt sich an, Kopieren mit Markieren). **Trennen** beendet die Sitzung.

**Farben:** Prompt, Befehle, Fehler, IP-Adressen und Pfade färbt die Werkbank auch dann ein, wenn der Server selbst keine Farben schickt. Programme im Vollbild wie `vim` und `htop` bleiben unverändert, ebenso die Aufzeichnung.

**Darstellung** stellt das Terminal für das eigene Konto in diesem Browser ein: Farbschema (unter anderem *Werkbank dunkel*, *Werkbank hell*, *Neon*, *Tokyo Night*, *Catppuccin Mocha*), Schriftart und Größe, Form des Cursors und der Schalter **Ausgabe einfärben**.

**Zeitgrenzen:** Nach 15 Minuten ohne Eingabe und spätestens nach 8 Stunden trennt die Werkbank von selbst (Vorgabe). Je Person sind höchstens 15 SSH-Sitzungen gleichzeitig offen.

::: warning
Jede Sitzung wird **aufgezeichnet** (Bildschirmausgabe, verschlüsselt, Vorgabe 180 Tage, siehe *Aufbewahrung der Aufzeichnungen*). Eingaben, die der Server nicht anzeigt (z. B. Kennwörter bei `sudo`), werden nicht aufgezeichnet. Der rote Punkt *Aufzeichnung* oben weist darauf hin.
:::

## Schnellbefehle

Häufige Befehle liegen als **Schnellbefehle** bereit. Im Terminal öffnet **Schnellbefehle** die Seitenleiste (Suche, Kategorien, mehrere Befehle als Kette); angeheftete Befehle (★) stehen als Knöpfe direkt über dem Terminal. Ein Klick führt den Befehl in der laufenden Sitzung aus, als wäre er getippt; die Ausgabe steht wie immer in der Aufzeichnung.

![Schnellbefehle im Terminal](../screenshots/148-ssh-schnellbefehle-seitenleiste.png)

**Vorab verwalten, ohne Verbindung:** *Remote Access → SSH → Schnellbefehle* (oder das Zahnrad in der Seitenleiste; es öffnet einen neuen Tab, die Sitzung bleibt offen). Dort:

* **Neuer Schnellbefehl**: Name, Kategorie, Beschreibung, **Gilt für** (*Alle Server* oder *Nur* ein bestimmter Server), ein oder mehrere Schritte (verbunden mit `&&` = bei Fehler stoppen oder `;` = immer weiter), *vor dem Ausführen nachfragen*, *nur einfügen*.
* **Sortieren** mit den Pfeilen (innerhalb der Kategorie), **Umbenennen** benennt eine Kategorie für alle ihre Befehle um, ★ heftet an.
* Suche und Filter *Nur für alle Server* bzw. *Nur* ein Server.

Schnellbefehle gehören der eigenen Person; andere Admins sehen sie nicht.

![Schnellbefehle verwalten](../screenshots/145-ssh-schnellbefehle-verwalten.png)

**Platzhalter:** `{{Name}}` in einem Befehl wird vor dem Ausführen abgefragt (z. B. `journalctl -u {{Dienst}} -n 50`). `{{WERKBANK_URL}}`, `{{WERKBANK_HOST}}`, `{{WERKBANK_NAME}}` und `{{WERKBANK_SHA256}}` (Fingerabdruck des aktiven Werkbank-Zertifikats) setzt die Werkbank selbst ein. Platzhalter beginnen mit einem Großbuchstaben; Go-Vorlagen von Docker/Podman wie `{{.Names}}` bleiben unverändert.

![Wert für einen Platzhalter](../screenshots/150-ssh-schnellbefehl-platzhalter.png)

**Mitgelieferte Schnellbefehle:** Beim ersten Öffnen bekommt jede Person fertige Befehle in den Kategorien *Patch-Agent*, *Härtung prüfen*, *Härtung einstellen* und *Log-Server*:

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
| Härtungsprüfung laden, ausführen und melden | lädt die Härtungsprüfung der Werkbank auf den Server (AlmaLinux/RHEL/Fedora, Ubuntu/Debian; **ändert nichts**), zeigt das Ergebnis im Terminal und meldet es über den Patch-Agent an *Sicherheit → Server-Härtung*; danach stündlich automatisch |
| Härtung: Schnellcheck | nur lesend, auf AlmaLinux/RHEL/Fedora und Ubuntu: SSH-Vorgaben, Firewall, automatische Updates, auditd, SELinux/AppArmor, Zeit, Konten, sudo, Neustart; je Zeile *OK* oder *OFFEN* |
| Härtung: Gesamtprüfung (verify.sh) | alle Prüfungen der BSI-Härtung; nur auf Servern, die mit `harden.sh` gehärtet sind |
| Anwendungskontrolle: Bericht (fapolicyd) | nur lesend, auf gehärteten Servern: Modus der Anwendungskontrolle und was in den letzten 7 Tagen gesperrt wurde oder im Beobachtungsmodus gesperrt worden wäre |
| SSH-Konfiguration anzeigen, Firewall anzeigen, Offene Ports, Fehlgeschlagene SSH-Anmeldungen (24 h) | nur lesend |
| Interne Zeitserver eintragen | **ändert den Server:** trägt die internen Zeitserver ein und schaltet öffentliche Pools ab (chrony oder systemd-timesyncd); die alte Konfiguration bleibt als Sicherung liegen |
| hardened_malloc einrichten | **ändert den Server:** richtet die Heap-Härtung für Dienste wie sshd, rsyslog, chronyd und nginx ein; die Dienste starten neu, SSH-Sitzungen bleiben. Zurück mit `sudo /usr/local/sbin/hardened-malloc.sh --entfernen` |
| Anwendungskontrolle scharf schalten | **ändert den Server:** schaltet fapolicyd vom Beobachtungsmodus in den scharfen Modus. Bricht ab, wenn es in den letzten 7 Tagen mögliche Sperren gab. Zurück mit `sudo anwendungskontrolle beobachten` |
| Log-Weiterleitung: Antrag erzeugen | lädt den Log-Client von der Werkbank, erzeugt den Schlüssel auf dem Server und gibt den Zertifikatsantrag aus. Nach dem Signieren auf dem Log-Server gehen Journal, auditd und Container-Protokolle per TLS dorthin |
| Log-Weiterleitung: Status und Testmeldung | zeigt Ziel, Verbindung, Puffer und Zertifikat der Weiterleitung und schickt eine Testmeldung |

Befehle, die den Server ändern, fragen vor jedem ändernden Schritt nach.

![Agent installieren: Werkbank-Adresse eingesetzt, ändernde Schritte werden bestätigt](../screenshots/147-ssh-agent-installieren.png)

Mitgelieferte Befehle lassen sich wie eigene anpassen, anheften und **ausblenden**. Angepasste behält die Werkbank so, wie sie sind. Unveränderte zieht sie bei Updates der Werkbank von selbst nach. Unten auf der Seite unter **Mitgeliefert** steht der Stand je Befehl (*aktiv*, *angepasst*, *ausgeblendet*) mit **Wiederherstellen** bzw. **Original**.

![Mitgelieferter Befehl bearbeiten](../screenshots/146-ssh-schnellbefehl-mitgeliefert.png)

![Mitgelieferte Befehle](../screenshots/149-ssh-mitgelieferte-befehle.png)

::: tip
Steht ein Server unter *Sicherheit* als „ohne Bericht“, einmal *Härtungsprüfung laden, ausführen und melden* ausführen (oder *Patch-Agent neu laden*). Ab dann meldet er stündlich. *Patch-Agent installieren*, *neu laden* und die *Härtungsprüfung* richten auf einem frischen Server die CA-Kette der Werkbank selbst ein, wenn er ihr noch nicht vertraut, und verbinden sich ohne Web-Proxy direkt mit der Werkbank. Nach einem Zertifikatswechsel der Werkbank auf schon eingerichteten Servern *Patch-Agent auf neues Werkbank-Zertifikat umstellen* ausführen.
:::

![Werkbank-Zertifikat vertrauen](../screenshots/151-ssh-zertifikat-vertrauen.png)

## SSH auf mehreren Servern

Unter *Remote Access → SSH → Mehrere Server* läuft ein Befehl auf **bis zu 10 Servern gleichzeitig**, die Ausgaben stehen nebeneinander. Typisch: `df -h`, `systemctl --failed`, `dnf check-update`.

1. Vault entsperren (die SSH-Schlüssel liegen im Vault).
2. **Server wählen**: Kacheln anklicken (mindestens 2, höchstens 10). Die Suche filtert nach Name, IP, System und Schlagwort.
3. **Befehl**: einen eigenen **Schnellbefehl** „für alle Server“ wählen oder den Befehl eintippen. Mehrere Zeilen laufen nacheinander. Platzhalter wie die Werkbank-Adresse setzt die Werkbank ein; andere `{{Name}}` vor dem Start im Befehl ersetzen.
4. Eigenen **SSH-Schlüssel** und **Benutzer** wählen. *Nach dem Befehl abmelden* (Vorgabe) schließt jede Sitzung danach. Ausgeschaltet bleiben die Sitzungen offen, und man kann in jedem Fenster weitertippen.
5. **Auf N Servern ausführen** zeigt Befehl und Server noch einmal zur Kontrolle.

![Server und Befehl wählen](../screenshots/129-ssh-mehrere-auswahl.png)

![Vor dem Ausführen bestätigen](../screenshots/130-ssh-mehrere-bestaetigen.png)

Jeder Server bekommt eine **eigene, normale SSH-Sitzung**: gleicher Schlüssel aus dem Vault (nur eigene Schlüssel), Prüfung des Host-Schlüssels (ein unbekannter Server fragt im eigenen Fenster nach dem Fingerabdruck), verschlüsselte Aufzeichnung, Eintrag unter *SSH-Sitzungen*. Der Lauf selbst steht mit Befehl und Serverliste im **Protokoll** (`ssh.batch.run`). Der Status je Fenster zeigt *verbindet*, *läuft*, *fertig* oder *Fehler*; **Alle trennen** beendet alle offenen Sitzungen, **Neuer Lauf** führt zurück zur Auswahl (die Server bleiben gewählt).

![Ausgaben nebeneinander](../screenshots/131-ssh-mehrere-ausgaben.png)

::: warning
**Riskante Befehle** erkennt die Werkbank und verlangt zusätzlich das Häkchen **Ich habe Befehl und Server geprüft**. Dazu zählen Neustart oder Herunterfahren, Dienste stoppen oder neu starten, Pakete aktualisieren oder entfernen, rekursives Löschen sowie Änderungen an Benutzern, Firewall und Dateisystemen. Das gilt auch für Schnellbefehle mit *Vor dem Ausführen nachfragen*. Die Prüfung ist ein Schutz vor dem versehentlichen Klick, kein Sicherheitsfilter.
:::

![Riskanter Befehl](../screenshots/132-ssh-mehrere-riskant.png)

## Remotedesktop (RDP)

Windows-Server lassen sich direkt aus der Werkbank per Remotedesktop bedienen: ohne `mstsc`, ohne Kennwort zum Abtippen und ohne dass das Kennwort den Browser erreicht.

1. **Vault entsperren** (eigener Einmalcode), denn die Zugangsdaten liegen im Vault als eigener **RDP-Zugang**. Das ist ein Kennwort-Eintrag mit Benutzer (z. B. `ZSAN\adm-name` oder `Administrator`) und Kennwort, auf Wunsch einem Server zugeordnet.
2. **Server wählen:** Unter **Remote Access** den Reiter **RDP** öffnen. Die Seite zeigt alle Server, bei denen unter *Betriebssystem* „Windows“ steht (mit *auch andere Systeme* alle). **Verbinden** klicken. Denselben Dialog öffnet **Remotedesktop** im Steckbrief und in den Stammdaten eines Servers.
3. **Zugangsdaten wählen:** Dem Server zugeordnete stehen oben. Benutzer und Domäne prüfen. Steht im Vault `DOMÄNE\benutzer`, trennt die Werkbank beides von selbst.
4. **Zertifikat prüfen:** Die Werkbank holt das **TLS-Zertifikat** des Servers und zeigt es an. Beim ersten Mal den Fingerabdruck auf dem Server vergleichen (in PowerShell `Get-ChildItem 'Cert:\LocalMachine\Remote Desktop'`; die Spalte *Thumbprint* entspricht der Zeile *SHA-1*) und **Fingerabdruck stimmt** wählen. Danach gilt es fest. Zertifikate aus der internen PKI mit passendem Namen übernimmt die Werkbank ohne Rückfrage.
5. **Verbinden:** Der Bildschirm des Servers erscheint im Browser, die Auflösung passt sich dem Fenster an.

::: warning
Ein Kennwort, das einmal für RDP genutzt wurde, wird zum **eigenen RDP-Zugang**: Nur man selbst sieht und nutzt ihn, und das Kennwort ist im Vault **nicht mehr anzeigbar** (siehe *RDP-Zugänge* im Kapitel *Vault*). Der Dialog weist beim ersten Verbinden darauf hin. Zur Auswahl stehen nur eigene Einträge.
:::

![Remote Access, Reiter RDP: Windows-Server wählen](../screenshots/113-rdp-start.png)

![Remotedesktop aus den Stammdaten eines Servers starten](../screenshots/120-server-remotedesktop.png)

Favoriten (Stern) und **Anordnen** funktionieren wie auf der SSH-Seite. Ein Favorit erscheint auch dann, wenn er kein Windows-Server ist.

![Server anordnen und Favoriten](../screenshots/121-rdp-anordnen.png)

![Unbekanntes Zertifikat bestätigen](../screenshots/114-rdp-zertifikat.png)

![Verbinden mit bekanntem Zertifikat](../screenshots/115-rdp-verbinden.png)

![Remotedesktop im Browser](../screenshots/116-rdp-sitzung.png)

In der Sitzung:

* **Tastatur und Maus** wirken, sobald man ins Bild klickt (deutsche Tastaturbelegung). **Strg+Alt+Entf** schickt die Tastenkombination an den Server (die echte Kombination fängt der eigene Rechner ab).
* **Zwischenablage** (Symbol neben Strg+Alt+Entf): Text zum Server schicken und dort mit Strg+V einfügen. Was auf dem Server kopiert wird, erscheint in diesem Dialog und, sofern der Browser es erlaubt, direkt in der eigenen Zwischenablage. Dateien, Laufwerke, Drucker und Ton werden **nicht** übertragen.
* **Vollbild** über das Symbol mit den vier Ecken, zurück mit Esc.
* **Trennen** meldet nicht ab, sondern trennt nur (wie das Schließen von `mstsc`). Zum Abmelden im Startmenü *Abmelden* wählen. Nach 15 Minuten ohne Eingabe und spätestens nach 8 Stunden trennt die Werkbank von selbst (Vorgabe). Je Person sind höchstens 3 RDP-Sitzungen gleichzeitig offen.

![Zwischenablage](../screenshots/117-rdp-zwischenablage.png)

Hat sich das Zertifikat geändert, zeigt der Dialog alt und neu nebeneinander. Windows erneuert sein selbst signiertes RDP-Zertifikat von sich aus (etwa alle 6–12 Monate); dann den neuen Fingerabdruck auf dem Server prüfen und bestätigen. Alle Admins erhalten dazu eine Meldung in der Glocke. Ist der Wechsel nicht erklärbar, **nicht** bestätigen und die Informationssicherheitsbeauftragte oder den Informationssicherheitsbeauftragten (ISB) informieren.

::: warning
Jede Sitzung wird **aufgezeichnet** (nur das Bild, verschlüsselt, Vorgabe 180 Tage, siehe *Aufbewahrung der Aufzeichnungen*). Tastatureingaben, auch Kennwörter, werden nicht aufgezeichnet. Der rote Punkt *Aufzeichnung* oben weist darauf hin.
:::

# Vault (nur Admins)

Der Vault nimmt Geheimnisse auf, die bisher in Kennwortdateien, Mails oder auf Zetteln lagen: Kennwörter, TLS- und S/MIME-Zertifikate, SSH-Schlüssel und vertrauliche Notizen.

![Vault](../screenshots/09-tresor.png)

Der Hinweis oben zeigt, wie verschlüsselt wird:

* **Über OpenBao** (Normalfall): Der Schlüssel liegt nur in OpenBao, je Eintrag wird ein eigener Schlüssel abgeleitet.
* **Lokal** (Übergang): AES-256-GCM mit einer Schlüsseldatei außerhalb der Datenbank.
* **Vault versiegelt** (rot): Nach einem Neustart des Servers. Admins mit Schlüsselteil entsperren ihn direkt auf der Vault-Seite (siehe *Vault nach Neustart entsperren*).

::: note
**Vault und Dienststellen:** Die Trennung der Werkbank nach Dienststellen (Standorten) ist ausgeschaltet. Sind Admins aus der Zeit davor noch verschiedenen Dienststellen zugeordnet, sehen und nutzen sie im Vault weiterhin nur die Einträge ihrer Dienststellen. In einer neu installierten Werkbank sehen alle Admins alle Einträge, ausgenommen die persönlichen (SSH-Schlüssel und RDP-Zugänge). Die Regeln stehen im Rollen- und Berechtigungskonzept, Abschnitt *Vault nach Dienststellen*.
:::

## Vault entsperren

Auch nach der Anmeldung ist der Vault zunächst **gesperrt**. Er wird mit einem eigenen Einmalcode (TOTP) geöffnet, der unabhängig vom Anmeldecode ist.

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

Für den entsperrten Vault gilt:

* Er bleibt **10 Minuten** entsperrt (Vorgabe; der Betrieb kann 1 bis 60 Minuten einstellen). Die Restzeit steht oben neben den Knöpfen. Danach sperrt er sich von selbst.
* **Sperren** schließt ihn sofort (für alle eigenen Sitzungen).
* Die Entsperrung gilt nur für die aktuelle Anmeldung. Nach einer neuen Anmeldung oder an einem anderen Gerät ist ein neuer Code nötig.
* Jeder Code gilt nur einmal. Nach 5 falschen Codes ist das Entsperren 15 Minuten gesperrt.
* Neues Telefon oder App verloren: Eine **andere** Admin-Person setzt den Code unter **TOTP-Zugänge** zurück. Danach richtet man ihn beim nächsten Öffnen neu ein. Das eigene Konto kann man nicht selbst zurücksetzen.

![TOTP-Zugänge](../screenshots/26-tresor-totp-zugaenge.png)

Einrichten, Entsperren, Fehlversuche, Sperren und Zurücksetzen stehen im Protokoll.

## OpenBao einrichten

Solange OpenBao noch nicht eingerichtet ist, verschlüsselt der Vault mit einer lokalen Schlüsseldatei, und es gibt nichts zu versiegeln (der Knopf **Versiegeln** ist ausgegraut). Admins sehen dann auf der Vault-Seite die Karte **OpenBao einrichten**.

1. Mit den Personen absprechen, die die Schlüsselteile verwahren (Vorgabe: 5 Teile, 3 zum Entsperren nötig).
2. Zahlen prüfen, eigenen **Vault-Code** eingeben (falls eingerichtet) und bestätigen, dass die Teile jetzt sicher weitergegeben werden können.
3. **OpenBao jetzt einrichten**. Die Werkbank initialisiert und entsperrt OpenBao, legt Transit-Schlüssel, Rechte (auch zum Versiegeln) und ihre Zugangsdaten an und widerruft das Root-Token.
4. Die Schlüsselteile erscheinen **genau einmal**. Jeden Teil anzeigen oder kopieren, der verwahrenden Person übergeben (z. B. versiegelter Umschlag) und **übergeben** abhaken. Erst wenn alle abgehakt sind, schließt **Alle Teile übergeben – Anzeige schließen** die Anzeige. Die Werkbank speichert die Teile nicht.

![OpenBao einrichten](../screenshots/168-openbao-einrichten.png)

![Schlüsselteile einmal anzeigen](../screenshots/169-openbao-schluesselteile.png)

Danach werden neue Einträge über OpenBao verschlüsselt. Bestehende bleiben mit der lokalen Schlüsseldatei lesbar. Ein Neustart ist nicht nötig. **Versiegeln** ist sofort möglich.

![Nach der Einrichtung](../screenshots/170-openbao-eingerichtet.png)

* Nur Admins, nur mit Pflicht zum zweiten Faktor. Im Protokoll stehen `vault.openbao.init` und `vault.openbao.shares_distributed`, nie die Teile.
* Scheitert ein Schritt nach der Initialisierung, zeigt die Seite die Teile trotzdem (unbedingt verteilen!) und danach die Karte **OpenBao-Einrichtung abschließen**: Drei Admins geben dort ihre Teile ein, und die Werkbank holt die fehlenden Schritte nach. Dieselbe Karte erscheint, wenn OpenBao mit dem Skript eingerichtet wurde, die Werkbank aber keine Zugangsdaten hat.
* Alternativ auf dem Server: `sudo werkbank-ctl ./scripts/openbao-init.sh`.

## Vault nach Neustart entsperren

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
* Nur Admins sehen die Karte. Ohne Pflicht zum zweiten Faktor oder mit `VAULT_WEB_UNSEAL=0` geht es nur auf dem Server: `sudo werkbank-ctl ./scripts/openbao-unseal.sh`.
* Im Bastion-Cluster hat jeder Knoten ein eigenes OpenBao und wird nach seinem Neustart für sich entsperrt (siehe Betriebskonzept, Abschnitt *OpenBao entsperren*).

## Vault versiegeln

Bei Verdacht auf ein kompromittiertes Konto, vor Wartungsarbeiten oder auf Anweisung kann eine Admin-Person OpenBao sofort **versiegeln**. Danach geht nichts mehr, was Vault-Schlüssel braucht, bis drei Schlüsselverwahrende wieder entsperren (siehe *Vault nach Neustart entsperren*).

1. **Vault** öffnen (mit eigenem Vault-Code entsperrt) und oben **Versiegeln** wählen.
2. Der Dialog zeigt, was danach stillsteht, und wie viele SSH- und RDP-Sitzungen gerade laufen. Laufende Sitzungen bleiben verbunden. Neue Verbindungen mit Vault-Zugangsdaten gehen erst nach dem Entsperren. Sitzungen bei Bedarf vorher unter *Sicherheit → SSH-Sitzungen* bzw. *RDP-Sitzungen* beenden.
3. Einen **Grund** eintragen (steht im Protokoll und in der Glocke aller Admins), das Häkchen setzen und den eigenen **Vault-Code** aus der Authenticator-App eingeben.
4. **Jetzt versiegeln**. Die Seite zeigt sofort die Karte *Vault versiegelt* mit Name, Zeit und Grund.

![Vault versiegeln](../screenshots/162-vault-versiegeln.png)

![Von Hand versiegelt](../screenshots/164-vault-von-hand-versiegelt.png)

Solange der Vault versiegelt ist, sehen Admins auf jeder Seite einen roten Hinweis mit **Zum Entsperren**.

![Hinweis auf allen Seiten](../screenshots/165-hinweis-vault-versiegelt.png)

* Nur Admins, nur mit Pflicht zum zweiten Faktor (`REQUIRE_MFA=1`) und abschaltbar mit `VAULT_WEB_SEAL=0`. Falsche Codes zählen wie beim Entsperren (Sperre nach 5 Fehlversuchen).
* Beim Versiegeln enden alle Vault-Entsperrungen. Nach dem Entsperren von OpenBao gibt jede Person wieder ihren Vault-Code ein.

### Einmalig: Recht zum Versiegeln einrichten

Erscheint im Dialog *Die Werkbank darf OpenBao noch nicht versiegeln*, fehlt in OpenBao noch das Recht dazu. Es wird einmalig direkt im Dialog eingerichtet, mit drei Schlüsselverwahrenden (wie beim Entsperren):

1. Eine Admin-Person öffnet **Vault → Versiegeln** und wählt **Einrichten beginnen**.
2. Sie gibt ihren Schlüsselteil ein. Die beiden anderen öffnen an ihrem Rechner ebenfalls **Vault → Versiegeln** und geben je ihren Teil ein. Fortschritt und Namen aktualisieren sich von selbst. Je Konto zählt ein Teil.
3. Nach dem dritten Teil richtet die Werkbank das Recht ein und widerruft das dafür erzeugte Root-Token sofort. Der Dialog zeigt danach die normale Versiegeln-Ansicht, alle Admins bekommen eine Meldung in der Glocke.

![Recht fehlt noch](../screenshots/163-vault-versiegeln-ohne-recht.png)

![Teile eingeben](../screenshots/166-siegelrecht-teile-eingeben.png)

* **Vorgang verwerfen** bricht ab. Ein falscher Teil verwirft den Vorgang ebenfalls. Läuft in OpenBao schon ein anderer Vorgang (z. B. vom Skript auf dem Server), bietet der Dialog **Verwerfen und neu beginnen** an.
* Die Teile werden weder gespeichert noch protokolliert. Im Protokoll steht, wer wann einen Teil eingegeben hat und dass das Recht eingerichtet wurde.
* Alternativ auf dem Server: `sudo werkbank-ctl ./scripts/openbao-seal-recht.sh`.

## Eintrag anlegen

**Neuer Eintrag** und dann die Art wählen:

| Art | Geheimer Inhalt | Öffentlich sichtbar |
|---|---|---|
| **Kennwort** | Kennwort | Name, Benutzer, URL/Host, Server, Schlagwörter |
| **TLS** | PKCS#12 (`.p12`/`.pfx`) mit Kennwort, oder Zertifikat und privater Schlüssel als PEM | Betreff, Aussteller, Seriennummer, Fingerabdruck, Ablaufdatum, SAN |
| **S/MIME** | wie TLS | wie TLS, zusätzlich E-Mail-Adresse |
| **SSH** | privater Schlüssel (OpenSSH oder PEM; RSA, ECDSA, Ed25519), optional Passphrase | Name, Benutzer, Server; über *Öffentlichen Schlüssel anzeigen* öffentlicher Schlüssel und SHA-256-Fingerabdruck |
| **Notiz** | Freitext (z. B. Wiederanlaufreihenfolge) | Name, Schlagwörter |

**SSH-Schlüssel gehören der Person, die sie hochgeladen hat.** Nur sie kann sie im SSH-Terminal auswählen und nutzen. Andere Admins sehen den Eintrag (Name, Server, wem er gehört, öffentlicher Schlüssel) und können ihn löschen, aber nicht nutzen. Wird das Konto der Person gelöscht, löscht die Werkbank ihre SSH-Schlüssel mit. Ältere Schlüssel ohne Besitz ordnet die Werkbank über den Anmeldenamen zu. Lässt sich niemand zuordnen, ist der Schlüssel für niemanden nutzbar und muss neu hochgeladen werden.

**Private SSH-Schlüssel sind nach dem Speichern nicht mehr abrufbar**, auch nicht für Admins und auch nicht über die Schnittstelle. Nur das SSH-Terminal nutzt sie intern. *Anzeigen* liefert bei SSH-Einträgen den öffentlichen Schlüssel (zum Eintragen in `authorized_keys`) und den Fingerabdruck. Wer den privaten Schlüssel woanders braucht, muss ihn dort aus der Originalquelle einspielen oder einen neuen Schlüssel erzeugen. Beim Speichern prüft die Werkbank, ob der Schlüssel lesbar ist (bei PEM mit Passphrase muss sie stimmen).

![SSH-Eintrag: nur öffentlicher Schlüssel](../screenshots/111-vault-ssh-oeffentlich.png)

### RDP-Zugänge

Jede Person hat eigene RDP-Zugänge für ihre Windows-Konten. Ein Kennwort-Eintrag wird zum **RDP-Zugang**, wenn man ihn beim Anlegen als *Mein RDP-Zugang* markiert, mit **Als meinen RDP-Zugang sperren** umstellt (nur bei selbst angelegten Einträgen) oder zum ersten Mal für RDP nutzt. Danach gilt:

* Nur diese Person **sieht** den Eintrag (Vault-Liste, Suche, Server-Dialog) und kann ihn für RDP **nutzen**. Anderen Admins bleibt er verborgen.
* Das Kennwort ist **nicht mehr anzeigbar**, auch nicht für die Person selbst und nicht über die Schnittstelle. Nur das RDP-Gateway bekommt es beim Verbinden.
* Die Sperre lässt sich nicht aufheben. Ein neues Kennwort lässt sich über *Bearbeiten* setzen; es bleibt unsichtbar.
* Im RDP-Dialog stehen nur eigene RDP-Zugänge und selbst angelegte Kennwörter zur Auswahl.
* Wird das Konto einer Person gelöscht, löscht die Werkbank ihre RDP-Zugänge mit.

Ältere RDP-Zugänge ohne Besitz ordnet die Werkbank der Person zu, die sie angelegt hat, spätestens bei deren nächster Anmeldung. Bis dahin sehen alle Admins sie als *RDP-Zugang ohne Besitz*.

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

* **alt**: seit mehr als 180 Tagen nicht geändert (Frist einstellbar, `VAULT_PASSWORD_MAX_DAYS`). Maßgeblich ist, wann das **Kennwort** zuletzt gesetzt wurde, nicht, wann Name oder Beschreibung geändert wurden. Der Eintrag zeigt das Datum unter *Kennwort gesetzt*.
* **mehrfach**: dasselbe Kennwort steht in mehreren Einträgen.

Betroffene Einträge tragen die Markierung *N T. alt* bzw. *mehrfach (N×)*; **Nur diese zeigen** filtert die Liste darauf. Ein neues Kennwort über **Bearbeiten** setzen, danach verschwinden die Markierungen.

![Vault-Hygiene](../screenshots/128-vault-hygiene.png)

Für den Vergleich zeigt die Werkbank **kein Kennwort an**: Sie bildet auf dem Server einen geheimen Fingerabdruck (HMAC) je Kennwort und vergleicht nur diese. **RDP-Zugänge anderer Personen** zählen nicht mit. Sonst ließe sich über „mehrfach“ auf ein fremdes, nicht anzeigbares Kennwort schließen. Eigene RDP-Zugänge werden mitgeprüft. SSH-Schlüssel, Zertifikate und Notizen sind keine Kennwörter und werden nicht geprüft. Jede Prüfung steht im Protokoll (`vault.hygiene.check`).

## Zertifikats-Ablauf

**Zertifikats-Ablauf** (Knopf oben im Vault, Link im Ablauf-Hinweis, Abschnitt im Server-Steckbrief) listet **alle bekannten Zertifikate** sortiert nach Ablaufdatum:

* Zertifikate im **Vault** (TLS und S/MIME),
* Zertifikate, die eine **TLS-Prüfung** (Uptime-Monitor) zuletzt gesehen hat,
* bestätigte **RDP-Zertifikate** der Windows-Server.

Die Kacheln zählen *abgelaufen*, *≤ 7 Tage*, *8–14 Tage*, *15–30 Tage* und *länger gültig*. Filter: Zeitraum (30 Tage, 90 Tage, alle), Quelle und Suche. Ein Klick auf den Namen führt zum Vault-Eintrag, zum Monitor bzw. zum Server. Die Seite zeigt nur öffentliche Zertifikatsdaten und braucht deshalb keine Vault-Entsperrung. Anderen Rollen können Admins sie zum Lesen freigeben. Sie erscheint dort als eigener Menüpunkt **Zertifikate**.

![Zertifikats-Ablauf](../screenshots/127-zertifikats-ablauf.png)

Die **Glocke** warnt **30, 14 und 7 Tage** vor Ablauf und nach dem Ablauf, je Zertifikat und Stufe einmal.

## Zertifikat automatisch ausrollen

Die Werkbank rollt TLS-Zertifikate aus dem Vault **selbst** aus: auf sich selbst und auf das Service-Portal.

**Bei der Erneuerung:** einen neuen Vault-Eintrag **TLS** anlegen und die `.p12`-Datei (mit privatem Schlüssel und Kette) hochladen. Mehr ist nicht nötig. Die Werkbank prüft, für welches Ziel das Zertifikat gilt (Hostname im Zertifikat), und rollt es dort aus, wenn es länger gültig ist als das bisherige. Die Meldung nach dem Speichern nennt die Ziele, das Ergebnis kommt in die **Glocke**.

![Neues Zertifikat wird automatisch ausgerollt](../screenshots/158-zertifikat-hochgeladen-ausrollen.png)

Je Ziel läuft das so ab:

1. Zertifikat und Schlüssel werden im Backend entschlüsselt und wie beim Upload geprüft (Schlüssel passt, Hostname, Laufzeit, Schlüsselstärke, Verwendungszweck *TLS-Server*).
2. **Werkbank:** Ablage im Volume `tls`, der Proxy übernimmt es nach `nginx -t` in wenigen Sekunden. **Service-Portal:** Übergabe per HTTPS an das Portal (angemeldet mit dem Keycloak-Dienstkonto der Werkbank, nur von ihrer IP); das Portal prüft noch einmal und installiert es.
3. Die Werkbank baut eine TLS-Verbindung zum Ziel auf und vergleicht den Fingerabdruck. Erst dann gilt es als **ausgerollt**.
4. Kommt das neue Zertifikat innerhalb von 2 Minuten nicht an, wird **automatisch zurückgerollt** (Werkbank: vorheriger Stand, Portal: vorheriges Zertifikat aus dem Vault).

Im Vault-Eintrag zeigt **Automatisch ausrollen**, auf welche Ziele das Zertifikat geht und mit welchem Ergebnis. Dort lässt sich ein Ziel auch von Hand an- oder abwählen (z. B. ein Wildcard-Zertifikat für beide). Ein Ziel hat immer genau ein Zertifikat. Wählt man ein anderes, wird das bisherige abgelöst.

![Ziele im Vault-Eintrag](../screenshots/157-vault-automatisch-ausrollen.png)

Die Übersicht steht unter **Einstellungen → Zertifikat** (ohne Vault-Entsperrung lesbar): je Ziel das zugewiesene Zertifikat, das letzte Ergebnis mit Hinweis, **Erneut ausrollen** und **Zurückrollen** (auf das Zertifikat vor dem letzten Ausrollen, solange es noch im Vault liegt) sowie der **Verlauf**. Ausrollen und Zurückrollen brauchen den entsperrten Vault. Jeder Vorgang steht im Protokoll (`cert.rollout.*`), Schlüssel und Kennwörter nie.

![Übersicht Ausrollen](../screenshots/156-zertifikat-ausrollen.png)

![Ausrollen läuft](../screenshots/159-zertifikat-ausrollen-laeuft.png)

| Ergebnis | Bedeutung |
|---|---|
| *ausgerollt* | Ziel liefert das neue Zertifikat aus (per TLS-Handshake geprüft). |
| *zurückgerollt* | Das neue Zertifikat kam nicht an. Der vorherige Stand ist wieder aktiv. Hinweis lesen (z. B. Proxy-Log des Ziels). |
| *fehlgeschlagen* | Zertifikat passt nicht (Hostname, Laufzeit …) oder das Ziel war nicht erreichbar. Am Ziel hat sich nichts geändert. |
| *wartet auf Abholung* | Im Portal ist der Empfang nicht eingeschaltet. Ein Portal mit alter Einstellung holt es selbst ab. Abhilfe: auf dem Portal-Server `./scripts/werkbank-kopplung.sh --zertifikat`. |

**Verbindung prüfen** (beim Service-Portal) testet ohne Zertifikat Schritt für Schritt: Token der Werkbank von Keycloak, Anmeldung und IP-Freigabe am Empfang des Portals, TLS-Verbindung zum Portal. Jeder Schritt nennt bei einem Fehler die Ursache und den Befehl zur Abhilfe.

![Verbindung zum Portal prüfen](../screenshots/160-portal-verbindung-pruefen.png)

Ein älteres oder gleich lange gültiges Zertifikat wird nie von selbst ausgerollt, nur von Hand über die Ziele im Eintrag. Der Betrieb kann die Automatik mit `CERT_AUTO_ROLLOUT=0` abschalten.

## Zertifikat an Personen ohne Konto bereitstellen

Für Dienstleister oder Kolleginnen und Kollegen ohne Werkbank-Zugang: Zertifikat öffnen und **Bereitstellen** wählen.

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

# Bastion

Unter **Bastion** liegen die Verwaltungsoberflächen des Management-Netzes als Kacheln, zum Beispiel vCenter, ISP, ISP Plus und Proxy. Sie laufen über den **vCenter-Bastion**, einen eigenen Server, der den Zugriff selbst prüft. Der Menüpunkt erscheint nur, wenn für das eigene Konto mindestens eine Oberfläche freigegeben ist, und zeigt nur die freigegebenen.

![Bastion](../screenshots/234-bastion.png)

1. Kachel anklicken. Die Oberfläche öffnet sich in einem **neuen Tab**.
2. Am vCenter-Bastion mit Kennwort und zweitem Faktor anmelden.
3. Danach in der Oberfläche selbst wie gewohnt anmelden.

Schneller geht es über die Suche (**Strg+K**): *vcenter*, *isp* oder *squid* eingeben und mit Enter öffnen.

Freigaben vergeben Admins je Person unter *Einstellungen → Nutzer* (siehe *Oberflächen am vCenter-Bastion*) oder für alle Personen einer Rolle unter *Einstellungen → Rollen* (siehe *Bastion je Rolle*).

# Sicherheit (nur Admins)

Der Menüpunkt **Sicherheit** bündelt die Nachweise über alle Server und Konten in sieben Reitern: **Server-Härtung**, **Patch-Stand**, **Anmeldungen**, **Zugriffsprüfung**, **Honeypot**, **SSH-Sitzungen** und **RDP-Sitzungen**. Er ist nur für Admins und lässt sich unter *Einstellungen → Rollen* nicht freigeben. Oben rechts führt **Zertifikats-Ablauf** zur Ablaufübersicht.

Die Daten zu Härtung, Patch-Stand, Anmeldungen und Honeypot-Datei liefert der **Patch-Agent**, ein kleines Skript auf jedem Server, das stündlich meldet (Einrichtung siehe *Patch-Stand*).

## Server-Härtung

Der Reiter **Server-Härtung** zeigt je Server das Ergebnis der Härtungsprüfung in Prozent, die Zahl der Abweichungen, Hinweise und bewusst nicht umgesetzten Maßnahmen, das Alter des Berichts und die Anmeldungen der letzten 24 Stunden. Den Bericht schickt der Patch-Agent bei jedem Lauf mit:

* **Server mit der BSI-Härtung** (`harden.sh`, z. B. Werkbank- und Portal-Server) melden den Bericht von `security-report.sh`.
* **Alle anderen Linux-Server** (z. B. Ubuntu) führen die **Härtungsprüfung** `werkbank-security-check` aus. Sie liest nur und ist an SYS.1.3 und TR-02102-4 angelehnt: SSH-Vorgaben und -Algorithmen, Paketfilter, Netz-Kernelparameter, automatische Updates, Neustart, auditd, Journal, Konten und sudo, SELinux/AppArmor, Kernel-Schutz, `/tmp`, Zeit, Plattenplatz, Fehlanmeldungen. Eingerichtet wird sie mit dem Schnellbefehl *Härtungsprüfung laden, ausführen und melden*, mit *Patch-Agent neu laden* oder von selbst bei *Patch-Agent installieren*.

Gibt es einen Bericht von `harden.sh`, hat dieser Vorrang. Server ohne beides stehen als *ohne Bericht*. Windows-Server melden nur den Patch-Stand.

::: note
Die Härtungsprüfung **ändert nichts** am Server. Das eigentliche Härten mit `harden.sh` ist auf Werkbank- und Portal-Server zugeschnitten (rootless Podman, eigene Firewall-Zone, Portweiterleitung) und wird deshalb nicht per Schnellbefehl auf beliebige Server verteilt.
:::

![Härtung aller Server](../screenshots/133-sicherheit-haertung-alle.png)

* Ein Klick auf den Servernamen öffnet alle Prüfungen dieses Servers, gefiltert nach *Abweichungen & Hinweise*. Dort gibt es den Export wie unter *Einstellungen → Härtung*: **PDF / Drucken**, **CSV** und **JSON**.
* **Jede Prüfung lässt sich aufklappen** (auch unter *Einstellungen → Härtung*): **Ist / Befund** (was der Server gemeldet hat, bei SSH der wirksame Wert aus `sshd -T`), **Bezug** (BSI-Baustein bzw. TR-02102, z. B. *SYS.1.3.A8*), **Warum** die Vorgabe wichtig ist und **Behebung** mit dem konkreten Befehl bzw. der Einstellung (Kopieren-Knopf). *Alle aufklappen* öffnet alles, die Suche findet Prüfungen auch nach Bezug oder Befehl. Die Erläuterungen kommen aus der Werkbank, gelten also sofort für alle Server, auch mit älterem Agent. Im **PDF** stehen bei Abweichungen und Hinweisen Befund, Warum und Behebung, bei allen Prüfungen der Bezug; die **CSV** hat die Spalten *Bezug*, *Warum* und *Behebung*.
* **PDF alle Server** erzeugt einen Bericht mit der Übersichtstabelle und für jeden Server den Abweichungen, Hinweisen und bewusst nicht umgesetzten Maßnahmen samt Begründung, mit Unterschriftszeile.
* Meldet ein Server Abweichungen, kommt ein Hinweis in die **Glocke** (je Server und Tag einmal, erneut, wenn sich die Zahl ändert).
* **Heap-Härtung:** Die Spalte zeigt je Server, ob GrapheneOS **hardened_malloc** läuft: *aktiv 5/5* (alle Dienste und Container), *teilweise* (ein Dienst noch nicht neu gestartet oder ein altes Container-Image), *fehlt*, *bewusst aus*. In den Prüfungen eines Servers steht darüber ein eigener Kasten mit jedem Dienst (sshd, chronyd, rsyslog, nginx, Patroni, Wazuh …) und den Containern. Im PDF steht der Stand in der Zusammenfassung. Auf Servern ohne `harden.sh` richtet der Schnellbefehl **hardened_malloc einrichten** (Kategorie *Härtung einstellen*) sie ein.

![Härtung eines Servers](../screenshots/134-sicherheit-haertung-server.png)

![Heap-Härtung je Server](../screenshots/230-heap-haertung.png)

![Aufgeklappte Prüfung mit Bezug, Warum und Behebung](../screenshots/144-haertung-pruefung-details.png)

::: tip
Steht ein Server als *ohne Bericht* da, obwohl er den Patch-Stand meldet, läuft dort ein älterer Agent oder die Härtungsprüfung fehlt. Der Schnellbefehl *Patch-Agent neu laden* holt beides nach. Das Token bleibt gültig.
:::

## Patch-Stand

Der Reiter **Patch-Stand** zeigt für jeden Server, wie aktuell er ist. Die Daten liefert ein kleiner **Patch-Agent** auf dem Server (Linux: dnf, apt, zypper; Windows: Windows Update), der stündlich meldet:

* offene Updates und davon **Sicherheitsupdates** (mit Paketliste: installierte und verfügbare Version),
* ob ein **Neustart nötig** ist (z. B. neuer Kernel installiert, aber alter läuft),
* laufender und installierter Kernel, Laufzeit, letzte Aktualisierung.

Oben stehen die Zähler *Sicherheitsupdates*, *Neustart nötig*, *Meldet nicht* und *Aktuell*; der Filter *Handlungsbedarf* zeigt nur Server mit offenen Sicherheitsupdates, Neustartbedarf oder ohne Meldung. Ein Klick öffnet die Details mit allen offenen Paketen.

![Patch-Stand](../screenshots/139-sicherheit-patch-stand.png)

**Ausführliche Details.** Der Dialog eines Servers zeigt zusätzlich:

| Angabe | Woher (Linux / Windows) |
|---|---|
| **Hinweis** je Paket (z. B. `ALSA-2026:1234`, `RHSA-2026:1234`, `FEDORA-2026-…`) und **Schweregrad** *Kritisch / Wichtig / Mittel / Niedrig* | `dnf updateinfo` bzw. `dnf advisory` / MSRC-Schweregrad |
| **CVEs**, die das Update behebt (Zähler oben, je Paket die ersten zwei, alle beim Überfahren) | `dnf … --with-cve` / Windows Update |
| **Quelle** je Paket (Repository bzw. Update-Kategorie, Windows: Titel des Updates) | dnf, apt, zypper / Windows Update |
| **Grund für den Neustart** (neuer Kernel, seit dem Start aktualisierte Kernbibliotheken, verlangende Pakete) | `needs-restarting -r`, `/var/run/reboot-required.pkgs` / Registry |
| **Dienste neu starten**: laufen noch mit alten Bibliotheken, ein Neustart des Dienstes genügt | `needs-restarting -s`, `needrestart`, `zypper ps` |
| **Automatische Updates** (z. B. *dnf5-automatic, security, installiert*, *unattended-upgrades*, WSUS-Richtlinie) | Timer bzw. Konfiguration / Richtlinie |
| **Installierte Kernel**, **Paketquellen**, **Update-Verlauf** (Pakete je Tag, letzte 10 Tage mit Änderungen) | RPM-Datenbank, `dpkg.log` / Update-Verlauf |

Die Pakete sind nach Schweregrad sortiert und lassen sich als **CSV** speichern, z. B. für ein Change-Ticket. Bei mehr als zwölf Paketen erscheint über der Liste ein Suchfeld (Paket, Quelle, Hinweis, CVE). Agenten vor Version 1.3 melden nur die Grundangaben; der Dialog sagt dann, dass sich ein Update lohnt (Schnellbefehl *Patch-Agent neu laden*). Für apt gibt es Quelle, Neustart-Grund, Dienste und Verlauf, aber keine Hinweise und CVEs (die liefert apt ohne Zusatzdienste nicht).

![Patch-Stand: Details eines Servers](../screenshots/143-patch-stand-details.png)

**Agent einrichten (Admins):** Server öffnen → **Agent einrichten**. Bequemer im SSH-Terminal mit dem Schnellbefehl *Patch-Agent installieren* (siehe *Schnellbefehle*), dann nur das Token einfügen. Die Werkbank erzeugt ein Token und zeigt es **einmalig** zusammen mit den Befehlen für Linux bzw. Windows an. Die Befehle laden das Skript von der Werkbank, legen das Token geschützt ab (Linux `/etc/werkbank-agent/token` mit Rechten 0600, Windows nur für SYSTEM und Administratoren) und richten den stündlichen Timer bzw. die Aufgabe ein. **Token erneuern** macht das alte sofort ungültig, **Token widerrufen** stoppt die Meldungen.

![Agent einrichten](../screenshots/84-patch-agent-einrichten.png)

**Per SSH einrichten (Linux, Admins):** Statt die Befehle abzutippen, im Patch-Dialog **Per SSH einrichten** wählen. Der Knopf steht da, solange der Server noch kein Token hat (nach **Token widerrufen** wieder); direkt nach **Token erneuern** gibt es ihn im Token-Kasten. Die Werkbank erzeugt das Token, öffnet den SSH-Verbindungsdialog für diesen Server und schlägt nach dem Verbinden die Einrichtung vor: zuerst *Werkbank-Zertifikat vertrauen* (nimmt die CA-Kette des Werkbank-Zertifikats auf, Prüfsumme wird automatisch verglichen; solange die Werkbank noch ihr vorläufiges selbstsigniertes Zertifikat nutzt, stattdessen dieses), dann *Patch-Agent installieren*. Nach **Einrichten** laufen die Befehle in der Sitzung; fragt `sudo` nach dem Kennwort, dieses im Terminal eingeben. Das Token tippt die Werkbank selbst ein, sobald der Server unsichtbar danach fragt. Es steht nicht im Befehl, nicht in der Shell-History und nicht in der Aufzeichnung und bleibt nur bis zu 15 Minuten im geöffneten Browser-Tab. Ist der Vault gesperrt, geht es nach dem Entsperren automatisch weiter.

![Per SSH einrichten](../screenshots/153-patch-per-ssh-einrichten.png)

![Einrichtung im Terminal bestätigen](../screenshots/154-ssh-agent-einrichten-dialog.png)

![Agent eingerichtet](../screenshots/155-ssh-agent-eingerichtet.png)

Aus welchen Netzen Agenten melden dürfen, legt der Betrieb fest. Auf Wunsch nimmt die Werkbank Meldungen nur von der **im Inventar hinterlegten IP-Adresse** des Servers an; in der Vorgabe ist das ausgeschaltet. Die Glocke meldet Sicherheitsupdates, die länger als 7 Tage offen sind, nötige Neustarts und Server, die seit 48 Stunden nicht gemeldet haben. Alle Werte sind einstellbar (siehe Installationsanleitung, Anhang B).

## Anmeldungen

Der Reiter **Anmeldungen** zeigt die Anmeldeereignisse, die der Agent aus dem Journal des Servers liest:

* **SSH fehlgeschlagen:** falsches Kennwort, unbekanntes Konto oder abgebrochene Anmeldung mit falschem Schlüssel,
* **sudo fehlgeschlagen:** sudo mit falschem Kennwort abgebrochen,
* **SSH angemeldet:** erfolgreiche Anmeldung, mit Hinweis *außerhalb der Arbeitszeit*.

Gespeichert werden nur Zeitpunkt, Art, Konto und Quell-IP, **nie Kennwörter oder Befehle**. Filter: Server, Art, Zeitraum (24 Stunden bis 90 Tage) und Konto. Ein Klick auf Server oder Konto filtert danach. Oben stehen die häufigsten Quellen von Fehlversuchen mit den versuchten Konten.

![Anmeldungen](../screenshots/135-sicherheit-anmeldungen.png)

Die **Glocke** meldet

* eine **Häufung**: 10 oder mehr Fehlversuche in 15 Minuten auf einem Server (je Server und Stunde einmal),
* jedes fehlgeschlagene **sudo** (je Server, Konto und Tag einmal),
* eine **SSH-Anmeldung außerhalb der Arbeitszeit** (Vorgabe Mo–Fr 6–20 Uhr; je Server, Konto und Tag einmal).

![Hinweis in der Glocke](../screenshots/137-glocke-anmeldungen.png)

Schwellen, Arbeitszeit und Aufbewahrung (Vorgabe 180 Tage) stellt der Betrieb ein (siehe Installationsanleitung, Anhang B).

## Zugriffsprüfung

Einmal im Quartal wird geprüft, ob alle Personen ihre Zugänge noch brauchen (Zugriffsüberprüfung). Ist für das laufende Quartal noch keine Überprüfung angelegt, erinnert die Glocke daran.

1. Im Reiter **Zugriffsprüfung** die **Überprüfung starten**. Die Werkbank liest aus Keycloak, wer in welcher Gruppe ist und welche Rolle hat: **Werkbank** (Gruppen und Rollen `werkbank-…`), **Bastion** (Oberflächen am vCenter-Bastion, Gruppen `/Bastion/…`), **Service-Portal** (übrige Gruppen und Rollen im gemeinsamen Realm) und **Keycloak** selbst (Adminrechte wie `realm-admin`, `manage-users`). Je Person steht eine Zeile mit allen Zugängen.
2. Je Person **bleibt** oder **entziehen** ankreuzen, bei *entziehen* den Grund als Bemerkung eintragen. Gespeichert wird sofort, mit Name und Zeitpunkt. Der Filter *Offen* zeigt, was noch fehlt.
3. **Abschließen**, sobald alle entschieden sind. Danach ist die Liste nicht mehr änderbar.
4. **PDF / Drucken** erzeugt den Nachweis mit Ankreuzfeldern, Bemerkungen, den Rechten der Werkbank-Rollen (Seiten, Werkzeuge und Bastion) und Unterschriftszeilen für Prüfer und Leitung.

![Zugriffsüberprüfung](../screenshots/136-zugriffspruefung.png)

Die Werkbank **ändert dabei nichts selbst**. Entzüge setzen Admins von Hand um: Werkbank-Zugänge und Oberflächen am vCenter-Bastion unter *Einstellungen → Nutzer*, Portal-Rollen im Portal bzw. in Keycloak. Die Liste ist eine Momentaufnahme beim Anlegen. Jede Entscheidung steht im Protokoll (`access_review.*`).

::: note
Die Überprüfung braucht die Nutzerverwaltung (Keycloak-Client `werkbank-admin-api`). Fehlt dem Client ein Recht, z. B. zum Lesen der Keycloak-Adminrollen, steht das als Hinweis über der Liste und im PDF.
:::

## Honeypot

Honeypots sind Lockmittel, die niemand im normalen Betrieb berührt. Wer sie anfasst, ist sehr wahrscheinlich ein Angreifer, der nach Zugangsdaten sucht. Der Reiter **Honeypot** hat vier Bereiche:

* **Treffer:** jede Benutzung eines Honeypots, mit Verlauf, Filtern und Details.
* **Honeypots:** ausgelegte Konten und Vault-Einträge.
* **Server:** wo die Honeypot-Datei aktiv ist und wo noch etwas fehlt.
* **Einstellungen:** Alarm, Erinnerung, Aufbewahrung und Ausnahmen.

![Honeypot-Treffer mit Verlauf und Häufungen](../screenshots/244-honeypot-treffer.png)

### Treffer ansehen und bewerten

Jeder neue Treffer meldet sich in der Glocke aller Admins („ALARM …“). Ein Klick darauf öffnet ihn direkt. Zugriffe auf den Servern meldet der Patch-Agent stündlich, Treffer im Vault erscheinen sofort.

Die Liste zeigt zuerst alles, was noch offen ist. Zeitraum, Stand, Art und Server lassen sich eingrenzen, die Suche findet Server, Konto, Quell-IP, Programm und Notiz. Ein Klick auf eine häufige Quelle, einen Server oder ein Konto filtert danach. **CSV** lädt die gefilterte Liste herunter.

**Details** zeigt zu einem Treffer Datei, Programm und Konto, dazu die Anmeldungen im Umfeld und verwandte Treffer. Zugriffe auf die Honeypot-Datei haben keine eigene Quell-IP. Die Werkbank nennt dann die Adresse der letzten SSH-Anmeldung desselben Kontos als *vermutlich*.

![Ein Treffer mit Umfeld und Bewertung](../screenshots/245-honeypot-details.png)

Nach der Klärung den Treffer bewerten: **Eigener Test**, **Harmlos** oder **Vorfall**, dazu eine Notiz. Mehrere Treffer lassen sich ankreuzen und zusammen bewerten. Name und Zeit werden vermerkt, **Wieder öffnen** macht die Bewertung rückgängig. Löschen lassen sich Treffer nicht.

### Honeypots auslegen und pausieren

* **Konto:** Jeder Anmeldeversuch mit diesem Namen an einem Server ist ein Treffer. `svc-sicherung` ist schon angelegt.
* **Vault-Eintrag:** Anzeigen, Herunterladen, Bereitstellen oder Nutzen für SSH/RDP ist ein Treffer. Den Eintrag unauffällig benennen (z. B. „Altes Sicherungskonto Fileserver“) und ohne echtes Kennwort anlegen.
* **Honeypot-Datei:** Auf jedem gehärteten Linux-Server liegt unter `/root` eine Datei mit einem erfundenen Zugang. Jeder Zugriff ist ein Treffer. Gemeldet wird er vom Patch-Agent ab Version 1.4. Konto und Pfad legt der Server fest, die Befehle dafür stehen auf der Seite.

Unter **Bearbeiten** lässt sich ein Honeypot pausieren, auf Wunsch mit Enddatum. Solange zählt eine Benutzung nicht als Treffer.

**Bitte keine Honeypots selbst öffnen.** Auch Admins lösen den Alarm aus. Wie auf einen Treffer zu reagieren ist, steht im Informationssicherheitskonzept, Abschnitt *Sicherheitsvorfälle* (Playbook *Honeypot-Alarm*).

### Einstellungen und Ausnahmen

* **Alarm in der Glocke** je Art ein- und ausschalten. Treffer werden in jedem Fall gespeichert.
* **Gleiche Treffer zusammenfassen**, damit eine Serie von Versuchen die Glocke nicht füllt.
* **An offene Treffer erinnern**, danach einmal täglich.
* **Treffer aufbewahren** (Vorgabe ein Jahr). Eine kürzere Frist löscht ältere Treffer endgültig.
* **Ausnahmen** für bekannte Zugriffe wie Backup, Virenscanner oder Schwachstellen-Scan: für die Datei nach Programm oder Konto, für Honeypot-Konten nach Quell-IP oder Netz, jeweils für einen oder alle Server und auf Wunsch befristet. Der Treffer wird gespeichert, löst aber keinen Alarm aus. Für den Vault gibt es keine Ausnahmen.

Eine **erfolgreiche** Anmeldung mit einem Honeypot-Konto löst immer einen Alarm aus, unabhängig von Ausnahmen und Einstellungen.

![Einstellungen und Ausnahmen](../screenshots/246-honeypot-einstellungen.png)

## Log-Server

Der Reiter **Log-Server** zeigt den zentralen Log-Server und durchsucht die Protokolle aller Server, die dorthin senden. Er liest nur. Server anbinden, sperren oder Protokolle löschen geht weiterhin nur auf dem Log-Server selbst.

![Log-Server durchsuchen](../screenshots/250-log-server-suche.png)

**Anlass.** Beim Öffnen fragt die Werkbank einmal nach dem Anlass (Störung, Sicherheitsvorfall, regelmäßige Prüfung, dazu freiwillig ein Ticket oder Stichwort). Er gilt 15 Minuten für alle drei Ansichten: *Suche*, *Server* und *Siegelkette*. Vorher zeigt die Seite auch keine Kennzahlen und Warnungen. Jedes Öffnen, jede Suche, jeder Blick auf das Umfeld einer Meldung und jeder Export steht mit Person, Anlass und Suchtext im Protokoll der Werkbank **und** auf dem Log-Server.

**Suche** durchsucht die Protokolle:

* **Suchtext:** Konto, IP-Adresse, Programm oder Text. Mehrere Wörter müssen alle vorkommen, Groß- und Kleinschreibung ist egal. Sonderzeichen werden wörtlich gesucht.
* **Eingrenzen:** ein Server, die letzten 24 Stunden, 7 oder 30 Tage, ab Warnung oder nur Fehler. Ein Klick auf eine Säule im Diagramm zeigt nur diese Stunde oder diesen Tag.
* **Schnellsuchen:** fehlgeschlagene Anmeldungen, sudo-Befehle, ausgefallene Dienste und *Wer hat gesucht?*.
* **Meldung im Detail:** Ein Klick auf eine Zeile zeigt die Originalzeile und fünf Meldungen davor und danach vom selben Server.
* **CSV:** lädt die neuesten 5.000 Treffer herunter. Die Datei enthält personenbezogene Daten und gehört nur zum Vorgang.

Eine Suche endet nach 10 Sekunden. Reicht das nicht, sagt ein Hinweis, ab welchem Tag die Liste vollständig ist. Dann einen Server oder einen kürzeren Zeitraum wählen.

**Server** zeigt je Server die letzte Meldung, die Menge von heute und das Ablaufdatum des Zertifikats. *Still* heißt: seit mehr als 24 Stunden keine Meldung. **Siegelkette** zeigt, ob abgeschlossene Tage nachträglich verändert wurden. Eine Abweichung ist ein Sicherheitsvorfall: Log-Server nicht neu starten, Befund sichern, ISB informieren.

**Verbinden** (einmalig): Der Log-Server muss unter *Server & IPs* eingetragen sein.

1. Im Reiter den Server wählen und die IP-Adresse der Werkbank eintragen, im Cluster die beider Knoten.
2. Den angezeigten Befehl auf dem Log-Server ausführen und hier auf *Befehl ausgeführt, weiter* klicken.
3. Den Fingerabdruck mit der Ausgabe des Befehls vergleichen und bestätigen.

![Log-Server verbinden](../screenshots/251-log-server-verbinden.png)

## SSH-Sitzungen

Der Reiter **SSH-Sitzungen** listet alle Sitzungen: wer, wann, auf welchem Server, mit welchem Schlüssel und Benutzer, Dauer und Grund des Endes. Laufende Sitzungen kann eine Admin-Person **beenden**. **Abspielen** zeigt die Aufzeichnung wie ein Video (Pause, Geschwindigkeit bis 8×). Dafür muss der Vault entsperrt sein, und jedes Abspielen steht im Protokoll.

![SSH-Sitzungen](../screenshots/140-sicherheit-ssh-sitzungen.png)

![SSH-Aufzeichnung abspielen](../screenshots/89-ssh-aufzeichnung.png)

## RDP-Sitzungen

Der Reiter **RDP-Sitzungen** listet alle RDP-Sitzungen: wer, wann, auf welchem Server, mit welchem Konto und welchem Vault-Eintrag, Dauer, Größe der Aufzeichnung und Grund des Endes. Laufende Sitzungen kann eine Admin-Person **beenden**. **Abspielen** zeigt die Aufzeichnung wie ein Video. Ein Klick in den Fortschrittsbalken springt an die Stelle. Dafür muss der Vault entsperrt sein, und jedes Abspielen steht im Protokoll.

![RDP-Sitzungen](../screenshots/141-sicherheit-rdp-sitzungen.png)

![RDP-Aufzeichnung abspielen](../screenshots/119-rdp-aufzeichnung.png)

## Aufbewahrung der Aufzeichnungen

Damit der Speicher nicht vollläuft, löscht die Werkbank alte Sitzungen samt Aufzeichnung **stündlich automatisch**. Der Kasten **Aufbewahrung** über den Listen *SSH-Sitzungen* und *RDP-Sitzungen* zeigt Anzahl, Größe und älteste Aufzeichnung sowie die Belegung aller Aufzeichnungen (SSH und RDP zusammen).

![Aufbewahrung der Aufzeichnungen](../screenshots/160-aufzeichnungen-aufbewahrung.png)

**Ändern** stellt ein:

* **Aufbewahrung in Tagen**, getrennt für SSH und RDP (Vorgabe 180). Ältere Sitzungen werden gelöscht.
* **Speichergrenze** aller Aufzeichnungen in GB (Vorgabe 20 GB, 0 = keine). Liegt die Summe darüber, löscht die Werkbank die **ältesten beendeten Sitzungen zuerst**, bis sie wieder darunter liegt. Laufende Sitzungen bleiben immer.

**Jetzt aufräumen** führt den Löschlauf sofort aus. **Standard aus der Installation** setzt die Werte aus `.env` zurück. Jede Löschung und jede Änderung steht im **Protokoll** (`recording.purge`, `recording.retention.update`). Die Glocke meldet, wenn die Grenze erreicht wurde und Aufzeichnungen deshalb gelöscht wurden, und warnt ab 90 % Belegung.

![Aufbewahrung ändern](../screenshots/161-aufzeichnungen-aufbewahrung-dialog.png)

::: note
Gelöschte Aufzeichnungen geben ihren Platz in der Datenbank frei; PostgreSQL nutzt ihn für neue Daten wieder, die Datei auf der Platte schrumpft dabei aber nicht von selbst.
:::

# Lager

Das Lager führt Laptops, Monitore, Dockingstationen, Tastaturen, Mäuse, Headsets und Zubehör sowie die ausgegebenen Türtransponder. Die Seite hat die Reiter **Bestand**, **Geräte**, **Personen**, **Prognose**, **Transponder** und **Journal**.

Admins sehen das Lager immer. Für den User-Help-Desk ist es in der Vorgabe zum Bearbeiten freigegeben. Für andere Rollen geben Admins es unter *Einstellungen → Rollen* frei.

![Lager: Bestand](../screenshots/31-lager-bestand.png)

**Artikel** gibt es in zwei Arten:

* **Mit Seriennummer** (Laptops, Monitore, Docks, Smartphones): jedes Gerät einzeln mit Seriennummer.
* **Nur Menge** (Tastaturen, Mäuse, Kabel): nur die Stückzahl.

Der **Lagerort** wird genau erfasst, in vier Feldern: *Lagerort / Gebäude* (z. B. „IT-Lager Haus B“), *Raum*, *Regal / Schrank* und *Fach / Ebene / Kiste*. Alle Felder sind optional. Die Liste zeigt sie zusammen an („IT-Lager Haus B · Raum 0.12 · Regal R1 · Fach Ebene 2“), und die Suche findet jedes davon. Ein Gerät liegt am Lagerort seines Artikels. Nur wenn es woanders liegt (z. B. in der Werkstatt), trägt man beim Gerät einen eigenen Lagerort ein.

![Lagerort mit Raum, Regal und Fach](../screenshots/162-lager-lagerort.png)

Mit dem **Mindestbestand** markiert die Werkbank Artikel zum Nachbestellen. Ein Klick auf die rote Kachel *Nachbestellen* filtert die Liste.

## Buchen

* **Gerät einbuchen**: neues Gerät mit Seriennummer erfassen. *Speichern + nächstes* hilft bei Lieferungen mit vielen Geräten.
* **Buchen** (Mengenartikel): *Ausgabe* (an wen, Ticket), *Eingang* (Lieferung) oder *Korrektur* (z. B. nach Inventur, mit Grund).

**An wen?** Im Feld *Ausgegeben an* (Geräte, Mengenartikel, Transponder) sucht die Werkbank ab zwei Buchstaben in den **Keycloak-Konten** (Name, Anmeldename, E-Mail) und unter den Namen, die schon im Lager stehen. Mit einem Konto aus der Liste ist die Ausgabe mit der Person verknüpft („Mit Konto *emuster* verknüpft“). Sie erscheint dann unter *Personen*, auch wenn sich der Name später ändert. Für Personen ohne Konto (Fremdfirma, Schulungsraum) den Namen eintippen.

![Person bei der Ausgabe suchen](../screenshots/189-lager-ausgabe-person-suchen.png)

![Menge buchen](../screenshots/34-lager-buchen.png)

## Übernahme digital bestätigen (Unterschrift)

Bei jeder **Ausgabe** (und bei der **Rücknahme** eines Geräts) kann die Person direkt am Bildschirm, Tablet oder mit dem Stift **unterschreiben**. Der Schalter *Digital unterschreiben lassen* ist bei Ausgaben schon an. Die Werkbank zeigt die Erklärung („Ich, …, bestätige, … erhalten zu haben …“) mit Gerät, Seriennummer und Vorgang. Darunter wird unterschrieben, **Neu** löscht die Unterschrift.

Gespeichert werden Name, Erklärungstext, Unterschrift (Bild), Zeitpunkt und wer ausgehändigt hat. Der Eintrag ist **unveränderlich** und trägt eine **Prüfsumme (SHA-256)** über Erklärung und Unterschrift. Im **Journal** steht dann *Unterschrieben*. Ein Klick zeigt das **Übernahmeprotokoll** mit Prüfergebnis, **Drucken / PDF** erzeugt den Nachweis zum Ablegen. Wer ein Übernahmeprotokoll öffnet, steht mit Zeitpunkt im Protokoll der Werkbank. *Nur mit Unterschrift* filtert das Journal.

![Ausgabe mit Unterschrift](../screenshots/101-lager-unterschrift.png)

![Übernahmeprotokoll](../screenshots/102-lager-uebernahmeprotokoll.png)

## Geräte

Die Liste *Geräte* zeigt alle Geräte mit Status, Seriennummer und bei wem sie sind (mit Ticket der Ausgabe) bzw. wo sie liegen (Lagerort, Raum, Regal, Fach). Die Suche findet auch Ticketnummern und Anmeldenamen. Ein Klick öffnet das Gerät mit Verlauf.

Bei einem ausgegebenen Gerät führt ein Klick auf die Person zu ihrer Übersicht (*Personen*), ein Klick auf das Ticket zur Ticketansicht. **Zuordnung** ändert nur, bei wem und zu welchem Ticket das Gerät geführt wird, ohne Rücknahme: Konto nachtragen, Tippfehler im Namen, Ticket nachtragen oder Weitergabe an eine Kollegin oder einen Kollegen. Im Journal steht dafür eine *Korrektur* mit altem und neuem Stand.

![Gerät mit Person und Ticket](../screenshots/188-lager-geraet-person-ticket.png)

![Geräte](../screenshots/32-lager-geraete.png)

![Gerät](../screenshots/33-lager-geraet.png)

| Status | Mögliche Buchungen |
|---|---|
| Auf Lager | Ausgeben, Reparatur, Ausmustern |
| Ausgegeben | Zurücknehmen, Reparatur |
| Reparatur | Zurücknehmen (wieder auf Lager), Ausmustern |
| Ausgemustert | keine (Datenträger vorher löschen bzw. vernichten) |

**Gerät löschen:** Für Fehlerfassungen (doppelt erfasst, falsche Seriennummer) gibt es im Gerät **Löschen**, mit Pflichtangabe eines Grundes. Ausgegebene Geräte müssen vorher zurückgenommen werden. Das Gerät verschwindet aus Bestand und Liste. Journal (Eintrag *Gelöscht* mit Grund), Protokoll und Übernahmeprotokolle bleiben erhalten. Für reguläre Abgänge ist *Ausmustern* der richtige Weg.

## Personen

Der Reiter **Personen** zeigt, **wer gerade was aus dem Lager hat**: je Person die Zahl der Geräte und Transponder, seit wann und zu welchen Tickets. Personen mit Keycloak-Konto werden über das Konto zusammengefasst, alle anderen über den Namen (Groß-/Kleinschreibung egal).

![Lager – Personen](../screenshots/183-lager-personen.png)

Die Spalte **Konto** fragt Keycloak (über die Nutzerverwaltung, Client `werkbank-admin-api`):

| Anzeige | Bedeutung |
|---|---|
| Konto aktiv | Konto vorhanden und aktiv |
| Konto gesperrt / Konto gelöscht | Person hat noch Geräte, ist aber vermutlich nicht mehr da: **Rücknahme klären** |
| ohne Konto | nur als Name erfasst (Altbestand, externe Person) |

Die Kachel **Rücknahme klären** filtert auf gesperrte oder gelöschte Konten und auf verlorene Transponder, **ohne Konto** auf Einträge, die nur einen Namen haben. **CSV** lädt die gefilterte Liste, z. B. für die Inventur oder als Liste zum Austritt.

Ein Klick öffnet die Person: was sie gerade hat (Gerät, seit wann, Ticket), Transponder und der **Verlauf** aller Ausgaben und Rücknahmen, auch von Zubehör (Mengenartikel) und mit Übernahmeprotokollen.

![Person mit gesperrtem Konto](../screenshots/184-lager-person-gesperrt.png)

**Zurücknehmen …** nimmt mehrere Geräte und Transponder auf einmal zurück, etwa beim Austritt. Alles ist vorausgewählt. Das Häkchen entfernen, wo etwas (noch) nicht zurückkommt. Bleibt das Ticket leer, gilt das Ticket der jeweiligen Ausgabe. Mit *Digital unterschreiben lassen* unterschreibt die Person einmal, und die Werkbank legt **je Gerät ein eigenes Rückgabeprotokoll** mit dieser Unterschrift an. Ist ein Gerät inzwischen schon zurück, bucht die Werkbank nichts davon und meldet es.

![Sammelrücknahme mit einer Unterschrift](../screenshots/185-lager-sammelruecknahme.png)

**Mit Konto verknüpfen:** Geräte, die ohne Konto ausgegeben wurden, stehen nur unter dem Namen. Findet die Werkbank in Keycloak ein passendes Konto, schlägt sie es vor. *Verknüpfen* hängt alles, was unter diesem Namen gerade ausgegeben ist (Geräte und Transponder), an das Konto. Status und Ticket bleiben, im Journal steht eine *Korrektur* („Person mit Konto verknüpft“), im Transponder-Verlauf *Mit Konto verknüpft*. Frühere Buchungen unter dem Namen erscheinen danach weiter im Verlauf der Person.

![Altbestand mit Konto verknüpfen](../screenshots/186-lager-person-verknuepfen.png)

## Tickets

Jede Ticketnummer im Lager (Geräte, Personen, Journal, Transponder) ist anklickbar. Die **Ticketansicht** zeigt, was zu diesem Ticket noch ausgegeben ist und den ganzen Verlauf (Ausgaben, Rücknahmen, Reparatur, Korrekturen, Transponder) mit den Personen. **Im Service-Portal öffnen** springt in die Support-Übersicht des Portals mit der Ticketnummer als Suche. Der Knopf erscheint, wenn die Werkbank die Adresse des Portals kennt (aus der Kopplung mit dem Portal oder dem Ausrollen von Zertifikaten).

![Alles zu einem Ticket](../screenshots/187-lager-ticket.png)

Wird im Service-Portal aus einem Ticket ausgebucht und bleibt die antragstellende Person als Empfänger stehen, verknüpft die Werkbank das Gerät von selbst mit deren Konto. Im Ticket zeigt das Portal umgekehrt die Karte *Lager*: was zu diesem Ticket ausgegeben wurde und was die Person gerade aus dem Lager hat.

## Prognose

Der Reiter **Prognose** rechnet hoch, **wann ein Artikel voraussichtlich leer ist** und wann er unter den Mindestbestand fällt. Grundlage sind Ausgaben minus Rücknahmen der letzten 120 Tage. Die letzten 30 Tage zählen doppelt, damit sich aktuelle Entwicklungen stärker auswirken. Ohne mindestens zwei Ausgaben gibt es keine Prognose. Die Spalte *Sicherheit* (grob, mittel, gut) zeigt, auf wie vielen Ausgaben sie beruht.

Die Balken *Reicht noch* sind rot bei ≤ 14 Tagen, gelb bei ≤ 30 Tagen. Dieselbe Angabe steht im Reiter *Bestand* in der Spalte *Reicht noch*. Reicht ein Artikel voraussichtlich nur noch 14 Tage, meldet sich die Glocke einmal pro Woche, rechtzeitig zum Nachbestellen.

![Prognose](../screenshots/103-lager-prognose.png)

## Türtransponder

Der Reiter **Transponder** zeigt, welche Türtransponder, Zutrittskarten und Schlüssel an wen ausgegeben sind. Oben stehen die Zahlen *Ausgegeben*, *Im Lager*, *Verloren, noch nicht gesperrt* und *Rückgabe überfällig*. Ein Klick auf eine Kachel filtert die Liste.

![Türtransponder](../screenshots/99-transponder.png)

* **Transponder erfassen**: eine oder mehrere Nummern (eine pro Zeile, z. B. eine ganze Lieferung), Art (*Transponder*, *Karte*, *Schlüssel*) und das **Schließprofil** (welche Türen bzw. Bereiche). Jede Nummer gibt es nur einmal.
* **Ausgeben**: Person (Suche in Keycloak-Konten wie bei Geräten), Abteilung, Ticket und optional *Rückgabe bis* (z. B. bei Praktikum, Fremdfirma, befristetem Vertrag). Ist das Datum überschritten, steht der Transponder rot in der Liste und unter *Handlungsbedarf*.
* **Zurücknehmen**: der Transponder ist wieder im Lager.
* **Verlust melden**: Der Status wird *Verloren – sperren!*. Den Transponder **sofort im Schließsystem sperren** und danach **Gesperrt bestätigen**. Bis dahin erinnert die Glocke täglich.
* **Ausmustern** für defekte Transponder. Löschen dürfen nur Admins und nur, solange ein Transponder nicht ausgegeben oder verloren ist.

Ein Klick auf eine Zeile öffnet den Transponder mit seinem **Verlauf** (wer, wann, an wen, Ticket). Der Verlauf lässt sich nicht ändern. **CSV** lädt die gefilterte Liste herunter, z. B. für die jährliche Prüfung der Zutrittsberechtigungen mit den Abteilungsleitungen.

![Transponder mit Verlauf](../screenshots/100-transponder-detail.png)

::: warning
Die Werkbank ersetzt nicht die Schließanlagen-Software: Sie dokumentiert nur, wer welchen Transponder hat. Berechtigungen werden weiterhin im Schließsystem gesetzt und entzogen.
:::

## Journal

Jede Buchung steht im **Journal** (Zeit, Art, Artikel, Seriennummer, Menge, Person, Ticket, gebucht von). Person und Ticket sind anklickbar (Personen- bzw. Ticketansicht). Das Journal lässt sich nicht ändern. Fehler werden mit einer *Korrektur* ausgeglichen.

![Journal](../screenshots/35-lager-journal.png)

# Werkzeuge

Die Seite **Werkzeuge** zeigt als Kacheln, was die eigene Rolle nutzen darf:

* die Seiten **Dokumentation**, **Onboarding intern**, **Offboarding**, **Besprechungen** und **Anwesenheit & Vertretung**, jede mit eigenem Kapitel in diesem Handbuch,
* die Werkzeuge **CSV-Ersteller (PKI-Karten)**, **Whiteboard**, **Zertifikat auslesen** und **Firewall-Antrag**.

Admins sehen alle Kacheln. Was die anderen Rollen sehen, legen Admins fest (siehe *Berechtigungen je Rolle*).

![Werkzeuge](../screenshots/14-werkzeuge.png)

## CSV-Ersteller (PKI-Karten)

Der CSV-Ersteller erzeugt die Import-Datei für das Card-Management-Tool. Er ersetzt das frühere PowerShell-Skript.

1. **Feste Felder** (einmalig): die Werte, die hinter jeder E-Mail-Adresse stehen, z. B. Profil, Laufzeit und Sperrkennwort. Sie werden in der Werkbank gespeichert, nicht im Programmcode.
2. **Adressliste importieren:** den Inhalt einer CSV-Datei mit den Spalten `Name` und `Email` (Semikolon-getrennt) als Text einfügen (Datei z. B. im Editor öffnen, alles markieren, kopieren). Eine Datei kann nicht gewählt werden. *Ergänzen* fügt neue Adressen hinzu und aktualisiert vorhandene, *Komplette Liste ersetzen* tauscht die Liste aus.
3. **Postfächer auswählen:** suchen und anhaken.
4. **CSV erstellen:** Die Datei `JJJJMMTT-HHMMSS.csv` wird heruntergeladen. Jede Zeile hat das Format `email;Feld1;Feld2;…`, kodiert in UTF-8 ohne BOM, mit Windows-Zeilenenden.

![CSV-Ersteller](../screenshots/15-csv-ersteller.png)

Die festen Felder ändern nur Admins. Andere Rollen sehen sie maskiert und erzeugen nur Dateien.

## Whiteboard

Eine digitale Tafel, an der mehrere Personen **gleichzeitig** arbeiten, für Netzpläne, Abläufe, Störungsanalysen oder Besprechungen.

![Whiteboard: Übersicht der Tafeln](../screenshots/66-whiteboard-uebersicht.png)

1. *Werkzeuge → Whiteboard* öffnen, **Neues Whiteboard** wählen und einen Namen vergeben. Alle mit Zugriff auf das Whiteboard sehen die Tafel in der Liste.
2. Werkzeug in der Leiste wählen: **Auswählen/Verschieben**, **Hand** (Ansicht verschieben), **Stift**, **Linie**, **Pfeil**, **Rechteck**, **Ellipse**, **Text**, **Notizzettel** und **Radierer**. Farbe und Strichstärke darunter.
3. Text und Notizzettel: an die gewünschte Stelle klicken und schreiben. Ein Klick daneben beendet die Eingabe. Doppelklick auf einen vorhandenen Text ändert ihn.
4. Mit dem Mausrad zoomen, mit der Hand-Taste oder gedrückter Leertaste die Ansicht verschieben. **Rückgängig/Wiederholen** wirkt auf die eigenen Schritte.
5. **Icons einfügen**: Werkzeug *Icon einfügen* (Taste I) öffnet die Auswahl mit denselben Symbolen wie in der Werkbank, sortiert nach *Server & Netz*, *Geräte*, *Systeme*, *Sicherheit*, *Personen*, *Markierungen* und *Dateien* und mit Suche. Icon wählen, auf die Tafel tippen. Farbe und Strichstärke gelten wie beim Zeichnen. Bei ausgewähltem Icon ändern **S/M/L** die Größe. Das eignet sich gut für Netzpläne.
6. **Export** als SVG oder PNG, z. B. für die Dokumentation oder ein Ticket.
7. **Dunkle Tafel** (Mond-Symbol): dunkler Hintergrund, helle Zeichnung. Farben werden nur in der Anzeige umgerechnet. Die anderen sehen die Tafel weiter in ihrer eigenen Einstellung. Der Export nutzt die gewählte Ansicht. Vorgabe ist das Farbschema der Werkbank.

![Whiteboard mit Netzplan](../screenshots/67-whiteboard.png)

Änderungen der anderen erscheinen nach etwa einer Sekunde, ihre Mauszeiger mit Namen ebenfalls. Oben rechts steht, wer gerade auf der Tafel ist. Der Name der Tafel lässt sich oben direkt ändern.

![Notizzettel schreiben](../screenshots/68-whiteboard-zeichnen.png)

![Icons einfügen](../screenshots/94-whiteboard-icons.png)

::: warning
Keine Kennwörter oder personenbezogenen Daten auf die Tafel schreiben. Die Inhalte sind nicht verschlüsselt wie der Vault und für alle mit Whiteboard-Zugriff sichtbar. Löschen darf eine Tafel nur, wer sie angelegt hat, oder eine Admin-Person. Anlegen, Umbenennen und Löschen stehen im Protokoll, einzelne Striche nicht.
:::

![Whiteboard dunkel](../screenshots/76-whiteboard-dunkel.png)

**Tablet:** Mit einem Finger zeichnen, mit **zwei Fingern** verschieben und zoomen. **Doppeltipp** auf einen Text oder Notizzettel bearbeitet ihn (Auswahlwerkzeug). Knöpfe sind groß genug für die Fingerbedienung.

![Whiteboard am Tablet](../screenshots/77-tablet-whiteboard.png)

![Whiteboard am Handy](../screenshots/72-mobil-whiteboard.png){width=40%}

## Zertifikat auslesen

Ein PEM-Zertifikat oder eine Kette als Text einfügen. Das Werkzeug zeigt Betreff, Aussteller, SAN, Laufzeit und SHA-256-Fingerabdruck. Private Schlüssel werden abgelehnt.

![Zertifikat auslesen](../screenshots/20-zertifikat-auslesen.png)

## Firewall-Antrag (nH-Secure)

Füllt den **Regelwerksantrag nH-Secure** (Vorlage *Request-Template-SG-nH-Secure-Bw-ZSAN.xlsx*, Version 9.6 der BWI) über ein Formular aus. Die leere Vorlage liegt der Werkbank nicht bei: beim ersten Mal **Vorlage auswählen** und die Datei vom eigenen Rechner nehmen, der Browser merkt sie sich und überträgt sie nicht. Heruntergeladen wird **die Original-Vorlage**: Alle fünf Blätter, Formatierung, verbundene Zellen, Auswahllisten, Farben je Aktion, Kopf- und Fußzeilen bleiben unverändert, nur die Eingabefelder sind befüllt. Alles läuft im Browser. Der Entwurf liegt nur im Sitzungsspeicher des Tabs und ist nach dem Schließen weg.

| Abschnitt | Was eintragen |
|---|---|
| **Deckblatt** | Datum, Genehmiger der Stufe I (Name, Vorname, Telefon, E-Mail, SAP-Personalnummer 8-stellig, OrgBereich), HNR und Liegenschaft, Strukturreform ja/nein, Ansprechpartner vor Ort (Haken *wie Genehmiger* übernimmt dessen Angaben), Funktionspostfach, Bemerkung. Die Beispielwerte der Vorlage (*Bernd Beispiel* …) werden überschrieben. |
| **Standard-Dienste** | Nur bei Änderungen: je Dienst *wird benötigt / wird nicht mehr benötigt* bzw. *ist vorhanden / ist nicht (mehr) vorhanden*, dazu nH-Secure-Kontext/VLAN und, wo nicht die BWI zuständig ist, der Standort der Server. Dann ist die *Beschreibung der Änderung* Pflicht. |
| **Weitere Freischaltungen** | Antragsteller (leer = angemeldete Person), Funktionspostfach (leer = wie Deckblatt), Regeln mit Aktion, Source, Source-Port (Vorgabe `> 1024`), Destination, Port, Protokoll (TCP/UDP/ICMP/IPSec oder anderes), Anwendung, Laufzeit (*1 Jahr* oder Datum, höchstens 1 Jahr) und Bemerkung. **Aus Excel einfügen** übernimmt kopierte Zeilen (Tabulator oder Semikolon). Mehr als 26 Regeln: die Zeilen werden so eingefügt, wie es die Vorlage verlangt. |
| **Deny-Regeln** | Hosts/Netze, die ihren Sicherheitskontext nicht verlassen dürfen; Ziel Kontext, Host/Netz, `WANBw` oder `any`. |
| **Freigabe IT-Sicherheit** | Ja / nein / keine Angaben, bei *Ja* Datum, Telefon, Name und Dienststelle des ISB. |

Die Werkbank prüft Pflichtfelder (*) und Adressen: IPv4 **immer mit Maske** (z. B. `10.1.17.4/32`), die Netzadresse muss zur Maske passen. Fehlt etwas, kommt vor dem Download ein Hinweis. *Trotzdem herunterladen* geht, z. B. wenn der ISB die Freigabe selbst einträgt.

![Firewall-Antrag: Deckblatt](../screenshots/111-firewall-antrag.png)

![Firewall-Antrag: Freischaltungen](../screenshots/112-firewall-antrag-regeln.png)

## Berechtigungen je Rolle

Admins legen unter *Werkzeuge → Berechtigungen* fest, welche Werkzeuge der **User-Help-Desk**, die **Abteilungsleitung** und **Externe** nutzen dürfen. Ohne Haken sieht die Rolle das Werkzeug nicht. Admins haben immer alle. Die Änderung gilt nach spätestens 15 Sekunden und steht im Protokoll.

Die Werkzeuge mit eigener Seite (**Dokumentation**, **Onboarding intern**, **Offboarding**, **Besprechungen**, **Anwesenheit & Vertretung**) stehen im selben Dialog darunter, mit *Aus*, *Lesen* oder *Bearbeiten*. Das ist dieselbe Freigabe wie unter *Einstellungen → Rollen*.

![Berechtigungen der Werkzeuge je Rolle](../screenshots/203-werkzeuge-berechtigungen.png)

![Werkzeuge einer Person der Abteilungsleitung](../screenshots/199-werkzeuge-abteilungsleitung.png)

# Dokumentation

Unter **Werkzeuge → Dokumentation** liegt die Dokumentation der IT: Konzepte (z. B. Informationssicherheitskonzept), Betriebs- und Notfallhandbücher, Verträge und Nachweise. Links stehen die **Ordner** (auch Unterordner), rechts die Dokumente mit Status, Einstufung und Schlagwörtern. Die Suche durchsucht Titel, Text, Schlagwörter und Dateinamen.

Wer die Dokumentation sieht oder bearbeitet, legen Admins unter *Einstellungen → Rollen* fest (Seite *Dokumentation*). Löschen dürfen nur Admins.

![Dokumentation](../screenshots/90-doku.png)

::: note
**Keine Datei-Uploads.** Damit keine infizierten Dateien in die Werkbank gelangen, lassen sich keine Dateien hochladen: weder in der Dokumentation (Dateien, Bilder) noch in den Werkzeugen. Inhalte entstehen nur im Editor, Skizzen über *Zeichnen*. Einzige Ausnahme sind Zertifikate (`.p12`/`.pfx`) im Vault und unter *Einstellungen → Zertifikat*. Sie werden nur geprüft und verschlüsselt abgelegt, nie ausgeführt oder im Browser geöffnet.
:::

::: warning
Keine Kennwörter in Dokumente schreiben. Dafür ist der Vault da. Dokumente liegen nicht verschlüsselt wie der Vault in der Datenbank. Abrufe von Dokumenten stehen im Protokoll, sobald die Einstufung etwas anderes als *offen* oder *intern* ist (z. B. *vertraulich*). Verschlusssachen gehören nicht in die Werkbank.
:::

## Seiten anlegen und schreiben

**Seiten** werden direkt in der Werkbank mit einem **Texteditor wie Word** geschrieben. **Neue Seite** bietet Vorlagen mit fertiger Gliederung:

* *Serverdokumentation*: Steckbrief, Dienste, Netz, Zugänge, Datensicherung, Wartung, Wiederanlauf. Mit Server-Auswahl sind Name, IP, Betriebssystem und Rolle vorausgefüllt.
* *Betriebshandbuch*: Aufgaben, Abläufe, Überwachung, Datensicherung, Ansprechpartner.
* *Störungsbericht*: Zeitleiste, Auswirkung, Ursache, Maßnahmen, Lehren.
* *Informationssicherheitskonzept* (BSI-Standard 200-2) und *Notfallhandbuch* (BSI-Standard 200-4).
* oder eine leere Seite.

![Vorlagen für neue Seiten](../screenshots/207-doku-vorlagen.png)

![Neue Seite mit Vorlage](../screenshots/93-doku-neue-seite.png)

**Bearbeiten** öffnet den Editor. Er sieht aus wie eine Seite in Word: Was Sie sehen, wird auch so gespeichert. Die Leiste oben bietet:

* **Formatvorlage**: *Standard*, *Überschrift 1–4*, *Hinweis / Zitat*, *Befehl / Code*. Die Überschriften bilden das Inhaltsverzeichnis.
* **Fett** (Strg+B), **Kursiv** (Strg+I), **Unterstrichen** (Strg+U), durchgestrichen, Code im Text, **Schriftfarbe** und **Texthervorhebung** (feste Farbpalette), *Formatierung entfernen*.
* **Ausrichtung**: links, zentriert, rechts, Blocksatz (Strg+Umschalt+L/E/R/J).
* **Aufzählung**, **Nummerierung**, **Checkliste**, Einzug mit Tab bzw. Umschalt+Tab.
* **Link** (Strg+K), **Tabelle** (Größe im Raster wählen; in einer Tabelle: Zeilen und Spalten einfügen und löschen, Kopfzeile, Zellen verbinden) und **Trennlinie**.
* Rückgängig und Wiederholen (Strg+Z / Strg+Y). Unten stehen Wörter und Zeichen.

**Strg+S** speichert. Eine kurze Änderungsnotiz erscheint in den Versionen.

![Editor wie Word](../screenshots/92-doku-editor.png)

![Tabelle bearbeiten](../screenshots/98-doku-tabelle.png)

**Einfügen aus anderen Programmen:** Text aus Word, Outlook oder Webseiten kann mit Formatierung eingefügt werden. Was der Editor nicht kennt (z. B. Schriftarten), fällt weg. **Bilder und Dateien** lassen sich weder über einen Knopf noch durch Ziehen oder aus der Zwischenablage einfügen (Schutz vor Schadsoftware). Eingefügte Bilder aus Word oder Webseiten werden entfernt. Bilder in älteren Seiten bleiben erhalten. Ältere Seiten, die noch in Markdown geschrieben waren, öffnet der Editor formatiert und speichert sie ab dann als formatierten Text.

**Zeichnen und Whiteboard:** Der Stift in der Leiste öffnet eine **Zeichenfläche** mit den Werkzeugen des Whiteboards (Stift, Linie, Pfeil, Rechteck, Ellipse, Text, Radierer, Farben, Strichstärke, Rückgängig), bedienbar mit Maus, Finger oder Stift. **Vom Whiteboard übernehmen** holt eine Tafel als Kopie in die Zeichenfläche, wo sie ergänzt werden kann. Die Tafel selbst bleibt unverändert. **Einfügen** setzt die Zeichnung als Bild in die Seite (Größe *Klein* bis *Volle Breite*). Ist eine Zeichnung im Text markiert, heißt der Knopf **Zeichnung bearbeiten** und öffnet sie wieder zum Weiterzeichnen.

![Zeichnen in der Dokumentation](../screenshots/104-doku-zeichnen.png)

**Eigenschaften** (eigener Knopf neben *Bearbeiten*, ohne den Text zu öffnen): Titel, Ordner, Einstufung, Verantwortlich, nächste Überprüfung und Schlagwörter. Die **Einstufung** ist Freitext. Vorgeschlagen werden *offen*, *intern*, *vertraulich* und alle schon verwendeten Einstufungen, z. B. „nur Admins“. Sie steht auch rechts neben dem Dokument.

![Einstufung als Freitext](../screenshots/163-doku-einstufung-freitext.png)

## Verantwortliche und Überprüfung

Jede Seite hat eine **verantwortliche Person** (Auswahl aus den Konten oder freier Name) und ein **Prüfintervall** (z. B. alle 6 oder 12 Monate, oder keins). Vorlagen schlagen ein Intervall vor: Serverdokumentation, Betriebshandbuch und Informationssicherheitskonzept jährlich, Notfallhandbuch halbjährlich. Rechts in der Seite stehen Verantwortliche, nächstes Prüfdatum, *Zuletzt geprüft* und die Liste der **Überprüfungen**.

![Serverdokumentation mit Verantwortlichen und Prüfdatum](../screenshots/208-doku-serverdoku.png)

**Überprüfung bestätigen** hält fest, dass die Seite noch stimmt (auf Wunsch mit Notiz), und setzt das nächste Prüfdatum: nach Intervall oder auf ein gewähltes Datum. Bestätigungen lassen sich nicht ändern oder löschen und stehen im Protokoll (`doc.review`).

![Überprüfung bestätigen](../screenshots/209-doku-ueberpruefung.png)

Sieben Tage vor dem Prüfdatum meldet die Glocke es der verantwortlichen Person, danach einmal pro Woche, solange es überschritten ist. Hat die Seite kein Konto als Verantwortliche, geht die Meldung an alle Admins. Die Liste hat die Filter **Überprüfung in 30 Tagen** und **Ich bin verantwortlich**. Oben in der Liste steht die Zahl der fälligen Dokumente.

![Seiten mit fälliger Überprüfung](../screenshots/210-doku-pruefung-faellig.png)

## Versionen, Freigabe und Export

Jede Änderung am Inhalt ist eine neue Version. Alte Versionen lassen sich ansehen und herunterladen. **Version N freigeben** markiert genau diese Version als freigegeben, mit Name und Datum. Wird eine freigegebene Seite danach geändert, ist die neue Version wieder **Entwurf**. Überholte Dokumente werden **als veraltet markiert** statt gelöscht.

![Seite mit Inhaltsverzeichnis](../screenshots/91-doku-seite.png)

**Drucken / PDF** druckt eine Seite ohne Navigation. **Word** lädt die Seite als Word-Datei (`.doc`) herunter, die sich in Word oder LibreOffice weiterbearbeiten lässt. Ältere Markdown-Seiten gibt es bis zur ersten Änderung als **Markdown**.

Früher abgelegte **Dateien** (PDF, Office usw.) bleiben in der Liste. Sie lassen sich weiter herunterladen (immer als Download, nie im Browser geöffnet), in den Eigenschaften umbenennen und von Admins löschen. Neue Dateien und neue Versionen lassen sich nicht mehr hochladen. Den Inhalt bei Bedarf als Seite neu anlegen.

## Ordner für bestimmte Gruppen

Admins können einzelne Ordner auf bestimmte Gruppen beschränken: Ordner anklicken, dann das **Schild** neben dem Ordner (*Wer darf den Ordner sehen?*). Zur Wahl stehen **Alle mit Zugriff auf die Dokumentation** oder **Nur bestimmte Gruppen** mit *User-Help-Desk*, *Abteilungsleitung* und *Extern*. Ohne Haken sehen den Ordner nur Admins. Admins sehen immer alles.

![Ordner beschränken](../screenshots/202-doku-ordnerrechte.png)

Die Beschränkung gilt für **alle Unterordner und Dokumente** darin. Ein beschränkter Ordner trägt im Baum ein **Schloss**, und oben in der Liste steht, wer ihn sieht. Für alle anderen Gruppen gibt es den Ordner nicht: Er fehlt im Baum, in der Suche und im Server-Steckbrief, und ein direkter Link führt ins Leere. Ist ein Unterordner zusätzlich beschränkt, sehen ihn nur Gruppen, die **beide** Ordner sehen dürfen. Eine Beschränkung oben lässt sich weiter unten nicht wieder öffnen.

![Beschränkter Ordner](../screenshots/201-doku-ordner-beschraenkt.png)

Wer kein Admin ist, aber die Dokumentation bearbeiten darf, kann Dokumente und Ordner nur dorthin verschieben, wo höchstens dieselben Gruppen Zugriff haben. So wird nichts aus Versehen für mehr Personen sichtbar. Jede Änderung der Ordnerrechte steht im Protokoll (`doc.folder.access`, vorher und nachher).

## Mitgelieferte Dokumentation

Der Ordner **Werkbank-Dokumentation** füllt sich von selbst: Beim Start spielt die Werkbank das **Benutzerhandbuch**, die **Installationsanleitung** und die Konzepte (**Informationssicherheits-**, **Datenschutz-**, **Betriebs-**, **Krypto-** sowie **Rollen- und Berechtigungskonzept**) in der Fassung ein, die zum installierten Stand gehört. Sie tragen den Chip **Mitgeliefert**, sind freigegeben und haben die Einstufung aus ihrem Dokumentkopf (Informationssicherheits- und Kryptokonzept *vertraulich*, die übrigen *intern*).

![Mitgelieferte Dokumentation](../screenshots/181-doku-mitgeliefert.png)

Bringt ein Update eine geänderte Fassung, entsteht von selbst eine **neue Version** (Notiz *Mitgeliefert: Fassung …*). Ältere Fassungen bleiben unter **Versionen**. Abbildungen stehen nur im PDF: **PDF** lädt die gesetzte Fassung mit allen Bildern herunter. Bei *vertraulich* steht der Abruf im Protokoll.

![Konzept mit PDF-Abruf](../screenshots/182-doku-konzept-pdf.png)

::: note
Eigene Änderungen an einem mitgelieferten Dokument sind möglich, werden aber mit der nächsten geänderten Fassung als neue Version überschrieben. Dauerhafte Änderungen gehören in `docs/src` im Repository. Ein gelöschtes mitgeliefertes Dokument wird beim nächsten Start wieder angelegt. In einen anderen Ordner verschoben bleibt es dort.
:::

# Onboarding intern

Unter **Werkzeuge → Onboarding intern** laufen die Einarbeitungen neuer Kolleginnen und Kollegen als **Ablauf zum Abhaken**. Für **Admins**, den **User-Help-Desk** und die **Abteilungsleitung** gibt es je eine eigene Vorlage. Die Seite sehen Admins und Rollen mit der Freigabe *Onboarding intern* (Vorgabe *Aus*).

Die Schritte sind in vier Phasen gegliedert: *Vor dem ersten Tag*, *Erster Tag*, *Erste Woche*, *Erster Monat*. Jeder Schritt sagt, **wer** zuständig ist (*IT*, *Neue Person*, *Pate/Patin*, *Führungskraft*), und führt bei Bedarf mit **Öffnen** direkt auf die passende Seite der Werkbank (z. B. Transponder ausgeben).

![Onboarding-Übersicht](../screenshots/105-onboarding.png)

**Onboarding starten**: Rolle wählen, Name, erster Arbeitstag, optional Anmeldename und Pate/Patin. Die Schritte kommen aus der Vorlage der Rolle. Direkt nach **Nutzer anlegen** (*Einstellungen → Nutzer*) bietet der Dialog **Onboarding starten** mit vorausgefüllten Angaben an.

Die Übersicht zeigt je Person den Fortschritt als Ring, den Stand je Phase und den nächsten offenen Schritt. In der Detailansicht werden Schritte abgehakt (mit Name und Zeit), eigene Schritte ergänzt oder entfernt. Sind alle Schritte erledigt, **Abschließen** wählen. Abgeschlossene Onboardings stehen unter *Abgeschlossen*.

![Onboarding einer Person](../screenshots/106-onboarding-detail.png)

**Für die neue Person:** Ist der Anmeldename eingetragen, sieht die Person ihr Onboarding oben auf ihrer **Startseite** und hakt die Schritte ab, für die sie selbst zuständig ist (*Neue Person*, z. B. Authenticator einrichten, Handbuch lesen). Alle anderen Schritte hakt die IT ab.

![Onboarding auf der Startseite der neuen Person](../screenshots/107-onboarding-startseite.png)

**Vorlagen:** Unter *Onboarding intern → Vorlagen* passen Admins die Schritte je Rolle an (hinzufügen, ändern, verschieben, löschen). **Standard** stellt die mitgelieferte Vorlage wieder her. Änderungen wirken nur auf **neue** Onboardings. Links in Schritten dürfen nur auf Seiten der Werkbank zeigen.

![Onboarding-Vorlagen](../screenshots/108-onboarding-vorlagen.png)

# Offboarding

Unter **Werkzeuge → Offboarding** wird der **Austritt** einer Person abgearbeitet, als Gegenstück zum Onboarding. Die Seite sehen Admins und Rollen mit der Freigabe *Offboarding* (Vorgabe *Aus*). Ein Offboarding hat zwei Teile:

* **Was die Person noch hat:** Die Werkbank sucht bei jedem Aufruf **live** alles zusammen, was noch an der Person hängt: ausgegebene **Geräte** und **Transponder** (auch als verloren gemeldete), **offene Aufgaben** und **wiederkehrende Aufgaben**, **Dokumente**, für die sie verantwortlich ist, eigene **Vault-Einträge** (persönliche SSH-Schlüssel, RDP-Zugänge), **Vertretungen**, **Rufbereitschaft** und **wiederkehrende Einträge** der *Anwesenheit* nach dem letzten Tag, Patenschaften in laufenden **Onboardings** und den Status des **Keycloak-Kontos**. Jeder Bereich zeigt eine Zahl. Grün heißt erledigt.
* **Checkliste** in drei Phasen: *Vor dem letzten Tag*, *Letzter Tag*, *Danach*. Jeder Schritt sagt, wer zuständig ist (*IT*, *User-Help-Desk*, *Führungskraft*), und führt mit **Öffnen** auf die passende Seite.

![Offboarding-Übersicht: laufende Austritte mit offenen Punkten](../screenshots/218-offboarding.png)

**Offboarding starten:** Person suchen (Werkbank-Personen und Keycloak-Konten, auch ohne Werkbank-Zugang), letzten Arbeitstag und optional die **Nachfolge** eintragen. Mit Konto findet die Werkbank Aufgaben, Dokumente, Vault-Einträge und den Konto-Status, ohne Konto (z. B. Externe) nur Lager und Dokumente über den Namen. Für ein Konto läuft immer nur ein Offboarding.

![Offboarding starten mit Person und Nachfolge](../screenshots/224-offboarding-starten.png)

Die Übersicht zeigt je Person den letzten Tag, den Fortschritt der Checkliste und die Punkte, die noch bei der Person sind. Ist der letzte Tag erreicht, wird der Rand der Karte rot.

![Offboarding einer Person: was sie noch hat und Checkliste](../screenshots/219-offboarding-detail.png)

**In der Detailansicht:**

* **Im Lager zurücknehmen** öffnet *Lager → Personen* mit der Person. Dort geht die **Sammelrücknahme** mit einer Unterschrift.
* **An … übertragen** (bei Aufgaben und Dokumenten) gibt alle offenen und wiederkehrenden Aufgaben bzw. die Verantwortung für die Dokumente an die Nachfolge. Hat eine Aufgabe mehrere Zuständige, tritt die Nachfolge nur an die Stelle der ausscheidenden Person; die übrigen bleiben. Die Nachfolge bekommt einen Hinweis in der **Glocke**, und der Verlauf jeder Aufgabe zeigt die Übergabe. Dafür braucht es zusätzlich *Aufgaben: Bearbeiten* bzw. *Dokumentation: Bearbeiten*.
* **Konto sperren** (nur Admins) sperrt das Keycloak-Konto und beendet alle Sitzungen, für Werkbank und Service-Portal. Entsperren geht unter *Einstellungen → Nutzer*.
* Vault-Einträge löschen Admins im **Vault**. Andere Rollen sehen nur die Anzahl, keine Namen.

![Aufgaben an die Nachfolge übertragen](../screenshots/221-offboarding-uebertragen.png)

![Konto direkt aus dem Offboarding sperren](../screenshots/222-offboarding-konto-sperren.png)

**Abschließen:** Ist nichts mehr offen, schließt **Abschließen** das Offboarding sofort. Ist noch etwas offen (z. B. ein Laptop kommt per Post), geht es nur mit **Begründung**. Der offene Stand wird mit dem Abschluss festgehalten und steht im Protokoll. **Abbrechen** ist für Austritte, die doch nicht stattfinden. Beides lässt sich **wieder öffnen**.

![Abschließen mit offenen Punkten nur mit Begründung](../screenshots/223-offboarding-abschliessen.png)

**Glocke:** Die Werkbank meldet sich 3 Tage vor dem letzten Tag einmal und ab dem letzten Tag wöchentlich, solange Schritte offen sind. Die Meldung geht an alle Admins und an die Person, die das Offboarding angelegt hat.

**Vorlage:** Unter *Offboarding → Vorlage* passen Admins und Rollen mit *Offboarding: Bearbeiten* die Schritte an. **Standard** stellt die mitgelieferte Vorlage wieder her. Änderungen wirken nur auf neue Offboardings.

![Offboarding-Vorlage](../screenshots/225-offboarding-vorlage.png)

**Aufbewahrung:** Abgeschlossene und abgebrochene Offboardings löscht die Werkbank **400 Tage** nach dem Abschluss selbst. Löschen von Hand bleibt Admins vorbehalten.

# Besprechungen

Unter **Werkzeuge → Besprechungen** wird jede Runde mitgeschrieben: **Anwesenheitsliste**, Tagesordnung, **Beschlüsse**, **Aufgaben** und **Informationen**, dazu freie Notizen. Aufgaben gehen per Knopf **direkt ins Kanban** (Seite *Aufgaben*). Gedacht ist die Seite für die Abteilungsleitung und für wiederkehrende Runden wie den Jour fixe. Admins sehen sie immer. Anderen Rollen geben Admins sie unter *Werkzeuge → Berechtigungen* oder *Einstellungen → Rollen* frei (*Besprechungen*: Lesen oder Bearbeiten).

![Besprechungen: Übersicht nach Monaten, mit Reihe, Anwesenheit und offenen Aufgaben](../screenshots/190-besprechungen.png)

**Neue Besprechung:** Titel, Datum, Uhrzeit, Ort und optional eine **Reihe** (z. B. *Abteilungsrunde IT*). Gibt es in der Reihe schon eine Besprechung, bietet der Dialog den **Folgetermin** an: Er übernimmt Teilnehmende (Teilnahme wieder *offen*), Leitung, Protokollführung, Tagesordnung und **alle noch offenen Aufgaben** der letzten Runde. Übernommene Kanban-Aufgaben zeigen auch im Folgetermin ihren aktuellen Stand. Den Folgetermin gibt es auch als Knopf in jeder Besprechung.

![Folgetermin anlegen](../screenshots/195-besprechung-folgetermin.png)

**Anwesenheitsliste** (rechts): Personen hinzufügen (Vorschläge aus den Werkbank-Konten, freie Namen für Gäste), Funktion oder Bereich eintragen und je Person **anwesend**, **entschuldigt** oder **fehlt** setzen. Ein zweiter Klick setzt zurück auf *offen*. **Alle offenen anwesend** spart Klicks. Die Übersicht zeigt die Teilnahme als Balken.

![Besprechung mit Anwesenheitsliste](../screenshots/191-besprechung-anwesenheitsliste.png)

**Ergebnisse:** mit **+ Beschluss**, **+ Aufgabe** und **+ Information** Punkte anlegen, Reihenfolge mit den Pfeilen ändern. Beschlüsse und Aufgaben haben eine **verantwortliche Person**, Aufgaben zusätzlich eine **Fälligkeit**. **Speichern** (oder Strg+S) sichert alles. Ungespeicherte Änderungen zeigt ein Hinweis unten rechts.

**Ins Kanban:** Wer Aufgaben bearbeiten darf (Admins oder *Aufgaben: Bearbeiten*), übernimmt eine Aufgabe mit **Ins Kanban** oder alle auf einmal mit **… ins Kanban** oben. Im Dialog: Zuständig (*wie im Protokoll* oder *selbst auswählen*, dann eine oder mehrere Personen; ohne Auswahl bleibt die Aufgabe ohne Zuständige), Priorität und optional ein Projekt. Die Aufgabe landet in der ersten Spalte *Offen*, mit Schlagwort *Besprechung*, Fälligkeit und einem Hinweis auf die Besprechung in der Beschreibung. Danach zeigt der Punkt Nummer, Spalte und Zuständige der Karte und führt per Klick dorthin.

![Aufgaben ins Kanban übernehmen](../screenshots/192-besprechung-ins-kanban.png)

![Übernommene Aufgaben mit Stand aus dem Kanban](../screenshots/193-besprechung-aufgaben-im-kanban.png)

**Abschließen:** macht die Besprechung unveränderlich (Name und Zeit stehen am Protokoll). Aufgaben lassen sich danach weiter ins Kanban übernehmen. **Wieder öffnen** und **Löschen** dürfen Admins und wer die Besprechung angelegt hat. Beim Löschen bleiben Kanban-Aufgaben erhalten.

**Drucken / PDF:** druckt nur das Protokoll (Kopfdaten, Teilnehmende mit Teilnahme, Tagesordnung, Notizen, Beschlüsse, Aufgaben mit Kanban-Stand, Informationen). Im Druckdialog *Als PDF speichern* wählen.

![Druckansicht des Protokolls](../screenshots/194-besprechung-protokoll-druck.png)

Die Suche oben findet Titel, Notizen, Punkte und Teilnehmende. Die Chips filtern nach Reihe, rechts nach *Entwurf* und *Abgeschlossen*.

# Anwesenheit & Vertretung

Unter **Werkzeuge → Anwesenheit & Vertretung** steht, **wer da ist, wer wen vertritt und wer Rufbereitschaft hat**. Admins sehen die Seite immer. Anderen Rollen geben Admins sie unter *Einstellungen → Rollen* frei (*Anwesenheit & Vertretung*: Lesen oder Bearbeiten).

![Anwesenheit & Vertretung: heute, nächste 14 Tage und Monatsübersicht](../screenshots/196-anwesenheit.png)

Oben stehen vier Karten:

* **Rufbereitschaft jetzt**: Person, Erreichbarkeit, bis wann und wer danach übernimmt.
* **Heute anwesend**: alle Personen mit Werkbank-Zugang, die für heute keine Abwesenheit eingetragen haben. Mobil Arbeitende stehen getrennt unter *Mobil erreichbar*, Personen mit einer eigenen Kategorie, die als anwesend zählt, mit deren Bezeichnung. Die Zahl zählt alle.
* **Heute nicht da** mit Vertretung.
* **Nächste 14 Tage** mit geplanten Abwesenheiten.

Darunter steht die **Monatsübersicht**: eine Zeile je Person, oben die Zeile *Rufbereitschaft*, Wochenenden grau, heute markiert. Die Pfeile wechseln den Monat, **Liste** zeigt dieselben Einträge als Tabelle mit Arbeitstagen. Die Chips der Legende filtern nach Art. Jede eigene Kategorie des Monats hat dort einen eigenen Chip.

**Eintrag anlegen:** **+ Eintrag** oder in der Monatsübersicht auf einen freien Tag einer Person klicken (Person und Datum sind dann vorausgefüllt). Einen bestehenden Balken anklicken zum Ändern oder Löschen. Ein Klick auf eine Person unter *Heute anwesend* öffnet einen neuen Eintrag für heute.

**Wiederkehrend eintragen:** Unter *Wiederholung* **Wöchentlich** wählen, z. B. für *jeden Freitag Mobiles Arbeiten*. Dann einen oder mehrere **Wochentage** antippen, den **Abstand** angeben (alle 1 bis 12 Wochen, gezählt ab dem ersten Termin) und auf Wunsch ein **Ende**. Ohne Ende läuft die Reihe weiter. Darunter stehen die nächsten Termine zur Kontrolle. Das geht bei jeder Art, auch bei *Freitext* und *Rufbereitschaft*. In der Monatsübersicht tragen solche Termine ein Kreispfeil-Zeichen, in der Liste steht der Rhythmus dabei.

![Jeden Freitag Mobiles Arbeiten eintragen](../screenshots/243-anwesenheit-wiederkehrend.png)

Einen Termin der Reihe anklicken und oben festlegen, was geändert wird:

| Auswahl | Ändern | Löschen |
|---|---|---|
| **Nur dieser Tag** | der Termin wird ein einmaliger Eintrag, die Reihe läuft sonst weiter | *Ausfallen lassen*: nur dieser Termin entfällt |
| **Ab diesem Termin** | frühere Termine bleiben, ab hier gilt die neue Regel | die Reihe endet am Tag davor |
| **Ganze Reihe** | alle Termine, auch vergangene | alle Termine, auch vergangene |

Ausgefallene oder einzeln geänderte Tage stehen im selben Fenster unter *Ab diesem Termin* und *Ganze Reihe* und lassen sich dort mit einem Klick wieder aufnehmen. **Einmalige Einträge gehen vor:** Liegt eine Abwesenheit auf einem Freitag mit mobilem Arbeiten, zählt die Person als abwesend. Nach dem Löschen der Abwesenheit ist der Termin wieder da. Zwei Reihen derselben Person dürfen nicht auf denselben Tag fallen (Rufbereitschaft ausgenommen).

**Eigene Kategorie:** Passt keine Art, **Freitext** wählen und die Bezeichnung selbst eingeben, z. B. *Schulung* (bis 40 Zeichen; schon verwendete Bezeichnungen werden vorgeschlagen). Unter *Person zählt als* festlegen, ob die Person damit **abwesend** (dann mit Vertretung) oder **anwesend** ist. Die Bezeichnung steht überall als Art des Eintrags, auch auf der Startseite.

**Bemerkung:** Jede Art hat ein freiwilliges, mehrzeiliges Textfeld (bis 300 Zeichen), z. B. für Übergaben oder Zeiten. Der Text steht in den Karten oben, in der Liste und im Balken der Monatsübersicht. Bei eintägigen Einträgen zeigt dort ein Punkt, dass es einen Text gibt (vollständig beim Überfahren). Alle mit Zugriff auf die Seite können ihn lesen. Auf der Startseite erscheint er nicht.

![Eintrag mit Vertretung](../screenshots/197-anwesenheit-eintrag.png)

| Art | Bedeutung | Zusatzfeld |
|---|---|---|
| Persönlich abwesend | nicht da, **ohne Angabe des Grundes** (also ohne Urlaub, Krankheit, Gleitzeit …) | Vertretung |
| Dienstlich abwesend | dienstlich unterwegs (Dienstreise, Fortbildung, Außentermin) | Vertretung |
| Mobiles Arbeiten | erreichbar, aber nicht vor Ort | – |
| Rufbereitschaft | zuständig außerhalb der Arbeitszeit | Erreichbar über (z. B. Bereitschaftshandy) |
| Freitext | eigene Kategorie mit selbst eingegebener Bezeichnung (z. B. Schulung, Messe, Inventur) | Bezeichnung, zählt als abwesend oder anwesend; bei abwesend Vertretung |

* Abwesenheiten derselben Person dürfen sich nicht überschneiden (die Werkbank nennt den vorhandenen Eintrag). Rufbereitschaften dürfen parallel laufen (z. B. Linux und Windows).
* Ist die **Vertretung in der Zeit selbst abwesend**, wird trotzdem gespeichert, aber ein Hinweis erscheint.
* **Keine Gründe:** *Persönlich abwesend* nennt bewusst keinen Grund (auch nicht Urlaub oder Krankheit). Gesundheitsangaben gehören nicht in die Werkbank, auch nicht in die Bemerkung oder die Bezeichnung einer eigenen Kategorie.
* **Heute anwesend** richtet sich nur nach den Einträgen: Feiertage kennt die Werkbank nicht, am Wochenende steht ein Hinweis dabei.
* Einträge löscht die Werkbank **400 Tage nach ihrem Ende** von selbst. Bei laufenden Reihen verschwinden Termine, die länger als 400 Tage zurückliegen.
* **In den Aufgaben:** Auf der Seite *Aufgaben* legt **Anwesenheit einblenden** die Einträge über Board, Liste und Zeitstrahl (siehe *Anwesenheit einblenden*). Die Schaltfläche sehen nur Personen, denen diese Seite hier freigegeben ist.

![Anwesenheit im Darkmode](../screenshots/198-anwesenheit-dunkel.png)

# Links

Unter **Links** gibt es zwei Reiter: **Abteilung** mit den gemeinsamen Links für alle und **Meine Links** mit den persönlichen.

## Abteilungs-Links

Die Abteilungs-Links sehen Admins, User-Help-Desk und Abteilungsleitung gleich, auf der Seite *Links* und auf der Startseite. Externe sehen sie nicht. Typisch: Microsoft-365-Admin, Firewall, vCenter, Backup-Konsole, Ticketsystem, Herstellerportale. Nur **Admins** pflegen sie (anlegen, ändern, löschen), und jede Änderung steht im Protokoll. Für alle anderen ist die Liste nur lesbar.

![Abteilungs-Links](../screenshots/101-links-abteilung.png)

## Meine Links

Unter **Meine Links** legt jede Person ihre häufig genutzten Seiten ab: Admin-Oberflächen von Firewall, Switches und Hypervisor, Wiki, Herstellerportale. So braucht es keine Browser-Favoriten, und die Sammlung ist an jedem Rechner gleich.

![Meine Links](../screenshots/42-meine-links.png)

* **Link hinzufügen**: Titel, Adresse (`http://` oder `https://`), Kategorie (z. B. *Netzwerk* oder *Abteilung → Admins*), eine Notiz und ein **Symbol** aus den Symbolen der Werkbank (Suche auf Englisch, z. B. *server*, *mail*, *lock*). Ohne Symbol zeigt die Kachel den Anfangsbuchstaben. Das gilt genauso für Abteilungs-Links.
* Links öffnen sich in einem neuen Tab. Zum Bearbeiten oder Löschen auf den Stift an der Kachel klicken.
* Die Links unter *Meine Links* sind **persönlich**: Niemand sonst sieht sie, auch keine Admins über die Oberfläche.

![Link anlegen](../screenshots/43-link-anlegen.png)

## Kategorien, Unterkategorien und Farben

Links lassen sich in **Kategorien** und eine Ebene **Unterkategorien** ordnen, z. B. *Abteilung* mit den Unterkategorien *Admins* und *UHD*. Das gilt für *Meine Links* (eigene Kategorien, nur für das eigene Konto) und für die *Abteilungs-Links* (gemeinsame Kategorien, die nur Admins ändern; jede Änderung steht im Protokoll).

![Abteilungs-Links mit Unterkategorien (dunkel)](../screenshots/115-links-abteilung-dunkel.png)

* **Kategorien** (Knopf oben rechts) zeigt alle Kategorien als Baum: Pfeile ändern die Reihenfolge, das Ordner-Symbol legt eine Unterkategorie an, der Stift öffnet Name, Farbe und Ebene. *Kategorie anlegen* legt eine neue oberste Kategorie an.
* Am Kopf jeder Kategorie: **Link hier hinzufügen** (Kategorie ist vorgewählt), **Unterkategorie anlegen** und **Farbe/Name** (Paletten-Symbol).
* **Farbe**: *Auto* wählt einen Farbton aus dem Namen. Dazu gibt es sechs Farbtöne des Designs, die sich hell und dunkel anpassen, elf feste Farben und *Eigene* mit freiem Farbwähler. Unterkategorien ohne eigene Farbe übernehmen die Farbe der Oberkategorie. Die Farbe gilt für Überschrift, Symbol und Rahmen der Kacheln, auch auf der Startseite.
* **Liegt in** verschiebt eine Kategorie unter eine andere oder zurück auf die oberste Ebene. Eine Kategorie mit eigenen Unterkategorien bleibt oben (nur zwei Ebenen).
* Im Link-Fenster legt **Neue Kategorie …** direkt eine Kategorie an und wählt sie für den Link aus.
* **Löschen** einer Kategorie löscht keine Links: Links einer Unterkategorie wandern in die Oberkategorie, Links einer obersten Kategorie (samt ihrer Unterkategorien) nach *Ohne Kategorie*.

![Kategorie bearbeiten: Farbe wählen](../screenshots/113-link-kategorie-farbe.png)

![Kategorien sortieren](../screenshots/114-link-kategorien.png)

::: warning
Keine Zugangsdaten in Adresse oder Notiz speichern. Adressen mit Benutzername und Kennwort (`https://user:pw@…`) lehnt die Werkbank ab. Kennwörter gehören in den Vault.
:::

# Einstellungen (nur Admins)

Die Einstellungen haben die Reiter **Nutzer**, **Rollen**, **Protokoll**, **Härtung**, **Statusseite** und **Zertifikat**.

## Nutzer

Die Konten kommen aus dem zentralen Keycloak. Die Werkbank vergibt hier den **Werkbank-Zugang** und hilft bei Kennwort und zweitem Faktor, ähnlich wie die Benutzerverwaltung im Portal.

![Nutzerverwaltung](../screenshots/44-nutzerverwaltung.png)

| Aktion | Wirkung |
|---|---|
| **Werkbank-Zugang** (Admin / User-Help-Desk / Abteilungsleiter / Extern / Kein Zugang) | setzt die Gruppe `/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter` bzw. `/Werkbank-Extern`. Laufende Sitzungen werden beendet, damit die Änderung sofort gilt. Ohne Authenticator-App muss die Person sie bei der nächsten Anmeldung einrichten. |
| **vCenter, ISP, Proxy …** (Häkchen, eine Spalte je Oberfläche; nur wenn der vCenter-Bastion angebunden ist) | erlaubt der Person diese eine Oberfläche, siehe *Oberflächen am vCenter-Bastion*. |
| **Kennwort zurücksetzen** (Schlüssel) | erzeugt ein temporäres Kennwort, das **nur einmal** angezeigt wird. Bei der nächsten Anmeldung muss ein eigenes vergeben werden. |
| **Zweiten Faktor zurücksetzen** (Handy) | entfernt die Authenticator-App, z. B. bei Handyverlust. Die Einrichtung wird bei der nächsten Anmeldung verlangt. |
| **Sitzungen beenden** | meldet die Person überall ab. |
| **Sperren / Entsperren** | Das Konto kann sich danach nirgends mehr anmelden, auch nicht im Portal. |
| **Konto löschen** (Papierkorb) | löscht das Konto endgültig, siehe *Konto löschen*. |

Über das Suchfeld lassen sich auch Konten **ohne** Werkbank-Zugang finden, um ihnen einen Zugang zu geben.

### Oberflächen am vCenter-Bastion

Das vCenter und weitere Weboberflächen des Management-Netzes (z. B. IBM Storage Protect, Proxy) sind nur über den **vCenter-Bastion** erreichbar. Wer hineindarf, legen Admins hier je Person fest, für ganze Rollen unter *Einstellungen → Rollen* (siehe *Bastion je Rolle*):

1. *Einstellungen → Nutzer*, in der Zeile der Person die Spalte der Oberfläche anhaken und bestätigen. Die Person braucht einen Werkbank-Zugang. Am eigenen Konto geht es nicht, das übernimmt eine andere Admin-Person.
2. Die Person sieht die Oberfläche spätestens nach einer Minute (Seite neu laden) unter **Bastion** im Menü. Ein Klick auf die Kachel öffnet sie in einem **neuen Tab**.
3. Am Bastion meldet sie sich mit Kennwort und zweitem Faktor an, danach im vCenter selbst wie gewohnt.

Steht unter einem Häkchen *über Rolle*, kommt die Oberfläche über die Rolle der Person und lässt sich nur dort abschalten.

Das Häkchen zu entfernen entzieht genau diese Oberfläche und beendet die Sitzungen. *Kein Zugang* zur Werkbank entzieht alle Oberflächen. Fehlt der Menüpunkt *Bastion* oder die Kachel oder erscheint „Kein Zugang zu dieser Oberfläche“, fehlt das Häkchen.

Die Spalten erscheinen nur, wenn der vCenter-Bastion angebunden ist (Installationsanleitung, Abschnitt *Optional – vCenter-Bastion anbinden*).

### Nutzer anlegen

**Nutzer anlegen** öffnet einen Dialog für Vorname, Nachname, Anmeldename (wird aus dem Namen vorgeschlagen, z. B. `jana.koehler`), optional E-Mail und den **Werkbank-Zugang**. Vorgabe ist *Kein Zugang*: Das Konto kann sich dann im Service-Portal anmelden, sieht in der Werkbank aber nichts. Mit einem Werkbank-Zugang, gleich welcher Rolle, muss die Person bei der ersten Anmeldung zusätzlich die Authenticator-App einrichten.

![Nutzer anlegen](../screenshots/63-nutzer-anlegen.png)

Danach erscheint **einmalig** das temporäre Kennwort. Bei der ersten Anmeldung verlangt Keycloak ein eigenes. Die Werkbank prüft direkt nach dem Anlegen, ob das Konto **mehr** Rechte hat als vergeben (z. B. weil im Realm eine Werkbank-Rolle als Standardrolle hinterlegt ist), und warnt dann rot.

![Konto angelegt](../screenshots/64-nutzer-angelegt.png)

### Konto löschen

Der Papierkorb in der Zeile löscht ein Konto **endgültig** in Keycloak. Weil sich Werkbank und Service-Portal ein Keycloak teilen, kann sich die Person danach **auch im Portal nicht mehr anmelden**. Zur Bestätigung den Anmeldenamen eintippen.

![Konto löschen](../screenshots/102-konto-loeschen.png)

* Löschen geht nur für Konten **mit Werkbank-Zugang** und für Konten, die **in der Werkbank angelegt** wurden. Reine Portal-Konten verwaltet das Service-Portal.
* Das **eigene Konto** und der **letzte Admin** lassen sich nicht löschen.
* Entfernt werden außerdem die Werkbank-Daten der Person: persönliche Links, Gelesen-Vermerke, Vault-TOTP und der Eintrag in der Auswahl „Zuständig“. Aus ihren **offenen Aufgaben** wird die Person ausgetragen; weitere Zuständige bleiben, sonst ist die Aufgabe danach ohne Zuständige. Der Verlauf der Aufgabe vermerkt das.
* **Bleiben** als Nachweis: Protokoll, Aufgabenverlauf und Kommentare, Lagerjournal, Transponder-Verlauf.

Nur vorübergehend abwesend (Elternzeit, Krankheit)? Dann **sperren** statt löschen.

### Selbst registrierte Konten

Die Selbstregistrierung gehört dem Service-Portal und bleibt dort an. Solche Konten haben in der Werkbank **keine Rechte**, bis eine Admin-Person ihnen hier einen Zugang gibt. Der grüne Hinweis oben in der Nutzerliste bestätigt das laufend: Er prüft, dass weder Standardrollen noch Standardgruppen des Realms Werkbank-Zugang geben. Ist er rot, auf dem Server `sudo /srv/werkbank/app/install/keycloak-setup.sh` erneut ausführen (Installationsanleitung, *Schritt 5 – Keycloak einrichten*). Das Skript nimmt Werkbank-Rollen und -Gruppen aus den Standards heraus.

![Temporäres Kennwort](../screenshots/45-nutzer-kennwort.png)

::: note
Schutzregeln: Das **eigene Konto** lässt sich hier nicht ändern, der **letzte Admin** kann weder entfernt noch gesperrt werden. Kennwort, zweiter Faktor und Sperre gehen nur bei Konten mit Werkbank-Zugang. Alle anderen Konten verwaltet das Service-Portal. Jede Aktion steht im Protokoll, das temporäre Kennwort nicht. Es bitte persönlich oder telefonisch weitergeben, nicht per E-Mail.
:::

## Rollen

Hier legen Admins fest, welche Seiten der **User-Help-Desk**, die **Abteilungsleitung** und **Externe** sehen: je Seite *Aus*, *Lesen* oder *Bearbeiten*. Darunter stehen die Freigaben der Werkzeuge (wie unter *Werkzeuge → Berechtigungen*), der Abschnitt **Bastion** und die **Startseite je Rolle**. **Speichern** übernimmt die Freigaben. Die Änderung gilt nach spätestens 15 Sekunden und steht im Protokoll. Betroffene sehen neue Menüpunkte nach dem Neuladen der Seite.

![Rollenverwaltung](../screenshots/74-rollen.png)

| Seite | Lesen | Bearbeiten |
|---|---|---|
| **Aufgaben** | Board, Liste, Zeitstrahl und wiederkehrende Aufgaben ansehen | anlegen, ändern, kommentieren, übernehmen; Löschen bleibt Admins |
| **Uptime** | Dienste, Verfügbarkeit, Ereignisse | Monitore und Wartungsfenster anlegen und ändern; die öffentliche Statusseite bleibt Admins |
| **Server & IPs** | Server, Netze, freie Adressen, Export, Patch-Stand im Steckbrief | anlegen und ändern; Bezüge zum Vault bleiben unsichtbar |
| **Lager** | Bestand, Geräte, Personen, Transponder, Journal | Artikel und Geräte anlegen, ausgeben, zurücknehmen |
| **Dokumentation** | Seiten ansehen und herunterladen | Seiten anlegen und ändern; Löschen bleibt Admins |
| **Zertifikats-Ablauf** | Ablaufdaten aller Zertifikate, als Menüpunkt *Zertifikate*; Verweise in den Vault fehlen | gibt es nicht |
| **Onboarding intern** | Onboardings und Vorlagen ansehen | starten, Schritte abhaken und ändern, Vorlagen pflegen; Löschen bleibt Admins |
| **Offboarding** | Offboardings, was die Person noch hat, Vorlage | starten, abhaken, abschließen, Vorlage pflegen. Übertragen an die Nachfolge nur mit *Aufgaben* bzw. *Dokumentation: Bearbeiten*; Konto sperren und Namen der Vault-Einträge nur Admins |
| **Besprechungen** | Besprechungen, Anwesenheitslisten und Ergebnisse ansehen und drucken | anlegen, mitschreiben, abschließen; eigene wieder öffnen und löschen. Ins Kanban übernehmen nur mit *Aufgaben: Bearbeiten* |
| **Anwesenheit & Vertretung** | wer da ist, Vertretungen, Rufbereitschaft mit Erreichbarkeit | Einträge für alle Personen anlegen, ändern, löschen |

Vorgabe ist überall *Aus*, ausgenommen das Lager für den User-Help-Desk (*Bearbeiten*). *Onboarding intern*, *Offboarding*, *Besprechungen* und *Anwesenheit & Vertretung* tragen einen orangefarbenen Hinweis, weil dort personenbezogene Angaben stehen.

Vault, Protokoll, Einstellungen, **Sicherheit**, **SSH** und **Remote Desktop** sind grau markiert und bleiben **nur Admin**. Der Grund steht daneben. Auch auf freigegebenen Seiten sehen andere Rollen keine Vault-Einträge. Wer *Server & IPs* hat, sieht den Patch-Stand eines Servers im **Steckbrief**, aber nicht die Übersicht unter *Sicherheit*.

![Freigebbare und gesperrte Seiten](../screenshots/138-rollen-sicherheit-onboarding.png)

### Bastion je Rolle

Im Abschnitt **Bastion** lassen sich vCenter, ISP, ISP Plus, Proxy und weitere Oberflächen am vCenter-Bastion für User-Help-Desk, Abteilungsleitung und Externe freigeben.

![Bastion je Rolle freigeben](../screenshots/235-rollen-bastion.png)

* Mit **Speichern** bekommen alle Personen der Rolle den Zugang, auch wer später dazukommt (spätestens nach fünf Minuten). Fehlt der zweite Faktor, wird er bei der nächsten Anmeldung verlangt.
* **Abschalten** entzieht den Zugang und beendet die Sitzungen. Wer die Oberfläche zusätzlich einzeln bekommen hat, behält sie.
* Wechselt eine Person die Rolle, gelten die Oberflächen der neuen Rolle. Wird sie Admin, fallen die der alten Rolle weg.
* **Admins** bekommen Oberflächen nur einzeln durch eine andere Admin-Person (*Einstellungen → Nutzer*). So kann sich niemand selbst freischalten.
* Meldet die Seite, dass Keycloak noch nicht alles übernommen hat, versucht die Werkbank es alle fünf Minuten erneut. Danach unter *Nutzer* prüfen.
* „Noch nicht eingerichtet“ heißt: Der vCenter-Bastion ist nicht angebunden, `BASTION_URL` fehlt (Installationsanleitung, Abschnitt *Optional – vCenter-Bastion anbinden*).

### Rolle Extern

Für **Dienstleister und Partner** (z. B. die Firma, die das Netzwerk betreut) gibt es die Rolle **Extern** (Gruppe `/Werkbank-Extern`). Externe sehen nur die Startseite, ihre eigenen Links, die Glocke und **genau die Seiten und Werkzeuge**, die unter *Einstellungen → Rollen* in der Spalte *Extern* freigegeben sind, z. B. *Server & IPs* nur lesen für den Netzwerkdienstleister. Die **Abteilungs-Links**, Vault, Protokoll und Einstellungen sehen sie nie.

![Startseite für Externe](../screenshots/104-extern-start.png)

Externe Zugänge möglichst befristen: nach Ende des Auftrags den Zugang entziehen oder das Konto löschen. Bei der Zugriffsprüfung je Quartal und der halbjährlichen Prüfung der Gruppen die Gruppe `/Werkbank-Extern` besonders prüfen.

### Startseite je Rolle

Der Abschnitt **Startseite je Rolle** zeigt für Admin, User-Help-Desk, Abteilungsleitung und Extern, ob die Werkbank-Vorgabe gilt oder eine eigene, wer sie zuletzt geändert hat und wie viele Personen ihre Startseite selbst angepasst haben.

![Startseite je Rolle](../screenshots/213-rollen-startseite.png)

**Gestalten** öffnet die Startseite so, wie die Rolle sie sieht (mit den Daten des eigenen Kontos). Karten wie gewohnt verschieben, verbreitern oder ausblenden, dann **Als Vorgabe speichern**. Mit dem Haken *Persönliche Anpassungen dieser Rolle verwerfen* bekommen alle Personen der Rolle die neue Vorgabe, sonst nur die, die nichts selbst angepasst haben. **Werkbank-Standard** stellt die mitgelieferte Vorgabe wieder her. Karten zu Seiten, die der Rolle nicht freigegeben sind, erscheinen trotzdem nicht. Änderungen stehen im Protokoll (`home.role_layout`).

![Vorgabe einer Rolle gestalten](../screenshots/214-startseite-rolle-gestalten.png)

## Protokoll

Der Reiter **Protokoll** zeigt jede Änderung und jeden Zugriff auf Geheimnisse: Zeit, Person, Aktion, Objekt und Ergebnis. Auch abgewiesene Zugriffe (fehlende Rolle, fehlender zweiter Faktor) stehen darin. Über den Filter lässt sich nach Bereich eingrenzen.

![Protokoll](../screenshots/21-protokoll.png)

Einträge können weder geändert noch gelöscht werden. Nach der Aufbewahrungsfrist (Vorgabe 365 Tage) entfernt die Werkbank sie von selbst.

Sind Admins verschiedenen Dienststellen zugeordnet (siehe *Vault und Dienststellen* im Kapitel *Vault*), sehen nur die Admins der Haupt-Dienststelle das vollständige Protokoll und dürfen es exportieren. Für die übrigen fehlen fremde Vault-Vorgänge.

### Hashkette prüfen

Jeder Eintrag trägt den SHA-256-Hash seines Vorgängers. Die Spalte **Hash** zeigt den Anfang, der Tooltip den ganzen Hash und den Vorgänger. **Kette prüfen** rechnet alle Einträge nach und meldet:

| Meldung | Bedeutung |
|---|---|
| geändert | Inhalt eines Eintrags passt nicht mehr zu seinem Hash |
| Lücke | ein Eintrag fehlt (gelöscht), ohne dass die Aufbewahrung ihn entfernt hat |
| eingeschoben | zwei Einträge verweisen auf denselben Vorgänger |
| Checkpoint | ein signierter Zwischenstand passt nicht mehr (z. B. Ende abgeschnitten oder Kette komplett neu berechnet) |

![Hashkette geprüft](../screenshots/65-protokoll-hashkette.png)

Ist die Kette intakt, setzt die Werkbank einen **signierten Checkpoint** (HMAC mit einem Schlüssel außerhalb der Datenbank). Dieselbe Prüfung läuft täglich von selbst. Bei Abweichungen kommt eine rote Meldung in die Glocke aller Admins.

**Exportieren** lädt das Protokoll als JSON-Lines-Datei. Damit kann z. B. die Revision die Kette **ohne Zugang zur Werkbank** prüfen, auf einem Rechner mit Node.js und dem Skript aus dem Repository:

```bash
node scripts/verify-audit.mjs werkbank-protokoll-2026-12-14-10-32-00.jsonl --key secrets/werkbank_audit_key
```

Ohne `--key` prüft das Skript die Hashkette, mit Schlüssel zusätzlich die Signaturen der Checkpoints. Exit-Code 0 heißt intakt. Die Schlüsseldatei beschreibt das Kryptokonzept (Abschnitt *Schlüssel für die Checkpoints des Protokolls*).

## Härtung

Der Reiter zeigt, wie gut der Werkbank-Server selbst gehärtet ist. Oben stehen der Anteil erfüllter Prüfungen, Abweichungen, Hinweise und **nicht umgesetzte** Maßnahmen. Darunter folgen:

* alle Prüfungen des Servers nach Bereichen: System, SSH, Netz, Konten, Dateien (weltweit beschreibbare und herrenlose Dateien, SUID), Protokollierung, Updates & Integrität, Container, Betrieb. Dazu gehören Kernel-Bootparameter, Container-Laufzeit, offene Ports und das Alter des Backups.
* die **Heap-Härtung** (GrapheneOS hardened_malloc je Dienst und in den Containern), oben als eigener Kasten mit allen Diensten,
* die Prüfungen der Anwendung: Pflicht zum zweiten Faktor, Vault-TOTP, OpenBao, Kopplung, Statusseite und der Checkpoint des Protokolls,
* Live-Prüfungen der Keycloak-Anmeldung: Brute-Force-Schutz, HTTPS, Kennwortlänge, Token- und Sitzungsdauer, Ereignisprotokoll.

![Härtung](../screenshots/47-haertung.png)

Der Bericht entsteht **stündlich auf dem Server** (root-Timer, `verify.sh` aus der BSI-Härtung). Die Werkbank liest ihn nur. Der Filter *Abweichungen & Hinweise* blendet alles Erfüllte aus.

**Nicht umgesetzt** (lila) sind BSI-Maßnahmen, die die Härtung bewusst nicht von selbst umsetzt, z. B. GRUB-Passwort, eigene Partitionen, Festplattenverschlüsselung, Virenschutz, zentraler Log-Server oder Signaturprüfung der Container-Images. Jede Zeile nennt den Grund und die Kompensation. Sie zählen nicht als Abweichung. Ein Klick auf die lila Kachel oder den Filter *Nicht umgesetzt* zeigt nur diese Liste. Wird eine Maßnahme nachgerüstet, erkennt die Prüfung das und zeigt sie als erfüllt.

![Nicht umgesetzte Maßnahmen mit Begründung](../screenshots/73-haertung-nicht-umgesetzt.png)

Bei neuen Abweichungen meldet sich die Glocke. Ist der Bericht älter als drei Stunden, steht *veraltet* daneben.

**Exportieren (Nachweis für Audits):** *PDF / Drucken* öffnet die Druckansicht des Browsers mit dem vollständigen Bericht, unabhängig vom gewählten Filter: Server, Zeitpunkt der Prüfung, Exportdatum und exportierende Person, Ergebnis, zuerst Abweichungen und Hinweise, dann alle bewusst nicht umgesetzten Maßnahmen mit Begründung, danach alle Prüfungen und eine Zeile für Prüfvermerk und Unterschrift. Als Drucker *Als PDF speichern* wählen. *CSV* liefert dieselben Zeilen für Excel (Semikolon, UTF-8), *JSON* die Rohdaten. Der Export entsteht im Browser aus dem angezeigten Bericht. Vorher bei Bedarf *Neu laden*.

## Statusseite

Hier wird die öffentliche Statusseite gestaltet. Links steht der Editor, rechts eine **Live-Vorschau**, die genau zeigt, was Nutzerinnen und Nutzer sehen (umschaltbar zwischen *Desktop* und *Handy*). Änderungen sind zunächst nur ein Entwurf: Öffentlich werden sie erst mit **Speichern**, **Verwerfen** stellt den gespeicherten Stand wieder her.

| Bereich | Was sich einstellen lässt |
|---|---|
| Texte | Überschrift (leer = Vorgabe aus `PUBLIC_STATUS_TITLE`), Einleitung (bis 500 Zeichen), Kontakt in der Fußzeile (z. B. Funktionspostfach und Hotline) |
| Hinweis-Banner | Text oben auf der Seite (bis 300 Zeichen) mit Art *Information*, *Wartung*, *Warnung* oder *Störung*, z. B. für angekündigte Wartungen. Leer = kein Banner |
| Anzeige | 30-Tage-Balken und Verfügbarkeit in Prozent einzeln ein- oder ausblenden |
| Dienste | je Monitor öffentlich ja/nein, öffentlicher Name, öffentliche Gruppe und Reihenfolge (Pfeile) |

Die Vorschau rechnet mit den echten Statuswerten, zeigt aber nie mehr als die öffentliche Seite. Jede gespeicherte Änderung steht im Protokoll (`statuspage.update`). Ist die Statusseite auf dem Server ausgeschaltet (`PUBLIC_STATUS_ENABLED=0`), lässt sie sich trotzdem vorbereiten.

![Statusseite gestalten mit Live-Vorschau](../screenshots/48-statusseite-verwaltung.png)

![Vorschau in Handy-Breite (dunkel)](../screenshots/54-statusseite-vorschau-handy.png)

::: tip
In den Kontakt gehören Funktionsadressen (IT-Service, Hotline), keine Namen einzelner Beschäftigter. Die Seite ist ohne Anmeldung lesbar.
:::

## Zertifikat

Hier wird das **TLS-Zertifikat der Werkbank** ausgetauscht, ohne Anmeldung am Server, genau wie im Service-Portal. Links steht das Zertifikat, das der Proxy gerade ausliefert (Aussteller, Laufzeit, Schlüssel, Kette, Fingerabdruck), rechts der Upload.

![TLS-Zertifikat hochladen](../screenshots/62-zertifikat-hochladen.png)

1. **.p12/.pfx-Datei** mit Serverzertifikat, privatem Schlüssel und Zwischenzertifikaten wählen, Passwort der Datei eingeben, Begründung bzw. Change-Nummer eintragen.
2. **Prüfen:** Die Werkbank prüft, ob Schlüssel und Zertifikat zusammenpassen, ob der Hostname der Werkbank enthalten ist, die Laufzeit, die Schlüsselstärke (BSI TR-02102) und den Verwendungszweck. Fehler und Warnungen stehen darunter.
3. **Zertifikat aktivieren:** Nach der Bestätigung übernimmt der Proxy das Zertifikat innerhalb von etwa 15 Sekunden ohne Unterbrechung. Ist es fehlerhaft, bleibt das bisherige aktiv.

**Server-Zertifikat wiederherstellen** entfernt das hochgeladene Zertifikat. Dann gilt wieder `proxy/certs/tls.crt` vom Server. Hochladen und Entfernen stehen im Protokoll (ohne Passwort und Schlüssel).

Darunter steht die Übersicht **Automatisch ausrollen** für Zertifikate aus dem Vault (siehe *Zertifikat automatisch ausrollen*).

# Mobil

Die Werkbank funktioniert auch auf dem Smartphone. Die Navigation liegt dann unten.

![Startseite mobil](../screenshots/52-mobil-startseite.png){width=32%} ![Uptime mobil](../screenshots/22-mobil-uptime.png){width=32%} ![Statusseite mobil](../screenshots/53-mobil-statusseite.png){width=32%}

Die Navigation lässt sich am Handy seitlich wischen, wenn nicht alle Bereiche nebeneinander passen.

# Häufige Fragen

**Eine Kollegin hat ihr Handy verloren und kommt nicht mehr rein.**
*Einstellungen → Nutzer*, beim Konto **Zweiten Faktor zurücksetzen**. Bei der nächsten Anmeldung richtet sie die App neu ein. Das geht nur durch eine andere Admin-Person, nicht am eigenen Konto.

**Unter *Einstellungen → Härtung* steht kein Bericht vom Server.**
Den stündlichen Bericht richtet die Härtung (`harden.sh`) ein. Fehlt er, auf dem Server im Verzeichnis `/srv/werkbank/app` den Befehl `sudo fedora-hardening/scripts/install-security-report.sh` ausführen und prüfen, dass `SECURITY_REPORT_DIR` auf `/var/lib/werkbank-security` zeigt (Installationsanleitung, Anhang B).

**Warum ist ein Monitor rot, obwohl der Dienst läuft?**
Meist fehlt eine Firewall-Freigabe vom Werkbank-Server zum Ziel, oder das Zertifikat ist nicht vertrauenswürdig. Die Meldung in den Details nennt den Grund.

**Der Vault fragt nach einem Code, obwohl ich angemeldet bin.**
Das ist gewollt: Der Vault hat einen eigenen Einmalcode (siehe *Vault entsperren*). Die Entsperrung gilt 10 Minuten.

**Der Vault sagt „versiegelt“.**
Der Server wurde neu gestartet, oder jemand hat den Vault von Hand versiegelt. Drei Personen mit Schlüsselteil geben ihren Teil auf der Vault-Seite ein (siehe *Vault nach Neustart entsperren*) oder auf dem Server mit dem Skript (Betriebskonzept, Abschnitt *OpenBao entsperren*).

**KeePass Auto-Type tippt nichts oder das Falsche in die Code-Abfrage.**
Im KeePass-Eintrag die Sequenz `{TOTP}{ENTER}` (KeePass 2: `{TIMEOTP}{ENTER}`) und die Fenster-Zuordnung `*Vault entsperren*` setzen. Vor Auto-Type einmal ins Browserfenster klicken, das Codefeld bekommt den Fokus dann von selbst.

**Ich habe ein Kennwort versehentlich in die Beschreibung geschrieben.**
Beschreibung sofort ändern und das Kennwort am Zielsystem wechseln, denn die Beschreibung ist unverschlüsselt in Datenbank und Backups.

**Wer sieht meine Vault-Einträge?**
Alle Admins, ausgenommen die persönlichen Einträge: Einen SSH-Schlüssel nutzt nur, wer ihn hochgeladen hat, und einen RDP-Zugang sieht nur die Person selbst. Andere Rollen sehen den Vault nie. Für Personen ohne Werkbank-Konto gibt es bei Zertifikaten **Bereitstellen** (siehe *Zertifikat an Personen ohne Konto bereitstellen*).

**Eine Kollegin sieht das Whiteboard (oder ein anderes Werkzeug) nicht.**
Für ihre Rolle ist das Werkzeug nicht freigegeben. Eine Admin-Person setzt unter *Werkzeuge → Berechtigungen* den Haken.

**Ein Server meldet seinen Patch-Stand nicht.**
Auf dem Server `sudo werkbank-patch-agent` von Hand starten (Windows: `C:\ProgramData\WerkbankAgent\werkbank-patch-agent.ps1`). Die Meldung nennt den Grund. Häufig sind: Token widerrufen (401), Netz des Servers nicht zugelassen (403; `AGENT_ALLOW_CIDR`, mit `PATCH_STRICT_IP=1` auch eine andere IP als im Inventar) oder eine Firewall dazwischen.

**Das SSH-Terminal sagt „Vault gesperrt“.**
Erst den Vault mit dem eigenen Einmalcode entsperren. Die Entsperrung gilt 10 Minuten, eine laufende Sitzung bleibt danach bestehen.

**RDP: „Anmeldung fehlgeschlagen“.**
Benutzer, Domäne und Kennwort im Vault-Eintrag prüfen. Das Konto muss sich per Remotedesktop anmelden dürfen (Gruppe *Remotedesktopbenutzer* bzw. Administratoren, GPO *Anmelden über Remotedesktopdienste zulassen*).

**RDP: „Der Server bietet keine Anmeldung auf Netzwerkebene (NLA) an“.**
Auf dem Server unter *Systemeigenschaften → Remote* „Verbindungen nur von Computern zulassen, auf denen Remotedesktop mit Authentifizierung auf Netzwerkebene ausgeführt wird“ einschalten. Nur für Altsysteme ohne NLA kann der Betrieb `RDP_SECURITY=tls` setzen.

**RDP: Das Bild bleibt schwarz oder die Verbindung bricht sofort ab.**
Meist passt das gespeicherte Zertifikat nicht mehr (der Dialog zeigt dann *geändert*) oder TCP 3389 ist vom Werkbank-Server aus gesperrt. Den Dialog erneut öffnen. Er ruft das Zertifikat jedes Mal frisch ab und nennt den Grund.

**Ein Monitor zeigt „Wartung“, obwohl nichts geplant ist.**
*Uptime → Wartungsfenster* prüfen. Ein Fenster mit *Alle Monitore* betrifft alles. **Jetzt beenden** hebt es auf.

# Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| bis 1.7 | Dezember 2026 | Laufend ergänzt mit jeder neuen Funktion, zuletzt um Honeypot, wiederkehrende Einträge und eigene Kategorien in *Anwesenheit & Vertretung* sowie die Oberflächen am vCenter-Bastion |
| 1.8 | Dezember 2026 | Gesamtüberarbeitung gegen den Stand der Anwendung. Kapitel folgen jetzt dem Menü: *Remote Access* ist ein eigenes Kapitel, Patch-Stand und Sitzungen stehen unter *Sicherheit*, das Protokoll unter *Einstellungen*. Neu: Abschnitt *Wer sieht was?* für alle vier Rollen, vollständige Liste der Meldungen in der Glocke, Tabelle der Seiten-Freigaben, mehrere Zuständige und *Anwesenheit einblenden* bei den Aufgaben. Alle Bilder neu aufgenommen, sie zeigen Beispieldaten. Menüpunkt *Bastion* statt *Infrastruktur*. Berichtigt: Startseite je Rolle, Annahme der Agent-Meldungen, mitgelieferte Schnellbefehle, Sichtbarkeit der Vault-Einträge, Befehle auf dem Server |
| 1.9 | Dezember 2026 | Abruf eines Übernahmeprotokolls steht im Protokoll; Bilder mit AlmaLinux statt Fedora, *Vault* statt *Tresor* und der schmaleren Nutzertabelle |
| 1.10 | Dezember 2026 | Patch-Stand: Das Suchfeld über der Paketliste erscheint erst bei mehr als zwölf Paketen. Zehn Bilder zu Vault, OpenBao und Abholseite neu aufgenommen, ohne die Sätze, die nur die Demo zeigt |
| 1.11 | Januar 2027 | Neuer Reiter *Sicherheit → Log-Server*: Zustand des zentralen Log-Servers, Suche in den Protokollen, Siegelkette, Verbinden; alles erst nach Angabe eines Anlasses |
| 1.12 | Januar 2027 | Hell und Dunkel folgen von selbst dem Betriebssystem (*Automatisch*) |
| 1.13 | Januar 2027 | SSH-Terminal im neuen Aussehen: ein Fenster mit Kopf- und Statuszeile, eingefärbte Ausgabe, Farbschemas, Schrift und Cursor unter *Darstellung*; Bilder der Kapitel zu SSH und weitere neu aufgenommen |
