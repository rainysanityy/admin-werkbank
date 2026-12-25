/**
 * Rollenverwaltung (Einstellungen → Rollen, nur Admins): Seiten je Rolle freigeben (Aus / Lesen / Bearbeiten).
 * Dazu /api/me mit den freigegebenen Seiten und Werkzeugen der angemeldeten Person (für Navigation und Startseite).
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { sitePages, SITE_TOOLS } from '../siteGate.js';
import { visibleSites } from '../sites.js';
import { mustUser } from '../auth.js';
import { APP_VERSION } from '../config.js';
import { LOCKED_PAGES, PAGE_CATALOG, PAGE_IDS, type PageAccess, PAGE_ROLES, READ_ONLY_PAGES } from '../pageAccess.js';
import { HttpError } from '../util.js';
import { requireAdmin, type GrantRole, type ToolAccess } from '../toolAccess.js';
import type { BastionApps } from '../bastion.js';
import type { KeycloakAdmin } from '../keycloakAdmin.js';

export async function roleRoutes(app: FastifyInstance, opts: { pool: pg.Pool; pages: PageAccess; tools: ToolAccess; bastion?: BastionApps | null; kc?: KeycloakAdmin | null }) {
  const { pool, pages, tools } = opts;
  const bastion = opts.bastion ?? null;
  const kc = opts.kc ?? null;
  // Gruppen je Person kurz zwischenspeichern (Navigation lädt /api/me häufig)
  const groupCache = new Map<string, { at: number; groups: Set<string> }>();
  // null = keine Nutzerverwaltung eingerichtet. Antwortet Keycloak nicht, gilt eine Minute lang der letzte Stand (sonst: nichts anzeigen).
  const myGroups = async (sub: string): Promise<Set<string> | null> => {
    if (!kc) return null;
    const c = groupCache.get(sub);
    if (c && Date.now() - c.at < 60_000) return c.groups;
    try {
      const groups = new Set(await kc.userGroups(sub));
      groupCache.set(sub, { at: Date.now(), groups });
      if (groupCache.size > 500) groupCache.delete(groupCache.keys().next().value!);
      return groups;
    } catch {
      const groups = c?.groups ?? new Set<string>();
      groupCache.set(sub, { at: Date.now(), groups });
      return groups;
    }
  };

  app.get('/api/me', async (req) => {
    const u = mustUser(req);
    // Einstieg in die Oberflächen des Bastions: nur die, für die die Person ein Recht hat (geprüft wird am Bastion).
    // Ohne Nutzerverwaltung (kein Keycloak-Admin) alle – der Bastion weist dann ab. Andere Dienststellen nur mit ausdrücklichem Recht.
    let bastionInfo: { url: string; apps: { name: string; title: string; url: string }[] } | null = null;
    if (bastion && u.role !== 'integration') {
      const [groups, known] = await Promise.all([myGroups(u.sub), bastion.known()]);
      const apps = known.filter((a) => a.url && (groups ? groups.has(a.group) : u.main));
      if (u.main || apps.length) bastionInfo = { url: bastion.url, apps: apps.map((a) => ({ name: a.name, title: a.title, url: a.url! })) };
    }
    const p = await pages.pagesFor(u.role);
    const t = await tools.allowedFor(u.role);
    const sites = await visibleSites(pool, u);
    return { ...u, version: APP_VERSION, pages: u.main ? p : sitePages(p), tools: u.main ? t : t.filter((x) => (SITE_TOOLS as string[]).includes(x)), sites, hasSite: u.main || sites.length > 0, bastion: bastionInfo };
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
