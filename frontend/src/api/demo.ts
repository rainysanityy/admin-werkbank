/**
 * Demo-Modus (VITE_DEMO=1): beantwortet API-Aufrufe im Browser mit erfundenen Beispieldaten,
 * damit sich das Design ohne Backend und Keycloak prüfen lässt. Wird im normalen Build nicht geladen.
 */
import { demoWhiteboard } from './demoWhiteboard';
import { checkInfo } from './hardeningCatalog';
import type { AdminUser, RolesAdmin, AuditEntry, HardeningCheck, HostItem, Notice, MonitorListItem, ShareItem, StockArticle, StockCategory, StockDevice, StatusPageSettings, StockForecast, StockHandover, StockMovement, Subnet, VaultItem, SiteEntry, SiteView, VaultTransfer } from './types';

import { demoHomeTasks, demoTasks } from './demoTasks';
import { DEMO_ACCOUNTS, type DemoAccountId } from './demoAccounts';
import { demoTaskCtx } from './demoTaskSites';
import { demoRecurrences, demoRecurringSoon } from './demoRecurring';
import type { CalEntry, DocItem, MeetingSummary } from './types';
import type { AccountState, CertEntry, HygieneItem, HygieneReport, StockHistoryItem, StockPerson, StockPersonDetail, StockTicket, TaskItem } from './types';
import { demoFeatures, demoProfileParts, demoPublicMaintenances } from './demoFeatures';
import { demoLinks } from './demoLinks';
import { demoTransponders, EV as T_EVENTS, T as TRANSPONDERS } from './demoTransponders';
import { demoOnboarding } from './demoOnboarding';
import { demoOffboarding } from './demoOffboarding';
import { demoMeetings, demoTeamCalendar } from './demoMeetings';
import { demoSecurity } from './demoSecurity';

let seed = 42;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const inDays = (d: number) => new Date(now + d * 86_400_000).toISOString();

type M = Omit<MonitorListItem, 'recent' | 'uptime_24h' | 'status_since' | 'last_checked_at'> & { base: number; flaky?: number };
const MON: M[] = [
  { id: 'm1', name: 'Service-Portal', group_name: 'Anwendungen', kind: 'http', target: 'https://portal.example.local/api/health/ready', port: null, interval_s: 60, enabled: true, status: 'up', last_message: 'HTTP 200 · Zertifikat gültig noch 212 Tage', last_latency_ms: 38, cert_expires_at: inDays(212), host_id: 'h1', host_name: 'srv-portal01', base: 38 },
  { id: 'm2', name: 'Keycloak Anmeldung', group_name: 'Anwendungen', kind: 'http', target: 'https://portal.example.local/auth/realms/itportal', port: null, interval_s: 60, enabled: true, status: 'up', last_message: 'HTTP 200', last_latency_ms: 61, cert_expires_at: inDays(212), host_id: 'h1', host_name: 'srv-portal01', base: 60 },
  { id: 'm3', name: 'Intranet', group_name: 'Anwendungen', kind: 'http', target: 'https://intranet.example.local/', port: null, interval_s: 120, enabled: true, status: 'warn', last_message: 'HTTP 200 · Zertifikat läuft in 9 Tag(en) ab', last_latency_ms: 142, cert_expires_at: inDays(9), host_id: 'h4', host_name: 'srv-web02', base: 140 },
  { id: 'm4', name: 'Fileserver SMB', group_name: 'Infrastruktur', kind: 'tcp', target: 'srv-file01.example.local', port: 445, interval_s: 60, enabled: true, status: 'up', last_message: 'Port 445 erreichbar', last_latency_ms: 2, cert_expires_at: null, host_id: 'h2', host_name: 'srv-file01', base: 2 },
  { id: 'm5', name: 'Domänencontroller LDAPS', group_name: 'Infrastruktur', kind: 'tls', target: 'dc01.example.local', port: 636, interval_s: 300, enabled: true, status: 'up', last_message: 'TLSv1.3 · Zertifikat gültig noch 301 Tage', last_latency_ms: 9, cert_expires_at: inDays(301), host_id: 'h3', host_name: 'dc01', base: 9 },
  { id: 'm6', name: 'Backup-Server SSH', group_name: 'Infrastruktur', kind: 'tcp', target: '10.20.30.40', port: 22, interval_s: 60, enabled: true, status: 'down', last_message: 'Zeitüberschreitung (Port 22)', last_latency_ms: null, cert_expires_at: null, host_id: 'h5', host_name: 'srv-backup01', base: 4, flaky: 1 },
  { id: 'm7', name: 'Datenbank PostgreSQL', group_name: 'Infrastruktur', kind: 'tcp', target: 'srv-db01.example.local', port: 5432, interval_s: 60, enabled: true, status: 'maintenance', last_message: 'Wartung: Updates Datenbankserver', last_latency_ms: 1, cert_expires_at: null, host_id: 'h6', host_name: 'srv-db01', base: 1 },
  { id: 'm8', name: 'Core-Switch', group_name: 'Netzwerk', kind: 'ping', target: '10.20.0.1', port: null, interval_s: 30, enabled: true, status: 'up', last_message: 'Antwort in 1 ms', last_latency_ms: 1, cert_expires_at: null, host_id: 'h7', host_name: 'sw-core01', base: 1 },
  { id: 'm9', name: 'Firewall extern', group_name: 'Netzwerk', kind: 'ping', target: '10.20.0.254', port: null, interval_s: 30, enabled: true, status: 'up', last_message: 'Antwort in 3 ms', last_latency_ms: 3, cert_expires_at: null, host_id: 'h8', host_name: 'fw01', base: 3, flaky: 0.05 },
  { id: 'm10', name: 'Mailserver SMTP', group_name: 'Netzwerk', kind: 'tcp', target: 'mail.example.local', port: 25, interval_s: 60, enabled: true, status: 'up', last_message: 'Port 25 erreichbar', last_latency_ms: 12, cert_expires_at: null, host_id: null, host_name: null, base: 12 },
  { id: 'm11', name: 'Drucker 2. OG', group_name: 'Netzwerk', kind: 'ping', target: '10.20.40.21', port: null, interval_s: 300, enabled: false, status: 'paused', last_message: 'Pausiert', last_latency_ms: null, cert_expires_at: null, host_id: null, host_name: null, base: 5 },
  { id: 'm21', name: 'Dateiablage Nebenstandort', group_name: 'Nebenstandort', kind: 'tcp', target: '10.30.0.20', port: 445, interval_s: 60, enabled: true, status: 'up', last_message: 'Port 445 erreichbar', last_latency_ms: 6, cert_expires_at: null, host_id: 'h21', host_name: 'nst-file01', base: 6, site_id: 'st2' },
  { id: 'm31', name: 'Fachanwendung Leitstelle', group_name: 'Anwendungen', kind: 'http', target: 'https://leitstelle.nord.example.local/', port: null, interval_s: 60, enabled: true, status: 'warn', last_message: 'HTTP 200 · Zertifikat läuft in 12 Tag(en) ab', last_latency_ms: 74, cert_expires_at: inDays(12), host_id: 'h31', host_name: 'nord-app01', base: 74, site_id: 'st3' },
  { id: 'm32', name: 'Dateiablage', group_name: 'Infrastruktur', kind: 'tcp', target: '10.40.0.20', port: 445, interval_s: 60, enabled: true, status: 'up', last_message: 'Port 445 erreichbar', last_latency_ms: 3, cert_expires_at: null, host_id: 'h32', host_name: 'nord-file01', base: 3, site_id: 'st3' },
  { id: 'm33', name: 'Router Außenstelle', group_name: 'Infrastruktur', kind: 'ping', target: '10.40.0.1', port: null, interval_s: 60, enabled: true, status: 'up', last_message: 'Antwort in 2 ms', last_latency_ms: 2, cert_expires_at: null, host_id: null, host_name: null, base: 2, site_id: 'st3' },
];

function recent(m: M): [string, number | null][] {
  return Array.from({ length: 40 }, (_, i) => {
    if (m.status === 'paused') return ['up', m.base] as [string, number];
    if (m.status === 'down' && i >= 36) return ['down', null];
    if (m.status === 'maintenance' && i >= 37) return ['maint', null];
    if (m.flaky && rnd() < m.flaky * 0.08) return ['down', null];
    const v = Math.max(1, Math.round(m.base * (0.7 + rnd() * 0.7)));
    return [m.status === 'warn' ? 'warn' : 'up', v];
  });
}
const PUBLIC: Record<string, [string, string]> = { m1: ['Service-Portal', 'Anwendungen'], m2: ['Anmeldung', 'Anwendungen'], m3: ['Intranet', 'Anwendungen'],
  m4: ['Dateiablage (Laufwerke)', 'Arbeitsplatz'], m10: ['E-Mail', 'Arbeitsplatz'], m11: ['Drucker 2. OG', 'Arbeitsplatz'] };
const MONITORS: MonitorListItem[] = MON.map((m) => ({
  ...m, public_name: PUBLIC[m.id]?.[0] ?? null, public_group: PUBLIC[m.id]?.[1] ?? '', recent: recent(m), status_since: ago(m.status === 'down' ? 4 : m.status === 'warn' ? 60 * 26 : 60 * 24 * 9),
  last_checked_at: ago(rnd()), uptime_24h: m.status === 'paused' ? null : String(m.status === 'down' ? 99.31 : m.flaky ? 99.86 : 100),
}));

const EVENTS = [
  { id: 1, ts: ago(4), from_status: 'up', to_status: 'down', message: 'Zeitüberschreitung (Port 22)', monitor_id: 'm6', name: 'Backup-Server SSH' },
  { id: 2, ts: ago(60 * 26), from_status: 'up', to_status: 'warn', message: 'Zertifikat läuft in 10 Tag(en) ab', monitor_id: 'm3', name: 'Intranet' },
  { id: 3, ts: ago(60 * 31), from_status: 'down', to_status: 'up', message: 'Antwort in 3 ms', monitor_id: 'm9', name: 'Firewall extern' },
  { id: 4, ts: ago(60 * 31 + 3), from_status: 'up', to_status: 'down', message: 'Keine Antwort auf Ping', monitor_id: 'm9', name: 'Firewall extern' },
  { id: 5, ts: ago(60 * 24 * 3), from_status: 'down', to_status: 'up', message: 'HTTP 200', monitor_id: 'm1', name: 'Service-Portal' },
];

const SUBNETS: Subnet[] = [
  { id: 's1', cidr: '10.20.0.0/24', name: 'Netzwerk-Management', vlan: 10, gateway: '10.20.0.1', dns_servers: '10.20.30.5, 10.20.30.6', location: 'RZ 1', notes: '' },
  { id: 's2', cidr: '10.20.30.0/24', name: 'Servernetz RZ 1', vlan: 30, gateway: '10.20.30.1', dns_servers: '10.20.30.5, 10.20.30.6', location: 'RZ 1', notes: 'Nur statische Adressen, kein DHCP.' },
  { id: 's3', cidr: '10.20.40.0/26', name: 'Drucker', vlan: 40, gateway: '10.20.40.1', dns_servers: '10.20.30.5', location: 'Gebäude A', notes: '' },
  { id: 's4', cidr: '10.20.50.0/28', name: 'DMZ', vlan: 50, gateway: '10.20.50.1', dns_servers: '', location: 'RZ 1', notes: '' },
  { id: 's21', cidr: '10.30.0.0/24', name: 'Servernetz Nebenstandort', vlan: 130, gateway: '10.30.0.1', dns_servers: '10.20.30.5', location: 'Gebäude C', notes: '', site_id: 'st2' },
  { id: 's31', cidr: '10.40.0.0/24', name: 'Servernetz Nord', vlan: 20, gateway: '10.40.0.1', dns_servers: '10.40.0.5', location: 'Technikraum EG', notes: '', site_id: 'st3' },
];

const HOSTS: HostItem[] = [
  { id: 'h7', hostname: 'sw-core01', ip: '10.20.0.2', mac: '00:1a:2b:3c:4d:01', kind: 'network', environment: 'prod', os: 'Switch-OS 17.9', purpose: 'Core-Switch Serverraum', location: 'RZ 1, Rack A1', responsible: 'Team Netz', tags: ['netzwerk'], notes: '' },
  { id: 'h8', hostname: 'fw01', ip: '10.20.0.254', mac: null, kind: 'appliance', environment: 'prod', os: 'Firewall-Appliance', purpose: 'Perimeter-Firewall', location: 'RZ 1, Rack A1', responsible: 'Team Netz', tags: ['firewall'], notes: '' },
  { id: 'h1', hostname: 'srv-portal01', ip: '10.20.30.11', mac: '52:54:00:aa:10:11', kind: 'vm', environment: 'prod', os: 'AlmaLinux 10.3', purpose: 'Service-Portal, Keycloak, nginx (Podman rootless)', location: 'RZ 1, Cluster 1', responsible: 'M. Beispiel', tags: ['docker', 'bsi-gehärtet'], notes: '' },
  { id: 'h9', hostname: 'srv-werkbank01', ip: '10.20.30.12', mac: '52:54:00:aa:10:12', kind: 'vm', environment: 'prod', os: 'AlmaLinux 10.3', purpose: 'Admin-Werkbank', location: 'RZ 1, Cluster 1', responsible: 'M. Beispiel', tags: ['docker', 'bsi-gehärtet'], notes: '' },
  { id: 'h2', hostname: 'srv-file01', ip: '10.20.30.20', mac: '52:54:00:aa:10:20', kind: 'server', environment: 'prod', os: 'Windows Server 2025', purpose: 'Dateiablage Abteilungen', location: 'RZ 1, Rack B4', responsible: 'A. Muster', tags: ['smb'], notes: '' },
  { id: 'h3', hostname: 'dc01', ip: '10.20.30.5', mac: '52:54:00:aa:10:05', kind: 'vm', environment: 'prod', os: 'Windows Server 2025', purpose: 'Domänencontroller, DNS', location: 'RZ 1, Cluster 1', responsible: 'A. Muster', tags: ['ad', 'dns'], notes: '' },
  { id: 'h10', hostname: 'dc02', ip: '10.20.30.6', mac: '52:54:00:aa:10:06', kind: 'vm', environment: 'prod', os: 'Windows Server 2025', purpose: 'Domänencontroller, DNS', location: 'RZ 2, Cluster 2', responsible: 'A. Muster', tags: ['ad', 'dns'], notes: '' },
  { id: 'h6', hostname: 'srv-db01', ip: '10.20.30.30', mac: '52:54:00:aa:10:30', kind: 'vm', environment: 'prod', os: 'Rocky Linux 10', purpose: 'PostgreSQL für Fachanwendungen', location: 'RZ 1, Cluster 1', responsible: 'M. Beispiel', tags: ['datenbank'], notes: '' },
  { id: 'h5', hostname: 'srv-backup01', ip: '10.20.30.40', mac: '3c:ec:ef:00:00:40', kind: 'server', environment: 'prod', os: 'AlmaLinux 10.3', purpose: 'Backup (Borg), Offsite-Sync', location: 'RZ 2, Rack C2', responsible: 'M. Beispiel', tags: ['backup'], notes: '' },
  { id: 'h4', hostname: 'srv-web02', ip: '10.20.30.51', mac: '52:54:00:aa:10:51', kind: 'vm', environment: 'prod', os: 'Debian 13', purpose: 'Intranet', location: 'RZ 1, Cluster 1', responsible: 'B. Test', tags: ['web'], notes: '' },
  { id: 'h11', hostname: 'srv-test01', ip: '10.20.30.200', mac: null, kind: 'vm', environment: 'test', os: 'AlmaLinux 10.3', purpose: 'Testumgebung Updates', location: 'RZ 1, Cluster 1', responsible: 'M. Beispiel', tags: [], notes: '' },
  { id: 'h12', hostname: 'prn-2og-01', ip: '10.20.40.21', mac: '00:80:77:12:34:56', kind: 'printer', environment: 'prod', os: '', purpose: 'Multifunktionsdrucker 2. OG', location: 'Gebäude A, 2. OG', responsible: 'UHD', tags: [], notes: '' },
  { id: 'h21', hostname: 'nst-file01', ip: '10.30.0.20', mac: null, kind: 'server', environment: 'prod', os: 'Windows Server 2025', purpose: 'Dateiablage Nebenstandort', location: 'Gebäude C, Rack 1', responsible: 'A. Muster', tags: [], notes: '', site_id: 'st2' },
  { id: 'h22', hostname: 'nst-print01', ip: '10.30.0.31', mac: null, kind: 'vm', environment: 'prod', os: 'Windows Server 2025', purpose: 'Druckserver', location: 'Gebäude C, Rack 1', responsible: 'A. Muster', tags: [], notes: '', site_id: 'st2' },
  { id: 'h31', hostname: 'nord-app01', ip: '10.40.0.11', mac: null, kind: 'vm', environment: 'prod', os: 'AlmaLinux 10.3', purpose: 'Fachanwendung Leitstelle', location: 'Technikraum EG', responsible: 'T. Muster', tags: [], notes: '', site_id: 'st3' },
  { id: 'h32', hostname: 'nord-file01', ip: '10.40.0.20', mac: null, kind: 'server', environment: 'prod', os: 'Windows Server 2025', purpose: 'Dateiablage', location: 'Technikraum EG', responsible: 'T. Muster', tags: [], notes: '', site_id: 'st3' },
];
const ipNum = (ip: string) => ip.split('.').reduce((a, b) => a * 256 + Number(b), 0);
const inNet = (ip: string, cidr: string) => {
  const [n, p] = cidr.split('/'); const size = 2 ** (32 - Number(p));
  return ipNum(ip) >= ipNum(n!) && ipNum(ip) < ipNum(n!) + size;
};
for (const x of [...HOSTS, ...SUBNETS, ...MONITORS]) {
  x.site_id ??= 'st1'; x.site_name = { st1: 'Hauptstandort', st2: 'Nebenstandort' }[x.site_id] ?? 'Außenstelle Nord';
}
for (const h of HOSTS) {
  const s = SUBNETS.find((x) => inNet(h.ip, x.cidr));
  h.subnet_id = s?.id ?? null; h.subnet_name = s?.name ?? null; h.vlan = s?.vlan ?? null;
  h.monitor_status = MONITORS.find((m) => m.host_id === h.id)?.status ?? null;
  h.updated_by = 'mbeispiel'; h.updated_at = ago(60 * 24 * 4);
}

const v = (x: Partial<VaultItem> & Pick<VaultItem, 'id' | 'kind' | 'name'>): VaultItem => ({
  username: '', url: '', host_id: null, host_name: null, tags: [], description: '', secret_fields: [], cert_subject: null, cert_issuer: null,
  cert_serial: null, cert_sha256: null, cert_not_before: null, cert_not_after: null, cert_san: null, updated_by: 'mbeispiel', updated_at: ago(60 * 30),
  secret_changed_at: ago(60 * 24 * 40), site_id: 'st1', site_name: 'Hauptstandort', ...x,
});
const VAULT: VaultItem[] = [
  v({ id: 'v20', kind: 'password', name: 'Domänen-Admin (Tier 1)', username: 'ZSAN\\adm-mbeispiel', tags: ['rdp'], secret_fields: ['password'], rdp_only: true, owner_name: 'Max Beispiel', mine: true, description: 'Für Remotedesktop auf die Domänencontroller' }),
  v({ id: 'v21', kind: 'password', name: 'Lokaler Admin srv-file01', username: 'Administrator', host_name: 'srv-file01', tags: ['rdp'], secret_fields: ['password'], secret_changed_at: ago(60 * 24 * 236) }),
  v({ id: 'v1', kind: 'password', name: 'iDRAC srv-backup01', username: 'root', url: 'https://10.20.0.40', host_name: 'srv-backup01', tags: ['notfall', 'bmc'], secret_fields: ['password'], secret_changed_at: ago(60 * 24 * 412) }),
  v({ id: 'v2', kind: 'password', name: 'Keycloak Master-Admin', username: 'kcadmin', url: 'https://portal.example.local/auth/admin/', host_name: 'srv-portal01', tags: ['notfall'], secret_fields: ['password'], description: 'Nur lokal auf dem Server erreichbar' }),
  v({ id: 'v3', kind: 'tls', name: 'intranet.example.local', host_name: 'srv-web02', cert_subject: 'CN=intranet.example.local', cert_issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', cert_san: 'DNS:intranet.example.local', cert_not_before: inDays(-356), cert_not_after: inDays(9), cert_sha256: 'A1:B2:C3:D4:E5:F6:07:18:29:3A:4B:5C:6D:7E:8F:90:A1:B2:C3:D4:E5:F6:07:18:29:3A:4B:5C:6D:7E:8F:90', secret_fields: ['p12', 'p12Password'], tags: ['web'] }),
  v({ id: 'v5', kind: 'tls', name: 'werkbank.example.local (2027)', cert_subject: 'CN=werkbank.example.local', cert_issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', cert_san: 'DNS:werkbank.example.local', cert_not_before: inDays(-1), cert_not_after: inDays(364), cert_sha256: '5A:A7:65:6C:19:0B:D2:44:8E:F1:37:C6:0A:9D:52:E8:5A:A7:65:6C:19:0B:D2:44:8E:F1:37:C6:0A:9D:52:E8', secret_fields: ['p12', 'p12Password'] }),
  v({ id: 'v4', kind: 'tls', name: 'portal.example.local', host_name: 'srv-portal01', cert_subject: 'CN=portal.example.local', cert_issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', cert_san: 'DNS:portal.example.local', cert_not_before: inDays(-153), cert_not_after: inDays(212), cert_sha256: '0F:1E:2D:3C:4B:5A:69:78:87:96:A5:B4:C3:D2:E1:F0:0F:1E:2D:3C:4B:5A:69:78:87:96:A5:B4:C3:D2:E1:F0', secret_fields: ['p12', 'p12Password'] }),
  v({ id: 'v5', kind: 'smime', name: 'Funktionspostfach IT-Leitstelle', cert_subject: 'CN=IT-Leitstelle, E=it-leitstelle@example.org', cert_issuer: 'CN=Beispiel Mail CA, O=Beispiel', cert_not_before: inDays(-700), cert_not_after: inDays(24), cert_sha256: '55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44', secret_fields: ['p12', 'p12Password'], tags: ['e-mail'] }),
  v({ id: 'v6', kind: 'smime', name: 'Funktionspostfach Servicedesk', cert_subject: 'CN=Servicedesk, E=servicedesk@example.org', cert_issuer: 'CN=Beispiel Mail CA, O=Beispiel', cert_not_before: inDays(-120), cert_not_after: inDays(610), cert_sha256: '12:34:56:78:9A:BC:DE:F0:12:34:56:78:9A:BC:DE:F0:12:34:56:78:9A:BC:DE:F0:12:34:56:78:9A:BC:DE:F0', secret_fields: ['p12', 'p12Password'], tags: ['e-mail'] }),
  v({ id: 'v7', kind: 'ssh', name: 'Deploy-Schlüssel Backup', username: 'borg', host_name: 'srv-backup01', secret_fields: ['privateKey'], owner_name: 'Max Beispiel', mine: true }),
  v({ id: 'v30', kind: 'password', name: 'USV-Verwaltung Nebenstandort', username: 'apc', url: 'https://10.30.0.12', tags: ['bmc'], secret_fields: ['password'], site_id: 'st2', site_name: 'Nebenstandort' }),
  v({ id: 'v8', kind: 'note', name: 'Notfallhandbuch: Wiederanlauf Portal', secret_fields: ['text'], tags: ['notfall'], description: 'Reihenfolge und Zugangsdaten für den Wiederanlauf' }),
];

// Dienststellen und Austausch
const person = (sub: string, name: string, username: string, days: number) => ({ sub, name, username, added_by: 'mbeispiel', added_at: ago(60 * 24 * days) });
const demoPortalLink = (ticket: boolean, id: string) => (ticket ? `https://servicedesk.example.local/admin/dienststellen/${id}` : null);
const SITES: SiteEntry[] = [
  { id: 'st1', name: 'Hauptstandort', active: true, mine: true, items: 0, hosts: 0, down: 0, articles: 0, low: 0, lent: 0, expiring: 0, waiting: 0, see_all: [], is_main: true, portal: true, portal_link: demoPortalLink(true, 'st1'), admins: [person('demo', 'Max Beispiel', 'mbeispiel', 9), person('u2', 'Lara Muster', 'lmuster', 9)],
    members: [person('demo-uhd', 'Lena Weber', 'uhd.weber', 9), person('demo-lead', 'Sabine Hoffmann', 'al.hoffmann', 9)] },
  { id: 'st2', name: 'Nebenstandort', active: true, mine: true, items: 0, hosts: 0, down: 0, articles: 0, low: 0, lent: 0, expiring: 0, waiting: 0, see_all: [], is_main: false, portal: true, portal_link: demoPortalLink(true, 'st2'), admins: [person('demo', 'Max Beispiel', 'mbeispiel', 9), person('p3', 'Anna Muster', 'amuster', 2)],
    members: [person('u5', 'Paul Krause', 'uhd.krause', 2)] },
  { id: 'st3', name: 'Außenstelle Nord', active: true, mine: false, items: 0, hosts: 0, down: 0, articles: 0, low: 0, lent: 0, expiring: 0, waiting: 0, see_all: [], is_main: false, portal: false, portal_link: null, admins: [person('p4', 'Tom Muster', 'tmuster', 1)], members: [] },
];
/** Eingeschränkte Sicht der Haupt-Dienststelle: hier bzw. im Portal eingestellt */
const VIEWS: Record<string, { own: string[] | null; portal: string[] | null }> = { 'demo-uhd': { own: null, portal: ['st2'] }, 'demo-lead': { own: ['st2', 'st3'], portal: null } };
const siteViews = (): SiteView[] => [...SITES[0]!.admins.map((p) => ({ ...p, admin: true })), ...SITES[0]!.members.map((p) => ({ ...p, admin: false }))].map((p) => {
  const v = VIEWS[p.sub] ?? { own: null, portal: null };
  const assigned = SITES.filter((s) => (p.admin ? s.admins : s.members).some((x) => x.sub === p.sub)).map((s) => s.id);
  const sees = SITES.filter((s) => !s.is_main && (!v.own || v.own.includes(s.id)) && (!v.portal || v.portal.includes(s.id) || (!s.portal && !!v.own?.includes(s.id)))).map((s) => s.id);
  return { sub: p.sub, name: p.name, username: p.username, admin: p.admin, assigned, own: v.own, portal: v.portal, sees };
});
const SITE_STAFF = [{ sub: 'demo-uhd', name: 'Lena Weber', username: 'uhd.weber' }, { sub: 'u5', name: 'Paul Krause', username: 'uhd.krause' }, { sub: 'demo-lead', name: 'Sabine Hoffmann', username: 'al.hoffmann' }, { sub: 'u8', name: 'Jan Kowalski (NordNetz GmbH)', username: 'ext.nordnetz' }];
/** Dienststellen sind zurückgestellt (Backend: sitesSwitch.ts): Die Demo zeigt nur die Beispieldaten der ersten */
const DEMO_SITES: boolean = false;
const siteName = (id: string) => SITES.find((x) => x.id === id)?.name ?? '';
const SITE_PEOPLE = [{ sub: 'demo', name: 'Max Beispiel', username: 'mbeispiel' }, { sub: 'u2', name: 'Lara Muster', username: 'lmuster' }, { sub: 'p3', name: 'Anna Muster', username: 'amuster' }, { sub: 'p4', name: 'Tom Muster', username: 'tmuster' }];
const tr = (x: Partial<VaultTransfer> & Pick<VaultTransfer, 'id' | 'item_name' | 'item_kind' | 'purpose' | 'created_by'>): VaultTransfer => ({
  delete_source: false, source_deleted: null, created_at: ago(60 * 3), expires_at: new Date(Date.now() + 2.8 * 86_400_000).toISOString(), decided_by: null, decided_at: null, decide_note: '',
  from_name: 'Hauptstandort', to_name: 'Nebenstandort', status: 'pending', incoming: false, outgoing: true, new_item_id: null, ...x });
const TRANSFERS: VaultTransfer[] = [
  tr({ id: 'tr1', item_name: 'wlan.example.local', item_kind: 'tls', purpose: 'Neues Zertifikat für den WLAN-Controller', created_by: 'Anna Muster', from_name: 'Nebenstandort', to_name: 'Hauptstandort', incoming: true, outgoing: false }),
  tr({ id: 'tr2', item_name: 'Funktionspostfach Servicedesk', item_kind: 'smime', purpose: 'Postfach wird ab Januar am Nebenstandort betreut', created_by: 'Max Beispiel', created_at: ago(60 * 20) }),
  tr({ id: 'tr3', item_name: 'iDRAC srv-backup01', item_kind: 'password', purpose: 'Vertretung über die Feiertage', created_by: 'Max Beispiel', created_at: ago(60 * 24 * 4), status: 'accepted', decided_by: 'Anna Muster', decided_at: ago(60 * 24 * 3) }),
  tr({ id: 'tr4', item_name: 'Schaltplan Serverraum', item_kind: 'note', purpose: 'Umbau', created_by: 'Lara Muster', created_at: ago(60 * 24 * 12), status: 'declined', decided_by: 'Anna Muster', decided_at: ago(60 * 24 * 11), decide_note: 'Haben wir schon' }),
];

const ADDRESSES = ['Abteilung A', 'Abteilung B', 'Bereich Ausbildung', 'Bereich Logistik', 'Geschäftszimmer', 'IT-Leitstelle', 'Lagezentrum', 'Personalstelle',
  'Poststelle', 'Rechenzentrum', 'Servicedesk', 'Stabsstelle Planung', 'Technik Nord', 'Technik Süd', 'Vorzimmer Leitung', 'Wache']
  .map((n, i) => ({ id: `a${i}`, name: n, email: `${n.toLowerCase().replace(/ä/g, 'ae').replace(/ü/g, 'ue').replace(/[^a-z]+/g, '-')}@example.org` }));

const AUDIT: AuditEntry[] = [
  { id: 9, ts: ago(2), actor_name: 'Max Beispiel', action: 'vault.reveal', entity_type: 'vault', entity_id: 'v1', outcome: 'success', details: { name: 'iDRAC srv-backup01', fields: 'password' } },
  { id: 8, ts: ago(15), actor_name: 'Max Beispiel', action: 'tool.csv.export', entity_type: 'tool', entity_id: 'csv', outcome: 'success', details: { name: 'CSV-Ersteller', count: 3 } },
  { id: 7, ts: ago(48), actor_name: 'Anna Muster', action: 'host.update', entity_type: 'host', entity_id: 'h2', outcome: 'success', details: { hostname: 'srv-file01', ip: '10.20.30.20' } },
  { id: 6, ts: ago(60 * 3), actor_name: 'Anna Muster', action: 'monitor.create', entity_type: 'monitor', entity_id: 'm10', outcome: 'success', details: { name: 'Mailserver SMTP', kind: 'tcp' } },
  { id: 5, ts: ago(60 * 5), actor_name: 'Unbekannt (kein Werkbank-Konto)', action: 'auth.denied', entity_type: 'user', entity_id: 'jdoe', outcome: 'denied', details: { reason: 'missing_role' } },
  { id: 4, ts: ago(60 * 26), actor_name: 'Max Beispiel', action: 'vault.create', entity_type: 'vault', entity_id: 'v5', outcome: 'success', details: { name: 'Funktionspostfach IT-Leitstelle', kind: 'smime' } },
  { id: 3, ts: ago(60 * 30), actor_name: 'Max Beispiel', action: 'subnet.create', entity_type: 'subnet', entity_id: 's4', outcome: 'success', details: { cidr: '10.20.50.0/28', name: 'DMZ' } },
  { id: 2, ts: ago(60 * 50), actor_name: 'Max Beispiel', action: 'tool.csv.import', entity_type: 'tool', entity_id: 'csv', outcome: 'success', details: { imported: 16 } },
  { id: 1, ts: ago(60 * 24 * 2), actor_name: null, action: 'system.retention', entity_type: 'system', entity_id: 'retention', outcome: 'success', details: { deleted_checks: 12840 } },
];

function monitorDetail(id: string) {
  const m = MONITORS.find((x) => x.id === id) ?? MONITORS[0]!;
  const base = MON.find((x) => x.id === m.id)!.base;
  const series = Array.from({ length: 96 }, (_, i) => {
    const t = new Date(now - (95 - i) * 15 * 60_000).toISOString();
    const dn = m.status === 'down' ? i > 93 : (MON.find((x) => x.id === m.id)!.flaky ?? 0) > 0 && (i === 40 || i === 41);
    return { t, latency: dn ? null : Math.max(1, Math.round(base * (0.75 + 0.5 * Math.sin(i / 9) * 0.5 + rnd() * 0.45))), ok: !dn };
  });
  const daily = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(now - (29 - i) * 86_400_000);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const bad = i === 29 && m.status === 'down' ? 6 : i === 12 || i === 22 ? Math.round(rnd() * 20) : 0;
    return { day, total: 1440, ok: 1440 - bad };
  });
  return {
    monitor: { ...m, timeout_ms: 5000, fail_threshold: 2, expect_status: '200-399', keyword: '', verify_tls: true, cert_warn_days: 21, notes: m.id === 'm6' ? 'Bei Ausfall: iDRAC prüfen (Zugang im Vault), danach Borg-Job nachholen.' : '', created_by: 'mbeispiel', created_at: ago(60 * 24 * 40) },
    stats: { uptime_24h: m.uptime_24h, uptime_7d: m.status === 'down' ? '99.82' : '99.97', uptime_30d: m.status === 'down' ? '99.91' : '99.98', avg_latency_24h: String(base), max_latency_24h: base * 3 },
    daily, series,
    events: EVENTS.filter((e) => e.monitor_id === m.id),
    checks: m.recent.slice().reverse().map(([s, ms], i) => ({ ts: ago(i * (m.interval_s / 60)), status: s, latency_ms: ms, message: s === 'down' ? m.last_message : ms !== null ? (m.kind === 'http' ? 'HTTP 200' : m.kind === 'ping' ? `Antwort in ${ms} ms` : 'Port erreichbar') : '' })),
  };
}

let csvSettings = { fields: ['11', '30', 'BEISPIEL00'], delimiter: ';', lineEnding: 'crlf' as 'crlf' | 'lf' };

const delay = <T>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 120));

// Vault-Sperre (extra TOTP) ist in der Demo aus. Nur für Screenshots/Vorführung einschaltbar:
// ?gesperrt (Code-Abfrage, jeder 6-stellige Code entsperrt) oder ?einrichten (Ersteinrichtung mit QR-Code)
const demoSearch = typeof location !== 'undefined' ? location.search + location.hash : '';
const demoLockRequired = demoSearch.includes('gesperrt') || demoSearch.includes('einrichten');
let demoEnrolled = !demoSearch.includes('einrichten');
let demoUnlockedUntil: string | null = null;
// ?versiegelt: OpenBao nach Neustart versiegelt (1 von 3 Teilen schon eingegeben); jede Eingabe zählt als Teil
// ?versiegelt-hand: von Hand versiegelt (mit Grund), noch kein Teil eingegeben; ?ohne-siegelrecht: OpenBao-Recht fehlt noch
let demoSeal = { sealed: demoSearch.includes('versiegelt'), progress: demoSearch.includes('versiegelt') && !demoSearch.includes('versiegelt-hand') ? 1 : 0,
  contributors: demoSearch.includes('versiegelt') && !demoSearch.includes('versiegelt-hand') ? ['lmuster'] : [] as string[] };
// ?openbao-neu: OpenBao noch nicht eingerichtet (Vault mit lokaler Schlüsseldatei)
let demoBaoNew = demoSearch.includes('openbao-neu');
let demoCanSeal = !demoSearch.includes('ohne-siegelrecht');
// ?siegelrecht-teil: Einrichtung des Rechts läuft, 1 von 3 Teilen eingegeben
let demoRight = { started: demoSearch.includes('siegelrecht-teil'), progress: demoSearch.includes('siegelrecht-teil') ? 1 : 0,
  contributors: demoSearch.includes('siegelrecht-teil') ? ['lmuster'] : [] as string[] };
let demoLastSeal: { by: string; at: string; reason: string } | null = demoSearch.includes('versiegelt-hand')
  ? { by: 'Marek Beispiel', at: new Date(Date.now() - 12 * 60000).toISOString(), reason: 'Verdacht auf kompromittiertes Admin-Konto' } : null;
const DEMO_TOTP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
// Konto, mit dem die Demo läuft: Umschalter unten rechts (setDemoAccount) oder beim Start ?uhd, ?lead, ?extern, ?nord
let demoAccount: DemoAccountId = 'admin';
let isUhd = false;
let isLead = false;
let isExtern = false;
/** Admin einer reinen Werkbank-Dienststelle: sieht nur die eigene */
let isNord = false;
let demoRole: 'admin' | 'uhd' | 'lead' | 'extern' = 'admin';
export function setDemoAccount(id: DemoAccountId): void {
  demoAccount = id;
  isUhd = id === 'uhd'; isLead = id === 'lead'; isExtern = id === 'extern'; isNord = id === 'nord';
  demoRole = isUhd ? 'uhd' : isLead ? 'lead' : isExtern ? 'extern' : 'admin';
  // Dienststellen, die Max bzw. Tom verwaltet
  for (const x of SITES) x.mine = x.admins.some((p) => p.sub === (isNord ? 'p4' : 'demo'));
  const { sub, name } = DEMO_ACCOUNTS.find((a) => a.id === id)!;
  demoTaskCtx({ sites: demoSites().map((x) => x.id), sub, name });
}
let demoGrants: { tool: string; role: 'uhd' | 'lead' | 'extern'; granted_by: string; granted_at: string }[] = [
  { tool: 'zertifikat', role: 'extern', granted_by: 'mbeispiel', granted_at: ago(1440 * 1) },
  { tool: 'csv-ersteller', role: 'lead', granted_by: 'mbeispiel', granted_at: ago(1440 * 3) },
  { tool: 'whiteboard', role: 'lead', granted_by: 'mbeispiel', granted_at: ago(1440 * 3) },
  { tool: 'zertifikat', role: 'uhd', granted_by: 'mbeispiel', granted_at: ago(1440 * 8) },
  { tool: 'whiteboard', role: 'uhd', granted_by: 'mbeispiel', granted_at: ago(1440 * 8) },
];
type DemoPage = 'aufgaben' | 'uptime' | 'server' | 'lager' | 'doku' | 'zertifikate' | 'onboarding' | 'besprechungen' | 'anwesenheit' | 'offboarding';
let demoPageGrants: { page: DemoPage; role: 'uhd' | 'lead' | 'extern'; level: 'read' | 'write'; granted_by: string; granted_at: string }[] = [
  { page: 'lager', role: 'uhd', level: 'write', granted_by: 'migration-013', granted_at: ago(1440 * 20) },
  { page: 'uptime', role: 'uhd', level: 'read', granted_by: 'mbeispiel', granted_at: ago(1440 * 2) },
  { page: 'aufgaben', role: 'lead', level: 'write', granted_by: 'mbeispiel', granted_at: ago(1440 * 2) },
  { page: 'uptime', role: 'lead', level: 'read', granted_by: 'mbeispiel', granted_at: ago(1440 * 2) },
  { page: 'server', role: 'extern', level: 'read', granted_by: 'mbeispiel', granted_at: ago(1440) },
  { page: 'zertifikate', role: 'lead', level: 'read', granted_by: 'mbeispiel', granted_at: ago(60) },
  { page: 'doku', role: 'lead', level: 'read', granted_by: 'mbeispiel', granted_at: ago(30) },
  { page: 'besprechungen', role: 'lead', level: 'write', granted_by: 'mbeispiel', granted_at: ago(30) },
  { page: 'anwesenheit', role: 'lead', level: 'write', granted_by: 'mbeispiel', granted_at: ago(30) },
  { page: 'anwesenheit', role: 'uhd', level: 'read', granted_by: 'mbeispiel', granted_at: ago(30) },
  { page: 'offboarding', role: 'lead', level: 'write', granted_by: 'mbeispiel', granted_at: ago(1) },
];
const demoPages = (): Partial<Record<DemoPage, 'read' | 'write'>> => demoRole === 'admin'
  ? { aufgaben: 'write', uptime: 'write', server: 'write', lager: 'write', doku: 'write', zertifikate: 'read', onboarding: 'write', besprechungen: 'write', anwesenheit: 'write', offboarding: 'write' }
  : Object.fromEntries(demoPageGrants.filter((g) => (g.role as string) === demoRole).map((g) => [g.page, g.level]));
const DEMO_TOOL_CATALOG = [
  { id: 'csv-ersteller', name: 'CSV-Ersteller (PKI-Karten)', server: true }, { id: 'whiteboard', name: 'Whiteboard', server: true },
  { id: 'zertifikat', name: 'Zertifikat auslesen', server: true }, { id: 'firewall-antrag', name: 'Firewall-Antrag', server: false },
];
const demoTools = () => (demoRole === 'admin' ? DEMO_TOOL_CATALOG.map((t) => t.id) : DEMO_TOOL_CATALOG.map((t) => t.id).filter((id) => demoGrants.some((g) => g.tool === id && g.role === demoRole)));

// ---------------------------------------------------------------- Bereitstellung (Demo)
// Feste Demo-Freigabe: jeder in der Demo erzeugte Link zeigt auf dieselbe ID, PIN 12345678.
const DEMO_SHARE_ID = '5b0f7c1e-2d4a-4e8b-9c3f-1a2b3c4d5e6f';
const DEMO_SHARE_KEY = 'q83vEjRWeJq83vEjRWeJq83vEjRWeJq83vEjRWeJq80';
const DEMO_PIN = '12345678';
let demoShareState: ShareItem['state'] = 'ready';
let demoShareFails = 0;
const SHARES: ShareItem[] = [
  { id: 'sh-1', file_name: 'intranet.example.local.pem', format: 'pem', recipient: 'Dienstleister Webhosting', message: '', expires_at: inDays(-20), max_downloads: 1, downloads: 1,
    failed_pins: 0, revoked_at: null, revoked_by: null, created_by: 'mbeispiel', created_at: ago(60 * 24 * 23), last_access_at: ago(60 * 24 * 22), state: 'used' },
];
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
function demoPickupUrl(): string {
  const hashRouter = typeof location !== 'undefined' && location.hash.startsWith('#/');
  const base = location.href.split('#')[0]!.split('?')[0]!;
  return hashRouter ? `${base}#/abholen/${DEMO_SHARE_ID}#${DEMO_SHARE_KEY}` : `${location.origin}/abholen/${DEMO_SHARE_ID}#${DEMO_SHARE_KEY}`;
}
async function demoSealed(): Promise<{ iv: string; data: string }> {
  const pem = '-----BEGIN CERTIFICATE-----\nMIIB(Demo-Zertifikat, kein echtes Zertifikat)\n-----END CERTIFICATE-----\n';
  const payload = { fileName: 'intranet.example.local.crt', mime: 'application/x-pem-file', dataB64: btoa(pem) };
  const key = await crypto.subtle.importKey('raw', fromB64u(DEMO_SHARE_KEY), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(DEMO_SHARE_ID) }, key, new TextEncoder().encode(JSON.stringify(payload))));
  return { iv: btoa(String.fromCharCode(...iv)), data: btoa(String.fromCharCode(...ct)) };
}
void b64u;

// ---------------------------------------------------------------- Lager (Demo)
const art = (id: string, category: StockCategory, manufacturer: string, name: string, serialized: boolean, quantity: number, min: number, place: [string, string, string, string], site = 'st1'): StockArticle =>
  ({ site_id: site, site_name: siteName(site), id, category, manufacturer, name, serialized, quantity, min_quantity: min, location: place[0], room: place[1], shelf: place[2], bin: place[3], notes: '', in_stock: 0, issued: 0, repair: 0, devices: 0, updated_by: 'uhd.weber', updated_at: ago(600) });
const ARTICLES: StockArticle[] = [
  art('a1', 'laptop', 'Lenovo', 'ThinkPad T14 Gen 5', true, 0, 3, ['IT-Lager Haus B', '0.12', 'R1', 'Ebene 2']),
  art('a2', 'laptop', 'Dell', 'Latitude 7450', true, 0, 2, ['IT-Lager Haus B', '0.12', 'R1', 'Ebene 2']),
  art('a3', 'monitor', 'Dell', 'P2425H 24"', true, 0, 4, ['IT-Lager Haus B', '0.12', 'R2', 'Ebene 1']),
  art('a4', 'dock', 'Lenovo', 'ThinkPad Universal USB-C Dock', true, 0, 2, ['IT-Lager Haus B', '0.12', 'R2', 'Ebene 1']),
  art('a5', 'keyboard', 'Cherry', 'KC 1000 (DE)', false, 14, 10, ['IT-Lager Haus B', '0.12', 'R3', 'Ebene 3']),
  art('a6', 'mouse', 'Logitech', 'M100', false, 6, 10, ['IT-Lager Haus B', '0.12', 'R3', 'Ebene 3']),
  art('a7', 'headset', 'Jabra', 'Evolve2 40 USB-C', false, 4, 3, ['IT-Lager Haus B', '0.12', 'R3', 'Ebene 3']),
  art('a8', 'cable', '', 'USB-C auf DisplayPort, 2 m', false, 22, 5, ['IT-Lager Haus B', '0.12', 'R3', 'Kiste K4']),
  art('a9', 'phone', 'Samsung', 'Galaxy A55', true, 0, 1, ['IT-Büro Haus A', '1.04', 'Schrank 2', '']),
  art('b1', 'laptop', 'Lenovo', 'ThinkPad T14 Gen 5', true, 0, 2, ['Technikraum', 'E.05', 'Schrank 1', ''], 'st2'),
  art('b2', 'keyboard', 'Cherry', 'KC 1000 (DE)', false, 5, 4, ['Technikraum', 'E.05', 'Schrank 1', 'Fach 2'], 'st2'),
  art('c1', 'monitor', 'Dell', 'P2425H 24"', true, 0, 1, ['Lager Nord', '1', '', ''], 'st3'),
];
const dev = (id: string, article_id: string, serial_no: string, status: StockDevice['status'], assigned_to = '', assignedDaysAgo = 0, who: { sub?: string; username?: string; ticket?: string } = {}): StockDevice => {
  const a = ARTICLES.find((x) => x.id === article_id)!;
  return { site_id: a.site_id, site_name: a.site_name, id, article_id, article_name: a.name, category: a.category, manufacturer: a.manufacturer, serial_no, status, assigned_to,
    assigned_sub: who.sub ?? null, assigned_username: who.username ?? '', assigned_ticket: who.ticket ?? '',
    assigned_at: assigned_to ? ago(assignedDaysAgo * 1440) : null, location: '', room: '', shelf: '', bin: '',
    a_location: '', a_room: '', a_shelf: '', a_bin: '', notes: '', updated_by: 'uhd.weber', updated_at: ago(assignedDaysAgo * 1440 + 30) };
};
/** Geräte mit dem aktuellen Lagerort ihres Artikels */
const withArticlePlace = (d: StockDevice): StockDevice => {
  const a = ARTICLES.find((x) => x.id === d.article_id);
  return { ...d, site_id: a?.site_id ?? d.site_id, site_name: a?.site_name ?? d.site_name, a_location: a?.location ?? '', a_room: a?.room ?? '', a_shelf: a?.shelf ?? '', a_bin: a?.bin ?? '' };
};
const DEVICES: StockDevice[] = [
  dev('d1', 'a1', 'PF4XK2M1', 'stock'), dev('d2', 'a1', 'PF4XK2M7', 'issued', 'Erika Muster', 12, { sub: 'kc-erika', username: 'emuster', ticket: 'SR-2026-0142' }),
  dev('d3', 'a1', 'PF4XK2N3', 'issued', 'Jonas Beispiel (Logistik)', 40, { ticket: 'SR-2026-0098' }), { ...dev('d4', 'a1', 'PF3ZZ9A0', 'repair'), location: 'Werkstatt Haus A', room: '0.03', shelf: 'Reparaturregal', bin: '' },
  dev('d5', 'a2', '7HX2KD3', 'stock'), dev('d6', 'a2', '9KQ1LM8', 'issued', 'Leitstelle Platz 3', 120),
  dev('d7', 'a3', 'CN-0F4R2-001', 'stock'), dev('d8', 'a3', 'CN-0F4R2-002', 'stock'), dev('d9', 'a3', 'CN-0F4R2-003', 'issued', 'Erika Muster', 12, { sub: 'kc-erika', username: 'emuster', ticket: 'SR-2026-0142' }),
  dev('d10', 'a4', 'S1D4X99', 'stock'), dev('d11', 'a9', 'R58W30ABC', 'issued', 'Bereitschaft IT', 90),
  dev('d12', 'a1', 'PF1OLD00', 'retired'),
  dev('n1', 'b1', 'PF5NB0A1', 'stock'), dev('n2', 'b1', 'PF5NB0A2', 'issued', 'Paul Nebel', 30, { ticket: 'SR-2026-0120' }), dev('n3', 'c1', 'CN-0F4R2-101', 'stock'),
  dev('d13', 'a2', '5TT8PL2', 'issued', 'Lea Schmidt', 45, { sub: 'kc-lea', username: 'lschmidt', ticket: 'SR-2026-0011' }),
  dev('d14', 'a9', 'R58W30XYZ', 'issued', 'Lea Schmidt', 45, { sub: 'kc-lea', username: 'lschmidt', ticket: 'SR-2026-0011' }),
];
let mvId = 100;
const MOVES: StockMovement[] = [
  { id: 10, article_id: 'a2', device_id: 'd13', article_name: 'Latitude 7450', serial_no: '5TT8PL2', kind: 'out', quantity: -1, person: 'Lea Schmidt', person_sub: 'kc-lea', ticket: 'SR-2026-0011', note: '', created_by: 'uhd.krause', created_at: ago(45 * 1440) },
  { id: 11, article_id: 'a9', device_id: 'd14', article_name: 'Galaxy A55', serial_no: 'R58W30XYZ', kind: 'out', quantity: -1, person: 'Lea Schmidt', person_sub: 'kc-lea', ticket: 'SR-2026-0011', note: 'Diensthandy Vertrieb', created_by: 'uhd.krause', created_at: ago(45 * 1440 - 3) },
  { id: 12, article_id: 'a1', device_id: 'd3', article_name: 'ThinkPad T14 Gen 5', serial_no: 'PF4XK2N3', kind: 'out', quantity: -1, person: 'Jonas Beispiel (Logistik)', ticket: 'SR-2026-0098', note: '', created_by: 'uhd.weber', created_at: ago(40 * 1440) },
  { id: 9, article_id: 'a1', device_id: 'd2', article_name: 'ThinkPad T14 Gen 5', serial_no: 'PF4XK2M7', kind: 'out', quantity: -1, person: 'Erika Muster', person_sub: 'kc-erika', ticket: 'SR-2026-0142', note: 'Neue Mitarbeiterin', created_by: 'uhd.weber', created_at: ago(12 * 1440) },
  { id: 8, article_id: 'a3', device_id: 'd9', article_name: 'P2425H 24"', serial_no: 'CN-0F4R2-003', kind: 'out', quantity: -1, person: 'Erika Muster', person_sub: 'kc-erika', ticket: 'SR-2026-0142', note: '', created_by: 'uhd.weber', created_at: ago(12 * 1440 - 5) },
  { id: 7, article_id: 'a5', device_id: null, article_name: 'KC 1000 (DE)', serial_no: '', kind: 'out', quantity: -1, person: 'Erika Muster', person_sub: 'kc-erika', ticket: 'SR-2026-0142', note: '', created_by: 'uhd.weber', created_at: ago(12 * 1440 - 6) },
  { id: 6, article_id: 'a1', device_id: 'd4', article_name: 'ThinkPad T14 Gen 5', serial_no: 'PF3ZZ9A0', kind: 'repair', quantity: 0, person: '', ticket: 'SR-2026-0131', note: 'Display defekt, an Hersteller', created_by: 'uhd.weber', created_at: ago(5 * 1440) },
  { id: 5, article_id: 'a6', device_id: null, article_name: 'M100', serial_no: '', kind: 'out', quantity: -4, person: 'Schulungsraum 2', ticket: '', note: '', created_by: 'uhd.krause', created_at: ago(3 * 1440) },
  { id: 4, article_id: 'a8', device_id: null, article_name: 'USB-C auf DisplayPort, 2 m', serial_no: '', kind: 'in', quantity: 20, person: 'Lieferung Bechtle', ticket: '', note: 'Bestellung 4711', created_by: 'uhd.krause', created_at: ago(20 * 1440) },
  { id: 3, article_id: 'a1', device_id: 'd12', article_name: 'ThinkPad T14 Gen 5', serial_no: 'PF1OLD00', kind: 'retire', quantity: -1, person: '', ticket: '', note: 'SSD vernichtet (Protokoll 2026-11)', created_by: 'uhd.weber', created_at: ago(30 * 1440) },
];
// Demo: Verbrauch je Woche (aus der Historie geschätzt) und Übernahmeprotokolle
const DEMO_USAGE: Record<string, [number, StockForecast['confidence']]> = { a1: [0.8, 'medium'], a2: [0.3, 'low'], a3: [0.9, 'medium'], a4: [0.5, 'low'],
  a5: [2.6, 'high'], a6: [3.2, 'high'], a7: [0.6, 'medium'], a8: [1.1, 'medium'] };
function demoForecast(): StockForecast[] {
  return stockArticles().map((a) => {
    const u = DEMO_USAGE[a.id]; const day = (d: number) => inDays(Math.ceil(d)).slice(0, 10);
    if (!u) return { article_id: a.id, site_id: a.site_id, name: a.name, manufacturer: a.manufacturer, category: a.category, available: a.in_stock, min_quantity: a.min_quantity,
      used30: 0, used120: 0, perWeek: 0, daysLeft: null, emptyOn: null, belowMinOn: null, confidence: 'none' };
    const rate = u[0] / 7; const left = a.in_stock / rate;
    return { article_id: a.id, site_id: a.site_id, name: a.name, manufacturer: a.manufacturer, category: a.category, available: a.in_stock, min_quantity: a.min_quantity,
      used30: Math.round(rate * 30), used120: Math.round(rate * 120), perWeek: u[0], daysLeft: Math.floor(left), emptyOn: day(left),
      belowMinOn: a.min_quantity ? day(Math.max(0, (a.in_stock - a.min_quantity) / rate)) : null, confidence: u[1] };
  });
}
const HANDOVERS = new Map<string, StockHandover>();
function demoSignature(): string {
  try {
    const c = document.createElement('canvas'); c.width = 420; c.height = 140; const g = c.getContext('2d')!;
    g.strokeStyle = '#111'; g.lineWidth = 2.6; g.lineCap = 'round'; g.beginPath(); g.moveTo(20, 95);
    for (let x = 20; x < 380; x += 6) g.lineTo(x, 80 + Math.sin(x / 13) * 22 + Math.cos(x / 31) * 10 - (x > 200 && x < 240 ? 30 : 0));
    g.stroke(); g.beginPath(); g.moveTo(60, 110); g.quadraticCurveTo(200, 128, 360, 104); g.stroke();
    return c.toDataURL('image/png');
  } catch { return ''; }
}
function demoHandover(mv: StockMovement, direction: 'out' | 'return', signer: string, signature: string, by: string): string {
  const id = `ho${mv.id}`; mv.handover_id = id;
  const when = new Date(mv.created_at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  const what = `${Math.abs(mv.quantity) > 1 ? `${Math.abs(mv.quantity)} × ` : ''}${mv.article_name}${mv.serial_no ? `, Seriennummer ${mv.serial_no}` : ''}`;
  HANDOVERS.set(id, { id, direction, signer_name: signer, signature, sha256: 'b1946ac92492d2347c6235b4d2611184d9a7e1f0c3b5a8e2f4d6c8a0b2e4f6a8', signed_at: mv.created_at, witnessed_by: by,
    article_name: mv.article_name, serial_no: mv.serial_no, quantity: mv.quantity, person: mv.person, ticket: mv.ticket, intact: true,
    statement: direction === 'out'
      ? `Ich, ${signer}, bestätige, am ${when} Uhr folgendes Betriebsmittel erhalten zu haben: ${what}.${mv.ticket ? ` Vorgang ${mv.ticket}.` : ''} Ich verpflichte mich, es sorgfältig zu behandeln, nur dienstlich zu nutzen und bei Verlust oder Defekt sofort die IT zu informieren.`
      : `Ich, ${signer}, bestätige, am ${when} Uhr folgendes Betriebsmittel zurückgegeben zu haben: ${what}.${mv.ticket ? ` Vorgang ${mv.ticket}.` : ''}` });
  return id;
}
let demoHandoversSeeded = false;
function seedHandovers() {
  if (demoHandoversSeeded) return; demoHandoversSeeded = true;
  const sig = demoSignature(); if (!sig) return;
  for (const id of [9, 8, 7]) { const mv = MOVES.find((x) => x.id === id); if (mv) demoHandover(mv, 'out', 'Erika Muster', sig, mv.created_by); }
}
/** Lager in der Demo: Haupt-Dienststelle sieht alle, bucht an den eigenen */
/** Server, Netze und Monitore der sichtbaren bzw. gewählten Dienststelle */
const ofSite = <T extends { site_id?: string }>(l: T[], site?: string | null) => l.filter((x) => (site ? x.site_id === site : demoSites().some((y) => y.id === x.site_id)));
const demoSites = () => SITES.filter((x) => (DEMO_SITES ? !isNord || x.mine : x.is_main)).map((x) => ({ id: x.id, name: x.name, active: x.active, write: isUhd ? x.members.some((p) => p.sub === 'demo-uhd') : x.mine, main: x.is_main }));
setDemoAccount((['uhd', 'lead', 'extern', 'nord'] as const).find((x) => demoSearch.includes(x)) ?? 'admin');
function stockArticles(): StockArticle[] {
  return ARTICLES.map((a) => {
    const ds = DEVICES.filter((d) => d.article_id === a.id);
    return { ...a, in_stock: a.serialized ? ds.filter((d) => d.status === 'stock').length : a.quantity, issued: ds.filter((d) => d.status === 'issued').length,
      repair: ds.filter((d) => d.status === 'repair').length, devices: ds.filter((d) => d.status !== 'retired').length };
  });
}
function demoMove(d: StockDevice, b: Record<string, unknown>, user: string) {
  const kind = b['kind'] as 'out' | 'return' | 'repair' | 'retire';
  const ho = b['handover'] as { signer_name: string; signature: string } | undefined;
  const prev = { to: d.assigned_to, sub: d.assigned_sub, ticket: d.assigned_ticket };
  const out = kind === 'out';
  d.status = ({ out: 'issued', return: 'stock', repair: 'repair', retire: 'retired' } as const)[kind];
  d.assigned_to = out ? String(b['person']) : ''; d.assigned_at = out ? new Date().toISOString() : null;
  d.assigned_sub = out ? (b['person_sub'] as string | undefined) ?? null : null; d.assigned_username = out ? String(b['person_username'] ?? '') : '';
  d.assigned_ticket = out ? String(b['ticket'] ?? '') : '';
  d.updated_by = user; d.updated_at = new Date().toISOString();
  MOVES.unshift({ id: ++mvId, article_id: d.article_id, device_id: d.id, article_name: d.article_name, serial_no: d.serial_no, kind,
    quantity: out || kind === 'retire' ? -1 : kind === 'return' ? 1 : 0, person: out ? String(b['person']) : String(b['person'] || prev.to),
    person_sub: out ? d.assigned_sub : prev.sub, ticket: String(b['ticket'] || (kind === 'return' ? prev.ticket : '')), note: String(b['note'] ?? ''), created_by: user, created_at: new Date().toISOString() });
  if (ho && (kind === 'out' || kind === 'return')) demoHandover(MOVES[0]!, kind, ho.signer_name, ho.signature, user);
}

// Demo: Keycloak-Konten (Suche, Konto-Status)
const KC_USERS = [
  { sub: 'kc-erika', username: 'emuster', name: 'Erika Muster', email: 'erika.muster@firma.de', enabled: true },
  { sub: 'kc-jonas', username: 'jbeispiel', name: 'Jonas Beispiel', email: 'jonas.beispiel@firma.de', enabled: true },
  { sub: 'kc-lea', username: 'lschmidt', name: 'Lea Schmidt', email: 'lea.schmidt@firma.de', enabled: false },
  { sub: 'kc-max', username: 'mbeispiel', name: 'Max Beispiel', email: 'max.beispiel@firma.de', enabled: true },
  { sub: 'kc-tina', username: 'tadmin', name: 'Tina Admin', email: 'tina.admin@firma.de', enabled: true },
  { sub: 'kc-sven', username: 'srichter', name: 'Sven Richter', email: 'sven.richter@firma.de', enabled: true },
  { sub: 'kc-jonas2', username: 'jweber', name: 'Jonas Weber', email: 'jonas.weber@firma.de', enabled: true },
];
{
  // Transponder der Demo teilweise mit Konto verknüpfen (Rest: Altbestand nur mit Namen)
  for (const [num, sub] of [['T-0101', 'kc-erika'], ['T-0102', 'kc-max'], ['T-0103', 'kc-tina'], ['T-0105', 'kc-lea'], ['T-0108', 'kc-sven']] as const) {
    const t = TRANSPONDERS.find((x) => x.number === num); const u = KC_USERS.find((x) => x.sub === sub)!;
    if (t) { t.holder_sub = sub; t.holder_username = u.username; t.holder = u.name; for (const e of T_EVENTS) if (e.transponder_id === t.id && e.holder) e.holder_sub = sub; }
  }
  const t1 = TRANSPONDERS.find((x) => x.number === 'T-0101');
  if (t1) { t1.ticket = 'SR-2026-0142'; t1.issued_at = ago(12 * 1440 - 10); for (const e of T_EVENTS) if (e.transponder_id === t1.id && e.kind === 'issue') { e.ticket = 'SR-2026-0142'; e.created_at = t1.issued_at; } }
}
const accountOf = (sub: string | null | undefined) => (!sub ? 'none' : KC_USERS.find((u) => u.sub === sub) ? (KC_USERS.find((u) => u.sub === sub)!.enabled ? 'active' : 'disabled') : 'deleted');
const pKey = (sub: string | null | undefined, name: string) => (sub ? `sub:${sub}` : `name:${name.trim().toLowerCase()}`);
function holdings() {
  return [
    ...DEVICES.filter((d) => d.status === 'issued').map((d) => ({ key: pKey(d.assigned_sub, d.assigned_to), name: d.assigned_to, sub: d.assigned_sub, username: d.assigned_username, type: 'device', since: d.assigned_at, ticket: d.assigned_ticket })),
    ...TRANSPONDERS.filter((t) => (t.status === 'issued' || t.status === 'lost') && t.holder).map((t) => ({ key: pKey(t.holder_sub, t.holder), name: t.holder, sub: t.holder_sub ?? null, username: t.holder_username ?? '', type: t.status === 'lost' ? 'lost' : 'transponder', since: t.issued_at, ticket: t.ticket })),
  ];
}
function demoPeople(method: string, path: string, query: URLSearchParams, b: Record<string, unknown>, user: string): unknown {
  if (path === '/api/stock/meta') return { portalUrl: 'https://servicerequest.firma.de', accounts: true };
  if (path === '/api/stock/people' && method === 'GET') {
    const by = new Map<string, StockPerson>();
    for (const h of holdings()) {
      let p = by.get(h.key);
      if (!p) { p = { key: h.key, name: h.name, sub: h.sub, username: h.username, devices: 0, transponders: 0, lost: 0, since: h.since, tickets: [], account: accountOf(h.sub) as AccountState }; by.set(h.key, p); }
      if (h.type === 'device') p.devices++; else if (h.type === 'transponder') p.transponders++; else p.lost++;
      if (h.since && (!p.since || h.since < p.since)) p.since = h.since;
      if (h.ticket && !p.tickets.includes(h.ticket)) p.tickets.push(h.ticket);
    }
    return [...by.values()].sort((x, y) => x.name.localeCompare(y.name, 'de'));
  }
  if (path === '/api/stock/people/search') {
    const q = (query.get('q') ?? '').toLowerCase();
    const accounts = KC_USERS.filter((u) => u.name.toLowerCase().includes(q) || u.username.includes(q));
    const known = [...new Map(holdings().filter((h) => !h.sub && h.name.toLowerCase().includes(q)).map((h) => [h.key, { key: h.key, name: h.name, sub: null, username: '' }])).values()];
    return { accounts, known };
  }
  if (path === '/api/stock/people/detail') {
    const key = query.get('key') ?? '';
    const sub = key.startsWith('sub:') ? key.slice(4) : null; const name = key.startsWith('name:') ? key.slice(5) : null;
    const u = sub ? KC_USERS.find((x) => x.sub === sub) : undefined;
    const isMine = (s: string | null | undefined, n: string) => (sub ? s === sub : !s && n.trim().toLowerCase() === name);
    const devices = DEVICES.filter((d) => d.status === 'issued' && isMine(d.assigned_sub, d.assigned_to)).map(withArticlePlace);
    const transponders = TRANSPONDERS.filter((t) => (t.status === 'issued' || t.status === 'lost') && isMine(t.holder_sub, t.holder));
    const history: StockHistoryItem[] = [
      ...MOVES.filter((m) => m.person && isMine(m.person_sub, m.person) && m.kind !== 'in').map((m) => ({ id: String(m.id), source: 'stock' as const, created_at: m.created_at, kind: m.kind, person: m.person, ticket: m.ticket,
        note: m.note, created_by: m.created_by, article_name: m.article_name, serial_no: m.serial_no, quantity: m.quantity, accessory: !m.device_id, handover_id: m.handover_id ?? null })),
      ...T_EVENTS.filter((e) => e.holder && ['issue', 'return', 'lost', 'block', 'link'].includes(e.kind) && isMine(e.holder_sub, e.holder)).map((e) => ({ id: e.id, source: 'transponder' as const, created_at: e.created_at,
        kind: e.kind, person: e.holder, ticket: e.ticket, note: e.note, created_by: e.created_by, number: e.number })),
    ].sort((x, y) => y.created_at.localeCompare(x.created_at));
    const display = devices[0]?.assigned_to ?? transponders[0]?.holder ?? u?.name ?? history[0]?.person ?? name ?? '';
    const first = display.split(/[ (]/)[0]?.toLowerCase() ?? '';
    return { key, sub, name: display, account: { state: accountOf(sub), username: u?.username, name: u?.name, email: u?.email ?? null }, devices, transponders, history,
      suggestions: sub ? [] : KC_USERS.filter((x) => first.length > 2 && x.name.toLowerCase().startsWith(first) && display.toLowerCase().includes(x.name.split(' ')[1]!.toLowerCase())) } satisfies StockPersonDetail;
  }
  if (path === '/api/stock/people/link') {
    const name = String(b['key']).slice(5); const sub = String(b['person_sub']); const uname = String(b['person_username'] ?? ''); const person = String(b['person']);
    for (const d of DEVICES) if (d.status === 'issued' && !d.assigned_sub && d.assigned_to.trim().toLowerCase() === name) {
      Object.assign(d, { assigned_sub: sub, assigned_username: uname, assigned_to: person });
      MOVES.unshift({ id: ++mvId, article_id: d.article_id, device_id: d.id, article_name: d.article_name, serial_no: d.serial_no, kind: 'correct', quantity: 0, person, person_sub: sub, ticket: d.assigned_ticket, note: 'Person mit Konto verknüpft', created_by: user, created_at: new Date().toISOString() });
    }
    for (const m of MOVES) if (!m.person_sub && m.person.trim().toLowerCase() === name) m.person_sub = sub;
    for (const t of TRANSPONDERS) if ((t.status === 'issued' || t.status === 'lost') && !t.holder_sub && t.holder.trim().toLowerCase() === name) Object.assign(t, { holder_sub: sub, holder_username: uname, holder: person });
    return { key: `sub:${sub}`, devices: 1, transponders: 0 };
  }
  if (path === '/api/stock/people/return') {
    const ids = (b['device_ids'] as string[]) ?? []; const tids = (b['transponder_ids'] as string[]) ?? [];
    for (const id of ids) { const d = DEVICES.find((x) => x.id === id); if (d) demoMove(d, { kind: 'return', person: '', ticket: b['ticket'], note: b['note'], handover: b['handover'] }, user); }
    for (const id of tids) demoTransponders('POST', `/api/stock/transponders/${id}/action`, { action: 'return', holder: '', department: '', due_back: null, ticket: String(b['ticket'] ?? ''), note: String(b['note'] ?? '') });
    return { devices: ids.length, transponders: tids.length };
  }
  const hm = /^\/api\/stock\/devices\/([^/]+)\/holder$/.exec(path);
  if (hm) {
    const d = DEVICES.find((x) => x.id === hm[1])!;
    Object.assign(d, { assigned_to: String(b['person']), assigned_sub: (b['person_sub'] as string | undefined) ?? null, assigned_username: String(b['person_username'] ?? ''), assigned_ticket: String(b['ticket'] ?? '') });
    MOVES.unshift({ id: ++mvId, article_id: d.article_id, device_id: d.id, article_name: d.article_name, serial_no: d.serial_no, kind: 'correct', quantity: 0, person: d.assigned_to, person_sub: d.assigned_sub, ticket: d.assigned_ticket, note: 'Zuordnung geändert', created_by: user, created_at: new Date().toISOString() });
    return withArticlePlace(d);
  }
  const tm = /^\/api\/stock\/tickets\/(.+)$/.exec(path);
  if (tm) {
    const t = decodeURIComponent(tm[1]!).toLowerCase();
    const history: StockHistoryItem[] = [
      ...MOVES.filter((m) => m.ticket.toLowerCase() === t).map((m) => ({ id: String(m.id), source: 'stock' as const, created_at: m.created_at, kind: m.kind, person: m.person, person_sub: m.person_sub ?? null, ticket: m.ticket, note: m.note, created_by: m.created_by,
        article_name: m.article_name, serial_no: m.serial_no, quantity: m.quantity, handover_id: m.handover_id ?? null })),
      ...T_EVENTS.filter((e) => e.ticket.toLowerCase() === t).map((e) => ({ id: e.id, source: 'transponder' as const, created_at: e.created_at, kind: e.kind, person: e.holder, person_sub: e.holder_sub ?? null, ticket: e.ticket, note: e.note, created_by: e.created_by, number: e.number })),
    ].sort((x, y) => y.created_at.localeCompare(x.created_at));
    return { ticket: decodeURIComponent(tm[1]!), devices: DEVICES.filter((d) => d.status === 'issued' && d.assigned_ticket.toLowerCase() === t).map(withArticlePlace),
      transponders: TRANSPONDERS.filter((x) => (x.status === 'issued' || x.status === 'lost') && x.ticket.toLowerCase() === t), history,
      people: [...new Map(history.filter((h) => h.person).map((h) => [pKey(h.person_sub, h.person), { key: pKey(h.person_sub, h.person), name: h.person }])).values()] } satisfies StockTicket;
  }
  return undefined;
}

function demoStock(method: string, path: string, query: URLSearchParams, body: unknown): unknown {
  const b = (body ?? {}) as Record<string, unknown>;
  const user = isUhd ? 'uhd.weber' : 'mbeispiel';
  seedHandovers();
  const ho = b['handover'] as { signer_name: string; signature: string } | undefined;
  const at = query.get('site');
  const inSite = <T extends { site_id: string }>(l: T[]) => { const ok = new Set(demoSites().map((x) => x.id)); return l.filter((x) => (at ? x.site_id === at : ok.has(x.site_id))); };
  if (path === '/api/stock/forecast') return inSite(demoForecast());
  const hm = /^\/api\/stock\/handovers\/([^/]+)$/.exec(path);
  if (hm) { const h = HANDOVERS.get(hm[1]!); if (!h) throw new Error('Nicht gefunden'); return h; }
  if (path === '/api/stock/articles' && method === 'GET') return inSite(stockArticles());
  if (path === '/api/stock/articles' && method === 'POST') {
    const a = art(`a${Date.now()}`, b['category'] as StockCategory, String(b['manufacturer'] ?? ''), String(b['name']), Boolean(b['serialized']), 0, Number(b['min_quantity'] ?? 0),
      [String(b['location'] ?? ''), String(b['room'] ?? ''), String(b['shelf'] ?? ''), String(b['bin'] ?? '')], String(b['site_id'] ?? 'st1'));
    ARTICLES.push(a); return a;
  }
  let m = /^\/api\/stock\/articles\/([^/]+)$/.exec(path);
  if (m) {
    const i = ARTICLES.findIndex((x) => x.id === m![1]);
    if (method === 'DELETE') { if (DEVICES.some((d) => d.article_id === m![1])) throw new Error('Der Artikel hat noch Geräte und kann nicht gelöscht werden.'); ARTICLES.splice(i, 1); return { ok: true }; }
    Object.assign(ARTICLES[i]!, b, { updated_by: user, updated_at: new Date().toISOString() }); return ARTICLES[i];
  }
  m = /^\/api\/stock\/articles\/([^/]+)\/book$/.exec(path);
  if (m) {
    const a = ARTICLES.find((x) => x.id === m![1])!;
    const q = Number(b['quantity']); const delta = b['kind'] === 'in' ? q : b['kind'] === 'out' ? -q : q;
    if (a.quantity + delta < 0) throw new Error(`Nicht genug auf Lager (Bestand ${a.quantity})`);
    a.quantity += delta;
    MOVES.unshift({ id: ++mvId, article_id: a.id, device_id: null, article_name: a.name, serial_no: '', kind: b['kind'] as StockMovement['kind'], quantity: delta,
      person: String(b['person'] ?? ''), person_sub: b['kind'] === 'out' ? (b['person_sub'] as string | undefined) ?? null : null, ticket: String(b['ticket'] ?? ''), note: String(b['note'] ?? ''), created_by: user, created_at: new Date().toISOString() });
    if (ho && b['kind'] === 'out') demoHandover(MOVES[0]!, 'out', ho.signer_name, ho.signature, user);
    return a;
  }
  m = /^\/api\/stock\/articles\/([^/]+)\/devices$/.exec(path);
  if (m) {
    const d = { ...dev(`d${Date.now()}`, m[1]!, String(b['serial_no']), 'stock'), location: String(b['location'] ?? ''), room: String(b['room'] ?? ''), shelf: String(b['shelf'] ?? ''), bin: String(b['bin'] ?? ''), notes: String(b['notes'] ?? ''), updated_by: user, updated_at: new Date().toISOString() };
    DEVICES.push(d);
    MOVES.unshift({ id: ++mvId, article_id: d.article_id, device_id: d.id, article_name: d.article_name, serial_no: d.serial_no, kind: 'in', quantity: 1, person: '', ticket: '', note: '', created_by: user, created_at: new Date().toISOString() });
    return d;
  }
  if (path === '/api/stock/devices') return inSite(DEVICES.map(withArticlePlace));
  m = /^\/api\/stock\/(articles|devices)\/([^/]+)\/relocate$/.exec(path);
  if (m) {
    const d = m[1] === 'devices' ? DEVICES.find((x) => x.id === m![2])! : null;
    const from = ARTICLES.find((x) => x.id === (d?.article_id ?? m![2]))!;
    const to = String(b['site_id']); const q = d ? (d.status === 'stock' ? 1 : 0) : Number(b['quantity']);
    if (!d && from.quantity < q) throw new Error(`Nicht genug auf Lager (Bestand ${from.quantity})`);
    let t = ARTICLES.find((x) => x.site_id === to && x.name === from.name && x.manufacturer === from.manufacturer);
    if (!t) { t = art(`a${Date.now()}`, from.category, from.manufacturer, from.name, from.serialized, 0, 0, ['', '', '', ''], to); ARTICLES.push(t); }
    if (d) Object.assign(d, { article_id: t.id, site_id: to, site_name: t.site_name, location: '', room: '', shelf: '', bin: '' }); else { from.quantity -= q; t.quantity += q; }
    for (const [a, n, note] of [[from, -q, `Umgelagert nach ${t.site_name}`], [t, q, `Umgelagert von ${from.site_name}`]] as const) {
      MOVES.unshift({ id: ++mvId, article_id: a.id, device_id: d?.id ?? null, article_name: a.name, serial_no: d?.serial_no ?? '', kind: 'correct', quantity: n, person: '', ticket: '', note, created_by: user, created_at: new Date().toISOString() });
    }
    return { ok: true };
  }
  const people = demoPeople(method, path, query, b, user);
  if (people !== undefined) return people;
  m = /^\/api\/stock\/devices\/([^/]+)(\/move)?$/.exec(path);
  if (m) {
    const d = DEVICES.find((x) => x.id === m![1])!;
    if (!m[2] && method === 'DELETE') {
      if (d.status === 'issued') throw new Error('Das Gerät ist ausgegeben. Bitte erst zurücknehmen.');
      MOVES.unshift({ id: ++mvId, article_id: d.article_id, device_id: d.id, article_name: d.article_name, serial_no: d.serial_no, kind: 'delete', quantity: d.status === 'stock' ? -1 : 0,
        person: '', ticket: '', note: String(b['reason'] ?? ''), created_by: user, created_at: new Date().toISOString() });
      DEVICES.splice(DEVICES.indexOf(d), 1); return { ok: true };
    }
    if (!m[2]) { Object.assign(d, b, { updated_by: user, updated_at: new Date().toISOString() }); return d; }
    demoMove(d, b, user);
    return d;
  }
  if (path === '/api/stock/movements') {
    const devId = query.get('device');
    const all = inSite(MOVES.map((x) => { const a = ARTICLES.find((y) => y.id === x.article_id); return { ...x, site_id: a?.site_id ?? 'st1', site_name: a?.site_name ?? 'Hauptstandort' }; }));
    return devId ? all.filter((x) => x.device_id === devId) : all;
  }
  return null;
}


/* ------------------------------------------------ Startseite, Links, Glocke, Einstellungen, Statusseite */
const NOTICES: Notice[] = [
  { id: '14', kind: 'vault.transfer', severity: 'info', title: 'Übergabe von Nebenstandort: wlan.example.local', body: 'Anna Muster: Neues Zertifikat für den WLAN-Controller', link: '/vault?bereich=austausch', created_at: ago(180), read: false },
  { id: '13', kind: 'honeytoken.hit', severity: 'error', title: 'ALARM srv-web02: Honeypot-Datei gelesen (tadmin)', body: 'Zugriff auf /root/zugang-sicherung-alt.txt mit /usr/bin/cat (als root, Systemaufruf 257)', link: '/sicherheit/honeypot?treffer=40', created_at: ago(12), read: false },
  { id: '12', kind: 'login.burst', severity: 'error', title: 'srv-web02: 14 fehlgeschlagene Anmeldungen in 15 Minuten', body: 'Quellen: 10.20.50.7, 10.20.50.9 · Konten: root, admin, oracle, test, ubuntu', link: '/sicherheit/anmeldungen?host=h4', created_at: ago(95), read: false },
  { id: '11', kind: 'access_review.due', severity: 'warning', title: 'Zugriffsüberprüfung 2026-Q4 fällig', body: 'Einmal im Quartal prüfen, wer in Werkbank, Service-Portal und Keycloak welche Rolle hat.', link: '/sicherheit/zugriffe', created_at: ago(60 * 26), read: true },
  { id: '10', kind: 'task.assigned', severity: 'info', title: 'Neue Aufgabe für dich: #107 Restore-Test PostgreSQL (quartalsweise)', body: 'Zugewiesen von Lara Muster', link: '/aufgaben?id=t7', created_at: ago(2), read: false },
  { id: '9', kind: 'monitor.down', severity: 'error', title: 'Ausfall: Backup-Server SSH', body: 'Zeitüberschreitung (Port 22)', link: '/monitore/m6', created_at: ago(4), read: false },
  { id: '8', kind: 'share.opened', severity: 'success', title: 'Abgeholt: intranet.example.local', body: 'Webagentur Beispiel hat das Zertifikat abgerufen (1 von 1).', link: '/vault', created_at: ago(95), read: false },
  { id: '7', kind: 'stock.low', severity: 'warning', title: 'Lager knapp: M100 (6 von mind. 10)', body: '', link: '/lager', created_at: ago(60 * 5), read: false },
  { id: '6', kind: 'stock.low', severity: 'error', title: 'Lager leer: Galaxy A55', body: '', link: '/lager', created_at: ago(60 * 7), read: true },
  { id: '5', kind: 'cert.expiring', severity: 'warning', title: 'Zertifikat läuft in 9 Tagen ab: intranet.example.local', body: 'Eintrag im Vault', link: '/vault?id=v3', created_at: ago(60 * 20), read: false },
  { id: '4', kind: 'hardening.fail', severity: 'warning', title: 'Härtung: 1 Prüfung nicht bestanden', body: 'Sicherheitsupdates', link: '/einstellungen/haertung', created_at: ago(60 * 22), read: true },
  { id: '3', kind: 'monitor.up', severity: 'success', title: 'Wieder erreichbar: Firewall extern', body: 'Antwort in 3 ms', link: '/monitore/m9', created_at: ago(60 * 31), read: true },
];
const myNotices = () => NOTICES.filter((n) => (DEMO_SITES || n.kind !== 'vault.transfer') && !isNord && (!isUhd || n.kind.startsWith('stock.')));
const lowStock = () => stockArticles().filter((a) => a.min_quantity > 0 && a.in_stock < a.min_quantity)
  .map((a) => ({ id: a.id, name: a.name, category: a.category, min_stock: a.min_quantity, available: a.in_stock }));

const DEMO_BASTION = [
  { name: 'vcenter', title: 'vCenter', url: 'https://vcenter.mgmt.example.local/ui/' },
  { name: 'isp', title: 'ISP', url: 'https://isp.mgmt.example.local/' },
  { name: 'ispplus', title: 'ISP Plus', url: 'https://ispplus.mgmt.example.local/' },
  { name: 'proxy', title: 'Proxy', url: 'https://proxy.mgmt.example.local/' },
];

/** Infrastruktur je Rolle: im Demo-Modus gilt die Rolle zusätzlich zu den einzeln vergebenen Oberflächen */
let demoInfraGrants: NonNullable<RolesAdmin['infrastructure']>['grants'] = [{ app: 'proxy', role: 'uhd', granted_by: 'lmuster', granted_at: ago(1440 * 2) }];
const infraOf = (role: string) => demoInfraGrants.filter((g) => g.role === role).map((g) => g.app);
const bastionOf = (u: AdminUser) => [...new Set([...(u.bastion ?? []), ...infraOf(u.access)])];
const demoBastionFor = (role: string, own: string[] = []) => ({ url: 'https://bastion.mgmt.example.local/', apps: DEMO_BASTION.filter((a) => own.includes(a.name) || infraOf(role).includes(a.name)) });

const USERS: AdminUser[] = [
  { id: 'demo', username: 'mbeispiel', name: 'Max Beispiel', email: 'max.beispiel@example.org', enabled: true, access: 'admin', otp: true, otpPending: false, created: ago(1440 * 200), bastion: ['vcenter', 'isp', 'ispplus', 'proxy'] },
  { id: 'u2', username: 'lmuster', name: 'Lara Muster', email: 'lara.muster@example.org', enabled: true, access: 'admin', otp: true, otpPending: false, created: ago(1440 * 150), bastion: ['vcenter'] },
  { id: 'p3', username: 'amuster', name: 'Anna Muster', email: 'anna.muster@example.org', enabled: true, access: 'admin', otp: true, otpPending: false, created: ago(1440 * 30) },
  { id: 'p4', username: 'tmuster', name: 'Tom Muster', email: 'tom.muster@example.org', enabled: true, access: 'admin', otp: true, otpPending: false, created: ago(1440 * 25) },
  { id: 'u3', username: 'tbeispiel', name: 'Tim Beispiel', email: 'tim.beispiel@example.org', enabled: true, access: 'admin', otp: false, otpPending: true, created: ago(1440 * 3) },
  { id: 'demo-uhd', username: 'uhd.weber', name: 'Lena Weber', email: 'lena.weber@example.org', enabled: true, access: 'uhd', otp: true, otpPending: false, created: ago(1440 * 90) },
  { id: 'u5', username: 'uhd.krause', name: 'Paul Krause', email: 'paul.krause@example.org', enabled: true, access: 'uhd', otp: true, otpPending: false, created: ago(1440 * 60) },
  { id: 'demo-lead', username: 'al.hoffmann', name: 'Sabine Hoffmann', email: 'sabine.hoffmann@example.org', enabled: true, access: 'lead', otp: true, otpPending: false, created: ago(1440 * 14) },
  { id: 'u8', username: 'ext.nordnetz', name: 'Jan Kowalski (NordNetz GmbH)', email: 'j.kowalski@nordnetz.example', enabled: true, access: 'extern', otp: true, otpPending: false, created: ago(1440 * 5) },
  { id: 'u6', username: 'azubi.schmidt', name: 'Jana Schmidt', email: 'jana.schmidt@example.org', enabled: false, access: 'uhd', otp: false, otpPending: true, created: ago(1440 * 20) },
];
const OTHER_USERS: AdminUser[] = [
  { id: 'o1', username: 'emuster', name: 'Erika Muster', email: 'erika.muster@example.org', enabled: true, access: 'none', otp: false, otpPending: false, created: ago(1440 * 400) },
  { id: 'o2', username: 'jbeispiel', name: 'Jonas Beispiel', email: 'jonas.beispiel@example.org', enabled: true, access: 'none', otp: false, otpPending: false, created: ago(1440 * 300) },
];
const H = (section: string, title: string, status: HardeningCheck['status'], detail = ''): HardeningCheck => ({ section, title, status, detail, ...(checkInfo({ section, title }) ?? {}) });
const HOST_CHECKS: HardeningCheck[] = [
  H('SELinux', 'SELinux enforcing', 'pass', 'Enforcing, Richtlinie targeted'),
  H('SELinux', 'SELinux-Konfig persistent enforcing', 'pass', ''),
  H('SELinux', 'Boolean container_manage_cgroup=off', 'pass', ''),
  H('SSH', 'PermitRootLogin no', 'pass', ''),
  H('SSH', 'PasswordAuthentication no', 'pass', ''),
  H('SSH', 'KbdInteractiveAuthentication no', 'pass', ''),
  H('SSH', 'X11Forwarding no', 'pass', ''),
  H('SSH', 'AllowTcpForwarding no', 'pass', ''),
  H('SSH', 'MaxAuthTries <= 3', 'pass', ''),
  H('SSH', 'Keine CBC-/SHA1-Algorithmen', 'pass', ''),
  H('SSH', 'PermitEmptyPasswords no', 'pass', ''),
  H('SSH', 'AllowAgentForwarding no', 'pass', ''),
  H('SSH', 'PermitUserEnvironment no', 'pass', ''),
  H('SSH', 'MaxSessions <= 4', 'pass', ''),
  H('SSH', 'LoginGraceTime <= 60 s', 'pass', ''),
  H('SSH', 'Leerlauf-Trennung (ClientAlive)', 'pass', ''),
  H('SSH', 'Nur Gruppe sshusers darf sich anmelden', 'pass', ''),
  H('SSH', 'LogLevel VERBOSE (Schlüssel-Fingerprint im Log)', 'pass', ''),
  H('SSH', 'Anmeldehinweis (Banner)', 'pass', ''),
  H('SSH', 'RSA-Schlüssel >= 3072 Bit', 'pass', ''),
  H('SSH', 'sshd_config nur für root (0600)', 'pass', ''),
  H('SSH', 'SSH mit zweitem Faktor (FIDO2-Schlüssel)', 'skip', '2 Admin-Schlüssel ohne Hardware-Token. Nicht erzwungen, damit der Notfallzugang ohne Token möglich bleibt; Kompensation: nur Schlüssel-Login, nur Gruppe sshusers, Admin-Netz/Rate-Limit, MaxAuthTries 3. Empfehlung: ssh-keygen -t ed25519-sk'),
  H('Firewall', 'firewalld aktiv', 'pass', ''),
  H('Firewall', 'Default-Zone werkbank', 'pass', ''),
  H('Firewall', 'Zone-Target DROP', 'pass', ''),
  H('Firewall', 'SSH nicht als offener Dienst', 'pass', ''),
  H('Firewall', 'SSH nur aus dem Admin-Netz', 'pass', '10.10.0.0/24'),
  H('Firewall', 'Weiterleitung 443->8443', 'pass', ''),
  H('Kernel', 'Kernel-Härtung installiert', 'pass', ''),
  H('Kernel', 'Unnötige Kernelmodule gesperrt', 'pass', '30 Module (Dateisysteme, Protokolle, Bluetooth, FireWire, Thunderbolt, USB-Speicher)'),
  H('Kernel', 'Coredumps deaktiviert', 'pass', ''),
  H('Kernel', 'Strg+Alt+Entf deaktiviert', 'pass', ''),
  H('Kernel', 'Nachladen von Kernelmodulen sperren (kernel.modules_disabled)', 'skip', 'Nicht gesetzt: würde bis zum Neustart jedes Nachladen verhindern (Podman braucht overlay/tun, Updates neue Treiber). Kompensation: Modul-Sperrliste, SELinux, Secure Boot (falls aktiv) erzwingt signierte Module.'),
  H('Kernel', 'USB-Storage deaktiviert', 'pass', ''),
  H('Dateisysteme', '/tmp noexec', 'pass', ''),
  H('Dateisysteme', '/dev/shm noexec,nosuid,nodev', 'pass', ''),
  H('Dateisysteme', 'Eigene Partition /var', 'pass', ''),
  H('Dateisysteme', 'Eigene Partition /var/log', 'pass', ''),
  H('Dateisysteme', 'Eigene Partition /var/log/audit', 'skip', 'Partitionierung wird bei der Installation festgelegt; nachträglich nur per Neuinstallation. Kompensation: journald-Größenlimits (SystemMaxUse/SystemKeepFree), auditd begrenzt seine Protokolle auf höchstens 3 GB, Plattenplatz-Überwachung in diesem Bericht.'),
  H('Dateisysteme', 'Eigene Partition /home', 'skip', 'Partitionierung wird bei der Installation festgelegt; nachträglich nur per Neuinstallation. Kompensation: journald-Größenlimits (SystemMaxUse/SystemKeepFree), auditd begrenzt seine Protokolle auf höchstens 3 GB, Plattenplatz-Überwachung in diesem Bericht.'),
  H('Dateisysteme', 'Festplattenverschlüsselung (LUKS)', 'skip', 'Nur bei der Installation einrichtbar und verhindert unbeaufsichtigte Neustarts (Passphrase/TPM nötig). Bei VMs verschlüsselt der Hypervisor bzw. das Storage; Geheimnisse der Werkbank liegen zusätzlich verschlüsselt im Vault (OpenBao/AES-256-GCM), Backups mit age.'),
  H('Protokollierung', 'auditd aktiv', 'pass', ''),
  H('Protokollierung', 'Audit-Regeln geladen (>20)', 'pass', '78 Regeln'),
  H('Protokollierung', 'Audit-Regeln vollständig geladen', 'pass', '78 Regeln'),
  H('Protokollierung', 'Audit-Regeln immutable', 'pass', ''),
  H('Protokollierung', 'Audit-Regeln hinterlegt', 'pass', ''),
  H('Protokollierung', 'journald persistent', 'pass', ''),
  H('Protokollierung', 'journald Seal=yes', 'pass', ''),
  H('Protokollierung', 'journald Größen- und Aufbewahrungslimit', 'pass', ''),
  H('Protokollierung', 'auditd: Anhalten bei voller Platte', 'pass', ''),
  H('Protokollierung', 'Weiterleitung an zentralen Log-Server', 'skip', 'Kein Log-Server angegeben (harden.sh mit LOG_SERVER=host:port erneut ausführen). Bis dahin: Protokolle lokal, gegen Manipulation versiegelt (journald FSS, auditd immutable, Werkbank-Hashkette) und im täglichen Backup.'),
  H('Updates & Integrität', 'dnf-automatic Timer aktiv', 'pass', ''),
  H('Updates & Integrität', 'AIDE-Datenbank vorhanden', 'pass', ''),
  H('Updates & Integrität', 'AIDE-Timer aktiv', 'pass', ''),
  H('Updates & Integrität', 'chrony synchronisiert', 'pass', ''),
  H('Konten', 'Nur root hat UID 0', 'pass', ''),
  H('Konten', 'Keine Konten ohne Passwort', 'pass', ''),
  H('Konten', '/etc/shadow nicht lesbar (0000)', 'pass', ''),
  H('Konten', 'Passwort-Mindestlänge >= 14', 'pass', ''),
  H('Konten', 'Passwort-Hash yescrypt', 'pass', ''),
  H('Konten', 'Abmeldung inaktiver Shells (TMOUT)', 'pass', '900 s'),
  H('Konten', 'cron/at nur für root', 'pass', ''),
  H('Konten', 'Rechte crontab/cron-Verzeichnisse', 'pass', ''),
  H('Konten', 'Regelmäßiger Passwortwechsel (Ablaufdatum)', 'skip', 'Bewusst nicht gesetzt: BSI ORP.4 und NIST SP 800-63B raten von anlasslosen Wechseln ab (führen zu schwächeren Passwörtern). Wechsel nur bei Verdacht; Anmeldung ohnehin per SSH-Schlüssel.'),
  H('Konten', 'Root-Passwort gesperrt', 'pass', ''),
  H('Konten', 'faillock aktiv', 'pass', ''),
  H('Konten', 'UMASK 027', 'pass', ''),
  H('Konten', 'sudo use_pty & Logfile', 'pass', ''),
  H('Boot & Kryptografie', 'Crypto-Policy BSI (TR-02102)', 'pass', 'BSI'),
  H('Boot & Kryptografie', 'Secure Boot aktiv', 'pass', ''),
  H('Boot & Kryptografie', 'GRUB-Passwort', 'skip', 'Nicht automatisch gesetzt: das Passwort wird interaktiv vergeben (sudo grub2-setpassword) und darf nicht im Skript stehen. Schützt nur bei physischem Zugriff bzw. Zugriff auf die VM-Konsole – dieser ist über Rechenzentrum/Hypervisor-Rechte abgesichert.'),
  H('Boot & Kryptografie', 'grub.cfg nur für root', 'pass', ''),
  H('Boot & Kryptografie', 'FIPS-Modus', 'skip', 'Vom BSI nicht gefordert. Die Crypto-Policy erzwingt TR-02102-konforme Verfahren; der FIPS-Modus würde Container-Images und Node.js-Kryptografie einschränken (z. B. yescrypt, Ed25519 in älteren Modulen).'),
  H('Schutz vor Schadprogrammen & Angriffen', 'Virenschutz (ClamAV)', 'skip', 'Server ohne Dateiablage für Endnutzer und ohne E-Mail-Verarbeitung (OPS.1.1.4: Einsatz nach Bedarf). Kompensation: SELinux enforcing, noexec auf /tmp und /dev/shm, AIDE-Integritätsprüfung, nur signierte Pakete; keine Datei-Uploads, einzig Zertifikate (.p12) werden im Backend nur geparst, nie ausgeführt.'),
  H('Schutz vor Schadprogrammen & Angriffen', 'fail2ban / IP-Sperren', 'skip', 'Nicht nötig: SSH nur per Schlüssel (kein Passwortraten möglich), MaxAuthTries 3, Rate-Limit bzw. nur Admin-Netz in firewalld; Web-Anmeldung über Keycloak mit Brute-Force-Erkennung und Rate-Limits im nginx.'),
  H('Schutz vor Schadprogrammen & Angriffen', 'USBGuard (USB-Geräte freigeben)', 'skip', 'Nicht eingerichtet: Server ohne wechselnde USB-Geräte, USB-Massenspeicher per Kernelmodul gesperrt; USBGuard würde im Notfall die Konsolen-Tastatur blockieren.'),
  H('Schutz vor Schadprogrammen & Angriffen', 'Anwendungskontrolle (fapolicyd)', 'warn', 'Beobachtungsmodus, keine möglichen Sperren in 7 Tagen – jetzt scharf schalten: sudo anwendungskontrolle erzwingen'),
  H('Schutz vor Schadprogrammen & Angriffen', 'Honeypot-Datei mit Alarm', 'pass', '/root/zugang-sicherung-alt.txt, jeder Lesezugriff wird gemeldet'),
  H('Schutz vor Schadprogrammen & Angriffen', 'IPv6 deaktiviert', 'skip', 'IPv6 bleibt an (Standard der Distribution, localhost-Dienste der Container brauchen ::1). firewalld filtert IPv6 genauso (Zone DROP), Router-Advertisements und Redirects sind abgeschaltet.'),
  H('Container', 'Kein Docker-Dienst (rootful)', 'pass', ''),
  H('Container', 'Kein rootful Podman-Socket', 'pass', ''),
  H('Container', 'cgroup-Delegation für Rootless', 'pass', ''),
  H('Container', 'Unnötige Dienste aus (cups/avahi)', 'pass', ''),
  H('Container', 'Rootless Podman (werkbank) einsatzbereit', 'pass', ''),
  H('Container', 'Container als systemd-Dienste (Quadlet)', 'pass', ''),
  H('Container', 'Podman: Protokolle ins Journal', 'pass', ''),
  H('Container', 'Podman: kein Proxy in laufenden Containern', 'pass', ''),
  H('Container', 'Podman: SELinux-Trennung der Container', 'pass', ''),
  H('Container', 'Quadlet: alle Units mit no-new-privileges, read-only, ohne Capabilities', 'pass', ''),
  H('Updates & Integrität', 'Neustart nach Updates', 'warn', 'erforderlich – Server zu einem passenden Zeitpunkt neu starten'),
  H('Updates & Integrität', 'Sicherheitsupdates', 'warn', '2 Paket(e) mit Sicherheitsupdate offen (openssl-libs, kernel) – installieren mit: sudo dnf upgrade --security'),
  H('Betrieb', 'Plattenplatz /', 'pass', '41 % belegt (Hinweis ab 80 %, Abweichung ab 90 %)'),
  H('Betrieb', 'Plattenplatz /var', 'warn', '83 % belegt (Hinweis ab 80 %, Abweichung ab 90 %)'),
  H('Betrieb', 'Uhrzeit (NTP)', 'pass', 'Abweichung 0.000213 s (Soll: unter 1 s)'),
  H('SSH', 'Fehlgeschlagene SSH-Anmeldungen (24 h)', 'pass', '3 Fehlversuch(e)'),
  H('Updates & Integrität', 'Letzte AIDE-Integritätsprüfung', 'pass', '214 Änderung(en) nach Paketupdates geprüft (rpm -V, 9 signierte Pakete) und am 18.12.2026 06:41 übernommen – Protokoll: sudo less /var/log/aide-abgleich/20261218-064112-uebernommen.log'),
  H('SSH', 'HostbasedAuthentication no, IgnoreRhosts yes', 'pass'), H('SSH', 'Kein Tunnel/GatewayPorts/Kompression', 'pass'), H('SSH', 'StrictModes yes', 'pass'),
  H('SSH', 'Private Host-Schlüssel nur für root', 'pass'),
  H('SELinux', 'Keine Dienste ohne SELinux-Einschränkung', 'pass'),
  H('Kernel', 'sysctl vm.mmap_min_addr=65536', 'pass'), H('Kernel', 'sysctl kernel.io_uring_disabled=2', 'pass'), H('Kernel', 'sysctl vm.unprivileged_userfaultfd=0', 'pass'),
  H('Kernel', 'Kernel-Startparameter (Speicher-Härtung, Audit ab Boot)', 'pass'), H('Kernel', 'debug-shell gesperrt', 'pass'),
  H('Speicherhärtung', 'hardened_malloc installiert', 'pass', 'Version 2026121600-d84693b, /usr/local/lib64/libhardened_malloc.so'),
  H('Speicherhärtung', 'vm.max_map_count >= 1048576', 'pass', 'Ist: 1048576'),
  H('Speicherhärtung', 'hardened_malloc: sshd', 'pass'), H('Speicherhärtung', 'hardened_malloc: chronyd', 'pass'), H('Speicherhärtung', 'hardened_malloc: rsyslog', 'pass'),
  H('Speicherhärtung', 'hardened_malloc: Container', 'pass', '14 Prozess(e) (Node, nginx, PostgreSQL, guacd, Java)'),
  H('Kernel', 'Unprivilegierte User-Namespaces sperren', 'skip', 'Nicht gesperrt: rootless Podman braucht sie (darauf beruht, dass Container ohne Root laufen). Kompensation: SELinux, seccomp-Standardprofil, io_uring und unprivilegiertes BPF/userfaultfd gesperrt.'),
  H('Dateien', 'Keine für alle schreibbaren Dateien', 'pass'), H('Dateien', 'Für alle schreibbare Verzeichnisse mit Sticky-Bit', 'pass'), H('Dateien', 'Keine Dateien ohne Besitzer', 'pass'),
  H('Dateien', 'SUID/SGID-Programme erfasst', 'pass', '19 Programme (Veränderungen meldet AIDE)'), H('Dateien', '/etc/passwd, /etc/group 0644', 'pass'),
  H('Konten', 'su nur für die Gruppe wheel', 'pass'), H('Konten', 'Kennwort-Historie (5)', 'pass'), H('Konten', 'sudo ohne NOPASSWD', 'pass'),
  H('Konten', 'Systemkonten ohne Anmelde-Shell', 'pass'), H('Konten', 'Home-Verzeichnisse nicht für andere lesbar', 'pass'), H('Konten', 'Keine .rhosts/.netrc/.shosts', 'pass'),
  H('Updates & Integrität', 'Paketsignaturen geprüft (gpgcheck)', 'pass'), H('Updates & Integrität', 'Auch lokale Pakete signiert (localpkg_gpgcheck)', 'pass'),
  H('Container', 'Container werkbank-proxy-1', 'pass', 'read-only, cap_drop ALL, no-new-privileges, Nutzer 101'),
  H('Container', 'Container werkbank-backend-1', 'pass', 'read-only, cap_drop ALL, no-new-privileges, Nutzer node'),
  H('Container', 'Container werkbank-db-1', 'pass', 'read-only, cap_drop ALL, no-new-privileges, Nutzer 70:70'),
  H('Netz', 'TLS 1.0/1.1 abgelehnt', 'pass', 'nur TLS 1.2/1.3 (TR-02102-2)'), H('Netz', 'TLS-Zertifikat der Werkbank', 'pass', 'gültig noch 287 Tage (bis 28.09.2027)'),
  H('Netz', 'Offene TCP-Ports', 'pass', 'nur 22 8080 8443 (SSH, Werkbank)'),
  H('Betrieb', 'Letzte Datensicherung', 'pass', 'erfolgreich vor 8 Stunden'),
];
const APP_CHECKS: HardeningCheck[] = [
  H('Anwendung', 'Zweiter Faktor für die Anmeldung', 'pass', 'REQUIRE_MFA=1'), H('Anwendung', 'Vault zusätzlich mit TOTP entsperren', 'pass', 'Entsperrung gilt 10 Minuten'),
  H('Anwendung', 'Vault-Schlüssel in OpenBao (Transit)', 'pass', 'Schlüssel verlassen OpenBao nicht'), H('Anwendung', 'Datenbankverbindung verschlüsselt', 'skip', 'Nicht umgesetzt: Backend und Datenbank sprechen nur über das interne Docker-Netz ohne Host-Port (internal: true); die Daten verlassen den Server nicht. Bei externer Datenbank DB_SSLMODE=verify-full setzen.'),
  H('Anwendung', 'Protokoll: Hashkette mit signierten Checkpoints', 'pass', 'HMAC-SHA256, Schlüssel a1b2c3d4 außerhalb der Datenbank; tägliche Prüfung'),
  H('Anwendung', 'hardened_malloc: Werkbank-Backend', 'pass', 'Heap-Härtung im Backend-Prozess aktiv (LD_PRELOAD aus dem Image)'),
  H('Anwendung', 'Container-Basis: Prozesse ohne Root, Dateisystem nur lesend', 'pass', 'read_only, cap_drop ALL, no-new-privileges, eigene Nutzer-IDs (docker-compose.yml)'),
  H('Anwendung', 'Web Application Firewall (WAF)', 'skip', 'Nicht umgesetzt: kleine, nur intern erreichbare Anwendung. Kompensation: strikte Eingabeprüfung (zod) an jeder Schnittstelle, CSP ohne Inline-Skripte, Rate-Limits in nginx und Backend, Default-Deny-Rollenprüfung. Bei Veröffentlichung ins Internet WAF vorschalten.'),
  H('Anwendung', 'Signaturprüfung der Container-Images', 'skip', 'Nicht umgesetzt: Eigene Images werden lokal aus dem Repository gebaut; Basis- und Fremd-Images (Node, nginx, PostgreSQL, OpenBao) kommen mit fester Version aus den offiziellen Quellen. Docker Hub/Quay bieten dafür keine einheitliche Signaturprüfung für rootless Podman; Kompensation: feste Versionen, Update nur bewusst per Release.'),
  H('Anwendung', 'Nutzerverwaltung (Keycloak-Admin-API)', 'pass', 'Client werkbank-admin-api mit minimalen Rechten'), H('Anwendung', 'Kopplung mit dem Service-Portal', 'info', 'aus'),
  H('Anwendung', 'Öffentliche Statusseite', 'info', 'an – nur Monitore mit öffentlichem Namen, ohne Ziele und Meldungen'),
  H('Anmeldung (Keycloak)', 'Schutz gegen Kennwortraten', 'pass', 'Sperre nach 5 Fehlversuchen'), H('Anmeldung (Keycloak)', 'HTTPS erzwungen', 'pass', 'sslRequired=external'),
  H('Anmeldung (Keycloak)', 'Kennwortrichtlinie (Mindestlänge ≥ 12)', 'pass', 'length(12), notUsername(undefined), passwordHistory(5)'),
  H('Anmeldung (Keycloak)', 'Gültigkeit der Zugriffstokens', 'pass', '5 Minuten (Soll: höchstens 10)'), H('Anmeldung (Keycloak)', 'Abmeldung bei Inaktivität', 'pass', '30 Minuten (Soll: höchstens 60)'),
  H('Anmeldung (Keycloak)', 'Anmelde- und Admin-Ereignisse protokolliert', 'warn', 'Anmeldeereignisse an, Admin-Ereignisse aus'),
  H('Anmeldung (Keycloak)', 'Refresh-Tokens nur einmal verwendbar', 'skip', 'Nicht umgesetzt: Realm gehört zum Service-Portal, die Einstellung würde dort parallele Tabs abmelden. Kompensation: kurze Token-Laufzeit, Abmeldung bei Inaktivität.'),
  H('Anmeldung (Keycloak)', 'Neue Konten erhalten keine Werkbank-Rechte', 'pass', 'Selbstregistrierung im Portal an; Standardrollen ohne Werkbank-Rollen'),
  H('Anwendung', 'Letzter signierter Protokoll-Checkpoint', 'pass', 'vor 7 Stunden (täglich erwartet)'),
  H('Anwendung', 'Seiten-Freigaben für Nicht-Admins', 'info', 'Abteilungsleiter: aufgaben:write, uptime:read · UHD: lager:write, uptime:read'),
];
const summarize = (c: HardeningCheck[]) => {
  const n = (s: HardeningCheck['status']) => c.filter((x) => x.status === s).length;
  const scored = n('pass') + n('fail') + n('warn');
  return { pass: n('pass'), fail: n('fail'), warn: n('warn'), info: n('info'), na: n('na'), skip: n('skip'), score: scored ? Math.round((100 * n('pass')) / scored) : null };
};
const PUBLIC_DAILY = (id: string) => Array.from({ length: 30 }, (_, i) => {
  const d = new Date(now - (29 - i) * 86_400_000);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dip = (id === 'm3' && i === 21) ? 97.9 : (id === 'm4' && i === 8) ? 93.4 : (id === 'm10' && i === 14) ? 99.3 : 100;
  return { day, uptime: dip };
});

/* ---------------------------------------------------------------- Zertifikats-Ablauf, Vault-Hygiene, Server-Steckbrief */
const hostIdByName = (n: string | null | undefined) => HOSTS.find((h) => h.hostname === n)?.id ?? null;
function demoCerts(site?: string | null): CertEntry[] {
  const days = (iso: string) => Math.floor((Date.parse(iso) - Date.now()) / 86_400_000);
  const list: CertEntry[] = [
    ...ofSite(VAULT, site).filter((x) => x.cert_not_after).map((x) => ({ source: 'vault' as const, id: x.id, name: x.name, subject: x.cert_subject ?? '', issuer: x.cert_issuer ?? '', detail: x.kind,
      host_id: hostIdByName(x.host_name), host_name: x.host_name ?? null, not_after: x.cert_not_after!, days: days(x.cert_not_after!), link: `/vault?id=${x.id}` })),
    ...ofSite(MONITORS, site).filter((m) => m.cert_expires_at && m.enabled).map((m) => ({ source: 'monitor' as const, id: m.id, name: m.name, subject: '', issuer: '', detail: m.target,
      host_id: m.host_id, host_name: m.host_name, not_after: m.cert_expires_at!, days: days(m.cert_expires_at!), link: `/monitore/${m.id}` })),
    { source: 'rdp', id: 'h2', name: 'RDP srv-file01', subject: 'CN=srv-file01.zsan.local', issuer: 'CN=srv-file01.zsan.local', detail: 'confirmed', host_id: 'h2', host_name: 'srv-file01',
      not_after: inDays(13.4), days: 13, link: '/inventar/server/h2' },
    { source: 'rdp', id: 'h3', name: 'RDP dc01', subject: 'CN=dc01.zsan.local', issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', detail: 'ca', host_id: 'h3', host_name: 'dc01',
      not_after: inDays(162.5), days: 162, link: '/inventar/server/h3' },
  ];
  return list.filter((x) => x.source !== 'rdp' || (!isNord && (!site || site === 'st1'))).sort((a, b) => a.not_after.localeCompare(b.not_after));
}
function demoHygiene(): HygieneReport {
  const it = (id: string, days: number): HygieneItem => { const x = VAULT.find((y) => y.id === id)!; return { id, name: x.name, username: x.username, host_name: x.host_name ?? null,
    rdp_only: !!x.rdp_only, mine: !!x.mine, changed_at: new Date(Date.now() - days * 86_400_000).toISOString(), days }; };
  return { maxDays: 180, checked: VAULT.filter((x) => x.kind === 'password').length, computed: 0,
    old: [it('v1', 412), it('v21', 236)], duplicates: [[it('v1', 412), it('v2', 95)]] };
}
function demoProfile(id: string) {
  const h = HOSTS.find((x) => x.id === id);
  if (!h) throw Object.assign(new Error('Nicht gefunden'), { status: 404 });
  const pages = isNord ? { uptime: 'write', aufgaben: 'write', doku: 'write' } : demoPages();
  const admin = demoRole === 'admin';
  const parts = demoProfileParts(h, { hosts: HOSTS, monitors: MONITORS, role: demoRole });
  const monitors = MONITORS.filter((m) => m.host_id === id).map((m) => ({ id: m.id, name: m.name, kind: m.kind, target: m.target, port: m.port, status: m.status,
    status_since: m.status_since, last_checked_at: m.last_checked_at, last_latency_ms: m.last_latency_ms, last_message: m.last_message, cert_expires_at: m.cert_expires_at,
    enabled: m.enabled, uptime_7d: m.status === 'down' ? '99.12' : m.uptime_24h, uptime_30d: m.status === 'down' ? '99.64' : m.uptime_24h }));
  const tasks = (demoTasks('GET', '/api/tasks', new URLSearchParams({ host: id, done: 'none' }), null) as TaskItem[] | undefined ?? [])
    .map((t) => ({ id: t.id, number: t.number, title: t.title, status: t.status, priority: t.priority, assignee_names: t.assignees.map((p) => p.name).join(', '), due_date: t.due_date }));
  return {
    host: h, monitors: pages.uptime ? monitors : null, maintenance: pages.uptime ? parts.maintenance : null, patch: parts.patch,
    tasks: pages.aufgaben ? tasks : null, docs: pages.doku ? parts.docs : null, certs: admin ? demoCerts().filter((c) => c.host_id === id) : null,
    sessions: admin ? parts.sessions : null, securityDays: 7, staleHours: 48,
  };
}

function demoExtras(method: string, path: string, body: unknown): unknown {
  const pm = /^\/api\/hosts\/([^/]+)\/profile$/.exec(path);
  if (pm) return demoProfile(pm[1]!);
  if (path === '/api/certs') return { items: demoCerts(new URLSearchParams(demoLastQuery).get('site')), steps: [30, 14, 7] };
  if (path === '/api/vault/hygiene') return demoHygiene();
  if (path === '/api/home' && method === 'PUT') { const l = (body as { layout: unknown[] }).layout; demoHomeLayouts[demoAccount] = l.length ? l : null; return { ok: true }; }
  if (path === '/api/home/rollen' && method === 'GET') return (['admin', 'uhd', 'lead', 'extern'] as const).map((r) => ({ role: r, layout: demoRoleLayouts[r]?.layout ?? null,
    updated_by: demoRoleLayouts[r]?.by ?? null, updated_at: demoRoleLayouts[r]?.at ?? null, personal: r === 'admin' ? 2 : r === 'lead' ? 1 : 0 }));
  const rl = /^\/api\/home\/rollen\/(admin|uhd|lead|extern)$/.exec(path);
  if (rl && method === 'PUT') {
    const b = body as { layout: unknown[]; reset_personal?: boolean };
    demoRoleLayouts[rl[1]!] = b.layout.length ? { layout: b.layout, by: 'Max Beispiel', at: new Date().toISOString() } : undefined;
    if (b.reset_personal && rl[1] === demoRole) demoHomeLayouts[demoAccount] = null;
    return { ok: true, reset_personal: b.reset_personal ? (rl[1] === 'lead' ? 1 : rl[1] === 'admin' ? 2 : 0) : 0 };
  }
  if (path === '/api/home' && isNord) {
    const mon = ofSite(MONITORS);
    const ok = new Set(demoSites().map((x) => x.id)); const s = stockArticles().filter((x) => ok.has(x.site_id)); const d = DEVICES.filter((x) => ok.has(x.site_id));
    return { role: 'admin', main: false, ...(({ doc_reviews, team_today, meetings }) => ({ doc_reviews, team_today, meetings }))(demoHomeExtras('admin', {})), tasks: demoHomeTasks(), tools: ['zertifikat', 'firewall-antrag'], layout: null, role_layout: null, notifications: [], certs: demoCerts().filter((x) => x.days < 30).map((x) => ({ source: x.source, id: x.id, name: x.name, not_after: x.not_after })), shares: { active: 0 }, audit: [],
      inventory: { hosts: ofSite(HOSTS).length, subnets: ofSite(SUBNETS).length, vault: ofSite(VAULT).length },
      monitors: { total: mon.length, up: mon.filter((x) => x.status === 'up').length, warn: mon.filter((x) => x.status === 'warn').length, down: 0, pending: 0, paused: 0,
        problems: mon.filter((x) => x.status === 'warn').map((x) => ({ id: x.id, name: x.name, group_name: x.group_name, status: x.status, status_since: x.status_since, last_message: x.last_message })) },
      stock: { low: lowStock().filter((x) => s.some((a) => a.id === x.id)), movements: [], articles: s.length, devices: d.filter((x) => x.status === 'stock').length, issued: 0 } };
  }
  if (path === '/api/home') {
    const als = new URLSearchParams(demoLastQuery).get('als');
    const role = (demoRole === 'admin' && als ? als : demoRole) as typeof demoRole;
    const layout = role === demoRole ? demoHomeLayouts[demoAccount] ?? null : null;
    const s = stockArticles();
    const stock = { low: lowStock(), movements: MOVES.slice(0, 6), articles: s.length, devices: DEVICES.filter((d) => d.status === 'stock').length, issued: DEVICES.filter((d) => d.status === 'issued').length };
    const unread = myNotices().filter((n) => !n.read).slice(0, 5);
    const c = (st: string) => MONITORS.filter((m) => m.status === st).length;
    const monitors = { total: MONITORS.length, up: c('up'), warn: c('warn'), down: c('down'), pending: c('pending'), paused: c('paused'),
      problems: MONITORS.filter((m) => m.status === 'down' || m.status === 'warn').map((m) => ({ id: m.id, name: m.name, group_name: m.group_name, status: m.status, status_since: m.status_since, last_message: m.last_message })) };
    const p = role === 'admin' ? demoPages() : Object.fromEntries(demoPageGrants.filter((g) => (g.role as string) === role).map((g) => [g.page, g.level])) as ReturnType<typeof demoPages>;
    const extra = demoHomeExtras(role, p);
    const role_layout = demoRoleLayouts[role]?.layout ?? null;
    if (role !== 'admin') {
      const tools = DEMO_TOOL_CATALOG.map((t) => t.id).filter((id) => demoGrants.some((g) => g.tool === id && g.role === role));
      return { role, pages: p, tools, notifications: role === 'uhd' ? unread : [], layout, role_layout, preview: als && demoRole === 'admin' ? true : undefined,
        stock: p.lager ? stock : undefined, monitors: p.uptime ? monitors : undefined, tasks: p.aufgaben ? demoHomeTasks() : undefined, ...extra };
    }
    return { layout, role_layout, ...extra,
      role: 'admin', stock, notifications: unread,
      monitors: { total: MONITORS.length, up: c('up'), warn: c('warn'), down: c('down'), pending: c('pending'), paused: c('paused'),
        problems: MONITORS.filter((m) => m.status === 'down' || m.status === 'warn').map((m) => ({ id: m.id, name: m.name, group_name: m.group_name, status: m.status, status_since: m.status_since, last_message: m.last_message })) },
      certs: [{ source: 'monitor', id: 'm3', name: 'Intranet', not_after: inDays(9) }, { source: 'vault', id: 'v3', name: 'intranet.example.local', not_after: inDays(9) },
        { source: 'vault', id: 'v5', name: 'Funktionspostfach IT-Leitstelle', not_after: inDays(24) }],
      inventory: { hosts: HOSTS.length, subnets: SUBNETS.length, vault: VAULT.length }, shares: { active: SHARES.filter((x) => x.state === 'ready').length },
      hardening: { generatedAt: ago(23), ...summarize([...HOST_CHECKS, ...APP_CHECKS]) },
      tasks: demoHomeTasks(),
      audit: AUDIT.slice(0, 7).map((a) => ({ id: String(a.id), ts: a.ts, actor_name: a.actor_name, action: a.action, entity_type: a.entity_type, outcome: a.outcome })),
    };
  }
  if (path === '/api/notifications') { const items = myNotices(); return { items, unread: items.filter((n) => !n.read).length }; }
  if (path === '/api/notifications/clear') { const ob = (body as { onlyRead?: boolean })?.onlyRead; for (const n of [...myNotices()]) if (!ob || n.read) { const i = NOTICES.indexOf(n); if (i >= 0) NOTICES.splice(i, 1); } return { ok: true }; }
  if (/^\/api\/notifications\/[^/]+$/.test(path) && method === 'DELETE') { const i = NOTICES.findIndex((x) => x.id === path.split('/').pop()); if (i >= 0) NOTICES.splice(i, 1); return { ok: true }; }
  if (path === '/api/notifications/read-all') { myNotices().forEach((n) => { n.read = true; }); return { ok: true }; }
  let m = /^\/api\/notifications\/([^/]+)\/read$/.exec(path);
  if (m) { const n = NOTICES.find((x) => x.id === m![1]); if (n) n.read = true; return { ok: true }; }
  if ((path === '/api/admin/tls' || path === '/api/patches/tls') && method === 'GET') {
    const active = { subject: 'CN=werkbank.example.local', issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', subjectAltName: 'DNS:werkbank.example.local',
      serialNumber: '5F3A19C2D7E04B11', validFrom: ago(1440 * 120), validTo: inDays(245), daysRemaining: 245,
      fingerprint256: 'A1:7C:3E:90:4B:D2:18:6F:0E:55:C9:21:8A:47:B3:F0:62:1D:9E:84:CB:05:73:AF:12:6E:D8:39:40:B7:E5:2C', key: 'ECDSA P-384', selfSigned: false,
      chain: [{ subject: 'CN=Beispiel Issuing CA 02, O=Beispiel', issuer: 'CN=Beispiel Root CA, O=Beispiel', validTo: inDays(1800) }] };
    return { hostname: 'werkbank.example.local', enabled: true, active, uploaded: { fingerprint256: active.fingerprint256, uploadedAt: ago(1440 * 120), uploadedBy: 'Max Beispiel', info: active }, activeSource: 'uploaded',
      caChain: { sha256: '3f1c9a0e5b7d24c86e1f0a9b2d4c6e8f1a3b5c7d9e0f2a4b6c8d0e1f3a5b7c9d', trusted: true, certs: [
        { subject: 'CN=Beispiel Issuing CA 02, O=Beispiel', issuer: 'CN=Beispiel Root CA, O=Beispiel', fingerprint256: 'B2:…', validTo: inDays(1800), root: false },
        { subject: 'CN=Beispiel Root CA, O=Beispiel', issuer: 'CN=Beispiel Root CA, O=Beispiel', fingerprint256: 'C3:…', validTo: inDays(3600), root: true }] } };
  }
  if (path === '/api/admin/users/status') return { enabled: true, bastion: { url: 'https://bastion.mgmt.example.local/', group: '/Bastion', apps: DEMO_BASTION.map(({ name, title }) => ({ name, title, group: `/Bastion/${name}` })) } };
  if (path === '/api/admin/users/registration') return { checked: true, registrationAllowed: true, leaks: [] };
  if (path === '/api/admin/users' && method === 'POST') {
    const b = body as { username: string; firstName: string; lastName: string; email: string; access: AdminUser['access'] };
    if ([...USERS, ...OTHER_USERS].some((u) => u.username === b.username.toLowerCase())) throw new Error('Anmeldename oder E-Mail-Adresse ist bereits vergeben.');
    const u: AdminUser = { id: `new-${Date.now()}`, username: b.username.toLowerCase(), name: `${b.firstName} ${b.lastName}`, email: b.email || null, enabled: true,
      access: b.access, otp: false, otpPending: b.access !== 'none', created: new Date().toISOString() };
    (b.access === 'none' ? OTHER_USERS : USERS).push(u);
    return { ok: true, id: u.id, username: u.username, access: u.access, temporaryPassword: 'Hb4#tLx9-Qe7mZp2', unexpected: [] };
  }
  if (path === '/api/admin/users' && method === 'GET') {
    const q = (new URLSearchParams(demoLastQuery).get('q') ?? '').toLowerCase();
    const admins = USERS.filter((u) => u.access === 'admin').length;
    const mark = (list: AdminUser[]) => list.map((u) => ({ ...u, bastion: bastionOf(u), bastionRole: infraOf(u.access), deletable: u.id !== 'demo' && (u.access !== 'none' || u.id.startsWith('new-')) && !(u.access === 'admin' && admins <= 1) }));
    if (q.length >= 2) return { users: mark([...USERS, ...OTHER_USERS].filter((u) => `${u.name} ${u.username} ${u.email}`.toLowerCase().includes(q))), adminCount: 3, uhdCount: 3 };
    return { users: mark(USERS.filter((u) => u.access !== 'none')), adminCount: USERS.filter((u) => u.access === 'admin').length, uhdCount: USERS.filter((u) => u.access === 'uhd').length, leadCount: USERS.filter((u) => u.access === 'lead').length, externCount: USERS.filter((u) => u.access === 'extern').length, bastionCounts: Object.fromEntries(DEMO_BASTION.map((a) => [a.name, USERS.filter((u) => bastionOf(u).includes(a.name)).length])) };
  }
  m = /^\/api\/admin\/users\/([^/]+)$/.exec(path);
  if (m && method === 'DELETE') {
    const u = [...USERS, ...OTHER_USERS].find((x) => x.id === m![1]);
    if (!u) throw new Error('Benutzer nicht gefunden');
    if (u.id === 'demo') throw new Error('Das eigene Konto lässt sich hier nicht ändern (bitte über ein anderes Admin-Konto).');
    if (((body ?? {}) as { confirm?: string }).confirm?.toLowerCase() !== u.username) throw new Error('Zur Bestätigung den Anmeldenamen genau eingeben.');
    for (const list of [USERS, OTHER_USERS]) { const i = list.indexOf(u); if (i >= 0) list.splice(i, 1); }
    return { ok: true, links: 2, tasks: u.access === 'admin' ? 1 : 0, totp: u.access === 'admin' ? 1 : 0 };
  }
  m = /^\/api\/admin\/users\/([^/]+)\/([a-z-]+|bastion\/[a-z0-9-]+)$/.exec(path);
  if (m) {
    const u = [...USERS, ...OTHER_USERS].find((x) => x.id === m![1]);
    if (!u) throw new Error('Benutzer nicht gefunden');
    if (u.id === 'demo') throw new Error('Das eigene Konto lässt sich hier nicht ändern (bitte über ein anderes Admin-Konto).');
    const b = (body ?? {}) as { access?: AdminUser['access']; enabled?: boolean };
    if (m[2] === 'password-reset') return { ok: true, temporaryPassword: 'Kx7#mPq2-Rt9vWz4' };
    if (m[2] === 'otp-reset') { u.otp = false; u.otpPending = true; return { ok: true, removed: 1 }; }
    if (m[2] === 'enabled') { u.enabled = !!b.enabled; return { ok: true }; }
    if (m[2]?.startsWith('bastion/')) { const app = m[2].slice(8); u.bastion = (u.bastion ?? []).filter((x) => x !== app).concat(b.enabled ? [app] : []); if (b.enabled && !u.otp) u.otpPending = true; return { ok: true, app, enabled: !!b.enabled, otpRequired: false }; }
    if (m[2] === 'access') {
      u.access = b.access!; if (u.access !== 'none' && !u.otp) u.otpPending = true; if (u.access === 'none') u.bastion = [];
      if (!USERS.includes(u) && u.access !== 'none') { USERS.push(u); OTHER_USERS.splice(OTHER_USERS.indexOf(u), 1); }
      if (USERS.includes(u) && u.access === 'none') { USERS.splice(USERS.indexOf(u), 1); OTHER_USERS.push(u); }
      return { ok: true };
    }
    return { ok: true };
  }
  if (path === '/api/admin/hardening') {
    return { host: { generatedAt: ago(23), hostname: 'srv-werkbank01.example.local', stale: false }, checks: HOST_CHECKS, app: APP_CHECKS, summary: summarize([...HOST_CHECKS, ...APP_CHECKS]) };
  }
  if (path === '/api/public/status') return demoStatus(demoStatusPage, ofSite(MONITORS).map((m) => ({ id: m.id, public_name: m.public_name ?? null, public_group: m.public_group ?? '', public_order: demoOrder[m.id] ?? 0 })));
  if (path === '/api/admin/status-page' && method === 'GET') {
    return { enabled: true, defaultTitle: 'IT-Systemstatus', settings: { ...demoStatusPage },
      monitors: ofSite(MONITORS).map((m) => ({ id: m.id, name: m.name, group_name: m.group_name, kind: m.kind, status: m.status, public_name: m.public_name ?? null, public_group: m.public_group ?? '', public_order: demoOrder[m.id] ?? 0 })) };
  }
  if (path === '/api/admin/status-page/preview') {
    const d = body as { settings: StatusPageSettings; monitors: DemoPub[] };
    return demoStatus(d.settings, d.monitors);
  }
  if (path === '/api/admin/status-page' && method === 'PUT') {
    const d = body as { settings: StatusPageSettings; monitors: DemoPub[] };
    demoStatusPage = { ...d.settings };
    for (const x of d.monitors) {
      const m = MONITORS.find((y) => y.id === x.id); if (!m) continue;
      m.public_name = x.public_name?.trim() ? x.public_name.trim() : null; m.public_group = x.public_group; demoOrder[x.id] = x.public_order;
    }
    return { ok: true };
  }
  return undefined;
}
type DemoPub = { id: string; public_name: string | null; public_group: string; public_order: number };
let demoStatusPage: StatusPageSettings = { title: '', intro: 'Hier sehen Sie, ob die zentralen IT-Dienste erreichbar sind.', notice: '', notice_level: 'info',
  contact: 'IT-Service, Tel. 1234 · it-service@example.local', show_bars: true, show_percent: true };
const demoOrder: Record<string, number> = {};
function demoStatus(st: StatusPageSettings, mons: DemoPub[]) {
  const map: Record<string, string> = { up: 'up', warn: 'degraded', down: 'down', pending: 'unknown', paused: 'maintenance', maintenance: 'maintenance' };
  const services = mons.filter((x) => x.public_name?.trim())
    .sort((a, b) => a.public_order - b.public_order || a.public_group.localeCompare(b.public_group) || a.public_name!.localeCompare(b.public_name!))
    .map((x, i) => {
      const m = MONITORS.find((y) => y.id === x.id)!; const daily = PUBLIC_DAILY(x.id);
      return { key: i + 1, name: x.public_name!.trim(), group: x.public_group, status: map[m.status] ?? 'unknown',
        uptime30d: st.show_percent ? Math.round(daily.reduce((a, d) => a + d.uptime, 0) / daily.length * 100) / 100 : null, daily: st.show_bars ? daily : [] };
    });
  const overall = !services.length ? 'unknown' : services.some((x) => x.status === 'down') ? 'down' : services.some((x) => x.status === 'degraded') ? 'degraded' : 'up';
  return { title: st.title || 'IT-Systemstatus', intro: st.intro, notice: st.notice, noticeLevel: st.notice_level, contact: st.contact,
    showBars: st.show_bars, showPercent: st.show_percent, updatedAt: new Date().toISOString(), overall, services,
    maintenances: demoPublicMaintenances(new Map(mons.filter((x) => x.public_name?.trim()).map((x) => [x.id, x.public_name!.trim()]))) };
}
/** eigene Startseite je Konto */
const demoHomeLayouts: Partial<Record<DemoAccountId, unknown[] | null>> = {};
const demoRoleLayouts: Record<string, { layout: unknown[]; by: string; at: string } | undefined> = {};
/** Karten für Leitung und Help-Desk (wie im Backend nur mit Freigabe der Seite) */
function demoHomeExtras(role: string, p: Partial<Record<DemoPage, 'read' | 'write'>>) {
  const admin = role === 'admin';
  const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const team = admin || p.anwesenheit ? (demoTeamCalendar('GET', '/api/team-calendar', new URLSearchParams({ from: iso, to: iso, site: isNord ? 'st3' : 'st1' }), undefined, role) as CalEntry[])
    .map((x) => ({ id: x.id, kind: x.kind, label: x.label, away: x.away, person_name: x.person_name, deputy_name: x.deputy_name, contact: x.contact, end_date: x.end_date, recurring: !!x.series_id })) : undefined;
  const meetings = admin || p.besprechungen ? (() => {
    const all = demoMeetings('GET', '/api/meetings', new URLSearchParams({ site: isNord ? 'st3' : 'st1' }), undefined, role) as MeetingSummary[];
    return { items: all.filter((m) => m.meeting_date >= iso).sort((a, b) => a.meeting_date.localeCompare(b.meeting_date)).slice(0, 5)
      .map((m) => ({ id: m.id, title: m.title, meeting_date: m.meeting_date, start_time: m.start_time, location: m.location, status: m.status, participants: m.participants })),
      open_tasks: all.reduce((n, m) => n + m.tasks_open, 0) };
  })() : undefined;
  const team_tasks = admin || p.aufgaben ? (() => {
    const all = demoTasks('GET', '/api/tasks', new URLSearchParams({ done: 'all' }), undefined) as TaskItem[];
    const act = all.filter((t) => t.status !== 'done');
    const byPerson = new Map<string, { name: string; open: number; overdue: number }>();
    for (const t of act) for (const k of t.assignees.length ? t.assignees.map((p) => p.name) : ['Ohne Zuständige']) { const e = byPerson.get(k) ?? { name: k, open: 0, overdue: 0 }; e.open++; if (t.due_date && t.due_date < iso) e.overdue++; byPerson.set(k, e); }
    const projects = (demoTasks('GET', '/api/tasks/projects', new URLSearchParams(), undefined) as { id: string; name: string; color: string; end_date: string | null; tasks_total: number; tasks_done: number }[])
      .map((x) => ({ id: x.id, name: x.name, color: x.color, end_date: x.end_date, open: x.tasks_total - x.tasks_done, done: x.tasks_done })).slice(0, 6);
    return { open: act.filter((t) => t.status === 'open').length, progress: act.filter((t) => t.status === 'progress').length, waiting: act.filter((t) => t.status === 'waiting').length,
      done_week: all.filter((t) => t.status === 'done' && t.done_at && Date.parse(t.done_at) > Date.now() - 7 * 86_400_000).length,
      overdue: act.filter((t) => t.due_date && t.due_date < iso).length, unassigned: act.filter((t) => !t.assignees.length).length,
      projects, people: [...byPerson.values()].sort((a, b) => b.open - a.open).slice(0, 8), recurring: demoRecurringSoon() };
  })() : undefined;
  const doc_reviews = admin || p.doku ? (() => {
    const tree = demoFeatures('GET', '/api/docs', new URLSearchParams(), undefined, { hosts: HOSTS, monitors: MONITORS, role: role as typeof demoRole }) as { docs: DocItem[] };
    const limit = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const sub = isNord ? 'p4' : role === 'lead' ? 'demo-lead' : role === 'uhd' ? 'demo-uhd' : 'demo';
    return tree.docs.filter((d) => d.review_due && d.review_due.slice(0, 10) <= limit && d.status !== 'veraltet')
      .map((d) => ({ id: d.id, title: d.title, owner: d.owner, mine: d.owner_sub === sub, review_due: d.review_due!.slice(0, 10), overdue: d.review_due!.slice(0, 10) < iso }))
      .sort((a, b) => Number(b.mine) - Number(a.mine) || a.review_due.localeCompare(b.review_due)).slice(0, 8);
  })() : undefined;
  return { team_today: team, meetings, team_tasks, doc_reviews };
}
let demoLastQuery = '';

/* Zertifikate aus dem Vault ausrollen (Demo) */
type DemoRollout = { id: string; target: string; vault_item_id: string | null; item_name: string; sha256: string; prev_sha256: string | null; kind: string; status: string;
  message: string; started_by: string; started_at: string; finished_at: string | null; can_rollback: boolean };
const SHA_WB = '5A:A7:65:6C:19:0B:D2:44:8E:F1:37:C6:0A:9D:52:E8:5A:A7:65:6C:19:0B:D2:44:8E:F1:37:C6:0A:9D:52:E8';
const SHA_PO = '0F:1E:2D:3C:4B:5A:69:78:87:96:A5:B4:C3:D2:E1:F0:0F:1E:2D:3C:4B:5A:69:78:87:96:A5:B4:C3:D2:E1:F0';
const demoAssign: Record<string, string> = { werkbank: 'v5', portal: 'v4' };
const ROLLOUTS: DemoRollout[] = [
  { id: 'ro5', target: 'werkbank', vault_item_id: 'v5', item_name: 'werkbank.example.local (2027)', sha256: SHA_WB, prev_sha256: 'A1:7C:3E:90:4B:D2:18:6F', kind: 'auto', status: 'ok',
    message: 'Wird ausgeliefert (geprüft per TLS-Handshake, gültig bis 16.12.2027).', started_by: 'mbeispiel', started_at: ago(12), finished_at: ago(12), can_rollback: true },
  { id: 'ro4', target: 'portal', vault_item_id: 'v4', item_name: 'portal.example.local', sha256: SHA_PO, prev_sha256: '7E:21:0C:9B', kind: 'retry', status: 'ok',
    message: 'Portal liefert es aus (geprüft per TLS-Handshake, gültig bis 17.07.2027).', started_by: 'mbeispiel', started_at: ago(60 * 24 * 3), finished_at: ago(60 * 24 * 3), can_rollback: false },
  { id: 'ro3', target: 'portal', vault_item_id: 'v4', item_name: 'portal.example.local', sha256: SHA_PO, prev_sha256: '7E:21:0C:9B', kind: 'auto', status: 'rolled_back',
    message: 'Nach 120 s liefert das Ziel noch das alte Zertifikat aus (7E:21:0C:9B:44:A0:13:5C…). Vorheriges Zertifikat wieder ausgerollt.', started_by: 'mbeispiel', started_at: ago(60 * 24 * 3 + 20), finished_at: ago(60 * 24 * 3 + 18), can_rollback: false },
];
function demoRollouts() {
  const name = (id: string) => VAULT.find((x) => x.id === id);
  const targets = [
    { name: 'werkbank', label: 'Admin-Werkbank', mode: 'push', hostname: 'werkbank.example.local', address: 'proxy:8443' },
    { name: 'portal', label: 'Service-Portal', mode: 'push', hostname: 'portal.example.local', address: 'portal.example.local:443' },
  ].map((t) => {
    const it = demoAssign[t.name] ? name(demoAssign[t.name]!) : undefined;
    return { ...t, assignment: it ? { vault_item_id: it.id, name: it.name, cert_not_after: it.cert_not_after, assigned_by: 'mbeispiel', assigned_at: ago(30) } : null,
      last: ROLLOUTS.find((h) => h.target === t.name) ?? null };
  });
  return { targets, history: ROLLOUTS };
}
function demoRolloutRequest(method: string, path: string, body: unknown): unknown {
  if (path === '/api/admin/cert-rollouts' || path === '/api/vault/deploy-targets') {
    for (const h of ROLLOUTS) if (h.status === 'running' && Date.now() - Date.parse(h.started_at) > 4000) {
      Object.assign(h, { status: 'ok', finished_at: new Date().toISOString(), message: h.target === 'portal' ? 'Portal liefert es aus (geprüft per TLS-Handshake).' : 'Wird ausgeliefert (geprüft per TLS-Handshake).' });
    }
    return demoRollouts();
  }
  if (path === '/api/admin/cert-rollouts/portal/check') return { steps: [
    { step: 'Portal-Adresse', ok: true, detail: 'https://portal.example.local' },
    { step: 'Token von Keycloak (Client werkbank-admin-api)', ok: true, detail: 'erhalten' },
    { step: 'Empfang im Portal', ok: true, detail: 'Anmeldung und IP angenommen – bereit' },
    { step: 'TLS-Prüfung danach (Handshake)', ok: true, detail: 'portal.example.local:443 liefert portal.example.local bis 17.07.2027 (0F:1E:2D:3C:4B:5A:69:78…)' }] };
  const start = (target: string, itemId: string, kind: string) => {
    const it = VAULT.find((x) => x.id === itemId);
    ROLLOUTS.unshift({ id: `ro${Date.now()}`, target, vault_item_id: itemId, item_name: it?.name ?? '?', sha256: it?.cert_sha256 ?? '', prev_sha256: null, kind, status: 'running',
      message: '', started_by: 'mbeispiel', started_at: new Date().toISOString(), finished_at: null, can_rollback: false });
  };
  let m = /^\/api\/vault\/deploy\/([a-z-]+)\/(retry|rollback)$/.exec(path);
  if (m && method === 'POST') { start(m[1]!, demoAssign[m[1]!] ?? 'v4', m[2]!); return { id: 'x' }; }
  m = /^\/api\/vault\/([^/]+)\/deploy$/.exec(path);
  if (m && method === 'PUT') {
    const want = (body as { targets: string[] }).targets;
    for (const t of Object.keys(demoAssign)) if (demoAssign[t] === m[1] && !want.includes(t)) delete demoAssign[t];
    for (const t of want) if (demoAssign[t] !== m[1]) { demoAssign[t] = m[1]!; start(t, m[1]!, 'manual'); }
    return { ok: true };
  }
  if (path === '/api/vault' && method === 'POST' && (body as { kind?: string }).kind === 'tls') {
    const b = body as { name: string };
    const id = `v${Date.now()}`;
    VAULT.unshift(v({ id, kind: 'tls', name: b.name, cert_subject: `CN=${b.name}`, cert_issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', cert_san: `DNS:${b.name}`,
      cert_not_before: inDays(0), cert_not_after: inDays(365), cert_sha256: '9C:41:7B:E2:05:D8:6A:13:F7:2C:B0:58:4E:91:A6:3D:9C:41:7B:E2:05:D8:6A:13:F7:2C:B0:58:4E:91:A6:3D', secret_fields: ['p12', 'p12Password'] }));
    const target = /portal/.test(b.name) ? 'portal' : /werkbank|tools/.test(b.name) ? 'werkbank' : null;
    if (target) { demoAssign[target] = id; start(target, id, 'auto'); }
    return { id, rollout: target ? [target] : [] };
  }
  return undefined;
}

const SITE_NAMES_0 = SITES.map((s) => ({ id: s.id, name: s.name }));
/** Nach dem Umbenennen einer Dienststelle zeigen auch die übrigen Beispieldaten den neuen Namen (im Backend kommt er immer aus der Tabelle) */
function renamed<T>(v: T, names: Map<string, string>, key = ''): T {
  if (typeof v === 'string') return (key === 'group_name' ? v : names.get(v) ?? v) as T;
  if (Array.isArray(v)) return v.map((x) => renamed(x, names, key)) as T;
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, renamed(x, names, k)])) as T;
  return v;
}
export async function demoRequest<T>(method: string, url: string, body: unknown): Promise<T> {
  if (!DEMO_SITES) {
    const [path, query = ''] = url.split('?') as [string, string?];
    const q = new URLSearchParams(query);
    q.delete('site');
    const res = await demoAnswer<T>(method, q.size ? `${path}?${q}` : path, body);
    if (path === '/api/vault' && method === 'GET') return (res as VaultItem[]).filter((v) => v.site_id === 'st1') as T;
    if (path === '/api/vault/sites') return { mine: [{ id: 'st1', name: 'Hauptstandort', active: true }], targets: [] } as T;
    return path !== '/api/me' ? res : { ...res, main: true, sitesOn: false, sites: [{ id: 'st1', name: 'Hauptstandort', active: true, write: true, main: true }] };
  }
  const res = await demoAnswer<T>(method, url, body);
  const names = new Map(SITE_NAMES_0.flatMap((o) => { const now = siteName(o.id); return now !== o.name ? [[o.name, now] as const] : []; }));
  return names.size && !url.startsWith('/api/sites') ? renamed(res, names) : res;
}

async function demoAnswer<T>(method: string, url: string, body: unknown): Promise<T> {
  const path = url.split('?')[0]!;
  const r = (v: unknown) => delay(v as T);
  demoLastQuery = url.split('?')[1] ?? '';
  const ro = demoRolloutRequest(method, path, body);
  if (ro !== undefined) return r(ro);
  if (path.startsWith('/api/offboarding') || /^\/api\/admin\/users\/off-[^/]+\/enabled$/.test(path)) { const o = demoOffboarding(method, path, new URLSearchParams(url.split('?')[1] ?? ''), body, demoRole); if (o !== undefined) return r(o); }
  const extra = demoExtras(method, path, body);
  if (extra !== undefined) return r(extra);
  if (path.startsWith('/api/meetings')) { const o = demoMeetings(method, path, new URLSearchParams(url.split('?')[1] ?? ''), body, demoRole); if (o !== undefined) return r(o); }
  if (path.startsWith('/api/team-calendar')) { const o = demoTeamCalendar(method, path, new URLSearchParams(url.split('?')[1] ?? ''), body, demoRole); if (o !== undefined) return r(o); }
  if (path.startsWith('/api/onboarding')) { const o = demoOnboarding(method, path, new URLSearchParams(url.split('?')[1] ?? ''), body, demoRole); if (o !== undefined) return r(o); }
  if (isExtern && path.startsWith('/api/team-links')) throw new Error('Keine Berechtigung');
  if (path === '/api/links' || path.startsWith('/api/links/') || path.startsWith('/api/team-links')) { const l = demoLinks(method, path, body, demoRole, new URLSearchParams(url.split('?')[1] ?? '').get('site')); if (l !== undefined) return r(l); }
  if (path.startsWith('/api/security/') || path.startsWith('/api/access-reviews')) {
    const sq = new URLSearchParams(url.split('?')[1] ?? ''); const at = sq.get('site');
    const sx = demoSecurity(method, path, sq, body, { all: HOSTS, hosts: ofSite(HOSTS, at), sites: at ? [at] : demoSites().map((x) => x.id), checks: HOST_CHECKS });
    if (sx !== undefined) return r(sx);
  }
  if (path.startsWith('/api/stock/transponders')) { const t = demoTransponders(method, path, body, new URLSearchParams(url.split('?')[1] ?? '').get('site')); if (t !== undefined) return r(t); }
  if (/^\/api\/(maintenance|patches|search|ssh|rdp|docs|recordings)\b/.test(path)) {
    const f = demoFeatures(method, path, new URLSearchParams(url.split('?')[1] ?? ''), body, { hosts: ofSite(HOSTS), monitors: ofSite(MONITORS), role: demoRole, sites: demoSites().map((x) => x.id) });
    if (f !== undefined) return r(f);
  }
  if (path.startsWith('/api/whiteboards')) { const w = await demoWhiteboard(method, path, new URLSearchParams(url.split('?')[1] ?? ''), body); if (w !== undefined) return r(w); }
  if (path.startsWith('/api/tasks/recurrences')) { const rr = demoRecurrences(method, path, body, new URLSearchParams(url.split('?')[1] ?? '').get('site')); if (rr !== undefined) return r(rr); }
  if (path.startsWith('/api/tasks')) { const t = demoTasks(method, path, new URLSearchParams(url.split('?')[1] ?? ''), body); if (t !== undefined) return r(t); }
  if (path.startsWith('/api/stock/')) return r(demoStock(method, path, new URLSearchParams(url.split('?')[1] ?? ''), body));
  if (path === `/api/public/shares/${DEMO_SHARE_ID}` && method === 'GET') {
    return r({ state: demoShareState, fileName: 'intranet.example.local.crt', expiresAt: inDays(3), message: 'Zertifikat für den Webserver. Bei Fragen: IT-Leitstelle, Tel. 1234.', remaining: demoShareState === 'ready' ? 1 : 0 });
  }
  if (path === `/api/public/shares/${DEMO_SHARE_ID}/open`) {
    if (demoShareState !== 'ready') throw Object.assign(new Error('Diese Freigabe wurde bereits abgerufen.'), { code: 'share_used' });
    if ((body as { pin: string }).pin !== DEMO_PIN) {
      demoShareFails++;
      throw new Error(`PIN falsch (Versuch ${demoShareFails} von 5). Demo-PIN: 12345678`);
    }
    demoShareState = 'used';
    return r({ ...(await demoSealed()), fileName: 'intranet.example.local.crt', remaining: 0 });
  }
  if (path.startsWith('/api/public/shares/')) throw new Error('Diese Freigabe gibt es nicht');
  let sm = /^\/api\/vault\/([^/]+)\/shares$/.exec(path);
  if (sm && method === 'GET') return r(SHARES);
  if (sm && method === 'POST') {
    const sb = body as { format: 'p12' | 'pem' | 'cert'; expiresHours: number; maxDownloads: number; recipient: string; message: string };
    const it = VAULT.find((x) => x.id === sm![1]);
    const fileName = `${(it?.name ?? 'zertifikat').replace(/[^\w.-]+/g, '_')}${sb.format === 'p12' ? '.p12' : sb.format === 'pem' ? '.pem' : '.crt'}`;
    const expiresAt = new Date(Date.now() + sb.expiresHours * 3_600_000).toISOString();
    SHARES.unshift({ id: `sh-${Date.now()}`, file_name: fileName, format: sb.format, recipient: sb.recipient, message: sb.message, expires_at: expiresAt, max_downloads: sb.maxDownloads,
      downloads: 0, failed_pins: 0, revoked_at: null, revoked_by: null, created_by: 'mbeispiel', created_at: new Date().toISOString(), last_access_at: null, state: 'ready' });
    demoShareState = 'ready';
    return r({ id: DEMO_SHARE_ID, url: demoPickupUrl(), pin: DEMO_PIN, expiresAt, fileName });
  }
  sm = /^\/api\/vault\/shares\/([^/]+)$/.exec(path);
  if (sm) { const x = SHARES.find((y) => y.id === sm![1]); if (x) { x.state = 'revoked'; x.revoked_at = new Date().toISOString(); x.revoked_by = 'mbeispiel'; } return r({ ok: true }); }
  if (path === '/api/vault/lock' && method === 'GET') {
    if (demoUnlockedUntil && new Date(demoUnlockedUntil) < new Date()) demoUnlockedUntil = null;
    return r({ required: demoLockRequired, enrolled: demoEnrolled, unlockedUntil: demoUnlockedUntil, lockedUntil: null, minutes: 10 });
  }
  if (path === '/api/vault/lock') { demoUnlockedUntil = null; return r({ ok: true }); }
  if (path === '/api/vault/totp/setup') return r({ secret: DEMO_TOTP, uri: `otpauth://totp/Admin-Werkbank%3Ambeispiel?secret=${DEMO_TOTP}&issuer=Admin-Werkbank&algorithm=SHA1&digits=6&period=30` });
  if (path === '/api/vault/unlock' || path === '/api/vault/totp/confirm') {
    demoEnrolled = true;
    demoUnlockedUntil = new Date(Date.now() + 10 * 60_000).toISOString();
    return r({ unlockedUntil: demoUnlockedUntil });
  }
  if (path === '/api/vault/totp' && method === 'GET') return r([
    { sub: 'demo', username: 'mbeispiel', confirmed_at: ago(1440 * 12), locked_until: null, created_at: ago(1440 * 12), self: true },
    { sub: 'u2', username: 'lmuster', confirmed_at: ago(1440 * 30), locked_until: null, created_at: ago(1440 * 30), self: false },
    { sub: 'u3', username: 'tbeispiel', confirmed_at: ago(1440 * 3), locked_until: null, created_at: ago(1440 * 3), self: false },
  ]);
  if (path === '/api/tools/access') return r({ role: demoRole, tools: demoTools() });
  if (path === '/api/tools/permissions' && method === 'GET') return r({ tools: DEMO_TOOL_CATALOG, roles: ['uhd', 'lead', 'extern'], grants: demoGrants });
  if (path === '/api/tools/permissions' && method === 'PUT') {
    const g = (body as { grants: { tool: string; role: 'uhd' | 'lead' | 'extern' }[] }).grants;
    demoGrants = g.map((x) => demoGrants.find((y) => y.tool === x.tool && y.role === x.role) ?? { ...x, granted_by: 'mbeispiel', granted_at: new Date().toISOString() });
    return r({ ok: true, added: [], removed: [] });
  }
  if (path === '/api/me') return r({ ...(isUhd
    ? { sub: 'demo-uhd', username: 'uhd.weber', name: 'Lena Weber', email: 'lena.weber@example.org', version: '0.1.0-demo', role: 'uhd', bastion: demoBastionFor('uhd') }
    : isLead ? { sub: 'demo-lead', username: 'al.hoffmann', name: 'Sabine Hoffmann', email: 'sabine.hoffmann@example.org', version: '0.1.0-demo', role: 'lead', bastion: demoBastionFor('lead') }
    : isExtern ? { sub: 'demo-extern', username: 'ext.nordnetz', name: 'Jan Kowalski (NordNetz GmbH)', email: 'j.kowalski@nordnetz.example', version: '0.1.0-demo', role: 'extern', bastion: demoBastionFor('extern') }
    : isNord ? { sub: 'p4', username: 'tmuster', name: 'Tom Muster', email: 'tom.muster@example.org', version: '0.1.0-demo', role: 'admin' }
    : { sub: 'demo', username: 'mbeispiel', name: 'Max Beispiel', email: 'max.beispiel@example.org', version: '0.1.0-demo', role: 'admin', bastion: { url: 'https://bastion.mgmt.example.local/', apps: DEMO_BASTION } }), pages: isNord ? { lager: 'write', server: 'write', uptime: 'write', zertifikate: 'write', aufgaben: 'write', doku: 'write', besprechungen: 'write', anwesenheit: 'write', onboarding: 'write', offboarding: 'write' } : demoPages(), tools: demoTools(), main: !isNord, hasSite: true, sites: demoSites() });
  if (path === '/api/admin/roles' && method === 'GET') return r({
    roles: ['uhd', 'lead', 'extern'],
    pages: [{ id: 'aufgaben', name: 'Aufgaben' }, { id: 'uptime', name: 'Uptime' }, { id: 'server', name: 'Server & IPs' }, { id: 'lager', name: 'Lager' }, { id: 'doku', name: 'Dokumentation' },
      { id: 'zertifikate', name: 'Zertifikats-Ablauf', readOnly: true }, { id: 'onboarding', name: 'Onboarding intern' },
      { id: 'besprechungen', name: 'Besprechungen' }, { id: 'anwesenheit', name: 'Anwesenheit & Vertretung' }, { id: 'offboarding', name: 'Offboarding' }],
    locked: [
      { id: 'tresor', name: 'Vault', reason: 'Geheimnisse; Entsperrung mit persönlichem TOTP und OpenBao nur für Admins vorgesehen.' },
      { id: 'protokoll', name: 'Protokoll', reason: 'Enthält alle Aktionen aller Personen (personenbezogen, Revision).' },
      { id: 'einstellungen', name: 'Einstellungen', reason: 'Nutzer, Rollen, Zertifikat: wer hier ändern darf, kann sich selbst mehr Rechte geben.' },
      { id: 'sicherheit', name: 'Sicherheit', reason: 'Härtung, Patch-Stand, Anmeldungen mit Quell-IP, Zugriffsprüfung (alle Keycloak-Rollen) und Sitzungsaufzeichnungen: nur Admins (Entscheidung Dezember 2026).' },
      { id: 'ssh', name: 'SSH (auch Mehrere Server)', reason: 'Anmeldung auf Servern mit eigenem Schlüssel aus dem Vault; der Vault ist nur für Admins vorgesehen.' },
      { id: 'rdp', name: 'Remote Desktop', reason: 'Anmeldung auf Servern mit eigenen Zugangsdaten aus dem Vault; der Vault ist nur für Admins vorgesehen.' },
    ],
    grants: demoPageGrants,
    infrastructure: { apps: DEMO_BASTION.map(({ name, title }) => ({ name, title })), grants: demoInfraGrants },
  });
  if (path === '/api/admin/roles/infrastruktur' && method === 'PUT') {
    const g = (body as { grants: { app: string; role: 'uhd' | 'lead' | 'extern' }[] }).grants;
    demoInfraGrants = g.map((x) => demoInfraGrants.find((y) => y.app === x.app && y.role === x.role) ?? { ...x, granted_by: 'mbeispiel', granted_at: new Date().toISOString() });
    return r({ ok: true, changes: [], added: 0, removed: 0, pending: false });
  }
  if (path === '/api/admin/roles' && method === 'PUT') {
    const g = (body as { grants: { page: DemoPage; role: 'uhd' | 'lead' | 'extern'; level: 'read' | 'write' }[] }).grants;
    demoPageGrants = g.map((x) => { const old = demoPageGrants.find((y) => y.page === x.page && y.role === x.role); return old && old.level === x.level ? old : { ...x, granted_by: 'mbeispiel', granted_at: new Date().toISOString() }; });
    return r({ ok: true, changes: [] });
  }
  const at = new URLSearchParams(demoLastQuery).get('site');
  const seen = ofSite(MONITORS, at);
  if (path === '/api/dashboard') return r({ monitors: seen, events: EVENTS.filter((e) => seen.some((x) => x.id === e.monitor_id)), expiringCerts: isNord ? [{ source: 'monitor', id: 'm31', name: 'Fachanwendung Leitstelle', not_after: inDays(12) }] : [
    { source: 'monitor', id: 'm3', name: 'Intranet', not_after: inDays(9) },
    { source: 'vault', id: 'v3', name: 'intranet.example.local', not_after: inDays(9) },
    { source: 'vault', id: 'v5', name: 'Funktionspostfach IT-Leitstelle', not_after: inDays(24) },
  ] });
  if (path === '/api/monitors') return r(seen);
  let m = /^\/api\/monitors\/([^/]+)\/check$/.exec(path);
  if (m) return r({ status: MONITORS.find((x) => x.id === m![1])?.status ?? 'up', message: MONITORS.find((x) => x.id === m![1])?.last_message ?? '', latencyMs: 12 });
  m = /^\/api\/monitors\/([^/]+)$/.exec(path);
  if (m && method === 'GET') return r(monitorDetail(m[1]!));
  if (path === "/api/hosts") return r(ofSite(HOSTS, at).sort((a, b) => ipNum(a.ip) - ipNum(b.ip)));
  if (path === '/api/subnets') return r(ofSite(SUBNETS, at).sort((a, b) => (a.vlan ?? 9999) - (b.vlan ?? 9999)).map((s) => ({ ...s, used: HOSTS.filter((h) => inNet(h.ip, s.cidr)).length, size: 2 ** (32 - Number(s.cidr.split('/')[1])) - 2 })));
  m = /^\/api\/subnets\/([^/]+)$/.exec(path);
  if (m && method === 'GET') {
    const s = SUBNETS.find((x) => x.id === m![1]) ?? SUBNETS[1]!;
    const hosts = HOSTS.filter((h) => inNet(h.ip, s.cidr)).sort((a, b) => ipNum(a.ip) - ipNum(b.ip));
    const used = new Set([...hosts.map((h) => h.ip), s.gateway]);
    const [n] = s.cidr.split('/');
    const free: string[] = [];
    for (let i = 1; free.length < 12 && i < 2 ** (32 - Number(s.cidr.split('/')[1])) - 1; i++) {
      const parts = n!.split('.').map(Number); parts[3] = parts[3]! + i; const ip = parts.join('.');
      if (!used.has(ip)) free.push(ip);
    }
    return r({ subnet: { ...s, size: 2 ** (32 - Number(s.cidr.split('/')[1])) - 2 }, hosts, free });
  }
  if (path === '/api/vault/openbao') return r({ available: true, reachable: true, initialized: !demoBaoNew, sealed: false, credentials: !demoBaoNew, allowed: true, needsCode: true, defaults: { shares: 5, threshold: 3 } });
  if (path === '/api/vault/openbao/init') {
    const b = (body ?? {}) as { shares?: number; threshold?: number };
    demoBaoNew = false;
    const keys = Array.from({ length: b.shares ?? 5 }, (_, i) => btoa(String.fromCharCode(...Array.from({ length: 33 }, (_, j) => (i * 37 + j * 11 + 5) % 256))));
    return r({ keys, shares: b.shares ?? 5, threshold: b.threshold ?? 3, credentialsSaved: true });
  }
  if (path === '/api/vault/openbao/verteilt') return r({ ok: true });
  if (path.startsWith('/api/vault/seal/right')) {
    if (path.endsWith('/start')) demoRight = { started: true, progress: 0, contributors: [] };
    if (path.endsWith('/cancel')) demoRight = { started: false, progress: 0, contributors: [] };
    let granted = false;
    if (path.endsWith('/share')) {
      demoRight.progress++; demoRight.contributors.push(demoRight.progress === 1 ? 'mbeispiel' : demoRight.progress === 2 ? 'lmuster' : 'tadmin');
      if (demoRight.progress >= 3) { demoRight = { started: false, progress: 0, contributors: [] }; demoCanSeal = true; granted = true; }
    }
    return r({ started: demoRight.started, nonce: demoRight.started ? 'demo-gen' : '', progress: demoRight.progress, required: 3, complete: granted, ours: true, granted,
      canSeal: demoCanSeal, distinct: true, contributors: demoRight.contributors, youContributed: false });
  }
  if (path === '/api/vault/seal' || path === '/api/vault/seal/share' || path === '/api/vault/seal/reset' || path === '/api/vault/seal/now') {
    if (path.endsWith('/share')) {
      demoSeal.progress++; demoSeal.contributors.push('mbeispiel');
      if (demoSeal.progress >= 3) { demoSeal = { sealed: false, progress: 0, contributors: [] }; demoLastSeal = null; }
    }
    if (path.endsWith('/now')) {
      const b = (body ?? {}) as { reason?: string };
      demoSeal = { sealed: true, progress: 0, contributors: [] };
      demoLastSeal = { by: 'Marek Beispiel', at: new Date().toISOString(), reason: b.reason ?? '' };
      demoUnlockedUntil = null;
    }
    if (path.endsWith('/reset')) demoSeal = { ...demoSeal, progress: 0, contributors: [] };
    return r({ initialized: true, sealed: demoSeal.sealed, threshold: 3, shares: 5, progress: demoSeal.progress, nonce: demoSeal.progress ? 'demo-nonce' : '',
      contributors: demoSeal.contributors, youContributed: false, distinct: true, webUnseal: true,
      webSeal: true, canSeal: demoSeal.sealed ? null : demoCanSeal, active: demoSeal.sealed ? null : { ssh: 2, rdp: 1 },
      lastSeal: demoSeal.sealed ? demoLastSeal : null });
  }
  if (path === '/api/vault/status' && demoSeal.sealed) return r({ backend: 'openbao', ready: false, sealed: true, message: 'Der Vault ist versiegelt. Zum Entsperren geben mehrere Admins ihre Schlüsselteile ein, hier auf der Vault-Seite oder mit scripts/openbao-unseal.sh.' });
  if (path === '/api/vault/status' && demoBaoNew) return r({ backend: 'local', ready: true, setup: 'uninitialized', message: 'Verschlüsselung mit lokaler Schlüsseldatei (AES-256-GCM). OpenBao ist noch nicht eingerichtet: Admins richten es hier auf der Vault-Seite ein.' });
  if (path === '/api/vault/status') return r({ backend: 'openbao', ready: true, sealed: false, message: 'Verschlüsselung über OpenBao (Transit), Schlüssel verlässt OpenBao nicht.' });
  if (path === '/api/vault' && method === 'POST') {
    const b = body as Partial<VaultItem> & Pick<VaultItem, 'kind' | 'name'>;
    const id = `v${Date.now()}`;
    VAULT.unshift(v({ id, kind: b.kind, name: b.name, username: b.username ?? '', url: b.url ?? '', description: b.description ?? '', tags: b.tags ?? [],
      secret_fields: b.kind === 'note' ? ['text'] : ['password'], site_id: b.site_id ?? 'st1', site_name: SITES.find((x) => x.id === b.site_id)?.name ?? 'Hauptstandort' }));
    return r({ id, rollout: [] });
  }
  if (path === '/api/vault') return r(isNord ? VAULT.filter((x) => x.site_id === 'st3') : VAULT);
  if (path === '/api/vault/sites') return r({ mine: SITES.filter((x) => x.mine), targets: SITES.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name, has_admins: x.admins.length > 0 })) });
  if (path === '/api/vault/transfers') return r(TRANSFERS);
  m = /^\/api\/vault\/([^/]+)\/transfers$/.exec(path);
  if (m) {
    const it = VAULT.find((x) => x.id === m![1])!;
    const b = body as { to_site: string; purpose: string; days: number; delete_source: boolean };
    TRANSFERS.unshift(tr({ id: `tr${Date.now()}`, item_name: it.name, item_kind: it.kind, purpose: b.purpose, created_by: 'Max Beispiel', created_at: new Date().toISOString(), delete_source: b.delete_source,
      expires_at: new Date(Date.now() + b.days * 86_400_000).toISOString(), from_name: it.site_name, to_name: SITES.find((x) => x.id === b.to_site)?.name ?? '' }));
    return r({ id: TRANSFERS[0]!.id });
  }
  m = /^\/api\/vault\/transfers\/([^/]+)\/(accept|decline|revoke)$/.exec(path);
  if (m) {
    const t = TRANSFERS.find((x) => x.id === m![1])!;
    const id = `v${Date.now()}`;
    Object.assign(t, { status: m[2] === 'accept' ? 'accepted' : m[2] === 'decline' ? 'declined' : 'revoked', decided_by: 'Max Beispiel', decided_at: new Date().toISOString(), decide_note: (body as { note?: string } | undefined)?.note ?? '' });
    if (m[2] === 'accept') VAULT.unshift(v({ id, kind: t.item_kind, name: t.item_name, site_name: t.to_name, secret_fields: t.item_kind === 'password' ? ['password'] : ['p12', 'p12Password'],
      ...(t.item_kind === 'tls' ? { cert_subject: `CN=${t.item_name}`, cert_issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', cert_san: `DNS:${t.item_name}`, cert_not_before: inDays(-2), cert_not_after: inDays(363) } : {}) }));
    return r({ ok: true, id });
  }
  if (path === '/api/sites' && method === 'GET') return r({ sites: SITES.filter((x) => !isNord || x.mine).map((x) => ({ ...x, items: VAULT.filter((y) => y.site_id === x.id).length, hosts: HOSTS.filter((y) => y.site_id === x.id).length,
    down: MONITORS.filter((y) => y.site_id === x.id && (y.status === 'down' || y.status === 'warn')).length, articles: ARTICLES.filter((y) => y.site_id === x.id).length,
    low: stockArticles().filter((y) => y.site_id === x.id && y.in_stock < y.min_quantity).length, lent: DEVICES.filter((y) => y.site_id === x.id && y.status === 'issued').length,
    expiring: VAULT.filter((y) => y.site_id === x.id && y.cert_not_after && +new Date(y.cert_not_after) < Date.now() + 30 * 86_400_000).length,
    waiting: TRANSFERS.filter((y) => y.to_name === x.name && y.status === 'pending').length,
    see_all: isNord || x.is_main ? [] : [...x.admins, ...x.members].filter((p) => [...SITES[0]!.admins, ...SITES[0]!.members].some((h) => h.sub === p.sub)).map((p) => p.name) })), people: SITE_PEOPLE, staff: isNord ? [] : SITE_STAFF, synced: true, ticketsystem: true, main: !isNord, userAdmin: !isNord, me: isNord ? 'p4' : 'demo', views: isNord ? [] : siteViews(), portalViews: isNord ? null : 'https://servicedesk.example.local/admin/rollen' });
  m = /^\/api\/sites\/people\/([^/]+)$/.exec(path);
  if (m) {
    const b = body as { sites: string[]; view?: { all: boolean; sites: string[] } }; const k = decodeURIComponent(m[1]!);
    const acc = [...USERS, ...OTHER_USERS].find((x) => x.id === k)!; const adm = acc.access === 'admin';
    const p = { sub: k, name: acc.name, username: acc.username }; const list = adm ? SITE_PEOPLE : SITE_STAFF;
    if (!list.some((x) => x.sub === k)) list.push(p);
    for (const x of SITES) {
      const kind = adm ? 'admins' : 'members'; const had = x[kind].some((a) => a.sub === k);
      if (had && !b.sites.includes(x.id)) x[kind] = x[kind].filter((a) => a.sub !== k);
      if (!had && b.sites.includes(x.id)) x[kind].push({ ...p, added_by: 'mbeispiel', added_at: new Date().toISOString() });
      x.mine = x.admins.some((a) => a.sub === 'demo');
    }
    if (b.view) VIEWS[k] = { portal: VIEWS[k]?.portal ?? null, own: b.view.all ? null : b.view.sites };
    return r({ ok: true });
  }
  if (path === '/api/sites') {
    const b = body as { name: string; active: boolean; ticket: boolean };
    const id = `st${Date.now()}`;
    SITES.push({ id, name: b.name, active: b.active, mine: false, items: 0, hosts: 0, down: 0, articles: 0, low: 0, lent: 0, expiring: 0, waiting: 0, see_all: [], is_main: false, portal: b.ticket, portal_link: demoPortalLink(b.ticket, id), admins: [], members: [] });
    return r({ id });
  }
  m = /^\/api\/sites\/([^/]+)$/.exec(path);
  if (m) {
    const b = body as { name: string; active: boolean; ticket: boolean };
    const s = SITES.find((x) => x.id === m![1])!;
    if (s.is_main && !b.ticket) throw new Error('Service-Portal: Diese Dienststelle sieht im Portal alle anderen ein. Löschen lässt sie sich nur dort.');
    Object.assign(s, { name: b.name, active: b.active, portal: b.ticket, portal_link: demoPortalLink(b.ticket, s.id) });
    return r({ ok: true });
  }
  m = /^\/api\/sites\/([^/]+)\/(?:admins|members)(?:\/([^/]+))?$/.exec(path);
  if (m) {
    const s = SITES.find((x) => x.id === m![1])!;
    const who = m[2] ?? (body as { sub: string }).sub;
    const kind = path.includes('/members') ? 'members' : 'admins';
    if (method === 'DELETE') s[kind] = s[kind].filter((a) => a.sub !== who);
    else s[kind].push({ ...[...SITE_PEOPLE, ...SITE_STAFF].find((p) => p.sub === who)!, added_by: 'mbeispiel', added_at: new Date().toISOString() });
    s.mine = s.admins.some((a) => a.sub === 'demo');
    return r({ ok: true });
  }
  m = /^\/api\/vault\/([^/]+)$/.exec(path);
  if (m && method === 'PUT') {
    const it = VAULT.find((x) => x.id === m![1]);
    const b = body as Partial<VaultItem>;
    if (it) Object.assign(it, { name: b.name, username: b.username ?? '', url: b.url ?? '', description: b.description ?? '', tags: b.tags ?? [], host_id: b.host_id ?? null,
      host_name: HOSTS.find((h) => h.id === b.host_id)?.hostname ?? null, updated_at: new Date().toISOString(), updated_by: 'mbeispiel' });
    return r({ ok: true });
  }
  m = /^\/api\/vault\/([^/]+)\/rdp-lock$/.exec(path);
  if (m) { const it = VAULT.find((x) => x.id === m![1]); if (it) { it.rdp_only = true; it.mine = true; it.owner_name = 'Max Beispiel'; } return r({ ok: true }); }
  m = /^\/api\/vault\/([^/]+)\/reveal$/.exec(path);
  if (m) {
    const it = VAULT.find((x) => x.id === m![1]);
    if (it?.rdp_only) throw new Error('Dieses Kennwort ist für Remotedesktop gesperrt und wird nicht angezeigt.');
    if (it?.kind === 'ssh') return r({ secret: { publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHk3Zb0Jx5mWq1Ue1cPq9n0sXn3bq3Qb0r3V8m2kL7eQ', fingerprint: 'SHA256:q7T2l0dYcN4m3Zk9pX8sVb1RfH6wJ5uE2aLgQyCiOo0' } });
    const secret: Record<string, string> = {};
    for (const f of it?.secret_fields ?? []) secret[f] = f === 'privateKey' ? '-----BEGIN OPENSSH PRIVATE KEY-----\n(Beispiel)\n-----END OPENSSH PRIVATE KEY-----' : f === 'p12' ? '' : f === 'text' ? '1. Datenbank starten\n2. Keycloak starten\n3. Portal starten' : 'Beispiel-Kennwort-7#qT!x2';
    delete secret['p12'];
    return r({ secret });
  }
  if (path === '/api/tools/csv') {
    const at = new URLSearchParams(url.split('?')[1] ?? '').get('site') || demoSites()[0]!.id;
    const own = !!demoSites().find((x) => x.id === at)?.write;
    if (at !== 'st1') return r({ addresses: at === 'st3' ? [{ id: 'csv-n1', name: 'Leitstelle Nord', email: 'leitstelle.nord@example.org' }] : [], settings: { fields: [], delimiter: ';', lineEnding: 'crlf' }, configured: false, canEdit: own && demoRole === 'admin', canUse: own });
    return r({ addresses: ADDRESSES, settings: demoRole === 'admin' ? csvSettings : { ...csvSettings, fields: csvSettings.fields.map(() => '••••') }, configured: true, canEdit: demoRole === 'admin', canUse: own });
  }
  if (path === '/api/tools/csv/settings') { csvSettings = body as typeof csvSettings; return r({ ok: true }); }
  if (path === '/api/tools/x509') return r({ certs: [{ subject: 'CN=intranet.example.local', issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', subjectAltName: 'DNS:intranet.example.local',
    serialNumber: '4F2A99C01B', validFrom: inDays(-356), validTo: inDays(9), daysRemaining: 9, fingerprint256: 'A1:B2:C3:D4:…', key: 'RSA 3072 bit', selfSigned: false, keyUsage: ['1.3.6.1.5.5.7.3.1'], ca: false }] });
  if (path === '/api/audit' && isNord) return r({ items: [], total: 0, limited: true });
  if (path === '/api/audit') return r({ items: AUDIT.map((a) => ({ ...a, chain_v: 2, row_hash: demoHash(a.id), prev_hash: a.id > 1 ? demoHash(a.id - 1) : 'GENESIS' })), total: AUDIT.length });
  if (path === '/api/audit/verify') {
    const head = 1842;
    return r({ ok: true, entries: 1842, v1: 0, v2: 1842, start: 'GENESIS', head: { id: String(head), hash: demoHash(head) }, problems: [],
      checkedAt: new Date().toISOString(), durationMs: 38, checkpoint: { id: String(head), hash: demoHash(head) },
      checkpoints: { total: 41, signed: 41, verified: 41, failed: 0, last: { at: ago(60 * 9), id: String(head - 3) }, keyLoaded: true } });
  }
  if (method !== 'GET') return r({ ok: true, id: 'neu' });
  throw new Error(`Demo: ${path} nicht verfügbar`);
}

/** Pseudo-Hash für die Demo (64 Hex-Zeichen, stabil je ID) */
function demoHash(n: number): string {
  let x = (n * 2654435761) >>> 0;
  let out = '';
  while (out.length < 64) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0; out += x.toString(16).padStart(8, '0'); }
  return out.slice(0, 64);
}

export async function demoDownload(url: string, body: unknown): Promise<Blob> {
  if (url.startsWith('/api/tools/csv/export')) {
    const ids = new Set((body as { ids: string[] }).ids);
    const lines = ADDRESSES.filter((a) => ids.has(a.id)).map((a) => [a.email, ...csvSettings.fields].join(';'));
    return new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/csv' });
  }
  return new Blob(['Demo'], { type: 'text/plain' });
}
