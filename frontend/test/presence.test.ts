import { describe, expect, it } from 'vitest';
import type { CalEntry, CalKind, CalPerson } from '../src/api/types';
import { presenceOn } from '../src/util/presence';

const DAY = '2026-12-25';
const entry = (kind: CalKind, person_name: string, start_date = DAY, end_date = DAY, person_sub: string | null = null) =>
  ({ id: `${kind}-${person_name}`, kind, person_name, person_sub, start_date, end_date, label: '', away: false }) as CalEntry;
const people: CalPerson[] = [{ sub: 's1', name: 'Zoe' }, { sub: 's2', name: 'Ben' }, { sub: null, name: 'Anna' }, { sub: 's4', name: 'Carl' }];
const names = (l: { name: string }[]) => l.map((p) => p.name);

describe('Heute anwesend', () => {
  it('ohne Einträge sind alle da, nach Namen sortiert', () => {
    expect(names(presenceOn(DAY, people, []).onsite)).toEqual(['Anna', 'Ben', 'Carl', 'Zoe']);
  });
  it('führt jede Person genau einmal: vor Ort, mobil oder abwesend', () => {
    const p = presenceOn(DAY, people, [entry('persoenlich', ' zoe '), entry('dienstlich', 'Ben'), entry('mobil', 'Anna')]);
    expect(names(p.onsite)).toEqual(['Carl']);
    expect(p.mobile.map((e) => e.person_name)).toEqual(['Anna']);
    expect(p.away).toHaveLength(2);
  });
  it('zählt nur Einträge, die den Tag abdecken, einschließlich erstem und letztem Tag', () => {
    const p = presenceOn(DAY, people, [entry('persoenlich', 'Zoe', '2026-12-26', '2026-12-27'), entry('persoenlich', 'Ben', '2026-12-20', '2026-12-24'),
      entry('persoenlich', 'Anna', '2026-12-20', DAY), entry('persoenlich', 'Carl', DAY, '2026-12-30')]);
    expect(names(p.onsite)).toEqual(['Ben', 'Zoe']);
  });
  it('Rufbereitschaft ändert nichts an der Anwesenheit', () => {
    expect(names(presenceOn(DAY, people, [entry('rufbereitschaft', 'Ben')]).onsite)).toContain('Ben');
  });
  it('eigene Kategorie zählt je nach Angabe als abwesend oder anwesend', () => {
    const p = presenceOn(DAY, people, [{ ...entry('freitext', 'Zoe'), label: 'Schulung', away: true }, { ...entry('freitext', 'Ben'), label: 'Inventur', away: false }]);
    expect(names(p.onsite)).toEqual(['Anna', 'Carl']);
    expect(p.away.map((e) => e.label)).toEqual(['Schulung']);
    expect(p.present.map((e) => e.label)).toEqual(['Inventur']);
  });
  it('erkennt umbenannte Konten an der Kennung und führt gleiche Namen nur einmal', () => {
    const p = presenceOn(DAY, [...people, { sub: null, name: 'carl' }], [entry('persoenlich', 'Zoe Alt', DAY, DAY, 's1')]);
    expect(names(p.onsite)).toEqual(['Anna', 'Ben', 'Carl']);
  });
});
