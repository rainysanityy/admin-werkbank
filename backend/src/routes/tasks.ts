/**
 * Aufgaben (nur Admins): Kanban mit eigenen Spalten (WIP-Limit), Bahnen, Liste, Projekte mit Zeitstrahl, Zuständigen, Fälligkeit, Priorität, Checkliste,
 * Kommentaren und Verlauf. Verknüpfung mit mehreren Servern (hosts) und Monitoren (erster Server = Bahn auf dem Board).
 *
 * Sicherheit:
 *  - Nur Rolle Admin (UHD-Positivliste in auth.ts enthält /api/tasks nicht → Default-Deny).
 *  - Alle Eingaben über Zod mit Längengrenzen und Steuerzeichen-Bereinigung; Ausgabe im Browser nur als Text.
 *  - Optimistisches Sperren (version) gegen versehentliches Überschreiben.
 *  - Jede Änderung im Protokoll (ohne Beschreibungs- und Kommentartext) und im Verlauf der Aufgabe.
 *  - Kommentare und Verlauf sind append-only (Datenbankrechte).
 */
import type { PageAccess } from '../pageAccess.js';
import { requireAdmin } from '../toolAccess.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser, type AuthUser } from '../auth.js';
import type { DbClient } from '../db.js';
import { withTx } from '../db.js';
import { notify, notifySite } from '../notify.js';
import { assignedSites, personAtSite, personSees, viewLimited, requireSite, siteForNew, siteScope, visibleSites } from '../sites.js';
import { conflict, HttpError, likeEscape, line, notFound, text, uuid } from '../util.js';
import { mayLink, sameSite, siteHidden, SITES_ON } from '../sitesSwitch.js';

export const TASK_STATUS = ['open', 'progress', 'waiting', 'done'] as const;
export const TASK_PRIORITY = ['low', 'normal', 'high', 'urgent'] as const;
export type TaskStatus = (typeof TASK_STATUS)[number];
export type TaskPriority = (typeof TASK_PRIORITY)[number];

export const STATUS_LABEL: Record<TaskStatus, string> = { open: 'Offen', progress: 'In Arbeit', waiting: 'Wartet', done: 'Erledigt' };
export const PRIORITY_LABEL: Record<TaskPriority, string> = { low: 'Niedrig', normal: 'Normal', high: 'Hoch', urgent: 'Dringend' };

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT').refine((s) => !Number.isNaN(Date.parse(s)), 'Ungültiges Datum');
const label = line(1, 30).refine((s) => !/[,;]/.test(s), 'Schlagworte ohne Komma oder Semikolon');

/** Höchstens so viele Server, Monitore bzw. Zuständige je Aufgabe */
export const MAX_LINKS = 20;
/** Zuständige (sub), Reihenfolge wie gewählt, ohne Doppelte */
export const assigneeSubs = z.array(z.string().min(1).max(100)).max(MAX_LINKS).transform((l) => [...new Set(l)]);
const taskBody = z.object({
  title: line(1, 200),
  description: text(0, 10_000).default(''),
  status: z.enum(TASK_STATUS).default('open'),
  priority: z.enum(TASK_PRIORITY).default('normal'),
  assignee_subs: assigneeSubs.default([]),
  due_date: isoDate.nullable().default(null),
  host_ids: z.array(uuid).max(MAX_LINKS).default([]),
  monitor_ids: z.array(uuid).max(MAX_LINKS).default([]),
  labels: z.array(label).max(8).default([]),
  ticket: line(0, 60).default(''),
  /** Kanban-Spalte; ohne Angabe die erste Spalte des Status. Mit Angabe folgt der Status der Spalte. */
  column_id: uuid.nullable().optional(),
  /** Projekt und Startdatum (Zeitstrahl); fehlt das Feld beim Bearbeiten, bleibt der Wert */
  project_id: uuid.nullable().optional(),
  start_date: isoDate.nullable().optional(),
  /** Dienststelle: neu ohne Angabe die erste eigene; beim Bearbeiten ohne Angabe wie bisher */
  site_id: uuid.optional(),
});
const createBody = taskBody.extend({ checklist: z.array(line(1, 300)).max(30).default([]) });
/** Fehlt assignee_subs beim Bearbeiten (z. B. noch offene ältere Oberfläche), bleiben die Zuständigen */
const updateBody = taskBody.extend({ assignee_subs: assigneeSubs.optional(), version: z.number().int().min(1) });
/** Verschieben auf dem Board: Ziel-Spalte (oder nur Status = erste Spalte des Status), optional die Bahn (Zuständig, Priorität, Server) */
const moveBody = z.object({
  column_id: uuid.optional(),
  status: z.enum(TASK_STATUS).optional(),
  before: uuid.nullable().default(null),
  /** Bahn der Person: ersetzt assignee_from (Bahn, aus der die Karte kommt), sonst kommt sie dazu; null = niemand mehr zuständig */
  assignee_sub: z.string().min(1).max(100).nullable().optional(),
  assignee_from: z.string().min(1).max(100).optional(),
  priority: z.enum(TASK_PRIORITY).optional(),
  host_id: uuid.nullable().optional(),
  project_id: uuid.nullable().optional(),
}).refine((b) => b.column_id || b.status, 'Spalte fehlt');
export const PROJECT_COLORS = ['indigo', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'violet', 'slate'] as const;
const projectBody = z.object({
  name: line(1, 80),
  description: text(0, 2000).default(''),
  color: z.enum(PROJECT_COLORS).default('indigo'),
  start_date: isoDate.nullable().default(null),
  end_date: isoDate.nullable().default(null),
  archived: z.boolean().default(false),
});
const scheduleBody = z.object({ start_date: isoDate.nullable(), due_date: isoDate.nullable() });
/** Startdatum darf nicht nach dem Enddatum liegen */
export function checkDates(start: string | null | undefined, end: string | null | undefined, what = 'Der Start'): void {
  if (start && end && start > end) throw new HttpError(400, `${what} liegt nach dem Ende.`, 'task_dates');
}
const columnsBody = z.object({
  columns: z.array(z.object({
    id: uuid.nullable().default(null),
    name: line(1, 40),
    status: z.enum(TASK_STATUS),
    wip_limit: z.number().int().min(1).max(99).nullable().default(null),
  })).min(TASK_STATUS.length).max(12),
});
export const MAX_COLUMNS = 12;

export interface TaskColumn { id: string; name: string; status: TaskStatus; wip_limit: number | null; sort_order: number }

/**
 * Prüft eine neue Spalten-Einstellung: jeder Status braucht mindestens eine Spalte (sonst wüsste z. B. „Erledigt“ im
 * Detail nicht, wohin), Namen eindeutig. Gibt für gelöschte Spalten die Ziel-Spalte zurück (erste verbleibende Spalte
 * mit demselben Status, bei neuen Spalten über ihren Index).
 */
export function planColumns(current: { id: string; status: TaskStatus }[], next: { id: string | null; name: string; status: TaskStatus }[]):
  { missing: TaskStatus[]; duplicate: string | null; unknown: string | null; moves: { from: string; toIndex: number }[] } {
  const missing = TASK_STATUS.filter((s) => !next.some((c) => c.status === s));
  const seen = new Set<string>();
  let duplicate: string | null = null;
  for (const c of next) { const k = c.name.trim().toLowerCase(); if (seen.has(k)) duplicate ??= c.name; seen.add(k); }
  const known = new Set(current.map((c) => c.id));
  const unknown = next.find((c) => c.id && !known.has(c.id))?.id ?? null;
  const kept = new Set(next.map((c) => c.id).filter(Boolean));
  const moves = current.filter((c) => !kept.has(c.id)).map((c) => ({ from: c.id, toIndex: next.findIndex((n) => n.status === c.status) }));
  return { missing, duplicate, unknown, moves };
}
const listQuery = z.object({
  q: line(0, 100).default(''),
  status: z.enum(TASK_STATUS).optional(),
  assignee: z.union([z.literal('me'), z.literal('none'), z.string().min(1).max(100)]).optional(),
  priority: z.enum(TASK_PRIORITY).optional(),
  label: line(1, 30).optional(),
  host: uuid.optional(),
  monitor: uuid.optional(),
  project: z.union([z.literal('none'), uuid]).optional(),
  /** Erledigte älter als 14 Tage ausblenden (Board) – „all“ zeigt alles */
  done: z.enum(['recent', 'all', 'none']).default('recent'),
});

export type Assignee = { sub: string; username: string; name: string };
export type TaskRow = Omit<z.infer<typeof taskBody>, 'assignee_subs'> & { assignees: { sub: string; name: string }[] };
type Named = { id: string; name: string }[];
/** Für den Verlauf: Namen der verknüpften Server/Monitore */
type TaskNames = { hosts?: Named; monitors?: Named; project_name?: string | null; site_name?: string };
const joinNames = (l: Named | undefined) => (l ?? []).map((x) => x.name).join(', ');
export const peopleNames = (l: { name: string }[]) => l.map((x) => x.name).join(', ');
/** Dieselben Personen, gleich in welcher Reihenfolge */
const samePeople = (a: { sub: string }[], b: { sub: string }[]) => a.length === b.length && a.every((x) => b.some((y) => y.sub === x.sub));
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Doppelte entfernen, Reihenfolge behalten */
export function uniqueIds(ids: string[]): string[] {
  return [...new Set(ids.map((x) => x.toLowerCase()))];
}

/** Eindeutige, sortierte Schlagworte (Groß-/Kleinschreibung zählt nicht doppelt) */
export function normalizeLabels(labels: string[]): string[] {
  const seen = new Map<string, string>();
  for (const l of labels) { const k = l.toLowerCase(); if (!seen.has(k)) seen.set(k, l); }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'de'));
}

const short = (v: string) => (v.length > 300 ? `${v.slice(0, 299)}…` : v);

/** Verlaufseinträge für die geänderten Felder (Beschreibung nur als „geändert“, ohne Inhalt) */
export function diffTask(
  before: TaskRow & TaskNames,
  after: TaskRow & TaskNames,
): { field: string; old_value: string; new_value: string }[] {
  const out: { field: string; old_value: string; new_value: string }[] = [];
  const add = (field: string, o: string, n: string) => { if (o !== n) out.push({ field, old_value: short(o), new_value: short(n) }); };
  add('title', before.title, after.title);
  if (before.description !== after.description) out.push({ field: 'description', old_value: '', new_value: '' });
  add('status', STATUS_LABEL[before.status], STATUS_LABEL[after.status]);
  add('priority', PRIORITY_LABEL[before.priority], PRIORITY_LABEL[after.priority]);
  if (!samePeople(before.assignees, after.assignees)) out.push({ field: 'assignee', old_value: short(peopleNames(before.assignees)), new_value: short(peopleNames(after.assignees)) });
  add('start_date', before.start_date ?? '', after.start_date ?? '');
  add('due_date', before.due_date ?? '', after.due_date ?? '');
  if ((before.project_id ?? '') !== (after.project_id ?? '')) out.push({ field: 'project', old_value: short(before.project_name ?? ''), new_value: short(after.project_name ?? '') });
  if (!sameIds(before.host_ids, after.host_ids)) out.push({ field: 'host', old_value: short(joinNames(before.hosts)), new_value: short(joinNames(after.hosts)) });
  if (!sameIds(before.monitor_ids, after.monitor_ids)) out.push({ field: 'monitor', old_value: short(joinNames(before.monitors)), new_value: short(joinNames(after.monitors)) });
  add('labels', before.labels.join(', '), after.labels.join(', '));
  add('ticket', before.ticket, after.ticket);
  add('site', before.site_name ?? '', after.site_name ?? '');
  return out;
}

/** Zuständige nach dem Ablegen in der Bahn einer Person: sie ersetzt die Person, aus deren Bahn die Karte kommt, die übrigen bleiben */
export function laneAssignees(before: string[], to: string | null, from?: string): string[] {
  if (to === null) return [];
  const out = from && before.includes(from) ? before.map((s) => (s === from ? to : s)) : [...before, to];
  return [...new Set(out)];
}

/** Sortierwert zwischen zwei Nachbarn (Board-Spalte); null = Rand */
export function sortBetween(prev: number | null, next: number | null): number {
  if (prev === null && next === null) return 1024;
  if (prev === null) return next! - 1024;
  if (next === null) return prev + 1024;
  return (prev + next) / 2;
}

/** Hinweisstufe für Fälligkeiten: überfällig, heute, morgen – sonst null */
export function dueStep(days: number): 'overdue' | 'today' | 'tomorrow' | null {
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return null;
}

/** Verknüpfte Server und Monitore nur zeigen, wenn sie zur selben Dienststelle gehören (ein Server kann umgezogen sein); die Haupt-Dienststelle darf auf alle verweisen. viewer = Parameter mit der sub: was ihr verborgen bleibt, fehlt. */
const linkOk = (row: string, x: string, viewer: string) => `(${mayLink(`${row}.site_id`, `${x}.site_id`)} AND NOT ${siteHidden(viewer, `${x}.site_id`)})`;
/** host_ids, monitor_ids (nur die sichtbaren) und ihre Namen in der gewählten Reihenfolge; row = Alias von tasks bzw. task_recurrences */
export const linkSql = (row: string, viewer: string) => `
    ARRAY(SELECT h.id FROM unnest(${row}.host_ids) WITH ORDINALITY x(id, n) JOIN hosts h ON h.id = x.id AND ${linkOk(row, 'h', viewer)} ORDER BY x.n) AS host_ids,
    ARRAY(SELECT m.id FROM unnest(${row}.monitor_ids) WITH ORDINALITY x(id, n) JOIN monitors m ON m.id = x.id AND ${linkOk(row, 'm', viewer)} ORDER BY x.n) AS monitor_ids,
    COALESCE((SELECT json_agg(json_build_object('id', h.id, 'name', h.hostname) ORDER BY x.n)
                FROM unnest(${row}.host_ids) WITH ORDINALITY x(id, n) JOIN hosts h ON h.id = x.id AND ${linkOk(row, 'h', viewer)}), '[]') AS hosts,
    COALESCE((SELECT json_agg(json_build_object('id', m.id, 'name', m.name) ORDER BY x.n)
                FROM unnest(${row}.monitor_ids) WITH ORDINALITY x(id, n) JOIN monitors m ON m.id = x.id AND ${linkOk(row, 'm', viewer)}), '[]') AS monitors`;

/** SQL: ist die Person (sub) für die Aufgabe zuständig? */
export const isAssigned = (task: string, sub: string) => `EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = ${task}.id AND ta.sub = ${sub})`;
/** SQL: hat die Aufgabe keine Zuständigen? */
export const noAssignee = (task: string) => `NOT EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = ${task}.id)`;
/** SQL: Namen der Zuständigen als Text („Anna, Ben“), ohne Zuständige leer */
export const assigneeNamesSql = (task: string) => `COALESCE((SELECT string_agg(ta.name, ', ' ORDER BY ta.position) FROM task_assignees ta WHERE ta.task_id = ${task}.id), '')`;

/** viewer = Platzhalter mit der sub der lesenden Person; NULL = ungefiltert, nur für die interne Bearbeitung */
const listSql = (viewer: string) => `SELECT t.id, t.number, t.title, t.status, t.column_id, t.priority,
    COALESCE((SELECT json_agg(json_build_object('sub', ta.sub, 'name', ta.name) ORDER BY ta.position) FROM task_assignees ta WHERE ta.task_id = t.id), '[]') AS assignees,
    to_char(t.due_date, 'YYYY-MM-DD') AS due_date, to_char(t.start_date, 'YYYY-MM-DD') AS start_date,
    t.project_id, pr.name AS project_name, pr.color AS project_color, t.site_id, st.name AS site_name,
    ${linkSql('t', viewer)},
    (SELECT h.id FROM unnest(t.host_ids) WITH ORDINALITY x(id, n) JOIN hosts h ON h.id = x.id AND ${linkOk('t', 'h', viewer)} ORDER BY x.n LIMIT 1) AS host_id,
    (SELECT h.hostname FROM unnest(t.host_ids) WITH ORDINALITY x(id, n) JOIN hosts h ON h.id = x.id AND ${linkOk('t', 'h', viewer)} ORDER BY x.n LIMIT 1) AS host_name,
    t.labels, t.ticket, t.sort_order, t.version, t.created_by, t.created_at, t.updated_by, t.updated_at, t.done_at,
    t.recurrence_id, rc.title AS recurrence_title,
    (SELECT count(*)::int FROM task_comments c WHERE c.task_id = t.id) AS comments,
    (SELECT count(*)::int FROM task_checklist k WHERE k.task_id = t.id) AS checklist_total,
    (SELECT count(*)::int FROM task_checklist k WHERE k.task_id = t.id AND k.done) AS checklist_done
  FROM tasks t JOIN task_columns col ON col.id = t.column_id JOIN sites st ON st.id = t.site_id
  LEFT JOIN task_projects pr ON pr.id = t.project_id LEFT JOIN task_recurrences rc ON rc.id = t.recurrence_id AND ${sameSite('rc.site_id', 't.site_id')}`;

const detailSql = (viewer: string) => listSql(viewer).replace('SELECT t.id,', 'SELECT t.description, t.created_by_sub, t.id,');

const link = (id: string) => `/aufgaben?id=${id}`;

const COLUMNS_SQL = 'SELECT id, name, status, wip_limit, sort_order FROM task_columns ORDER BY sort_order, created_at';
/** Spalte für eine Aufgabe: die angegebene (muss es geben) oder die erste des Status */
async function resolveColumn(db: DbClient, columnId: string | null | undefined, status: TaskStatus): Promise<TaskColumn> {
  const { rows } = columnId
    ? await db.query<TaskColumn>('SELECT id, name, status, wip_limit, sort_order FROM task_columns WHERE id = $1', [columnId])
    : await db.query<TaskColumn>('SELECT id, name, status, wip_limit, sort_order FROM task_columns WHERE status = $1 ORDER BY sort_order, created_at LIMIT 1', [status]);
  if (!rows[0]) throw new HttpError(columnId ? 409 : 500, columnId ? 'Die Spalte gibt es nicht mehr. Bitte neu laden.' : 'Für diesen Status gibt es keine Spalte.', 'task_column');
  return rows[0];
}
const columnName = async (db: DbClient, id: string) => (await db.query<{ name: string }>('SELECT name FROM task_columns WHERE id = $1', [id])).rows[0]?.name ?? '';

/** Rollen, die Aufgaben bearbeiten dürfen (Admin immer, sonst laut Rollenverwaltung) */
const editorRolesOf = async (pages: PageAccess) => ['admin', ...(await pages.rolesWith('aufgaben', 'write'))];
/** Wer davon Aufgaben übernehmen kann: Personen der Dienststelle, deren Rolle Aufgaben bearbeiten darf und die sich schon angemeldet haben */
export async function allowedPeople(db: DbClient, pages: PageAccess, subs: string[], site: string | null): Promise<Assignee[]> {
  if (!subs.length) return [];
  return (await db.query<Assignee>(
    `SELECT p.sub, p.username, p.name FROM werkbank_people p WHERE p.sub = ANY($1) AND p.role = ANY($2) AND ($3::uuid IS NULL OR ${personAtSite('$3::uuid')})`, [subs, await editorRolesOf(pages), site])).rows;
}
/** Zuständige prüfen und in der gewählten Reihenfolge liefern; wer schon zuständig war (keep), wird nicht erneut geprüft */
export async function taskPeople(db: DbClient, pages: PageAccess, subs: string[], site: string | null, keep: Assignee[] = []): Promise<Assignee[]> {
  const found = await allowedPeople(db, pages, subs, site);
  const missing = subs.filter((s) => !keep.some((k) => k.sub === s) && !found.some((p) => p.sub === s));
  if (missing.length) throw new HttpError(400, `${subs.length > 1 ? 'Eine der Personen' : 'Diese Person'} kann hier keine Aufgaben übernehmen (${SITES_ON ? 'nicht bei dieser Dienststelle eingetragen, oder die' : 'die'} Rolle darf Aufgaben nicht bearbeiten).`, 'task_assignee');
  return subs.map((s) => keep.find((k) => k.sub === s) ?? found.find((p) => p.sub === s)!);
}
/** Zuständige einer Aufgabe in ihrer Reihenfolge */
export const assigneesOf = async (db: DbClient, task: string): Promise<Assignee[]> =>
  (await db.query<Assignee>('SELECT sub, username, name FROM task_assignees WHERE task_id = $1 ORDER BY position', [task])).rows;
export async function setAssignees(db: DbClient, task: string, people: Assignee[]): Promise<void> {
  await db.query('DELETE FROM task_assignees WHERE task_id = $1', [task]);
  if (!people.length) return;
  await db.query(`INSERT INTO task_assignees (task_id, sub, username, name, position)
    SELECT $1, x.sub, x.username, x.name, x.n FROM unnest($2::text[], $3::text[], $4::text[]) WITH ORDINALITY x(sub, username, name, n)`,
  [task, people.map((p) => p.sub), people.map((p) => p.username), people.map((p) => p.name)]);
}
/** Server und Monitore prüfen (es muss jeden geben, bei der Dienststelle der Aufgabe; die Haupt-Dienststelle darf auf alle verweisen) und ihre Namen in der gewählten Reihenfolge liefern */
export async function taskLinks(db: DbClient, hostIds: string[], monitorIds: string[], site: string): Promise<{ hosts: Named; monitors: Named }> {
  const [h, m] = await Promise.all([
    hostIds.length ? db.query<{ id: string; name: string }>(`SELECT id, hostname AS name FROM hosts WHERE id = ANY($1::uuid[]) AND ${mayLink('$2::uuid', 'site_id')}`, [hostIds, site]) : null,
    monitorIds.length ? db.query<{ id: string; name: string }>(`SELECT id, name FROM monitors WHERE id = ANY($1::uuid[]) AND ${mayLink('$2::uuid', 'site_id')}`, [monitorIds, site]) : null,
  ]);
  const pick = (ids: string[], rows: Named | undefined) => ids.map((id) => rows?.find((r) => r.id === id)).filter((x): x is Named[number] => !!x);
  const hosts = pick(hostIds, h?.rows);
  const monitors = pick(monitorIds, m?.rows);
  if (hosts.length !== hostIds.length) throw new HttpError(400, hostIds.length > 1 ? 'Einen der Server gibt es nicht (mehr).' : 'Den Server gibt es nicht (mehr).', 'task_host');
  if (monitors.length !== monitorIds.length) throw new HttpError(400, monitorIds.length > 1 ? 'Einen der Monitore gibt es nicht (mehr).' : 'Den Monitor gibt es nicht (mehr).', 'task_monitor');
  return { hosts, monitors };
}
/**
 * Server oder Monitore einer Aufgabe ändern, wenn die Person einen Teil davon nicht sieht: Verborgene bleiben an ihrer Stelle
 * erhalten, neu verknüpfen lassen sie sich nicht.
 */
export async function keepHidden(db: DbClient, sub: string, table: 'hosts' | 'monitors', before: string[], wanted: string[]): Promise<string[]> {
  if (!(await viewLimited(db, sub))) return wanted;
  const hidden = new Set((await db.query<{ id: string }>(`SELECT id FROM ${table} WHERE id = ANY($1::uuid[]) AND ${siteHidden('$2', 'site_id')}`, [[...before, ...wanted], sub])).rows.map((r) => r.id));
  if (wanted.some((id) => hidden.has(id) && !before.includes(id))) {
    throw new HttpError(400, table === 'hosts' ? 'Den Server gibt es nicht (mehr).' : 'Den Monitor gibt es nicht (mehr).', table === 'hosts' ? 'task_host' : 'task_monitor');
  }
  const out = wanted.filter((id) => !hidden.has(id));
  before.forEach((id, i) => { if (hidden.has(id)) out.splice(Math.min(i, out.length), 0, id); });
  return out;
}
export async function taskProjectName(db: DbClient, id: string | null, site: string) {
  if (!id) return null;
  const { rows } = await db.query<{ name: string }>(`SELECT name FROM task_projects WHERE id = $1 AND ${sameSite('site_id', '$2::uuid')}`, [id, site]);
  if (!rows[0]) throw new HttpError(400, 'Das Projekt gibt es hier nicht (mehr).', 'task_project');
  return rows[0].name;
}
/** Glocke für neu Zuständige; wer sich selbst einträgt, bekommt keinen Hinweis */
async function taskAssignedNotice(db: DbClient, u: AuthUser, t: { id: string; number: number; title: string; due_date: string | null }, added: Assignee[]) {
  for (const p of added.filter((x) => x.sub !== u.sub)) await notify(db, {
    audience: `user:${p.username}`, kind: 'task.assigned', severity: 'info',
    title: `Neue Aufgabe für dich: #${t.number} ${t.title}`,
    body: `Zugewiesen von ${u.name}${t.due_date ? ` · fällig ${t.due_date.split('-').reverse().join('.')}` : ''}`,
    link: link(t.id),
  });
}

export type NewTask = z.input<typeof createBody>;
/**
 * Legt eine Aufgabe in einer laufenden Transaktion an (Aufgaben-Seite und Übernahme aus einer Besprechung).
 * Prüft Dienststelle, Zuständige, Server, Monitor, Projekt und Termine; schreibt Verlauf und Glocke, aber nicht das Protokoll.
 */
export async function createTaskTx(c: DbClient, pages: PageAccess, u: AuthUser, input: NewTask, fixedSite?: string): Promise<{ id: string; number: number; status: TaskStatus; priority: TaskPriority; title: string; assignees: Assignee[] }> {
  const b = createBody.parse(input);
  const site = fixedSite ?? await siteForNew(c, u, b.site_id);
  const labels = normalizeLabels(b.labels);
  b.host_ids = await keepHidden(c, u.sub, 'hosts', [], uniqueIds(b.host_ids));
  b.monitor_ids = await keepHidden(c, u.sub, 'monitors', [], uniqueIds(b.monitor_ids));
  const people = await taskPeople(c, pages, b.assignee_subs, site);
  await taskLinks(c, b.host_ids, b.monitor_ids, site);
  await taskProjectName(c, b.project_id ?? null, site);
  checkDates(b.start_date, b.due_date);
  const col = await resolveColumn(c, b.column_id, b.status);
  b.status = col.status;
  const { rows: s } = await c.query<{ min: number | null }>('SELECT min(sort_order) AS min FROM tasks WHERE column_id = $1', [col.id]);
  const { rows } = await c.query<{ id: string; number: number }>(
    `INSERT INTO tasks (title, description, status, column_id, priority, due_date, host_ids, monitor_ids,
       labels, ticket, sort_order, created_by_sub, created_by, updated_by, done_at, project_id, start_date, site_id)
     VALUES ($1,$2,$3,$14,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12,$13,$15,$16,$17) RETURNING id, number`,
    [b.title, b.description, b.status, b.priority, b.due_date, b.host_ids, b.monitor_ids,
      labels, b.ticket, sortBetween(null, s[0]?.min ?? null), u.sub, u.name, b.status === 'done' ? new Date() : null, col.id,
      b.project_id ?? null, b.start_date ?? null, site]);
  const t = rows[0]!;
  await setAssignees(c, t.id, people);
  for (const [i, item] of b.checklist.entries()) {
    await c.query('INSERT INTO task_checklist (task_id, text, sort_order) VALUES ($1,$2,$3)', [t.id, item, i]);
  }
  await c.query("INSERT INTO task_activity (task_id, actor_name, field, new_value) VALUES ($1,$2,'created',$3)", [t.id, u.name, col.name]);
  await taskAssignedNotice(c, u, { ...t, title: b.title, due_date: b.due_date }, people);
  return { ...t, status: b.status, priority: b.priority, title: b.title, assignees: people };
}

export async function taskRoutes(app: FastifyInstance, opts: { pool: pg.Pool; pages: PageAccess }): Promise<void> {
  const { pool } = opts;
  const idParam = (req: FastifyRequest) => uuid.parse((req.params as { id: string }).id);

  const editorRoles = () => editorRolesOf(opts.pages);
  const added = (now: Assignee[], before: Assignee[]) => now.filter((p) => !before.some((x) => x.sub === p.sub));
  const projectName = taskProjectName;
  const assignedNotice = taskAssignedNotice;

  app.get('/api/tasks', async (req) => {
    const u = mustUser(req);
    const q = listQuery.parse(req.query);
    const where: string[] = ['t.site_id = ANY($1::uuid[])'];
    const args: unknown[] = [await siteScope(pool, req)];
    const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
    const viewer = arg(u.sub);
    if (q.status) where.push(`t.status = ${arg(q.status)}`);
    if (q.priority) where.push(`t.priority = ${arg(q.priority)}`);
    if (q.assignee === 'me') where.push(isAssigned('t', arg(u.sub)));
    else if (q.assignee === 'none') where.push(noAssignee('t'));
    else if (q.assignee) where.push(isAssigned('t', arg(q.assignee)));
    if (q.label) where.push(`lower(${arg(q.label)}) = ANY (SELECT lower(x) FROM unnest(t.labels) x)`);
    if (q.host) where.push(`t.host_ids @> ARRAY[${arg(q.host)}::uuid]`);
    if (q.project) where.push(q.project === 'none' ? 't.project_id IS NULL' : `t.project_id = ${arg(q.project)}`);
    if (q.monitor) where.push(`t.monitor_ids @> ARRAY[${arg(q.monitor)}::uuid]`);
    if (q.done === 'recent') where.push("(t.status <> 'done' OR t.done_at > now() - interval '14 days')");
    if (q.done === 'none') where.push("t.status <> 'done'");
    if (q.q) {
      const n = q.q.replace(/^#/, '');
      const like = arg(`%${likeEscape(q.q)}%`);
      where.push(`(t.title ILIKE ${like} OR t.ticket ILIKE ${like} OR EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = t.id AND ta.name ILIKE ${like})
        OR EXISTS (SELECT 1 FROM hosts h WHERE h.id = ANY(t.host_ids) AND ${linkOk('t', 'h', viewer)} AND h.hostname ILIKE ${like})
        OR array_to_string(t.labels, ' ') ILIKE ${like}${/^\d{1,9}$/.test(n) ? ` OR t.number = ${arg(Number(n))}` : ''})`);
    }
    const { rows } = await pool.query(`${listSql(viewer)} WHERE ${where.join(' AND ')}
      ORDER BY col.sort_order, t.sort_order, t.number LIMIT 1000`, args);
    return rows;
  });

  /** Mögliche Zuständige mit den Dienststellen, an denen sie Aufgaben übernehmen können (nur die für die anfragende Person sichtbaren) */
  app.get('/api/tasks/people', async (req) =>
    (await pool.query(
      `SELECT * FROM (SELECT p.sub, p.username, p.name, ARRAY(SELECT s.id FROM sites s WHERE s.id = ANY($2::uuid[]) AND ${personAtSite('s.id')}) AS sites
                        FROM werkbank_people p WHERE p.role = ANY($1)) x WHERE cardinality(sites) > 0 ORDER BY lower(name)`,
      [await editorRoles(), (await visibleSites(pool, mustUser(req))).map((s) => s.id)])).rows);

  app.get('/api/tasks/labels', async (req) =>
    (await pool.query<{ label: string }>(
      `SELECT min(x) AS label FROM tasks, unnest(labels) x WHERE site_id = ANY($1::uuid[]) GROUP BY lower(x) ORDER BY count(*) DESC, lower(min(x)) LIMIT 50`, [await siteScope(pool, req)])).rows.map((r) => r.label));

  /* ---------------------------------------------------------------- Projekte (Zeitstrahl) */
  const PROJECT_SQL = `SELECT p.id, p.name, p.description, p.color, to_char(p.start_date, 'YYYY-MM-DD') AS start_date, to_char(p.end_date, 'YYYY-MM-DD') AS end_date,
      p.archived, p.site_id, st.name AS site_name, p.version, p.created_by, p.created_at, p.updated_by, p.updated_at,
      count(t.id)::int AS tasks_total, count(t.id) FILTER (WHERE t.status = 'done')::int AS tasks_done,
      to_char(min(COALESCE(t.start_date, t.due_date)), 'YYYY-MM-DD') AS tasks_from, to_char(max(COALESCE(t.due_date, t.start_date)), 'YYYY-MM-DD') AS tasks_to
    FROM task_projects p JOIN sites st ON st.id = p.site_id LEFT JOIN tasks t ON t.project_id = p.id`;
  const projectById = async (id: string) => (await pool.query(`${PROJECT_SQL} WHERE p.id = $1 GROUP BY p.id, st.name`, [id])).rows[0];
  const projectConflict = (e: unknown) => {
    if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'Ein Projekt mit diesem Namen gibt es schon.', 'task_project_name');
    throw e;
  };

  app.get('/api/tasks/projects', async (req) => {
    const all = z.object({ archived: z.enum(['0', '1']).default('0') }).parse(req.query).archived === '1';
    return (await pool.query(`${PROJECT_SQL} WHERE p.site_id = ANY($1::uuid[]) ${all ? '' : 'AND NOT p.archived'} GROUP BY p.id, st.name
      ORDER BY p.archived, p.start_date NULLS LAST, lower(p.name)`, [await siteScope(pool, req)])).rows;
  });

  app.post('/api/tasks/projects', async (req, reply) => {
    const u = mustUser(req);
    const b = projectBody.extend({ site_id: uuid.optional() }).parse(req.body);
    const site = await siteForNew(pool, u, b.site_id);
    checkDates(b.start_date, b.end_date);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO task_projects (name, description, color, start_date, end_date, archived, created_by, updated_by, site_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8) RETURNING id`, [b.name, b.description, b.color, b.start_date, b.end_date, b.archived, u.name, site]).catch(projectConflict);
    const id = rows[0]!.id;
    await writeAudit(pool, req, { action: 'task.project.create', entityType: 'task_project', entityId: id, details: { name: b.name, start: b.start_date, end: b.end_date } });
    reply.code(201);
    return projectById(id);
  });

  app.put('/api/tasks/projects/:id', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    await requireSite(pool, req, 'task_projects', id);
    const b = projectBody.extend({ version: z.number().int().min(1).optional() }).parse(req.body);
    checkDates(b.start_date, b.end_date);
    const r = await pool.query(
      `UPDATE task_projects SET name=$2, description=$3, color=$4, start_date=$5, end_date=$6, archived=$7, updated_by=$8, updated_at=now(), version=version+1
        WHERE id=$1 AND ($9::int IS NULL OR version = $9)`,
      [id, b.name, b.description, b.color, b.start_date, b.end_date, b.archived, u.name, b.version ?? null]).catch(projectConflict);
    if (!r.rowCount) {
      if (!(await projectById(id))) throw notFound();
      throw conflict('Das Projekt wurde zwischenzeitlich geändert. Bitte neu laden.');
    }
    await writeAudit(pool, req, { action: 'task.project.update', entityType: 'task_project', entityId: id,
      details: { name: b.name, start: b.start_date, end: b.end_date, archived: b.archived } });
    return projectById(id);
  });

  // Zeitstrahl: Projekt samt offenen Aufgaben um n Tage verschieben (in einem Schritt)
  app.post('/api/tasks/projects/:id/shift', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    await requireSite(pool, req, 'task_projects', id);
    const b = z.object({ days: z.number().int().min(-3650).max(3650).refine((d) => d !== 0, 'Mindestens ein Tag') }).parse(req.body);
    const moved = await withTx(pool, async (c) => {
      const r = await c.query(`UPDATE task_projects SET start_date = start_date + $2::int, end_date = end_date + $2::int, updated_by = $3, updated_at = now(), version = version + 1
                                WHERE id = $1`, [id, b.days, u.name]);
      if (!r.rowCount) throw notFound();
      const { rows } = await c.query<{ id: string; old_s: string | null; old_d: string | null; new_s: string | null; new_d: string | null }>(
        `UPDATE tasks t SET start_date = t.start_date + $2::int, due_date = t.due_date + $2::int, updated_by = $3, updated_at = now(), version = t.version + 1
           FROM (SELECT id, start_date AS s, due_date AS d FROM tasks WHERE project_id = $1 AND status <> 'done' AND (start_date IS NOT NULL OR due_date IS NOT NULL) FOR UPDATE) o
          WHERE t.id = o.id
          RETURNING t.id, to_char(o.s, 'YYYY-MM-DD') AS old_s, to_char(o.d, 'YYYY-MM-DD') AS old_d, to_char(t.start_date, 'YYYY-MM-DD') AS new_s, to_char(t.due_date, 'YYYY-MM-DD') AS new_d`,
        [id, b.days, u.name]);
      for (const t of rows) {
        if (t.old_s !== t.new_s) await c.query("INSERT INTO task_activity (task_id, actor_name, field, old_value, new_value) VALUES ($1,$2,'start_date',$3,$4)", [t.id, u.name, t.old_s ?? '', t.new_s ?? '']);
        if (t.old_d !== t.new_d) await c.query("INSERT INTO task_activity (task_id, actor_name, field, old_value, new_value) VALUES ($1,$2,'due_date',$3,$4)", [t.id, u.name, t.old_d ?? '', t.new_d ?? '']);
      }
      return rows.length;
    });
    await writeAudit(pool, req, { action: 'task.project.shift', entityType: 'task_project', entityId: id, details: { days: b.days, tasks: moved } });
    return { ...(await projectById(id)), shifted_tasks: moved };
  });

  // Projekt löschen: nur Admins; die Aufgaben bleiben (ohne Projekt)
  app.delete('/api/tasks/projects/:id', { preHandler: requireAdmin }, async (req) => {
    const id = idParam(req);
    const siteId = await requireSite(pool, req, 'task_projects', id);
    const { rows } = await pool.query<{ name: string }>('DELETE FROM task_projects WHERE id = $1 RETURNING name', [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'task.project.delete', entityType: 'task_project', entityId: id, siteId, details: { name: rows[0].name } });
    return { ok: true };
  });

  /* ---------------------------------------------------------------- Kanban-Spalten */
  app.get('/api/tasks/columns', async () => (await pool.query(COLUMNS_SQL)).rows);

  // Spalten einstellen (nur Admins der Haupt-Dienststelle, die Spalten gelten für alle): ganze Liste in neuer Reihenfolge. Karten gelöschter Spalten wandern in die
  // erste verbleibende Spalte mit demselben Status.
  app.put('/api/tasks/columns', { preHandler: requireAdmin }, async (req) => {
    if (!mustUser(req).main) throw new HttpError(403, 'Die Spalten gelten für alle Dienststellen. Ändern kann sie nur die Haupt-Dienststelle.', 'site_scope');
    const b = columnsBody.parse(req.body);
    const res = await withTx(pool, async (c) => {
      await c.query('LOCK TABLE task_columns IN EXCLUSIVE MODE');
      const { rows: current } = await c.query<TaskColumn>(COLUMNS_SQL);
      const plan = planColumns(current, b.columns);
      if (plan.missing.length) throw new HttpError(400, `Jeder Status braucht mindestens eine Spalte – es fehlt: ${plan.missing.map((s) => STATUS_LABEL[s]).join(', ')}.`, 'task_columns');
      if (plan.duplicate) throw new HttpError(400, `Den Spaltennamen „${plan.duplicate}“ gibt es doppelt.`, 'task_columns');
      if (plan.unknown) throw new HttpError(409, 'Die Spalten wurden zwischenzeitlich geändert. Bitte neu laden.', 'task_columns');
      const ids: string[] = [];
      for (const [i, col] of b.columns.entries()) {
        if (col.id) {
          const old = current.find((x) => x.id === col.id)!;
          await c.query('UPDATE task_columns SET name=$2, status=$3, wip_limit=$4, sort_order=$5, updated_at=now() WHERE id=$1', [col.id, col.name, col.status, col.wip_limit, i]);
          // Status der Spalte geändert: ihre Karten ziehen mit
          if (old.status !== col.status) {
            await c.query(`UPDATE tasks SET status=$2, version=version+1, done_at = CASE WHEN $2 = 'done' THEN COALESCE(done_at, now()) ELSE NULL END
                            WHERE column_id=$1`, [col.id, col.status]);
          }
          ids.push(col.id);
        } else {
          const { rows } = await c.query<{ id: string }>('INSERT INTO task_columns (name, status, wip_limit, sort_order) VALUES ($1,$2,$3,$4) RETURNING id', [col.name, col.status, col.wip_limit, i]);
          ids.push(rows[0]!.id);
        }
      }
      let moved = 0;
      for (const m of plan.moves) {
        const to = ids[m.toIndex]!;
        const { rows: mx } = await c.query<{ max: number | null }>('SELECT max(sort_order) AS max FROM tasks WHERE column_id = $1', [to]);
        const r = await c.query(`UPDATE tasks t SET column_id = $2, version = version + 1, sort_order = $3 + x.rn * 1024
                                   FROM (SELECT id, row_number() OVER (ORDER BY sort_order, number) AS rn FROM tasks WHERE column_id = $1) x
                                  WHERE t.id = x.id`, [m.from, to, mx[0]?.max ?? 0]);
        moved += r.rowCount ?? 0;
        await c.query('DELETE FROM task_columns WHERE id = $1', [m.from]);
      }
      return { removed: plan.moves.length, moved };
    });
    await writeAudit(pool, req, { action: 'task.columns', entityType: 'task_columns', entityId: 'board',
      details: { columns: b.columns.map((x) => `${x.name} (${STATUS_LABEL[x.status]}${x.wip_limit ? `, max. ${x.wip_limit}` : ''})`), removed: res.removed, moved: res.moved } });
    return (await pool.query(COLUMNS_SQL)).rows;
  });

  app.get('/api/tasks/:id', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    await requireSite(pool, req, 'tasks', id);
    const { rows } = await pool.query(`${detailSql('$2')} WHERE t.id = $1`, [id, u.sub]);
    if (!rows[0]) throw notFound();
    // Verlauf: Namen von Servern und Monitoren stehen dort als Text; bei eingeschränkter Sicht könnten es fremde sein
    const [checklist, comments, activity] = await Promise.all([
      pool.query('SELECT id, text, done, done_by, sort_order FROM task_checklist WHERE task_id = $1 ORDER BY sort_order, created_at', [id]),
      pool.query('SELECT id::text, author_name, body, created_at FROM task_comments WHERE task_id = $1 ORDER BY created_at, id', [id]),
      pool.query('SELECT id::text, actor_name, field, old_value, new_value, created_at FROM task_activity WHERE task_id = $1 AND NOT ($2 AND field IN (\'host\', \'monitor\')) ORDER BY created_at, id', [id, await viewLimited(pool, u.sub)]),
    ]);
    return { ...rows[0], checklist: checklist.rows, comments: comments.rows, activity: activity.rows };
  });

  app.post('/api/tasks', async (req, reply) => {
    const u = mustUser(req);
    const created = await withTx(pool, (c) => createTaskTx(c, opts.pages, u, req.body as NewTask));
    await writeAudit(pool, req, { action: 'task.create', entityType: 'task', entityId: created.id,
      details: { number: created.number, title: created.title, status: created.status, priority: created.priority, assignee: created.assignees.length ? 'gesetzt' : 'keine' } });
    reply.code(201);
    return (await pool.query(`${listSql('$2')} WHERE t.id = $1`, [created.id, u.sub])).rows[0];
  });

  app.put('/api/tasks/:id', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    await requireSite(pool, req, 'tasks', id);
    const b = updateBody.parse(req.body);
    const labels = normalizeLabels(b.labels);
    const changes = await withTx(pool, async (c) => {
      const { rows } = await c.query(`${detailSql('NULL')} WHERE t.id = $1 FOR UPDATE OF t`, [id]);
      const old = rows[0] as (TaskRow & TaskNames & { number: number; version: number; column_id: string; project_name: string | null; site_id: string; site_name: string }) | undefined;
      if (!old) throw notFound();
      // Andere Dienststelle: Zuständige, Projekt, Server und Monitore müssen dort passen (alles wird neu geprüft)
      const site = b.site_id && b.site_id !== old.site_id ? await siteForNew(c, u, b.site_id) : old.site_id;
      const siteChanged = site !== old.site_id;
      if (b.project_id === undefined) b.project_id = old.project_id ?? null;
      if (b.start_date === undefined) b.start_date = old.start_date ?? null;
      checkDates(b.start_date, b.due_date);
      if (old.version !== b.version) throw conflict('Die Aufgabe wurde zwischenzeitlich geändert. Bitte neu laden.');
      // Spalte: ausdrücklich gewählt, sonst bei geändertem Status die erste Spalte des neuen Status, sonst wie bisher
      const col = b.column_id && b.column_id !== old.column_id ? await resolveColumn(c, b.column_id, b.status)
        : b.status !== old.status ? await resolveColumn(c, null, b.status) : null;
      if (col) b.status = col.status;
      const columnChanged = !!col && col.id !== old.column_id;
      const before = await assigneesOf(c, id);
      const people = await taskPeople(c, opts.pages, b.assignee_subs ?? before.map((x) => x.sub), site, siteChanged ? [] : before);
      b.host_ids = await keepHidden(c, u.sub, 'hosts', siteChanged ? [] : old.host_ids, uniqueIds(b.host_ids));
      b.monitor_ids = await keepHidden(c, u.sub, 'monitors', siteChanged ? [] : old.monitor_ids, uniqueIds(b.monitor_ids));
      const n = await taskLinks(c, b.host_ids, b.monitor_ids, site);
      const project_name = !siteChanged && (b.project_id ?? null) === (old.project_id ?? null) ? old.project_name : await projectName(c, b.project_id ?? null, site);
      const site_name = siteChanged ? (await assignedSites(c, u)).find((x) => x.id === site)?.name ?? '' : old.site_name;
      const next = { ...b, labels, site_name, assignees: people, ...n, project_name };
      const diff = diffTask(old, next);
      // Spaltenwechsel ohne Statuswechsel (z. B. „Review“ → „In Arbeit“) eigens im Verlauf
      if (columnChanged && old.status === b.status) diff.push({ field: 'column', old_value: short(await columnName(c, old.column_id)), new_value: short(col!.name) });
      if (!diff.length) return { diff, number: old.number };
      let sort: number | null = null;
      if (columnChanged) {
        const { rows: s } = await c.query<{ min: number | null }>('SELECT min(sort_order) AS min FROM tasks WHERE column_id = $1', [col!.id]);
        sort = sortBetween(null, s[0]?.min ?? null);
      }
      await c.query(
        `UPDATE tasks SET title=$2, description=$3, status=$4, priority=$5, due_date=$6,
           host_ids=$7, monitor_ids=$8, labels=$9, ticket=$10, sort_order=COALESCE($11, sort_order), updated_by=$12, updated_at=now(), version=version+1,
           done_at = CASE WHEN $4 = 'done' THEN COALESCE(done_at, now()) ELSE NULL END, column_id = COALESCE($13, column_id),
           project_id=$14, start_date=$15, site_id=$16
         WHERE id=$1`,
        [id, b.title, b.description, b.status, b.priority, b.due_date, b.host_ids, b.monitor_ids, labels, b.ticket, sort, u.name, col?.id ?? null,
          b.project_id ?? null, b.start_date ?? null, site]);
      if (diff.some((d) => d.field === 'assignee')) await setAssignees(c, id, people);
      for (const d of diff) {
        await c.query('INSERT INTO task_activity (task_id, actor_name, field, old_value, new_value) VALUES ($1,$2,$3,$4,$5)', [id, u.name, d.field, d.old_value, d.new_value]);
      }
      await assignedNotice(c, u, { id, number: old.number, title: b.title, due_date: b.due_date }, added(people, before));
      return { diff, number: old.number };
    });
    if (changes.diff.length) {
      await writeAudit(pool, req, { action: 'task.update', entityType: 'task', entityId: id,
        details: { number: changes.number, fields: changes.diff.map((d) => d.field) } });
    }
    return (await pool.query(`${listSql('$2')} WHERE t.id = $1`, [id, u.sub])).rows[0];
  });

  // Board: Karte in eine Spalte verschieben, vor die Karte „before“ (null = ans Ende). Bei Bahnen (Swimlanes) kann
  // dieselbe Bewegung auch Zuständige, Priorität oder Server setzen.
  app.post('/api/tasks/:id/move', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const site = await requireSite(pool, req, 'tasks', id);
    const b = moveBody.parse(req.body);
    if (b.before === id) throw new HttpError(400, 'Ungültige Position', 'task_position');
    const res = await withTx(pool, async (c) => {
      const { rows } = await c.query(`${detailSql('NULL')} WHERE t.id = $1 FOR UPDATE OF t`, [id]);
      const t = rows[0] as (TaskRow & TaskNames & { number: number; title: string; column_id: string; host_id: string | null; project_name: string | null }) | undefined;
      if (!t) throw notFound();
      const col = await resolveColumn(c, b.column_id ?? (b.status === t.status ? t.column_id : null), b.status ?? t.status);
      let prev: number | null = null;
      let next: number | null = null;
      if (b.before) {
        const { rows: br } = await c.query<{ sort_order: number; column_id: string }>('SELECT sort_order, column_id FROM tasks WHERE id = $1 AND site_id = ANY($2::uuid[])', [b.before, (await visibleSites(c, u)).map((s) => s.id)]);
        if (!br[0] || br[0].column_id !== col.id) throw new HttpError(409, 'Die Spalte hat sich geändert. Bitte neu laden.', 'task_position');
        next = br[0].sort_order;
        const { rows: pr } = await c.query<{ sort_order: number }>(
          'SELECT sort_order FROM tasks WHERE column_id = $1 AND sort_order < $2 AND id <> $3 ORDER BY sort_order DESC LIMIT 1', [col.id, next, id]);
        prev = pr[0]?.sort_order ?? null;
      } else {
        const { rows: pr } = await c.query<{ max: number | null }>('SELECT max(sort_order) AS max FROM tasks WHERE column_id = $1 AND id <> $2', [col.id, id]);
        prev = pr[0]?.max ?? null;
      }
      let sort = sortBetween(prev, next);
      // Sehr eng gewordene Abstände: Spalte neu durchnummerieren
      if (prev !== null && next !== null && Math.abs(next - prev) < 1e-6) {
        await c.query(`UPDATE tasks t SET sort_order = x.rn * 1024 FROM (SELECT id, row_number() OVER (ORDER BY sort_order, number) AS rn FROM tasks WHERE column_id = $1) x
                        WHERE t.id = x.id`, [col.id]);
        const { rows: br } = await c.query<{ sort_order: number }>('SELECT sort_order FROM tasks WHERE id = $1', [b.before]);
        sort = br[0]!.sort_order - 512;
      }
      // Bahn gewechselt: Zuständige, Priorität oder Server mitsetzen
      const before = await assigneesOf(c, id);
      const people = b.assignee_sub === undefined ? before
        : await taskPeople(c, opts.pages, laneAssignees(before.map((x) => x.sub), b.assignee_sub, b.assignee_from), site, before);
      // Bahn „Server“: der gewählte Server wird zum ersten, die übrigen bleiben; „ohne Server“ entfernt alle
      const first = (await c.query<{ id: string }>(`SELECT h.id FROM unnest($1::uuid[]) WITH ORDINALITY x(id, n) JOIN hosts h ON h.id = x.id WHERE NOT ${siteHidden('$2', 'h.site_id')} ORDER BY x.n LIMIT 1`, [t.host_ids, u.sub])).rows[0]?.id ?? null;
      const hostIds = b.host_id === undefined || (b.host_id ?? null) === first ? t.host_ids
        : await keepHidden(c, u.sub, 'hosts', t.host_ids, b.host_id ? [b.host_id, ...t.host_ids.filter((x) => x !== b.host_id)] : []);
      const n = sameIds(hostIds, t.host_ids) ? { hosts: t.hosts } : { hosts: (await taskLinks(c, hostIds, [], site)).hosts };
      const projectId = b.project_id !== undefined ? b.project_id : t.project_id ?? null;
      const project_name = projectId !== (t.project_id ?? null) ? await projectName(c, projectId, site) : t.project_name;
      const after = { ...t, status: col.status, priority: b.priority ?? t.priority, assignees: people, host_ids: hostIds, hosts: n.hosts,
        project_id: projectId, project_name };
      const diff = diffTask(t, after);
      if (col.id !== t.column_id && col.status === t.status) diff.push({ field: 'column', old_value: short(await columnName(c, t.column_id)), new_value: short(col.name) });
      await c.query(
        `UPDATE tasks SET status = $2, column_id = $3, sort_order = $4, priority = $5, host_ids = $6,
           updated_by = $7, updated_at = now(), version = version + 1, project_id = $8,
           done_at = CASE WHEN $2 = 'done' THEN COALESCE(done_at, now()) ELSE NULL END WHERE id = $1`,
        [id, col.status, col.id, sort, after.priority, hostIds, u.name, projectId]);
      if (diff.some((d) => d.field === 'assignee')) await setAssignees(c, id, people);
      for (const d of diff) {
        await c.query('INSERT INTO task_activity (task_id, actor_name, field, old_value, new_value) VALUES ($1,$2,$3,$4,$5)', [id, u.name, d.field, d.old_value, d.new_value]);
      }
      await assignedNotice(c, u, { id, number: t.number, title: t.title, due_date: t.due_date }, added(people, before));
      return { from: t.status, to: col.status, column: col.name, number: t.number, fields: diff.map((d) => d.field) };
    });
    if (res.fields.length) {
      await writeAudit(pool, req, { action: 'task.move', entityType: 'task', entityId: id,
        details: { number: res.number, from: res.from, to: res.to, column: res.column, fields: res.fields } });
    }
    return (await pool.query(`${listSql('$2')} WHERE t.id = $1`, [id, u.sub])).rows[0];
  });

  // Zeitstrahl: Balken verschieben oder verlängern (nur Start und Fälligkeit, ohne Versionsprüfung wie beim Ziehen auf dem Board)
  app.post('/api/tasks/:id/schedule', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    await requireSite(pool, req, 'tasks', id);
    const b = scheduleBody.parse(req.body);
    checkDates(b.start_date, b.due_date);
    const res = await withTx(pool, async (c) => {
      const { rows } = await c.query<{ number: number; start_date: string | null; due_date: string | null }>(
        `SELECT number, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(due_date, 'YYYY-MM-DD') AS due_date FROM tasks WHERE id = $1 FOR UPDATE`, [id]);
      const t = rows[0];
      if (!t) throw notFound();
      const diff: { field: string; old_value: string; new_value: string }[] = [];
      if ((t.start_date ?? '') !== (b.start_date ?? '')) diff.push({ field: 'start_date', old_value: t.start_date ?? '', new_value: b.start_date ?? '' });
      if ((t.due_date ?? '') !== (b.due_date ?? '')) diff.push({ field: 'due_date', old_value: t.due_date ?? '', new_value: b.due_date ?? '' });
      if (!diff.length) return { number: t.number, diff };
      await c.query('UPDATE tasks SET start_date = $2, due_date = $3, updated_by = $4, updated_at = now(), version = version + 1 WHERE id = $1', [id, b.start_date, b.due_date, u.name]);
      for (const d of diff) {
        await c.query('INSERT INTO task_activity (task_id, actor_name, field, old_value, new_value) VALUES ($1,$2,$3,$4,$5)', [id, u.name, d.field, d.old_value, d.new_value]);
      }
      return { number: t.number, diff };
    });
    if (res.diff.length) {
      await writeAudit(pool, req, { action: 'task.schedule', entityType: 'task', entityId: id,
        details: { number: res.number, start: b.start_date, due: b.due_date } });
    }
    return (await pool.query(`${listSql('$2')} WHERE t.id = $1`, [id, u.sub])).rows[0];
  });

  // Löschen (mit Kommentaren und Verlauf) bleibt Admins vorbehalten – auch bei Freigabe „Bearbeiten“
  app.delete('/api/tasks/:id', { preHandler: requireAdmin }, async (req) => {
    const id = idParam(req);
    const siteId = await requireSite(pool, req, 'tasks', id);
    const { rows } = await pool.query<{ number: number; title: string }>('DELETE FROM tasks WHERE id = $1 RETURNING number, title', [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'task.delete', entityType: 'task', entityId: id, siteId, details: { number: rows[0].number, title: rows[0].title } });
    return { ok: true };
  });

  /* ---------------------------------------------------------------- Kommentare */
  app.post('/api/tasks/:id/comments', async (req, reply) => {
    const u = mustUser(req);
    const id = idParam(req);
    const site = await requireSite(pool, req, 'tasks', id);
    const b = z.object({ body: text(1, 5000) }).parse(req.body);
    const t = await withTx(pool, async (c) => {
      const { rows } = await c.query<{ number: number; title: string; created_by_sub: string }>(
        'SELECT number, title, created_by_sub FROM tasks WHERE id = $1', [id]);
      const task = rows[0];
      if (!task) throw notFound();
      await c.query('INSERT INTO task_comments (task_id, author_sub, author_name, body) VALUES ($1,$2,$3,$4)', [id, u.sub, u.name, b.body]);
      await c.query('UPDATE tasks SET updated_at = now(), updated_by = $2 WHERE id = $1', [id, u.name]);
      // Zuständige und Ersteller benachrichtigen (nicht sich selbst)
      const targets = new Map<string, string>();
      for (const p of await assigneesOf(c, id)) if (p.sub !== u.sub) targets.set(p.sub, p.username);
      if (task.created_by_sub !== u.sub && !targets.has(task.created_by_sub)) {
        const { rows: cr } = await c.query<{ username: string }>('SELECT username FROM werkbank_people WHERE sub = $1 AND role = ANY($2)', [task.created_by_sub, await editorRoles()]);
        if (cr[0]) targets.set(task.created_by_sub, cr[0].username);
      }
      for (const [sub, username] of targets) {
        if (!(await personSees(c, sub, site))) continue;
        await notify(c, { audience: `user:${username}`, kind: 'task.comment', title: `${u.name} hat #${task.number} kommentiert: ${task.title}`,
          body: b.body.slice(0, 200), link: link(id) });
      }
      return task;
    });
    await writeAudit(pool, req, { action: 'task.comment', entityType: 'task', entityId: id, details: { number: t.number, length: b.body.length } });
    reply.code(201);
    return { ok: true };
  });

  /* ---------------------------------------------------------------- Checkliste */
  const touch = async (c: DbClient, id: string, u: AuthUser) => {
    const r = await c.query('UPDATE tasks SET updated_at = now(), updated_by = $2 WHERE id = $1', [id, u.name]);
    if (!r.rowCount) throw notFound();
  };

  app.post('/api/tasks/:id/checklist', async (req, reply) => {
    const u = mustUser(req);
    const id = idParam(req);
    await requireSite(pool, req, 'tasks', id);
    const b = z.object({ text: line(1, 300) }).parse(req.body);
    const item = await withTx(pool, async (c) => {
      await touch(c, id, u);
      const { rows: n } = await c.query<{ n: number; max: number | null }>('SELECT count(*)::int AS n, max(sort_order) AS max FROM task_checklist WHERE task_id = $1', [id]);
      if (n[0]!.n >= 30) throw new HttpError(400, 'Höchstens 30 Punkte je Checkliste', 'task_checklist');
      const { rows } = await c.query('INSERT INTO task_checklist (task_id, text, sort_order) VALUES ($1,$2,$3) RETURNING id, text, done, done_by, sort_order',
        [id, b.text, (n[0]!.max ?? -1) + 1]);
      return rows[0];
    });
    await writeAudit(pool, req, { action: 'task.checklist.add', entityType: 'task', entityId: id });
    reply.code(201);
    return item;
  });

  app.put('/api/tasks/:id/checklist/:item', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    await requireSite(pool, req, 'tasks', id);
    const itemId = uuid.parse((req.params as { item: string }).item);
    const b = z.object({ text: line(1, 300).optional(), done: z.boolean().optional() }).parse(req.body);
    const item = await withTx(pool, async (c) => {
      await touch(c, id, u);
      const { rows } = await c.query(
        `UPDATE task_checklist SET text = COALESCE($3, text), done = COALESCE($4, done),
           done_by = CASE WHEN $4::boolean IS NULL THEN done_by WHEN $4 THEN $5 ELSE '' END
         WHERE id = $2 AND task_id = $1 RETURNING id, text, done, done_by, sort_order`, [id, itemId, b.text ?? null, b.done ?? null, u.name]);
      if (!rows[0]) throw notFound();
      return rows[0];
    });
    await writeAudit(pool, req, { action: 'task.checklist.update', entityType: 'task', entityId: id, details: { done: b.done } });
    return item;
  });

  app.delete('/api/tasks/:id/checklist/:item', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    await requireSite(pool, req, 'tasks', id);
    const itemId = uuid.parse((req.params as { item: string }).item);
    await withTx(pool, async (c) => {
      await touch(c, id, u);
      const r = await c.query('DELETE FROM task_checklist WHERE id = $2 AND task_id = $1', [id, itemId]);
      if (!r.rowCount) throw notFound();
    });
    await writeAudit(pool, req, { action: 'task.checklist.delete', entityType: 'task', entityId: id });
    return { ok: true };
  });
}

/** Stündlicher Hinweis-Job: fällige und überfällige Aufgaben an alle Zuständigen (ohne Zuständige oder wenn sie alle die Dienststelle verlassen haben: an deren Admins). */
export async function taskDueNotices(db: DbClient): Promise<number> {
  const { rows } = await db.query<{ id: string; number: number; title: string; site_id: string; assigned: boolean; people: { sub: string; username: string }[]; due: string; days: number }>(
    `SELECT id, number, title, site_id, NOT ${noAssignee('tasks')} AS assigned,
            COALESCE((SELECT json_agg(json_build_object('sub', a.sub, 'username', a.username) ORDER BY a.position) FROM task_assignees a JOIN werkbank_people p ON p.sub = a.sub
                       WHERE a.task_id = tasks.id AND ${personAtSite('tasks.site_id', true)}), '[]') AS people, to_char(due_date, 'YYYY-MM-DD') AS due, (due_date - current_date)::int AS days
       FROM tasks WHERE status <> 'done' AND due_date IS NOT NULL AND due_date <= current_date + 1`);
  let count = 0;
  for (const t of rows) {
    const step = dueStep(t.days);
    if (!step) continue;
    // überfällig: höchstens einmal pro Woche erinnern
    const key = step === 'overdue' ? `overdue:${Math.floor(-t.days / 7)}` : step;
    const dedupeKey = `task:${t.id}:${t.due}:${key}`;
    const note: Parameters<typeof notifySite>[2] = {
      kind: 'task.due',
      severity: step === 'overdue' ? 'error' : step === 'today' ? 'warning' : 'info',
      title: step === 'overdue' ? `Überfällig seit ${-t.days} Tag${t.days === -1 ? '' : 'en'}: #${t.number} ${t.title}`
        : step === 'today' ? `Heute fällig: #${t.number} ${t.title}` : `Morgen fällig: #${t.number} ${t.title}`,
      body: t.people.length ? '' : t.assigned ? 'Von den Zuständigen gehört niemand mehr zur Dienststelle' : 'Noch niemand zuständig',
      link: link(t.id), dedupeKey,
    };
    for (const p of t.people) await notify(db, { ...note, audience: `user:${p.username}`, dedupeKey: `${dedupeKey}:${p.sub}` });
    if (!t.people.length) await notifySite(db, t.site_id, note);
    count++;
  }
  return count;
}

/** Für die Startseite: eigene offene Aufgaben und Zähler */
export async function homeTasks(db: DbClient, sub: string, sites: string[]) {
  const [mine, counts] = await Promise.all([
    db.query(`${listSql('$1')} WHERE ${isAssigned('t', '$1')} AND t.site_id = ANY($2::uuid[]) AND t.status <> 'done'
      ORDER BY t.due_date NULLS LAST, CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, t.number LIMIT 6`, [sub, sites]),
    db.query<{ open: number; mine: number; overdue: number; unassigned: number }>(
      `SELECT count(*) FILTER (WHERE status <> 'done')::int AS open,
              count(*) FILTER (WHERE status <> 'done' AND ${isAssigned('tasks', '$1')})::int AS mine,
              count(*) FILTER (WHERE status <> 'done' AND due_date < current_date)::int AS overdue,
              count(*) FILTER (WHERE status <> 'done' AND ${noAssignee('tasks')})::int AS unassigned
         FROM tasks WHERE site_id = ANY($2::uuid[])`, [sub, sites]),
  ]);
  return { items: mine.rows, ...counts.rows[0]! };
}
