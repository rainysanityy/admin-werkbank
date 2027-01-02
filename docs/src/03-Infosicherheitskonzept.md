---
title: "Informationssicherheitskonzept"
subtitle: "Admin-Werkbank – Schutzbedarf, Risiken, Maßnahmen (BSI IT-Grundschutz / NIST)"
version: "1.19"
date: "Januar 2027"
classification: "Vertraulich – nur für den internen Gebrauch"
audience: "ISB, IT-Leitung, Betrieb, Revision"
---

# Einleitung

## Zweck

Dieses Informationssicherheitskonzept (ISK) beschreibt die Sicherheitsarchitektur der Admin-Werkbank (*Werkbank*), stellt den Schutzbedarf fest, analysiert Gefährdungen und dokumentiert die technischen und organisatorischen Maßnahmen. Es ist Grundlage für Freigabe, Betrieb und Revision.

Methodisch folgt das Konzept der **Standard-Absicherung nach BSI-Standard 200-2** mit ergänzender Risikoanalyse nach **BSI-Standard 200-3**, weil der Vault einen **sehr hohen** Schutzbedarf hat. Die Maßnahmen sind zusätzlich **NIST SP 800-53 Rev. 5** und dem **NIST CSF 2.0** zugeordnet. Leitbild ist **Zero Trust** (NIST SP 800-207): Jede Anfrage wird einzeln authentisiert und autorisiert.

Ergänzende Dokumente: Kryptokonzept (Schlüsselverwaltung, OpenBao), Rollen- und Berechtigungskonzept, Datenschutzkonzept, Betriebskonzept.

::: note
Die Maßnahmen in diesem Konzept sind aus dem Stand des Codes und der Skripte beschrieben. Was sich nur auf dem Zielsystem zeigt, insbesondere das Verhalten des Bastion-Clusters bei Ausfall eines Knotens, ist vor der Freigabe in der Abnahme zu prüfen (Betriebskonzept, Anhang A).
:::

## Geltungsbereich

| Im Geltungsbereich | Nicht im Geltungsbereich |
|---|---|
| Werkbank-Anwendung (Frontend, Backend), Datenbank, Reverse Proxy | Zentraler Keycloak (eigener Server-Verbund, eigenes Repository) |
| OpenBao (Schlüsselverwaltung des Vaults) | überwachte und ferngewartete Zielsysteme |
| SSH- und RDP-Gateway, Patch-Agenten und Honeypot-Dateien auf den Servern | vCenter-Bastion und zentraler Log-Server (eigene Systeme mit eigener Dokumentation) |
| AlmaLinux-10-Server (Host), rootless Podman mit Quadlet; im Bastion-Cluster zwei Knoten und ein Zeuge | Endgeräte der Nutzenden (Client-Konzept) |
| Backups, Protokollierung, Betriebsprozesse | Netzinfrastruktur außerhalb der Server |

## Verantwortlichkeiten

| Rolle | Verantwortung |
|---|---|
| IT-Leitung | Freigabe, Ressourcen, Bestellung der Schlüsselverwahrenden, Übernahme der Restrisiken |
| Informationssicherheitsbeauftragte/r (ISB) | Prüfung und Fortschreibung dieses Konzepts, Freigabe von Ausnahmen |
| Linux-Administration (Betrieb) | Betrieb, Patchen, Backup, Wiederherstellung |
| Schlüsselverwahrende (5 Personen) | Verwahrung je eines OpenBao-Schlüsselteils, Mitwirkung beim Entsperren |
| Nutzende der Werkbank | sachgerechte Nutzung, Meldung von Sicherheitsvorfällen |
| Datenschutzbeauftragte/r | Prüfung des Datenschutzkonzepts |

# Strukturanalyse

## Systemarchitektur

![Architektur der Werkbank](img/architektur.svg)

Die Werkbank läuft in zwei Betriebsarten:

* **Einzelserver:** alle Container auf einem Host, PostgreSQL und OpenBao (Raft-Speicher) als Container.
* **Bastion-Cluster:** zwei Knoten und ein Zeuge. PostgreSQL läuft mit Patroni auf den Hosts (synchrone Kopie), etcd entscheidet mit drei Stimmen über den Leader, ein Wächter startet die Container nur auf dem Leader, keepalived legt die gemeinsame Adresse auf den aktiven Knoten. OpenBao läuft auf beiden Knoten und speichert in der Cluster-Datenbank.

## Zielobjekte

| Nr. | Zielobjekt | Beschreibung |
|---|---|---|
| A1 | Anwendung Werkbank | Frontend (React, statisch über nginx), Backend (Node 22, Fastify 5) |
| A2 | Vault | verschlüsselte Geheimnisse in PostgreSQL, Schlüssel in OpenBao |
| A3 | Uptime-Überwachung | Prüfungen im Backend über das Netz `probe` |
| A4 | Server- und IP-Dokumentation | Netze, Hosts, Zuständigkeiten |
| A5 | Protokoll | hash-verkettetes Audit-Log in PostgreSQL |
| A6 | Lager | Bestand, Geräte, Journal, Übernahmeprotokolle, Türtransponder |
| A7 | Nutzerverwaltung | Änderungen an Keycloak-Konten über den Client `werkbank-admin-api` |
| A8 | Öffentliche Statusseite | lesender, anonymer Endpunkt `/api/public/status` und Seite `/status` |
| A9 | Härtungsbericht | Root-Timer auf dem Host; der Bericht ist im Backend nur lesend eingebunden |
| A10 | SSH-Gateway (`sshgw`) | eigener Container ohne Zugang zu Datenbank und OpenBao; baut SSH-Verbindungen für das Web-Terminal auf und zeichnet die Ausgabe auf |
| A11 | Patch-Agenten | Skripte auf den Servern (Linux, Windows); melden stündlich per Token Patch-Stand, Härtungsbericht, Anmeldeereignisse und Zugriffe auf die Honeypot-Datei |
| A12 | Dokumentation | Seiten mit Versionen und Freigabe in PostgreSQL; früher abgelegte Dateien nur noch lesbar |
| A13 | RDP-Gateway (`rdpgw`) und `guacd` | `rdpgw`: eigener Container ohne Zugang zu Datenbank und OpenBao; nimmt die WebSocket-Verbindung an, filtert Eingaben, zeichnet das Bild auf. `guacd` (Apache Guacamole 1.6.0, FreeRDP): RDP zu den Windows-Servern, nur vom Gateway erreichbar |
| A14 | Kopplung mit dem Service-Portal | Schnittstelle `/api/integration/` für das Dienstkonto des Portals; Zertifikats-Push der Werkbank an das Portal. Nur wenn eingeschaltet |
| A15 | Teamfunktionen | Aufgaben, Besprechungen, Anwesenheit & Vertretung, Onboarding, Offboarding, Whiteboard, Links |
| D1 | PostgreSQL 17 | Datenbank `werkbank`, Rollen `werkbank_migrator` und `werkbank_app`. Im Cluster auf dem Host unter Patroni |
| D2 | OpenBao 2.7 | Transit-Engine, Audit-Log; Speicher Raft (Einzelserver) bzw. Cluster-Datenbank (Bastion-Cluster) |
| N1 | Reverse Proxy (nginx) | TLS-Terminierung, Sicherheits-Header, Ratenbegrenzung, IP-Filter |
| S1 | AlmaLinux 10 | Host, rootless Podman (Quadlet), SELinux, firewalld |
| S2 | Backup-Ziel | `/srv/backup/werkbank`, mit age verschlüsselt (Einzelserver); im Cluster die VM-Sicherung |
| S3 | Cluster-Dienste | etcd, Patroni, keepalived und Wächter auf den Knoten; Zeuge nur mit etcd |

## Kommunikationsbeziehungen

| Von | Nach | Protokoll | Netz | Schutz |
|---|---|---|---|---|
| Browser | proxy | HTTPS 443 | Admin-Netz | TLS 1.2/1.3, HSTS, `ALLOW_CIDR`, Firewall |
| Browser | zentraler Keycloak | HTTPS | Admin-Netz | OIDC Authorization Code mit PKCE S256 |
| proxy | frontend, backend | HTTP | `app` (intern) | nur containerintern |
| backend | db | PostgreSQL | `data` (intern) | SCRAM-SHA-256, eigene Rollen; im Cluster TLS zum eigenen Host |
| backend | openbao | HTTPS 8200 | `vault` (intern, festes Subnetz) | TLS 1.3, eigene CA, AppRole an das Subnetz gebunden |
| backend | Keycloak (JWKS, Admin-Schnittstelle) | HTTPS | `probe` | Vertrauen über die interne CA |
| backend | Zielsysteme | ICMP, TCP, HTTPS | `probe` | nur ausgehend, keine Zugangsdaten |
| backend | Service-Portal | HTTPS 443 | `probe` | Zertifikats-Push mit Token des Dienstkontos `werkbank-admin-api`; danach Prüfung per TLS-Handshake. Nur wenn eingeschaltet |
| Service-Portal | proxy → backend | HTTPS 443 | Servernetz | `INTEGRATION_ALLOW_CIDR`, Token des Dienstkontos `servicerequest-werkbank`, nur `/api/integration/` |
| backend | vCenter-Bastion | HTTPS 443 | `probe` | nur `GET /apps.json` (Namen und Adressen, keine Zugangsdaten), Zertifikat geprüft. Nur wenn `BASTION_URL` gesetzt ist |
| Browser | vCenter-Bastion | HTTPS 443 | Admin-Netz | eigene Anmeldung mit Kennwort und TOTP, Gruppe je Oberfläche; läuft nicht über die Werkbank |
| Browser | proxy → sshgw | WSS `/ssh/ws` | Admin-Netz, `app` | TLS, `ALLOW_CIDR`, Origin-Prüfung, Einmal-Ticket (30 Sekunden) |
| sshgw | backend | HTTP `/internal/ssh/` | `app` (intern) | Gateway-Token (mindestens 32 Zeichen, zeitkonstanter Vergleich); der Pfad ist am Proxy nicht erreichbar |
| sshgw | Zielserver | SSH 22 | `ssh` | Verfahren nach TR-02102-4, Host-Schlüssel gepinnt, `SSH_ALLOW_CIDR` |
| Browser | proxy → rdpgw | WSS `/rdp/ws` | Admin-Netz, `app` | TLS, `ALLOW_CIDR`, Origin-Prüfung, Einmal-Ticket (30 Sekunden, nicht im Zugriffsprotokoll) |
| rdpgw | backend | HTTP `/internal/rdp/` | `app` (intern) | eigenes Gateway-Token; am Proxy nicht erreichbar |
| rdpgw | guacd | TCP 4822 | `rdpint` (intern) | nur diese beiden Container im Netz; Positivliste der Browser-Anweisungen im Gateway |
| guacd | Windows-Server | RDP 3389 (TLS, CredSSP) | `rdp` | NLA, TLS ≥ 1.2, Zertifikat gegen gepinnten SHA-256-Fingerabdruck, `RDP_ALLOW_CIDR` |
| backend | Windows-Server | RDP 3389 (nur Aushandlung und TLS-Handshake) | `probe` | Abruf des Zertifikats vor jeder Sitzung, keine Anmeldung |
| Server (Agent) | proxy → backend | HTTPS 443 | Servernetze | TLS, `AGENT_ALLOW_CIDR` (Vorgabe: alle Netze), Token je Server; optional Abgleich mit der hinterlegten IP (`PATCH_STRICT_IP=1`) |
| Host | Log-Server | TLS 6514 | Servernetz | gegenseitige Zertifikatsprüfung mit eigener Log-CA. Nur wenn angebunden |
| sshgw | Log-Server | SSH 22 | `ssh` | nur Lesen unter *Sicherheit → Log-Server*: eigener Schlüssel, fester Befehl, gepinnter Host-Schlüssel, Firewall und Schlüssel nur für die IP der Werkbank. Nur wenn verbunden |
| Knoten ↔ Knoten, Zeuge | etcd 2479/2480, PostgreSQL 5432, Patroni 8008, OpenBao 8200/8201, VRRP | Dienstnetz | TLS mit Zertifikaten der Cluster-CA, Firewall nur zwischen den Cluster-Adressen. Nur im Bastion-Cluster |

# Schutzbedarfsfeststellung

| Zielobjekt | Vertraulichkeit | Integrität | Verfügbarkeit | Begründung |
|---|---|---|---|---|
| A2 Vault, D2 OpenBao | **sehr hoch** | **sehr hoch** | normal | Administrative Zugangsdaten und private Schlüssel. Eine Kompromittierung gefährdet die gesamte Infrastruktur (Kumulationseffekt). Bei Ausfall bleibt der Notfallumschlag |
| A10 SSH-Gateway, SSH-Aufzeichnungen | **sehr hoch** | **hoch** | normal | hält während der Sitzung den privaten Schlüssel im Speicher; Aufzeichnungen können vertrauliche Ausgaben enthalten |
| A13 RDP-Gateway, guacd, RDP-Aufzeichnungen | **sehr hoch** | **hoch** | normal | Kennwort privilegierter Windows-Konten während des Verbindungsaufbaus im Speicher; Aufzeichnungen zeigen Bildschirminhalte von Servern, z. B. Domänencontroller |
| A1 Anwendung, N1, S1, S3 | **sehr hoch** (Maximumprinzip) | sehr hoch | normal | tragen A2 |
| A4 Server- und IP-Dokumentation | **hoch** | hoch | normal | Netzpläne erleichtern Angriffe |
| A12 Dokumentation | **hoch** (bei „Vertraulich“) | hoch | normal | Sicherheitskonzepte und Notfallpläne beschreiben Schwachstellen und Abläufe |
| A14 Kopplung | **hoch** | hoch | normal | liefert dem Portal ein TLS-Zertifikat mit privatem Schlüssel |
| A5 Protokoll | normal | **hoch** | normal | Nachweisführung, Revision |
| A11 Patch-Stand, Härtungsberichte, Anmeldungen | normal | **hoch** | normal | falsche Meldungen könnten Lücken verschleiern; offene Sicherheitsupdates sind für Angreifer interessant |
| A6 Lager, A15 Teamfunktionen | normal | normal | normal | personenbezogene Daten mit normalem Schutzbedarf (Datenschutzkonzept) |
| A3 Uptime, A8 Statusseite | normal | normal | normal | ein Ausfall verzögert nur die Störungserkennung |

**Verfügbarkeit:** Ein Ausfall der Werkbank von bis zu 24 Stunden ist tolerierbar, weil die Zugangsdaten für den Notfall zusätzlich im Notfallumschlag liegen (Betriebskonzept). Der Bastion-Cluster verkürzt Ausfälle, ändert die Einstufung aber nicht.

# Modellierung nach IT-Grundschutz

| Baustein | Anwendung auf |
|---|---|
| ISMS.1, ORP.1–ORP.4 | Organisation, Rollen, Identitäts- und Berechtigungsmanagement, Dokumentenablage mit Versionen und Prüfdatum |
| CON.1 Kryptokonzept | Vault, OpenBao, TLS, Backups (eigenes Dokument) |
| CON.2 Datenschutz | Datenschutzkonzept |
| CON.3 Datensicherungskonzept | Betriebskonzept, Kapitel *Datensicherung und Wiederherstellung* |
| CON.8 Software-Entwicklung | Repository, CI, Abhängigkeitsprüfung |
| OPS.1.1.2 Ordnungsgemäße IT-Administration | Nutzung der Werkbank selbst |
| OPS.1.1.3 Patch- und Änderungsmanagement | Betriebskonzept, Patch-Agenten, Wartungsfenster |
| OPS.1.1.5 Protokollierung | Protokoll der Werkbank, OpenBao-Audit, auditd, journald, zentraler Log-Server |
| OPS.1.2.5 Fernwartung | SSH-Härtung des Hosts; Web-SSH (Aufzeichnung, gepinnte Host-Schlüssel); Web-RDP (NLA, gepinnte Zertifikate, Aufzeichnung, keine Laufwerks- oder Dateiübertragung) |
| OPS.2.3 Nutzung von Outsourcing | Rolle *Extern* für Dienstleister |
| APP.3.1 Webanwendungen und Webservices | Frontend, Backend |
| APP.3.2 Webserver | nginx |
| APP.4.3 Relationale Datenbanken | PostgreSQL |
| SYS.1.1 Allgemeiner Server, SYS.1.3 Server unter Linux | AlmaLinux-Host |
| SYS.1.6 Containerisierung | rootless Podman |
| NET.1.1 Netzarchitektur, NET.3.2 Firewall | Netzsegmente, firewalld |
| DER.1 Detektion, DER.2.1 Behandlung von Sicherheitsvorfällen | Anmeldeereignisse, Honeypot, Kapitel *Sicherheitsvorfälle* |

# Gefährdungs- und Risikoanalyse

Bewertung nach BSI 200-3: Eintrittshäufigkeit (selten, mittel, häufig, sehr häufig) × Schadenshöhe (vernachlässigbar, begrenzt, beträchtlich, existenzbedrohend).

| Nr. | Gefährdung | Szenario | Risiko vorher | Maßnahmen | Risiko nachher |
|---|---|---|---|---|---|
| R1 | G 0.18, G 0.23 | Ein gestohlenes Portal-Kennwort oder eine übernommene Sitzung reicht für den Zugriff auf den Vault | hoch | Zugang nur mit Werkbank-Rolle; zweiter Faktor Pflicht (`amr`); eigene TOTP-Sperre des Vaults je Sitzung; Admin-Netz | gering |
| R1a | G 0.23 | Ein Angreifer mit fremder Sitzung richtet das Vault-TOTP eines Kontos ein, das es noch nicht eingerichtet hat | mittel | Einrichtung wird protokolliert; Admins richten das TOTP direkt nach der Freischaltung ein; die halbjährliche Prüfung sieht die Liste der TOTP-Zugänge durch | gering |
| R2 | G 0.19 | Ein Datenbank-Dump gelangt in falsche Hände | sehr hoch | Geheimnisse und Aufzeichnungen nur verschlüsselt, Schlüssel in OpenBao, Backups mit age verschlüsselt | gering |
| R3 | G 0.28 | Eine Lücke im Backend erlaubt das Lesen der Datenbank | hoch | Chiffrat ohne OpenBao wertlos; AppRole nur Ver- und Entschlüsseln; Container-Härtung; Abhängigkeitsprüfung in der CI | mittel |
| R4 | G 0.23 | Ein Angreifer mit Root auf dem Host liest den Speicher von OpenBao | sehr hoch | SELinux, SSH-Härtung, AIDE, auditd, Anwendungskontrolle, Honeypot, kein Auslagern in Swap, getrennter Server | mittel (Restrisiko) |
| R5 | G 0.21 | Ein Insider liest Kennwörter unbemerkt | hoch | jedes Anzeigen protokolliert (Werkbank und OpenBao); Protokoll unveränderlich; Vier-Augen-Prinzip beim Entsperren; Honeypot-Einträge im Vault | mittel |
| R6 | G 0.45 | Schlüsselteile gehen verloren | hoch | 3 von 5, getrennte Verwahrung, jährliche Kontrolle, Notfallumschlag | gering |
| R7 | G 0.25 | Neustart des Servers, der Vault ist versiegelt | mittel | Entsperren über die Vault-Seite oder das Skript; Bereitschaft von drei Verwahrenden; die übrige Werkbank läuft weiter | gering |
| R8 | G 0.22 | Protokolleinträge werden gelöscht oder geändert | hoch | Trigger gegen UPDATE und DELETE; Hashkette über alle Felder; signierte Checkpoints mit Schlüssel außerhalb der Datenbank; tägliche Prüfung mit Hinweis; Löschung nur über die Aufbewahrungsfunktion mit Anker | gering |
| R9 | G 0.29 | Personenbezogene Daten in Vault, Protokoll, Aufzeichnungen | mittel | Datenschutzkonzept, Löschfristen, Zugriff nur für Admins | gering |
| R10 | G 0.39, G 0.46 | Manipuliertes npm-Paket oder Container-Image | hoch | Lockfiles, `npm ci`, Images mit fester Version, Build in der CI, Laufzeit ohne npm | mittel |
| R11 | G 0.20 | SSRF über Uptime-Monitore | mittel | Monitore nur mit Bearbeitungsrecht; eigenes Netz `probe` ohne Zugriff auf `data` und `vault`; keine Weitergabe von Antwortinhalten | gering |
| R12 | G 0.19, G 0.23 | Ein Bereitstellungs-Link wird abgefangen oder weitergeleitet | hoch | Schlüssel nur im #-Teil der Adresse (nie beim Server, nicht im Log); zusätzlich 8-stellige PIN über einen zweiten Kanal (scrypt, 5 Versuche); Ablauf nach höchstens 7 Tagen; Abruflimit; Widerruf; Chiffrat wird nach Abruf oder Ablauf gelöscht; eigene Netzfreigabe `SHARE_ALLOW_CIDR`; Ratenbegrenzung | gering |
| R13 | G 0.23 | Das Konto einer Rolle ohne Admin-Rechte (UHD, Abteilungsleitung, Extern) wird übernommen und greift auf Vault oder Server zu | hoch | Positivliste im Backend (Default-Deny); Seiten nur nach Freigabe; Vault, Remote Access, Sicherheit, Protokoll und Einstellungen nie freigebbar; jede Abweisung protokolliert; zweiter Faktor für alle Rollen | gering |
| R14 | G 0.23, G 0.21 | Eine übernommene Admin-Sitzung öffnet Root-Shells auf Servern über das Web-Terminal | sehr hoch | nur Rolle Admin; Vault-Entsperrung mit eigenem TOTP **und** passender Keycloak-Sitzung bei jedem Verbindungsaufbau; nur eigene Schlüssel; Einmal-Ticket an Person, Sitzung und Client-IP gebunden; Origin-Prüfung; Zielnetze `SSH_ALLOW_CIDR`; höchstens 15 Sitzungen je Person; Leerlauf 15 Minuten, Höchstdauer 8 Stunden; laufende Sitzungen durch andere Admins beendbar; Aufzeichnung | mittel |
| R15 | G 0.23 | Man-in-the-Middle zwischen Gateway und Zielserver | hoch | Host-Schlüssel bzw. RDP-Zertifikat je Server gespeichert (Erstbestätigung durch Vergleich des Fingerabdrucks); eine Abweichung bricht ab und wird allen Admins gemeldet; nur Verfahren nach TR-02102-4 | gering |
| R16 | G 0.19 | Aufzeichnungen enthalten vertrauliche Ausgaben, z. B. `cat` einer Konfigurationsdatei | hoch | Aufzeichnung nur der Ausgabe; verschlüsselt über OpenBao; Abspielen nur für Admins mit entsperrtem Vault und protokolliert; Löschung nach 180 Tagen | mittel |
| R17 | G 0.22, G 0.28 | Gefälschte Meldungen eines Agenten (Token gestohlen) verschleiern offene Lücken | mittel | Token nur als SHA-256 gespeichert, einmal angezeigt, je Server, widerrufbar; strenge Schema-Prüfung; Ablehnungen protokolliert; Hinweis bei *meldet nicht*. Die Netzfreigabe `AGENT_ALLOW_CIDR` und der Abgleich mit der hinterlegten IP sind einstellbar, in der Vorgabe aber offen | gering |
| R18 | G 0.39 | Schadhafte Datei in der Werkbank, z. B. präpariertes Office-Dokument oder Bild | mittel | **keine Datei-Uploads:** Dokumentation ohne Dateiablage und ohne Bilder aus Dateien oder Zwischenablage; Werkzeuge nur mit eingefügtem Text. Einzige Ausnahme: Zertifikate (`.p12`, `.pfx`) im Vault und für das Werkbank-Zertifikat; sie werden nur geparst (Größe begrenzt), verschlüsselt abgelegt und nie ausgeführt | gering |
| R19 | G 0.23, G 0.21 | Ein übernommenes Admin-Konto spielt beim Entsperren mehrere Schlüsselteile ein oder bricht Vorgänge ab | mittel | nur Admins mit zweitem Faktor; ein Teil je Konto und Vorgang (`VAULT_UNSEAL_DISTINCT=1`); Ratenbegrenzung; jeder Teil und jeder Abbruch im Protokoll; Teile werden nie gespeichert oder protokolliert; abschaltbar (`VAULT_WEB_UNSEAL=0`) | gering |
| R19a | G 0.40, G 0.18 | Ein übernommenes Admin-Konto versiegelt OpenBao und stört damit Vault, Remote Access und das Ausrollen von Zertifikaten | gering | nur Admins mit zweitem Faktor und frischem Vault-Code; Protokoll `vault.seal` mit Grund; Hinweis an alle Admins; OpenBao-Recht nur `sys/seal` (Policy `werkbank-seal`), entziehbar; abschaltbar (`VAULT_WEB_SEAL=0`) | gering |
| R20 | G 0.42 | Ein selbst registriertes Portal-Konto erhält Werkbank-Rechte | hoch | Zugang nur über die Werkbank-Gruppen (Default-Deny); Werkbank-Rollen nicht in Standardrollen oder Standardgruppen (Skript und laufende Prüfung); Gegenprobe der effektiven Rollen beim Anlegen | gering |
| R21 | G 0.23, G 0.19 | Das Service-Portal oder sein Dienstkonto wird übernommen: Der Angreifer bucht Geräte aus, liest Fehlzeiten-Tage und holt das für das Portal freigegebene TLS-Zertifikat mit Schlüssel | mittel | Kopplung in der Vorgabe aus; eigene Netzfreigabe (Vorgabe nur `127.0.0.1`); eigenes Dienstkonto mit eigener Rolle, das nur `/api/integration/` erreicht; nur das ausdrücklich zugewiesene Zertifikat; Ausbuchung und Abruf im Protokoll (`stock.integration.out`, `cert.deploy.fetch`) | gering |
| R22 | G 0.19 | Bastion-Cluster: Das Paket für Knoten 2 enthält alle Schlüssel der Werkbank und bleibt liegen oder wird abgefangen | hoch | Übertragung nur per `scp` zwischen den Knoten; danach auf beiden Seiten `shred -u`; der Zeuge erhält ein eigenes Paket ohne Schlüssel der Werkbank; CA-Schlüssel des Clusters nur auf Knoten 1 | gering |
| R23 | G 0.22 | Ein übernommener Server meldet einen geschönten Härtungsbericht oder verschweigt Anmeldungen | mittel | die Berichte sind eine **Selbstauskunft** und ersetzen keine Stichprobe vor Ort; für die Forensik bleiben Journal und zentraler Log-Server führend; Honeypot-Datei als zusätzlicher Sensor | mittel (Restrisiko) |

Die Restrisiken R3, R4, R5, R10, R14, R16 und R23 trägt die IT-Leitung (Kapitel *Restrisiken und Überprüfung*). Die Einträge R20 bis R23 sind mit dieser Fassung ergänzt und von der/dem ISB zu bestätigen.

# Technische Maßnahmen

## Identität, Authentisierung und Zugriff (Zero Trust)

* **Anmeldung** ausschließlich über den zentralen Keycloak (OIDC, Authorization Code mit PKCE S256, öffentlicher Client ohne Secret). Die Werkbank hat keine lokalen Konten und keinen eigenen Kennwortspeicher.
* **Token-Prüfung:** Das Backend prüft **jedes** Token selbst: Signatur (RS256, PS256 oder ES256 über JWKS), Aussteller, Audience `werkbank-api`, Client `werkbank-frontend`, Ablauf und Token-Typ.
* **Rollen:** Zugang nur mit einer der vier Werkbank-Rollen (Admin, User-Help-Desk, Abteilungsleitung, Extern). Abgewiesene Zugriffe werden protokolliert (ORP.4).
* **Zweiter Faktor Pflicht** (`REQUIRE_MFA=1`): Der Claim `amr` muss einen starken Faktor enthalten (`otp`, `hwk`, `swk` oder `mfa`; IA-2(1)).
* **Keycloak-Ausfall:** Antwortet Keycloak nicht, antwortet das Backend mit HTTP 503 („Der Anmeldedienst ist gerade nicht erreichbar“) statt mit einer Abweisung. Die Oberfläche bleibt geöffnet, zeigt den Hinweis „Anmeldung gerade nicht erreichbar“ und versucht es erneut. Ein abgelaufenes Token wird nie akzeptiert.
* **Netzbeschränkung** zusätzlich zur Firewall (`ALLOW_CIDR`). Anonyme und technische Zugänge haben eigene, enge Freigaben: Abholseite (`SHARE_ALLOW_CIDR`), Statusseite (`STATUS_ALLOW_CIDR`), Agenten (`AGENT_ALLOW_CIDR`), Kopplung (`INTEGRATION_ALLOW_CIDR`, Vorgabe nur `127.0.0.1`).
* **Nutzerverwaltung** (ORP.4.A2, A4, A8): eigener vertraulicher Client mit minimalen Rechten aus `realm-management` (Konten lesen und ändern, Gruppen lesen, Realm-Einstellungen lesen). Keine Rollen-, Client- oder Realm-Verwaltung. Niemand ändert das eigene Konto; der letzte Admin ist geschützt; Kennwort, zweiter Faktor und Sperre nur für Konten mit Werkbank-Zugang. Nach jeder Rechte- oder Sicherheitsänderung werden die Sitzungen des Kontos beendet. Temporäre Kennwörter (16 Zeichen, vier Zeichenklassen) werden einmal angezeigt und nie gespeichert oder protokolliert.
* **Konten löschen:** nur Admins, mit Bestätigung durch den Anmeldenamen und Ratenbegrenzung. Erlaubt nur für Konten mit Werkbank-Zugang oder in der Werkbank angelegte (Nachweis über `user.create` im Protokoll). Vorher werden alle Sitzungen beendet. Protokoll, Aufgabenverlauf und Lagerjournal bleiben.

## Rollen und Freigaben

Die Regeln stehen vollständig im Rollen- und Berechtigungskonzept. Sicherheitsrelevant ist:

* **Default-Deny:** Für UHD, Abteilungsleitung und Extern gilt eine Positivliste im zentralen Auth-Hook. Alles Weitere braucht eine Seiten-Freigabe (Tabelle `page_grants`, Stufen *Aus*, *Lesen*, *Bearbeiten*; Zwischenspeicher 15 Sekunden). *Lesen* lässt nur `GET` und `HEAD` zu. Neue Bereiche sind automatisch gesperrt.
* **Nie freigebbar:** Vault, Protokoll, Einstellungen, Sicherheit, SSH und Remote Desktop (Prüfung im Code und Datenbank-Constraint).
* **Vault-Bezüge** an Servern und im Zertifikats-Ablauf werden auch auf freigegebenen Seiten nur Admins ausgeliefert.
* **Werkzeuge** nur mit Freigabe je Rolle (`tool_grants`). Werkzeuge mit Server-Anteil prüft das Backend bei jedem Aufruf. Reine Browser-Werkzeuge werden nur ausgeblendet, weil sie keine Daten der Werkbank verarbeiten.
* **Extern** (OPS.2.3): nur einzeln freigegebene Seiten und Werkzeuge, nie Abteilungs-Links (interne Admin-Adressen). Empfehlung: nur *Lesen* und nur für die Dauer des Auftrags.
* **Vault nach Dienststellen:** Haben Admins gespeicherte Zuordnungen zu Dienststellen, sehen sie nur die Vault-Einträge ihrer Dienststellen (Bedingung in jeder Abfrage, eigener Test). Das ist eine Zugriffsregel der Anwendung, keine eigene Verschlüsselung je Dienststelle.
* **Änderungen** an Freigaben stehen im Protokoll (`role.pages`, `tool.permissions`, `role.infrastructure`); die Härtungsübersicht zeigt die aktuellen Seiten-Freigaben.
* **Restrisiko:** zu weite Freigaben. Gegenmaßnahme: Anzeige in der Härtungsübersicht, halbjährliche Prüfung.

## Anwendungssicherheit (OWASP Top 10)

| Risiko | Maßnahme |
|---|---|
| A01 Zugriffskontrolle | globaler Auth-Hook für alle `/api/`-Routen, Origin-Prüfung bei schreibenden Anfragen |
| A02 Kryptografie | siehe Kryptokonzept |
| A03 Injection | ausschließlich parametrisierte SQL-Abfragen; Eingaben mit zod validiert; CSV-Export mit Schutz gegen Formel-Injection |
| A04 Unsicheres Design | Geheimnisse nie in Listen, nur über protokolliertes Anzeigen; Anzeige im Browser nach 30 Sekunden ausgeblendet; persönliche Links nur `http(s)` ohne Zugangsdaten; Links in Benachrichtigungen nur relative Pfade |
| A05 Fehlkonfiguration | Konfiguration wird beim Start validiert (Fail-Secure); Sicherheits-Header; CSP ohne `unsafe-inline` |
| A06 Veraltete Komponenten | `npm audit` in der CI, feste Image-Versionen, automatische Updates des Betriebssystems |
| A07 Authentisierung | siehe oben |
| A08 Integrität | Lockfiles, Build mit `npm ci`, Container ohne npm zur Laufzeit |
| A09 Protokollierung | Protokoll der Werkbank, strukturierte Logs ohne Token |
| A10 SSRF | Monitorziele nur mit Bearbeitungsrecht, eigenes Netz, keine Weitergabe von Antwortinhalten (auch nicht auf der Statusseite) |

Weitere Maßnahmen: Ratenbegrenzung in nginx und im Backend (strenger für das Anzeigen von Geheimnissen und für manuelle Prüfungen), Größenlimits je Route, Antwort-Header `X-Request-ID` zur Nachverfolgung. Texte gibt die Oberfläche nur als Text aus, nie als HTML.

## Transport- und Speicherverschlüsselung

| Strecke oder Ablage | Verfahren |
|---|---|
| Browser ↔ proxy | TLS 1.2/1.3 nach BSI TR-02102-2, HSTS |
| backend ↔ openbao | TLS 1.3, eigene CA |
| Vault-Inhalte | OpenBao Transit AES-256-GCM, abgeleiteter Schlüssel je Eintrag; Rückfall AES-256-GCM mit lokaler Schlüsseldatei |
| Aufzeichnungen | SSH: OpenBao Transit je Block. RDP: eigener AES-256-Schlüssel je Sitzung, selbst über Transit verschlüsselt |
| OpenBao-Speicher | Barrier-Verschlüsselung, Shamir 3 von 5 |
| Secret-Dateien der Anwendung | mit TPM: systemd-creds (an TPM und Host gebunden), im Betrieb nur im Arbeitsspeicher. Ohne TPM: Ordner 0700 |
| Datenträger | LUKS2, wenn bei der Installation des Betriebssystems eingerichtet. Sonst als *nicht umgesetzt* ausgewiesen (Tabelle unten) |
| Backups | age (X25519, ChaCha20-Poly1305) |
| Bastion-Cluster | TLS zwischen den Knoten mit Zertifikaten der Cluster-CA (etcd, PostgreSQL, OpenBao) |

Einzelheiten und Schlüssellängen stehen im Kryptokonzept.

## Vault und OpenBao

* **Vault-Sperre mit eigenem TOTP** (`VAULT_REQUIRE_TOTP=1`): Liste, Anzeigen, Anlegen, Ändern und Löschen von Einträgen erst nach einem Einmalcode, der unabhängig von Keycloak ist (eigenes Geheimnis je Admin, verschlüsselt wie ein Vault-Eintrag). Die Entsperrung gilt je Konto **und** Keycloak-Sitzung für `VAULT_UNLOCK_MINUTES` (Vorgabe 10). Codes sind nur einmal gültig; nach 5 Fehlversuchen folgt eine Sperre von 15 Minuten; zurücksetzen kann nur eine andere Person. Ein gestohlenes Sitzungstoken allein öffnet den Vault damit nicht (IA-11).
* **Private SSH-Schlüssel nur schreibend:** Nach dem Speichern gibt keine Schnittstelle den privaten Schlüssel oder die Passphrase heraus, auch nicht an Admins. Einziger Leser ist das SSH-Gateway, und nur für Sitzungen der Person, die den Schlüssel hochgeladen hat. Ein übernommenes Admin-Konto kann Schlüssel so nicht abziehen, nur innerhalb einer aufgezeichneten Sitzung nutzen.
* **RDP-Zugänge:** Ein Kennwort-Eintrag, der einmal für RDP genutzt oder als *Mein RDP-Zugang* angelegt wurde, ist danach nicht mehr anzeigbar (Datenbank-Trigger verhindert das Zurücksetzen; Versuche werden protokolliert). Er ist an eine Person gebunden: Nur sie sieht und nutzt ihn.
* **Entsperren über die Oberfläche** (`VAULT_WEB_UNSEAL=1`): nur Rolle Admin, nur mit `REQUIRE_MFA=1`, je Konto ein Schlüsselteil pro Vorgang. Der Teil wird nur an OpenBao weitergereicht und nirgends gespeichert oder protokolliert.
* **Versiegeln über die Oberfläche** (`VAULT_WEB_SEAL=1`): mit zweitem Faktor, frischem Vault-Code und Grund; Protokoll und Hinweis an alle Admins. Im Bastion-Cluster wirkt es nur auf OpenBao des aktiven Knotens (Kapitel *Sicherheitsvorfälle*).
* **Vault-Hygiene** (ORP.4.A8, A22): findet Kennwörter, die seit `VAULT_PASSWORD_MAX_DAYS` (Vorgabe 180) Tagen nicht geändert wurden oder mehrfach vorkommen. Verglichen wird über HMAC-SHA256 mit einem eigenen Schlüssel, der nur verschlüsselt in der Datenbank liegt. HMAC und Kennwort verlassen das Backend nie; die Antwort enthält nur Namen. RDP-Zugänge anderer Personen sind ausgenommen, damit sich über „mehrfach“ nicht auf ein fremdes Kennwort schließen lässt.
* **Bereitstellung:** siehe R12 und Kryptokonzept.
* **Zertifikate ausrollen:** Die Werkbank rollt TLS-Zertifikate aus dem Vault auf sich selbst und auf das Portal aus. Der private Schlüssel geht nie an den Browser und steht nie im Protokoll. Nach dem Ausliefern prüft die Werkbank per TLS-Handshake, ob das Ziel das neue Zertifikat zeigt, und rollt sonst zurück. Jeder Schritt steht im Protokoll (`cert.rollout.*`).
* **Zertifikats-Ablauf:** zeigt nur öffentliche Zertifikatsdaten (Betreff, Aussteller, Ablauf), deshalb ohne Vault-Entsperrung. Die Glocke warnt vor dem Ablauf, zuletzt 7 Tage vorher als Fehler.

## Remote Access

**Gemeinsam für SSH und RDP:**

* Nur Rolle Admin, Vault mit TOTP entsperrt, Ziel im erlaubten Netz, Sitzungslimit je Person (SSH 15, RDP 3).
* Das Backend gibt ein **Einmal-Ticket** aus (256 Bit, 30 Sekunden, nur als Hash gespeichert, an Keycloak-Sitzung und Client-IP gebunden). Der Browser übergibt es per WebSocket an das Gateway. Das Gateway löst es mit seinem Gateway-Token beim Backend ein und erhält erst dann die Zugangsdaten. Der Browser sieht Schlüssel und Kennwörter nie.
* Die Gateways sind eigene Container **ohne** Zugang zu Datenbank und OpenBao (nicht-root, schreibgeschütztes Dateisystem, keine Capabilities).
* **Aufzeichnung** verschlüsselt und in Blöcken. Fällt das Speichern aus, endet die Sitzung (*fail closed*). Abspielen nur für Admins mit entsperrtem Vault und mit Protokolleintrag.
* Leerlauf 15 Minuten, Höchstdauer 8 Stunden; andere Admins können laufende Sitzungen beenden.

**SSH:**

* Host-Schlüssel werden je Server gepinnt. Eine Abweichung bricht ab, wird protokolliert und allen Admins gemeldet.
* Aufgezeichnet wird die Bildschirmausgabe (asciicast), keine verdeckten Eingaben.
* Die strenge CSP bleibt unverändert: Die Stile des Terminals werden als Constructable Stylesheet gesetzt.
* **Mehrere Server:** keine neue Zugriffsart. Jeder Server bekommt eine normale Sitzung mit allen Prüfungen. Der Lauf wird vorab als Ganzes protokolliert (`ssh.batch.run`: Befehl, Serverliste, riskant ja oder nein); höchstens 10 Server je Lauf. Befehle, die Dienste unterbrechen, Daten löschen oder Pakete, Benutzer oder Firewall ändern, verlangen eine ausdrückliche Bestätigung. **Restrisiko:** Ein Fehler wirkt auf mehrere Server gleichzeitig; die Erkennung riskanter Befehle ist eine Bedienhilfe, kein Sicherheitsfilter.

**RDP:**

* `guacd` ist das offizielle Image von Apache Guacamole 1.6.0 mit fester Version, ergänzt um die Heap-Härtung. Es ist nur im internen Netz `rdpint` für das Gateway erreichbar und hat nur im Netz `rdp` Ausgang. Die Browser-Bibliothek stammt aus dem signierten Apache-Quellarchiv und liegt im Repository, nicht in npm.
* **Server-Authentisierung:** Vor jeder Sitzung ruft das Backend das TLS-Zertifikat des RDP-Servers ab. Unbekannt: Bestätigung durch die Person (Anzeige von SHA-256 und SHA-1 zum Vergleich mit Windows). Geändert: Warnung, Protokolleintrag `rdp.cert.mismatch`, Verbindung erst nach ausdrücklicher Bestätigung, die allen Admins gemeldet wird. Gültige Kette zu einer vertrauten CA mit passendem Namen: automatische Übernahme. `guacd` erhält den gepinnten Fingerabdruck und bricht bei Abweichung ab.
* Server ohne TLS werden abgewiesen, mit `RDP_SECURITY=nla` (Vorgabe) auch Server ohne NLA.
* **Kanäle:** Laufwerke, Drucker, Audio, Mikrofon, Dateiübertragung und Parameteränderungen sind abgeschaltet. Das Gateway lässt vom Browser nur Eingaben durch (Tastatur, Maus, Touch, Größe, Zwischenablage, Synchronisation). Die Zwischenablage ist mit `RDP_CLIPBOARD` einschränkbar.
* Aufgezeichnet wird das Bild ohne Tastatureingaben. Wird `RDP_MAX_RECORDING_MB` überschritten, endet die Sitzung.
* Die Seite braucht in der CSP zusätzlich `img-src blob:`; `script-src` und `style-src` bleiben bei `'self'`.

## Agenten und Sicht auf alle Server

* **Push-Modell:** Die Werkbank erhält keine Zugangsdaten zu Servern. Jeder Server meldet mit einem eigenen Token (`wbp_…`, 256 Bit); in der Datenbank liegt nur der SHA-256-Hash.
* **Schutz der Schnittstelle:** eigene Proxy-Pfade mit Größen- und Ratenbegrenzung, strenge Schema-Prüfung (nur bekannte Felder, begrenzte Längen, Zeichen-Positivliste für Paketnamen und Benutzernamen).
* **Netz:** `AGENT_ALLOW_CIDR` steht in der Vorgabe auf alle Netze, der Abgleich mit der hinterlegten IP (`PATCH_STRICT_IP`) auf aus. Das ist eine Betreiberentscheidung: Wer ein Token erbeutet, kann dann von überall falsche Stände für diesen einen Server melden. Empfehlung: `AGENT_ALLOW_CIDR` auf die Servernetze begrenzen.
* **Agent:** hält das Token aus der Prozessliste heraus, läuft unter Linux als gehärteter systemd-Dienst, unter Windows als SYSTEM-Aufgabe mit geschützter Token-Datei. Er liest nur und installiert nichts.
* **Härtung aller Server** (SYS.1.1.A6, OPS.1.1.3): Der Linux-Agent schickt den Bericht von `security-report.sh` mit. Die Werkbank speichert je Server den letzten Bericht und warnt bei Abweichungen.
* **Anmeldungen** (DER.1, OPS.1.1.5, NIST SI-4, AC-7): fehlgeschlagene SSH- und sudo-Anmeldungen sowie erfolgreiche SSH-Anmeldungen aus dem Journal. Die Glocke meldet Häufungen (`LOGIN_FAIL_BURST` in `LOGIN_FAIL_WINDOW_MIN`), jeden fehlgeschlagenen sudo und SSH-Anmeldungen außerhalb der Arbeitszeit. Die Anwendungsrolle kann Ereignisse nur anhängen und nach Frist löschen.
* **Honeypot** (DER.1; NIST SI-4(24), SC-26): Honeypot-Datei mit erfundenem Zugang unter `/root` auf jedem Server (auditd, Meldung über den Agenten), Honeypot-Konten (Anmeldeversuch an einem Server) und Honeypot-Einträge im Vault (Anzeigen, Herunterladen, Bereitstellen oder Nutzen für SSH und RDP). Jeder Treffer erzeugt sofort einen Alarm in der Glocke aller Admins und den Protokolleintrag `honeytoken.hit`. Admins bewerten jeden Treffer mit Notiz; ändern oder löschen lässt er sich nicht. Pausen, Ausnahmen für bekannte Zugriffe und das Abschalten der Glocke je Art stehen im Protokoll. Für den Vault gibt es keine Ausnahmen. Honeypots enthalten keine echten Zugangsdaten.
* **Restrisiko:** siehe R23. Mehrere Fehlversuche in derselben Sekunde mit gleichem Konto und gleicher Quelle zählen als einer.

## Protokollierung und Überwachung

| Quelle | Inhalt | Aufbewahrung |
|---|---|---|
| Protokoll der Werkbank | Anlegen, Ändern, Löschen; Anzeigen von Geheimnissen und von Übernahmeprotokollen mit Unterschrift; Exporte; abgewiesene Zugriffe; Vault-Sperre mit Fehlversuchen; Entsperren und Versiegeln; Rechteänderungen | 365 Tage (`RETENTION_AUDIT_DAYS`) |
| Sitzungen und Aufzeichnungen | SSH- und RDP-Sitzungen mit verschlüsselter Aufzeichnung | 180 Tage, in der Oberfläche änderbar |
| Anmeldeereignisse, Honeypot-Treffer | je Server | 180 Tage bzw. 365 Tage (einstellbar) |
| OpenBao-Audit-Log | jede Anfrage an OpenBao, Werte als HMAC | Volume `werkbank_bao_audit`; tägliche Rotation, 365 Tage (`RETENTION_AUDIT_DAYS`) |
| Container-Logs | strukturierte JSON-Logs ohne Token | Journal des Dienstkontos; Weiterleitung an den Log-Server, wenn angebunden |
| auditd | Host-Ereignisse; Podman nur bei Aufrufen angemeldeter Personen, Starts der Dienste stehen im Journal | lokal höchstens 3 GB, danach ersetzt auditd die älteste Datei; länger auf dem Log-Server |
| journald | Journal des Hosts und der Container | nach Härtungsvorgabe |

**Protokoll als Hashkette:**

* Das Protokoll ist append-only: Trigger verhindern Änderung und Löschung. Die Anwendungsrolle hat kein DELETE-Recht. Die Löschung nach Frist läuft nur über eine `SECURITY DEFINER`-Funktion und wird selbst protokolliert.
* Jeder Eintrag enthält den Hash des vorherigen. Der Hash deckt alle Felder ab (ID, Zeit, Request-ID, Person, Aktion, Objekt, Ergebnis, IP, Details). Die ID wird unter derselben Sperre vergeben wie der Vorgänger-Hash.
* Die Aufbewahrung löscht nur einen zusammenhängenden Anfang und verankert vorher den neuen Kettenanfang (`audit_anchor`, append-only).
* Täglich und auf Knopfdruck rechnet die Werkbank die ganze Kette nach. Ist sie intakt, setzt sie einen **Checkpoint** (Kopf-ID und Hash), signiert mit HMAC-SHA256 und einem Schlüssel außerhalb der Datenbank (`secrets/werkbank_audit_key`), und schreibt den Kopf ins Anwendungslog. Damit fällt auch auf, wenn jemand mit Datenbankrechten die Kette neu berechnet oder das Ende abschneidet.
* Für die Revision: Export als JSON Lines und Offline-Prüfer `scripts/verify-audit.mjs`.
* **Restrisiko:** Wer Datenbank **und** Audit-Schlüssel kontrolliert (Root auf dem Host), kann beides fälschen. Gegenmaßnahme: Kopf-Hashes im zentralen Log, regelmäßige Exporte außerhalb des Servers.

**Zentrale Protokollierung** (OPS.1.1.5.A6, DER.1; optional): eigener, gehärteter Log-Server (Repository `logserver`).

* Die Server senden Journal, auditd, Container-Protokolle und das OpenBao-Audit-Log per TLS 1.2/1.3 an Port 6514. Beide Seiten prüfen Zertifikate einer eigenen Log-CA (ECDSA P-384); der Log-Server prüft zusätzlich eine Namensliste.
* Ablage je Absender in Tagesdateien, append-only. Abgeschlossene Tage werden komprimiert, in einer Hashkette versiegelt und unveränderlich gesetzt. Prüfung stündlich (Kette) und wöchentlich (alle Prüfsummen); das Ergebnis steht unter *Sicherheit*.
* Firewall: nur 6514 aus `LOG_CLIENT_CIDR` und SSH. Keine Container, keine Weboberfläche auf dem Log-Server.
* **Ansicht in der Werkbank** (*Sicherheit → Log-Server*, optional, nur Admins): Die Werkbank fragt per SSH ab.
    * Der Schlüssel (ECDSA P-384) entsteht in der Werkbank und liegt verschlüsselt wie ein Vault-Eintrag. Auf dem Log-Server gehört er zum Konto `werkbank-lesen` und ist an einen festen Befehl und die IP der Werkbank gebunden, ohne Shell, Weiterleitung oder sudo.
    * Der Lesedienst dort kennt drei Anfragen (Zustand, Suche, Umfeld einer Meldung), prüft jede Angabe und behandelt Suchtext nie als Muster oder Befehl. Er läuft ohne root und ohne Netz mit dem einzigen Recht, Dateien zu lesen; Zertifikate und Schlüssel des Log-Servers sind für ihn gesperrt.
    * Ohne Anlass gibt es keine Einsicht, auch nicht in Serverliste und Siegelkette; Werkbank und Lesedienst prüfen das beide. Jedes Öffnen und jede Suche steht mit Person, Anlass und Suchtext im Protokoll der Werkbank und im Protokoll des Log-Servers, das die Werkbank nicht ändern kann.
    * **Restrisiko:** Wer die Werkbank übernimmt, kann die Protokolle lesen, aber weder ändern noch löschen; die Suchen bleiben auf dem Log-Server sichtbar. Sperren: `sudo logserver-ctl werkbank-sperren`.
* Restrisiken (Root auf dem Log-Server, CA-Schlüssel auf dem Log-Server, Windows-Server nicht angebunden) nennt das README des Log-Servers.

## Plattform- und Containerhärtung

**Host** (SYS.1.1, SYS.1.3; Skripte unter `fedora-hardening/`, der Ordnername ist historisch):

* SELinux enforcing; SSH nur mit Schlüssel und Verfahren nach TR-02102-4; firewalld-Zone mit Target DROP; systemweite Crypto-Policy `BSI`, ersatzweise `DEFAULT:NO-SHA1`, ab AlmaLinux 10 `DEFAULT` (dort schon ohne SHA-1-Signaturen).
* sysctl-Härtung (u. a. `kernel.kptr_restrict`, `kernel.yama.ptrace_scope`, `kernel.unprivileged_bpf_disabled`, `kernel.kexec_load_disabled`, `kernel.io_uring_disabled=2`, `vm.mmap_min_addr`, `vm.unprivileged_userfaultfd=0`, ARP-Schutz); Core-Dumps aus; Modul-Sperrliste (u. a. USB-Massenspeicher).
* Kernel-Startparameter: `slab_nomerge`, `init_on_alloc=1`, `init_on_free=1`, `page_alloc.shuffle=1`, `pti=on`, `randomize_kstack_offset=on`, `vsyscall=none`, `debugfs=off`, `audit=1` (wirksam nach Neustart).
* AIDE, auditd mit unveränderlichen Regeln, automatische Sicherheitsupdates, Paketsignaturen erzwungen (`gpgcheck`, `localpkg_gpgcheck`).
* Konten: `su` nur für `wheel`, Kennwort-Historie, faillock, System-Konten ohne Shell, Abmeldung inaktiver Shells (`TMOUT`), cron und at nur für root.

**Heap-Härtung mit hardened_malloc** (NIST SI-16):

* Netz- und Systemdienste laufen mit dem gehärteten Speicher-Allokator von GrapheneOS statt mit dem von glibc. Use-after-free, Double-free und Heap-Überläufe führen damit zum sofortigen Abbruch des Prozesses statt zu ausnutzbarem Code.
* Auf dem Host je Dienst per systemd-Drop-in: `sshd`, `chronyd`, `rsyslog`, `nginx`, im Cluster `keepalived` und Patroni mit PostgreSQL. In den Containern (Backend, Oberfläche, Proxy, Gateways, PostgreSQL, guacd) ist die Bibliothek im Image eingebaut.
* Gebaut wird aus einer festen, im Repository mitgelieferten Quelle (Tag und Commit in `HERKUNFT.md`).
* **Bewusst nicht global:** `dnf`, `systemd`, PAM, `auditd`, `journald` und NetworkManager bleiben beim Allokator von glibc, damit ein Fehler im Allokator weder Anmeldung noch Protokollierung oder Netz lahmlegt. Go-Programme (Podman, etcd, OpenBao) nutzen kein `malloc`.
* Startet ein Dienst damit nicht, nimmt das Skript ihn mit Begründung aus. Die Werkbank zeigt den Stand je Server unter *Sicherheit → Server-Härtung*.

**Anwendungskontrolle mit fapolicyd** (SYS.1.3.A10, OPS.1.1.4; NIST CM-7(5), SI-7):

* Ausführen und Laden nur für Dateien aus signierten Paketen und aus einer Vertrauensliste (`/usr/local`, `/opt`, Anwendungsordner).
* Einführung im Beobachtungsmodus; scharf erst ohne Verstöße über 7 Tage.
* **Restrisiko:** Container (overlay) sind nicht erfasst; dort wirken SELinux, schreibgeschützte Images und `no-new-privileges`. Interpreter aus Paketen dürfen Skripte aus vertrauten Orten ausführen.

**Geheimnisse verschlüsselt ablegen** (CON.1, SYS.1.1; NIST SC-28, SC-12):

* Mit TPM 2.0 liegen die Secret-Dateien der Anwendung mit systemd-creds verschlüsselt auf der Platte und im Betrieb nur im Arbeitsspeicher. Kopierte Platten, Snapshots und VM-Sicherungen enthalten dann keine Klartext-Geheimnisse.
* Notfallkopie mit age; der private Schlüssel liegt offline.
* Ohne vTPM ist die Maßnahme nicht umgesetzt (Kompensation: Ordner 0700, verschlüsselte Sicherungen).

**Container** (SYS.1.6):

* Rootless Podman unter eigenem Dienstkonto ohne Login-Shell; SELinux-Trennung je Container (`container_t` mit eigenen MCS-Kategorien); User-Namespace.
* Alle Container: schreibgeschütztes Dateisystem, `cap_drop: ALL`, `no-new-privileges`, Ressourcenlimits, Healthchecks, Nutzer ohne Root-Rechte.
* Ping ohne `CAP_NET_RAW` über unprivilegierte ICMP-Sockets.
* Die Netze `app`, `data`, `vault` und `rdpint` sind intern. OpenBao ist nur vom Backend aus erreichbar und hat keine Weboberfläche.
* OpenBao wird nicht in Swap ausgelagert (`memswap_limit` gleich Speicherlimit).

**Prüfung und Nachweis:**

* `verify.sh` prüft stündlich über 80 Einzelpunkte und zeigt sie unter *Einstellungen → Härtung*. Der Sicherheitsbericht prüft zusätzlich die laufenden Container, TLS am Proxy, offene Ports gegen die Freigabeliste sowie Ergebnis und Alter des letzten Backups.
* **Live-Prüfungen der Anwendung:** Die Werkbank liest die Sicherheitseinstellungen des Keycloak-Realms (nur lesend) und bewertet Brute-Force-Schutz, HTTPS-Pflicht, Kennwortlänge ≥ 12, Token-Laufzeit ≤ 10 Minuten, Leerlauf ≤ 60 Minuten, Ereignisprotokoll und ob Standardrollen Werkbank-Rechte geben. Dazu das Alter des letzten signierten Protokoll-Checkpoints (≤ 26 Stunden) und die aktuellen Seiten-Freigaben.
* Bewusst **nicht umgesetzte** Maßnahmen erscheinen mit Begründung und Kompensation, statt still zu fehlen. Werden sie nachgerüstet, erkennt die Prüfung das.

### Bewusst nicht umgesetzte Maßnahmen (Risikoakzeptanz)

| Maßnahme | Grund | Kompensation |
|---|---|---|
| GRUB-Passwort | interaktiv zu vergeben, nicht skriptfähig | Konsolenzugriff über Rechenzentrum und Hypervisor-Rechte beschränkt |
| Eigene Partitionen `/var`, `/var/log`, `/var/log/audit`, `/home` | nur bei der Installation | journald-Limits, auditd begrenzt seine Protokolle auf höchstens 3 GB, Plattenplatz-Prüfung |
| Festplattenverschlüsselung (LUKS) | nur bei der Installation; verhindert den unbeaufsichtigten Neustart | Verschlüsselung durch Hypervisor oder Storage; Vault, Aufzeichnungen und Backups sind zusätzlich verschlüsselt |
| Secure Boot | nur in Firmware oder Hypervisor | AIDE, signierte Pakete |
| `kernel.modules_disabled` | blockiert Netz- und Container-Module bis zum Neustart | Modul-Sperrliste, SELinux |
| Kernel-Lockdown | nicht Teil der gesetzten Startparameter | Secure Boot liegt beim Hypervisor; Modul-Sperrliste, SELinux |
| FIPS-Modus | vom BSI nicht gefordert | Crypto-Policy BSI (TR-02102) |
| Virenschutz | keine Dateiablage für Nutzende, keine Datei-Uploads, keine E-Mail | SELinux, `noexec`, AIDE, Anwendungskontrolle; einzig Zertifikate (`.p12`) werden angenommen und nur geparst |
| fail2ban | kein Kennwort-Login per SSH | MaxAuthTries 3, Ratenbegrenzung, Admin-Netz, Brute-Force-Schutz in Keycloak |
| USBGuard | blockiert die Notfall-Konsole | USB-Massenspeicher per Kernelmodul gesperrt |
| IPv6 abschalten | localhost-Dienste brauchen `::1` | firewalld filtert IPv6 gleich; RA und Redirects aus |
| SSH-Zweitfaktor erzwingen | Notfallzugang ohne Token | FIDO2-Schlüssel zugelassen und erkannt, nur Schlüssel-Login |
| Kennwort-Ablaufdatum | ORP.4 und NIST 800-63B: kein anlassloser Wechsel | Qualitätsregeln, faillock |
| Zentraler Log-Server | nur, wenn der Server angebunden ist | lokal: Siegel des Journals, unveränderliche auditd-Regeln, Hashkette, Backup |
| TLS zur Datenbank (Einzelserver) | Verbindung nur im internen Container-Netz ohne Host-Port | Netz `data` ist intern. Im Bastion-Cluster ist TLS umgesetzt |
| WAF | interne, kleine Anwendung | zod-Validierung, CSP, Ratenbegrenzung, Default-Deny |
| Signaturprüfung der Images | eigene Images werden lokal gebaut | feste Versionen offizieller Basis-Images |
| User-Namespaces sperren | rootless Podman braucht sie | SELinux, `cap_drop ALL`, `no-new-privileges` |
| Refresh-Token nur einmal verwendbar (Keycloak) | Einstellung des gemeinsamen Realms, betrifft das Service-Portal | kurze Token-Laufzeit, Sitzungs-Leerlauf, Abmeldung bei Rechteänderung |
| Verschlüsselung der Dokumentation | Volltextsuche | Zugriffskontrolle, verschlüsselte Backups, Hinweis: keine Geheimnisse ablegen |

## Bastion-Cluster

* **Kein Split Brain:** etcd entscheidet mit drei Stimmen (zwei Knoten, ein Zeuge), welcher Knoten Leader ist. Ohne Mehrheit schreibt niemand. Der Wächter startet die Container nur auf dem Leader; keepalived legt die gemeinsame Adresse nur dorthin, wo die Werkbank antwortet.
* **Datenbank:** synchrone Kopie auf dem Partner. Fällt der Partner aus, schreibt der Leader allein weiter.
* **Verschlüsselung zwischen den Knoten:** eigene Cluster-CA (ECDSA P-384); der CA-Schlüssel liegt nur auf Knoten 1. etcd, PostgreSQL und OpenBao sprechen TLS mit Zertifikaten dieser CA. Die Firewall erlaubt die Cluster-Ports nur zwischen den Cluster-Adressen.
* **OpenBao** läuft auf beiden Knoten und muss nach jedem Neustart auf jedem Knoten mit drei Teilen entsperrt werden. Das hochgeladene TLS-Zertifikat der Werkbank wird verschlüsselt in der Datenbank gespiegelt, damit der Partner dasselbe Zertifikat ausliefert.
* **Einmalige Läufe:** Wiederkehrende Aufgaben sperrt der Lauf je Regel, sodass jede Aufgabe genau einmal entsteht.
* **Restrisiken:** Beide Knoten halten alle Schlüssel der Werkbank (R22). Die Anmeldung hängt weiter am zentralen Keycloak. Das Verhalten bei Ausfall eines Knotens ist in der Abnahme zu proben.

## Weitere Funktionen

* **Aufgaben, Projekte, Kanban:** Zugriff über die Seiten-Freigabe *Aufgaben*. Eingaben werden serverseitig mit Längengrenzen geprüft und von Steuerzeichen bereinigt. Optimistisches Sperren verhindert unbemerktes Überschreiben. Kommentare und Verlauf sind append-only. Löschen und Spalten ändern bleiben Admins vorbehalten. Zuständig wird nur, wer Aufgaben bearbeiten darf. Restrisiko: Geheimnisse in Aufgabentexten; Gegenmaßnahme: Hinweis im Benutzerhandbuch.
* **Wiederkehrende Aufgaben:** Der stündliche Lauf legt Aufgaben über denselben Weg an wie die Oberfläche, mit denselben Prüfungen. Nach einem Stillstand entsteht nur die jüngste versäumte Aufgabe. Unterstützt OPS.1.1.3 und CON.3 (Restore-Tests) durch verlässliche Wiedervorlage.
* **Dokumentation:** Der Editor speichert kein HTML, sondern ein JSON-Dokument. Das Backend prüft es gegen eine Positivliste (Knoten, Formatierungen, Attribute); Links nur `http(s)`, `mailto` und relativ; Bilder nur eingebettet aus der Zeichenfläche. Versionen sind append-only; jede inhaltliche Änderung erzeugt eine neue Version und hebt eine Freigabe auf. Abrufe als *vertraulich* eingestufter Dokumente werden protokolliert. Verantwortliche und Prüfintervall je Seite unterstützen ISMS.1.A11 und ORP.1.A1; bestätigte Überprüfungen sind unveränderlich.
* **Whiteboard:** Zugriff nur mit Werkzeug-Freigabe. Jedes Element wird serverseitig streng geprüft (bekannte Typen, begrenzte Koordinaten und Größen, höchstens 5000 Elemente je Tafel). Darstellung als SVG mit Text-Knoten, kein HTML. Restrisiko: Geheimnisse auf einer Tafel; Gegenmaßnahme: Hinweis in der Oberfläche.
* **Lager und Türtransponder:** Journal und Transponder-Verlauf sind append-only. Die Werkbank dokumentiert Ausgabe, Rückgabe und Verlust von Transpondern; sie steuert **nicht** das Schließsystem (kein Angriffspfad zur Zutrittskontrolle). Ein verlorener Transponder bleibt in der Glocke, bis die Sperre im Schließsystem bestätigt ist (INF.1, INF.2).
* **Besprechungen und Anwesenheit:** eigene Seiten-Freigaben, Vorgabe *Aus*. Abgeschlossene Besprechungen sind unveränderlich, bis Admins oder die anlegende Person sie wieder öffnen. Die Übernahme ins Kanban verlangt zusätzlich *Aufgaben: Bearbeiten*. Anwesenheit ohne Gesundheitsdaten; Bezeichnung und Bemerkung stehen nicht im Protokoll.
* **Onboarding und Offboarding** (ORP.2, ORP.4.A4): Die neue Person liest nur ihr eigenes Onboarding und hakt nur ihre eigenen Schritte ab; Links in Schritten führen nur auf interne Pfade. Das Offboarding zeigt live, was an der Person noch hängt, und führt bis zur Kontosperre. Vault-Einträge sehen andere Rollen nur als Anzahl. Ein Abschluss mit offenen Punkten braucht eine Begründung. Restrisiko: Was nicht in der Werkbank steht (Postfach, Dateifreigaben), deckt nur die Checkliste ab.
* **Zugriffsprüfung** (ORP.4.A2, NIST AC-2(3)): quartalsweise für alle Konten mit Rechten in Werkbank, Portal und Keycloak. Nur Admins; jede Entscheidung im Protokoll; abgeschlossene Prüfungen sind unveränderlich. Die Werkbank liest nur und ändert dabei nichts in Keycloak.
* **Abteilungs-Links:** lesen alle Rollen außer Extern, ändern nur Admins. Nur `http(s)`-Adressen ohne Zugangsdaten. Restrisiko: Ein manipulierter Link lenkt auf eine Phishing-Seite; Gegenmaßnahme: Änderung nur durch Admins mit zweitem Faktor, Protokoll, Adresse an der Kachel sichtbar.
* **Öffentliche Statusseite:** nur Dienste mit ausdrücklich gesetztem öffentlichem Namen. Die Antwort enthält keine Ziele, IDs, Meldungen oder Latenzen; 30 Sekunden Cache und Ratenbegrenzung; `noindex`. Texte pflegen nur Admins; sie werden als reiner Text dargestellt.
* **Wartungsfenster:** unterdrücken nur Benachrichtigungen und die Wertung in der Verfügbarkeit; die Prüfungen laufen weiter. Höchstdauer 14 Tage.
* **TLS-Zertifikat hochladen** (nur Admins, 10 Versuche je Minute): Prüfung von Schlüsselpaar, Hostname, Laufzeit, Schlüsselstärke und Verwendungszweck vor dem Aktivieren; unsichere PKCS#12-Verfahren werden abgelehnt. Der Proxy bindet das Zertifikat nur lesend ein und übernimmt es nur nach erfolgreicher Prüfung der Konfiguration. Restrisiko: Ein kompromittiertes Admin-Konto könnte ein eigenes, gültiges Zertifikat der internen CA einspielen; Gegenmaßnahme: zweiter Faktor, Protokolleintrag `admin.tls.install` mit Fingerabdruck.
* **vCenter-Bastion** (ORP.4.A4, OPS.1.2.5): Der vCenter-Bastion ist ein eigener Server und einziger Weg zu vCenter und weiteren Oberflächen des Management-Netzes. Die Werkbank vergibt nur die Rechte (Keycloak-Gruppe je Oberfläche) und verlinkt; ob jemand hineindarf, prüft allein der Bastion. Vergabe nur durch Admins, nie am eigenen Konto und nie für die eigene Rolle. Antwortet Keycloak nicht, wird nichts vergeben oder entzogen, und die Oberfläche warnt. Restrisiko: Ein übernommenes Admin-Konto kann anderen Konten den vCenter-Zugang geben; Gegenmaßnahmen: zweiter Faktor, Protokoll, Zugriffsprüfung, eigene Anmeldung am Bastion.
* **Globale Suche:** nutzt dieselben Freigaben wie die einzelnen Bereiche; Vault-Treffer nur für Admins und nur mit Namen.
* **Firewall-Antrag:** läuft vollständig im Browser, ohne Server-Schnittstelle. Die mitgelieferte Excel-Vorlage wird nur gelesen und als neue Datei heruntergeladen.

# Organisatorische Maßnahmen

* Zugang nur über die vier Werkbank-Gruppen; Aufnahme auf Antrag mit Freigabe der IT-Leitung; quartalsweise Zugriffsprüfung und halbjährliche Prüfung der Rollen (Rollen- und Berechtigungskonzept).
* Fünf benannte Schlüsselverwahrende, Übergabe mit Protokoll, getrennte Verwahrung (Kryptokonzept).
* Notfallumschlag mit den wichtigsten Zugangsdaten außerhalb der Werkbank.
* Verpflichtung der Nutzenden auf Vertraulichkeit, Einweisung anhand des Benutzerhandbuchs, Hinweis auf Protokollierung und Aufzeichnung.
* Beteiligung der Personalvertretung vor der Einführung (Datenschutzkonzept).
* Änderungen am Repository nur über Commits mit CI-Prüfung; Produktivsetzung nach dem Betriebskonzept.

# Sicherheitsvorfälle

## Meldewege und Klassifikation

| Klasse | Beispiel | Meldung |
|---|---|---|
| Kritisch | Verdacht auf Kompromittierung des Vaults oder eines Hosts; Honeypot-Alarm ohne eigene Ursache | sofort ISB und IT-Leitung |
| Hoch | auffällige Häufung angezeigter Geheimnisse, unbekannte Anmeldung, geänderter Host-Schlüssel | ISB am selben Tag |
| Mittel | Ausfall der Werkbank über 4 Stunden | Betrieb |

## Phasen (angelehnt an NIST SP 800-61)

1. **Erkennen:** Glocke (Honeypot, Anmeldungen, Härtung), Protokoll, OpenBao-Audit, auditd, Uptime-Meldungen.
2. **Eindämmen:** OpenBao versiegeln (**Vault → Versiegeln**; im Bastion-Cluster zusätzlich OpenBao auf dem Partnerknoten neu starten), betroffenes Konto sperren, notfalls den Proxy stoppen.
3. **Beseitigen:** Ursache klären. Den Host neu aufsetzen, wenn Root-Zugriff nicht ausgeschlossen werden kann.
4. **Wiederherstellen:** aus der Datensicherung (Betriebskonzept), Schlüsselteile neu verteilen (Rekey).
5. **Nachbereiten:** Bericht, Konzept fortschreiben.

## Playbooks (Kurzform)

| Lage | Sofortmaßnahmen |
|---|---|
| Admin-Konto kompromittiert | Konto sperren (*Einstellungen → Nutzer*), Vault-TOTP des Kontos zurücksetzen, Sitzungen beenden, Protokoll nach angezeigten Geheimnissen (`vault.reveal`) und Sitzungen des Kontos durchsuchen, **alle angezeigten Geheimnisse am Zielsystem ändern**, eigene SSH-Schlüssel des Kontos auf den Servern entfernen |
| Schlüsselteil verloren | Rekey mit drei vorhandenen Teilen, neue Teile verteilen |
| Host kompromittiert | Server vom Netz; OpenBao gilt als kompromittiert: alle Geheimnisse an den Zielsystemen ändern; Neuaufbau |
| Honeypot-Alarm | Treffer unter *Sicherheit → Honeypot* öffnen (Server, Konto, Programm, Anmeldungen im Umfeld). War es kein eigenes Handeln: wie *Host kompromittiert* bzw. *Admin-Konto kompromittiert* behandeln, Server isolieren, Journal und Audit-Log sichern, ISB informieren. Erst nach der Klärung bewerten, echte Angriffe als *Vorfall* mit Notiz |
| Host-Schlüssel oder RDP-Zertifikat unerwartet geändert | nicht bestätigen; mit der zuständigen Person klären; ungeklärt wie *Host kompromittiert* |
| Datenbank-Dump abgeflossen | ohne Zugriff auf OpenBao nicht entschlüsselbar. Prüfen, ob auch OpenBao betroffen ist; Metadaten (Netzpläne, Namen) als offengelegt behandeln; Datenschutz einbeziehen |
| Agent-Token erbeutet | Token im Server-Steckbrief widerrufen und neu ausstellen; Meldungen des Zeitraums als unzuverlässig behandeln |

## Secret-Rotation

| Secret | Rotation |
|---|---|
| Transit-Schlüssel | automatisch jährlich; alte Versionen bleiben lesbar; Neuverschlüsselung bei Bedarf |
| AppRole-`secret_id` | bei Verdacht und bei Personalwechsel im Betrieb |
| OpenBao-Schlüsselteile | Rekey bei Wechsel einer verwahrenden Person |
| Gateway-Token, Secret des Clients `werkbank-admin-api` | jährlich oder bei Verdacht |
| Datenbankkennwörter | bei Verdacht |
| Agent-Token | bei Verdacht oder Serveraustausch |
| TLS-Zertifikate | vor Ablauf (Monitor „Zertifikat“ auf die eigene Adresse, Zertifikats-Ablauf) |
| Lokale Vault-Schlüsseldatei | neue Zeile oben anfügen; nach vollständiger Umstellung auf OpenBao entfällt sie |

Die Abläufe stehen im Betriebskonzept (*Zertifikate und Secrets*) und im Kryptokonzept.

# Zuordnung zu NIST CSF 2.0

| Funktion | Umsetzung |
|---|---|
| Govern (GV) | Rollen, Verantwortlichkeiten, dieses Konzept |
| Identify (ID) | Strukturanalyse, Schutzbedarf, Risikoanalyse |
| Protect (PR) | Authentisierung mit zweitem Faktor, Default-Deny je Rolle, Verschlüsselung, Härtung, Backups |
| Detect (DE) | Protokoll, Anmeldeereignisse, Honeypot, AIDE, Härtungsberichte, Uptime-Überwachung |
| Respond (RS) | Kapitel *Sicherheitsvorfälle*, Versiegeln des Vaults |
| Recover (RC) | Backup und Wiederherstellung, Rekey, Bastion-Cluster |

# Zuordnung zu NIST SP 800-53 Rev. 5 (Auszug)

| Kontrolle | Umsetzung |
|---|---|
| AC-2, AC-3, AC-6 | Werkbank-Rollen mit Default-Deny, Least Privilege in Datenbank und OpenBao, Zugriffsprüfung |
| AC-7 | Sperre nach 5 Fehlversuchen (Vault), Hinweis bei Häufung fehlgeschlagener Anmeldungen |
| AC-17 | Fernwartung nur über Gateways mit Aufzeichnung |
| AU-2, AU-9, AU-10, AU-11 | Protokoll, Hashkette, Schutz gegen Löschen, Aufbewahrungsfrist |
| CM-6, CM-7 | Härtungsskripte, minimale Dienste, Anwendungskontrolle |
| CP-9, CP-10 | Backup, Wiederherstellung |
| IA-2(1), IA-5 | zweiter Faktor, keine eigenen Kennwörter |
| IA-11 | erneute Authentisierung (TOTP) vor dem Zugriff auf den Vault, zeitlich begrenzt |
| SC-7 | Netzsegmente, Firewall |
| SC-8, SC-13 | TLS, zugelassene Verfahren |
| SC-12, SC-28 | Schlüsselverwaltung in OpenBao, Shamir, Verschlüsselung ruhender Daten |
| SC-26, SI-4 | Honeypot, Anmeldeereignisse |
| SI-2 | Patchmanagement, Patch-Stand aller Server |
| SI-7, SI-16 | AIDE, Anwendungskontrolle, Heap-Härtung |
| SI-10 | Eingabevalidierung |

# Restrisiken und Überprüfung

| Restrisiko | Bewertung |
|---|---|
| Root-Zugriff auf den laufenden Host kann Schlüssel aus dem Speicher von OpenBao lesen (kein HSM). | mittel, getragen; Gegenmaßnahmen: Härtung, getrennter Server, Erkennung |
| Berechtigte Admins können jedes Geheimnis ihrer Dienststelle anzeigen. | mittel, getragen; jede Anzeige wird protokolliert |
| Lieferkette (npm, Container-Images). | mittel, getragen; Lockfiles, CI-Prüfung |
| Die Werkbank ist kein zugelassenes Produkt für Verschlusssachen (VS-NfD). | Einstufung: keine Verschlusssachen in der Werkbank ablegen |
| Admins mit Web-SSH haben über die Werkbank denselben Zugriff wie mit einem eigenen SSH-Client. | mittel, getragen; Aufzeichnung, Sitzungsliste, Beendigung durch andere Admins |
| Web-RDP: Kennwörter privilegierter Windows-Konten liegen im Vault und während des Verbindungsaufbaus im Speicher von Gateway und guacd. Eine Schwachstelle in FreeRDP oder guacd könnte den Container betreffen. | mittel, getragen; guacd ohne Rechte und ohne Zugang zu Datenbank und OpenBao, feste Version, gepinnte Zertifikate, NLA |
| Ein selbst signiertes RDP-Zertifikat wechselt regelmäßig; Admins könnten Warnungen ungeprüft bestätigen. | mittel, getragen; Anzeige des Fingerabdrucks zum Abgleich, Meldung an alle Admins, Protokoll. Empfehlung: RDP-Zertifikate aus der internen PKI |
| Berichte der Server sind Selbstauskünfte (R23). | mittel, getragen; Stichproben vor Ort, zentraler Log-Server |
| Agenten dürfen in der Vorgabe aus allen Netzen melden. | gering, getragen; Token je Server. Empfehlung: `AGENT_ALLOW_CIDR` begrenzen |
| Dokumente liegen unverschlüsselt in der Datenbank. | gering, getragen; Zugriffskontrolle, verschlüsselte Backups |
| Bastion-Cluster: Verhalten bei Ausfall eines Knotens ist bisher aus den Einstellungen abgeleitet. | vor der Freigabe in der Abnahme zu proben |

Das Konzept wird jährlich, bei wesentlichen Änderungen und nach Sicherheitsvorfällen überprüft.

# Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| 0.1 | Dezember 2026 | Erstfassung zu Werkbank 0.1.0 |
| 0.2 | Dezember 2026 | Bereitstellung, UHD und Lager, Nutzerverwaltung, Statusseite, Härtungsbericht, Kopplung mit dem Service-Portal |
| 0.3 | Dezember 2026 | Aufgabenverwaltung, TLS-Zertifikat per Oberfläche hochladen |
| 0.4 | Dezember 2026 | Nutzer anlegen, selbst registrierte Konten ohne Rechte, Protokoll als Hashkette mit signierten Checkpoints |
| 0.5 | Dezember 2026 | Rolle Abteilungsleiter, Werkzeug-Freigaben, Whiteboard; erweiterte Host-Härtung, nicht umgesetzte Maßnahmen mit Begründung |
| 0.6 | Dezember 2026 | Seiten-Freigaben je Rolle; weitere Host-Härtung; Live-Prüfung der Keycloak-Einstellungen |
| 0.7 | Dezember 2026 | Web-SSH-Terminal mit Gateway und Aufzeichnung, Patch-Agenten, Dokumentation, Wartungsfenster, globale Suche (R14–R18) |
| 0.8 | Dezember 2026 | Texteditor für die Dokumentation (JSON-Positivliste), Türtransponder, Abteilungs-Links |
| 0.9 | Dezember 2026 | Konten löschen, Onboarding, Rolle Extern |
| 1.0 | Dezember 2026 | Web-RDP: Gateway und guacd (A13), gepinnte Zertifikate, NLA, gesperrte Kanäle, verschlüsselte Aufzeichnung |
| 1.1 | Dezember 2026 | Sicherheit über alle Server: Härtungsberichte per Agent, Anmeldeereignisse, quartalsweise Zugriffsprüfung |
| 1.2 | Dezember 2026 | Keine Datei-Uploads mehr; R18 neu bewertet. Ausnahme Zertifikate (`.p12`) |
| 1.3 | Dezember 2026 | Besprechungen und Anwesenheit & Vertretung |
| 1.4 | Dezember 2026 | Wiederkehrende Aufgaben, Prüfdatum und Verantwortliche der Doku, Startseite je Rolle |
| 1.5 | Dezember 2026 | Offboarding |
| 1.6 | Dezember 2026 | Heap-Härtung mit hardened_malloc |
| 1.7 | Dezember 2026 | Umstellung auf AlmaLinux 10 und rootless Podman |
| 1.8 | Dezember 2026 | Anwendungskontrolle (fapolicyd), Honeypot, Geheimnisse verschlüsselt mit TPM |
| 1.9–1.10 | Dezember 2026 | vCenter-Bastion: Rechte je Oberfläche und je Rolle |
| 1.11–1.12 | Dezember 2026 | Anwesenheit: eigene Kategorie, wiederkehrende Einträge |
| 1.13 | Dezember 2026 | Vault: Trennung nach Dienststellen bei gespeicherten Zuordnungen |
| 1.14 | Dezember 2026 | Honeypot: Bewertung, Pausen, Ausnahmen, einstellbare Aufbewahrung |
| 1.15 | Dezember 2026 | Gesamtdurchsicht gegen den Stand des Codes: Maßnahmen nach Themen neu gegliedert (statt Abschnitten je Ausbaustufe); Strukturanalyse um Bastion-Cluster, Kopplung, Zertifikats-Push und Log-Server ergänzt; Risikotabelle bereinigt (doppelte Nummer R12 aufgelöst, R13 auf alle Rollen ohne Admin-Rechte erweitert, R20–R23 neu); berichtigt: Zugang mit vier Rollen statt nur Admin, 15 statt 5 SSH-Sitzungen je Person, Agenten melden in der Vorgabe aus allen Netzen und ohne IP-Abgleich, kein Kernel-Lockdown in den Startparametern, LUKS nur wenn bei der Installation eingerichtet; Versiegeln im Cluster; Kapitel *Sicherheitsvorfälle* um Playbooks ergänzt |
| 1.16 | Dezember 2026 | Abruf von Übernahmeprotokollen steht im Protokoll; OpenBao-Audit-Log wird täglich rotiert und nach Frist gelöscht |
| 1.17 | Januar 2027 | Lesezugang der Werkbank zum zentralen Log-Server (*Sicherheit → Log-Server*): Kommunikationsbeziehung, Maßnahmen und Restrisiko |
| 1.18 | Januar 2027 | Kommunikationsbeziehungen nennen den zentralen Keycloak |
| 1.19 | Januar 2027 | auditd: Obergrenze von 3 GB mit Rotation, Podman nur bei Aufrufen angemeldeter Personen |
