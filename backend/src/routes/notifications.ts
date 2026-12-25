/** Glocke: Benachrichtigungen je Zielgruppe (admin, stock, site:<Dienststelle>, user:<Anmeldename>), gelesen je Konto. */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { mustUser } from '../auth.js';
import { audiencesFor } from '../notify.js';
import { siteAudiences, stockAudiences, vaultNotices } from '../sites.js';
import { siteNotices } from '../sitesSwitch.js';
import type { PageAccess } from '../pageAccess.js';

export async function notificationRoutes(app: FastifyInstance, opts: { pool: pg.Pool; pages: PageAccess }) {
  const { pool } = opts;
  const aud = async (u: { role: string; username: string; sub: string; main: boolean }) =>
    [...audiencesFor(u), ...await siteAudiences(pool, u), ...(u.role === 'admin' || (await opts.pages.pagesFor(u.role)).lager) ? await stockAudiences(pool, u) : []];

  app.get('/api/notifications', async (req) => {
    const u = mustUser(req);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) }).parse(req.query);
    const audList = await aud(u);
    const [items, unread] = await Promise.all([
      pool.query(
        `SELECT n.id::text, n.kind, n.severity, n.title, n.body, n.link, n.created_at, (r.read_at IS NOT NULL) AS read
           FROM notifications n LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_sub = $2
          WHERE n.audience = ANY($1) AND ${siteNotices} AND ${vaultNotices('$2')} AND r.dismissed_at IS NULL ORDER BY n.created_at DESC, n.id DESC LIMIT $3`, [audList, u.sub, q.limit]),
      pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM notifications n
          WHERE n.audience = ANY($1) AND ${siteNotices} AND ${vaultNotices('$2')} AND n.created_at > now() - interval '90 days'
            AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_sub = $2)`, [audList, u.sub]),
    ]);
    return { items: items.rows, unread: unread.rows[0]!.n };
  });

  app.post('/api/notifications/:id/read', async (req) => {
    const u = mustUser(req);
    const id = z.coerce.number().int().positive().parse((req.params as { id: string }).id);
    await pool.query(
      `INSERT INTO notification_reads (notification_id, user_sub)
       SELECT id, $2 FROM notifications WHERE id = $1 AND audience = ANY($3) ON CONFLICT DO NOTHING`, [id, u.sub, await aud(u)]);
    return { ok: true };
  });

  app.post('/api/notifications/read-all', async (req) => {
    const u = mustUser(req);
    await pool.query(
      `INSERT INTO notification_reads (notification_id, user_sub)
       SELECT id, $1 FROM notifications WHERE audience = ANY($2) ON CONFLICT DO NOTHING`, [u.sub, await aud(u)]);
    return { ok: true };
  });

  /** Eine Meldung für das eigene Konto entfernen (für andere Empfänger bleibt sie bestehen). */
  app.delete('/api/notifications/:id', async (req) => {
    const u = mustUser(req);
    const id = z.coerce.number().int().positive().parse((req.params as { id: string }).id);
    await pool.query(
      `INSERT INTO notification_reads (notification_id, user_sub, dismissed_at)
       SELECT id, $2, now() FROM notifications WHERE id = $1 AND audience = ANY($3)
       ON CONFLICT (notification_id, user_sub) DO UPDATE SET dismissed_at = now()`, [id, u.sub, await aud(u)]);
    return { ok: true };
  });

  /** Alle (oder nur die gelesenen) Meldungen für das eigene Konto entfernen. */
  app.post('/api/notifications/clear', async (req) => {
    const u = mustUser(req);
    const b = z.object({ onlyRead: z.boolean().default(false) }).parse(req.body ?? {});
    const audList = await aud(u);
    if (b.onlyRead) {
      await pool.query(`UPDATE notification_reads r SET dismissed_at = now() FROM notifications n
                         WHERE r.notification_id = n.id AND r.user_sub = $1 AND n.audience = ANY($2) AND r.dismissed_at IS NULL`, [u.sub, audList]);
    } else {
      await pool.query(
        `INSERT INTO notification_reads (notification_id, user_sub, dismissed_at)
         SELECT id, $1, now() FROM notifications WHERE audience = ANY($2)
         ON CONFLICT (notification_id, user_sub) DO UPDATE SET dismissed_at = coalesce(notification_reads.dismissed_at, now())`, [u.sub, audList]);
    }
    return { ok: true };
  });
}
