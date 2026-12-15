/**
 * „Meine Links“: persönliche Lesezeichen je Konto (nur die eigene Person sieht und ändert sie).
 * „Abteilung“: gemeinsame Linkliste für alle mit Werkbank-Zugang; pflegen nur Admins (protokolliert).
 *
 * Beide Listen haben Kategorien mit höchstens einer Ebene Unterkategorien (z. B. „Abteilung“ → „Admins“, „UHD“)
 * und frei wählbarer Farbe. Kategorien der Abteilung haben owner_sub NULL, persönliche die sub des Kontos.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, conflict, line, notFound, uuid } from '../util.js';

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
  SELECT l.id, l.title, l.url, l.note, l.icon, l.sort_order, l.category_id,
         CASE WHEN p.id IS NULL THEN coalesce(c.name, '') ELSE p.name || ' / ' || c.name END AS group_name,
         coalesce(nullif(c.color, ''), p.color, '') AS color,
         coalesce(p.name, c.name, '') AS tone_key
    FROM ${table} l
    LEFT JOIN link_categories c ON c.id = l.category_id
    LEFT JOIN link_categories p ON p.id = c.parent_id
   WHERE ${where}
   ORDER BY c.id IS NULL, coalesce(p.sort_order, c.sort_order), lower(coalesce(p.name, c.name)), p.id IS NOT NULL,
            c.sort_order, lower(c.name), l.sort_order, lower(l.title)`;

const nameTaken = (err: unknown): never => {
  if ((err as { code?: string }).code === '23505') throw conflict('Eine Kategorie mit diesem Namen gibt es hier schon.');
  throw err;
};

export async function linkRoutes(app: FastifyInstance, opts: { pool: pg.Pool }) {
  const { pool } = opts;

  /** Prüft, ob die Kategorie zur Liste gehört (eigene bzw. Abteilung); sonst 400. */
  async function checkCategory(owner: string | null, id: string | null): Promise<void> {
    if (!id) return;
    const r = await pool.query('SELECT 1 FROM link_categories WHERE id = $1 AND owner_sub IS NOT DISTINCT FROM $2', [id, owner]);
    if (!r.rowCount) throw new HttpError(400, 'Diese Kategorie gibt es nicht (mehr). Bitte neu laden.', 'bad_category');
  }

  /* ------------------------------------------------------------ Kategorien (für beide Listen) */
  function categoryRoutes(base: string, ownerOf: (req: FastifyRequest) => string | null, team: boolean) {
    const write = team ? { preHandler: requireAdmin } : {};
    const audit = (req: FastifyRequest, action: string, id: string | null, details: Record<string, unknown>) =>
      team ? writeAudit(pool, req, { action: `teamlink.category.${action}`, entityType: 'link_category', entityId: id, details }) : Promise.resolve();

    /** Oberkategorie muss in derselben Liste liegen und selbst oberste Ebene sein (nur zwei Ebenen). */
    async function checkParent(owner: string | null, parentId: string | null, selfId?: string): Promise<void> {
      if (!parentId) return;
      if (parentId === selfId) throw new HttpError(400, 'Eine Kategorie kann nicht in sich selbst liegen.', 'bad_parent');
      const r = await pool.query<{ parent_id: string | null }>('SELECT parent_id FROM link_categories WHERE id = $1 AND owner_sub IS NOT DISTINCT FROM $2', [parentId, owner]);
      if (!r.rows[0]) throw new HttpError(400, 'Die übergeordnete Kategorie gibt es nicht (mehr).', 'bad_parent');
      if (r.rows[0].parent_id) throw new HttpError(400, 'Unterkategorien können keine weiteren Unterkategorien haben.', 'bad_parent');
      if (selfId) {
        const kids = await pool.query('SELECT 1 FROM link_categories WHERE parent_id = $1 LIMIT 1', [selfId]);
        if (kids.rowCount) throw new HttpError(400, 'Diese Kategorie hat selbst Unterkategorien und kann deshalb keine Unterkategorie werden.', 'bad_parent');
      }
    }

    app.get(`${base}/categories`, async (req) => {
      const owner = ownerOf(req);
      const { rows } = await pool.query(
        `SELECT c.id, c.parent_id, c.name, c.color, c.sort_order,
                (SELECT count(*)::int FROM ${team ? 'team_links' : 'user_links'} l WHERE l.category_id = c.id) AS link_count
           FROM link_categories c WHERE c.owner_sub IS NOT DISTINCT FROM $1
          ORDER BY c.sort_order, lower(c.name)`, [owner]);
      return rows;
    });

    app.post(`${base}/categories`, write, async (req, reply) => {
      const owner = ownerOf(req);
      const b = categoryBody.parse(req.body);
      await checkParent(owner, b.parent_id);
      const n = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM link_categories WHERE owner_sub IS NOT DISTINCT FROM $1', [owner])).rows[0]!.n;
      if (n >= MAX_CATEGORIES) throw new HttpError(400, `Höchstens ${MAX_CATEGORIES} Kategorien`, 'too_many');
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO link_categories (owner_sub, parent_id, name, color, sort_order)
         SELECT $1, $2, $3, $4, coalesce(max(sort_order), 0) + 1 FROM link_categories
          WHERE owner_sub IS NOT DISTINCT FROM $1 AND parent_id IS NOT DISTINCT FROM $2 RETURNING id`,
        [owner, b.parent_id, b.name, b.color]).catch(nameTaken);
      await audit(req, 'create', rows[0]!.id, { name: b.name, color: b.color, parent: b.parent_id });
      reply.code(201);
      return { id: rows[0]!.id };
    });

    // Reihenfolge setzen (IDs in neuer Reihenfolge; gilt je Ebene, die Liste darf beide Ebenen enthalten)
    app.put(`${base}/categories/order`, write, async (req) => {
      const { ids } = z.object({ ids: z.array(uuid).max(MAX_CATEGORIES) }).parse(req.body);
      await pool.query(
        `UPDATE link_categories c SET sort_order = o.pos, updated_at = now() FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, pos)
          WHERE c.id = o.id AND c.owner_sub IS NOT DISTINCT FROM $1`, [ownerOf(req), ids]);
      await audit(req, 'order', null, { count: ids.length });
      return { ok: true };
    });

    app.put(`${base}/categories/:id`, write, async (req) => {
      const owner = ownerOf(req);
      const id = uuid.parse((req.params as { id: string }).id);
      const b = categoryBody.parse(req.body);
      await checkParent(owner, b.parent_id, id);
      const r = await pool.query(
        `UPDATE link_categories SET name = $3, color = $4,
                sort_order = CASE WHEN parent_id IS NOT DISTINCT FROM $5 THEN sort_order
                  ELSE (SELECT coalesce(max(sort_order), 0) + 1 FROM link_categories WHERE owner_sub IS NOT DISTINCT FROM $2 AND parent_id IS NOT DISTINCT FROM $5) END,
                parent_id = $5, updated_at = now()
          WHERE id = $1 AND owner_sub IS NOT DISTINCT FROM $2`,
        [id, owner, b.name, b.color, b.parent_id]).catch(nameTaken);
      if (!r.rowCount) throw notFound();
      await audit(req, 'update', id, { name: b.name, color: b.color, parent: b.parent_id });
      return { ok: true };
    });

    // Löschen: Links einer Unterkategorie wandern in die Oberkategorie; Links einer obersten Kategorie
    // (und ihrer Unterkategorien) nach „Ohne Kategorie“. Gelöscht wird nie ein Link.
    app.delete(`${base}/categories/:id`, write, async (req) => {
      const owner = ownerOf(req);
      const id = uuid.parse((req.params as { id: string }).id);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query<{ name: string; parent_id: string | null }>(
          'SELECT name, parent_id FROM link_categories WHERE id = $1 AND owner_sub IS NOT DISTINCT FROM $2 FOR UPDATE', [id, owner]);
        if (!rows[0]) throw notFound();
        const table = team ? 'team_links' : 'user_links';
        await client.query(`UPDATE ${table} SET category_id = $2 WHERE category_id = $1`, [id, rows[0].parent_id]);
        await client.query('DELETE FROM link_categories WHERE id = $1', [id]);
        await client.query('COMMIT');
        await audit(req, 'delete', id, { name: rows[0].name });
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
  categoryRoutes('/api/links', (req) => mustUser(req).sub, false);

  app.get('/api/links', async (req) => {
    const u = mustUser(req);
    return (await pool.query(linkSelect('user_links', 'l.owner_sub = $1'), [u.sub])).rows;
  });

  app.post('/api/links', async (req, reply) => {
    const u = mustUser(req);
    const b = linkBody.parse(req.body);
    await checkCategory(u.sub, b.category_id);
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
    await checkCategory(u.sub, b.category_id);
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
  categoryRoutes('/api/team-links', () => null, true);

  app.get('/api/team-links', async () => (await pool.query(linkSelect('team_links', 'true'))).rows);

  app.post('/api/team-links', { preHandler: requireAdmin }, async (req, reply) => {
    const u = mustUser(req);
    const b = linkBody.parse(req.body);
    await checkCategory(null, b.category_id);
    const n = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM team_links')).rows[0]!.n;
    if (n >= TEAM_MAX) throw new HttpError(400, `Höchstens ${TEAM_MAX} Abteilungs-Links`, 'too_many');
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO team_links (title, url, category_id, note, icon, sort_order, created_by, updated_by)
       SELECT $1,$2,$3,$4,$5, coalesce(max(sort_order),0) + 1, $6, $6 FROM team_links WHERE category_id IS NOT DISTINCT FROM $3 RETURNING id`,
      [b.title, b.url, b.category_id, b.note, b.icon, u.username]);
    await writeAudit(pool, req, { action: 'teamlink.create', entityType: 'link', entityId: rows[0]!.id, details: { title: b.title, url: b.url, category: b.category_id } });
    reply.code(201);
    return { id: rows[0]!.id };
  });

  app.put('/api/team-links/order', { preHandler: requireAdmin }, async (req) => {
    const { ids } = z.object({ ids: z.array(uuid).max(TEAM_MAX) }).parse(req.body);
    await pool.query(`UPDATE team_links l SET sort_order = o.pos FROM unnest($1::uuid[]) WITH ORDINALITY AS o(id, pos) WHERE l.id = o.id`, [ids]);
    return { ok: true };
  });

  app.put('/api/team-links/:id', { preHandler: requireAdmin }, async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = linkBody.parse(req.body);
    await checkCategory(null, b.category_id);
    const r = await pool.query('UPDATE team_links SET title=$2, url=$3, category_id=$4, note=$5, icon=$6, updated_by=$7, updated_at=now() WHERE id=$1',
      [id, b.title, b.url, b.category_id, b.note, b.icon, u.username]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'teamlink.update', entityType: 'link', entityId: id, details: { title: b.title, url: b.url, category: b.category_id } });
    return { ok: true };
  });

  app.delete('/api/team-links/:id', { preHandler: requireAdmin }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const { rows } = await pool.query<{ title: string; url: string }>('DELETE FROM team_links WHERE id=$1 RETURNING title, url', [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'teamlink.delete', entityType: 'link', entityId: id, details: rows[0] });
    return { ok: true };
  });
}
