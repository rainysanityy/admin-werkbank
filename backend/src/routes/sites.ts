/**
 * Dienststellen (Einstellungen → Dienststellen, nur Admins): Liste, Zuordnung der Admins und Übernahme der Liste aus dem Portal.
 *
 *  - Zwei Arten: Dienststellen mit Ticketsystem (portal_id gesetzt, es gibt sie auch im Portal) und reine
 *    Werkbank-Dienststellen (portal_id leer; das Portal kennt sie nicht und ändert sie nie).
 *  - Beim Anlegen und Bearbeiten wird das Ticketsystem gleich mit festgelegt (portalSites.ts). Beides geschieht zusammen oder
 *    gar nicht: Das Portal wird innerhalb der Transaktion gerufen; lehnt es ab, bleibt auch die Werkbank unverändert.
 *    Ohne eingerichtete Kopplung (portal = null) pflegt Dienststellen mit Ticketsystem nur das Portal.
 *  - Wer zu einer Dienststelle gehört, wird nur hier festgelegt, nie vom Portal. Niemand kann sich selbst zu einer Dienststelle
 *    hinzufügen, die schon Admins hat; das macht eine andere Admin-Person. Entfernen dürfen Admins der Dienststelle und der Haupt-Dienststelle.
 *  - Alle anderen Rollen (z. B. User-Help-Desk) sehen das Lager der Dienststellen, denen Admins der Dienststelle sie zuordnen.
 *  - Die Haupt-Dienststelle verwaltet alle Dienststellen. Admins der anderen sehen und ändern nur ihre eigenen; über die
 *    Zuordnung kommt also niemand an die Haupt-Dienststelle, den nicht einer ihrer Admins einträgt.
 *  - Jede Änderung steht im Protokoll und in der Glocke der betroffenen Admins.
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { LOW_STOCK_SQL, notify } from '../notify.js';
import { claimFirstSites, isMainPerson, siteAndMain } from '../sites.js';
import type { PortalSites } from '../portalSites.js';
import { requireAdmin } from '../toolAccess.js';
import type { DbClient } from '../db.js';
import { HttpError, line, notFound, uuid } from '../util.js';

export const MAX_SITES = 50;
/** ticket: eigenes Ticketsystem (fehlt beim Ändern = wie bisher); phone und startValues nur, wenn es neu dazukommt */
const siteBody = z.object({
  name: line(1, 60), active: z.boolean().default(true), ticket: z.boolean().optional(),
  phone: z.string().trim().max(60).regex(/^[0-9+ /().,;:A-Za-zÄÖÜäöüß-]*$/, 'Telefonnummer enthält ungültige Zeichen').default(''),
  startValues: z.boolean().default(false),
}).strict();
const idOf = (req: { params: unknown }) => uuid.parse((req.params as { id: string }).id);

const nameTaken = (err: unknown) => ((err as { code?: string }).code === '23505'
  ? new HttpError(409, 'Eine Dienststelle mit diesem Namen gibt es schon.', 'site_exists') : err);

export async function siteRoutes(app: FastifyInstance, opts: { pool: pg.Pool; portal?: PortalSites | null; onMembers?: () => unknown }): Promise<void> {
  const { pool } = opts;
  const portal = opts.portal ?? null;
  const admin = { preHandler: requireAdmin };
  /** Darf alle Dienststellen verwalten: Admins der Haupt-Dienststelle; hat sie (noch) keine, alle Admins. */
  const manager = async (db: DbClient, sub: string) => (await isMainPerson(db, { role: 'admin', sub }))
    || !(await db.query('SELECT 1 FROM site_admins a JOIN sites s ON s.id = a.site_id WHERE s.is_main LIMIT 1')).rowCount;
  const requireManager = async (sub: string) => {
    if (!(await manager(pool, sub))) throw new HttpError(403, 'Das können nur Admins der Haupt-Dienststelle.', 'site_main_only');
  };
  /** Glocke: Admins der Dienststelle und der Haupt-Dienststelle */
  const tellAdmins = async (id: string, n: { title: string; body: string }) => {
    for (const audience of siteAndMain(id)) {
      await notify(pool, { audience, kind: 'site.admin', severity: 'info', ...n, link: '/einstellungen/standorte' });
    }
  };
  const synced = async () => !!(await pool.query('SELECT 1 FROM sites WHERE portal_id IS NOT NULL LIMIT 1')).rowCount;

  app.get('/api/sites', admin, async (req) => {
    const u = mustUser(req);
    await claimFirstSites(pool, req, u);
    const main = await manager(pool, u.sub);
    // Andere Dienststellen: nur Personen an den eigenen und solche, die noch nirgends eingetragen sind
    const assignable = `($2::boolean OR NOT EXISTS (SELECT 1 FROM site_admins a WHERE a.sub = p.sub UNION ALL SELECT 1 FROM site_members m WHERE m.sub = p.sub)
      OR EXISTS (SELECT 1 FROM site_admins me WHERE me.sub = $1 AND me.site_id IN (SELECT a.site_id FROM site_admins a WHERE a.sub = p.sub UNION ALL SELECT m.site_id FROM site_members m WHERE m.sub = p.sub)))`;
    const [sites, people, staff, fromPortal] = await Promise.all([
      pool.query(
        `SELECT s.id, s.name, s.active, s.is_main, (s.portal_id IS NOT NULL) AS portal, s.portal_id,
                EXISTS (SELECT 1 FROM site_admins a WHERE a.site_id = s.id AND a.sub = $1) AS mine,
                (SELECT count(*)::int FROM vault_items v WHERE v.site_id = s.id) AS items,
                (SELECT coalesce(json_agg(json_build_object('sub', a.sub, 'name', coalesce(p.name, 'Unbekanntes Konto'), 'username', coalesce(p.username, ''),
                          'added_by', a.added_by, 'added_at', a.added_at) ORDER BY lower(p.name)), '[]'::json)
                   FROM site_admins a LEFT JOIN werkbank_people p ON p.sub = a.sub WHERE a.site_id = s.id) AS admins,
                (SELECT count(*)::int FROM hosts h WHERE h.site_id = s.id) AS hosts,
                (SELECT count(*)::int FROM monitors m WHERE m.site_id = s.id AND m.enabled AND m.status IN ('down','warn')) AS down,
                (SELECT count(*)::int FROM stock_articles k WHERE k.site_id = s.id) AS articles,
                (SELECT count(*)::int FROM (${LOW_STOCK_SQL}) l WHERE l.site_id = s.id AND l.available < l.min_stock) AS low,
                (SELECT count(*)::int FROM stock_devices d JOIN stock_articles k ON k.id = d.article_id WHERE k.site_id = s.id AND d.status = 'issued') AS lent,
                (SELECT count(*)::int FROM vault_items v WHERE v.site_id = s.id AND v.cert_not_after < now() + interval '30 days') AS expiring,
                (SELECT count(*)::int FROM vault_transfers t WHERE t.to_site = s.id AND t.status = 'pending' AND t.expires_at > now()) AS waiting,
                (SELECT coalesce(json_agg(coalesce(p.name, 'Unbekanntes Konto') ORDER BY lower(p.name)), '[]'::json)
                   FROM (SELECT sub FROM site_admins WHERE site_id = s.id UNION SELECT sub FROM site_members WHERE site_id = s.id) x
                   LEFT JOIN werkbank_people p ON p.sub = x.sub
                  WHERE $2 AND NOT s.is_main AND x.sub IN (SELECT a.sub FROM site_admins a JOIN sites h ON h.id = a.site_id AND h.is_main
                                                 UNION SELECT m.sub FROM site_members m JOIN sites h ON h.id = m.site_id AND h.is_main)) AS see_all,
                (SELECT coalesce(json_agg(json_build_object('sub', m.sub, 'name', coalesce(p.name, 'Unbekanntes Konto'), 'username', coalesce(p.username, ''),
                          'added_by', m.added_by, 'added_at', m.added_at) ORDER BY lower(p.name)), '[]'::json)
                   FROM site_members m LEFT JOIN werkbank_people p ON p.sub = m.sub WHERE m.site_id = s.id) AS members
           FROM sites s WHERE $2 OR EXISTS (SELECT 1 FROM site_admins a WHERE a.site_id = s.id AND a.sub = $1)
          ORDER BY s.active DESC, s.sort_order, lower(s.name)`, [u.sub, main]),
      pool.query(`SELECT sub, name, username FROM werkbank_people p WHERE role = 'admin' AND ${assignable} ORDER BY lower(name)`, [u.sub, main]),
      pool.query(`SELECT sub, name, username FROM werkbank_people p WHERE role <> 'admin' AND ${assignable} ORDER BY lower(name)`, [u.sub, main]),
      synced(),
    ]);
    return {
      sites: sites.rows.map(({ portal_id, ...s }) => ({ ...s, portal_link: portal_id && portal ? portal.link(portal_id) : null })),
      people: people.rows, staff: staff.rows, synced: fromPortal, ticketsystem: !!portal, main, me: u.sub,
    };
  });

  /**
   * Anlegen und Ändern samt Ticketsystem. Die Sperre ist dieselbe wie bei der Übernahme der Liste aus dem Portal: Die schickt
   * das Portal gleich nach dem Anlegen, und sie darf die neue Dienststelle erst sehen, wenn sie hier gespeichert ist.
   */
  const saveSite = async <T>(req: FastifyRequest, action: 'site.create' | 'site.update', name: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT pg_advisory_xact_lock(hashtext('werkbank.sites.sync'))");
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      if (e instanceof HttpError && e.code.startsWith('portal_')) {
        await writeAudit(pool, req, { action, entityType: 'site', outcome: 'failure', details: { name, reason: e.code, message: e.message.slice(0, 300) } });
      }
      throw nameTaken(e);
    } finally { c.release(); }
  };
  const needPortal = (): PortalSites => {
    if (!portal) throw new HttpError(409, 'Die Verbindung zum Service-Portal ist nicht eingerichtet. Ein Ticketsystem lässt sich von hier aus erst danach anlegen oder ändern.', 'site_portal');
    return portal;
  };

  app.post('/api/sites', admin, async (req, reply) => {
    const b = siteBody.parse(req.body);
    const u = mustUser(req);
    await requireManager(u.sub);
    const portalId = b.ticket ? randomUUID() : null;
    if (portalId) needPortal();
    const id = await saveSite(req, 'site.create', b.name, async (c) => {
      const n = (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM sites')).rows[0]!.n;
      if (n >= MAX_SITES) throw new HttpError(409, `Höchstens ${MAX_SITES} Dienststellen.`, 'site_max');
      const r = await c.query<{ id: string }>(
        'INSERT INTO sites (portal_id, name, active, sort_order) VALUES ($1, $2, $3, (SELECT coalesce(max(sort_order), 0) + 1 FROM sites)) RETURNING id', [portalId, b.name, b.active]);
      // Zuletzt, damit hier nichts mehr scheitern kann, wenn das Portal sie angelegt hat
      if (portalId) await needPortal().create({ id: portalId, name: b.name, active: b.active, phone: b.phone, startValues: b.startValues, actor: u.username });
      return r.rows[0]!.id;
    });
    await writeAudit(pool, req, { action: 'site.create', entityType: 'site', entityId: id, details: { name: b.name, ticket: !!portalId } });
    reply.code(201);
    return { id };
  });

  app.put('/api/sites/:id', admin, async (req) => {
    const id = idOf(req);
    const b = siteBody.parse(req.body);
    const u = mustUser(req);
    await requireManager(u.sub);
    const old = await saveSite(req, 'site.update', b.name, async (c) => {
      const s = (await c.query<{ name: string; active: boolean; portal_id: string | null }>('SELECT name, active, portal_id FROM sites WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!s) throw notFound();
      const ticket = b.ticket ?? !!s.portal_id;
      const portalId = ticket ? s.portal_id ?? randomUUID() : null;
      if (ticket || s.portal_id) needPortal();
      await c.query('UPDATE sites SET name = $2, active = $3, portal_id = $4, updated_at = now() WHERE id = $1', [id, b.name, b.active, portalId]);
      if (portalId && !s.portal_id) await needPortal().create({ id: portalId, name: b.name, active: b.active, phone: b.phone, startValues: b.startValues, actor: u.username });
      else if (portalId) await needPortal().update(portalId, { name: b.name, active: b.active, actor: u.username });
      else if (s.portal_id) await needPortal().remove(s.portal_id, u.username);
      return { name: s.name, ticket: !!s.portal_id, now: ticket };
    });
    await writeAudit(pool, req, { action: 'site.update', entityType: 'site', entityId: id,
      details: { name: b.name, oldName: old.name, active: b.active, ticket: old.now, ...(old.ticket !== old.now ? { oldTicket: old.ticket } : {}) } });
    return { ok: true };
  });

  /** Zuordnung ändern in einer Transaktion mit Sperre auf die Dienststelle (Regeln gelten auch bei gleichzeitigen Änderungen). */
  const change = async <T>(id: string, fn: (c: pg.PoolClient, site: { name: string; is_main: boolean }, admins: string[]) => Promise<T>): Promise<T> => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const site = (await c.query<{ name: string; is_main: boolean }>('SELECT name, is_main FROM sites WHERE id = $1 FOR UPDATE', [id])).rows[0];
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
      if (!admins.includes(u.sub) && !(await manager(c, u.sub))) {
        await denied('other_site', site.name);
        throw new HttpError(403, 'Eintragen können hier nur Admins dieser Dienststelle oder der Haupt-Dienststelle.', 'site_forbidden');
      }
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
      await tellAdmins(id, { title: `${done.person} ist jetzt Admin an der Dienststelle ${done.site}`,
        body: `Eingetragen von ${u.name || u.username}. Sieht damit Vault und Lager dieser Dienststelle.` });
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
      if (!admins.includes(u.sub) && !(await manager(c, u.sub))) throw new HttpError(403, 'Entfernen können hier nur Admins dieser Dienststelle oder der Haupt-Dienststelle.', 'site_forbidden');
      if (admins.length === 1) {
        if (site.is_main) throw new HttpError(409, 'Der letzte Admin der Haupt-Dienststelle kann nicht entfernt werden.', 'site_last_admin');
        const used = await c.query(`SELECT 1 FROM vault_items WHERE site_id = $1 UNION ALL SELECT 1 FROM vault_transfers WHERE to_site = $1 AND status = 'pending' LIMIT 1`, [id]);
        if (used.rowCount) throw new HttpError(409, 'Der letzte Admin einer Dienststelle mit Vault-Einträgen kann nicht entfernt werden.', 'site_last_admin');
      }
      await c.query('DELETE FROM site_admins WHERE site_id = $1 AND sub = $2', [id, sub]);
      const p = (await c.query<{ name: string; username: string }>('SELECT name, username FROM werkbank_people WHERE sub = $1', [sub])).rows[0];
      return { site: site.name, person: p?.name || p?.username || 'Unbekanntes Konto', username: p?.username ?? sub };
    });
    await writeAudit(pool, req, { action: 'site.admin.remove', entityType: 'site', entityId: id, details: { site: done.site, username: done.username } });
    await tellAdmins(id, { title: `${done.person} ist nicht mehr Admin an der Dienststelle ${done.site}`, body: `Entfernt von ${u.name || u.username}.` });
    return { ok: true };
  });

  // Personen ohne Admin-Rolle: sehen das Lager der Dienststelle. Zuordnen dürfen deren Admins und die der Haupt-Dienststelle.
  const memberChange = async (req: FastifyRequest, sub: string, add: boolean) => {
    const u = mustUser(req);
    const id = idOf(req);
    const done = await change(id, async (c, site, admins) => {
      if (!admins.includes(u.sub) && !(await manager(c, u.sub))) throw new HttpError(403, 'Nur Admins dieser Dienststelle oder der Haupt-Dienststelle können hier jemanden ändern.', 'site_forbidden');
      const p = (await c.query<{ name: string; username: string; role: string }>('SELECT name, username, role FROM werkbank_people WHERE sub = $1', [sub])).rows[0];
      if (add && (!p || p.role === 'admin')) throw new HttpError(400, 'Diese Person war noch nie angemeldet oder ist Admin.', 'site_not_member');
      const r = add
        ? await c.query('INSERT INTO site_members (site_id, sub, added_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [id, sub, u.username])
        : await c.query('DELETE FROM site_members WHERE site_id = $1 AND sub = $2', [id, sub]);
      if (!add && !r.rowCount) throw notFound();
      return r.rowCount ? { site: site.name, username: p?.username ?? sub } : null;
    });
    if (done) await writeAudit(pool, req, { action: add ? 'site.member.add' : 'site.member.remove', entityType: 'site', entityId: id, details: done });
    if (done) opts.onMembers?.();
    return { ok: true };
  };
  const subText = z.string().min(1).max(100);
  app.post('/api/sites/:id/members', admin, async (req, reply) => {
    reply.code(201);
    return memberChange(req, z.object({ sub: subText }).strict().parse(req.body).sub, true);
  });
  app.delete('/api/sites/:id/members/:sub', admin, async (req) => memberChange(req, subText.parse((req.params as { sub: string }).sub), false));
}

const syncBody = z.object({
  sites: z.array(z.object({ id: uuid, name: line(1, 60), active: z.boolean() }).strict()).min(1).max(MAX_SITES),
}).strict().superRefine((b, ctx) => {
  if (new Set(b.sites.map((s) => s.id)).size !== b.sites.length || new Set(b.sites.map((s) => s.name.toLowerCase())).size !== b.sites.length) {
    ctx.addIssue({ code: 'custom', message: 'Kennung und Name müssen eindeutig sein' });
  }
});

interface SyncRow { id: string; portal_id: string | null; name: string; active: boolean; sort_order: number; is_main: boolean; seeded: boolean }
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Welcher Eintrag der Werkbank gehört zu welcher Dienststelle des Portals? Über die Kennung, ohne Kennung über den Namen.
 * Bei der allerersten Übernahme zählt für die beiden mitgelieferten Dienststellen (seeded, in beiden Anwendungen die ersten
 * zwei) auch der Platz in der Liste: Wurden sie vorher nur auf einer Seite umbenannt, entstünden sie sonst doppelt.
 */
export function matchSites<T extends { id: string; name: string }>(list: T[], cur: SyncRow[]): { s: T; order: number; row: SyncRow | undefined }[] {
  const plan = list.map((s, i) => ({ s: { ...s }, order: i + 1,
    row: cur.find((r) => r.portal_id === s.id) ?? cur.find((r) => !r.portal_id && same(r.name, s.name)) }));
  if (cur.some((r) => r.portal_id)) return plan;
  const seeded = cur.filter((r) => r.seeded || r.is_main).sort((a, b) => Number(b.is_main) - Number(a.is_main) || a.sort_order - b.sort_order).slice(0, 2);
  seeded.forEach((row, i) => { const p = plan[i]; if (p && !p.row && !plan.some((x) => x.row?.id === row.id)) p.row = row; });
  return plan;
}

/**
 * Vollständige Liste der Dienststellen aus dem Portal übernehmen (nur mit Kopplung, Dienstkonto).
 * Zuordnung über die Portal-Kennung, beim ersten Mal über den Namen (ohne Groß-/Kleinschreibung). Fehlt eine Dienststelle des
 * Portals in der Liste, wird sie nur deaktiviert, denn Lager und Vault bleiben. Reine Werkbank-Dienststellen (ohne portal_id)
 * bleiben unverändert; heißt eine neue Dienststelle im Portal genauso, werden die beiden verbunden. Zuordnungen von Personen
 * ändert die Übernahme nie.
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
      const cur = (await c.query<SyncRow>(`SELECT id, portal_id, name, active, sort_order, is_main,
        created_at = (SELECT created_at FROM sites WHERE is_main) AS seeded FROM sites FOR UPDATE`)).rows;
      const plan = matchSites(list, cur);
      const gone = cur.filter((r) => r.portal_id && !plan.some((p) => p.row?.id === r.id));
      // Umbenannt auf den Namen einer reinen Werkbank-Dienststelle: beide bleiben, die aus dem Portal bekommt einen Zusatz
      for (const p of plan) {
        if (cur.some((r) => !r.portal_id && same(r.name, p.s.name) && !plan.some((x) => x.row?.id === r.id))) p.s.name = `${p.s.name.slice(0, 50)} (Portal)`;
      }
      // Weggefallene Dienststellen behalten ihren Namen, außer eine neue Dienststelle heißt jetzt so
      for (const r of gone) {
        const clash = list.some((s) => s.name.toLowerCase() === r.name.toLowerCase());
        if (!r.active && !clash) continue;
        await c.query('UPDATE sites SET active = false, name = $2, updated_at = now() WHERE id = $1',
          [r.id, clash ? `${r.name.slice(0, 40)} (alt ${r.id.slice(0, 8)})` : r.name]);
        changed++;
      }
      // Tauschen zwei Dienststellen die Namen, stört der eindeutige Index: erst Platzhalter, dann die neuen Namen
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
      await notify(pool, { audience: `main:${s.id}`, kind: 'site.new', severity: 'info', title: `Neue Dienststelle aus dem Portal: ${s.name}`,
        body: 'Noch ohne Admins. Unter Einstellungen → Dienststellen zuordnen, damit sie Vault und Lager nutzen kann.', link: '/einstellungen/standorte', dedupeKey: `site:new:${s.id}` });
    }
    return { ok: true, changed };
  });
}
