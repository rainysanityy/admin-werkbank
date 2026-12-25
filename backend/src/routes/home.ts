/** Startseite: das Wichtigste auf einen Blick (Admins: alles; UHD/Abteilungsleiter: freigegebene Seiten und Werkzeuge + Meldungen). */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { mustUser, type AuthUser } from '../auth.js';
import { writeAudit } from '../audit.js';
import { withTx } from '../db.js';
import { requireAdmin } from '../toolAccess.js';
import { forbidden, uuid } from '../util.js';
import { SITE_PAGES, sitePages, SITE_TOOLS } from '../siteGate.js';
import { audiencesFor, LOW_STOCK_SQL } from '../notify.js';
import { assignedSites, auditFilter, siteAudiences, stockAudiences, vaultVisible, visibleSites } from '../sites.js';
import { homeTasks } from './tasks.js';
import type { ToolAccess } from '../toolAccess.js';
import type { PageAccess } from '../pageAccess.js';
import { readHardeningReport, summarize, type HardeningCheck } from './hardening.js';

const PROBLEMS_SQL = `SELECT id, name, group_name, status, status_since, last_message FROM monitors
  WHERE site_id = ANY($1::uuid[]) AND status IN ('down','warn') ORDER BY CASE status WHEN 'down' THEN 0 ELSE 1 END, status_since LIMIT 8`;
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
/** Vorgabe der Rolle (Einstellungen → Rollen → Startseite); null = Werkbank-Standard */
const loadRoleLayout = async (pool: pg.Pool, role: string) =>
  (await pool.query<{ layout: unknown }>('SELECT layout FROM role_home_layout WHERE role = $1', [role])).rows[0]?.layout ?? null;

export const HOME_ROLES = ['admin', 'uhd', 'lead', 'extern'] as const;
type HomeRole = (typeof HOME_ROLES)[number];

/** Karten für die Leitungsebene und den User-Help-Desk – nur mit Freigabe der jeweiligen Seite */
async function teamToday(pool: pg.Pool, sites: string[]) {
  const { rows } = await pool.query(
    `SELECT id, kind, label, away, person_name, deputy_name, contact, to_char(end_date, 'YYYY-MM-DD') AS end_date FROM team_calendar
      WHERE current_date BETWEEN start_date AND end_date AND site_id = ANY($1::uuid[])
      ORDER BY CASE kind WHEN 'rufbereitschaft' THEN 0 WHEN 'persoenlich' THEN 1 WHEN 'dienstlich' THEN 2 WHEN 'freitext' THEN 3 ELSE 4 END, lower(person_name) LIMIT 30`, [sites]);
  return rows;
}
async function upcomingMeetings(pool: pg.Pool, sites: string[], sub: string) {
  const [list, open] = await Promise.all([
    pool.query(`SELECT m.id, m.title, to_char(m.meeting_date, 'YYYY-MM-DD') AS meeting_date, to_char(m.start_time, 'HH24:MI') AS start_time, m.location, m.status,
                       (SELECT count(*)::int FROM meeting_participants p WHERE p.meeting_id = m.id) AS participants
                  FROM meetings m WHERE m.meeting_date >= current_date - 1 AND m.site_id = ANY($1::uuid[]) ORDER BY m.meeting_date, m.start_time NULLS LAST LIMIT 5`, [sites]),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM meeting_items i JOIN meetings m ON m.id = i.meeting_id JOIN tasks t ON t.id = i.task_id AND (t.site_id = m.site_id OR m.site_id = werkbank.main_site())
                                  WHERE t.status <> 'done' AND m.site_id = ANY($1::uuid[]) AND NOT site_hidden($2, t.site_id)`, [sites, sub]),
  ]);
  return { items: list.rows, open_tasks: open.rows[0]?.n ?? 0 };
}
async function teamTasks(pool: pg.Pool, sites: string[]) {
  const [status, projects, people, recurring] = await Promise.all([
    pool.query<{ open: number; progress: number; waiting: number; done_week: number; overdue: number; unassigned: number }>(
      `SELECT count(*) FILTER (WHERE status = 'open')::int AS open, count(*) FILTER (WHERE status = 'progress')::int AS progress,
              count(*) FILTER (WHERE status = 'waiting')::int AS waiting, count(*) FILTER (WHERE status = 'done' AND done_at > now() - interval '7 days')::int AS done_week,
              count(*) FILTER (WHERE status <> 'done' AND due_date < current_date)::int AS overdue,
              count(*) FILTER (WHERE status <> 'done' AND assignee_sub IS NULL)::int AS unassigned FROM tasks WHERE site_id = ANY($1::uuid[])`, [sites]),
    pool.query(`SELECT p.id, p.name, p.color, to_char(p.end_date, 'YYYY-MM-DD') AS end_date,
                       count(t.id) FILTER (WHERE t.status <> 'done')::int AS open, count(t.id) FILTER (WHERE t.status = 'done')::int AS done
                  FROM task_projects p LEFT JOIN tasks t ON t.project_id = p.id WHERE NOT p.archived AND p.site_id = ANY($1::uuid[])
                 GROUP BY p.id ORDER BY p.end_date NULLS LAST, lower(p.name) LIMIT 6`, [sites]),
    pool.query(`SELECT coalesce(nullif(assignee_name, ''), 'Ohne Zuständige') AS name, count(*)::int AS open,
                       count(*) FILTER (WHERE due_date < current_date)::int AS overdue
                  FROM tasks WHERE status <> 'done' AND site_id = ANY($1::uuid[]) GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, [sites]),
    pool.query(`SELECT id, title, to_char(next_due, 'YYYY-MM-DD') AS next_due FROM task_recurrences
                 WHERE active AND next_due <= current_date + 14 AND site_id = ANY($1::uuid[]) ORDER BY next_due LIMIT 5`, [sites]),
  ]);
  return { ...status.rows[0]!, projects: projects.rows, people: people.rows, recurring: recurring.rows };
}
async function docReviews(pool: pg.Pool, role: string, sub: string, sites: string[]) {
  const { rows } = await pool.query(
    `SELECT d.id, d.title, d.owner, d.owner_sub = $2 AS mine, to_char(d.review_due, 'YYYY-MM-DD') AS review_due, (d.review_due < current_date) AS overdue
       FROM docs d WHERE d.review_due IS NOT NULL AND d.review_due <= current_date + 30 AND d.status <> 'veraltet' AND doc_folder_visible(d.folder_id, $1) AND d.site_id = ANY($3::uuid[])
      ORDER BY (d.owner_sub = $2) DESC NULLS LAST, d.review_due LIMIT 8`, [role, sub, sites]);
  return rows;
}


export async function homeRoutes(app: FastifyInstance, opts: { pool: pg.Pool; reportFile: string; appChecks: HardeningCheck[]; access: ToolAccess; pages: PageAccess }) {
  const { pool } = opts;

  /**
   * Daten der Startseite für eine Rolle. Admins können mit ?als=<rolle> die Sicht einer anderen Rolle laden (Vorgabe gestalten).
   * at = nur diese Dienststelle (Umschalter in den Einstellungen); die Glocke zeigt weiterhin alle sichtbaren.
   */
  const build = async (u: AuthUser, role: HomeRole, at: string | undefined) => {
    const admin = role === 'admin';
    const pages = admin ? null : u.main ? await opts.pages.pagesFor(role) : sitePages(await opts.pages.pagesFor(role));
    const can = (p: keyof NonNullable<typeof pages>) => admin ? u.main || (SITE_PAGES as string[]).includes(p) : !!pages?.[p];
    const aud = [...audiencesFor({ ...u, role }), ...await siteAudiences(pool, { role, sub: u.sub }), ...can('lager') ? await stockAudiences(pool, u) : []];
    const sites = (await visibleSites(pool, u)).map((s) => s.id).filter((id) => !at || id === at);
    const vaultAt = `${vaultVisible('$1')} AND ($3::uuid IS NULL OR v.site_id = $3 OR v.owner_sub = $1)`;
    const stockQ = Promise.all([
      pool.query(`SELECT * FROM (${LOW_STOCK_SQL}) x WHERE available < min_stock AND site_id = ANY($1::uuid[]) ORDER BY available, name LIMIT 10`, [sites]),
      pool.query(`SELECT id::text, article_name, serial_no, kind, quantity, person, ticket, created_by, created_at
                    FROM stock_movements WHERE site_id = ANY($1::uuid[]) ORDER BY created_at DESC LIMIT 6`, [sites]),
      pool.query<{ articles: number; devices: number; issued: number }>(
        `SELECT (SELECT count(*)::int FROM stock_articles WHERE site_id = ANY($1::uuid[])) AS articles,
                count(*) FILTER (WHERE d.status = 'stock')::int AS devices, count(*) FILTER (WHERE d.status = 'issued')::int AS issued
           FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id WHERE a.site_id = ANY($1::uuid[])`, [sites]),
      pool.query(`SELECT n.id::text, n.kind, n.severity, n.title, n.link, n.created_at,
                         CASE WHEN n.audience ~ '^(site|main|stock):' THEN split_part(n.audience, ':', 2) END AS site FROM notifications n
                   WHERE n.audience = ANY($1) AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_sub = $2)
                   ORDER BY n.created_at DESC LIMIT 5`, [aud, u.sub]),
    ]);
    // Anwesenheit und Besprechungen: das eigene Team, nicht alle sichtbaren Dienststellen
    const own = (await assignedSites(pool, u)).map((s) => s.id);
    const ownTeam = at || !own.length ? sites : own;
    // Karten für Leitung und Help-Desk (alle Rollen, sofern die Seite freigegeben ist)
    const extraQ = Promise.all([
      can('anwesenheit') ? teamToday(pool, ownTeam) : undefined,
      can('besprechungen') ? upcomingMeetings(pool, ownTeam, u.sub) : undefined,
      can('aufgaben') ? teamTasks(pool, sites) : undefined,
      can('doku') ? docReviews(pool, role, u.sub, sites) : undefined,
      loadRoleLayout(pool, role),
    ]);
    if (!admin) {
      const tools = (await opts.access.allowedFor(role)).filter((t) => u.main || (SITE_TOOLS as string[]).includes(t));
      const [[low, moves, counts, unread], [team, meetings, teamT, reviews, roleLayout]] = await Promise.all([stockQ, extraQ]);
      const [tasks, monitors] = await Promise.all([
        pages!.aufgaben ? homeTasks(pool, u.sub, sites) : null,
        pages!.uptime ? Promise.all([
          pool.query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM monitors WHERE site_id = ANY($1::uuid[]) GROUP BY status', [sites]),
          pool.query(PROBLEMS_SQL, [sites]),
        ]) : null,
      ]);
      return {
        role, main: u.main, pages, tools, notifications: unread.rows, layout: u.role === role ? await loadLayout(pool, u.sub) : null, role_layout: roleLayout,
        stock: pages!.lager ? { low: low.rows, movements: moves.rows, ...counts.rows[0] } : undefined,
        tasks: tasks ?? undefined,
        monitors: monitors ? monitorSummary(monitors[0].rows, monitors[1].rows) : undefined,
        team_today: team, meetings, team_tasks: teamT, doc_reviews: reviews,
      };
    }
    const auditF = await auditFilter(pool, u, 1);
    const auditAt = `$${auditF.params.length + 1}`;
    const [[low, moves, counts, unread], monitors, problems, certs, inv, shares, audit, report, tasks, layout, [team, meetings, teamT, reviews, roleLayout]] = await Promise.all([
      stockQ,
      pool.query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM monitors WHERE site_id = ANY($1::uuid[]) GROUP BY status', [sites]),
      pool.query(PROBLEMS_SQL, [sites]),
      pool.query(`SELECT * FROM (
                    SELECT 'monitor' AS source, id, name, cert_expires_at AS not_after FROM monitors WHERE cert_expires_at IS NOT NULL AND enabled AND site_id = ANY($2::uuid[])
                    UNION ALL SELECT 'vault', v.id, v.name, v.cert_not_after FROM vault_items v WHERE v.cert_not_after IS NOT NULL AND ${vaultAt}) x
                   WHERE not_after < now() + interval '30 days' ORDER BY not_after LIMIT 6`, [u.sub, sites, at ?? null]),
      pool.query<{ hosts: number; subnets: number; vault: number }>(
        `SELECT (SELECT count(*)::int FROM hosts WHERE site_id = ANY($2::uuid[])) AS hosts, (SELECT count(*)::int FROM subnets WHERE site_id = ANY($2::uuid[])) AS subnets,
                (SELECT count(*)::int FROM vault_items v WHERE ${vaultAt}) AS vault`, [u.sub, sites, at ?? null]),
      pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM shares WHERE revoked_at IS NULL AND expires_at > now() AND downloads < max_downloads AND failed_pins < 5 AND enc_data IS NOT NULL
            AND (created_by = $2 OR EXISTS (SELECT 1 FROM vault_items v WHERE v.id = shares.vault_item_id AND ${vaultVisible('$1')}))`, [u.sub, u.username]),
      pool.query(`SELECT id::text, ts, actor_name, action, entity_type, outcome FROM audit_log
                   WHERE ${auditF.sql} AND (${auditAt}::text IS NULL OR coalesce(details->>'site_id', ${auditAt}) = ${auditAt}) ORDER BY ts DESC LIMIT 8`, [...auditF.params, at ?? null]),
      u.main ? readHardeningReport(opts.reportFile) : null,
      homeTasks(pool, u.sub, sites),
      loadLayout(pool, u.sub),
      extraQ,
    ]);
    const all = [...(report?.checks ?? []), ...opts.appChecks];
    return {
      role,
      main: u.main,
      tools: u.main ? undefined : SITE_TOOLS,
      monitors: monitorSummary(monitors.rows, problems.rows),
      certs: certs.rows,
      inventory: inv.rows[0],
      shares: { active: shares.rows[0]!.n },
      stock: { low: low.rows, movements: moves.rows, ...counts.rows[0] },
      hardening: u.main ? { generatedAt: report?.generatedAt ?? null, ...summarize(all) } : undefined,
      audit: audit.rows,
      notifications: unread.rows,
      tasks,
      layout,
      role_layout: roleLayout,
      team_today: team, meetings, team_tasks: teamT, doc_reviews: reviews,
    };
  };

  app.get('/api/home', async (req) => {
    const u = mustUser(req);
    const { als, site } = z.object({ als: z.enum(HOME_ROLES).optional(), site: uuid.optional() }).parse(req.query);
    if (als && u.role !== 'admin') throw forbidden();
    const role = (als ?? u.role) as HomeRole;
    if (!HOME_ROLES.includes(role)) throw forbidden();
    return { ...(await build(u, role, site)), preview: als ? true : undefined };
  });

  /** Eigene Startseite speichern (jede Rolle, nur für das eigene Konto); leeres Layout = Vorgabe der Rolle. */
  app.put('/api/home', async (req) => {
    const u = mustUser(req);
    const { layout } = layoutSchema.parse(req.body);
    if (layout.length === 0) await pool.query('DELETE FROM user_home_layout WHERE user_sub = $1', [u.sub]);
    else await pool.query(`INSERT INTO user_home_layout (user_sub, layout) VALUES ($1, $2::jsonb)
                             ON CONFLICT (user_sub) DO UPDATE SET layout = EXCLUDED.layout, updated_at = now()`, [u.sub, JSON.stringify(layout)]);
    return { ok: true };
  });

  /** Übersicht: welche Rolle hat eine eigene Vorgabe, wie viele Personen haben ihre Startseite selbst angepasst */
  app.get('/api/home/rollen', { preHandler: requireAdmin }, async () => {
    const { rows } = await pool.query<{ role: string; layout: unknown; updated_by: string | null; updated_at: string | null; personal: number }>(
      `SELECT r.role, l.layout, l.updated_by, l.updated_at,
              (SELECT count(*)::int FROM user_home_layout u JOIN werkbank_people p ON p.sub = u.user_sub WHERE p.role = r.role) AS personal
         FROM unnest($1::text[]) AS r(role) LEFT JOIN role_home_layout l ON l.role = r.role`, [HOME_ROLES]);
    return rows;
  });

  /** Vorgabe einer Rolle speichern (nur Admins); leeres Layout = Werkbank-Standard. Optional persönliche Anpassungen der Rolle verwerfen. */
  app.put('/api/home/rollen/:role', { preHandler: requireAdmin }, async (req) => {
    const u = mustUser(req);
    const role = z.enum(HOME_ROLES).parse((req.params as { role: string }).role);
    const b = layoutSchema.extend({ reset_personal: z.boolean().default(false) }).parse(req.body);
    const reset = await withTx(pool, async (c) => {
      if (b.layout.length === 0) await c.query('DELETE FROM role_home_layout WHERE role = $1', [role]);
      else await c.query(`INSERT INTO role_home_layout (role, layout, updated_by) VALUES ($1, $2::jsonb, $3)
                            ON CONFLICT (role) DO UPDATE SET layout = EXCLUDED.layout, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [role, JSON.stringify(b.layout), u.name]);
      if (!b.reset_personal) return 0;
      return (await c.query('DELETE FROM user_home_layout WHERE user_sub IN (SELECT sub FROM werkbank_people WHERE role = $1)', [role])).rowCount ?? 0;
    });
    await writeAudit(pool, req, { action: 'home.role_layout', entityType: 'role', entityId: role,
      details: { cards: b.layout.filter((x) => !x.hidden).map((x) => x.id), standard: b.layout.length === 0, reset_personal: reset } });
    return { ok: true, reset_personal: reset };
  });
}
