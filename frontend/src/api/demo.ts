/**
 * Demo-Modus (VITE_DEMO=1): beantwortet API-Aufrufe im Browser mit erfundenen Beispieldaten,
 * damit sich das Design ohne Backend und Keycloak prüfen lässt. Wird im normalen Build nicht geladen.
 */
import type { AuditEntry, HostItem, MonitorListItem, Subnet, VaultItem } from './types';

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
  { id: 'm7', name: 'Datenbank PostgreSQL', group_name: 'Infrastruktur', kind: 'tcp', target: 'srv-db01.example.local', port: 5432, interval_s: 60, enabled: true, status: 'up', last_message: 'Port 5432 erreichbar', last_latency_ms: 1, cert_expires_at: null, host_id: 'h6', host_name: 'srv-db01', base: 1 },
  { id: 'm8', name: 'Core-Switch', group_name: 'Netzwerk', kind: 'ping', target: '10.20.0.1', port: null, interval_s: 30, enabled: true, status: 'up', last_message: 'Antwort in 1 ms', last_latency_ms: 1, cert_expires_at: null, host_id: 'h7', host_name: 'sw-core01', base: 1 },
  { id: 'm9', name: 'Firewall extern', group_name: 'Netzwerk', kind: 'ping', target: '10.20.0.254', port: null, interval_s: 30, enabled: true, status: 'up', last_message: 'Antwort in 3 ms', last_latency_ms: 3, cert_expires_at: null, host_id: 'h8', host_name: 'fw01', base: 3, flaky: 0.05 },
  { id: 'm10', name: 'Mailserver SMTP', group_name: 'Netzwerk', kind: 'tcp', target: 'mail.example.local', port: 25, interval_s: 60, enabled: true, status: 'up', last_message: 'Port 25 erreichbar', last_latency_ms: 12, cert_expires_at: null, host_id: null, host_name: null, base: 12 },
  { id: 'm11', name: 'Drucker 2. OG', group_name: 'Netzwerk', kind: 'ping', target: '10.20.40.21', port: null, interval_s: 300, enabled: false, status: 'paused', last_message: 'Pausiert', last_latency_ms: null, cert_expires_at: null, host_id: null, host_name: null, base: 5 },
];

function recent(m: M): [string, number | null][] {
  return Array.from({ length: 40 }, (_, i) => {
    if (m.status === 'paused') return ['up', m.base] as [string, number];
    if (m.status === 'down' && i >= 36) return ['down', null];
    if (m.flaky && rnd() < m.flaky * 0.08) return ['down', null];
    const v = Math.max(1, Math.round(m.base * (0.7 + rnd() * 0.7)));
    return [m.status === 'warn' ? 'warn' : 'up', v];
  });
}
const MONITORS: MonitorListItem[] = MON.map((m) => ({
  ...m, recent: recent(m), status_since: ago(m.status === 'down' ? 4 : m.status === 'warn' ? 60 * 26 : 60 * 24 * 9),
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
];

const HOSTS: HostItem[] = [
  { id: 'h7', hostname: 'sw-core01', ip: '10.20.0.2', mac: '00:1a:2b:3c:4d:01', kind: 'network', environment: 'prod', os: 'Switch-OS 17.9', purpose: 'Core-Switch Serverraum', location: 'RZ 1, Rack A1', responsible: 'Team Netz', tags: ['netzwerk'], notes: '' },
  { id: 'h8', hostname: 'fw01', ip: '10.20.0.254', mac: null, kind: 'appliance', environment: 'prod', os: 'Firewall-Appliance', purpose: 'Perimeter-Firewall', location: 'RZ 1, Rack A1', responsible: 'Team Netz', tags: ['firewall'], notes: '' },
  { id: 'h1', hostname: 'srv-portal01', ip: '10.20.30.11', mac: '52:54:00:aa:10:11', kind: 'vm', environment: 'prod', os: 'Fedora Server 43', purpose: 'Service-Portal, Keycloak, nginx (Docker rootless)', location: 'RZ 1, Cluster 1', responsible: 'M. Beispiel', tags: ['docker', 'bsi-gehärtet'], notes: '' },
  { id: 'h9', hostname: 'srv-werkbank01', ip: '10.20.30.12', mac: '52:54:00:aa:10:12', kind: 'vm', environment: 'prod', os: 'Fedora Server 43', purpose: 'Admin-Werkbank', location: 'RZ 1, Cluster 1', responsible: 'M. Beispiel', tags: ['docker', 'bsi-gehärtet'], notes: '' },
  { id: 'h2', hostname: 'srv-file01', ip: '10.20.30.20', mac: '52:54:00:aa:10:20', kind: 'server', environment: 'prod', os: 'Windows Server 2025', purpose: 'Dateiablage Abteilungen', location: 'RZ 1, Rack B4', responsible: 'A. Muster', tags: ['smb'], notes: '' },
  { id: 'h3', hostname: 'dc01', ip: '10.20.30.5', mac: '52:54:00:aa:10:05', kind: 'vm', environment: 'prod', os: 'Windows Server 2025', purpose: 'Domänencontroller, DNS', location: 'RZ 1, Cluster 1', responsible: 'A. Muster', tags: ['ad', 'dns'], notes: '' },
  { id: 'h10', hostname: 'dc02', ip: '10.20.30.6', mac: '52:54:00:aa:10:06', kind: 'vm', environment: 'prod', os: 'Windows Server 2025', purpose: 'Domänencontroller, DNS', location: 'RZ 2, Cluster 2', responsible: 'A. Muster', tags: ['ad', 'dns'], notes: '' },
  { id: 'h6', hostname: 'srv-db01', ip: '10.20.30.30', mac: '52:54:00:aa:10:30', kind: 'vm', environment: 'prod', os: 'Rocky Linux 10', purpose: 'PostgreSQL für Fachanwendungen', location: 'RZ 1, Cluster 1', responsible: 'M. Beispiel', tags: ['datenbank'], notes: '' },
  { id: 'h5', hostname: 'srv-backup01', ip: '10.20.30.40', mac: '3c:ec:ef:00:00:40', kind: 'server', environment: 'prod', os: 'Fedora Server 43', purpose: 'Backup (Borg), Offsite-Sync', location: 'RZ 2, Rack C2', responsible: 'M. Beispiel', tags: ['backup'], notes: '' },
  { id: 'h4', hostname: 'srv-web02', ip: '10.20.30.51', mac: '52:54:00:aa:10:51', kind: 'vm', environment: 'prod', os: 'Debian 13', purpose: 'Intranet', location: 'RZ 1, Cluster 1', responsible: 'B. Test', tags: ['web'], notes: '' },
  { id: 'h11', hostname: 'srv-test01', ip: '10.20.30.200', mac: null, kind: 'vm', environment: 'test', os: 'Fedora Server 43', purpose: 'Testumgebung Updates', location: 'RZ 1, Cluster 1', responsible: 'M. Beispiel', tags: [], notes: '' },
  { id: 'h12', hostname: 'prn-2og-01', ip: '10.20.40.21', mac: '00:80:77:12:34:56', kind: 'printer', environment: 'prod', os: '', purpose: 'Multifunktionsdrucker 2. OG', location: 'Gebäude A, 2. OG', responsible: 'UHD', tags: [], notes: '' },
];
const ipNum = (ip: string) => ip.split('.').reduce((a, b) => a * 256 + Number(b), 0);
const inNet = (ip: string, cidr: string) => {
  const [n, p] = cidr.split('/'); const size = 2 ** (32 - Number(p));
  return ipNum(ip) >= ipNum(n!) && ipNum(ip) < ipNum(n!) + size;
};
for (const h of HOSTS) {
  const s = SUBNETS.find((x) => inNet(h.ip, x.cidr));
  h.subnet_name = s?.name ?? null; h.vlan = s?.vlan ?? null;
  h.monitor_status = MONITORS.find((m) => m.host_id === h.id)?.status ?? null;
  h.updated_by = 'mbeispiel'; h.updated_at = ago(60 * 24 * 4);
}

const v = (x: Partial<VaultItem> & Pick<VaultItem, 'id' | 'kind' | 'name'>): VaultItem => ({
  username: '', url: '', host_id: null, host_name: null, tags: [], description: '', secret_fields: [], cert_subject: null, cert_issuer: null,
  cert_serial: null, cert_sha256: null, cert_not_before: null, cert_not_after: null, cert_san: null, updated_by: 'mbeispiel', updated_at: ago(60 * 30), ...x,
});
const VAULT: VaultItem[] = [
  v({ id: 'v1', kind: 'password', name: 'iDRAC srv-backup01', username: 'root', url: 'https://10.20.0.40', host_name: 'srv-backup01', tags: ['notfall', 'bmc'], secret_fields: ['password'] }),
  v({ id: 'v2', kind: 'password', name: 'Keycloak Master-Admin', username: 'kcadmin', url: 'https://portal.example.local/auth/admin/', host_name: 'srv-portal01', tags: ['notfall'], secret_fields: ['password'], description: 'Nur lokal auf dem Server erreichbar' }),
  v({ id: 'v3', kind: 'tls', name: 'intranet.example.local', host_name: 'srv-web02', cert_subject: 'CN=intranet.example.local', cert_issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', cert_san: 'DNS:intranet.example.local', cert_not_before: inDays(-356), cert_not_after: inDays(9), cert_sha256: 'A1:B2:C3:D4:E5:F6:07:18:29:3A:4B:5C:6D:7E:8F:90:A1:B2:C3:D4:E5:F6:07:18:29:3A:4B:5C:6D:7E:8F:90', secret_fields: ['p12', 'p12Password'], tags: ['web'] }),
  v({ id: 'v4', kind: 'tls', name: 'portal.example.local', host_name: 'srv-portal01', cert_subject: 'CN=portal.example.local', cert_issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', cert_san: 'DNS:portal.example.local', cert_not_before: inDays(-153), cert_not_after: inDays(212), cert_sha256: '0F:1E:2D:3C:4B:5A:69:78:87:96:A5:B4:C3:D2:E1:F0:0F:1E:2D:3C:4B:5A:69:78:87:96:A5:B4:C3:D2:E1:F0', secret_fields: ['p12', 'p12Password'] }),
  v({ id: 'v5', kind: 'smime', name: 'Funktionspostfach IT-Leitstelle', cert_subject: 'CN=IT-Leitstelle, E=it-leitstelle@example.org', cert_issuer: 'CN=Beispiel Mail CA, O=Beispiel', cert_not_before: inDays(-700), cert_not_after: inDays(24), cert_sha256: '55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44', secret_fields: ['p12', 'p12Password'], tags: ['e-mail'] }),
  v({ id: 'v6', kind: 'smime', name: 'Funktionspostfach Servicedesk', cert_subject: 'CN=Servicedesk, E=servicedesk@example.org', cert_issuer: 'CN=Beispiel Mail CA, O=Beispiel', cert_not_before: inDays(-120), cert_not_after: inDays(610), cert_sha256: '12:34:56:78:9A:BC:DE:F0:12:34:56:78:9A:BC:DE:F0:12:34:56:78:9A:BC:DE:F0:12:34:56:78:9A:BC:DE:F0', secret_fields: ['p12', 'p12Password'], tags: ['e-mail'] }),
  v({ id: 'v7', kind: 'ssh', name: 'Deploy-Schlüssel Backup', username: 'borg', host_name: 'srv-backup01', secret_fields: ['privateKey'] }),
  v({ id: 'v8', kind: 'note', name: 'Notfallhandbuch: Wiederanlauf Portal', secret_fields: ['text'], tags: ['notfall'], description: 'Reihenfolge und Zugangsdaten für den Wiederanlauf' }),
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
    monitor: { ...m, timeout_ms: 5000, fail_threshold: 2, expect_status: '200-399', keyword: '', verify_tls: true, cert_warn_days: 21, notes: m.id === 'm6' ? 'Bei Ausfall: iDRAC prüfen (Zugang im Tresor), danach Borg-Job nachholen.' : '', created_by: 'mbeispiel', created_at: ago(60 * 24 * 40) },
    stats: { uptime_24h: m.uptime_24h, uptime_7d: m.status === 'down' ? '99.82' : '99.97', uptime_30d: m.status === 'down' ? '99.91' : '99.98', avg_latency_24h: String(base), max_latency_24h: base * 3 },
    daily, series,
    events: EVENTS.filter((e) => e.monitor_id === m.id),
    checks: m.recent.slice().reverse().map(([s, ms], i) => ({ ts: ago(i * (m.interval_s / 60)), status: s, latency_ms: ms, message: s === 'down' ? m.last_message : ms !== null ? (m.kind === 'http' ? 'HTTP 200' : m.kind === 'ping' ? `Antwort in ${ms} ms` : 'Port erreichbar') : '' })),
  };
}

let csvSettings = { fields: ['11', '30', 'BEISPIEL00'], delimiter: ';', lineEnding: 'crlf' as 'crlf' | 'lf' };

const delay = <T>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 120));

// Tresor-Sperre (extra TOTP) ist in der Demo aus. Nur für Screenshots/Vorführung einschaltbar:
// ?gesperrt (Code-Abfrage, jeder 6-stellige Code entsperrt) oder ?einrichten (Ersteinrichtung mit QR-Code)
const demoSearch = typeof location !== 'undefined' ? location.search + location.hash : '';
const demoLockRequired = demoSearch.includes('gesperrt') || demoSearch.includes('einrichten');
let demoEnrolled = !demoSearch.includes('einrichten');
let demoUnlockedUntil: string | null = null;
const DEMO_TOTP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

export async function demoRequest<T>(method: string, url: string, body: unknown): Promise<T> {
  const path = url.split('?')[0]!;
  const r = (v: unknown) => delay(v as T);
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
  if (path === '/api/me') return r({ sub: 'demo', username: 'mbeispiel', name: 'Max Beispiel', email: 'max.beispiel@example.org', version: '0.1.0-demo' });
  if (path === '/api/dashboard') return r({ monitors: MONITORS, events: EVENTS, expiringCerts: [
    { source: 'monitor', id: 'm3', name: 'Intranet', not_after: inDays(9) },
    { source: 'vault', id: 'v3', name: 'intranet.example.local', not_after: inDays(9) },
    { source: 'vault', id: 'v5', name: 'Funktionspostfach IT-Leitstelle', not_after: inDays(24) },
  ] });
  if (path === '/api/monitors') return r(MONITORS);
  let m = /^\/api\/monitors\/([^/]+)\/check$/.exec(path);
  if (m) return r({ status: MONITORS.find((x) => x.id === m![1])?.status ?? 'up', message: MONITORS.find((x) => x.id === m![1])?.last_message ?? '', latencyMs: 12 });
  m = /^\/api\/monitors\/([^/]+)$/.exec(path);
  if (m && method === 'GET') return r(monitorDetail(m[1]!));
  if (path === "/api/hosts") return r([...HOSTS].sort((a, b) => ipNum(a.ip) - ipNum(b.ip)));
  if (path === '/api/subnets') {
    const net = (h: HostItem) => SUBNETS.filter((s) => inNet(h.ip, s.cidr)).sort((a, b) => Number(b.cidr.split('/')[1]) - Number(a.cidr.split('/')[1]))[0]?.id ?? null;
    const brief = (h: HostItem) => ({ id: h.id, hostname: h.hostname, ip: h.ip, kind: h.kind, environment: h.environment, monitor_status: h.monitor_status ?? null });
    const sorted = [...HOSTS].sort((a, b) => ipNum(a.ip) - ipNum(b.ip));
    return r({
      subnets: [...SUBNETS].sort((a, b) => (a.vlan ?? 9999) - (b.vlan ?? 9999)).map((s) => ({ ...s, used: HOSTS.filter((h) => inNet(h.ip, s.cidr)).length,
        size: 2 ** (32 - Number(s.cidr.split('/')[1])) - 2, hosts: sorted.filter((h) => net(h) === s.id).map(brief) })),
      unassigned: sorted.filter((h) => net(h) === null).map(brief),
    });
  }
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
  if (path === '/api/vault/status') return r({ backend: 'openbao', ready: true, sealed: false, message: 'Verschlüsselung über OpenBao (Transit), Schlüssel verlässt OpenBao nicht.' });
  if (path === '/api/vault') return r(VAULT);
  m = /^\/api\/vault\/([^/]+)\/reveal$/.exec(path);
  if (m) {
    const it = VAULT.find((x) => x.id === m![1]);
    const secret: Record<string, string> = {};
    for (const f of it?.secret_fields ?? []) secret[f] = f === 'privateKey' ? '-----BEGIN OPENSSH PRIVATE KEY-----\n(Beispiel)\n-----END OPENSSH PRIVATE KEY-----' : f === 'p12' ? '' : f === 'text' ? '1. Datenbank starten\n2. Keycloak starten\n3. Portal starten' : 'Beispiel-Kennwort-7#qT!x2';
    delete secret['p12'];
    return r({ secret });
  }
  if (path === '/api/tools/csv') return r({ addresses: ADDRESSES, settings: csvSettings, configured: true });
  if (path === '/api/tools/csv/settings') { csvSettings = body as typeof csvSettings; return r({ ok: true }); }
  if (path === '/api/tools/x509') return r({ certs: [{ subject: 'CN=intranet.example.local', issuer: 'CN=Beispiel Issuing CA 02, O=Beispiel', subjectAltName: 'DNS:intranet.example.local',
    serialNumber: '4F2A99C01B', validFrom: inDays(-356), validTo: inDays(9), daysRemaining: 9, fingerprint256: 'A1:B2:C3:D4:…', key: 'RSA 3072 bit', selfSigned: false, keyUsage: ['1.3.6.1.5.5.7.3.1'], ca: false }] });
  if (path === '/api/audit') return r({ items: AUDIT, total: AUDIT.length });
  if (method !== 'GET') return r({ ok: true, id: 'neu' });
  throw new Error(`Demo: ${path} nicht verfügbar`);
}

export async function demoDownload(url: string, body: unknown): Promise<Blob> {
  if (url.startsWith('/api/tools/csv/export')) {
    const ids = new Set((body as { ids: string[] }).ids);
    const lines = ADDRESSES.filter((a) => ids.has(a.id)).map((a) => [a.email, ...csvSettings.fields].join(';'));
    return new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/csv' });
  }
  return new Blob(['Demo'], { type: 'text/plain' });
}
