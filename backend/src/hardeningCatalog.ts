/**
 * Erläuterungen zu den Härtungsprüfungen (verify.sh / security-report.sh und Anwendungsprüfungen):
 * Bezug (BSI IT-Grundschutz bzw. TR-02102, CIS), warum die Prüfung wichtig ist und wie man eine Abweichung behebt.
 * Liegt bewusst in der Werkbank und nicht im Bericht: gilt sofort für alle Server, auch mit älterem Agent.
 * Zuordnung über den Titel der Prüfung (erster Treffer gilt).
 * Kopie: frontend/src/api/hardeningCatalog.ts (Demo-Modus) – beide gleich halten (Test prüft das).
 */
import type { HardeningCheck } from './routes/hardening.js';

export interface CheckInfo { ref: string; why: string; fix: string }
interface Rule extends CheckInfo { re: RegExp; section?: string }

const REHARDEN = 'Härtung erneut anwenden: sudo ./harden.sh (aus fedora-hardening/scripts), danach sudo ./verify.sh';
const SSHD = (opt: string, val: string) =>
  `In /etc/ssh/sshd_config.d/00-bsi-hardening.conf „${opt} ${val}“ setzen, prüfen mit sudo sshd -t, dann sudo systemctl reload sshd. Wirksamer Wert: sudo sshd -T | grep -i ${opt.toLowerCase()}`;

/** Wie SSHD, aber ohne Werkbank-Härtung: beliebige Drop-in-Datei, Dienst heißt je nach System ssh oder sshd. */
const SSHG = (opt: string, val: string) =>
  `„${opt} ${val}“ in eine Datei unter /etc/ssh/sshd_config.d/ (z. B. 00-hardening.conf, muss vor anderen Dateien liegen; ältere Systeme: /etc/ssh/sshd_config), prüfen mit sudo sshd -t, dann sudo systemctl reload sshd (Debian/Ubuntu: ssh). Wirksamer Wert: sudo sshd -T | grep -i ${opt.toLowerCase()}`;

const RULES: Rule[] = [
  // ------------------------------------------------------------------ Prüfskript für alle Linux-Server (werkbank-security-check, ohne harden.sh)
  // Behebungen hier bewusst distributionsneutral (Fedora/RHEL, Ubuntu/Debian, SUSE).
  { re: /^Betriebssystem$/, section: 'System', ref: 'SYS.1.3.A6, OPS.1.1.3', why: 'Nur Versionen mit Herstellerunterstützung bekommen Sicherheitsupdates.', fix: 'Support-Ende der Version prüfen und rechtzeitig auf eine unterstützte Version wechseln.' },
  { re: /^Ausführung als root$/, ref: 'SYS.1.3', why: 'Ohne root lassen sich SSH-Konfiguration, Kennwort-Datei und sudo-Regeln nicht prüfen.', fix: 'Agent als root einrichten (Schnellbefehl „Patch-Agent installieren“ in SSH).' },
  { re: /^SSH-Server$|^SSH-Konfiguration$|^sshd -T$/, ref: 'SYS.1.3.A8', why: 'Die wirksame SSH-Konfiguration ist nur mit sshd -T vollständig (inkl. Standardwerte).', fix: 'Als root ausführen; sudo sshd -T muss ohne Fehler laufen (fehlende Host-Schlüssel: sudo ssh-keygen -A).' },
  { re: /^Root-Anmeldung gesperrt$/, ref: 'SYS.1.3.A8, SYS.1.1.A2', why: 'Direkte root-Anmeldung verhindert die Zuordnung von Aktionen zu Personen und ist das häufigste Ziel von Passwort-Angriffen.', fix: SSHG('PermitRootLogin', 'no') },
  { re: /^Kennwort-Anmeldung aus$/, ref: 'SYS.1.3.A8, TR-02102-4', why: 'Nur Schlüssel-Anmeldung schützt vor Passwort-Raten und abgegriffenen Kennwörtern.', fix: SSHG('PasswordAuthentication', 'no') + ' – vorher eigenen Schlüssel testen!' },
  { re: /^Keyboard-Interactive aus$/, ref: 'SYS.1.3.A8', why: 'Keyboard-Interactive ist ein zweiter Weg zur Passwort-Anmeldung über PAM.', fix: SSHG('KbdInteractiveAuthentication', 'no') },
  { re: /^Leere Kennwörter verboten$/, ref: 'SYS.1.3.A8, ORP.4', why: 'Konten ohne Kennwort dürfen sich nie anmelden können.', fix: SSHG('PermitEmptyPasswords', 'no') },
  { re: /^X11-Weiterleitung aus$/, ref: 'SYS.1.3.A8, SYS.1.1.A6', why: 'Server brauchen keine grafische Weiterleitung; sie öffnet einen Rückkanal zum Client.', fix: SSHG('X11Forwarding', 'no') },
  { re: /^MaxAuthTries ≤/, ref: 'SYS.1.3.A8', why: 'Begrenzt die Anmeldeversuche je Verbindung und bremst Raten.', fix: SSHG('MaxAuthTries', '3') },
  { re: /^LoginGraceTime ≤/, ref: 'SYS.1.3.A8', why: 'Halb offene Anmeldungen binden Ressourcen; kurze Frist erschwert Angriffe auf die Anmeldung.', fix: SSHG('LoginGraceTime', '60') },
  { re: /^Leerlauf-Trennung$/, ref: 'SYS.1.3.A8, SYS.1.1.A2', why: 'Vergessene, offene Sitzungen werden nach Inaktivität getrennt.', fix: SSHG('ClientAliveInterval', '300') + ' (dazu ClientAliveCountMax 3)' },
  { re: /^Keine schwachen Algorithmen/, ref: 'TR-02102-4', why: 'CBC-Modi, SHA-1, MD5 und kleine DH-Gruppen gelten nach BSI TR-02102-4 nicht mehr als sicher.', fix: 'In einer Datei unter /etc/ssh/sshd_config.d/ Ciphers, MACs und KexAlgorithms nach TR-02102-4 setzen (z. B. aes256-gcm@openssh.com,aes128-gcm@openssh.com,chacha20-poly1305@openssh.com / hmac-sha2-512-etm@openssh.com,hmac-sha2-256-etm@openssh.com / curve25519-sha256,ecdh-sha2-nistp384). Fedora/RHEL: alternativ sudo update-crypto-policies --set FUTURE' },
  { re: /^Anmeldung auf Benutzer\/Gruppen beschränkt$/, ref: 'SYS.1.3.A8, ORP.4', why: 'Nur ausdrücklich berechtigte Konten dürfen sich per SSH anmelden (Positivliste).', fix: 'Gruppe anlegen und berechtigen: sudo groupadd -f sshusers; sudo usermod -aG sshusers <konto>; dann ' + SSHG('AllowGroups', 'sshusers') },
  { re: /^Paketfilter aktiv$/, ref: 'SYS.1.1.A6, NET.3.2', why: 'Ohne Paketfilter sind alle lauschenden Dienste aus dem Netz erreichbar.', fix: 'Fedora/RHEL: sudo systemctl enable --now firewalld · Ubuntu/Debian: sudo ufw allow OpenSSH && sudo ufw enable – vorher SSH freigeben!' },
  { re: /^((?:net|kernel|fs)\.[\w.]+) = (\S+)$/, ref: 'SYS.1.3.A17, NET.3.2', why: 'Kernel-Parameter gegen Ausspähen (Adressen, dmesg), Spoofing, ICMP-Redirects, Source-Routing, SYN-Flut und Link-Angriffe.', fix: 'Sofort: sudo sysctl -w $1=$2 · dauerhaft: echo "$1 = $2" | sudo tee -a /etc/sysctl.d/90-hardening.conf && sudo sysctl --system' },
  { re: /^Reverse-Path-Filter$/, ref: 'NET.3.2', why: 'Verwirft Pakete mit gefälschter Absenderadresse (Spoofing).', fix: 'echo "net.ipv4.conf.all.rp_filter = 1" | sudo tee -a /etc/sysctl.d/90-hardening.conf && sudo sysctl --system' },
  { re: /^IP-Weiterleitung$/, ref: 'NET.3.2', why: 'Ein Server, der Pakete weiterleitet, kann als Router zwischen Netzen missbraucht werden; bei Docker/Router aber nötig.', fix: 'Wenn nicht gebraucht: net.ipv4.ip_forward = 0 in /etc/sysctl.d/90-hardening.conf' },
  { re: /^Offene Ports/, ref: 'SYS.1.1.A6', why: 'Jeder von außen erreichbare Dienst ist Angriffsfläche.', fix: 'Anzeigen: sudo ss -tlnup; Nicht benötigte Dienste: sudo systemctl disable --now <dienst>' },
  { re: /^Automatische Sicherheitsupdates$/, ref: 'OPS.1.1.3.A15, SYS.1.3.A6', why: 'Sicherheitsupdates werden zeitnah eingespielt, auch wenn niemand daran denkt.', fix: 'Fedora/RHEL: sudo dnf install dnf-automatic, in /etc/dnf/automatic.conf upgrade_type = security, sudo systemctl enable --now dnf-automatic.timer · Ubuntu/Debian: sudo apt install unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades' },
  { re: /^Kein Neustart offen$/, ref: 'OPS.1.1.3', why: 'Neuer Kernel und neue Bibliotheken wirken erst nach dem Neustart.', fix: 'Zu einem passenden Zeitpunkt neu starten (Wartungsfenster unter Uptime planen). Grund: Fedora/RHEL sudo dnf needs-restarting -r · Debian/Ubuntu cat /var/run/reboot-required.pkgs' },
  { re: /^auditd läuft$/, ref: 'OPS.1.1.5, SYS.1.1.A10', why: 'auditd protokolliert sicherheitsrelevante Ereignisse (Anmeldungen, Rechteänderungen, sudo) manipulationsarm.', fix: 'Fedora/RHEL: sudo dnf install audit · Ubuntu/Debian: sudo apt install auditd; dann sudo systemctl enable --now auditd' },
  { re: /^Journal bleibt nach Neustart erhalten$/, ref: 'OPS.1.1.5', why: 'Ohne dauerhaftes Journal gehen Protokolle beim Neustart verloren.', fix: 'sudo mkdir -p /var/log/journal && sudo systemd-tmpfiles --create --prefix /var/log/journal && sudo systemctl restart systemd-journald' },
  { re: /^Keine Konten ohne Kennwort$/, ref: 'ORP.4, SYS.1.3.A2', why: 'Ein Konto ohne Kennwort ist ohne Anmeldung nutzbar.', fix: 'Konto sperren: sudo passwd -l <konto> oder Kennwort setzen' },
  { re: /^root-Kennwort gesperrt$/, ref: 'SYS.1.3.A2', why: 'Anmeldung als root nur über sudo mit persönlichem Konto – so bleibt nachvollziehbar, wer was getan hat.', fix: 'sudo passwd -l root (Notfallzugang vorher klären, z. B. Konsole des Hypervisors)' },
  { re: /^sudo nur mit Kennwort$/, ref: 'ORP.4, SYS.1.3.A2', why: 'sudo ohne Kennwort macht aus einer übernommenen Sitzung sofort root.', fix: 'Regeln finden: sudo grep -rn NOPASSWD /etc/sudoers /etc/sudoers.d/; mit sudo visudo -f <datei> entfernen' },
  { re: /^SELinux erzwingend$/, ref: 'SYS.1.3.A10', why: 'SELinux begrenzt, was ein übernommener Dienst auf dem System darf. Im Modus permissive wird nur protokolliert.', fix: 'sudo setenforce 1 und in /etc/selinux/config SELINUX=enforcing. Vorher abgelehnte Zugriffe prüfen: sudo ausearch -m avc -ts recent' },
  { re: /^AppArmor aktiv$|^SELinux\/AppArmor$/, ref: 'SYS.1.3.A10', why: 'Mandatory Access Control begrenzt, was ein übernommener Dienst darf.', fix: 'Ubuntu/Debian: sudo apt install apparmor apparmor-utils && sudo systemctl enable --now apparmor; Status: sudo aa-status · Fedora/RHEL: SELinux einschalten' },
  { re: /^\/tmp eigene Partition/, ref: 'SYS.1.3.A16', why: 'Mit noexec/nosuid lassen sich in /tmp abgelegte Programme nicht starten.', fix: 'sudo systemctl enable --now tmp.mount (tmpfs) oder /tmp in /etc/fstab mit nodev,nosuid,noexec einhängen' },
  { re: /^Uhrzeit synchronisiert$/, ref: 'OPS.1.1.5, SYS.1.1', why: 'Richtige Zeit ist Voraussetzung für Protokolle, Zertifikate und Kerberos/TOTP.', fix: 'sudo timedatectl set-ntp true; Status: timedatectl timesync-status bzw. chronyc tracking' },
  // ------------------------------------------------------------------ SELinux
  { re: /^SELinux enforcing/, ref: 'SYS.1.3.A10', why: 'SELinux begrenzt, was ein übernommener Dienst auf dem System darf (Mandatory Access Control). Im Modus permissive wird nur protokolliert, nicht verhindert.', fix: 'sudo setenforce 1 und in /etc/selinux/config SELINUX=enforcing. Abgelehnte Zugriffe vorher prüfen: sudo ausearch -m avc -ts recent' },
  { re: /^SELinux-Konfig persistent/, ref: 'SYS.1.3.A10', why: 'Ohne SELINUX=enforcing in der Konfiguration ist SELinux nach dem nächsten Neustart wieder abgeschaltet oder permissive.', fix: 'sudo sed -i "s/^SELINUX=.*/SELINUX=enforcing/" /etc/selinux/config' },
  { re: /Dienste ohne SELinux-Einschränkung/, ref: 'SYS.1.3.A10', why: 'Dienste in der Domäne unconfined_service_t laufen ohne SELinux-Regeln – ein Angriff auf sie ist nicht eingegrenzt.', fix: 'Betroffene Dienste (siehe Ist) mit passender SELinux-Policy betreiben oder als Container starten. Anzeigen: ps -eZ | grep unconfined_service_t' },
  { re: /container_manage_cgroup/, ref: 'SYS.1.6 / SYS.1.3.A10', why: 'Das Boolean erlaubt Containern, cgroups des Hosts zu verändern – nur für systemd in Containern nötig.', fix: 'sudo setsebool -P container_manage_cgroup off' },
  // ------------------------------------------------------------------ SSH (SYS.1.3.A8, TR-02102-4)
  { re: /^PermitRootLogin/, ref: 'SYS.1.3.A8, SYS.1.1.A2', why: 'Direkte root-Anmeldung verhindert die Zuordnung von Aktionen zu Personen und ist das häufigste Ziel von Passwort-Angriffen.', fix: SSHD('PermitRootLogin', 'no') },
  { re: /^PasswordAuthentication/, ref: 'SYS.1.3.A8, TR-02102-4', why: 'Nur Schlüssel-Anmeldung schützt vor Passwort-Raten und abgegriffenen Kennwörtern.', fix: SSHD('PasswordAuthentication', 'no') },
  { re: /^KbdInteractiveAuthentication/, ref: 'SYS.1.3.A8', why: 'Keyboard-Interactive ist ein zweiter Weg zur Passwort-Anmeldung und umgeht PasswordAuthentication no.', fix: SSHD('KbdInteractiveAuthentication', 'no') },
  { re: /^X11Forwarding/, ref: 'SYS.1.3.A8, SYS.1.1.A6', why: 'Server brauchen keine grafische Weiterleitung; sie öffnet einen Rückkanal zum Client.', fix: SSHD('X11Forwarding', 'no') },
  { re: /^AllowTcpForwarding/, ref: 'SYS.1.3.A8', why: 'Port-Weiterleitung macht den Server zum Tunnel in interne Netze an der Firewall vorbei.', fix: SSHD('AllowTcpForwarding', 'no') },
  { re: /^MaxAuthTries/, ref: 'SYS.1.3.A8', why: 'Begrenzt die Anmeldeversuche je Verbindung und bremst Raten.', fix: SSHD('MaxAuthTries', '3') },
  { re: /CBC-\/SHA1/, ref: 'TR-02102-4', why: 'CBC-Modi und SHA-1 gelten nach BSI TR-02102-4 nicht mehr als sicher.', fix: 'Ciphers/MACs/KexAlgorithms nach TR-02102-4 in /etc/ssh/sshd_config.d/00-bsi-hardening.conf setzen (harden.sh macht das). Prüfen: sudo sshd -T | grep -E "^(ciphers|macs|kexalgorithms)"' },
  { re: /^PermitEmptyPasswords/, ref: 'SYS.1.3.A8, ORP.4', why: 'Konten ohne Kennwort dürfen sich nie anmelden können.', fix: SSHD('PermitEmptyPasswords', 'no') },
  { re: /^AllowAgentForwarding/, ref: 'SYS.1.3.A8', why: 'Ein weitergeleiteter SSH-Agent kann auf dem Server von root missbraucht werden, um sich mit Ihren Schlüsseln weiter anzumelden.', fix: SSHD('AllowAgentForwarding', 'no') },
  { re: /^PermitUserEnvironment/, ref: 'SYS.1.3.A8', why: 'Nutzer könnten über ~/.ssh/environment z. B. LD_PRELOAD setzen und Einschränkungen umgehen.', fix: SSHD('PermitUserEnvironment', 'no') },
  { re: /^MaxSessions/, ref: 'SYS.1.3.A8', why: 'Begrenzt parallele Sitzungen je Verbindung (Missbrauch, Ressourcen).', fix: SSHD('MaxSessions', '4') },
  { re: /^LoginGraceTime/, ref: 'SYS.1.3.A8', why: 'Halb offene Anmeldungen binden Ressourcen; kurze Frist erschwert Angriffe auf die Anmeldung.', fix: SSHD('LoginGraceTime', '60') },
  { re: /Leerlauf-Trennung \(ClientAlive\)/, ref: 'SYS.1.3.A8, SYS.1.1.A2', why: 'Vergessene, offene Sitzungen werden nach Inaktivität getrennt.', fix: 'ClientAliveInterval 300 und ClientAliveCountMax 0–3 in /etc/ssh/sshd_config.d/00-bsi-hardening.conf, dann sudo systemctl reload sshd' },
  { re: /Gruppe sshusers/, ref: 'SYS.1.3.A8, ORP.4', why: 'Nur ausdrücklich berechtigte Konten dürfen sich per SSH anmelden (Positivliste).', fix: 'AllowGroups sshusers setzen und Admins aufnehmen: sudo usermod -aG sshusers <konto>' },
  { re: /^LogLevel VERBOSE/, ref: 'OPS.1.1.5, SYS.1.3.A8', why: 'Nur mit VERBOSE steht der Fingerabdruck des verwendeten Schlüssels im Log – nötig, um Anmeldungen Personen zuzuordnen.', fix: SSHD('LogLevel', 'VERBOSE') },
  { re: /Anmeldehinweis \(Banner\)/, ref: 'SYS.1.1', why: 'Rechtlicher Hinweis vor der Anmeldung (Nutzung nur für Berechtigte, Protokollierung).', fix: 'Text in /etc/issue.net, dann „Banner /etc/issue.net“ setzen und sshd neu laden' },
  { re: /RSA-Schlüssel >= 3072/, ref: 'TR-02102-1/-4', why: 'RSA unter 3072 Bit ist nach TR-02102 nicht mehr ausreichend.', fix: SSHD('RequiredRSASize', '3072') },
  { re: /HostbasedAuthentication/, ref: 'SYS.1.3.A8', why: 'Vertrauen auf Basis des Quell-Rechners (.rhosts) ist leicht zu fälschen.', fix: 'HostbasedAuthentication no und IgnoreRhosts yes setzen, sshd neu laden' },
  { re: /Tunnel\/GatewayPorts\/Kompression/, ref: 'SYS.1.3.A8', why: 'Tunnel und GatewayPorts öffnen Wege ins Netz; Kompression war Ursache früherer Angriffe.', fix: 'PermitTunnel no, GatewayPorts no, Compression no setzen, sshd neu laden' },
  { re: /^StrictModes/, ref: 'SYS.1.3.A8', why: 'sshd prüft Rechte von ~/.ssh und authorized_keys und lehnt beschreibbare Dateien ab.', fix: SSHD('StrictModes', 'yes') },
  { re: /Private Host-Schlüssel nur für root/, ref: 'SYS.1.3.A8, CON.1', why: 'Wer den privaten Host-Schlüssel lesen kann, kann sich als dieser Server ausgeben.', fix: 'sudo chmod 0600 /etc/ssh/ssh_host_*_key && sudo chown root:root /etc/ssh/ssh_host_*_key' },
  { re: /sshd_config nur für root/, ref: 'SYS.1.3.A8', why: 'Die SSH-Konfiguration verrät Einschränkungen und darf nur von root geändert werden.', fix: 'sudo chmod 0600 /etc/ssh/sshd_config' },
  { re: /SSH mit zweitem Faktor/, ref: 'SYS.1.1.A2, ORP.4.A21', why: 'Ein FIDO2-Hardwareschlüssel (sk-…) schützt auch, wenn der private Schlüssel kopiert wird.', fix: 'Neuen Schlüssel erzeugen: ssh-keygen -t ed25519-sk, öffentlichen Teil in ~/.ssh/authorized_keys, alte Software-Schlüssel entfernen' },
  { re: /Fehlgeschlagene SSH-Anmeldungen/, ref: 'OPS.1.1.5, DER.1', why: 'Viele Fehlversuche deuten auf Passwort-Raten oder falsch konfigurierte Automatisierung.', fix: 'Quellen ansehen: sudo journalctl -u sshd --since -24h | grep -E "Failed|Invalid user"; Details unter Sicherheit → Anmeldungen' },
  // ------------------------------------------------------------------ Firewall (NET.3.2 / SYS.1.1.A6)
  { re: /^firewalld aktiv/, ref: 'SYS.1.1.A6, NET.3.2', why: 'Ohne Paketfilter sind alle lauschenden Dienste aus dem Netz erreichbar.', fix: 'sudo systemctl enable --now firewalld' },
  { re: /^Default-Zone/, ref: 'NET.3.2', why: 'Eine eigene Zone mit festen Freigaben statt der Standardzone (public) verhindert unbeabsichtigte Öffnungen.', fix: 'sudo firewall-cmd --set-default-zone=werkbank (Zone legt harden.sh an)' },
  { re: /Zone-Target DROP/, ref: 'NET.3.2', why: 'Alles nicht Freigegebene wird verworfen (Default-Deny).', fix: 'sudo firewall-cmd --permanent --zone=werkbank --set-target=DROP && sudo firewall-cmd --reload' },
  { re: /SSH nicht als offener Dienst/, ref: 'NET.3.2, SYS.1.3.A8', why: 'SSH soll nur aus dem Admin-Netz bzw. mit Rate-Limit erreichbar sein, nicht für alle.', fix: 'sudo firewall-cmd --permanent --zone=werkbank --remove-service=ssh && sudo firewall-cmd --reload (Regel für das Admin-Netz setzt harden.sh)' },
  { re: /SSH \(alle Netze\) mit Rate-Limit/, ref: 'NET.3.2', why: 'Wenn SSH aus allen Netzen erreichbar ist, bremst ein Verbindungslimit Raten und Scans.', fix: REHARDEN },
  { re: /SSH nur aus dem Admin-Netz/, ref: 'NET.3.2, SYS.1.1.A6', why: 'SSH nur aus dem Netz der Administratorinnen und Administratoren verkleinert die Angriffsfläche.', fix: 'ADMIN_CIDR in /etc/werkbank/hardening.env setzen und harden.sh erneut ausführen' },
  { re: /Weiterleitung 443->8443/, ref: 'NET.3.2', why: 'Die Werkbank läuft ohne root auf 8443; Port 443 wird per Firewall weitergeleitet.', fix: 'sudo firewall-cmd --permanent --zone=werkbank --add-forward-port=port=443:proto=tcp:toport=8443 && sudo firewall-cmd --reload' },
  { re: /^Cockpit/, ref: 'SYS.1.1.A6', why: 'Die Web-Konsole ist ein zusätzlicher Admin-Zugang; nur bewusst, nur per TLS und ohne root.', fix: 'Freigabe über COCKPIT=yes/no in /etc/werkbank/hardening.env, dann harden.sh erneut ausführen' },
  { re: /^Offene TCP-Ports/, ref: 'SYS.1.1.A6', why: 'Jeder lauschende Dienst ist Angriffsfläche; nicht benötigte Dienste abschalten.', fix: 'Anzeigen: sudo ss -ltnp; nicht benötigte Dienste: sudo systemctl disable --now <dienst>' },
  { re: /TLS 1\.0\/1\.1(?!.*Log-Empfang)/, ref: 'TR-02102-2', why: 'TLS 1.0 und 1.1 sind nach TR-02102-2 nicht mehr zulässig.', fix: 'Im Proxy nur TLSv1.2/TLSv1.3 zulassen (ssl_protocols); die Werkbank-Vorlage tut das' },
  { re: /TLS-Zertifikat der Werkbank/, ref: 'CON.1, APP.3.2', why: 'Ein abgelaufenes Zertifikat sperrt alle Nutzer aus und verleitet zum Wegklicken von Warnungen.', fix: 'Neues Zertifikat unter Einstellungen → Zertifikat hochladen' },
  // ------------------------------------------------------------------ Kernel (SYS.1.3.A17)
  { re: /^sysctl kernel\.(kptr_restrict|dmesg_restrict|perf_event_paranoid|yama)/, ref: 'SYS.1.3.A14, SYS.1.3.A17', why: 'Verhindert, dass Kernel-Adressen und Prozessdaten ausgespäht werden (Hilfe für Exploits).', fix: 'Wert in /etc/sysctl.d/90-bsi-hardening.conf prüfen, dann sudo sysctl --system' },
  { re: /^sysctl kernel\.randomize_va_space/, ref: 'SYS.1.3.A4', why: 'Adressraum-Zufall (ASLR) erschwert das Ausnutzen von Speicherfehlern.', fix: 'kernel.randomize_va_space = 2, dann sudo sysctl --system' },
  { re: /^sysctl net\./, ref: 'SYS.1.3.A17, NET.3.2', why: 'Netz-Parameter gegen Spoofing, Umleitungen (ICMP-Redirects), Source-Routing und SYN-Flut.', fix: 'Wert in /etc/sysctl.d/90-bsi-hardening.conf prüfen, dann sudo sysctl --system. Einzeln: sudo sysctl <parameter>' },
  { re: /^sysctl fs\./, ref: 'SYS.1.3.A17', why: 'Schützt vor Angriffen über Links in gemeinsam beschreibbaren Ordnern und SUID-Coredumps.', fix: 'Wert in /etc/sysctl.d/90-bsi-hardening.conf prüfen, dann sudo sysctl --system' },
  { re: /^sysctl /, ref: 'SYS.1.3.A17', why: 'Kernel-Parameter der BSI-Härtung (Soll steht im Titel, Ist im Detail).', fix: 'Wert in /etc/sysctl.d/90-bsi-hardening.conf prüfen, dann sudo sysctl --system' },
  { re: /^Kernel-Härtung installiert/, ref: 'SYS.1.3.A17', why: 'Die Datei mit den Kernel-Parametern fehlt – keine Kernel-Härtung aktiv.', fix: REHARDEN },
  { re: /Kernelmodule gesperrt/, ref: 'SYS.1.3.A17, SYS.1.1.A6', why: 'Selten genutzte Dateisysteme und Protokolle sind häufige Quelle von Kernel-Lücken; gesperrt können sie nicht geladen werden.', fix: 'Liste in /etc/modprobe.d/90-bsi-blacklist.conf; geladene Module nach einem Neustart weg, sofort: sudo modprobe -r <modul>' },
  { re: /^Coredumps deaktiviert/, ref: 'SYS.1.3.A14', why: 'Speicherabbilder können Kennwörter und Schlüssel aus dem Speicher enthalten.', fix: 'Storage=none in /etc/systemd/coredump.conf.d/ und „* hard core 0“ in /etc/security/limits.d/90-nocore.conf' },
  { re: /Strg\+Alt\+Entf/, ref: 'SYS.1.1', why: 'Verhindert einen versehentlichen oder unberechtigten Neustart über die Konsole.', fix: 'sudo systemctl mask ctrl-alt-del.target' },
  { re: /Kernel-Startparameter/, ref: 'SYS.1.3.A17', why: 'Startparameter wie init_on_free, slab_nomerge und audit=1 härten den Speicher und protokollieren ab dem Start.', fix: 'sudo grubby --update-kernel=ALL --args="init_on_alloc=1 init_on_free=1 slab_nomerge page_alloc.shuffle=1 audit=1 audit_backlog_limit=8192" und neu starten' },
  { re: /User-Namespaces/, ref: 'SYS.1.3.A17', why: 'User-Namespaces sind eine häufige Angriffsfläche des Kernels; Rootless-Container brauchen sie aber.', fix: 'Bewusst nicht umgesetzt (Rootless Docker). Begründung siehe Detail.' },
  { re: /debug-shell/, ref: 'SYS.1.1', why: 'Die Debug-Shell gibt beim Start eine root-Shell ohne Anmeldung.', fix: 'sudo systemctl mask debug-shell.service' },
  { re: /modules_disabled/, ref: 'SYS.1.3.A17', why: 'Verhindert das Nachladen jeglicher Kernelmodule nach dem Start.', fix: 'Bewusst nicht umgesetzt; Begründung siehe Detail.' },
  { re: /USB-Storage/, ref: 'SYS.1.3.A3, SYS.1.1', why: 'USB-Speicher sind ein Weg für Schadsoftware und Datenabfluss.', fix: '„install usb-storage /bin/false“ in /etc/modprobe.d/90-bsi-blacklist.conf' },
  // ------------------------------------------------------------------ Dateisysteme / Dateien
  { re: /^\/tmp noexec/, ref: 'SYS.1.3.A16', why: 'Aus /tmp sollen keine Programme starten – häufiger Ablageort für nachgeladene Schadsoftware.', fix: 'tmp.mount mit noexec,nosuid,nodev (harden.sh), prüfen: findmnt /tmp' },
  { re: /^\/dev\/shm/, ref: 'SYS.1.3.A16', why: 'Gemeinsamer Speicher darf keine ausführbaren Dateien oder SUID-Programme enthalten.', fix: 'In /etc/fstab: tmpfs /dev/shm tmpfs defaults,noexec,nosuid,nodev 0 0, dann sudo mount -o remount /dev/shm' },
  { re: /^Eigene Partition/, ref: 'SYS.1.1, CIS 1.1', why: 'Eigene Partitionen verhindern, dass ein volles Log- oder Temp-Verzeichnis das ganze System lahmlegt.', fix: 'Nur bei der Installation festlegbar; Begründung siehe Detail.' },
  { re: /Festplattenverschlüsselung/, ref: 'SYS.1.1, CON.1', why: 'Schützt Daten bei Diebstahl der Platte bzw. des VM-Images.', fix: 'Nur bei der Installation (LUKS) oder auf Ebene des Hypervisors/Speichers' },
  { re: /SUID\/SGID/, ref: 'SYS.1.3.A2', why: 'SUID-Programme laufen mit Rechten des Eigentümers; neue SUID-Dateien sind verdächtig.', fix: 'Liste: sudo find / -xdev -perm /6000 -type f; Veränderungen meldet AIDE' },
  { re: /passwd, \/etc\/group/, ref: 'SYS.1.3.A2', why: 'Kontendateien dürfen nur von root geschrieben werden.', fix: 'sudo chmod 0644 /etc/passwd /etc/group' },
  { re: /weltweit beschreibbar|herrenlose/i, ref: 'SYS.1.3.A2', why: 'Von allen beschreibbare oder herrenlose Dateien können manipuliert werden.', fix: 'Anzeigen: sudo find / -xdev \\( -perm -0002 -type f -o -nouser -o -nogroup \\) -ls; Rechte bzw. Eigentümer korrigieren' },
  // ------------------------------------------------------------------ Protokollierung (OPS.1.1.5, SYS.1.1.A10)
  { re: /^auditd aktiv/, ref: 'OPS.1.1.5, SYS.1.1.A10', why: 'auditd protokolliert sicherheitsrelevante Ereignisse (Anmeldungen, Rechteänderungen, Zugriffe auf Konfiguration).', fix: 'sudo systemctl enable --now auditd' },
  { re: /Audit-Regeln geladen/, ref: 'OPS.1.1.5', why: 'Ohne Regeln zeichnet auditd kaum etwas auf.', fix: 'Regeln in /etc/audit/rules.d/ (harden.sh), laden: sudo augenrules --load' },
  { re: /Audit-Regeln immutable/, ref: 'OPS.1.1.5', why: 'Mit „-e 2“ kann auch root die Regeln bis zum Neustart nicht abschalten.', fix: '„-e 2“ als letzte Regel, sudo augenrules --load, Neustart' },
  { re: /Audit-Regeln hinterlegt/, ref: 'OPS.1.1.5', why: 'Die Regeldatei der Härtung fehlt.', fix: REHARDEN },
  { re: /^journald persistent/, ref: 'OPS.1.1.5', why: 'Ohne /var/log/journal gehen Protokolle beim Neustart verloren.', fix: 'sudo mkdir -p /var/log/journal && sudo systemctl restart systemd-journald' },
  { re: /journald Seal/, ref: 'OPS.1.1.5', why: 'Versiegelte Journale machen nachträgliche Manipulation erkennbar.', fix: 'Seal=yes in /etc/systemd/journald.conf.d/, Schlüssel: sudo journalctl --setup-keys (Prüfschlüssel offline aufbewahren)' },
  { re: /journald Größen/, ref: 'OPS.1.1.5', why: 'Begrenzt Platzbedarf und legt die Aufbewahrungsdauer fest (Datenschutz).', fix: 'SystemMaxUse= und MaxRetentionSec= in /etc/systemd/journald.conf.d/' },
  { re: /auditd: Anhalten bei voller Platte/, ref: 'OPS.1.1.5', why: 'Lieber anhalten als unprotokolliert weiterarbeiten.', fix: 'disk_full_action = halt (bzw. single) in /etc/audit/auditd.conf' },
  { re: /zentralen Log-Server/, ref: 'OPS.1.1.5.A6, DER.1, NIST AU-4/AU-9(2)', why: 'Ein Angreifer mit root kann lokale Protokolle löschen; eine Kopie auf dem gehärteten Log-Server bleibt (TLS, gegenseitige Zertifikatsprüfung, versiegelte Ablage).', fix: 'Auf dem Server: sudo werkbank-log-client.sh --csr <name> (Skript unter <Werkbank>/agent/werkbank-log-client.sh), auf dem Log-Server: sudo logserver-ctl client-signieren <name> <ip>, ausgegebenen Block auf dem Server einfügen. Werkbank/Portal zusätzlich LOG_SERVER=<log-server> in der Installationskonfiguration. Anleitung: README im Repo logserver' },
  // ------------------------------------------------------------------ zentraler Log-Server (Repo logserver, harden.sh SERVER_ROLE=logserver)
  { re: /^Log-Server: nur SSH und Syslog-TLS offen/, ref: 'NET.3.2, SYS.1.1.A6', why: 'Der Log-Server nimmt nur Protokolle über TLS an und ist sonst nur per SSH erreichbar – jede weitere Freigabe vergrößert die Angriffsfläche des Beweismittelspeichers.', fix: 'sudo ./logserver-install.sh (Repo logserver) --redo-hardening (setzt die Zone neu); enger: LOG_CLIENT_CIDR in /root/logserver-install.conf' },
  { re: /^rsyslog empfängt nur per TLS/, ref: 'OPS.1.1.5, TR-02102-2', why: 'Unverschlüsselter Empfang (UDP/TCP 514) erlaubt Mitlesen und das Einschleusen gefälschter Meldungen.', fix: 'sudo logserver-ctl neu-laden (erzeugt /etc/rsyslog.conf aus der Vorlage neu); keine eigenen imudp/imtcp-Eingänge ergänzen' },
  { re: /^Port \d+ lauscht$/, ref: 'OPS.1.1.5', why: 'Ohne lauschenden Port kommen keine Protokolle an; die Clients puffern dann bis zu 1 GB.', fix: 'sudo systemctl status rsyslog; Fehler: sudo journalctl -u rsyslog -n 50; ' + 'Log-Server: sudo logserver-ctl status' },
  { re: /^TLS 1\.0\/1\.1 abgelehnt \(Log-Empfang\)/, ref: 'TR-02102-2', why: 'TLS 1.0/1.1 gelten nach BSI TR-02102-2 nicht mehr als sicher.', fix: 'sudo logserver-ctl neu-laden (Prioritätszeichenkette aus logserver-ctl)' },
  { re: /^Log-CA-Schlüssel nur für root/, ref: 'CON.1, OPS.1.1.5', why: 'Wer den CA-Schlüssel hat, kann sich als beliebiger Client oder als Log-Server ausgeben.', fix: 'sudo chmod 0700 /etc/pki/logserver && sudo chmod 0400 /etc/pki/logserver/ca.key' },
  { re: /^Server-Zertifikat noch > 30 Tage/, ref: 'CON.1', why: 'Läuft das Zertifikat ab, lehnen alle Clients den Log-Server ab und puffern nur noch lokal.', fix: 'sudo logserver-ctl server-zertifikat (Clients müssen nichts tun – sie vertrauen der Log-CA)' },
  { re: /^Ablage nur für root/, ref: 'OPS.1.1.5', why: 'Protokolle enthalten personenbezogene und sicherheitsrelevante Daten.', fix: 'sudo chmod 0700 /var/log/remote' },
  { re: /^Ablage auf eigenem Dateisystem/, ref: 'OPS.1.1.5, SYS.1.1', why: 'Eine volle Protokollplatte darf weder das Betriebssystem noch auditd (hält bei voller Platte an) treffen.', fix: 'Eigene Platte/LV (ext4 oder xfs) unter /var/log/remote einhängen (README im Repo logserver, Platte vorbereiten), Daten vorher mit rsync -aX übernehmen' },
  { re: /^Speicher für Protokolle unter/, ref: 'OPS.1.1.5', why: 'Bei voller Platte gehen neue Protokolle verloren (rsyslog puffert nur begrenzt).', fix: 'Platte vergrößern oder LOG_RETENTION_DAYS in /root/logserver-install.conf senken und sudo ./logserver-install.sh (Repo logserver) --update; Belegung: sudo du -sh /var/log/remote/*' },
  { re: /^Wartung aktiv/, ref: 'OPS.1.1.5, DER.1', why: 'Die Wartung macht Tagesdateien append-only, versiegelt abgeschlossene Tage und löscht nach Frist.', fix: 'sudo systemctl enable --now logserver-wartung.timer; Fehler: sudo journalctl -u logserver-wartung -n 50; manuell: sudo logserver-ctl wartung' },
  { re: /^Laufende Tagesdateien append-only/, ref: 'OPS.1.1.5, DER.1', why: 'Mit chattr +a kann auch root den Tagesstand nicht kürzen oder überschreiben, ohne dass auditd das Entfernen des Attributs protokolliert.', fix: 'sudo logserver-ctl wartung (setzt +a); Dateisystem muss chattr unterstützen (ext4/xfs)' },
  { re: /^Siegelkette intakt|^Vollprüfung der Siegelkette/, ref: 'OPS.1.1.5, DER.1, DER.2.1', why: 'Die Hash-Kette über alle versiegelten Tagesdateien zeigt, ob Protokolle nachträglich verändert, gelöscht oder untergeschoben wurden.', fix: 'Details: sudo logserver-ctl pruefen. Abweichung = Sicherheitsvorfall: Server nicht neu starten, Befund sichern (Kette, betroffene Dateien, ausearch -k logserver-loeschen -k logserver-chattr), ISB informieren' },
  { re: /^Audit-Regeln für empfangene Protokolle/, ref: 'OPS.1.1.5', why: 'Löschen, Umbenennen und chattr auf der Ablage sollen auditd-Ereignisse erzeugen.', fix: 'Regeln werden mit harden.sh (Rolle logserver) installiert und gelten nach dem nächsten Neustart (Regeln sind immutable): sudo ./logserver-install.sh (Repo logserver) --redo-hardening, dann Neustart' },
  { re: /^Keine Container-Laufzeit$/, ref: 'SYS.1.1.A6', why: 'Der Log-Server braucht keine Container; jede zusätzliche Laufzeit ist Angriffsfläche.', fix: 'sudo systemctl disable --now docker.service podman.socket containerd.service; Pakete entfernen' },
  // ------------------------------------------------------------------ Updates & Integrität (OPS.1.1.3)
  { re: /^dnf-automatic Timer/, ref: 'OPS.1.1.3.A15', why: 'Sicherheitsupdates werden automatisch eingespielt.', fix: 'sudo systemctl enable --now dnf5-automatic.timer (bzw. dnf-automatic.timer), apply_updates in /etc/dnf/automatic.conf' },
  { re: /^Sicherheitsupdates/, ref: 'OPS.1.1.3.A15', why: 'Bekannte Lücken werden mit Sicherheitsupdates geschlossen; offene Updates sind die häufigste Einfallstür.', fix: 'sudo dnf upgrade --security (Debian/Ubuntu: sudo apt-get upgrade); Liste unter Sicherheit → Patch-Stand' },
  { re: /^Neustart nach Updates/, ref: 'OPS.1.1.3', why: 'Neuer Kernel und neue Bibliotheken wirken erst nach dem Neustart.', fix: 'Zu einem passenden Zeitpunkt neu starten (Wartungsfenster unter Uptime planen). Betroffen: sudo dnf needs-restarting -r' },
  { re: /gpgcheck/, ref: 'SYS.1.3.A5', why: 'Nur signierte Pakete installieren – sonst können manipulierte Pakete eingespielt werden.', fix: 'gpgcheck=1 und localpkg_gpgcheck=1 in /etc/dnf/dnf.conf' },
  { re: /^AIDE/, ref: 'SYS.1.3, OPS.1.1.4, DER.1', why: 'AIDE erkennt veränderte Systemdateien (Manipulation, Rootkits).', fix: 'Datenbank anlegen: sudo aide --init && sudo mv /var/lib/aide/aide.db.new.gz /var/lib/aide/aide.db.gz; Timer und Abgleich nach Updates: sudo fedora-hardening/scripts/install-aide-abgleich.sh' },
  { re: /Letzte AIDE/, ref: 'DER.1', why: 'Änderungen aus signierten Paketupdates gleicht aide-abgleich nach jedem Update selbst ab (rpm -V bestätigt jede Datei). Was als Warnung bleibt, ist durch kein Update erklärbar – etwa geänderte Konten, Dateien unter /usr/local oder manipulierte Programme.', fix: 'Protokoll ansehen (Pfad steht in der Meldung): sudo less /var/log/aide-abgleich/…-offen.log; nach eigener Kontrolle übernehmen: sudo aide-abgleich --uebernehmen. Noch nicht eingerichtet: sudo fedora-hardening/scripts/install-aide-abgleich.sh' },
  { re: /^Interne Zeitserver/, ref: 'OPS.1.1.5, SYS.1.1', why: 'Alle Server sollen dieselben internen Zeitquellen nutzen (11.192.113.138, 158.32.128.47) – öffentliche Pools sind im Netz nicht erreichbar oder nicht vertrauenswürdig, abweichende Uhren machen Protokolle unvergleichbar.', fix: 'SSH-Schnellbefehl „Interne Zeitserver eintragen“ (chrony bzw. systemd-timesyncd); Werkbank/Portal: sudo ./install.sh --redo-hardening bzw. Härtung neu ausführen. Prüfen: chronyc -n sources oder timedatectl show-timesync' },
  { re: /^chrony|Uhrzeit \(NTP\)/, ref: 'OPS.1.1.5, SYS.1.1', why: 'Richtige Zeit ist Voraussetzung für Protokolle, Zertifikate und TOTP.', fix: 'chronyc sources -v; NTP-Server in /etc/chrony.conf, sudo systemctl restart chronyd' },
  // ------------------------------------------------------------------ Konten (ORP.4, SYS.1.3.A2)
  { re: /Nur root hat UID 0/, ref: 'SYS.1.3.A2', why: 'Jedes weitere Konto mit UID 0 ist ein versteckter root-Zugang.', fix: 'Anzeigen: awk -F: \'$3==0\' /etc/passwd; zusätzliche Konten entfernen' },
  { re: /Konten ohne Passwort/, ref: 'ORP.4, SYS.1.3.A2', why: 'Ein Konto ohne Passwort ist ohne Anmeldung nutzbar.', fix: 'Anzeigen: sudo awk -F: \'$2==""\' /etc/shadow; sperren: sudo passwd -l <konto>' },
  { re: /\/etc\/shadow/, ref: 'SYS.1.3.A2', why: 'Die Passwort-Hashes dürfen niemand außer root lesen.', fix: 'sudo chmod 0000 /etc/shadow' },
  { re: /Passwort-Mindestlänge/, ref: 'ORP.4.A8', why: 'Lange Kennwörter sind gegen Raten und Offline-Angriffe deutlich widerstandsfähiger.', fix: 'minlen = 14 in /etc/security/pwquality.conf' },
  { re: /Passwort-Hash yescrypt/, ref: 'ORP.4, TR-02102', why: 'yescrypt ist ein langsames, speicherintensives Verfahren gegen Offline-Angriffe.', fix: 'ENCRYPT_METHOD YESCRYPT in /etc/login.defs; wirkt beim nächsten Passwortwechsel' },
  { re: /TMOUT/, ref: 'SYS.1.1.A2', why: 'Offene Konsolen-Sitzungen werden nach Inaktivität beendet.', fix: 'TMOUT=900; readonly TMOUT; export TMOUT in /etc/profile.d/98-tmout.sh' },
  { re: /cron\/at nur für root|crontab\/cron-Verzeichnisse/, ref: 'SYS.1.3.A2', why: 'Zeitgesteuerte Aufträge sind ein beliebter Weg, sich dauerhaft einzunisten.', fix: 'cron.allow/at.allow nur mit root, chmod 0700 /etc/cron.* und 0600 /etc/crontab' },
  { re: /su nur für die Gruppe wheel/, ref: 'ORP.4, SYS.1.3.A2', why: 'Nur Administratorinnen und Administratoren dürfen die Identität wechseln.', fix: '„auth required pam_wheel.so use_uid“ in /etc/pam.d/su' },
  { re: /Kennwort-Historie/, ref: 'ORP.4.A8', why: 'Verhindert, dass beim Wechsel das alte Kennwort wieder genutzt wird.', fix: 'remember = 5 in /etc/security/pwhistory.conf' },
  { re: /NOPASSWD/, ref: 'ORP.4, SYS.1.3.A2', why: 'sudo ohne Kennwort macht aus einer übernommenen Sitzung sofort root.', fix: 'Anzeigen: sudo grep -r NOPASSWD /etc/sudoers /etc/sudoers.d; Einträge entfernen (visudo)' },
  { re: /\.rhosts\/\.netrc/, ref: 'SYS.1.3.A8', why: 'Diese Dateien enthalten Vertrauensbeziehungen oder Kennwörter im Klartext.', fix: 'Anzeigen: sudo find /home /root -name ".rhosts" -o -name ".netrc" -o -name ".shosts"; löschen' },
  { re: /Passwortwechsel/, ref: 'ORP.4.A8', why: 'Das BSI fordert keinen regelmäßigen Wechsel mehr, nur bei Verdacht.', fix: 'Bewusst nicht umgesetzt; Begründung siehe Detail.' },
  { re: /Root-Passwort gesperrt/, ref: 'SYS.1.3.A2', why: 'Anmeldung als root nur über sudo mit persönlichem Konto (Nachvollziehbarkeit).', fix: 'sudo passwd -l root' },
  { re: /^faillock/, ref: 'ORP.4.A8, SYS.1.1.A2', why: 'Sperrt ein Konto nach 5 Fehlversuchen für eine Zeit (gegen Raten).', fix: 'deny = 5 und unlock_time in /etc/security/faillock.conf, authselect enable-feature with-faillock' },
  { re: /^UMASK 027/, ref: 'SYS.1.3.A2', why: 'Neue Dateien sind standardmäßig nicht für alle lesbar.', fix: 'UMASK 027 in /etc/login.defs' },
  { re: /sudo use_pty/, ref: 'OPS.1.1.5, SYS.1.3.A2', why: 'sudo-Befehle laufen in eigenem Terminal und werden in eine eigene Logdatei geschrieben.', fix: '„Defaults use_pty“ und „Defaults logfile=/var/log/sudo.log“ in /etc/sudoers.d/ (visudo)' },
  // ------------------------------------------------------------------ Boot & Kryptografie
  { re: /Crypto-Policy/, ref: 'CON.1, TR-02102', why: 'Die systemweite Crypto-Policy legt fest, welche Verfahren TLS, SSH und Co. anbieten.', fix: 'sudo update-crypto-policies --set BSI (falls vorhanden), sonst DEFAULT:NO-SHA1; Neustart der Dienste' },
  { re: /Secure Boot/, ref: 'SYS.1.3.A17', why: 'Nur signierte Bootloader und Kernel starten.', fix: 'In UEFI bzw. VM-Einstellungen einschalten; Begründung siehe Detail' },
  { re: /GRUB-Passwort/, ref: 'SYS.1.1', why: 'Verhindert, dass an der Konsole Startparameter geändert werden (z. B. init=/bin/sh).', fix: 'sudo grub2-setpassword' },
  { re: /grub\.cfg nur für root/, ref: 'SYS.1.1', why: 'Die Bootkonfiguration darf nur root lesen und ändern.', fix: 'sudo chmod 0600 /boot/grub2/grub.cfg' },
  { re: /FIPS/, ref: 'CON.1', why: 'FIPS-Modus beschränkt Kryptografie auf FIPS-zertifizierte Verfahren.', fix: 'Bewusst nicht umgesetzt; Begründung siehe Detail.' },
  // ------------------------------------------------------------------ Schutz vor Schadprogrammen
  { re: /Virenschutz/, ref: 'OPS.1.1.4', why: 'Virenschutz nach Bedarf, vor allem bei Dateiablagen und E-Mail.', fix: 'Bewusst nicht umgesetzt; Begründung und Kompensation siehe Detail.' },
  { re: /fail2ban/, ref: 'SYS.1.1.A2', why: 'Sperrt IP-Adressen nach wiederholten Fehlversuchen.', fix: 'Bewusst nicht umgesetzt; Begründung siehe Detail.' },
  { re: /USBGuard/, ref: 'SYS.1.3.A3', why: 'Nur freigegebene USB-Geräte werden zugelassen.', fix: 'sudo dnf install usbguard && sudo usbguard generate-policy > /etc/usbguard/rules.conf && sudo systemctl enable --now usbguard' },
  // ------------------------------------------------------------------ Container (SYS.1.6)
  { re: /Rootful Docker/, ref: 'SYS.1.6', why: 'Ein Docker-Dienst als root macht jeden Container-Ausbruch zur root-Übernahme des Hosts.', fix: 'sudo systemctl disable --now docker.service docker.socket' },
  { re: /br_netfilter/, ref: 'SYS.1.6', why: 'Nötig, damit Firewall-Regeln auch zwischen Containern greifen.', fix: 'echo br_netfilter | sudo tee /etc/modules-load.d/br_netfilter.conf && sudo modprobe br_netfilter' },
  { re: /cgroup-Delegation/, ref: 'SYS.1.6', why: 'Rootless-Container brauchen delegierte cgroups für Ressourcenlimits.', fix: REHARDEN },
  { re: /Rootless Docker/, ref: 'SYS.1.6', why: 'Die Werkbank läuft in Docker ohne root-Rechte auf dem Host.', fix: 'Als Dienstkonto: systemctl --user status docker; neu einrichten mit install.sh' },
  { re: /Unnötige Dienste aus/, ref: 'SYS.1.1.A6', why: 'Druck- und Zeroconf-Dienste werden auf Servern nicht gebraucht.', fix: 'sudo systemctl disable --now cups avahi-daemon' },
  { re: /^Docker: no-new-privileges/, ref: 'SYS.1.6', why: 'Prozesse im Container können keine zusätzlichen Rechte (SUID) erlangen.', fix: '"no-new-privileges": true in ~werkbank/.config/docker/daemon.json, Docker neu starten' },
  { re: /^Docker: keine Kommunikation/, ref: 'SYS.1.6', why: 'Container sprechen nur über ausdrücklich definierte Netze miteinander.', fix: '"icc": false in daemon.json' },
  { re: /^Docker: Logrotation/, ref: 'SYS.1.6, OPS.1.1.5', why: 'Ohne Rotation können Container-Logs die Platte füllen.', fix: '"log-opts": {"max-size": "10m", "max-file": "5"} in daemon.json' },
  { re: /SELinux-Labels für Container/, ref: 'SYS.1.6, SYS.1.3.A10', why: 'SELinux trennt Container zusätzlich voneinander und vom Host.', fix: 'Bewusst nicht umgesetzt (Rootless Docker); Begründung siehe Detail.' },
  { re: /^Container |^Laufende Container/, ref: 'SYS.1.6', why: 'Container sollen ohne Sonderrechte laufen: read-only, alle Capabilities entzogen, no-new-privileges, nicht als root.', fix: 'In docker-compose.yml: read_only: true, cap_drop: [ALL], security_opt: [no-new-privileges:true], user: …' },
  // ------------------------------------------------------------------ Dateien
  { re: /^Keine für alle schreibbaren Dateien/, ref: 'SYS.1.3.A4', why: 'Für alle schreibbare Dateien kann jedes Konto verändern – z. B. Skripte, die root später ausführt.', fix: 'Finden: sudo find / -xdev -type f -perm -0002; Rechte entziehen: sudo chmod o-w <datei>' },
  { re: /Verzeichnisse mit Sticky-Bit/, ref: 'SYS.1.3.A4', why: 'Ohne Sticky-Bit können Nutzer in gemeinsam beschreibbaren Verzeichnissen fremde Dateien löschen oder ersetzen.', fix: 'Finden: sudo find / -xdev -type d -perm -0002 ! -perm -1000; setzen: sudo chmod +t <verzeichnis>' },
  { re: /^Keine Dateien ohne Besitzer/, ref: 'SYS.1.3.A4', why: 'Dateien ohne Besitzer erbt ein später neu angelegtes Konto mit derselben UID.', fix: 'Finden: sudo find / -xdev \\( -nouser -o -nogroup \\); Besitzer setzen: sudo chown root:root <datei> oder löschen' },
  { re: /^IPv6 deaktiviert/, ref: 'NET.3.2, SYS.1.3', why: 'Ein ungenutzter Protokollstapel ist zusätzliche Angriffsfläche; ist IPv6 an, muss die Firewall es genauso filtern.', fix: 'Bewusst offen lassen und filtern (Standard) oder net.ipv6.conf.all.disable_ipv6=1 in /etc/sysctl.d/' },
  // ------------------------------------------------------------------ Anwendung (Werkbank)
  { re: /^Zweiter Faktor für die Anmeldung/, ref: 'ORP.4.A21, APP.3.1', why: 'Mit nur einem Kennwort genügt ein abgegriffenes Passwort für vollen Admin-Zugriff.', fix: 'REQUIRE_MFA=1 in .env (Standard) und OTP in Keycloak als Pflicht-Aktion für Werkbank-Konten' },
  { re: /^Vault zusätzlich mit TOTP/, ref: 'ORP.4, CON.1', why: 'Auch bei offener Sitzung ist der Tresor erst nach erneutem zweiten Faktor lesbar.', fix: 'Jede Person richtet unter Tresor ihren eigenen TOTP ein; Zurücksetzen nur durch einen anderen Admin' },
  { re: /^Vault-Schlüssel in OpenBao/, ref: 'CON.1.A1, TR-02102-1', why: 'Der Schlüssel zum Tresor liegt nicht neben den verschlüsselten Daten, sondern in OpenBao (Transit).', fix: 'OpenBao einrichten: scripts/openbao-init.sh, danach VAULT_BACKEND=openbao' },
  { re: /^Datenbankverbindung verschlüsselt/, ref: 'APP.4.3, NET.1.1', why: 'Daten zwischen Anwendung und Datenbank sollen nicht mitlesbar sein, wenn sie das Gerät verlassen.', fix: 'Nur nötig bei externer Datenbank: DB_SSLMODE=verify-full und CA hinterlegen' },
  { re: /^Protokoll: Hashkette/, ref: 'OPS.1.1.5, DER.1', why: 'Die Hashkette mit signierten Checkpoints macht nachträgliches Ändern oder Löschen im Protokoll erkennbar.', fix: 'Einstellungen → Protokoll → Prüfen; extern: node scripts/verify-audit.mjs. Bei Bruch: Sicherung vergleichen, Vorfall dokumentieren' },
  { re: /^Letzter signierter Protokoll-Checkpoint/, ref: 'OPS.1.1.5', why: 'Checkpoints werden täglich signiert; fehlt einer, läuft die Prüfung nicht.', fix: 'Backend-Logs prüfen: docker compose logs backend | grep audit' },
  { re: /^Container-Basis/, ref: 'SYS.1.6.A6, SYS.1.6.A21', why: 'Ein übernommener Container-Prozess ohne root und mit schreibgeschütztem Dateisystem richtet wenig Schaden an.', fix: 'docker-compose.yml: user, read_only: true, cap_drop: [ALL] – nicht entfernen' },
  { re: /^Web Application Firewall/, ref: 'APP.3.2.A11, NET.3.3', why: 'Eine WAF filtert typische Web-Angriffe vor der Anwendung.', fix: 'Bewusst nicht umgesetzt (nur internes Netz, Proxy mit Rate-Limits und strenger CSP); Begründung siehe Detail' },
  { re: /^Signaturprüfung der Container-Images/, ref: 'SYS.1.6.A6, APP.6', why: 'Stellt sicher, dass nur unveränderte Images aus vertrauenswürdiger Quelle laufen.', fix: 'Images mit cosign signieren und vor docker compose up prüfen (siehe Betriebshandbuch)' },
  { re: /^Nutzerverwaltung \(Keycloak-Admin-API\)/, ref: 'ORP.4.A2', why: 'Der Dienst-Client darf nur das Nötigste (Least Privilege), keine Client-Secrets lesen.', fix: 'Keycloak: Client werkbank-admin-api nur manage-users/view-realm (scripts/keycloak-werkbank.sh)' },
  { re: /^Kopplung mit dem Service-Portal/, ref: 'APP.3.1, ORP.4', why: 'Das Portal greift nur über ein Dienstkonto auf /api/integration/ zu.', fix: 'Dienstkonto und INTEGRATION_* in .env prüfen (Betriebshandbuch, Kopplung)' },
  { re: /^Öffentliche Statusseite/, ref: 'APP.3.1', why: 'Die Statusseite ist ohne Anmeldung erreichbar und zeigt nur freigegebene Dienste.', fix: 'STATUS_ALLOW_CIDR einschränken; Dienste nur mit öffentlichem Namen erscheinen' },
  { re: /^Seiten-Freigaben für Nicht-Admins/, ref: 'ORP.4.A1, ORP.4.A2', why: 'Freigaben für UHD/Abteilungsleiter sollten nur so weit gehen wie nötig.', fix: 'Einstellungen → Rollen prüfen; nicht benötigte Freigaben auf Aus' },
  { re: /^OpenBao über die Oberfläche entsperren/, ref: 'CON.1', why: 'Entsperr-Schlüssel sollen nicht über den Browser eingegeben werden müssen.', fix: 'OpenBao auf der Konsole entsperren: scripts/openbao-unseal.sh' },
  { re: /^Patch-Agenten nur von der Server-IP/, ref: 'OPS.1.1.3', why: 'Bindet einen Agent-Token zusätzlich an die IP des Servers.', fix: 'Optional: PATCH_STRICT_IP=1 in .env (Standard aus, Token genügt)' },
  { re: /^Web-SSH:/, ref: 'SYS.1.3.A8, OPS.1.1.5', why: 'Fernzugriffe aus der Werkbank laufen mit Schlüsseln aus dem Tresor und werden verschlüsselt aufgezeichnet.', fix: 'secrets/werkbank_sshgw_token setzen, Tresor entsperren' },
  { re: /^Web-RDP:/, ref: 'SYS.2.1, OPS.1.1.5', why: 'RDP nur mit fest hinterlegtem Zertifikat, Zugangsdaten aus dem Tresor, mit Aufzeichnung.', fix: 'Zertifikat beim ersten Verbinden bestätigen; Zugangsdaten im Tresor pflegen' },
  // ------------------------------------------------------------------ Keycloak (live)
  { re: /^Schutz gegen Kennwortraten/, ref: 'ORP.4.A13, APP.3.1', why: 'Sperrt Konten nach mehreren Fehlversuchen kurzzeitig und bremst Passwort-Raten.', fix: 'Keycloak → Realm settings → Security defenses → Brute force detection: Lockout temporarily' },
  { re: /^HTTPS erzwungen/, ref: 'APP.3.1, TR-02102-2', why: 'Anmeldedaten dürfen nie unverschlüsselt übertragen werden.', fix: 'Keycloak → Realm settings → General → Require SSL: all requests' },
  { re: /^Kennwortrichtlinie/, ref: 'ORP.4.A8', why: 'Kurze Kennwörter sind schnell zu erraten.', fix: 'Keycloak → Authentication → Policies → Password policy: Minimum length 12' },
  { re: /^Gültigkeit der Zugriffstokens/, ref: 'APP.3.1', why: 'Kurze Token-Laufzeit begrenzt den Schaden eines abgegriffenen Tokens.', fix: 'Keycloak → Realm settings → Tokens → Access Token Lifespan ≤ 5 Minuten' },
  { re: /^Abmeldung bei Inaktivität/, ref: 'APP.3.1, SYS.2.1', why: 'Vergessene, offene Sitzungen werden beendet.', fix: 'Keycloak → Realm settings → Sessions → SSO Session Idle ≤ 30 Minuten' },
  { re: /^Anmelde- und Admin-Ereignisse/, ref: 'OPS.1.1.5, ORP.4', why: 'Nur protokollierte Anmeldungen und Änderungen lassen sich nachvollziehen.', fix: 'Keycloak → Realm settings → Events: User events und Admin events einschalten' },
  { re: /^Refresh-Tokens nur einmal/, ref: 'APP.3.1', why: 'Ein abgegriffenes Refresh-Token wird beim nächsten Gebrauch ungültig.', fix: 'Keycloak → Realm settings → Tokens → Revoke Refresh Token: an, Max reuse 0' },
  { re: /^Neue Konten erhalten keine Werkbank-Rechte/, ref: 'ORP.4.A1', why: 'Selbst registrierte Portal-Konten dürfen keine Werkbank-Rolle automatisch bekommen.', fix: 'Werkbank-Rollen aus den Realm-Standardrollen entfernen (scripts/keycloak-werkbank.sh)' },
  { re: /^Realm-Einstellungen/, ref: 'APP.3.1', why: 'Ohne Lesezugriff auf den Realm lassen sich die Keycloak-Prüfungen nicht ausführen.', fix: 'Client werkbank-admin-api die Rolle view-realm geben' },
  // ------------------------------------------------------------------ Betrieb
  { re: /^Plattenplatz/, ref: 'SYS.1.1, OPS.1.1.5', why: 'Volle Platten stoppen Dienste und Protokollierung (auditd hält an).', fix: 'Größte Verzeichnisse: sudo du -xh --max-depth=2 / | sort -h | tail; Journal: sudo journalctl --vacuum-size=500M' },
  { re: /Letzte Datensicherung/, ref: 'CON.3', why: 'Ohne aktuelle Sicherung ist ein Ausfall oder Verschlüsselungsangriff nicht behebbar.', fix: 'Status: sudo systemctl status werkbank-backup; Protokoll: sudo journalctl -u werkbank-backup; manuell: sudo systemctl start werkbank-backup' },
];

const FALLBACK: Record<string, CheckInfo> = {
  SSH: { ref: 'SYS.1.3.A8', why: 'Sichere Fernwartung per SSH.', fix: REHARDEN },
  Firewall: { ref: 'NET.3.2', why: 'Paketfilter des Servers.', fix: REHARDEN },
  Kernel: { ref: 'SYS.1.3.A17', why: 'Härtung des Kernels.', fix: REHARDEN },
  Protokollierung: { ref: 'OPS.1.1.5', why: 'Protokollierung sicherheitsrelevanter Ereignisse.', fix: REHARDEN },
  Konten: { ref: 'ORP.4, SYS.1.3.A2', why: 'Konten und Rechte.', fix: REHARDEN },
  Container: { ref: 'SYS.1.6', why: 'Absicherung der Container.', fix: REHARDEN },
};

/** Erläuterung zu einer Prüfung (oder null, wenn nichts bekannt ist). */
export function checkInfo(c: Pick<HardeningCheck, 'title' | 'section'>): CheckInfo | null {
  const r = RULES.find((x) => x.re.test(c.title) && (!x.section || x.section === c.section));
  if (r) {
    // $1/$2 … in der Behebung: aus dem Titel übernehmen (z. B. sysctl-Parameter und Sollwert)
    const m = r.fix.includes('$') ? r.re.exec(c.title) : null;
    return { ref: r.ref, why: r.why, fix: m ? r.fix.replace(/\$(\d)/g, (_, i: string) => m[Number(i)] ?? '') : r.fix };
  }
  return FALLBACK[c.section] ?? null;
}

/** Prüfungen um Bezug, Begründung und Behebung ergänzen (Felder ref/why/fix; leer, wenn unbekannt). */
export function enrichChecks<T extends HardeningCheck>(checks: T[]): (T & CheckInfo)[] {
  return checks.map((c) => ({ ...c, ...(checkInfo(c) ?? { ref: '', why: '', fix: '' }) }));
}
