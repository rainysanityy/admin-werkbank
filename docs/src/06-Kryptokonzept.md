---
title: "Kryptokonzept"
subtitle: "Admin-Werkbank – Verfahren, Schlüsselverwaltung und OpenBao (BSI CON.1, TR-02102)"
version: "1.4"
date: "Dezember 2026"
classification: "Vertraulich – nur für den internen Gebrauch"
audience: "ISB, IT-Leitung, Linux-Administration, Schlüsselverwahrende"
---

# Einleitung

Dieses Kryptokonzept beschreibt nach BSI-Baustein **CON.1 Kryptokonzept**, welche kryptografischen Verfahren die Werkbank einsetzt, wo Schlüssel entstehen, liegen und wie sie gewechselt werden, und wie die Schlüsselteile von OpenBao verwahrt werden. Die Verfahren orientieren sich an **BSI TR-02102** (Teile 1, 2 und 4).

::: warning
Die Werkbank und OpenBao sind keine vom BSI zugelassenen Produkte für Verschlusssachen. In der Werkbank dürfen **keine** als VS eingestuften Informationen abgelegt werden.
:::

# Übersicht der Verfahren

Die Verfahren sind nach Bereichen der Werkbank geordnet. Die letzte Spalte bewertet jedes Verfahren nach BSI TR-02102. *Empfohlen*: Verfahren und Schlüssellänge entsprechen den Empfehlungen der TR-02102. *Geeignet*: dort nicht ausdrücklich empfohlen, nach Stand der Technik vertretbar; die Einschränkung steht jeweils dabei.

## Vault und OpenBao

| Einsatz | Verfahren | Schlüssel | Bewertung nach TR-02102 |
|---|---|---|---|
| Vault-Inhalte (Normalfall) | OpenBao Transit, AES-256-GCM96, Schlüsselableitung je Eintrag (Kontext = Eintrags-ID) | Transit-Schlüssel `werkbank-tresor` in OpenBao | empfohlen |
| Vault-Inhalte (Rückfall/Altbestand) | AES-256-GCM, 96-Bit-Zufalls-IV, Eintrags-ID als AAD | lokale Schlüsseldatei, 256 Bit aus `openssl rand` | empfohlen |
| Feste Felder des CSV-Erstellers | wie Vault-Inhalte | wie oben | empfohlen |
| Vault-Sperre (TOTP) | RFC 6238, HMAC-SHA1, 30 s, 6 Ziffern, ±1 Schritt, Einmalverwendung | 160-Bit-Geheimnis je Admin, verschlüsselt wie Vault-Inhalte | geeignet (HMAC-SHA1 ist für HOTP/TOTP weiterhin sicher; SHA-1 nicht für Signaturen) |
| Vault-Hygiene (gleiche Kennwörter erkennen) | HMAC-SHA256 je Kennwort | eigener Zufallsschlüssel (256 Bit), verschlüsselt wie Vault-Inhalte in `vault_hygiene_key`, unveränderlich | empfohlen |
| Kennwort erzeugen (Vault-Formular) | `crypto.getRandomValues` (Browser), 24 Zeichen aus vier Zeichengruppen, ohne Modulo-Verzerrung | – | geeignet |
| OpenBao-Speicher | Barrier AES-256-GCM, Keyring | Root Key, durch Shamir-Teilung geschützt (3 von 5) | empfohlen |
| Backend ↔ OpenBao | TLS 1.3, ECDSA P-256 | eigene CA (`secrets/openbao/`) | empfohlen |

## Anmeldung und Transport

| Einsatz | Verfahren | Schlüssel | Bewertung nach TR-02102 |
|---|---|---|---|
| Browser ↔ Werkbank | TLS 1.3 / TLS 1.2 mit ECDHE und AEAD | Serverzertifikat der internen PKI | empfohlen |
| Anmeldung | OIDC, JWT-Signatur RS256/PS256/ES256 | Realm-Schlüssel von Keycloak | geeignet (RS256 ≥ 3072 Bit im Realm einstellen) |

## Bereitstellung von Zertifikaten

| Einsatz | Verfahren | Schlüssel | Bewertung nach TR-02102 |
|---|---|---|---|
| Bereitstellung (Datei) | AES-256-GCM, 96-Bit-Zufalls-IV, Freigabe-ID als AAD; Entschlüsselung im Browser (WebCrypto) | 256-Bit-Zufallsschlüssel je Freigabe, **nur im #-Teil des Links**, wird nicht gespeichert | empfohlen |
| Bereitstellung (PIN) | 8 Ziffern aus CSPRNG, gespeichert als scrypt (N = 2^15, r = 8, p = 1, 16-Byte-Salz); höchstens 5 Versuche | – | geeignet (kurze PIN nur zusammen mit Versuchsgrenze und Link-Schlüssel) |

## Remote Access: Web-SSH und Web-RDP

| Einsatz | Verfahren | Schlüssel | Bewertung nach TR-02102 |
|---|---|---|---|
| Web-SSH Gateway → Server | KEX curve25519-sha256, ECDH P-256/384/521, DH group16/18; Chiffren AES-GCM, AES-CTR; MAC HMAC-SHA2-256/512 (ETM bevorzugt); Host-Schlüssel Ed25519, ECDSA, RSA-SHA2; keine Kompression, kein SHA-1, kein CBC | SSH-Schlüssel aus dem Vault (nur für die Dauer des Verbindungsaufbaus im Speicher) | empfohlen (TR-02102-4) |
| Web-SSH Host-Schlüssel | SHA-256-Fingerabdruck, TOFU mit Bestätigung, danach feste Prüfung; nur bekannte Schlüsseltypen werden ausgehandelt | – | geeignet |
| Web-SSH Sitzungsticket | 256 Bit aus CSPRNG, einmalig, 30 s gültig; gespeichert nur als SHA-256 | – | empfohlen |
| Web-SSH Gateway ↔ Backend | Bearer-Token (256 Bit, `secrets/werkbank_sshgw_token`), Vergleich zeitkonstant über SHA-256 | Gateway-Token | empfohlen |
| SSH-Aufzeichnungen | wie Vault-Inhalte (Transit, Kontext `ssh:<Sitzung>:<Block>`), je Block eigener Kontext | Transit-Schlüssel `werkbank-tresor` | empfohlen |
| Web-RDP guacd → Windows-Server | TLS ≥ 1.2 (FreeRDP 3, Verfahren nach Crypto-Policy des Images), Anmeldung über CredSSP/NLA (Kerberos oder NTLMv2 nach Windows-Vorgabe); „Standard RDP Security“ (RC4) abgewiesen | Kennwort aus dem Vault (nur für den Verbindungsaufbau im Speicher; nach der ersten RDP-Nutzung nicht mehr anzeigbar) | geeignet; NTLM ist Windows-seitig zu beschränken |
| Web-RDP Server-Zertifikat | SHA-256-Fingerabdruck je Server gepinnt (TOFU mit Bestätigung, SHA-1 nur zur Anzeige für den Abgleich mit Windows) oder gültige Kette zu einer vertrauten CA | – | geeignet |
| Web-RDP Sitzungsticket, Gateway-Token | wie Web-SSH (256 Bit, einmalig, 30 s; Token `secrets/werkbank_rdpgw_token`, zeitkonstanter Vergleich) | Gateway-Token | empfohlen |
| Web-RDP Aufzeichnung | Umschlagverfahren: je Sitzung AES-256-Schlüssel (CSPRNG), verschlüsselt über OpenBao Transit bzw. lokale Schlüsseldatei (Kontext `rdp:<Sitzung>`); Blöcke gzip + AES-256-GCM, 96-Bit-IV zufällig, AAD `werkbank-rdp:<Sitzung>:<Block>`; Klartextschlüssel nur im Arbeitsspeicher des Backends während der Sitzung | Aufzeichnungsschlüssel | empfohlen (TR-02102-1) |

## Protokoll, Patch-Agent und Log-Server

| Einsatz | Verfahren | Schlüssel | Bewertung nach TR-02102 |
|---|---|---|---|
| Protokoll-Hash-Kette | SHA-256 über kanonische Form (Länge:Wert je Feld) | – | empfohlen |
| Protokoll-Checkpoints | HMAC-SHA256 | `secrets/werkbank_audit_key` (256 Bit, außerhalb der DB) | empfohlen |
| Patch-Agent-Token | 256 Bit aus CSPRNG (`wbp_…`), gespeichert nur als SHA-256, beim Agent nur für root/SYSTEM lesbar; Transport per TLS | je Server | empfohlen |
| Server → zentraler Log-Server | TLS 1.3/1.2 (GnuTLS), nur ECDHE mit P-384/P-256/P-521 und AES-256/128-GCM, Signaturen ECDSA bzw. RSA-PSS; gegenseitige Zertifikatsprüfung mit Namensliste | eigene Log-CA (ECDSA P-384, SHA-384, 10 Jahre, nur auf dem Log-Server), Server-Zertifikat 825 Tage, Client-Zertifikate 730 Tage (Schlüssel entsteht auf dem Client) | empfohlen (TR-02102-2) |
| Siegelkette des Log-Servers | SHA-256 je versiegelter Tagesdatei, verkettet (Vorgänger-Hash, Zeit, Aktion, Pfad, Prüfsumme) | – | empfohlen |

## Host, Geheimnisse der Anwendung und Datensicherung

| Einsatz | Verfahren | Schlüssel | Bewertung nach TR-02102 |
|---|---|---|---|
| SSH auf den Host | ECDSA/Ed25519/RSA ≥ 3072, ECDH/sntrup761, AES-GCM/AES-CTR + HMAC-SHA2-ETM (Härtung nach TR-02102-4); FIDO2-Schlüssel (`ed25519-sk`, `ecdsa-sk`) zugelassen und als Zweitfaktor erkannt | Admin-Schlüssel | empfohlen |
| Systemweite Kryptorichtlinie des Hosts | Crypto-Policy `BSI` (sonst `DEFAULT:NO-SHA1`), RSA/DH ≥ 3072 Bit; Prüfung stündlich in *Einstellungen → Härtung* | – | empfohlen |
| Lokale Kennwörter des Hosts | yescrypt (`ENCRYPT_METHOD YESCRYPT`), Mindestlänge 14 | – | geeignet |
| Datenträger | LUKS2, AES-XTS-512, Argon2id – nur bei Einrichtung während der Installation; sonst als *nicht umgesetzt* mit Kompensation ausgewiesen (Hypervisor-Verschlüsselung) | Passphrase / Netzwerkentsperrung | empfohlen |
| Geheimnisse der Anwendung auf der Platte (`secrets/`) | systemd-creds: AES-256-GCM, Schlüssel aus TPM 2.0 (versiegelt an das TPM des Servers) und Host-Schlüssel (`/var/lib/systemd/credential.secret`) kombiniert; Name der Datei als Bindung | TPM + Host-Schlüssel; im Betrieb Klartext nur in `/run` (tmpfs) | empfohlen |
| Notfallkopie der Geheimnisse | age: X25519 + ChaCha20-Poly1305, bei jeder Änderung neu | öffentlicher age-Schlüssel (wie Backups), privat offline | geeignet |
| Backups | age: X25519 + ChaCha20-Poly1305 | age-Schlüsselpaar, privat offline | geeignet (nicht in TR-02102 gelistet, Stand der Technik) |
| Honeypots (Datei, Konto) | Zufallskennwort aus `openssl rand` (144 Bit), nirgends gültig | – | – |

## Bereiche ohne eigene Verschlüsselung

| Einsatz | Verfahren | Schlüssel | Bewertung nach TR-02102 |
|---|---|---|---|
| Whiteboard-Inhalte | keine eigene Verschlüsselung (Transport per TLS, Datenbank im internen Netz); Tafeln sind nicht für Geheimnisse gedacht | – | – |
| Dokumentation (früher abgelegte Dateien) | keine eigene Verschlüsselung (wie Whiteboard); keine Geheimnisse ablegen, dafür den Vault nutzen | – | – |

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
* Jede Ver- und Entschlüsselung steht im OpenBao-Audit-Log.
* Ist OpenBao versiegelt, gibt es keinen Rückfall auf die lokale Datei für neue Einträge (fail secure).

## Lokale Schlüsseldatei

`secrets/werkbank_vault_keys` enthält Zeilen `<id>:<Base64 32 Byte>`. Die erste Zeile ist aktiv, ältere Zeilen bleiben zum Lesen. Diese Datei wird nur genutzt, solange OpenBao nicht eingerichtet ist, und für Einträge aus dieser Zeit.

## Einrichtung über die Oberfläche

Statt `scripts/openbao-init.sh` kann ein Admin (zweiter Faktor, Vault-Code) OpenBao auf der Vault-Seite einrichten. Das Backend ruft `sys/init` auf, entsperrt mit den ersten Teilen, richtet Transit, Policies (`werkbank-tresor`, `werkbank-seal`, `werkbank-backup`) und AppRoles ein und widerruft das Root-Token (auch bei Fehlern). Die Schlüsselteile gehen genau einmal per TLS an den Browser der einrichtenden Person, werden nicht gespeichert, nicht protokolliert und nach dem Schließen der Anzeige verworfen; die Zwischenablage wird geleert. Die Zugangsdaten der Werkbank (role_id, secret_id, Backup-AppRole) liegen im Volume `werkbank_bao_cred` (nur Dienstkonto, 0600); `scripts/backup.sh` übernimmt sie nach `secrets/openbao/`, damit Sicherung und Wiederherstellung unverändert bleiben. Restrisiko gegenüber dem Skript: Die Teile liegen kurz im Speicher von Backend und Browser und sind am Bildschirm sichtbar; Einrichtung deshalb nur am eigenen Arbeitsplatz ohne Bildschirmfreigabe.

## Schlüssel für die Vault-Hygiene

Um gleiche Kennwörter zu finden, ohne sie zu entschlüsseln und zu vergleichen, speichert die Werkbank je Kennwort-Eintrag einen **HMAC-SHA256** (`vault_items.secret_hmac`). Der HMAC-Schlüssel (256 Bit aus dem CSPRNG) entsteht beim ersten Gebrauch und wird **wie ein Vault-Eintrag** versiegelt (OpenBao Transit, Kontext `vault-hygiene-key`, bzw. lokale Schlüsseldatei) in `vault_hygiene_key` abgelegt; die App darf die Zeile nur lesen und einmal anlegen. Ein HMAC verrät ohne den Schlüssel nichts über das Kennwort (keine Wörterbuchsuche über die Datenbank allein). Leere Kennwörter bekommen keinen HMAC. Bei einem Wechsel des Transit-Schlüssels (Rotation) bleibt der HMAC-Schlüssel gültig, weil er nur neu versiegelt, nicht neu erzeugt wird.

## Private SSH-Schlüssel

Private SSH-Schlüssel werden beim Speichern geprüft (öffentlicher Teil wird abgeleitet) und danach nur noch vom SSH-Gateway entschlüsselt. Anzeigen und Schnittstellen liefern ausschließlich den öffentlichen Schlüssel und den SHA-256-Fingerabdruck (Format wie `ssh-keygen -lf`). Es gibt keinen Export. Schlüsselwechsel: neuen Schlüssel erzeugen, öffentlichen Teil auf den Servern eintragen, neuen Eintrag anlegen, alten löschen.

# TLS-Zertifikate

## TLS-Zertifikat der Werkbank (Upload)

Das per Oberfläche hochgeladene Zertifikat kommt als PKCS#12 (.p12/.pfx). Akzeptiert werden PBES2 mit AES und 3DES (Altbestand), abgelehnt RC2-40 und Dateien ohne MAC. Vor dem Aktivieren wird geprüft: Schlüssel passt zum Zertifikat, Hostname im SAN, Laufzeit, RSA ≥ 3000 bit bzw. ECDSA P-256/P-384 (BSI TR-02102-1), EKU *serverAuth*. Gespeichert werden Zertifikat (mit Kette, ohne Wurzel) und privater Schlüssel als PEM im Volume `werkbank_tls` (Verzeichnis 0750, nur Backend und Proxy); das Passwort der Datei wird nicht gespeichert. Der Proxy kopiert beides in ein tmpfs und liefert es mit den TLS-Einstellungen der Zeile *Browser ↔ Werkbank* aus.

## Zertifikate aus dem Vault ausrollen

TLS-Zertifikate mit privatem Schlüssel liegen versiegelt im Vault (OpenBao Transit). Zum Ausrollen entschlüsselt das Backend den Eintrag nur im Arbeitsspeicher, prüft ihn wie beim Upload (Schlüssel passt, Hostname, Laufzeit, Schlüsselstärke nach TR-02102-1, EKU) und gibt ihn genau an zwei Stellen weiter: an die eigene Ablage `werkbank_tls` (wie oben) oder per HTTPS (TLS 1.2/1.3, Server-Zertifikat gegen den CA-Speicher des Hosts geprüft) an das Service-Portal, angemeldet mit einem kurzlebigen Keycloak-Token des Dienstkontos `werkbank-admin-api`. Der private Schlüssel geht nie an einen Browser und steht nie im Protokoll oder in einer Datenbanktabelle außerhalb des Vaults. Die Prüfung danach vergleicht nur den SHA-256-Fingerabdruck des ausgelieferten Zertifikats.

# Schlüssel für Protokoll-Checkpoints

`secrets/werkbank_audit_key` (Zeile `<id>:<Base64 32 Byte>`, erzeugt von `init-secrets.sh`) signiert die Checkpoints der Protokoll-Hashkette mit HMAC-SHA256. Er liegt bewusst nicht in der Datenbank: Wer nur die Datenbank ändern kann, kann keine passenden Checkpoints erzeugen. Er gehört ins Backup (`werkbank_audit_key.age`) und sollte zusätzlich bei der Revision hinterlegt sein, damit sie Exporte unabhängig prüfen kann. Rotation: neue Datei, Backend neu starten; alte Checkpoints bleiben mit dem alten Schlüssel prüfbar, solange er aufbewahrt wird.

# OpenBao: Schlüsselhierarchie und Zugriff

| Ebene | Schutz |
|---|---|
| Schlüsselteile (5) | Papier in versiegelten Umschlägen bei fünf Personen |
| Root Key | entsteht nur im Speicher aus 3 Teilen |
| Barrier-Keyring | mit Root Key verschlüsselt im Raft-Speicher |
| Transit-Schlüssel `werkbank-tresor` | im Barrier verschlüsselt, Versionen bei Rotation |
| AppRole `werkbank` | Policy: nur `update` auf `transit/encrypt/werkbank-tresor` und `transit/decrypt/werkbank-tresor`; Token 1 h (max. 4 h); `secret_id` und Token an `BAO_SUBNET` gebunden |
| AppRole `werkbank-backup` | Policy: nur `read` auf `sys/storage/raft/snapshot`; Token 10 min; nur von `127.0.0.1` (im Container) |
| Root-Token | nach Einrichtung widerrufen; neu nur mit 3 Teilen (`bao operator generate-root`) |

# Schlüsselverwahrung (Shamir 3 von 5)

## Rollen

| Rolle | Anzahl | Anforderung |
|---|---|---|
| Schlüsselverwahrende | 5 | Admins oder IT-Leitung, verschiedene Teams oder Standorte wenn möglich, Vertretung geregelt |
| Kustodin/Kustos des Verfahrens | 1 | führt die Liste der Verwahrenden und das Übergabeprotokoll (z. B. ISB) |

Kein Mensch darf mehr als einen Teil besitzen. Die Linux-Administration, die den Server betreut, darf höchstens einen Teil verwahren.

## Aufbewahrung

* Jeder Teil auf Papier, in einem versiegelten, nummerierten Umschlag (Siegelnummer im Übergabeprotokoll).
* Aufbewahrung in einem Tresor oder abschließbaren Schrank der verwahrenden Person, nicht am Arbeitsplatzrechner, nicht in E-Mail, nicht im Vault der Werkbank.
* Mindestens zwei Teile an einem anderen Standort (Brandabschnitt) als der Server.

## Entsperren

Nach jedem Neustart geben drei Verwahrende ihren Teil ein, entweder auf der Vault-Seite der Werkbank oder über `scripts/openbao-unseal.sh`.

Weg des Teils bei Eingabe über die Oberfläche: Browser → nginx (TLS 1.2/1.3 nach TR-02102-2) → Backend (internes Container-Netz `api`) → OpenBao `sys/unseal` (TLS mit eigener CA im Netz `vault`). Das Backend hält den Teil nur für die Dauer der Anfrage im Speicher, schreibt ihn weder in Datenbank, Log noch Protokoll und gibt Fehlermeldungen von OpenBao nicht wörtlich zurück. Requests werden ohne Body geloggt. Restrisiko: JavaScript-Zeichenketten lassen sich nicht gezielt überschreiben, der Teil bleibt bis zur Speicherbereinigung im Prozessspeicher des Backends (Container ohne Swap-Auslagerung, kein Core-Dump). Wer das nicht tragen will, setzt `VAULT_WEB_UNSEAL=0` und nutzt nur das Skript.

Zugelassen sind nur Konten mit Rolle Admin bei Anmeldung mit zweitem Faktor; je Konto und Vorgang ein Teil (`VAULT_UNSEAL_DISTINCT=1`), höchstens 6 Versuche je Minute. Nach der Nutzung wird der Umschlag neu versiegelt und die neue Siegelnummer notiert. Jede Entsperrung steht im Betriebsbuch.

## Versiegeln über die Oberfläche

Die Policy `werkbank-seal` erlaubt der AppRole der Werkbank nur `sys/seal` (update, sudo) und `sys/capabilities-self` (Anzeige, ob das Recht besteht). Entsperren, Policies ändern oder Geheimnisse lesen ist damit nicht möglich. Eingerichtet wird sie über die Oberfläche (Versiegeln-Dialog) oder mit `scripts/openbao-seal-recht.sh`, beide Wege gleich: kurzlebiges Root-Token über `sys/generate-root` (3 Teile, je Konto einer), Policy schreiben, Rolle ergänzen, Token sofort widerrufen (auch bei Fehler). Über die Oberfläche erzeugt OpenBao den Einmalschlüssel (OTP); er bleibt nur im Arbeitsspeicher des Backends und verlässt es nie, das Root-Token wird dort dekodiert (Base64 XOR OTP), nur für diese drei festen Aufrufe benutzt und nirgends gespeichert, protokolliert oder an den Browser gegeben. Startet das Backend mitten im Vorgang neu, ist der Einmalschlüssel weg und der Vorgang muss verworfen werden. Restrisiko wie beim Entsperren über die Oberfläche: Wer das Backend vollständig übernommen hat, könnte ein von drei Verwahrenden erzeugtes Root-Token missbrauchen; wer das nicht tragen will, setzt `VAULT_WEB_SEAL=0` und nutzt nur das Skript.

Das Backend versiegelt nur auf Anfrage eines Admins mit zweitem Faktor und frisch geprüftem Vault-Code (TOTP, Schutz gegen Wiederverwendung, Sperre nach 5 Fehlversuchen). Restrisiko: Ein übernommenes Admin-Konto mit Telefon kann den Vault versiegeln (Verfügbarkeit, keine Vertraulichkeit); jede Versiegelung steht im Protokoll und in der Glocke aller Admins. Abschaltbar mit `VAULT_WEB_SEAL=0` oder `--entfernen`.

## Rekey (neue Teile)

Ein Rekey ist nötig bei Ausscheiden oder Wechsel einer verwahrenden Person, bei Verlust oder Offenlegung eines Teils und spätestens alle drei Jahre.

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

Jede Nutzung eines Root-Tokens wird mit Anlass im Betriebsbuch vermerkt und der/dem ISB gemeldet.

# Schlüsselwechsel

| Schlüssel | Wechsel | Vorgehen |
|---|---|---|
| Transit `werkbank-tresor` | automatisch jährlich | alte Versionen bleiben entschlüsselbar; bei Bedarf `transit/rewrap` aller Einträge |
| Transit bei Verdacht | sofort | `bao write -f transit/keys/werkbank-tresor/rotate`, danach `min_decryption_version` anheben, Einträge neu verschlüsseln (Wartungsskript), betroffene Geheimnisse am Zielsystem ändern |
| AppRole `secret_id` | bei Verdacht | mit Root-Token: neue `secret_id`, alte per `secret-id/destroy`, Datei ersetzen, Backend neu starten |
| Lokale Schlüsseldatei | entfällt nach Umstellung | Zeile oben anfügen; bei vollständiger Umstellung auf OpenBao kann sie nach Neuverschlüsselung entfernt werden |
| TLS-Zertifikate | nach Laufzeit | Betriebskonzept |
| Gateway-Token Web-SSH | jährlich oder bei Verdacht | Betriebskonzept (Zertifikate und Secrets); laufende Sitzungen enden |
| Gateway-Token Web-RDP | jährlich oder bei Verdacht | Betriebskonzept (Zertifikate und Secrets); laufende Sitzungen enden |
| Aufzeichnungsschlüssel Web-RDP | je Sitzung neu, kein Wechsel nötig | wird mit der Aufzeichnung gelöscht (Vorgabe 180 Tage) |
| Patch-Agent-Token | bei Verdacht oder Serveraustausch | unter *Sicherheit → Patch-Stand* widerrufen und neu ausstellen |
| age-Backupschlüssel | bei Verdacht oder Personalwechsel | neues Paar offline erzeugen, `BACKUP_AGE_RECIPIENT` ändern, alten privaten Schlüssel aufbewahren bis alte Backups abgelaufen sind |

# Zufallszahlen

Schlüssel und Kennwörter entstehen aus dem Kernel-Zufallsgenerator (`/dev/urandom` über `openssl rand`, Node `crypto.randomBytes`, OpenBao) bzw. im Browser aus `crypto.getRandomValues`. Diese gelten nach BSI AIS 20/31 als geeignet, wenn der Kernel aktuell ist.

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

# Änderungshistorie

| Version | Datum | Änderung |
|---|---|---|
| 0.1 | Dezember 2026 | Erstfassung zu Werkbank 0.1.0 |
| 0.2 | Dezember 2026 | TLS-Zertifikat per Upload (PKCS#12-Verfahren, Prüfungen, Ablage) |
| 0.3 | Dezember 2026 | Protokoll-Hashkette v2 und HMAC-Checkpoints |
| 0.4 | Dezember 2026 | Host-Kryptografie (Crypto-Policy, SSH mit FIDO2, yescrypt) in der Härtungsprüfung; Whiteboard-Inhalte bewusst unverschlüsselt (keine Geheimnisse) |
| 0.5 | Dezember 2026 | Web-SSH (Algorithmen nach TR-02102-4, Tickets, Gateway-Token, verschlüsselte Aufzeichnungen), Patch-Agent-Token, Dokumentation und Datei-Konverter |
| 0.6 | Dezember 2026 | Web-RDP: TLS/NLA zum Server, Zertifikats-Pinning, Umschlagverfahren für Aufzeichnungen |
| 0.7 | Dezember 2026 | Vault-Hygiene: HMAC-SHA256 je Kennwort mit versiegeltem Schlüssel |
| 0.8 | Dezember 2026 | Zertifikate aus dem Vault ausrollen (Werkbank selbst, Push an das Portal) |
| 0.9 | Dezember 2026 | Datei-Konverter entfernt; Dokumentation ohne neue Dateien |
| 1.0 | Dezember 2026 | Container-Netz unter Podman |
| 1.1 | Dezember 2026 | Geheimnisse mit systemd-creds/TPM, age-Notfallkopie |
| 1.2 | Dezember 2026 | Austausch von Vault-Einträgen zwischen Dienststellen (eigener Kontext, Löschung bei Abschluss) |
| 1.3 | Dezember 2026 | Austausch zwischen Dienststellen zurückgestellt und ausgeschaltet; übernommene Einträge sind gewöhnliche Vault-Einträge |
| 1.4 | Dezember 2026 | Überarbeitung: Verfahren nach Bereichen geordnet, Kapitel *TLS-Zertifikate*, private SSH-Schlüssel beim Vault, Änderungshistorie als eigenes Kapitel. Die Verfahren selbst sind unverändert |
