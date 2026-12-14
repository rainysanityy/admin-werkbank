/**
 * Nutzer anlegen: Keycloak-Admin-API als Attrappe (fetchImpl), Datenbank als Attrappe (nur Audit).
 * Prüft Validierung, Pflichtaktionen, Gruppenvergabe, Gegenprobe der effektiven Rollen und Protokoll.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { KeycloakAdmin } from '../src/keycloakAdmin.js';

const ORIGIN = 'https://werkbank.example.local';
const NEW_ID = '11111111-2222-4333-8444-555555555555';
const GID = { admin: 'aaaaaaaa-0000-4000-8000-000000000001', uhd: 'aaaaaaaa-0000-4000-8000-000000000002' };

interface Req { method: string; path: string; body: unknown }

function fakeKeycloak(opts: { defaultLeak?: boolean; conflict?: boolean; viewRealm?: boolean } = {}) {
  const calls: Req[] = [];
  const groups = new Set<string>();
  const json = (v: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } });
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (url.pathname.endsWith('/protocol/openid-connect/token')) return json({ access_token: 't', expires_in: 300 });
    const path = url.pathname.replace('/auth/admin/realms/itportal', '') + url.search;
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === 'POST' && path === '/users') {
      if (opts.conflict) return json({ errorMessage: 'User exists with same username' }, 409);
      return new Response(null, { status: 201, headers: { location: `https://kc/auth/admin/realms/itportal/users/${NEW_ID}` } });
    }
    if (path.startsWith('/group-by-path/Werkbank-Admins')) return json({ id: GID.admin, name: 'Werkbank-Admins', path: '/Werkbank-Admins' });
    if (path.startsWith('/group-by-path/Werkbank-UHD')) return json({ id: GID.uhd, name: 'Werkbank-UHD', path: '/Werkbank-UHD' });
    if (method === 'PUT' && path.startsWith(`/users/${NEW_ID}/groups/`)) { groups.add(path.split('/').pop()!); return new Response(null, { status: 204 }); }
    if (path === `/users/${NEW_ID}/groups`) return json([...groups].map((g) => (g === GID.admin ? { id: g, name: 'Werkbank-Admins', path: '/Werkbank-Admins' } : { id: g, name: 'Werkbank-UHD', path: '/Werkbank-UHD' })));
    if (path === `/users/${NEW_ID}/role-mappings/realm/composite`) {
      const r = [{ name: 'default-roles-itportal' }, { name: 'offline_access' }];
      if (groups.has(GID.admin)) r.push({ name: 'werkbank-admin' });
      if (groups.has(GID.uhd)) r.push({ name: 'werkbank-uhd' });
      if (opts.defaultLeak) r.push({ name: 'werkbank-uhd' });
      return json(r);
    }
    if (path === '') return opts.viewRealm === false ? json({}, 403) : json({ realm: 'itportal', registrationAllowed: true, defaultRole: { name: 'default-roles-itportal' } });
    if (path === '/roles/default-roles-itportal/composites/realm') return json(opts.defaultLeak ? [{ name: 'offline_access' }, { name: 'werkbank-uhd' }] : [{ name: 'offline_access' }]);
    if (path === '/default-groups') return json([]);
    return json({ error: 'unexpected' }, 500);
  }) as typeof fetch;
  return { calls, impl };
}

describe('Nutzer anlegen', () => {
  let key: KeyLike;
  let jwks: ReturnType<typeof createLocalJWKSet>;
  const audits: unknown[][] = [];
  const pool = { query: async (sql: string, params?: unknown[]) => { if (sql.includes('INSERT INTO audit_log')) audits.push(params ?? []); return { rows: [], rowCount: 0 }; } } as unknown as pg.Pool;
  const apps: FastifyInstance[] = [];
  const build = async (kcOpts: Parameters<typeof fakeKeycloak>[0] = {}) => {
    const kc = fakeKeycloak(kcOpts);
    const app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, null, null),
      kc: new KeycloakAdmin({ baseUrl: 'http://keycloak:8080/auth', realm: 'itportal', clientId: 'werkbank-admin-api', clientSecret: 'x'.repeat(32), fetchImpl: kc.impl }),
      auth: { issuer: 'https://kc/realms/itportal', audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks, requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true },
    });
    apps.push(app);
    return { app, calls: kc.calls };
  };
  const token = (roles = ['werkbank-admin']) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: 'anna', name: 'Anna Admin', realm_access: { roles }, amr: ['pwd', 'otp'], sid: 's1' })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer('https://kc/realms/itportal').setAudience('werkbank-api').setSubject('sub-anna')
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const post = async (app: FastifyInstance, payload: unknown, roles?: string[]) => {
    const r = await app.inject({ method: 'POST', url: '/api/admin/users', payload: payload as object, headers: { authorization: `Bearer ${await token(roles)}`, origin: ORIGIN } });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    jwks = createLocalJWKSet({ keys: [jwk] });
  });
  afterAll(async () => { for (const a of apps) await a.close(); });

  it('ohne Zugang: nur Kennwortwechsel, keine Gruppe, temporäres Kennwort einmal', async () => {
    const { app, calls } = await build();
    const r = await post(app, { username: ' Max.Muster ', firstName: 'Max', lastName: 'Muster', email: 'Max@Firma.de' });
    expect(r.status).toBe(201);
    expect(r.body.access).toBe('none');
    expect(r.body.unexpected).toEqual([]);
    expect(r.body.temporaryPassword).toMatch(/^.{16}$/);
    const create = calls.find((c) => c.method === 'POST' && c.path === '/users')!.body as Record<string, unknown>;
    expect(create).toMatchObject({ username: 'max.muster', email: 'max@firma.de', enabled: true, requiredActions: ['UPDATE_PASSWORD'] });
    expect((create.credentials as { temporary: boolean }[])[0]!.temporary).toBe(true);
    expect(calls.some((c) => c.method === 'PUT' && c.path.includes('/groups/'))).toBe(false);
    const audit = audits.at(-1)!;
    expect(audit[3]).toBe('user.create');
    expect(audit[6]).toBe('success');
    expect(String(audit[8])).not.toContain(r.body.temporaryPassword);
  });

  it('mit UHD: Gruppe + TOTP-Pflicht, Gegenprobe ohne Abweichung', async () => {
    const { app, calls } = await build();
    const r = await post(app, { username: 'uhd.neu', firstName: 'Uta', lastName: 'Neu', access: 'uhd' });
    expect(r.status).toBe(201);
    expect(r.body.unexpected).toEqual([]);
    expect(calls.some((c) => c.method === 'PUT' && c.path === `/users/${NEW_ID}/groups/${GID.uhd}`)).toBe(true);
    expect((calls.find((c) => c.path === '/users')!.body as { requiredActions: string[] }).requiredActions).toEqual(['UPDATE_PASSWORD', 'CONFIGURE_TOTP']);
  });

  it('meldet, wenn der Realm neuen Konten automatisch Werkbank-Rechte gibt', async () => {
    const { app } = await build({ defaultLeak: true });
    const r = await post(app, { username: 'leck', firstName: 'L', lastName: 'K' });
    expect(r.body.unexpected).toEqual(['werkbank-uhd']);
    expect(audits.at(-1)![6]).toBe('failure');
    const reg = await app.inject({ method: 'GET', url: '/api/admin/users/registration', headers: { authorization: `Bearer ${await token()}`, origin: ORIGIN } });
    expect(JSON.parse(reg.body)).toEqual({ checked: true, registrationAllowed: true, leaks: ['werkbank-uhd'] });
  });

  it('ohne view-realm: Prüfung nicht möglich, aber kein Fehler', async () => {
    const { app } = await build({ viewRealm: false });
    const reg = await app.inject({ method: 'GET', url: '/api/admin/users/registration', headers: { authorization: `Bearer ${await token()}`, origin: ORIGIN } });
    expect(JSON.parse(reg.body)).toMatchObject({ checked: false });
  });

  it('Validierung, Konflikt, UHD darf nicht', async () => {
    const { app } = await build({ conflict: true });
    expect((await post(app, { username: 'ä', firstName: 'A', lastName: 'B' })).status).toBe(400);
    expect((await post(app, { username: 'ok.name', firstName: '', lastName: 'B' })).status).toBe(400);
    expect((await post(app, { username: 'ok.name', firstName: 'A', lastName: 'B', email: 'kein-mail' })).status).toBe(400);
    expect((await post(app, { username: 'ok.name', firstName: 'A', lastName: 'B', access: 'root' })).status).toBe(400);
    const dup = await post(app, { username: 'ok.name', firstName: 'A', lastName: 'B' });
    expect(dup.status).toBe(409);
    expect((await post(app, { username: 'x.y', firstName: 'A', lastName: 'B' }, ['werkbank-uhd'])).status).toBe(403);
  });
});
