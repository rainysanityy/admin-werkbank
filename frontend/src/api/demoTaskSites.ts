/** Demo-Modus: Dienststellen von Aufgaben, Doku und Abteilungs-Links. Eigenes Modul, weil mehrere Demo-Bereiche es schon beim Laden brauchen. */
const SITE_NAMES: Record<string, string> = { st1: 'Hauptstandort', st2: 'Nebenstandort', st3: 'Außenstelle Nord' };
/** Sichtbare Dienststellen (erste = Vorgabe beim Anlegen) und angemeldete Person der Demo */
export const ctx = { sites: ['st1', 'st2', 'st3'], sub: 'demo', name: 'Max Beispiel' };
export const demoTaskCtx = (c: typeof ctx) => { Object.assign(ctx, c); };
export const demoAtSite = <T extends { site_id: string }>(l: T[], site?: string | null) => l.filter((x) => (site ? x.site_id === site : ctx.sites.includes(x.site_id)));
export const demoNewSite = (wanted: unknown) => { const id = typeof wanted === 'string' && wanted ? wanted : ctx.sites[0]!; return { site_id: id, site_name: SITE_NAMES[id] ?? '' }; };
