import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { HOST_RE } from '../checks.js';
import { checkAndStore, MONITOR_COLUMNS } from '../monitorRunner.js';
import { vaultVisible } from '../sites.js';
import { line, notFound, text, uuid } from '../util.js';

const monitorBody = z.object({
  name: line(1, 120),
  group_name: line(0, 80).default(''),
  kind: z.enum(['ping', 'tcp', 'http', 'tls']),
  target: line(1, 500),
  port: z.number().int().min(1).max(65535).nullable().default(null),
  interval_s: z.number().int().min(20).max(86400).default(60),
  timeout_ms: z.number().int().min(500).max(30000).default(5000),
  fail_threshold: z.number().int().min(1).max(10).default(2),
  expect_status: z.string().regex(/^[0-9]{3}(-[0-9]{3})?(,[0-9]{3}(-[0-9]{3})?)*$/).default('200-399'),
  keyword: line(0, 200).default(''),
  verify_tls: z.boolean().default(true),
  cert_warn_days: z.number().int().min(0).max(365).default(21),
  enabled: z.boolean().default(true),
  notes: text(0, 2000).default(''),
  host_id: uuid.nullable().default(null),
  // Öffentliche Statusseite: leer = nicht öffentlich
  public_name: line(0, 80).nullable().default(null).transform((v) => (v ? v : null)),
  public_group: line(0, 60).default(''),
}).superRefine((m, ctx) => {
  if (m.kind === 'http') {
    let ok = false;
    try { const u = new URL(m.target); ok = u.protocol === 'http:' || u.protocol === 'https:'; } catch { ok = false; }
    if (!ok) ctx.addIssue({ code: 'custom', path: ['target'], message: 'Bitte eine URL mit http:// oder https:// angeben' });
  } else if (!HOST_RE.test(m.target)) {
    ctx.addIssue({ code: 'custom', path: ['target'], message: 'Bitte einen Hostnamen oder eine IP-Adresse angeben' });
  }
  if ((m.kind === 'tcp' || m.kind === 'tls') && !m.port) {
    ctx.addIssue({ code: 'custom', path: ['port'], message: 'Für TCP- und TLS-Prüfungen ist ein Port nötig' });
  }
});
type MonitorBody = z.infer<typeof monitorBody>;

const LIST_SQL = `
  SELECT m.id, m.name, m.group_name, m.kind, m.target, m.port, m.interval_s, m.enabled, m.status, m.status_since,
         m.last_checked_at, m.last_message, m.last_latency_ms, m.cert_expires_at, m.host_id, m.public_name, m.public_group, h.hostname AS host_name,
         (SELECT round(100.0 * count(*) FILTER (WHERE c.ok) / NULLIF(count(*),0), 2)
            FROM monitor_checks c WHERE c.monitor_id = m.id AND NOT c.maint AND c.ts > now() - interval '24 hours') AS uptime_24h,
         (SELECT coalesce(json_agg(json_build_array(s.status, s.latency_ms) ORDER BY s.ts), '[]'::json)
            FROM (SELECT CASE WHEN maint THEN 'maint' ELSE status END AS status, latency_ms, ts FROM monitor_checks c WHERE c.monitor_id = m.id ORDER BY ts DESC LIMIT 40) s) AS recent
    FROM monitors m LEFT JOIN hosts h ON h.id = m.host_id`;

export async function monitorRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;

  app.get('/api/monitors', async () => {
    const { rows } = await pool.query(`${LIST_SQL} ORDER BY m.group_name, lower(m.name)`);
    return rows;
  });

  app.get('/api/dashboard', async (req) => {
    // Vault-Metadaten (Zertifikatsnamen) nur für Admins
    const vaultSql = req.user?.role === 'admin' ? `UNION ALL
                    SELECT 'vault', v.id, v.name, v.cert_not_after FROM vault_items v WHERE v.cert_not_after IS NOT NULL AND ${vaultVisible('$1')}` : '';
    const [monitors, events, certs] = await Promise.all([
      pool.query(`${LIST_SQL} ORDER BY CASE m.status WHEN 'down' THEN 0 WHEN 'warn' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END, m.group_name, lower(m.name)`),
      pool.query(`SELECT e.id, e.ts, e.from_status, e.to_status, e.message, m.id AS monitor_id, m.name
                    FROM monitor_events e JOIN monitors m ON m.id = e.monitor_id ORDER BY e.ts DESC LIMIT 15`),
      // ablaufende Zertifikate: aus Monitoren (live gesehen) und aus dem Vault
      pool.query(`SELECT * FROM (
                    SELECT 'monitor' AS source, id, name, cert_expires_at AS not_after FROM monitors WHERE cert_expires_at IS NOT NULL AND enabled
                    ${vaultSql}) x
                   WHERE not_after < now() + interval '60 days' ORDER BY not_after LIMIT 20`, vaultSql ? [req.user!.sub] : []),
    ]);
    return { monitors: monitors.rows, events: events.rows, expiringCerts: certs.rows };
  });

  app.get('/api/monitors/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const m = await pool.query('SELECT * FROM monitors WHERE id = $1', [id]);
    if (!m.rows[0]) throw notFound();
    const [stats, daily, series, events, checks] = await Promise.all([
      pool.query(`SELECT
          round(100.0 * count(*) FILTER (WHERE ok AND ts > now() - interval '24 hours') / NULLIF(count(*) FILTER (WHERE ts > now() - interval '24 hours'),0), 2) AS uptime_24h,
          round(100.0 * count(*) FILTER (WHERE ok AND ts > now() - interval '7 days') / NULLIF(count(*) FILTER (WHERE ts > now() - interval '7 days'),0), 2) AS uptime_7d,
          round(100.0 * count(*) FILTER (WHERE ok) / NULLIF(count(*),0), 2) AS uptime_30d,
          round(avg(latency_ms) FILTER (WHERE ts > now() - interval '24 hours')) AS avg_latency_24h,
          max(latency_ms) FILTER (WHERE ts > now() - interval '24 hours') AS max_latency_24h
        FROM monitor_checks WHERE monitor_id = $1 AND NOT maint AND ts > now() - interval '30 days'`, [id]),
      pool.query(`SELECT to_char(date_trunc('day', ts AT TIME ZONE 'Europe/Berlin'), 'YYYY-MM-DD') AS day,
                         count(*)::int AS total, count(*) FILTER (WHERE ok)::int AS ok
                    FROM monitor_checks WHERE monitor_id = $1 AND NOT maint AND ts > now() - interval '30 days' GROUP BY 1 ORDER BY 1`, [id]),
      pool.query(`SELECT to_timestamp(floor(extract(epoch FROM ts) / 900) * 900) AS t,
                         round(avg(latency_ms))::int AS latency, bool_and(ok) AS ok
                    FROM monitor_checks WHERE monitor_id = $1 AND ts > now() - interval '24 hours' GROUP BY 1 ORDER BY 1`, [id]),
      pool.query('SELECT ts, from_status, to_status, message FROM monitor_events WHERE monitor_id = $1 ORDER BY ts DESC LIMIT 50', [id]),
      pool.query('SELECT ts, status, latency_ms, message, maint FROM monitor_checks WHERE monitor_id = $1 ORDER BY ts DESC LIMIT 50', [id]),
    ]);
    return { monitor: m.rows[0], stats: stats.rows[0], daily: daily.rows, series: series.rows, events: events.rows, checks: checks.rows };
  });

  const values = (b: MonitorBody) => [b.name, b.group_name, b.kind, b.target, b.kind === 'ping' || b.kind === 'http' ? null : b.port,
    b.interval_s, b.timeout_ms, b.fail_threshold, b.expect_status, b.keyword, b.verify_tls, b.cert_warn_days, b.enabled, b.notes, b.host_id, b.public_name, b.public_group];

  // Ob ein Dienst auf der öffentlichen Statusseite erscheint, entscheiden nur Admins
  const publicFields = async (req: { user?: { role: string } | null }, b: MonitorBody, id: string | null): Promise<MonitorBody> => {
    if (req.user?.role === 'admin') return b;
    if (!id) return { ...b, public_name: null };
    const { rows } = await pool.query<{ public_name: string | null; public_group: string }>('SELECT public_name, public_group FROM monitors WHERE id = $1', [id]);
    return rows[0] ? { ...b, public_name: rows[0].public_name, public_group: rows[0].public_group } as MonitorBody : b;
  };

  app.post('/api/monitors', async (req, reply) => {
    const b = await publicFields(req, monitorBody.parse(req.body), null);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO monitors (name, group_name, kind, target, port, interval_s, timeout_ms, fail_threshold, expect_status, keyword,
                             verify_tls, cert_warn_days, enabled, notes, host_id, public_name, public_group, created_by, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, CASE WHEN $13 THEN 'pending' ELSE 'paused' END) RETURNING id`,
      [...values(b), req.user!.username],
    );
    await writeAudit(pool, req, { action: 'monitor.create', entityType: 'monitor', entityId: rows[0]!.id, details: { name: b.name, kind: b.kind, target: b.target } });
    reply.code(201);
    return rows[0];
  });

  app.put('/api/monitors/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = await publicFields(req, monitorBody.parse(req.body), id);
    const r = await pool.query(
      `UPDATE monitors SET name=$1, group_name=$2, kind=$3, target=$4, port=$5, interval_s=$6, timeout_ms=$7, fail_threshold=$8,
              expect_status=$9, keyword=$10, verify_tls=$11, cert_warn_days=$12, enabled=$13, notes=$14, host_id=$15, public_name=$16, public_group=$17, updated_at=now(),
              status = CASE WHEN NOT $13 THEN 'paused' WHEN status = 'paused' THEN 'pending' ELSE status END,
              last_checked_at = NULL, fail_count = 0
        WHERE id = $18`,
      [...values(b), id],
    );
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'monitor.update', entityType: 'monitor', entityId: id, details: { name: b.name, kind: b.kind, target: b.target, enabled: b.enabled, public: b.public_name } });
    return { ok: true };
  });

  app.delete('/api/monitors/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const r = await pool.query<{ name: string }>('DELETE FROM monitors WHERE id = $1 RETURNING name', [id]);
    if (!r.rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'monitor.delete', entityType: 'monitor', entityId: id, details: { name: r.rows[0].name } });
    return { ok: true };
  });

  // Sofort prüfen (zählt wie eine geplante Prüfung)
  app.post('/api/monitors/:id/check', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const { rows } = await pool.query(`UPDATE monitors SET last_checked_at = now() WHERE id = $1 RETURNING ${MONITOR_COLUMNS}`, [id]);
    if (!rows[0]) throw notFound();
    return checkAndStore(pool, rows[0]);
  });
}
