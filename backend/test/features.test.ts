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
    expect(audiencesFor({ role: 'admin', username: 'a', main: true })).toEqual(['admin', 'user:a']);
    expect(audiencesFor({ role: 'uhd', username: 'u', main: true })).toEqual(['user:u']);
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

import { diffTask, dueStep, normalizeLabels, sortBetween, uniqueIds, type TaskRow } from '../src/routes/tasks.js';
import { roleAllowed, uhdAllowed } from '../src/auth.js';
import { pageOf, pagesOf } from '../src/pageAccess.js';

describe('Rollenverwaltung: Seiten', () => {
  it('ordnet Schnittstellen den Seiten zu', () => {
    expect(pageOf('/api/tasks')).toBe('aufgaben');
    expect(pageOf('/api/tasks/abc/comments?x=1')).toBe('aufgaben');
    expect(pageOf('/api/monitors/1/check')).toBe('uptime');
    expect(pageOf('/api/dashboard')).toBe('uptime');
    expect(pageOf('/api/hosts/export.csv')).toBe('server');
    expect(pageOf('/api/subnets')).toBe('server');
    expect(pageOf('/api/stock/articles')).toBe('lager');
    for (const u of ['/api/vault', '/api/audit', '/api/admin/roles', '/api/tasksx', '/api/stockx', '/api/hostsx']) expect(pageOf(u)).toBeNull();
    expect(pageOf('/api/certs')).toBe('zertifikate');
    expect(pageOf('/api/onboarding/abc/steps')).toBe('onboarding');
    expect(pageOf('/api/onboarding-templates/uhd')).toBe('onboarding');
    // Patch-Stand gehört zu „Server & IPs“ (Steckbrief)
    expect(pagesOf('/api/patches/abc')).toEqual(['server']);
    // Sicherheit, SSH, RDP und Vault bleiben ohne Freigabe (nur Admins)
    for (const u of ['/api/security/logins', '/api/access-reviews', '/api/ssh/sessions', '/api/rdp/sessions', '/api/vault/lock', '/api/onboardingx']) expect(pagesOf(u)).toEqual([]);
  });
});

describe('Aufgaben', () => {
  const base: TaskRow = { title: 'A', description: 'x', status: 'open', priority: 'normal', assignees: [], due_date: null,
    host_ids: [], monitor_ids: [], labels: [], ticket: '' };
  it('Verlauf nur für geänderte Felder, Beschreibung ohne Inhalt', () => {
    expect(diffTask(base, { ...base })).toEqual([]);
    const d = diffTask(base, { ...base, status: 'done', description: 'geheim', assignees: [{ sub: 's1', name: 'Ben' }] });
    expect(d).toEqual([
      { field: 'description', old_value: '', new_value: '' },
      { field: 'status', old_value: 'Offen', new_value: 'Erledigt' },
      { field: 'assignee', old_value: '', new_value: 'Ben' },
    ]);
  });
  it('Mehrere Server/Monitore: Verlauf mit allen Namen, Reihenfolge zählt', () => {
    const a = { ...base, host_ids: ['h1'], hosts: [{ id: 'h1', name: 'web01' }] };
    const b = { ...base, host_ids: ['h1', 'h2'], hosts: [{ id: 'h1', name: 'web01' }, { id: 'h2', name: 'web02' }],
      monitor_ids: ['m1'], monitors: [{ id: 'm1', name: 'Intranet' }] };
    expect(diffTask(a, b)).toEqual([
      { field: 'host', old_value: 'web01', new_value: 'web01, web02' },
      { field: 'monitor', old_value: '', new_value: 'Intranet' },
    ]);
    expect(diffTask(b, { ...b, host_ids: ['h2', 'h1'], hosts: [...b.hosts].reverse() })[0]!.new_value).toBe('web02, web01');
    expect(uniqueIds(['A', 'a', 'b'])).toEqual(['a', 'b']);
  });
  it('Mehrere Zuständige: Verlauf mit allen Namen, die Reihenfolge zählt nicht', () => {
    const [ben, eva] = [{ sub: 's1', name: 'Ben' }, { sub: 's2', name: 'Eva' }];
    expect(diffTask({ ...base, assignees: [ben!] }, { ...base, assignees: [ben!, eva!] })).toEqual([{ field: 'assignee', old_value: 'Ben', new_value: 'Ben, Eva' }]);
    expect(diffTask({ ...base, assignees: [ben!, eva!] }, { ...base, assignees: [eva!, ben!] })).toEqual([]);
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
  it('Extern: nur Werkzeuge, eigene Links, Glocke – keine Abteilungs-Links', () => {
    expect(roleAllowed('extern', '/api/tools/access')).toBe(true);
    expect(roleAllowed('extern', '/api/links')).toBe(true);
    expect(roleAllowed('extern', '/api/team-links')).toBe(false);
    expect(roleAllowed('lead', '/api/team-links')).toBe(true);
    for (const u of ['/api/stock/transponders', '/api/docs', '/api/onboarding', '/api/admin/users', '/api/hosts']) expect(roleAllowed('extern', u)).toBe(false);
  });
});

import { keycloakChecks } from '../src/liveChecks.js';
describe('Härtung: Keycloak-Realm-Prüfung', () => {
  it('bewertet sichere und unsichere Einstellungen', () => {
    const good = keycloakChecks({ bruteForceProtected: true, failureFactor: 5, sslRequired: 'external', passwordPolicy: 'length(14) and notUsername(undefined)',
      accessTokenLifespan: 300, ssoSessionIdleTimeout: 1800, eventsEnabled: true, adminEventsEnabled: true, revokeRefreshToken: false, registrationAllowed: true },
    { defaultRoles: ['offline_access'], defaultGroups: [] }, ['werkbank-admin', 'werkbank-uhd']);
    expect(good.filter((c) => c.status === 'fail' || c.status === 'warn')).toEqual([]);
    expect(good.find((c) => c.title.startsWith('Refresh'))?.status).toBe('skip');
    const bad = keycloakChecks({ bruteForceProtected: false, sslRequired: 'none', passwordPolicy: '', accessTokenLifespan: 3600 },
      { defaultRoles: ['werkbank-uhd'], defaultGroups: ['/Werkbank-Admins'] }, ['werkbank-admin', 'werkbank-uhd']);
    expect(bad.filter((c) => c.status === 'fail').map((c) => c.title)).toEqual(['Schutz gegen Kennwortraten', 'HTTPS erzwungen', 'Neue Konten erhalten keine Werkbank-Rechte']);
    expect(keycloakChecks(null, null, [])[0]!.status).toBe('info');
  });
});
