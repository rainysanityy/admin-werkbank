/**
 * Sicherheit über alle Server: Härtungsbericht und Anmeldungen per Agent, Glocke, Zugriffsüberprüfung.
 * Die DB-Tests laufen nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import { DEFAULT_LOGIN_POLICY, outsideHours, parseDays, parseHours, purgeLoginEvents } from '../src/routes/security.js';
import { accessReviewNotice, buildItems, quarterOf } from '../src/routes/accessReviews.js';
import type { AccessSnapshot, KeycloakAdmin } from '../src/keycloakAdmin.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.test';
const tag = `s${Date.now().toString(36)}`;

const u = (id: string, first = '', last = '') => ({ id, username: id, firstName: first, lastName: last, email: `${id}@x.test`, enabled: true });
const snapshot = (extra: ReturnType<typeof u>[] = []): AccessSnapshot => ({
  groups: [
    { path: '/Werkbank-Admins', realmRoles: ['werkbank-admin'], members: [u('11111111-1111-4111-8111-111111111111', 'Anna', 'Admin')] },
    ...(extra.length ? [{ path: '/Werkbank-Abteilungsleiter', realmRoles: ['werkbank-abteilungsleiter'], members: extra }] : []),
    { path: '/IT-Portal-Bearbeiter', realmRoles: ['agent'], members: [u('11111111-1111-4111-8111-111111111111', 'Anna', 'Admin'), u('22222222-2222-4222-8222-222222222222', 'Bert', 'Bearbeiter')] },
    { path: '/KC-Admins', realmRoles: [], kcAdminRoles: ['manage-users'], members: [u('11111111-1111-4111-8111-111111111111', 'Anna', 'Admin')] },
  ],
  // Gruppe mit Keycloak-Adminrecht (clientRoles realm-management) – erscheint als Keycloak-Zugang
  roles: [{ name: 'werkbank-uhd', members: [u('33333333-3333-4333-8333-333333333333', 'Carla', 'Uhd')] }],
  keycloakAdmin: [{ name: 'realm-admin', members: [u('22222222-2222-4222-8222-222222222222', 'Bert', 'Bearbeiter')] }],
  missing: [],
});

describe('Arbeitszeit und Zugriffsliste (ohne DB)', () => {
  it('liest LOGIN_HOURS und LOGIN_WORKDAYS', () => {
    expect(parseHours('06-20')).toEqual([6, 20]);
    expect(() => parseHours('20-06')).toThrow();
    expect(parseDays('1-5')).toEqual([1, 2, 3, 4, 5]);
    expect(parseDays('1-3,6')).toEqual([1, 2, 3, 6]);
    expect(() => parseDays('0-5')).toThrow();
  });
  it('erkennt Anmeldungen außerhalb der Arbeitszeit (Europe/Berlin)', () => {
    const p = DEFAULT_LOGIN_POLICY;
    expect(outsideHours(new Date('2026-12-15T09:00:00Z'), p)).toBe(false); // Di 10:00
    expect(outsideHours(new Date('2026-12-15T02:00:00Z'), p)).toBe(true); // Di 03:00
    expect(outsideHours(new Date('2026-12-15T19:30:00Z'), p)).toBe(true); // Di 20:30
    expect(outsideHours(new Date('2026-12-19T10:00:00Z'), p)).toBe(true); // Sa
  });
  it('fasst Zugänge je Person zusammen', () => {
    const items = buildItems(snapshot());
    expect(items.map((i) => i.username)).toEqual(['11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222']);
    expect(items[0]!.entries.map((e) => e.system)).toEqual(['Werkbank', 'Portal', 'Keycloak']);
    expect(items[0]!.entries[2]).toMatchObject({ access: 'realm-management: manage-users', via: 'über Gruppe /KC-Admins' });
    expect(items[1]!.entries[0]).toMatchObject({ system: 'Werkbank', access: 'Rolle werkbank-uhd' });
    expect(items[2]!.entries.map((e) => e.system)).toEqual(['Portal', 'Keycloak']);
    expect(quarterOf(new Date('2026-12-15T00:00:00Z'))).toBe('2026-Q4');
    expect(quarterOf(new Date('2027-04-01T12:00:00Z'))).toBe('2027-Q2');
  });
});

describe.skipIf(!HOST)('API gegen PostgreSQL: Sicherheit über alle Server', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  let hostId = '';
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const roleOf = { admin: ['werkbank-admin'], lead: ['werkbank-abteilungsleiter'] };
  const token = (who: string, roles: string[]) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: who, name: who, realm_access: { roles }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${who}`)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (who: keyof typeof roleOf, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(`${who}-${tag}`, roleOf[who])}`, origin: ORIGIN } });
    let body: unknown = null; try { body = res.body ? JSON.parse(res.body) : null; } catch { body = res.body; }
    return { status: res.statusCode, body: body as any };
  };
  let extra: ReturnType<typeof u>[] = [];
  const kc = { accessSnapshot: async () => snapshot(extra) } as unknown as KeycloakAdmin;
  // Freigaben über die Rollenverwaltung setzen (leert den 15-s-Cache der Freigaben sofort)
  const NEW_PAGES = ['sicherheit', 'zertifikate', 'onboarding', 'server'];
  const setLead = async (want: Record<string, 'read' | 'write'>) => {
    const cur = (await call('admin', 'GET', '/api/admin/roles')).body.grants as { page: string; role: string; level: string }[];
    const keep = cur.filter((g) => !(g.role === 'lead' && NEW_PAGES.includes(g.page))).map(({ page, role, level }) => ({ page, role, level }));
    const res = await call('admin', 'PUT', '/api/admin/roles', { grants: [...keep, ...Object.entries(want).map(([page, level]) => ({ page, role: 'lead', level }))] });
    expect(res.status).toBe(200);
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    app = await buildApp({
      pool, kc, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000,
      vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      patches: { strictIp: false, staleHours: 48, securityDays: 7 },
      logins: { ...DEFAULT_LOGIN_POLICY, failBurst: 5 },
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true },
    });
    hostId = (await pool.query<{ id: string }>(`INSERT INTO hosts (hostname, ip, os) VALUES ($1, '10.96.1.10', 'Fedora Server 45') RETURNING id`, [`sec-${tag}`])).rows[0]!.id;
    // offene Überprüfungen früherer Läufe schließen
    await pool.query("UPDATE access_reviews SET completed_at = now(), completed_by = 'test' WHERE completed_at IS NULL");
  });
  afterAll(async () => {
    if (hostId) await pool?.query('DELETE FROM hosts WHERE id = $1', [hostId]);
    await app?.close(); await pool?.end();
  });

  it('Agent meldet Härtung und Anmeldungen; Übersicht, Glocke, Doppelte', async () => {
    const t = await call('admin', 'POST', `/api/patches/${hostId}/token`);
    const send = (body: unknown, tok = t.body.token as string) => app.inject({ method: 'POST', url: '/api/agent/security-report', payload: body as object, headers: { authorization: `Bearer ${tok}` } });
    expect((await send({}, 'wbp_falsch')).statusCode).toBe(401);
    expect((await send({ evil: 1 })).statusCode).toBe(400);
    const now = Date.now();
    const logins = [
      ...Array.from({ length: 6 }, (_, i) => ({ at: new Date(now - i * 60_000).toISOString(), kind: 'ssh_fail', user: i % 2 ? 'root' : 'admin', ip: '203.0.113.7' })),
      { at: new Date(now - 30_000).toISOString(), kind: 'sudo_fail', user: 'bob', ip: '' },
      { at: '2026-12-13T02:15:00Z', kind: 'ssh_ok', user: 'marek', ip: '10.1.2.3' },
      { at: new Date(now).toISOString(), kind: 'ssh_fail', user: 'x; rm -rf /', ip: 'kein-ip' },
    ];
    const hardening = { generatedAt: new Date().toISOString(), hostname: `sec-${tag}`, checks: [
      { section: 'SSH', title: 'Root-Login aus', status: 'pass', detail: '' },
      { section: 'SSH', title: 'Nur Schlüssel', status: 'fail', detail: 'PasswordAuthentication yes' },
      { section: 'Zeit', title: 'NTP', status: 'warn', detail: '' } ] };
    const r1 = await send({ agent_version: '1.1.0', hardening, logins });
    expect(r1.statusCode).toBe(200);
    expect(JSON.parse(r1.body)).toMatchObject({ hardening: true, logins: 9 });
    // zweimal dasselbe → keine Doppelten
    expect(JSON.parse((await send({ agent_version: '1.1.0', hardening: null, logins })).body).logins).toBe(0);

    const hosts = await call('admin', 'GET', '/api/security/hosts');
    const h = hosts.body.hosts.find((x: any) => x.host_id === hostId);
    expect(h).toMatchObject({ pass: 1, fail: 1, warn: 1 });
    expect((await call('lead', 'GET', '/api/security/hosts')).status).toBe(403);
    const det = await call('admin', 'GET', `/api/security/hosts/${hostId}/hardening`);
    expect(det.body.checks).toHaveLength(3);

    const ev = await call('admin', 'GET', `/api/security/logins?host=${hostId}&days=30&kind=all`);
    expect(ev.body.events).toHaveLength(9);
    expect(ev.body.events.find((e: any) => e.username === 'marek').offHours).toBe(true);
    expect(ev.body.events.find((e: any) => e.username.startsWith('x')).username).toBe('x??rm?-rf??');
    expect(ev.body.top[0]).toMatchObject({ src_ip: '203.0.113.7', n: 6 });
    expect(ev.body.top[0].users).toEqual(['admin', 'root']);

    const n = await pool.query<{ kind: string }>('SELECT kind FROM notifications WHERE link LIKE $1', [`/sicherheit%${hostId}%`]);
    expect(n.rows.map((x) => x.kind)).toEqual(expect.arrayContaining(['hardening.host', 'login.burst', 'login.sudo', 'login.offhours']));
    expect(n.rows.filter((x) => x.kind === 'login.burst')).toHaveLength(1);

    await pool.query("INSERT INTO login_events (host_id, at, kind, username, fp) VALUES ($1, now() - interval '400 days', 'ssh_ok', 'alt', '\\x00112233445566778899aabbccddeeff')", [hostId]);
    expect(await purgeLoginEvents(pool, 180)).toBeGreaterThanOrEqual(1);
  });

  it('Zugriffsüberprüfung: anlegen, entscheiden, erst vollständig abschließen', async () => {
    await pool.query('DELETE FROM notifications WHERE dedupe_key = $1', [`access-review:${quarterOf()}`]);
    expect((await call('lead', 'GET', '/api/access-reviews')).status).toBe(403);
    const c = await call('admin', 'POST', '/api/access-reviews');
    expect(c.status).toBe(200);
    expect((await call('admin', 'POST', '/api/access-reviews')).status).toBe(409);
    const list = await call('admin', 'GET', '/api/access-reviews');
    expect(list.body.due).toBe(false);
    const r = await call('admin', 'GET', `/api/access-reviews/${c.body.id}`);
    expect(r.body.items).toHaveLength(3);
    expect(r.body.sources.pageGrants.length).toBeGreaterThan(0);
    const keys: string[] = r.body.items.map((i: any) => i.key);
    expect((await call('admin', 'PUT', `/api/access-reviews/${c.body.id}/items/${keys[0]}`, { decision: 'keep' })).status).toBe(200);
    expect((await call('admin', 'PUT', `/api/access-reviews/${c.body.id}/items/${keys[1]}`, { decision: 'wegdamit' })).status).toBe(400);
    const inc = await call('admin', 'POST', `/api/access-reviews/${c.body.id}/complete`);
    expect(inc.status).toBe(409);
    expect(inc.body.message).toMatch(/2 Personen/);
    await call('admin', 'PUT', `/api/access-reviews/${c.body.id}/items/${keys[1]}`, { decision: 'keep' });
    await call('admin', 'PUT', `/api/access-reviews/${c.body.id}/items/${keys[2]}`, { decision: 'remove', comment: 'Wechsel in andere Abteilung' });
    const done = await call('admin', 'POST', `/api/access-reviews/${c.body.id}/complete`);
    expect(done.body).toMatchObject({ ok: true, removals: 1 });
    expect((await call('admin', 'PUT', `/api/access-reviews/${c.body.id}/items/${keys[0]}`, { decision: 'remove' })).status).toBe(409);
    const audit = await pool.query("SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id", [c.body.id]);
    expect(audit.rows.map((x) => x.action)).toEqual(expect.arrayContaining(['access_review.create', 'access_review.decide', 'access_review.complete']));
    // Quartal hat eine Überprüfung → keine Erinnerung
    await accessReviewNotice(pool);
    expect((await pool.query('SELECT 1 FROM notifications WHERE dedupe_key = $1', [`access-review:${quarterOf()}`])).rowCount).toBe(0);
  });

  it('Rollenfreigaben: Sicherheit, Zertifikats-Ablauf, Onboarding (Standard aus, Lesen, Bearbeiten)', async () => {
    await setLead({});
    // nach Migration 035 ist nichts freigegeben: wie bisher nur Admins
    for (const url of ['/api/security/hosts', '/api/access-reviews', '/api/certs', '/api/onboarding', '/api/onboarding-templates', '/api/patches']) {
      expect((await call('lead', 'GET', url)).body.error).toBe('page_not_granted');
    }
    // Lesen
    await setLead({ sicherheit: 'read', zertifikate: 'read', onboarding: 'read' });
    for (const url of ['/api/security/hosts', '/api/security/logins?days=7', '/api/access-reviews', '/api/certs', '/api/onboarding', '/api/onboarding-templates', '/api/patches']) {
      expect((await call('lead', 'GET', url)).status, url).toBe(200);
    }
    expect((await call('lead', 'POST', '/api/access-reviews')).body.error).toBe('read_only');
    expect((await call('lead', 'POST', '/api/onboarding', { person_name: 'Neu', role: 'uhd', start_date: '2027-01-04' })).body.error).toBe('read_only');
    // SSH/RDP-Sitzungen und Vault bleiben Admin
    for (const url of ['/api/ssh/sessions', '/api/rdp/sessions', '/api/vault/lock']) expect((await call('lead', 'GET', url)).status, url).toBe(403);

    // Bearbeiten: Zugriffsprüfung anlegen und entscheiden – nie über den eigenen Zugriff
    await setLead({ sicherheit: 'write', zertifikate: 'read', onboarding: 'write' });
    extra = [{ ...u('44444444-4444-4444-8444-444444444444', 'Lea', 'Leitung'), username: `lead-${tag}` }];
    const c = await call('lead', 'POST', '/api/access-reviews');
    expect(c.status).toBe(200);
    const items = (await call('lead', 'GET', `/api/access-reviews/${c.body.id}`)).body.items as { key: string; username: string }[];
    const own = items.find((i) => i.username === `lead-${tag}`)!;
    const other = items.find((i) => i.username !== `lead-${tag}`)!;
    expect((await call('lead', 'PUT', `/api/access-reviews/${c.body.id}/items/${own.key}`, { decision: 'keep' })).body.error).toBe('review_self');
    expect((await call('lead', 'PUT', `/api/access-reviews/${c.body.id}/items/${other.key}`, { decision: 'keep' })).status).toBe(200);
    expect((await call('admin', 'PUT', `/api/access-reviews/${c.body.id}/items/${own.key}`, { decision: 'keep' })).status).toBe(200);
    await pool.query("UPDATE access_reviews SET completed_at = now(), completed_by = 'test' WHERE id = $1", [c.body.id]);
    extra = [];

    // Onboarding: anlegen ja, löschen bleibt Admin
    const o = await call('lead', 'POST', '/api/onboarding', { person_name: `Neu ${tag}`, role: 'uhd', start_date: '2027-01-04' });
    expect(o.status).toBe(201);
    expect((await call('lead', 'DELETE', `/api/onboarding/${o.body.id}`)).body.error).toBe('admin_only');
    expect((await call('admin', 'DELETE', `/api/onboarding/${o.body.id}`)).status).toBe(200);
    await setLead({});
  });
});
