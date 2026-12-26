/** Demo-Daten: Sicherheit → Honeypot (Treffer der letzten Monate, Ausnahmen, Einstellungen; Änderungen gelten bis zum Neuladen). */
import type { HitResult, HoneypotException, HoneypotKind, HoneypotServer, HoneypotSettings, HoneypotTop, Honeytoken, HoneytokenHit, HostItem, LoginEvent } from './types';

const now = Date.now();
const H = 60, D = 24 * H;
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const site = (id: string) => ({ site_id: id, site_name: id === 'st3' ? 'Außenstelle Nord' : 'Hauptstandort' });
const FILE = '/root/zugang-sicherung-alt.txt';
const VAULT = 'Domänen-Admin (alt, nicht mehr nutzen)';

const token = (id: string, st: string, kind: 'ssh_user' | 'vault', name: string, note: string, by: string, age: number): Honeytoken => ({ ...site(st), id, kind, username: kind === 'vault' ? null : name,
  vault_item_id: kind === 'vault' ? 'v-koeder' : null, vault_name: kind === 'vault' ? name : null, vault_kind: kind === 'vault' ? 'password' : null, note, created_by: by, created_at: ago(age), hits: 0, last_hit: null,
  paused: false, paused_at: null, paused_until: null, paused_by: null });
let TOKENS: Honeytoken[] = [
  token('k1', 'st1', 'ssh_user', 'svc-sicherung', 'Lockzugang aus der Honeypot-Datei der Server-Härtung (koeder.sh, KOEDER_KONTO)', 'system', D * 120),
  token('k3', 'st1', 'ssh_user', 'adm-notfall', 'Doku-Seite „Notfallzugänge 2023“', 'mbeispiel', D * 100),
  { ...token('k5', 'st1', 'ssh_user', 'svc-scan-alt', 'Alte Freigabe, Tabelle „Dienstkonten“', 'tadmin', D * 60), paused: true, paused_at: ago(H * 5), paused_until: new Date(now + 2 * D * 60_000).toISOString(), paused_by: 'tadmin' },
  token('k2', 'st1', 'vault', VAULT, 'Im Vault, Kategorie Windows', 'mbeispiel', D * 95),
  token('k4', 'st3', 'ssh_user', 'nord-admin', 'Alte Zugangsliste im Technikraum', 'tmuster', D * 80),
];
let EXCEPTIONS: HoneypotException[] = [
  { ...site('st1'), id: 'x1', kind: 'file', host_id: 'h5', hostname: 'srv-backup01', actor: '', program: '/usr/bin/borg', src: null, note: 'Nächtliches Backup', expires_at: null, expired: false, created_by: 'mbeispiel', created_at: ago(D * 34), hits: 0, last_hit: null },
  { ...site('st1'), id: 'x2', kind: 'ssh_user', host_id: null, hostname: null, actor: '', program: '', src: '10.20.10.90/32', note: 'Schwachstellen-Scan Q4', expires_at: ago(D * 6), expired: true, created_by: 'tadmin', created_at: ago(D * 27), hits: 0, last_hit: null },
];
let SETTINGS: HoneypotSettings = { bell_ssh_user: true, bell_vault: true, bell_file: true, group_minutes: 15, remind_hours: 24, retention_days: 365, updated_by: 'mbeispiel', updated_at: ago(D * 34) };

interface Extra { ip?: string; ack?: HitResult; note?: string; exc?: string; prog?: string; ok?: boolean; lag?: number }
let HITS: HoneytokenHit[] = [];
function seed(all: HostItem[]): HoneytokenHit[] {
  const out: HoneytokenHit[] = [];
  const add = (min: number, kind: HoneypotKind, host: string | null, actor: string, x: Extra = {}) => {
    const h = all.find((y) => y.id === host);
    const tok = kind === 'file' ? undefined : kind === 'vault' ? TOKENS.find((t) => t.kind === 'vault') : TOKENS.find((t) => t.username === actor);
    const exc = EXCEPTIONS.find((e) => e.id === x.exc);
    const file = kind === 'file' ? { path: FILE, program: x.prog ?? '/usr/bin/cat', run_as: 'root', syscall: '257' } : null;
    out.push({ ...site(h?.site_id === 'st3' ? 'st3' : 'st1'), id: '', token_id: tok?.id ?? null, kind, at: ago(min), received_at: ago(Math.max(1, min - (kind === 'vault' ? 0 : x.lag ?? 9))), host_id: h?.id ?? null, hostname: h?.hostname ?? '', actor, src_ip: x.ip ?? null,
      detail: file ? `Zugriff auf ${file.path} mit ${file.program} (als root, Systemaufruf 257)` : kind === 'vault' ? `Geheimnis angezeigt: „${VAULT}“` : x.ok ? 'SSH-Anmeldung ERFOLGREICH' : 'SSH-Anmeldeversuch',
      token_label: kind === 'vault' ? VAULT : kind === 'ssh_user' ? actor : null, file, acknowledged_at: x.ack ? ago(min - 50 > 0 ? min - 50 : 1) : null, acknowledged_by: x.ack ? 'mbeispiel' : null, ack_result: x.ack ?? null, ack_note: x.note ?? '',
      exception_id: exc?.id ?? null, suppressed_by: exc?.note ?? null });
  };
  add(12, 'file', 'h4', 'tadmin');
  for (const m of [47, 48, 51]) add(m, 'ssh_user', 'h4', 'svc-sicherung', { ip: '10.20.50.7' });
  add(H * 7, 'ssh_user', 'h6', 'adm-notfall', { ip: '10.20.50.7' });
  add(H * 26, 'ssh_user', 'h1', 'svc-sicherung', { ip: '10.10.0.21', ack: 'test', note: 'Test der Alarmkette nach dem Update' });
  add(D * 4 + 90, 'vault', null, 'Bernd Test', { ip: '10.20.10.31', ack: 'harmless', note: 'Versehentlich angeklickt, Rücksprache am selben Tag' });
  add(D * 6, 'ssh_user', 'h31', 'nord-admin', { ip: '10.40.1.77', ack: 'harmless', note: 'Alte Verbindungsdatei auf dem Notebook im Technikraum, gelöscht' });
  for (let d = 1; d <= 14; d++) add(D * d + 200, 'file', 'h5', 'root', { prog: '/usr/bin/borg', exc: 'x1' });
  for (let i = 0; i < 7; i++) add(D * 13 + i * 2, 'ssh_user', ['h1', 'h6', 'h9'][i % 3]!, 'svc-sicherung', { ip: '10.20.10.90', exc: 'x2' });
  for (let i = 0; i < 9; i++) add(D * 22 + i * 3, 'ssh_user', ['h4', 'h6'][i % 2]!, ['adm-notfall', 'svc-sicherung'][i % 2]!, { ip: '10.20.50.9', ack: 'incident', note: 'Übernommener Testrechner, vom Netz genommen, neu aufgesetzt' });
  add(D * 22 + 40, 'file', 'h4', 'btest', { prog: '/usr/bin/less', ack: 'incident', note: 'Gehört zum selben Vorfall, Kennwort zurückgesetzt' });
  add(D * 41, 'file', 'h9', 'mbeispiel', { prog: '/usr/bin/vim', ack: 'test', note: 'Funktionstest nach der Einrichtung' });
  add(D * 55, 'ssh_user', 'h1', 'svc-sicherung', { ip: '10.20.10.90', ack: 'harmless', note: 'Schwachstellen-Scan Q3' });
  add(D * 74, 'vault', null, 'Tina Admin', { ip: '10.20.10.22', ack: 'test', note: 'Test' });
  out.sort((a, b) => a.at.localeCompare(b.at)).forEach((h, i) => { h.id = String(40 - out.length + i + 1); });
  return out.reverse();
}

const SERVERS: Record<string, Partial<HoneypotServer>> = {
  h9: { file_status: 'pass' }, h1: { file_status: 'pass' }, h6: { file_status: 'pass' }, h5: { file_status: 'pass' }, h4: { file_status: 'pass' },
  h31: { file_status: 'warn', file_detail: `${FILE} angelegt, die Audit-Regel greift nach dem nächsten Neustart (Regeln sind unveränderlich)` },
  h11: { agent_version: '1.1.0', last_seen_at: ago(70), file_status: null, report_at: null },
  h2: { agent_version: '1.3.0-win', pkg_manager: 'windows' }, h3: { agent_version: '1.3.0-win', pkg_manager: 'windows' },
};

export function demoHoneypot(method: string, path: string, q: URLSearchParams, body: unknown, ctx: { all: HostItem[]; hosts: HostItem[]; sites: string[]; logins: LoginEvent[] }): unknown {
  if (!HITS.length) HITS = seed(ctx.all);
  const hits = HITS.filter((h) => ctx.sites.includes(h.site_id));
  const open = (h: HoneytokenHit) => !h.acknowledged_at && !h.suppressed_by;
  const within = (h: { at: string }, days: number) => Date.parse(h.at) > now - days * D * 60_000;
  const last = (l: HoneytokenHit[]) => l[0]?.at ?? null;
  const rest = path.slice('/api/security/decoys'.length);

  if (method === 'GET' && !rest) {
    return {
      tokens: TOKENS.filter((t) => ctx.sites.includes(t.site_id)).map((t) => { const l = hits.filter((h) => h.token_id === t.id); return { ...t, hits: l.length, last_hit: last(l) }; }),
      exceptions: EXCEPTIONS.filter((e) => ctx.sites.includes(e.site_id)).map((e) => { const l = hits.filter((h) => h.exception_id === e.id); return { ...e, hits: l.length, last_hit: last(l) }; }),
      servers: ctx.hosts.filter((h) => h.kind === 'server' || h.kind === 'vm').map((h): HoneypotServer => {
        const s = SERVERS[h.id]; const l = hits.filter((x) => x.host_id === h.id && !x.suppressed_by);
        return { host_id: h.id, hostname: h.hostname, ip: h.ip, site_name: h.site_name ?? 'Hauptstandort', agent: !!s, last_seen_at: s ? ago(24) : null, agent_version: s ? '1.4.0' : null, pkg_manager: s ? 'dnf' : null, report_at: s ? ago(24) : null,
          file_status: null, file_detail: s?.file_status === 'pass' ? `${FILE}, jeder Lesezugriff wird gemeldet` : null, ...s, hits30: l.filter((x) => within(x, 30)).length, last_hit: last(l) };
      }).sort((a, b) => a.hostname.localeCompare(b.hostname)),
      settings: SETTINGS, open: hits.filter(open).length, last30: hits.filter((h) => within(h, 30) && !h.suppressed_by).length, excepted30: hits.filter((h) => within(h, 30) && h.suppressed_by).length, canConfigure: true,
    };
  }
  if (method === 'GET' && rest === '/hits') {
    const status = q.get('status') ?? 'open', days = Number(q.get('days') ?? 30), page = Number(q.get('page') ?? 1), size = Number(q.get('page_size') ?? 50), text = (q.get('q') ?? '').toLowerCase();
    const list = hits.filter((h) => within(h, days) && (!q.get('kind') || h.kind === q.get('kind')) && (!q.get('host') || h.host_id === q.get('host')) && (!q.get('token') || h.token_id === q.get('token'))
      && (status === 'all' || (status === 'open' ? open(h) : status === 'done' ? !!h.acknowledged_at : status === 'incident' ? h.ack_result === 'incident' : !!h.suppressed_by))
      && (!text || [h.hostname, h.actor, h.src_ip ?? '', h.detail, h.ack_note, h.suppressed_by ?? ''].some((v) => v.toLowerCase().includes(text))));
    const top = (f: (h: HoneytokenHit) => string | null): HoneypotTop[] => {
      const m = new Map<string, HoneypotTop>();
      for (const h of list) { const k = f(h); if (!k) continue; const e = m.get(k); if (e) e.n++; else m.set(k, { label: k, n: 1, last: h.at }); }
      return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 5);
    };
    const daily = new Map<string, { day: string; kind: HoneypotKind; n: number }>();
    for (const h of list) { const day = new Date(h.at).toLocaleDateString('sv-SE'); const k = `${day}|${h.kind}`; const e = daily.get(k); if (e) e.n++; else daily.set(k, { day, kind: h.kind, n: 1 }); }
    return { hits: list.slice((page - 1) * size, page * size), total: list.length, page, page_size: size, days, daily: [...daily.values()].sort((a, b) => a.day.localeCompare(b.day)),
      top: { ips: top((h) => h.src_ip), hosts: top((h) => h.hostname), actors: top((h) => h.actor) } };
  }
  const one = /^\/hits\/(\d+)$/.exec(rest);
  if (method === 'GET' && one) {
    const hit = hits.find((h) => h.id === one[1]); if (!hit) throw new Error('Nicht gefunden');
    const at = Date.parse(hit.at); const near = (t: string, min: number) => Math.abs(Date.parse(t) - at) <= min * 60_000;
    const s = hit.kind === 'file' ? ctx.logins.find((l) => l.kind === 'ssh_ok' && l.host_id === hit.host_id && l.username === hit.actor && Date.parse(l.at) <= at && near(l.at, D)) : undefined;
    return { hit, session: s ? { at: s.at, src_ip: s.src_ip, username: s.username } : null,
      logins: ctx.logins.filter((l) => (l.host_id === hit.host_id && near(l.at, H)) || (!!hit.src_ip && l.src_ip === hit.src_ip && near(l.at, D))).slice(0, 30),
      related: hits.filter((h) => h.id !== hit.id && near(h.at, 30 * D) && ((!!hit.src_ip && h.src_ip === hit.src_ip) || (!!hit.host_id && h.host_id === hit.host_id) || (h.kind === hit.kind && h.actor === hit.actor))).slice(0, 20) };
  }
  if (rest === '/hits/ack') {
    const b = body as { ids: string[]; result: HitResult; note: string };
    HITS = HITS.map((h) => (b.ids.includes(h.id) && !h.suppressed_by ? { ...h, acknowledged_at: new Date().toISOString(), acknowledged_by: 'mbeispiel', ack_result: b.result, ack_note: b.note } : h));
    return { ok: true, changed: b.ids.length };
  }
  if (rest === '/hits/reopen') {
    const b = body as { ids: string[] };
    HITS = HITS.map((h) => (b.ids.includes(h.id) ? { ...h, acknowledged_at: null, acknowledged_by: null, ack_result: null, ack_note: '' } : h));
    return { ok: true, changed: b.ids.length };
  }
  if (rest === '/settings') { SETTINGS = { ...(body as HoneypotSettings), updated_by: 'mbeispiel', updated_at: new Date().toISOString() }; return SETTINGS; }
  if (rest === '/exceptions') {
    const b = body as Partial<HoneypotException>;
    const id = `x${Date.now()}`;
    EXCEPTIONS = [{ ...site('st1'), id, kind: b.kind!, host_id: b.host_id ?? null, hostname: ctx.all.find((h) => h.id === b.host_id)?.hostname ?? null, actor: b.actor ?? '', program: b.program ?? '',
      src: b.src ? (b.src.includes('/') ? b.src : `${b.src}/${b.src.includes(':') ? 128 : 32}`) : null, note: b.note!, expires_at: b.expires_at ?? null, expired: false, created_by: 'mbeispiel', created_at: new Date().toISOString(), hits: 0, last_hit: null }, ...EXCEPTIONS];
    return { id };
  }
  if (rest.startsWith('/exceptions/')) { EXCEPTIONS = EXCEPTIONS.filter((e) => e.id !== rest.slice(12)); return { ok: true }; }
  if (method === 'POST' && !rest) {
    const b = body as { kind: 'ssh_user' | 'vault'; username?: string; note: string };
    if (b.kind === 'ssh_user' && TOKENS.some((t) => t.username?.toLowerCase() === b.username?.toLowerCase())) throw new Error('Dieser Honeypot ist schon eingetragen.');
    const id = `k${Date.now()}`;
    TOKENS = [...TOKENS, token(id, 'st1', b.kind, b.username ?? 'Vault-Eintrag', b.note, 'mbeispiel', 0)];
    return { id };
  }
  const id = rest.slice(1);
  if (method === 'DELETE') { TOKENS = TOKENS.filter((t) => t.id !== id); HITS = HITS.map((h) => (h.token_id === id ? { ...h, token_id: null } : h)); }
  if (method === 'PUT') {
    const b = body as { note: string; paused: boolean; paused_until: string | null };
    TOKENS = TOKENS.map((t) => (t.id !== id ? t : { ...t, note: b.note, paused: b.paused, paused_until: b.paused_until, paused_at: b.paused ? t.paused_at ?? new Date().toISOString() : null, paused_by: b.paused ? t.paused_by ?? 'mbeispiel' : null }));
  }
  return { ok: true };
}
