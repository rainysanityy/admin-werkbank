/**
 * „Heute anwesend“ (Anwesenheit & Vertretung): anwesend ist, wer für den Tag keine Abwesenheit eingetragen hat.
 * Mobil Arbeitende zählen mit, stehen aber getrennt; Rufbereitschaft sagt nichts über die Anwesenheit aus.
 */
import type { CalEntry, CalPerson } from '../api/types';

/** Eine Zeile je Person: Konto und frei eingetragener Name mit gleichem Namen sind dieselbe Person */
export const rowKey = (name: string) => name.trim().toLowerCase();

export interface Presence { onsite: CalPerson[]; mobile: CalEntry[]; away: CalEntry[] }

export function presenceOn(day: string, people: CalPerson[], entries: CalEntry[]): Presence {
  const now = entries.filter((e) => e.start_date <= day && e.end_date >= day && e.kind !== 'rufbereitschaft');
  const away = now.filter((e) => e.kind !== 'mobil');
  const isAway = new Set(away.map((e) => rowKey(e.person_name)));
  const mobile = now.filter((e) => e.kind === 'mobil' && !isAway.has(rowKey(e.person_name)));
  const listed = new Set([...isAway, ...mobile.map((e) => rowKey(e.person_name))]);
  // Konten können umbenannt sein: zusätzlich über die Konto-Kennung vergleichen
  const subs = new Set([...away, ...mobile].flatMap((e) => (e.person_sub ? [e.person_sub] : [])));
  const onsite = new Map<string, CalPerson>();
  for (const p of people) {
    const k = rowKey(p.name);
    if (!listed.has(k) && !(p.sub && subs.has(p.sub)) && !onsite.get(k)?.sub) onsite.set(k, p);
  }
  return { onsite: [...onsite.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')), mobile, away };
}
