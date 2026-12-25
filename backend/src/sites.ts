import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from './audit.js';
import { mustUser, type AuthUser } from './auth.js';
import type { DbClient } from './db.js';
import { SITES_ON } from './sitesSwitch.js';
import { HttpError, notFound, uuid } from './util.js';

/**
 * Dienststellen und Sichtbarkeit im Vault.
 *
 * Jeder Vault-Eintrag gehört zu einer Dienststelle. Sehen, ändern und nutzen dürfen ihn nur deren Admins (site_admins).
 * Persönliche Einträge (SSH-Schlüssel, RDP-Zugänge) sieht die besitzende Person immer; RDP-Zugänge sieht sonst niemand.
 * Lager und Transponder gehören ebenfalls zu einer Dienststelle: Admins sehen die ihrer Dienststellen (site_admins),
 * alle anderen Rollen mit Lager-Freigabe die Dienststellen, denen ein Admin sie zugeordnet hat (site_members).
 * Die Trennung ist eine Zugriffsregel der Anwendung, keine eigene Verschlüsselung je Dienststelle.
 */

/** SQL-Bedingung: Eintrag ist für die Person sichtbar (Alias v, Parameter = eigene sub). Für jede Abfrage auf vault_items verwenden. */
export const vaultVisible = (param: string) => (!SITES_ON
  ? `(v.owner_sub = ${param} OR (NOT (v.rdp_only AND v.owner_sub IS NOT NULL) AND v.site_id IN (${vaultSites(param)})))`
  : `(v.owner_sub = ${param} OR (NOT (v.rdp_only AND v.owner_sub IS NOT NULL)
    AND EXISTS (SELECT 1 FROM site_admins sa WHERE sa.site_id = v.site_id AND sa.sub = ${param})))`);

/**
 * SQL (Dienststellen ausgeschaltet): Der Vault bleibt auch dann getrennt. Eine Person sieht die Einträge der Dienststellen, denen sie
 * zugeordnet ist. Wer keiner zugeordnet ist, zählt zur Haupt-Dienststelle, ebenso jede Person, solange dort niemand eingetragen ist.
 * Einträge einer Dienststelle ohne Admins sieht die Haupt-Dienststelle, sonst käme niemand mehr daran.
 */
export const vaultSites = (param: string, table: 'site_admins' | 'site_members' = 'site_admins') =>
  `SELECT vs.id FROM werkbank.sites vs WHERE EXISTS (SELECT 1 FROM werkbank.${table} o WHERE o.site_id = vs.id AND o.sub = ${param})
     OR ((vs.is_main OR NOT EXISTS (SELECT 1 FROM werkbank.site_admins o WHERE o.site_id = vs.id))
       AND (NOT EXISTS (SELECT 1 FROM werkbank.${table} o WHERE o.sub = ${param})
         OR EXISTS (SELECT 1 FROM werkbank.${table} o WHERE o.sub = ${param} AND o.site_id = werkbank.main_site())
         OR NOT EXISTS (SELECT 1 FROM werkbank.${table} o WHERE o.site_id = werkbank.main_site())))`;

/** Dienststellen ausgeschaltet: Gehört die Person zur Haupt-Dienststelle ohne eingeschränkte Sicht? Dann darf sie Namen fremder Vault-Einträge im Protokoll sehen. */
const seesVaultNames = async (db: DbClient, sub: string): Promise<boolean> =>
  !!(await db.query(`SELECT 1 WHERE werkbank.main_site() IN (${vaultSites('$1')}) AND NOT EXISTS (SELECT 1 FROM site_view_limits WHERE sub = $1)`, [sub])).rowCount;

/** SQL: Hinweise der Glocke zu Vault-Einträgen (Alias n) nur für Personen, die den Eintrag sehen dürfen */
export const vaultNotices = (param: string) => (SITES_ON ? 'TRUE'
  : `(NOT (n.kind = 'cert.rollout' OR coalesce(n.dedupe_key, '') LIKE 'cert:vault:%') OR n.audience NOT LIKE 'site:%'
      OR n.audience IN (SELECT 'site:' || x.id FROM (${vaultSites(param)}) x))`);

/** Darf die Person das ganze Protokoll exportieren? */
export const seesFullAudit = async (db: DbClient, u: Person & { main: boolean }): Promise<boolean> => (SITES_ON ? u.main : seesVaultNames(db, u.sub));

export interface SiteRef { id: string; name: string; active: boolean; main: boolean }

/** Ausgeschaltet gehört jede Person zu allen, die Haupt-Dienststelle zuerst: dorthin kommt, was neu ist (auch wenn sie als inaktiv gespeichert ist). */
const allSites = async (db: DbClient): Promise<SiteRef[]> =>
  (await db.query<SiteRef>('SELECT id, name, is_main OR active AS active, is_main AS main FROM sites ORDER BY is_main DESC, sort_order, lower(name)')).rows;

/** Dienststellen, denen eine Person zugeordnet ist (in Listenreihenfolge). */
export async function mySites(db: DbClient, sub: string, table: 'site_admins' | 'site_members' = 'site_admins'): Promise<SiteRef[]> {
  if (!SITES_ON) return allSites(db);
  return (await db.query<SiteRef>(
    `SELECT s.id, s.name, s.active, s.is_main AS main FROM sites s JOIN ${table} a ON a.site_id = s.id WHERE a.sub = $1 ORDER BY s.sort_order, lower(s.name)`, [sub])).rows;
}

/** Vault-Eintrag für die Person sichtbar? */
export async function canSeeItem(db: DbClient, itemId: string, sub: string): Promise<boolean> {
  return !!(await db.query(`SELECT 1 FROM vault_items v WHERE v.id = $1 AND ${vaultVisible('$2')}`, [itemId, sub])).rowCount;
}

/** Zielgruppen der Glocke für die Dienststellen einer Person (nur Admins). */
export async function siteAudiences(db: DbClient, u: { role: string; sub: string }): Promise<string[]> {
  if (u.role !== 'admin') return [];
  // Jeder Hinweis steht unter site: und main:, gezeigt wird er einmal
  if (!SITES_ON) return (await allSites(db)).map((s) => `site:${s.id}`);
  const own = (await db.query<{ site_id: string }>('SELECT site_id FROM site_admins WHERE sub = $1', [u.sub])).rows.map((r) => r.site_id);
  const others = (await isMainPerson(db, u)) ? (await db.query<{ id: string }>('SELECT id FROM sites WHERE NOT id = ANY($1::uuid[]) AND site_view_ok($2, id)', [own, u.sub])).rows : [];
  return [...own.map((id) => `site:${id}`), ...others.map((s) => `main:${s.id}`)];
}

/** Hinweis an die Admins einer Dienststelle und an die der Haupt-Dienststelle; wer zu beiden gehört, bekommt ihn einmal. */
export const siteAndMain = (id: string) => [`site:${id}`, `main:${id}`] as const;

/**
 * Neuinstallation: solange noch gar niemand zugeordnet ist, übernimmt der erste Admin im Vault alle Dienststellen.
 * Danach ordnen Admins einander zu (Einstellungen → Dienststellen).
 */
export async function claimFirstSites(pool: pg.Pool, req: FastifyRequest, u: AuthUser): Promise<void> {
  if (!SITES_ON) return;
  const { rowCount } = await pool.query(
    `INSERT INTO site_admins (site_id, sub, added_by) SELECT s.id, $1, $2 FROM sites s WHERE NOT EXISTS (SELECT 1 FROM site_admins) ON CONFLICT DO NOTHING`,
    [u.sub, u.username]);
  if (rowCount) await writeAudit(pool, req, { action: 'site.admin.first', entityType: 'site', details: { username: u.username, sites: rowCount } });
}

/** Dienststelle für einen neuen Eintrag: gewünschte oder die erste eigene. Nur aktive Dienststellen, denen die Person zugeordnet ist. */
export async function siteForNewItem(db: DbClient, sub: string, wanted: string | undefined): Promise<string> {
  // Ausgeschaltet: die Haupt-Dienststelle, für Admins einer anderen Dienststelle deren eigene (sonst sähen sie den neuen Eintrag nicht)
  if (!SITES_ON) {
    const own = new Set((await db.query<{ id: string }>(vaultSites('$1'), [sub])).rows.map((r) => r.id));
    return pickSite((await allSites(db)).filter((s) => own.has(s.id)).map((s) => ({ ...s, active: true })), undefined);
  }
  return pickSite(await mySites(db, sub), wanted);
}

function pickSite(sites: SiteRef[], wanted: string | undefined): string {
  const mine = sites.filter((s) => s.active);
  const site = wanted ? mine.find((s) => s.id === wanted) : mine[0];
  if (site) return site.id;
  throw wanted
    ? new HttpError(403, 'Dieser Dienststelle sind Sie nicht zugeordnet, oder sie ist nicht aktiv.', 'site_forbidden')
    : new HttpError(403, 'Sie sind noch keiner Dienststelle zugeordnet. Eine Admin-Person trägt Sie unter Einstellungen → Dienststellen ein.', 'site_none');
}

type Person = { role: string; sub: string };
const siteTable = (u: Person) => (u.role === 'admin' ? 'site_admins' : 'site_members') as 'site_admins' | 'site_members';

/** Dienststellen, für die eine Person etwas ändern darf (Lager, Server, Uptime): Admins über site_admins, alle anderen Rollen über site_members. */
export const assignedSites = (db: DbClient, u: Person): Promise<SiteRef[]> => mySites(db, u.sub, siteTable(u));

/** Gehört die Person zur Haupt-Dienststelle? Welche anderen Dienststellen sie dann ansehen darf, sagt visibleSites. */
export async function isMainPerson(db: DbClient, u: Person): Promise<boolean> {
  if (!SITES_ON) return true;
  return !!(await db.query(`SELECT 1 FROM ${siteTable(u)} m JOIN sites s ON s.id = m.site_id WHERE s.is_main AND m.sub = $1`, [u.sub])).rowCount;
}

/** Ist die Sicht der Person auf andere Dienststellen eingeschränkt (Einstellungen → Dienststellen oder im Portal)? */
export const viewLimited = async (db: DbClient, sub: string): Promise<boolean> =>
  SITES_ON && !!(await db.query('SELECT 1 FROM site_view_limits WHERE sub = $1 LIMIT 1', [sub])).rowCount;

/**
 * Sieht die Person die ganze Werkbank? Haupt-Dienststelle ja, außer ihre Sicht ist eingeschränkt; hat sie (Neuinstallation,
 * letzter Admin gelöscht) noch keine Admins, gilt das für jeden Admin, damit sich niemand aussperrt.
 */
export async function seesAll(db: DbClient, u: Person): Promise<boolean> {
  if (await viewLimited(db, u.sub)) return false;
  return (await isMainPerson(db, u)) || (u.role === 'admin'
    && !(await db.query('SELECT 1 FROM site_admins a JOIN sites s ON s.id = a.site_id WHERE s.is_main LIMIT 1')).rowCount);
}

/** Dienststellen, deren Lager, Server und Uptime eine Person ansehen darf. write = dort auch ändern. */
export async function visibleSites(db: DbClient, u: Person): Promise<(SiteRef & { write: boolean })[]> {
  if (!SITES_ON) return (await allSites(db)).map((s) => ({ ...s, write: true }));
  const own = await assignedSites(db, u);
  const all = await seesAll(db, u);
  if (!all && !own.length) return [];
  if (!all && !(await isMainPerson(db, u))) return own.map((s) => ({ ...s, write: true }));
  return (await db.query<SiteRef>('SELECT id, name, active, is_main AS main FROM sites WHERE $2 OR id = ANY($3::uuid[]) OR site_view_ok($1, id) ORDER BY sort_order, lower(name)',
    [u.sub, all, own.map((s) => s.id)])).rows
    .map((s) => ({ ...s, write: own.some((o) => o.id === s.id) }));
}

/** Dienststellen für eine Anfrage: beim Lesen alle sichtbaren, sonst nur die eigenen; mit ?site=<id> nur dieser. */
export async function siteScope(pool: pg.Pool, req: FastifyRequest): Promise<string[]> {
  const u = mustUser(req);
  const { site } = z.object({ site: uuid.optional() }).parse(req.query ?? {});
  if (u.role === 'admin') await claimFirstSites(pool, req, u);
  const allowed = (await (req.method === 'GET' ? visibleSites(pool, u) : assignedSites(pool, u))).map((s) => s.id);
  if (!site) return allowed;
  if (!allowed.includes(site)) throw new HttpError(403, 'Dieser Dienststelle sind Sie nicht zugeordnet.', 'site_forbidden');
  return [site];
}

/** Für Einstellungen, die es je Dienststelle genau einmal gibt (Vorlagen, CSV-Ersteller): die mit ?site=<id> gewählte, sonst die erste eigene. */
export async function oneSite(pool: pg.Pool, req: FastifyRequest): Promise<string> {
  const { site } = z.object({ site: uuid.optional() }).parse(req.query ?? {});
  const scope = await siteScope(pool, req);
  if (site) return site;
  const u = mustUser(req);
  const own = (await assignedSites(pool, u)).find((s) => s.active && scope.includes(s.id));
  if (req.method === 'GET' && !own && scope[0]) return scope[0];
  return own?.id ?? siteForNew(pool, u, undefined);
}

/** Dienststelle für etwas Neues oder als neues Ziel für Vorhandenes: eigene und aktive Dienststelle. */
export const siteForNew = async (db: DbClient, u: Person, wanted: string | undefined): Promise<string> =>
  pickSite(await assignedSites(db, u), wanted);

/**
 * Dienststelle eines Eintrags, geprüft für die Anfrage: nicht sichtbar → 404 (wie nicht vorhanden),
 * sichtbar, aber bei einer Änderung nicht zugeordnet → 403.
 */
export async function requireSite(pool: pg.Pool, req: FastifyRequest, table: 'hosts' | 'subnets' | 'monitors' | 'maintenance_windows' | 'ssh_sessions' | 'rdp_sessions'
  | 'tasks' | 'task_projects' | 'task_recurrences' | 'docs' | 'doc_folders' | 'team_links' | 'link_categories' | 'meetings' | 'team_calendar' | 'team_calendar_series' | 'onboardings' | 'offboardings' | 'whiteboards', id: string): Promise<string> {
  const site = (await pool.query<{ site_id: string }>(`SELECT site_id FROM ${table} WHERE id = $1`, [id])).rows[0]?.site_id;
  const hit = site ? (await visibleSites(pool, mustUser(req))).find((s) => s.id === site) : undefined;
  if (!site || !hit) throw notFound();
  if (req.method !== 'GET' && !hit.write) throw new HttpError(403, `Ändern können hier nur Personen, die bei ${hit.name} eingetragen sind.`, 'site_forbidden');
  return site;
}

/** SQL-Bedingung: Person (Alias p, werkbank_people) ist der Dienststelle zugeordnet; mit `orMain` auch, wer sie als Person der Haupt-Dienststelle ansehen darf. */
export const personAtSite = (site: string, orMain = false) => (!SITES_ON ? `(${site} IS NOT NULL)` :
  `EXISTS (SELECT 1 FROM (SELECT sub, site_id, TRUE AS admin FROM site_admins UNION ALL SELECT sub, site_id, FALSE FROM site_members) x JOIN sites xs ON xs.id = x.site_id
      WHERE x.sub = p.sub AND x.admin = (p.role = 'admin') AND (x.site_id = ${site}${orMain ? ` OR (xs.is_main AND site_view_ok(p.sub, ${site}))` : ''}))`);

/** Darf die Person Einträge dieser Dienststelle sehen? Für Hinweise an eine einzelne Person, die inzwischen gewechselt haben kann. */
export async function personSees(db: DbClient, sub: string, site: string): Promise<boolean> {
  return !!(await db.query(`SELECT 1 FROM werkbank_people p WHERE p.sub = $1 AND ${personAtSite('$2::uuid', true)}`, [sub, site])).rowCount;
}

/**
 * Darf ein Eintrag der Dienststelle `site` auf diesen Server verweisen? Nur auf eigene Server; die Haupt-Dienststelle auf alle.
 * Sonst stünde der Name eines fremden Servers am Eintrag.
 */
export async function assertHostLink(db: DbClient, host: string | null, site: string, sub: string): Promise<void> {
  if (SITES_ON && host && !(await db.query('SELECT 1 FROM hosts h WHERE h.id = $1 AND (h.site_id = $2 OR EXISTS (SELECT 1 FROM sites s WHERE s.id = $2 AND s.is_main)) AND NOT site_hidden($3, h.site_id)', [host, site, sub])).rowCount) {
    throw new HttpError(400, 'Dieser Server gehört zu einer anderen Dienststelle.', 'host_site');
  }
}

/**
 * SSH/RDP: Die Werkbank erreicht je IP-Adresse nur einen Rechner. Trägt eine andere Dienststelle die Adresse eines Servers der
 * Haupt-Dienststelle bei sich ein, käme sie sonst zu dessen Anmeldung.
 */
export async function assertOwnTarget(db: DbClient, hostId: string): Promise<void> {
  if (!SITES_ON) return;
  if ((await db.query(
    `SELECT 1 FROM hosts h JOIN sites s ON s.id = h.site_id AND NOT s.is_main
       JOIN hosts o ON o.ip = h.ip JOIN sites m ON m.id = o.site_id AND m.is_main WHERE h.id = $1 LIMIT 1`, [hostId])).rowCount) {
    throw new HttpError(403, 'Diese IP-Adresse ist in der Werkbank mehrfach vergeben. Bitte mit der Haupt-Dienststelle klären, wem sie gehört.', 'host_ip_shared');
  }
}

/** Zielgruppen der Glocke für Lager-Hinweise. Nur aufrufen, wenn die Rolle das Lager sehen darf. */
export const stockAudiences = async (db: DbClient, u: Person): Promise<string[]> =>
  (await assignedSites(db, u)).map((s) => `stock:${s.id}`);

/** Anzeige statt des Namens, wenn etwas zu einer Dienststelle gehört, die die Person nicht sehen darf. */
export const HIDDEN = SITES_ON ? 'Eintrag einer anderen Dienststelle' : 'Eintrag ohne Zugriff für Sie';

/** Prüft für Admins, ob der Name eines Vault-Eintrags gezeigt werden darf (gelöschte Einträge: nur Haupt-Dienststelle). */
export async function vaultNameCheck(db: DbClient, u: Person): Promise<(itemId: string | null) => boolean> {
  if (!SITES_ON) {
    const [names, hidden] = await Promise.all([seesVaultNames(db, u.sub),
      db.query<{ id: string }>(`SELECT x.id FROM vault_items x WHERE NOT EXISTS (SELECT 1 FROM vault_items v WHERE v.id = x.id AND ${vaultVisible('$1')})`, [u.sub])]);
    const no = new Set(hidden.rows.map((r) => r.id));
    return (id) => (id === null ? names : !no.has(id));
  }
  if (await seesAll(db, u)) return () => true;
  const own = new Set((await db.query<{ id: string }>(`SELECT v.id FROM vault_items v WHERE ${vaultVisible('$1')}`, [u.sub])).rows.map((r) => r.id));
  return (id) => id !== null && own.has(id);
}

/** Zielgruppe der Glocke für einen Hinweis, der einen Vault-Eintrag nennt: Admins seiner Dienststelle, sonst die der Haupt-Dienststelle. */
export async function vaultAudience(db: DbClient, itemId: string): Promise<`site:${string}` | 'admin'> {
  const r = await db.query<{ id: string }>(
    `SELECT s.id FROM sites s WHERE (s.is_main OR s.id = (SELECT site_id FROM vault_items WHERE id = $1))
        AND EXISTS (SELECT 1 FROM site_admins a WHERE a.site_id = s.id)
      ORDER BY (s.id = (SELECT site_id FROM vault_items WHERE id = $1)) DESC NULLS LAST LIMIT 1`, [itemId]);
  return r.rows[0] ? `site:${r.rows[0].id}` : 'admin';
}

/**
 * Protokoll: wer die ganze Werkbank sieht, sieht alles. Andere sehen eigene Aktionen und Einträge, die zu ihren sichtbaren
 * Dienststellen gehören (details.site_id, setzt writeAudit). Alles ohne Zuordnung bleibt ihnen verborgen.
 */
export async function auditFilter(db: DbClient, u: Person, first: number): Promise<{ sql: string; params: unknown[] }> {
  if (!SITES_ON) {
    if (u.role !== 'admin' || await seesVaultNames(db, u.sub)) return { sql: 'TRUE', params: [] };
    // Vorgänge zu Vault-Einträgen anderer Dienststellen nennen deren Namen; ältere ohne Dienststelle bleiben ebenfalls verborgen
    return { sql: `(actor_sub = $${first} OR entity_type NOT IN ('vault', 'honeytoken', 'tls') OR NOT (details ? 'name' OR details ? 'vaultItem' OR details ? 'site_id')
      OR details->>'site_id' IN (SELECT x.id::text FROM (${vaultSites(`$${first}`)}) x))`, params: [u.sub] };
  }
  if (await seesAll(db, u)) return { sql: 'TRUE', params: [] };
  const own = (await visibleSites(db, u)).map((s) => s.id);
  return { sql: `(actor_sub = $${first} OR details->>'site_id' = ANY($${first + 1}::text[]))`, params: [u.sub, own] };
}
