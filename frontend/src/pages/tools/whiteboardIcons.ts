/** Icon-Gruppen für das Whiteboard (Namen aus components/tabler-icons.ts) und deutsche Bezeichnungen für Suche/Tooltip. */
export const WB_ICON_GROUPS: { name: string; icons: string[] }[] = [
  { name: 'Server & Netz', icons: ['server2', 'server', 'dns', 'database', 'router', 'switch', 'firewall', 'wifi', 'antenna', 'lan', 'topology', 'sitemap', 'cloud', 'cloud_lock', 'vpn', 'cable', 'plug', 'power', 'cpu', 'box', 'backup', 'world'] },
  { name: 'Geräte', icons: ['desktop', 'laptop', 'monitor', 'tablet', 'phone', 'printer2', 'keyboard', 'mouse', 'headset', 'camera', 'video', 'dock', 'barcode', 'device_desktop_cog'] },
  { name: 'Systeme', icons: ['brand_windows', 'brand_ubuntu', 'brand_debian', 'brand_redhat', 'brand_docker', 'terminal', 'code', 'braces', 'apps'] },
  { name: 'Sicherheit', icons: ['shield', 'shield_check', 'shield_lock', 'shield_x', 'lock', 'lock_open', 'key', 'key_round', 'fingerprint', 'certificate', 'password_user', 'bug'] },
  { name: 'Personen', icons: ['user', 'users_group', 'users_online', 'admin', 'support', 'headset', 'user_check', 'user_x', 'building', 'home'] },
  { name: 'Markierungen', icons: ['circle_check', 'alert_triangle', 'x', 'warning', 'info', 'question', 'star', 'flag', 'map_pin', 'bell', 'bolt', 'flame', 'lightbulb', 'target', 'rocket', 'thumb_up', 'clock_check', 'calendar_time'] },
  { name: 'Dateien & Daten', icons: ['file', 'file_text', 'folder', 'archive', 'mail', 'chat', 'ticket', 'chart_line', 'chart_pie', 'table', 'package'] },
];

const LABELS: Record<string, string> = {
  server2: 'Server', server: 'Server-Rack', dns: 'DNS', database: 'Datenbank', router: 'Router', switch: 'Switch', firewall: 'Firewall', wifi: 'WLAN',
  antenna: 'Antenne / Funk', lan: 'LAN', topology: 'Topologie', sitemap: 'Struktur', cloud: 'Cloud', cloud_lock: 'Cloud (gesichert)', vpn: 'VPN', cable: 'Kabel',
  plug: 'Stecker', power: 'Strom', cpu: 'CPU', box: 'Box / Appliance', backup: 'Backup', world: 'Internet', desktop: 'PC', laptop: 'Laptop', monitor: 'Monitor',
  tablet: 'Tablet', phone: 'Telefon', printer2: 'Drucker', keyboard: 'Tastatur', mouse: 'Maus', headset: 'Headset', camera: 'Kamera', video: 'Video', dock: 'Dockingstation',
  barcode: 'Barcode', device_desktop_cog: 'Client-Verwaltung', brand_windows: 'Windows', brand_ubuntu: 'Ubuntu', brand_debian: 'Debian', brand_redhat: 'Red Hat / Fedora',
  brand_docker: 'Docker', terminal: 'Terminal', code: 'Code', braces: 'Konfiguration', apps: 'Anwendungen', shield: 'Schutz', shield_check: 'Geprüft',
  shield_lock: 'Gesichert', shield_x: 'Ungeschützt', lock: 'Schloss', lock_open: 'Offen', key: 'Schlüssel', key_round: 'Schlüssel rund', fingerprint: 'Fingerabdruck',
  certificate: 'Zertifikat', password_user: 'Kennwort', bug: 'Fehler / Schadcode', user: 'Person', users_group: 'Gruppe', users_online: 'Online',
  admin: 'Administration', support: 'Support', user_check: 'Berechtigt', user_x: 'Gesperrt', building: 'Gebäude', home: 'Homeoffice', circle_check: 'Erledigt',
  alert_triangle: 'Warnung', x: 'Kreuz', warning: 'Achtung', info: 'Info', question: 'Frage', star: 'Stern', flag: 'Flagge', map_pin: 'Standort', bell: 'Alarm',
  bolt: 'Störung', flame: 'Brand / kritisch', lightbulb: 'Idee', target: 'Ziel', rocket: 'Start', thumb_up: 'Gut', clock_check: 'Termin erledigt',
  calendar_time: 'Wartungsfenster', file: 'Datei', file_text: 'Dokument', folder: 'Ordner', archive: 'Archiv', mail: 'E-Mail', chat: 'Chat', ticket: 'Ticket',
  chart_line: 'Diagramm', chart_pie: 'Kreisdiagramm', table: 'Tabelle', package: 'Paket',
};

export const iconLabel = (n: string) => LABELS[n] ?? n.replace(/_/g, ' ');
