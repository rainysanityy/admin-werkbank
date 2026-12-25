import type { FastifyRequest } from 'fastify';
import { isIP } from 'node:net';
import type { DbClient } from './db.js';
import { sanitizeForLog } from './util.js';

export interface AuditEntry {
  action: string; // z. B. monitor.create, tool.csv.export
  entityType: string;
  entityId?: string | null;
  outcome?: 'success' | 'denied' | 'failure';
  details?: Record<string, unknown>;
  /** Dienststelle, zu der der Vorgang gehört. Nur nötig, wenn der Eintrag schon gelöscht ist, sonst ermittelt writeAudit sie selbst. */
  siteId?: string;
}

/** Dienststelle eines Eintrags (Vault, Lager, Server, Netz, Monitor, Wartung, SSH-/RDP-Sitzung, Aufgabe, Dokument, Abteilungs-Link, Besprechung, Anwesenheit, On-/Offboarding, Whiteboard) bzw. die Dienststelle selbst ($10 = Kennung, $5 = Art) */
const SITE_SQL = `SELECT x.site_id FROM (
    SELECT id, site_id, 'vault' AS t FROM vault_items UNION ALL SELECT id, site_id, 'stock' FROM stock_articles
    UNION ALL SELECT d.id, a.site_id, 'stock' FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id
    UNION ALL SELECT id, site_id, 'stock' FROM transponders UNION ALL SELECT id, id, 'site' FROM sites
    UNION ALL SELECT id, site_id, 'host' FROM hosts UNION ALL SELECT id, site_id, 'subnet' FROM subnets
    UNION ALL SELECT id, site_id, 'monitor' FROM monitors UNION ALL SELECT id, site_id, 'maintenance' FROM maintenance_windows
    UNION ALL SELECT id, site_id, 'ssh' FROM ssh_sessions UNION ALL SELECT id, site_id, 'rdp' FROM rdp_sessions
    UNION ALL SELECT id, site_id, 'task' FROM tasks UNION ALL SELECT id, site_id, 'task_project' FROM task_projects
    UNION ALL SELECT id, site_id, 'task_recurrence' FROM task_recurrences
    UNION ALL SELECT id, site_id, 'doc' FROM docs UNION ALL SELECT id, site_id, 'doc' FROM doc_folders
    UNION ALL SELECT id, site_id, 'link' FROM team_links UNION ALL SELECT id, site_id, 'link_category' FROM link_categories WHERE site_id IS NOT NULL
    UNION ALL SELECT id, site_id, 'meeting' FROM meetings UNION ALL SELECT id, site_id, 'team_calendar' FROM team_calendar
    UNION ALL SELECT id, site_id, 'team_calendar' FROM team_calendar_series
    UNION ALL SELECT id, site_id, 'onboarding' FROM onboardings UNION ALL SELECT id, site_id, 'offboarding' FROM offboardings
    UNION ALL SELECT id, site_id, 'tool' FROM whiteboards) x
  WHERE x.id = $10::uuid AND x.t = $5 LIMIT 1`;
const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Schreibt einen Audit-Eintrag (append-only: die App-Rolle darf nur INSERT/SELECT).
 * Enthält: wer (sub, Name), wann (DB-Zeit), was (action/entity), Ergebnis, Request-ID und Quell-IP.
 */
export async function writeAudit(db: DbClient, req: FastifyRequest | null, entry: AuditEntry): Promise<void> {
  const user = req?.user ?? null;
  const ip = req?.ip && isIP(req.ip) ? req.ip : null;
  await db.query(
    `INSERT INTO audit_log (request_id, actor_sub, actor_name, action, entity_type, entity_id, outcome, client_ip, details)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb || coalesce((SELECT jsonb_build_object('site_id', s.site_id) FROM (${SITE_SQL}) s), '{}'))`,
    [
      req ? String(req.id).slice(0, 64) : null,
      user?.sub ?? null,
      user?.name ?? null,
      entry.action,
      entry.entityType,
      entry.entityId ?? null,
      entry.outcome ?? 'success',
      ip,
      JSON.stringify(sanitizeForLog({ ...entry.details, ...(entry.siteId ? { site_id: entry.siteId } : {}) })),
      entry.entityId && UUID_RE.test(entry.entityId) ? entry.entityId : null,
    ],
  );
  req?.log.info(
    { audit: { action: entry.action, entity: entry.entityType, id: entry.entityId, outcome: entry.outcome ?? 'success', actor: user?.sub } },
    'audit',
  );
}
