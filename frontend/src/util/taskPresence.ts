/**
 * Anwesenheit über den Aufgaben: welche Zuständigen fehlen im Zeitraum einer Aufgabe?
 * Es zählen nur Abwesenheiten (isAway); mobiles Arbeiten und Rufbereitschaft nicht.
 */
import type { CalEntry, TaskAssignee, TaskItem } from '../api/types';
import { isAway, rowKey } from './presence';
import { addDays } from './recurrence';

/** Ohne Fälligkeit wird so viele Tage vorausgeschaut */
export const LOOKAHEAD = 14;

const isPerson = (a: TaskAssignee, e: CalEntry) => (e.person_sub ? e.person_sub === a.sub : rowKey(e.person_name) === rowKey(a.name));

export interface Absence { person: TaskAssignee; entry: CalEntry }
/** Abwesenheiten der Zuständigen zwischen from und to (einschließlich), früheste zuerst */
export function absencesIn(people: TaskAssignee[], entries: CalEntry[], from: string, to: string): Absence[] {
  return people.flatMap((person) => entries.filter((e) => isAway(e) && e.start_date <= to && e.end_date >= from && isPerson(person, e)).map((entry) => ({ person, entry })))
    .sort((a, b) => a.entry.start_date.localeCompare(b.entry.start_date));
}

type Dated = Pick<TaskItem, 'status' | 'start_date' | 'due_date' | 'assignees'>;
/** Für Karte und Liste: je zuständiger Person die nächste Abwesenheit, solange die offene Aufgabe noch läuft (überfällig: heute) */
export function taskAbsences(t: Dated, entries: CalEntry[], today: string): Absence[] {
  if (t.status === 'done') return [];
  const from = t.start_date && t.start_date > today ? t.start_date : today;
  const to = t.due_date ? (t.due_date < from ? from : t.due_date) : addDays(from, LOOKAHEAD);
  const seen = new Set<string>();
  return absencesIn(t.assignees, entries, from, to).filter((a) => !seen.has(a.person.sub) && seen.add(a.person.sub));
}

/** Zusammenhängende Tage, an denen jemand fehlt; all = niemand der Zuständigen ist da */
export function awayRuns(people: TaskAssignee[], entries: CalEntry[], from: string, to: string): { from: string; to: string; all: boolean }[] {
  const list = absencesIn(people, entries, from, to);
  const out: { from: string; to: string; all: boolean }[] = [];
  if (!list.length) return out;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const gone = new Set(list.filter((a) => a.entry.start_date <= d && a.entry.end_date >= d).map((a) => a.person.sub)).size;
    if (!gone) continue;
    const all = gone === people.length;
    const last = out.at(-1);
    if (last && last.all === all && addDays(last.to, 1) === d) last.to = d; else out.push({ from: d, to: d, all });
  }
  return out;
}

const short = (iso: string) => `${iso.slice(8)}.${iso.slice(5, 7)}.`;
/** „bis 28.12. abwesend“, „ab 01.01. abwesend“, „am 05.01. abwesend“, „heute abwesend“ */
export function absenceText(e: Pick<CalEntry, 'start_date' | 'end_date'>, today: string): string {
  if (e.start_date <= today) return e.end_date <= today ? 'heute abwesend' : `bis ${short(e.end_date)} abwesend`;
  return e.start_date === e.end_date ? `am ${short(e.start_date)} abwesend` : `ab ${short(e.start_date)} abwesend`;
}
