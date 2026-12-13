/**
 * Öffentliche Statusseite (ohne Anmeldung): nur Monitore mit öffentlichem Namen.
 * Bewusst minimal – kein Ziel, keine IP, kein Port, keine Meldungstexte, keine Latenzen.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';

const PUBLIC_STATUS: Record<string, string> = { up: 'up', warn: 'degraded', down: 'down', pending: 'unknown', paused: 'maintenance' };
const CACHE_MS = 30_000;

export async function publicStatusRoutes(app: FastifyInstance, opts: { pool: pg.Pool; title: string }) {
  const { pool } = opts;
  let cache: { at: number; body: unknown } | null = null;

  app.get('/api/public/status', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (_req, reply) => {
    reply.header('X-Robots-Tag', 'noindex');
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.body;
    const [services, days] = await Promise.all([
      pool.query<{ id: string; name: string; group_name: string; status: string }>(
        `SELECT id, public_name AS name, public_group AS group_name, status FROM monitors
          WHERE public_name IS NOT NULL ORDER BY lower(public_group), lower(public_name)`),
      pool.query<{ monitor_id: string; day: string; total: number; ok: number }>(
        `SELECT c.monitor_id, to_char(date_trunc('day', c.ts AT TIME ZONE 'Europe/Berlin'), 'YYYY-MM-DD') AS day,
                count(*)::int AS total, count(*) FILTER (WHERE c.ok)::int AS ok
           FROM monitor_checks c JOIN monitors m ON m.id = c.monitor_id
          WHERE m.public_name IS NOT NULL AND c.ts > now() - interval '30 days' GROUP BY 1, 2`),
    ]);
    // Interne IDs nicht herausgeben: fortlaufende Nummer je Antwort
    const byMonitor = new Map<string, { day: string; uptime: number }[]>();
    for (const d of days.rows) {
      const list = byMonitor.get(d.monitor_id) ?? [];
      list.push({ day: d.day, uptime: d.total ? Math.round((10000 * d.ok) / d.total) / 100 : 100 });
      byMonitor.set(d.monitor_id, list);
    }
    const items = services.rows.map((s, i) => {
      const daily = (byMonitor.get(s.id) ?? []).sort((a, b) => a.day.localeCompare(b.day));
      const totals = days.rows.filter((d) => d.monitor_id === s.id).reduce((a, d) => ({ t: a.t + d.total, ok: a.ok + d.ok }), { t: 0, ok: 0 });
      return { key: i + 1, name: s.name, group: s.group_name, status: PUBLIC_STATUS[s.status] ?? 'unknown',
        uptime30d: totals.t ? Math.round((10000 * totals.ok) / totals.t) / 100 : null, daily };
    });
    const worst = items.some((s) => s.status === 'down') ? 'down' : items.some((s) => s.status === 'degraded') ? 'degraded' : 'up';
    const body = { title: opts.title, updatedAt: new Date().toISOString(), overall: items.length ? worst : 'unknown', services: items };
    cache = { at: Date.now(), body };
    return body;
  });
}
