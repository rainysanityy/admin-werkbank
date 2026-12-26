import { describe, expect, it } from 'vitest';
import type { HoneypotServer } from '../src/api/types';
import { buckets } from '../src/pages/honeypot/HitsChart';
import { fileState, loginsWatched } from '../src/pages/honeypot/shared';

const now = new Date(2026, 11, 26, 12);
describe('Honeypot: Verlauf', () => {
  it('teilt je nach Zeitraum in Tage, Wochen und Monate, ohne Lücken und ohne Treffer zu verlieren', () => {
    const daily = [{ day: '2026-10-05', kind: 'file' as const, n: 2 }, { day: '2026-12-20', kind: 'vault' as const, n: 1 }, { day: '2026-12-26', kind: 'ssh_user' as const, n: 4 }];
    const sum = (days: number, d = daily) => buckets(d, days, now).reduce((a, b) => a + b.total, 0);
    expect(buckets([], 7, now)).toHaveLength(8);
    expect(buckets(daily, 7, now).at(-1)).toMatchObject({ key: '2026-12-26', total: 4 });
    expect(sum(7)).toBe(5);
    expect(sum(90)).toBe(7);
    expect(sum(365)).toBe(7);
    expect(sum(3650)).toBe(7);
    expect(buckets(daily, 90, now).every((b) => new Date(`${b.key}T00:00:00`).getDay() === 1)).toBe(true);
    expect(buckets(daily, 365, now)).toHaveLength(13);
  });
});

describe('Honeypot: Zustand je Server', () => {
  const s: HoneypotServer = { host_id: 'h', hostname: 'srv', ip: '10.0.0.1', site_name: '', agent: true, last_seen_at: new Date().toISOString(), agent_version: '1.4.0', pkg_manager: 'dnf',
    report_at: new Date().toISOString(), file_status: 'pass', file_detail: '', hits30: 0, last_hit: null };
  it('nennt nur aktiv, was Agent und Bericht belegen', () => {
    expect(fileState(s).key).toBe('ok');
    for (const o of [{ last_seen_at: null }, { last_seen_at: '2020-01-01T00:00:00Z' }, { agent_version: '1.3.0' }, { report_at: null }, { file_status: null }, { file_status: 'warn' as const }, { file_status: 'fail' as const }]) expect(fileState({ ...s, ...o }).key, JSON.stringify(o)).toBe('todo');
    expect(fileState({ ...s, file_status: 'skip' }).key).toBe('off');
    expect(fileState({ ...s, agent: false }).key).toBe('none');
    expect(fileState({ ...s, pkg_manager: 'windows' }).key).toBe('none');
    expect([loginsWatched(s), loginsWatched({ ...s, agent_version: '1.0.0' }), loginsWatched({ ...s, pkg_manager: 'windows' })]).toEqual([true, false, false]);
  });
});
