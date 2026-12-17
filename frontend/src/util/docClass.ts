/** Einstufung von Dokumenten: Freitext. Bekannte Stufen bekommen Farbe und Schreibweise, alles andere wird so angezeigt wie eingegeben. */
export const DEFAULT_CLASSES = ['offen', 'intern', 'vertraulich'];

const KNOWN: Record<string, { label: string; tone: string }> = {
  offen: { label: 'Offen', tone: 'tone-neutral' },
  'öffentlich': { label: 'Öffentlich', tone: 'tone-neutral' },
  intern: { label: 'Intern', tone: 'tone-secondary' },
  vertraulich: { label: 'Vertraulich', tone: 'tone-error' },
};
const SENSITIVE = /vertraulich|geheim|vs-?nfd|nur für den dienstgebrauch|confidential|secret|restricted/i;

export function docClass(c: string): { label: string; tone: string } {
  const k = KNOWN[c.trim().toLowerCase()];
  if (k) return k;
  return { label: c.trim() || '–', tone: SENSITIVE.test(c) ? 'tone-error' : 'tone-warning' };
}

/** Vorschläge für das Freitextfeld: Standardstufen plus alle schon verwendeten Einstufungen. */
export function classSuggestions(used: Iterable<string>): string[] {
  const seen = new Map<string, string>();
  for (const c of [...DEFAULT_CLASSES, ...used]) { const t = c.trim(); if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t); }
  return [...seen.values()];
}
