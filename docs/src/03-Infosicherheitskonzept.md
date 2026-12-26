---
title: "Informationssicherheitskonzept"
subtitle: "Admin-Werkbank – Schutzbedarf, Risiken, Maßnahmen (BSI IT-Grundschutz / NIST)"
version: "1.15"
date: "Dezember 2026"
classification: "Vertraulich – nur für den internen Gebrauch"
audience: "ISB, IT-Leitung, Betrieb, Revision"
---

# Einleitung

## Zweck

Dieses Informationssicherheitskonzept (ISK) beschreibt die Sicherheitsarchitektur der Admin-Werkbank (nachfolgend *Werkbank*), stellt den Schutzbedarf fest, analysiert Gefährdungen und dokumentiert die technischen und organisatorischen Maßnahmen. Es ist Grundlage für Freigabe, Betrieb und Revision.

Methodisch folgt das Konzept der **BSI-Standard-200-2-Vorgehensweise (Standard-Absicherung)** mit ergänzender Risikoanalyse nach **BSI-Standard 200-3**, weil der Vault einen **sehr hohen** Schutzbedarf hat. Die Maßnahmen sind zusätzlich **NIST SP 800-53 Rev. 5** und dem **NIST CSF 2.0** zugeordnet. Leitbild ist **Zero Trust** (NIST SP 800-207): Jede Anfrage wird einzeln authentisiert und autorisiert.

Ergänzende Dokumente: Kryptokonzept (Schlüsselverwaltung, OpenBao), Rollen- und Berechtigungskonzept, Datenschutzkonzept, Betriebskonzept.

## Geltungsbereich

| Im Geltungsbereich | Nicht im Geltungsbereich |
|---|---|
| Werkbank-Anwendung (Frontend, Backend), Datenbank, Reverse Proxy | Keycloak des Service-Portals (eigenes ISK des Portals) |
| OpenBao (Schlüsselverwaltung des Vaults) | Überwachte Zielsysteme |
| AlmaLinux-10-Server (Host), rootless Podman mit Quadlet | Endgeräte der Admins (Client-Konzept) |
| Backups, Protokollierung, Betriebsprozesse | Netzinfrastruktur außerhalb des Servers |

## Verantwortlichkeiten

| Rolle | Verantwortung |
|---|---|
| IT-Leitung | Freigabe, Ressourcen, Bestellung der Schlüsselverwahrenden |
| Informationssicherheitsbeauftragte/r (ISB) | Prüfung und Fortschreibung dieses Konzepts, Freigabe von Ausnahmen |
| Linux-Administration (Betrieb) | Betrieb, Patchen, Backup, Wiederherstellung |
| Schlüsselverwahrende (5 Personen) | Verwahrung je eines OpenBao-Schlüsselteils, Mitwirkung beim Entsperren |
| Werkbank-Admins | sachgerechte Nutzung, Meldung von Sicherheitsvorfällen |
| Datenschutzbeauftragte/r | Prüfung des Datenschutzkonzepts |

# Strukturanalyse

## Systemarchitektur

![Architektur der Werkbank](img/architektur.svg)

## Zielobjekte

| Nr. | Zielobjekt | Beschreibung |
|---|---|---|
| A1 | Anwendung Werkbank | Frontend (React, statisch über nginx), Backend (Node 22, Fastify 5) |
| A2 | Vault | Verschlüsselte Geheimnisse in PostgreSQL, Schlüssel in OpenBao |
| A3 | Uptime-Überwachung | Scheduler im Backend, prüft Ziele über das Netz `probe` |
| A4 | Server- und IP-Dokumentation | Netze, Hosts, Zuständigkeiten |
| A5 | Protokoll | Hash-verkettetes Audit-Log in PostgreSQL |
| A6 | Lager | Bestand, Geräte, Journal, Türtransponder (Admins, UHD) |
| A7 | Nutzerverwaltung | Änderungen an Keycloak-Konten über den Client `werkbank-admin-api` |
| A8 | Öffentliche Statusseite | Lesender, anonymer Endpunkt `/api/public/status` und Seite `/status` |
| A9 | Härtungsbericht | Root-Timer auf dem Host, Bericht nur lesend im Backend eingebunden |
| A10 | SSH-Gateway (`sshgw`) | Eigener Container ohne Datenbank- und OpenBao-Zugang; baut SSH-Verbindungen für das Web-Terminal auf, zeichnet die Ausgabe auf |
| A11 | Patch-Agenten | Skripte auf den Servern (Linux/Windows), melden stündlich per Token an `/api/agent/patch-report` |
| A12 | Dokumentation | Seiten (formatierter Text, ältere als Markdown) mit Versionen und Freigabe in PostgreSQL; früher abgelegte Dateien nur noch lesbar |
| A13 | RDP-Gateway (`rdpgw`) und `guacd` | `rdpgw`: eigener Container ohne Datenbank- und OpenBao-Zugang, nimmt die WebSocket-Verbindung an, filtert Eingaben, zeichnet das Bild auf. `guacd` (Apache Guacamole 1.6.0, offizielles Image, FreeRDP): RDP zu den Windows-Servern, nur vom Gateway erreichbar |
| D1 | PostgreSQL 17 | Datenbank `werkbank`, Rollen `werkbank_migrator` und `werkbank_app` |
| D2 | OpenBao 2.7 | Transit-Engine, Raft-Speicher, Audit-Log |
| N1 | Reverse Proxy (nginx) | TLS-Terminierung, Sicherheits-Header, Ratenbegrenzung, IP-Filter |
| S1 | AlmaLinux 10 | Host, rootless Podman (Quadlet), SELinux, firewalld |
| S2 | Backup-Ziel | `/srv/backup/werkbank`, mit age verschlüsselt |

## Kommunikationsbeziehungen

| Von | Nach | Protokoll | Netz | Schutz |
|---|---|---|---|---|
| Browser | proxy | HTTPS 443 | Admin-Netz | TLS 1.2/1.3, HSTS, `ALLOW_CIDR`, Firewall |
| Browser | Keycloak (Portal) | HTTPS | Admin-Netz | OIDC Authorization Code + PKCE S256 |
| proxy | frontend, backend | HTTP | `app` (intern) | nur containerintern |
| backend | db | PostgreSQL | `data` (intern) | SCRAM-SHA-256, eigene Rollen |
| backend | openbao | HTTPS 8200 | `vault` (intern, festes Subnetz) | TLS 1.3, CA gepinnt, AppRole an Subnetz gebunden |
| backend | Keycloak (JWKS) | HTTPS | `probe` | Vertrauen über interne CA |
| backend | vCenter-Bastion | HTTPS 443 | `probe` | nur `GET /apps.json` (Namen und Adressen, keine Zugangsdaten), Zertifikat geprüft; nur wenn `BASTION_URL` gesetzt |
| Browser | vCenter-Bastion | HTTPS 443 | Admin-Netz | eigene Anmeldung mit Kennwort und TOTP, Gruppe je Oberfläche; läuft nicht über die Werkbank |
| backend | Zielsysteme | ICMP, TCP, HTTPS | `probe` | nur ausgehend, keine Zugangsdaten |
| Browser | proxy → sshgw | WSS `/ssh/ws` | Admin-Netz, `app` | TLS, `ALLOW_CIDR`, Origin-Prüfung, Einmal-Ticket (30 s) |
| sshgw | backend | HTTP `/internal/ssh/` | `app` (intern) | Gateway-Token (≥ 32 Zeichen, zeitkonstanter Vergleich); Pfad liegt außerhalb `/api` und ist am Proxy nicht erreichbar |
| sshgw | Zielserver | SSH 22 | `ssh` | TR-02102-4-Verfahren, Host-Schlüssel gepinnt (TOFU mit Bestätigung), `SSH_ALLOW_CIDR` |
| Browser | proxy → rdpgw | WSS `/rdp/ws` | Admin-Netz, `app` | TLS, `ALLOW_CIDR`, Origin-Prüfung, Einmal-Ticket (30 s, nicht im Zugriffsprotokoll) |
| rdpgw | backend | HTTP `/internal/rdp/` | `app` (intern) | eigenes Gateway-Token (≥ 32 Zeichen, zeitkonstanter Vergleich); am Proxy nicht erreichbar |
| rdpgw | guacd | TCP 4822 | `rdpint` (intern) | nur diese beiden Container im Netz; Positivliste der Browser-Anweisungen im Gateway |
| guacd | Windows-Server | RDP 3389 (TLS/CredSSP) | `rdp` | NLA, TLS ≥ 1.2, Zertifikat gegen gepinnten SHA-256-Fingerabdruck, `RDP_ALLOW_CIDR` |
| backend | Windows-Server | RDP 3389 (nur Aushandlung + TLS-Handshake) | `probe` | Abruf des Zertifikats vor jeder Sitzung, keine Anmeldung |
| Server (Agent) | proxy → backend | HTTPS 443 | Servernetze | TLS, Token je Server; auf Wunsch `AGENT_ALLOW_CIDR` und Abgleich mit der hinterlegten IP (`PATCH_STRICT_IP=1`) |

# Schutzbedarfsfeststellung

| Zielobjekt | Vertraulichkeit | Integrität | Verfügbarkeit | Begründung |
|---|---|---|---|---|
| A2 Vault, D2 OpenBao | **sehr hoch** | **sehr hoch** | normal | Administrative Zugangsdaten und private Schlüssel. Kompromittierung gefährdet die gesamte Infrastruktur (Kumulationseffekt). Bei Ausfall bleibt der Notfallumschlag. |
| A5 Protokoll | normal | **hoch** | normal | Nachweisführung, Revision |
| A4 Server- und IP-Dokumentation | **hoch** | hoch | normal | Netzpläne erleichtern Angriffe |
| A3 Uptime | normal | normal | normal | Ausfall verzögert nur die Störungserkennung |
| A10 SSH-Gateway, SSH-Aufzeichnungen | **sehr hoch** | **hoch** | normal | Hält während der Sitzung den privaten Schlüssel im Speicher; Aufzeichnungen können vertrauliche Ausgaben enthalten |
| A11 Patch-Stand | normal | **hoch** | normal | Falsche Meldungen könnten Lücken verschleiern; offene Sicherheitsupdates sind für Angreifer interessant |
| A12 Dokumentation | **hoch** (bei „Vertraulich“) | hoch | normal | Sicherheitskonzepte und Notfallpläne beschreiben Schwachstellen und Abläufe |
| A13 RDP-Gateway, guacd, RDP-Aufzeichnungen | **sehr hoch** | **hoch** | normal | Kennwort privilegierter Windows-Konten während des Verbindungsaufbaus im Speicher; Aufzeichnungen zeigen Bildschirminhalte von Servern (z. B. Domänencontroller) |
| A1 Anwendung, N1, S1 | **sehr hoch** (Maximumprinzip) | sehr hoch | normal | trägt A2 |

A6 bis A9 (Lager, Nutzerverwaltung, Statusseite, Härtungsbericht) sind Funktionen der Anwendung A1 und teilen deren Einstufung, solange die/der ISB sie nicht einzeln bewertet.

Verfügbarkeit: Ein Ausfall der Werkbank von bis zu 24 Stunden ist tolerierbar, weil Zugangsdaten für den Notfall zusätzlich im Notfallumschlag liegen (Betriebskonzept).

# Modellierung nach IT-Grundschutz

| Baustein | Anwendung auf |
|---|---|
| ISMS.1, ORP.1–ORP.4 | Organisation, Rollen, Personal (On- und Offboarding), Identitäts- und Berechtigungsmanagement; Dokumentation mit Versionen, Freigabe und Überprüfungsdatum |
| CON.1 Kryptokonzept | Vault, OpenBao, TLS, Backups (eigenes Dokument) |
| CON.2 Datenschutz | Datenschutzkonzept |
| CON.3 Datensicherungskonzept | Betriebskonzept, Abschnitt Datensicherung |
| CON.8 Software-Entwicklung | Repository, CI, Abhängigkeitsprüfung |
| OPS.1.1.2 Ordnungsgemäße IT-Administration | Nutzung der Werkbank selbst |
| OPS.1.1.3 Patch- und Änderungsmanagement | Betriebskonzept; Patch-Agenten, Wartungsfenster, Zertifikats-Ablauf |
| OPS.1.1.4 Schutz vor Schadprogrammen | Anwendungskontrolle (fapolicyd), keine Datei-Uploads; Virenschutz siehe Risikoakzeptanz |
| OPS.1.1.5 Protokollierung | Audit-Log, OpenBao-Audit, auditd, journald |
| OPS.1.2.5 Fernwartung | SSH-Härtung des Hosts, Web-SSH-Terminal (Aufzeichnung, Host-Schlüssel-Pinning), Web-RDP (NLA, Zertifikats-Pinning, Aufzeichnung, keine Laufwerks-/Dateiübertragung) |
| OPS.2.3 Nutzung von Outsourcing | Rolle *Extern* für Dienstleister |
| APP.3.1 Webanwendungen und Webservices | Frontend, Backend |
| APP.3.2 Webserver | nginx |
| APP.4.3 Relationale Datenbanken | PostgreSQL |
| SYS.1.1 Allgemeiner Server, SYS.1.3 Server unter Linux | AlmaLinux-Host |
| SYS.1.6 Containerisierung | rootless Podman |
| NET.1.1 Netzarchitektur, NET.3.2 Firewall | Netzsegmente, firewalld |
| DER.1 Detektion, DER.2.1 Behandlung von Sicherheitsvorfällen | Anmeldeereignisse, Honeypot, zentrale Protokollierung; Notfall- und Incident-Handling |
| INF.1, INF.2 (Zutritt) | Nachweis der Türtransponder; die Werkbank steuert das Schließsystem nicht |

# Gefährdungs- und Risikoanalyse

Bewertung nach BSI 200-3: Eintrittshäufigkeit (selten, mittel, häufig, sehr häufig) × Schadenshöhe (vernachlässigbar, begrenzt, beträchtlich, existenzbedrohend).

| Nr. | Gefährdung (elementar) | Szenario | Risiko vorher | Maßnahmen | Risiko nachher |
|---|---|---|---|---|---|
| R1 | G 0.18 Fehlplanung, G 0.23 unbefugtes Eindringen | Gestohlenes Portal-Kennwort oder übernommene Sitzung reicht für Zugriff auf den Vault | hoch | Rolle `werkbank-admin`, zweiter Faktor Pflicht (`amr`), eigene TOTP-Sperre des Vaults je Sitzung, Admin-Netz | gering |
| R1a | G 0.23 | Angreifer mit fremder Sitzung richtet das Vault-TOTP eines Kontos ein, das es noch nicht eingerichtet hat | mittel | Einrichtung wird protokolliert, Admins richten das TOTP direkt nach Freischaltung ein, Rezertifizierung prüft die Liste der TOTP-Zugänge | gering |
| R2 | G 0.19 Offenlegung schützenswerter Informationen | Datenbank-Dump gelangt in falsche Hände | sehr hoch | Geheimnisse nur verschlüsselt, Schlüssel in OpenBao, Backups mit age verschlüsselt | gering |
| R3 | G 0.28 Software-Schwachstellen | Lücke im Backend erlaubt Lesen der Datenbank | hoch | Chiffrat ohne OpenBao wertlos, AppRole nur encrypt/decrypt, Container-Härtung, Abhängigkeitsprüfung in CI | mittel |
| R4 | G 0.23 | Angreifer mit Root auf dem Host liest OpenBao-Speicher | sehr hoch | SELinux, SSH-Härtung, AIDE, auditd, kein Swap-Auslagern, getrennter Server | mittel (Restrisiko) |
| R5 | G 0.21 Manipulation von Hard- oder Software | Insider liest Kennwörter unbemerkt | hoch | Jedes Anzeigen protokolliert (Werkbank + OpenBao), Protokoll unveränderlich, Vier-Augen-Prinzip beim Entsperren | mittel |
| R6 | G 0.45 Datenverlust | Schlüsselteile gehen verloren | hoch | 3 von 5, getrennte Verwahrung, jährliche Kontrolle, Notfallumschlag | gering |
| R7 | G 0.25 Ausfall von Geräten | Server-Neustart, Vault versiegelt | mittel | Entsperren über die Vault-Seite oder das Skript, Bereitschaft von 3 Verwahrenden, Rest der Werkbank läuft weiter | gering |
| R8 | G 0.22 Manipulation von Informationen | Protokolleinträge werden gelöscht oder geändert | hoch | Trigger gegen UPDATE/DELETE, Hash-Kette über alle Felder, signierte Checkpoints (Schlüssel außerhalb der DB), tägliche Prüfung mit Alarm, App-Rolle ohne DELETE, Löschung nur über Aufbewahrungsfunktion mit Anker | gering |
| R9 | G 0.29 Verstoß gegen Gesetze | Personenbezogene Daten im Vault/Protokoll | mittel | Datenschutzkonzept, Löschfristen | gering |
| R10 | G 0.39 Schadprogramme, G 0.46 Integritätsverlust | Manipuliertes npm-Paket oder Container-Image | hoch | Lockfiles, `npm ci`, Images mit fester Version, Build in CI, Runtime ohne npm | mittel |
| R11 | G 0.20 Informationen aus unzuverlässiger Quelle | SSRF über Uptime-Monitore | mittel | Monitore nur durch Admins, eigenes Netz `probe` ohne Zugriff auf `data`/`vault`, keine Weitergabe von Antwortinhalten | gering |
| R12 | G 0.19, G 0.23 | Bereitstellungs-Link wird abgefangen oder weitergeleitet | hoch | Schlüssel nur im #-Teil (nie an den Server, nicht im Log), zusätzlich 8-stellige PIN über zweiten Kanal (scrypt, 5 Versuche), Ablauf ≤ 7 Tage, Abruflimit, Widerruf, Chiffrat wird nach Abruf/Ablauf gelöscht, eigene Netzfreigabe `SHARE_ALLOW_CIDR`, Rate-Limit | gering |
| R13 | G 0.23 | Konto des User-Help-Desks, der Abteilungsleitung oder einer externen Person wird übernommen und greift auf Vault oder Server zu | hoch | Positivliste im Backend (Default-Deny): nur eigene Bereiche (Start, Links, Glocke, Suche) sowie die von Admins freigegebenen Seiten und Werkzeuge; Vault, Protokoll, Einstellungen, Sicherheit, SSH und Remote Desktop sind nicht freigebbar; Abweisung protokolliert, zweiter Faktor für alle Rollen | gering |
| R14 | G 0.23, G 0.21 | Übernommene Admin-Sitzung öffnet Root-Shells auf Servern über das Web-Terminal | sehr hoch | nur Rolle Admin, Vault-Entsperrung mit eigenem TOTP **und** passender Keycloak-Sitzung bei jedem Verbindungsaufbau, Einmal-Ticket an Person, Sitzung und Client-IP gebunden, Origin-Prüfung, Zielnetze `SSH_ALLOW_CIDR`, max. 5 Sitzungen je Person, Leerlauf 15 min, Höchstdauer 8 h, laufende Sitzungen durch andere Admins beendbar, Aufzeichnung | mittel |
| R15 | G 0.23 | Man-in-the-Middle zwischen Gateway und Zielserver | hoch | Host-Schlüssel je Server gespeichert (Erstbestätigung durch Fingerabdruck-Vergleich), Abweichung bricht ab und alarmiert alle Admins, nur TR-02102-4-Algorithmen | gering |
| R16 | G 0.19 | Aufzeichnungen enthalten vertrauliche Ausgaben (z. B. `cat` einer Konfigurationsdatei) | hoch | Aufzeichnung nur der Ausgabe, verschlüsselt über OpenBao Transit (Kontext je Sitzung und Block), Abspielen nur Admins mit entsperrtem Vault und protokolliert, Löschung nach 180 Tagen | mittel |
| R17 | G 0.22, G 0.28 | Gefälschte Patch-Meldungen (Token gestohlen) verschleiern offene Lücken | mittel | Token nur als SHA-256 gespeichert, einmal angezeigt, je Server, widerrufbar; auf Wunsch Meldung nur aus `AGENT_ALLOW_CIDR` und nur von der hinterlegten IP des Servers (`PATCH_STRICT_IP=1`); strenge Schema-Prüfung, Ablehnungen protokolliert, „meldet nicht“-Alarm | gering |
| R18 | G 0.39 | Schadhafte Datei in der Werkbank (z. B. präpariertes Office-Dokument oder Bild) | mittel | **Keine Datei-Uploads**: Dokumentation ohne Dateiablage und ohne Bilder aus Dateien/Zwischenablage, eingefügtes HTML ohne Bilder, kein Datei-Konverter, Werkzeuge nur mit eingefügtem Text; Upload-Endpunkte im Backend entfernt. Ausnahme: Zertifikate (.p12/.pfx) im Vault und für das Werkbank-Zertifikat, nur geparst (Größe begrenzt) und verschlüsselt abgelegt, nie ausgeführt oder im Browser geöffnet. Früher abgelegte Dateien nur als Download mit `nosniff`; Virenschutz am Client | gering |
| R19 | G 0.23, G 0.21 | Übernommenes Admin-Konto spielt beim Entsperren mehrere Schlüsselteile ein oder bricht Vorgänge ab | mittel | nur Admins mit zweitem Faktor, ein Teil je Konto und Vorgang (`VAULT_UNSEAL_DISTINCT=1`), Rate-Limit, jeder Teil und jeder Abbruch im Protokoll; Teile selbst nie gespeichert oder protokolliert; abschaltbar (`VAULT_WEB_UNSEAL=0`) | gering |
| R19a | G 0.40, G 0.18 | Übernommenes Admin-Konto versiegelt OpenBao (Störung der Verfügbarkeit von Vault, SSH/RDP mit Vault-Zugangsdaten, Zertifikats-Ausrollen) | gering | nur Admins mit zweitem Faktor und frischem Vault-Code (TOTP), Protokoll `vault.seal` mit Grund, Glocke an alle Admins; OpenBao-Recht nur `sys/seal` (Policy `werkbank-seal`), entziehbar mit `openbao-seal-recht.sh --entfernen`, abschaltbar (`VAULT_WEB_SEAL=0`) | gering |
| R20 | G 0.42 Social Engineering | Selbst registriertes Portal-Konto erhält Werkbank-Rechte | hoch | Zugang nur über Werkbank-Gruppen (Default-Deny), Werkbank-Rollen nicht in Standardrollen/-gruppen (Skript + laufende Prüfung), Gegenprobe beim Anlegen | gering |

Die Restrisiken R3, R4, R5, R10, R14 und R16 (Risiko nachher *mittel*) trägt die IT-Leitung (Kapitel *Restrisiken und Überprüfung*).

# Technische Maßnahmen

## Identität, Authentisierung und Zugriff (Zero Trust)

* Anmeldung ausschließlich über den Keycloak des Portals (OIDC, Authorization Code + PKCE S256, öffentlicher Client ohne Secret).
* Das Backend prüft **jedes** Token selbst: Signatur (RS256/PS256/ES256 über JWKS), Aussteller, Audience `werkbank-api`, Client `werkbank-frontend`, Ablauf, Token-Typ.
* Zugang nur mit einer Werkbank-Rolle des Realms (ORP.4): `werkbank-admin`, `werkbank-uhd`, `werkbank-abteilungsleiter` oder `werkbank-extern`. Die Rollen kommen ausschließlich über die Werkbank-Gruppen. Abgewiesene Zugriffe werden protokolliert.
* **Zweiter Faktor Pflicht** (`REQUIRE_MFA=1`): Claim `amr` muss `otp`, `hwk` oder `swk` enthalten (IA-2(1)).
* **Vault-Sperre mit eigenem TOTP** (`VAULT_REQUIRE_TOTP=1`): Liste, Anzeigen, Anlegen, Ändern und Löschen von Vault-Einträgen erst nach Eingabe eines Einmalcodes, der unabhängig von Keycloak ist (eigenes Geheimnis je Admin, verschlüsselt wie Vault-Einträge). Die Entsperrung gilt je Konto **und** Keycloak-Sitzung (`sid`) für `VAULT_UNLOCK_MINUTES` (Standard 10). Codes sind nur einmal gültig, nach 5 Fehlversuchen 15 Minuten Sperre, Zurücksetzen nur durch eine andere Person (Vier-Augen-Prinzip). Ein gestohlenes Sitzungstoken allein öffnet den Vault damit nicht.
* **OpenBao über die Oberfläche entsperren** (`VAULT_WEB_UNSEAL=1`): nur Rolle Admin, nur bei `REQUIRE_MFA=1`, je Konto ein Schlüsselteil pro Vorgang, Teil wird nur an OpenBao weitergereicht und nirgends gespeichert oder protokolliert (Kryptokonzept, „Entsperren“).
* Netzbeschränkung zusätzlich zur Firewall (`ALLOW_CIDR`). Anonyme Bereiche haben eigene, enge Freigaben: Abholseite (`SHARE_ALLOW_CIDR`), Statusseite (`STATUS_ALLOW_CIDR`), Kopplung (`INTEGRATION_ALLOW_CIDR`, Standard nur `127.0.0.1`).
* **Nutzerverwaltung** (ORP.4.A2, A4, A8): eigener vertraulicher Client mit minimalen `realm-management`-Rechten (Konten lesen/ändern, Gruppen lesen); keine Rollen-, Client- oder Realm-Verwaltung. Nicht am eigenen Konto, letzter Admin geschützt, Kennwort/2FA/Sperre nur für Konten mit Werkbank-Zugang. Nach jeder Rechte- oder Sicherheitsänderung werden die Sitzungen des Kontos beendet. Temporäre Kennwörter (16 Zeichen, 4 Klassen) werden einmal angezeigt, nie gespeichert oder protokolliert.
* **UHD, Abteilungsleiter und Externe** arbeiten nach Positivliste (Default-Deny): Jeder neue Bereich ist zunächst nur für Admins erreichbar. Seiten gibt es nur mit Freigabe je Rolle (Abschnitt *Seiten- und Werkzeug-Freigaben je Rolle*). Werkzeuge zusätzlich nur mit Freigabe je Rolle (`tool_grants`, Default-Deny); Werkzeuge mit Server-Anteil prüft das Backend bei jedem Aufruf (403 + `auth.denied`, Grund `tool_not_granted`), reine Browser-Werkzeuge werden nur ausgeblendet, da sie keine Werkbank-Daten verarbeiten.
* Kein lokales Konto in der Werkbank, kein eigener Kennwortspeicher.

## Anwendungssicherheit (OWASP Top 10)

| Risiko | Maßnahme |
|---|---|
| A01 Zugriffskontrolle | Globaler Auth-Hook für alle `/api/`-Routen, Origin-Prüfung bei schreibenden Anfragen |
| A02 Kryptografie | siehe Kryptokonzept |
| A03 Injection | ausschließlich parametrisierte SQL-Abfragen, Eingaben mit zod validiert, CSV-Export mit Schutz gegen Formel-Injection |
| A04 Unsicheres Design | Geheimnisse nie in Listen, nur über protokolliertes `reveal`, Anzeige im Browser nach 30 s ausgeblendet; persönliche Links nur `http(s)` ohne Zugangsdaten, Benachrichtigungslinks nur relative Pfade |
| A05 Fehlkonfiguration | Konfiguration wird beim Start validiert (Fail-Secure), Sicherheits-Header, CSP ohne `unsafe-inline` |
| A06 Veraltete Komponenten | `npm audit` in CI, feste Image-Versionen, automatische OS-Updates |
| A07 Authentisierung | siehe oben |
| A08 Integrität | Lockfiles, Build mit `npm ci`, Container ohne npm zur Laufzeit |
| A09 Protokollierung | Audit-Log, strukturierte Logs ohne Token |
| A10 SSRF | Monitorziele nur von Admins, eigenes Netz, keine Weitergabe von Antwortinhalten (auch nicht auf der Statusseite) |

Weitere Maßnahmen: Ratenbegrenzung in nginx und Backend (strenger für `reveal` und manuelle Prüfungen), Größenlimits je Route, Antwort-Header `X-Request-ID` zur Nachverfolgung.

## Transport- und Speicherverschlüsselung

| Strecke / Ablage | Verfahren |
|---|---|
| Browser ↔ proxy | TLS 1.2/1.3 nach BSI TR-02102-2, HSTS |
| backend ↔ openbao | TLS 1.3, eigene CA, Zertifikat gepinnt |
| Vault-Inhalte | OpenBao Transit AES-256-GCM96, abgeleiteter Schlüssel je Eintrag; Rückfall AES-256-GCM mit Schlüsseldatei |
| OpenBao-Speicher | Barrier-Verschlüsselung, Shamir 3 von 5 |
| Datenträger | LUKS2 für `/srv` und Swap |
| Backups | age (X25519, ChaCha20-Poly1305) |

* **Geheimnisse verschlüsselt ablegen (CON.1, SYS.1.1; NIST SC-28, SC-12):** Die Secret-Dateien der Anwendungen (Werkbank, Portal) liegen mit systemd-creds verschlüsselt (AES-256-GCM, Schlüssel aus TPM 2.0 und Host-Schlüssel) auf der Platte, im Betrieb nur im Arbeitsspeicher (`/run`, tmpfs, nur Dienstkonto). Kopierte Platten, Snapshots und VM-Sicherungen enthalten keine Klartext-Geheimnisse mehr. Notfallkopie mit age (privater Schlüssel offline). Ohne vTPM nicht umgesetzt (Prüfung *SKIP* mit Kompensation: Ordner 0700, Sicherungen verschlüsselt). Im Portal stehen die Keycloak-Passwörter nicht mehr in `.env`, sondern ebenfalls als Secret-Dateien; im zentralen Keycloak ist das DB-Passwort ein Podman-Secret.

## Plattform- und Containerhärtung

* Host-Härtung (AlmaLinux 10) nach SYS.1.1/SYS.1.3 (Skripte `fedora-hardening/`): SELinux enforcing, SSH nur mit Schlüssel und TR-02102-4-Algorithmen, firewalld-Zone mit Target DROP, sysctl-Härtung, Core-Dumps aus, Modul-Sperrliste, AIDE, auditd mit unveränderlichen Regeln, automatische Sicherheitsupdates, Abmeldung inaktiver Shells (`TMOUT`), cron/at nur für root, restriktive Dateirechte, optional zentraler Log-Server (rsyslog über TLS, `LOG_SERVER`).
* **Heap-Härtung mit GrapheneOS hardened_malloc (NIST SI-16):** Netz- und Systemdienste laufen mit dem gehärteten Speicher-Allokator von GrapheneOS statt mit dem von glibc: Schutzseiten zwischen Bereichen, Quarantäne freigegebener Speicher, Kanarienwerte, getrennte Bereiche je Größenklasse, Nullen beim Freigeben. Use-after-free, Double-free und Heap-Überläufe führen damit zum sofortigen Abbruch des Prozesses statt zu ausnutzbarem Code. Auf dem Host je Dienst per systemd-Drop-in (`LD_PRELOAD`): `sshd`, `chronyd`, `rsyslog`, `nginx`, `keepalived`, `patroni`/PostgreSQL (Bastion-Cluster) und – auf den jeweiligen Servern – Wazuh. In allen Containern (Backend, Oberfläche, Proxy, SSH-/RDP-Gateway, PostgreSQL, guacd) ist die Bibliothek im Image eingebaut. Gebaut wird aus einer festen, im Repository mitgelieferten Quelle (`fedora-hardening/files/hardened_malloc`, Tag und Commit in `HERKUNFT.md`); Compiler werden nur für den Bau installiert und danach wieder entfernt. **Bewusst nicht global** über `/etc/ld.so.preload`: `dnf`, `systemd`, PAM/Anmeldung, `auditd` (Abbruch würde den Kernel-Fehlermodus auslösen), `journald` und NetworkManager bleiben beim Allokator von glibc, damit ein Fehler im Allokator weder Anmeldung noch Protokollierung oder Netz lahmlegt. Go-Programme (Podman, conmon-Hilfen, etcd, OpenBao) nutzen kein `malloc`. Startet ein Dienst mit hardened_malloc nicht, nimmt `hardened-malloc.sh` ihn mit Begründung aus; `verify.sh` weist jeden Dienst und die Container einzeln aus (Abschnitt *Speicherhärtung*), die Werkbank zeigt den Stand je Server unter *Sicherheit → Server-Härtung* (Spalte *Heap-Härtung*). Abschalten nur begründet mit `HARDENED_MALLOC=no` (erscheint als „nicht umgesetzt“).
* **Erweiterte Host-Härtung:** Kernel-Bootparameter (`slab_nomerge`, `init_on_alloc/free`, `page_alloc.shuffle`, `randomize_kstack_offset`, `vsyscall=none`, `debugfs=off`, `lockdown=integrity` u. a., per `grubby`, wirksam nach Neustart), weitere sysctl (`vm.mmap_min_addr`, `kernel.io_uring_disabled=2`, ARP-Schutz, `vm.unprivileged_userfaultfd=0`), Paketsignaturen erzwungen (`gpgcheck`, `localpkg_gpgcheck`, `repo_gpgcheck` je Repo), `su` nur für `wheel`, Kennwort-Historie (5), System-Konten ohne Shell, Home-Verzeichnisse ohne Rechte für andere, `debug-shell` maskiert. `verify.sh` prüft zusätzlich SSH-Details (Hostbased, Tunnel, Kompression, StrictModes, Rechte der Host-Schlüssel), SELinux-Domäne `unconfined_service_t`, den neuen Bereich *Dateien* (weltweit beschreibbare Dateien, Verzeichnisse ohne Sticky-Bit, herrenlose Dateien, SUID-Anzahl, Rechte von `passwd`/`group`), `sudo NOPASSWD`, `.rhosts`/`.netrc`. Der Sicherheitsbericht prüft die laufenden Container (privileged, read-only, `CapDrop ALL`, `no-new-privileges`, Nutzer), TLS auf Port 8443 (TLS 1.1 abgelehnt, Restlaufzeit), offene Ports gegen die Freigabeliste und Ergebnis/Alter des letzten Backups.
* **Live-Prüfungen der Anwendung:** Die Werkbank liest die Sicherheitseinstellungen des Keycloak-Realms (nur lesend über `werkbank-admin-api`, Recht `view-realm`) und bewertet Brute-Force-Schutz, HTTPS-Pflicht, Kennwortlänge ≥ 12, Token-Laufzeit ≤ 10 min, Leerlauf ≤ 60 min, Anmelde-Ereignisprotokoll und ob Standardrollen Werkbank-Rechte geben. Dazu das Alter des letzten signierten Protokoll-Checkpoints (≤ 26 h) und die aktuellen Seiten-Freigaben. Ergebnisse werden 5 Minuten zwischengespeichert.
* **Prüfung und Nachweis:** `verify.sh` prüft stündlich über 80 Einzelpunkte (u. a. jeden Kernelparameter der Härtungsdatei einzeln) und zeigt sie unter *Einstellungen → Härtung*. Bewusst **nicht umgesetzte** Maßnahmen erscheinen dort mit Status *nicht umgesetzt*, Begründung und Kompensation, statt still zu fehlen (Risikoakzeptanz, siehe Tabelle unten). Werden sie nachgerüstet, erkennt die Prüfung das.
* Rootless Podman unter eigenem Dienstkonto ohne Login-Shell (SYS.1.6).
* Alle Container: read-only Dateisystem, `cap_drop: ALL`, `no-new-privileges`, Ressourcenlimits, Healthchecks, Nutzer ohne Root-Rechte.
* Ping ohne `CAP_NET_RAW` über unprivilegierte ICMP-Sockets.
* Netze `app`, `data`, `vault` intern. OpenBao ist nur vom Backend aus erreichbar, ohne Web-UI.
* OpenBao ohne Auslagerung in Swap (`memswap_limit` gleich Speicherlimit).

* **Anwendungskontrolle (SYS.1.3.A10, OPS.1.1.4; NIST CM-7(5), SI-7):** fapolicyd auf allen Servern (Werkbank, Portal, Bastion, Keycloak, Log-Server, Wazuh). Ausführen und Laden nur für Dateien aus signierten Paketen (RPM-Datenbank) und einer Vertrauensliste mit Prüfsummen (`/usr/local`, `/opt`, Anwendungsordner). Einführung im Beobachtungsmodus; scharf erst ohne Verstöße über 7 Tage (`anwendungskontrolle erzwingen` verweigert sonst). Die Härtungsprüfung zeigt den Modus und die häufigsten Verstöße. **Restrisiko:** Container (overlay) sind nicht erfasst – dort wirken SELinux, read-only-Images, no-new-privileges; Interpreter aus Paketen (Python, Bash) dürfen Skripte aus vertrauten Orten ausführen.

### Bewusst nicht umgesetzte Maßnahmen (Risikoakzeptanz)

| Maßnahme | Grund | Kompensation |
|---|---|---|
| GRUB-Passwort | interaktiv zu vergeben, nicht skriptfähig | Konsolenzugriff über Rechenzentrum/Hypervisor-Rechte beschränkt |
| Eigene Partitionen `/var`, `/var/log`, `/var/log/audit`, `/home` | nur bei Installation | journald-Limits, auditd hält bei voller Platte an, Plattenplatz-Prüfung |
| Festplattenverschlüsselung (LUKS) | nur bei Installation, verhindert unbeaufsichtigten Neustart | Hypervisor-/Storage-Verschlüsselung, Vault und Backups zusätzlich verschlüsselt |
| Secure Boot | nur in Firmware/Hypervisor | AIDE, signierte Pakete |
| `kernel.modules_disabled` | blockiert Netz-/Container-Module und Treiber bis Neustart | Modul-Sperrliste, SELinux |
| FIPS-Modus | vom BSI nicht gefordert | Crypto-Policy BSI (TR-02102) |
| Virenschutz | keine Nutzer-Dateiablage, keine Datei-Uploads, keine E-Mail (OPS.1.1.4 nach Bedarf) | SELinux, `noexec`, AIDE, einzig Zertifikate (.p12) werden angenommen und nur geparst |
| fail2ban | kein Passwort-Login per SSH | MaxAuthTries 3, Rate-Limit/Admin-Netz, Keycloak-Brute-Force-Schutz |
| USBGuard | blockiert Notfall-Konsole | USB-Massenspeicher per Kernelmodul gesperrt |
| IPv6 abschalten | localhost-Dienste brauchen `::1` | firewalld filtert IPv6 gleich, RA/Redirects aus |
| SSH-Zweitfaktor erzwingen | Notfallzugang ohne Token | FIDO2-Schlüssel zugelassen und erkannt, nur Schlüssel-Login |
| Passwort-Ablaufdatum | ORP.4 / NIST 800-63B: kein anlassloser Wechsel | Qualitätsregeln, faillock |
| SELinux-MCS je Container | mit Podman umgesetzt (`container_t`, eigene MCS-Kategorien) | zusätzlich User-Namespace, `ReadOnly`, alle Capabilities entzogen, `NoNewPrivileges` |
| Zentraler Log-Server | nur wenn der Server angebunden ist (Repo `logserver`, `LOG_SERVER`) | lokal: FSS-Siegel, auditd immutable, Hashkette, Backup; mit Log-Server: TLS mit gegenseitiger Zertifikatsprüfung, append-only, Siegelkette (siehe *Zentrale Protokollierung*) |
| TLS zur Datenbank | Verbindung nur im internen Container-Netz ohne Host-Port | Netz `data` mit `internal: true` |
| WAF | interne, kleine Anwendung | zod-Validierung, CSP, Rate-Limits, Default-Deny |
| Signaturprüfung der Images | eigene Images lokal gebaut | feste Versionen offizieller Basis-Images |
| User-Namespaces sperren (`user.max_user_namespaces=0`) | rootless Podman braucht sie | SELinux, `cap_drop ALL`, `no-new-privileges`, `vm.unprivileged_userfaultfd=0` |
| Refresh-Token nur einmal verwendbar (Keycloak) | Einstellung des gemeinsamen Realms, betrifft das Service-Portal | kurze Token-Laufzeit, Sitzungs-Leerlauf, Abmeldung bei Rechteänderung |

## Protokollierung und Überwachung

| Quelle | Inhalt | Aufbewahrung |
|---|---|---|
| Werkbank-Protokoll | Anlegen, Ändern, Löschen, Anzeigen von Geheimnissen, Exporte, abgewiesene Zugriffe, Einrichten/Entsperren/Sperren/Zurücksetzen der Vault-Sperre inkl. Fehlversuche | 365 Tage (`RETENTION_AUDIT_DAYS`) |
| OpenBao-Audit-Log | jede Anfrage an OpenBao, Werte als HMAC | Volume `werkbank_bao_audit`, Rotation durch Betrieb |
| Container-Logs | strukturierte JSON-Logs ohne Token | im Journal des Dienstkontos (journald-Rotation), Weiterleitung an den Log-Server |
| auditd, journald | Host-Ereignisse | nach Härtungsvorgabe |

Das Werkbank-Protokoll ist append-only: Trigger verhindern Änderung und Löschung, jeder Eintrag enthält den Hash des vorherigen. Die Anwendungsrolle hat kein DELETE-Recht. Die Löschung nach Frist erfolgt nur über eine `SECURITY DEFINER`-Funktion und wird selbst protokolliert.

**Nachvollziehbarkeit (Hashkette v2, Migration 010):** Der Hash deckt alle Felder ab (ID, Zeit, Request-ID, Person, Aktion, Objekt, Ergebnis, IP, Details); die ID wird unter derselben Sperre vergeben wie der Vorgänger-Hash, Reihenfolge der IDs = Reihenfolge der Kette. Die Aufbewahrung löscht nur einen zusammenhängenden Anfang und verankert vorher den neuen Kettenanfang (`audit_anchor`, append-only). Täglich und auf Knopfdruck rechnet die Werkbank die ganze Kette nach; ist sie intakt, setzt sie einen **Checkpoint** (Kopf-ID + Hash), signiert mit HMAC-SHA256 und einem Schlüssel außerhalb der Datenbank (`secrets/werkbank_audit_key`), und schreibt den Kopf ins Anwendungslog (journald → zentrale Protokollierung = externe Kopie). Damit fällt auch auf, wenn jemand mit Datenbankrechten die Kette komplett neu berechnet oder das Ende abschneidet. Export als JSON Lines + Offline-Prüfer `scripts/verify-audit.mjs` für die Revision. Restrisiko: Wer Datenbank **und** Audit-Schlüssel kontrolliert (Root auf dem Host), kann beides fälschen – Gegenmaßnahme: Kopf-Hashes im zentralen Log, regelmäßige Exporte außerhalb des Servers.

* **Zentrale Protokollierung (OPS.1.1.5.A6, DER.1):** eigener, gehärteter Log-Server (README im Repo `logserver`). Alle Server senden Journal, auditd, Container-Protokolle und das OpenBao-Audit-Log per TLS 1.2/1.3 (GnuTLS, ECDHE + AES-GCM nach TR-02102-2) an Port 6514; beide Seiten prüfen Zertifikate einer eigenen Log-CA (ECDSA P-384), der Log-Server zusätzlich eine Namensliste (Sperren sofort wirksam). Ablage nach Absender-IP, Tagesdateien append-only, abgeschlossene Tage komprimiert, in einer Hash-Kette versiegelt und unveränderlich (`chattr +i`); auditd protokolliert Löschen, Umbenennen, Kürzen und Attributänderungen. Prüfung stündlich (Kette) und wöchentlich (alle Prüfsummen), Ergebnis unter *Sicherheit*. Firewall: nur 6514 aus `LOG_CLIENT_CIDR` und SSH; keine Container, keine Weboberfläche. Restrisiken (root auf dem Log-Server, CA-Schlüssel auf dem Log-Server, Windows-Server noch nicht angebunden) sind im README benannt.

# Maßnahmen je Bereich der Werkbank

Die folgenden Abschnitte ergänzen die übergreifenden Maßnahmen um die Besonderheiten der einzelnen Bereiche. Die Reihenfolge folgt der Navigation der Werkbank.

## Aufgaben

* **Aufgaben** sind ohne Freigabe nur für Admins erreichbar; andere Rollen brauchen die Seiten-Freigabe *Aufgaben* (*Lesen* oder *Bearbeiten*, Default-Deny). Eingaben werden serverseitig mit Längengrenzen geprüft und von Steuerzeichen bereinigt; die Oberfläche gibt Texte nur als Text aus (kein HTML, Links nur für `http(s)`), die CSP bleibt unverändert. Optimistisches Sperren verhindert unbemerktes Überschreiben. Kommentare und Verlauf sind **append-only** (die App-Rolle hat nur `SELECT`/`INSERT`); jede Änderung steht zusätzlich im Protokoll, ohne Beschreibungs- und Kommentartext. Zuständig kann nur werden, wer sich schon angemeldet hat und dessen Rolle Aufgaben bearbeiten darf (Tabelle `werkbank_people`); je Aufgabe höchstens 20 Personen, jede einzeln geprüft. Restrisiko: Admins schreiben Geheimnisse in Aufgaben – Gegenmaßnahme: Hinweis im Benutzerhandbuch, Geheimnisse gehören in den Vault.
* **Kanban-Spalten** ändern nur Admins (`PUT /api/tasks/columns` mit `requireAdmin`, auch bei Seitenfreigabe *Bearbeiten*); Namen 1–40 Zeichen, höchstens 12 Spalten, jeder Status behält mindestens eine Spalte, Änderungen unter Tabellensperre und im Protokoll (`task.columns`). Verschieben in eine andere Bahn setzt Zuständige/Priorität/Server nur mit denselben Prüfungen wie das Bearbeiten (Zuständige nur Personen mit Bearbeitungsrecht) und schreibt Verlauf und Protokoll (`task.move` mit Feldliste).
* **Anwesenheit einblenden:** Die Anzeige der Abwesenheiten über Board, Liste und Zeitstrahl nutzt die Schnittstelle der Seite *Anwesenheit & Vertretung* (`GET /api/team-calendar`) mit deren eigener Seitenfreigabe. Die Freigabe *Aufgaben* allein gibt diese Daten nicht frei; ohne Freigabe erscheint der Knopf nicht, und der Server lehnt die Abfrage ab.
* **Projekte und Zeitstrahl** folgen derselben Seitenfreigabe *Aufgaben* (Lesen/Bearbeiten); Projekte löschen nur Admins (`requireAdmin`), die Aufgaben bleiben erhalten (`ON DELETE SET NULL`). Eingaben mit Längengrenzen, Farbe nur aus fester Liste, Start nicht nach Ende (Datenbank-CHECK und API). Projektänderungen mit optimistischem Sperren; Terminänderungen per Ziehen stehen im Verlauf der Aufgabe und im Protokoll (`task.schedule`, `task.project.create/update/shift/delete`). Verschieben eines Projekts ändert alle offenen Aufgaben in einer Transaktion.
* **Wiederkehrende Aufgaben:** keine neue Freigabe, es gilt *Aufgaben* (Lesen sieht Regeln, Bearbeiten ändert sie; Löschen nur Admins oder wer die Regel angelegt hat). Der stündliche Lauf legt Aufgaben über denselben Weg wie die Oberfläche an (gleiche Prüfungen für Zuständige, Projekt, Server, Monitor), als Urheber steht *Wiederkehrend* im Verlauf. Im Bastion-Cluster sperrt der Lauf jede fällige Regel (`FOR UPDATE SKIP LOCKED`), so entsteht jede Aufgabe genau einmal. Nach Stillstand wird nur die jüngste versäumte Aufgabe angelegt (keine Flut). Anlegen, Ändern, Löschen, Ausführen und Überspringen stehen im Protokoll (`task.recurrence.*`). Unterstützt OPS.1.1.3 (Patch- und Änderungsmanagement) und CON.3 (Datensicherung: Restore-Tests) durch verlässliche Wiedervorlage.

## Uptime, Wartungsfenster und Statusseite

* **Wartungsfenster:** unterdrücken nur Alarme und die Wertung in der Verfügbarkeit; Prüfungen laufen weiter und sind markiert. Höchstdauer 14 Tage; Änderungen protokolliert.
* **Öffentliche Statusseite:** nur Dienste mit ausdrücklich gesetztem öffentlichem Namen; Antwort ohne Ziele, IDs, Meldungen oder Latenzen; 30 s Cache und Ratenbegrenzung gegen Last; `noindex`. Texte (Einleitung, Hinweis, Kontakt) pflegen nur Admins, sie werden als reiner Text dargestellt (kein HTML/Markdown), Länge begrenzt, Änderungen protokolliert. Die Vorschau ist ein Admin-Endpunkt und verändert nichts.

## Server & IPs

* **Server-Steckbrief:** reine Lesesicht unter der Freigabe *Server & IPs* (`/api/hosts/:id/profile`). Jeder Abschnitt wird serverseitig nur geliefert, wenn die Rolle die zugehörige Seite auch sonst sehen darf (Uptime, Aufgaben, Doku); SSH-/RDP-Sitzungen und Zertifikate nur für Admins. Keine neuen Daten, keine Schreibzugriffe.

## Remote Access: Web-SSH und Web-RDP

### Web-SSH

* **Private SSH-Schlüssel nur schreibend:** Nach dem Speichern gibt keine Schnittstelle den privaten Schlüssel oder die Passphrase heraus (auch nicht an Admins); `reveal` liefert bei SSH-Einträgen nur öffentlichen Schlüssel und Fingerabdruck. Einziger Leser ist das SSH-Gateway über ein internes Token, und nur für Sitzungen der Person, die den Schlüssel hochgeladen hat (Prüfung bei Ticket-Ausgabe und beim Einlösen durch das Gateway). Ein übernommenes Admin-Konto kann Schlüssel so nicht abziehen, nur innerhalb der aufgezeichneten Web-SSH-Sitzung nutzen.
* **Web-SSH-Terminal:** Das Gateway ist ein eigener Container (Node, `ssh2`, nicht-root, schreibgeschütztes Dateisystem, keine Capabilities) **ohne** Zugang zu Datenbank und OpenBao. Ablauf: Das Backend prüft Rolle, Vault-Entsperrung (TOTP, gebunden an Konto und Keycloak-Sitzung), Zielnetz und Sitzungslimit und gibt ein Einmal-Ticket (30 s, nur als Hash gespeichert) aus. Der Browser übergibt es über WebSocket an das Gateway; das Gateway löst es mit dem Gateway-Token beim Backend ein (atomar, einmalig, an Client-IP und Origin gebunden) und erhält erst dann den privaten Schlüssel – er wird nur im Speicher gehalten und nie an den Browser gegeben. Host-Schlüssel werden je Server gepinnt; eine Abweichung bricht ab, wird protokolliert und an alle Admins gemeldet. Die Bildschirmausgabe wird als asciicast in Blöcken gzip-komprimiert und über OpenBao Transit verschlüsselt (Kontext `ssh:<Sitzung>:<Block>`); fällt die Aufzeichnung aus, endet die Sitzung (*fail closed*). Abspielen nur für Admins mit entsperrtem Vault (`ssh.recording.view`). Die strenge CSP bleibt unverändert: die Stile des Terminals werden als Constructable Stylesheet gesetzt, `'unsafe-inline'` ist nicht nötig.
* **SSH auf mehreren Servern:** keine neue Zugriffsart. Jeder Server bekommt eine normale Web-SSH-Sitzung mit allen Prüfungen (Rolle Admin, Vault entsperrt, nur eigene Schlüssel, Zielnetz, Host-Schlüssel gepinnt, Aufzeichnung). Zusätzlich wird der Lauf vorab als Ganzes protokolliert (`ssh.batch.run`: Befehl, Serverliste, riskant ja/nein). Höchstens 10 Server je Lauf und 15 offene Sitzungen je Person. Befehle, die Dienste unterbrechen, Daten löschen oder Pakete, Benutzer oder Firewall ändern, verlangt das Backend mit ausdrücklicher Bestätigung (HTTP 409 ohne). **Restrisiko:** Ein Fehler wirkt auf mehrere Server gleichzeitig; die Erkennung riskanter Befehle ist eine Bedienhilfe, kein Sicherheitsfilter. Gegenmaßnahmen: Bestätigung mit Serverliste, Vier-Augen-Prinzip für Änderungen über Wartungsfenster und Aufgaben (organisatorisch), Aufzeichnung je Server.

### Web-RDP

* **Aufbau:** Browser → Proxy (`/rdp/ws`) → `rdpgw` → `guacd` → Windows-Server. `rdpgw` ist ein eigener Node-Container (nicht-root, schreibgeschützt, keine Capabilities) **ohne** Zugang zu Datenbank und OpenBao. `guacd` ist das unveränderte offizielle Image von Apache Guacamole 1.6.0 (feste Version), läuft als Nutzer 1000 mit schreibgeschütztem Dateisystem, ohne Capabilities, mit Ressourcenlimit, und ist nur im internen Netz `rdpint` für das Gateway erreichbar; ausgehend nur im Netz `rdp`. Die Browser-Bibliothek (guacamole-common-js 1.6.0) stammt aus dem signierten Apache-Quellarchiv (SHA-256 im Dateikopf) und ist im Repository abgelegt, nicht aus npm.
* **Ablauf:** Wie Web-SSH: Rolle Admin, Vault mit TOTP entsperrt, Zielnetz, höchstens 3 Sitzungen je Person, Einmal-Ticket (30 s, nur Hash gespeichert, an Keycloak-Sitzung und Client-IP gebunden). Erst beim Einlösen über das Gateway-Token erhält `rdpgw` Benutzer, Domäne und Kennwort aus dem Vault und reicht sie nur an `guacd` weiter; der Browser sieht das Kennwort nie. Zugangsdaten sind Kennwort-Einträge im Vault. Ein Eintrag, der einmal für RDP genutzt (oder vorab als *Nur für Remotedesktop* markiert) wurde, ist danach weder in der Oberfläche noch über die API anzeigbar (`rdp_only`, HTTP 403, Versuch protokolliert); ein Datenbank-Trigger verhindert das Zurücksetzen. Damit gilt für RDP-Kennwörter dieselbe Regel wie für private SSH-Schlüssel. RDP-Zugänge sind wie SSH-Schlüssel an eine Person gebunden (`owner_sub`): nur sie sieht den Eintrag (Liste, Suche, Server-Dialog; Zugriffe Dritter per ID → 404) und nur sie kann ihn nutzen (Prüfung bei Ticket-Ausgabe und beim Einlösen durch das Gateway). Zum eigenen Zugang machen kann man nur selbst angelegte Einträge, damit sich gemeinsame Kennwörter nicht für andere ausblenden lassen. Kontolöschung entfernt die RDP-Zugänge der Person.
* **Server-Authentisierung:** Vor jeder Sitzung ruft das Backend das TLS-Zertifikat des RDP-Servers ab (X.224-Aushandlung, dann TLS-Handshake ohne Anmeldung). Unbekannt → Bestätigung durch die Person (Anzeige SHA-256 und SHA-1 zum Vergleich mit Windows), geändert → Warnung, Protokolleintrag `rdp.cert.mismatch`, Verbindung erst nach ausdrücklicher Bestätigung, die alle Admins gemeldet bekommen. Gültige Kette zu einer vertrauten CA mit passendem Namen → automatische Übernahme (`mode=ca`). `guacd` erhält den gepinnten Fingerabdruck (`cert-fingerprints`, `ignore-cert=false`, `cert-tofu=false`) und bricht bei Abweichung ab. Server ohne TLS (nur „Standard RDP Security“/RC4) werden abgewiesen; mit `RDP_SECURITY=nla` (Standard) auch Server ohne NLA.
* **Kanäle:** Laufwerke, Drucker, Audio, Mikrofon, Dateiübertragung, SFTP und Parameteränderungen sind abgeschaltet. Das Gateway lässt vom Browser nur Eingaben durch (Tastatur, Maus, Touch, Größe, Zwischenablage, Synchronisation); `file`, `pipe`, `put`, `argv` u. a. werden verworfen. Die Zwischenablage ist mit `RDP_CLIPBOARD` einschränkbar.
* **Aufzeichnung:** Das Gateway schreibt den Bildstrom von `guacd` (Guacamole-Format, wie guacd-eigene Aufzeichnungen, ohne Tastatureingaben) in Blöcken ans Backend. Je Sitzung ein eigener AES-256-Schlüssel, der selbst über OpenBao Transit verschlüsselt gespeichert wird (Umschlagverfahren, siehe Kryptokonzept); Blöcke AES-256-GCM mit Sitzung und Blocknummer als AAD. Fällt das Speichern aus oder wird `RDP_MAX_RECORDING_MB` überschritten, endet die Sitzung (*fail closed*). Abspielen nur für Admins mit entsperrtem Vault (`rdp.recording.view`).
* **CSP:** Die Seite braucht zusätzlich `img-src blob:` (Bilder des Remote-Desktops werden als Blob-URL gezeichnet); `script-src` und `style-src` bleiben bei `'self'`.

## Vault und Zertifikate

* **Vault-Hygiene:** findet Kennwörter, die seit `VAULT_PASSWORD_MAX_DAYS` (Standard 180) Tagen nicht geändert wurden oder mehrfach vorkommen (ORP.4.A8 Regelung des Passwortgebrauchs, ORP.4.A22). Vergleich über HMAC-SHA256 mit eigenem, zufälligem Schlüssel, der nur verschlüsselt (wie ein Vault-Eintrag) in der Datenbank liegt; HMAC und Kennwort verlassen das Backend nie, die Antwort enthält nur Namen. Bestand wird beim ersten Prüfen bei entsperrtem Vault nachberechnet. Verglichen wird nur, was die prüfende Person sehen darf: RDP-Zugänge anderer Personen sind ausgenommen, damit sich über „mehrfach“ nicht auf ein fremdes, nicht anzeigbares Kennwort schließen lässt. **Restrisiko:** Wer Datenbank **und** Transit-Zugriff hat, kann gleiche Kennwörter erkennen – das kann er dann ohnehin entschlüsseln.
* **Zertifikats-Ablauf:** Admins und Rollen mit der Seiten-Freigabe *Zertifikats-Ablauf* (nur *Lesen*, `/api/certs`). Geliefert werden nur öffentliche Zertifikatsdaten (Betreff, Aussteller, Ablauf) aus Vault-Metadaten, TLS-Prüfungen und gepinnten RDP-Zertifikaten – deshalb ohne Vault-Entsperrung. Die Glocke warnt 30, 14 und 7 Tage vorher und nach Ablauf (OPS.1.1.3 Patch- und Änderungsmanagement, CON.1 Kryptokonzept: Zertifikatswechsel rechtzeitig).
* **Vault je Dienststelle:** Sind Admins in der Datenbank verschiedenen Dienststellen zugeordnet, bleiben die Vault-Einträge getrennt (Bedingung `vaultVisible` in jeder Abfrage, Test `singleSite.db.test.ts`; Regeln im Rollen- und Berechtigungskonzept). Die Trennung ist eine Zugriffsregel der Anwendung, keine eigene Verschlüsselung je Dienststelle. Die übrige Trennung nach Dienststellen ist zurückgestellt (`SITES_ENABLED`, Vorgabe aus).

## Bastion: Oberflächen am vCenter-Bastion

* **Aufgabenteilung (ORP.4.A4, OPS.1.2.5):** Der vCenter-Bastion ist ein eigener Server und einziger Weg zu vCenter und weiteren Oberflächen des Management-Netzes. Die Werkbank vergibt nur die Rechte (Keycloak-Gruppe je Oberfläche) und verlinkt; der Datenverkehr zum vCenter läuft nicht über sie. Ob jemand hineindarf, prüft allein der Bastion. Der Menüpunkt *Infrastruktur* mit seinen Kacheln ist eine Bedienhilfe, keine Zugriffskontrolle.
* **Vergabe:** nur Admins, nie am eigenen Konto, nur für Konten mit Werkbank-Zugang, je Person oder je Rolle und je Oberfläche, zweiter Faktor wird erzwungen. Vergabe und Entzug stehen im Protokoll (`user.bastion_grant`, `user.bastion_revoke`); *Kein Zugang* entzieht alles unter `/Bastion`, auch Rechte an Oberflächen, die der Bastion nicht mehr meldet. Antwortet Keycloak dabei nicht, schlägt der Vorgang sichtbar fehl.
* **Freigabe je Rolle (Migration 065):** UHD, Abteilungsleiter und Externe können Oberflächen über die Rolle bekommen (`bastion_role_grants`). Die Werkbank setzt das in echte Gruppenmitgliedschaften um und merkt sich, welche daher stammen (`bastion_role_members`); beim Entzug entfernt sie nur diese und beendet die Sitzungen. Der Abgleich läuft bei jeder Änderung und alle fünf Minuten. Antwortet Keycloak nicht, wird nichts vergeben oder entzogen, die Oberfläche warnt und der nächste Lauf holt es nach. Die Rolle Admin ist nicht wählbar, und wer selbst Mitglied einer Rolle ist, kann dieser nichts freigeben: Das Vier-Augen-Prinzip bleibt.
* **Liste der Oberflächen:** Schema geprüft (nur `https`, begrenzte Namen und Längen), über geprüftes TLS geladen.
* **Restrisiko:** Ein übernommenes Admin-Konto der Werkbank kann anderen Konten den vCenter-Zugang geben. Gegenmaßnahmen: zweiter Faktor, Protokoll, Zugriffsprüfung je Quartal (eigenes System *Bastion*), eigene Anmeldung am vCenter.

## Sicherheit: Patch-Stand, Härtung, Anmeldungen, Honeypot, Zugriffsprüfung

* **Patch-Agenten:** Push-Modell, die Werkbank erhält keine Zugangsdaten zu Servern. Token `wbp_…` (256 Bit) je Server, nur der SHA-256-Hash liegt in der Datenbank; eigener Proxy-Pfad mit Ratenbegrenzung; optional Netzfreigabe `AGENT_ALLOW_CIDR` (Standard alle Netze, Betreiberentscheidung) und Abgleich mit der Inventar-IP (`PATCH_STRICT_IP=1`, Standard aus). Restrisiko: Wer ein Token erbeutet, kann von überall falsche Patch-Stände für diesen einen Server melden – Gegenmaßnahme: Token widerrufen/erneuern, Meldungen enthalten die Absender-IP. Der Agent hält das Token aus der Prozessliste heraus (Header aus Datei), läuft unter Linux als gehärteter systemd-Dienst, unter Windows als SYSTEM-Aufgabe mit geschützter Token-Datei. Paketnamen und Versionen werden auf eine Zeichen-Positivliste geprüft.
* **Härtung aller Server:** Der Patch-Agent (ab 1.1) schickt den Bericht von `security-report.sh` mit; die Werkbank speichert je Server den letzten Bericht und warnt bei Abweichungen (SYS.1.1.A6, OPS.1.1.3). Weg und Schutz wie beim Patch-Stand: Push vom Server, Token je Server (SHA-256 gespeichert), `AGENT_ALLOW_CIDR`, eigene nginx-Location mit 1 MB Grenze und Rate-Limit, strenge Schemaprüfung (nur bekannte Felder, Längen begrenzt). Der Bericht ist eine **Selbstauskunft** des Servers: ein übernommener Server kann einen falschen Bericht senden. Deshalb ersetzt er keine stichprobenartige Prüfung vor Ort.
* **Anmeldungen:** fehlgeschlagene SSH- und sudo-Anmeldungen sowie erfolgreiche SSH-Anmeldungen aus dem Journal (DER.1 Detektion, OPS.1.1.5, NIST SI-4, AC-7). Glocke bei Häufungen (`LOGIN_FAIL_BURST` in `LOGIN_FAIL_WINDOW_MIN`), bei jedem fehlgeschlagenen sudo und bei SSH-Anmeldungen außerhalb der Arbeitszeit. Benutzernamen aus dem Journal sind Angreifereingaben: Agent und Backend lassen nur `A-Za-z0-9._@$-` zu, alles andere wird ersetzt; die Oberfläche gibt sie nur als Text aus. Doppelte Meldungen werden über einen Fingerabdruck je Ereignis verworfen. Die Werkbank-Rolle hat auf `login_events` kein UPDATE (nur anhängen und nach Frist löschen). **Restrisiko:** Mehrere Fehlversuche in derselben Sekunde mit gleichem Konto und gleicher Quelle zählen als einer; ein Angreifer mit root auf dem Server kann das Journal fälschen. Für forensische Zwecke bleibt das Journal bzw. die zentrale Protokollierung führend.
* **Honeypot / Honeytokens (DER.1, OPS.1.1.5; NIST SI-4(24), SC-26):** Honeypot-Datei mit erfundenem Zugang unter `/root` auf jedem Server (auditd, Meldung über den Patch-Agent), Honeypot-Konten (Anmeldeversuch an einem Server) und Honeypot-Einträge im Vault (Anzeigen, Herunterladen, Bereitstellen oder Nutzen für SSH/RDP). Jeder Treffer erzeugt sofort einen Alarm in der Glocke aller Admins und einen Protokolleintrag `honeytoken.hit`; die Treffer sind nur für Admins sichtbar (*Sicherheit → Honeypot*) und werden nach der eingestellten Frist gelöscht (Standard 365 Tage, mindestens 30). Admins bewerten jeden Treffer (Test, harmlos, Vorfall) mit Notiz; ändern oder löschen lässt er sich nicht. Pausen, Ausnahmen für bekannte Zugriffe und das Abschalten der Glocke je Art stehen im Protokoll. Treffer mit Ausnahme werden ohne Alarm gespeichert, für den Vault gibt es keine Ausnahmen, und eine erfolgreiche Anmeldung mit einem Honeypot-Konto alarmiert trotzdem; nur während einer Pause des Honeypots wird nichts gemeldet. Honeypots enthalten keine echten Zugangsdaten. Fehlalarme entstehen nur durch eigenes Handeln (z. B. Admin öffnet die Datei, Backup liest sie) – jede Meldung ist zu klären.
* **Zugriffsprüfung:** quartalsweise Rezertifizierung aller Konten mit Rechten in Werkbank, Portal und Keycloak (ORP.4.A2, NIST AC-2(3)); nur Admins, jede Entscheidung im Protokoll (`access_review.*`), abgeschlossene Prüfungen unveränderlich. Liest nur, ändert nichts in Keycloak.

## Lager: Türtransponder

* **Türtransponder:** Teil der Seite *Lager* (gleiche Freigabe `lager`, *Lesen* = nur ansehen). Die Werkbank dokumentiert Ausgabe, Rückgabe und Verlust, sie steuert **nicht** das Schließsystem (keine Schnittstelle, kein Angriffspfad zur Zutrittskontrolle). Verlauf append-only (`SELECT`/`INSERT`), Statuswechsel nur über festgelegte Aktionen. Ein verlorener Transponder bleibt in der Glocke, bis die Sperre im Schließsystem bestätigt ist (Maßnahme zu INF.1/INF.2 Zutrittsregelung); überfällige Rückgaben werden wöchentlich gemeldet. Löschen nur durch Admins und nur für Transponder, die nicht ausgegeben oder verloren sind. CSV-Export mit Schutz gegen Formel-Injection.

## Werkzeuge

### Dokumentation

* **Dokumentation:** Der Editor (TipTap/ProseMirror) speichert **kein HTML**, sondern ein JSON-Dokument; das Backend prüft es gegen eine Positivliste (Knoten, Formatierungen, Attribute), Farben nur aus einer festen Palette, Links nur `http(s)`, `mailto` und relativ, Bilder nur eingebettet als PNG/JPEG/WebP/GIF (keine externen Quellen, kein SVG), Tiefe und Umfang begrenzt. Bilder entstehen nur über die Zeichenfläche im Browser; Dateien und Bilder lassen sich weder auswählen noch hineinziehen oder aus der Zwischenablage einfügen, eingefügtes HTML verliert seine Bilder. Darstellung ausschließlich über das Schema des Editors; Ausrichtung und Farben über CSS-Klassen, damit die strenge CSP (`style-src 'self'`) unverändert bleibt. Ältere Markdown-Seiten werden mit dem eigenen Renderer (Text immer maskiert) übernommen. Der Word-Export maskiert alle Inhalte. Neue Dateien nimmt das Backend nicht mehr an (Upload-Endpunkte entfernt); früher abgelegte Dateien werden nur als Anhang ausgeliefert. Versionen sind append-only (`SELECT`/`INSERT`, Löschen nur mit dem Dokument durch Admins); jede inhaltliche Änderung erzeugt eine neue Version und hebt eine Freigabe auf. Abrufe als *vertraulich* eingestufter Dokumente werden protokolliert. **Risikoakzeptanz:** Dokumente werden nicht wie der Vault verschlüsselt (Volltextsuche); Schutz über Zugriffskontrolle, verschlüsselte Backups und den Hinweis, keine Geheimnisse abzulegen.
* **Prüfdatum und Verantwortliche der Dokumentation:** jede Seite kann eine verantwortliche Person und ein Prüfintervall haben (ISMS.1.A11 Aufrechterhaltung, ORP.1.A1 Verantwortlichkeiten). Bestätigte Überprüfungen sind unveränderlich (Datenbankrechte nur `SELECT`, `INSERT`) und protokolliert (`doc.review`). Die Glocke erinnert die Verantwortlichen; Seiten in Ordnern, die eine Rolle nicht sehen darf, erscheinen auch auf ihrer Startseite nicht.

### Whiteboard

* **Whiteboard:** Zugriff nur mit Freigabe für das Werkzeug (Admins immer). Jedes Element wird serverseitig streng geprüft (zod, `strict`): nur bekannte Typen, Koordinaten begrenzt, Farben nur `#hex`, Texte ohne Steuerzeichen bis 2000 Zeichen, höchstens 4000 Punkte je Strich und 64 KB je Element, höchstens 5000 Elemente je Tafel und 200 Änderungen je Anfrage, Ratenbegrenzung. Darstellung als SVG mit Text-Knoten (kein HTML), CSP unverändert. Zusammenarbeit über Long-Polling (25 s) ohne WebSocket – keine Änderung an Proxy und Firewall. Anwesenheit (Name, Mauszeiger) nur im Speicher, 30 s. Gelöschte Elemente werden nach einem Tag endgültig entfernt (täglicher Löschlauf). Anlegen, Umbenennen und Löschen von Tafeln stehen im Protokoll, einzelne Striche bewusst nicht (Datensparsamkeit). Restrisiko: Geheimnisse auf einer Tafel – Gegenmaßnahme: Hinweis in der Oberfläche und im Benutzerhandbuch.
* **Dunkelmodus und Tablet:** reine Darstellung im Browser (Farben werden nur angezeigt umgerechnet, gespeichert bleibt das Original); Zwei-Finger-Gesten ohne neue Schnittstellen.

### Besprechungen und Anwesenheit & Vertretung

* **Freigabe:** zwei eigene Seiten (`besprechungen`, `anwesenheit`) in der Rollenverwaltung, Standard *Aus* (Default-Deny, Migration 049). Prüfung im Auth-Hook wie bei allen Seiten; *Lesen* erlaubt nur `GET`.
* **Kanban-Übernahme:** legt Aufgaben über denselben Weg wie die Seite *Aufgaben* an (gleiche Prüfungen für Zuständige, Projekt und Termine) und verlangt zusätzlich *Aufgaben: Bearbeiten* – die Freigabe *Besprechungen* öffnet keinen Umweg ins Kanban. Zuständig wird nur, wer Aufgaben bearbeiten darf; sonst bleibt die Aufgabe ohne Zuständige.
* **Integrität:** abgeschlossene Besprechungen sind unveränderlich, bis Admins oder die anlegende Person sie wieder öffnen (`meeting.finalize`, `meeting.reopen` im Protokoll); optimistisches Sperren gegen gleichzeitiges Überschreiben. Konto-Kennungen, die es nicht gibt, werden zu reinen Namen.
* **Eingaben:** alle Felder mit Längengrenzen und Steuerzeichen-Bereinigung, Darstellung nur als Text (kein HTML), Druckansicht ohne Skripte. Das Protokoll speichert Titel, Datum und Anzahlen, keine Notiztexte.
* **Anwesenheit:** keine Gesundheitsdaten (*persönlich abwesend* ohne Grund; Hinweis am Eingabefeld der eigenen Kategorie, deren Bezeichnung nicht ins Protokoll geht), Erreichbarkeit nur bei Rufbereitschaft, Löschung 400 Tage nach Ende (täglicher Lauf). Überschneidende Abwesenheiten derselben Person werden abgewiesen. Wiederkehrende Einträge (Migration 068) speichern nur die Regel; Termine werden in der Datenbank berechnet, der abgefragte Zeitraum ist auf 400 Tage begrenzt. Es gelten dieselbe Seitenfreigabe wie bei einmaligen Einträgen. Protokoll: `team_calendar.series_create`, `series_update`, `series_end`, `series_delete`, `series_skip` und `series_restore`, ohne Bemerkung und Bezeichnung.

### Onboarding

* **Onboarding:** Verwaltung nur durch Admins; die neue Person liest nur ihr eigenes laufendes Onboarding (Abgleich über den Anmeldenamen aus dem Token) und hakt nur Schritte mit Zuständigkeit *Neue Person* ab. Links in Schritten nur auf interne Pfade (kein Phishing-Link in einer Anleitung). Unterstützt ORP.2 (Personal: Einarbeitung, Verpflichtung) und ORP.4 (Zugänge geregelt vergeben).

### Offboarding

* **Ziel (ORP.2.A1, ORP.4.A4):** Beim Austritt werden Betriebsmittel zurückgegeben, Zuständigkeiten übergeben und Zugänge entzogen. Die Werkbank zeigt dafür live, was an der Person noch hängt (Geräte, Transponder, Aufgaben, Doku-Verantwortung, eigene Vault-Einträge, Vertretungen nach dem letzten Tag, Konto-Status in Keycloak), und führt durch eine Checkliste bis zur Kontosperre und zum Ändern von Kennwörtern, die die Person kannte.
* **Rechte:** Seiten-Freigabe *Offboarding* (Standard *Aus*). Vault-Einträge sehen andere Rollen nur als Anzahl; Doku-Titel nur aus Ordnern, die die Rolle sehen darf. **Übertragen** an die Nachfolge prüft serverseitig zusätzlich *Aufgaben* bzw. *Dokumentation: Bearbeiten*; Aufgaben übernimmt nur ein Konto, das Aufgaben bearbeiten darf. **Konto sperren** nutzt die Admin-Schnittstelle der Nutzerverwaltung (letzter Admin geschützt, Sitzungen werden beendet).
* **Nachweis:** Abschluss mit offenen Punkten nur mit Begründung; der offene Stand wird als Zahlen festgehalten. Alle Aktionen im Protokoll (`offboarding.*`, `user.disable`). Glocke 3 Tage vor dem letzten Tag und danach wöchentlich, solange Schritte offen sind.
* **Restrisiko:** Was nicht in der Werkbank steht (Postfach, Dateifreigaben, Gruppen außerhalb Keycloak), deckt nur die Checkliste ab; die Vorlage enthält dafür eigene Schritte.

### Globale Suche und Firewall-Antrag

* **Globale Suche:** nutzt dieselben Seiten- und Werkzeugfreigaben wie die einzelnen Bereiche; Vault-Treffer nur für Admins und nur mit Namen. **Firewall-Antrag:** läuft vollständig im Browser, keine Server-Schnittstelle; die mitgelieferte Excel-Vorlage wird nur gelesen und als neue Datei heruntergeladen (keine Makros, keine externen Verknüpfungen werden aufgelöst). Fremde Excel-Dateien lassen sich nicht laden. Der frühere Datei-Konverter ist entfallen.

## Links

* **Abteilungs-Links:** lesen alle Rollen, ändern nur Admins (`teamlink.*` im Protokoll). Nur `http(s)`-Adressen, keine Zugangsdaten in der Adresse, Darstellung als Text. Restrisiko: ein manipulierter Link lenkt Kolleginnen und Kollegen auf eine Phishing-Seite – Gegenmaßnahme: Änderung nur durch Admins mit 2FA, Protokoll, Adresse an der Kachel sichtbar.

## Einstellungen: Nutzer, Rollen und Freigaben, Zertifikat

### Seiten- und Werkzeug-Freigaben je Rolle

* **Seiten-Freigaben:** Admins geben unter *Einstellungen → Rollen* den Rollen UHD, Abteilungsleiter und Extern Seiten frei (Aufgaben, Uptime, Server & IPs, Lager, Dokumentation, Zertifikats-Ablauf, Onboarding intern, Besprechungen, Anwesenheit & Vertretung, Offboarding) mit der Stufe *Lesen* oder *Bearbeiten*; der Zertifikats-Ablauf kennt nur *Lesen*. Das Backend prüft jede Anfrage im zentralen Auth-Hook gegen die Tabelle `page_grants` (Default-Deny, Cache 15 s); *Lesen* lässt nur `GET`/`HEAD` zu. Abweisungen stehen als `auth.denied` mit Seite und Grund im Protokoll, Änderungen als `role.pages`.
* **Nicht freigebbar:** Vault, Protokoll, Einstellungen, Sicherheit, SSH und Remote Desktop bleiben fest bei den Admins (Datenbank-Constraint und Prüfung im Code). Auch auf freigegebenen Seiten werden Vault-Bezüge (Einträge am Server, Zertifikate im Uptime-Überblick) nur Admins ausgeliefert; Felder der öffentlichen Statusseite und das Löschen von Aufgaben bleiben Admins vorbehalten.
* **Restrisiko:** zu weite Freigaben – Gegenmaßnahme: Anzeige der Freigaben in der Härtungsübersicht, halbjährliche Rezertifizierung.
* **Werkzeug-Freigaben:** nur Admins ändern sie (Advisory-Lock gegen parallele Änderungen), jede Änderung als `tool.permissions` protokolliert. Feste Felder des CSV-Erstellers sehen andere Rollen nur maskiert.
* **Rolle Extern:** eigene Rolle für Dienstleister (OPS.2.3, ORP.4): Default-Deny, nur einzeln freigegebene Werkzeuge und Seiten (Aus/Lesen/Bearbeiten, Empfehlung: nur Lesen und nur für die Dauer des Auftrags), nie Vault, Protokoll, Einstellungen und Abteilungs-Links (interne Admin-Adressen). Zweiter Faktor wie für alle Rollen Pflicht. Rezertifizierung halbjährlich mit Prüfung des Auftragsendes.
* **Startseite je Rolle:** Vorgaben ändern nur Admins (`/api/home/rollen`, Protokoll `home.role_layout`). Die Vorgabe bestimmt nur Reihenfolge und Breite von Karten; welche Daten geliefert werden, entscheidet weiter das Backend nach Seitenfreigaben. Die Vorschau *Gestalten* zeigt die Karten einer Rolle mit den Daten der Admin-Person, nicht mit denen anderer.

### Nutzerverwaltung

* **Konten löschen:** nur Admins, Bestätigung durch Eingabe des Anmeldenamens, Ratenbegrenzung. Erlaubt nur für Konten mit Werkbank-Zugang oder in der Werkbank angelegte (Nachweis über `user.create` im Protokoll); reine Portal-Konten bleiben Sache des Portals. Eigenes Konto und letzter Admin sind geschützt. Vor dem Löschen werden alle Sitzungen beendet. Protokoll, Aufgabenverlauf und Lagerjournal bleiben (Nachweis, Revisionssicherheit).

### TLS-Zertifikat der Werkbank

* **TLS-Zertifikat hochladen** (*Einstellungen → Zertifikat*, nur Admin, 10 Versuche/Minute): Prüfung von Schlüsselpaar, Hostname, Laufzeit, Schlüsselstärke nach BSI TR-02102 und EKU vor dem Aktivieren; unsichere PKCS#12-Verfahren (RC2-40, ohne MAC) werden abgelehnt. Ablage als PEM im Volume `werkbank_tls` (Verzeichnis 0750, Besitz Backend, Gruppe nginx), der Proxy bindet es nur lesend ein und übernimmt es nur nach erfolgreichem `nginx -t`. Passwort und Schlüssel werden nie protokolliert. Restrisiko: Eine Admin-Person mit kompromittiertem Konto könnte ein eigenes, gültiges Zertifikat der internen CA einspielen – Gegenmaßnahmen: 2FA-Pflicht, Protokolleintrag `admin.tls.install` mit Fingerabdruck, Prüfung im Rahmen der Protokollsichtung.

# Organisatorische Maßnahmen

* Zugang nur über die Werkbank-Gruppen in Keycloak (`/Werkbank-Admins`, `/Werkbank-UHD`, `/Werkbank-Abteilungsleiter`, `/Werkbank-Extern`), Aufnahme auf Antrag mit Freigabe der IT-Leitung, halbjährliche Rezertifizierung (Rollen- und Berechtigungskonzept).
* Fünf benannte Schlüsselverwahrende, Übergabe mit Protokoll, getrennte Verwahrung (Kryptokonzept).
* Notfallumschlag mit den wichtigsten Zugangsdaten außerhalb der Werkbank.
* Verpflichtung der Admins auf Vertraulichkeit, Einweisung anhand des Benutzerhandbuchs.
* Änderungen am Repository nur über Commits mit CI-Prüfung, Produktivsetzung nach Betriebskonzept.

# Notfall- und Incident-Handling

## Meldewege und Klassifikation

| Klasse | Beispiel | Meldung |
|---|---|---|
| Kritisch | Verdacht auf Kompromittierung des Vaults oder Hosts | sofort ISB und IT-Leitung |
| Hoch | auffällige `reveal`-Häufung, unbekannte Anmeldung | ISB am selben Tag |
| Mittel | Ausfall der Werkbank > 4 h | Betrieb |

## Phasen (angelehnt an NIST SP 800-61)

1. **Erkennen:** Protokoll, OpenBao-Audit, auditd, Uptime-Meldungen.
2. **Eindämmen:** OpenBao versiegeln (`bao operator seal` mit Quorum-Token oder Container stoppen), Proxy stoppen.
3. **Beseitigen:** Ursache klären, Host neu aufsetzen, wenn Root-Zugriff nicht ausgeschlossen werden kann.
4. **Wiederherstellen:** aus Backup (Betriebskonzept), Schlüsselteile neu verteilen (`bao operator rekey`).
5. **Nachbereiten:** Bericht, Konzept fortschreiben.

## Playbooks (Kurzform)

| Lage | Sofortmaßnahmen |
|---|---|
| Admin-Konto kompromittiert | Konto in Keycloak sperren, Vault-TOTP des Kontos zurücksetzen, Sitzungen beenden, Protokoll nach `vault.reveal` des Kontos durchsuchen, **alle angezeigten Geheimnisse am Zielsystem ändern** |
| Schlüsselteil verloren | Rekey mit drei vorhandenen Teilen, neue Teile verteilen |
| Host kompromittiert | Server vom Netz, OpenBao gilt als kompromittiert: alle Geheimnisse an den Zielsystemen ändern, Neuaufbau |
| Honeypot-Alarm (Glocke „ALARM …“) | Treffer unter *Sicherheit → Honeypot* öffnen (Server, Konto, Programm, Anmeldungen im Umfeld); war es kein eigenes Handeln: wie *Host kompromittiert* bzw. *Admin-Konto kompromittiert* behandeln, Server isolieren, Journal und Audit-Log sichern, ISB informieren. Erst nach Klärung bewerten, echte Angriffe als *Vorfall* mit Notiz |
| Datenbank-Dump abgeflossen | ohne OpenBao-Zugriff nicht entschlüsselbar; Prüfen, ob auch OpenBao betroffen ist; Metadaten (Netzpläne) als offengelegt behandeln |

## Secret-Rotation

| Secret | Rotation |
|---|---|
| Transit-Schlüssel | automatisch jährlich, alte Versionen bleiben lesbar; Neuverschlüsselung (`rewrap`) bei Bedarf |
| AppRole-`secret_id` | bei Verdacht und bei Personalwechsel im Betrieb |
| OpenBao-Schlüsselteile | Rekey bei Wechsel einer verwahrenden Person |
| Datenbankkennwörter | bei Verdacht, sonst jährlich |
| TLS-Zertifikate | vor Ablauf (Uptime-Monitor „Zertifikat“ auf die eigene Adresse) |
| Lokale Vault-Schlüsseldatei | neue Zeile oben anfügen; nach vollständiger Umstellung auf OpenBao entfällt sie |

# Zuordnung zu NIST CSF 2.0

| Funktion | Umsetzung |
|---|---|
| Govern (GV) | Rollen, Verantwortlichkeiten, dieses Konzept |
| Identify (ID) | Strukturanalyse, Schutzbedarf, Risikoanalyse |
| Protect (PR) | Authentisierung mit 2FA, Verschlüsselung, Härtung, Backups |
| Detect (DE) | Audit-Logs, AIDE, Uptime-Überwachung, Anmeldeereignisse der Server, Honeypot, zentrale Protokollierung |
| Respond (RS) | Incident-Handling, Playbooks |
| Recover (RC) | Backup und Wiederherstellung, Rekey |

# Zuordnung zu NIST SP 800-53 Rev. 5 (Auszug)

| Kontrolle | Umsetzung |
|---|---|
| AC-2, AC-2(3), AC-3, AC-6 | Werkbank-Rollen, Seiten- und Werkzeug-Freigaben (Default-Deny), quartalsweise Zugriffsprüfung, Least Privilege in DB und OpenBao |
| AU-2, AU-9, AU-10, AU-11 | Audit-Log, Hash-Kette, Schutz gegen Löschen, Aufbewahrungsfrist |
| CM-6, CM-7, CM-7(5) | Härtungsskripte, minimale Dienste, Anwendungskontrolle (fapolicyd) |
| CP-9, CP-10 | Backup, Wiederherstellung |
| IA-2(1), IA-5 | 2FA, keine eigenen Kennwörter |
| IA-11 | erneute Authentisierung (TOTP) vor Zugriff auf den Vault, zeitlich begrenzt |
| AC-7 | Sperre nach 5 Fehlversuchen (Vault-TOTP), Meldung gehäufter Fehlanmeldungen an Servern |
| SC-7 | Netzsegmente, Firewall |
| SC-8, SC-13 | TLS, zugelassene Verfahren |
| SC-12 | Schlüsselverwaltung in OpenBao, Shamir |
| SC-28 | Verschlüsselung ruhender Daten |
| SI-2 | Patchmanagement |
| SI-4, SI-4(24), SC-26 | Anmeldeereignisse, Honeypot |
| SI-7 | AIDE, Anwendungskontrolle, Hash-Kette des Protokolls |
| SI-10 | Eingabevalidierung |
| SI-16 | Heap-Härtung mit hardened_malloc |

# Restrisiken und Überprüfung

| Restrisiko | Bewertung |
|---|---|
| Root-Zugriff auf den laufenden Host kann Schlüssel aus dem Speicher von OpenBao lesen (kein HSM). | mittel, getragen; Gegenmaßnahmen Härtung, getrennter Server, Erkennung |
| Berechtigte Admins können jedes Geheimnis anzeigen. | mittel, getragen; jede Anzeige protokolliert |
| Lieferkette (npm, Container-Images). | mittel, getragen; Lockfiles, CI-Prüfung |
| Die Werkbank ist kein zugelassenes Produkt für Verschlusssachen (VS-NfD). | Einstufung: keine VS in der Werkbank ablegen |
| Admins mit Web-SSH haben über die Werkbank denselben Zugriff wie mit eigenem SSH-Client. | mittel, getragen; Aufzeichnung, Sitzungsliste, Beendigung durch andere Admins |
| Web-RDP: Kennwörter privilegierter Windows-Konten liegen im Vault und während des Verbindungsaufbaus im Speicher von Gateway und guacd; eine Schwachstelle in FreeRDP/guacd (verarbeitet Daten des Zielservers) könnte den Container betreffen. | mittel, getragen; guacd ohne Rechte und ohne Zugang zu Datenbank/OpenBao, nur Netz `rdpint`/`rdp`, feste Version, Update mit Releases; Zertifikats-Pinning, NLA |
| Ein selbst signiertes RDP-Zertifikat wechselt regelmäßig; Admins könnten Warnungen ungeprüft bestätigen. | mittel, getragen; Anzeige von SHA-1 zum Abgleich mit Windows, Meldung an alle Admins, Protokoll. Empfehlung: RDP-Zertifikate aus der internen PKI (dann automatisch) |
| Dokumente liegen unverschlüsselt in der Datenbank. | gering, getragen; Zugriffskontrolle, Backups mit age |

Das Konzept wird jährlich, bei wesentlichen Änderungen und nach Sicherheitsvorfällen überprüft.

# Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| 0.1 | Dezember 2026 | Erstfassung zu Werkbank 0.1.0 |
| 0.2 | Dezember 2026 | Bereitstellung, UHD/Lager, Nutzerverwaltung, Statusseite, Härtungsbericht, Kopplung mit dem Service-Portal |
| 0.3 | Dezember 2026 | Aufgabenverwaltung, TLS-Zertifikat per Oberfläche hochladen (Risiken und Maßnahmen) |
| 0.4 | Dezember 2026 | Nutzer anlegen, selbst registrierte Konten ohne Rechte, Protokoll als Hashkette mit signierten Checkpoints |
| 0.5 | Dezember 2026 | Rolle Abteilungsleiter, Werkzeug-Freigaben, Whiteboard; erweiterte Host-Härtung, nicht umgesetzte Maßnahmen mit Begründung (Risikoakzeptanz) |
| 0.6 | Dezember 2026 | Seiten-Freigaben je Rolle; weitere Host-Härtung (Bootparameter, Paketsignaturen, Dateien, Container, TLS, Ports, Backup); Live-Prüfung der Keycloak-Einstellungen |
| 0.7 | Dezember 2026 | Web-SSH-Terminal mit Gateway und Aufzeichnung, Patch-Agenten, Dokumentation, Wartungsfenster, globale Suche, Datei-Konverter (R14–R18) |
| 0.8 | Dezember 2026 | Texteditor für die Dokumentation (JSON-Positivliste), Türtransponder, Abteilungs-Links |
| 0.9 | Dezember 2026 | Konten löschen, Onboarding, Rolle Extern |
| 1.0 | Dezember 2026 | Web-RDP: Gateway und guacd (A13), Zertifikats-Pinning, NLA, gesperrte Kanäle, verschlüsselte Aufzeichnung, Restrisiken |
| 1.1 | Dezember 2026 | Sicherheit über alle Server: Härtungsberichte per Agent, Anmeldeereignisse mit Glocke, quartalsweise Zugriffsprüfung; Restrisiken Selbstauskunft und Journal |
| 1.2 | Dezember 2026 | Keine Datei-Uploads mehr (Dokumentation, Editor-Bilder, Werkzeuge), Datei-Konverter entfernt; R18 neu bewertet. Ausnahme Zertifikate (.p12) |
| 1.3 | Dezember 2026 | Besprechungen (Kanban-Übernahme nur mit *Aufgaben: Bearbeiten*, Abschluss unveränderlich) und Anwesenheit & Vertretung (ohne Gesundheitsdaten) |
| 1.4 | Dezember 2026 | Wiederkehrende Aufgaben (einmalige Anlage im Cluster), Prüfdatum und Verantwortliche der Doku, Startseite je Rolle (nur Admins) |
| 1.5 | Dezember 2026 | Offboarding (Rechte, Nachweis, Restrisiko) |
| 1.6 | Dezember 2026 | Heap-Härtung mit GrapheneOS hardened_malloc (Host-Dienste und Container) |
| 1.7 | Dezember 2026 | Umstellung auf AlmaLinux 10 und rootless Podman (Quadlet, SELinux-Trennung der Container, Journal) |
| 1.8 | Dezember 2026 | Anwendungskontrolle (fapolicyd), Honeypot mit Alarm, Geheimnisse verschlüsselt mit TPM (systemd-creds) |
| 1.9 | Dezember 2026 | vCenter-Bastion: Rechte je Oberfläche, Kommunikationsbeziehungen, Restrisiko |
| 1.10 | Dezember 2026 | Infrastruktur je Rolle (Abgleich mit Keycloak-Gruppen) |
| 1.11 | Dezember 2026 | Anwesenheit: eigene Kategorie (Bezeichnung nicht im Protokoll) |
| 1.12 | Dezember 2026 | Anwesenheit: wiederkehrende Einträge (Migration 068, Protokoll `team_calendar.series_*`) |
| 1.13 | Dezember 2026 | Vault: Sind Admins verschiedenen Standorten zugeordnet, sehen sie nur die Einträge ihres Standorts |
| 1.14 | Dezember 2026 | Honeypot: Bewertung, Pausen, Ausnahmen, Alarm-Einstellungen, einstellbare Aufbewahrung (Migration 069) |
| 1.15 | Dezember 2026 | Überarbeitung: Maßnahmen nach Bereichen der Werkbank statt nach Einführungsdatum geordnet; Risikonummern bereinigt (R20), R13, Rollen, Seiten-Freigaben und Zertifikats-Ablauf an den Stand angepasst; Modellierung und NIST-Zuordnung ergänzt; R17 und Netzübergang des Patch-Agenten berichtigt (Bindung an die hinterlegte IP nur mit `PATCH_STRICT_IP=1`); Menüpunkt *Bastion*; Aufgaben mit mehreren Zuständigen und Anwesenheit über den Aufgaben |
