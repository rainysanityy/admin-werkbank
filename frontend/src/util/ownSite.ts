/** Welche Dienststelle die Werkbank zeigt: die gewählte, sonst die eigene; bei einem Sprung zu einem bestimmten Eintrag alle. */

interface SiteLike { id: string; active: boolean; write: boolean; main?: boolean }

/**
 * Die eigene Dienststelle: dort eingetragen und aktiv. Wer an mehreren eingetragen ist, bekommt die Haupt-Dienststelle,
 * sonst die erste der Liste. Ohne eigene (nur Leserecht) ebenso.
 */
export function ownSite<T extends SiteLike>(sites: T[]): T | undefined {
  const mine = sites.filter((s) => s.write && s.active);
  const from = mine.length ? mine : sites;
  return from.find((s) => s.main) ?? from[0];
}

/** Als `state` an einen Link: Das Ziel zeigt alle Dienststellen, weil der Hinweis oder Treffer aus jeder stammen kann. */
export const ALL_SITES = { allSites: true };

const KEY = 'wb-dienststelle';

/** Zuletzt gewählte Dienststelle dieses Browser-Tabs. Ohne Speicher (z. B. Datei-Vorschau) gilt die Wahl bis zum Neuladen. */
export function storedSite(person: string): string | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { person?: string; site?: string } | null;
    return v?.person === person && typeof v.site === 'string' ? v.site : null;
  } catch { return null; }
}
export function storeSite(person: string, site: string): void {
  try { sessionStorage.setItem(KEY, JSON.stringify({ person, site })); } catch { /* kein Speicher */ }
}
/** Beim Abmelden: die nächste Anmeldung beginnt wieder mit der eigenen Dienststelle */
export function forgetSite(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* kein Speicher */ }
}

/** Verweise auf einen Eintrag in der Adresse; die Liste dahinter enthielte ihn sonst nicht, wenn er zu einer anderen Dienststelle gehört. */
const REFS = ['host', 'monitor', 'project', 'q', 'person'];

interface Loc { pathname: string; search: string; state?: unknown }

/** Bereich einer Adresse (Reiter wie /aufgaben und /aufgaben/zeitstrahl gehören zusammen) */
const section = (path: string) => { const [a = '', b = ''] = path.split('/').filter(Boolean); return a === 'werkzeuge' ? `${a}/${b}` : a; };

/**
 * Zeigt die Adresse gerade alle Dienststellen? Nur nach einem Klick auf einen Hinweis (ALL_SITES) oder wenn die Werkbank mit einem
 * Direktlink geöffnet wurde, und bis der Bereich verlassen wird.
 */
export function jumpsToEntry(to: Loc, from: Loc | null, before: boolean): boolean {
  if ((to.state as { allSites?: unknown } | null | undefined)?.allSites === true) return true;
  if (from) return before && section(from.pathname) === section(to.pathname);
  const p = new URLSearchParams(to.search);
  return REFS.some((k) => p.get(k));
}
