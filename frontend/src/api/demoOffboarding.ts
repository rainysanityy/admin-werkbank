/** Demo-Daten: Offboarding (nur im Demo-Modus) */
import { DEFAULT_OFFBOARDING, OFF_PHASES, type OffTemplateStep } from './offboardingDefaults';
import { ctx, demoAtSite, demoNewSite } from './demoTaskSites';
import type { OffInventory, OffStep, Offboarding } from './types';

const day = (d: number) => new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10);
const ago = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
let seq = 1;
/** Eigene Vorlage je Dienststelle */
const tpl: Partial<Record<string, { steps: OffTemplateStep[]; updated_by: string; updated_at: string }>> = {};
const template = (site: string) => tpl[site]?.steps ?? DEFAULT_OFFBOARDING;

type Inv = Omit<OffInventory, 'open' | 'open_total'>;
interface DemoOff extends Offboarding { steps: OffStep[]; inv: Inv }
const emptyInv = (): Inv => ({ account: { state: 'active', username: null, werkbank_role: null }, devices: [], transponders: [], tasks: [], recurrences: [], docs: [],
  vault: { count: 0, items: [] }, deputy: [], oncall: [], mentor: [] });

function mk(person: string, username: string, lastDay: number, successor: string, doneCount: number, inv: Partial<Inv>, status: Offboarding['status'] = 'active', site = 'st1'): DemoOff {
  const id = `off${seq++}`;
  let pos = 0;
  const steps: OffStep[] = OFF_PHASES.flatMap((p) => template(site).filter((s) => s.phase === p)).map((s, i) => ({
    id: `${id}-s${i}`, position: ++pos * 10, ...s,
    done_at: i < doneCount ? ago(Math.max(0, -lastDay - i / 4 + 3)) : null, done_by: i < doneCount ? (s.owner === 'uhd' ? 'Lena Weber' : s.owner === 'lead' ? 'Sabine Hoffmann' : 'Max Beispiel') : '',
  }));
  return { id, ...demoNewSite(site), person_name: person, person_sub: username ? `off-${username}` : null, person_username: username, last_day: day(lastDay),
    successor_sub: successor ? `demo-${successor}` : null, successor_name: successor, note: '', status, close_note: '', open_at_close: null,
    created_by: 'Sabine Hoffmann', created_at: ago(20 - lastDay), closed_by: status === 'active' ? '' : 'Max Beispiel', closed_at: status === 'active' ? null : ago(40),
    version: 1, total: 0, done: 0, steps, inv: { ...emptyInv(), ...inv, account: { state: 'active', username, werkbank_role: null, ...inv.account } } };
}

const OFF: DemoOff[] = [
  mk('Paul Krause', 'pkrause', 5, 'Lara Muster', 3, {
    account: { state: 'active', username: 'pkrause', werkbank_role: 'admin' },
    devices: [
      { id: 'd1', article: 'Laptop Dell Latitude 7450', serial_no: 'DL7450-22K91', ticket: 'SR-2024-0417', since: ago(610) },
      { id: 'd2', article: 'Headset Jabra Evolve2 65', serial_no: 'JB-65-11873', ticket: 'SR-2024-0417', since: ago(610) },
      { id: 'd3', article: 'YubiKey 5 NFC', serial_no: 'YK-20931188', ticket: '', since: ago(420) },
    ],
    transponders: [{ id: 't1', number: 'T-0142', kind: 'transponder', status: 'issued', since: ago(600) }],
    tasks: [
      { id: 'task-1', number: 118, title: 'Firewall-Regeln Außenstelle Nord prüfen', status: 'progress', due_date: day(3) },
      { id: 'task-2', number: 131, title: 'Backup-Server auf AlmaLinux 10.3 heben', status: 'open', due_date: day(12) },
      { id: 'task-3', number: 140, title: 'Zertifikat mail.firma.de erneuern', status: 'waiting', due_date: null },
    ],
    recurrences: [{ id: 'rec-1', title: 'Monatliche Rücksicherung testen', next_due: day(9) }],
    docs: [
      { id: 'doc-1', title: 'Notfallhandbuch Rechenzentrum', review_due: day(40) },
      { id: 'doc-2', title: 'Serverdokumentation srv-backup01', review_due: null },
    ],
    vault: { count: 2, items: [{ id: 'v1', name: 'SSH-Schlüssel pkrause (ed25519)', kind: 'ssh' }, { id: 'v2', name: 'RDP pkrause srv-dc01', kind: 'password' }] },
    deputy: [{ id: 'cal1', person_name: 'Lara Muster', kind: 'persoenlich', start_date: day(14), end_date: day(18), recurring: false }],
    oncall: [{ id: 'cal2', kind: 'rufbereitschaft', label: '', start_date: day(21), end_date: day(27), recurring: false }, { id: 'cal3', kind: 'mobil', label: '', start_date: day(-60), end_date: null, recurring: true }],
    mentor: [{ id: 'onb1', person_name: 'Lena Weber' }],
  }),
  mk('Jonas Keller', 'ext.keller', -2, '', 9, {
    account: { state: 'disabled', username: 'ext.keller', werkbank_role: null },
    transponders: [{ id: 't2', number: 'K-0311', kind: 'karte', status: 'lost', since: ago(300) }],
  }),
  mk('Mia Schubert', '', 26, 'Max Beispiel', 0, { account: { state: 'none', username: null, werkbank_role: null },
    devices: [{ id: 'd4', article: 'Monitor Dell P2723D', serial_no: 'CN-0P27-4471', ticket: 'SR-2025-1108', since: ago(200) }] }),
  mk('Erik Sommer', 'esommer', -45, 'Paul Krause', 13, { account: { state: 'deleted', username: 'esommer', werkbank_role: null } }, 'done'),
  mk('Kim Nord', 'knord', 12, 'Tom Muster', 1, { account: { state: 'active', username: 'knord', werkbank_role: 'uhd' },
    devices: [{ id: 'd5', article: 'Funkgerät Leitstelle', serial_no: 'FG-3107', ticket: '', since: ago(420) }],
    tasks: [{ id: 'task-n1', number: 119, title: 'Zertifikat der Leitstellen-Anwendung erneuern', status: 'open', due_date: day(1) }] }, 'active', 'st3'),
];
OFF[1]!.note = 'Externer Dienstleister, Vertrag endet. Ticket SR-2026-2290.';

function openOf(inv: Inv): Pick<OffInventory, 'open' | 'open_total'> {
  const open: OffInventory['open'] = { devices: inv.devices.length, transponders: inv.transponders.length, tasks: inv.tasks.length, recurrences: inv.recurrences.length,
    docs: inv.docs.length, vault: inv.vault.count, deputy: inv.deputy.length, oncall: inv.oncall.length, mentor: inv.mentor.length, account: inv.account.state === 'active' ? 1 : 0 };
  for (const k of Object.keys(open) as (keyof typeof open)[]) if (!open[k]) delete open[k];
  return { open, open_total: Object.values(open).reduce((n, v) => n + (v ?? 0), 0) };
}
const view = (o: DemoOff, role: string, full = false): Offboarding => {
  const total = o.steps.length; const done = o.steps.filter((s) => s.done_at).length;
  const { steps, inv, ...rest } = o;
  const inventory = { ...inv, vault: { count: inv.vault.count, items: role === 'admin' ? inv.vault.items : null }, ...openOf(inv) };
  return { ...rest, total, done,
    phases: OFF_PHASES.map((p) => ({ phase: p, total: steps.filter((s) => s.phase === p).length, done: steps.filter((s) => s.phase === p && s.done_at).length })),
    open: o.status === 'active' ? openOf(inv).open : o.open_at_close,
    ...(full ? { steps: OFF_PHASES.flatMap((p) => steps.filter((s) => s.phase === p)), inventory: o.status === 'active' ? inventory : null,
      can: { tasks: role !== 'uhd', docs: role !== 'uhd', account: role === 'admin' && ctx.sites.includes('st1') } } : {}) };
};
const PEOPLE: { sub: string; username: string; name: string; werkbank_role: string | null; enabled: boolean; site?: string }[] = [
  { sub: 'p4', username: 'tmuster', name: 'Tom Muster', werkbank_role: 'admin', enabled: true, site: 'st3' },
  { sub: 'off-knord', username: 'knord', name: 'Kim Nord', werkbank_role: 'uhd', enabled: true, site: 'st3' },
  { sub: 'demo', username: 'mbeispiel', name: 'Max Beispiel', werkbank_role: 'admin', enabled: true },
  { sub: 'demo-Lara Muster', username: 'lmuster', name: 'Lara Muster', werkbank_role: 'admin', enabled: true },
  { sub: 'off-pkrause', username: 'pkrause', name: 'Paul Krause', werkbank_role: 'admin', enabled: true },
  { sub: 'demo-uhd', username: 'uhd.weber', name: 'Lena Weber', werkbank_role: 'uhd', enabled: true },
  { sub: 'kc-tneumann', username: 'tneumann', name: 'Tobias Neumann', werkbank_role: null, enabled: true },
];

export function demoOffboarding(method: string, path: string, query: URLSearchParams, body: unknown, role: string): unknown {
  const me = role === 'lead' ? 'Sabine Hoffmann' : role === 'uhd' ? 'Lena Weber' : ctx.name;
  const at = query.get('site') || ctx.sites[0]!;
  let m = /^\/api\/admin\/users\/(off-[^/]+)\/enabled$/.exec(path);
  if (m) { const o = OFF.find((x) => x.person_sub === m![1]); if (o) o.inv.account = { ...o.inv.account, state: 'disabled' }; return { ok: true, enabled: false }; }
  if (!path.startsWith('/api/offboarding')) return undefined;
  if (path === '/api/offboarding/people') {
    const q = (query.get('q') ?? '').toLowerCase();
    return { people: PEOPLE.filter((p) => ((at === 'st1' && !query.get('own')) || (p.site ?? 'st1') === at) && `${p.name} ${p.username}`.toLowerCase().includes(q)), error: null };
  }
  if (path === '/api/offboarding' && method === 'GET') {
    const st = query.get('status') ?? 'active';
    return demoAtSite(OFF, query.get('site')).filter((o) => (st === 'active' ? o.status === 'active' : o.status !== 'active'))
      .sort((a, b) => (st === 'active' ? a.last_day.localeCompare(b.last_day) : b.last_day.localeCompare(a.last_day))).map((o) => view(o, role));
  }
  if (path === '/api/offboarding' && method === 'POST') {
    const b = body as { person_name: string; person_sub: string | null; person_username: string; last_day: string; successor_sub: string | null; note: string; site_id?: string };
    const succ = PEOPLE.find((p) => p.sub === b.successor_sub);
    const o = mk(b.person_name, b.person_username, 0, succ?.name ?? '', 0, b.person_sub ? {} : { account: { state: 'none', username: null, werkbank_role: null } }, 'active', demoNewSite(b.site_id).site_id);
    Object.assign(o, { last_day: b.last_day, note: b.note, person_sub: b.person_sub, successor_sub: succ?.sub ?? null, created_by: me });
    OFF.unshift(o);
    return { id: o.id };
  }
  if (path === '/api/offboarding-template') {
    if (method === 'GET') return tpl[at] ? { ...tpl[at], custom: true } : { steps: DEFAULT_OFFBOARDING, custom: false };
    if (method === 'DELETE') delete tpl[at];
    else tpl[at] = { steps: (body as { steps: OffTemplateStep[] }).steps, updated_by: me, updated_at: new Date().toISOString() };
    return { ok: true };
  }
  m = /^\/api\/offboarding\/([^/]+)(?:\/(steps|status|transfer)(?:\/([^/]+))?)?$/.exec(path);
  if (!m) return undefined;
  const o = demoAtSite(OFF).find((x) => x.id === m![1]);
  if (!o) throw new Error('Nicht gefunden');
  const sub = m[2]; const sid = m[3];
  if (sub === 'steps') {
    if (!sid && method === 'POST') { o.steps.push({ id: `${o.id}-x${seq++}`, position: 9999, ...(body as OffTemplateStep), done_at: null, done_by: '' }); return { id: 'x' }; }
    const s = o.steps.find((x) => x.id === sid);
    if (!s) throw new Error('Nicht gefunden');
    if (method === 'DELETE') { o.steps.splice(o.steps.indexOf(s), 1); return { ok: true }; }
    const done = !!(body as { done: boolean }).done; s.done_at = done ? (s.done_at ?? new Date().toISOString()) : null; s.done_by = done ? (s.done_by || me) : '';
    return { ok: true };
  }
  if (sub === 'transfer') {
    const what = (body as { what: string[] }).what;
    const out = { tasks: 0, recurrences: 0, docs: 0 };
    if (what.includes('tasks')) { out.tasks = o.inv.tasks.length; o.inv.tasks = []; }
    if (what.includes('recurrences')) { out.recurrences = o.inv.recurrences.length; o.inv.recurrences = []; }
    if (what.includes('docs')) { out.docs = o.inv.docs.length; o.inv.docs = []; }
    return out;
  }
  if (sub === 'status') {
    const b = body as { status: Offboarding['status']; close_note: string };
    const open = { ...openOf(o.inv).open, ...(o.steps.some((s) => !s.done_at) ? { steps: o.steps.filter((s) => !s.done_at).length } : {}) };
    if (b.status === 'done' && Object.keys(open).length && (b.close_note ?? '').trim().length < 5) throw new Error('Es ist noch etwas offen. Zum Abschließen bitte begründen.');
    Object.assign(o, { status: b.status, close_note: b.status === 'active' ? '' : b.close_note ?? '', open_at_close: b.status === 'done' && Object.keys(open).length ? open : null,
      closed_by: b.status === 'active' ? '' : me, closed_at: b.status === 'active' ? null : new Date().toISOString() });
    return { ok: true };
  }
  if (method === 'GET') return view(o, role, true);
  if (method === 'PUT') {
    const b = body as { person_name: string; person_sub: string | null; person_username: string; last_day: string; successor_sub: string | null; note: string };
    const succ = PEOPLE.find((p) => p.sub === b.successor_sub);
    Object.assign(o, { person_name: b.person_name, person_sub: b.person_sub, person_username: b.person_username, last_day: b.last_day, note: b.note,
      successor_sub: succ?.sub ?? (b.successor_sub === o.successor_sub ? o.successor_sub : null), successor_name: succ?.name ?? (b.successor_sub === o.successor_sub ? o.successor_name : '') });
    return { ok: true };
  }
  if (method === 'DELETE') { OFF.splice(OFF.indexOf(o), 1); return { ok: true }; }
  return undefined;
}
