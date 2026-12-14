/** Startseite: das Wichtigste auf einen Blick (Admins: alles; UHD/Abteilungsleiter: freigegebene Seiten und Werkzeuge + Meldungen). */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { mustUser } from '../auth.js';
import { audiencesFor, LOW_STOCK_SQL } from '../notify.js';
import { homeTasks } from './tasks.js';
import type { ToolAccess } from '../toolAccess.js';
import type { PageAccess } from '../pageAccess.js';
import { readHardeningReport, summarize, type HardeningCheck } from './hardening.js';

const PROBLEMS_SQL = `SELECT id, name, group_name, status, status_since, last_message FROM monitors
  WHERE status IN ('down','warn') ORDER BY CASE status WHEN 'down' THEN 0 ELSE 1 END, status_since LIMIT 8`;
const monitorSummary = (counts: { status: string; n: number }[], problems: unknown[]) => {
  const by = Object.fromEntries(counts.map((r) => [r.status, r.n]));
  return { total: counts.reduce((a, r) => a + r.n, 0), up: by['up'] ?? 0, warn: by['warn'] ?? 0, down: by['down'] ?? 0,
    pending: by['pending'] ?? 0, paused: by['paused'] ?? 0, problems };
};

/** Persönliche Anordnung der Startseite: Karten-ID, ausgeblendet, volle Breite. Unbekannte IDs ignoriert das Frontend. */
const layoutSchema = z.object({
  layout: z.array(z.object({ id: z.string().regex(/^[a-z_]{1,30}$/), hidden: z.boolean().default(false), wide: z.boolean().default(false) }))
    .max(40).refine((a) => new Set(a.map((x) => x.id)).size === a.length, 'Karte doppelt'),
});
const loadLayout = async (pool: pg.Pool, sub: string) =>
  (await pool.query<{ layout: unknown }>('SELECT layout FROM user_home_layout WHERE user_sub = $1', [sub])).rows[0]?.layout ?? null;

export async function homeRoutes(app: FastifyInstance, opts: { pool: pg.Pool; reportFile: string; appChecks: HardeningCheck[]; access: ToolAccess; pages: PageAccess }) {
  const { pool } = opts;

  app.get('/api/home', async (req) => {
    const u = mustUser(req);
    const pages = await opts.pages.pagesFor(u.role);
    const aud = audiencesFor(u, pages);
    const stockQ = Promise.all([
      pool.query(`SELECT * FROM (${LOW_STOCK_SQL}) x WHERE available < min_stock ORDER BY available, name LIMIT 10`),
      pool.query(`SELECT id::text, article_name, serial_no, kind, quantity, person, ticket, created_by, created_at
                    FROM stock_movements ORDER BY created_at DESC LIMIT 6`),
      pool.query<{ articles: number; devices: number; issued: number }>(
        `SELECT (SELECT count(*)::int FROM stock_articles) AS articles,
                (SELECT count(*)::int FROM stock_devices WHERE status = 'stock') AS devices,
                (SELECT count(*)::int FROM stock_devices WHERE status = 'issued') AS issued`),
      pool.query(`SELECT n.id::text, n.kind, n.severity, n.title, n.link, n.created_at FROM notifications n
                   WHERE n.audience = ANY($1) AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_sub = $2)
                   ORDER BY n.created_at DESC LIMIT 5`, [aud, u.sub]),
    ]);
    if (u.role !== 'admin') {
      const tools = await opts.access.allowedFor(u.role);
      const [low, moves, counts, unread] = await stockQ;
      const [tasks, monitors] = await Promise.all([
        pages.aufgaben ? homeTasks(pool, u.sub) : null,
        pages.uptime ? Promise.all([
          pool.query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM monitors GROUP BY status'),
          pool.query(PROBLEMS_SQL),
        ]) : null,
      ]);
      return {
        role: u.role, pages, tools, notifications: unread.rows, layout: await loadLayout(pool, u.sub),
        stock: pages.lager ? { low: low.rows, movements: moves.rows, ...counts.rows[0] } : undefined,
        tasks: tasks ?? undefined,
        monitors: monitors ? monitorSummary(monitors[0].rows, monitors[1].rows) : undefined,
      };
    }
    const [[low, moves, counts, unread], monitors, problems, certs, inv, shares, audit, report, tasks, layout] = await Promise.all([
      stockQ,
      pool.query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM monitors GROUP BY status'),
      pool.query(PROBLEMS_SQL),
      pool.query(`SELECT * FROM (
                    SELECT 'monitor' AS source, id, name, cert_expires_at AS not_after FROM monitors WHERE cert_expires_at IS NOT NULL AND enabled
                    UNION ALL SELECT 'vault', id, name, cert_not_after FROM vault_items WHERE cert_not_after IS NOT NULL) x
                   WHERE not_after < now() + interval '30 days' ORDER BY not_after LIMIT 6`),
      pool.query<{ hosts: number; subnets: number; vault: number }>(
        `SELECT (SELECT count(*)::int FROM hosts) AS hosts, (SELECT count(*)::int FROM subnets) AS subnets,
                (SELECT count(*)::int FROM vault_items) AS vault`),
      pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM shares WHERE revoked_at IS NULL AND expires_at > now() AND downloads < max_downloads AND failed_pins < 5 AND enc_data IS NOT NULL`),
      pool.query(`SELECT id::text, ts, actor_name, action, entity_type, outcome FROM audit_log ORDER BY ts DESC LIMIT 8`),
      readHardeningReport(opts.reportFile),
      homeTasks(pool, u.sub),
      loadLayout(pool, u.sub),
    ]);
    const all = [...(report?.checks ?? []), ...opts.appChecks];
    return {
      role: u.role,
      monitors: monitorSummary(monitors.rows, problems.rows),
      certs: certs.rows,
      inventory: inv.rows[0],
      shares: { active: shares.rows[0]!.n },
      stock: { low: low.rows, movements: moves.rows, ...counts.rows[0] },
      hardening: { generatedAt: report?.generatedAt ?? null, ...summarize(all) },
      audit: audit.rows,
      notifications: unread.rows,
      tasks,
      layout,
    };
  });

  /** Eigene Startseite speichern (jede Rolle, nur für das eigene Konto); leeres Layout = Standard. */
  app.put('/api/home', async (req) => {
    const u = mustUser(req);
    const { layout } = layoutSchema.parse(req.body);
    if (layout.length === 0) await pool.query('DELETE FROM user_home_layout WHERE user_sub = $1', [u.sub]);
    else await pool.query(`INSERT INTO user_home_layout (user_sub, layout) VALUES ($1, $2::jsonb)
                             ON CONFLICT (user_sub) DO UPDATE SET layout = EXCLUDED.layout, updated_at = now()`, [u.sub, JSON.stringify(layout)]);
    return { ok: true };
  });
}
