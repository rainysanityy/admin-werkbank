/**
 * Rollenverwaltung: welche Rolle darf welche Seite (Bereich) lesen oder bearbeiten?
 * Admins: alles. UHD, Abteilungsleiter und Externe: nur, was ein Admin unter Einstellungen → Rollen freigibt
 * (Tabelle page_grants, Default-Deny). Die Prüfung geschieht im Auth-Hook für jede Anfrage:
 * „Lesen“ erlaubt nur GET/HEAD, „Bearbeiten“ zusätzlich schreibende Methoden.
 * Vault, Protokoll, Einstellungen, Sicherheit, SSH und Remote Desktop sind bewusst nicht freigebbar (LOCKED_PAGES).
 */
import type pg from 'pg';
/** Rollen mit Seiten-Freigaben (Default-Deny). Externe: Vault, Protokoll, Einstellungen und Abteilungs-Links nie. */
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
  // Seit Migration 035 freigebbar (vorher fest nur Admins, Standard bleibt Aus). „Sicherheit“ ist seit 037 wieder fest Admin.
  { id: 'zertifikate', name: 'Zertifikats-Ablauf', prefixes: ['/api/certs'], readOnly: true },
  { id: 'onboarding', name: 'Onboarding intern', prefixes: ['/api/onboarding', '/api/onboarding-templates'] },
  // Seit Migration 049: Werkzeuge für die Leitungsebene (Standard Aus)
  { id: 'besprechungen', name: 'Besprechungen', prefixes: ['/api/meetings'] },
  { id: 'anwesenheit', name: 'Anwesenheit & Vertretung', prefixes: ['/api/team-calendar'] },
  // Seit Migration 055: Offboarding (Standard Aus)
  { id: 'offboarding', name: 'Offboarding', prefixes: ['/api/offboarding', '/api/offboarding-template'] },
] as const satisfies readonly { id: string; name: string; prefixes: readonly string[]; readOnly?: boolean }[];
export type PageId = (typeof PAGE_CATALOG)[number]['id'];
export const PAGE_IDS = PAGE_CATALOG.map((p) => p.id) as PageId[];
export type PageLevel = 'read' | 'write';
export type PageMap = Partial<Record<PageId, PageLevel>>;
/** Seiten ohne schreibende Funktionen: nur „Aus“ oder „Lesen“ */
export const READ_ONLY_PAGES: PageId[] = PAGE_CATALOG.filter((p) => 'readOnly' in p && p.readOnly).map((p) => p.id);

/** Fest nur für Admins – mit Begründung (wird in der Oberfläche angezeigt). */
export const LOCKED_PAGES = [
  { id: 'tresor', name: 'Vault', reason: 'Geheimnisse; Entsperrung mit persönlichem TOTP und OpenBao nur für Admins vorgesehen.' },
  { id: 'protokoll', name: 'Protokoll', reason: 'Enthält alle Aktionen aller Personen (personenbezogen, Revision).' },
  { id: 'einstellungen', name: 'Einstellungen', reason: 'Nutzer, Rollen, Zertifikat: wer hier ändern darf, kann sich selbst mehr Rechte geben.' },
  { id: 'sicherheit', name: 'Sicherheit', reason: 'Härtung, Patch-Stand, Anmeldungen mit Quell-IP, Zugriffsprüfung (alle Keycloak-Rollen), Honeypot und Sitzungsaufzeichnungen: nur Admins (Entscheidung Dezember 2026).' },
  { id: 'ssh', name: 'SSH (auch Mehrere Server)', reason: 'Anmeldung auf Servern mit eigenem Schlüssel aus dem Vault; der Vault ist nur für Admins vorgesehen.' },
  { id: 'rdp', name: 'Remote Desktop', reason: 'Anmeldung auf Servern mit eigenen Zugangsdaten aus dem Vault; der Vault ist nur für Admins vorgesehen.' },
] as const;

const READ_METHODS = new Set(['GET', 'HEAD']);

/** Alle Seiten, zu denen der Pfad gehört (ein Bereich kann zu mehreren Seiten gehören, z. B. Patch-Stand). */
export function pagesOf(url: string): PageId[] {
  const path = url.split('?')[0]!;
  return PAGE_CATALOG.filter((p) => (p.prefixes as readonly string[]).some((x) => path === x || path.startsWith(`${x}/`))).map((p) => p.id);
}
export function pageOf(url: string): PageId | null {
  return pagesOf(url)[0] ?? null;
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
    const candidates = pagesOf(url);
    if (!candidates.length) return null;
    const map = (await this.grants()).get(role as PageRole) ?? {};
    const write = !READ_METHODS.has(method.toUpperCase());
    // Höchste Stufe über alle passenden Seiten
    const hit = candidates.find((p) => map[p] === 'write') ?? candidates.find((p) => map[p] === 'read');
    if (!hit) return { page: candidates[0]!, ok: false, reason: 'page_not_granted' };
    if (write && map[hit] !== 'write') return { page: hit, ok: false, reason: 'read_only' };
    return { page: hit, ok: true, reason: 'page_not_granted' };
  }
}
