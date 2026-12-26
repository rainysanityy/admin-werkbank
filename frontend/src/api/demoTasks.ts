/** Demo-Modus: Beispielaufgaben (nur im Demo-Build geladen) */
import { demoRecurrenceOf } from './demoRecurring';
import { ctx, demoAtSite, demoNewSite } from './demoTaskSites';
import type { ProjectColor, TaskActivity, TaskChecklistItem, TaskColumn, TaskProject, TaskComment, TaskDetail, TaskItem, TaskPerson, TaskPriority, TaskStatus } from './types';

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const day = (d: number) => { const x = new Date(now + d * 86_400_000); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

export const DEMO_PEOPLE: TaskPerson[] = [
  { sub: 'u2', username: 'lmuster', name: 'Lara Muster', sites: ['st1', 'st2'] },
  { sub: 'demo', username: 'mbeispiel', name: 'Max Beispiel', sites: ['st1', 'st2'] },
  { sub: 'u3', username: 'tbeispiel', name: 'Tim Beispiel', sites: ['st1'] },
  { sub: 'p4', username: 'tmuster', name: 'Tom Muster', sites: ['st3'] },
];
const P = Object.fromEntries(DEMO_PEOPLE.map((p) => [p.sub, p]));
export const demoAssignees = (subs: string[]) => [...new Set(subs)].flatMap((s) => (P[s] ? [{ sub: s, name: P[s]!.name }] : []));
const names = (l: { name: string }[]) => l.map((p) => p.name).join(', ');
const HOSTS: Record<string, string> = { h1: 'srv-portal01', h4: 'srv-web02', h5: 'srv-backup01', h6: 'srv-db01', h9: 'srv-werkbank01', h3: 'dc01', h7: 'sw-core01', h31: 'nord-app01', h32: 'nord-file01' };
const MONS: Record<string, string> = { m3: 'Intranet', m6: 'Backup-Server SSH', m5: 'Domänencontroller LDAPS', m1: 'Service-Portal', m2: 'Keycloak Anmeldung', m7: 'Datenbank PostgreSQL', m31: 'Fachanwendung Leitstelle', m32: 'Dateiablage' };
/** Felder für mehrere Server/Monitore (erster Server = Bahn) */
export function demoLinks(hostIds: string[], monIds: string[]) {
  const hosts = [...new Set(hostIds)].map((id) => ({ id, name: HOSTS[id] ?? 'Server' }));
  const monitors = [...new Set(monIds)].map((id) => ({ id, name: MONS[id] ?? 'Monitor' }));
  return { host_ids: hosts.map((h) => h.id), monitor_ids: monitors.map((m) => m.id), hosts, monitors, host_id: hosts[0]?.id ?? null, host_name: hosts[0]?.name ?? null };
}
const arr = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

let COLS: TaskColumn[] = [
  { id: 'col-open', name: 'Offen', status: 'open', wip_limit: null, sort_order: 0 },
  { id: 'col-progress', name: 'In Arbeit', status: 'progress', wip_limit: 3, sort_order: 1 },
  { id: 'col-review', name: 'Review', status: 'progress', wip_limit: 2, sort_order: 2 },
  { id: 'col-waiting', name: 'Wartet', status: 'waiting', wip_limit: null, sort_order: 3 },
  { id: 'col-done', name: 'Erledigt', status: 'done', wip_limit: null, sort_order: 4 },
];
let colSeq = 0;
const firstCol = (status: TaskStatus) => COLS.find((c) => c.status === status)!;
const colIdx = (id: string) => COLS.findIndex((c) => c.id === id);

let PROJECTS: TaskProject[] = ([
  ['pj-backup', 'Backup-Härtung', 'blue', -12, 24, 'Restore-Tests, Offsite-Kopie, Überwachung der Borg-Jobs.'],
  ['pj-patch', 'Patchday Dezember', 'teal', -3, 9, 'Linux-Server in drei Wellen: Test → Fachanwendungen → Portal/Werkbank.'],
  ['pj-certs', 'Zertifikate erneuern', 'amber', -2, 21, 'Alle Zertifikate, die bis Ende Januar ablaufen.'],
  ['pj-keycloak', 'Keycloak 26.5', 'violet', null, null, 'Update der Anmeldung für Portal und Werkbank.'],
  ['pj-nord', 'Umzug Technikraum', 'green', -4, 18, 'Neuer Technikraum im Erdgeschoss der Außenstelle.', 'st3'],
] as [string, string, ProjectColor, number | null, number | null, string, string?][]).map(([id, name, color, a, b, description, site]) => ({
  ...demoNewSite(site ?? 'st1'), id, name, color, description, start_date: a === null ? null : day(a), end_date: b === null ? null : day(b), archived: false, version: 1,
  created_by: 'Max Beispiel', created_at: ago(60 * 24 * 10), updated_by: 'Max Beispiel', updated_at: ago(60 * 24 * 2),
  tasks_total: 0, tasks_done: 0, tasks_from: null, tasks_to: null,
}));
let pjSeq = 0;
const pjOf = (id: string | null | undefined) => PROJECTS.find((p) => p.id === id) ?? null;

interface Seed {
  site?: string;
  proj?: string; start?: number;
  col?: string;
  title: string; status: TaskStatus; priority?: TaskPriority; who?: string | string[]; due?: number | null; host?: string | string[]; mon?: string | string[]; labels?: string[]; ticket?: string;
  desc?: string; check?: [string, boolean][]; comments?: [string, string, number][]; created?: number; by?: string; doneAgo?: number;
}
const SEEDS: Seed[] = [
  { proj: 'pj-backup', start: -1, title: 'Backup-Server: SSH antwortet nicht – Ursache klären', status: 'progress', priority: 'urgent', who: ['demo', 'u2'], due: 0, host: 'h5', mon: 'm6', labels: ['Backup', 'Störung'],
    desc: 'Seit heute früh meldet die Uptime „Zeitüberschreitung (Port 22)“. Borg-Jobs der Nacht prüfen, ggf. iDRAC-Konsole nutzen.\nRunbook: https://wiki.example.local/backup/runbook',
    check: [['iDRAC-Konsole prüfen', true], ['Borg-Log der Nacht lesen', true], ['sshd neu starten bzw. Ursache beheben', false], ['Offsite-Sync nachholen', false]],
    comments: [['Lara Muster', 'Platte 3 meldet SMART-Fehler, Ersatz ist bestellt (SR-2026-0198).', 50], ['Max Beispiel', 'sshd hing nach dem Kernel-Update, Reboot ist für 12 Uhr angekündigt.', 12]], created: 70, by: 'Lara Muster' },
  { proj: 'pj-certs', start: 1, title: 'Zertifikat intranet.example.local erneuern', status: 'open', priority: 'high', who: 'u3', due: 6, host: 'h4', mon: 'm3', labels: ['Zertifikat'], ticket: 'SR-2026-0187',
    desc: 'Läuft in 9 Tagen ab. CSR mit SAN intranet.example.local und intranet erzeugen, bei der Issuing CA 02 einreichen, danach im Vault ablegen.',
    check: [['CSR erzeugen', false], ['Bei der CA einreichen', false], ['Im Vault ablegen und ausrollen', false]], created: 60 * 20, by: 'Max Beispiel' },
  { proj: 'pj-patch', start: -2, title: 'Patchday Dezember: Linux-Server', status: 'open', priority: 'normal', who: ['u2', 'u3', 'demo'], due: 3, host: ['h6', 'h1', 'h9'], mon: ['m7', 'm1', 'm2'], labels: ['Patchday'],
    desc: 'Reihenfolge: Test → Fachanwendungen → Portal/Werkbank. Wartungsfenster auf der Statusseite ankündigen.',
    check: [['srv-test01', true], ['srv-db01', false], ['srv-portal01', false], ['srv-werkbank01', false], ['Statusseite: Wartungshinweis', false]], created: 60 * 48, by: 'Lara Muster',
    comments: [['Tim Beispiel', 'Test lief sauber durch, keine Auffälligkeiten.', 60 * 3]] },
  { start: 4, title: 'Firewall-Regeln für das neue Drucker-VLAN 40 dokumentieren', status: 'waiting', priority: 'low', who: 'u3', due: 10, host: 'h7', labels: ['Netz', 'Doku'],
    desc: 'Warten auf die Freigabe vom Datenschutz.', created: 60 * 24 * 4, by: 'Tim Beispiel', comments: [['Tim Beispiel', 'Anfrage an den Datenschutz ist raus.', 60 * 24 * 2]] },
  { proj: 'pj-keycloak', start: 8, title: 'Keycloak auf 26.5 aktualisieren', status: 'open', priority: 'normal', due: 14, host: 'h1', labels: ['Update', 'Portal'], created: 60 * 24 * 2, by: 'Max Beispiel' },
  { proj: 'pj-certs', title: 'LDAPS-Zertifikat dc01: Kette mit neuer Zwischen-CA prüfen', status: 'waiting', priority: 'normal', who: 'demo', host: 'h3', mon: 'm5', labels: ['Zertifikat', 'AD'],
    desc: 'Dienstleister liefert die neue Zwischen-CA bis Freitag.', created: 60 * 24 * 6, by: 'Lara Muster' },
  { proj: 'pj-backup', start: -7, title: 'Restore-Test PostgreSQL (quartalsweise)', status: 'open', priority: 'high', who: 'demo', due: -2, host: 'h6', labels: ['Backup', 'BSI'],
    check: [['Dump vom Vortag auf srv-test01 einspielen', false], ['Stichprobe Fachanwendung', false], ['Ergebnis im Betriebshandbuch vermerken', false]], created: 60 * 24 * 12, by: 'Lara Muster' },
  { start: -3, title: 'Alte VPN-Konten deaktivieren (Austritte Q4)', status: 'progress', col: 'col-review', priority: 'normal', who: 'u2', due: 2, labels: ['Konten'], ticket: 'SR-2026-0171',
    check: [['Liste von der Personalabteilung', true], ['Konten sperren', true], ['Zertifikate widerrufen', false]], created: 60 * 24 * 3, by: 'Lara Muster' },
  { proj: 'pj-backup', start: -10, due: -8, title: 'Werkbank: Härtungsabweichung „Sicherheitsupdates“ beheben', status: 'done', priority: 'high', who: 'demo', host: 'h9', labels: ['BSI'], created: 60 * 24 * 2, by: 'Max Beispiel', doneAgo: 60 * 20 },
  { proj: 'pj-keycloak', title: 'Testinstanz Keycloak 26.5 aufsetzen', status: 'open', priority: 'normal', who: 'u3', start: 15, due: 19, host: 'h1', labels: ['Update'], created: 60 * 24, by: 'Max Beispiel' },
  { proj: 'pj-keycloak', title: 'Keycloak 26.5: Produktion umstellen', status: 'open', priority: 'high', who: ['demo', 'u3'], due: 24, labels: ['Update', 'Portal'], created: 60 * 24, by: 'Max Beispiel' },
  { proj: 'pj-patch', title: 'Patchday: Fachanwendungen (Welle 2)', status: 'open', priority: 'normal', who: 'u2', start: 4, due: 7, labels: ['Patchday'], created: 60 * 30, by: 'Lara Muster' },
  { proj: 'pj-certs', title: 'S/MIME-Zertifikate der Funktionspostfächer', status: 'open', priority: 'low', who: 'u3', start: 9, due: 18, labels: ['Zertifikat'], created: 60 * 50, by: 'Tim Beispiel' },
  { proj: 'pj-backup', title: 'Offsite-Kopie auf zweites Rechenzentrum', status: 'waiting', priority: 'normal', who: ['u2', 'demo'], start: 6, due: 20, labels: ['Backup'], created: 60 * 70, by: 'Lara Muster' },
  { title: 'Monitor für den neuen Mailserver anlegen', status: 'done', priority: 'low', who: 'u3', labels: ['Uptime'], created: 60 * 24 * 5, by: 'Tim Beispiel', doneAgo: 60 * 24 * 2 },
  { site: 'st2', title: 'Netzwerkdrucker im Nebenstandort erneuern', status: 'open', priority: 'normal', who: 'u2', due: 5, labels: ['Drucker'], created: 60 * 26, by: 'Lara Muster' },
  { site: 'st3', proj: 'pj-nord', start: -2, title: 'Dateiablage auf neues Gehäuse umziehen', status: 'progress', priority: 'high', who: 'p4', due: 4, host: 'h32', mon: 'm32', labels: ['Umzug'],
    desc: 'Vorher letzte Sicherung prüfen, Umzug außerhalb der Dienstzeit.', check: [['Sicherung prüfen', true], ['Gehäuse einbauen', false], ['Freigaben testen', false]], created: 60 * 30, by: 'Tom Muster' },
  { site: 'st3', proj: 'pj-nord', start: 5, title: 'Verkabelung Technikraum abnehmen', status: 'open', priority: 'normal', due: 9, labels: ['Umzug', 'Netz'], created: 60 * 40, by: 'Tom Muster' },
  { site: 'st3', title: 'Zertifikat der Leitstellen-Anwendung erneuern', status: 'open', priority: 'high', who: 'p4', due: 1, host: 'h31', mon: 'm31', labels: ['Zertifikat'], created: 60 * 8, by: 'Tom Muster' },
];

let seq = 0;
let TASKS: (TaskItem & { description: string; checklist: TaskChecklistItem[]; commentList: TaskComment[]; activity: TaskActivity[] })[] = SEEDS.map((s, i) => {
  const id = `t${i + 1}`;
  const assignees = demoAssignees(s.who ? [s.who].flat() : []);
  const who = assignees[0];
  const checklist = (s.check ?? []).map(([text, done], k) => ({ id: `${id}c${k}`, text, done, done_by: done ? (who?.name ?? 'Max Beispiel') : '', sort_order: k }));
  const commentList = (s.comments ?? []).map(([author_name, body, min], k) => ({ id: `${id}k${k}`, author_name, body, created_at: ago(min) }));
  const activity: TaskActivity[] = [{ id: `${id}a0`, actor_name: s.by ?? 'Max Beispiel', field: 'created', old_value: '', new_value: 'Offen', created_at: ago(s.created ?? 600) }];
  if (who) activity.push({ id: `${id}a1`, actor_name: s.by ?? 'Max Beispiel', field: 'assignee', old_value: '', new_value: names(assignees), created_at: ago((s.created ?? 600) - 1) });
  if (s.status !== 'open') activity.push({ id: `${id}a2`, actor_name: who?.name ?? 'Max Beispiel', field: 'status', old_value: 'Offen', new_value: ({ progress: 'In Arbeit', waiting: 'Wartet', done: 'Erledigt', open: 'Offen' })[s.status], created_at: ago(s.doneAgo ?? Math.max(5, (s.created ?? 600) / 2)) });
  return {
    ...demoNewSite(s.site ?? 'st1'), id, number: 101 + i, title: s.title, status: s.status, column_id: s.col ?? firstCol(s.status).id, project_id: s.proj ?? null, project_name: pjOf(s.proj)?.name ?? null, project_color: pjOf(s.proj)?.color ?? null,
    start_date: s.start === undefined ? null : day(s.start), priority: s.priority ?? 'normal',
    assignees, due_date: s.due === undefined || s.due === null ? null : day(s.due),
    ...demoLinks(s.host ? [s.host].flat() : [], s.mon ? [s.mon].flat() : []),
    labels: s.labels ?? [], ticket: s.ticket ?? '', sort_order: (i + 1) * 1024, version: 1,
    created_by: s.by ?? 'Max Beispiel', created_at: ago(s.created ?? 600), updated_by: s.by ?? 'Max Beispiel', updated_at: ago(Math.min(s.created ?? 600, (s.comments?.at(-1)?.[2] ?? 99999), s.doneAgo ?? 99999)),
    done_at: s.status === 'done' ? ago(s.doneAgo ?? 60) : null,
    comments: commentList.length, checklist_total: checklist.length, checklist_done: checklist.filter((c) => c.done).length,
    description: s.desc ?? '', checklist, commentList, activity,
  };
});
seq = TASKS.length;

const STATUS_DE: Record<TaskStatus, string> = { open: 'Offen', progress: 'In Arbeit', waiting: 'Wartet', done: 'Erledigt' };
const PRIO_DE: Record<TaskPriority, string> = { low: 'Niedrig', normal: 'Normal', high: 'Hoch', urgent: 'Dringend' };

function item(t: (typeof TASKS)[number]): TaskItem {
  const { description: _d, checklist, commentList, activity: _a, ...rest } = t;
  return { ...rest, ...demoRecurrenceOf(t.id), comments: commentList.length, checklist_total: checklist.length, checklist_done: checklist.filter((c) => c.done).length };
}
function detail(t: (typeof TASKS)[number]): TaskDetail {
  const { commentList, comments: _c, ...rest } = t;
  return { ...rest, ...demoRecurrenceOf(t.id), ...{ checklist_total: t.checklist.length, checklist_done: t.checklist.filter((c) => c.done).length }, created_by_sub: 'demo', comments: commentList };
}
const touch = (t: (typeof TASKS)[number]) => { t.updated_at = new Date().toISOString(); t.updated_by = ctx.name; t.version++; };
const log = (t: (typeof TASKS)[number], field: string, old_value: string, new_value: string) =>
  t.activity.push({ id: `${t.id}a${t.activity.length + 10}`, actor_name: ctx.name, field, old_value, new_value, created_at: new Date().toISOString() });

const assign = (t: (typeof TASKS)[number], subs: string[]) => {
  const next = demoAssignees(subs);
  if (next.length !== t.assignees.length || next.some((p) => !t.assignees.some((a) => a.sub === p.sub))) log(t, 'assignee', names(t.assignees), names(next));
  t.assignees = next;
};

export function demoTasks(method: string, path: string, query: URLSearchParams, body: unknown): unknown {
  const b = (body ?? {}) as Record<string, unknown>;
  if (path === '/api/tasks' && method === 'GET') {
    const done = query.get('done') ?? 'recent';
    return demoAtSite(TASKS, query.get('site')).filter((t) => (!query.get('host') || t.host_ids.includes(query.get('host')!)) && (!query.get('monitor') || t.monitor_ids.includes(query.get('monitor')!))
      && (done === 'all' || (done === 'none' ? t.status !== 'done' : t.status !== 'done' || Date.parse(t.done_at!) > now - 14 * 86_400_000)))
      .sort((a, b2) => colIdx(a.column_id) - colIdx(b2.column_id) || a.sort_order - b2.sort_order).map(item);
  }
  if (path === '/api/tasks/projects' && method === 'GET') {
    return demoAtSite(PROJECTS, query.get('site')).filter((p) => query.get('archived') === '1' || !p.archived).map((p) => {
      const list = TASKS.filter((t) => t.project_id === p.id);
      const dates = list.flatMap((t) => [t.start_date ?? t.due_date, t.due_date ?? t.start_date]).filter((x): x is string => !!x).sort();
      return { ...p, tasks_total: list.length, tasks_done: list.filter((t) => t.status === 'done').length, tasks_from: dates[0] ?? null, tasks_to: dates.at(-1) ?? null };
    });
  }
  if (path === '/api/tasks/projects' && method === 'POST') {
    const p: TaskProject = { ...demoNewSite(b['site_id']), id: `pj-n${++pjSeq}`, name: String(b['name']).trim(), description: String(b['description'] ?? ''), color: (b['color'] as ProjectColor) ?? 'indigo',
      start_date: (b['start_date'] as string) ?? null, end_date: (b['end_date'] as string) ?? null, archived: false, version: 1,
      created_by: ctx.name, created_at: new Date().toISOString(), updated_by: ctx.name, updated_at: new Date().toISOString(), tasks_total: 0, tasks_done: 0, tasks_from: null, tasks_to: null };
    PROJECTS.push(p); return p;
  }
  const pm = /^\/api\/tasks\/projects\/([^/]+)(\/shift)?$/.exec(path);
  if (pm) {
    const p = pjOf(pm[1]);
    if (!p) throw new Error('Nicht gefunden');
    if (method === 'DELETE') { PROJECTS = PROJECTS.filter((x) => x !== p); TASKS.forEach((t) => { if (t.project_id === p.id) Object.assign(t, { project_id: null, project_name: null, project_color: null }); }); return { ok: true }; }
    if (pm[2]) {
      const n = Number(b['days']);
      const sh = (x: string | null) => (x ? new Date(Date.parse(`${x}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10) : null);
      p.start_date = sh(p.start_date); p.end_date = sh(p.end_date); p.version++;
      const moved = TASKS.filter((t) => t.project_id === p.id && t.status !== 'done' && (t.start_date || t.due_date));
      moved.forEach((t) => { t.start_date = sh(t.start_date); t.due_date = sh(t.due_date); touch(t); });
      return { ...p, shifted_tasks: moved.length };
    }
    Object.assign(p, { name: b['name'], description: b['description'] ?? '', color: b['color'], start_date: b['start_date'] ?? null, end_date: b['end_date'] ?? null, archived: !!b['archived'] });
    p.version++;
    TASKS.forEach((t) => { if (t.project_id === p.id) Object.assign(t, { project_name: p.name, project_color: p.color }); });
    return p;
  }
  if (path === '/api/tasks/columns' && method === 'GET') return COLS;
  if (path === '/api/tasks/columns' && method === 'PUT') {
    const next = (b['columns'] as { id: string | null; name: string; status: TaskStatus; wip_limit: number | null }[]);
    const created = next.map((c, i): TaskColumn => ({ id: c.id ?? `col-n${++colSeq}`, name: c.name, status: c.status, wip_limit: c.wip_limit, sort_order: i }));
    for (const t of TASKS) {
      const keep = created.find((c) => c.id === t.column_id);
      const col = keep ?? created.find((c) => c.status === COLS.find((o) => o.id === t.column_id)!.status)!;
      t.column_id = col.id; t.status = col.status; t.done_at = col.status === 'done' ? t.done_at ?? new Date().toISOString() : null;
    }
    COLS = created;
    return COLS;
  }
  if (path === '/api/tasks/people') return DEMO_PEOPLE.map((p) => ({ ...p, sites: p.sites.filter((s) => ctx.sites.includes(s)) })).filter((p) => p.sites.length);
  if (path === '/api/tasks/labels') {
    const c = new Map<string, number>();
    demoAtSite(TASKS).forEach((t) => t.labels.forEach((l) => c.set(l, (c.get(l) ?? 0) + 1)));
    return [...c.entries()].sort((a, b2) => b2[1] - a[1] || a[0].localeCompare(b2[0])).map(([l]) => l);
  }
  if (path === '/api/tasks' && method === 'POST') {
    seq++;
    const col = b['column_id'] ? COLS.find((c) => c.id === b['column_id'])! : firstCol((b['status'] as TaskStatus) ?? 'open');
    const status = col.status;
    const t = {
      ...demoNewSite(b['site_id']), id: `t${seq}`, number: 100 + seq, title: String(b['title']).trim(), status, column_id: col.id,
      project_id: pjOf(b['project_id'] as string)?.id ?? null, project_name: pjOf(b['project_id'] as string)?.name ?? null, project_color: pjOf(b['project_id'] as string)?.color ?? null,
      start_date: (b['start_date'] as string) ?? null, priority: (b['priority'] as TaskPriority) ?? 'normal',
      assignees: demoAssignees(arr(b['assignee_subs'])), due_date: (b['due_date'] as string) ?? null,
      ...demoLinks(arr(b['host_ids']), arr(b['monitor_ids'])),
      labels: (b['labels'] as string[]) ?? [], ticket: (b['ticket'] as string) ?? '', sort_order: Math.min(0, ...TASKS.filter((x) => x.column_id === col.id).map((x) => x.sort_order)) - 1024, version: 1,
      created_by: ctx.name, created_at: new Date().toISOString(), updated_by: ctx.name, updated_at: new Date().toISOString(), done_at: status === 'done' ? new Date().toISOString() : null,
      comments: 0, checklist_total: 0, checklist_done: 0, description: (b['description'] as string) ?? '',
      checklist: ((b['checklist'] as string[]) ?? []).map((text, k) => ({ id: `t${seq}c${k}`, text, done: false, done_by: '', sort_order: k })),
      commentList: [], activity: [{ id: `t${seq}a0`, actor_name: ctx.name, field: 'created', old_value: '', new_value: col.name, created_at: new Date().toISOString() }],
    };
    TASKS.push(t);
    return item(t);
  }
  const m = /^\/api\/tasks\/([^/]+)(?:\/(move|schedule|comments|checklist)(?:\/([^/]+))?)?$/.exec(path);
  const t = m ? TASKS.find((x) => x.id === m[1]) : undefined;
  if (!m) return undefined;
  if (!t) throw new Error('Nicht gefunden');
  if (!m[2] && method === 'GET') return detail(t);
  if (!m[2] && method === 'DELETE') { TASKS = TASKS.filter((x) => x !== t); return { ok: true }; }
  if (!m[2] && method === 'PUT') {
    const col = b['column_id'] && b['column_id'] !== t.column_id ? COLS.find((c) => c.id === b['column_id'])! : b['status'] !== t.status ? firstCol(b['status'] as TaskStatus) : null;
    if (col) { b['status'] = col.status; if (col.status === t.status) log(t, 'column', COLS.find((c) => c.id === t.column_id)?.name ?? '', col.name); t.column_id = col.id; }
    if (b['status'] !== t.status) log(t, 'status', STATUS_DE[t.status], STATUS_DE[b['status'] as TaskStatus]);
    if (b['priority'] !== t.priority) log(t, 'priority', PRIO_DE[t.priority], PRIO_DE[b['priority'] as TaskPriority]);
    if (b['assignee_subs']) assign(t, arr(b['assignee_subs']));
    if ((b['due_date'] ?? null) !== t.due_date) log(t, 'due_date', t.due_date ?? '', (b['due_date'] as string) ?? '');
    if (b['description'] !== t.description) log(t, 'description', '', '');
    if (b['title'] !== t.title) log(t, 'title', t.title, String(b['title']));
    if (b['site_id'] && b['site_id'] !== t.site_id) { const n = demoNewSite(b['site_id']); log(t, 'site', t.site_name, n.site_name); Object.assign(t, n); }
    if ('project_id' in b && (b['project_id'] ?? null) !== t.project_id) {
      const np = pjOf(b['project_id'] as string); log(t, 'project', t.project_name ?? '', np?.name ?? '');
      Object.assign(t, { project_id: np?.id ?? null, project_name: np?.name ?? null, project_color: np?.color ?? null });
    }
    if ('start_date' in b && (b['start_date'] ?? null) !== t.start_date) { log(t, 'start_date', t.start_date ?? '', (b['start_date'] as string) ?? ''); t.start_date = (b['start_date'] as string) ?? null; }
    const nl = demoLinks(arr(b['host_ids']), arr(b['monitor_ids']));
    if (nl.host_ids.join() !== t.host_ids.join()) log(t, 'host', t.hosts.map((h) => h.name).join(', '), nl.hosts.map((h) => h.name).join(', '));
    if (nl.monitor_ids.join() !== t.monitor_ids.join()) log(t, 'monitor', t.monitors.map((h) => h.name).join(', '), nl.monitors.map((h) => h.name).join(', '));
    Object.assign(t, nl);
    Object.assign(t, { title: b['title'], description: b['description'], status: b['status'], priority: b['priority'], due_date: b['due_date'] ?? null,
      labels: b['labels'], ticket: b['ticket'] });
    t.done_at = t.status === 'done' ? t.done_at ?? new Date().toISOString() : null;
    touch(t); return item(t);
  }
  if (m[2] === 'schedule') {
    if ((b['start_date'] ?? null) !== t.start_date) log(t, 'start_date', t.start_date ?? '', (b['start_date'] as string) ?? '');
    if ((b['due_date'] ?? null) !== t.due_date) log(t, 'due_date', t.due_date ?? '', (b['due_date'] as string) ?? '');
    t.start_date = (b['start_date'] as string) ?? null; t.due_date = (b['due_date'] as string) ?? null; touch(t); return item(t);
  }
  if (m[2] === 'move') {
    const target = b['column_id'] ? COLS.find((c) => c.id === b['column_id'])! : firstCol(b['status'] as TaskStatus);
    const status = target.status;
    if (status !== t.status) log(t, 'status', STATUS_DE[t.status], STATUS_DE[status]);
    else if (target.id !== t.column_id) log(t, 'column', COLS.find((c) => c.id === t.column_id)?.name ?? '', target.name);
    const col = TASKS.filter((x) => x.column_id === target.id && x !== t).sort((a, c) => a.sort_order - c.sort_order);
    const i = b['before'] ? col.findIndex((x) => x.id === b['before']) : -1;
    t.sort_order = i < 0 ? (col.at(-1)?.sort_order ?? 0) + 1024 : ((col[i - 1]?.sort_order ?? col[i]!.sort_order - 2048) + col[i]!.sort_order) / 2;
    if (status !== t.status) t.done_at = status === 'done' ? new Date().toISOString() : null;
    t.status = status; t.column_id = target.id;
    if ('assignee_sub' in b) {
      const to = b['assignee_sub'] as string | null; const from = b['assignee_from'] as string | undefined;
      const cur = t.assignees.map((p) => p.sub);
      assign(t, !to ? [] : from && cur.includes(from) ? cur.map((x) => (x === from ? to : x)) : [...cur, to]);
    }
    if (b['priority']) { log(t, 'priority', PRIO_DE[t.priority], PRIO_DE[b['priority'] as TaskPriority]); t.priority = b['priority'] as TaskPriority; }
    if ('project_id' in b) { const np = pjOf(b['project_id'] as string); log(t, 'project', t.project_name ?? '', np?.name ?? ''); Object.assign(t, { project_id: np?.id ?? null, project_name: np?.name ?? null, project_color: np?.color ?? null }); }
    if ('host_id' in b) {
      const hid = (b['host_id'] as string) ?? null;
      const nl = demoLinks(hid ? [hid, ...t.host_ids.filter((x) => x !== hid)] : [], t.monitor_ids);
      log(t, 'host', t.hosts.map((h) => h.name).join(', '), nl.hosts.map((h) => h.name).join(', '));
      Object.assign(t, nl);
    }
    touch(t); return item(t);
  }
  if (m[2] === 'comments') { t.commentList.push({ id: `${t.id}k${t.commentList.length + 10}`, author_name: ctx.name, body: String(b['body']).trim(), created_at: new Date().toISOString() }); touch(t); return { ok: true }; }
  if (m[2] === 'checklist' && method === 'POST') { const c = { id: `${t.id}c${t.checklist.length + 10}`, text: String(b['text']).trim(), done: false, done_by: '', sort_order: t.checklist.length }; t.checklist.push(c); touch(t); return c; }
  if (m[2] === 'checklist' && method === 'PUT') { const c = t.checklist.find((x) => x.id === m[3])!; if (typeof b['done'] === 'boolean') { c.done = b['done']; c.done_by = c.done ? ctx.name : ''; } touch(t); return c; }
  if (m[2] === 'checklist' && method === 'DELETE') { t.checklist = t.checklist.filter((x) => x.id !== m[3]); touch(t); return { ok: true }; }
  return undefined;
}

export function demoHomeTasks() {
  const active = demoAtSite(TASKS).filter((t) => t.status !== 'done');
  const mine = active.filter((t) => t.assignees.some((p) => p.sub === ctx.sub))
    .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  return { items: mine.slice(0, 6).map(item), open: active.length, mine: mine.length,
    overdue: active.filter((t) => t.due_date && t.due_date < day(0)).length, unassigned: active.filter((t) => !t.assignees.length).length };
}
