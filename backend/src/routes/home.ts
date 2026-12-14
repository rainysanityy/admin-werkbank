/** Startseite: das Wichtigste auf einen Blick (Admins: alles; UHD: Lager + Meldungen; Abteilungsleiter: Werkzeuge + Meldungen). */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { mustUser } from '../auth.js';
import { audiencesFor, LOW_STOCK_SQL } from '../notify.js';
import { homeTasks } from './tasks.js';
import type { ToolAccess } from '../toolAccess.js';
import { readHardeningReport, summarize, type HardeningCheck } from './hardening.js';

export async function homeRoutes(app: FastifyInstance, opts: { pool: pg.Pool; reportFile: string; appChecks: HardeningCheck[]; access: ToolAccess }) {
  const { pool } = opts;

  app.get('/api/home', async (req) => {
    const u = mustUser(req);
    const aud = audiencesFor(u);
    if (u.role === 'lead') {
      const unread = await pool.query(`SELECT n.id::text, n.kind, n.severity, n.title, n.link, n.created_at FROM notifications n
        WHERE n.audience = ANY($1) AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_sub = $2)
        ORDER BY n.created_at DESC LIMIT 5`, [aud, u.sub]);
      return { role: u.role, tools: await opts.access.allowedFor(u.role), notifications: unread.rows };
    }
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
      const [low, moves, counts, unread] = await stockQ;
      return { role: u.role, stock: { low: low.rows, movements: moves.rows, ...counts.rows[0] }, notifications: unread.rows };
    }
    const [[low, moves, counts, unread], monitors, problems, certs, inv, shares, audit, report, tasks] = await Promise.all([
      stockQ,
      pool.query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM monitors GROUP BY status'),
      pool.query(`SELECT id, name, group_name, status, status_since, last_message FROM monitors
                   WHERE status IN ('down','warn') ORDER BY CASE status WHEN 'down' THEN 0 ELSE 1 END, status_since LIMIT 8`),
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
    ]);
    const byStatus = Object.fromEntries(monitors.rows.map((r) => [r.status, r.n]));
    const all = [...(report?.checks ?? []), ...opts.appChecks];
    return {
      role: u.role,
      monitors: { total: monitors.rows.reduce((a, r) => a + r.n, 0), up: byStatus['up'] ?? 0, warn: byStatus['warn'] ?? 0, down: byStatus['down'] ?? 0,
        pending: byStatus['pending'] ?? 0, paused: byStatus['paused'] ?? 0, problems: problems.rows },
      certs: certs.rows,
      inventory: inv.rows[0],
      shares: { active: shares.rows[0]!.n },
      stock: { low: low.rows, movements: moves.rows, ...counts.rows[0] },
      hardening: { generatedAt: report?.generatedAt ?? null, ...summarize(all) },
      audit: audit.rows,
      notifications: unread.rows,
      tasks,
    };
  });
}
