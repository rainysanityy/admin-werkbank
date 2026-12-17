/**
 * Rollenverwaltung (Einstellungen → Rollen, nur Admins): Seiten je Rolle freigeben (Aus / Lesen / Bearbeiten).
 * Dazu /api/me mit den freigegebenen Seiten und Werkzeugen der angemeldeten Person (für Navigation und Startseite).
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { APP_VERSION } from '../config.js';
import { LOCKED_PAGES, PAGE_CATALOG, PAGE_IDS, type PageAccess, PAGE_ROLES, READ_ONLY_PAGES } from '../pageAccess.js';
import { HttpError } from '../util.js';
import { requireAdmin, type GrantRole, type ToolAccess } from '../toolAccess.js';

export async function roleRoutes(app: FastifyInstance, opts: { pool: pg.Pool; pages: PageAccess; tools: ToolAccess }) {
  const { pool, pages, tools } = opts;

  app.get('/api/me', async (req) => {
    const u = mustUser(req);
    return { ...u, version: APP_VERSION, pages: await pages.pagesFor(u.role), tools: await tools.allowedFor(u.role) };
  });

  app.get('/api/admin/roles', { preHandler: requireAdmin }, async () => {
    const { rows } = await pool.query<{ page: string; role: GrantRole; level: string; granted_by: string; granted_at: string }>(
      'SELECT page, role, level, granted_by, granted_at FROM page_grants ORDER BY page, role');
    return {
      roles: PAGE_ROLES,
      pages: PAGE_CATALOG.map((p) => ({ id: p.id, name: p.name, readOnly: READ_ONLY_PAGES.includes(p.id) })),
      locked: LOCKED_PAGES,
      grants: rows.filter((r) => (PAGE_IDS as string[]).includes(r.page)),
    };
  });

  app.put('/api/admin/roles', { preHandler: requireAdmin, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const b = z.object({
      grants: z.array(z.object({
        page: z.enum(PAGE_IDS as [string, ...string[]]),
        role: z.enum(PAGE_ROLES),
        level: z.enum(['read', 'write']),
      }).strict()).max(PAGE_IDS.length * PAGE_ROLES.length),
    }).strict().parse(req.body);
    const want = new Map(b.grants.map((g) => [`${g.page}|${g.role}`, g.level]));
    if (want.size !== b.grants.length) throw new HttpError(400, 'Jede Seite darf je Rolle nur einmal vorkommen.', 'duplicate_grant');
    const ro = b.grants.find((g) => g.level === 'write' && (READ_ONLY_PAGES as string[]).includes(g.page));
    if (ro) throw new HttpError(400, `„${PAGE_CATALOG.find((p) => p.id === ro.page)?.name ?? ro.page}“ kann nur gelesen werden.`, 'read_only_page');
    const changes: string[] = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(424251)'); // gleichzeitiges Speichern serialisieren
      const have = new Map((await client.query<{ k: string; level: string }>("SELECT page || '|' || role AS k, level FROM page_grants")).rows.map((r) => [r.k, r.level]));
      const by = mustUser(req).username;
      for (const [k, old] of have) {
        if (want.has(k)) continue;
        const [page, role] = k.split('|');
        await client.query('DELETE FROM page_grants WHERE page = $1 AND role = $2', [page, role]);
        changes.push(`${k}: ${old} → aus`);
      }
      for (const [k, level] of want) {
        const old = have.get(k);
        if (old === level) continue;
        const [page, role] = k.split('|');
        await client.query(
          `INSERT INTO page_grants (page, role, level, granted_by) VALUES ($1,$2,$3,$4)
           ON CONFLICT (page, role) DO UPDATE SET level = EXCLUDED.level, granted_by = EXCLUDED.granted_by, granted_at = now()`,
          [page, role, level, by]);
        changes.push(`${k}: ${old ?? 'aus'} → ${level}`);
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    pages.invalidate();
    if (changes.length) {
      await writeAudit(pool, req, { action: 'role.pages', entityType: 'user', entityId: 'rollen', details: { changes: changes.join('; ') } });
    }
    return { ok: true, changes };
  });
}
