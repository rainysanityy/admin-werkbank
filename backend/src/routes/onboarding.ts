/**
 * Onboarding (Admins und Rollen mit Freigabe „Onboarding intern“, Prüfung im Auth-Hook): Abläufe je Rolle mit Schritten zum Abhaken, Vorlagen je Rolle.
 * Abläufe und Vorlagen gehören zu einer Dienststelle; ohne eigene Vorlage gilt die Standardvorlage aus dem Code.
 * Die neue Person selbst (Konto mit passendem Anmeldenamen) sieht ihr laufendes Onboarding über /api/onboarding/mine
 * und darf nur die Schritte abhaken, für die sie selbst zuständig ist (owner = person).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { withTx } from '../db.js';
import { DEFAULT_TEMPLATES, OWNERS, PHASES, type OnboardingRole, type TemplateStep } from '../onboardingTemplates.js';
import { oneSite, requireSite, siteForNew, siteScope } from '../sites.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, line, notFound, text, uuid } from '../util.js';
import { sameSite } from '../sitesSwitch.js';

const ROLES = ['admin', 'uhd', 'lead'] as const;
const idOf = (req: FastifyRequest, key = 'id') => uuid.parse((req.params as Record<string, string>)[key]);

// Nur Pfade innerhalb der Werkbank (kein externer Link in einer Anleitung für neue Kolleginnen und Kollegen)
const internalLink = z.string().trim().max(120).regex(/^(\/[a-z0-9_\-/]*)?$/, 'Link: nur Seiten der Werkbank, z. B. /lager/transponder').default('');
const stepBody = z.object({
  phase: z.enum(PHASES),
  title: line(1, 160),
  description: text(0, 600).default(''),
  owner: z.enum(OWNERS),
  link: internalLink,
});

const createBody = z.object({
  person_name: line(1, 120),
  username: z.string().trim().toLowerCase().max(120).regex(/^([a-z0-9][a-z0-9._@-]*)?$/, 'Ungültiger Anmeldename').default(''),
  role: z.enum(ROLES),
  start_date: z.iso.date(),
  mentor: line(0, 120).default(''),
  note: text(0, 1000).default(''),
});

type Row = { id: string; site_id: string; site_name: string; person_name: string; username: string; role: OnboardingRole; start_date: string; mentor: string; note: string; status: string;
  created_by: string; created_at: string; closed_at: string | null; total: number; done: number };

export async function onboardingRoutes(app: FastifyInstance, opts: { pool: pg.Pool }) {
  const { pool } = opts;

  const template = async (db: pg.Pool | pg.PoolClient, role: OnboardingRole, site: string): Promise<{ steps: TemplateStep[]; custom: boolean; updated_by?: string; updated_at?: string }> => {
    const { rows } = await db.query<{ steps: TemplateStep[]; updated_by: string; updated_at: string }>('SELECT steps, updated_by, updated_at FROM onboarding_templates WHERE role = $1 AND site_id = $2', [role, site]);
    return rows[0] ? { steps: rows[0].steps, custom: true, updated_by: rows[0].updated_by, updated_at: rows[0].updated_at } : { steps: DEFAULT_TEMPLATES[role], custom: false };
  };
  /** Kennung des Ablaufs, wenn die Person ihn an seiner Dienststelle ansehen bzw. ändern darf */
  const gate = async (req: FastifyRequest) => { const id = idOf(req); await requireSite(pool, req, 'onboardings', id); return id; };
  const LIST_SQL = `SELECT o.id, o.site_id, s.name AS site_name, o.person_name, o.username, o.role, to_char(o.start_date, 'YYYY-MM-DD') AS start_date, o.mentor, o.note, o.status,
      o.created_by, o.created_at, o.closed_at,
      (SELECT count(*)::int FROM onboarding_steps s WHERE s.onboarding_id = o.id) AS total,
      (SELECT count(*)::int FROM onboarding_steps s WHERE s.onboarding_id = o.id AND s.done_at IS NOT NULL) AS done
    FROM onboardings o JOIN sites s ON s.id = o.site_id`;
  const steps = async (id: string) => (await pool.query(
    `SELECT id, position, phase, title, description, owner, link, done_at, done_by FROM onboarding_steps WHERE onboarding_id = $1 ORDER BY position`, [id])).rows;

  // ---------------------------------------------------------------- eigene Sicht der neuen Person
  app.get('/api/onboarding/mine', async (req) => {
    const u = mustUser(req);
    const { rows } = await pool.query<Row>(`${LIST_SQL} WHERE o.status = 'active' AND o.username <> '' AND lower(o.username) = lower($1) ORDER BY o.start_date DESC LIMIT 1`, [u.username]);
    if (!rows[0]) return { onboarding: null };
    return { onboarding: { ...rows[0], steps: await steps(rows[0].id) } };
  });

  app.put('/api/onboarding/mine/steps/:sid', async (req) => {
    const u = mustUser(req);
    const sid = idOf(req, 'sid');
    const { done } = z.object({ done: z.boolean() }).parse(req.body);
    const r = await pool.query(
      `UPDATE onboarding_steps s SET done_at = CASE WHEN $3 THEN now() ELSE NULL END, done_by = CASE WHEN $3 THEN $4 ELSE '' END
        FROM onboardings o WHERE s.id = $1 AND s.onboarding_id = o.id AND o.status = 'active' AND o.username <> '' AND lower(o.username) = lower($2)
          AND s.owner = 'person' AND (s.done_at IS NULL) = $3`,
      [sid, u.username, done, u.name.slice(0, 160)]);
    if (!r.rowCount) throw new HttpError(403, 'Diesen Schritt hakt die IT bzw. die zuständige Person ab.', 'not_owner');
    return { ok: true };
  });

  // ---------------------------------------------------------------- Admins
  app.get('/api/onboarding', async (req) => {
    const q = z.object({ status: z.enum(['active', 'closed', 'all']).default('active') }).parse(req.query);
    const where = q.status === 'active' ? `AND o.status = 'active'` : q.status === 'closed' ? `AND o.status <> 'active'` : '';
    const { rows } = await pool.query<Row>(`${LIST_SQL} WHERE o.site_id = ANY($1::uuid[]) ${where} ORDER BY o.status = 'active' DESC, o.start_date DESC LIMIT 500`, [await siteScope(pool, req)]);
    // Nächster offener Schritt und Phasenstand je Onboarding (für die Karten)
    const ids = rows.map((r) => r.id);
    const ph = ids.length ? (await pool.query<{ onboarding_id: string; phase: string; total: number; done: number }>(
      `SELECT onboarding_id, phase, count(*)::int AS total, count(done_at)::int AS done FROM onboarding_steps WHERE onboarding_id = ANY($1) GROUP BY 1, 2`, [ids])).rows : [];
    const next = ids.length ? (await pool.query<{ onboarding_id: string; title: string; owner: string }>(
      `SELECT DISTINCT ON (onboarding_id) onboarding_id, title, owner FROM onboarding_steps WHERE onboarding_id = ANY($1) AND done_at IS NULL ORDER BY onboarding_id, position`, [ids])).rows : [];
    return rows.map((r) => ({
      ...r,
      phases: PHASES.map((p) => { const x = ph.find((y) => y.onboarding_id === r.id && y.phase === p); return { phase: p, total: x?.total ?? 0, done: x?.done ?? 0 }; }),
      next: next.find((n) => n.onboarding_id === r.id) ?? null,
    }));
  });

  app.get('/api/onboarding/:id', async (req) => {
    const id = await gate(req);
    const { rows } = await pool.query<Row>(`${LIST_SQL} WHERE o.id = $1`, [id]);
    if (!rows[0]) throw notFound();
    return { ...rows[0], steps: await steps(id) };
  });

  app.post('/api/onboarding', async (req, reply) => {
    const u = mustUser(req);
    const b = createBody.extend({ site_id: uuid.optional() }).parse(req.body);
    const site = await siteForNew(pool, u, b.site_id);
    const id = await withTx(pool, async (c) => {
      if (b.username) {
        const dup = await c.query(`SELECT 1 FROM onboardings WHERE status = 'active' AND lower(username) = $1 AND ${sameSite('site_id', '$2::uuid')}`, [b.username, site]);
        if (dup.rowCount) throw new HttpError(409, 'Für dieses Konto läuft bereits ein Onboarding.', 'duplicate');
      }
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO onboardings (person_name, username, role, start_date, mentor, note, created_by, site_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [b.person_name, b.username, b.role, b.start_date, b.mentor, b.note, u.name, site]);
      const t = await template(c, b.role, site);
      let pos = 0;
      for (const p of PHASES) {
        for (const st of t.steps.filter((x) => x.phase === p)) {
          await c.query(`INSERT INTO onboarding_steps (onboarding_id, position, phase, title, description, owner, link) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [rows[0]!.id, ++pos * 10, st.phase, st.title, st.description, st.owner, st.link]);
        }
      }
      return rows[0]!.id;
    });
    await writeAudit(pool, req, { action: 'onboarding.create', entityType: 'onboarding', entityId: id, details: { person: b.person_name, role: b.role, username: b.username || null } });
    reply.code(201);
    return { id };
  });

  app.put('/api/onboarding/:id', async (req) => {
    const id = await gate(req);
    const b = createBody.omit({ role: true }).extend({ status: z.enum(['active', 'done', 'cancelled']) }).parse(req.body);
    const r = await pool.query(
      `UPDATE onboardings SET person_name=$2, username=$3, start_date=$4, mentor=$5, note=$6, status=$7,
         closed_at = CASE WHEN $7 = 'active' THEN NULL ELSE coalesce(closed_at, now()) END WHERE id = $1 RETURNING person_name`,
      [id, b.person_name, b.username, b.start_date, b.mentor, b.note, b.status]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'onboarding.update', entityType: 'onboarding', entityId: id, details: { person: b.person_name, status: b.status } });
    return { ok: true };
  });

  // Löschen bleibt Admins vorbehalten (wie bei Aufgaben und Doku)
  app.delete('/api/onboarding/:id', { preHandler: requireAdmin }, async (req) => {
    const id = idOf(req);
    const siteId = await requireSite(pool, req, 'onboardings', id);
    const r = await pool.query<{ person_name: string }>('DELETE FROM onboardings WHERE id = $1 RETURNING person_name', [id]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'onboarding.delete', entityType: 'onboarding', entityId: id, siteId, details: { person: r.rows[0]!.person_name } });
    return { ok: true };
  });

  app.put('/api/onboarding/:id/steps/:sid', async (req) => {
    const u = mustUser(req);
    const id = await gate(req); const sid = idOf(req, 'sid');
    const { done } = z.object({ done: z.boolean() }).parse(req.body);
    const r = await pool.query<{ total: number; open: number }>(
      `WITH s AS (UPDATE onboarding_steps SET done_at = CASE WHEN $3 THEN coalesce(done_at, now()) ELSE NULL END, done_by = CASE WHEN $3 THEN CASE WHEN done_by = '' THEN $4 ELSE done_by END ELSE '' END
         WHERE id = $2 AND onboarding_id = $1 RETURNING id)
       SELECT (SELECT count(*)::int FROM s) AS total`, [id, sid, done, u.name.slice(0, 160)]);
    if (!r.rows[0]?.total) throw notFound();
    return { ok: true };
  });

  app.post('/api/onboarding/:id/steps', async (req, reply) => {
    const id = await gate(req);
    const b = stepBody.parse(req.body);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO onboarding_steps (onboarding_id, position, phase, title, description, owner, link)
       SELECT $1, coalesce((SELECT max(position) FROM onboarding_steps WHERE onboarding_id = $1 AND phase = $2), (SELECT coalesce(max(position), 0) FROM onboarding_steps WHERE onboarding_id = $1)) + 1, $2, $3, $4, $5, $6
       WHERE EXISTS (SELECT 1 FROM onboardings WHERE id = $1) AND (SELECT count(*) FROM onboarding_steps WHERE onboarding_id = $1) < 120
       RETURNING id`, [id, b.phase, b.title, b.description, b.owner, b.link]);
    if (!rows[0]) throw new HttpError(400, 'Onboarding nicht gefunden oder zu viele Schritte.', 'invalid');
    reply.code(201);
    return { id: rows[0].id };
  });

  app.delete('/api/onboarding/:id/steps/:sid', async (req) => {
    const r = await pool.query('DELETE FROM onboarding_steps WHERE id = $2 AND onboarding_id = $1', [await gate(req), idOf(req, 'sid')]);
    if (!r.rowCount) throw notFound();
    return { ok: true };
  });

  // ---------------------------------------------------------------- Vorlagen
  // Immer die einer Dienststelle: ?site=<id>, sonst die der ersten eigenen
  app.get('/api/onboarding-templates', async (req) => {
    const site = await oneSite(pool, req);
    const out: Record<string, unknown> = {};
    for (const r of ROLES) out[r] = await template(pool, r, site);
    return out;
  });

  app.put('/api/onboarding-templates/:role', async (req) => {
    const u = mustUser(req);
    const role = z.enum(ROLES).parse((req.params as { role: string }).role);
    const { steps: list } = z.object({ steps: z.array(stepBody).min(1).max(80) }).parse(req.body);
    const siteId = await oneSite(pool, req);
    await pool.query(`INSERT INTO onboarding_templates (role, steps, updated_by, site_id) VALUES ($1, $2, $3, $4)
      ON CONFLICT (site_id, role) DO UPDATE SET steps = EXCLUDED.steps, updated_by = EXCLUDED.updated_by, updated_at = now()`, [role, JSON.stringify(list), u.name, siteId]);
    await writeAudit(pool, req, { action: 'onboarding.template', entityType: 'onboarding', entityId: role, siteId, details: { steps: list.length } });
    return { ok: true };
  });

  app.delete('/api/onboarding-templates/:role', async (req) => {
    const role = z.enum(ROLES).parse((req.params as { role: string }).role);
    const siteId = await oneSite(pool, req);
    await pool.query('DELETE FROM onboarding_templates WHERE role = $1 AND site_id = $2', [role, siteId]);
    await writeAudit(pool, req, { action: 'onboarding.template', entityType: 'onboarding', entityId: role, siteId, details: { reset: true } });
    return { ok: true };
  });
}
