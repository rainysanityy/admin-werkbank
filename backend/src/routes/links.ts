/**
 * „Meine Links“: persönliche Lesezeichen je Konto (nur die eigene Person sieht und ändert sie).
 * „Abteilung“: gemeinsame Linkliste je Dienststelle für alle, die dort eingetragen sind; pflegen nur deren Admins (protokolliert).
 *
 * Beide Listen haben Kategorien mit höchstens einer Ebene Unterkategorien (z. B. „Abteilung“ → „Admins“, „UHD“)
 * und frei wählbarer Farbe. Kategorien der Abteilung haben owner_sub NULL und eine Dienststelle, persönliche die sub des Kontos.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { assignedSites, requireSite, siteForNew, siteScope } from '../sites.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, conflict, line, notFound, uuid } from '../util.js';
import { SITES_ON } from '../sitesSwitch.js';

const MAX_LINKS = 300;
const TEAM_MAX = 500;
const MAX_CATEGORIES = 100;

/** '' = automatisch, sonst Farbton des Designs (passt sich hell/dunkel an) oder eigene Farbe #rrggbb */
export const CATEGORY_COLOR = /^(|primary|secondary|tertiary|success|warning|error|#[0-9a-f]{6})$/;

const linkBody = z.object({
  title: line(1, 80),
  url: z.string().trim().max(1000).refine((v) => {
    try { const u = new URL(v); return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password; } catch { return false; }
  }, 'Bitte eine Adresse mit http:// oder https:// angeben (ohne Zugangsdaten)'),
  category_id: uuid.nullable().default(null),
  note: line(0, 200).default(''),
  // Symbolname aus dem Symbolsatz der Oberfläche; leer = Anfangsbuchstabe
  icon: z.string().regex(/^[a-z0-9_]{0,40}$/).default(''),
});

const categoryBody = z.object({
  name: line(1, 60),
  color: z.string().trim().toLowerCase().regex(CATEGORY_COLOR, 'Ungültige Farbe').default(''),
  parent_id: uuid.nullable().default(null),
});

/** Links samt Kategorie: group_name = „Kategorie / Unterkategorie“, color = eigene oder geerbte Farbe,
 *  tone_key = Name der obersten Kategorie (daraus leitet die Oberfläche die automatische Farbe ab). */
const linkSelect = (table: 'user_links' | 'team_links', where: string) => `
  SELECT l.id, l.title, l.url, l.note, l.icon, l.sort_order, l.category_id,${table === 'team_links' ? ' l.site_id,' : ''}
         CASE WHEN p.id IS NULL THEN coalesce(c.name, '') ELSE p.name || ' / ' || c.name END AS group_name,
         coalesce(nullif(c.color, ''), p.color, '') AS color,
         coalesce(p.name, c.name, '') AS tone_key
    FROM ${table} l
    LEFT JOIN link_categories c ON c.id = l.category_id
    LEFT JOIN link_categories p ON p.id = c.parent_id
   WHERE ${where}
   ORDER BY c.id IS NULL, coalesce(p.sort_order, c.sort_order), lower(coalesce(p.name, c.name)), p.id IS NOT NULL,
            c.sort_order, lower(c.name), l.sort_order, lower(l.title)`;

/** Besitz einer Liste: persönliches Konto oder Abteilung mit ihren Dienststellen */
interface Scope { owner: string | null; sites: string[] }
const OWNED = '(owner_sub = $1 OR (owner_sub IS NULL AND site_id = ANY($2::uuid[])))';
const siteBody = z.object({ site_id: uuid.optional() });

const nameTaken = (err: unknown): never => {
  if ((err as { code?: string }).code === '23505') throw conflict('Eine Kategorie mit diesem Namen gibt es hier schon.');
  throw err;
};

export async function linkRoutes(app: FastifyInstance, opts: { pool: pg.Pool }) {
  const { pool } = opts;

  /** Prüft, ob die Kategorie zur Liste gehört (eigene bzw. Abteilung); sonst 400. */
  async function checkCategory(s: Scope, id: string | null): Promise<void> {
    if (!id) return;
    const r = await pool.query(`SELECT 1 FROM link_categories WHERE id = $3 AND ${OWNED}`, [s.owner, s.sites, id]);
    if (!r.rowCount) throw new HttpError(400, 'Diese Kategorie gibt es nicht (mehr). Bitte neu laden.', 'bad_category');
  }

  const mine = (req: FastifyRequest): Scope => ({ owner: mustUser(req).sub, sites: [] });
  /** Erste Dienststelle = die des Eintrags; ohne Trennung gehören alle Kategorien zu einer Liste */
  const teamAt = async (site: string): Promise<Scope> => ({ owner: null, sites: SITES_ON ? [site] : [site, ...(await pool.query<{ id: string }>('SELECT id FROM sites WHERE id <> $1', [site])).rows.map((r) => r.id)] });
  /** Lesen: gewählte Dienststelle (?site=), sonst die eigenen. Die Haupt-Dienststelle sieht andere also nur, wenn sie sie auswählt. */
  const teamRead = async (req: FastifyRequest): Promise<Scope> => {
    const visible = await siteScope(pool, req);
    if ((req.query as { site?: string }).site) return { owner: null, sites: visible };
    const own = (await assignedSites(pool, mustUser(req))).map((x) => x.id);
    return { owner: null, sites: own.length ? own : visible };
  };
  const teamNew = async (req: FastifyRequest): Promise<Scope> => teamAt(await siteForNew(pool, mustUser(req), siteBody.parse(req.body).site_id));

  /* ------------------------------------------------------------ Kategorien (für beide Listen) */
  function categoryRoutes(base: string, team: boolean) {
    const read = async (req: FastifyRequest) => (team ? teamRead(req) : mine(req));
    const fresh = async (req: FastifyRequest) => (team ? teamNew(req) : mine(req));
    const existing = async (req: FastifyRequest, id: string): Promise<Scope> => (team ? teamAt(await requireSite(pool, req, 'link_categories', id)) : mine(req));
    const write = team ? { preHandler: requireAdmin } : {};
    const audit = (req: FastifyRequest, action: string, id: string | null, details: Record<string, unknown>, siteId?: string) =>
      team ? writeAudit(pool, req, { action: `teamlink.category.${action}`, entityType: 'link_category', entityId: id, details, siteId }) : Promise.resolve();

    /** Oberkategorie muss in derselben Liste liegen und selbst oberste Ebene sein (nur zwei Ebenen). */
    async function checkParent(s: Scope, parentId: string | null, selfId?: string): Promise<void> {
      if (!parentId) return;
      if (parentId === selfId) throw new HttpError(400, 'Eine Kategorie kann nicht in sich selbst liegen.', 'bad_parent');
      const r = await pool.query<{ parent_id: string | null }>(`SELECT parent_id FROM link_categories WHERE id = $3 AND ${OWNED}`, [s.owner, s.sites, parentId]);
      if (!r.rows[0]) throw new HttpError(400, 'Die übergeordnete Kategorie gibt es nicht (mehr).', 'bad_parent');
      if (r.rows[0].parent_id) throw new HttpError(400, 'Unterkategorien können keine weiteren Unterkategorien haben.', 'bad_parent');
      if (selfId) {
        const kids = await pool.query('SELECT 1 FROM link_categories WHERE parent_id = $1 LIMIT 1', [selfId]);
        if (kids.rowCount) throw new HttpError(400, 'Diese Kategorie hat selbst Unterkategorien und kann deshalb keine Unterkategorie werden.', 'bad_parent');
      }
    }

    app.get(`${base}/categories`, async (req) => {
      const s = await read(req);
      const { rows } = await pool.query(
        `SELECT c.id, c.parent_id, c.name, c.color, c.sort_order, c.site_id,
                (SELECT count(*)::int FROM ${team ? 'team_links' : 'user_links'} l WHERE l.category_id = c.id) AS link_count
           FROM link_categories c WHERE ${OWNED}
          ORDER BY c.sort_order, lower(c.name)`, [s.owner, s.sites]);
      return rows;
    });

    app.post(`${base}/categories`, write, async (req, reply) => {
      const s = await fresh(req);
      const b = categoryBody.parse(req.body);
      await checkParent(s, b.parent_id);
      const n = (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM link_categories WHERE ${OWNED}`, [s.owner, s.sites])).rows[0]!.n;
      if (n >= MAX_CATEGORIES) throw new HttpError(400, `Höchstens ${MAX_CATEGORIES} Kategorien`, 'too_many');
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO link_categories (owner_sub, site_id, parent_id, name, color, sort_order)
         SELECT $1, ($2::uuid[])[1], $3, $4, $5, coalesce(max(sort_order), 0) + 1 FROM link_categories
          WHERE ${OWNED} AND parent_id IS NOT DISTINCT FROM $3 RETURNING id`,
        [s.owner, s.sites, b.parent_id, b.name, b.color]).catch(nameTaken);
      await audit(req, 'create', rows[0]!.id, { name: b.name, color: b.color, parent: b.parent_id });
      reply.code(201);
      return { id: rows[0]!.id };
    });

    // Reihenfolge setzen (IDs in neuer Reihenfolge; gilt je Ebene, die Liste darf beide Ebenen enthalten)
    app.put(`${base}/categories/order`, write, async (req) => {
      const { ids } = z.object({ ids: z.array(uuid).max(MAX_CATEGORIES) }).parse(req.body);
      const s = team && ids[0] ? await existing(req, ids[0]) : team ? await teamAt(await siteForNew(pool, mustUser(req), undefined)) : mine(req);
      await pool.query(
        `UPDATE link_categories c SET sort_order = o.pos, updated_at = now() FROM unnest($3::uuid[]) WITH ORDINALITY AS o(id, pos)
          WHERE c.id = o.id AND ${OWNED}`, [s.owner, s.sites, ids]);
      await audit(req, 'order', null, { count: ids.length }, s.sites[0]);
      return { ok: true };
    });

    app.put(`${base}/categories/:id`, write, async (req) => {
      const id = uuid.parse((req.params as { id: string }).id);
      const s = await existing(req, id);
      const b = categoryBody.parse(req.body);
      await checkParent(s, b.parent_id, id);
      const r = await pool.query(
        `UPDATE link_categories SET name = $4, color = $5,
                sort_order = CASE WHEN parent_id IS NOT DISTINCT FROM $6 THEN sort_order
                  ELSE (SELECT coalesce(max(sort_order), 0) + 1 FROM link_categories WHERE ${OWNED} AND parent_id IS NOT DISTINCT FROM $6) END,
                parent_id = $6, updated_at = now()
          WHERE id = $3 AND ${OWNED}`,
        [s.owner, s.sites, id, b.name, b.color, b.parent_id]).catch(nameTaken);
      if (!r.rowCount) throw notFound();
      await audit(req, 'update', id, { name: b.name, color: b.color, parent: b.parent_id });
      return { ok: true };
    });

    // Löschen: Links einer Unterkategorie wandern in die Oberkategorie; Links einer obersten Kategorie
    // (und ihrer Unterkategorien) nach „Ohne Kategorie“. Gelöscht wird nie ein Link.
    app.delete(`${base}/categories/:id`, write, async (req) => {
      const id = uuid.parse((req.params as { id: string }).id);
      const s = await existing(req, id);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query<{ name: string; parent_id: string | null }>(
          `SELECT name, parent_id FROM link_categories WHERE id = $3 AND ${OWNED} FOR UPDATE`, [s.owner, s.sites, id]);
        if (!rows[0]) throw notFound();
        const table = team ? 'team_links' : 'user_links';
        await client.query(`UPDATE ${table} SET category_id = $2 WHERE category_id = $1`, [id, rows[0].parent_id]);
        await client.query('DELETE FROM link_categories WHERE id = $1', [id]);
        await client.query('COMMIT');
        await audit(req, 'delete', id, { name: rows[0].name }, s.sites[0]);
        return { ok: true };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    });
  }

  /* ------------------------------------------------------------ Meine Links */
  categoryRoutes('/api/links', false);

  app.get('/api/links', async (req) => {
    const u = mustUser(req);
    return (await pool.query(linkSelect('user_links', 'l.owner_sub = $1'), [u.sub])).rows;
  });

  app.post('/api/links', async (req, reply) => {
    const u = mustUser(req);
    const b = linkBody.parse(req.body);
    await checkCategory(mine(req), b.category_id);
    const { rows } = await pool.query<{ id: string; n: number }>(
      `INSERT INTO user_links (owner_sub, title, url, category_id, note, icon, sort_order)
       SELECT $1,$2,$3,$4,$5,$6, coalesce(max(sort_order),0) + 1 FROM user_links WHERE owner_sub = $1 AND category_id IS NOT DISTINCT FROM $4
       RETURNING id, (SELECT count(*)::int FROM user_links WHERE owner_sub = $1) AS n`,
      [u.sub, b.title, b.url, b.category_id, b.note, b.icon]);
    if (rows[0]!.n >= MAX_LINKS) {
      await pool.query('DELETE FROM user_links WHERE id = $1', [rows[0]!.id]);
      throw new HttpError(400, `Höchstens ${MAX_LINKS} Links je Konto`, 'too_many');
    }
    reply.code(201);
    return { id: rows[0]!.id };
  });

  // Reihenfolge innerhalb einer Kategorie setzen (Liste der IDs in neuer Reihenfolge)
  app.put('/api/links/order', async (req) => {
    const u = mustUser(req);
    const { ids } = z.object({ ids: z.array(uuid).max(MAX_LINKS) }).parse(req.body);
    await pool.query(
      `UPDATE user_links l SET sort_order = o.pos FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, pos)
        WHERE l.id = o.id AND l.owner_sub = $1`, [u.sub, ids]);
    return { ok: true };
  });

  app.put('/api/links/:id', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = linkBody.parse(req.body);
    await checkCategory(mine(req), b.category_id);
    const r = await pool.query('UPDATE user_links SET title=$3, url=$4, category_id=$5, note=$6, icon=$7, updated_at=now() WHERE id=$1 AND owner_sub=$2',
      [id, u.sub, b.title, b.url, b.category_id, b.note, b.icon]);
    if (!r.rowCount) throw notFound();
    return { ok: true };
  });

  app.delete('/api/links/:id', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const r = await pool.query('DELETE FROM user_links WHERE id=$1 AND owner_sub=$2', [id, u.sub]);
    if (!r.rowCount) throw notFound();
    return { ok: true };
  });

  /* ------------------------------------------------------------ Abteilungs-Links */
  categoryRoutes('/api/team-links', true);

  app.get('/api/team-links', async (req) => (await pool.query(linkSelect('team_links', 'l.site_id = ANY($1::uuid[])'), [(await teamRead(req)).sites])).rows);

  app.post('/api/team-links', { preHandler: requireAdmin }, async (req, reply) => {
    const u = mustUser(req);
    const b = linkBody.parse(req.body);
    const s = await teamNew(req);
    await checkCategory(s, b.category_id);
    const n = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM team_links WHERE site_id = ANY($1::uuid[])', [s.sites])).rows[0]!.n;
    if (n >= TEAM_MAX) throw new HttpError(400, `Höchstens ${TEAM_MAX} Abteilungs-Links`, 'too_many');
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO team_links (title, url, category_id, note, icon, sort_order, created_by, updated_by, site_id)
       SELECT $1,$2,$3,$4,$5, coalesce(max(sort_order),0) + 1, $6, $6, $7::uuid FROM team_links WHERE category_id IS NOT DISTINCT FROM $3 AND site_id = $7::uuid RETURNING id`,
      [b.title, b.url, b.category_id, b.note, b.icon, u.username, s.sites[0]]);
    await writeAudit(pool, req, { action: 'teamlink.create', entityType: 'link', entityId: rows[0]!.id, details: { title: b.title, url: b.url, category: b.category_id } });
    reply.code(201);
    return { id: rows[0]!.id };
  });

  app.put('/api/team-links/order', { preHandler: requireAdmin }, async (req) => {
    const { ids } = z.object({ ids: z.array(uuid).max(TEAM_MAX) }).parse(req.body);
    await pool.query('UPDATE team_links l SET sort_order = o.pos FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, pos) WHERE l.id = o.id AND l.site_id = ANY($2::uuid[])',
      [ids, (await assignedSites(pool, mustUser(req))).map((x) => x.id)]);
    return { ok: true };
  });

  app.put('/api/team-links/:id', { preHandler: requireAdmin }, async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = linkBody.parse(req.body);
    await checkCategory(await teamAt(await requireSite(pool, req, 'team_links', id)), b.category_id);
    const r = await pool.query('UPDATE team_links SET title=$2, url=$3, category_id=$4, note=$5, icon=$6, updated_by=$7, updated_at=now() WHERE id=$1',
      [id, b.title, b.url, b.category_id, b.note, b.icon, u.username]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'teamlink.update', entityType: 'link', entityId: id, details: { title: b.title, url: b.url, category: b.category_id } });
    return { ok: true };
  });

  app.delete('/api/team-links/:id', { preHandler: requireAdmin }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const siteId = await requireSite(pool, req, 'team_links', id);
    const { rows } = await pool.query<{ title: string; url: string }>('DELETE FROM team_links WHERE id=$1 RETURNING title, url', [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'teamlink.delete', entityType: 'link', entityId: id, details: rows[0], siteId });
    return { ok: true };
  });
}
