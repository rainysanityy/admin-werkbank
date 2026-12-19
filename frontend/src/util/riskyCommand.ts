/**
 * Befehle, die Dienste unterbrechen, Daten löschen oder Pakete/Benutzer ändern (gleiche Liste wie backend/src/routes/ssh.ts).
 * Nur Schutz vor dem versehentlichen Klick – kein Sicherheitsfilter.
 */
const RISKY = [
  /\b(reboot|shutdown|poweroff|halt)\b(?![-.])/, /\binit\s+[06]\b/, /\brm\s+(-[a-zA-Z]*\s+)*-[a-zA-Z]*[rRf]/, /\bmkfs(\.\w+)?\b/, /\bdd\s+.*\bof=/, /\bwipefs\b/,
  /\b(fdisk|parted|sgdisk|lvremove|vgremove|pvremove)\b/,
  /\bsystemctl\s+(.*\s)?(stop|restart|disable|mask|kill|isolate|reboot|poweroff|halt)\b/,
  /\b(dnf|yum)\s+(.*\s)?(update|upgrade|remove|erase|autoremove|distro-sync|downgrade)\b/,
  /\bapt(-get)?\s+(.*\s)?(upgrade|dist-upgrade|full-upgrade|remove|purge|autoremove)\b/,
  /\bzypper\s+(.*\s)?(up|update|dup|dist-upgrade|rm|remove|patch)\b/,
  /(?<!\/etc\/)\b(userdel|usermod|groupdel|passwd|chpasswd)\b(?![-.])/, /\b(chmod|chown|chgrp)\s+(.*\s)?-[a-zA-Z]*R/,
  /\b(iptables|ip6tables|nft|firewall-cmd|ufw)\b(?![/.-])(?!\s+(status|--state|--list-all|--list-services|--list-ports|--get-default-zone|list\s+ruleset|-n?L|-S)(?=\s|$|[;&|)]))/, /\bkill(all)?\s+-9\b/, /\bpkill\b/, /\b(docker|podman)\s+(.*\s)?(rm|rmi|stop|kill|prune)\b/,
  /\bpodman\s+(.*\s)?(rm|rmi|stop|kill|prune)\b/, />\s*\/(etc|boot|dev\/sd)/, /\bcrontab\s+-r\b/,
];
export const isRiskyCommand = (cmd: string): boolean => RISKY.some((r) => r.test(cmd));
