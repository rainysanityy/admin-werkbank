/**
 * Patch-Stand je Server.
 *  - Auf jedem Server meldet ein kleiner Agent (scripts/agent/) per systemd-Timer bzw. Aufgabenplanung
 *    offene Updates, Sicherheitsupdates, Neustart-Bedarf und Kernel-Stand an POST /api/agent/patch-report.
 *  - Authentisierung je Server mit eigenem Token (nur SHA-256 in der DB, einmal angezeigt, jederzeit widerrufbar).
 *  - Der Agent pusht nur; die Werkbank braucht keine Zugangsdaten zu den Servern.
 *  - Optional (Standard an): Meldung nur von der im Inventar hinterlegten IP-Adresse.
 * Ansicht gehört zur Seite „Server & IPs“, Token anlegen/widerrufen nur Admins.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { requireSite, siteScope } from '../sites.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, line, notFound, uuid } from '../util.js';

export const TOKEN_RE = /^wbp_[A-Za-z0-9_-]{43}$/;
export const hashToken = (t: string): Buffer => createHash('sha256').update(t, 'utf8').digest();

const pkg = z.object({
  name: z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9][A-Za-z0-9._+:@~-]*$/),
  from: z.string().trim().max(80).regex(/^[A-Za-z0-9._+:~-]*$/).default(''),
  to: z.string().trim().max(80).regex(/^[A-Za-z0-9._+:~-]*$/).default(''),
  security: z.boolean().default(false),
  // ab Agent 1.3 (alle optional): Paketquelle, Hinweis (Advisory), Schweregrad, CVEs, Titel (Windows)
  repo: z.string().trim().max(80).regex(/^[A-Za-z0-9._+:@/~ -]*$/).default(''),
  advisory: z.string().trim().max(80).regex(/^[A-Za-z0-9._:-]*$/).default(''),
  severity: z.enum(['', 'critical', 'important', 'moderate', 'low']).default(''),
  cves: z.array(z.string().regex(/^CVE-\d{4}-\d{4,8}$/)).max(30).default([]),
  title: line(0, 200).default(''),
}).strict();

const shortList = (max: number, len: number) => z.array(line(1, len)).max(max).default([]);
/** Angaben je Server (ab Agent 1.3) – alles optional, ältere Agenten schicken nichts. */
export const detailsBody = z.object({
  auto_updates: line(0, 120).default(''),
  reboot_reasons: shortList(20, 200),
  services_restart: z.array(z.string().trim().regex(/^[A-Za-z0-9@._:-]{1,120}$/)).max(50).default([]),
  kernels: z.array(z.string().trim().max(120).regex(/^[A-Za-z0-9._+:~-]+$/)).max(10).default([]),
  repos: shortList(50, 120),
  history: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), count: z.number().int().min(0).max(100000) }).strict()).max(30).default([]),
}).strict();

export const reportBody = z.object({
  agent_version: z.string().trim().max(20).regex(/^[0-9A-Za-z.+-]*$/).default(''),
  os_name: line(0, 120).default(''),
  os_version: line(0, 60).default(''),
  pkg_manager: z.enum(['dnf', 'apt', 'zypper', 'windows']),
  kernel_running: z.string().trim().max(120).regex(/^[A-Za-z0-9._+:~-]*$/).default(''),
  kernel_latest: z.string().trim().max(120).regex(/^[A-Za-z0-9._+:~-]*$/).default(''),
  reboot_required: z.boolean().default(false),
  updates_total: z.number().int().min(0).max(100000),
  updates_security: z.number().int().min(0).max(100000),
  last_update_at: z.iso.datetime({ offset: true }).nullable().default(null),
  uptime_s: z.number().int().min(0).max(100 * 365 * 86400).nullable().default(null),
  packages: z.array(pkg).max(500).default([]),
  details: detailsBody.default({ auto_updates: '', reboot_reasons: [], services_restart: [], kernels: [], repos: [], history: [] }),
}).strict().refine((r) => r.updates_security <= r.updates_total, { message: 'Mehr Sicherheitsupdates als Updates insgesamt', path: ['updates_security'] });

const LIST_SQL = `
  SELECT h.id AS host_id, h.hostname, host(h.ip) AS ip, h.os, h.environment, h.kind, h.site_id, s.name AS site_name,
         a.token_hint, a.created_at AS agent_since, a.last_seen_at, host(a.last_ip) AS last_ip,
         r.reported_at, r.os_name, r.os_version, r.pkg_manager, r.kernel_running, r.kernel_latest, r.reboot_required,
         r.updates_total, r.updates_security, r.last_update_at, r.uptime_s, r.agent_version, r.security_since
    FROM hosts h JOIN sites s ON s.id = h.site_id
    LEFT JOIN patch_agents a ON a.host_id = h.id
    LEFT JOIN patch_reports r ON r.host_id = h.id`;

export interface PatchOptions { pool: pg.Pool; strictIp: boolean; staleHours: number; securityDays: number }

export async function patchRoutes(app: FastifyInstance, opts: PatchOptions): Promise<void> {
  const { pool } = opts;

  app.get('/api/patches', async (req) => {
    const { rows } = await pool.query(`${LIST_SQL} WHERE (h.kind IN ('server','vm') OR a.host_id IS NOT NULL) AND h.site_id = ANY($1::uuid[]) ORDER BY
      (r.updates_security > 0) DESC NULLS LAST, r.reboot_required DESC NULLS LAST, lower(h.hostname)`, [await siteScope(pool, req)]);
    return { hosts: rows, staleHours: opts.staleHours, securityDays: opts.securityDays, strictIp: opts.strictIp };
  });

  app.get('/api/patches/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'hosts', id);
    const { rows } = await pool.query(`${LIST_SQL} WHERE h.id = $1`, [id]);
    if (!rows[0]) throw notFound();
    const p = await pool.query<{ packages: unknown; details: unknown }>('SELECT packages, details FROM patch_reports WHERE host_id = $1', [id]);
    return { ...rows[0], packages: p.rows[0]?.packages ?? [], details: p.rows[0]?.details ?? {}, staleHours: opts.staleHours, securityDays: opts.securityDays };
  });

  // Token anlegen oder erneuern (alter Token wird sofort ungültig) – nur Admins, einmal angezeigt
  app.post('/api/patches/:id/token', { preHandler: requireAdmin, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'hosts', id);
    const host = await pool.query<{ hostname: string }>('SELECT hostname FROM hosts WHERE id = $1', [id]);
    if (!host.rows[0]) throw notFound();
    const token = `wbp_${randomBytes(32).toString('base64url')}`;
    const hint = token.slice(0, 10);
    const { rows } = await pool.query<{ renewed: boolean }>(
      `INSERT INTO patch_agents (host_id, token_hash, token_hint, created_by) VALUES ($1,$2,$3,$4)
       ON CONFLICT (host_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, token_hint = EXCLUDED.token_hint,
              created_by = EXCLUDED.created_by, created_at = now(), last_seen_at = NULL, last_ip = NULL
       RETURNING (xmax <> 0) AS renewed`, [id, hashToken(token), hint, u.username]);
    await writeAudit(pool, req, { action: rows[0]!.renewed ? 'patch.token.renew' : 'patch.token.create', entityType: 'host', entityId: id,
      details: { hostname: host.rows[0].hostname, hint } });
    return { token, hint };
  });

  app.delete('/api/patches/:id/token', { preHandler: requireAdmin }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'hosts', id);
    const r = await pool.query<{ hostname: string }>(
      'DELETE FROM patch_agents a USING hosts h WHERE a.host_id = $1 AND h.id = a.host_id RETURNING h.hostname', [id]);
    if (!r.rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'patch.token.revoke', entityType: 'host', entityId: id, details: { hostname: r.rows[0].hostname } });
    return { ok: true };
  });

  // Meldung des Agents (ohne Keycloak; Token je Server). Eigenes Rate-Limit, größere Anfragen erlaubt.
  app.post('/api/agent/patch-report', { bodyLimit: 512 * 1024, config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (req) => {
    const a = await authenticateAgent(pool, req, opts.strictIp, 'patch.report');
    const r = reportBody.parse(req.body);
    await pool.query(
      `INSERT INTO patch_reports AS p (host_id, reported_at, os_name, os_version, pkg_manager, kernel_running, kernel_latest, reboot_required,
              updates_total, updates_security, packages, last_update_at, uptime_s, agent_version, security_since, details)
       VALUES ($1, now(), $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, CASE WHEN $9 > 0 THEN now() END, $14)
       ON CONFLICT (host_id) DO UPDATE SET reported_at = now(), os_name = EXCLUDED.os_name, os_version = EXCLUDED.os_version,
              pkg_manager = EXCLUDED.pkg_manager, kernel_running = EXCLUDED.kernel_running, kernel_latest = EXCLUDED.kernel_latest,
              reboot_required = EXCLUDED.reboot_required, updates_total = EXCLUDED.updates_total, updates_security = EXCLUDED.updates_security,
              packages = EXCLUDED.packages, last_update_at = EXCLUDED.last_update_at, uptime_s = EXCLUDED.uptime_s, agent_version = EXCLUDED.agent_version,
              details = EXCLUDED.details,
              security_since = CASE WHEN EXCLUDED.updates_security = 0 THEN NULL ELSE coalesce(p.security_since, now()) END`,
      [a.host_id, r.os_name, r.os_version, r.pkg_manager, r.kernel_running, r.kernel_latest, r.reboot_required, r.updates_total, r.updates_security,
        JSON.stringify(r.packages), r.last_update_at, r.uptime_s, r.agent_version, JSON.stringify(r.details)]);
    await pool.query('UPDATE patch_agents SET last_seen_at = now(), last_ip = $2 WHERE host_id = $1', [a.host_id, a.clientIp]);
    // Betriebssystem im Inventar ergänzen, wenn dort noch nichts steht
    if (r.os_name) await pool.query(`UPDATE hosts SET os = $2 WHERE id = $1 AND os = ''`, [a.host_id, `${r.os_name} ${r.os_version}`.trim().slice(0, 120)]);
    // Bewusst kein Protokolleintrag je Meldung (stündlich × Server); Abweisungen werden protokolliert
    return { ok: true, next: 3600 };
  });
}

/** Agent-Anmeldung (Token je Server, optional nur von der Inventar-IP). Abweisungen werden protokolliert. */
export async function authenticateAgent(pool: pg.Pool, req: FastifyRequest, strictIp: boolean, action: string): Promise<{ host_id: string; site_id: string; hostname: string; ip: string; clientIp: string }> {
  const h = req.headers.authorization;
  const token = typeof h === 'string' && h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!TOKEN_RE.test(token)) throw new HttpError(401, 'Token fehlt oder ist ungültig', 'agent_unauthenticated');
  const agent = await pool.query<{ host_id: string; site_id: string; hostname: string; ip: string }>(
    `SELECT a.host_id, h.site_id, h.hostname, host(h.ip) AS ip FROM patch_agents a JOIN hosts h ON h.id = a.host_id WHERE a.token_hash = $1`, [hashToken(token)]);
  const a = agent.rows[0];
  if (!a) {
    await writeAudit(pool, req, { action, entityType: 'host', entityId: 'unbekannt', outcome: 'denied', details: { reason: 'unknown_token' } });
    throw new HttpError(401, 'Token fehlt oder ist ungültig', 'agent_unauthenticated');
  }
  const clientIp = req.ip.replace(/^::ffff:/, '');
  if (strictIp && clientIp !== a.ip) {
    await writeAudit(pool, req, { action, entityType: 'host', entityId: a.host_id, outcome: 'denied',
      details: { reason: 'ip_mismatch', hostname: a.hostname, expected: a.ip, got: clientIp } });
    throw new HttpError(403, `Meldung nur von ${a.ip} erlaubt (im Inventar hinterlegte IP).`, 'agent_ip_mismatch');
  }
  return { ...a, clientIp };
}

/** Hinweise für die Glocke (stündlicher Job): Sicherheitsupdates über der Frist, Neustart nötig, Agent meldet nicht mehr. */
export const PATCH_NOTICE_SQL = `
  SELECT h.id, h.site_id, h.hostname, r.updates_security, r.reboot_required, r.security_since, a.last_seen_at,
         (r.security_since IS NOT NULL AND r.security_since < now() - make_interval(days => $1)) AS overdue,
         (a.last_seen_at IS NULL OR a.last_seen_at < now() - make_interval(hours => $2)) AS stale
    FROM patch_agents a JOIN hosts h ON h.id = a.host_id LEFT JOIN patch_reports r ON r.host_id = h.id`;
