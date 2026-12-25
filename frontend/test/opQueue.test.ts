import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpQueue, type Op, type QueueState } from '../src/pages/tools/opQueue';

interface E { id: string; v?: string }
const put = (id: string, v = ''): Op<E> => ({ op: 'put', el: { id, v } });
const http = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

/** Server, der sich das Gespeicherte merkt */
function setup(fail: (ops: Op<E>[], call: number) => unknown = () => null) {
  const saved = new Map<string, string>();
  const calls: string[][] = [];
  let state: QueueState = { unsaved: 0, retrying: false, rejected: 0, error: null };
  const q = new OpQueue<E>(async (ops) => {
    calls.push(ops.map((o) => (o.op === 'put' ? o.el.id : o.id)));
    await new Promise((r) => setTimeout(r, 10));
    const e = fail(ops, calls.length);
    if (e) throw e;
    for (const o of ops) if (o.op === 'put') saved.set(o.el.id, o.el.v ?? ''); else saved.delete(o.id);
  }, (s) => { state = s; });
  return { q, saved, calls, state: () => state };
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('Whiteboard-Warteschlange', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('bündelt und behält je Element die jüngste Änderung', async () => {
    const t = setup();
    t.q.push(put('a', '1')); t.q.push(put('b', '1')); t.q.push(put('a', '2'));
    await wait(200);
    expect(t.calls).toEqual([['b', 'a']]);
    expect(t.saved.get('a')).toBe('2');
    expect(t.state()).toMatchObject({ unsaved: 0, retrying: false, rejected: 0 });
  });

  it.each([['Netzfehler', new TypeError('Failed to fetch')], ['503', http(503)], ['429', http(429)], ['401', http(401)]])('%s: meldet und holt nach, neuere Änderung gewinnt', async (_n, err) => {
    let down = true;
    const t = setup(() => (down ? err : null));
    t.q.push(put('a', '1')); t.q.push(put('b', '1'));
    await wait(200);
    expect(t.state()).toMatchObject({ unsaved: 2, retrying: true });
    expect(t.q.unsavedIds()).toEqual(new Set(['a', 'b']));
    t.q.push(put('a', '2'));
    await wait(500);
    expect(t.calls).toHaveLength(1); // nicht bei jeder Änderung neu anfragen
    down = false;
    await wait(2_000);
    expect(Object.fromEntries(t.saved)).toEqual({ a: '2', b: '1' });
    expect(t.state()).toMatchObject({ unsaved: 0, retrying: false });
  });

  it('eine abgelehnte Änderung hält die übrigen nicht auf und bleibt gemeldet', async () => {
    const t = setup((ops) => (ops.some((o) => o.op === 'put' && o.el.v === 'riesig') ? http(413) : null));
    t.q.push(put('a')); t.q.push(put('x', 'riesig')); t.q.push(put('b'));
    await wait(500);
    expect([...t.saved.keys()]).toEqual(['a', 'b']);
    expect(t.state()).toMatchObject({ unsaved: 1, rejected: 1, retrying: false });
    t.q.push(put('c')); await wait(200);
    expect(t.state()).toMatchObject({ rejected: 1 });
    expect(t.state().error).toBeTruthy();
    t.q.push(put('x', 'klein')); await wait(200);
    expect(t.saved.get('x')).toBe('klein');
    expect(t.state()).toMatchObject({ unsaved: 0, rejected: 0, error: null });
  });

  it('Tafel gelöscht: nicht hundertfach einzeln nachfragen', async () => {
    const t = setup(() => http(404));
    for (let i = 0; i < 50; i++) t.q.push(put(`e${i}`));
    await wait(1_000);
    expect(t.calls).toHaveLength(1);
    expect(t.state().rejected).toBe(50);
  });

  it('Änderung während des Sendens geht nicht verloren', async () => {
    const t = setup();
    t.q.push(put('a', '1')); await wait(125);
    t.q.push(put('a', '2')); await wait(300);
    expect(t.saved.get('a')).toBe('2');
  });

  it('teilt nach Anzahl und Größe', async () => {
    const t = setup();
    for (let i = 0; i < 250; i++) t.q.push(put(`e${i}`));
    await wait(500);
    expect(t.calls.map((c) => c.length)).toEqual([200, 50]);
    const b = setup();
    for (let i = 0; i < 4; i++) b.q.push(put(`g${i}`, 'ä'.repeat(100_000))); // 200 KB in UTF-8
    await wait(500);
    expect(b.calls.map((c) => c.length)).toEqual([2, 2]);
  });
});
