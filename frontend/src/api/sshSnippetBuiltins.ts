/**
 * Mitgelieferte SSH-Schnellbefehle (Patch-Agent, Härtung prüfen, Werkbank-Zertifikat).
 * Jede Person bekommt sie beim ersten Öffnen als eigene Schnellbefehle (änderbar, ausblendbar, wiederherstellbar).
 * rev erhöhen, wenn sich ein Befehl ändert: unveränderte Kopien werden dann nachgezogen, angepasste bleiben.
 *
 * Platzhalter {{NAME}} füllt der Browser beim Ausführen: WERKBANK_URL, WERKBANK_HOST (Name:Port), WERKBANK_NAME,
 * WERKBANK_SHA256 (Fingerabdruck des aktiven Werkbank-Zertifikats); andere Namen werden abgefragt.
 * Geheimnisse (Agent-Token) nie in einen Befehl schreiben – sie werden im Terminal mit read -s abgefragt.
 * Der Doppelpunkt der Token-Frage kommt aus printf, damit der Fragetext nur in der Ausgabe steht, nicht in der getippten Zeile
 * (frontend/src/util/agentSetup.ts erkennt daran, wann es das Token eintippen darf).
 *
 * Diese Datei liegt identisch in frontend/src/api/sshSnippetBuiltins.ts (Demo); ein Test prüft das.
 */
export interface BuiltinSnippet {
  key: string; rev: number; name: string; category: string; description: string;
  chain: 'and' | 'seq'; run: boolean; steps: { cmd: string; confirm: boolean }[];
}
const s = (cmd: string, confirm = false) => ({ cmd, confirm });
const AGENT = '/usr/local/sbin/werkbank-patch-agent';
/** curl ohne Proxy (Werkbank liegt intern) und mit Zeitlimits: gesperrte Ports enden nach Sekunden mit Fehler statt zu hängen */
const CURL = "curl --noproxy '*' --connect-timeout 10 --max-time 120";
const AGENT_URL = '{{WERKBANK_URL}}/agent/werkbank-patch-agent.sh';
/** allgemeine Härtungsprüfung (nur lesend); der Agent ab 1.2 meldet ihr Ergebnis, wenn es keinen harden.sh-Bericht gibt */
const CHECK = '/usr/local/sbin/werkbank-security-check';
const CHECK_URL = '{{WERKBANK_URL}}/agent/werkbank-security-check.sh';
/** interne Zeitserver (Standard der Härtung in beiden Repos und der Prüfung werkbank-security-check) */
const NTP = '11.192.113.138 158.32.128.47';
/** Log-Weiterleitung an den zentralen Log-Server (README im Repo logserver) */
const LOGC = '/usr/local/sbin/werkbank-log-client.sh';
const LOGC_URL = '{{WERKBANK_URL}}/agent/werkbank-log-client.sh';
/** Heap-Härtung GrapheneOS hardened_malloc (fedora-hardening/scripts/hardened-malloc.sh, Kopie unter /agent/) */
const HMALLOC = '/usr/local/sbin/hardened-malloc.sh';
const HMALLOC_URL = '{{WERKBANK_URL}}/agent/hardened-malloc.sh';

/** CA-Kette der Werkbank vertrauen (ersetzt das frühere Vertrauen in das selbstsignierte Serverzertifikat) */
const WERKBANK_CA_STEPS = [
  // ohne Prüfung geladen, deshalb sofort gegen die Prüfsumme aus der Werkbank-Oberfläche verglichen
  s(`${CURL} -fsSk -o /tmp/werkbank-ca.pem {{WERKBANK_URL}}/api/agent/ca.pem || { echo 'CA-Kette nicht abrufbar (Zeitüberschreitung oder Verbindungsfehler = Firewall: TCP 443 von diesem Server zur Werkbank freischalten, 403 = Server-IP nicht in ALLOW_CIDR/AGENT_ALLOW_CIDR der Werkbank, 404 = Werkbank noch selbstsigniert).'; false; }`),
  s(`{ [ "$(sha256sum /tmp/werkbank-ca.pem | cut -d' ' -f1)" = '{{WERKBANK_CA_SHA256}}' ] && echo 'CA-Kette stimmt mit der Werkbank überein.' || { echo 'ABWEICHUNG – CA-Kette wird nicht übernommen.'; rm /tmp/werkbank-ca.pem; false; }; }`),
  s('{ for f in /etc/pki/ca-trust/source/anchors/werkbank.crt /usr/local/share/ca-certificates/werkbank.crt; do sudo test -e "$f" && sudo rm "$f" && echo "Altes selbstsigniertes Zertifikat entfernt: $f"; done; true; }'),
  s(`if command -v update-ca-trust >/dev/null; then sudo install -m 0644 /tmp/werkbank-ca.pem /etc/pki/ca-trust/source/anchors/werkbank-ca.pem && sudo update-ca-trust; else sudo rm -f /usr/local/share/ca-certificates/werkbank-ca-*.crt && awk '/BEGIN CERT/{n++} {print > ("/tmp/werkbank-ca-" n ".crt")}' /tmp/werkbank-ca.pem && sudo install -m 0644 /tmp/werkbank-ca-*.crt /usr/local/share/ca-certificates/ && rm -f /tmp/werkbank-ca-*.crt && sudo update-ca-certificates; fi`, true),
  s("{ sudo sed -i '/^WERKBANK_CA=.*werkbank\\.crt$/d' /etc/werkbank-agent/agent.conf 2>/dev/null; true; }"),
  s(`${CURL} -fsS -o /dev/null ${AGENT_URL} && echo 'Die Werkbank ist jetzt vertrauenswürdig.'`),
  s('rm /tmp/werkbank-ca.pem'),
];

/**
 * Vor jedem Download von der Werkbank: vertraut der Server ihr noch nicht (frischer Server, curl 60),
 * zuerst die CA-Kette einrichten – sonst übersprungen. WB_OK merkt sich das Ergebnis für die folgenden Schritte.
 */
const ENSURE_TRUST = [
  // Erreichbarkeit zuerst: ohne Freischaltung (DNS, Firewall, Port 443) bricht der Einzeiler sofort mit Klartext ab statt zu hängen
  s(`{ ${CURL} -fsS -o /dev/null ${AGENT_URL} 2>/dev/null; WB_RC=$?; case $WB_RC in 0) WB_OK=1; echo 'Werkbank-Zertifikat ist vertrauenswürdig.';; 5|6|7|28|35|56) WB_OK=; echo "Werkbank {{WERKBANK_URL}} von diesem Server nicht erreichbar (curl $WB_RC: 6 = Name nicht auflösbar, 7 = Verbindung abgelehnt, 28 = Zeitüberschreitung, 5/56 = Proxy). Bitte DNS und Firewall prüfen: TCP 443 von diesem Server zur Werkbank freischalten."; false;; *) WB_OK=; echo 'Werkbank-Zertifikat noch nicht vertrauenswürdig – CA-Kette wird eingerichtet.';; esac; }`),
  ...WERKBANK_CA_STEPS.map((x, i, all) => ({ ...x, cmd: i === all.length - 1 ? `{ [ -n "$WB_OK" ] || { ${x.cmd}; }; unset WB_OK; }` : `{ [ -n "$WB_OK" ] || { ${x.cmd}; }; }` })),
];

export const SNIPPET_BUILTINS: BuiltinSnippet[] = [
  {
    key: 'agent-install', rev: 5, name: 'Patch-Agent installieren', category: 'Patch-Agent', chain: 'and', run: true,
    description: 'Lädt den Agent von der Werkbank, fragt das Token aus Patch-Stand → Agent einrichten unsichtbar ab, richtet den stündlichen Timer ein und meldet sofort – samt Härtungsprüfung. Vertraut der Server der Werkbank noch nicht, wird vorher ihre CA-Kette eingerichtet.',
    steps: [
      s('sudo -v'),
      ...ENSURE_TRUST,
      s('sudo install -d -m 0700 /etc/werkbank-agent'),
      s(`sudo ${CURL} -fsSLo ${AGENT} ${AGENT_URL}`, true),
      s(`sudo chmod 0755 ${AGENT}`),
      s(`sudo ${CURL} -fsSLo ${CHECK} ${CHECK_URL}`, true),
      s(`sudo chmod 0755 ${CHECK}`),
      s(`{ read -rsp "Agent-Token aus Patch-Stand (Eingabe unsichtbar)$(printf '\\072') " WB_TOKEN; echo; case "$WB_TOKEN" in wbp_*) ;; *) echo 'Kein Agent-Token (beginnt mit wbp_).'; unset WB_TOKEN; false ;; esac; }`),
      s(`{ printf '%s\\n' "$WB_TOKEN" | sudo sh -c 'umask 077; cat > /etc/werkbank-agent/token'; r=$?; unset WB_TOKEN; [ $r -eq 0 ]; }`),
      s(`{ sudo grep -qs '^WERKBANK_URL=' /etc/werkbank-agent/agent.conf || echo 'WERKBANK_URL={{WERKBANK_URL}}' | sudo tee -a /etc/werkbank-agent/agent.conf >/dev/null; }`),
      s(`sudo ${AGENT} --install-timer`),
      s(`sudo ${AGENT} && echo 'Patch-Agent eingerichtet, erste Meldung gesendet.'`),
    ],
  },
  {
    key: 'agent-update', rev: 4, name: 'Patch-Agent neu laden', category: 'Patch-Agent', chain: 'and', run: true,
    description: 'Holt die aktuelle Agent-Version und die Härtungsprüfung von der Werkbank (Update), richtet den Timer neu ein und meldet sofort. Token und agent.conf bleiben. Richtet bei Bedarf vorher die CA-Kette der Werkbank ein.',
    steps: [
      s('sudo -v'),
      ...ENSURE_TRUST,
      s(`sudo ${CURL} -fsSLo ${AGENT} ${AGENT_URL}`, true),
      s(`sudo chmod 0755 ${AGENT}`),
      s(`sudo ${CURL} -fsSLo ${CHECK} ${CHECK_URL}`),
      s(`sudo chmod 0755 ${CHECK}`),
      s(`sudo ${AGENT} --install-timer`),
      s(`sudo ${AGENT}`),
      s(`echo "Agent $(${AGENT} --version) gemeldet."`),
    ],
  },
  {
    key: 'agent-cert-switch', rev: 2, name: 'Patch-Agent auf neues Werkbank-Zertifikat umstellen', category: 'Patch-Agent', chain: 'and', run: true,
    description: 'Für Server mit schon eingerichtetem Agent nach dem Zertifikatswechsel der Werkbank: CA-Kette vertrauen (wie „Werkbank-Zertifikat vertrauen“), altes selbstsigniertes Zertifikat entfernen, sofort melden. Geht auch unter „Mehrere Server“.',
    steps: [...WERKBANK_CA_STEPS, s(`sudo ${AGENT} && echo 'Meldung mit dem neuen Zertifikat gesendet.'`)],
  },
  {
    key: 'agent-run', rev: 1, name: 'Patch-Agent jetzt melden', category: 'Patch-Agent', chain: 'and', run: true,
    description: 'Meldet Patch-Stand, Härtungsbericht und Anmeldungen sofort, ohne auf den stündlichen Timer zu warten.',
    steps: [s(`sudo ${AGENT}`), s("echo 'Meldung gesendet.'")],
  },
  {
    key: 'agent-status', rev: 2, name: 'Patch-Agent: Status und Timer', category: 'Patch-Agent', chain: 'seq', run: true,
    description: 'Version, nächster Lauf des Timers, letzte Ausgabe des Dienstes und woher der Härtungsbericht kommt (harden.sh-Bericht oder Härtungsprüfung).',
    steps: [
      s(`echo "Agent $(${AGENT} --version 2>/dev/null || echo 'nicht installiert')"`),
      s("systemctl list-timers 'werkbank-patch-agent*' --no-pager"),
      s('systemctl status werkbank-patch-agent.service --no-pager -n 15'),
      s(`for f in /var/lib/werkbank-security/report.json /var/lib/srp-security/report.json; do sudo test -s "$f" && echo "Härtungsbericht: $f ($(sudo stat -c %y "$f" | cut -d. -f1))"; done`),
      s("sudo grep -hs '^SECURITY_REPORT=' /etc/werkbank-agent/agent.conf || echo 'SECURITY_REPORT=auto (Standard)'"),
      s(`if [ -x ${CHECK} ]; then echo "Härtungsprüfung $(${CHECK} --version) installiert (wird gemeldet, wenn es keinen Härtungsbericht gibt)"; else echo 'Härtungsprüfung nicht installiert'; fi`),
    ],
  },
  {
    key: 'agent-dry-run', rev: 1, name: 'Patch-Agent: Probelauf', category: 'Patch-Agent', chain: 'and', run: true,
    description: 'Zeigt, was der Agent melden würde, ohne etwas zu senden.',
    steps: [s(`sudo ${AGENT} --dry-run`)],
  },
  {
    key: 'werkbank-ca', rev: 3, name: 'Werkbank-Zertifikat vertrauen', category: 'Patch-Agent', chain: 'and', run: true,
    description: 'Holt die CA-Kette des Werkbank-Zertifikats (z. B. Bw-PKI), prüft ihre Prüfsumme gegen die Werkbank und nimmt sie in den Zertifikatsspeicher auf (Fedora: update-ca-trust, Debian/Ubuntu: update-ca-certificates). Entfernt das alte selbstsignierte Werkbank-Zertifikat.',
    steps: WERKBANK_CA_STEPS,
  },
  {
    key: 'werkbank-selfsigned', rev: 2, name: 'Selbstsigniertes Werkbank-Zertifikat vertrauen', category: 'Patch-Agent', chain: 'and', run: true,
    description: 'Nur solange die Werkbank ihr vorläufiges selbstsigniertes Zertifikat nutzt: holt es vom Server, vergleicht den SHA-256-Fingerabdruck mit dem der Werkbank und nimmt es nur bei Übereinstimmung in den Zertifikatsspeicher auf (Fedora: update-ca-trust, Debian/Ubuntu: update-ca-certificates).',
    steps: [
      s("openssl s_client -connect {{WERKBANK_HOST}} -servername {{WERKBANK_NAME}} </dev/null 2>/dev/null | openssl x509 -out /tmp/werkbank.crt"),
      s('fp=$(openssl x509 -in /tmp/werkbank.crt -noout -fingerprint -sha256 | cut -d= -f2) && echo "SHA-256 vom Server: $fp"'),
      s(`{ [ "$fp" = '{{WERKBANK_SHA256}}' ] && echo 'Stimmt mit der Werkbank überein.' || { echo 'ABWEICHUNG – Zertifikat wird nicht übernommen.'; false; }; }`),
      s('if command -v update-ca-trust >/dev/null; then sudo install -m 0644 /tmp/werkbank.crt /etc/pki/ca-trust/source/anchors/werkbank.crt && sudo update-ca-trust; else sudo install -m 0644 /tmp/werkbank.crt /usr/local/share/ca-certificates/werkbank.crt && sudo update-ca-certificates; fi', true),
      s(`${CURL} -fsS -o /dev/null ${AGENT_URL} && echo 'Die Werkbank ist jetzt vertrauenswürdig.'`),
      s('rm /tmp/werkbank.crt'),
    ],
  },
  {
    key: 'hardening-check', rev: 3, name: 'Härtungsprüfung laden, ausführen und melden', category: 'Härtung prüfen', chain: 'and', run: true,
    description: 'Lädt die Härtungsprüfung der Werkbank (Fedora/RHEL, Ubuntu/Debian; ändert nichts), zeigt das Ergebnis und meldet es über den Patch-Agent an Sicherheit → Härtung. Danach meldet der Server stündlich. Server mit harden.sh melden weiter ihren eigenen Bericht. Richtet bei Bedarf vorher die CA-Kette der Werkbank ein.',
    steps: [
      s('sudo -v'),
      ...ENSURE_TRUST,
      s(`sudo ${CURL} -fsSLo ${CHECK} ${CHECK_URL}`, true),
      s(`sudo chmod 0755 ${CHECK}`),
      s(`{ sudo ${CHECK}; true; }`),
      s(`if sudo test -s /etc/werkbank-agent/token; then sudo ${CURL} -fsSLo ${AGENT} ${AGENT_URL} && sudo chmod 0755 ${AGENT} && sudo ${AGENT} && echo 'An die Werkbank gemeldet: Sicherheit → Härtung.'; else echo 'Patch-Agent fehlt: zuerst „Patch-Agent installieren“ (Patch-Stand → Per SSH einrichten), dann meldet der Server stündlich.'; fi`),
    ],
  },
  {
    key: 'hardening-quick', rev: 2, name: 'Härtung: Schnellcheck', category: 'Härtung prüfen', chain: 'seq', run: true,
    description: 'Nur lesend, für Fedora und Ubuntu: wichtigste SSH-Vorgaben, Firewall, automatische Updates, auditd, SELinux/AppArmor, Zeit und interne Zeitserver, Konten, sudo, Neustart.',
    steps: [
      s(`sudo -v; NTP_SERVERS='${NTP}'; c(){ if eval "$2" >/dev/null 2>&1; then printf '  \\033[32mOK\\033[0m     %s\\n' "$1"; else printf '  \\033[31mOFFEN\\033[0m  %s\\n' "$1"; fi; }; S=$(sudo sshd -T 2>/dev/null | tr 'A-Z' 'a-z'); echo '--- SSH'`),
      s(`c 'Root-Anmeldung aus (PermitRootLogin no)' 'grep -qx "permitrootlogin no" <<<"$S"'`),
      s(`c 'Nur Schlüssel (PasswordAuthentication no)' 'grep -qx "passwordauthentication no" <<<"$S"'`),
      s(`c 'KbdInteractiveAuthentication no' 'grep -qx "kbdinteractiveauthentication no" <<<"$S"'`),
      s(`c 'X11Forwarding no' 'grep -qx "x11forwarding no" <<<"$S"'`),
      s(`c 'MaxAuthTries höchstens 4' '[ "$(grep -Po "^maxauthtries \\K[0-9]+" <<<"$S")" -le 4 ]'`),
      s(`c 'Keine CBC-/SHA1-Verfahren' '[ -n "$S" ] && ! grep -E "^(ciphers|macs) " <<<"$S" | grep -qiE "cbc|hmac-sha1|md5"'`),
      s(`echo '--- System'; c 'Firewall aktiv' 'systemctl is-active -q firewalld || grep -qs "^ENABLED=yes" /etc/ufw/ufw.conf || systemctl is-active -q nftables'`),
      s(`c 'Automatische Updates' 'systemctl is-active -q dnf5-automatic.timer || systemctl is-active -q dnf-automatic.timer || grep -qs "Unattended-Upgrade \\"1\\"" /etc/apt/apt.conf.d/20auto-upgrades'`),
      s(`c 'auditd läuft' 'systemctl is-active -q auditd'`),
      s(`c 'SELinux enforcing bzw. AppArmor aktiv' '[ "$(getenforce 2>/dev/null)" = Enforcing ] || sudo aa-status --enabled'`),
      s(`c 'Uhrzeit synchronisiert' '[ "$(timedatectl show -p NTPSynchronized --value)" = yes ]'`),
      s(`c "Interne Zeitserver eingetragen (\${NTP_SERVERS})" '( for n in $NTP_SERVERS; do cat /etc/chrony.conf /etc/chrony.d/*.conf /etc/chrony/chrony.conf /etc/chrony/conf.d/*.conf /etc/chrony/sources.d/*.sources /etc/systemd/timesyncd.conf /etc/systemd/timesyncd.conf.d/*.conf 2>/dev/null | grep -v "^[[:space:]]*#" | grep -qwF "$n" || exit 1; done )'`),
      s(`echo '--- Konten'; c 'Nur root hat UID 0' '[ "$(awk -F: "\\$3==0" /etc/passwd | wc -l)" -eq 1 ]'`),
      s(`c 'Keine Konten ohne Kennwort' '! sudo awk -F: "\\$2==\\"\\"" /etc/shadow | grep -q .'`),
      s(`c 'sudo nur mit Kennwort (kein NOPASSWD)' '! sudo grep -rqsE "^[^#]*NOPASSWD" /etc/sudoers /etc/sudoers.d/'`),
      s(`c 'Kein Neustart ausstehend' '[ ! -e /var/run/reboot-required ] && { ! command -v needs-restarting || needs-restarting -r; }'`),
      s('unset -f c; unset S NTP_SERVERS'),
    ],
  },
  {
    key: 'ntp-set', rev: 1, name: 'Interne Zeitserver eintragen', category: 'Härtung einstellen', chain: 'and', run: true,
    description: `Trägt die internen Zeitserver (${NTP}) ein und schaltet öffentliche Pools ab: mit chrony (Fedora/RHEL, Ubuntu mit chrony) unter /etc/chrony.d bzw. /etc/chrony/conf.d, sonst mit systemd-timesyncd (Ubuntu-Standard). Ändert den Server – jeder ändernde Schritt wird bestätigt. Alte chrony.conf bleibt als .werkbank-bak.`,
    steps: [
      s(`sudo -v; NTP='${NTP}'; if systemctl is-active -q chronyd || systemctl is-active -q chrony || command -v chronyd >/dev/null; then T=chrony; else T=timesyncd; fi; echo "Zeitdienst: $T, Zeitserver: $NTP"`),
      s(`if [ "$T" = chrony ]; then C=/etc/chrony.conf; D=/etc/chrony.d; [ -f /etc/chrony/chrony.conf ] && C=/etc/chrony/chrony.conf && D=/etc/chrony/conf.d; sudo install -d -m 0755 $D && printf 'server %s iburst\\n' $NTP | sudo tee $D/90-werkbank-ntp.conf >/dev/null && { sudo grep -qE "^[[:space:]]*(confdir|include)[[:space:]]+$D" $C || printf '\\nconfdir %s\\n' $D | sudo tee -a $C >/dev/null; } && sudo sed -i.werkbank-bak -E 's/^(pool|server)[[:space:]]/# \\1 /' $C && { sudo systemctl restart chronyd 2>/dev/null || sudo systemctl restart chrony; } && { sudo systemctl enable -q chronyd 2>/dev/null || sudo systemctl enable -q chrony 2>/dev/null || true; }; fi`, true),
      s(`if [ "$T" = timesyncd ]; then sudo install -d -m 0755 /etc/systemd/timesyncd.conf.d && printf '[Time]\\nNTP=%s\\nFallbackNTP=\\n' "$NTP" | sudo tee /etc/systemd/timesyncd.conf.d/90-werkbank-ntp.conf >/dev/null && sudo timedatectl set-ntp true && sudo systemctl restart systemd-timesyncd; fi`, true),
      s(`sleep 5; if [ "$T" = chrony ]; then chronyc -n sources; else timedatectl show-timesync -p SystemNTPServers -p ServerAddress; fi; timedatectl | grep -i synchron`),
      s('unset NTP T C D'),
    ],
  },
  {
    key: 'log-client-csr', rev: 2, name: 'Log-Weiterleitung: Antrag erzeugen', category: 'Log-Server', chain: 'and', run: true,
    description: 'Lädt werkbank-log-client.sh von der Werkbank, erzeugt hier den Schlüssel (verlässt den Server nie) und gibt den Zertifikatsantrag aus. Antrag auf dem Log-Server mit „sudo logserver-ctl client-signieren <name> <ip>“ signieren und den ausgegebenen Block hier im Terminal einfügen – danach gehen Journal, auditd und Container-Protokolle per TLS an den Log-Server.',
    steps: [
      s('sudo -v'),
      ...ENSURE_TRUST,
      s(`sudo ${CURL} -fsSLo ${LOGC} ${LOGC_URL}`, true),
      s(`sudo chmod 0755 ${LOGC}`),
      s(`sudo ${LOGC} --csr "$(hostname -s | tr 'A-Z' 'a-z')"`),
      s(`echo "IP dieses Servers für client-signieren: $(hostname -I | cut -d' ' -f1)"`),
    ],
  },
  {
    key: 'log-client-status', rev: 1, name: 'Log-Weiterleitung: Status und Testmeldung', category: 'Log-Server', chain: 'seq', run: true,
    description: 'Zeigt Ziel, Verbindung, Puffer und Zertifikat der Log-Weiterleitung und schickt eine Testmeldung (auf dem Log-Server: sudo logserver-ctl suche werkbank-log-test --tage 1).',
    steps: [s(`sudo ${LOGC} --test`)],
  },
  {
    key: 'hardened-malloc', rev: 1, name: 'hardened_malloc einrichten', category: 'Härtung einstellen', chain: 'and', run: true,
    description: 'Heap-Härtung (GrapheneOS hardened_malloc) für sshd, rsyslog, chronyd, nginx u. a.: baut den geprüften GitHub-Stand (Compiler danach wieder entfernt) und bindet ihn je Dienst per systemd-Drop-in ein. Dienste starten neu, SSH-Sitzungen bleiben; startet einer damit nicht, läuft er ohne weiter. Fedora/RHEL, Ubuntu/Debian (gcc ab 14). Zurück: sudo /usr/local/sbin/hardened-malloc.sh --entfernen',
    steps: [
      s('sudo -v'),
      ...ENSURE_TRUST,
      s(`sudo curl --noproxy '*' -fsSLo ${HMALLOC} ${HMALLOC_URL}`, true),
      s(`sudo chmod 0755 ${HMALLOC}`),
      s(`sudo ${HMALLOC}`, true),
      s(`sudo ${HMALLOC} --status`),
    ],
  },
  {
    key: 'anwendungskontrolle-bericht', rev: 1, name: 'Anwendungskontrolle: Bericht (fapolicyd)', category: 'Härtung prüfen', chain: 'seq', run: true,
    description: 'Modus der Anwendungskontrolle und was in den letzten 7 Tagen gesperrt wurde bzw. im Beobachtungsmodus gesperrt worden wäre (Programm → Datei). Nur auf Servern mit der Härtung (harden.sh). Eigene Programme aufnehmen: sudo anwendungskontrolle vertrauen /pfad',
    steps: [s('sudo /usr/local/sbin/anwendungskontrolle status'), s('sudo /usr/local/sbin/anwendungskontrolle bericht 7')],
  },
  {
    key: 'anwendungskontrolle-erzwingen', rev: 1, name: 'Anwendungskontrolle scharf schalten', category: 'Härtung einstellen', chain: 'and', run: true,
    description: 'Schaltet fapolicyd vom Beobachtungsmodus in den scharfen Modus: Programme, die weder aus einem signierten Paket noch aus der Vertrauensliste stammen, starten nicht mehr. Bricht ab, wenn es in den letzten 7 Tagen mögliche Sperren gab. Zurück: sudo anwendungskontrolle beobachten',
    steps: [s('sudo /usr/local/sbin/anwendungskontrolle erzwingen', true), s('sudo /usr/local/sbin/anwendungskontrolle status')],
  },
  {
    key: 'hardening-verify', rev: 2, name: 'Härtung: Gesamtprüfung (verify.sh)', category: 'Härtung prüfen', chain: 'and', run: true,
    description: 'Alle Prüfungen der BSI-Härtung (PASS/FAIL/SKIP). Nur auf Servern, die mit harden.sh gehärtet sind (Werkbank, Portal).',
    steps: [s("if [ -x /usr/local/libexec/werkbank/verify.sh ]; then sudo /usr/local/libexec/werkbank/verify.sh; elif [ -x /usr/local/libexec/srp/verify.sh ]; then sudo /usr/local/libexec/srp/verify.sh; else echo 'verify.sh fehlt: Server ist nicht mit harden.sh gehärtet – „Härtungsprüfung laden, ausführen und melden“ nutzen.'; fi")],
  },
  {
    key: 'hardening-sshd', rev: 1, name: 'SSH-Konfiguration anzeigen', category: 'Härtung prüfen', chain: 'and', run: true,
    description: 'Wirksame sshd-Einstellungen (sshd -T), gefiltert auf die sicherheitsrelevanten.',
    steps: [s("sudo sshd -T | grep -Ei '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|permitemptypasswords|x11forwarding|allowtcpforwarding|allowagentforwarding|maxauthtries|maxsessions|logingracetime|clientaliveinterval|clientalivecountmax|allowgroups|allowusers|loglevel|ciphers|macs|kexalgorithms) '")],
  },
  {
    key: 'hardening-firewall', rev: 1, name: 'Firewall anzeigen', category: 'Härtung prüfen', chain: 'and', run: true,
    description: 'Regeln von firewalld, ufw oder nftables – je nachdem, was installiert ist. Nur lesend.',
    steps: [s('if systemctl is-active -q firewalld; then sudo firewall-cmd --list-all; elif [ -e /etc/ufw/ufw.conf ]; then sudo ufw status verbose; else sudo nft list ruleset; fi')],
  },
  {
    key: 'hardening-ports', rev: 1, name: 'Offene Ports', category: 'Härtung prüfen', chain: 'and', run: true,
    description: 'Alle lauschenden TCP/UDP-Ports mit Prozess.',
    steps: [s('sudo ss -tulpn')],
  },
  {
    key: 'hardening-logins', rev: 1, name: 'Fehlgeschlagene SSH-Anmeldungen (24 h)', category: 'Härtung prüfen', chain: 'and', run: true,
    description: 'Die letzten 30 fehlgeschlagenen oder ungültigen SSH-Anmeldungen aus dem Journal.',
    steps: [s("sudo journalctl -u sshd -u ssh --since -24h --no-pager | grep -Ei 'failed|invalid' | tail -30")],
  },
];
