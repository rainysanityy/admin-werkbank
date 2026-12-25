/**
 * Wiederkehrende Einträge (Anwesenheit & Vertretung): Regel beschreiben und Termine für die Vorschau berechnen.
 * Gleiche Rechnung wie checkSeries() im Backend und team_series_on() in der Datenbank (Migration 068); alle gleich halten.
 */
import { addDays } from './recurrence';

export interface SeriesRule {
  /** 1 = Montag … 7 = Sonntag */
  weekdays: number[];
  /** alle n Wochen, gezählt ab der Woche des ersten Termins */
  every: number;
  start_date: string;
  /** null = ohne Ende */
  end_date: string | null;
}

export const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
export const WEEKDAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const isoWeekday = (iso: string) => ((new Date(ms(iso)).getUTCDay() + 6) % 7) + 1;
const monday = (iso: string) => addDays(iso, 1 - isoWeekday(iso));

/** Beginn auf den ersten Termin rücken; null ohne Wochentag oder wenn die Reihe vorher endet */
export function normalizeSeries<R extends SeriesRule>(r: R): R | null {
  if (!r.weekdays.length || !r.start_date) return null;
  let first = r.start_date;
  while (!r.weekdays.includes(isoWeekday(first))) first = addDays(first, 1);
  if (r.end_date && r.end_date < first) return null;
  return { ...r, weekdays: [...new Set(r.weekdays)].sort((a, b) => a - b), start_date: first };
}

/** Fällt der Tag auf die Regel? (start_date ist schon der erste Termin) */
export const seriesOn = (r: SeriesRule, day: string) =>
  day >= r.start_date && (!r.end_date || day <= r.end_date) && r.weekdays.includes(isoWeekday(day))
  && Math.round((ms(monday(day)) - ms(monday(r.start_date))) / 604_800_000) % r.every === 0;

/** Termine der Reihe zwischen from und to (einschließlich), höchstens max */
export function seriesDays(rule: SeriesRule, from: string, to: string, max = Infinity): string[] {
  const r = normalizeSeries(rule);
  const out: string[] = [];
  if (!r) return out;
  for (let d = from > r.start_date ? from : r.start_date; d <= to && (!r.end_date || d <= r.end_date) && out.length < max; d = addDays(d, 1)) if (seriesOn(r, d)) out.push(d);
  return out;
}

/** „jeden Freitag“, „jeden Montag und Mittwoch“, „alle 2 Wochen Mo, Di, Do“ */
export function describeSeries(r: Pick<SeriesRule, 'weekdays' | 'every'>): string {
  const w = [...r.weekdays].sort((a, b) => a - b);
  const names = w.length > 2 ? w.map((d) => WEEKDAYS_SHORT[d - 1]).join(', ') : w.map((d) => WEEKDAYS[d - 1]).join(' und ');
  if (w.join() === '1,2,3,4,5') return r.every === 1 ? 'montags bis freitags' : `alle ${r.every} Wochen montags bis freitags`;
  return r.every === 1 ? `jeden ${names}` : `alle ${r.every} Wochen ${w.length > 2 ? names : `am ${names}`}`;
}
