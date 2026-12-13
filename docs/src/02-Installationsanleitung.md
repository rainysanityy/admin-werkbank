---
title: "Installationsanleitung"
subtitle: "Admin-Werkbank – Erstinstallation auf Fedora Server mit rootless Docker"
version: "0.1"
date: "Dezember 2026"
classification: "Intern"
audience: "IT-Betrieb, Linux-Administration"
---

# Überblick

Diese Anleitung führt Schritt für Schritt von einem frisch installierten Fedora Server zur betriebsbereiten Werkbank. Die Erstinstallation dauert etwa zwei Stunden. Für die OpenBao-Einrichtung (Schritt 8) müssen **die fünf künftigen Schlüsselverwahrenden** erreichbar sein, mindestens drei davon vor Ort oder per gesicherter Verbindung.

| Schritt | Inhalt | Wer |
|---|---|---|
| 1 | Server bereitstellen (VM, LUKS, Partitionen) | Virtualisierung |
| 2 | Host härten | Linux-Administration |
| 3 | Projekt bereitstellen | Linux-Administration |
| 4 | Secrets und Konfiguration | Linux-Administration |
| 5 | TLS-Zertifikat | PKI / Linux-Administration |
| 6 | Keycloak vorbereiten | Keycloak-Administration (Portal) |
| 7 | Bauen und starten | Linux-Administration |
| 8 | OpenBao einrichten, Schlüsselteile verteilen | Linux-Administration + 5 Verwahrende |
| 9 | Backup einrichten | Linux-Administration |
| 10 | Abnahme | ISB + Linux-Administration |

![Architektur](img/architektur.svg)

# Voraussetzungen

| Bereich | Anforderung |
|---|---|
| Server | Eigene VM, **nicht** der Portal-Server. 2 vCPU, 4 GB RAM, 40 GB Daten (`/srv`), Fedora Server 41 oder neuer. |
| Speicher | LUKS2 für `/srv` und Swap (oder Swap aus), getrennte Mountpoints `/var/log`, `/var/log/audit`, `/home`. |
| Netz | DNS-Name (z. B. `werkbank.example.local`), feste IP im Admin-Netz. |
| Firewall | Eingehend 443 aus dem Admin-Netz, SSH aus dem Admin-Netz. Ausgehend: Keycloak des Portals (443), Paketquellen, und alle Ziele, die überwacht werden sollen. |
| Keycloak | Admin-Zugang zum Realm `itportal` des Service-Portals. |
| PKI | Serverzertifikat für den DNS-Namen, Kette der internen CA. |
| Werkzeuge | `git`, `jq`, `age` (installiert die Härtung mit). |
| Personen | Fünf Verwahrende für die OpenBao-Schlüsselteile (siehe Kryptokonzept). |

# Schritt 1 – Server bereitstellen

Fedora Server als Minimalinstallation aufsetzen, Partitionierung mit LUKS2 wie oben. Ein personalisiertes Admin-Konto mit SSH-Public-Key anlegen. Konsolenzugang (VM-Konsole) für den Notfall sicherstellen.

# Schritt 2 – Host härten

```bash
sudo dnf -y install git
git clone https://github.com/<organisation>/admin-werkbank.git /tmp/admin-werkbank
cd /tmp/admin-werkbank/fedora-hardening
sudo ADMIN_USERS="vorname.nachname" ADMIN_CIDR="10.10.0.0/24" \
     NTP_SERVERS="ntp1.example.local ntp2.example.local" \
     ./scripts/harden.sh
sudo ./scripts/verify.sh       # Exit-Code 0 = keine Abweichungen
sudo systemctl reboot
```

Die Härtung setzt u. a. SELinux enforcing, SSH nur mit Schlüssel, firewalld-Zone `werkbank`, auditd, AIDE, automatische Sicherheitsupdates und legt das Dienstkonto `werkbank` mit rootless Docker an. Details stehen in `fedora-hardening/README.md` und im Informationssicherheitskonzept.

# Schritt 3 – Projekt bereitstellen

```bash
sudo -u werkbank -i
git clone https://github.com/<organisation>/admin-werkbank.git /srv/werkbank/app
cd /srv/werkbank/app
```

Alle weiteren Befehle laufen als Dienstkonto `werkbank` im Verzeichnis `/srv/werkbank/app`.

# Schritt 4 – Secrets und Konfiguration

```bash
./scripts/init-secrets.sh
vi .env
./scripts/init-secrets.sh      # zweiter Lauf schreibt config/frontend-config.json
```

| Variable | Bedeutung |
|---|---|
| `WERKBANK_HOSTNAME` | DNS-Name der Werkbank |
| `KEYCLOAK_ORIGIN` | Adresse des Portal-Keycloaks ohne `/auth`, z. B. `https://portal.example.local` |
| `KEYCLOAK_REALM` | Standard `itportal` |
| `ALLOW_CIDR` | Netz, aus dem die Werkbank erreichbar ist (zusätzlich zur Firewall), z. B. `10.10.0.0/24` |
| `SHARE_ALLOW_CIDR` | Netz, aus dem Personen **ohne Konto** bereitgestellte Zertifikate abholen dürfen. Gilt nur für `/abholen/…`, `/api/public/` und die statischen Dateien. Leer = wie `ALLOW_CIDR`. Beispiel: `10.0.0.0/8` |
| `WERKBANK_UHD_ROLE` | Realm-Rolle des User-Help-Desks (nur Lager), Standard `werkbank-uhd`; leer = abgeschaltet |
| `CA_BUNDLE` | Vertrauensspeicher des Hosts mit der internen CA (für das Keycloak-Zertifikat) |
| `REQUIRE_MFA` | `1` = zweiter Faktor Pflicht (nicht ändern) |
| `VAULT_REQUIRE_TOTP` | `1` = Tresor zusätzlich mit eigenem TOTP entsperren (nicht ändern) |
| `VAULT_UNLOCK_MINUTES` | Dauer der Entsperrung, Standard 10, höchstens 60 |
| `BAO_SUBNET` | internes Netz Backend ↔ OpenBao, Standard `172.31.250.0/28` (nur ändern bei Überschneidung) |
| `BACKUP_AGE_RECIPIENT` | öffentlicher age-Schlüssel für Backups (Schritt 9) |

`init-secrets.sh` erzeugt unter `secrets/` die Datenbankkennwörter, die lokale Tresor-Schlüsseldatei und unter `secrets/openbao/` eine eigene CA mit TLS-Zertifikat für OpenBao. Vorhandene Dateien werden nie überschrieben.

::: warning
Die interne CA muss im `CA_BUNDLE` des Hosts stehen, sonst kann das Backend die Schlüssel von Keycloak nicht abrufen: CA nach `/etc/pki/ca-trust/source/anchors/` legen und `sudo update-ca-trust` ausführen.
:::

# Schritt 5 – TLS-Zertifikat

Zertifikat der internen PKI mit vollständiger Kette als `proxy/certs/tls.crt` und den Schlüssel als `proxy/certs/tls.key` ablegen (`chmod 0444`, Verzeichnis `0700`). Übergangsweise:

```bash
./scripts/gen-selfsigned-cert.sh
```

# Schritt 6 – Keycloak vorbereiten

Auf dem Portal-Server (dort ist Keycloak lokal erreichbar):

```bash
KC_URL=http://127.0.0.1:8080/auth KC_ADMIN_USER=… KC_ADMIN_PASSWORD=… \
WERKBANK_HOSTNAME=werkbank.example.local \
ADD_USER=vorname.nachname node scripts/keycloak-client.mjs
```

Das Skript ist idempotent und legt an:

* Realm-Rolle `werkbank-admin` und Gruppe `/Werkbank-Admins` mit dieser Rolle,
* Realm-Rolle `werkbank-uhd` und Gruppe `/Werkbank-UHD` (User-Help-Desk, nur Lager),
* Client `werkbank-api` (nur Audience),
* Client `werkbank-frontend` (öffentlich, Authorization Code mit PKCE S256, Redirect nur auf `https://WERKBANK_HOSTNAME/*`),
* Mapper für Audience und AMR (Nachweis des zweiten Faktors im Token).

Alle Mitglieder von `/Werkbank-Admins` und `/Werkbank-UHD` brauchen eingerichtetes TOTP. Ohne Einmalcode weist die Werkbank die Anmeldung ab.

# Schritt 7 – Bauen und starten

```bash
docker compose build
docker compose up -d
docker compose ps
```

Alle Dienste außer `openbao` müssen nach etwa einer Minute `healthy` sein. `openbao` ist bis Schritt 8 `unhealthy`, weil es noch nicht initialisiert ist. Das ist richtig so.

# Schritt 8 – OpenBao einrichten

::: warning
Diesen Schritt nur mit den fünf Verwahrenden durchführen. Die Schlüsselteile erscheinen **einmalig** auf dem Bildschirm und werden nirgends gespeichert.
:::

```bash
./scripts/openbao-init.sh
docker compose up -d --force-recreate backend
```

Das Skript

1. initialisiert OpenBao mit fünf Schlüsselteilen, von denen drei zum Entsperren nötig sind,
2. entsperrt OpenBao,
3. legt den Transit-Schlüssel `werkbank-tresor` an (abgeleitet, nicht exportierbar, nicht löschbar, jährliche Rotation),
4. legt die AppRoles `werkbank` (nur Ver- und Entschlüsseln) und `werkbank-backup` (nur Snapshot) an,
5. widerruft das Root-Token,
6. zeigt die fünf Schlüsselteile an.

Jede verwahrende Person notiert **ihren** Teil handschriftlich oder druckt ihn aus und legt ihn in einen versiegelten, beschrifteten Umschlag. Die Übergabe wird im Übergabeprotokoll (Kryptokonzept, Anhang) quittiert. Danach Terminal schließen und Verlauf löschen.

Prüfung: In der Werkbank unter **Tresor** steht „Geheime Daten werden über OpenBao verschlüsselt“.

# Schritt 9 – Backup einrichten

Auf einem **Offline-Rechner** ein age-Schlüsselpaar erzeugen:

```bash
age-keygen -o werkbank-backup.key      # privater Schlüssel: offline, Tresor
```

Den öffentlichen Schlüssel (`age1…`) in `.env` als `BACKUP_AGE_RECIPIENT` eintragen. Dann:

```bash
./scripts/backup.sh                    # Probelauf
sudo systemctl enable --now werkbank-backup.timer
```

# Schritt 10 – Abnahme

| Prüfung | Erwartung |
|---|---|
| `https://WERKBANK_HOSTNAME` aus dem Admin-Netz | Anmeldeseite von Keycloak |
| Aufruf aus einem anderen Netz | keine Verbindung (Firewall) bzw. 403 (`ALLOW_CIDR`) |
| Anmeldung ohne Rolle | „Kein Zugriff auf die Werkbank“, Eintrag `auth.denied` im Protokoll |
| Anmeldung ohne Einmalcode | „Zweiter Faktor erforderlich“ |
| Anmeldung mit Rolle und Einmalcode | Uptime-Seite |
| Monitor auf `https://WERKBANK_HOSTNAME/healthz` anlegen | nach 1 Minute *Online* |
| Tresor öffnen | Sperrbildschirm; nach Einrichtung des TOTP-Codes entsperrt, Restzeit läuft |
| Tresor-Eintrag anlegen, anzeigen, löschen | funktioniert, drei Einträge im Protokoll |
| „Sperren“, dann falschen Code 5-mal | „Zu viele Fehlversuche“, Einträge `vault.unlock` (denied) im Protokoll |
| `docker compose restart openbao` | Tresor zeigt „versiegelt“, nach `openbao-unseal.sh` wieder bereit |
| `./scripts/backup.sh` | `✓ Backup abgeschlossen (ok)` |
| `sudo fedora-hardening/scripts/verify.sh` | Exit-Code 0 |
| Header-Prüfung (z. B. `curl -I`) | HSTS, CSP, `X-Content-Type-Options`, kein `Server`-Versionsstring |

Die Abnahme wird mit Datum und Namen im Betriebskonzept (Anhang „Prüfliste vor Produktivsetzung“) dokumentiert.
