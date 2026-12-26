/**
 * Wiederkehrende Aufgaben (Seite „Aufgaben“): Regeln wie „monatlich am 1.: Zertifikate prüfen“, aus denen die
 * Werkbank selbst Karten im Kanban anlegt – in der ersten Spalte „Offen“, mit Zuständigen, Checkliste und Fälligkeit.
 *
 * - Lesen/Bearbeiten über die Seitenfreigabe „Aufgaben“ (Pfad /api/tasks/…); Löschen nur Admins oder wer die Regel angelegt hat.
 * - Der stündliche Lauf (server.ts) sperrt jede fällige Regel mit FOR UPDATE SKIP LOCKED und rückt next_due in derselben
 *   Transaktion weiter: auch mit zwei Bastion-Knoten entsteht jede Aufgabe genau einmal.
 * - „Nicht doppelt anlegen“: ist die letzte Aufgabe der Regel noch offen, wird der Termin übersprungen (gezählt).
 * - Nach einer Pause werden verpasste Termine nicht nachgeholt, nur der jüngste (keine Aufgabenflut).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser, type AuthUser } from '../auth.js';
import { withTx, type DbClient } from '../db.js';
import type { PageAccess } from '../pageAccess.js';
import { describe as describeRule, FREQS, firstDue, nextAfter, plan, upcoming, type Rule } from '../recurrence.js';
import { HttpError, conflict, forbidden, line, notFound, text, uuid } from '../util.js';
import { requireSite, siteForNew, siteScope } from '../sites.js';
import { allowedPeople, assigneeSubs, createTaskTx, linkSql, MAX_LINKS, normalizeLabels, TASK_PRIORITY, keepHidden, taskLinks, taskPeople, taskProjectName, uniqueIds } from './tasks.js';
import { mayLink, sameSite } from '../sitesSwitch.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT').refine((s) => !Number.isNaN(Date.parse(s)), 'Ungültiges Datum');
const label = line(1, 30).refine((s) => !/[,;]/.test(s), 'Schlagworte ohne Komma oder Semikolon');
const small = (min: number, max: number) => z.number().int().min(min).max(max);

const body = z.object({
  title: line(1, 200),
  description: text(0, 10_000).default(''),
  priority: z.enum(TASK_PRIORITY).default('normal'),
  assignee_subs: assigneeSubs.default([]),
  host_ids: z.array(uuid).max(MAX_LINKS).default([]),
  monitor_ids: z.array(uuid).max(MAX_LINKS).default([]),
  project_id: uuid.nullable().default(null),
  labels: z.array(label).max(8).default([]),
  checklist: z.array(line(1, 300)).max(30).default([]),
  freq: z.enum(FREQS),
  every: small(1, 12).default(1),
  weekday: small(1, 7).nullable().default(null),
  month_day: small(1, 31).nullable().default(null),
  month_week: small(1, 5).nullable().default(null),
  month: small(1, 12).nullable().default(null),
  lead_days: small(0, 60).default(0),
  skip_if_open: z.boolean().default(true),
  active: z.boolean().default(true),
  /** Ab wann gilt die Regel (erste Fälligkeit am oder nach diesem Tag); ohne Angabe ab heute */
  start_from: isoDate.nullable().default(null),
  site_id: uuid.optional(),
}).strict();
const updateBody = body.extend({ version: z.number().int().min(1) });
type Body = z.infer<typeof body>;

/** Regel bereinigen: nur die Felder, die zum Rhythmus gehören; Pflichtangaben prüfen */
export function checkRule(b: Pick<Body, 'freq' | 'every' | 'weekday' | 'month_day' | 'month_week' | 'month' | 'lead_days'>): Rule {
  const r: Rule = { freq: b.freq, every: b.every, weekday: null, month_day: null, month_week: null, month: null };
  if (b.freq === 'weekly') {
    if (!b.weekday) throw new HttpError(400, 'Bitte einen Wochentag wählen.', 'recurrence_weekday');
    r.weekday = b.weekday;
  }
  if (b.freq === 'monthly' || b.freq === 'quarterly' || b.freq === 'yearly') {
    if (b.month_week) {
      if (!b.weekday) throw new HttpError(400, 'Bitte den Wochentag wählen (z. B. zweiter Dienstag).', 'recurrence_weekday');
      r.month_week = b.month_week; r.weekday = b.weekday;
    } else r.month_day = b.month_day ?? 1;
  }
  if (b.freq === 'yearly') r.month = b.month ?? 1;
  // Vorlauf muss kürzer sein als der Abstand, sonst stünden zwei Termine gleichzeitig an
  const span = b.freq === 'daily' ? b.every : b.freq === 'weekly' ? 7 * b.every : 28 * (b.freq === 'monthly' ? 1 : b.freq === 'quarterly' ? 3 : 12) * b.every;
  if (b.lead_days >= span) throw new HttpError(400, `Der Vorlauf (${b.lead_days} Tage) muss kürzer sein als der Abstand zwischen zwei Terminen.`, 'recurrence_lead');
  return r;
}
const ruleOf = (row: Rule) => ({ freq: row.freq, every: row.every, weekday: row.weekday, month_day: row.month_day, month_week: row.month_week, month: row.month });
const sameRule = (a: Rule, b: Rule) => JSON.stringify(ruleOf(a)) === JSON.stringify(ruleOf(b));

const listSql = (viewer: string) => `SELECT r.id, r.title, r.description, r.priority, r.assignee_subs,
    COALESCE((SELECT json_agg(json_build_object('sub', x.sub, 'name', p.name) ORDER BY x.n) FROM unnest(r.assignee_subs) WITH ORDINALITY x(sub, n)
                JOIN werkbank_people p ON p.sub = x.sub), '[]') AS assignees, r.site_id, st.name AS site_name,${linkSql('r', viewer)},
    r.project_id, pr.name AS project_name, pr.color AS project_color, r.labels, r.checklist,
    r.freq, r.every, r.weekday, r.month_day, r.month_week, r.month, r.lead_days, r.skip_if_open, r.active,
    to_char(r.next_due, 'YYYY-MM-DD') AS next_due, to_char(r.next_due - r.lead_days, 'YYYY-MM-DD') AS next_create,
    r.last_task_id, t.number AS last_task_number, t.status AS last_task_status, r.last_run_at, r.created_count, r.skipped_count,
    to_char(r.last_skipped_due, 'YYYY-MM-DD') AS last_skipped_due, r.version, r.created_by_sub, r.created_by, r.created_at, r.updated_by, r.updated_at
  FROM task_recurrences r JOIN sites st ON st.id = r.site_id
  LEFT JOIN task_projects pr ON pr.id = r.project_id LEFT JOIN tasks t ON t.id = r.last_task_id AND ${sameSite('t.site_id', 'r.site_id')}`;

type Row = Rule & { id: string; site_id: string; title: string; description: string; priority: string; assignee_subs: string[]; host_ids: string[]; monitor_ids: string[];
  project_id: string | null; labels: string[]; checklist: string[]; lead_days: number; skip_if_open: boolean; active?: boolean; next_due: string; last_task_id: string | null;
  created_by_sub: string; created_by: string };
const withPreview = <T extends Row>(r: T) => ({ ...r, rule_text: describeRule(r), upcoming: upcoming(r, r.next_due, 4) });

/** Absender der angelegten Aufgaben (Verlauf: „Wiederkehrend“) */
const SYSTEM: AuthUser = { sub: 'system:wiederkehrend', username: 'werkbank', name: 'Wiederkehrend', email: null, sid: '', role: 'admin', main: true };

/** Eine Aufgabe aus der Regel anlegen (in der laufenden Transaktion); wer Aufgaben nicht mehr übernehmen darf, entfällt */
async function createFromRule(c: DbClient, pages: PageAccess, r: Row, due: string): Promise<{ id: string; number: number }> {
  const allowed = await allowedPeople(c, pages, r.assignee_subs, r.site_id);
  const assignees = r.assignee_subs.filter((s) => allowed.some((p) => p.sub === s));
  const note = assignees.length === r.assignee_subs.length ? ''
    : `\n\n(${r.assignee_subs.length === 1 ? 'Die hinterlegte zuständige Person darf' : 'Nicht alle hinterlegten Zuständigen dürfen'} ${r.assignee_subs.length === 1 ? 'keine Aufgaben mehr' : 'noch Aufgaben'} übernehmen.)`;
  // Gelöschte Server/Monitore entfernt schon ein Trigger; zur Sicherheit nur noch vorhandene übernehmen
  const [host, mon, proj] = await Promise.all([
    r.host_ids.length ? c.query<{ id: string }>(`SELECT id FROM hosts WHERE id = ANY($1::uuid[]) AND ${mayLink('$2::uuid', 'site_id')}`, [r.host_ids, r.site_id]) : null,
    r.monitor_ids.length ? c.query<{ id: string }>(`SELECT id FROM monitors WHERE id = ANY($1::uuid[]) AND ${mayLink('$2::uuid', 'site_id')}`, [r.monitor_ids, r.site_id]) : null,
    r.project_id ? c.query(`SELECT 1 FROM task_projects WHERE id = $1 AND ${sameSite('site_id', '$2::uuid')} AND NOT archived`, [r.project_id, r.site_id]) : null,
  ]);
  const t = await createTaskTx(c, pages, SYSTEM, {
    title: r.title, description: `${r.description}${note}`.slice(0, 10_000), status: 'open', priority: r.priority as Body['priority'],
    assignee_subs: assignees, due_date: due, host_ids: r.host_ids.filter((id) => host?.rows.some((x) => x.id === id)),
    monitor_ids: r.monitor_ids.filter((id) => mon?.rows.some((x) => x.id === id)),
    project_id: proj?.rowCount ? r.project_id : null, labels: r.labels, checklist: r.checklist,
  }, r.site_id);
  await c.query('UPDATE tasks SET recurrence_id = $2 WHERE id = $1', [t.id, r.id]);
  return t;
}

/**
 * Stündlicher Lauf: fällige Regeln abarbeiten. Liefert, wie viele Aufgaben angelegt und Termine übersprungen wurden.
 * `today` nur für Tests; sonst das Datum der Datenbank.
 */
export async function runRecurrences(pool: pg.Pool, pages: PageAccess, today?: string): Promise<{ created: number; skipped: number }> {
  const day = today ?? (await pool.query<{ d: string }>("SELECT to_char(current_date, 'YYYY-MM-DD') AS d")).rows[0]!.d;
  const out = { created: 0, skipped: 0 };
  for (let i = 0; i < 500; i++) {
    const done = await withTx(pool, async (c) => {
      const { rows } = await c.query<Row>(`SELECT id, site_id, title, description, priority, assignee_subs, host_ids, monitor_ids, project_id, labels, checklist,
          freq, every, weekday, month_day, month_week, month, lead_days, skip_if_open, to_char(next_due, 'YYYY-MM-DD') AS next_due, last_task_id, created_by_sub, created_by
        FROM task_recurrences WHERE active AND next_due - lead_days <= $1::date ORDER BY next_due LIMIT 1 FOR UPDATE SKIP LOCKED`, [day]);
      const r = rows[0];
      if (!r) return true;
      const p = plan(r, r.next_due, r.lead_days, day);
      if (!p) return true;
      const open = r.skip_if_open && r.last_task_id
        ? (await c.query("SELECT 1 FROM tasks WHERE id = $1 AND status <> 'done'", [r.last_task_id])).rowCount : 0;
      if (open) {
        await c.query(`UPDATE task_recurrences SET next_due = $2, last_run_at = now(), skipped_count = skipped_count + $3, last_skipped_due = $4 WHERE id = $1`,
          [r.id, p.next, p.skipped + 1, p.due]);
        await writeAudit(c, null, { action: 'task.recurrence.skip', entityType: 'task_recurrence', entityId: r.id, details: { title: r.title, due: p.due, reason: 'letzte Aufgabe noch offen' } });
        out.skipped += p.skipped + 1;
        return false;
      }
      const t = await createFromRule(c, pages, r, p.due);
      await c.query(`UPDATE task_recurrences SET next_due = $2, last_run_at = now(), last_task_id = $3, created_count = created_count + 1,
                       skipped_count = skipped_count + $4 WHERE id = $1`, [r.id, p.next, t.id, p.skipped]);
      await writeAudit(c, null, { action: 'task.recurrence.run', entityType: 'task_recurrence', entityId: r.id,
        details: { title: r.title, due: p.due, task: t.number, skipped: p.skipped } });
      out.created++; out.skipped += p.skipped;
      return false;
    });
    if (done) break;
  }
  return out;
}

export async function taskRecurrenceRoutes(app: FastifyInstance, opts: { pool: pg.Pool; pages: PageAccess }): Promise<void> {
  const { pool } = opts;
  const idOf = (req: FastifyRequest) => uuid.parse((req.params as { id: string }).id);
  const today = async () => (await pool.query<{ d: string }>("SELECT to_char(current_date, 'YYYY-MM-DD') AS d")).rows[0]!.d;
  const load = async (db: DbClient, id: string, viewer: string | null) => {
    const { rows } = await db.query<Row & { version: number }>(`${listSql('$2')} WHERE r.id = $1`, [id, viewer]);
    if (!rows[0]) throw notFound();
    return rows[0];
  };
  /** Verknüpfungen prüfen wie bei Aufgaben */
  const checkLinks = async (b: Body, site: string, sub: string, before: { host_ids: string[]; monitor_ids: string[] } | null) => {
    await taskPeople(pool, opts.pages, b.assignee_subs, site);
    b.host_ids = await keepHidden(pool, sub, 'hosts', before?.host_ids ?? [], uniqueIds(b.host_ids));
    b.monitor_ids = await keepHidden(pool, sub, 'monitors', before?.monitor_ids ?? [], uniqueIds(b.monitor_ids));
    await taskLinks(pool, b.host_ids, b.monitor_ids, site);
    await taskProjectName(pool, b.project_id, site);
  };

  app.get('/api/tasks/recurrences', async (req) => (await pool.query<Row>(`${listSql('$2')} WHERE r.site_id = ANY($1::uuid[]) ORDER BY r.active DESC, r.next_due, lower(r.title)`,
    [await siteScope(pool, req), mustUser(req).sub])).rows.map(withPreview));

  app.post('/api/tasks/recurrences', async (req, reply) => {
    const u = mustUser(req);
    const b = body.parse(req.body);
    const rule = checkRule(b);
    const site = await siteForNew(pool, u, b.site_id);
    await checkLinks(b, site, u.sub, null);
    const next = firstDue(rule, b.start_from ?? await today());
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO task_recurrences (title, description, priority, assignee_subs, host_ids, monitor_ids, project_id, labels, checklist, freq, every, weekday,
         month_day, month_week, month, lead_days, skip_if_open, active, next_due, created_by_sub, created_by, updated_by, site_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$21,$22) RETURNING id`,
      [b.title, b.description, b.priority, b.assignee_subs, b.host_ids, b.monitor_ids, b.project_id, normalizeLabels(b.labels), b.checklist,
        rule.freq, rule.every, rule.weekday, rule.month_day, rule.month_week, rule.month, b.lead_days, b.skip_if_open, b.active, next, u.sub, u.name, site]);
    const id = rows[0]!.id;
    await writeAudit(pool, req, { action: 'task.recurrence.create', entityType: 'task_recurrence', entityId: id, details: { title: b.title, rule: describeRule(rule), next_due: next } });
    reply.code(201);
    return withPreview(await load(pool, id, u.sub));
  });

  app.put('/api/tasks/recurrences/:id', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const before = await requireSite(pool, req, 'task_recurrences', id);
    const b = updateBody.parse(req.body);
    const rule = checkRule(b);
    const site = b.site_id && b.site_id !== before ? await siteForNew(pool, u, b.site_id) : before;
    const cur = await load(pool, id, null);
    await checkLinks(b, site, u.sub, site === before ? cur : null);
    if (cur.version !== b.version) throw conflict();
    // Rhythmus geändert, neuer Beginn oder wieder eingeschaltet → nächste Fälligkeit neu berechnen
    const recompute = !sameRule(cur, rule) || b.start_from !== null || (b.active && !cur.active);
    const next = recompute ? firstDue(rule, b.start_from ?? await today()) : cur.next_due;
    const r = await pool.query(
      `UPDATE task_recurrences SET title=$2, description=$3, priority=$4, assignee_subs=$5, host_ids=$6, monitor_ids=$7, project_id=$8, labels=$9, checklist=$10,
         freq=$11, every=$12, weekday=$13, month_day=$14, month_week=$15, month=$16, lead_days=$17, skip_if_open=$18, active=$19, next_due=$20,
         version = version + 1, updated_by=$21, updated_at=now(), site_id=$23 WHERE id=$1 AND version=$22`,
      [id, b.title, b.description, b.priority, b.assignee_subs, b.host_ids, b.monitor_ids, b.project_id, normalizeLabels(b.labels), b.checklist,
        rule.freq, rule.every, rule.weekday, rule.month_day, rule.month_week, rule.month, b.lead_days, b.skip_if_open, b.active, next, u.name, b.version, site]);
    if (!r.rowCount) throw conflict();
    await writeAudit(pool, req, { action: 'task.recurrence.update', entityType: 'task_recurrence', entityId: id,
      details: { title: b.title, rule: describeRule(rule), active: b.active, next_due: next } });
    return withPreview(await load(pool, id, u.sub));
  });

  /** Sofort eine Aufgabe für die nächste Fälligkeit anlegen (z. B. zum Ausprobieren); die Regel rückt weiter. */
  app.post('/api/tasks/recurrences/:id/run', async (req) => {
    const id = idOf(req);
    await requireSite(pool, req, 'task_recurrences', id);
    const t = await withTx(pool, async (c) => {
      const { rows } = await c.query<Row>(`SELECT id, site_id, title, description, priority, assignee_subs, host_ids, monitor_ids, project_id, labels, checklist,
          freq, every, weekday, month_day, month_week, month, lead_days, skip_if_open, to_char(next_due, 'YYYY-MM-DD') AS next_due, last_task_id, created_by_sub, created_by
        FROM task_recurrences WHERE id = $1 FOR UPDATE`, [id]);
      const r = rows[0];
      if (!r) throw notFound();
      const created = await createFromRule(c, opts.pages, r, r.next_due);
      await c.query(`UPDATE task_recurrences SET next_due = $2, last_run_at = now(), last_task_id = $3, created_count = created_count + 1, version = version + 1
                      WHERE id = $1`, [id, nextAfter(r, r.next_due), created.id]);
      return { ...created, due: r.next_due, title: r.title };
    });
    await writeAudit(pool, req, { action: 'task.recurrence.run', entityType: 'task_recurrence', entityId: id, details: { title: t.title, due: t.due, task: t.number, manual: true } });
    return { task_id: t.id, number: t.number, due: t.due };
  });

  app.delete('/api/tasks/recurrences/:id', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const siteId = await requireSite(pool, req, 'task_recurrences', id);
    const cur = await load(pool, id, null);
    if (u.role !== 'admin' && cur.created_by_sub !== u.sub) throw forbidden();
    await pool.query('DELETE FROM task_recurrences WHERE id = $1', [id]);
    await writeAudit(pool, req, { action: 'task.recurrence.delete', entityType: 'task_recurrence', entityId: id, siteId, details: { title: cur.title } });
    return { ok: true };
  });
}
