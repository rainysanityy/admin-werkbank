import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readHardeningReport, summarize } from '../src/routes/hardening.js';
import { audiencesFor } from '../src/notify.js';
import { accessFromGroups, temporaryPassword } from '../src/keycloakAdmin.js';

describe('Härtungsübersicht', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-hard-'));
  it('liest einen gültigen Bericht und zählt', async () => {
    const f = join(dir, 'ok.json');
    writeFileSync(f, JSON.stringify({ generatedAt: '2026-12-13T10:00:00+01:00', hostname: 'srv', checks: [
      { section: 'SSH', title: 'Root-Login', status: 'pass', detail: '' },
      { section: 'SSH', title: 'Passwort', status: 'fail', detail: 'an' },
      { section: 'Betrieb', title: 'Platte', status: 'warn', detail: '85 %' },
      { section: 'Betrieb', title: 'Info', status: 'info', detail: '' },
    ] }));
    const r = await readHardeningReport(f);
    expect(r?.hostname).toBe('srv');
    expect(summarize(r!.checks)).toMatchObject({ pass: 1, fail: 1, warn: 1, info: 1, score: 33 });
  });
  it('fehlende, kaputte oder falsche Berichte → null', async () => {
    expect(await readHardeningReport(join(dir, 'fehlt.json'))).toBeNull();
    writeFileSync(join(dir, 'kaputt.json'), '{nope');
    expect(await readHardeningReport(join(dir, 'kaputt.json'))).toBeNull();
    writeFileSync(join(dir, 'falsch.json'), JSON.stringify({ generatedAt: 'x', checks: [{ section: 'a', title: 'b', status: 'boom' }] }));
    expect(await readHardeningReport(join(dir, 'falsch.json'))).toBeNull();
    expect(summarize([]).score).toBeNull();
  });
});

describe('Glocke', () => {
  it('Zielgruppen je Rolle', () => {
    expect(audiencesFor({ role: 'admin', username: 'a' })).toEqual(['admin', 'stock', 'user:a']);
    expect(audiencesFor({ role: 'uhd', username: 'u' })).toEqual(['stock', 'user:u']);
  });
});

describe('Nutzerverwaltung', () => {
  it('Zugang aus Gruppen: Admin gewinnt', () => {
    const admins = new Set(['a', 'b']); const uhd = new Set(['b', 'c']);
    expect(accessFromGroups('a', admins, uhd)).toBe('admin');
    expect(accessFromGroups('b', admins, uhd)).toBe('admin');
    expect(accessFromGroups('c', admins, uhd)).toBe('uhd');
    expect(accessFromGroups('d', admins, uhd)).toBe('none');
  });
  it('temporäres Kennwort: lang und gemischt', () => {
    const pw = temporaryPassword();
    expect(pw.length).toBeGreaterThanOrEqual(16);
    expect(/[a-z]/.test(pw) && /[A-Z]/.test(pw) && /[0-9]/.test(pw)).toBe(true);
    expect(temporaryPassword()).not.toBe(pw);
  });
});
