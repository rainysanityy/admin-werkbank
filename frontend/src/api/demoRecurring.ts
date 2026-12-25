/** Demo-Modus: wiederkehrende Aufgaben (nur im Demo-Build geladen) */
import { demoLinks, demoTasks, DEMO_PEOPLE } from './demoTasks';
import { demoAtSite, demoNewSite } from './demoTaskSites';
import type { RecurrenceInput, TaskItem, TaskRecurrence } from './types';
import { describe, firstDue, nextAfter, upcoming, addDays } from '../util/recurrence';

const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const day = (d: number) => { const x = new Date(now + d * 86_400_000); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const today = day(0);
const name = (sub: string | null) => DEMO_PEOPLE.find((p) => p.sub === sub)?.name ?? null;

type Stored = Omit<TaskRecurrence, 'rule_text' | 'upcoming' | 'next_create' | 'assignee_name' | 'last_task_number' | 'last_task_status'>;
const base = (o: Partial<Stored> & Pick<Stored, 'id' | 'title' | 'freq'>): Stored => ({
  ...demoNewSite('st1'), description: '', priority: 'normal', assignee_sub: 'demo', host_ids: [], hosts: [], monitor_ids: [], monitors: [], project_id: null, project_name: null, project_color: null,
  labels: [], checklist: [], every: 1, weekday: null, month_day: null, month_week: null, month: null, lead_days: 3, skip_if_open: true, active: true,
  next_due: today, last_task_id: null, last_run_at: null, created_count: 0, skipped_count: 0, last_skipped_due: null, version: 1,
  created_by_sub: 'demo', created_by: 'Max Beispiel', created_at: ago(60 * 24 * 90), updated_by: 'Max Beispiel', updated_at: ago(60 * 24 * 20), ...o,
});
const rec = (r: Stored) => ({ ...r, next_due: firstDue(r, today) });

let RULES: Stored[] = [
  rec(base({ id: 'rc1', title: 'Zertifikate prüfen (Ablauf in den nächsten 60 Tagen)', freq: 'monthly', month_day: 1, priority: 'high', labels: ['Zertifikate'],
    checklist: ['Zertifikats-Ablauf ansehen (Werkzeuge)', 'Vault-Hygiene prüfen', 'Verlängerungen beantragen', 'Neue Zertifikate im Vault ablegen und ausrollen'],
    created_count: 11, last_run_at: ago(60 * 24 * 20), last_task_id: 't2' })),
  rec(base({ id: 'rc2', title: 'Restore-Test PostgreSQL', freq: 'quarterly', month_day: 15, lead_days: 7, priority: 'high', labels: ['Backup', 'BSI'], host_ids: ['h6', 'h5'], hosts: [{ id: 'h6', name: 'srv-db01' }, { id: 'h5', name: 'srv-backup01' }],
    project_id: 'pj-backup', project_name: 'Backup-Härtung', project_color: 'blue', checklist: ['Dump vom Vortag auf srv-test01 einspielen', 'Stichprobe Fachanwendung', 'Ergebnis im Betriebshandbuch vermerken'],
    created_count: 4, skipped_count: 1, last_skipped_due: day(-95), last_run_at: ago(60 * 24 * 12), last_task_id: 't7' })),
  rec(base({ id: 'rc3', title: 'Patchday vorbereiten und durchführen', freq: 'monthly', month_week: 2, weekday: 2, lead_days: 2, assignee_sub: 'u2', priority: 'high', labels: ['Patchday'],
    checklist: ['Patch-Stand ansehen (Sicherheit)', 'Wartungsfenster eintragen', 'Testsysteme patchen', 'Produktion patchen', 'Neustarts und Monitore prüfen'], created_count: 8, last_run_at: ago(60 * 24 * 9), last_task_id: 't3' })),
  rec(base({ id: 'rc4', title: 'Härtungsbericht aller Server durchsehen', freq: 'weekly', weekday: 1, lead_days: 0, assignee_sub: 'u3', labels: ['Sicherheit'], created_count: 23, last_run_at: ago(60 * 24 * 4) })),
  rec(base({ id: 'rc5', title: 'Zugriffsprüfung (Rezertifizierung der Konten und Rollen)', freq: 'quarterly', month_day: 1, lead_days: 7, assignee_sub: null, labels: ['Sicherheit'], created_count: 3 })),
  rec(base({ id: 'rc6', title: 'Notfallhandbuch und Alarmierungsliste prüfen', freq: 'yearly', month: 1, month_day: 15, lead_days: 14, labels: ['Doku'], active: false, created_count: 1 })),
  rec(base({ ...demoNewSite('st3'), id: 'rc7', title: 'Bandsicherung ins Außenlager bringen', freq: 'weekly', weekday: 5, lead_days: 1, assignee_sub: 'p4', labels: ['Backup'], created_count: 6, last_run_at: ago(60 * 24 * 5), created_by_sub: 'p4', created_by: 'Tom Muster' })),
];
let seq = 10;

const taskOf = (id: string | null) => {
  if (!id) return null;
  try { return demoTasks('GET', `/api/tasks/${id}`, new URLSearchParams(), undefined) as TaskItem; } catch { return null; }
};
const view = (r: Stored): TaskRecurrence => {
  const t = taskOf(r.last_task_id);
  const l = demoLinks(r.host_ids ?? [], r.monitor_ids ?? []);
  return { ...r, hosts: l.hosts, monitors: l.monitors, assignee_name: name(r.assignee_sub), rule_text: describe(r), upcoming: upcoming(r, r.next_due, 4), next_create: addDays(r.next_due, -r.lead_days),
    last_task_number: t?.number ?? null, last_task_status: t?.status ?? null };
};
/** Für die Aufgaben-Karten: welche Demo-Aufgabe aus welcher Regel stammt */
export const demoRecurrenceOf = (taskId: string) => { const r = RULES.find((x) => x.last_task_id === taskId); return r ? { recurrence_id: r.id, recurrence_title: r.title } : {}; };
export const demoRecurringSoon = () => demoAtSite(RULES).filter((r) => r.active && r.next_due <= day(14)).sort((a, b) => a.next_due.localeCompare(b.next_due)).slice(0, 5)
  .map((r) => ({ id: r.id, title: r.title, next_due: r.next_due }));

export function demoRecurrences(method: string, path: string, body: unknown, site?: string | null): unknown {
  const b = (body ?? {}) as RecurrenceInput & { version?: number };
  if (path === '/api/tasks/recurrences' && method === 'GET') return demoAtSite(RULES, site).sort((a, c) => Number(c.active) - Number(a.active) || a.next_due.localeCompare(c.next_due)).map(view);
  if (path === '/api/tasks/recurrences' && method === 'POST') {
    const r = base({ ...b, ...demoNewSite(b.site_id), id: `rc${++seq}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString() } as unknown as Stored);
    r.next_due = firstDue(r, b.start_from ?? today);
    RULES.push(r);
    return view(r);
  }
  const m = /^\/api\/tasks\/recurrences\/([^/]+)(\/run)?$/.exec(path);
  if (!m) return undefined;
  const r = RULES.find((x) => x.id === m[1]);
  if (!r) throw new Error('Nicht gefunden');
  if (method === 'DELETE') { RULES = RULES.filter((x) => x !== r); return { ok: true }; }
  if (m[2]) {
    const t = demoTasks('POST', '/api/tasks', new URLSearchParams(), { site_id: r.site_id, title: r.title, description: r.description, priority: r.priority, assignee_sub: r.assignee_sub, due_date: r.next_due,
      host_ids: r.host_ids, monitor_ids: r.monitor_ids, project_id: r.project_id, labels: r.labels, checklist: r.checklist, status: 'open' }) as TaskItem;
    const due = r.next_due;
    Object.assign(r, { last_task_id: t.id, created_count: r.created_count + 1, last_run_at: new Date().toISOString(), next_due: nextAfter(r, r.next_due), version: r.version + 1 });
    return { task_id: t.id, number: t.number, due };
  }
  const { start_from, version: _v, ...rest } = b;
  const ruleChanged = ['freq', 'every', 'weekday', 'month_day', 'month_week', 'month'].some((k) => (rest as unknown as Record<string, unknown>)[k] !== (r as unknown as Record<string, unknown>)[k]);
  const reactivated = rest.active && !r.active;
  Object.assign(r, rest, demoNewSite(rest.site_id ?? r.site_id), { version: r.version + 1, updated_at: new Date().toISOString() });
  if (ruleChanged || start_from || reactivated) r.next_due = firstDue(r, start_from ?? today);
  return view(r);
}
