/** Welche Dienststelle eine Seite zeigt: ohne Auswahl die eigene, bei einem Sprung zu einem bestimmten Eintrag alle. */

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

/** Verweise auf einen Eintrag in der Adresse; die Liste dahinter enthielte ihn sonst nicht, wenn er zu einer anderen Dienststelle gehört. */
const REFS = ['host', 'monitor', 'project', 'q', 'person'];

interface Loc { pathname: string; search: string; state?: unknown }

/** Bereich einer Adresse (Reiter wie /aufgaben und /aufgaben/zeitstrahl gehören zusammen) */
const section = (path: string) => { const [a = '', b = ''] = path.split('/').filter(Boolean); return a === 'werkzeuge' ? `${a}/${b}` : a; };

/**
 * Zeigt die Adresse gerade alle Dienststellen? Gilt ab dem Sprung, bis der Bereich verlassen wird. Verweise, die beim Arbeiten auf
 * der Seite selbst in die Adresse kommen (Filter), ändern nichts.
 */
export function jumpsToEntry(to: Loc, from: Loc | null, before: boolean): boolean {
  if ((to.state as { allSites?: unknown } | null | undefined)?.allSites === true) return true;
  if (from && section(from.pathname) === section(to.pathname)) return before;
  const p = new URLSearchParams(to.search);
  return REFS.some((k) => p.get(k));
}
