/**
 * Wiederkehrende Aufgaben: Termine berechnen (rein, ohne Datenbank; das Frontend hat eine gleichlautende Kopie
 * in frontend/src/util/recurrence.ts für die Vorschau).
 *
 * Daten sind ISO-Kalendertage (JJJJ-MM-TT) ohne Uhrzeit; gerechnet wird in UTC, damit Sommerzeit nichts verschiebt.
 */
export const FREQS = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'] as const;
export type Freq = (typeof FREQS)[number];

export interface Rule {
  freq: Freq;
  every: number;
  /** 1 = Montag … 7 = Sonntag (wöchentlich; monatlich mit month_week) */
  weekday: number | null;
  /** fester Tag im Monat, 31 = letzter Tag */
  month_day: number | null;
  /** n-ter Wochentag im Monat, 5 = letzter */
  month_week: number | null;
  /** jährlich: Monat 1–12 */
  month: number | null;
}

const toDate = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y!, m! - 1, d!)); };
const toIso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => { const d = toDate(iso); d.setUTCDate(d.getUTCDate() + n); return toIso(d); };
const daysIn = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
/** ISO-Wochentag 1 (Mo) … 7 (So) */
const isoDow = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1;

/** Tag im Monat (y, m0 = 0–11) nach Regel: fester Tag (gekappt) oder n-ter/letzter Wochentag */
export function dayInMonth(rule: Pick<Rule, 'month_day' | 'month_week' | 'weekday'>, y: number, m0: number): string {
  const last = daysIn(y, m0);
  if (rule.month_week && rule.weekday) {
    if (rule.month_week === 5) {
      const d = new Date(Date.UTC(y, m0, last));
      d.setUTCDate(last - ((isoDow(d) - rule.weekday + 7) % 7));
      return toIso(d);
    }
    const first = new Date(Date.UTC(y, m0, 1));
    const day = 1 + ((rule.weekday - isoDow(first) + 7) % 7) + (rule.month_week - 1) * 7;
    return toIso(new Date(Date.UTC(y, m0, day)));
  }
  return toIso(new Date(Date.UTC(y, m0, Math.min(rule.month_day ?? 1, last))));
}

const monthStep = (f: Freq) => (f === 'monthly' ? 1 : f === 'quarterly' ? 3 : 12);

/** Erste Fälligkeit am oder nach `from` */
export function firstDue(rule: Rule, from: string): string {
  const f = toDate(from);
  if (rule.freq === 'daily') return from;
  if (rule.freq === 'weekly') return addDays(from, ((rule.weekday ?? 1) - isoDow(f) + 7) % 7);
  let y = f.getUTCFullYear();
  let m0 = rule.freq === 'yearly' ? (rule.month ?? 1) - 1 : f.getUTCMonth();
  for (let i = 0; i < 30; i++) {
    const c = dayInMonth(rule, y, m0);
    if (c >= from) return c;
    m0 += rule.freq === 'yearly' ? 12 : 1;
    if (m0 > 11) { y += Math.floor(m0 / 12); m0 %= 12; }
  }
  throw new Error('Keine Fälligkeit gefunden');
}

/** Nächste Fälligkeit nach `due` (Rhythmus „alle <every> …“) */
export function nextAfter(rule: Rule, due: string): string {
  const every = Math.max(1, rule.every);
  if (rule.freq === 'daily') return addDays(due, every);
  if (rule.freq === 'weekly') {
    const d = addDays(due, 7 * every);
    return addDays(d, ((rule.weekday ?? isoDow(toDate(d))) - isoDow(toDate(d)) + 7) % 7);
  }
  const d = toDate(due);
  const total = d.getUTCMonth() + monthStep(rule.freq) * every;
  return dayInMonth(rule, d.getUTCFullYear() + Math.floor(total / 12), total % 12);
}

/** Die nächsten n Fälligkeiten ab `due` (einschließlich) */
export function upcoming(rule: Rule, due: string, n: number): string[] {
  const out = [due];
  while (out.length < n) out.push(nextAfter(rule, out[out.length - 1]!));
  return out;
}

/**
 * Was der Lauf an einem Tag mit einer Regel macht: verpasste Termine (der folgende liegt auch schon im
 * Anlege-Fenster) werden übersprungen, damit nach einer Pause keine Aufgabenflut entsteht.
 * Liefert die Fälligkeit, für die angelegt wird, die Zahl übersprungener Termine und die neue next_due.
 */
export function plan(rule: Rule, nextDue: string, leadDays: number, today: string): { due: string; skipped: number; next: string } | null {
  if (addDays(nextDue, -leadDays) > today) return null;
  let due = nextDue;
  let skipped = 0;
  for (let n = nextAfter(rule, due); addDays(n, -leadDays) <= today && skipped < 1000; n = nextAfter(rule, due)) { due = n; skipped++; }
  return { due, skipped, next: nextAfter(rule, due) };
}

const WD = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const NTH = ['ersten', 'zweiten', 'dritten', 'vierten', 'letzten'];
/** „Monatlich am 1.“, „Alle 2 Wochen am Montag“, „Quartalsweise am zweiten Dienstag“ */
export function describe(rule: Rule): string {
  const e = rule.every;
  const day = rule.month_week && rule.weekday ? `am ${NTH[rule.month_week - 1]} ${WD[rule.weekday - 1]}` : rule.month_day === 31 ? 'am letzten Tag' : `am ${rule.month_day}.`;
  switch (rule.freq) {
    case 'daily': return e === 1 ? 'Täglich' : `Alle ${e} Tage`;
    case 'weekly': return `${e === 1 ? 'Wöchentlich' : `Alle ${e} Wochen`} am ${WD[(rule.weekday ?? 1) - 1]}`;
    case 'monthly': return `${e === 1 ? 'Monatlich' : `Alle ${e} Monate`} ${day}`;
    case 'quarterly': return `${e === 1 ? 'Vierteljährlich' : `Alle ${e} Quartale`} ${day} des Monats`;
    case 'yearly': return `${e === 1 ? 'Jährlich' : `Alle ${e} Jahre`} im ${MON[(rule.month ?? 1) - 1]} ${day}`;
  }
}
