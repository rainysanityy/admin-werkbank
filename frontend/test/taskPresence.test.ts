import { describe, expect, it } from 'vitest';
import type { CalEntry, CalKind, TaskItem } from '../src/api/types';
import { absenceText, awayRuns, taskAbsences } from '../src/util/taskPresence';

const entry = (kind: CalKind, person_name: string, start_date: string, end_date: string, person_sub: string | null = null, away = false) =>
  ({ id: `${kind}-${person_name}-${start_date}`, kind, person_name, person_sub, start_date, end_date, label: '', away }) as CalEntry;
const anna = { sub: 's1', name: 'Anna Alt' };
const ben = { sub: 's2', name: 'Ben Bach' };
const task = (o: Partial<TaskItem>) => ({ status: 'open', start_date: null, due_date: null, assignees: [anna, ben], ...o }) as TaskItem;
const TODAY = '2026-12-26';
const who = (t: TaskItem, e: CalEntry[]) => taskAbsences(t, e, TODAY).map((a) => [a.person.name, a.entry.start_date]);

describe('Anwesenheit über den Aufgaben', () => {
  it('ordnet Einträge über das Konto zu, ohne Konto über den Namen', () => {
    const other = entry('persoenlich', 'Anna Alt', TODAY, TODAY, 's9'); // gleicher Name, anderes Konto
    expect(who(task({}), [other])).toEqual([]);
    expect(who(task({}), [entry('persoenlich', 'Anna Neu', TODAY, TODAY, 's1'), entry('dienstlich', ' ben bach', TODAY, TODAY)])).toEqual([['Anna Alt', TODAY], ['Ben Bach', TODAY]]);
  });
  it('nur Abwesenheiten, je Person die nächste', () => {
    const list = [entry('mobil', 'Anna Alt', TODAY, TODAY, 's1'), entry('rufbereitschaft', 'Anna Alt', TODAY, TODAY, 's1'), entry('freitext', 'Ben Bach', TODAY, TODAY, 's2')];
    expect(who(task({}), list)).toEqual([]);
    expect(who(task({}), [entry('freitext', 'Ben Bach', '2026-12-30', '2026-12-30', 's2', true), entry('persoenlich', 'Ben Bach', '2026-12-28', '2026-12-28', 's2')])).toEqual([['Ben Bach', '2026-12-28']]);
  });
  it('zählt den Zeitraum der offenen Aufgabe', () => {
    const e = [entry('persoenlich', 'Anna Alt', '2027-01-04', '2027-01-08', 's1')];
    expect(who(task({ due_date: '2027-01-03' }), e)).toEqual([]);
    expect(who(task({ due_date: '2027-01-04' }), e)).toHaveLength(1);
    expect(who(task({ start_date: '2027-01-09', due_date: '2027-01-20' }), e)).toEqual([]);
    expect(who(task({}), e)).toHaveLength(1); // ohne Fälligkeit 14 Tage voraus
    expect(who(task({ status: 'done' }), e)).toEqual([]);
    // überfällig: es zählt heute
    expect(who(task({ due_date: '2026-12-01' }), [entry('persoenlich', 'Anna Alt', '2026-12-20', '2026-12-27', 's1')])).toHaveLength(1);
  });
  it('unterscheidet, ob ein Teil oder alle fehlen', () => {
    const e = [entry('persoenlich', 'Anna Alt', '2026-12-27', '2026-12-29', 's1'), entry('dienstlich', 'Ben Bach', '2026-12-29', '2026-12-31', 's2')];
    expect(awayRuns([anna, ben], e, TODAY, '2026-12-30')).toEqual([
      { from: '2026-12-27', to: '2026-12-28', all: false }, { from: '2026-12-29', to: '2026-12-29', all: true }, { from: '2026-12-30', to: '2026-12-30', all: false }]);
    expect(awayRuns([anna], e, TODAY, TODAY)).toEqual([]);
  });
  it('Text zum Zeitraum', () => {
    const t = (a: string, b: string) => absenceText({ start_date: a, end_date: b }, TODAY);
    expect([t('2026-12-20', '2026-12-28'), t(TODAY, TODAY), t('2027-01-01', '2027-01-05'), t('2027-01-05', '2027-01-05')])
      .toEqual(['bis 28.12. abwesend', 'heute abwesend', 'ab 01.01. abwesend', 'am 05.01. abwesend']);
  });
});
