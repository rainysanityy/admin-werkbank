import { describe, expect, it } from 'vitest';
import { checkpointMac, rowHash, tsV1, verifyRows, type Anchor, type ChainRow } from '../src/auditChain.js';

const KEY = { id: 'a1', key: Buffer.alloc(32, 3) };

function chain(n: number, prev = 'GENESIS', startId = 1): ChainRow[] {
  const rows: ChainRow[] = [];
  for (let i = 0; i < n; i++) {
    const r: ChainRow = { id: String(startId + i), chain_v: 2, prev_hash: prev, row_hash: null, ts_v2: `2026-12-14T09:0${i % 10}:00.12${i % 10}000Z`,
      request_id: `req-${i}`, actor_sub: 'sub-a', actor_name: 'Anna | Admin;', action: 'task.create', entity_type: 'task', entity_id: `t${i}`,
      outcome: 'success', client_ip: '10.0.0.5/32', details: `{"n": ${i}, "text": "äöü 🙂"}` };
    r.row_hash = rowHash(r);
    prev = r.row_hash;
    rows.push(r);
  }
  return rows;
}
const cp = (r: ChainRow, id = '1'): Anchor => {
  const a = { last_id: r.id, last_hash: r.row_hash!, entries: '5', signed_at: '2026-12-14T10:00:00.000Z' };
  return { id, kind: 'checkpoint', ...a, mac: checkpointMac(KEY.key, a), key_id: KEY.id };
};

describe('Protokoll-Hashkette', () => {
  it('v1-Zeitformat wie PostgreSQL (DateStyle ISO)', () => {
    expect(tsV1('2026-12-14T09:21:31.120000Z')).toBe('2026-12-14 09:21:31.12');
    expect(tsV1('2026-12-14T09:21:31.000000Z')).toBe('2026-12-14 09:21:31');
  });

  it('intakte Kette mit gültigem Checkpoint', () => {
    const rows = chain(5);
    const r = verifyRows(rows, [cp(rows[4]!)], KEY);
    expect(r).toMatchObject({ ok: true, entries: 5, start: 'GENESIS', head: { id: '5' } });
    expect(r.checkpoints.verified).toBe(1);
  });

  it('erkennt geänderte Inhalte (auch Felder, die v1 nicht abdeckte)', () => {
    const rows = chain(5);
    rows[2]!.client_ip = '10.9.9.9/32';
    const r = verifyRows(rows, [], null);
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatchObject({ id: '3', kind: 'inhalt' });
  });

  it('erkennt gelöschte Einträge in der Mitte', () => {
    const rows = chain(5);
    rows.splice(2, 1);
    expect(verifyRows(rows, [], null).problems.map((p) => p.kind)).toContain('luecke');
  });

  it('erkennt eingeschobene Einträge (Gabel)', () => {
    const rows = chain(3);
    const fake = { ...rows[2]!, id: '99', entity_id: 'x' };
    fake.row_hash = rowHash(fake);
    expect(verifyRows([...rows, fake], [], null).problems.map((p) => p.kind)).toContain('gabel');
  });

  it('erkennt ein abgeschnittenes Ende über den Checkpoint', () => {
    const rows = chain(5);
    const r = verifyRows(rows.slice(0, 3), [cp(rows[4]!)], KEY);
    expect(r.ok).toBe(false);
    expect(r.problems[0]!.kind).toBe('checkpoint');
  });

  it('erkennt eine komplett neu berechnete Kette (Checkpoint passt nicht mehr) und gefälschte Signaturen', () => {
    const rows = chain(5);
    const anchor = cp(rows[4]!);
    const rebuilt = chain(5); rebuilt[1]!.actor_name = 'Mallory';
    let prev = 'GENESIS';
    for (const r of rebuilt) { r.prev_hash = prev; r.row_hash = rowHash(r); prev = r.row_hash; }
    expect(verifyRows(rebuilt, [anchor], KEY).ok).toBe(false);
    const forged = { ...cp(rebuilt[4]!), mac: 'f'.repeat(64) };
    expect(verifyRows(rebuilt, [forged], KEY).problems[0]!.text).toContain('Signatur ungültig');
  });

  it('Aufbewahrung: Anfang nach Löschung über den Anker gültig', () => {
    const all = chain(6);
    const kept = all.slice(3);
    const retention: Anchor = { id: '1', kind: 'retention', last_id: '3', last_hash: all[2]!.row_hash!, entries: '3', signed_at: null, mac: null, key_id: null };
    expect(verifyRows(kept, [retention], null)).toMatchObject({ ok: true, start: 'aufbewahrung' });
    expect(verifyRows(kept, [], null).ok).toBe(false);
  });
});
