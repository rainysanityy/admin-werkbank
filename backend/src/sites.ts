import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import { writeAudit } from './audit.js';
import type { AuthUser } from './auth.js';
import type { DbClient } from './db.js';
import { HttpError } from './util.js';

/**
 * Standorte und Sichtbarkeit im Vault.
 *
 * Jeder Vault-Eintrag gehört zu einem Standort. Sehen, ändern und nutzen dürfen ihn nur dessen Admins (site_admins).
 * Persönliche Einträge (SSH-Schlüssel, RDP-Zugänge) sieht die besitzende Person immer; RDP-Zugänge sieht sonst niemand.
 * Die Trennung ist eine Zugriffsregel der Anwendung, keine eigene Verschlüsselung je Standort.
 */

/** SQL-Bedingung: Eintrag ist für die Person sichtbar (Alias v, Parameter = eigene sub). Für jede Abfrage auf vault_items verwenden. */
export const vaultVisible = (param: string) =>
  `(v.owner_sub = ${param} OR (NOT (v.rdp_only AND v.owner_sub IS NOT NULL)
    AND EXISTS (SELECT 1 FROM site_admins sa WHERE sa.site_id = v.site_id AND sa.sub = ${param})))`;

/** Standorte, denen eine Person zugeordnet ist (in Listenreihenfolge). */
export async function mySites(db: DbClient, sub: string): Promise<{ id: string; name: string; active: boolean }[]> {
  return (await db.query<{ id: string; name: string; active: boolean }>(
    `SELECT s.id, s.name, s.active FROM sites s JOIN site_admins a ON a.site_id = s.id WHERE a.sub = $1 ORDER BY s.sort_order, lower(s.name)`, [sub])).rows;
}

/** Vault-Eintrag für die Person sichtbar? */
export async function canSeeItem(db: DbClient, itemId: string, sub: string): Promise<boolean> {
  return !!(await db.query(`SELECT 1 FROM vault_items v WHERE v.id = $1 AND ${vaultVisible('$2')}`, [itemId, sub])).rowCount;
}

/** Zielgruppen der Glocke für die Standorte einer Person (nur Admins). */
export async function siteAudiences(db: DbClient, u: { role: string; sub: string }): Promise<string[]> {
  if (u.role !== 'admin') return [];
  return (await db.query<{ site_id: string }>('SELECT site_id FROM site_admins WHERE sub = $1', [u.sub])).rows.map((r) => `site:${r.site_id}`);
}

/**
 * Neuinstallation: solange noch gar niemand zugeordnet ist, übernimmt der erste Admin im Vault alle Standorte.
 * Danach ordnen Admins einander zu (Einstellungen → Standorte).
 */
export async function claimFirstSites(pool: pg.Pool, req: FastifyRequest, u: AuthUser): Promise<void> {
  const { rowCount } = await pool.query(
    `INSERT INTO site_admins (site_id, sub, added_by) SELECT s.id, $1, $2 FROM sites s WHERE NOT EXISTS (SELECT 1 FROM site_admins) ON CONFLICT DO NOTHING`,
    [u.sub, u.username]);
  if (rowCount) await writeAudit(pool, req, { action: 'site.admin.first', entityType: 'site', details: { username: u.username, sites: rowCount } });
}

/** Standort für einen neuen Eintrag: gewünschter oder der erste eigene. Nur aktive Standorte, denen die Person zugeordnet ist. */
export async function siteForNewItem(db: DbClient, sub: string, wanted: string | undefined): Promise<string> {
  const mine = (await mySites(db, sub)).filter((s) => s.active);
  const site = wanted ? mine.find((s) => s.id === wanted) : mine[0];
  if (site) return site.id;
  throw wanted
    ? new HttpError(403, 'Für diesen Standort sind Sie nicht als Admin eingetragen, oder er ist nicht aktiv.', 'site_forbidden')
    : new HttpError(403, 'Sie sind noch keinem Standort zugeordnet. Eine Admin-Person trägt Sie unter Einstellungen → Standorte ein.', 'site_none');
}
