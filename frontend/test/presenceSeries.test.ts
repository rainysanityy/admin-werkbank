import { describe, expect, it } from 'vitest';
import { describeSeries, normalizeSeries, seriesDays } from '../src/util/presenceSeries';

const rule = (weekdays: number[], every = 1, start_date = '2026-12-26', end_date: string | null = null) => ({ weekdays, every, start_date, end_date });

describe('Wiederkehrende Einträge', () => {
  it('jeden Freitag ab einem Samstag: erster Termin ist der nächste Freitag', () => {
    expect(seriesDays(rule([5]), '2026-12-01', '2027-01-20')).toEqual(['2027-01-01', '2027-01-08', '2027-01-15']);
  });
  it('alle zwei Wochen zählt ab der Woche des ersten Termins, über Jahreswechsel und Sommerzeit', () => {
    expect(seriesDays(rule([5], 2), '2026-12-26', '2027-01-31')).toEqual(['2027-01-01', '2027-01-15', '2027-01-29']);
    expect(seriesDays(rule([1, 4], 2, '2027-03-18'), '2027-03-01', '2027-04-20')).toEqual(['2027-03-18', '2027-03-29', '2027-04-01', '2027-04-12', '2027-04-15']);
  });
  it('beachtet Ende, Höchstzahl und leere Zeiträume', () => {
    expect(seriesDays(rule([5], 1, '2026-12-25', '2027-01-08'), '2026-12-01', '2027-12-31')).toEqual(['2026-12-25', '2027-01-01', '2027-01-08']);
    expect(seriesDays(rule([1, 2, 3]), '2027-01-01', '2028-01-01', 2)).toEqual(['2027-01-04', '2027-01-05']);
    expect(normalizeSeries(rule([5], 1, '2026-12-26', '2026-12-31'))).toBeNull();
    expect(normalizeSeries(rule([]))).toBeNull();
  });
  it('beschreibt die Regel', () => {
    expect([describeSeries(rule([5])), describeSeries(rule([3, 1])), describeSeries(rule([5], 2)), describeSeries(rule([1, 2, 4], 3)), describeSeries(rule([1, 2, 3, 4, 5]))])
      .toEqual(['jeden Freitag', 'jeden Montag und Mittwoch', 'alle 2 Wochen am Freitag', 'alle 3 Wochen Mo, Di, Do', 'montags bis freitags']);
  });
});
