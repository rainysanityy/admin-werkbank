/**
 * Zertifikats-Ablauf: eine Liste aller bekannten Zertifikate, sortiert nach Ablaufdatum (Admins und Rollen mit Freigabe „Zertifikats-Ablauf“, nur Lesen).
 * Quellen: Zertifikate im Vault (nur öffentliche Daten), TLS-Prüfungen der Uptime-Monitore, gepinnte RDP-Zertifikate.
 * Keine Geheimnisse – deshalb ohne Vault-Entsperrung. Die Glocke warnt 30, 14 und 7 Tage vorher (notify.ts).
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { mustUser } from '../auth.js';
import { siteScope, vaultSites } from '../sites.js';
import { SITES_ON, siteHidden } from '../sitesSwitch.js';

/** Alle Zertifikate mit Ablaufdatum (auch für die Glocke und den Server-Steckbrief) */
export const CERT_SQL = `
  SELECT * FROM (
    SELECT 'vault' AS source, v.id::text AS id, v.name, coalesce(v.cert_subject, '') AS subject, coalesce(v.cert_issuer, '') AS issuer,
           v.kind AS detail, v.host_id, h.hostname AS host_name, v.cert_not_after AS not_after, v.site_id, h.site_id AS host_site
      FROM vault_items v LEFT JOIN hosts h ON h.id = v.host_id
     WHERE v.cert_not_after IS NOT NULL
    UNION ALL
    SELECT 'monitor', m.id::text, m.name, '', '', m.target, m.host_id, h.hostname, m.cert_expires_at, m.site_id, h.site_id
      FROM monitors m LEFT JOIN hosts h ON h.id = m.host_id
     WHERE m.cert_expires_at IS NOT NULL AND m.enabled
    UNION ALL
    SELECT 'rdp', c.host_id::text, 'RDP ' || h.hostname, c.subject, c.issuer, c.mode, c.host_id, h.hostname, c.valid_to, h.site_id, h.site_id
      FROM rdp_certs c JOIN hosts h ON h.id = c.host_id
     WHERE c.valid_to IS NOT NULL
  ) x`;

export interface CertRow { source: 'vault' | 'monitor' | 'rdp'; id: string; name: string; subject: string; issuer: string; detail: string;
  host_id: string | null; host_name: string | null; host_hidden?: boolean; not_after: Date; days: number }

/** Warnstufe für die Glocke: 30, 14, 7 Tage, abgelaufen */
export const certStep = (days: number): '30' | '14' | '7' | 'abgelaufen' | null =>
  days < 0 ? 'abgelaufen' : days <= 7 ? '7' : days <= 14 ? '14' : days <= 30 ? '30' : null;

export const certLink = (c: Pick<CertRow, 'source' | 'id'>): string =>
  c.source === 'vault' ? `/vault?id=${c.id}` : c.source === 'monitor' ? `/monitore/${c.id}` : `/inventar/server/${c.id}`;

/** Sichtbare Zertifikate ($sites = visibleSites): Vault-Zertifikate sehen Admins nur von den Dienststellen, denen sie zugeordnet sind. */
export const certVisible = (role: string, sub: string, sites: string) => (!SITES_ON
  ? `(x.site_id = ANY(${sites}::uuid[]) AND (x.source <> 'vault' OR x.site_id IN (${vaultSites(sub, role === 'admin' ? 'site_admins' : 'site_members')})))`
  : `(x.site_id = ANY(${sites}::uuid[])${role === 'admin'
  ? ` AND (x.source <> 'vault' OR EXISTS (SELECT 1 FROM site_admins sa WHERE sa.site_id = x.site_id AND sa.sub = ${sub}))` : ` AND ${sub}::text IS NOT NULL`})`);

export async function certRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  app.get('/api/certs', async (req) => {
    const u = mustUser(req);
    const { rows } = await opts.pool.query<CertRow>(
      `SELECT x.source, x.id, x.name, x.subject, x.issuer, x.detail, x.not_after, x.site_id, ${siteHidden('$1', 'x.host_site')} AS host_hidden, x.host_id, x.host_name, floor(extract(epoch FROM x.not_after - now()) / 86400)::int AS days FROM (${CERT_SQL}) x
        WHERE ${certVisible(u.role, '$1', '$2')} ORDER BY x.not_after, lower(x.name)`, [u.sub, await siteScope(opts.pool, req)]);
    return { items: rows.map(({ host_hidden, ...r }) => ({ ...r, ...(host_hidden ? { host_id: null, host_name: null } : {}), link: certLink(r) })), steps: [30, 14, 7] };
  });
}
