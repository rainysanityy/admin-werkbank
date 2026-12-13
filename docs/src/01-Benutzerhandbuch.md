---
title: "Benutzerhandbuch"
subtitle: "Admin-Werkbank – Bedienung für Administratorinnen und Administratoren"
version: "0.1"
date: "Dezember 2026"
classification: "Intern"
audience: "Administratorinnen und Administratoren mit Werkbank-Rolle"
---

# Einleitung

Die **Admin-Werkbank** ist das Werkzeug der IT-Administration für alltägliche Aufgaben, die bisher in Skripten, Tabellen und Notizen verteilt waren:

* **Uptime:** Erreichbarkeit von Servern und Diensten automatisch prüfen.
* **Server & IPs:** Netze und Server mit festen IP-Adressen dokumentieren.
* **Tresor:** Kennwörter, TLS- und E-Mail-Zertifikate (S/MIME), SSH-Schlüssel und vertrauliche Notizen verschlüsselt ablegen.
* **Werkzeuge:** CSV-Ersteller, Subnetz-Rechner, chmod-Rechner, Cron-Erklärer, Kennwort-Generator und Zertifikats-Decoder.
* **Protokoll:** nachvollziehen, wer wann was getan hat.

Die Werkbank sieht aus und bedient sich wie das IT-Service-Portal. Sie ist aber eine eigene Anwendung auf einem eigenen Server und nur für Konten mit der Rolle `werkbank-admin` freigeschaltet.

::: tip
**Kurz gesagt:** Mit dem Portal-Konto und Einmalcode anmelden. Links (am Handy unten) zwischen Uptime, Server & IPs, Tresor, Werkzeuge und Protokoll wechseln. Alles, was Geheimnisse berührt, wird protokolliert.
:::

## Begriffe

| Begriff | Bedeutung |
|---|---|
| **Monitor** | Eine automatische Prüfung, z. B. „Webseite liefert HTTP 200“ oder „Port 22 ist offen“. |
| **Online / Warnung / Ausfall** | Status eines Monitors. *Warnung* heißt erreichbar, aber z. B. Zertifikat läuft bald ab. |
| **Fehlerschwelle** | So viele Fehlschläge in Folge, bis ein Monitor als *Ausfall* gilt. Verhindert Fehlalarme. |
| **Netz** | Ein IP-Bereich in CIDR-Schreibweise, z. B. `10.20.30.0/24`. |
| **Tresor-Eintrag** | Ein Geheimnis mit öffentlichen Metadaten (Name, Benutzer, Server) und verschlüsseltem Inhalt. |
| **Versiegelt** | Zustand des Tresors nach einem Neustart des Servers. Er muss erst von mehreren Admins entsperrt werden. |
| **Gesperrt / entsperrt** | Der Tresor ist für jede Person zusätzlich mit einem eigenen Einmalcode gesperrt und wird damit für 10 Minuten entsperrt. |
| **OpenBao** | Die Schlüsselverwaltung hinter dem Tresor. |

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

# Uptime

Die Startseite zeigt alle Monitore, gruppiert (z. B. *Anwendungen*, *Infrastruktur*, *Netzwerk*). Oben stehen die Zähler **Online**, **Warnung**, **Ausfall** und **Pausiert/ausstehend**. Rechts stehen die letzten Statuswechsel und Zertifikate, die bald ablaufen (aus Monitoren und Tresor).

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

::: note
Die Prüfungen laufen vom Werkbank-Server aus. Ein Ziel muss also von dort erreichbar sein. Gegebenenfalls Firewall-Freigaben vom Werkbank-Server zu den Zielen einrichten.
:::

## Monitor-Details

Ein Klick auf eine Karte öffnet die Details: Verfügbarkeit über 24 Stunden, 7 und 30 Tage, die Antwortzeit der letzten 24 Stunden, die Verfügbarkeit je Tag, die letzten Prüfungen mit Meldung und alle Statuswechsel. **Jetzt prüfen** startet sofort eine Prüfung. Über **Bearbeiten** und **Löschen** wird der Monitor geändert oder entfernt.

![Monitor-Details](../screenshots/03-monitor-detail.png)

# Server & IPs

## Server

Die Liste enthält alle dokumentierten Server und Geräte mit fester IP-Adresse: Hostname, IP, MAC, Art (Server, VM, Container, Netzwerk, Storage, Drucker, Appliance), Umgebung (Produktion, Test, Entwicklung), Betriebssystem, Zweck, Standort und Verantwortliche.

![Server-Liste](../screenshots/05-server-liste.png)

* **Suchen** durchsucht alle Felder.
* **Server hinzufügen** legt einen Eintrag an. Jede IP-Adresse darf nur einmal vorkommen. Eine doppelte Adresse wird abgelehnt.
* **CSV** lädt die Liste für Excel herunter (Semikolon, UTF-8).

![Server anlegen](../screenshots/06-server-anlegen.png)

## Netze

Unter **Netze** steht je Netz eine Karte, sortiert nach VLAN: CIDR, VLAN, Gateway, eine Leiste für die Belegung und darunter **alle Server in diesem Netz** mit IP-Adresse und Uptime-Status (grün, gelb, rot; leerer Kreis = kein Monitor). Nicht-produktive Server sind markiert. Ab 12 Servern führt „+ N weitere“ zur Detailseite. Die Suche findet Netze, VLAN-Nummern, Hostnamen und IP-Adressen. Server, deren IP in keinem erfassten Netz liegt, stehen in der Karte **Ohne erfasstes Netz**.

![Netze](../screenshots/07-netze.png)

Die Detailseite eines Netzes zeigt alle Server darin, die Belegung und die **nächsten freien Adressen**. Gateway und Broadcast werden dabei nie als frei angeboten.

![Netz-Detail mit freien Adressen](../screenshots/08-netz-detail.png)

# Tresor

Der Tresor nimmt Geheimnisse auf, die bisher in Kennwortdateien, Mails oder auf Zetteln lagen.

![Tresor](../screenshots/09-tresor.png)

Der Hinweis oben zeigt, wie verschlüsselt wird:

* **Über OpenBao** (Normalfall): Der Schlüssel liegt nur in OpenBao, je Eintrag wird ein eigener Schlüssel abgeleitet.
* **Lokal** (Übergang): AES-256-GCM mit einer Schlüsseldatei außerhalb der Datenbank.
* **Tresor versiegelt** (rot): Nach einem Neustart des Servers. Die Liste bleibt sichtbar, Anzeigen und Anlegen sind gesperrt, bis entsperrt wurde (siehe Betriebskonzept).

## Tresor entsperren (TOTP)

Auch nach der Anmeldung ist der Tresor zunächst **gesperrt**. Er wird mit einem eigenen Einmalcode geöffnet, der unabhängig vom Anmeldecode ist.

**Beim ersten Mal:** **Einrichten** wählen, den QR-Code mit der Authenticator-App scannen (es entsteht ein Eintrag „Admin-Werkbank“) und den angezeigten Code eingeben. Ohne Kamera lässt sich der Schlüssel unter dem QR-Code abtippen.

![Tresor-Code einrichten](../screenshots/25-tresor-code-einrichten.png)

**Danach:** den aktuellen Code eingeben und **Entsperren** wählen.

![Tresor gesperrt](../screenshots/24-tresor-gesperrt.png)

* Der Tresor bleibt **10 Minuten** entsperrt. Die Restzeit steht oben neben den Knöpfen. Danach sperrt er sich von selbst.
* **Sperren** schließt ihn sofort (für alle eigenen Sitzungen).
* Die Entsperrung gilt nur für die aktuelle Anmeldung. Nach einer neuen Anmeldung oder an einem anderen Gerät ist ein neuer Code nötig.
* Jeder Code gilt nur einmal. Nach 5 falschen Codes ist das Entsperren 15 Minuten gesperrt.
* Neues Telefon oder App verloren: Eine **andere** Person mit Werkbank-Rolle setzt den Code unter **TOTP-Zugänge** zurück. Danach richtet man ihn beim nächsten Öffnen neu ein. Das eigene Konto kann man nicht selbst zurücksetzen.

![TOTP-Zugänge](../screenshots/26-tresor-totp-zugaenge.png)

Einrichten, Entsperren, Fehlversuche, Sperren und Zurücksetzen stehen im Protokoll.

## Eintrag anlegen

**Neuer Eintrag** und dann die Art wählen:

| Art | Geheimer Inhalt | Öffentlich sichtbar |
|---|---|---|
| **Kennwort** | Kennwort | Name, Benutzer, URL/Host, Server, Schlagwörter |
| **TLS** | PKCS#12 (`.p12`/`.pfx`) mit Kennwort, oder Zertifikat und privater Schlüssel als PEM | Betreff, Aussteller, Seriennummer, Fingerabdruck, Ablaufdatum, SAN |
| **S/MIME** | wie TLS | wie TLS, zusätzlich E-Mail-Adresse |
| **SSH** | privater Schlüssel | Name, Benutzer, Server |
| **Notiz** | Freitext (z. B. Wiederanlaufreihenfolge) | Name, Schlagwörter |

![Neuer Tresor-Eintrag](../screenshots/11-tresor-neuer-eintrag.png)

**Erzeugen** neben dem Kennwortfeld schlägt ein starkes Kennwort vor. Bei Zertifikaten liest die Werkbank Laufzeit und Betreff selbst aus. Ein PKCS#12-Container wird nur mit richtigem Kennwort angenommen.

::: warning
Die **Beschreibung** ist **nicht** verschlüsselt und durchsuchbar. Geheimnisse gehören ausschließlich in die geheimen Felder.
:::

## Anzeigen, Herunterladen, Ändern

Ein Klick auf einen Eintrag öffnet ihn. **Anzeigen (wird protokolliert)** entschlüsselt den Inhalt. Er verschwindet nach 30 Sekunden wieder. Kopieren geht über das Symbol neben dem Wert.

![Kennwort-Eintrag](../screenshots/12-tresor-kennwort.png)

Bei Zertifikaten gibt es zusätzlich **Zertifikat herunterladen** (öffentlicher Teil als PEM). Der Ablauf wird farbig angezeigt: *Gültig*, *Läuft in N T. ab* (unter 30 Tagen) oder *Abgelaufen*.

![Zertifikat im Tresor](../screenshots/13-tresor-zertifikat.png)

Jedes Anzeigen, Herunterladen, Ändern und Löschen steht mit Name und Zeit im Protokoll.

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

# Lager

Das Lager führt Laptops, Monitore, Dockingstationen, Tastaturen, Mäuse, Headsets und Zubehör. Es ist für Admins und für die Rolle **User-Help-Desk (UHD)** freigegeben. Der UHD sieht nur das Lager.

![Lager – Bestand](../screenshots/31-lager-bestand.png)

**Artikel** gibt es in zwei Arten:

* **Mit Seriennummer** (Laptops, Monitore, Docks, Smartphones): jedes Gerät einzeln mit Seriennummer, Inventarnummer, Kaufdatum und Garantie.
* **Nur Menge** (Tastaturen, Mäuse, Kabel): nur die Stückzahl.

Mit dem **Mindestbestand** markiert die Werkbank Artikel zum Nachbestellen. Ein Klick auf die rote Kachel *Nachbestellen* filtert die Liste.

## Buchen

* **Gerät einbuchen**: neues Gerät mit Seriennummer erfassen. *Speichern + nächstes* hilft bei Lieferungen mit vielen Geräten.
* **Buchen** (Mengenartikel): *Ausgabe* (an wen, Ticket), *Eingang* (Lieferung) oder *Korrektur* (z. B. nach Inventur, mit Grund).

![Menge buchen](../screenshots/34-lager-buchen.png)

## Geräte

Die Liste *Geräte* zeigt alle Geräte mit Status, Seriennummer, Inventarnummer und bei wem sie sind. Ein Klick öffnet das Gerät mit Verlauf.

![Geräte](../screenshots/32-lager-geraete.png)

![Gerät](../screenshots/33-lager-geraet.png)

| Status | Mögliche Buchungen |
|---|---|
| Auf Lager | Ausgeben, Reparatur, Ausmustern |
| Ausgegeben | Zurücknehmen, Reparatur |
| Reparatur | Zurücknehmen (wieder auf Lager), Ausmustern |
| Ausgemustert | keine (Datenträger vorher löschen bzw. vernichten) |

## Journal

Jede Buchung steht im **Journal** (Zeit, Art, Artikel, Seriennummer, Menge, Person, Ticket, gebucht von). Das Journal lässt sich nicht ändern. Fehler werden mit einer *Korrektur* ausgeglichen.

![Journal](../screenshots/35-lager-journal.png)

## Ansicht für den User-Help-Desk

Mitglieder der Gruppe `/Werkbank-UHD` sehen nach der Anmeldung nur das Lager. Server, Tresor, Werkzeuge und Protokoll sind für sie gesperrt, auch direkt über die Schnittstelle.

![UHD-Ansicht](../screenshots/36-uhd-ansicht.png)

# Werkzeuge

![Werkzeuge](../screenshots/14-werkzeuge.png)

## CSV-Ersteller

Der CSV-Ersteller ersetzt das bisherige PowerShell-Skript zur Erstellung der Import-Datei für das Card-Management-Tool.

1. **Feste Felder** (einmalig): die Werte, die hinter jeder E-Mail-Adresse stehen, z. B. Profil, Laufzeit und Sperrkennwort. Sie werden in der Werkbank gespeichert, nicht im Programmcode.
2. **Adressliste importieren:** die bisherige CSV-Datei mit den Spalten `Name` und `Email` (Semikolon-getrennt) wählen oder einfügen. *Ergänzen* fügt neue Adressen hinzu und aktualisiert vorhandene, *Komplette Liste ersetzen* tauscht die Liste aus.
3. **Postfächer auswählen:** suchen und anhaken.
4. **CSV erstellen:** Die Datei `JJJJMMTT-HHMMSS.csv` wird heruntergeladen. Jede Zeile hat das Format `email;Feld1;Feld2;…`, kodiert in UTF-8 ohne BOM, mit Windows-Zeilenenden.

![CSV-Ersteller](../screenshots/15-csv-ersteller.png)

## Weitere Werkzeuge

| Werkzeug | Zweck |
|---|---|
| **Subnetz-Rechner** | Netzadresse, Maske, Wildcard, Broadcast, erster und letzter Host aus IP und Präfix, dazu eine Präfix-Übersicht. |
| **chmod-Rechner** | Rechte per Häkchen, Oktal (`0750`) oder symbolisch (`rwxr-x---`) umrechnen, inkl. setuid/setgid/sticky. |
| **Cron-Erklärer** | Cron-Ausdruck auf Deutsch erklärt, mit den nächsten Ausführungszeiten. |
| **Kennwort-Generator** | Zufällige Kennwörter oder Passphrasen. Sie werden nur im Browser erzeugt und nicht übertragen. |
| **Zertifikat auslesen** | PEM-Zertifikat oder Kette einfügen: Betreff, Aussteller, SAN, Laufzeit, SHA-256-Fingerabdruck. Private Schlüssel werden abgelehnt. |

![Subnetz-Rechner](../screenshots/16-subnetz-rechner.png)

![Cron-Erklärer](../screenshots/18-cron-erklaerer.png)

# Protokoll

Das Protokoll zeigt jede Änderung und jeden Zugriff auf Geheimnisse: Zeit, Person, Aktion, Objekt und Ergebnis. Auch abgewiesene Zugriffe (fehlende Rolle, fehlender zweiter Faktor) stehen darin. Über den Filter lässt sich nach Bereich eingrenzen.

![Protokoll](../screenshots/21-protokoll.png)

Einträge können weder geändert noch gelöscht werden. Nach der Aufbewahrungsfrist (Standard 365 Tage) werden sie automatisch entfernt.

# Mobil

Die Werkbank funktioniert auch auf dem Smartphone. Die Navigation liegt dann unten.

![Uptime mobil](../screenshots/22-mobil-uptime.png){width=40%} ![Tresor mobil, dunkel](../screenshots/23-mobil-tresor.png){width=40%}

# Häufige Fragen

**Warum ist ein Monitor rot, obwohl der Dienst läuft?**
Meist fehlt eine Firewall-Freigabe vom Werkbank-Server zum Ziel, oder das Zertifikat ist nicht vertrauenswürdig. Die Meldung in den Details nennt den Grund.

**Der Tresor fragt nach einem Code, obwohl ich angemeldet bin.**
Das ist gewollt: Der Tresor hat einen eigenen Einmalcode (Abschnitt „Tresor entsperren“). Er gilt 10 Minuten.

**Der Tresor sagt „versiegelt“.**
Der Server wurde neu gestartet. Drei Personen mit Schlüsselteil müssen entsperren (Betriebskonzept, Abschnitt „OpenBao entsperren“).

**Ich habe ein Kennwort versehentlich in die Beschreibung geschrieben.**
Beschreibung sofort ändern und das Kennwort am Zielsystem wechseln, denn die Beschreibung ist unverschlüsselt in Datenbank und Backups.

**Kann ich Einträge mit Kolleginnen und Kollegen teilen?**
Alle Konten mit der Werkbank-Rolle sehen alle Einträge. Feinere Freigaben sind in der Roadmap.
