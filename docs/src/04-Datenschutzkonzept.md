---
title: "Datenschutzkonzept"
subtitle: "Admin-Werkbank – Verarbeitung personenbezogener Daten nach DSGVO/BDSG"
version: "2.12"
date: "Januar 2027"
classification: "Intern"
audience: "Datenschutzbeauftragte/r, IT-Leitung, Personalvertretung"
---

# Einleitung

## Zweck des Dokuments

Dieses Konzept beschreibt, welche personenbezogenen Daten die Admin-Werkbank (*Werkbank*) zu welchen Zwecken und auf welcher Rechtsgrundlage verarbeitet, wie lange sie gespeichert werden und wie sie geschützt sind. Es ist Grundlage für den Eintrag im **Verzeichnis von Verarbeitungstätigkeiten** (Art. 30 DSGVO, Entwurf im Anhang), für die Information der Betroffenen (Art. 13 DSGVO) und für die Beteiligung der Personalvertretung.

Das Konzept geht davon aus, dass eine **öffentliche Stelle des Bundes** die Werkbank betreibt (Bundesbehörde oder Dienststelle der Bundeswehr). Rechtsgrundlagen, Beteiligungsrechte und Aufsicht sind darauf zugeschnitten.

::: info
Dieses Konzept ist eine fachlich-technische Vorlage. Die abschließende rechtliche Bewertung trifft die/der Datenschutzbeauftragte. Zwei Fristen sind noch nicht festgelegt und im Kapitel *Speicher- und Löschfristen* mit *[Frist mit DSB festlegen]* gekennzeichnet.
:::

Die Werkbank ist ein **internes Werkzeug der IT-Abteilung**. Sie verarbeitet überwiegend technische Daten (Server, IP-Adressen, Zertifikate, Erreichbarkeit). Personenbezug entsteht an diesen Stellen:

* Konten und Handlungen der Personen mit Werkbank-Zugang (Protokoll, Sitzungsaufzeichnungen),
* Anmeldungen an den überwachten Servern,
* Ausgabe von Geräten und Türtranspondern an Beschäftigte,
* Organisation im Team (Aufgaben, Besprechungen, Anwesenheit, On- und Offboarding),
* Angaben zu Dritten in einzelnen Feldern (Verantwortliche an Servern, Benutzernamen im Vault, Adressliste des CSV-Erstellers).

## Verantwortlichkeit

| Rolle | Angabe |
|---|---|
| Verantwortlicher (Art. 4 Nr. 7 DSGVO) | *[Dienststelle, Anschrift, Leitung]* |
| Datenschutzbeauftragte/r | *[Name, Kontakt]* |
| Fachlich verantwortlich | *[Leitung IT-Betrieb]* |
| Technisch verantwortlich | *[Linux-Administration]* |

## Grundsätze (Art. 5 DSGVO)

| Grundsatz | Umsetzung |
|---|---|
| Rechtmäßigkeit, Transparenz | Rechtsgrundlagen (Kapitel *Rechtsgrundlagen*), Hinweis für Nutzende (Anhang B), sichtbarer Hinweis „Aufzeichnung“ in SSH- und RDP-Sitzungen |
| Zweckbindung | nur für IT-Betrieb, IT-Sicherheit und die Organisation der IT-Abteilung. **Keine Leistungs- oder Verhaltenskontrolle.** |
| Datenminimierung | aus dem Token nur Kennung, Anmeldename, Name, E-Mail. Keine Tracking-Cookies. Freitextfelder mit Hinweis. Abwesenheiten ohne Grund |
| Richtigkeit | Namen kommen bei jeder Anmeldung aktuell aus Keycloak |
| Speicherbegrenzung | automatische Löschläufe (Kapitel *Speicher- und Löschfristen*) |
| Integrität, Vertraulichkeit | Verschlüsselung, zweiter Faktor, Härtung (Kapitel *Technische und organisatorische Maßnahmen (Art. 32 DSGVO)*; im Einzelnen Informationssicherheitskonzept, Kapitel *Technische Maßnahmen*) |
| Rechenschaftspflicht | dieses Konzept, unveränderliches Protokoll |

# Beschreibung der Verarbeitung

## Zwecke

| Nr. | Zweck | Bereiche der Werkbank |
|---|---|---|
| Z1 | Erreichbarkeit und Zustand von Servern und Diensten überwachen | Uptime, Patch-Stand, Server-Härtung, Statusseite |
| Z2 | Netze, Server, Zuständigkeiten und Betriebswissen dokumentieren | Server & IPs, Dokumentation, Links |
| Z3 | Administrative Zugangsdaten und Zertifikate sicher ablegen und weitergeben | Vault, Bereitstellung, Ausrollen von Zertifikaten |
| Z4 | Server über den Browser fernwarten und die Eingriffe nachweisen | Remote Access (SSH, RDP) mit Aufzeichnung |
| Z5 | Betriebsmittel und Zutrittsmittel verwalten | Lager, Übernahmeprotokolle, Türtransponder |
| Z6 | Arbeit der IT-Abteilung organisieren | Aufgaben, Besprechungen, Anwesenheit & Vertretung, Onboarding, Offboarding, Whiteboard |
| Z7 | Import-Dateien für das Card-Management erstellen | CSV-Ersteller |
| Z8 | Informationssicherheit: Anmeldung, Zugriffskontrolle, Nachvollziehbarkeit, Erkennen von Angriffen | Protokoll, Anmeldeereignisse, Honeypot, Zugriffsüberprüfung |

## Betroffene Personen

* Personen mit Werkbank-Zugang: Admins, User-Help-Desk (UHD), Abteilungsleitung und Beschäftigte externer Dienstleister mit der Rolle *Extern*,
* Personen, die sich an überwachten Servern anmelden (Anmeldeereignisse),
* Beschäftigte, die bei Servern oder Dokumenten als verantwortlich eingetragen sind,
* Beschäftigte, Fremdfirmen und Praktikanten, die Geräte oder Türtransponder erhalten,
* neue Beschäftigte während ihres Onboardings, ausscheidende Beschäftigte und Externe während ihres Offboardings,
* Teilnehmende von Besprechungen (auch Gäste ohne Konto),
* Beschäftigte, deren Abwesenheit, Vertretung oder Rufbereitschaft eingetragen ist,
* Inhaberinnen und Inhaber von Postfächern in der Adressliste des CSV-Erstellers,
* Personen, deren Benutzerkonten oder Zertifikate im Vault liegen (z. B. S/MIME-Zertifikat mit Name und E-Mail),
* Empfangende einer Bereitstellung,
* Dritte, deren Daten auf einem ferngewarteten Server sichtbar werden (Sitzungsaufzeichnungen).

## Datenkategorien

Die Tabellen nennen je Bereich die gespeicherten Daten. Bereiche mit besonderem Schutzbedarf sind im nächsten Kapitel ausführlich beschrieben.

**Konten und Zugriff**

| Bereich | Daten | Betroffene |
|---|---|---|
| Anmeldung | Keycloak-Kennung (`sub`), Anmeldename, Name, E-Mail aus dem Token. Dauerhaft gespeichert werden nur Kennung, Anmeldename und Name, und zwar im Protokoll, an eigenen Einträgen und in der Personenliste | Personen mit Zugang |
| Personenliste | Kennung, Anmeldename, Name, Rolle, Zeitpunkt der letzten Anmeldung (Tabelle `werkbank_people`); Grundlage der Auswahl „Zuständig“ | Personen mit Zugang |
| Protokoll | Zeit, Kennung und Name der handelnden Person, Aktion, Objekt, Ergebnis, IP-Adresse des Clients, Request-ID | Personen mit Zugang, Empfangende einer Bereitstellung (IP-Adresse) |
| Nutzerverwaltung | keine eigene Speicherung: Konten, Gruppen, Kennwörter und zweiter Faktor bleiben in Keycloak. Die Werkbank zeigt sie an und ändert sie über die Admin-Schnittstelle. Im Protokoll steht, wer wessen Zugang, Kennwort, zweiten Faktor oder Sperre geändert hat, nie das Kennwort selbst | Beschäftigte mit Konto im Realm |
| Zuordnung zu Dienststellen | Kennung und Dienststelle, gespeichert aus der Zeit mit eingeschalteter Trennung nach Dienststellen. Sie wirkt heute nur noch im Vault | Admins, weitere Konten |
| Oberflächen am vCenter-Bastion | Kennung und Oberfläche, soweit das Recht über eine Rolle kam (Tabelle `bastion_role_members`). Die Mitgliedschaft selbst liegt in Keycloak | Konten mit Zugang zu Oberflächen am vCenter-Bastion |
| Eigene Einstellungen | Anordnung der Startseite, entfernte Meldungen, Reihenfolge und Favoriten der Server, eigene SSH-Schnellbefehle | Personen mit Zugang |
| Meine Links | Titel, Adresse, Kategorie (Name, Farbe), Notiz je Konto. Nur die eigene Person sieht sie | Personen mit Zugang |
| Benachrichtigungen | Titel und Text der Meldung (z. B. Monitor-, Artikel- oder Zertifikatsname; bei Bereitstellungen der Empfänger-Freitext), Ziel-Gruppe bzw. Anmeldename, gelesen von (Kennung, Zeit) | Personen mit Zugang |
| Vault-Sperre | Kennung, Anmeldename, TOTP-Geheimnis (verschlüsselt), Zeitpunkt der Einrichtung, Fehlversuche, laufende Entsperrung (Sitzung, Ablaufzeit) | Admins |

**IT-Betrieb**

| Bereich | Daten | Betroffene |
|---|---|---|
| Server & IPs | Hostname, IP, MAC, Zweck, Standort, **Verantwortliche** (Freitext), Notizen, geändert von | Verantwortliche, Bearbeitende |
| Uptime, Wartungsfenster | Ziele, Ergebnisse, Antwortzeiten; Wartungsfenster mit Titel, Zeitraum, Beschreibung und anlegender Person | Bearbeitende |
| Öffentliche Statusseite | öffentlicher Name und Gruppe eines Dienstes, Status, Tagesverfügbarkeit, gepflegte Texte (nur Funktionsadressen, keine Namen). Kein Konto, keine Cookies, nur das übliche Zugriffsprotokoll des Proxys | keine |
| Patch-Stand, Härtungsbericht | Betriebssystem, Pakete, Kernel, Laufzeit, IP der Meldung; Prüfergebnisse der Härtung, Zahl fehlgeschlagener SSH-Anmeldungen ohne Namen oder IPs. Wer einen Agenten eingerichtet hat, steht im Protokoll | keine direkt |
| Dokumentation | Inhalt der Seiten; je Version ändernde Person und Zeit; Freigabe mit Name und Datum; verantwortliche Person, Prüfintervall und Überprüfungen (wer, wann, Notiz) | Bearbeitende, Verantwortliche |
| Abteilungs-Links | Titel, Adresse, Kategorie, Notiz, geändert von | Admins im Protokoll |

**Vault und Bereitstellung**

| Bereich | Daten | Betroffene |
|---|---|---|
| Vault | unverschlüsselt: Name, **Benutzername**, URL, Beschreibung, Schlagwörter, Zertifikatsbetreff (ggf. Name und E-Mail), anlegende und besitzende Person. Verschlüsselt: alle geheimen Inhalte | Konto- und Zertifikatsinhabende, Admins |
| Bereitstellung | Empfänger (Freitext), Hinweistext, Dateiname, Zeitpunkte, Zahl der Abrufe und Fehlversuche; im Protokoll die IP-Adresse der abholenden Person | Empfangende, Admins |
| CSV-Ersteller | **Name und E-Mail-Adresse** der Postfächer. Die festen Felder liegen verschlüsselt wie Vault-Einträge | Postfachinhabende |

**Lager und Zutrittsmittel**

| Bereich | Daten | Betroffene |
|---|---|---|
| Lager | Artikel, Seriennummern, Lagerort; **an wen ausgegeben** (Name und Abteilung als Freitext, optional Keycloak-Kennung und Anmeldename), Ticketnummer, Notiz, gebucht von | Beschäftigte mit Geräten, Bearbeitende |
| Personenansicht im Lager | keine eigene Speicherung: Zusammenfassung der aktuellen Ausgaben je Person. Der **Konto-Status** (aktiv, gesperrt, gelöscht) wird bei der Anzeige aus Keycloak gelesen und 5 Minuten im Arbeitsspeicher gehalten | Beschäftigte mit Geräten |
| Übernahmeprotokolle | Name, Erklärungstext, **handschriftliche Unterschrift als Bild**, Zeitpunkt, aushändigende Person, Prüfsumme | Beschäftigte, die Geräte übernehmen oder zurückgeben |
| Türtransponder | Nummer, Art, Schließprofil, **an wen ausgegeben** (Name und Abteilung, optional Keycloak-Kennung), Ausgabe- und Rückgabedatum, Ticket, Notiz; Verlauf mit handelnder Person | Beschäftigte, Fremdfirmen, Praktikanten; Bearbeitende |

**Zusammenarbeit im Team**

| Bereich | Daten | Betroffene |
|---|---|---|
| Aufgaben | Zuständige (bis zu 20 je Aufgabe, mit Kennung, Anmeldename und Name) und anlegende Person, Kommentare mit Name und Zeit, Verlauf der Änderungen; wiederkehrende Aufgaben mit Rhythmus und Zuständigen | Personen mit Zugang |
| Besprechungen | Titel, Reihe, Datum, Ort, Leitung, Protokollführung, Tagesordnung, Notizen; je Person Name, optional Kennung, Funktion und **Teilnahme** (anwesend, entschuldigt, fehlt); Beschlüsse und Aufgaben mit verantwortlicher Person | Teilnehmende, Verantwortliche |
| Anwesenheit & Vertretung | Name (optional Kennung), Art des Eintrags, Zeitraum oder Wiederholung, Vertretung, Erreichbarkeit in der Rufbereitschaft, freiwillige Bemerkung; geändert von | Beschäftigte, Vertretungen |
| Onboarding | Name der neuen Person, optional Anmeldename, Rolle, erster Arbeitstag, Pate oder Patin, Notiz; je Schritt erledigt von und Zeitpunkt | neue Beschäftigte, Bearbeitende |
| Offboarding | Name der ausscheidenden Person, optional Kennung und Anmeldename, letzter Arbeitstag, Nachfolge, Notiz, Abschluss (wer, wann, Begründung, offener Stand als Zahlen); je Schritt erledigt von und Zeitpunkt | Ausscheidende, Nachfolge, Bearbeitende |
| Whiteboard | Inhalt der Tafeln; je Tafel anlegende und zuletzt ändernde Person mit Zeit; je Element die zuletzt ändernde Person | Personen mit Zugang |
| Startseite je Rolle | Kartenauswahl und Reihenfolge je Rolle, geändert von, Zeit | Admins |

**Sicherheit und Nachweis**

| Bereich | Daten | Betroffene |
|---|---|---|
| SSH- und RDP-Sitzungen | Kennung und Name der Admin-Person, Client-IP, Server, Login-Konto, verwendeter Vault-Eintrag, Beginn, Ende, Datenmenge; verschlüsselte **Aufzeichnung** der Bildschirmausgabe | Admins, Dritte auf dem Zielserver |
| Anmeldeereignisse | je Ereignis Zeitpunkt, Art (SSH fehlgeschlagen oder erfolgreich, sudo fehlgeschlagen), **Benutzername und Quell-IP** | Personen, die sich an Servern anmelden |
| Honeypot-Treffer | Zeitpunkt, Server, Art, Konto bzw. ausführendes Programm, Quell-IP; Bewertung mit Notiz, Name und Zeit | Angreifende, Admins |
| Zugriffsüberprüfung | Momentaufnahme aus Keycloak mit Name, Konto, E-Mail, Gruppen und Rollen; Entscheidung mit Bemerkung, prüfender Person und Zeit | Beschäftigte mit Rechten in Werkbank, Portal oder Keycloak |
| OpenBao-Audit-Log | Anfragen des Backends an OpenBao, Werte als HMAC | keine direkt (technisches Konto) |

## Empfänger und Zugriff

| Wer | Zugriff |
|---|---|
| Admins | alle Bereiche einschließlich Protokoll; im Vault nur die Einträge der eigenen Dienststellen und die eigenen persönlichen Einträge |
| User-Help-Desk, Abteilungsleitung, Extern | Startseite, eigene Links, Benachrichtigungen und Suche; darüber hinaus nur die Seiten und Werkzeuge, die Admins für die Rolle freigegeben haben (Rollen- und Berechtigungskonzept). Vorgabe: UHD bearbeitet das Lager, sonst nichts |
| Beschäftigte im Nutzernetz (ohne Konto) | nur die öffentliche Statusseite |
| Empfangende einer Bereitstellung (ohne Konto) | nur die eine bereitgestellte Datei, mit Link und PIN, bis Ablauf oder Abruf |
| Service-Portal (Kopplung, falls eingeschaltet) | Lagerstand lesen und per Ticket ausbuchen; zu einem Ticket lesen, was ausgegeben wurde und was die antragstellende Person gerade hat; freigegebenes TLS-Zertifikat abholen; Tage mit Fehlzeiten lesen |
| Linux-Administration (Host) | technisch Zugriff auf Datenbank und Backups; Geheimnisse und Aufzeichnungen nur als Chiffrat |
| Zentraler Log-Server (falls angebunden) | System-, Audit- und Container-Protokolle des Werkbank-Servers. Ist er mit der Werkbank verbunden, lesen und durchsuchen Admins dort die Protokolle aller angebundenen Server (*Sicherheit → Log-Server*), immer mit Anlass |
| Dritte | keine Übermittlung an Dritte oder in Drittländer |

**Zum Service-Portal:** Beim Ausbuchen landen Person, Ticketnummer und, bei der antragstellenden Person, deren Keycloak-Kennung und Anmeldename im Lagerjournal. Die Geräteansicht zum Ticket sehen im Portal nur UHD und Admins. Für die Terminbuchung beim UHD liefert die Werkbank nur die Tage, an denen Personen nicht vor Ort sind (Keycloak-Kennung, ohne Konto der Name), **ohne** Art, Bezeichnung, Vertretung oder Bemerkung. Das Portal speichert sie nicht dauerhaft und zeigt nur, wie viele Personen da sind.

**Zu den Seiten-Freigaben:** Jede Freigabe erweitert den Empfängerkreis. Vault, Protokoll, Einstellungen, Sicherheit und Remote Access sind deshalb nie freigebbar. Die Oberfläche markiert die personenbezogenen Seiten (*Onboarding intern*, *Offboarding*, *Besprechungen*, *Anwesenheit & Vertretung*). Wird *Aufgaben* mit *Bearbeiten* freigegeben, erscheinen Personen dieser Rolle in der Auswahl „Zuständig“. Abwesenheiten zeigt die Seite *Aufgaben* nur Personen, denen auch *Anwesenheit & Vertretung* freigegeben ist. Wird *Lager* freigegeben, umfasst das die Suche in den Keycloak-Konten (Name, Anmeldename, E-Mail) und den Konto-Status. Jede Änderung der Freigaben steht im Protokoll und wird halbjährlich geprüft.

**Zur Rolle Extern:** Externe erhalten nur einzeln freigegebene Seiten. Personenbezogene Seiten sollen für Extern nicht freigegeben werden. Geschieht es doch, ist vorher zu klären, ob ein Vertrag zur Auftragsverarbeitung nötig ist (Kapitel *Auftragsverarbeitung und Dienstleister*).

## Cookies und Endgerätezugriff

Die Werkbank setzt keine eigenen Cookies. Keycloak verwendet technisch notwendige Sitzungscookies. Im `localStorage` des Browsers liegen nur Anzeige-Einstellungen (Hell/Dunkel, Blur, Acryl und Körnung, Zoom, Darstellung des SSH-Terminals, eingeklappte Spalten, zuletzt gewählter Reiter), im Sitzungsspeicher des Tabs der Entwurf des Firewall-Antrags. Zugriffstokens liegen nur im Arbeitsspeicher. All das ist unbedingt erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG); eine Einwilligung ist nicht nötig.

# Verarbeitungen mit besonderem Schutzbedarf

Dieses Kapitel beschreibt die Bereiche, in denen Beschäftigtendaten mit Kontrollmöglichkeit entstehen oder Daten Dritter sichtbar werden. Für alle gilt: **keine Leistungs- oder Verhaltenskontrolle**; Auswertungen je Person bietet die Werkbank nicht an.

## Protokoll

* **Zweck:** Nachvollziehbarkeit sicherheitsrelevanter Handlungen, vor allem jedes Anzeigen und Herunterladen von Geheimnissen (Z8).
* **Daten:** siehe Datenkategorien. Geheimnisse, Kennwörter und Tokens stehen nie im Protokoll. Bei *SSH auf mehreren Servern* steht der ausgeführte Befehl (bis 500 Zeichen) im Eintrag.
* **Schutz:** nur Admins lesen das Protokoll. Die Datenbank erlaubt der Anwendung nur Anfügen; eine Hashkette macht nachträgliche Änderungen erkennbar.
* **Löschung:** nach 365 Tagen durch den täglichen Löschlauf, der sich selbst protokolliert.

## SSH- und RDP-Sitzungen mit Aufzeichnung

* **Zweck:** Nachvollziehbarkeit administrativer Eingriffe auf Servern (BSI OPS.1.2.5 Fernwartung) und Aufklärung von Sicherheitsvorfällen (Z4, Z8).
* **Daten bei SSH:** Sitzungsdaten (siehe Datenkategorien, dazu Grund des Endes) und die **Bildschirmausgabe** der Sitzung. Tastatureingaben werden nicht gesondert gespeichert. Was der Server anzeigt (Echo), ist in der Ausgabe enthalten, verdeckte Eingaben wie Kennwörter nicht.
* **Daten bei RDP:** zusätzlich Windows-Konto, Domäne und Fingerabdruck des Server-Zertifikats; aufgezeichnet wird das **Bild** der Sitzung mit Mauszeiger, keine Tastatureingaben.
* **Daten Dritter:** Die Ausgabe kann personenbezogene Daten Dritter enthalten, bei SSH z. B. Konten oder Logzeilen, bei RDP deutlich mehr (Benutzerkonten im Verzeichnisdienst, Postfächer, Ereignisprotokolle).
* **Schutz:** Aufzeichnungen sind verschlüsselt (über OpenBao). Abspielen können nur Admins mit entsperrtem Vault; jedes Abspielen wird protokolliert (`ssh.recording.view`, `rdp.recording.view`).
* **Transparenz:** Der Hinweis „Aufzeichnung“ ist in jeder Sitzung dauerhaft sichtbar (Art. 13 DSGVO).
* **Abschalten:** Die RDP-Aufzeichnung lässt sich mit `RDP_RECORDING=0` abschalten; dann bleiben nur die Sitzungsdaten.
* **Löschung:** Aufzeichnungen und Sitzungsdaten nach 180 Tagen (in der Oberfläche änderbar), stündlicher Löschlauf; zusätzlich eine Speichergrenze, bei der die ältesten zuerst gelöscht werden. Jede Löschung wird protokolliert.

## Anmeldeereignisse der Server

* **Zweck:** Erkennen von Angriffen (Kennwortraten) und von missbräuchlicher Nutzung administrativer Konten (BSI OPS.1.1.5 Protokollierung, DER.1 Detektion; Z8).
* **Daten:** Der Patch-Agent liest auf den Servern das Journal von sshd und sudo und meldet je Ereignis nur Zeitpunkt, Art, Benutzername und Quell-IP. Keine Kennwörter, keine Befehle, keine Sitzungsinhalte.
* **Sichtbar** nur für Admins (*Sicherheit → Anmeldungen*).
* **Hinweis „außerhalb der Arbeitszeit“:** Er dient dem Erkennen fremder Nutzung eines Kontos, nicht der Arbeitszeiterfassung. Eine Auswertung je Person über die Einzelereignisse hinaus findet nicht statt.
* **Abschalten:** je Server mit `LOGINS=0` in der Konfiguration des Agenten.
* **Löschung:** nach 180 Tagen, stündlicher Löschlauf.

## Honeypot-Treffer

* **Zweck:** Erkennen eines Angreifers im Netz (Art. 32 DSGVO, BSI DER.1; Z8). Honeypots werden von legitimer Arbeit nicht berührt. Ein Treffer betrifft deshalb fast immer einen Angriff oder das Versehen einer Admin-Person.
* **Daten:** siehe Datenkategorien. Die Detailansicht stellt die ohnehin gespeicherten Anmeldungen am selben Server und von derselben Adresse aus dem engen Zeitraum um den Treffer dazu und nennt gegebenenfalls eine vermutliche Quell-IP. Zusätzlich gespeichert wird dabei nichts.
* **Sichtbar** nur für Admins. Sie können die gefilterte Liste als CSV herunterladen.
* **Löschung:** nach der eingestellten Frist (Vorgabe 365 Tage, einstellbar von 30 Tagen bis 10 Jahren), stündlicher Löschlauf. Eine längere Frist braucht eine Begründung im Verarbeitungsverzeichnis.

## Zugriffsüberprüfung

* **Zweck:** Nachweis der regelmäßigen Rechteprüfung (Art. 32 DSGVO, BSI ORP.4).
* **Daten:** siehe Datenkategorien. Bemerkungen sachlich halten (z. B. „Wechsel der Abteilung“), keine Gründe aus der Personalakte.
* **Sichtbar** nur für Admins.
* **Löschung:** manuell; Überprüfungen sind Nachweise für Revision und ISB.

## Aufgaben

* **Zweck:** Organisation der Arbeit im IT-Team: wer erledigt was bis wann (Z6). Auswertungen je Person, etwa erledigte Aufgaben pro Kopf, bietet die Werkbank nicht an.
* **Betroffene:** nur Personen mit Werkbank-Zugang. Aufgabentexte sollen keine personenbezogenen Daten Dritter enthalten (Hinweis im Benutzerhandbuch). Bezüge zu Anfragen laufen über die Ticketnummer des Service-Portals.
* **Löschung:** Erledigte Aufgaben bleiben zur Nachvollziehbarkeit bestehen. Admins können sie löschen; Kommentare und Verlauf werden mitgelöscht, die Löschung selbst steht im Protokoll.

## Anwesenheit & Vertretung

* **Zweck:** Planung von Vertretung und Rufbereitschaft (Z6).
* **Arten:** *Persönlich abwesend*, *Dienstlich abwesend*, *Mobiles Arbeiten*, *Rufbereitschaft* und eine eigene Kategorie mit frei eingegebener Bezeichnung (bis 40 Zeichen), die als abwesend oder anwesend zählt. Einträge gelten für einen Zeitraum oder wiederholen sich (Wochentage, Abstand, Beginn, optionales Ende, ausgefallene Tage).
* **Keine Gesundheitsdaten:** *Persönlich abwesend* nennt bewusst keinen Grund. Urlaub und Krankheit sind nicht unterscheidbar (Art. 9 DSGVO). Die Oberfläche weist an der Bemerkung und an der eigenen Kategorie darauf hin, keine Gesundheitsangaben einzutragen.
* **Bemerkung:** freiwillig, bis 300 Zeichen, sichtbar für alle mit Freigabe der Seite. Sie erscheint nicht auf der Startseite und nicht im Protokoll.
* **Eigene Kategorie:** Die Bezeichnung erscheint auch auf der Startseite, aber nur mit Freigabe der Seite, und nicht im Protokoll.
* **Erreichbarkeit in der Rufbereitschaft:** Freitext, gedacht für ein Funktionsgerät, nicht für private Nummern.
* ***Heute anwesend*** wird aus fehlenden Einträgen abgeleitet und nicht gespeichert.
* **Anzeige in den Aufgaben:** Die Schaltfläche *Anwesenheit einblenden* legt dieselben Einträge über Board, Liste und Zeitstrahl der Aufgaben und weist darauf hin, wenn Zuständige bis zur Fälligkeit fehlen. Das dient demselben Zweck (Z6) und erweitert den Empfängerkreis nicht: Die Schaltfläche erscheint nur mit der Freigabe *Anwesenheit & Vertretung*, die Schnittstelle prüft dieselbe Freigabe, und gespeichert wird dabei nichts außer der Wahl im Browser der Person. Eine Auswertung je Person entsteht nicht; gezeigt wird nur, was die Seite *Anwesenheit & Vertretung* ohnehin zeigt.
* **Löschung:** 400 Tage nach Ende des Eintrags (täglicher Löschlauf). Bei laufenden Reihen werden Termine, die länger zurückliegen, nicht mehr angezeigt und ausgefallene Tage gelöscht; gespeichert bleibt die Regel mit ihrem Beginn. Reihen ausgeschiedener Personen nennt das Offboarding.

## Besprechungen

* **Zweck:** Ergebnisprotokolle der Besprechungen im IT-Team (Z6).
* **Teilnahme:** Die Angabe *anwesend*, *entschuldigt* oder *fehlt* dient dem Protokoll und nicht der Leistungs- oder Verhaltenskontrolle.
* **Löschung:** manuell durch die anlegende Person oder Admins. Ergebnisprotokolle sind Unterlagen der Organisation (Aufbewahrung nach Aktenplan).

## Onboarding und Offboarding

* **Zweck:** vollständige Einarbeitung neuer Kolleginnen und Kollegen; geordnete Rückgabe von Geräten, Transpondern und Rechten beim Ausscheiden (Z5, Z6).
* **Offboarding:** Was die Person noch hat (Geräte, Transponder, Aufgaben, Doku, Vault-Einträge, Vertretungen, Konto-Status), wird **nicht** gespeichert, sondern bei jeder Anzeige aus den übrigen Bereichen gelesen. Namen von Vault-Einträgen sehen nur Admins, andere Rollen nur die Anzahl.
* **Löschung:** Offboardings 400 Tage nach Abschluss oder Abbruch (täglicher Löschlauf). Die Belege selbst liegen im Lagerjournal, im Transponder-Verlauf und im Protokoll. Onboardings werden manuell gelöscht, spätestens ein Jahr nach Abschluss.

## Whiteboard

* **Zweck:** gemeinsames Skizzieren von Netzplänen und Abläufen (Z6).
* **Anwesenheit auf der Tafel** (Name, Mausposition) liegt nur im Arbeitsspeicher und wird nach 30 Sekunden verworfen. Einzelne Striche werden nicht protokolliert, nur Anlegen, Umbenennen und Löschen von Tafeln.
* **Hinweis:** Tafeln sollen keine personenbezogenen Daten Dritter und keine Geheimnisse enthalten (Hinweis in Oberfläche und Benutzerhandbuch).
* **Löschung:** durch die anlegende Person oder Admins; entfernte Elemente werden nach einem Tag endgültig gelöscht.

## Dokumentation

* **Zweck:** Betriebswissen und Nachweise für ISMS und Revision (Z2).
* **Keine Datei-Uploads:** Dateien lassen sich nicht hochladen; früher abgelegte bleiben bis zum Löschen.
* **Hinweis in der Oberfläche:** keine Kennwörter und keine unnötigen Personendaten ablegen. Personalakten, Gesundheitsdaten und Ähnliches gehören nicht in die Werkbank.

# Rechtsgrundlagen

| Verarbeitung | Rechtsgrundlage |
|---|---|
| Z1–Z4 Betrieb der IT | Art. 6 Abs. 1 lit. e, Abs. 3 DSGVO i. V. m. § 3 BDSG: Ein sicherer, dokumentierter IT-Betrieb ist erforderlich, damit die Dienststelle ihre Aufgaben erfüllen kann |
| Z5 Betriebs- und Zutrittsmittel | Art. 6 Abs. 1 lit. e, Abs. 3 DSGVO i. V. m. § 3 BDSG (Nachweis über die Übergabe von Betriebs- und Zutrittsmitteln als Teil eines geordneten Dienstbetriebs); Art. 6 Abs. 1 lit. c DSGVO, soweit eine Rechtsvorschrift den Nachweis verlangt; gegebenenfalls Dienstvereinbarung |
| Z6 Organisation der IT-Abteilung | Art. 6 Abs. 1 lit. e, Abs. 3 DSGVO i. V. m. § 3 BDSG, auch für die Daten der Beschäftigten (siehe Hinweis) |
| Z7 CSV-Ersteller | wie die zugrunde liegende Ausgabe von Karten und Zertifikaten (Fachverfahren), in der Regel Art. 6 Abs. 1 lit. c oder e DSGVO i. V. m. § 3 BDSG |
| Z8 Informationssicherheit | Art. 6 Abs. 1 lit. c i. V. m. Art. 32 DSGVO; Art. 6 Abs. 1 lit. e DSGVO i. V. m. § 3 BDSG |
| Speicher im Browser | § 25 Abs. 2 Nr. 2 TDDDG |

Auf ein berechtigtes Interesse (Art. 6 Abs. 1 lit. f DSGVO) können sich Behörden bei der Erfüllung ihrer Aufgaben nicht stützen. Auf eine Einwilligung (lit. a) oder einen Vertrag (lit. b) stützt sich die Verarbeitung nicht.

::: note
Nach dem Urteil des EuGH vom 30.03.2023 (C-34/21) ist § 26 Abs. 1 BDSG als spezifischere Vorschrift im Sinne von Art. 88 DSGVO nur eingeschränkt tragfähig. Dieses Konzept stützt sich deshalb unmittelbar auf Art. 6 DSGVO und § 3 BDSG. Die/der DSB prüft die aktuelle Rechtslage.
:::

## Beteiligung der Personalvertretung

Mehrere Funktionen sind objektiv geeignet, Verhalten von Beschäftigten zu überwachen:

* das **Protokoll** (z. B. wer wann welches Kennwort angezeigt hat),
* die **Aufzeichnungen** der SSH- und RDP-Sitzungen,
* die **Anmeldeereignisse** der Server mit dem Hinweis „außerhalb der Arbeitszeit“,
* die **Honeypot-Treffer**,
* **Anwesenheit & Vertretung** und die **Teilnahme** an Besprechungen.

Vor der Einführung ist deshalb die Personalvertretung zu beteiligen: Der Personalrat bestimmt nach § 80 Abs. 1 Nr. 21 BPersVG mit, für Soldatinnen und Soldaten die Vertrauensperson nach § 25 Abs. 3 Nr. 4 SBG. Empfohlene Regelungen für eine Dienstvereinbarung:

* Auswertung von Protokoll, Aufzeichnungen und Anmeldeereignissen nur anlassbezogen (Sicherheitsvorfall, Revision) und nicht zur Leistungskontrolle,
* personenbezogene Auswertungen nur im Vier-Augen-Prinzip mit dem ISB und mit Information der Personalvertretung,
* Fristen wie im Kapitel *Speicher- und Löschfristen*.

# Datenschutz durch Technikgestaltung (Art. 25 DSGVO)

| Maßnahme | Wirkung |
|---|---|
| Kein eigener Kontenspeicher | Identitätsdaten bleiben in Keycloak. Temporäre Kennwörter werden nur einmal angezeigt und nie gespeichert oder protokolliert |
| Default-Deny je Rolle | Außer Admins sieht jede Rolle nur, was ausdrücklich freigegeben ist. Bereiche mit Kontrollmöglichkeit sind nie freigebbar |
| Geheimnisse verschlüsselt, Anzeige nur einzeln | Kontodaten Dritter sind auch für die Datenbank-Administration nicht lesbar; jede Anzeige wird protokolliert |
| Aufzeichnung nur der Ausgabe, verschlüsselt, befristet | verdeckte Eingaben (Kennwörter) werden nicht erfasst; Abspielen nur mit entsperrtem Vault und Protokolleintrag |
| Abwesenheit ohne Grund | Urlaub und Krankheit sind nicht unterscheidbar |
| Offboarding ohne Kopie | der Bestand einer Person wird live gelesen und nicht gespeichert |
| Freitextfelder mit Hinweis | Nutzende werden angehalten, keine unnötigen Personendaten zu erfassen |
| Automatische Löschung | feste Fristen und Löschläufe für alle Verlaufs- und Ereignisdaten |
| Öffentliche Statusseite nur auf Freigabe | es erscheint nur, was eine Admin-Person ausdrücklich mit öffentlichem Namen versieht: keine internen Namen, Ziele oder Fehlermeldungen. Angekündigte Wartungsfenster zeigen keine Namen |
| Persönliche Links strikt getrennt | jede Abfrage ist an die eigene Kennung gebunden; Adressen mit Zugangsdaten werden abgelehnt |
| Verarbeitung im Browser | Kennwörter für den Vault entstehen im Browser. Der Firewall-Antrag mit Namen, Telefonnummern und Personalnummer wird nur im Browser verarbeitet und als Datei heruntergeladen |
| Keine Telemetrie, keine externen Ressourcen | Schriftarten und Symbole liegen lokal; die Content-Security-Policy verbietet Fremdquellen |
| Globale Suche ohne Speicherung | Suchanfragen werden nicht gespeichert; Treffer nur aus freigegebenen Bereichen |

# Speicher- und Löschfristen

## Automatisch gelöscht

| Daten | Frist | Löschlauf |
|---|---|---|
| Prüfergebnisse Uptime | 90 Tage (`RETENTION_CHECK_DAYS`) | täglich |
| Statuswechsel Uptime | mindestens 365 Tage (der größere Wert aus `RETENTION_CHECK_DAYS` und 365) | täglich |
| Protokoll | 365 Tage (`RETENTION_AUDIT_DAYS`) | täglich, selbst protokolliert |
| Benachrichtigungen und Gelesen-Vermerke | 90 Tage | stündlich |
| Vault-Entsperrungen | bis Ablauf (Minuten) | beim nächsten Entsperren |
| Bereitstellung: verschlüsselte Datei | bis zum letzten Abruf, Widerruf oder Ablauf (höchstens 7 Tage) | stündlich |
| Bereitstellung: Metadaten (Empfänger, Zeiten) | 365 Tage | stündlich |
| SSH- und RDP-Sitzungen mit Aufzeichnungen | 180 Tage (`SSH_RECORDING_DAYS`, `RDP_RECORDING_DAYS`; in der Oberfläche änderbar) oder früher bei erreichter Speichergrenze | stündlich |
| Anmeldeereignisse | 180 Tage (`LOGIN_EVENTS_DAYS`); mit dem Server-Eintrag | stündlich |
| Honeypot-Treffer | 365 Tage (einstellbar, 30 Tage bis 10 Jahre) | stündlich |
| Türtransponder: aktuelle Ausgabe | solange der Transponder ausgegeben ist | bei *Zurücknehmen* |
| Türtransponder: Verlauf | 1095 Tage (`TRANSPONDER_HISTORY_DAYS`, mindestens 365): Nachweis, wer wann Zutritt hatte | täglich |
| Anwesenheit & Vertretung | 400 Tage nach Ende des Eintrags | täglich |
| Offboarding | 400 Tage nach Abschluss oder Abbruch | täglich |
| Whiteboard: entfernte Elemente | 1 Tag | täglich |
| Whiteboard: Anwesenheit auf der Tafel | 30 Sekunden, nur im Arbeitsspeicher | laufend |
| Patch-Stand und Härtungsbericht je Server | jeweils nur die letzte Meldung; mit dem Server-Eintrag gelöscht | bei neuer Meldung |
| Dokumentation: Überprüfungen | solange die Seite besteht | mit der Seite |
| Gelöschte Konten | sofort in Keycloak und in den persönlichen Daten der Werkbank (Links, Schnellbefehle, Vault-TOTP, eigene SSH-Schlüssel und RDP-Zugänge, Zuordnungen, Personenliste); aus offenen Aufgaben wird die Person ausgetragen, erledigte Aufgaben behalten den Namen | beim Löschen |
| Backups (Einzelserver) | 30 Tage (`BACKUP_RETENTION_DAYS`) | Rotation im Backup-Skript |
| OpenBao-Audit-Log | 365 Tage (`RETENTION_AUDIT_DAYS`) | tägliche Rotation (`werkbank-bao-audit.timer`) |
| Zentraler Log-Server (falls angebunden): System-, Audit- und Container-Protokolle der Server mit Konten, IP-Adressen und sudo-Befehlen | *[Frist mit DSB festlegen]*; technisch voreingestellt sind 180 Tage (`LOG_RETENTION_DAYS`, mindestens 7). Zugriff für Admins mit SSH-Zugang zum Log-Server und, falls verbunden, für Admins der Werkbank über *Sicherheit → Log-Server* (nur lesend; alle Ansichten samt Serverliste und Siegelkette erst nach Angabe eines Anlasses); jedes Öffnen und jede Suche wird mit Person, Anlass und Suchtext protokolliert. Die Werkbank speichert keine Kopie der Meldungen; ein CSV-Export liegt beim Admin und ist nach dem Vorgang zu löschen | stündlich (`logserver-wartung`), Löschung in der Siegelkette vermerkt |

Protokoll, Aufgabenverlauf und Lagerjournal bleiben auch nach dem Löschen eines Kontos bis zu ihren Fristen bestehen (Nachweis).

::: note
**Konten** liegen im gemeinsamen Realm des zentralen Keycloak. Das Service-Portal sperrt dort in der Vorgabe Konten nach 90 Tagen ohne Anmeldung und löscht sie nach 180 Tagen. Eine Anmeldung an der Werkbank zählt dabei mit, Werkbank-Admins sind ausgenommen (Betriebskonzept des Portals, *Zentraler Keycloak*).

**Zwei Fristen sind offen** und mit *[Frist mit DSB festlegen]* gekennzeichnet: die Aufbewahrung der Protokolle auf dem zentralen Log-Server und die der Lagerausgaben im Lagerjournal (Tabelle *Manuell gelöscht*). Die/der DSB legt beide fest. Bis dahin gilt, was die Software tut: Der Log-Server löscht nach den voreingestellten 180 Tagen, das Lagerjournal löscht nichts.
:::

::: note
**Vor der Nutzung mit DSB und Personalvertretung klären:** Die Ansicht *Sicherheit → Log-Server* macht Anmeldungen, sudo-Befehle und IP-Adressen von Personen leichter durchsuchbar als bisher per SSH. Zweck ist nur die Störungs- und Vorfallsbearbeitung sowie die regelmäßige Prüfung, keine Verhaltens- oder Leistungskontrolle. Solange die Freigabe fehlt, den Log-Server nicht verbinden. Ohne Verbindung gibt es keinen Zugriff aus der Werkbank.
:::

## Manuell gelöscht

| Daten | Aufbewahrung | Wer löscht |
|---|---|---|
| Server, Netze, Vault-Einträge, Adressliste | Lebenszyklus des Systems bzw. Postfachs | Admins; jährliche Durchsicht |
| Lager: Ausgabe an Personen | solange das Gerät ausgegeben ist. Name, Konto und Ticket am Gerät werden bei jeder anderen Buchung entfernt. Im **Lagerjournal** bleibt die Buchung revisionssicher stehen; eine Frist ist nicht eingebaut *[Frist mit DSB festlegen]* | bei Austritt Geräte zurücknehmen; der Reiter *Personen* zeigt gesperrte und gelöschte Konten mit Geräten |
| Übernahmeprotokolle mit Unterschrift | unveränderlich, solange das Gerät im Bestand ist; danach Löschung bei der jährlichen Durchsicht. Gespeichert wird nur das Bild der Unterschrift, keine biometrischen Schreibdaten wie Druck oder Geschwindigkeit | Betrieb (Datenbank; die Anwendung kann sie nur anlegen und lesen); Zugriff nur mit Freigabe *Lager*, jeder Abruf steht im Protokoll |
| Aufgaben, wiederkehrende Aufgaben | bis zur Löschung; erledigte Aufgaben bleiben zur Nachvollziehbarkeit | Admins; jährliche Durchsicht |
| Besprechungen | nach Aktenplan | anlegende Person oder Admins; jährliche Durchsicht |
| Onboarding | bis ein Jahr nach Abschluss | Admins (*Onboarding intern → Abgeschlossen*) |
| Dokumentation (alle Versionen) | bis zur Löschung der Seite | Admins; Überprüfungsdatum je Dokument |
| Whiteboard-Tafeln | bis zur Löschung | anlegende Person oder Admins; jährliche Durchsicht |
| Wartungsfenster | bis zur Löschung des Systems (Nachweis geplanter Arbeiten) | jährliche Durchsicht |
| Zugriffsüberprüfungen | Nachweis für Revision und ISB; ältere als 3 Jahre auf Antrag des ISB löschen | Betrieb (Datenbank) |
| Meine Links, eigene Einstellungen | bis zur Löschung durch die Person oder mit dem Konto | die Person selbst; bei Entzug des Zugangs auf Antrag |
| Vault-TOTP einer Admin-Person | bis zum Zurücksetzen oder Löschen des Kontos | Admins (*TOTP-Zugänge*) |
| Personenliste | mit dem Konto gelöscht; Einträge von Personen ohne Zugang werden bei der halbjährlichen Prüfung entfernt | Betrieb (Datenbank) |
| Container-Protokolle | im Journal des Dienstkontos | Rotation durch journald |

# Betroffenenrechte

| Recht | Umsetzung |
|---|---|
| Auskunft (Art. 15) | Protokoll nach Name filtern und exportieren; Server nach Verantwortlichen, Lager und Transponder nach Person, Adressliste und Anwesenheit durchsuchen. Anmeldeereignisse lassen sich nach Benutzer filtern; Sitzungen stehen mit Name unter *Sicherheit* |
| Berichtigung (Art. 16) | Namen kommen aus Keycloak; übrige Daten sind in der Oberfläche änderbar. Lagerjournal, Verlauf und Protokoll sind unveränderlich |
| Löschung (Art. 17) | Einträge sind in der Oberfläche löschbar. Konten lassen sich unter *Einstellungen → Nutzer* endgültig löschen, zusammen mit den persönlichen Daten der Person in der Werkbank. Protokoll und Nachweise erst nach Frist (Art. 17 Abs. 3 lit. b und e) |
| Einschränkung (Art. 18) | Prüfung im Einzelfall durch die/den DSB |
| Widerspruch (Art. 21) | gegen die auf Art. 6 Abs. 1 lit. e gestützten Verarbeitungen aus Gründen, die sich aus der besonderen Situation der Person ergeben; Prüfung im Einzelfall durch die/den DSB |
| Beschwerde (Art. 77) | bei der oder dem Bundesbeauftragten für den Datenschutz und die Informationsfreiheit (BfDI) |

Ein Recht auf **Datenübertragbarkeit** (Art. 20 DSGVO) besteht nicht, weil die Verarbeitung weder auf einer Einwilligung noch auf einem Vertrag beruht. Einschränkungen der Rechte können sich aus den §§ 34 bis 36 BDSG ergeben.

# Auftragsverarbeitung und Dienstleister

Die Werkbank wird vollständig im eigenen Rechenzentrum betrieben. Es gibt keine Cloud-Dienste und keine Auftragsverarbeitung durch den Betrieb der Werkbank. Container-Images und Pakete werden beim Bau aus öffentlichen Quellen geladen; dabei werden keine personenbezogenen Daten übertragen.

Erhalten Beschäftigte eines externen Dienstleisters über die Rolle *Extern* Zugriff auf Seiten mit personenbezogenen Daten, ist vorher mit der/dem DSB zu klären, ob ein Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO) nötig ist. Dasselbe gilt für Fernwartung durch Dritte.

# Technische und organisatorische Maßnahmen (Art. 32 DSGVO)

| Ziel | Maßnahmen |
|---|---|
| Vertraulichkeit | zweiter Faktor für alle Konten, Rollen mit Default-Deny, Zugriff nur aus dem Admin-Netz, TLS, Verschlüsselung der Geheimnisse und Aufzeichnungen über OpenBao, verschlüsselte Backups. Datenträgerverschlüsselung (LUKS) wird empfohlen und ist nur bei der Installation des Betriebssystems einrichtbar |
| Integrität | unveränderliches Protokoll mit Hashkette, Eingabevalidierung, Integritätsprüfung des Servers (AIDE) |
| Verfügbarkeit | Einzelserver: tägliches verschlüsseltes Backup. Bastion-Cluster: zwei Knoten mit automatischer Übernahme und Sicherung der virtuellen Maschinen |
| Belastbarkeit | Ressourcenlimits je Container, Ratenbegrenzung |
| Wiederherstellbarkeit | Backup- und Restore-Skript bzw. Rücksicherung der virtuellen Maschinen; Shamir-Schlüsselteile für OpenBao |
| Überprüfung | jährliche Prüfung dieses Konzepts und des Informationssicherheitskonzepts; quartalsweise Zugriffsüberprüfung, halbjährliche Prüfung der Rollen |

Details stehen im Informationssicherheitskonzept und im Kryptokonzept.

# Datenschutz-Folgenabschätzung (Schwellwertanalyse)

| Kriterium (Art. 35 DSGVO, Liste der Aufsichtsbehörden) | Einschätzung |
|---|---|
| Systematische umfangreiche Überwachung | nicht umfangreich: betroffen ist der kleine Kreis der Personen mit Werkbank-Zugang und der Konten, die sich an Servern anmelden. Systematisch sind aber Protokoll, Sitzungsaufzeichnungen und Anmeldeereignisse |
| Besondere Kategorien (Art. 9) | nein; Abwesenheiten bewusst ohne Grund. Sitzungsaufzeichnungen können solche Daten zufällig zeigen, wenn sie auf dem Zielserver liegen |
| Bewertung, Scoring, Profiling | nein |
| Neue Technologien mit hohem Risiko | nein |
| Beschäftigtendaten mit Kontrollmöglichkeit | ja, im genannten kleinen Kreis: Protokoll, Aufzeichnungen der SSH- und RDP-Sitzungen, Anmeldeereignisse, Anwesenheit, Teilnahme an Besprechungen. Abgefedert durch Zweckbindung, Zugriff nur für Admins, Fristen und die Regelungen mit der Personalvertretung |
| Daten Dritter in Aufzeichnungen | möglich, vor allem bei RDP. Abgefedert durch Verschlüsselung, protokolliertes Abspielen und die Frist von 180 Tagen |

**Ergebnis:** Die Kontrollmöglichkeit gegenüber Beschäftigten ist gegeben, der Personenkreis ist klein. Ob eine Datenschutz-Folgenabschätzung erforderlich ist, entscheidet die/der DSB und dokumentiert die Entscheidung. Aus fachlicher Sicht sollten dabei vor allem die Sitzungsaufzeichnungen und die Anmeldeereignisse betrachtet werden, weil sie über das reine Protokoll hinausgehen.

# Verletzungen des Schutzes personenbezogener Daten

Jeder Verdacht auf eine Datenschutzverletzung (z. B. abgeflossener Datenbank-Dump, kompromittiertes Admin-Konto, fremder Zugriff auf Aufzeichnungen) geht sofort an ISB und DSB. Die/der DSB prüft die Meldepflicht gegenüber der oder dem BfDI nach Art. 33 DSGVO (72 Stunden) und die Benachrichtigung der Betroffenen nach Art. 34. Die technischen Sofortmaßnahmen stehen im Informationssicherheitskonzept (Kapitel *Sicherheitsvorfälle*).

# Anhang

## A. Entwurf Eintrag im Verzeichnis von Verarbeitungstätigkeiten

| Feld | Inhalt |
|---|---|
| Bezeichnung | Admin-Werkbank (Werkzeug der IT-Abteilung) |
| Verantwortlicher, DSB | siehe *Verantwortlichkeit* |
| Zwecke | Z1–Z8 (*Zwecke*) |
| Rechtsgrundlagen | siehe *Rechtsgrundlagen* |
| Betroffene | Personen mit Werkbank-Zugang; Personen, die sich an Servern anmelden; Beschäftigte mit Geräten oder Transpondern; neue und ausscheidende Beschäftigte; Teilnehmende von Besprechungen; Beschäftigte mit Einträgen zu Anwesenheit und Vertretung; Server-Verantwortliche; Postfach-, Konto- und Zertifikatsinhabende |
| Datenkategorien | siehe *Datenkategorien* |
| Empfänger | Admins; UHD, Abteilungsleitung und Extern nur für freigegebene Seiten; Service-Portal (Lager, Fehlzeiten ohne Grund); Empfangende einer Bereitstellung |
| Drittlandübermittlung | keine |
| Löschfristen | siehe *Speicher- und Löschfristen* |
| Technische und organisatorische Maßnahmen | siehe Kapitel *Technische und organisatorische Maßnahmen (Art. 32 DSGVO)* und Informationssicherheitskonzept |

## B. Hinweis für Nutzende (Art. 13 DSGVO)

> Bei der Nutzung der Admin-Werkbank werden Ihre Anmeldekennung, Ihr Name und Ihre IP-Adresse zusammen mit Ihren Aktionen protokolliert, insbesondere jedes Anzeigen und Herunterladen von Geheimnissen. SSH- und Remotedesktop-Sitzungen, die Sie über die Werkbank öffnen, werden aufgezeichnet (Bildschirmausgabe, keine verdeckten Eingaben). Anmeldungen an den überwachten Servern werden mit Benutzername und Quell-Adresse erfasst. Zweck ist die Sicherheit der IT-Infrastruktur. Rechtsgrundlage ist Art. 6 Abs. 1 lit. c und e DSGVO in Verbindung mit Art. 32 DSGVO und § 3 BDSG. Die Daten werden nur anlassbezogen ausgewertet, nicht zur Leistungs- oder Verhaltenskontrolle. Das Protokoll wird nach 365 Tagen gelöscht, Aufzeichnungen und Anmeldeereignisse nach 180 Tagen. Auskunft erteilt die/der Datenschutzbeauftragte *[Kontakt]*. Sie können sich außerdem bei der oder dem Bundesbeauftragten für den Datenschutz und die Informationsfreiheit beschweren.

## C. Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| 0.1 | Dezember 2026 | Erstfassung zu Werkbank 0.1.0 |
| 0.2 | Dezember 2026 | Bereitstellung, Lager und UHD, Statusseite, Meine Links, Benachrichtigungen, Nutzerverwaltung, Härtungsbericht, Kopplung |
| 0.3 | Dezember 2026 | Aufgabenverwaltung (Zweck, Daten, keine Leistungskontrolle, Löschung) |
| 0.4 | Dezember 2026 | Nutzer anlegen, Protokoll als Hashkette (Export für die Revision) |
| 0.5 | Dezember 2026 | Rolle Abteilungsleiter (Empfänger), Whiteboard (Zweck, Daten, Löschung) |
| 0.6 | Dezember 2026 | Seiten-Freigaben je Rolle (Empfängerkreis, nicht freigebbare Bereiche) |
| 0.7 | Dezember 2026 | Web-SSH-Aufzeichnungen (Zweck, Daten, 180 Tage, Personalvertretung), Patch-Stand, Dokumentation, Wartungsfenster, Suche |
| 0.8 | Dezember 2026 | Türtransponder (Nachweis der Zutrittsmittel, 3 Jahre Verlauf), Abteilungs-Links |
| 0.9 | Dezember 2026 | Konten löschen (Art. 17), Onboarding, Rolle Extern (Empfängerkreis) |
| 1.0 | Dezember 2026 | Web-RDP-Aufzeichnungen (Zweck, Daten, 180 Tage, abschaltbar) |
| 1.1 | Dezember 2026 | Anmeldeereignisse der Server (180 Tage, keine Verhaltenskontrolle), Zugriffsüberprüfung |
| 1.2 | Dezember 2026 | Keine Datei-Uploads in der Dokumentation, Datei-Konverter entfernt |
| 1.3 | Dezember 2026 | Lager: Ausgabe mit Keycloak-Konto verknüpft, Personen- und Ticketansicht, Konto-Status, Abruf durch das Portal |
| 1.4 | Dezember 2026 | Besprechungen (Teilnahme je Person), Anwesenheit & Vertretung (ohne Gesundheitsdaten, Löschung nach 400 Tagen) |
| 1.5 | Dezember 2026 | Wiederkehrende Aufgaben, Verantwortliche und Überprüfungen der Doku, Startseite je Rolle |
| 1.6 | Dezember 2026 | Offboarding (Bestand wird nicht gespeichert, Löschung 400 Tage nach Abschluss) |
| 1.7 | Dezember 2026 | Container-Protokolle im Journal (Podman) |
| 1.8 | Dezember 2026 | Honeypot-Treffer (Zweck, Daten, 365 Tage, nur Admins) |
| 1.9–2.0 | Dezember 2026 | Trennung nach Dienststellen: Zuordnung von Personen, Zugriff je Dienststelle |
| 2.1–2.3 | Dezember 2026 | Anwesenheit: Bemerkung, eigene Kategorie mit freier Bezeichnung, wiederkehrende Einträge |
| 2.4 | Dezember 2026 | Trennung nach Dienststellen zurückgestellt |
| 2.5 | Dezember 2026 | Fehlzeiten für die Terminbuchung im Service-Portal (nur Tage, ohne Art oder Grund) |
| 2.6 | Dezember 2026 | Honeypot: Bewertung mit Notiz, Umfeld aus vorhandenen Anmeldedaten, CSV, einstellbare Aufbewahrung |
| 2.7 | Dezember 2026 | Gesamtdurchsicht gegen den Stand des Codes: Zwecke auf Z1–Z8 erweitert, Datenkategorien nach Bereichen gegliedert, eigenes Kapitel für Verarbeitungen mit besonderem Schutzbedarf, Empfänger um Abteilungsleitung und Extern berichtigt, Statuswechsel der Uptime mindestens 365 Tage (statt 90), Zuordnung zu Dienststellen als Datenkategorie (wirkt im Vault weiter), Schwellwertanalyse um Aufzeichnungen und Anmeldeereignisse ergänzt und Ergebnis offen formuliert, Hinweis nach Art. 13 um Aufzeichnungen und Anmeldeereignisse ergänzt, Hinweis zur Auftragsverarbeitung bei der Rolle Extern. Aufgaben mit mehreren Zuständigen und Anzeige der Anwesenheit in den Aufgaben (nur mit Freigabe der Seite *Anwesenheit & Vertretung*) |
| 2.8 | Dezember 2026 | OpenBao-Audit-Log wird automatisch nach Frist gelöscht; Abruf von Übernahmeprotokollen mit Unterschrift steht im Protokoll |
| 2.9 | Dezember 2026 | Auf eine öffentliche Stelle des Bundes zugeschnitten: Rechtsgrundlagen (Art. 6 Abs. 1 lit. e DSGVO mit § 3 BDSG statt berechtigtem Interesse und § 26 BDSG), Beteiligung von Personalrat (BPersVG) und Vertrauensperson (SBG) statt Betriebsrat, BfDI als Aufsicht, Widerspruch und Beschwerde bei den Betroffenenrechten, kein Recht auf Datenübertragbarkeit. Die Fristen für den zentralen Log-Server und für die Lagerausgaben im Lagerjournal sind als offen gekennzeichnet |
| 2.10 | Januar 2027 | Ansicht *Sicherheit → Log-Server*: Empfänger, Zugriff und Protokollierung ergänzt; Freigabe durch DSB und Beteiligung der Personalvertretung offen |
| 2.11 | Januar 2027 | Anzeige-Einstellungen im Browser vervollständigt; Sperre und Löschung inaktiver Konten durch das Service-Portal ergänzt |
| 2.12 | Januar 2027 | Sperre und Löschung inaktiver Konten: Anmeldungen an der Werkbank zählen mit, Werkbank-Admins ausgenommen |
