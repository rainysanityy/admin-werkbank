/**
 * Tür für alle, die nicht zur Haupt-Dienststelle gehören.
 *
 * Nur die Bereiche dieser Liste sind je Dienststelle getrennt. Alles andere (On- und Offboarding,
 * Benutzerverwaltung …) kennt noch keine Dienststelle und ist deshalb für sie gesperrt, auch neue Routen (Default-Deny).
 * Wird ein Bereich getrennt, kommt er hier dazu. Die Haupt-Dienststelle ist davon nicht betroffen.
 */
import type { PageId, PageMap } from './pageAccess.js';
import type { ToolId } from './toolAccess.js';

/** Freigegebene Seiten der Rollenverwaltung, die je Dienststelle getrennt sind */
export const SITE_PAGES: PageId[] = ['lager', 'server', 'uptime', 'zertifikate', 'aufgaben', 'doku', 'besprechungen', 'anwesenheit'];
/** Werkzeuge ohne gemeinsame Daten */
export const SITE_TOOLS: ToolId[] = ['zertifikat', 'firewall-antrag'];

const OPEN = [
  '/api/me', '/api/home', '/api/search', '/api/links', '/api/links/', '/api/notifications', '/api/notifications/',
  '/api/stock/', '/api/vault', '/api/vault/', '/api/sites', '/api/sites/', '/api/audit', '/api/audit/',
  '/api/hosts', '/api/hosts/', '/api/subnets', '/api/subnets/', '/api/monitors', '/api/monitors/', '/api/dashboard', '/api/maintenance', '/api/maintenance/', '/api/certs',
  '/api/patches', '/api/patches/', '/api/ssh/', '/api/rdp/', '/api/security/hosts', '/api/security/hosts/', '/api/security/logins', '/api/security/decoys', '/api/security/decoys/',
  '/api/tasks', '/api/tasks/', '/api/docs', '/api/docs/', '/api/team-links', '/api/team-links/',
  '/api/meetings', '/api/meetings/', '/api/team-calendar', '/api/team-calendar/',
  '/api/tools/access', '/api/tools/x509', '/api/onboarding/mine', '/api/onboarding/mine/',
];
/** Ausnahmen: betreffen die ganze Werkbank (Zertifikat der Werkbank und des Portals, Versiegeln und Entsperren von OpenBao, Startseiten je Rolle) */
const CLOSED = ['/api/vault/deploy', '/api/vault/seal', '/api/vault/openbao', '/api/home/'];

const under = (path: string, p: string) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`);

export function siteOpen(method: string, url: string): boolean {
  let path: string;
  try { path = decodeURIComponent(url.split('?')[0]!); } catch { return false; }
  if (path.includes('/../') || path.includes('//') || path.includes('/./')) return false;
  if (CLOSED.some((p) => under(path, p) || (method !== 'GET' && path.startsWith(`${p}-`)))) return false;
  if (method !== 'GET' && /^\/api\/vault\/[^/]+\/deploy$/.test(path)) return false;
  return OPEN.some((p) => path === p || (p.endsWith('/') && path.startsWith(p)));
}

/** Seiten einer Person, die nicht zur Haupt-Dienststelle gehört */
export const sitePages = (pages: PageMap): PageMap =>
  Object.fromEntries(Object.entries(pages).filter(([p]) => (SITE_PAGES as string[]).includes(p))) as PageMap;
