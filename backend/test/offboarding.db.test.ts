/**
 * Offboarding: Freigabe, Vorlage, Live-Inventar (Transponder, Aufgaben, Doku, Vertretung), Übertragen an die Nachfolge,
 * Abschluss nur mit Begründung bei offenen Punkten, Glocke, Aufbewahrung.
 * Reine Prüfungen immer; API-Teil gegen eine echte PostgreSQL (TEST_DB_HOST), sonst übersprungen.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import { allSites } from './siteHelper.js';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { pageOf } from '../src/pageAccess.js';
import { DEFAULT_OFFBOARDING, OFF_PHASES } from '../src/offboardingTemplates.js';
import { offboardingNotices, openCount, purgeOffboardings } from '../src/routes/offboarding.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.firma.de';

describe('Offboarding: Prüfungen', () => {
  it('ordnet die Seite zu', () => {
    expect(pageOf('/api/offboarding/abc/transfer')).toBe('offboarding');
    expect(pageOf('/api/offboarding-template')).toBe('offboarding');
    expect(pageOf('/api/offboardingx')).toBe(null);
  });
  it('Standardvorlage: alle Phasen belegt, nur Werkbank-Links', () => {
    for (const p of OFF_PHASES) expect(DEFAULT_OFFBOARDING.some((s) => s.phase === p)).toBe(true);
    for (const s of DEFAULT_OFFBOARDING) expect(s.link).toMatch(/^(\/[a-z0-9_\-/]*)?$/);
  });
  it('zählt offene Punkte, aktives Konto zählt als einer', () => {
    const empty = { devices: [], transponders: [], tasks: [], recurrences: [], docs: [], vault: { count: 0, items: null }, deputy: [], oncall: [], mentor: [] };
    expect(openCount({ ...empty, account: { state: 'disabled', username: 'x', werkbank_role: null } })).toEqual({ open: {}, open_total: 0 });
    const r = openCount({ ...empty, vault: { count: 2, items: null }, docs: [{ id: '1', title: 'A', review_due: null }], account: { state: 'active', username: 'x', werkbank_role: 'admin' } });
    expect(r).toEqual({ open: { vault: 2, docs: 1, account: 1 }, open_total: 4 });
  });
});

const FRONT = new URL('../../frontend/src/api/offboardingDefaults.ts', import.meta.url);
describe.skipIf(!existsSync(FRONT))('Offboarding: Kopie der Vorlage im Frontend (Demo)', () => {
  it('ist gleich der Vorlage im Backend', () => {
    const body = (f: string | URL) => readFileSync(f, 'utf8').replace(/^\/\*\*[\s\S]*?\*\/\n/, '');
    expect(body(FRONT)).toBe(body(new URL('../src/offboardingTemplates.ts', import.meta.url)));
  });
});

describe.skipIf(!HOST)('API gegen PostgreSQL: Offboarding', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const tag = randomUUID().slice(0, 8);
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const roleOf = { admin: ['werkbank-admin'], gone: ['werkbank-admin'], next: ['werkbank-admin'], lead: ['werkbank-abteilungsleiter'] };
  const token = (who: string, roles: string[]) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: who, name: `Name ${who}`, realm_access: { roles }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${who}`)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (who: keyof typeof roleOf, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(`${who}-${tag}`, roleOf[who])}`, origin: ORIGIN } });
    let body: unknown = null; try { body = res.body ? JSON.parse(res.body) : null; } catch { body = res.body; }
    return { status: res.statusCode, body: body as any };
  };
  const PAGES = ['offboarding', 'aufgaben', 'doku'];
  const setLead = async (want: Record<string, 'read' | 'write'>) => {
    const cur = (await call('admin', 'GET', '/api/admin/roles')).body.grants as { page: string; role: string; level: string }[];
    const keep = cur.filter((g) => !(g.role === 'lead' && PAGES.includes(g.page))).map(({ page, role, level }) => ({ page, role, level }));
    const res = await call('admin', 'PUT', '/api/admin/roles', { grants: [...keep, ...Object.entries(want).map(([page, level]) => ({ page, role: 'lead', level }))] });
    expect(res.status).toBe(200);
  };
  const gone = `sub-gone-${tag}`;
  const next = `sub-next-${tag}`;

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, ...Object.keys(roleOf).map((w) => `sub-${w}-${tag}`));
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000,
      vaultCrypto: createVaultCrypto(null, null, null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true },
    });
    for (const who of ['admin', 'gone', 'next', 'lead'] as const) await call(who, 'GET', '/api/me');
    await new Promise((r) => setTimeout(r, 200));
  });
  afterAll(async () => {
    await setLead({}).catch(() => undefined);
    await app?.close(); await pool?.end();
  });

  it('Inventar, Übertragen, Abschluss mit Begründung', async () => {
    await setLead({});
    expect((await call('lead', 'GET', '/api/offboarding')).status).toBe(403);
    await setLead({ offboarding: 'write' });

    // Was die Person hat: 2 Aufgaben (eine erledigt), ein Dokument (über den Namen ohne Konto), ein Transponder, eine Vertretung nach dem letzten Tag
    // Ausdrücklich die Haupt-Dienststelle: andere Testdateien ändern die Reihenfolge der Dienststellen
    const site_id = (await pool.query<{ id: string }>('SELECT id FROM werkbank.sites WHERE is_main')).rows[0]!.id;
    const t1 = await call('admin', 'POST', '/api/tasks', { title: `Patchday ${tag}`, assignee_subs: [gone], site_id });
    const t2 = await call('admin', 'POST', '/api/tasks', { title: `Erledigt ${tag}`, assignee_subs: [gone], status: 'done' });
    expect([t1.status, t2.status]).toEqual([201, 201]);
    await pool.query(`INSERT INTO docs (kind, title, owner, created_by, updated_by) VALUES ('page', $1, $2, 'x', 'x')`, [`Notfallhandbuch ${tag}`, `Name gone-${tag}`]);
    await pool.query(`INSERT INTO transponders (site_id, number, status, holder, holder_sub, issued_at, created_by, updated_by) VALUES ((SELECT id FROM sites WHERE is_main), $1, 'issued', $2, $3, now(), 'x', 'x')`,
      [`T-${tag}`, `Name gone-${tag}`, gone]);
    await pool.query(`INSERT INTO team_calendar (kind, person_name, start_date, end_date, deputy_name, deputy_sub, created_by, updated_by)
      VALUES ('persoenlich', 'Jemand', '2027-02-01', '2027-02-05', $1, $2, 'x', 'x')`, [`Name gone-${tag}`, gone]);

    // Reihen ohne Ende laufen über den letzten Tag hinaus: eigene und als Vertretung
    await pool.query(`INSERT INTO team_calendar_series (kind, person_name, person_sub, weekdays, start_date, deputy_name, deputy_sub, created_by, updated_by)
      VALUES ('mobil', $1, $2, '{5}', '2026-12-25', '', NULL, 'x', 'x'), ('dienstlich', 'Jemand', NULL, '{3}', '2026-12-25', $1, $2, 'x', 'x')`, [`Name gone-${tag}`, gone]);

    // Nachfolge muss Werkbank-Zugang haben
    expect((await call('lead', 'POST', '/api/offboarding', { person_name: `Name gone-${tag}`, person_sub: gone, last_day: '2027-01-31', successor_sub: 'gibt-es-nicht' })).status).toBe(400);
    const created = await call('lead', 'POST', '/api/offboarding', { person_name: `Name gone-${tag}`, person_sub: gone, person_username: `gone-${tag}`, last_day: '2027-01-31', successor_sub: next, site_id });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect((await call('lead', 'POST', '/api/offboarding', { person_name: 'Doppelt', person_sub: gone, last_day: '2027-01-31', site_id })).status).toBe(409);

    const d = await call('lead', 'GET', `/api/offboarding/${id}`);
    expect(d.status).toBe(200);
    expect(d.body.steps).toHaveLength(DEFAULT_OFFBOARDING.length);
    expect(d.body.successor_name).toBe(`Name next-${tag}`);
    const inv = d.body.inventory;
    expect(inv.tasks.map((t: { title: string }) => t.title)).toEqual([`Patchday ${tag}`]);
    expect(inv.docs.map((x: { title: string }) => x.title)).toEqual([`Notfallhandbuch ${tag}`]);
    expect(inv.transponders).toHaveLength(1);
    expect(inv.deputy.map((x: { recurring: boolean; end_date: string | null }) => [x.recurring, x.end_date])).toEqual([[true, null], [false, '2027-02-05']]);
    expect(inv.oncall).toMatchObject([{ kind: 'mobil', recurring: true, end_date: null }]);
    expect(inv.vault).toEqual({ count: 0, items: null }); // Lead sieht keine Vault-Namen
    expect(inv.account.state).toBe('unknown'); // ohne Keycloak-Verwaltung
    expect(d.body.can).toEqual({ tasks: false, docs: false, account: false });

    // Übertragen nur mit den Seitenrechten
    expect((await call('lead', 'POST', `/api/offboarding/${id}/transfer`, { what: ['tasks'] })).status).toBe(403);
    await setLead({ offboarding: 'write', aufgaben: 'write', doku: 'write' });
    const tr = await call('lead', 'POST', `/api/offboarding/${id}/transfer`, { what: ['tasks', 'recurrences', 'docs'] });
    expect(tr.status).toBe(200);
    expect(tr.body).toEqual({ tasks: 1, recurrences: 0, docs: 1 });
    const task = await call('admin', 'GET', `/api/tasks/${t1.body.id}`);
    expect(task.body.assignees.map((a: { sub: string }) => a.sub)).toEqual([next]);
    expect(task.body.activity.some((a: { field: string; new_value: string }) => a.field === 'assignee' && a.new_value === `Name next-${tag}`)).toBe(true);
    const bell = (await call('next', 'GET', '/api/notifications')).body;
    expect(JSON.stringify(bell)).toContain(`Von Name gone-${tag} übernommen`);

    // Abschließen: Transponder und Vertretung sind noch offen → nur mit Begründung
    const no = await call('lead', 'POST', `/api/offboarding/${id}/status`, { status: 'done' });
    expect(no.status).toBe(409);
    expect(no.body.code ?? no.body.error).toBeTruthy();
    const ok = await call('lead', 'POST', `/api/offboarding/${id}/status`, { status: 'done', close_note: 'Transponder kommt per Post' });
    expect(ok.status).toBe(200);
    const closed = await call('lead', 'GET', `/api/offboarding/${id}`);
    expect(closed.body.status).toBe('done');
    expect(closed.body.inventory).toBe(null);
    expect(closed.body.open_at_close).toMatchObject({ transponders: 1, deputy: 2, oncall: 1 });
    expect((await call('lead', 'POST', `/api/offboarding/${id}/steps`, { phase: 'after', title: 'x', owner: 'it' })).status).toBe(400);

    // Wieder öffnen, Löschen nur Admin
    expect((await call('lead', 'POST', `/api/offboarding/${id}/status`, { status: 'active' })).status).toBe(200);
    expect((await call('lead', 'DELETE', `/api/offboarding/${id}`)).status).toBe(403);

    // Glocke: letzter Tag vorbei → wöchentlicher Hinweis an Admins und an die anlegende Person (nicht Admin)
    await pool.query(`UPDATE offboardings SET last_day = current_date - 1 WHERE id = $1`, [id]);
    await offboardingNotices(pool, `test-${tag}`);
    const n = await pool.query<{ audience: string }>(`SELECT audience FROM notifications WHERE dedupe_key LIKE $1 ORDER BY audience`, [`offboarding:open:${id}:test-${tag}:%`]);
    expect(n.rows.map((r) => r.audience.replace(/:[0-9a-f-]{36}$/, ''))).toEqual(['main', 'site', `user:lead-${tag}`]);

    // Aufbewahrung: abgeschlossen und alt → gelöscht
    await call('admin', 'POST', `/api/offboarding/${id}/status`, { status: 'cancelled' });
    await pool.query(`UPDATE offboardings SET closed_at = now() - interval '500 days' WHERE id = $1`, [id]);
    expect(await purgeOffboardings(pool)).toBeGreaterThanOrEqual(1);
    expect((await call('admin', 'GET', `/api/offboarding/${id}`)).status).toBe(404);
  });

  it('Vorlage anpassen und zurücksetzen', async () => {
    const steps = [{ phase: 'lastday', title: 'Nur ein Schritt', owner: 'uhd', link: '/lager/personen' }];
    expect((await call('admin', 'PUT', '/api/offboarding-template', { steps })).status).toBe(200);
    expect((await call('admin', 'PUT', '/api/offboarding-template', { steps: [{ ...steps[0], link: 'https://example.org' }] })).status).toBe(400);
    const t = await call('admin', 'GET', '/api/offboarding-template');
    expect(t.body).toMatchObject({ custom: true, steps: [{ title: 'Nur ein Schritt' }] });
    const o = await call('admin', 'POST', '/api/offboarding', { person_name: `Ohne Konto ${tag}`, last_day: '2027-03-31' });
    expect((await call('admin', 'GET', `/api/offboarding/${o.body.id}`)).body.steps).toHaveLength(1);
    // Ohne Konto: Aufgaben lassen sich nicht übertragen (keine Nachfolge, kein Konto)
    expect((await call('admin', 'POST', `/api/offboarding/${o.body.id}/transfer`, { what: ['tasks'] })).status).toBe(400);
    expect((await call('admin', 'DELETE', '/api/offboarding-template')).status).toBe(200);
    expect((await call('admin', 'GET', '/api/offboarding-template')).body.custom).toBe(false);
    expect((await call('admin', 'DELETE', `/api/offboarding/${o.body.id}`)).status).toBe(200);
  });
});
