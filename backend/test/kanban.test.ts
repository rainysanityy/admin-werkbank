import { describe, expect, it } from 'vitest';
import { planColumns } from '../src/routes/tasks.js';

describe('Kanban-Spalten planen', () => {
  const cur = [{ id: 'a', status: 'open' as const }, { id: 'b', status: 'progress' as const }, { id: 'r', status: 'progress' as const },
    { id: 'c', status: 'waiting' as const }, { id: 'd', status: 'done' as const }];
  const n = (id: string | null, name: string, status: 'open' | 'progress' | 'waiting' | 'done') => ({ id, name, status });

  it('gelöschte Spalte wandert in die erste verbleibende Spalte desselben Status', () => {
    const p = planColumns(cur, [n('a', 'Offen', 'open'), n('b', 'In Arbeit', 'progress'), n('c', 'Wartet', 'waiting'), n('d', 'Erledigt', 'done')]);
    expect(p).toEqual({ missing: [], duplicate: null, unknown: null, moves: [{ from: 'r', toIndex: 1 }] });
  });
  it('jeder Status braucht eine Spalte, Namen eindeutig, unbekannte IDs abgelehnt', () => {
    expect(planColumns(cur, [n('a', 'Offen', 'open'), n('b', 'B', 'progress'), n('d', 'D', 'done')]).missing).toEqual(['waiting']);
    expect(planColumns(cur, [n('a', 'X', 'open'), n('b', ' x', 'progress'), n('c', 'C', 'waiting'), n('d', 'D', 'done')]).duplicate).toBe(' x');
    expect(planColumns(cur, [n('zz', 'X', 'open'), n('b', 'B', 'progress'), n('c', 'C', 'waiting'), n('d', 'D', 'done')]).unknown).toBe('zz');
  });
  it('neue Spalte kann Ziel einer gelöschten sein', () => {
    const p = planColumns(cur, [n(null, 'Eingang', 'open'), n('b', 'B', 'progress'), n('c', 'C', 'waiting'), n('d', 'D', 'done')]);
    expect(p.moves).toEqual([{ from: 'a', toIndex: 0 }, { from: 'r', toIndex: 1 }]);
  });
});
