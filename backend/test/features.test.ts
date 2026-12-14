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
      { section: 'Boot', title: 'GRUB-Passwort', status: 'skip', detail: 'nicht umgesetzt, weil …' },
    ] }));
    const r = await readHardeningReport(f);
    expect(r?.hostname).toBe('srv');
    expect(summarize(r!.checks)).toMatchObject({ pass: 1, fail: 1, warn: 1, info: 1, skip: 1, score: 33 }); // skip zählt nicht in den Erfüllungsgrad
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

import { diffTask, dueStep, normalizeLabels, sortBetween, type TaskRow } from '../src/routes/tasks.js';
import { roleAllowed, uhdAllowed } from '../src/auth.js';

describe('Aufgaben', () => {
  const base: TaskRow = { title: 'A', description: 'x', status: 'open', priority: 'normal', assignee_sub: null, assignee_name: '', due_date: null,
    host_id: null, monitor_id: null, labels: [], ticket: '' };
  it('Verlauf nur für geänderte Felder, Beschreibung ohne Inhalt', () => {
    expect(diffTask(base, { ...base })).toEqual([]);
    const d = diffTask(base, { ...base, status: 'done', description: 'geheim', assignee_sub: 's1', assignee_name: 'Ben' });
    expect(d).toEqual([
      { field: 'description', old_value: '', new_value: '' },
      { field: 'status', old_value: 'Offen', new_value: 'Erledigt' },
      { field: 'assignee', old_value: '', new_value: 'Ben' },
    ]);
  });
  it('Sortierwerte und Fälligkeitsstufen', () => {
    expect(sortBetween(null, null)).toBe(1024);
    expect(sortBetween(null, 10)).toBe(-1014);
    expect(sortBetween(10, null)).toBe(1034);
    expect(sortBetween(10, 20)).toBe(15);
    expect([dueStep(-2), dueStep(0), dueStep(1), dueStep(5)]).toEqual(['overdue', 'today', 'tomorrow', null]);
  });
  it('Schlagworte ohne Dubletten', () => {
    expect(normalizeLabels(['Backup', 'backup', 'DNS'])).toEqual(['Backup', 'DNS']);
  });
  it('UHD hat keinen Zugriff auf Aufgaben', () => {
    expect(uhdAllowed('/api/tasks')).toBe(false);
    expect(uhdAllowed('/api/tasks/people')).toBe(false);
    // Abteilungsleiter: nur Start, Links, Glocke, Werkzeuge (deren Freigabe prüft routes/tools.ts)
    expect(roleAllowed('lead', '/api/tools/access')).toBe(true);
    expect(roleAllowed('lead', '/api/home')).toBe(true);
    for (const u of ['/api/stock/articles', '/api/tasks', '/api/vault', '/api/audit', '/api/admin/users', '/api/monitors']) expect(roleAllowed('lead', u)).toBe(false);
  });
});
