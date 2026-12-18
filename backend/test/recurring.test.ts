/** Wiederkehrende Aufgaben: Terminberechnung (rein) */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dayInMonth, describe as describeRule, firstDue, nextAfter, plan, upcoming, type Rule } from '../src/recurrence.js';
import { checkRule } from '../src/routes/taskRecurrences.js';

const R = (o: Partial<Rule>): Rule => ({ freq: 'monthly', every: 1, weekday: null, month_day: null, month_week: null, month: null, ...o });

describe('Wiederkehrende Aufgaben: Termine', () => {
  it('fester Tag im Monat, 31 = letzter Tag (auch Februar und Schaltjahr)', () => {
    expect(dayInMonth({ month_day: 31, month_week: null, weekday: null }, 2027, 1)).toBe('2027-02-28');
    expect(dayInMonth({ month_day: 31, month_week: null, weekday: null }, 2028, 1)).toBe('2028-02-29');
    expect(dayInMonth({ month_day: 15, month_week: null, weekday: null }, 2026, 11)).toBe('2026-12-15');
  });
  it('n-ter und letzter Wochentag (Patchday: zweiter Dienstag)', () => {
    expect(dayInMonth({ month_day: null, month_week: 2, weekday: 2 }, 2026, 11)).toBe('2026-12-08');
    expect(dayInMonth({ month_day: null, month_week: 2, weekday: 2 }, 2027, 0)).toBe('2027-01-12');
    expect(dayInMonth({ month_day: null, month_week: 5, weekday: 5 }, 2026, 11)).toBe('2026-12-25');
    expect(dayInMonth({ month_day: null, month_week: 1, weekday: 1 }, 2027, 1)).toBe('2027-02-01');
  });
  it('erste Fälligkeit am oder nach dem Starttag', () => {
    expect(firstDue(R({ month_day: 1 }), '2026-12-18')).toBe('2027-01-01');
    expect(firstDue(R({ month_day: 18 }), '2026-12-18')).toBe('2026-12-18');
    expect(firstDue(R({ freq: 'weekly', weekday: 1 }), '2026-12-18')).toBe('2026-12-21');
    expect(firstDue(R({ freq: 'weekly', weekday: 5 }), '2026-12-18')).toBe('2026-12-18');
    expect(firstDue(R({ freq: 'yearly', month: 3, month_day: 1 }), '2026-12-18')).toBe('2027-03-01');
    expect(firstDue(R({ freq: 'daily' }), '2026-12-18')).toBe('2026-12-18');
  });
  it('nächste Fälligkeit: Monate, Quartale, Jahre, Wochen; „alle 2“', () => {
    expect(nextAfter(R({ month_day: 31 }), '2027-01-31')).toBe('2027-02-28');
    expect(nextAfter(R({ month_day: 31 }), '2027-02-28')).toBe('2027-03-31');
    expect(nextAfter(R({ freq: 'quarterly', month_day: 1 }), '2026-11-01')).toBe('2027-02-01');
    expect(nextAfter(R({ freq: 'yearly', month: 2, month_day: 29 }), '2028-02-29')).toBe('2029-02-28');
    expect(nextAfter(R({ freq: 'weekly', weekday: 1, every: 2 }), '2026-12-21')).toBe('2027-01-04');
    expect(nextAfter(R({ freq: 'daily', every: 3 }), '2026-12-30')).toBe('2027-01-02');
    expect(upcoming(R({ month_week: 2, weekday: 2 }), '2026-12-08', 3)).toEqual(['2026-12-08', '2027-01-12', '2027-02-09']);
  });
  it('Lauf: Vorlauf, nichts zu tun, verpasste Termine überspringen', () => {
    const monthly = R({ month_day: 1 });
    expect(plan(monthly, '2027-01-01', 3, '2026-12-28')).toBeNull();
    expect(plan(monthly, '2027-01-01', 3, '2026-12-29')).toEqual({ due: '2027-01-01', skipped: 0, next: '2027-02-01' });
    // drei Monate lang aus: nur der jüngste Termin wird angelegt
    expect(plan(monthly, '2027-01-01', 0, '2027-03-15')).toEqual({ due: '2027-03-01', skipped: 2, next: '2027-04-01' });
    expect(plan(R({ freq: 'daily' }), '2026-12-18', 0, '2026-12-18')).toEqual({ due: '2026-12-18', skipped: 0, next: '2026-12-19' });
  });
  it('Beschreibung auf Deutsch', () => {
    expect(describeRule(R({ month_day: 1 }))).toBe('Monatlich am 1.');
    expect(describeRule(R({ month_week: 2, weekday: 2 }))).toBe('Monatlich am zweiten Dienstag');
    expect(describeRule(R({ freq: 'weekly', weekday: 1, every: 2 }))).toBe('Alle 2 Wochen am Montag');
    expect(describeRule(R({ freq: 'quarterly', month_day: 31 }))).toBe('Vierteljährlich am letzten Tag des Monats');
    expect(describeRule(R({ freq: 'yearly', month: 3, month_day: 1 }))).toBe('Jährlich im März am 1.');
  });
  it('Regel prüfen: Pflichtangaben, Vorlauf kürzer als Abstand, fremde Felder entfernt', () => {
    const base = { every: 1, weekday: null, month_day: null, month_week: null, month: null, lead_days: 0 };
    expect(() => checkRule({ ...base, freq: 'weekly' })).toThrow(/Wochentag/);
    expect(() => checkRule({ ...base, freq: 'monthly', month_week: 2 })).toThrow(/Wochentag/);
    expect(() => checkRule({ ...base, freq: 'weekly', weekday: 1, lead_days: 7 })).toThrow(/Vorlauf/);
    expect(checkRule({ ...base, freq: 'monthly', month_day: 5, weekday: 3, month: 4 })).toEqual(R({ month_day: 5 }));
    expect(checkRule({ ...base, freq: 'yearly' })).toEqual(R({ freq: 'yearly', month: 1, month_day: 1 }));
    expect(checkRule({ ...base, freq: 'daily', month_day: 4 })).toEqual(R({ freq: 'daily' }));
  });
});

const FRONT = new URL('../../frontend/src/util/recurrence.ts', import.meta.url);
describe.skipIf(!existsSync(FRONT))('Wiederkehrende Aufgaben: Kopie im Frontend', () => {
  it('rechnet genauso wie das Backend (Vorschau im Dialog)', () => {
    const body = (f: string | URL) => readFileSync(f, 'utf8').replace(/^\/\*\*[\s\S]*?\*\/\n/, '');
    expect(body(FRONT)).toBe(body(new URL('../src/recurrence.ts', import.meta.url)));
  });
});
