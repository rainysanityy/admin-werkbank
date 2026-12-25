/**
 * Standorte (Einstellungen → Standorte, nur Admins): Liste, Zuordnung der Admins und Übernahme der Liste aus dem Portal.
 *
 *  - Solange das Portal keine Liste geschickt hat, legen Admins Standorte hier an und benennen sie um.
 *    Danach pflegt nur noch das Portal Namen und Aktivstatus (stabile Kennung portal_id).
 *  - Wer zu einem Standort gehört, wird nur hier festgelegt, nie vom Portal. Niemand kann sich selbst zu einem Standort
 *    hinzufügen, der schon Admins hat; das macht eine andere Admin-Person. Entfernen dürfen nur Admins des Standorts.
 *  - Jede Änderung steht im Protokoll und in der Glocke aller Admins.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { notify } from '../notify.js';
import { claimFirstSites } from '../sites.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, line, notFound, uuid } from '../util.js';

export const MAX_SITES = 50;
const siteBody = z.object({ name: line(1, 60), active: z.boolean().default(true) }).strict();
const idOf = (req: { params: unknown }) => uuid.parse((req.params as { id: string }).id);

const nameTaken = (err: unknown) => ((err as { code?: string }).code === '23505'
  ? new HttpError(409, 'Einen Standort mit diesem Namen gibt es schon.', 'site_exists') : err);

export async function siteRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;
  const admin = { preHandler: requireAdmin };
  const synced = async () => !!(await pool.query('SELECT 1 FROM sites WHERE portal_id IS NOT NULL LIMIT 1')).rowCount;
  const assertLocal = async () => {
    if (await synced()) throw new HttpError(409, 'Die Standorte werden im Service-Portal gepflegt.', 'site_portal');
  };

  app.get('/api/sites', admin, async (req) => {
    const u = mustUser(req);
    await claimFirstSites(pool, req, u);
    const [sites, people, fromPortal] = await Promise.all([
      pool.query(
        `SELECT s.id, s.name, s.active,
                EXISTS (SELECT 1 FROM site_admins a WHERE a.site_id = s.id AND a.sub = $1) AS mine,
                (SELECT count(*)::int FROM vault_items v WHERE v.site_id = s.id) AS items,
                (SELECT coalesce(json_agg(json_build_object('sub', a.sub, 'name', coalesce(p.name, 'Unbekanntes Konto'), 'username', coalesce(p.username, ''),
                          'added_by', a.added_by, 'added_at', a.added_at) ORDER BY lower(p.name)), '[]'::json)
                   FROM site_admins a LEFT JOIN werkbank_people p ON p.sub = a.sub WHERE a.site_id = s.id) AS admins
           FROM sites s ORDER BY s.active DESC, s.sort_order, lower(s.name)`, [u.sub]),
      pool.query(`SELECT sub, name, username FROM werkbank_people WHERE role = 'admin' ORDER BY lower(name)`),
      synced(),
    ]);
    return { sites: sites.rows, people: people.rows, synced: fromPortal, me: u.sub };
  });

  app.post('/api/sites', admin, async (req, reply) => {
    const b = siteBody.parse(req.body);
    await assertLocal();
    const n = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM sites')).rows[0]!.n;
    if (n >= MAX_SITES) throw new HttpError(409, `Höchstens ${MAX_SITES} Standorte.`, 'site_max');
    const r = await pool.query<{ id: string }>(
      'INSERT INTO sites (name, active, sort_order) VALUES ($1, $2, (SELECT coalesce(max(sort_order), 0) + 1 FROM sites)) RETURNING id', [b.name, b.active])
      .catch((e) => { throw nameTaken(e); });
    await writeAudit(pool, req, { action: 'site.create', entityType: 'site', entityId: r.rows[0]!.id, details: { name: b.name } });
    reply.code(201);
    return { id: r.rows[0]!.id };
  });

  app.put('/api/sites/:id', admin, async (req) => {
    const id = idOf(req);
    const b = siteBody.parse(req.body);
    await assertLocal();
    const old = (await pool.query<{ name: string; active: boolean }>('SELECT name, active FROM sites WHERE id = $1', [id])).rows[0];
    if (!old) throw notFound();
    await pool.query('UPDATE sites SET name = $2, active = $3, updated_at = now() WHERE id = $1', [id, b.name, b.active]).catch((e) => { throw nameTaken(e); });
    await writeAudit(pool, req, { action: 'site.update', entityType: 'site', entityId: id, details: { name: b.name, oldName: old.name, active: b.active } });
    return { ok: true };
  });

  /** Zuordnung ändern in einer Transaktion mit Sperre auf den Standort (Regeln gelten auch bei gleichzeitigen Änderungen). */
  const change = async <T>(id: string, fn: (c: pg.PoolClient, site: { name: string }, admins: string[]) => Promise<T>): Promise<T> => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const site = (await c.query<{ name: string }>('SELECT name FROM sites WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!site) throw notFound();
      const admins = (await c.query<{ sub: string }>('SELECT sub FROM site_admins WHERE site_id = $1', [id])).rows.map((r) => r.sub);
      const r = await fn(c, site, admins);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally { c.release(); }
  };

  app.post('/api/sites/:id/admins', admin, async (req, reply) => {
    const u = mustUser(req);
    const id = idOf(req);
    const { sub } = z.object({ sub: z.string().min(1).max(100) }).strict().parse(req.body);
    const denied = async (reason: string, name: string) => writeAudit(pool, req, { action: 'site.admin.add', entityType: 'site', entityId: id, outcome: 'denied', details: { reason, site: name } });
    const done = await change(id, async (c, site, admins) => {
      if (admins.includes(sub)) return null;
      if (sub === u.sub && admins.length) {
        await denied('self', site.name);
        throw new HttpError(403, 'Sie können sich nicht selbst eintragen. Bitte eine andere Admin-Person darum.', 'site_self');
      }
      const p = (await c.query<{ name: string; username: string }>(`SELECT name, username FROM werkbank_people WHERE sub = $1 AND role = 'admin'`, [sub])).rows[0];
      if (!p) throw new HttpError(400, 'Diese Person ist kein Admin der Werkbank oder war noch nie angemeldet.', 'site_not_admin');
      await c.query('INSERT INTO site_admins (site_id, sub, added_by) VALUES ($1, $2, $3)', [id, sub, u.username]);
      return { site: site.name, person: p.name || p.username, username: p.username };
    });
    if (done) {
      await writeAudit(pool, req, { action: 'site.admin.add', entityType: 'site', entityId: id, details: { site: done.site, username: done.username } });
      await notify(pool, { audience: 'admin', kind: 'site.admin', severity: 'info', title: `${done.person} ist jetzt Admin am Standort ${done.site}`,
        body: `Eingetragen von ${u.name || u.username}. Sieht damit die Vault-Einträge dieses Standorts.`, link: '/einstellungen/standorte' });
    }
    reply.code(201);
    return { ok: true };
  });

  app.delete('/api/sites/:id/admins/:sub', admin, async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const sub = z.string().min(1).max(100).parse((req.params as { sub: string }).sub);
    const done = await change(id, async (c, site, admins) => {
      if (!admins.includes(sub)) throw notFound();
      // sonst könnte jemand alle entfernen und den leeren Standort übernehmen
      if (!admins.includes(u.sub)) throw new HttpError(403, 'Nur Admins dieses Standorts können hier jemanden entfernen.', 'site_forbidden');
      if (admins.length === 1) {
        const used = await c.query(`SELECT 1 FROM vault_items WHERE site_id = $1 UNION ALL SELECT 1 FROM vault_transfers WHERE to_site = $1 AND status = 'pending' LIMIT 1`, [id]);
        if (used.rowCount) throw new HttpError(409, 'Der letzte Admin eines Standorts mit Vault-Einträgen kann nicht entfernt werden.', 'site_last_admin');
      }
      await c.query('DELETE FROM site_admins WHERE site_id = $1 AND sub = $2', [id, sub]);
      const p = (await c.query<{ name: string; username: string }>('SELECT name, username FROM werkbank_people WHERE sub = $1', [sub])).rows[0];
      return { site: site.name, person: p?.name || p?.username || 'Unbekanntes Konto', username: p?.username ?? sub };
    });
    await writeAudit(pool, req, { action: 'site.admin.remove', entityType: 'site', entityId: id, details: { site: done.site, username: done.username } });
    await notify(pool, { audience: 'admin', kind: 'site.admin', severity: 'info', title: `${done.person} ist nicht mehr Admin am Standort ${done.site}`,
      body: `Entfernt von ${u.name || u.username}.`, link: '/einstellungen/standorte' });
    return { ok: true };
  });
}

const syncBody = z.object({
  sites: z.array(z.object({ id: uuid, name: line(1, 60), active: z.boolean() }).strict()).min(1).max(MAX_SITES),
}).strict().superRefine((b, ctx) => {
  if (new Set(b.sites.map((s) => s.id)).size !== b.sites.length || new Set(b.sites.map((s) => s.name.toLowerCase())).size !== b.sites.length) {
    ctx.addIssue({ code: 'custom', message: 'Kennung und Name müssen eindeutig sein' });
  }
});

/**
 * Vollständige Standortliste aus dem Portal übernehmen (nur mit Kopplung, Dienstkonto).
 * Zuordnung über die Portal-Kennung, beim ersten Mal über den Namen. Fehlt ein Standort in der Liste, wird er nur
 * deaktiviert, denn seine Vault-Einträge bleiben. Admin-Zuordnungen ändert die Übernahme nie.
 */
export function registerSiteSync(app: FastifyInstance, pool: pg.Pool): void {
  app.post('/api/integration/sites', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const list = syncBody.parse(req.body).sites;
    const c = await pool.connect();
    const created: { id: string; name: string }[] = [];
    let changed = 0;
    try {
      await c.query('BEGIN');
      await c.query("SELECT pg_advisory_xact_lock(hashtext('werkbank.sites.sync'))");
      type Row = { id: string; portal_id: string | null; name: string; active: boolean; sort_order: number };
      const cur = (await c.query<Row>('SELECT id, portal_id, name, active, sort_order FROM sites FOR UPDATE')).rows;
      const plan = list.map((s, i) => ({ s, order: i + 1,
        row: cur.find((r) => r.portal_id === s.id) ?? cur.find((r) => !r.portal_id && r.name.toLowerCase() === s.name.toLowerCase()) }));
      const gone = cur.filter((r) => !plan.some((p) => p.row?.id === r.id));
      // Weggefallene Standorte behalten ihren Namen, außer ein neuer Standort heißt jetzt so
      for (const r of gone) {
        const clash = list.some((s) => s.name.toLowerCase() === r.name.toLowerCase());
        if (!r.active && !clash) continue;
        await c.query('UPDATE sites SET active = false, name = $2, updated_at = now() WHERE id = $1',
          [r.id, clash ? `${r.name.slice(0, 40)} (alt ${r.id.slice(0, 8)})` : r.name]);
        changed++;
      }
      // Tauschen zwei Standorte die Namen, stört der eindeutige Index: erst Platzhalter, dann die neuen Namen
      const renamed = plan.filter((p) => p.row && p.row.name !== p.s.name);
      for (const p of renamed) await c.query('UPDATE sites SET name = $2 WHERE id = $1', [p.row!.id, p.row!.id]);
      for (const { s, row, order } of plan) {
        if (!row) {
          const r = await c.query<{ id: string }>('INSERT INTO sites (portal_id, name, active, sort_order) VALUES ($1,$2,$3,$4) RETURNING id', [s.id, s.name, s.active, order]);
          created.push({ id: r.rows[0]!.id, name: s.name });
          changed++;
        } else if (row.portal_id !== s.id || row.name !== s.name || row.active !== s.active || row.sort_order !== order) {
          await c.query('UPDATE sites SET portal_id = $2, name = $3, active = $4, sort_order = $5, updated_at = now() WHERE id = $1', [row.id, s.id, s.name, s.active, order]);
          changed++;
        }
      }
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally { c.release(); }
    if (changed) await writeAudit(pool, req, { action: 'site.sync', entityType: 'site', details: { sites: list.length, changed, created: created.map((s) => s.name).join(', ') } });
    for (const s of created) {
      await notify(pool, { audience: 'admin', kind: 'site.new', severity: 'info', title: `Neuer Standort aus dem Portal: ${s.name}`,
        body: 'Noch ohne Admins. Unter Einstellungen → Standorte zuordnen, damit er den Vault nutzen kann.', link: '/einstellungen/standorte', dedupeKey: `site:new:${s.id}` });
    }
    return { ok: true, changed };
  });
}
