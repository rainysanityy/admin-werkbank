import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { mustUser } from '../auth.js';
import { requireAdmin } from '../toolAccess.js';

const orderBody = z.object({
  host_ids: z.array(z.string().uuid()).max(5000),
  favorites: z.array(z.string().uuid()).max(500),
}).strict();

/**
 * Reihenfolge und Favoriten der Server auf einer Startseite (SSH oder RDP), je Konto.
 * Liegt unter /api/<scope>/order und ist damit wie die übrigen SSH/RDP-Routen nur für Admins.
 */
export function registerHostOrder(app: FastifyInstance, pool: pg.Pool, scope: 'ssh' | 'rdp'): void {
  app.get(`/api/${scope}/order`, { preHandler: requireAdmin }, async (req) => {
    const u = mustUser(req);
    const { rows } = await pool.query<{ host_ids: string[]; favorites: string[] }>(
      'SELECT host_ids, favorites FROM user_host_order WHERE user_sub = $1 AND scope = $2', [u.sub, scope]);
    return rows[0] ?? { host_ids: [], favorites: [] };
  });

  app.put(`/api/${scope}/order`, { preHandler: requireAdmin }, async (req) => {
    const u = mustUser(req);
    const b = orderBody.parse(req.body);
    const uniq = (a: string[]) => [...new Set(a.map((x) => x.toLowerCase()))];
    const hostIds = uniq(b.host_ids);
    const favorites = uniq(b.favorites);
    if (!hostIds.length && !favorites.length) {
      await pool.query('DELETE FROM user_host_order WHERE user_sub = $1 AND scope = $2', [u.sub, scope]);
    } else {
      await pool.query(
        `INSERT INTO user_host_order (user_sub, scope, host_ids, favorites) VALUES ($1, $2, $3::uuid[], $4::uuid[])
         ON CONFLICT (user_sub, scope) DO UPDATE SET host_ids = EXCLUDED.host_ids, favorites = EXCLUDED.favorites, updated_at = now()`,
        [u.sub, scope, hostIds, favorites]);
    }
    return { ok: true };
  });
}
