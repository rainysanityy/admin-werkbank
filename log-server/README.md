# Zentraler Log-Server (gehärtet)

Eigene VM, auf der die Protokolle der Werkbank, des Service-Portals, von OpenBao und aller übrigen Linux-Server zusammenlaufen. Ziel: Ein Angreifer, der einen dieser Server übernimmt, kann seine Spuren dort löschen – aber nicht mehr auf dem Log-Server. Umgesetzt nach BSI IT-Grundschutz OPS.1.1.5 (Protokollierung), DER.1 (Detektion), SYS.1.1/SYS.1.3 (Server unter Linux), NET.3.2 und TR-02102-2 (TLS), angelehnt an NIST SP 800-53 AU-4, AU-9(2), AU-11.

```
  Werkbank ─┐                                           ┌─────────────────── Log-Server ───────────────────┐
  Portal ───┤  rsyslog, TLS 1.2/1.3, Port 6514          │ Firewall: nur 6514 (LOG_CLIENT_CIDR) + SSH        │
  OpenBao ──┤  beide Seiten prüfen Zertifikate ───────► │ rsyslog (GnuTLS): nur Zertifikate der Log-CA UND  │
  Server …──┘  (eigene Log-CA, Namensliste)             │   freigegebene Namen; Ablage nach Absender-IP     │
             1 GB Plattenpuffer bei Ausfall             │ /var/log/remote/<client>/<JJJJ-MM-TT>.log         │
                                                        │   heute: append-only (chattr +a)                  │
                                                        │   Vortage: gzip → Hash-Kette → unveränderlich (+i)│
                                                        │ auditd: Löschen/Umbenennen/chattr, Konfig, PKI    │
                                                        │ Aufbewahrung 180 Tage, Löschung in der Kette       │
                                                        └───────────────────────────────────────────────────┘
```

## Was geschützt ist – und wie

| Gefahr | Maßnahme |
|---|---|
| Mitlesen / Verfälschen unterwegs | TLS 1.2/1.3 nur mit ECDHE + AES-GCM (TR-02102-2), ECDSA P-384-Zertifikate |
| Fremder Client schickt gefälschte Meldungen | Nur Zertifikate der eigenen Log-CA **und** nur freigegebene Namen (`x509/name`); Firewall zusätzlich auf `LOG_CLIENT_CIDR` |
| Client gibt sich als anderer Server aus | Ablageordner nach **Absender-IP** (hinterlegt beim Signieren), nicht nach dem selbst gemeldeten Hostnamen |
| Falscher Log-Server (Umleitung) | Clients prüfen Zertifikat und Namen des Log-Servers |
| Gestohlenes Client-Zertifikat | `logserver-ctl client-sperren NAME` – ab sofort abgelehnt; Laufzeit 2 Jahre |
| Log-Server nicht erreichbar | Clients puffern bis 1 GB auf der Platte und senden nach |
| Nachträgliches Ändern/Löschen auf dem Log-Server | Tagesdatei append-only, abgeschlossene Tage unveränderlich + Hash-Kette über alle Tage; auditd protokolliert Löschen, Umbenennen, Kürzen und `chattr`; Kette wird stündlich (schnell) und wöchentlich (alle Prüfsummen) geprüft |
| Volle Platte | eigenes Dateisystem für `/var/log/remote`, Warnung ab 80 %, Aufbewahrungsfrist |
| Angriff auf den Log-Server selbst | gleiche Härtung wie die Werkbank (SELinux, SSH nur Schlüssel, Firewall DROP, auditd immutable, AIDE, automatische Sicherheitsupdates), keine Container, keine Weboberfläche, kein Cockpit, rsyslog per systemd abgeschottet |

**Restrisiken (bewusst, bitte im Sicherheitskonzept freigeben):**

* Wer **root auf dem Log-Server** hat, kann Attribute entfernen und Dateien ändern – das fällt aber in der Hash-Kette, im auditd-Protokoll und im versiegelten Journal auf. Zugang daher nur für wenige Admins, SSH nur aus dem Admin-Netz (`ADMIN_CIDR`).
* Der **CA-Schlüssel** liegt auf dem Log-Server (`/etc/pki/logserver/ca.key`, nur root, auditd überwacht jeden Zugriff). Er kann nur Zertifikate für diesen Log-Server ausstellen, sonst vertraut ihm niemand.
* Meldungen über **64 KB** werden gekürzt; das vollständige Original bleibt auf dem Quellserver.
* **Windows-Server** sind noch nicht angebunden (dafür bräuchte es z. B. NXLog oder Windows Event Forwarding).
* auditd-Ereignisse laufen über das Journal; bei extremen Spitzen kann journald drosseln – das lokale `audit.log` bleibt vollständig.

## 1. Server bereitstellen

* VM mit **Fedora Server** (wie die Werkbank) oder RHEL 9+/Alma/Rocky, 2 vCPU, 4 GB RAM.
* **Zweite Platte** für die Protokolle (Faustregel: 1–3 GB je Server und Monat bei 180 Tagen Aufbewahrung → 50 Server ≈ 300–900 GB, gzip spart ~90 % bei abgeschlossenen Tagen).
* Fester Name im DNS (z. B. `mchs6-adm-log-01.<domäne>`) und feste IP.
* Ein persönliches Admin-Konto mit SSH-Schlüssel (`useradd -m -G wheel vorname.nachname`, `~/.ssh/authorized_keys`).
* In der VM-Sicherung aufnehmen (die ganze VM, wie bei der Werkbank).

### Platte vorbereiten (vor der Installation)

```bash
lsblk                                   # zweite Platte finden, z. B. /dev/sdb
sudo mkfs.xfs -L logdaten /dev/sdb
sudo mkdir -p /var/log/remote
echo 'LABEL=logdaten /var/log/remote xfs defaults,nodev,nosuid,noexec 0 0' | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo mount /var/log/remote && sudo restorecon -R /var/log/remote
```

## 2. Installieren

Das Werkbank-Paket (oder ein Clone dieses Repositorys) enthält alles. Proxy mit SSL-Prüfung: `PROXY_URL` setzen wie bei der Werkbank.

```bash
tar xzf admin-werkbank-<version>-<commit>.tar.gz && cd admin-werkbank-<version>-<commit>
sudo ./log-server/logserver-install.sh          # 1. Lauf legt /root/logserver-install.conf an
sudo vi /root/logserver-install.conf            # LOGSERVER_NAME, ADMIN_USERS, ADMIN_CIDR, LOG_CLIENT_CIDR
sudo ./log-server/logserver-install.sh          # härtet, richtet CA, rsyslog, Timer ein
sudo systemctl reboot                           # Audit-Regeln (immutable), Kernelparameter
sudo logserver-ctl status
```

Später neue Version einspielen: `sudo ./log-server/logserver-install.sh --update` (Härtung erneut: `--redo-hardening`).

**In der Werkbank sichtbar machen:** den Log-Server unter *Inventar → Server* anlegen, den Patch-Agent installieren (SSH-Schnellbefehl *Patch-Agent installieren*). Unter *Sicherheit* erscheinen dann alle Prüfungen inklusive des Abschnitts *Log-Server* (Siegelkette, Platz, Zertifikat …). Zusätzlich in *Uptime* einen TCP-Monitor auf Port 6514 anlegen.

## 3. Server anbinden

Auf jedem Server läuft `werkbank-log-client.sh` (Fedora/RHEL, Ubuntu/Debian). Empfohlen ist der Weg über einen **Zertifikatsantrag** – der private Schlüssel verlässt den Server dann nie, und was zwischen den Terminals kopiert wird, ist nicht geheim.

**Am einfachsten über die Werkbank:** SSH → Schnellbefehl *Log-Weiterleitung: Antrag erzeugen* (lädt das Skript, erzeugt Schlüssel und Antrag). Von Hand:

```bash
# 1. auf dem Server (z. B. Portal)
sudo curl --noproxy '*' -fsSLo /usr/local/sbin/werkbank-log-client.sh https://<werkbank>/agent/werkbank-log-client.sh
sudo chmod 0755 /usr/local/sbin/werkbank-log-client.sh
sudo werkbank-log-client.sh --csr mchs6-adm-srq-3           # gibt den Antrag aus

# 2. auf dem Log-Server: Antrag einfügen (Strg+D), IP des Servers angeben
sudo logserver-ctl client-signieren mchs6-adm-srq-3 10.20.0.15
#    → gibt einen Block "sudo werkbank-log-client.sh --paket - <<'PAKET' … PAKET" aus

# 3. diesen Block auf dem Server einfügen – fertig
sudo werkbank-log-client.sh --test                           # Testmeldung
sudo logserver-ctl clients                                   # auf dem Log-Server: "letzte Meldung vor 0 h"
```

Ohne Antrag (Schlüssel wird auf dem Log-Server erzeugt und muss kopiert werden): `sudo logserver-ctl client-neu NAME IP` → `/root/log-clients/NAME.tar.gz` per `scp` auf den Server, dort `sudo werkbank-log-client.sh --paket /tmp/NAME.tar.gz`, danach die Datei auf beiden Seiten löschen.

Was mitgeht: Journal/Syslog (ohne Debug), **auditd** (über das syslog-Plugin), und wenn Docker da ist, die **Container-Protokolle** (auch rootless) und das **OpenBao-Audit-Log** (Dienst `werkbank-log-container`, nur lesend, per systemd abgeschottet).

### Werkbank und Portal

* **Werkbank:** wie oben anbinden und zusätzlich in `/root/werkbank-install.conf` `LOG_SERVER=<log-server>` setzen (damit bleibt die Weiterleitung bei Updates erhalten und *Sicherheit → Härtung* bewertet sie). Alternativ das Paket über `LOG_CLIENT_PAKET=/pfad/paket.tar.gz` mitgeben und `sudo ./install.sh --update` ausführen. Container-Protokolle aller Werkbank-Dienste und das OpenBao-Audit-Log gehen automatisch mit.
* **Portal:** wie jeder andere Server mit `werkbank-log-client.sh` (das Skript erkennt die Container des Portals selbst).

## 4. Betrieb

| Aufgabe | Befehl |
|---|---|
| Überblick | `sudo logserver-ctl status` |
| Clients, letzte Meldung | `sudo logserver-ctl clients` |
| Suchen | `sudo logserver-ctl suche 'Failed password' --client mchs6-adm-srq-3 --tage 30` (jede Suche wird selbst protokolliert) |
| Siegelkette voll prüfen | `sudo logserver-ctl pruefen` (läuft sonntags automatisch) |
| Client sperren | `sudo logserver-ctl client-sperren NAME` |
| Neue IP eines Clients | `sudo logserver-ctl client-ip NAME 10.20.0.16` |
| Client-Zertifikat erneuern | auf dem Client `--csr NAME`, hier `client-signieren NAME IP` (alle 2 Jahre; *Sicherheit* warnt 30 Tage vorher) |
| Server-Zertifikat erneuern | `sudo logserver-ctl server-zertifikat` (Clients müssen nichts tun) |
| Meldungen fremder IPs | Ordner `unbekannt-<ip>` – Zertifikat war gültig, IP nicht hinterlegt → `client-ip` |

Automatisch (Timer `logserver-wartung`, stündlich): laufende Tagesdateien append-only, abgeschlossene Tage komprimieren und versiegeln, nach `LOG_RETENTION_DAYS` löschen (die Löschung steht in der Kette), Platz und stille Clients (> 24 h ohne Meldung) prüfen – Auffälligkeiten erscheinen als `auth.crit`/`auth.warning` im eigenen Protokoll und unter *Sicherheit*.

**Abweichung in der Siegelkette = Sicherheitsvorfall:** Log-Server nicht neu starten, Befund sichern (`/var/log/remote/.siegel/kette.txt`, betroffene Dateien, `sudo ausearch -k logserver-loeschen -k logserver-chattr -k logserver-pki`), ISB informieren.

Löschfrist ändern: `LOG_RETENTION_DAYS` in `/root/logserver-install.conf`, dann `sudo ./log-server/logserver-install.sh --update`. Eine Datei vor Ablauf löschen (z. B. Löschanspruch) geht nur bewusst: `chattr -i`, löschen, im Protokoll begründen – die Kette meldet die Datei danach als fehlend.

## Bezug zur Prüfliste OpenBao (BSI, Schutzbedarf sehr hoch)

* **Punkt 7 – manipulationssichere, abgesetzte Protokollierung:** erfüllt mit diesem Log-Server (OpenBao-Audit-Log, Container- und Systemprotokolle der Werkbank gehen per TLS auf ein separates System, dort append-only, versiegelt, auditd-überwacht).
* **Punkt 9 – Abweichungen:** „kein zentraler Log-Server“ entfällt als Abweichung, sobald die Werkbank angebunden ist. Restrisiken siehe oben.

## Dateien

| Pfad | Zweck |
|---|---|
| `log-server/logserver-install.sh` | Installation/Update |
| `log-server/logserver-ctl` → `/usr/local/sbin/logserver-ctl` | Verwaltung |
| `log-server/files/rsyslog-logserver.conf` | Vorlage für `/etc/rsyslog.conf` (wird von `logserver-ctl` erzeugt) |
| `log-server/files/audit-logserver.rules` | zusätzliche auditd-Regeln (in `90-bsi.rules` vor `-e 2`) |
| `frontend/public/agent/werkbank-log-client.sh` | Client für alle Server, Download unter `https://<werkbank>/agent/` |
| `/etc/logserver/` | `logserver.env`, `clients.tsv`, `clients.json` (IP → Name) |
| `/etc/pki/logserver/` | Log-CA, Server-Zertifikat, ausgestellte Zertifikate |
| `/var/log/remote/<client>/` | Protokolle; `.siegel/kette.txt` = Hash-Kette |
