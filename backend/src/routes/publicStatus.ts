/**
 * Öffentliche Statusseite (ohne Anmeldung): nur Monitore mit öffentlichem Namen.
 * Bewusst minimal – kein Ziel, keine IP, kein Port, keine Meldungstexte, keine Latenzen.
 * Dazu die Verwaltung für Admins (Texte, Hinweis-Banner, welche Dienste, Reihenfolge) mit Vorschau.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { line, text, uuid } from '../util.js';
import { SITES_ON } from '../sitesSwitch.js';

const PUBLIC_STATUS: Record<string, string> = { up: 'up', warn: 'degraded', down: 'down', pending: 'unknown', paused: 'maintenance', maintenance: 'maintenance' };
const CACHE_MS = 30_000;

const settingsSchema = z.object({
  title: line(0, 80).default(''),
  intro: text(0, 500).default(''),
  notice: text(0, 300).default(''),
  notice_level: z.enum(['info', 'maintenance', 'warning', 'error']).default('info'),
  contact: line(0, 200).default(''),
  show_bars: z.boolean().default(true),
  show_percent: z.boolean().default(true),
});
type Settings = z.infer<typeof settingsSchema>;

const serviceSchema = z.object({
  id: uuid,
  public_name: line(0, 80).nullable().transform((v) => (v ? v : null)),
  public_group: line(0, 60).default(''),
  public_order: z.number().int().min(0).max(100000).default(0),
});
type ServiceDraft = z.infer<typeof serviceSchema>;
const draftSchema = z.object({ settings: settingsSchema, monitors: z.array(serviceSchema).max(1000) });

async function loadSettings(pool: pg.Pool): Promise<Settings> {
  const { rows } = await pool.query<Settings>('SELECT title, intro, notice, notice_level, contact, show_bars, show_percent FROM status_page WHERE id = 1');
  return rows[0] ?? settingsSchema.parse({});
}

/** Baut die öffentliche Antwort. draft = Vorschau mit ungespeicherten Änderungen. */
async function buildStatus(pool: pg.Pool, settings: Settings, fallbackTitle: string, draft?: ServiceDraft[]) {
  const all = await pool.query<{ id: string; name: string | null; group_name: string; public_order: number; status: string; site_id: string }>(
    'SELECT id, public_name AS name, public_group AS group_name, public_order, status, site_id FROM monitors');
  const overrides = new Map((draft ?? []).map((d) => [d.id, d]));
  const services = all.rows
    .map((m) => { const d = overrides.get(m.id); return d ? { ...m, name: d.public_name, group_name: d.public_group, public_order: d.public_order } : m; })
    .filter((m): m is typeof m & { name: string } => !!m.name)
    .sort((a, b) => a.public_order - b.public_order || a.group_name.localeCompare(b.group_name, 'de') || a.name.localeCompare(b.name, 'de'));
  const ids = services.map((s) => s.id);
  const days = ids.length ? await pool.query<{ monitor_id: string; day: string; total: number; ok: number }>(
    `SELECT monitor_id, to_char(date_trunc('day', ts AT TIME ZONE 'Europe/Berlin'), 'YYYY-MM-DD') AS day,
            count(*)::int AS total, count(*) FILTER (WHERE ok)::int AS ok
       FROM monitor_checks WHERE monitor_id = ANY($1::uuid[]) AND NOT maint AND ts > now() - interval '30 days' GROUP BY 1, 2`, [ids]) : { rows: [] };
  const byMonitor = new Map<string, { day: string; uptime: number }[]>();
  const totals = new Map<string, { t: number; ok: number }>();
  for (const d of days.rows) {
    byMonitor.set(d.monitor_id, [...(byMonitor.get(d.monitor_id) ?? []), { day: d.day, uptime: d.total ? Math.round((10000 * d.ok) / d.total) / 100 : 100 }]);
    const t = totals.get(d.monitor_id) ?? { t: 0, ok: 0 };
    totals.set(d.monitor_id, { t: t.t + d.total, ok: t.ok + d.ok });
  }
  // Interne IDs nicht herausgeben: fortlaufende Nummer je Antwort
  const items = services.map((s, i) => {
    const t = totals.get(s.id);
    return {
      key: i + 1, name: s.name, group: s.group_name, status: PUBLIC_STATUS[s.status] ?? 'unknown',
      uptime30d: settings.show_percent && t?.t ? Math.round((10000 * t.ok) / t.t) / 100 : null,
      daily: settings.show_bars ? (byMonitor.get(s.id) ?? []).sort((a, b) => a.day.localeCompare(b.day)) : [],
    };
  });
  const worst = items.some((s) => s.status === 'down') ? 'down' : items.some((s) => s.status === 'degraded') ? 'degraded'
    : items.some((s) => s.status === 'maintenance') ? 'maintenance' : 'up';
  // Angekündigte und laufende Wartungen – nur mit öffentlichen Dienstnamen
  const mw = await pool.query<{ title: string; description: string; starts_at: Date; ends_at: Date; all_monitors: boolean; monitor_ids: string[]; site_id: string }>(
    `SELECT title, description, starts_at, ends_at, all_monitors, monitor_ids, site_id FROM maintenance_windows
      WHERE public AND cancelled_at IS NULL AND ends_at > now() AND starts_at < now() + make_interval(hours => announce_hours)
      ORDER BY starts_at LIMIT 10`);
  const maintenances = mw.rows.map((w) => {
    // „Alle Monitore“ meint die der Dienststelle: nur „alle Dienste“, wenn auf der Seite keine andere vorkommt
    const hit = services.filter((s) => (!SITES_ON || s.site_id === w.site_id) && (w.all_monitors || w.monitor_ids.includes(s.id)));
    const allServices = w.all_monitors && hit.length === services.length;
    const names = allServices ? [] : hit.map((s) => s.name);
    return { title: w.title, description: w.description, startsAt: w.starts_at.toISOString(), endsAt: w.ends_at.toISOString(),
      active: w.starts_at.getTime() <= Date.now(), allServices, services: names };
  }).filter((w) => (w.allServices && services.length > 0) || w.services.length > 0);
  return {
    title: settings.title || fallbackTitle, intro: settings.intro, notice: settings.notice, noticeLevel: settings.notice_level, contact: settings.contact,
    showBars: settings.show_bars, showPercent: settings.show_percent,
    updatedAt: new Date().toISOString(), overall: items.length ? worst : 'unknown', services: items, maintenances,
  };
}

export async function publicStatusRoutes(app: FastifyInstance, opts: { pool: pg.Pool; title: string; enabled: boolean }) {
  const { pool } = opts;
  let cache: { at: number; body: unknown } | null = null;

  if (opts.enabled) {
    app.get('/api/public/status', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (_req, reply) => {
      reply.header('X-Robots-Tag', 'noindex');
      if (cache && Date.now() - cache.at < CACHE_MS) return cache.body;
      const body = await buildStatus(pool, await loadSettings(pool), opts.title);
      cache = { at: Date.now(), body };
      return body;
    });
  }

  // Verwaltung (nur Admins: /api/admin/ ist nicht in der UHD-Positivliste)
  app.get('/api/admin/status-page', async () => {
    const [settings, monitors] = await Promise.all([
      loadSettings(pool),
      pool.query(`SELECT id, name, group_name, kind, status, public_name, public_group, public_order FROM monitors
                   ORDER BY public_name IS NULL, public_order, lower(group_name), lower(name)`),
    ]);
    return { enabled: opts.enabled, defaultTitle: opts.title, settings, monitors: monitors.rows };
  });

  app.post('/api/admin/status-page/preview', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const d = draftSchema.parse(req.body);
    return buildStatus(pool, d.settings, opts.title, d.monitors);
  });

  app.put('/api/admin/status-page', async (req) => {
    const u = mustUser(req);
    const d = draftSchema.parse(req.body);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE status_page SET title=$1, intro=$2, notice=$3, notice_level=$4, contact=$5, show_bars=$6, show_percent=$7, updated_by=$8, updated_at=now() WHERE id = 1`,
        [d.settings.title, d.settings.intro, d.settings.notice, d.settings.notice_level, d.settings.contact, d.settings.show_bars, d.settings.show_percent, u.username]);
      for (const m of d.monitors) {
        await client.query('UPDATE monitors SET public_name=$2, public_group=$3, public_order=$4 WHERE id=$1', [m.id, m.public_name, m.public_group, m.public_order]);
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    cache = null;
    await writeAudit(pool, req, { action: 'statuspage.update', entityType: 'monitor', entityId: 'status',
      details: { public: d.monitors.filter((m) => m.public_name).map((m) => m.public_name), notice: d.settings.notice ? d.settings.notice_level : null } });
    return { ok: true };
  });
}
