/**
 * Server-Steckbrief: alles zu einem Server auf einer Seite.
 * Stammdaten, Uptime-Monitore, Patch-Stand, Wartungsfenster, Zertifikate, Doku-Seiten, Aufgaben, letzte SSH- und RDP-Sitzungen.
 *
 * Gehört zur Seite „Server & IPs“ (Freigabe `server`). Jeder Abschnitt erscheint nur, wenn die Rolle die zugehörige
 * Seite auch sonst sehen darf (Uptime, Aufgaben, Doku); Sitzungen und Zertifikate nur für Admins.
 * Ein Abschnitt, der fehlt, ist `null` (nicht freigegeben) – eine leere Liste heißt „nichts vorhanden“.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { mustUser } from '../auth.js';
import type { PageAccess } from '../pageAccess.js';
import { sitePages } from '../siteGate.js';
import { requireSite, visibleSites } from '../sites.js';
import { notFound, uuid } from '../util.js';
import { CERT_SQL, certLink, certVisible } from './certs.js';
import { HOST_SELECT } from './inventory.js';
import { sameSite } from '../sitesSwitch.js';
import { assigneeNamesSql } from './tasks.js';

export interface HostProfileOptions { pool: pg.Pool; pages: PageAccess; securityDays: number; staleHours: number }

export async function hostProfileRoutes(app: FastifyInstance, opts: HostProfileOptions): Promise<void> {
  const { pool } = opts;

  app.get('/api/hosts/:id/profile', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'hosts', id);
    const host = (await pool.query(`${HOST_SELECT} WHERE h.id = $1`, [id])).rows[0] as { hostname: string; ip: string } | undefined;
    if (!host) throw notFound();
    const granted = await opts.pages.pagesFor(u.role);
    const pages = u.main ? granted : sitePages(granted);
    const admin = u.role === 'admin';

    const monitors = pages.uptime ? (await pool.query(
      `SELECT m.id, m.name, m.kind, m.target, m.port, m.status, m.status_since, m.last_checked_at, m.last_latency_ms, m.last_message, m.cert_expires_at, m.enabled,
              (SELECT round(100.0 * count(*) FILTER (WHERE ok) / NULLIF(count(*), 0), 2) FROM monitor_checks c
                WHERE c.monitor_id = m.id AND NOT c.maint AND c.ts > now() - interval '7 days') AS uptime_7d,
              (SELECT round(100.0 * count(*) FILTER (WHERE ok) / NULLIF(count(*), 0), 2) FROM monitor_checks c
                WHERE c.monitor_id = m.id AND NOT c.maint AND c.ts > now() - interval '30 days') AS uptime_30d
         FROM monitors m WHERE m.host_id = $1 ORDER BY CASE m.status WHEN 'down' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, lower(m.name)`, [id])).rows : null;

    // Wartungsfenster, die einen Monitor dieses Servers betreffen (laufend oder geplant)
    const maintenance = pages.uptime ? (await pool.query(
      `SELECT w.id, w.title, w.starts_at, w.ends_at, w.all_monitors, CASE WHEN now() >= w.starts_at THEN 'active' ELSE 'planned' END AS state
         FROM maintenance_windows w
        WHERE w.cancelled_at IS NULL AND w.ends_at > now() AND ${sameSite('w.site_id', '(SELECT site_id FROM hosts WHERE id = $1)')}
          AND (w.all_monitors OR EXISTS (SELECT 1 FROM monitors m WHERE m.host_id = $1 AND m.id = ANY(w.monitor_ids)))
        ORDER BY w.starts_at LIMIT 10`, [id])).rows : null;

    // Patch-Stand gehört zur Seite „Server & IPs“ – wer den Steckbrief sieht, sieht ihn auch
    const patch = (await pool.query(
      `SELECT a.host_id IS NOT NULL AS agent, a.last_seen_at, r.reported_at, r.os_name, r.os_version, r.pkg_manager, r.kernel_running, r.kernel_latest,
              r.reboot_required, r.updates_total, r.updates_security, r.security_since, r.last_update_at, r.uptime_s,
              (r.security_since IS NOT NULL AND r.security_since < now() - make_interval(days => $2)) AS overdue,
              (a.host_id IS NOT NULL AND (a.last_seen_at IS NULL OR a.last_seen_at < now() - make_interval(hours => $3))) AS stale
         FROM hosts h LEFT JOIN patch_agents a ON a.host_id = h.id LEFT JOIN patch_reports r ON r.host_id = h.id WHERE h.id = $1`,
      [id, opts.securityDays, opts.staleHours])).rows[0] ?? null;

    const tasks = pages.aufgaben ? (await pool.query(
      `SELECT id, number, title, status, priority, ${assigneeNamesSql('tasks')} AS assignee_names, due_date FROM tasks WHERE host_ids @> ARRAY[$1::uuid] AND status <> 'done' AND site_id = ANY($2::uuid[])
        ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, due_date NULLS LAST, number LIMIT 20`, [id, (await visibleSites(pool, u)).map((s) => s.id)])).rows : null;

    // Doku: Seiten mit dem Hostnamen oder der IP als Schlagwort oder im Titel
    const docs = pages.doku ? (await pool.query(
      `SELECT d.id, d.title, d.kind, d.status, d.classification, d.updated_at, f.name AS folder
         FROM docs d LEFT JOIN doc_folders f ON f.id = d.folder_id
        WHERE (EXISTS (SELECT 1 FROM unnest(d.tags) t WHERE lower(t) IN (lower($1), $2))
           OR strpos(lower(d.title), lower($1)) > 0 OR strpos(d.title, $2) > 0)
          AND doc_folder_visible(d.folder_id, $3) AND d.site_id = ANY($4::uuid[])
        ORDER BY (d.status = 'veraltet'), d.updated_at DESC LIMIT 20`, [host.hostname, host.ip, u.role, (await visibleSites(pool, u)).map((s) => s.id)])).rows : null;

    const certs = pages.zertifikate ? (await pool.query<{ source: 'vault' | 'monitor' | 'rdp'; id: string }>(
      `SELECT x.*, floor(extract(epoch FROM x.not_after - now()) / 86400)::int AS days FROM (${CERT_SQL}) x WHERE x.host_id = $1 AND ${certVisible(u.role, '$2', '$3')} ORDER BY x.not_after`, [id, u.sub, (await visibleSites(pool, u)).map((s) => s.id)]))
      .rows.map((c) => ({ ...c, link: certLink(c) })) : null;

    // Sitzungen bleiben bei der Dienststelle, in der sie stattfanden: nach einem Umzug des Servers fehlen die früheren
    const siteIds = (await visibleSites(pool, u)).map((s) => s.id);
    const sessions = admin ? {
      ssh: (await pool.query(
        `SELECT id, username, display_name, login_user, vault_name, created_at, started_at, ended_at, end_reason, rec_chunks,
                CASE WHEN status = 'pending' AND ticket_expires < now() THEN 'expired' ELSE status END AS status
           FROM ssh_sessions WHERE host_id = $1 AND site_id = ANY($2::uuid[]) ORDER BY created_at DESC LIMIT 5`, [id, siteIds])).rows,
      rdp: (await pool.query(
        `SELECT id, username, display_name, login_user, vault_name, created_at, started_at, ended_at, end_reason,
                CASE WHEN status = 'pending' AND ticket_expires < now() THEN 'expired' ELSE status END AS status
           FROM rdp_sessions WHERE host_id = $1 AND site_id = ANY($2::uuid[]) ORDER BY created_at DESC LIMIT 5`, [id, siteIds])).rows,
    } : null;

    return { host, monitors, maintenance, patch, tasks, docs, certs, sessions, securityDays: opts.securityDays, staleHours: opts.staleHours };
  });
}
