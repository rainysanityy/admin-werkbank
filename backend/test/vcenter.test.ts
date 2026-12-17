/**
 * vCenter-Zugang über den vCenter-Bastion: Vergabe/Entzug in der Nutzerverwaltung (Gruppe /vCenter-Admins),
 * Kopplung an den Werkbank-Zugang und Einstieg in der Navigation (/api/me → vcenterUrl).
 * Keycloak-Admin-API als Attrappe mit Gruppenmitgliedschaften im Speicher.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { KeycloakAdmin } from '../src/keycloakAdmin.js';

const ORIGIN = 'https://werkbank.example.local';
const VC_URL = 'https://bastion.mgmt.example.local/';
const ANNA = '11111111-1111-4111-8111-111111111111';
const UWE = '22222222-2222-4222-8222-222222222222';
const PETRA = '33333333-3333-4333-8333-333333333333';
const G: Record<string, string> = {
  '/Werkbank-Admins': 'aaaaaaaa-0000-4000-8000-000000000001',
  '/Werkbank-UHD': 'aaaaaaaa-0000-4000-8000-000000000002',
  '/vCenter-Admins': 'aaaaaaaa-0000-4000-8000-000000000009',
};

interface Call { method: string; path: string; body: unknown }

function fakeKeycloak(opts: { vcenterGroup?: boolean } = {}) {
  const calls: Call[] = [];
  const members = new Map<string, Set<string>>([[G['/Werkbank-Admins']!, new Set([ANNA])], [G['/Werkbank-UHD']!, new Set([UWE])], [G['/vCenter-Admins']!, new Set()]]);
  const required = new Map<string, string[]>();
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (url.pathname.endsWith('/protocol/openid-connect/token')) return json({ access_token: 't', expires_in: 300 });
    const path = decodeURIComponent(url.pathname.replace('/auth/admin/realms/itportal', ''));
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/group-by-path(\/.+)$/))) {
      if (m[1] === '/vCenter-Admins' && opts.vcenterGroup === false) return json({ error: 'not found' }, 404);
      return G[m[1]!] ? json({ id: G[m[1]!], name: m[1]!.slice(1), path: m[1] }) : json({}, 404);
    }
    if ((m = path.match(/^\/groups\/([0-9a-f-]+)\/members$/))) return json([...(members.get(m[1]!) ?? [])].map((id) => ({ id, username: id.slice(0, 4), enabled: true })));
    if ((m = path.match(/^\/users\/([0-9a-f-]+)\/groups\/([0-9a-f-]+)$/))) {
      if (method === 'PUT') members.get(m[2]!)!.add(m[1]!);
      if (method === 'DELETE') members.get(m[2]!)!.delete(m[1]!);
      return new Response(null, { status: 204 });
    }
    if ((m = path.match(/^\/users\/([0-9a-f-]+)\/credentials$/))) return json([]);
    if ((m = path.match(/^\/users\/([0-9a-f-]+)\/logout$/))) return new Response(null, { status: 204 });
    if ((m = path.match(/^\/users\/([0-9a-f-]+)$/))) {
      if (method === 'PUT') { required.set(m[1]!, (JSON.parse(String(init!.body)) as { requiredActions: string[] }).requiredActions); return new Response(null, { status: 204 }); }
      const names: Record<string, string> = { [ANNA]: 'anna', [UWE]: 'uwe', [PETRA]: 'petra' };
      return json({ id: m[1], username: names[m[1]!] ?? 'x', enabled: true, requiredActions: required.get(m[1]!) ?? [] });
    }
    return json({ error: 'unexpected' }, 500);
  }) as typeof fetch;
  return { calls, impl, members, required };
}

describe('vCenter-Zugang über die Werkbank', () => {
  let key: KeyLike;
  let jwks: ReturnType<typeof createLocalJWKSet>;
  const audits: unknown[][] = [];
  const pool = { query: async (sql: string, params?: unknown[]) => { if (sql.includes('INSERT INTO audit_log')) audits.push(params ?? []); return { rows: [], rowCount: 0 }; } } as unknown as pg.Pool;
  const apps: FastifyInstance[] = [];
  const build = async (o: { vcenter?: boolean; vcenterGroup?: boolean } = {}) => {
    const kc = fakeKeycloak({ vcenterGroup: o.vcenterGroup });
    const app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, null, null),
      kc: new KeycloakAdmin({ baseUrl: 'http://keycloak:8080/auth', realm: 'itportal', clientId: 'werkbank-admin-api', clientSecret: 'x'.repeat(32), fetchImpl: kc.impl }),
      auth: { issuer: 'https://kc/realms/itportal', audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks, requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd',
        requireMfa: true, vcenterRole: o.vcenter === false ? undefined : 'vcenter-admin' },
      vcenter: o.vcenter === false ? null : { url: VC_URL, group: '/vCenter-Admins', role: 'vcenter-admin' },
    });
    apps.push(app);
    return { app, kc };
  };
  const token = (roles = ['werkbank-admin']) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: 'anna', name: 'Anna Admin', realm_access: { roles }, amr: ['pwd', 'otp'], sid: 's1' })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer('https://kc/realms/itportal').setAudience('werkbank-api').setSubject(ANNA)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (app: FastifyInstance, method: 'GET' | 'PUT', url: string, payload?: object, roles?: string[]) => {
    const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${await token(roles)}`, origin: ORIGIN } });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    jwks = createLocalJWKSet({ keys: [jwk] });
  });
  afterAll(async () => { for (const a of apps) await a.close(); });

  it('vergibt den Zugang: Gruppe, TOTP-Pflicht, Protokoll; Liste zeigt ihn an', async () => {
    const { app, kc } = await build();
    const r = await call(app, 'PUT', `/api/admin/users/${UWE}/vcenter`, { enabled: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, vcenter: true, otpRequired: true });
    expect(kc.members.get(G['/vCenter-Admins']!)!.has(UWE)).toBe(true);
    expect(kc.required.get(UWE)).toContain('CONFIGURE_TOTP');
    expect(audits.at(-1)![3]).toBe('user.vcenter_grant');
    const list = await call(app, 'GET', '/api/admin/users');
    expect(list.body.vcenterCount).toBe(1);
    expect(list.body.users.find((u: { id: string }) => u.id === UWE).vcenter).toBe(true);
    const st = await call(app, 'GET', '/api/admin/users/status');
    expect(st.body.vcenter).toEqual({ url: VC_URL, group: '/vCenter-Admins' });
  });

  it('entzieht den Zugang und beendet die Sitzungen', async () => {
    const { app, kc } = await build();
    kc.members.get(G['/vCenter-Admins']!)!.add(UWE);
    const r = await call(app, 'PUT', `/api/admin/users/${UWE}/vcenter`, { enabled: false });
    expect(r.body.vcenter).toBe(false);
    expect(kc.members.get(G['/vCenter-Admins']!)!.has(UWE)).toBe(false);
    expect(kc.calls.some((c) => c.method === 'POST' && c.path === `/users/${UWE}/logout`)).toBe(true);
    expect(audits.at(-1)![3]).toBe('user.vcenter_revoke');
  });

  it('Entzug des Werkbank-Zugangs entzieht auch den vCenter-Zugang', async () => {
    const { app, kc } = await build();
    kc.members.get(G['/vCenter-Admins']!)!.add(UWE);
    const r = await call(app, 'PUT', `/api/admin/users/${UWE}/access`, { access: 'none' });
    expect(r.body).toMatchObject({ access: 'none', vcenterRevoked: true });
    expect(kc.members.get(G['/vCenter-Admins']!)!.has(UWE)).toBe(false);
  });

  it('nur für Konten mit Werkbank-Zugang, nicht am eigenen Konto, nicht für UHD', async () => {
    const { app } = await build();
    expect((await call(app, 'PUT', `/api/admin/users/${PETRA}/vcenter`, { enabled: true })).status).toBe(403);
    expect((await call(app, 'PUT', `/api/admin/users/${ANNA}/vcenter`, { enabled: true })).status).toBe(403);
    expect((await call(app, 'PUT', `/api/admin/users/${UWE}/vcenter`, { enabled: true }, ['werkbank-uhd'])).status).toBe(403);
    expect((await call(app, 'PUT', `/api/admin/users/${UWE}/vcenter`, { enabled: 'ja' })).status).toBe(400);
  });

  it('klare Meldung, wenn die Gruppe in Keycloak fehlt; 404, wenn nicht eingerichtet', async () => {
    const { app } = await build({ vcenterGroup: false });
    const r = await call(app, 'PUT', `/api/admin/users/${UWE}/vcenter`, { enabled: true });
    expect(r.status).toBe(409);
    expect(r.body.message ?? r.body.error).toMatch(/keycloak-setup\.sh/);
    const off = await build({ vcenter: false });
    expect((await call(off.app, 'PUT', `/api/admin/users/${UWE}/vcenter`, { enabled: true })).status).toBe(404);
    expect((await call(off.app, 'GET', '/api/admin/users/status')).body.vcenter).toBeNull();
  });

  it('Navigation: vCenter-Einstieg nur mit der vCenter-Rolle', async () => {
    const { app } = await build();
    expect((await call(app, 'GET', '/api/me', undefined, ['werkbank-admin'])).body.vcenterUrl).toBeNull();
    expect((await call(app, 'GET', '/api/me', undefined, ['werkbank-admin', 'vcenter-admin'])).body.vcenterUrl).toBe(VC_URL);
    const off = await build({ vcenter: false });
    expect((await call(off.app, 'GET', '/api/me', undefined, ['werkbank-admin', 'vcenter-admin'])).body.vcenterUrl).toBeNull();
  });
});
