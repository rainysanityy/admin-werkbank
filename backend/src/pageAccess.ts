/**
 * Rollenverwaltung: welche Rolle darf welche Seite (Bereich) lesen oder bearbeiten?
 * Admins: alles. UHD, Abteilungsleiter und Externe: nur, was ein Admin unter Einstellungen → Rollen freigibt
 * (Tabelle page_grants, Default-Deny). Die Prüfung geschieht im Auth-Hook für jede Anfrage:
 * „Lesen“ erlaubt nur GET/HEAD, „Bearbeiten“ zusätzlich schreibende Methoden.
 * Tresor, Protokoll und Einstellungen sind bewusst nicht freigebbar.
 */
import type pg from 'pg';
/** Rollen mit Seiten-Freigaben (Default-Deny). Externe: Tresor, Protokoll, Einstellungen und Abteilungs-Links nie. */
export const PAGE_ROLES = ['uhd', 'lead', 'extern'] as const;
export type PageRole = (typeof PAGE_ROLES)[number];
const GRANTABLE_ROLES = PAGE_ROLES;
type GrantRole = PageRole;

export const PAGE_CATALOG = [
  { id: 'aufgaben', name: 'Aufgaben', prefixes: ['/api/tasks'] },
  { id: 'uptime', name: 'Uptime', prefixes: ['/api/monitors', '/api/dashboard', '/api/maintenance'] },
  { id: 'server', name: 'Server & IPs', prefixes: ['/api/hosts', '/api/subnets', '/api/patches'] },
  { id: 'lager', name: 'Lager', prefixes: ['/api/stock'] },
  { id: 'doku', name: 'Dokumentation', prefixes: ['/api/docs'] },
] as const;
export type PageId = (typeof PAGE_CATALOG)[number]['id'];
export const PAGE_IDS = PAGE_CATALOG.map((p) => p.id) as PageId[];
export type PageLevel = 'read' | 'write';
export type PageMap = Partial<Record<PageId, PageLevel>>;

/** Fest nur für Admins – mit Begründung (wird in der Oberfläche angezeigt). */
export const LOCKED_PAGES = [
  { id: 'tresor', name: 'Tresor', reason: 'Geheimnisse; Entsperrung mit persönlichem TOTP und OpenBao nur für Admins vorgesehen.' },
  { id: 'protokoll', name: 'Protokoll', reason: 'Enthält alle Aktionen aller Personen (personenbezogen, Revision).' },
  { id: 'einstellungen', name: 'Einstellungen', reason: 'Nutzer, Rollen, Zertifikat: wer hier ändern darf, kann sich selbst mehr Rechte geben.' },
] as const;

const READ_METHODS = new Set(['GET', 'HEAD']);

export function pageOf(url: string): PageId | null {
  const path = url.split('?')[0]!;
  for (const p of PAGE_CATALOG) {
    if (p.prefixes.some((x) => path === x || path.startsWith(`${x}/`))) return p.id;
  }
  return null;
}

export class PageAccess {
  private cache: { at: number; grants: Map<GrantRole, PageMap> } | null = null;
  constructor(private readonly pool: pg.Pool) {}

  invalidate(): void { this.cache = null; }

  async grants(): Promise<Map<GrantRole, PageMap>> {
    if (this.cache && Date.now() - this.cache.at < 15_000) return this.cache.grants;
    const { rows } = await this.pool.query<{ page: PageId; role: GrantRole; level: PageLevel }>('SELECT page, role, level FROM page_grants');
    const grants = new Map<GrantRole, PageMap>(GRANTABLE_ROLES.map((r) => [r, {}]));
    for (const r of rows) { const m = grants.get(r.role); if (m && PAGE_IDS.includes(r.page)) m[r.page] = r.level; }
    this.cache = { at: Date.now(), grants };
    return grants;
  }

  /** Seiten der Rolle mit Stufe. Admin: alles bearbeiten. */
  async pagesFor(role: string): Promise<PageMap> {
    if (role === 'admin') return Object.fromEntries(PAGE_IDS.map((p) => [p, 'write'])) as PageMap;
    if (!(PAGE_ROLES as readonly string[]).includes(role)) return {};
    return { ...(await this.grants()).get(role as PageRole) };
  }

  /** Rollen, die eine Seite mindestens auf Stufe `level` haben (ohne Admin). */
  async rolesWith(page: PageId, level: PageLevel): Promise<GrantRole[]> {
    const g = await this.grants();
    return GRANTABLE_ROLES.filter((r) => { const l = g.get(r)?.[page]; return l === 'write' || (l === 'read' && level === 'read'); });
  }

  /** null = keine Seite dieser Freigabe; sonst erlaubt ja/nein mit Grund. */
  async check(role: string, method: string, url: string): Promise<{ page: PageId; ok: boolean; reason: 'page_not_granted' | 'read_only' } | null> {
    const page = pageOf(url);
    if (!page) return null;
    const level = (await this.grants()).get(role as PageRole)?.[page];
    if (!level) return { page, ok: false, reason: 'page_not_granted' };
    if (level === 'read' && !READ_METHODS.has(method.toUpperCase())) return { page, ok: false, reason: 'read_only' };
    return { page, ok: true, reason: 'page_not_granted' };
  }
}
