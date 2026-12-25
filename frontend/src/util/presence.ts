/**
 * „Heute anwesend“ (Anwesenheit & Vertretung): anwesend ist, wer für den Tag keine Abwesenheit eingetragen hat.
 * Mobil Arbeitende zählen mit, stehen aber getrennt; Rufbereitschaft sagt nichts über die Anwesenheit aus.
 */
import type { CalEntry, CalKind, CalPerson } from '../api/types';

/** Eine Zeile je Person: Konto und frei eingetragener Name mit gleichem Namen sind dieselbe Person */
export const rowKey = (name: string) => name.trim().toLowerCase();

/** Zählt die Person mit diesem Eintrag als abwesend? Bei „freitext“ legt das der Eintrag selbst fest. */
export const isAway = (e: { kind: CalKind; away: boolean }) => e.kind === 'persoenlich' || e.kind === 'dienstlich' || (e.kind === 'freitext' && e.away);

/** present: anwesend mit eigener Kategorie (z. B. „Inventur“) */
export interface Presence { onsite: CalPerson[]; mobile: CalEntry[]; present: CalEntry[]; away: CalEntry[] }

export function presenceOn(day: string, people: CalPerson[], entries: CalEntry[]): Presence {
  const now = entries.filter((e) => e.start_date <= day && e.end_date >= day && e.kind !== 'rufbereitschaft');
  const away = now.filter(isAway);
  const gone = new Set(away.map((e) => rowKey(e.person_name)));
  const here = now.filter((e) => !isAway(e) && !gone.has(rowKey(e.person_name)));
  const listed = new Set([...gone, ...here.map((e) => rowKey(e.person_name))]);
  // Konten können umbenannt sein: zusätzlich über die Konto-Kennung vergleichen
  const subs = new Set([...away, ...here].flatMap((e) => (e.person_sub ? [e.person_sub] : [])));
  const onsite = new Map<string, CalPerson>();
  for (const p of people) {
    const k = rowKey(p.name);
    if (!listed.has(k) && !(p.sub && subs.has(p.sub)) && !onsite.get(k)?.sub) onsite.set(k, p);
  }
  return { onsite: [...onsite.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')), mobile: here.filter((e) => e.kind === 'mobil'), present: here.filter((e) => e.kind === 'freitext'), away };
}
