/** Demo-Modus: Besprechungen und Anwesenheit & Vertretung (nur im Demo-Build geladen) */
import { ctx, demoAtSite, demoNewSite } from './demoTaskSites';
import { isAway } from '../util/presence';
import { normalizeSeries, seriesDays, seriesOn } from '../util/presenceSeries';
import { addDays } from '../util/recurrence';
import { demoTasks } from './demoTasks';
import type { CalEntry, CalKind, CalRepeat, Meeting, MeetingItem, MeetingParticipant, MeetingSummary, TaskItem } from './types';

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const day = (d: number) => { const x = new Date(now + d * 86_400_000); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const ME = { admin: 'Max Beispiel', lead: 'Sabine Hoffmann', uhd: 'Lena Weber', extern: 'Jan Kowalski (NordNetz GmbH)' } as Record<string, string>;
const SUB = { admin: 'demo', lead: 'demo-lead', uhd: 'demo-uhd', extern: 'demo-extern' } as Record<string, string>;

export const DEMO_MEETING_PEOPLE = [
  { sub: 'demo-lead', name: 'Sabine Hoffmann', role: 'lead' },
  { sub: 'demo', name: 'Max Beispiel', role: 'admin' },
  { sub: 'u2', name: 'Lara Muster', role: 'admin' },
  { sub: 'u3', name: 'Tim Beispiel', role: 'admin' },
  { sub: 'demo-uhd', name: 'Lena Weber', role: 'uhd' },
];
const NORD_PEOPLE = [{ sub: 'p4', name: 'Tom Muster', role: 'admin' }];
const peopleAt = (site: string | null) => ((site ?? ctx.sites[0]) === 'st1' ? DEMO_MEETING_PEOPLE : (site ?? ctx.sites[0]) === 'st3' ? NORD_PEOPLE : []);
const subOf = (name: string) => [...DEMO_MEETING_PEOPLE, ...NORD_PEOPLE].find((x) => x.name === name)?.sub ?? null;
const TASK_PEOPLE = DEMO_MEETING_PEOPLE.filter((p) => ['demo', 'u2', 'u3'].includes(p.sub));

type Stored = Omit<Meeting, 'present' | 'excused' | 'absent' | 'decisions' | 'tasks' | 'tasks_pending' | 'tasks_open' | 'can_reopen' | 'can_create_tasks'> & { created_by_sub: string };
let seq = 0;
const nid = () => `dm${++seq}`;
const p = (name: string, attendance: MeetingParticipant['attendance'], fn = '', sub: string | null = null): MeetingParticipant =>
  ({ id: nid(), name, person_sub: sub ?? subOf(name), function: fn, attendance });
const it = (kind: MeetingItem['kind'], text: string, owner = '', due: number | null = null, task_id: string | null = null): MeetingItem =>
  ({ id: nid(), kind, text, owner_name: owner, owner_sub: subOf(owner), due_date: due === null ? null : day(due), task_id });
const team = (a: MeetingParticipant['attendance'][]) => [
  p('Sabine Hoffmann', a[0]!, 'Abteilungsleitung'), p('Max Beispiel', a[1]!, 'Administration'), p('Lara Muster', a[2]!, 'Administration'),
  p('Tim Beispiel', a[3]!, 'Netzwerk'), p('Lena Weber', a[4]!, 'User-Help-Desk'), p('Jonas Klein', a[5]!, 'Haustechnik'),
];
const base = (o: Partial<Stored> & Pick<Stored, 'title' | 'meeting_date'>): Stored => ({
  id: nid(), site_id: 'st1', series: '', start_time: null, end_time: null, location: '', chair: '', minute_taker: '', agenda: '', notes: '', status: 'draft', finalized_at: null, finalized_by: '',
  version: 1, created_by: 'Sabine Hoffmann', created_by_sub: 'demo-lead', created_at: ago(60 * 24 * 3), updated_by: 'Sabine Hoffmann', updated_at: ago(30), participants: [], items: [], ...o,
});

let MEETINGS: Stored[] = [
  base({ title: 'Abteilungsrunde IT', series: 'Abteilungsrunde IT', meeting_date: day(0), start_time: '09:00', end_time: '10:00', location: 'Besprechungsraum 2.14',
    chair: 'Sabine Hoffmann', minute_taker: 'Max Beispiel',
    agenda: '1. Lage: Störungen, Tickets, Patchday\n2. Projekte: Backup-Härtung, Zertifikate\n3. Personal: Urlaubsplanung Jahreswechsel\n4. Verschiedenes',
    notes: 'Patchday lief ohne Ausfall. Backup-Restore-Test für srv-db01 steht noch aus.\nUrlaub über den Jahreswechsel abgestimmt, Rufbereitschaft siehe Anwesenheit.\nHaustechnik meldet Arbeiten an der USV im Serverraum am kommenden Dienstag.',
    participants: team(['present', 'present', 'present', 'excused', 'present', 'absent']),
    items: [
      it('decision', 'Patchday künftig immer am zweiten Dienstag im Monat, 18:00 Uhr.', 'Sabine Hoffmann'),
      it('decision', 'Zertifikate mit weniger als 30 Tagen Restlaufzeit werden in der Abteilungsrunde vorgestellt.'),
      it('task', 'Restore-Test srv-db01 durchführen und dokumentieren', 'Lara Muster', 5, 't1'),
      it('task', 'USV-Wartung mit Haustechnik abstimmen und Wartungsfenster eintragen', 'Tim Beispiel', 4),
      it('task', 'Vertretungsregel für die Rufbereitschaft im Wiki aktualisieren', 'Max Beispiel', 10),
      it('info', 'Neue Kollegin im User-Help-Desk ab 5. Januar.'),
    ] }),
  base({ title: 'Abteilungsrunde IT', series: 'Abteilungsrunde IT', meeting_date: day(-7), start_time: '09:00', end_time: '09:45', location: 'Besprechungsraum 2.14',
    chair: 'Sabine Hoffmann', minute_taker: 'Lara Muster', status: 'final', finalized_at: ago(60 * 24 * 7 - 120), finalized_by: 'Sabine Hoffmann', updated_at: ago(60 * 24 * 7 - 120),
    agenda: '1. Lage\n2. Patchday Dezember\n3. Verschiedenes', notes: 'Patchday in drei Wellen beschlossen.',
    participants: team(['present', 'present', 'present', 'present', 'excused', 'present']),
    items: [it('decision', 'Patchday Dezember in drei Wellen: Test, Fachanwendungen, Portal/Werkbank.', 'Max Beispiel'), it('task', 'Wellenplan für den Patchday erstellen', 'Max Beispiel', -2, 't2')] }),
  base({ title: 'Jour fixe Leitung', series: 'Jour fixe Leitung', meeting_date: day(4), start_time: '14:00', end_time: '14:30', location: 'Videokonferenz', chair: 'Sabine Hoffmann',
    agenda: '1. Haushalt 2027\n2. Stellenbesetzung User-Help-Desk\n3. Verschiedenes',
    participants: [p('Sabine Hoffmann', 'open', 'Abteilungsleitung'), p('Dr. Petra Lange', 'open', 'Referatsleitung'), p('Uwe Brandt', 'open', 'Haushalt')] }),
  base({ title: 'Jour fixe Leitung', series: 'Jour fixe Leitung', meeting_date: day(-3), start_time: '14:00', end_time: '14:30', location: 'Videokonferenz', chair: 'Sabine Hoffmann',
    minute_taker: 'Sabine Hoffmann', status: 'final', finalized_at: ago(60 * 24 * 3 - 60), finalized_by: 'Sabine Hoffmann',
    participants: [p('Sabine Hoffmann', 'present', 'Abteilungsleitung'), p('Dr. Petra Lange', 'present', 'Referatsleitung'), p('Uwe Brandt', 'excused', 'Haushalt')],
    items: [it('decision', 'Budget für zweiten Bastion-Host freigegeben.', 'Dr. Petra Lange'), it('info', 'Haushaltssperre ab 15.12. beachten.')] }),
  base({ title: 'Abteilungsrunde IT', series: 'Abteilungsrunde IT', meeting_date: day(-14), start_time: '09:00', end_time: '10:00', location: 'Besprechungsraum 2.14', chair: 'Sabine Hoffmann',
    status: 'final', finalized_at: ago(60 * 24 * 14), finalized_by: 'Sabine Hoffmann', participants: team(['present', 'present', 'excused', 'present', 'present', 'present']),
    items: [it('decision', 'Keycloak-Update auf 26.5 im Januar.')] }),
  base({ title: 'Runde Außenstelle Nord', series: 'Runde Außenstelle', site_id: 'st3', meeting_date: day(2), start_time: '10:00', end_time: '10:30', location: 'Leitstelle', chair: 'Tom Muster', created_by: 'Tom Muster', created_by_sub: 'p4',
    agenda: '1. Umzug Dateiablage\n2. Zertifikat Leitstellen-Anwendung', participants: [p('Tom Muster', 'open', 'Administration'), p('Kim Nord', 'open', 'Leitstelle')],
    items: [it('task', 'Termin für den Umzug der Dateiablage abstimmen', 'Tom Muster', 6)] }),
];

const taskOf = (id: string | null | undefined): TaskItem | null => {
  if (!id) return null;
  try { return (demoTasks('GET', `/api/tasks/${id}`, new URLSearchParams(), undefined) as TaskItem | undefined) ?? null; } catch { return null; }
};
const withTask = (i: MeetingItem): MeetingItem => {
  const t = taskOf(i.task_id);
  return { ...i, task_id: t ? i.task_id : null, task_number: t?.number ?? null, task_title: t?.title ?? null, task_status: t?.status ?? null, task_column: null, task_assignee: t?.assignee_name ?? null };
};
const summary = (m: Stored): MeetingSummary => {
  const items = m.items.map(withTask);
  return { ...m, site_name: demoNewSite(m.site_id).site_name, participants: m.participants.length, present: m.participants.filter((x) => x.attendance === 'present').length,
    excused: m.participants.filter((x) => x.attendance === 'excused').length, absent: m.participants.filter((x) => x.attendance === 'absent').length,
    decisions: items.filter((i) => i.kind === 'decision').length, tasks: items.filter((i) => i.kind === 'task').length,
    tasks_pending: items.filter((i) => i.kind === 'task' && !i.task_id).length, tasks_open: items.filter((i) => i.kind === 'task' && i.task_id && i.task_status !== 'done').length };
};
const detail = (m: Stored, role: string): Meeting => {
  const { created_by_sub, ...rest } = m;
  return { ...summary(m), ...rest, items: m.items.map(withTask), participants: m.participants, can_reopen: role === 'admin' || created_by_sub === SUB[role], can_create_tasks: role === 'admin' } as unknown as Meeting;
};
const byId = (id: string) => { const m = demoAtSite(MEETINGS).find((x) => x.id === id); if (!m) throw new Error('Nicht gefunden'); return m; };
const sorted = (site: string | null = null) => demoAtSite(MEETINGS, site).sort((a, b) => b.meeting_date.localeCompare(a.meeting_date) || (b.start_time ?? '').localeCompare(a.start_time ?? ''));
const err = (msg: string) => { throw new Error(msg); };

function toTasks(m: Stored, only: string | null, b: Record<string, unknown>) {
  const created: { item: string; task_id: string; number: number }[] = [];
  for (const i of m.items.filter((x) => x.kind === 'task' && !x.task_id && (!only || x.id === only))) {
    const assignee = b['assignee_sub'] !== undefined ? b['assignee_sub'] : TASK_PEOPLE.some((x) => x.sub === i.owner_sub) ? i.owner_sub : null;
    const t = demoTasks('POST', '/api/tasks', new URLSearchParams(), {
      title: i.text.split('\n')[0]!.slice(0, 200), priority: b['priority'] ?? 'normal', due_date: i.due_date, project_id: b['project_id'] ?? null, site_id: m.site_id, labels: ['Besprechung'], assignee_sub: assignee,
      description: `Aus der Besprechung „${m.title}“ vom ${m.meeting_date.split('-').reverse().join('.')}.\n\n${i.text}`,
    }) as TaskItem;
    i.task_id = t.id;
    created.push({ item: i.id!, task_id: t.id, number: t.number });
  }
  return created;
}

export function demoMeetings(method: string, path: string, query: URLSearchParams, body: unknown, role: string): unknown {
  const b = (body ?? {}) as Record<string, unknown>;
  if (path === '/api/meetings' && method === 'GET') {
    const q = (query.get('q') ?? '').toLowerCase();
    return sorted(query.get('site')).filter((m) => !q || [m.title, m.series, m.location, m.notes, m.agenda, ...m.items.map((i) => i.text), ...m.participants.map((x) => x.name)].some((s) => s.toLowerCase().includes(q))).map(summary);
  }
  if (path === '/api/meetings/meta') {
    return { series: [...new Set(sorted(query.get('site')).map((m) => m.series).filter(Boolean))], people: peopleAt(query.get('site')), can_create_tasks: role === 'admin', task_people: role !== 'admin' ? [] : (query.get('site') ?? ctx.sites[0]) === 'st1' ? TASK_PEOPLE : peopleAt(query.get('site')),
      projects: role === 'admin' && (query.get('site') ?? ctx.sites[0]) === 'st1' ? [{ id: 'pj-backup', name: 'Backup-Härtung', color: 'blue' }, { id: 'pj-patch', name: 'Patchday Dezember', color: 'teal' }] : [] };
  }
  if (path === '/api/meetings' && method === 'POST') {
    const m = base({ title: String(b['title']), meeting_date: String(b['meeting_date']), series: String(b['series'] ?? ''), start_time: (b['start_time'] as string) || null,
      end_time: (b['end_time'] as string) || null, location: String(b['location'] ?? ''), created_by: ME[role] ?? 'Max Beispiel', created_by_sub: SUB[role] ?? 'demo', created_at: new Date().toISOString(),
      updated_by: ME[role] ?? 'Max Beispiel', updated_at: new Date().toISOString() });
    const prev = b['follow_up_of'] ? byId(String(b['follow_up_of'])) : null;
    m.site_id = prev?.site_id ?? demoNewSite(b['site_id']).site_id;
    if (prev) {
      m.participants = prev.participants.map((x) => ({ ...x, id: nid(), attendance: 'open' }));
      m.items = prev.items.filter((i) => i.kind === 'task' && (!i.task_id || taskOf(i.task_id)?.status !== 'done')).map((i) => ({ ...i, id: nid() }));
      m.chair = prev.chair; m.minute_taker = prev.minute_taker; m.agenda = prev.agenda;
    }
    MEETINGS.push(m);
    return detail(m, role);
  }
  let x = /^\/api\/meetings\/([^/]+)$/.exec(path);
  if (x && method === 'GET') return detail(byId(x[1]!), role);
  if (x && method === 'PUT') {
    const m = byId(x[1]!);
    if (m.status === 'final') err('Die Besprechung ist abgeschlossen. Zum Ändern erst wieder öffnen.');
    const old = new Map(m.items.map((i) => [i.id, i.task_id]));
    Object.assign(m, { title: b['title'], series: b['series'] ?? '', meeting_date: b['meeting_date'], start_time: b['start_time'] ?? null, end_time: b['end_time'] ?? null,
      location: b['location'] ?? '', chair: b['chair'] ?? '', minute_taker: b['minute_taker'] ?? '', agenda: b['agenda'] ?? '', notes: b['notes'] ?? '',
      participants: ((b['participants'] as MeetingParticipant[]) ?? []).map((q) => ({ ...q, id: nid() })),
      items: ((b['items'] as MeetingItem[]) ?? []).map((i) => ({ ...i, id: i.id ?? nid(), task_id: i.kind === 'task' && i.id ? old.get(i.id) ?? null : null })),
      version: m.version + 1, updated_by: ME[role] ?? 'Max Beispiel', updated_at: new Date().toISOString() });
    return detail(m, role);
  }
  if (x && method === 'DELETE') { MEETINGS = MEETINGS.filter((m) => m.id !== x![1]); return { ok: true }; }
  x = /^\/api\/meetings\/([^/]+)\/(finalize|reopen)$/.exec(path);
  if (x) {
    const m = byId(x[1]!);
    if (x[2] === 'finalize') Object.assign(m, { status: 'final', finalized_at: new Date().toISOString(), finalized_by: ME[role] ?? 'Max Beispiel' });
    else Object.assign(m, { status: 'draft', finalized_at: null, finalized_by: '' });
    m.version++;
    return detail(m, role);
  }
  x = /^\/api\/meetings\/([^/]+)\/(?:items\/([^/]+)\/task|tasks)$/.exec(path);
  if (x && method === 'POST') {
    if (role !== 'admin') err('Aufgaben anlegen ist für Ihre Rolle nicht freigegeben (Seite Aufgaben: Bearbeiten).');
    const m = byId(x[1]!);
    const created = toTasks(m, x[2] ?? null, b);
    return { created, meeting: detail(m, role) };
  }
  return undefined;
}

// ---------------------------------------------------------------- Anwesenheit & Vertretung
let calSeq = 0;
const e = (kind: CalKind, person_name: string, from: number, to: number, o: Partial<CalEntry> = {}): CalEntry => ({
  id: `cal${++calSeq}`, site_id: 'st1', kind, label: '', away: false, person_name, person_sub: subOf(person_name), start_date: day(from), end_date: day(to),
  deputy_name: '', deputy_sub: null, contact: '', note: '', created_by: 'Sabine Hoffmann', created_at: ago(60 * 24 * 5), updated_by: 'Sabine Hoffmann', updated_at: ago(60 * 24 * 5), ...o,
});
let CAL: CalEntry[] = [
  e('rufbereitschaft', 'Tim Beispiel', -2, 4, { contact: 'Bereitschaftshandy 0170 1234567' }),
  e('rufbereitschaft', 'Lara Muster', 5, 11, { contact: 'Bereitschaftshandy 0170 1234567' }),
  e('rufbereitschaft', 'Max Beispiel', 12, 18, { contact: 'Bereitschaftshandy 0170 1234567' }),
  e('persoenlich', 'Lara Muster', 0, 2, { deputy_name: 'Max Beispiel', deputy_sub: 'demo', note: 'Übergabe liegt in der Doku' }),
  e('persoenlich', 'Max Beispiel', 6, 13, { deputy_name: 'Tim Beispiel', deputy_sub: 'u3', note: 'Jahreswechsel' }),
  e('persoenlich', 'Sabine Hoffmann', 7, 16, { deputy_name: 'Dr. Petra Lange' }),
  e('dienstlich', 'Tim Beispiel', 19, 21, { deputy_name: 'Lara Muster', deputy_sub: 'u2', note: 'Fortbildung Linux-Härtung' }),
  e('dienstlich', 'Sabine Hoffmann', -6, -5, { deputy_name: 'Max Beispiel', deputy_sub: 'demo', note: 'Dienstreise Berlin' }),
  e('mobil', 'Lena Weber', 0, 0, { note: 'ab 9 Uhr per Telefon erreichbar' }),
  e('mobil', 'Tim Beispiel', 1, 1),
  e('freitext', 'Jonas Klein', 0, 1, { label: 'Schulung', away: true, note: 'Brandschutz, ganztägig' }),
  e('freitext', 'Sabine Hoffmann', 0, 0, { label: 'Inventur', note: 'im Lager zu finden' }),
  e('freitext', 'Lena Weber', -9, -7, { label: 'Schulung', away: true, deputy_name: 'Jonas Klein' }),
  e('persoenlich', 'Lena Weber', 9, 10, { deputy_name: 'Jonas Klein' }),
  e('rufbereitschaft', 'Tom Muster', -1, 5, { site_id: 'st3', contact: 'Bereitschaftshandy Nord 0170 7654321', created_by: 'Tom Muster' }),
  e('mobil', 'Kim Nord', 0, 0, { site_id: 'st3', created_by: 'Tom Muster' }),
  e('persoenlich', 'Tom Muster', 6, 9, { site_id: 'st3', deputy_name: 'Kim Nord', created_by: 'Tom Muster' }),
];
/** Wiederkehrende Einträge: Regel und ausgefallene Termine; die Termine berechnet entriesIn() */
type Series = Omit<CalEntry, 'end_date' | 'series_id' | 'repeat' | 'warnings'> & CalRepeat;
const s = (kind: CalKind, person_name: string, weekdays: number[], every: number, from: number, o: Partial<Series> = {}): Series =>
  normalizeSeries<Series>({ ...e(kind, person_name, from, from), weekdays, every, end_date: null, skipped: [], ...o })!;
let SERIES: Series[] = [
  s('mobil', 'Tim Beispiel', [5], 1, -90, { note: 'Homeoffice' }),
  s('mobil', 'Jonas Klein', [5], 1, -60),
  s('mobil', 'Lena Weber', [2, 4], 2, -45),
  s('mobil', 'Kim Nord', [3], 1, -30, { site_id: 'st3', created_by: 'Tom Muster' }),
];
const entryOf = ({ weekdays, every, start_date, end_date, skipped, ...x }: Series, d: string): CalEntry =>
  ({ ...x, id: `${x.id}:${d}`, series_id: x.id, start_date: d, end_date: d, repeat: { weekdays, every, start_date, end_date, skipped } });
/** Einmalige Einträge und Termine der Reihen; ein einmaliger Eintrag derselben Person geht vor */
const entriesIn = (from: string, to: string): CalEntry[] => {
  const single = CAL.filter((x) => x.start_date <= to && x.end_date >= from);
  const duty = (x: { kind: CalKind }) => x.kind === 'rufbereitschaft';
  return [...single, ...SERIES.flatMap((r) => seriesDays(r, from, to)
    .filter((d) => !r.skipped.includes(d) && !single.some((x) => x.site_id === r.site_id && duty(x) === duty(r) && same(x, r) && x.start_date <= d && x.end_date >= d))
    .map((d) => entryOf(r, d)))];
};
const same = (a: { person_sub: string | null; person_name: string }, b: { person_sub: string | null; person_name: string }) =>
  (!!a.person_sub && a.person_sub === b.person_sub) || a.person_name.toLowerCase() === b.person_name.toLowerCase();
const dmy = (s: string) => s.split('-').reverse().join('.');

export function demoTeamCalendar(method: string, path: string, query: URLSearchParams, body: unknown, role: string): unknown {
  const b = (body ?? {}) as CalEntry;
  if (path === '/api/team-calendar' && method === 'GET') {
    const from = query.get('from') ?? day(-30); const to = query.get('to') ?? day(60);
    return demoAtSite(entriesIn(from, to), query.get('site')).sort((a, c) => a.start_date.localeCompare(c.start_date));
  }
  if (path === '/api/team-calendar/people') {
    const names = new Map<string, { sub: string | null; name: string }>(peopleAt(query.get('site')).map((x) => [x.name.toLowerCase(), { sub: x.sub, name: x.name }]));
    for (const x of demoAtSite([...CAL, ...SERIES], query.get('site'))) if (!names.has(x.person_name.toLowerCase())) names.set(x.person_name.toLowerCase(), { sub: null, name: x.person_name });
    return [...names.values()].sort((a, c) => a.name.localeCompare(c.name, 'de'));
  }
  /** Felder, die einmalige Einträge und Reihen gemeinsam haben */
  const common = () => {
    if (b.kind === 'freitext' && !b.label?.trim()) err('Bitte eine Bezeichnung für die Kategorie eingeben.');
    const away = isAway(b);
    return { kind: b.kind, person_name: b.person_name.trim(), person_sub: subOf(b.person_name.trim()), note: b.note ?? '',
      label: b.kind === 'freitext' ? b.label.trim() : '', away: b.kind === 'freitext' && b.away,
      deputy_name: away ? b.deputy_name ?? '' : '', deputy_sub: away ? b.deputy_sub ?? null : null, contact: b.kind === 'rufbereitschaft' ? b.contact ?? '' : '',
      updated_by: ME[role] ?? 'Max Beispiel', updated_at: new Date().toISOString() };
  };
  const save = (id: string | null, site?: string) => {
    if (b.end_date < b.start_date) err('Das Ende liegt vor dem Beginn.');
    const x: CalEntry = { ...(id ? CAL.find((c) => c.id === id)! : e(b.kind, b.person_name, 0, 0)), ...common(), start_date: b.start_date, end_date: b.end_date, id: id ?? `cal${++calSeq}`,
      site_id: site ?? (id ? CAL.find((c) => c.id === id)!.site_id : demoNewSite(b.site_id).site_id) };
    if (x.kind !== 'rufbereitschaft') {
      const clash = CAL.find((c) => c.id !== id && c.kind !== 'rufbereitschaft' && same(c, x) && c.start_date <= x.end_date && c.end_date >= x.start_date);
      if (clash) err(`Für ${x.person_name} gibt es in dieser Zeit schon einen Eintrag (${dmy(clash.start_date)} – ${dmy(clash.end_date)}).`);
    }
    const warnings: string[] = [];
    if (x.deputy_name) {
      const d = entriesIn(x.start_date, x.end_date).find((c) => isAway(c) && c.person_name.toLowerCase() === x.deputy_name.toLowerCase());
      if (d) warnings.push(`Die Vertretung ${x.deputy_name} ist in dieser Zeit selbst abwesend (${dmy(d.start_date)} – ${dmy(d.end_date)}).`);
    }
    CAL = [...CAL.filter((c) => c.id !== id), x];
    return { ...x, warnings };
  };
  if (path === '/api/team-calendar' && method === 'POST') return save(null);
  const sr = /^\/api\/team-calendar\/series(?:\/([^/]+)(?:\/days\/([^/]+))?)?$/.exec(path);
  if (sr) {
    const [, id, at] = sr;
    const old = id ? SERIES.find((c) => c.id === id) : undefined;
    if (id && !old) err('Nicht gefunden.');
    if (old && at) {
      if (method === 'PUT') { old.skipped = old.skipped.filter((d) => d !== at); return { ok: true }; }
      const r = method === 'POST' ? save(null, old.site_id) : { ok: true };
      old.skipped = [...old.skipped, at].sort();
      return r;
    }
    const cut = query.get('from');
    const split = old && cut && cut > old.start_date ? cut : null;
    const before = split ? { ...old!, end_date: addDays(split, -1), skipped: old!.skipped.filter((d) => d < split) } : null;
    if (method === 'DELETE') { SERIES = SERIES.flatMap((c) => (c.id !== id ? [c] : before ? [before] : [])); return { ok: true }; }
    const w = body as CalRepeat;
    if (!w.weekdays?.length) err('Bitte mindestens einen Wochentag wählen.');
    const next = normalizeSeries<Series>({ ...(old ?? e(b.kind, b.person_name, 0, 0)), ...common(), weekdays: w.weekdays, every: w.every, start_date: w.start_date, end_date: w.end_date,
      id: old && !split ? old.id : `cal${++calSeq}`, site_id: old?.site_id ?? demoNewSite(b.site_id).site_id, skipped: [] });
    if (!next) return err('In diesem Zeitraum liegt kein Termin.');
    next.skipped = (old?.skipped ?? []).filter((d) => seriesOn(next, d));
    const rest = [...SERIES.filter((c) => c.id !== id), ...(before ? [before] : [])];
    if (next.kind !== 'rufbereitschaft') for (const c of rest.filter((c2) => c2.kind !== 'rufbereitschaft' && c2.site_id === next.site_id && same(c2, next))) {
      const start = c.start_date > next.start_date ? c.start_date : next.start_date;
      const hit = seriesDays(c, start, addDays(start, 931)).find((d) => seriesOn(next, d));
      if (hit) err(`Für ${next.person_name} gibt es schon einen wiederkehrenden Eintrag, der auf dieselben Tage fällt (zuerst am ${dmy(hit)}).`);
    }
    SERIES = [...rest, next];
    const all = next.deputy_name ? entriesIn(day(0), day(366)) : [];
    const miss = all.filter((x) => x.series_id === next.id).find((x) => all.some((c) => isAway(c) && c.person_name.toLowerCase() === next.deputy_name.toLowerCase() && c.start_date <= x.start_date && c.end_date >= x.start_date));
    return { ...next, warnings: miss ? [`Die Vertretung ${next.deputy_name} ist an einem der Termine selbst abwesend (zuerst am ${dmy(miss.start_date)}).`] : [] };
  }
  const x = /^\/api\/team-calendar\/([^/]+)$/.exec(path);
  if (x && method === 'PUT') return save(x[1]!);
  if (x && method === 'DELETE') { CAL = CAL.filter((c) => c.id !== x[1]); return { ok: true }; }
  return undefined;
}
