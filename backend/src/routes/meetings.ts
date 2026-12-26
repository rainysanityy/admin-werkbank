/**
 * Besprechungen (Seite „Besprechungen“, Admins und Rollen mit Freigabe – Prüfung im Auth-Hook):
 * Notizen je Termin mit Teilnahme (anwesend, entschuldigt, fehlt), Tagesordnung, Beschlüssen, Aufgaben und Informationen.
 * Aufgaben lassen sich ins Kanban (Seite Aufgaben) übernehmen – nur wer Aufgaben bearbeiten darf. Die Besprechung zeigt
 * danach Nummer, Spalte und Zuständige der Aufgabe live an.
 *
 *  - Entwurf → Abschließen (unveränderlich, Protokoll) → Wieder öffnen nur durch Admins oder wer die Besprechung angelegt hat.
 *  - Folgetermin übernimmt Reihe, Ort, Leitung, Tagesordnung, Teilnehmende und alle noch offenen Aufgaben.
 *  - Optimistisches Sperren (version) gegen versehentliches Überschreiben; Texte im Browser nur als Text gerendert.
 *  - Eine Besprechung gehört zu einer Dienststelle, ihre Folgetermine und übernommenen Aufgaben auch. Wird eine Aufgabe später an eine
 *    andere Dienststelle übergeben, zeigt die Besprechung nur noch, dass es sie gibt (task_moved).
 *  - Protokoll ohne Notiztexte (nur Titel, Datum, Anzahl).
 */
import { personAtSite, requireSite, siteForNew, siteScope } from '../sites.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser, type AuthUser } from '../auth.js';
import type { DbClient } from '../db.js';
import { withTx } from '../db.js';
import type { PageAccess } from '../pageAccess.js';
import { conflict, HttpError, likeEscape, line, notFound, text, uuid } from '../util.js';
import { assigneeNamesSql, assigneeSubs, createTaskTx, TASK_PRIORITY } from './tasks.js';
import { mayLink, siteHidden } from '../sitesSwitch.js';

export const ATTENDANCE = ['open', 'present', 'excused', 'absent'] as const;
export const ITEM_KINDS = ['decision', 'task', 'info'] as const;
const MAX_PARTICIPANTS = 80;
const MAX_ITEMS = 150;
/** Volles Protokoll: 150 Punkte zu 1.000 Zeichen plus Notizen; gleiche Grenze im Proxy beachten */
const MEETING_BODY = 512 * 1024;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT').refine((s) => !Number.isNaN(Date.parse(s)), 'Ungültiges Datum');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Uhrzeit im Format HH:MM');
const sub = z.string().min(1).max(100);

const participant = z.object({
  name: line(1, 160),
  person_sub: sub.nullable().default(null),
  function: line(0, 80).default(''),
  attendance: z.enum(ATTENDANCE).default('open'),
});
const item = z.object({
  id: uuid.nullable().default(null),
  kind: z.enum(ITEM_KINDS),
  text: text(1, 1000),
  owner_name: line(0, 160).default(''),
  owner_sub: sub.nullable().default(null),
  due_date: isoDate.nullable().default(null),
});
const header = z.object({
  title: line(1, 160),
  series: line(0, 80).default(''),
  meeting_date: isoDate,
  start_time: time.nullable().default(null),
  end_time: time.nullable().default(null),
  location: line(0, 120).default(''),
  chair: line(0, 160).default(''),
  minute_taker: line(0, 160).default(''),
  agenda: text(0, 4000).default(''),
  notes: text(0, 20_000).default(''),
});
const lists = {
  participants: z.array(participant).max(MAX_PARTICIPANTS).default([]),
  items: z.array(item).max(MAX_ITEMS).default([]),
};
const createBody = header.extend({ ...lists, follow_up_of: uuid.nullable().default(null), site_id: uuid.optional() });
const updateBody = header.extend({ ...lists, version: z.number().int().min(1) });
const toTaskBody = z.object({
  /** ohne Angabe die verantwortliche Person aus dem Protokoll; leer = niemand */
  assignee_subs: assigneeSubs.optional(),
  project_id: uuid.nullable().default(null),
  priority: z.enum(TASK_PRIORITY).default('normal'),
});
type Participant = z.infer<typeof participant>;
type Item = z.infer<typeof item>;

/** Prüft Uhrzeiten und doppelte Teilnehmende (gleicher Name oder gleiches Konto) */
export function checkMeeting(b: { start_time: string | null; end_time: string | null; participants: Participant[] }): void {
  if (b.start_time && b.end_time && b.end_time < b.start_time) throw new HttpError(400, 'Das Ende liegt vor dem Beginn.', 'meeting_time');
  const seen = new Set<string>();
  for (const p of b.participants) {
    const k = p.person_sub ? `sub:${p.person_sub}` : `name:${p.name.toLowerCase()}`;
    const n = `name:${p.name.toLowerCase()}`;
    if (seen.has(k) || seen.has(n)) throw new HttpError(400, `„${p.name}“ steht doppelt in der Teilnehmerliste.`, 'meeting_participant');
    seen.add(k); seen.add(n);
  }
}

/** Titel einer übernommenen Aufgabe: erste Zeile des Punkts, höchstens 200 Zeichen */
export function taskTitle(t: string): string {
  const first = t.split('\n').map((x) => x.trim()).find(Boolean) ?? t.trim();
  return first.length > 200 ? `${first.slice(0, 199)}…` : first;
}
const deDate = (d: string) => d.split('-').reverse().join('.');

/** Aufgabe einer Besprechung nur, solange sie an derselben Dienststelle liegt; die Haupt-Dienststelle darf alle sehen (viewer = Platzhalter mit der sub, NULL = ungefiltert) */
const ownTask = (viewer: string) => `t.id = i.task_id AND ${mayLink('m.site_id', 't.site_id')} AND NOT ${siteHidden(viewer, 't.site_id')}`;
const listSql = (viewer: string) => `SELECT m.id, m.site_id, s.name AS site_name, m.title, m.series, to_char(m.meeting_date, 'YYYY-MM-DD') AS meeting_date,
    to_char(m.start_time, 'HH24:MI') AS start_time, to_char(m.end_time, 'HH24:MI') AS end_time, m.location, m.chair, m.minute_taker,
    m.status, m.finalized_at, m.finalized_by, m.version, m.created_by, m.created_at, m.updated_by, m.updated_at,
    (SELECT count(*)::int FROM meeting_participants p WHERE p.meeting_id = m.id) AS participants,
    (SELECT count(*)::int FROM meeting_participants p WHERE p.meeting_id = m.id AND p.attendance = 'present') AS present,
    (SELECT count(*)::int FROM meeting_participants p WHERE p.meeting_id = m.id AND p.attendance = 'excused') AS excused,
    (SELECT count(*)::int FROM meeting_participants p WHERE p.meeting_id = m.id AND p.attendance = 'absent') AS absent,
    (SELECT count(*)::int FROM meeting_items i WHERE i.meeting_id = m.id AND i.kind = 'decision') AS decisions,
    (SELECT count(*)::int FROM meeting_items i WHERE i.meeting_id = m.id AND i.kind = 'task') AS tasks,
    (SELECT count(*)::int FROM meeting_items i WHERE i.meeting_id = m.id AND i.kind = 'task' AND i.task_id IS NULL) AS tasks_pending,
    (SELECT count(*)::int FROM meeting_items i JOIN tasks t ON ${ownTask(viewer)} WHERE i.meeting_id = m.id AND t.status <> 'done') AS tasks_open
  FROM meetings m JOIN sites s ON s.id = m.site_id`;
const itemsSql = (viewer: string) => `SELECT i.id, i.position, i.kind, i.text, i.owner_name, i.owner_sub, to_char(i.due_date, 'YYYY-MM-DD') AS due_date, i.task_id,
    t.number AS task_number, t.title AS task_title, t.status AS task_status, col.name AS task_column, CASE WHEN t.id IS NOT NULL THEN ${assigneeNamesSql('t')} END AS task_assignee,
    (i.task_id IS NOT NULL AND t.id IS NULL) AS task_moved
  FROM meeting_items i JOIN meetings m ON m.id = i.meeting_id LEFT JOIN tasks t ON ${ownTask(viewer)} LEFT JOIN task_columns col ON col.id = t.column_id
  WHERE i.meeting_id = $1 ORDER BY i.position`;

export async function meetingRoutes(app: FastifyInstance, opts: { pool: pg.Pool; pages: PageAccess }): Promise<void> {
  const { pool } = opts;
  const idOf = (req: FastifyRequest, key = 'id') => uuid.parse((req.params as Record<string, string>)[key]);
  const canTasks = async (u: AuthUser) => u.role === 'admin' || (await opts.pages.pagesFor(u.role))['aufgaben'] === 'write';

  /** Konten, die es an dieser Dienststelle nicht (mehr) gibt, werden zu reinen Namen */
  const knownSubs = async (db: DbClient, subs: (string | null)[], site: string) => {
    const list = [...new Set(subs.filter((s): s is string => !!s))];
    if (!list.length) return new Set<string>();
    const { rows } = await db.query<{ sub: string }>(`SELECT p.sub FROM werkbank_people p WHERE p.sub = ANY($1) AND ${personAtSite('$2::uuid')}`, [list, site]);
    return new Set(rows.map((r) => r.sub));
  };

  const load = async (db: DbClient, id: string, lock = false, viewer: string | null = null) => {
    const { rows } = await db.query(`${listSql('$2').replace('SELECT m.id,', 'SELECT m.agenda, m.notes, m.created_by_sub, m.id,')} WHERE m.id = $1${lock ? ' FOR UPDATE OF m' : ''}`, [id, viewer]);
    if (!rows[0]) throw notFound();
    return rows[0] as Record<string, unknown> & { id: string; title: string; series: string; meeting_date: string; status: 'draft' | 'final'; version: number; created_by_sub: string; site_id: string };
  };
  const detail = async (id: string, u: AuthUser) => {
    const m = await load(pool, id, false, u.sub);
    const [p, i] = await Promise.all([
      pool.query('SELECT id, position, name, person_sub, function, attendance FROM meeting_participants WHERE meeting_id = $1 ORDER BY position', [id]),
      pool.query(itemsSql('$2'), [id, u.sub]),
    ]);
    const { created_by_sub, ...rest } = m;
    return { ...rest, participants: p.rows, items: i.rows, can_reopen: u.role === 'admin' || created_by_sub === u.sub, can_create_tasks: await canTasks(u) };
  };

  /** Teilnehmende und Punkte schreiben. Punkte behalten ihre ID (und damit eine übernommene Aufgabe). */
  const writeLists = async (c: pg.PoolClient, id: string, site: string, participants: Participant[], items: (Item & { carry_task?: string | null })[]) => {
    const known = await knownSubs(c, [...participants.map((p) => p.person_sub), ...items.map((x) => x.owner_sub)], site);
    await c.query('DELETE FROM meeting_participants WHERE meeting_id = $1', [id]);
    for (const [pos, p] of participants.entries()) {
      await c.query('INSERT INTO meeting_participants (meeting_id, position, name, person_sub, function, attendance) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, pos, p.name, p.person_sub && known.has(p.person_sub) ? p.person_sub : null, p.function, p.attendance]);
    }
    const { rows: existing } = await c.query<{ id: string; task_id: string | null }>('SELECT id, task_id FROM meeting_items WHERE meeting_id = $1', [id]);
    const byId = new Map(existing.map((r) => [r.id, r]));
    const keep = new Set<string>();
    for (const [pos, x] of items.entries()) {
      const owner = x.owner_sub && known.has(x.owner_sub) ? x.owner_sub : null;
      if (x.id && byId.has(x.id)) {
        keep.add(x.id);
        await c.query(
          `UPDATE meeting_items SET position = $3, kind = $4, text = $5, owner_name = $6, owner_sub = $7, due_date = $8,
             task_id = CASE WHEN $4 = 'task' THEN task_id ELSE NULL END WHERE id = $1 AND meeting_id = $2`,
          [x.id, id, pos, x.kind, x.text, x.owner_name, owner, x.due_date]);
      } else {
        // carry_task: nur serverseitig (Folgetermin übernimmt eine schon angelegte Kanban-Aufgabe)
        const { rows } = await c.query<{ id: string }>(
          'INSERT INTO meeting_items (meeting_id, position, kind, text, owner_name, owner_sub, due_date, task_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
          [id, pos, x.kind, x.text, x.owner_name, owner, x.due_date, x.kind === 'task' ? x.carry_task ?? null : null]);
        keep.add(rows[0]!.id);
      }
    }
    const gone = existing.filter((r) => !keep.has(r.id)).map((r) => r.id);
    if (gone.length) await c.query('DELETE FROM meeting_items WHERE meeting_id = $1 AND id = ANY($2)', [id, gone]);
  };

  // ---------------------------------------------------------------- lesen
  app.get('/api/meetings', async (req) => {
    const q = z.object({ q: line(0, 100).default(''), series: line(0, 80).optional(), status: z.enum(['draft', 'final']).optional() }).loose().parse(req.query);
    const where = ['m.site_id = ANY($1::uuid[])'];
    const args: unknown[] = [await siteScope(pool, req)];
    const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
    if (q.series !== undefined) where.push(`lower(m.series) = lower(${arg(q.series)})`);
    if (q.status) where.push(`m.status = ${arg(q.status)}`);
    if (q.q) {
      const like = arg(`%${likeEscape(q.q)}%`);
      where.push(`(m.title ILIKE ${like} OR m.series ILIKE ${like} OR m.location ILIKE ${like} OR m.notes ILIKE ${like} OR m.agenda ILIKE ${like}
        OR EXISTS (SELECT 1 FROM meeting_items i WHERE i.meeting_id = m.id AND i.text ILIKE ${like})
        OR EXISTS (SELECT 1 FROM meeting_participants p WHERE p.meeting_id = m.id AND p.name ILIKE ${like}))`);
    }
    const { rows } = await pool.query(`${listSql(arg(mustUser(req).sub))} WHERE ${where.join(' AND ')}
      ORDER BY m.meeting_date DESC, m.start_time DESC NULLS LAST, m.created_at DESC LIMIT 500`, args);
    return rows;
  });

  /** Vorschläge: Reihen, Personen mit Werkbank-Konto, wer Aufgaben übernehmen kann, Projekte */
  app.get('/api/meetings/meta', async (req) => {
    const u = mustUser(req);
    const sites = await siteScope(pool, req);
    const atSite = `EXISTS (SELECT 1 FROM unnest($1::uuid[]) AS w(id) WHERE ${personAtSite('w.id')})`;
    const tasks = await canTasks(u);
    const editors = ['admin', ...(await opts.pages.rolesWith('aufgaben', 'write'))];
    const [series, people, taskPeople, projects] = await Promise.all([
      pool.query<{ series: string }>(`SELECT series FROM meetings WHERE series <> '' AND site_id = ANY($1::uuid[]) GROUP BY series ORDER BY max(meeting_date) DESC LIMIT 50`, [sites]),
      pool.query(`SELECT p.sub, p.name, p.role FROM werkbank_people p WHERE p.role IN ('admin','uhd','lead') AND ${atSite} ORDER BY lower(p.name) LIMIT 500`, [sites]),
      tasks ? pool.query(`SELECT p.sub, p.name FROM werkbank_people p WHERE p.role = ANY($2) AND ${atSite} ORDER BY lower(p.name)`, [sites, editors]) : null,
      tasks ? pool.query('SELECT id, name, color FROM task_projects WHERE NOT archived AND site_id = ANY($1::uuid[]) ORDER BY lower(name)', [sites]) : null,
    ]);
    return { series: series.rows.map((r) => r.series), people: people.rows, can_create_tasks: tasks, task_people: taskPeople?.rows ?? [], projects: projects?.rows ?? [] };
  });

  app.get('/api/meetings/:id', async (req) => {
    const id = idOf(req);
    await requireSite(pool, req, 'meetings', id);
    return detail(id, mustUser(req));
  });

  // ---------------------------------------------------------------- anlegen, ändern, abschließen
  app.post('/api/meetings', { bodyLimit: MEETING_BODY }, async (req, reply) => {
    const u = mustUser(req);
    const b = createBody.parse(req.body);
    // Folgetermine bleiben an der Dienststelle der vorigen Besprechung
    const site = b.follow_up_of ? await requireSite(pool, req, 'meetings', b.follow_up_of) : await siteForNew(pool, u, b.site_id);
    const id = await withTx(pool, async (c) => {
      let participants = b.participants;
      let items: (Item & { carry_task?: string | null })[] = b.items;
      let carried = 0;
      if (b.follow_up_of) {
        // Folgetermin: Teilnehmende (Teilnahme wieder offen) und noch offene Aufgaben übernehmen, Rest aus dem Formular
        const prev = await load(c, b.follow_up_of);
        if (!participants.length) {
          participants = (await c.query<Participant>('SELECT name, person_sub, function FROM meeting_participants WHERE meeting_id = $1 ORDER BY position', [prev.id]))
            .rows.map((p) => ({ ...p, attendance: 'open' as const }));
        }
        const { rows: open } = await c.query<Item & { task_id: string | null }>(
          `SELECT i.kind, i.text, i.owner_name, i.owner_sub, to_char(i.due_date, 'YYYY-MM-DD') AS due_date, i.task_id
             FROM meeting_items i JOIN meetings m ON m.id = i.meeting_id LEFT JOIN tasks t ON ${ownTask('NULL')}
            WHERE i.meeting_id = $1 AND i.kind = 'task' AND (i.task_id IS NULL OR t.status <> 'done') ORDER BY i.position`, [prev.id]);
        carried = open.length;
        // Übernommene Aufgaben zeigen auch im Folgetermin auf dieselbe Kanban-Karte
        items = [...open.map(({ task_id, ...x }) => ({ ...x, id: null, carry_task: task_id })), ...items].slice(0, MAX_ITEMS);
      }
      checkMeeting({ ...b, participants });
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO meetings (title, series, meeting_date, start_time, end_time, location, chair, minute_taker, agenda, notes, created_by_sub, created_by, updated_by, site_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12,$13) RETURNING id`,
        [b.title, b.series, b.meeting_date, b.start_time, b.end_time, b.location, b.chair, b.minute_taker, b.agenda, b.notes, u.sub, u.name, site]);
      await writeLists(c, rows[0]!.id, site, participants, items);
      return { id: rows[0]!.id, carried };
    });
    await writeAudit(pool, req, { action: 'meeting.create', entityType: 'meeting', entityId: id.id,
      details: { title: b.title, date: b.meeting_date, series: b.series || null, follow_up_of: b.follow_up_of, carried: id.carried } });
    reply.code(201);
    return detail(id.id, u);
  });

  app.put('/api/meetings/:id', { bodyLimit: MEETING_BODY }, async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const b = updateBody.parse(req.body);
    checkMeeting(b);
    const site = await requireSite(pool, req, 'meetings', id);
    await withTx(pool, async (c) => {
      const m = await load(c, id, true);
      if (m.status === 'final') throw new HttpError(409, 'Die Besprechung ist abgeschlossen. Zum Ändern erst wieder öffnen.', 'meeting_final');
      if (m.version !== b.version) throw conflict('Die Besprechung wurde zwischenzeitlich geändert. Bitte neu laden.');
      await c.query(
        `UPDATE meetings SET title=$2, series=$3, meeting_date=$4, start_time=$5, end_time=$6, location=$7, chair=$8, minute_taker=$9, agenda=$10, notes=$11,
           updated_by=$12, updated_at=now(), version=version+1 WHERE id=$1`,
        [id, b.title, b.series, b.meeting_date, b.start_time, b.end_time, b.location, b.chair, b.minute_taker, b.agenda, b.notes, u.name]);
      await writeLists(c, id, site, b.participants, b.items);
    });
    await writeAudit(pool, req, { action: 'meeting.update', entityType: 'meeting', entityId: id,
      details: { title: b.title, date: b.meeting_date, participants: b.participants.length, items: b.items.length } });
    return detail(id, u);
  });

  app.post('/api/meetings/:id/finalize', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    await requireSite(pool, req, 'meetings', id);
    const m = await withTx(pool, async (c) => {
      const m = await load(c, id, true);
      if (m.status === 'final') throw new HttpError(409, 'Die Besprechung ist bereits abgeschlossen.', 'meeting_final');
      await c.query(`UPDATE meetings SET status = 'final', finalized_at = now(), finalized_by = $2, updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, u.name.slice(0, 160)]);
      return m;
    });
    await writeAudit(pool, req, { action: 'meeting.finalize', entityType: 'meeting', entityId: id, details: { title: m.title, date: m.meeting_date } });
    return detail(id, u);
  });

  app.post('/api/meetings/:id/reopen', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    await requireSite(pool, req, 'meetings', id);
    const m = await withTx(pool, async (c) => {
      const m = await load(c, id, true);
      if (m.status !== 'final') throw new HttpError(409, 'Die Besprechung ist nicht abgeschlossen.', 'meeting_draft');
      if (u.role !== 'admin' && m.created_by_sub !== u.sub) throw new HttpError(403, 'Wieder öffnen dürfen Admins und wer die Besprechung angelegt hat.', 'not_owner');
      await c.query(`UPDATE meetings SET status = 'draft', finalized_at = NULL, finalized_by = '', updated_by = $2, updated_at = now(), version = version + 1 WHERE id = $1`, [id, u.name]);
      return m;
    });
    await writeAudit(pool, req, { action: 'meeting.reopen', entityType: 'meeting', entityId: id, details: { title: m.title, date: m.meeting_date } });
    return detail(id, u);
  });

  app.delete('/api/meetings/:id', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const siteId = await requireSite(pool, req, 'meetings', id);
    const m = await load(pool, id);
    if (u.role !== 'admin' && m.created_by_sub !== u.sub) throw new HttpError(403, 'Löschen dürfen Admins und wer die Besprechung angelegt hat.', 'not_owner');
    await pool.query('DELETE FROM meetings WHERE id = $1', [id]);
    await writeAudit(pool, req, { action: 'meeting.delete', entityType: 'meeting', entityId: id, details: { title: m.title, date: m.meeting_date, status: m.status }, siteId });
    return { ok: true };
  });

  // ---------------------------------------------------------------- Aufgaben ins Kanban übernehmen
  /** Legt für die Punkte (Art „Aufgabe“, noch nicht übernommen) je eine Aufgabe an. Auch nach dem Abschließen möglich. */
  const toTasks = async (req: FastifyRequest, id: string, only: string | null, b: z.infer<typeof toTaskBody>) => {
    const u = mustUser(req);
    const site = await requireSite(pool, req, 'meetings', id);
    if (!(await canTasks(u))) throw new HttpError(403, 'Aufgaben anlegen ist für Ihre Rolle nicht freigegeben (Seite Aufgaben: Bearbeiten).', 'tasks_not_granted');
    const created = await withTx(pool, async (c) => {
      const m = await load(c, id, true);
      const { rows: items } = await c.query<{ id: string; text: string; owner_name: string; owner_sub: string | null; due_date: string | null; task_id: string | null; kind: string }>(
        `SELECT id, kind, text, owner_name, owner_sub, to_char(due_date, 'YYYY-MM-DD') AS due_date, task_id FROM meeting_items
          WHERE meeting_id = $1 ${only ? 'AND id = $2' : ''} ORDER BY position FOR UPDATE`, only ? [id, only] : [id]);
      if (only) {
        const x = items[0];
        if (!x) throw notFound();
        if (x.kind !== 'task') throw new HttpError(400, 'Nur Punkte der Art „Aufgabe“ lassen sich übernehmen.', 'meeting_item_kind');
        if (x.task_id) throw new HttpError(409, 'Dieser Punkt ist schon als Aufgabe im Kanban.', 'meeting_item_linked');
      }
      const out: { item: string; id: string; number: number; assigned: boolean }[] = [];
      for (const x of items.filter((y) => y.kind === 'task' && !y.task_id)) {
        const description = [`Aus der Besprechung „${m.title}“ vom ${deDate(m.meeting_date)}${m.series ? ` (${m.series})` : ''}.`,
          x.owner_name ? `Verantwortlich laut Protokoll: ${x.owner_name}` : '', '', x.text].filter((s, i) => s || i === 2).join('\n');
        const input = { title: taskTitle(x.text), description, priority: b.priority, due_date: x.due_date, project_id: b.project_id, labels: ['Besprechung'] };
        // Zuständig: ausdrücklich gewählt, sonst die verantwortliche Person aus dem Protokoll, wenn sie Aufgaben übernehmen kann
        let t;
        if (b.assignee_subs) t = await createTaskTx(c, opts.pages, u, { ...input, assignee_subs: b.assignee_subs }, site);
        else {
          await c.query('SAVEPOINT meeting_task');
          try {
            t = await createTaskTx(c, opts.pages, u, { ...input, assignee_subs: x.owner_sub ? [x.owner_sub] : [] }, site);
            await c.query('RELEASE SAVEPOINT meeting_task');
          } catch (e) {
            if (!(e instanceof HttpError) || e.code !== 'task_assignee') throw e;
            await c.query('ROLLBACK TO SAVEPOINT meeting_task');
            t = await createTaskTx(c, opts.pages, u, { ...input, assignee_subs: [] }, site);
          }
        }
        await c.query('UPDATE meeting_items SET task_id = $2 WHERE id = $1', [x.id, t.id]);
        out.push({ item: x.id, id: t.id, number: t.number, assigned: t.assignees.length > 0 });
      }
      return { m, out };
    });
    for (const t of created.out) {
      await writeAudit(pool, req, { action: 'task.create', entityType: 'task', entityId: t.id,
        details: { number: t.number, from_meeting: id, assignee: t.assigned ? 'gesetzt' : 'keine' } });
    }
    if (created.out.length) {
      await writeAudit(pool, req, { action: 'meeting.tasks', entityType: 'meeting', entityId: id,
        details: { title: created.m.title, tasks: created.out.map((t) => t.number) } });
    }
    return { created: created.out.map(({ item: itemId, id: taskId, number }) => ({ item: itemId, task_id: taskId, number })), meeting: await detail(id, u) };
  };
  app.post('/api/meetings/:id/tasks', async (req) => toTasks(req, idOf(req), null, toTaskBody.parse(req.body ?? {})));
  app.post('/api/meetings/:id/items/:item/task', async (req) => toTasks(req, idOf(req), idOf(req, 'item'), toTaskBody.parse(req.body ?? {})));
}
