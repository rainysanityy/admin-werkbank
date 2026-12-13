/** Cron-Ausdrücke (5 Felder, wie crontab) prüfen, auf Deutsch beschreiben und nächste Läufe berechnen. */
const FIELDS = [
  { name: 'Minute', min: 0, max: 59 },
  { name: 'Stunde', min: 0, max: 23 },
  { name: 'Tag', min: 1, max: 31 },
  { name: 'Monat', min: 1, max: 12, names: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] },
  { name: 'Wochentag', min: 0, max: 7, names: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] },
] as const;

const MACROS: Record<string, string> = {
  '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *',
};
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

export interface Cron { sets: Set<number>[]; star: boolean[]; raw: string[] }

function parseField(s: string, i: number): { set: Set<number>; star: boolean } {
  const f = FIELDS[i]!;
  const set = new Set<number>();
  const val = (v: string) => {
    const lower = v.toLowerCase();
    const idx = 'names' in f ? (f.names as readonly string[]).indexOf(lower) : -1;
    const n = idx >= 0 ? idx + (i === 3 ? 1 : 0) : Number(v);
    if (!/^\d+$/.test(v) && idx < 0) throw new Error(`${f.name}: „${v}“ ist ungültig`);
    if (n < f.min || n > f.max) throw new Error(`${f.name}: ${n} liegt außerhalb ${f.min}–${f.max}`);
    return n;
  };
  for (const part of s.split(',')) {
    const [range, stepS] = part.split('/');
    const step = stepS === undefined ? 1 : Number(stepS);
    if (!Number.isInteger(step) || step < 1) throw new Error(`${f.name}: Schrittweite „${stepS}“ ist ungültig`);
    let a: number, b: number;
    if (range === '*') { a = f.min; b = i === 4 ? 6 : f.max; }
    else if (range!.includes('-')) { const [x, y] = range!.split('-'); a = val(x!); b = val(y!); if (a > b) throw new Error(`${f.name}: Bereich ${range} ist verkehrt herum`); }
    else { a = val(range!); b = stepS === undefined ? a : (i === 4 ? 6 : f.max); }
    for (let n = a; n <= b; n += step) set.add(i === 4 && n === 7 ? 0 : n);
  }
  return { set, star: s === '*' };
}

export function parseCron(expr: string): Cron {
  const e = MACROS[expr.trim().toLowerCase()] ?? expr.trim();
  const raw = e.split(/\s+/);
  if (raw.length !== 5) throw new Error('Ein Cron-Ausdruck hat 5 Felder: Minute Stunde Tag Monat Wochentag');
  const parsed = raw.map((r, i) => parseField(r, i));
  return { sets: parsed.map((p) => p.set), star: parsed.map((p) => p.star), raw };
}

function list(nums: number[], fmt: (n: number) => string): string {
  const s = nums.map(fmt);
  return s.length <= 1 ? s.join('') : `${s.slice(0, -1).join(', ')} und ${s[s.length - 1]}`;
}

export function describeCron(c: Cron): string {
  const [min, hour, dom, mon, dow] = c.sets.map((s) => [...s].sort((a, b) => a - b)) as number[][];
  const [rMin, rHour] = c.raw;
  let time: string;
  if (c.star[0] && c.star[1]) time = 'jede Minute';
  else if (rMin!.startsWith('*/') && c.star[1]) time = `alle ${rMin!.slice(2)} Minuten`;
  else if (c.star[1]) time = `jede Stunde zur Minute ${list(min!, String)}`;
  else if (rHour!.startsWith('*/') && min!.length === 1) time = `alle ${rHour!.slice(2)} Stunden zur Minute ${min![0]}`;
  else if (min!.length * hour!.length <= 6) time = `um ${list(hour!.flatMap((h) => min!.map((m) => h * 60 + m)).sort((a, b) => a - b), (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`)} Uhr`;
  else time = `zu den Minuten ${list(min!, String)} in den Stunden ${list(hour!, String)}`;
  const parts = [time];
  if (!c.star[2]) parts.push(`am ${list(dom!, (d) => `${d}.`)} des Monats`);
  if (!c.star[3]) parts.push(`im ${list(mon!, (m) => MONTHS[m - 1]!)}`);
  if (!c.star[4]) parts.push(`${c.star[2] ? '' : 'oder '}am ${list(dow!, (d) => DAYS[d]!)}`);
  const s = parts.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Nächste Ausführungszeiten (lokale Zeit). Tag und Wochentag: Vixie-Cron-Regel (ODER, wenn beide gesetzt). */
export function nextRuns(c: Cron, count = 5, from = new Date()): Date[] {
  const out: Date[] = [];
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const limit = from.getTime() + 366 * 86_400_000 * 5;
  while (out.length < count && d.getTime() < limit) {
    if (!c.sets[3]!.has(d.getMonth() + 1)) { d.setMonth(d.getMonth() + 1, 1); d.setHours(0, 0); continue; }
    const domOk = c.sets[2]!.has(d.getDate());
    const dowOk = c.sets[4]!.has(d.getDay());
    const dayOk = c.star[2] || c.star[4] ? domOk && dowOk : domOk || dowOk;
    if (!dayOk) { d.setDate(d.getDate() + 1); d.setHours(0, 0); continue; }
    if (!c.sets[1]!.has(d.getHours())) { d.setHours(d.getHours() + 1, 0); continue; }
    if (c.sets[0]!.has(d.getMinutes())) out.push(new Date(d));
    d.setMinutes(d.getMinutes() + 1);
  }
  return out;
}
