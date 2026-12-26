---
title: "Datenschutzkonzept"
subtitle: "Admin-Werkbank – Verarbeitung personenbezogener Daten nach DSGVO/BDSG"
version: "2.7"
date: "Dezember 2026"
classification: "Intern"
audience: "Datenschutzbeauftragte/r, IT-Leitung, Personalvertretung"
---

# Einleitung

## Zweck des Dokuments

Dieses Konzept beschreibt, welche personenbezogenen Daten die Admin-Werkbank (*Werkbank*) zu welchen Zwecken und auf welcher Rechtsgrundlage verarbeitet, wie lange sie gespeichert werden und wie sie geschützt sind. Es ist Grundlage für den Eintrag im **Verzeichnis von Verarbeitungstätigkeiten** (Art. 30 DSGVO, Entwurf im Anhang), die Information der Betroffenen (Art. 13 DSGVO) und die Beteiligung der Personalvertretung.

::: info
Dieses Konzept ist eine fachlich-technische Vorlage. Die abschließende rechtliche Bewertung erfolgt durch die/den Datenschutzbeauftragte/n.
:::

Die Werkbank ist ein **internes Werkzeug der IT-Administration**. Sie verarbeitet überwiegend technische Daten (Server, IP-Adressen, Zertifikate, Erreichbarkeit). Personenbezug entsteht vor allem durch die Konten der Admins, das Protokoll, Verantwortlichen-Angaben bei Servern, Benutzernamen im Vault und die Adressliste des CSV-Erstellers.

## Verantwortlichkeit

| Rolle | Angabe |
|---|---|
| Verantwortlicher (Art. 4 Nr. 7 DSGVO) | *[Organisation, Anschrift, Vertretung]* |
| Datenschutzbeauftragte/r | *[Name, Kontakt]* |
| Fachlich verantwortlich | *[Leitung IT-Betrieb]* |
| Technisch verantwortlich | *[Linux-Administration]* |

## Grundsätze (Art. 5 DSGVO)

| Grundsatz | Umsetzung |
|---|---|
| Rechtmäßigkeit, Transparenz | Kapitel *Rechtsgrundlagen*, Hinweis für Admins (Anhang B) |
| Zweckbindung | Nur für IT-Betrieb und IT-Sicherheit. **Keine Leistungs- oder Verhaltenskontrolle.** |
| Datenminimierung | Aus dem Token nur Kennung, Anmeldename, Name, E-Mail. Keine Tracking-Cookies. Freitextfelder mit Hinweis. |
| Richtigkeit | Namen kommen bei jeder Anmeldung aktuell aus Keycloak |
| Speicherbegrenzung | Automatische Löschung nach festen Fristen (Kapitel *Speicher- und Löschfristen*) |
| Integrität, Vertraulichkeit | Verschlüsselung, 2FA, Härtung (Kapitel *Technische und organisatorische Maßnahmen*, Informationssicherheitskonzept) |
| Rechenschaftspflicht | dieses Konzept, unveränderliches Protokoll |

# Beschreibung der Verarbeitung

## Zwecke

| Nr. | Zweck |
|---|---|
| Z1 | Überwachung der Erreichbarkeit von Servern und Diensten |
| Z2 | Dokumentation von Netzen, Servern und Zuständigkeiten |
| Z3 | Sichere Ablage administrativer Zugangsdaten und Zertifikate |
| Z4 | Erstellung von Import-Dateien für das Card-Management (CSV-Ersteller) |
| Z5 | Informationssicherheit: Authentisierung, Zugriffskontrolle, Nachvollziehbarkeit von Zugriffen auf Geheimnisse |

## Betroffene Personen

* Admins mit Werkbank-Rolle (Nutzende),
* Beschäftigte, die bei Servern als verantwortlich eingetragen sind,
* Inhaberinnen und Inhaber von Funktions- oder Personenpostfächern in der Adressliste des CSV-Erstellers,
* Personen, deren Benutzerkonten oder Zertifikate im Vault abgelegt sind (z. B. S/MIME-Zertifikat mit Name und E-Mail),
* neue Beschäftigte während ihres Onboardings,
* ausscheidende Beschäftigte und Externe während ihres Offboardings,
* Teilnehmende von Besprechungen (auch Gäste ohne Konto),
* Beschäftigte, deren Abwesenheit, Vertretung oder Rufbereitschaft eingetragen ist,
* Beschäftigte externer Dienstleister mit der Rolle *Extern*.

## Datenkategorien

| Bereich | Daten | Personenbezug |
|---|---|---|
| Anmeldung | Keycloak-Kennung (`sub`), Anmeldename, Name, E-Mail (aus dem Token, nicht dauerhaft gespeichert außer im Protokoll) | Admins |
| Protokoll | Zeit, Kennung und Name der handelnden Person, Aktion, Objekt, Ergebnis, IP-Adresse des Clients, Request-ID | Admins |
| Server & IPs | Hostname, IP, MAC, Zweck, Standort, **Verantwortliche** (Freitext), Notizen, geändert von | Verantwortliche, Admins |
| Vault | Name, **Benutzername**, URL, Beschreibung, Schlagwörter (unverschlüsselt); Zertifikatsbetreff (ggf. Name und E-Mail); geheime Inhalte verschlüsselt | Kontoinhabende, Zertifikatsinhabende |
| CSV-Ersteller | **Name und E-Mail-Adresse** der Postfächer; die festen Felder liegen verschlüsselt wie Vault-Einträge | Postfachinhabende |
| Vault-Sperre | Keycloak-Kennung, Anmeldename, TOTP-Geheimnis (verschlüsselt), Zeitpunkt der Einrichtung, Fehlversuche, aktuelle Entsperrung (Sitzung, Ablaufzeit) | Admins |
| Bereitstellung | Empfänger (Freitext), Hinweistext, Dateiname, Zeitpunkte, Zahl der Abrufe und Fehlversuche; im Protokoll die IP-Adresse der abholenden Person | Empfangende, Admins |
| Lager | Artikel, Seriennummern, Lagerort (Raum, Regal, Fach); **an wen ausgegeben** (Name/Abteilung als Freitext, optional Keycloak-ID und Anmeldename der Person), Ticketnummer, Notiz, gebucht von | Beschäftigte mit Geräten, UHD, Admins |
| Lager: Personenansicht | keine eigene Speicherung: Zusammenfassung der aktuellen Ausgaben je Person; **Konto-Status** (aktiv, gesperrt, gelöscht) wird bei Anzeige aus Keycloak gelesen und nur 5 Minuten im Arbeitsspeicher gehalten | Beschäftigte mit Geräten |
| Übernahmeprotokolle (Lager) | Name, Erklärungstext, **handschriftliche Unterschrift als Bild**, Zeitpunkt, aushändigende Person, Prüfsumme | Beschäftigte, die Geräte übernehmen oder zurückgeben |
| Eigene Startseite, entfernte Meldungen | Anordnung der Karten je Konto; welche Meldungen ein Konto ausgeblendet hat | Admins, UHD, Abteilungsleitung |
| Uptime | Ziele, Ergebnisse, Antwortzeiten | keiner (technische Daten) |
| Öffentliche Statusseite | öffentlicher Name und Gruppe eines Dienstes, Status, Tagesverfügbarkeit, von Admins gepflegte Texte (Einleitung, Hinweis, Kontakt – nur Funktionsadressen, keine Namen); keine Ziele, keine Meldungen; kein Konto, keine Cookies, nur das übliche Proxy-Zugriffsprotokoll | keiner (technische Daten) |
| Türtransponder | Nummer, Schließprofil, **an wen ausgegeben** (Name und Abteilung als Freitext), Ausgabe- und Rückgabedatum, Ticket, Notiz; Verlauf mit handelnder Person | Beschäftigte, Fremdfirmen, Praktikanten mit Transponder; UHD, Admins |
| Meine Links | Titel, Adresse, Kategorie (Name, Farbe), Notiz je Konto (Keycloak-Kennung) | Admins, UHD (nur die eigene Person sieht sie) |
| Onboarding | Name der neuen Person, optional Anmeldename, Rolle, erster Arbeitstag, Pate/Patin, Notiz; je Schritt erledigt von (Name) und Zeitpunkt | neue Beschäftigte, Admins |
| Offboarding | Name der ausscheidenden Person, optional Konto-Kennung und Anmeldename, letzter Arbeitstag, Nachfolge (Name, Konto-Kennung), Notiz, Abschluss (wer, wann, Begründung, offener Stand als Zahlen); je Schritt erledigt von (Name) und Zeitpunkt. **Was die Person noch hat** (Geräte, Transponder, Aufgaben, Doku, Vault-Einträge, Vertretungen, Konto-Status) wird **nicht** gespeichert, sondern bei jeder Anzeige aus den übrigen Bereichen gelesen; Vault-Namen nur für Admins | ausscheidende Beschäftigte, Nachfolge, Admins |
| Besprechungen | Titel, Reihe, Datum, Ort, Leitung, Protokollführung, Tagesordnung, Notizen; je teilnehmender Person Name, optional Konto-Kennung, Funktion und **Teilnahme** (anwesend, entschuldigt, fehlt); Beschlüsse und Aufgaben mit verantwortlicher Person und Fälligkeit; angelegt/geändert/abgeschlossen von | Teilnehmende, Verantwortliche, Leitung |
| Anwesenheit & Vertretung | Name (optional Konto-Kennung), Art (persönlich abwesend **ohne Grund**, dienstlich abwesend, mobiles Arbeiten, Rufbereitschaft, eigene Kategorie mit frei eingegebener Bezeichnung bis 40 Zeichen und Angabe *abwesend* oder *anwesend*), Zeitraum, bei wiederkehrenden Einträgen Wochentage, Abstand, Beginn, optionales Ende und ausgefallene Tage, Vertretung, Erreichbarkeit in der Rufbereitschaft (Freitext, gedacht für ein Funktionsgerät), freiwillige Bemerkung (bis 300 Zeichen, sichtbar für alle mit Freigabe der Seite, nicht auf der Startseite und nicht im Protokoll); geändert von. Die Bezeichnung einer eigenen Kategorie erscheint auch auf der Startseite (nur mit Freigabe der Seite), nicht im Protokoll. *Heute anwesend* wird aus fehlenden Einträgen abgeleitet und nicht gespeichert. **Keine Gesundheitsdaten:** *persönlich abwesend* nennt keinen Grund, Urlaub und Krankheit sind nicht unterscheidbar (Art. 9 DSGVO); die Oberfläche weist auch an der Bemerkung und an der eigenen Kategorie darauf hin | Beschäftigte, Vertretungen |
| Wiederkehrende Aufgaben | Titel, Beschreibung, Checkliste, Rhythmus, zuständige Personen (Konto-Kennungen), Bezug zu Server/Monitor/Projekt; angelegt/geändert von | Zuständige |
| Dokumentation: Verantwortliche und Überprüfungen | verantwortliche Person (Name, optional Konto-Kennung), Prüfintervall und -datum; je Überprüfung wer, wann, Notiz, nächstes Prüfdatum | Verantwortliche, prüfende Personen |
| Startseite je Rolle | Kartenauswahl und -reihenfolge je Rolle, geändert von (Name), Zeit | Admins |
| Abteilungs-Links | Titel, Adresse, Kategorie (Name, Farbe), Notiz, geändert von | keiner (nur Funktionsadressen), Admins im Protokoll |
| Benachrichtigungen | Titel und Text der Meldung (z. B. Monitor-, Artikel- oder Zertifikatsname; bei Freigaben der Empfänger-Freitext), Ziel-Gruppe bzw. Anmeldename, gelesen von (Kennung, Zeit) | Admins, UHD, Empfangende |
| Nutzerverwaltung | keine eigene Speicherung: Konten (beim Anlegen Vorname, Nachname, Anmeldename, optional E-Mail – direkt in Keycloak), Gruppen, Kennwörter und 2FA bleiben in Keycloak; die Werkbank zeigt sie nur an und ändert sie über die Admin-API. Im Protokoll: wer wessen Zugang, Kennwort, 2FA oder Sperre geändert hat (nie das Kennwort selbst) | Beschäftigte mit Werkbank-Zugang, Admins |
| Härtungsbericht | Prüfergebnisse des Servers, Hostname, Anzahl fehlgeschlagener SSH-Anmeldungen (ohne Namen oder IPs) | keiner (technische Daten) |
| OpenBao-Audit-Log | Anfragen des Backends, Werte als HMAC | keiner direkt (technisches Konto) |

**Cookies und Endgerätezugriff:** Die Werkbank setzt keine eigenen Cookies. Keycloak verwendet technisch notwendige Sitzungscookies. Die Darstellungswahl liegt im `localStorage`. Beides ist unbedingt erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG), eine Einwilligung ist nicht nötig. Zugriffstokens liegen nur im Arbeitsspeicher.

## Empfänger und Zugriff

| Wer | Zugriff |
|---|---|
| Admins mit Rolle `werkbank-admin` | alle Bereiche einschließlich Protokoll |
| User-Help-Desk mit Rolle `werkbank-uhd` | Lager (Bestand, Geräte, Journal) sowie von Admins freigegebene Seiten (*Einstellungen → Rollen*) und Werkzeuge |
| Abteilungsleiter mit Rolle `werkbank-abteilungsleiter` | von Admins freigegebene Seiten (z. B. Aufgaben, Uptime lesend) und Werkzeuge (z. B. Whiteboard, CSV-Ersteller ohne Änderung der festen Felder), eigene Links und Benachrichtigungen |
| Externe Dienstleister mit Rolle `werkbank-extern` | nur einzeln von Admins freigegebene Seiten und Werkzeuge, eigene Links und Benachrichtigungen; keine Abteilungs-Links |
| Beschäftigte im Nutzernetz (ohne Konto) | nur die öffentliche Statusseite |
| Service-Portal (Kopplung, falls eingeschaltet) | Lagerstand lesen, per Ticket ausbuchen (Person, bei der antragstellenden Person auch deren Keycloak-ID und Anmeldename, und Ticketnummer landen im Journal), zu einem Ticket lesen, was ausgegeben wurde und was die antragstellende Person gerade hat (nur für UHD/Admin im Portal sichtbar), freigegebenes TLS-Zertifikat abholen; für die Terminbuchung beim UHD die Tage, an denen Personen nicht vor Ort sind (Keycloak-ID, ohne Konto der Name), **ohne** Art, Bezeichnung, Vertretung oder Bemerkung. Das Portal speichert sie nicht dauerhaft und zeigt nur, wie viele Personen da sind |
| Empfangende einer Bereitstellung (ohne Konto) | nur die eine bereitgestellte Datei, mit Link und PIN, bis Ablauf oder Abruf |
| Linux-Administration (Host) | technisch Zugriff auf Datenbank und Backups; Geheimnisse nur über OpenBao |
| Dritte außerhalb der Organisation | keine Übermittlung; keine Übermittlung in Drittländer |

Seiten-Freigaben erweitern den Empfängerkreis. Deshalb gilt: Vault, Protokoll (mit IP-Adressen und Handlungen aller Admins), Einstellungen (Nutzerliste), Sicherheit (Anmeldeereignisse, Zugriffsüberprüfung, Honeypot, Aufzeichnungen), SSH und Remote Desktop sind nie freigebbar. Wird *Aufgaben* freigegeben, werden Personen dieser Rolle in der Auswahl „Zuständig“ geführt; Lager-Hinweise der Glocke erhalten alle Rollen mit Lager-Freigabe. Jede Änderung der Freigaben steht im Protokoll und wird halbjährlich rezertifiziert.

# Besonderheiten einzelner Bereiche

Dieses Kapitel beschreibt die Bereiche, in denen mehr als die üblichen Kontodaten anfallen oder die sich zur Kontrolle von Beschäftigten eignen könnten. Die Reihenfolge folgt der Navigation der Werkbank.

## Aufgaben

* **Zweck:** Organisation der Administrationsarbeit im IT-Team (wer erledigt was bis wann). **Keine** Leistungs- oder Verhaltenskontrolle; Auswertungen je Person (z. B. erledigte Aufgaben pro Kopf) sind nicht vorgesehen und werden nicht angeboten.
* **Daten:** Name und Anmeldename der zuständigen Personen (bis zu 20 je Aufgabe) und der anlegenden Person, Kommentare mit Name und Zeit, Verlauf der Änderungen (wer, wann, welches Feld). Zur Auswahl „Zuständig“ speichert die Werkbank je Konto Anmeldename, Name, Rolle und Zeitpunkt der letzten Anmeldung (`werkbank_people`) – nur Angaben, die ohnehin im Token stehen.
* **Anwesenheit einblenden:** Wer die Freigabe *Anwesenheit & Vertretung* hat, kann deren Einträge über Board, Liste und Zeitstrahl legen (wer von den Zuständigen fehlt bis zur Fälligkeit). Die Anzeige verknüpft vorhandene Daten nur im Browser dieser Person; gespeichert oder ausgewertet wird dabei nichts, und ohne die Freigabe erscheint der Knopf nicht.
* **Betroffene:** nur Beschäftigte mit Werkbank-Zugang. Aufgabentexte sollen keine personenbezogenen Daten Dritter enthalten (Hinweis im Benutzerhandbuch); Bezüge zu Anfragen laufen über die Ticketnummer des Service-Portals.
* **Löschung:** Erledigte Aufgaben bleiben zur Nachvollziehbarkeit bestehen und können von Admins gelöscht werden (Kommentare und Verlauf werden dabei mitgelöscht; die Löschung selbst steht im Protokoll). Einträge in `werkbank_people` von Personen ohne Werkbank-Zugang werden bei der Rezertifizierung entfernt.

## Web-SSH: Sitzungen und Aufzeichnungen

* **Zweck:** Nachvollziehbarkeit administrativer Eingriffe auf Servern (BSI OPS.1.2.5, Fernwartung) und Aufklärung von Sicherheitsvorfällen. **Keine** Leistungs- oder Verhaltenskontrolle.
* **Daten:** je Sitzung Anmeldekennung und Name der Admin-Person, Client-IP, Server, Login-Benutzer, verwendeter Vault-Eintrag (Name), Beginn, Ende, Grund des Endes, Datenmenge; die **Bildschirmausgabe** der Sitzung (asciicast). Tastatureingaben werden nicht gesondert gespeichert; was der Server anzeigt (Echo), ist in der Ausgabe enthalten, verdeckte Eingaben wie Kennwörter nicht. Die Ausgabe kann personenbezogene Daten Dritter enthalten (z. B. Konten in `/etc/passwd`, Logzeilen).
* **Schutz:** Aufzeichnung verschlüsselt (OpenBao Transit), Abspielen nur durch Admins mit entsperrtem Vault, jedes Abspielen protokolliert (`ssh.recording.view`). Hinweis „Aufzeichnung“ dauerhaft sichtbar im Terminal (Transparenz, Art. 13).
* **Personalvertretung:** Die Aufzeichnung ist zur Verhaltenskontrolle objektiv geeignet; die Regelungen unter *Beteiligung der Personalvertretung* gelten entsprechend (Auswertung nur anlassbezogen, Vier-Augen-Prinzip).
* **Löschung:** Aufzeichnungen und Sitzungsdaten nach 180 Tagen (`SSH_RECORDING_DAYS`, in der Oberfläche änderbar), stündlicher Löschlauf; zusätzlich Speichergrenze (`RECORDING_MAX_MB`, älteste zuerst). Jede Löschung wird protokolliert.

## Web-RDP: Sitzungen und Aufzeichnungen

* **Zweck:** wie Web-SSH – Nachvollziehbarkeit administrativer Eingriffe auf Windows-Servern (BSI OPS.1.2.5) und Aufklärung von Sicherheitsvorfällen. **Keine** Leistungs- oder Verhaltenskontrolle.
* **Daten:** je Sitzung Anmeldekennung und Name der Admin-Person, Client-IP, Server, Windows-Konto und Domäne, verwendeter Vault-Eintrag (Name), Fingerabdruck des Server-Zertifikats, Beginn, Ende, Grund des Endes, Datenmenge; das **Bild** der Sitzung (Bildschirminhalte und Mauszeiger). Tastatureingaben werden nicht gespeichert. Das Bild kann personenbezogene Daten Dritter zeigen (z. B. Benutzerkonten im Active Directory, Postfächer, Ereignisprotokolle) – deutlich mehr als bei SSH.
* **Schutz:** Aufzeichnung verschlüsselt (eigener Schlüssel je Sitzung, über OpenBao geschützt), Abspielen nur durch Admins mit entsperrtem Vault, jedes Abspielen protokolliert (`rdp.recording.view`). Hinweis „Aufzeichnung“ dauerhaft sichtbar (Art. 13). Mit `RDP_RECORDING=0` abschaltbar; dann bleiben nur die Sitzungsdaten.
* **Personalvertretung:** wie bei Web-SSH (Auswertung nur anlassbezogen, Vier-Augen-Prinzip).
* **Löschung:** Aufzeichnungen und Sitzungsdaten nach 180 Tagen (`RDP_RECORDING_DAYS`, in der Oberfläche änderbar), stündlicher Löschlauf; zusätzlich Speichergrenze (`RECORDING_MAX_MB`, älteste zuerst). Jede Löschung wird protokolliert.

## Sicherheit: Patch-Stand, Anmeldeereignisse, Zugriffsüberprüfung, Honeypot

* **Patch-Stand:** Server-Daten (Betriebssystem, Pakete, Kernel, Laufzeit, IP der Meldung). Personenbezug nur mittelbar über die verantwortliche Person im Inventar. Wer einen Agenten eingerichtet hat, steht im Protokoll.
* **Anmeldeereignisse** (*Sicherheit → Anmeldungen*): Der Patch-Agent liest auf den Servern das Journal von sshd und sudo und meldet je Ereignis nur **Zeitpunkt, Art (SSH fehlgeschlagen/erfolgreich, sudo fehlgeschlagen), Benutzername und Quell-IP**. Keine Kennwörter, keine Befehle, keine Sitzungsinhalte. Zweck: Erkennen von Angriffen (Kennwortraten) und missbräuchlicher Nutzung von Administratorkonten (BSI OPS.1.1.5 Protokollierung, DER.1 Detektion). Sichtbar nur für Admins. **Keine Leistungs- oder Verhaltenskontrolle:** Der Hinweis „außerhalb der Arbeitszeit“ dient der Erkennung fremder Nutzung eines Kontos, nicht der Arbeitszeiterfassung; eine Auswertung je Person über die Einzelereignisse hinaus findet nicht statt. Vor Inbetriebnahme Personalvertretung beteiligen (wie bei den SSH-Aufzeichnungen). Abschaltbar je Server (`LOGINS=0`).
* **Zugriffsüberprüfung** (*Sicherheit → Zugriffsprüfung*): Momentaufnahme aus Keycloak mit Name, Konto, E-Mail, Gruppen und Rollen sowie die Entscheidung mit Bemerkung, prüfender Person und Zeitpunkt. Zweck: Nachweis der regelmäßigen Rechteprüfung (Art. 32 DSGVO, ORP.4). Bemerkungen sachlich halten (z. B. „Wechsel der Abteilung“), keine Gründe aus der Personalakte.
* **Honeypot-Treffer** (*Sicherheit → Honeypot*): Die Werkbank speichert je Treffer **Zeitpunkt, Server, Art (Honeypot-Datei, Honeypot-Konto, Honeypot-Eintrag im Vault), Konto bzw. ausführendes Programm und Quell-IP** sowie die Bewertung (Test, harmlos, Vorfall) mit Notiz, Name und Zeit. Die Detailansicht stellt dazu die ohnehin gespeicherten Anmeldungen am selben Server und von derselben Adresse aus dem engen Zeitraum um den Treffer und nennt gegebenenfalls eine vermutliche Quell-IP; zusätzlich gespeichert wird dabei nichts. Admins können die gefilterte Liste als CSV herunterladen. Zweck: Erkennen eines Angreifers im Netz (Art. 32 DSGVO, BSI DER.1). Honeypots werden von legitimer Arbeit nicht berührt; ein Treffer betrifft deshalb fast immer einen Angriff oder ein Versehen eines Admins. Keine Leistungs- oder Verhaltenskontrolle. Sichtbar nur für Admins, Löschung nach der eingestellten Frist (Standard 365 Tage). Eine längere Frist braucht eine Begründung im Verarbeitungsverzeichnis.

## Whiteboard

* **Zweck:** gemeinsames Skizzieren (Netzpläne, Abläufe, Besprechungen). Keine Leistungs- oder Verhaltenskontrolle.
* **Daten:** Inhalt der Tafeln; je Tafel Name der anlegenden und zuletzt ändernden Person mit Zeit; je Element die zuletzt ändernde Person (Anmeldename) und Zeit – nötig, damit Änderungen zusammengeführt werden können. **Anwesenheit** (Name, Mausposition) nur im Arbeitsspeicher, nach 30 Sekunden verworfen, nie gespeichert. Einzelne Striche werden nicht protokolliert, nur Anlegen, Umbenennen und Löschen von Tafeln.
* **Hinweis:** Tafeln sollen keine personenbezogenen Daten Dritter und keine Geheimnisse enthalten (Hinweis in Oberfläche und Benutzerhandbuch).
* **Löschung:** Tafeln löscht die anlegende Person oder eine Admin-Person; entfernte Elemente werden nach einem Tag endgültig gelöscht.

## Dokumentation, Wartungsfenster und Suche

* **Dokumentation:** Inhalt der Seiten (neue Dateien können nicht mehr hochgeladen werden; früher abgelegte bleiben bis zum Löschen); je Version die ändernde Person und Zeit, Freigabe mit Name und Datum, *Verantwortlich* als Freitext. Zweck ist die Nachweisführung (ISMS, Revision). Hinweis in der Oberfläche: keine Kennwörter und keine unnötigen Personendaten ablegen. Personalakten, Gesundheitsdaten o. Ä. gehören nicht in die Werkbank.
* **Wartungsfenster:** Titel, Zeitraum, Beschreibung und anlegende Person; öffentlich angekündigte Fenster zeigen auf der Statusseite **keine** Namen.
* **Globale Suche:** keine zusätzliche Speicherung.

# Rechtsgrundlagen

| Verarbeitung | Rechtsgrundlage |
|---|---|
| Z1–Z3 Betrieb der IT | Art. 6 Abs. 1 lit. e, Abs. 3 DSGVO i. V. m. § 3 BDSG: Ein sicherer, dokumentierter IT-Betrieb ist erforderlich, damit die öffentliche Stelle ihre Aufgaben erfüllen kann. Auf ein berechtigtes Interesse (Art. 6 Abs. 1 lit. f DSGVO) können sich Behörden bei der Erfüllung ihrer Aufgaben nicht stützen |
| Z4 CSV-Ersteller | wie die zugrunde liegende Ausgabe von Karten/Zertifikaten (Fachverfahren), i. d. R. Art. 6 Abs. 1 lit. c oder e DSGVO i. V. m. § 3 BDSG |
| Z5 Sicherheitsprotokollierung | Art. 6 Abs. 1 lit. c i. V. m. Art. 32 DSGVO; Art. 6 Abs. 1 lit. e DSGVO i. V. m. § 3 BDSG |
| Daten der Admins als Beschäftigte | wie oben (Art. 6 Abs. 1 lit. e, Abs. 3 DSGVO i. V. m. § 3 BDSG). § 26 Abs. 1 BDSG wird nicht als eigene Grundlage herangezogen (siehe Hinweis) |
| Darstellungswahl im Browser | § 25 Abs. 2 Nr. 2 TDDDG |

::: note
Nach dem Urteil des EuGH in der Rechtssache C-34/21 ist § 26 Abs. 1 BDSG als spezifischere Vorschrift nur eingeschränkt tragfähig. Dieses Konzept stützt sich deshalb, wie die Datenschutzerklärung des Service-Portals, unmittelbar auf Art. 6 DSGVO und § 3 BDSG. Die/der DSB prüft die aktuelle Rechtslage.
:::

## Beteiligung der Personalvertretung

Das Protokoll ist objektiv geeignet, Verhalten der Admins zu überwachen (z. B. wer wann welches Kennwort angezeigt hat). Vor Einführung ist deshalb die Personalvertretung zu beteiligen: Der Personalrat bestimmt nach § 80 Abs. 1 Nr. 21 BPersVG mit, für Soldatinnen und Soldaten die Vertrauensperson nach § 25 Abs. 3 Nr. 4 SBG. Empfohlene Regelungen für eine Dienstvereinbarung:

* Auswertung des Protokolls nur anlassbezogen (Sicherheitsvorfall, Revision) und nicht zur Leistungskontrolle,
* personenbezogene Auswertungen nur im Vier-Augen-Prinzip mit ISB und Information der Personalvertretung,
* Fristen gemäß Kapitel *Speicher- und Löschfristen*.

# Datenschutz durch Technikgestaltung (Art. 25 DSGVO)

| Maßnahme | Wirkung |
|---|---|
| Kein eigener Kontenspeicher | Identitätsdaten bleiben in Keycloak |
| Geheimnisse verschlüsselt, Anzeige nur einzeln | Kontodaten Dritter sind auch für Datenbank-Admins nicht lesbar |
| Freitextfelder mit Hinweis | Admins werden angehalten, keine unnötigen Personendaten zu erfassen |
| Automatische Löschung | Prüfergebnisse 90 Tage, Benachrichtigungen 90 Tage, Protokoll 365 Tage |
| Öffentliche Statusseite nur auf Freigabe | erscheint nur, was ein Admin ausdrücklich mit öffentlichem Namen versieht; keine internen Namen, Ziele oder Fehlermeldungen |
| Persönliche Links strikt getrennt | jede Abfrage ist an die eigene Kennung gebunden; Adressen mit Zugangsdaten werden abgelehnt |
| Nutzerverwaltung ohne Kopie | Kontodaten werden nicht in die Werkbank übernommen; temporäre Kennwörter werden nur einmal angezeigt und nie gespeichert oder protokolliert |
| Keine Telemetrie, keine externen Ressourcen | Schriftarten und Symbole lokal, CSP verbietet Fremdquellen |
| Kennwort erzeugen (Vault) im Browser | das Kennwort entsteht im Browser und wird nur verschlüsselt im Vault gespeichert |
| Firewall-Antrag im Browser | Namen, Telefonnummern und Personalnummer im Antrag werden nur im Browser verarbeitet und als Datei heruntergeladen; kein Server-Speicher, Entwurf nur im Sitzungsspeicher des Tabs |
| SSH-Aufzeichnung nur der Ausgabe, verschlüsselt, befristet | Verdeckte Eingaben (Kennwörter) werden nicht erfasst; Zugriff protokolliert |

# Speicher- und Löschfristen

| Daten | Frist | Umsetzung |
|---|---|---|
| Prüfergebnisse Uptime | 90 Tage (`RETENTION_CHECK_DAYS`) | täglicher Löschlauf |
| Statuswechsel Uptime | 90 Tage | täglicher Löschlauf |
| Protokoll | 365 Tage (`RETENTION_AUDIT_DAYS`) | täglicher Löschlauf, selbst protokolliert |
| Benachrichtigungen und Gelesen-Vermerke | 90 Tage | stündlicher Löschlauf |
| Meine Links | bis zur Löschung durch die Person; bei Entzug des Zugangs auf Antrag bzw. jährliche Durchsicht | manuell |
| Vault-Entsperrungen | bis Ablauf (Minuten), danach beim nächsten Entsperren gelöscht | automatisch |
| TOTP-Einrichtung eines Admins | bis zum Zurücksetzen bzw. Entzug der Rolle | Zurücksetzen in der Oberfläche |
| Bereitstellung: verschlüsselte Datei | bis zum letzten Abruf, Widerruf oder Ablauf (höchstens 7 Tage); stündlicher Löschlauf | automatisch |
| Bereitstellung: Metadaten (Empfänger, Zeiten) | 365 Tage | täglicher Löschlauf |
| Lager: Ausgabe an Personen | solange das Gerät ausgegeben ist (Name, Konto und Ticket am Gerät werden bei jeder anderen Buchung entfernt); im Journal bis zur Löschung des Systems *[Frist mit DSB festlegen]* | Journal ist revisionssicher; bei Austritt Geräte zurücknehmen (Reiter *Personen*, Kachel *Rücknahme klären* zeigt gesperrte/gelöschte Konten mit Geräten); jährliche Durchsicht |
| Übernahmeprotokolle mit Unterschrift | Nachweis über die Übergabe von Betriebsmitteln (Art. 6 Abs. 1 lit. c und e DSGVO i. V. m. § 3 BDSG, Dienstvereinbarung); unveränderlich gespeichert, solange das Gerät im Bestand ist, danach Löschung im Rahmen der jährlichen Durchsicht | Unterschrift wird nur als Bild gespeichert (keine biometrischen Schreibdaten wie Druck/Geschwindigkeit), Zugriff nur mit Lager-Freigabe, Abruf protokolliert |
| Türtransponder: aktuelle Ausgabe | solange der Transponder ausgegeben ist; bei Rückgabe wird die Person am Transponder entfernt | automatisch bei *Zurücknehmen* |
| Türtransponder: Verlauf | 1095 Tage (`TRANSPONDER_HISTORY_DAYS`, mind. 365) – Nachweis, wer wann Zutritt hatte (Aufklärung von Vorfällen, Rückforderung) | täglicher Löschlauf |
| Anwesenheit & Vertretung | 400 Tage nach Ende des Eintrags (Urlaubs- und Vertretungsplanung über den Jahreswechsel, Nachweis der Rufbereitschaft). Laufende Reihen: Termine, die länger als 400 Tage zurückliegen, werden nicht mehr angezeigt, ausgefallene Tage dann gelöscht; gespeichert bleibt die Regel mit ihrem Beginn. Reihen ausgeschiedener Personen nennt das Offboarding | täglicher Löschlauf |
| Besprechungen | bis zur Löschung durch die anlegende Person oder Admins; Ergebnisprotokolle sind Unterlagen der Organisation (Aufbewahrung nach Aktenplan); jährliche Durchsicht, Teilnahme-Angaben nicht zur Leistungs- oder Verhaltenskontrolle | manuell |
| Wiederkehrende Aufgaben | bis zur Löschung der Regel; angelegte Aufgaben wie alle Aufgaben | manuell; jährliche Durchsicht |
| Dokumentation: Überprüfungen | solange die Seite besteht (Nachweis der Aktualität), mit der Seite gelöscht | automatisch mit der Seite |
| Offboarding | 400 Tage nach Abschluss oder Abbruch (Nachweis der Rückgabe und Kontosperre über den Jahreswechsel; die Belege selbst liegen im Lagerjournal, Transponder-Verlauf und Protokoll); laufende bis zum Abschluss | täglicher Löschlauf |
| Onboarding | bis 1 Jahr nach Abschluss; danach löschen (jährliche Durchsicht unter *Onboarding intern → Abgeschlossen*) | manuell |
| Gelöschte Konten | sofort in Keycloak und in den Werkbank-Daten der Person; Protokoll, Aufgabenverlauf und Lagerjournal bleiben bis zu ihren Fristen (Nachweis) | automatisch beim Löschen |
| Server, Netze, Vault, Adressliste | bis zur Löschung durch Admins (Lebenszyklus des Systems bzw. Postfachs) | manuell; jährliche Durchsicht |
| Whiteboard-Tafeln | bis zur Löschung durch die anlegende Person oder Admins; jährliche Durchsicht | manuell |
| Whiteboard: entfernte Elemente | 1 Tag | täglicher Löschlauf |
| Whiteboard: Anwesenheit (Name, Mauszeiger) | 30 Sekunden, nur im Arbeitsspeicher | automatisch |
| Web-SSH: Sitzungsdaten und verschlüsselte Aufzeichnungen | 180 Tage (`SSH_RECORDING_DAYS`, änderbar) bzw. früher bei Speichergrenze | stündlicher Löschlauf |
| Web-RDP: Sitzungsdaten und verschlüsselte Aufzeichnungen | 180 Tage (`RDP_RECORDING_DAYS`, änderbar) bzw. früher bei Speichergrenze | stündlicher Löschlauf |
| Patch-Stand je Server | jeweils nur die letzte Meldung; mit dem Server-Eintrag gelöscht | automatisch |
| Härtungsbericht je Server | jeweils nur der letzte Bericht; mit dem Server-Eintrag gelöscht | automatisch |
| Anmeldeereignisse (Konto, Quell-IP, Zeit) | 180 Tage (`LOGIN_EVENTS_DAYS`) | stündlicher Löschlauf; mit dem Server-Eintrag gelöscht |
| Zentraler Log-Server: System-, Audit- und Container-Protokolle aller angebundenen Server (Konten, IP-Adressen, Befehle über sudo) | technische Vorgabe 180 Tage (`LOG_RETENTION_DAYS`, mind. 7) *[Frist mit DSB festlegen]*; Zugriff nur für Admins mit SSH-Zugang zum Log-Server, jede Suche wird protokolliert | stündlicher Löschlauf (`logserver-wartung`), Löschung in der Siegelkette vermerkt |
| Honeypot-Treffer (Server, Konto/Programm, Quell-IP, Zeit, Bewertung mit Notiz) | 365 Tage (einstellbar, 30 Tage bis 10 Jahre) | stündlicher Löschlauf |
| Zugriffsüberprüfungen | bis zur Löschung des Systems (Nachweis für Revision und ISB); jährliche Durchsicht, ältere als 3 Jahre auf Antrag des ISB löschen | manuell (Datenbank) |
| Dokumentation (alle Versionen) | bis zur Löschung durch Admins; Überprüfungsdatum je Dokument, jährliche Durchsicht | manuell |
| Wartungsfenster | bis zur Löschung des Systems (Nachweis geplanter Arbeiten); jährliche Durchsicht | manuell |
| Backups | 30 Tage (`BACKUP_RETENTION_DAYS`) | Rotation im Backup-Skript |
| OpenBao-Audit-Log | 365 Tage | Rotation durch Betrieb (Betriebskonzept) |
| Container-Logs | im Journal des Dienstkontos | Rotation durch journald (`SystemMaxUse`) |

# Betroffenenrechte

| Recht | Umsetzung |
|---|---|
| Auskunft (Art. 15) | Protokoll nach Name filtern, Server nach Verantwortlichen durchsuchen, Adressliste durchsuchen; Export durch Admins |
| Berichtigung (Art. 16) | Namen aus Keycloak; übrige Daten in der Oberfläche änderbar |
| Löschung (Art. 17) | Einträge in der Oberfläche löschbar; Konten unter *Einstellungen → Nutzer* endgültig löschbar (mit Werkbank-Daten der Person: Links und Link-Kategorien, Gelesen-Vermerke, Vault-TOTP, Auswahlliste; offene Aufgaben werden frei); Protokoll nach Frist (Ausnahme Art. 17 Abs. 3 lit. b/e) |
| Einschränkung, Widerspruch | Prüfung im Einzelfall durch DSB |

# Auftragsverarbeitung und Dienstleister

Die Werkbank wird vollständig im eigenen Rechenzentrum betrieben. Es gibt keine Cloud-Dienste und im Regelbetrieb keine Auftragsverarbeitung. Container-Images und Pakete werden beim Bau aus öffentlichen Quellen geladen. Dabei werden keine personenbezogenen Daten übertragen.

Erhalten Beschäftigte externer Dienstleister über die Rolle *Extern* Zugriff auf Seiten mit personenbezogenen Daten, prüft die/der DSB vorab, ob dafür ein Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO) und eine Verpflichtung auf Vertraulichkeit nötig sind. Die Freigabe ist auf die Dauer des Auftrags zu befristen (Rollen- und Berechtigungskonzept).

# Technische und organisatorische Maßnahmen (Art. 32 DSGVO)

| Ziel | Maßnahmen |
|---|---|
| Vertraulichkeit | 2FA-Pflicht, Rolle `werkbank-admin`, Admin-Netz, TLS, Verschlüsselung über OpenBao, LUKS, verschlüsselte Backups |
| Integrität | unveränderliches Protokoll mit Hash-Kette, Eingabevalidierung, AIDE |
| Verfügbarkeit | tägliches Backup, Wiederherstellungsverfahren, Healthchecks |
| Belastbarkeit | Ressourcenlimits, Ratenbegrenzung |
| Wiederherstellbarkeit | Backup-Skript, Restore-Skript, Shamir-Schlüsselteile |
| Überprüfung | jährliche Prüfung dieses Konzepts und des ISK, Rezertifizierung der Rollen |

Details: Informationssicherheitskonzept und Kryptokonzept.

# Datenschutz-Folgenabschätzung (Schwellwertanalyse)

| Kriterium (Art. 35 DSGVO, DSK-Liste) | Erfüllt? |
|---|---|
| Systematische umfangreiche Überwachung | nein (Protokoll, Aufzeichnungen und Anmeldeereignisse nur zu Sicherheitszwecken, kleiner Personenkreis der IT-Administration) |
| Besondere Kategorien (Art. 9) | nein |
| Bewertung, Scoring, Profiling | nein |
| Neue Technologien mit hohem Risiko | nein |
| Beschäftigtendaten mit Kontrollmöglichkeit | ja, für den kleinen Kreis der Admins: Protokoll, Aufzeichnungen von Web-SSH und Web-RDP, Anmeldeereignisse der Server. Abgefedert durch die Regelungen unter *Beteiligung der Personalvertretung* (Auswertung nur anlassbezogen, Vier-Augen-Prinzip), Verschlüsselung und kurze Fristen |

**Ergebnis:** Die Entscheidung, ob eine DSFA erforderlich ist, trifft die/der DSB und dokumentiert sie. Die Aufzeichnungen von Web-SSH und Web-RDP sowie die Anmeldeereignisse sind dabei ausdrücklich zu würdigen; sie lassen sich abschalten (`RDP_RECORDING=0`, `LOGINS=0` je Server), falls die Bewertung das verlangt.

# Verletzungen des Schutzes personenbezogener Daten

Verdacht auf Datenschutzverletzung (z. B. abgeflossener Datenbank-Dump, kompromittiertes Admin-Konto) sofort an ISB und DSB melden. Die/der DSB prüft die Meldepflicht nach Art. 33 DSGVO (72 Stunden) und die Benachrichtigung nach Art. 34. Technische Sofortmaßnahmen stehen im Informationssicherheitskonzept (Playbooks).

# Anhang

## A. Entwurf Eintrag im Verzeichnis von Verarbeitungstätigkeiten

| Feld | Inhalt |
|---|---|
| Bezeichnung | Admin-Werkbank (IT-Betriebswerkzeug) |
| Verantwortlicher, DSB | *[siehe Kapitel Einleitung, Verantwortlichkeit]* |
| Zwecke | Z1–Z5 (Kapitel *Beschreibung der Verarbeitung*) |
| Rechtsgrundlagen | Kapitel *Rechtsgrundlagen* |
| Betroffene | Kapitel *Beschreibung der Verarbeitung*, Abschnitt *Betroffene Personen* |
| Datenkategorien | Kapitel *Beschreibung der Verarbeitung*, Abschnitt *Datenkategorien* |
| Empfänger | Kapitel *Beschreibung der Verarbeitung*, Abschnitt *Empfänger und Zugriff*; keine Empfänger außerhalb der Organisation |
| Drittlandübermittlung | keine |
| Löschfristen | Kapitel *Speicher- und Löschfristen* |
| TOM | Kapitel *Technische und organisatorische Maßnahmen*, Informationssicherheitskonzept |

## B. Hinweis für Admins (Art. 13 DSGVO)

> Bei der Nutzung der Admin-Werkbank werden Ihre Anmeldekennung, Ihr Name und Ihre IP-Adresse zusammen mit Ihren Aktionen protokolliert, insbesondere jedes Anzeigen und Herunterladen von Geheimnissen. Sitzungen über Web-SSH und Web-RDP werden aufgezeichnet (bei SSH die Bildschirmausgabe, bei RDP das Bild, jeweils ohne Tastatureingaben); der Hinweis „Aufzeichnung“ ist während der Sitzung sichtbar. Auf den Servern werden erfolgreiche und fehlgeschlagene SSH-Anmeldungen sowie fehlgeschlagene sudo-Aufrufe mit Benutzername und Quell-IP erfasst. Zweck ist die Sicherheit der IT-Infrastruktur (Art. 32 DSGVO). Protokoll, Aufzeichnungen und Anmeldeereignisse werden nur anlassbezogen ausgewertet, nicht zur Leistungs- oder Verhaltenskontrolle. Das Protokoll wird nach 365 Tagen gelöscht, Aufzeichnungen und Anmeldeereignisse nach 180 Tagen. Auskunft erteilt die/der Datenschutzbeauftragte *[Kontakt]*.

# Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| 0.1 | Dezember 2026 | Erstfassung zu Werkbank 0.1.0 |
| 0.2 | Dezember 2026 | Bereitstellung, Lager/UHD, Statusseite, Meine Links, Benachrichtigungen, Nutzerverwaltung, Härtungsbericht, Kopplung |
| 0.3 | Dezember 2026 | Aufgabenverwaltung (Zweck, Daten, keine Leistungskontrolle, Löschung) |
| 0.4 | Dezember 2026 | Nutzer anlegen, Protokoll als Hashkette (Export für die Revision) |
| 0.5 | Dezember 2026 | Rolle Abteilungsleiter (Empfänger), Whiteboard (Zweck, Daten, Löschung) |
| 0.6 | Dezember 2026 | Seiten-Freigaben je Rolle (Empfängerkreis, nicht freigebbare Bereiche) |
| 0.7 | Dezember 2026 | Web-SSH-Aufzeichnungen (Zweck, Daten, 180 Tage, Personalvertretung), Patch-Stand, Dokumentation, Wartungsfenster, Suche, Datei-Konverter |
| 0.8 | Dezember 2026 | Türtransponder (Zweck: Nachweis der Zutrittsmittel, Daten, 3 Jahre Verlauf), Abteilungs-Links |
| 0.9 | Dezember 2026 | Konten löschen (Art. 17), Onboarding (Zweck, Daten, Löschung), Rolle Extern (Empfängerkreis) |
| 1.0 | Dezember 2026 | Web-RDP-Aufzeichnungen (Zweck, Daten, 180 Tage, abschaltbar) |
| 1.1 | Dezember 2026 | Anmeldeereignisse der Server (Zweck, Daten, 180 Tage, keine Verhaltenskontrolle), Zugriffsüberprüfung |
| 1.2 | Dezember 2026 | Keine Datei-Uploads in der Dokumentation, Datei-Konverter entfernt |
| 1.3 | Dezember 2026 | Lager: Ausgabe mit Keycloak-Konto verknüpft, Personen- und Ticketansicht, Konto-Status, Abruf durch das Portal |
| 1.4 | Dezember 2026 | Besprechungen (Teilnahme je Person) und Anwesenheit & Vertretung (ohne Gesundheitsdaten, Löschung nach 400 Tagen) |
| 1.5 | Dezember 2026 | Wiederkehrende Aufgaben, Verantwortliche und Überprüfungen der Doku, Startseite je Rolle; *Heute im Team* auf der Startseite nur mit Freigabe *Anwesenheit* |
| 1.6 | Dezember 2026 | Offboarding: Daten (Inventar wird nicht gespeichert, nur live gelesen), Betroffene, Löschung 400 Tage nach Abschluss |
| 1.7 | Dezember 2026 | Container-Protokolle im Journal (Podman) |
| 1.8 | Dezember 2026 | Honeypot-Treffer (Zweck, Daten, 365 Tage, nur Admins) |
| 1.9 | Dezember 2026 | Übergaben zwischen Dienststellen: Metadaten 365 Tage |
| 2.0 | Dezember 2026 | Zugriff auf Lager und Protokoll nur je Dienststelle, Zuordnung von Personen zu Dienststellen |
| 2.1 | Dezember 2026 | Anwesenheit: Bemerkung (Sichtbarkeit, keine Gesundheitsangaben), *Heute anwesend* nur abgeleitet |
| 2.2 | Dezember 2026 | Anwesenheit: eigene Kategorie mit frei eingegebener Bezeichnung (Hinweis auf Gesundheitsangaben, nicht im Protokoll) |
| 2.3 | Dezember 2026 | Anwesenheit: wiederkehrende Einträge (Wochentage, Abstand, Ende, ausgefallene Tage; Anzeige höchstens 400 Tage zurück) |
| 2.4 | Dezember 2026 | Trennung nach Dienststellen zurückgestellt; bis dahin gespeicherte Zuordnungen bleiben unbenutzt erhalten |
| 2.5 | Dezember 2026 | Fehlzeiten für die Terminbuchung im Service-Portal (nur Tage, ohne Art oder Grund) |
| 2.6 | Dezember 2026 | Honeypot: Bewertung mit Notiz, Umfeld aus vorhandenen Anmeldedaten, CSV, einstellbare Aufbewahrung |
| 2.7 | Dezember 2026 | Überarbeitung: Besonderheiten einzelner Bereiche als eigenes Kapitel; Rechtsgrundlagen und Beteiligung auf eine öffentliche Stelle des Bundes zugeschnitten (BDSG, BPersVG, SBG); Rolle Extern als Empfänger, Auftragsverarbeitung, Schwellwertanalyse und Hinweis für Admins um Aufzeichnungen und Anmeldeereignisse ergänzt; zwei Fristen als offen gekennzeichnet; Aufgaben mit mehreren Zuständigen, Anwesenheit über den Aufgaben nur mit Freigabe *Anwesenheit & Vertretung* |
