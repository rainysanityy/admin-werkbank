/**
 * Wartungsfenster: Monitore im Zeitraum stumm schalten (keine Alarme, zählt nicht gegen die Verfügbarkeit)
 * und – wenn gewünscht – auf der öffentlichen Statusseite ankündigen.
 * Gehört zur Seite „Uptime“ (Rollenverwaltung: Lesen = ansehen, Bearbeiten = planen/beenden).
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { requireSite, siteForNew, siteScope } from '../sites.js';
import { HttpError, line, notFound, text, uuid } from '../util.js';
import { sameSite } from '../sitesSwitch.js';

const MAX_MS = 14 * 24 * 3600 * 1000;

export const windowBody = z.object({
  title: line(1, 120),
  description: text(0, 1000).default(''),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }),
  all_monitors: z.boolean().default(false),
  monitor_ids: z.array(uuid).max(500).default([]),
  public: z.boolean().default(true),
  announce_hours: z.number().int().min(0).max(720).default(48),
  site_id: uuid.optional(),
}).strict().superRefine((w, ctx) => {
  const s = Date.parse(w.starts_at); const e = Date.parse(w.ends_at);
  if (!(e > s)) ctx.addIssue({ code: 'custom', path: ['ends_at'], message: 'Das Ende muss nach dem Beginn liegen' });
  else if (e - s > MAX_MS) ctx.addIssue({ code: 'custom', path: ['ends_at'], message: 'Ein Wartungsfenster darf höchstens 14 Tage dauern' });
  if (e < Date.now()) ctx.addIssue({ code: 'custom', path: ['ends_at'], message: 'Das Ende liegt in der Vergangenheit' });
  if (!w.all_monitors && w.monitor_ids.length === 0) ctx.addIssue({ code: 'custom', path: ['monitor_ids'], message: 'Bitte mindestens einen Monitor wählen' });
  if (new Set(w.monitor_ids).size !== w.monitor_ids.length) ctx.addIssue({ code: 'custom', path: ['monitor_ids'], message: 'Monitor doppelt gewählt' });
});

const LIST_SQL = `
  SELECT w.id, w.title, w.description, w.starts_at, w.ends_at, w.all_monitors, w.monitor_ids, w.public, w.announce_hours,
         w.created_by, w.created_at, w.updated_by, w.updated_at, w.cancelled_at, w.site_id, (SELECT x.name FROM sites x WHERE x.id = w.site_id) AS site_name,
         CASE WHEN w.cancelled_at IS NOT NULL THEN 'cancelled' WHEN now() >= w.ends_at THEN 'done'
              WHEN now() >= w.starts_at THEN 'active' ELSE 'planned' END AS state,
         (SELECT coalesce(json_agg(json_build_object('id', m.id, 'name', m.name) ORDER BY lower(m.name)), '[]'::json)
            FROM monitors m WHERE ${sameSite('m.site_id', 'w.site_id')} AND (w.all_monitors OR m.id = ANY(w.monitor_ids))) AS monitors
    FROM maintenance_windows w`;

export async function maintenanceRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;

  const checkMonitors = async (ids: string[], site: string) => {
    if (!ids.length) return;
    const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM monitors WHERE id = ANY($1::uuid[]) AND ${sameSite('site_id', '$2::uuid')}`, [ids, site]);
    if (rows[0]!.n !== ids.length) throw new HttpError(400, 'Ein gewählter Monitor existiert nicht mehr oder gehört nicht hierher', 'monitor_unknown');
  };

  // Laufende und geplante, dazu die letzten 30 Tage
  app.get('/api/maintenance', async (req) => (await pool.query(
    `${LIST_SQL} WHERE w.site_id = ANY($1::uuid[]) AND w.ends_at > now() - interval '30 days'
      ORDER BY (w.cancelled_at IS NULL AND w.ends_at > now()) DESC, w.starts_at`, [await siteScope(pool, req)])).rows);

  // Die öffentliche Statusseite gehört der Haupt-Dienststelle: nur ihre Personen kündigen dort etwas an
  app.post('/api/maintenance', async (req, reply) => {
    const u = mustUser(req);
    const b = windowBody.parse(req.body);
    if (!u.main) b.public = false;
    const site = await siteForNew(pool, u, b.site_id);
    await checkMonitors(b.monitor_ids, site);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO maintenance_windows (title, description, starts_at, ends_at, all_monitors, monitor_ids, public, announce_hours, created_by, site_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [b.title, b.description, b.starts_at, b.ends_at, b.all_monitors, b.all_monitors ? [] : b.monitor_ids, b.public, b.announce_hours, u.username, site]);
    await writeAudit(pool, req, { action: 'maintenance.create', entityType: 'maintenance', entityId: rows[0]!.id,
      details: { title: b.title, from: b.starts_at, to: b.ends_at, monitors: b.all_monitors ? 'alle' : b.monitor_ids.length, public: b.public } });
    reply.code(201);
    return rows[0];
  });

  app.put('/api/maintenance/:id', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = windowBody.parse(req.body);
    await checkMonitors(b.monitor_ids, await requireSite(pool, req, 'maintenance_windows', id));
    if (!u.main) b.public = (await pool.query<{ public: boolean }>('SELECT public FROM maintenance_windows WHERE id = $1', [id])).rows[0]?.public ?? false;
    const r = await pool.query(
      `UPDATE maintenance_windows SET title=$1, description=$2, starts_at=$3, ends_at=$4, all_monitors=$5, monitor_ids=$6, public=$7,
              announce_hours=$8, updated_by=$9, updated_at=now()
        WHERE id=$10 AND cancelled_at IS NULL AND ends_at > now()`,
      [b.title, b.description, b.starts_at, b.ends_at, b.all_monitors, b.all_monitors ? [] : b.monitor_ids, b.public, b.announce_hours, u.username, id]);
    if (!r.rowCount) throw new HttpError(409, 'Das Wartungsfenster ist beendet oder abgesagt und kann nicht mehr geändert werden.', 'maintenance_closed');
    await writeAudit(pool, req, { action: 'maintenance.update', entityType: 'maintenance', entityId: id,
      details: { title: b.title, from: b.starts_at, to: b.ends_at, monitors: b.all_monitors ? 'alle' : b.monitor_ids.length, public: b.public } });
    return { ok: true };
  });

  // Laufende Wartung vorzeitig beenden, geplante absagen
  app.post('/api/maintenance/:id/end', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'maintenance_windows', id);
    const { rows } = await pool.query<{ title: string; active: boolean }>(
      `UPDATE maintenance_windows SET
              ends_at = CASE WHEN now() >= starts_at THEN greatest(now(), starts_at + interval '1 second') ELSE ends_at END,
              cancelled_at = CASE WHEN now() < starts_at THEN now() ELSE NULL END,
              updated_by = $2, updated_at = now()
        WHERE id = $1 AND cancelled_at IS NULL AND ends_at > now()
        RETURNING title, cancelled_at IS NULL AS active`, [id, u.username]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: rows[0].active ? 'maintenance.end' : 'maintenance.cancel', entityType: 'maintenance', entityId: id, details: { title: rows[0].title } });
    return { ok: true };
  });
}
