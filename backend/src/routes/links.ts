/** „Meine Links“: persönliche Lesezeichen je Konto (nur die eigene Person sieht und ändert sie). */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { mustUser } from '../auth.js';
import { HttpError, line, notFound, uuid } from '../util.js';

const MAX_LINKS = 300;

const linkBody = z.object({
  title: line(1, 80),
  url: z.string().trim().max(1000).refine((v) => {
    try { const u = new URL(v); return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password; } catch { return false; }
  }, 'Bitte eine Adresse mit http:// oder https:// angeben (ohne Zugangsdaten)'),
  group_name: line(0, 60).default(''),
  note: line(0, 200).default(''),
  // Symbolname aus dem Symbolsatz der Oberfläche; leer = Anfangsbuchstabe
  icon: z.string().regex(/^[a-z0-9_]{0,40}$/).default(''),
});

export async function linkRoutes(app: FastifyInstance, opts: { pool: pg.Pool }) {
  const { pool } = opts;

  app.get('/api/links', async (req) => {
    const u = mustUser(req);
    const { rows } = await pool.query(
      'SELECT id, title, url, group_name, note, icon, sort_order FROM user_links WHERE owner_sub = $1 ORDER BY lower(group_name), sort_order, lower(title)', [u.sub]);
    return rows;
  });

  app.post('/api/links', async (req, reply) => {
    const u = mustUser(req);
    const b = linkBody.parse(req.body);
    const { rows } = await pool.query<{ id: string; n: number }>(
      `INSERT INTO user_links (owner_sub, title, url, group_name, note, icon, sort_order)
       SELECT $1,$2,$3,$4,$5,$6, coalesce(max(sort_order),0) + 1 FROM user_links WHERE owner_sub = $1 AND group_name = $4
       RETURNING id, (SELECT count(*)::int FROM user_links WHERE owner_sub = $1) AS n`,
      [u.sub, b.title, b.url, b.group_name, b.note, b.icon]);
    if (rows[0]!.n >= MAX_LINKS) {
      await pool.query('DELETE FROM user_links WHERE id = $1', [rows[0]!.id]);
      throw new HttpError(400, `Höchstens ${MAX_LINKS} Links je Konto`, 'too_many');
    }
    reply.code(201);
    return { id: rows[0]!.id };
  });

  app.put('/api/links/:id', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = linkBody.parse(req.body);
    const r = await pool.query('UPDATE user_links SET title=$3, url=$4, group_name=$5, note=$6, icon=$7, updated_at=now() WHERE id=$1 AND owner_sub=$2',
      [id, u.sub, b.title, b.url, b.group_name, b.note, b.icon]);
    if (!r.rowCount) throw notFound();
    return { ok: true };
  });

  // Reihenfolge innerhalb einer Gruppe setzen (Liste der IDs in neuer Reihenfolge)
  app.put('/api/links/order', async (req) => {
    const u = mustUser(req);
    const { ids } = z.object({ ids: z.array(uuid).max(MAX_LINKS) }).parse(req.body);
    await pool.query(
      `UPDATE user_links l SET sort_order = o.pos FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, pos)
        WHERE l.id = o.id AND l.owner_sub = $1`, [u.sub, ids]);
    return { ok: true };
  });

  app.delete('/api/links/:id', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const r = await pool.query('DELETE FROM user_links WHERE id=$1 AND owner_sub=$2', [id, u.sub]);
    if (!r.rowCount) throw notFound();
    return { ok: true };
  });
}
