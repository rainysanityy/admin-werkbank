/** Demo-Daten: Log-Server (Zustand, angebundene Server, Siegelkette, Suche). Zeilen wie in files/rsyslog-logserver.conf des Repos logserver. */
import type { LogClient, LogHits, LogLevel, LogLine, LogSeal, LogServerOpen, LogServerState } from './types';

const now = Date.now(), MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
const iso = (t: number) => new Date(t).toISOString();
const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** fester Zufall: jede Öffnung zeigt dieselbe Verteilung */
let seed = 20270101;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
const num = (a: number, b: number) => Math.floor(a + rnd() * (b - a));
const hex = (n: number) => Array.from({ length: n }, () => '0123456789abcdef'[num(0, 16)]).join('');

const C = (name: string, ip: string, perDay: number, mb: number, certDays: number, silentH = 0) => ({ name, ip, perDay, mb, certDays, silentH });
const CLIENTS = [
  C('srv-werkbank01', '10.20.30.12', 46, 214, 688), C('srv-portal01', '10.20.30.11', 52, 306, 688),
  C('srv-keycloak01', '10.20.30.61', 24, 97, 702), C('srv-keycloak02', '10.20.30.62', 20, 88, 702),
   C('srv-bastion01', '10.20.30.64', 14, 32, 695),
  C('srv-db01', '10.20.30.30', 26, 120, 540), C('srv-backup01', '10.20.30.40', 12, 41, 24),
  C('srv-web02', '10.20.30.51', 30, 77, 431), C('srv-test01', '10.20.30.200', 10, 9, 610, 31),
];
const SELF = C('srv-log01', '10.20.30.60', 16, 18, 790);
const ALL = [...CLIENTS, SELF];

interface Raw { t: number; host: string; facility: string; level: LogLevel; program: string; message: string }
const ADMINS = ['mbeispiel', 'tadmin'] as const;
const ADMIN_IP: Record<string, string> = { mbeispiel: '10.20.10.15', tadmin: '10.20.10.22' };
type Gen = () => Omit<Raw, 't' | 'host'>;
const L = (facility: string, level: LogLevel, program: string, message: string) => ({ facility, level, program, message });
const pid = () => num(900, 480_000);

const COMMON: Gen[] = [
  () => L('daemon', 'info', 'systemd[1]', `Started ${pick(['dnf-automatic.service - dnf automatic', 'logrotate.service - Rotate log files', 'systemd-tmpfiles-clean.service - Cleanup of Temporary Directories'])}.`),
  () => L('daemon', 'info', `chronyd[${num(700, 900)}]`, `Selected source 10.20.0.5 (ntp1.example.local)`),
  () => { const u = pick(ADMINS); return L('authpriv', 'info', `sshd-session[${pid()}]`, `Accepted publickey for ${u} from ${ADMIN_IP[u]} port ${num(40_000, 61_000)} ssh2: ECDSA SHA256:${hex(12)}`); },
  () => { const u = pick(ADMINS); return L('authpriv', 'notice', `sudo[${pid()}]`, `${u} : TTY=pts/0 ; PWD=/home/${u} ; USER=root ; COMMAND=/usr/bin/systemctl status ${pick(['rsyslog', 'auditd', 'firewalld', 'chronyd'])}`); },
  () => L('kern', 'info', 'kernel', `SSH-ADMIN IN=ens192 OUT= SRC=${pick(Object.values(ADMIN_IP))} PROTO=TCP DPT=22 SYN`),
  () => L('local6', 'info', `audisp-syslog[${num(700, 900)}]`, `type=SERVICE_START msg=audit(${Math.floor(now / 1000)}.${num(100, 999)}:${num(2000, 90_000)}): pid=1 uid=0 comm="systemd" exe="/usr/lib/systemd/systemd" res=success`),
  () => L('daemon', 'info', `aide-check[${pid()}]`, 'AIDE found NO differences between database and filesystem. Looks okay!'),
];
const OWN: Record<string, Gen[]> = {
  'srv-werkbank01': [
    () => L('daemon', 'info', 'werkbank-backend', `{"level":"info","method":"GET","url":"/api/${pick(['tasks', 'monitors', 'home', 'notifications'])}","status":200,"ms":${num(4, 60)}}`),
    () => L('daemon', 'info', 'werkbank-openbao', `{"type":"response","request":{"operation":"read","path":"werkbank/data/${hex(8)}"},"auth":{"display_name":"approle"}}`),
    () => L('daemon', 'warning', 'werkbank-backend', `{"level":"warn","msg":"Monitor srv-web02 antwortet langsam","ms":${num(1800, 4200)}}`)],
  'srv-portal01': [
    () => L('daemon', 'info', 'portal-proxy', `${pick(['10.20.41.17', '10.20.41.88', '10.20.42.5'])} "GET /${pick(['', 'katalog', 'api/tickets', 'api/me'])} HTTP/2.0" 200 ${num(400, 9000)}`),
    () => L('daemon', 'info', 'portal-backend', `{"level":"info","msg":"Ticket angelegt","id":${num(2000, 2900)}}`),
    () => L('daemon', 'err', 'portal-backend', '{"level":"error","msg":"Zeitüberschreitung beim Mailversand","host":"mail.example.local","retry":1}')],
  'srv-keycloak01': [() => L('daemon', 'info', 'keycloak', `type="LOGIN", realmName="itportal", clientId="${pick(['portal', 'werkbank'])}", ipAddress="10.20.41.${num(5, 120)}"`),
    () => L('daemon', 'warning', 'keycloak', `type="LOGIN_ERROR", realmName="itportal", clientId="portal", ipAddress="10.20.41.${num(5, 120)}", error="invalid_user_credentials"`)],
  'srv-keycloak02': [() => L('daemon', 'info', 'keycloak', `type="REFRESH_TOKEN", realmName="itportal", clientId="${pick(['portal', 'werkbank'])}", ipAddress="10.20.41.${num(5, 120)}"`)],
  'srv-bastion01': [() => L('authpriv', 'info', 'caddy', `10.20.10.${pick(['15', '22'])} "GET /ui/ HTTP/2.0" 200`)],
  'srv-db01': [() => L('local0', 'info', `postgres[${pid()}]`, `LOG:  checkpoint complete: wrote ${num(20, 900)} buffers`), () => L('local0', 'warning', `postgres[${pid()}]`, `LOG:  duration: ${num(1200, 5200)}.${num(100, 999)} ms  statement: SELECT … FROM vorgang`),
    () => L('local0', 'err', `postgres[${pid()}]`, 'ERROR:  canceling statement due to statement timeout')],
  'srv-backup01': [() => L('daemon', 'info', `borg[${pid()}]`, `Archive ${pick(['db01', 'portal01', 'file01'])} finished, duration ${num(3, 48)} minutes`)],
  'srv-web02': [() => L('daemon', 'info', `nginx[${num(700, 900)}]`, `10.20.41.${num(5, 120)} "GET /${pick(['', 'news', 'telefonbuch'])} HTTP/1.1" 200`), () => L('daemon', 'err', `nginx[${num(700, 900)}]`, `connect() failed (111: Connection refused) while connecting to upstream "127.0.0.1:${num(8080, 8083)}"`)],
  'srv-test01': [],
  'srv-log01': [() => L('syslog', 'info', 'rsyslogd-pstats', `tls: origin=imtcp submitted=${num(9000, 42_000)} failed=0`), () => L('auth', 'notice', 'logserver-siegel', `versiegelt=11 geloescht=11 eintraege=${num(3900, 4010)}`)],
};

let LINES: LogLine[] = [];
const toLine = (r: Raw, i: number): LogLine => {
  const c = ALL.find((x) => x.name === r.host)!; const d = iso(r.t), sent = iso(r.t - 40 - (i % 200));
  return { id: `l${i}`, received: d, sent, host: r.host, ip: c.ip, facility: r.facility, level: r.level, program: r.program, message: r.message,
    file: `${r.host}/${dayKey(r.t)}.log${dayKey(r.t) === dayKey(now) ? '' : '.gz'}`, raw: `${d} ${sent} ${c.ip} ${r.host} ${r.facility}.${r.level} ${r.program}: ${r.message}` };
};
function build(): LogLine[] {
  const out: Raw[] = [];
  for (const c of ALL) for (let d = 0; d < 30; d++) for (let k = 0; k < c.perDay; k++) {
    // tagsüber mehr als nachts
    const hour = rnd() < 0.72 ? num(6, 19) : num(0, 24); const t0 = new Date(now - d * DAY); t0.setHours(hour, num(0, 60), num(0, 60), num(0, 999));
    const t = t0.getTime(); if (t > now || t > now - c.silentH * H) continue;
    const own = OWN[c.name]!;
    const g = own.length && rnd() < 0.68 ? (rnd() < 0.9 ? own[0]! : pick(own)) : pick(COMMON);
    out.push({ t, host: c.name, ...g() });
  }
  // dieselbe Häufung wie unter Sicherheit → Anmeldungen: Rateversuche auf srv-web02
  for (let k = 0; k < 14; k++) {
    const u = ['root', 'admin', 'oracle', 'test', 'ubuntu'][k % 5]!, ip = k % 3 ? '10.20.50.7' : '10.20.50.9', t = now - (95 + k) * MIN;
    out.push({ t, host: 'srv-web02', ...(u === 'root' ? L('authpriv', 'info', `sshd-session[${31_400 + k}]`, `Connection closed by authenticating user root ${ip} port ${50_000 + k * 7} [preauth]`) : L('authpriv', 'info', `sshd-session[${31_400 + k}]`, `Invalid user ${u} from ${ip} port ${50_000 + k * 7}`)) });
  }
  out.push({ t: now - 30 * MIN, host: 'srv-web02', ...L('authpriv', 'alert', 'sudo[31877]', 'btest : user NOT in sudoers ; TTY=pts/1 ; PWD=/home/btest ; USER=root ; COMMAND=/usr/bin/cat /etc/shadow') });
  out.push({ t: now - 52 * MIN, host: 'srv-backup01', ...L('daemon', 'err', 'systemd[1]', 'borg-offsite.service: Failed with result \'exit-code\'.') });
  out.push({ t: now - 52 * MIN - 900, host: 'srv-backup01', ...L('daemon', 'err', 'borg[20771]', 'Repository ssh://offsite.example.local: Connection timed out') });
  for (let k = 0; k < 7; k++) out.push({ t: now - k * H - 11 * MIN, host: 'srv-log01', ...L('auth', 'warning', 'logserver-ctl', `Client srv-test01 hat seit ${31 - k} Stunden nichts gesendet (Grenze 24 h)`) });
  return out.sort((a, b) => b.t - a.t).map(toLine);
}
const lines = () => (LINES.length ? LINES : (LINES = build()));

/** Vorgefertigte Suchen: feste Muster auf dem Log-Server, aus der Oberfläche kommt nur der Name */
const PRESET: Record<string, RegExp> = {
  anmeldung: /Invalid user|authenticating user|LOGIN_ERROR|authentication failure/, sudo: /^.* sudo\[\d+\]: /, dienste: /Failed with result|entered failed state|Connection refused|timed out/, suchen: / logserver-(ctl|lesen)(\[\d+\])?: (Suche|Ansicht) /,
};
const SEVERE = new Set<LogLevel>(['emerg', 'alert', 'crit', 'err']);
const levelOk = (l: LogLevel, min: string) => min === 'err' ? SEVERE.has(l) : min === 'warning' ? SEVERE.has(l) || l === 'warning' : true;

const note = (message: string) => { LINES = [toLine({ t: Date.now(), host: SELF.name, ...L('auth', 'notice', `logserver-lesen[${pid()}]`, message) }, 900_000 + lines().length), ...lines()]; };

interface Query { q?: string; host?: string; level?: string; preset?: string; days?: number; from?: string; to?: string; limit?: number; purpose?: string; reason: string }
function search(q: Query): LogHits {
  const days = q.days ?? 1, host = q.host, text = (q.q ?? '').trim(), preset = PRESET[q.preset ?? ''], min = q.level ?? '';
  const end = now + MIN, start = days === 1 ? Math.floor((now - 23 * H) / H) * H : new Date(new Date(now - (days - 1) * DAY).setHours(0, 0, 0, 0)).getTime();
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const match = lines().filter((l) => { const t = Date.parse(l.received); return t >= start && t <= Date.now() + MIN && (!host || l.host === host) && levelOk(l.level, min) && (preset ? preset.test(l.raw) : host === SELF.name || !PRESET['suchen']!.test(l.raw)) && (!words.length || words.every((w) => l.raw.toLowerCase().includes(w))); });
  const buckets: LogHits['buckets'] = [];
  for (const d = new Date(start); d.getTime() < end; days === 1 ? d.setTime(d.getTime() + H) : d.setDate(d.getDate() + 1)) buckets.push({ from: d.toISOString(), to: '', total: 0, severe: 0 });
  buckets.forEach((b, i) => { b.to = buckets[i + 1]?.from ?? iso(end); });
  for (const l of match) { const t = l.received; const b = buckets.find((x) => t >= x.from && t < x.to) ?? buckets[buckets.length - 1]!; b.total++; if (SEVERE.has(l.level)) b.severe++; }
  const { from, to } = q;
  const shown = from && to ? match.filter((l) => l.received >= from && l.received < to) : match;
  // wie auf dem Log-Server: jede Suche steht dort selbst im Protokoll
  note(`Suche ${JSON.stringify(text)} Server=${host || 'alle'} letzte ${days} Tage Stufe=${min || 'alle'} Schnellsuche=${q.preset || 'keine'}${q.purpose ? ' CSV-Export' : ''} durch Max Beispiel (mbeispiel) (Werkbank), Anlass: ${q.reason}`);
  return { total: shown.length, lines: shown.slice(0, q.limit ?? 100), buckets, unit: days === 1 ? 'hour' : 'day', complete: true, complete_from: null };
}

const clients = (): LogClient[] => ALL.map((c) => ({ name: c.name, ip: c.ip, self: c === SELF, state: c.silentH ? 'silent' : 'ok', last_at: c.silentH ? iso(now - c.silentH * H) : iso(now - num(4, 110) * 1000), cert_until: iso(now + c.certDays * DAY), bytes_today: c.silentH ? 0 : c.mb * 1_000_000 }));

function seals(): LogSeal[] {
  const out: LogSeal[] = []; let nr = 3988; const t = new Date(now); t.setHours(0, 11, 0, 0);
  for (let d = 1; d <= 2; d++) for (const c of ALL.filter((x) => !(x.silentH && d === 1))) out.push({ nr: nr--, at: iso(t.getTime() - (d - 1) * DAY), action: 'versiegelt', path: `${c.name}/${dayKey(now - d * DAY)}.log.gz`, sha256: hex(64) });
  out.splice(10, 0, { nr: 0, at: iso(t.getTime()), action: 'geloescht', path: `srv-web02/${dayKey(now - 181 * DAY)}.log.gz`, sha256: hex(64) });
  return out.map((s, i) => ({ ...s, nr: 3988 - i }));
}
let CL: LogClient[] = [], SE: LogSeal[] = [];

let state: 'none' | 'pending' | 'hostkey' | 'ready' = 'ready';
const access = { hostname: SELF.name, ip: SELF.ip, port: 22, created_by: 'mbeispiel', created_at: iso(now - 9 * DAY),
  command: `sudo logserver-ctl werkbank-freigeben 10.20.30.12 'ecdsa-sha2-nistp384 AAAAE2VjZHNhLXNoYTItbmlzdHAzODQAAAAIbmlzdHAzODQAAABhBDemoDemoDemoDemoDemoDemo'` };

export function demoLogserver(method: string, path: string, body: unknown, hosts: { id: string; hostname: string; ip: string | null }[]): unknown {
  if (!CL.length) { CL = clients(); SE = seals(); }
  const b = (body ?? {}) as Query & { id?: string; port?: number; from_ips?: string };
  if (path === '/api/security/logserver' && method === 'GET') {
    if (state === 'none') return { state, enabled: true, own_ip: '10.20.30.12', hosts: [{ id: 'demo-log', hostname: SELF.name, ip: SELF.ip }, ...hosts.filter((h) => h.ip && h.hostname !== SELF.name).map((h) => ({ id: h.id, hostname: h.hostname, ip: h.ip! }))] } satisfies LogServerState;
    if (state === 'pending') { state = 'hostkey'; return { state: 'error', access, pending: true, code: 'timeout', message: 'Der Log-Server antwortet nicht rechtzeitig.' } satisfies LogServerState; }
    if (state === 'hostkey') return { state, access, key_type: 'ssh-ed25519', fingerprint: 'SHA256:W4Dzd9UkseXN3N1WTGa38HmYkYIpjQSQ8RVg7g4xTxw' } satisfies LogServerState;
    return { state, access } satisfies LogServerState;
  }
  if (path === '/api/security/logserver/open') {
    note(`Ansicht Server und Siegelkette durch Max Beispiel (mbeispiel) (Werkbank), Anlass: ${b.reason}`);
    const sunday = new Date(now); sunday.setDate(sunday.getDate() - sunday.getDay()); sunday.setHours(3, 40, 0, 0);
    return { state: 'ready', access, status: { name: SELF.name, clients: CL, unknown: [], disk: { used: 62_000_000_000, total: 200_000_000_000, warnPct: 80 }, retentionDays: 180, silentHours: 24,
      chain: { ok: true, checked: true, entries: 3988, head: SE[0]!.sha256, quick_at: iso(now - 17 * MIN), full_at: sunday.toISOString(), problems: 0, recent: SE } } } satisfies LogServerOpen;
  }
  if (path === '/api/security/logserver/access') { access.port = b.port ?? 22; access.created_at = new Date().toISOString(); access.command = access.command.replace(/freigeben \S+/, `freigeben ${(b.from_ips ?? '').split(/[\s,]+/).filter(Boolean).join(',')}`); state = 'pending'; return { ok: true }; }
  if (path === '/api/security/logserver/access/delete') { state = 'none'; return { ok: true }; }
  if (path === '/api/security/logserver/hostkey') { state = 'ready'; return { ok: true }; }
  if (path === '/api/security/logserver/search') return search(b);
  if (path === '/api/security/logserver/context') {
    const all = lines(); const me = all.find((l) => l.id === b.id); if (!me) throw new Error('Nicht gefunden');
    const same = all.filter((l) => l.host === me.host); const i = same.indexOf(me);
    return { lines: same.slice(Math.max(0, i - 5), i + 6).reverse() };
  }
  throw new Error('Nicht gefunden');
}
