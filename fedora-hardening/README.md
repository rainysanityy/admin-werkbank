# Server-Härtung AlmaLinux 10 / Fedora (BSI IT-Grundschutz / NIST SP 800-53)

Der Ordnername `fedora-hardening/` bleibt aus Kompatibilitätsgründen; Zielsystem ist **AlmaLinux 10** (RHEL-10-Familie, EPEL nur für `age`). Fedora 41+ wird übergangsweise weiter unterstützt, bis alle Server umgezogen sind.

Zwei gleichwertige Wege – **Ansible** (empfohlen für mehrere Server, wiederholbar, `--check`-fähig) oder **Bash** (Einzelserver). Beide verwenden dieselben Konfigurationsdateien aus `files/`.

## Voraussetzungen

* AlmaLinux 10 (Minimal), Fedora 41+ wird übergangsweise noch unterstützt, Minimalinstallation, Partitionierung mit **LUKS2-Verschlüsselung** für `/srv` (Daten, Backups) und separaten Mountpoints `/var/log`, `/var/log/audit`, `/home` (empfohlen, BSI SYS.1.3).
* Mindestens **ein personalisiertes Admin-Konto mit hinterlegtem SSH-Public-Key** (`~/.ssh/authorized_keys`). Ohne Key wird die SSH-Härtung automatisch übersprungen (Aussperrschutz).
* Konsolenzugang (iLO/iDRAC/VM-Konsole) für den Notfall.

## Variante A – Ansible

```bash
cd fedora-hardening/ansible
ansible-galaxy collection install -r requirements.yml
cp inventory.example.ini inventory.ini        # Hosts eintragen
vi group_vars/all.yml                         # wb_admin_cidr, wb_admin_users, NTP
ansible-playbook -i inventory.ini site.yml --check --diff   # Trockenlauf
ansible-playbook -i inventory.ini site.yml
```

## Variante B – Bash

```bash
sudo ADMIN_USERS="max.admin" \
     NTP_SERVERS="11.192.113.138 158.32.128.47" \
     ./scripts/harden.sh
# optional: LOG_SERVER=10.10.0.5:514 (zentrale Protokolle), SHELL_TIMEOUT=900
sudo ./scripts/verify.sh            # Compliance-Nachweis (Exit-Code = Abweichungen, "SKIP" = bewusst nicht umgesetzt)
sudo systemctl reboot               # Audit-Regeln (immutable), tmp.mount, Kernelparameter
```

## Umgesetzte Maßnahmen

| Bereich | Maßnahme | BSI-Baustein | NIST 800-53 |
|---|---|---|---|
| SELinux | `enforcing`/`targeted`, restriktive Container-Booleans, `deny_ptrace` | SYS.1.3 | AC-3, AC-6 |
| SSH | nur Public Key, kein Root, `AllowGroups sshusers`, TR-02102-4-Algorithmen, Banner, Forwarding aus | SYS.1.3, OPS.1.2.5 | AC-17, IA-2, SC-8 |
| Firewall | firewalld/nftables, Zone `werkbank` Target DROP, SSH mit Rate-Limit (10/min) aus allen Netzen oder nur aus `ADMIN_CIDR`, 443→8443 | NET.3.2, SYS.1.1 | SC-7, CM-7 |
| Kernel | sysctl (ASLR, kptr/dmesg restrict, BPF, Redirects, rp_filter, SYN-Cookies), Core-Dumps aus, Modul-Blacklist | SYS.1.3 | SC-5, SI-16 |
| Dateisysteme | `/tmp`, `/dev/shm` mit `nosuid,nodev,noexec` | SYS.1.3 | CM-6 |
| Konten | pwquality, faillock (5 Versuche), UMASK 027, YESCRYPT, sudo-I/O-Logging, Root gesperrt | ORP.4 | AC-2, AC-7, IA-5 |
| Protokollierung | auditd (Identitäten, Privilegien, Module, Zeit, Container, Werkbank-Secrets, immutable), journald persistent + FSS-Siegel | OPS.1.1.5 | AU-2, AU-9, AU-12 |
| Updates | dnf(5)-automatic: Sicherheitsupdates automatisch, Neustart bei Bedarf | OPS.1.1.3 | SI-2 |
| Integrität | AIDE-Datenbank, Prüfung täglich und nach jedem Paketupdate; Abgleich übernimmt nur per `rpm -V` bestätigte Änderungen signierter Pakete (`aide-abgleich`, Protokoll `/var/log/aide-abgleich/`) | SYS.1.1, SYS.1.3, DER.1 | SI-7 |
| Zeit | chrony mit internen Quellen | OPS.1.1.5 | AU-8 |
| Kryptografie | systemweite Crypto-Policy `BSI` (falls verfügbar) sonst `DEFAULT:NO-SHA1`, ab AlmaLinux/RHEL 10 `DEFAULT` (dort schon ohne SHA-1-Signaturen) | CON.1 | SC-13 |
| Container | **rootless Podman** (aus den AlmaLinux-Paketquellen, kein Daemon) unter Dienstkonto `werkbank` (nologin), jeder Container als systemd-Benutzerdienst (Quadlet), kein rootful Podman-Socket, SELinux-Trennung der Container (`container_t`, Volumes mit `:z`), pasta-Netz, Proxy-Ports per systemd-Socket (echte Client-IP), Protokolle ins Journal | SYS.1.6 | CM-7, AC-6 |
| Backup | systemd-Timer 02:15, age-verschlüsselt, Rotation | CON.3 | CP-9, SC-28 |
| Sitzungen | inaktive Shells nach 15 min abmelden (`TMOUT`, `SHELL_TIMEOUT`), Strg+Alt+Entf gesperrt, Anmeldehinweis auch lokal (`/etc/issue`) | SYS.1.1 | AC-8, AC-12 |
| cron/at & Dateirechte | `cron.allow`/`at.allow` nur root, `crontab`/cron-Verzeichnisse, `sshd_config`, `grub.cfg` nur root, `/etc/shadow` 0000 | SYS.1.3 | AC-6, CM-6 |
| Bootparameter | `slab_nomerge init_on_alloc=1 init_on_free=1 page_alloc.shuffle=1 randomize_kstack_offset=on vsyscall=none debugfs=off` u. a. per `grubby` (`BOOT_ARGS` in `harden.sh`), Neustart nötig; nicht unter WSL | SYS.1.3 | SI-16, CM-6 |
| Kernel (erweitert) | `vm.mmap_min_addr=65536`, `kernel.io_uring_disabled=2`, `arp_ignore/arp_announce`, `vm.unprivileged_userfaultfd=0` | SYS.1.3 | SC-39 |
| Pakete | `gpgcheck`, `localpkg_gpgcheck`, `repo_gpgcheck` je Repo erzwungen | OPS.1.1.3 | SI-7, CM-14 |
| Konten (erweitert) | `su` nur für `wheel` (pam_wheel), Kennwort-Historie 5, System-Konten mit `nologin`, `/home/*` ohne Rechte für andere, `debug-shell` maskiert | ORP.4, SYS.1.3 | AC-6, IA-5 |
| Laufende Prüfung | `verify.sh`: Bereich *Dateien* (world-writable, Sticky-Bit, herrenlos, SUID), SSH-Details, `unconfined_service_t`, sudo NOPASSWD, `.rhosts`/`.netrc`; `security-report.sh`: Container-Laufzeit, TLS 8443, offene Ports, Backup | DER.1 | CA-7 |
| Zentrale Protokolle (optional) | `LOG_SERVER=host:port` → rsyslog leitet per TCP weiter (1 GB Puffer bei Ausfall) | OPS.1.1.5 | AU-4, AU-9(2) |
| Heap-Härtung | GrapheneOS **hardened_malloc** (feste Quelle in `files/hardened_malloc`, Bau ohne bleibende Compiler) je Dienst per systemd-Drop-in für `sshd`, `chronyd`, `rsyslog`, `nginx`, `keepalived`, `patroni`, Wazuh; in den Container-Images eingebaut; `vm.max_map_count=1048576`; Dienste, die damit nicht starten, werden mit Begründung ausgenommen (`hardened-malloc.sh`, `HARDENED_MALLOC=no` schaltet ab) | SYS.1.3 | SI-16 |
| Anwendungskontrolle | **fapolicyd**: nur Programme, Bibliotheken und Skripte aus signierten Paketen oder der Vertrauensliste (`/usr/local`, `/opt`, Anwendungsordner); Start im Beobachtungsmodus, scharf mit `sudo anwendungskontrolle erzwingen` (`anwendungskontrolle.sh`, `ANWENDUNGSKONTROLLE=beobachten/erzwingen/aus`) | SYS.1.3.A10, OPS.1.1.4 | CM-7(5), SI-7 |
| Honeypot (Honeytoken) | Datei mit scheinbar altem Notfallzugang unter `/root`, auditd meldet jeden Lesezugriff (Schlüssel `werkbank-koeder`), der Patch-Agent schickt ihn als Alarm an die Werkbank; Anmeldeversuche mit dem Honeypot-Konto ebenso (`koeder.sh`, `KOEDER=no` schaltet ab) | DER.1, OPS.1.1.5 | SI-4(24), SC-26 |
| Geheimnisse | `secrets/` der Anwendung mit **systemd-creds** verschlüsselt (TPM 2.0 + Host-Schlüssel), beim Start nach `/run` (tmpfs) entschlüsselt, Änderungen sofort neu verschlüsselt, age-Notfallkopie (`geheimnisse.sh`, nur mit TPM/vTPM) | CON.1, SYS.1.1 | SC-28, SC-12 |

## Bewusst nicht umgesetzt (mit Begründung)

`verify.sh` und **Einstellungen → Härtung** führen diese Punkte als **„nicht umgesetzt“** (Status `skip`) mit Begründung und Kompensation – sie zählen nicht als Abweichung. Wird eine Maßnahme nachgerüstet (z. B. GRUB-Passwort, Secure Boot, USBGuard), erkennt die Prüfung das und zeigt sie als erfüllt.

| Maßnahme | Begründung / Kompensation |
|---|---|
| GRUB-Passwort | wird interaktiv vergeben (`sudo grub2-setpassword`), gehört nicht ins Skript; Schutz nur bei Konsolenzugriff |
| Eigene Partitionen `/var`, `/var/log`, `/var/log/audit`, `/home` | nur bei der Installation; Kompensation: journald-Limits, auditd begrenzt seine Protokolle auf höchstens 3 GB, Plattenplatz-Prüfung |
| Festplattenverschlüsselung (LUKS) | nur bei der Installation, verhindert unbeaufsichtigte Neustarts; Hypervisor/Storage verschlüsselt, Vault und Backups zusätzlich verschlüsselt |
| Secure Boot | nur in Firmware/Hypervisor aktivierbar; AIDE und signierte Pakete |
| `kernel.modules_disabled` | blockiert Netz-/Container-Module und Treiber nach Updates bis zum Neustart; Modul-Sperrliste, SELinux |
| FIPS-Modus | vom BSI nicht gefordert, Crypto-Policy BSI genügt; würde Container-Kryptografie einschränken |
| Virenschutz (ClamAV) | keine Nutzer-Dateiablage/E-Mail (OPS.1.1.4 nach Bedarf); SELinux, noexec, AIDE, signierte Pakete |
| fail2ban | SSH nur per Schlüssel, MaxAuthTries 3, Rate-Limit/Admin-Netz; Keycloak-Brute-Force-Schutz |
| USBGuard | USB-Massenspeicher per Kernelmodul gesperrt; würde im Notfall die Konsolen-Tastatur blockieren |
| IPv6 abschalten | localhost-Dienste brauchen `::1`; firewalld filtert IPv6 gleich, RA/Redirects aus |
| SSH-Zweitfaktor erzwingen | FIDO2-Schlüssel (`ed25519-sk`) zugelassen und erkannt; nicht erzwungen, damit der Notfallzugang bleibt |
| Passwort-Ablaufdatum | ORP.4 / NIST 800-63B: kein anlassloser Wechsel |
| SELinux-MCS je Container | mit Podman umgesetzt (`container_t` + eigene MCS-Kategorien); zusätzlich User-Namespace, ReadOnly, alle Capabilities entzogen, NoNewPrivileges |
| User-Namespaces sperren | rootless Podman braucht sie; SELinux, cap_drop ALL, no-new-privileges, userfaultfd aus |
| Zentraler Log-Server | nur wenn `LOG_SERVER` gesetzt; sonst lokal versiegelt (FSS, auditd immutable, Hashkette) und im Backup |

## Wichtige Hinweise

* **Audit-Regeln sind immutable** (`-e 2`): Änderungen werden erst nach Neustart wirksam.
* **FSS-Schlüssel** des Journals liegt nach der Härtung in `/root/journal-fss-verification-key.txt` → offline sichern, dann Datei löschen.
* **Cockpit** ist deaktiviert. Falls benötigt: nur aus dem Admin-Netz freigeben (Rich Rule) und MFA nutzen.
* **Rootless Podman & Ports < 1024**: nicht über `ip_unprivileged_port_start` absenken, sondern firewalld-Forward-Ports nutzen (bereits konfiguriert).
* Ausnahmen/Abweichungen sind im Infosicherheitskonzept zu dokumentieren (Risikoakzeptanz).

## Proxy und Zeitserver

Ohne direkten Internetzugang: `PROXY_URL=http://<proxy>:<port>` (optional `NO_PROXY_EXTRA=.firma.local,10.0.0.0/8`). Die Härtung setzt den Proxy für dnf (`/etc/dnf/dnf.conf`), Shells (`/etc/profile.d/90-proxy.sh`), git (`/etc/gitconfig`) und Podman des Dienstkontos (`~/.config/environment.d/90-proxy.conf`, Image-Download); Builds erhalten ihn als Build-Argument. Laufende Container bekommen keinen Proxy. Interne Zeitquellen: Standard sind die internen Zeitserver `11.192.113.138` und `158.32.128.47`; andere mit `NTP_SERVERS="ntp1 ntp2"`, `NTP_SERVERS=oeffentlich` behält den Pool der Distribution.

**SSL-Inspection:** Bricht der Proxy HTTPS auf und stellt dabei Zertifikate mit RSA 2048 aus, lehnt die BSI-Kryptorichtlinie (RSA ≥ 3072) sie ab („EE certificate key too weak“). Bevorzugt: Container- und Paket-Quellen (registry-1.docker.io, auth.docker.io, production.cloudflare.docker.com, quay.io, gcr.io, registry.npmjs.org, dl-cdn.alpinelinux.org, AlmaLinux- und EPEL-Spiegel) von der Inspection ausnehmen. Alternativ `CRYPTO_MIN_RSA=2048` – senkt nur die RSA-/DH-Mindestlänge (Unterrichtlinie `BSI:WBRSA`) und ist als Abweichung zu dokumentieren.

## Betrieb unter WSL2 (Test-/Schulungsumgebung)

`harden.sh` und `verify.sh` erkennen Fedora unter WSL2 automatisch. Alles, was der WSL-Kernel bereitstellt, wird wie auf
einem echten Server umgesetzt (SSH, firewalld-Zone `werkbank`, sysctl, `/tmp`/`/dev/shm`, journald mit Seal, dnf-automatic,
AIDE, chrony, Konten/sudo, rootless Podman unter `werkbank`).

| Kontrolle | WSL2 |
|---|---|
| SELinux enforcing, Booleans | **N/A** – WSL-Kernel ohne SELinux; `/etc/selinux/config` steht trotzdem auf `enforcing` |
| auditd, Audit-Regeln, immutable | **N/A** – WSL-Kernel ohne Audit-Subsystem; Regeln liegen in `/etc/audit/rules.d/` |
| USB-Storage | geprüft wird die modprobe-Sperre (WSL hat keinen direkten USB-Zugriff) |
| SSH ohne `authorized_keys` | Härtung wird trotzdem angewendet (kein Aussperr-Risiko, `wsl` öffnet immer eine Konsole) |
| Ports 80/443 | `net.ipv4.ip_unprivileged_port_start=80`, weil die localhost-Weiterleitung von Windows die firewalld-Portumleitung umgeht |
| `ADMIN_CIDR` | Standard `172.16.0.0/12` (WSL-NAT) |

Ablauf: `sudo ADMIN_USERS="$USER" fedora-hardening/scripts/harden.sh` → in PowerShell `wsl --shutdown` → WSL neu öffnen →
`sudo fedora-hardening/scripts/verify.sh` → als Dienstkonto `werkbank` die Werkbank installieren (siehe README im Hauptordner).

Hinweise: Alle WSL-Distributionen teilen sich einen Kernel – sysctl-Werte wie `net.ipv4.ip_forward=0` wirken auch in
anderen Distributionen (z. B. Docker Desktop). Ressourcenlimits für rootless Container brauchen cgroup v2; falls `harden.sh`
davor warnt, in `%UserProfile%\.wslconfig` unter `[wsl2]` die Zeile `kernelCommandLine = cgroup_no_v1=all` ergänzen.

## Anwendungskontrolle, Honeypot, Geheimnisse

**Anwendungskontrolle (fapolicyd).** `harden.sh` richtet fapolicyd im **Beobachtungsmodus** ein: nichts wird gesperrt, jede Sperre, die es im scharfen Modus gäbe, steht im Journal. Nach einigen Tagen Normalbetrieb (inkl. Updates und Sicherung):

```bash
sudo anwendungskontrolle bericht                        # was wäre gesperrt worden (nach Programm/Datei)
sudo anwendungskontrolle vertrauen /pfad/zum/werkzeug   # bei Bedarf dauerhaft vertrauen
sudo anwendungskontrolle erzwingen                      # scharf (verweigert, solange es in 7 Tagen Verstöße gab)
sudo anwendungskontrolle beobachten                     # zurück, falls etwas klemmt
```

Pakete aus dnf vertraut fapolicyd über die RPM-Datenbank. Eigene Programme (hardened_malloc, etcd, Patroni, `/usr/local/sbin/*`) stehen in `/etc/fapolicyd/trust.d/werkbank`; die Installer bauen diese Liste nach jeder Änderung neu (`anwendungskontrolle vertrauen`). Container laufen auf overlay-Dateisystemen, die fapolicyd nicht überwacht – dort wirken SELinux, read-only-Images und no-new-privileges.

**Honeypot-Datei.** `/root/zugang-sicherung-alt.txt` enthält einen erfundenen Zugang (`svc-sicherung`). Niemand braucht die Datei; jeder Lesezugriff (außer durch AIDE) ist ein starkes Signal für einen Angreifer, der nach Zugangsdaten sucht. Die Audit-Regeln sind nach der Härtung unveränderlich (`-e 2`) – eine neu eingerichtete Regel greift erst nach dem nächsten Neustart (`verify.sh` zeigt solange WARN). Weitere Honeypots (Vault-Einträge, Konten) legen Admins in der Werkbank unter *Sicherheit → Honeypot* an.

**Geheimnisse mit TPM.** Hat die VM ein TPM 2.0 (VMware: *vTPM hinzufügen*, setzt einen Key Provider voraus), liegen die Dateien in `secrets/` nur noch verschlüsselt auf der Platte und damit auch in jeder VM-Sicherung:

```bash
sudo geheimnisse einrichten werkbank /srv/werkbank/app/secrets werkbank --notfall age1…   # Werkbank
sudo geheimnisse einrichten srp /srv/srp/app/secrets srp --notfall age1…                  # Portal
sudo geheimnisse status
```

Der Ordner wird ein Verweis auf `/run/geheimnisse/<name>` (tmpfs, nur für das Dienstkonto); `geheimnisse@<name>.service` entschlüsselt beim Start vor den Containern, ein Pfad-Auslöser verschlüsselt Änderungen sofort neu. Die **Notfallkopie** (`/var/lib/geheimnisse/<name>/notfall.tar.age`) braucht den privaten age-Schlüssel (offline): `sudo geheimnisse notfall <name> notfall.tar.age schluessel.txt`, falls das TPM wegfällt. Zurück zum Klartext-Ordner: `sudo geheimnisse zuruecknehmen <name>`.

## Cockpit (optional)

`COCKPIT=yes` gibt die Cockpit-Weboberfläche auf Port 9090 frei (nur TLS, Anmeldung per PAM mit lokalem Konto, `root` gesperrt, faillock). Standard ist aus: `cockpit.socket` wird deaktiviert, der Port bleibt zu. `COCKPIT_CIDR=10.10.0.0/24` beschränkt den Zugriff optional auf ein Netz. `verify.sh` liest die Einstellung aus `hardening.env`.

## AIDE nach Updates (`aide-abgleich`)

Nach Paketupdates meldet AIDE die neuen Programmdateien als verändert. `/usr/local/sbin/aide-abgleich`
(eingerichtet von `harden.sh` bzw. `scripts/install-aide-abgleich.sh`) läuft täglich und nach jeder
Paketinstallation (`aide-nach-update.path` beobachtet die rpm-Datenbank, wartet bis dnf/rpm fertig sind) und
übernimmt den neuen Stand nur, wenn **jede** gemeldete Änderung erklärbar ist:

| Änderung | wird übernommen, wenn … |
|---|---|
| Datei geändert/neu | sie zu einem seit dem letzten Stand installierten, **signierten** Paket gehört und `rpm -V` Inhalt, Größe, Rechte und Eigentümer bestätigt (Dateien ohne festen Paketinhalt, z. B. `%config` mit `%verify(not md5)` oder `%ghost`, zählen nicht) |
| von Paketskripten erzeugt | ld.so.cache, depmod, hwdb, Caches, alternatives, `.rpmnew`; initramfs/Bootloader, CA-Liste, SELinux- und Krypto-Richtlinie nur, wenn das zuständige Paket gerade aktualisiert wurde |
| Verzeichnis | es zu einem installierten Paket gehört und nicht für alle beschreibbar ist |
| entfernt | die Datei zu keinem installierten Paket mehr gehört |
| eigene Skripte | die Werkbank-Installation sie eingespielt und dabei die SHA-256 festgehalten hat (`aide-abgleich --eigene`) |

`/etc/passwd`, `shadow`, `group`, `gshadow` und `sudoers` werden nie automatisch übernommen. Bleibt auch nur
eine Änderung unerklärt, wird **nichts** übernommen: Die Härtung zeigt eine Warnung mit Beispielen und dem
Protokollpfad. Nach eigener Kontrolle: `sudo aide-abgleich --uebernehmen` (zeigt die Liste, fragt nach,
protokolliert wer). Status: `sudo aide-abgleich --status`. Protokolle (180 Tage, nur root) unter
`/var/log/aide-abgleich/`, Zusammenfassung im Journal (`journalctl -t aide-abgleich`) und damit auch auf dem
Log-Server.
