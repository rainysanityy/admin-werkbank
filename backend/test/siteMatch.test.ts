import { describe, expect, it } from 'vitest';
import { matchSites } from '../src/routes/sites.js';

const row = (id: string, name: string, over = {}) => ({ id, name, portal_id: null, active: true, sort_order: 1, is_main: false, seeded: false, ...over });
const main = row('w1', 'Hauptstandort', { is_main: true, seeded: true }), second = row('w2', 'Nebenstandort', { sort_order: 2, seeded: true });
const portal = [{ id: 'p1', name: 'Hauptstandort' }, { id: 'p2', name: 'Nebenstandort' }];
const pairs = (list: typeof portal, cur: Parameters<typeof matchSites>[1]) => matchSites(list, cur).map((p) => p.row?.id);

describe('Dienststellen aus dem Portal zuordnen', () => {
  it('erste Übernahme: umbenannte mitgelieferte Dienststellen entstehen nicht doppelt', () => {
    expect(pairs(portal, [main, second])).toEqual(['w1', 'w2']);
    expect(pairs(portal, [{ ...main, name: 'Berlin' }, { ...second, name: 'Bonn' }])).toEqual(['w1', 'w2']);
    expect(pairs([{ id: 'p1', name: 'Berlin' }, { id: 'p2', name: 'Bonn' }], [main, second])).toEqual(['w1', 'w2']);
    // Name geht vor Platz, und selbst angelegte Dienststellen werden nie über den Platz verbunden
    expect(pairs([{ id: 'p2', name: 'Nebenstandort' }, { id: 'p1', name: 'Hauptstandort' }], [main, second])).toEqual(['w2', 'w1']);
    expect(pairs([...portal, { id: 'p3', name: 'Köln' }], [main, second, row('w3', 'Nord', { sort_order: 3 })])).toEqual(['w1', 'w2', undefined]);
    expect(pairs(portal, [main, row('w3', 'Nord', { sort_order: 2 })])).toEqual(['w1', undefined]);
  });
  it('danach zählt nur noch die Kennung, sonst der Name', () => {
    expect(pairs(portal, [{ ...main, name: 'Berlin', portal_id: 'p1' }, { ...second, name: 'Bonn' }])).toEqual(['w1', undefined]);
    expect(pairs([{ id: 'p1', name: 'Neu' }, { id: 'p2', name: 'Berlin' }], [{ ...main, name: 'Berlin', portal_id: 'p1' }, { ...second, portal_id: 'p2' }])).toEqual(['w1', 'w2']);
  });
});
