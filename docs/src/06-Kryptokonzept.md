---
title: "Kryptokonzept"
subtitle: "Admin-Werkbank – Verfahren, Schlüsselverwaltung und OpenBao (BSI CON.1, TR-02102)"
version: "1.6"
date: "Januar 2027"
classification: "Vertraulich – nur für den internen Gebrauch"
audience: "ISB, IT-Leitung, Linux-Administration, Schlüsselverwahrende"
---

# Einleitung

Dieses Kryptokonzept beschreibt nach BSI-Baustein **CON.1 Kryptokonzept**, welche kryptografischen Verfahren die Admin-Werkbank (*Werkbank*) einsetzt, wo Schlüssel entstehen und liegen, wie sie gewechselt werden und wie die Schlüsselteile von OpenBao verwahrt werden. Die Verfahren orientieren sich an **BSI TR-02102** (Teile 1, 2 und 4).

Es gilt für den Einzelserver und für den Bastion-Cluster. Was im Cluster anders ist, steht im Kapitel *Bastion-Cluster*. Betriebliche Abläufe (Zertifikate tauschen, Secrets erneuern, Sicherung) stehen im Betriebskonzept, die Bewertung der Risiken im Informationssicherheitskonzept.

::: warning
Die Werkbank und OpenBao sind keine vom BSI zugelassenen Produkte für Verschlusssachen. In der Werkbank dürfen **keine** als VS eingestuften Informationen abgelegt werden.
:::

# Übersicht der Verfahren

Die Spalte *Bewertung* bezieht sich auf BSI TR-02102. *Empfohlen* heißt: Das Verfahren steht dort in der Liste der empfohlenen Verfahren. *Geeignet* heißt: Es steht nicht in der Liste oder nur mit Einschränkung, ist für diesen Zweck aber Stand der Technik; die Einschränkung steht dabei.

## Vault und Geheimnisse der Anwendung

| Einsatz | Verfahren | Schlüssel | Bewertung |
|---|---|---|---|
| Vault-Inhalte (Normalfall) | OpenBao Transit, AES-256-GCM96, Schlüsselableitung je Eintrag (Kontext = Eintrags-ID) | Transit-Schlüssel `werkbank-tresor` in OpenBao | empfohlen |
| Vault-Inhalte (vor der Einrichtung von OpenBao und Altbestand) | AES-256-GCM, 96-Bit-Zufalls-IV, Eintrags-ID als AAD | lokale Schlüsseldatei, 256 Bit aus `openssl rand` | empfohlen |
| Feste Felder des CSV-Erstellers | wie Vault-Inhalte | wie oben | empfohlen |
| Vault-Sperre je Person (TOTP) | RFC 6238, HMAC-SHA1, 30 s, 6 Ziffern, ±1 Zeitschritt, jeder Code nur einmal | 160-Bit-Geheimnis je Admin, verschlüsselt wie Vault-Inhalte | geeignet (HMAC-SHA1 ist für TOTP weiterhin sicher; SHA-1 wird nicht für Signaturen verwendet) |
| Vault-Hygiene (gleiche Kennwörter erkennen) | HMAC-SHA256 je Kennwort | eigener Zufallsschlüssel (256 Bit), verschlüsselt wie Vault-Inhalte in der Tabelle `vault_hygiene_key`, unveränderlich | empfohlen |
| Kennwort erzeugen (Vault-Formular) | `crypto.getRandomValues` im Browser, 24 Zeichen aus vier Zeichengruppen, ohne Modulo-Verzerrung | – | geeignet |
| Bereitstellung eines Zertifikats (Datei) | AES-256-GCM, 96-Bit-Zufalls-IV, Freigabe-ID als AAD; Entschlüsselung im Browser der empfangenden Person (WebCrypto) | 256-Bit-Zufallsschlüssel je Freigabe, **nur im #-Teil des Links**, wird nicht gespeichert | empfohlen |
| Bereitstellung (PIN) | 8 Ziffern aus dem CSPRNG, gespeichert als scrypt (N = 2^15, r = 8, p = 1, 16-Byte-Salz); höchstens 5 Versuche | – | geeignet (kurze PIN nur zusammen mit Versuchsgrenze und Link-Schlüssel) |
| OpenBao-Speicher | Barrier AES-256-GCM, Keyring | Root Key, durch Shamir-Teilung geschützt (3 von 5) | empfohlen |
| Geheimnisse der Anwendung auf der Platte (`secrets/`) | systemd-creds: AES-256-GCM, Schlüssel aus TPM 2.0 (an das TPM des Servers gebunden) und Host-Schlüssel (`/var/lib/systemd/credential.secret`) kombiniert; der Dateiname ist Teil der Bindung | TPM und Host-Schlüssel; im Betrieb Klartext nur in `/run` (tmpfs) | empfohlen |
| Notfallkopie der Geheimnisse | age: X25519 und ChaCha20-Poly1305, bei jeder Änderung neu | öffentlicher age-Schlüssel (wie Backups), privater Schlüssel offline | geeignet |
| Honeypots (Datei, Konto) | Zufallskennwort aus `openssl rand` (bis 144 Bit), nirgends gültig | – | – |

## Transport

| Einsatz | Verfahren | Schlüssel | Bewertung |
|---|---|---|---|
| Browser ↔ Werkbank | TLS 1.3 und TLS 1.2, nur ECDHE mit AES-256-GCM oder AES-128-GCM, Kurven P-384 und P-256 | Serverzertifikat der internen PKI | empfohlen |
| Backend ↔ OpenBao | TLS 1.3, ECDSA P-256 | eigene CA (`secrets/openbao/`) | empfohlen |
| Werkbank → Service-Portal (Zertifikat ausrollen) | TLS 1.2/1.3, Serverzertifikat gegen den CA-Speicher geprüft; Anmeldung mit kurzlebigem Keycloak-Token | Dienstkonto `werkbank-admin-api` | empfohlen |
| Patch-Agent → Werkbank | TLS wie Browser; Token 256 Bit aus dem CSPRNG (`wbp_…`), in der Werkbank nur als SHA-256 gespeichert, beim Agenten nur für root (Linux) bzw. SYSTEM und Administratoren (Windows) lesbar | Token je Server | empfohlen |
| Server → zentraler Log-Server | TLS 1.3/1.2 (GnuTLS), nur ECDHE mit P-384/P-256/P-521 und AES-256/128-GCM, Signaturen ECDSA bzw. RSA-PSS; beide Seiten prüfen das Zertifikat der Gegenseite gegen eine Namensliste | eigene Log-CA (ECDSA P-384, SHA-384, 10 Jahre, nur auf dem Log-Server), Server-Zertifikat 825 Tage, Client-Zertifikate 730 Tage (der Schlüssel entsteht auf dem Client) | empfohlen (TR-02102-2) |

## Anmeldung und Host

| Einsatz | Verfahren | Schlüssel | Bewertung |
|---|---|---|---|
| Anmeldung an der Werkbank | OIDC, JWT-Signatur RS256, PS256 oder ES256 | Realm-Schlüssel von Keycloak | geeignet (für RS256 im Realm mindestens 3072 Bit einstellen) |
| SSH auf den Host | Schlüssel ECDSA, Ed25519 oder RSA ≥ 3072; Schlüsselaustausch sntrup761x25519, ECDH P-256/384/521, DH group16/18; AES-GCM oder AES-CTR mit HMAC-SHA2 (ETM bevorzugt), Härtung nach TR-02102-4. FIDO2-Schlüssel (`ed25519-sk`, `ecdsa-sk`) sind zugelassen und werden als zweiter Faktor erkannt | Schlüssel der Admins | empfohlen |
| Systemweite Kryptorichtlinie des Hosts | Crypto-Policy `BSI`, wo das Betriebssystem sie mitbringt, sonst `DEFAULT:NO-SHA1`, ab AlmaLinux 10 `DEFAULT` (dort schon ohne SHA-1-Signaturen). RSA und DH mindestens 3072 Bit mit `BSI` oder `CRYPTO_MIN_RSA=3072`, sonst 2048 Bit. Die Härtungsprüfung kontrolliert das stündlich (*Einstellungen → Härtung*) | – | empfohlen |
| Lokale Kennwörter des Hosts | yescrypt (`ENCRYPT_METHOD YESCRYPT`), Mindestlänge 14 | – | geeignet |
| Datenträger | LUKS2 (AES-XTS-512, Argon2id). Lässt sich nur bei der Installation des Betriebssystems einrichten. Ohne LUKS weist die Härtungsprüfung den Punkt als *nicht umgesetzt* aus; dann schützt die Verschlüsselung von Hypervisor oder Storage. Vault-Inhalte, Aufzeichnungen und Backups sind unabhängig davon verschlüsselt | Passphrase bzw. Netzwerkentsperrung | empfohlen |

## Remote Access (Web-SSH und Web-RDP)

| Einsatz | Verfahren | Schlüssel | Bewertung |
|---|---|---|---|
| Web-SSH: Gateway → Server | Schlüsselaustausch curve25519-sha256, ECDH P-256/384/521, DH group16/18; Chiffren AES-GCM und AES-CTR; MAC HMAC-SHA2-256/512 (ETM bevorzugt); Host-Schlüssel Ed25519, ECDSA, RSA-SHA2. Keine Kompression, kein SHA-1, kein CBC | SSH-Schlüssel aus dem Vault, nur für die Dauer des Verbindungsaufbaus im Speicher | empfohlen (TR-02102-4) |
| Web-SSH: Host-Schlüssel | SHA-256-Fingerabdruck, beim ersten Verbinden von der Person bestätigt, danach fest geprüft; nur bekannte Schlüsseltypen werden ausgehandelt | – | geeignet |
| Log-Server lesen: Gateway → Log-Server | wie Web-SSH; Anmeldung mit ECDSA P-384, auf dem Log-Server an einen festen Befehl und die IP der Werkbank gebunden | eigenes Schlüsselpaar, in der Werkbank erzeugt; privater Teil verschlüsselt wie Vault-Inhalte (Kontext `logserver-access`). Wechsel: Verbindung entfernen und neu einrichten | empfohlen (TR-02102-4) |
| Web-SSH und Web-RDP: Sitzungsticket | 256 Bit aus dem CSPRNG, einmalig, 30 s gültig; gespeichert nur als SHA-256 | – | empfohlen |
| Gateway ↔ Backend | Bearer-Token (256 Bit, `secrets/werkbank_sshgw_token` bzw. `secrets/werkbank_rdpgw_token`), Vergleich zeitkonstant über SHA-256 | Gateway-Token | empfohlen |
| Web-RDP: guacd → Windows-Server | TLS ≥ 1.2 (FreeRDP 3, Verfahren nach der Crypto-Policy des Images), Anmeldung über CredSSP/NLA (Kerberos oder NTLMv2 nach Vorgabe des Servers); „Standard RDP Security“ (RC4) wird abgewiesen | Kennwort aus dem Vault, nur für den Verbindungsaufbau im Speicher | geeignet (NTLM ist auf den Windows-Servern zu beschränken) |
| Web-RDP: Server-Zertifikat | SHA-256-Fingerabdruck je Server gepinnt (beim ersten Verbinden bestätigt; SHA-1 nur zur Anzeige für den Abgleich mit Windows) oder gültige Kette zu einer vertrauten CA | – | geeignet |
| SSH-Aufzeichnungen | wie Vault-Inhalte, je Block ein eigener Kontext `ssh:<Sitzung>:<Block>` | Transit-Schlüssel `werkbank-tresor` | empfohlen |
| RDP-Aufzeichnungen | Umschlagverfahren: je Sitzung ein AES-256-Schlüssel aus dem CSPRNG, verschlüsselt wie Vault-Inhalte (Kontext `rdp:<Sitzung>`); Blöcke gzip-komprimiert und mit AES-256-GCM verschlüsselt, 96-Bit-Zufalls-IV, AAD `werkbank-rdp:<Sitzung>:<Block>`. Der Klartextschlüssel liegt nur während der Sitzung im Arbeitsspeicher des Backends | Aufzeichnungsschlüssel je Sitzung | empfohlen (TR-02102-1) |

## Protokoll und Sicherung

| Einsatz | Verfahren | Schlüssel | Bewertung |
|---|---|---|---|
| Hashkette des Protokolls | SHA-256 über eine kanonische Form (Länge und Wert je Feld) | – | empfohlen |
| Checkpoints des Protokolls | HMAC-SHA256 | `secrets/werkbank_audit_key` (256 Bit, außerhalb der Datenbank) | empfohlen |
| Backups der Anwendung, einschließlich des TLS-Zertifikats mit privatem Schlüssel | age: X25519 und ChaCha20-Poly1305 | age-Schlüsselpaar, privater Schlüssel offline | geeignet (nicht in TR-02102 gelistet, Stand der Technik) |
| Siegelkette des Log-Servers | SHA-256 je versiegelter Tagesdatei, verkettet (Vorgänger-Hash, Zeit, Aktion, Pfad, Prüfsumme) | – | empfohlen |

## Bewusst ohne eigene Verschlüsselung

Whiteboard-Tafeln, Dokumentation (auch früher abgelegte Dateien), Aufgaben, Besprechungen und alle übrigen Fachdaten liegen unverschlüsselt in der Datenbank. Geschützt sind sie durch TLS auf dem Transportweg, das interne Container-Netz der Datenbank und die Verschlüsselung der Backups. Geheimnisse gehören deshalb ausschließlich in den Vault; die Oberfläche weist an den betroffenen Stellen darauf hin.

# Vault-Verschlüsselung im Detail

## OpenBao Transit

```
Werkbank-Backend                         OpenBao
  ── POST transit/encrypt/werkbank-tresor ──▶  leitet Schlüssel ab: KDF(Transit-Schlüssel, Kontext)
     plaintext = Base64(JSON Geheimnis)            verschlüsselt AES-256-GCM96
     context   = Base64("werkbank-vault:<ID>")
  ◀── ciphertext "vault:v1:…" ──────────────
  speichert Chiffrat in vault_items.enc_data, enc_key_id = "bao:werkbank-tresor"
```

* Der Transit-Schlüssel ist **nicht exportierbar**, eine Klartext-Sicherung ist abgeschaltet, Löschen ist gesperrt.
* Durch die Ableitung je Eintrag lässt sich ein Chiffrat nicht unbemerkt einem anderen Eintrag unterschieben.
* Jede Ver- und Entschlüsselung steht im Audit-Log von OpenBao. Es wird täglich rotiert und 365 Tage aufbewahrt.
* Ist OpenBao versiegelt, gibt es für neue Einträge keinen Rückfall auf die lokale Schlüsseldatei (fail secure).

Die Trennung des Vaults nach Dienststellen (Rollen- und Berechtigungskonzept) ist eine Zugriffsregel der Anwendung. Sie verwendet keinen eigenen Schlüssel je Dienststelle.

## Lokale Schlüsseldatei

`secrets/werkbank_vault_keys` enthält Zeilen der Form `<id>:<Base64 32 Byte>`. Die erste Zeile ist aktiv, ältere Zeilen bleiben zum Lesen. Die Datei wird nur genutzt, solange OpenBao nicht eingerichtet ist, und für Einträge aus dieser Zeit.

## OpenBao über die Oberfläche einrichten

Statt mit `scripts/openbao-init.sh` kann ein Admin OpenBao auf der Vault-Seite einrichten (Anmeldung mit zweitem Faktor, eigener Vault-Code). Das Backend ruft `sys/init` auf, entsperrt mit den ersten Teilen, richtet Transit, die Policies `werkbank-tresor`, `werkbank-seal` und `werkbank-backup` sowie die AppRoles ein und widerruft das Root-Token, auch wenn ein Schritt scheitert.

* Die Schlüsselteile gehen genau einmal per TLS an den Browser der einrichtenden Person. Sie werden nicht gespeichert und nicht protokolliert und nach dem Schließen der Anzeige verworfen; die Zwischenablage wird geleert.
* Die Zugangsdaten der Werkbank (`role_id`, `secret_id`, Backup-AppRole) liegen im Volume `werkbank_bao_cred` (nur Dienstkonto, 0600). `scripts/backup.sh` übernimmt sie nach `secrets/openbao/`, damit Sicherung und Wiederherstellung unverändert bleiben.
* Restrisiko gegenüber dem Skript: Die Teile liegen kurz im Speicher von Backend und Browser und sind am Bildschirm sichtbar. Deshalb nur am eigenen Arbeitsplatz und ohne Bildschirmfreigabe einrichten.

## Schlüssel für die Checkpoints des Protokolls

`secrets/werkbank_audit_key` (eine Zeile `<id>:<Base64 32 Byte>`, erzeugt von `init-secrets.sh`) signiert die Checkpoints der Hashkette mit HMAC-SHA256. Er liegt bewusst nicht in der Datenbank: Wer nur die Datenbank ändern kann, kann keine passenden Checkpoints erzeugen. Er gehört ins Backup (`werkbank_audit_key.age`) und sollte zusätzlich bei der Revision hinterlegt sein, damit sie Exporte unabhängig prüfen kann. Wechsel: neue Datei anlegen und das Backend neu starten; alte Checkpoints bleiben mit dem alten Schlüssel prüfbar, solange er aufbewahrt wird.

## Schlüssel für die Vault-Hygiene

Um gleiche Kennwörter zu finden, ohne sie zu entschlüsseln und zu vergleichen, speichert die Werkbank je Kennwort-Eintrag einen **HMAC-SHA256** (`vault_items.secret_hmac`). Der HMAC-Schlüssel (256 Bit aus dem CSPRNG) entsteht beim ersten Gebrauch und wird **wie ein Vault-Eintrag** verschlüsselt in der Tabelle `vault_hygiene_key` abgelegt (OpenBao Transit mit Kontext `vault-hygiene-key` bzw. lokale Schlüsseldatei). Die Anwendung darf die Zeile nur lesen und einmal anlegen.

Ohne den Schlüssel verrät ein HMAC nichts über das Kennwort; eine Wörterbuchsuche über die Datenbank allein ist nicht möglich. Leere Kennwörter bekommen keinen HMAC. Bei einer Rotation des Transit-Schlüssels bleibt der HMAC-Schlüssel gültig, weil er nur neu verschlüsselt und nicht neu erzeugt wird.

## Private SSH-Schlüssel

Private SSH-Schlüssel werden beim Speichern geprüft (der öffentliche Teil wird abgeleitet) und danach nur noch für das SSH-Gateway entschlüsselt. Anzeigen und Schnittstellen liefern ausschließlich den öffentlichen Schlüssel und den SHA-256-Fingerabdruck (Format wie `ssh-keygen -lf`). Einen Export gibt es nicht. Schlüsselwechsel: neuen Schlüssel erzeugen, öffentlichen Teil auf den Servern eintragen, neuen Eintrag anlegen, alten löschen.

## TLS-Zertifikat der Werkbank (Upload)

Das per Oberfläche hochgeladene Zertifikat kommt als PKCS#12 (`.p12`/`.pfx`). Angenommen werden Dateien mit PBES2 (AES) und zur Übernahme von Altbestand mit 3DES. Abgelehnt werden RC2, RC4, PBMAC1 und Dateien ohne MAC.

Vor dem Aktivieren prüft die Werkbank:

* Der private Schlüssel passt zum Zertifikat.
* Der Hostname der Werkbank steht im SAN, das Zertifikat ist gültig und für TLS-Server ausgestellt (EKU *serverAuth*).
* Schlüsselstärke: RSA unter 2048 Bit wird abgelehnt, RSA unter 3072 Bit mit einer Warnung angenommen (TR-02102-1 empfiehlt mindestens 3072 Bit); ECDSA mit P-256, P-384 oder P-521.

Gespeichert werden Zertifikat (mit Kette, ohne Wurzel) und privater Schlüssel als PEM im Volume `werkbank_tls` (Verzeichnis 0750, nur Backend und Proxy). Das Passwort der Datei wird nicht gespeichert. Der Proxy kopiert beides in ein tmpfs und liefert es mit den TLS-Einstellungen aus dem Abschnitt *Transport* aus.

## Zertifikate aus dem Vault ausrollen

TLS-Zertifikate mit privatem Schlüssel liegen verschlüsselt im Vault. Zum Ausrollen entschlüsselt das Backend den Eintrag nur im Arbeitsspeicher, prüft ihn wie beim Upload und gibt ihn genau an zwei Stellen weiter:

* an die eigene Ablage `werkbank_tls` (wie oben) oder
* per HTTPS an das Service-Portal, angemeldet mit einem kurzlebigen Keycloak-Token des Dienstkontos `werkbank-admin-api`.

Der private Schlüssel geht nie an einen Browser und steht nie im Protokoll oder in einer Datenbanktabelle außerhalb des Vaults. Die Prüfung nach dem Ausrollen vergleicht nur den SHA-256-Fingerabdruck des ausgelieferten Zertifikats.

# OpenBao: Schlüsselhierarchie und Zugriff

| Ebene | Schutz |
|---|---|
| Schlüsselteile (5) | Papier in versiegelten Umschlägen bei fünf Personen |
| Root Key | entsteht nur im Arbeitsspeicher aus 3 Teilen |
| Barrier-Keyring | mit dem Root Key verschlüsselt im Speicher von OpenBao (Einzelserver: Raft-Volume; Bastion-Cluster: Datenbank `openbao`) |
| Transit-Schlüssel `werkbank-tresor` | im Barrier verschlüsselt; bei Rotation entsteht eine neue Version |
| AppRole `werkbank` | Policy `werkbank-tresor`: nur `update` auf `transit/encrypt/werkbank-tresor` und `transit/decrypt/werkbank-tresor`. Dazu `werkbank-seal`, sobald das Recht zum Versiegeln eingerichtet ist (bei der Einrichtung über die Oberfläche von Anfang an). Token 1 h (höchstens 4 h); `secret_id` und Token sind an `BAO_SUBNET` gebunden |
| AppRole `werkbank-backup` | Policy: nur `read` auf `sys/storage/raft/snapshot`; Token 10 min; nur von `127.0.0.1` (im Container). Im Bastion-Cluster ohne Funktion |
| Root-Token | nach der Einrichtung widerrufen; ein neues gibt es nur mit 3 Teilen (`bao operator generate-root`) |

# Schlüsselverwahrung (Shamir 3 von 5)

## Rollen

| Rolle | Anzahl | Anforderung |
|---|---|---|
| Schlüsselverwahrende | 5 | Admins oder IT-Leitung, möglichst aus verschiedenen Teams oder Standorten, Vertretung geregelt |
| Kustodin bzw. Kustos des Verfahrens | 1 | führt die Liste der Verwahrenden und das Übergabeprotokoll (z. B. ISB) |

Niemand darf mehr als einen Teil besitzen. Die Linux-Administration, die den Server betreut, verwahrt höchstens einen Teil.

## Aufbewahrung

* Jeder Teil steht auf Papier in einem versiegelten, nummerierten Umschlag. Die Siegelnummer steht im Übergabeprotokoll.
* Der Umschlag liegt im persönlichen Wertfach oder in einem abschließbaren Schrank der verwahrenden Person. Er liegt nicht am Arbeitsplatzrechner, nicht in einer E-Mail und nicht im Vault der Werkbank.
* Mindestens zwei Teile liegen an einem anderen Standort (Brandabschnitt) als der Server.

## Entsperren

Nach jedem Neustart geben drei Verwahrende ihren Teil ein, entweder auf der Vault-Seite der Werkbank oder auf dem Server mit `scripts/openbao-unseal.sh`.

**Weg des Teils bei Eingabe über die Oberfläche:** Browser → Proxy (TLS 1.2/1.3 nach TR-02102-2) → Backend (internes Container-Netz `app`) → OpenBao `sys/unseal` (TLS 1.3 mit eigener CA im Netz `vault`). Das Backend hält den Teil nur für die Dauer der Anfrage im Speicher, schreibt ihn weder in Datenbank noch Log noch Protokoll und gibt Fehlermeldungen von OpenBao nicht wörtlich zurück. Anfragen werden ohne Inhalt geloggt.

**Restrisiko:** JavaScript-Zeichenketten lassen sich nicht gezielt überschreiben. Der Teil bleibt bis zur Speicherbereinigung im Prozessspeicher des Backends (Container ohne Auslagerung, kein Core-Dump). Wer das nicht tragen will, setzt `VAULT_WEB_UNSEAL=0` und nutzt nur das Skript.

**Regeln:** Zugelassen sind nur Konten mit der Rolle Admin bei Anmeldung mit zweitem Faktor. Je Konto und Vorgang zählt ein Teil (`VAULT_UNSEAL_DISTINCT=1`), möglich sind höchstens 6 Versuche je Minute. Nach der Nutzung wird der Umschlag neu versiegelt und die neue Siegelnummer notiert. Eingaben über die Oberfläche stehen im Protokoll der Werkbank (wer wann einen Teil eingegeben hat, nie der Teil selbst); jede Entsperrung wird außerdem im Betriebsbuch vermerkt.

## Versiegeln über die Oberfläche

Die Policy `werkbank-seal` erlaubt der AppRole der Werkbank nur `sys/seal` (update, sudo) und `sys/capabilities-self` (Anzeige, ob das Recht besteht). Entsperren, Policies ändern oder Geheimnisse lesen ist damit nicht möglich.

Wurde OpenBao mit dem Skript eingerichtet, fehlt das Recht zunächst. Es wird über die Oberfläche (Dialog *Versiegeln*) oder mit `scripts/openbao-seal-recht.sh` nachgetragen. Beide Wege arbeiten gleich: kurzlebiges Root-Token über `sys/generate-root` (3 Teile, je Konto einer), Policy schreiben, AppRole ergänzen, Token sofort widerrufen, auch bei einem Fehler.

Über die Oberfläche erzeugt OpenBao den Einmalschlüssel (OTP). Er bleibt nur im Arbeitsspeicher des Backends. Das Root-Token wird dort dekodiert (Base64 XOR OTP), nur für diese drei festen Aufrufe benutzt und nirgends gespeichert, protokolliert oder an den Browser gegeben. Startet das Backend mitten im Vorgang neu, ist der Einmalschlüssel weg und der Vorgang muss verworfen werden.

Das Backend versiegelt nur auf Anfrage eines Admins mit zweitem Faktor und frisch geprüftem Vault-Code (TOTP, Schutz gegen Wiederverwendung, Sperre nach 5 Fehlversuchen).

**Restrisiken:**

* Wer das Backend vollständig übernommen hat, könnte ein von drei Verwahrenden erzeugtes Root-Token missbrauchen.
* Ein übernommenes Admin-Konto samt Telefon kann den Vault versiegeln. Das trifft die Verfügbarkeit, nicht die Vertraulichkeit. Jede Versiegelung steht im Protokoll und in der Glocke aller Admins.

Wer diese Risiken nicht tragen will, setzt `VAULT_WEB_SEAL=0` bzw. entfernt das Recht mit `openbao-seal-recht.sh --entfernen` und versiegelt nur auf dem Server.

## Rekey (neue Teile)

Ein Rekey ist nötig, wenn eine verwahrende Person ausscheidet oder wechselt, wenn ein Teil verloren geht oder offengelegt wurde, und spätestens alle drei Jahre.

```bash
sudo werkbank-ctl quadlet-ctl exec openbao bao operator rekey -init -key-shares=5 -key-threshold=3
# drei Verwahrende geben nacheinander ihren alten Teil ein:
sudo werkbank-ctl quadlet-ctl exec openbao bao operator rekey
# Ausgabe: fünf neue Teile → verteilen, alte Umschläge vernichten (Protokoll)
```

## Root-Token im Notfall

Nur für Wartung, die die AppRoles nicht abdecken (z. B. neue `secret_id`, Policy ändern):

```bash
sudo werkbank-ctl quadlet-ctl exec openbao bao operator generate-root -init
# drei Verwahrende geben ihren Teil ein, OTP-Verfahren laut Ausgabe
# … Wartung …
bao token revoke -self
```

Jede Nutzung eines Root-Tokens wird mit Anlass im Betriebsbuch vermerkt und der bzw. dem ISB gemeldet.

# Bastion-Cluster

Läuft die Werkbank auf zwei Knoten (Installationsanleitung, Kapitel *Bastion-Cluster*), gilt zusätzlich:

| Einsatz | Verfahren | Schlüssel |
|---|---|---|
| Cluster-CA | ECDSA P-384, SHA-384, 10 Jahre; stellt je Knoten ein Zertifikat aus | privater CA-Schlüssel nur auf Knoten 1 |
| etcd (Mehrheitsbildung) | TLS ≥ 1.2, nur ECDHE-ECDSA mit AES-256-GCM oder AES-128-GCM; Knoten und Clients weisen sich gegenseitig mit Zertifikat aus | Knotenzertifikate der Cluster-CA |
| PostgreSQL zwischen den Knoten (Replikation, Anwendung, OpenBao) | nur TLS-Verbindungen (`hostssl`, mindestens TLS 1.2), Anmeldung mit SCRAM-SHA-256; Clients prüfen das Serverzertifikat (`verify-full`) | Knotenzertifikate; Kennwörter je Datenbankrolle aus dem CSPRNG |
| OpenBao | Speicher ist die Cluster-Datenbank `openbao` statt des Raft-Volumes; der Barrier verschlüsselt wie auf dem Einzelserver. TLS 1.3 zwischen den Knoten | dieselben fünf Schlüsselteile für beide Knoten |
| TLS-Zertifikat der Werkbank | wird zusätzlich in der Datenbank gespiegelt, damit der Partner es übernimmt. Der private Schlüssel liegt dort nur verschlüsselt wie ein Vault-Eintrag; ohne entsperrten Vault wird nichts gespiegelt | Transit-Schlüssel `werkbank-tresor` |

* **Entsperren:** OpenBao läuft auf beiden Knoten und wird nach jedem Neustart **auf jedem Knoten** entsperrt (`sudo werkbank-ha entsperren` oder Vault-Seite). Ein Knoten mit versiegeltem OpenBao kann die Werkbank nicht vollständig übernehmen.
* **Sicherung:** Das Backup-Skript der Anwendung und die AppRole `werkbank-backup` setzen den Einzelserver voraus (Datenbank-Container, Raft-Snapshot). Im Cluster wird über die Sicherung der virtuellen Maschinen gesichert (`BACKUP_MODE=vm`, Betriebskonzept). Die Verschlüsselung der Sicherung liegt dann beim Backup-System; Vault-Inhalte und Aufzeichnungen bleiben darin zusätzlich durch OpenBao geschützt, solange die Schlüsselteile getrennt verwahrt sind.
* **Paket für Knoten 2:** Das Cluster-Paket (`werkbank-ha paket knoten2`) enthält **alle** Schlüssel der Werkbank: die Geheimnisse aus `secrets/`, die Kennwörter der Datenbankrollen und das Knotenzertifikat. Es wird nur per `scp` zwischen den Knoten übertragen und nach dem Einspielen auf beiden Knoten mit `shred -u` gelöscht. Der Zeuge bekommt ein eigenes Paket ohne Schlüssel der Werkbank.

# Schlüsselwechsel

| Schlüssel | Wechsel | Vorgehen |
|---|---|---|
| Transit `werkbank-tresor` | automatisch jährlich | alte Versionen bleiben entschlüsselbar; bei Bedarf `transit/rewrap` aller Einträge |
| Transit bei Verdacht | sofort | `bao write -f transit/keys/werkbank-tresor/rotate`, danach `min_decryption_version` anheben, Einträge neu verschlüsseln, betroffene Geheimnisse am Zielsystem ändern |
| AppRole `secret_id` | bei Verdacht | mit Root-Token: neue `secret_id` ausstellen, alte mit `secret-id/destroy` entfernen, Datei ersetzen, Backend neu starten |
| Lokale Schlüsseldatei | entfällt nach der Umstellung | neue Zeile oben anfügen; nach vollständiger Umstellung auf OpenBao und Neuverschlüsselung kann sie entfernt werden |
| Schlüsselteile von OpenBao | bei Personalwechsel, Verlust, spätestens alle drei Jahre | Rekey (siehe oben) |
| TLS-Zertifikate | nach Laufzeit | Betriebskonzept |
| Gateway-Token Web-SSH und Web-RDP | jährlich oder bei Verdacht | Betriebskonzept (*Zertifikate und Secrets*); laufende Sitzungen enden |
| Aufzeichnungsschlüssel Web-RDP | je Sitzung neu, kein Wechsel nötig | wird mit der Aufzeichnung gelöscht (Standard nach 180 Tagen) |
| Patch-Agent-Token | bei Verdacht oder Serveraustausch | unter *Sicherheit → Patch-Stand* widerrufen und neu ausstellen |
| Checkpoint-Schlüssel des Protokolls | bei Verdacht | neue Datei, Backend neu starten; alten Schlüssel für alte Checkpoints aufbewahren |
| age-Schlüssel der Backups | bei Verdacht oder Personalwechsel | neues Paar offline erzeugen, `BACKUP_AGE_RECIPIENT` ändern, alten privaten Schlüssel aufbewahren, bis alte Backups abgelaufen sind |

# Zufallszahlen

Schlüssel und Kennwörter entstehen aus dem Zufallsgenerator des Kernels (`/dev/urandom` über `openssl rand`, Node `crypto.randomBytes`, OpenBao) bzw. im Browser aus `crypto.getRandomValues`. Diese Quellen gelten nach BSI AIS 20/31 als geeignet, wenn Kernel und Browser aktuell sind.

# Anhang

## A. Übergabeprotokoll Schlüsselteile (Vorlage)

| Teil | Verwahrende Person | Siegel-Nr. | Ort der Aufbewahrung | Datum | Unterschrift Übergabe | Unterschrift Kustos |
|---|---|---|---|---|---|---|
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |
| 4 | | | | | | |
| 5 | | | | | | |

## B. Jahreskontrolle (Vorlage)

| Teil | Umschlag unversehrt | Siegel-Nr. stimmt | Person noch berechtigt | Datum, Prüfer |
|---|---|---|---|---|
| 1–5 | | | | |

## C. Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| 0.1 | Dezember 2026 | Erstfassung zu Werkbank 0.1.0 |
| 0.2 | Dezember 2026 | TLS-Zertifikat per Upload (PKCS#12-Verfahren, Prüfungen, Ablage) |
| 0.3 | Dezember 2026 | Hashkette des Protokolls und HMAC-Checkpoints |
| 0.4 | Dezember 2026 | Host-Kryptografie (Crypto-Policy, SSH mit FIDO2, yescrypt) in der Härtungsprüfung; Whiteboard-Inhalte bewusst unverschlüsselt |
| 0.5 | Dezember 2026 | Web-SSH (Algorithmen nach TR-02102-4, Tickets, Gateway-Token, verschlüsselte Aufzeichnungen), Patch-Agent-Token |
| 0.6 | Dezember 2026 | Web-RDP: TLS/NLA zum Server, Zertifikats-Pinning, Umschlagverfahren für Aufzeichnungen |
| 0.7 | Dezember 2026 | Vault-Hygiene: HMAC-SHA256 je Kennwort mit verschlüsselt abgelegtem Schlüssel |
| 0.8 | Dezember 2026 | Zertifikate aus dem Vault ausrollen (Werkbank selbst, Push an das Portal) |
| 0.9 | Dezember 2026 | Datei-Konverter entfernt; Dokumentation ohne neue Dateien |
| 1.0 | Dezember 2026 | Container-Netz unter Podman |
| 1.1 | Dezember 2026 | Geheimnisse mit systemd-creds/TPM, age-Notfallkopie |
| 1.2 | Dezember 2026 | Austausch von Vault-Einträgen zwischen Dienststellen |
| 1.3 | Dezember 2026 | Austausch zwischen Dienststellen zurückgestellt und ausgeschaltet; übernommene Einträge sind gewöhnliche Vault-Einträge |
| 1.4 | Dezember 2026 | Gesamtdurchsicht gegen den Stand des Codes: Übersicht nach Themen gegliedert, Kapitel *Bastion-Cluster* neu (Cluster-CA, etcd, PostgreSQL, OpenBao-Speicher, Zertifikats-Spiegel, Sicherung über die VM), Schlüsselstärke beim Zertifikats-Upload berichtigt (RSA unter 2048 Bit abgelehnt, unter 3072 Bit Warnung; P-521 zugelassen), Container-Netz `app` statt `api`, LUKS einheitlich mit den übrigen Dokumenten |
| 1.5 | Dezember 2026 | Privater Schlüssel des TLS-Zertifikats ist im verschlüsselten App-Backup enthalten; Rotation des OpenBao-Audit-Logs |
| 1.6 | Januar 2027 | Schlüssel für den Lesezugang zum Log-Server |
