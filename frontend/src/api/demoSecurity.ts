/** Demo-Daten: Sicherheit über alle Server (Härtung je Server, Anmeldungen, Zugriffsüberprüfung). */
import type { AccessReview, HardeningCheck, HostItem, LoginEvent, LoginKind, ReviewItem } from './types';
import { heapSummary } from './heapHardening';

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const summarize = (checks: HardeningCheck[]) => {
  const c = (s: HardeningCheck['status']) => checks.filter((x) => x.status === s).length;
  const pass = c('pass'), fail = c('fail'), warn = c('warn'), scored = pass + fail + warn;
  return { pass, fail, warn, info: c('info'), na: c('na'), skip: c('skip'), score: scored ? Math.round((100 * pass) / scored) : null };
};

/** Abweichungen je Server: Index der Prüfung → Status/Detail */
const VARIANTS: Record<string, { fail?: number[]; warn?: number[]; age: number; agentOnly?: boolean }> = {
  h9: { age: 23 }, h1: { warn: [7], age: 41 }, h6: { fail: [2, 11], warn: [5], age: 35 }, h5: { fail: [4], age: 52 },
  h4: { warn: [3, 9], age: 18 }, h11: { age: 0, agentOnly: true },
};
function hostChecks(id: string, base: HardeningCheck[]): HardeningCheck[] {
  const v = VARIANTS[id]; if (!v || v.agentOnly) return [];
  return base.map((c, i): HardeningCheck => v.fail?.includes(i) ? { ...c, status: 'fail', detail: c.detail || 'Abweichung festgestellt' }
    : v.warn?.includes(i) ? { ...c, status: 'warn' } : c.status === 'fail' || c.status === 'warn' ? { ...c, status: 'pass' } : c)
    // srv-web02: rsyslog nach der Einrichtung noch nicht neu gestartet (Heap-Härtung „teilweise“)
    .map((c) => id === 'h4' && c.title === 'hardened_malloc: rsyslog' ? { ...c, status: 'fail' as const, detail: 'eingerichtet, Dienst läuft aber noch ohne – sudo systemctl restart rsyslog' } : c);
}

const ev = (min: number, kind: LoginKind, username: string, src_ip: string | null, host: HostItem, i: number): LoginEvent =>
  ({ id: `e${i}`, at: ago(min), kind, username, src_ip, host_id: host.id, hostname: host.hostname, offHours: false });
function events(hosts: HostItem[]): LoginEvent[] {
  const h = (id: string) => hosts.find((x) => x.id === id)!;
  const out: LoginEvent[] = [];
  let i = 0;
  // Häufung auf srv-web02 (Intranet, DMZ-nah)
  for (let k = 0; k < 14; k++) out.push(ev(95 + k, 'ssh_fail', ['root', 'admin', 'oracle', 'test', 'ubuntu'][k % 5]!, k % 3 ? '10.20.50.7' : '10.20.50.9', h('h4'), i++));
  out.push(ev(30, 'sudo_fail', 'btest', null, h('h4'), i++));
  out.push(ev(60 * 3 + 12, 'ssh_fail', 'mbeispiel', '10.20.10.15', h('h6'), i++));
  out.push(ev(60 * 3 + 11, 'ssh_ok', 'mbeispiel', '10.20.10.15', h('h6'), i++));
  out.push(ev(25, 'ssh_ok', 'tadmin', '10.20.10.22', h('h5'), i++));
  out.push(ev(60 * 9, 'ssh_ok', 'mbeispiel', '10.20.10.15', h('h1'), i++));
  out.push(ev(60 * 26, 'ssh_ok', 'mbeispiel', '10.20.10.15', h('h9'), i++));
  const night = ev(60 * 30, 'ssh_ok', 'svc-deploy', '10.20.30.40', h('h1'), i++); night.offHours = true; out.push(night);
  out.push(ev(60 * 49, 'sudo_fail', 'mbeispiel', null, h('h9'), i++));
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

const person = (key: string, username: string, name: string, entries: ReviewItem['entries'], decision: ReviewItem['decision'] = null, comment = ''): ReviewItem =>
  ({ key, username, name, email: `${username}@example.local`, enabled: true, entries, decision, comment, decided_by: decision ? 'mbeispiel' : null, decided_at: decision ? ago(40) : null });
const WB = (g: string, r: string) => ({ system: 'Werkbank' as const, access: `/${g}`, via: `Gruppe, Rollen: ${r}` });
const PT = (g: string, r: string) => ({ system: 'Portal' as const, access: `/${g}`, via: `Gruppe, Rollen: ${r}` });
const KC = (r: string) => ({ system: 'Keycloak' as const, access: `realm-management: ${r}`, via: 'Adminrecht in Keycloak' });

let REVIEWS: AccessReview[] = [];
function seedReviews(): AccessReview[] {
  const sources = {
    missing: [], pageGrants: [{ page: 'lager', role: 'uhd', level: 'write' }, { page: 'aufgaben', role: 'uhd', level: 'write' }, { page: 'uptime', role: 'lead', level: 'read' }, { page: 'server', role: 'lead', level: 'read' }],
    toolGrants: [{ tool: 'csv-ersteller', role: 'uhd' }, { tool: 'zertifikat', role: 'extern' }], infraGrants: [{ app: 'proxy', role: 'uhd' }],
    groups: [{ path: '/Werkbank-Admins', realmRoles: ['werkbank-admin'], members: 2 }, { path: '/Werkbank-UHD', realmRoles: ['werkbank-uhd'], members: 3 },
      { path: '/IT-Portal-Bearbeiter', realmRoles: ['agent'], members: 4 }, { path: '/IT-Portal-Admins', realmRoles: ['admin'], members: 1 }],
  };
  const items = [
    person('k1', 'mbeispiel', 'Max Beispiel', [WB('Werkbank-Admins', 'werkbank-admin'), PT('IT-Portal-Admins', 'admin'), KC('realm-admin')], 'keep'),
    person('k2', 'tadmin', 'Tina Admin', [WB('Werkbank-Admins', 'werkbank-admin'), PT('IT-Portal-Bearbeiter', 'agent')], 'keep'),
    person('k3', 'amuster', 'Anna Muster', [WB('Werkbank-UHD', 'werkbank-uhd'), PT('IT-Portal-Bearbeiter', 'agent')], 'keep'),
    person('k4', 'btest', 'Bernd Test', [WB('Werkbank-UHD', 'werkbank-uhd'), PT('IT-Portal-Bearbeiter', 'agent')], 'remove', 'Wechsel ins Sachgebiet 3 zum 01.01. – Zugänge entziehen'),
    person('k5', 'cpraktikant', 'Chris Praktikant', [WB('Werkbank-UHD', 'werkbank-uhd')]),
    person('k6', 'dleitung', 'Dana Leitung', [WB('Werkbank-Abteilungsleiter', 'werkbank-abteilungsleiter')]),
    person('k7', 'eextern', 'Eva Extern (Dienstleister)', [WB('Werkbank-Extern', 'werkbank-extern'), PT('IT-Portal-Bearbeiter', 'agent')]),
    person('k8', 'svc-backup', 'Dienstkonto Backup', [KC('manage-users')]),
  ];
  const done = items.map((x) => ({ ...x, decision: x.decision ?? 'keep' as const, decided_by: 'tadmin', decided_at: ago(60 * 24 * 92) }));
  return [
    { id: 'ar2', period: '2026-Q4', created_at: ago(60 * 3), created_by: 'mbeispiel', completed_at: null, completed_by: null, items, sources },
    { id: 'ar1', period: '2026-Q3', created_at: ago(60 * 24 * 93), created_by: 'tadmin', completed_at: ago(60 * 24 * 92), completed_by: 'tadmin', items: done, sources },
  ];
}

export function demoSecurity(method: string, path: string, q: URLSearchParams, body: unknown, ctx: { hosts: HostItem[]; checks: HardeningCheck[] }): unknown {
  if (!REVIEWS.length) REVIEWS = seedReviews();
  const linux = ctx.hosts.filter((h) => VARIANTS[h.id]);
  const evs = events(ctx.hosts);
  if (path === '/api/security/hosts') {
    const hosts = linux.map((h) => {
      const v = VARIANTS[h.id]!; const c = hostChecks(h.id, ctx.checks); const s = summarize(c);
      const mine = evs.filter((e) => e.host_id === h.id && Date.parse(e.at) > now - 86400_000);
      return { host_id: h.id, hostname: h.hostname, ip: h.ip, environment: h.environment, last_seen_at: ago(v.age % 60 + 3),
        received_at: c.length ? ago(v.age) : null, generated_at: c.length ? ago(v.age + 1) : null,
        pass: c.length ? s.pass : null, fail: c.length ? s.fail : null, warn: c.length ? s.warn : null, skip: c.length ? s.skip : null, na: c.length ? s.na : null,
        score: c.length ? s.score : null,
        ssh_fail_24h: mine.filter((e) => e.kind === 'ssh_fail').length, sudo_fail_24h: mine.filter((e) => e.kind === 'sudo_fail').length,
        ssh_ok_24h: mine.filter((e) => e.kind === 'ssh_ok').length, heap: c.length ? heapSummary(c) : null, last_login: evs.find((e) => e.host_id === h.id && e.kind === 'ssh_ok')?.at ?? null };
    }).sort((a, b) => (b.fail ?? -1) - (a.fail ?? -1) || (b.warn ?? -1) - (a.warn ?? -1) || a.hostname.localeCompare(b.hostname));
    return { hosts, policy: { failBurst: 10, failWindowMin: 15, hours: [6, 20], days: [1, 2, 3, 4, 5], tz: 'Europe/Berlin', retentionDays: 180 } };
  }
  const hm = /^\/api\/security\/hosts\/([^/]+)\/hardening$/.exec(path);
  if (hm) {
    const h = ctx.hosts.find((x) => x.id === hm[1]); if (!h) throw new Error('Nicht gefunden');
    const c = hostChecks(h.id, ctx.checks); const v = VARIANTS[h.id];
    return { host_id: h.id, hostname: h.hostname, received_at: c.length ? ago(v!.age) : null, generated_at: c.length ? ago(v!.age + 1) : null,
      reported_hostname: c.length ? `${h.hostname}.example.local` : null, checks: c, summary: summarize(c) };
  }
  if (path === '/api/security/logins') {
    const host = q.get('host'); const kind = q.get('kind') ?? 'all'; const days = Number(q.get('days') ?? 7); const user = q.get('user');
    const list = evs.filter((e) => (!host || e.host_id === host) && (kind === 'all' || (kind === 'fail' ? e.kind !== 'ssh_ok' : e.kind === kind))
      && (!user || e.username === user) && Date.parse(e.at) > now - days * 86400_000);
    const agg = new Map<string, { src_ip: string | null; users: string[]; n: number; last: string }>();
    for (const e of evs.filter((x) => x.kind !== 'ssh_ok' && (!host || x.host_id === host))) {
      const k = `${e.src_ip}`; const a = agg.get(k) ?? { src_ip: e.src_ip, users: [], n: 0, last: e.at }; a.n++;
      if (!a.users.includes(e.username)) a.users.push(e.username); agg.set(k, a);
    }
    return { events: list, top: [...agg.values()].sort((a, b) => b.n - a.n).slice(0, 10), days };
  }
  if (path === '/api/security/decoys' && method === 'GET') {
    const h = (id: string) => ctx.hosts.find((x) => x.id === id) ?? ctx.hosts[0]!;
    return {
      tokens: [
        { id: 'k1', kind: 'ssh_user', username: 'svc-sicherung', vault_item_id: null, vault_name: null, vault_kind: null, note: 'Lockzugang aus der Honeypot-Datei der Server-Härtung (koeder.sh, KOEDER_KONTO)', created_by: 'system', created_at: ago(60 * 24 * 2), hits: 2, last_hit: ago(47) },
        { id: 'k2', kind: 'vault', username: null, vault_item_id: 'v-koeder', vault_name: 'Domänen-Admin (alt, nicht mehr nutzen)', vault_kind: 'password', note: 'Im Vault, Kategorie Windows', created_by: 'mbeispiel', created_at: ago(60 * 24), hits: 0, last_hit: null },
        { id: 'k3', kind: 'ssh_user', username: 'adm-notfall', vault_item_id: null, vault_name: null, vault_kind: null, note: 'Doku-Seite „Notfallzugänge 2023“', created_by: 'mbeispiel', created_at: ago(60 * 24 * 5), hits: 0, last_hit: null },
      ],
      hits: [
        { id: '3', token_id: null, kind: 'file', at: ago(12), host_id: h('h4').id, hostname: h('h4').hostname, actor: 'tadmin', src_ip: null, detail: 'Zugriff auf /root/zugang-sicherung-alt.txt mit /usr/bin/cat (als root, Systemaufruf 257)', acknowledged_at: null, acknowledged_by: null, token_label: null },
        { id: '2', token_id: 'k1', kind: 'ssh_user', at: ago(47), host_id: h('h4').id, hostname: h('h4').hostname, actor: 'svc-sicherung', src_ip: '10.20.50.7', detail: 'SSH-Anmeldeversuch', acknowledged_at: null, acknowledged_by: null, token_label: 'svc-sicherung' },
        { id: '1', token_id: 'k1', kind: 'ssh_user', at: ago(60 * 26), host_id: h('h1').id, hostname: h('h1').hostname, actor: 'svc-sicherung', src_ip: '10.10.0.21', detail: 'SSH-Anmeldeversuch', acknowledged_at: ago(60 * 25), acknowledged_by: 'mbeispiel', token_label: 'svc-sicherung' },
      ],
      open: 2, retentionDays: 365,
    };
  }
  if (path.startsWith('/api/security/decoys')) return { ok: true, id: 'neu' };
  if (path === '/api/access-reviews' && method === 'GET') {
    const sum = (r: AccessReview) => ({ id: r.id, period: r.period, created_at: r.created_at, created_by: r.created_by, completed_at: r.completed_at, completed_by: r.completed_by,
      people: r.items.length, decided: r.items.filter((x) => x.decision).length, removals: r.items.filter((x) => x.decision === 'remove').length });
    return { reviews: REVIEWS.map(sum), current: '2026-Q4', enabled: true, due: !REVIEWS.some((r) => r.period === '2026-Q4'), lastCompleted: REVIEWS.find((r) => r.completed_at)?.completed_at ?? null };
  }
  if (path === '/api/access-reviews' && method === 'POST') {
    if (REVIEWS.some((r) => !r.completed_at)) throw new Error('Es gibt noch eine offene Überprüfung. Erst abschließen.');
    const r = seedReviews()[0]!; r.id = `ar${Date.now()}`; r.items = r.items.map((x) => ({ ...x, decision: null, comment: '', decided_by: null, decided_at: null }));
    REVIEWS.unshift(r); return { id: r.id };
  }
  const rm = /^\/api\/access-reviews\/([^/]+)(?:\/(items)\/([^/]+)|\/(complete))?$/.exec(path);
  if (rm) {
    const r = REVIEWS.find((x) => x.id === rm[1]); if (!r) throw new Error('Nicht gefunden');
    if (rm[2] && method === 'PUT') {
      if (r.completed_at) throw new Error('Die Überprüfung ist abgeschlossen und kann nicht mehr geändert werden.');
      const it = r.items.find((x) => x.key === rm[3])!; const b = body as { decision: ReviewItem['decision']; comment: string };
      Object.assign(it, { decision: b.decision, comment: b.comment ?? '', decided_by: b.decision ? 'mbeispiel' : null, decided_at: b.decision ? new Date().toISOString() : null });
      return { item: it };
    }
    if (rm[4]) {
      const open = r.items.filter((x) => !x.decision).length;
      if (open) throw new Error(`Noch ${open} Person${open === 1 ? '' : 'en'} ohne Entscheidung.`);
      r.completed_at = new Date().toISOString(); r.completed_by = 'mbeispiel';
      return { ok: true, removals: r.items.filter((x) => x.decision === 'remove').length };
    }
    return r;
  }
  return undefined;
}
