/**
 * Globale Suche (Strg+K): Server, Netze, Monitore, Aufgaben, Lager, Vault-Namen, Whiteboards, eigene Links.
 * Treffer nur aus Bereichen, die der Rolle freigegeben sind (Rollenverwaltung, Werkzeug-Freigaben);
 * Vault nur für Admins und nur Metadaten (Name, Benutzername, Typ) – nie Geheimnisse.
 */
import { sitePages } from '../siteGate.js';
import { vaultVisible, visibleSites } from '../sites.js';
import { isIP } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { mustUser } from '../auth.js';
import type { PageAccess } from '../pageAccess.js';
import type { ToolAccess } from '../toolAccess.js';
import { cleanLine, likeEscape, uuid } from '../util.js';

export interface SearchHit { type: string; id: string; title: string; subtitle: string; link: string }

/** site: nur die Dienststelle, an der die Person gerade arbeitet (Umschalter in den Einstellungen) */
const query = z.object({ site: uuid.optional(), q: z.string().max(200).transform(cleanLine).pipe(z.string().min(2).max(100)) });
const PER_TYPE = 6;

export async function searchRoutes(app: FastifyInstance, opts: { pool: pg.Pool; pages: PageAccess; tools: ToolAccess }): Promise<void> {
  const { pool } = opts;

  app.get('/api/search', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const u = mustUser(req);
    const { q, site } = query.parse(req.query);
    const like = `%${likeEscape(q)}%`;
    const ip = isIP(q) ? q : null;
    const all = await opts.pages.pagesFor(u.role);
    const pages = u.main ? all : sitePages(all);
    const tools = u.role === 'admin' ? null : await opts.tools.allowedFor(u.role);
    const jobs: Promise<SearchHit[]>[] = [];
    const run = (sql: string, params: unknown[]) => jobs.push(pool.query<SearchHit>(sql, params).then((r) => r.rows));

    const sites = (await visibleSites(pool, u)).map((s) => s.id).filter((id) => !site || id === site);
    if (pages.server) {
      run(`SELECT 'host' AS type, id::text, hostname AS title, concat_ws(' · ', host(ip), nullif(os, ''), nullif(purpose, '')) AS subtitle,
                  '/inventar?host=' || id AS link
             FROM hosts WHERE site_id = ANY($4::uuid[]) AND (hostname ILIKE $1 OR host(ip) ILIKE $1 OR os ILIKE $1 OR purpose ILIKE $1 OR responsible ILIKE $1
                  OR array_to_string(tags, ' ') ILIKE $1 OR ($2::inet IS NOT NULL AND ip = $2::inet))
            ORDER BY (lower(hostname) = lower($3)) DESC, lower(hostname) LIMIT ${PER_TYPE}`, [like, ip, q, sites]);
      run(`SELECT 'subnet' AS type, id::text, name AS title, concat_ws(' · ', cidr::text, 'VLAN ' || vlan, nullif(location, '')) AS subtitle,
                  '/inventar/netze/' || id AS link
             FROM subnets WHERE site_id = ANY($4::uuid[]) AND (name ILIKE $1 OR cidr::text ILIKE $1 OR vlan::text = $3 OR location ILIKE $1
                  OR ($2::inet IS NOT NULL AND cidr >>= $2::inet))
            ORDER BY masklen(cidr) DESC LIMIT ${PER_TYPE}`, [like, ip, q, sites]);
    }
    if (pages.uptime) {
      run(`SELECT 'monitor' AS type, id::text, name AS title, concat_ws(' · ', target, status) AS subtitle, '/monitore/' || id AS link
             FROM monitors WHERE site_id = ANY($2::uuid[]) AND (name ILIKE $1 OR target ILIKE $1 OR group_name ILIKE $1) ORDER BY lower(name) LIMIT ${PER_TYPE}`, [like, sites]);
    }
    if (pages.aufgaben) {
      run(`SELECT 'task' AS type, id::text, title, concat_ws(' · ', '#' || number, nullif(ticket, ''), status, assignee_name) AS subtitle,
                  '/aufgaben?id=' || id AS link
             FROM tasks WHERE site_id = ANY($3::uuid[]) AND (title ILIKE $1 OR ticket ILIKE $1 OR number::text = ltrim($2, '#') OR array_to_string(labels, ' ') ILIKE $1)
            ORDER BY (status = 'done'), updated_at DESC LIMIT ${PER_TYPE}`, [like, q, sites]);
    }
    if (pages.lager) {
      run(`SELECT 'device' AS type, d.id::text, a.name AS title, concat_ws(' · ', 'SN ' || d.serial_no, nullif(d.assigned_to, ''),
                            nullif(concat_ws(', ', nullif(d.location, ''), 'Raum ' || nullif(d.room, ''), 'Regal ' || nullif(d.shelf, ''), 'Fach ' || nullif(d.bin, '')), '')) AS subtitle,
                  '/lager/geraete?q=' || d.serial_no AS link
             FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id
            WHERE a.site_id = ANY($2::uuid[]) AND (d.serial_no ILIKE $1 OR d.assigned_to ILIKE $1 OR a.name ILIKE $1
               OR concat_ws(' ', d.location, d.room, d.shelf, d.bin) ILIKE $1) LIMIT ${PER_TYPE}`, [like, sites]);
      run(`SELECT 'transponder' AS type, id::text, 'Transponder ' || number AS title,
                  concat_ws(' · ', CASE status WHEN 'issued' THEN 'ausgegeben' WHEN 'stock' THEN 'im Lager' WHEN 'lost' THEN 'verloren' WHEN 'blocked' THEN 'gesperrt' ELSE 'ausgemustert' END,
                            nullif(holder, ''), nullif(profile, '')) AS subtitle, '/lager/transponder?q=' || number AS link
             FROM transponders WHERE site_id = ANY($2::uuid[]) AND (number ILIKE $1 OR holder ILIKE $1 OR department ILIKE $1 OR profile ILIKE $1) ORDER BY lower(number) LIMIT ${PER_TYPE}`, [like, sites]);
      run(`SELECT 'article' AS type, id::text, name AS title, concat_ws(' · ', nullif(manufacturer, ''), category) AS subtitle, '/lager?q=' || name AS link
             FROM stock_articles WHERE site_id = ANY($2::uuid[]) AND (name ILIKE $1 OR manufacturer ILIKE $1 OR category ILIKE $1) ORDER BY lower(name) LIMIT ${PER_TYPE}`, [like, sites]);
    }
    if (pages.doku) {
      run(`SELECT 'doc' AS type, d.id::text, d.title, concat_ws(' · ', CASE d.kind WHEN 'file' THEN v.file_name ELSE 'Seite' END, d.status, 'v' || d.version) AS subtitle,
                  '/werkzeuge/doku/' || d.id AS link
             FROM docs d JOIN doc_versions v ON v.doc_id = d.id AND v.version = d.version
            WHERE (d.title ILIKE $1 OR coalesce(v.content_text, v.content) ILIKE $1 OR v.file_name ILIKE $1 OR array_to_string(d.tags, ' ') ILIKE $1)
              AND doc_folder_visible(d.folder_id, $2) AND d.site_id = ANY($3::uuid[])
            ORDER BY (d.title ILIKE $1) DESC, d.updated_at DESC LIMIT ${PER_TYPE}`, [like, u.role, sites]);
    }
    if (u.role === 'admin') {
      run(`SELECT 'vault' AS type, v.id::text, v.name AS title, concat_ws(' · ', v.kind, nullif(v.username, ''), h.hostname) AS subtitle, '/vault?id=' || v.id AS link
             FROM vault_items v LEFT JOIN hosts h ON h.id = v.host_id AND NOT site_hidden($2, h.site_id)
            WHERE (v.name ILIKE $1 OR v.username ILIKE $1 OR v.url ILIKE $1 OR array_to_string(v.tags, ' ') ILIKE $1 OR v.cert_subject ILIKE $1)
              AND ${vaultVisible('$2')} AND ($3::uuid IS NULL OR v.site_id = $3 OR v.owner_sub = $2)
            ORDER BY lower(v.name) LIMIT ${PER_TYPE}`, [like, u.sub, site ?? null]);
    }
    if (!tools || tools.includes('whiteboard')) {
      run(`SELECT 'whiteboard' AS type, id::text, name AS title, 'Whiteboard' AS subtitle, '/werkzeuge/whiteboard?tafel=' || id AS link
             FROM whiteboards WHERE site_id = ANY($2::uuid[]) AND name ILIKE $1 ORDER BY updated_at DESC LIMIT ${PER_TYPE}`, [like, sites]);
    }
    run(`SELECT 'link' AS type, id::text, title, url AS subtitle, url AS link FROM user_links WHERE owner_sub = $2 AND (title ILIKE $1 OR url ILIKE $1)
          ORDER BY lower(title) LIMIT ${PER_TYPE}`, [like, u.sub]);

    const results = (await Promise.all(jobs)).flat();
    return { q, results };
  });
}
