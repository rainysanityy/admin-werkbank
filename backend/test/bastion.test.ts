/**
 * Bastion (vCenter, Backup, Proxy): Recht je Oberfläche in der Nutzerverwaltung (Gruppen /Bastion/<name>), Liste der
 * Oberflächen aus apps.json des Bastions, fehlende Gruppen werden angelegt, Kopplung an den Werkbank-Zugang und
 * Einstieg in der Navigation (/api/me → bastion.apps nur mit Recht). Keycloak-Admin-API und Bastion als Attrappe.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { KeycloakAdmin } from '../src/keycloakAdmin.js';
import { BastionApps } from '../src/bastion.js';

const ORIGIN = 'https://werkbank.example.local';
const BASTION = 'https://bastion.mgmt.example.local';
const ANNA = '11111111-1111-4111-8111-111111111111';
const UWE = '22222222-2222-4222-8222-222222222222';
const PETRA = '33333333-3333-4333-8333-333333333333';
const APPS = {
  parent: '/Bastion',
  apps: [
    { name: 'vcenter', title: 'vCenter', url: 'https://vcenter.mgmt.example.local/ui/', group: '/Bastion/vcenter' },
    { name: 'isp', title: 'IBM Storage Protect', url: 'https://isp.mgmt.example.local/oc/', group: '/Bastion/isp' },
    { name: 'ppdm', title: 'PowerProtect Data Manager', url: 'https://ppdm.mgmt.example.local/', group: '/Bastion/ppdm' },
  ],
};

interface Call { method: string; path: string; body: unknown }

function fakeKeycloak(opts: { parent?: boolean } = {}) {
  const calls: Call[] = [];
  let n = 100;
  // Gruppen: Pfad → id; /Bastion/ppdm fehlt anfangs (neu auf dem Bastion)
  const G = new Map<string, string>([['/Werkbank-Admins', 'g-admin'], ['/Werkbank-UHD', 'g-uhd']]);
  if (opts.parent !== false) { G.set('/Bastion', 'g-bastion'); G.set('/Bastion/vcenter', 'g-vc'); G.set('/Bastion/isp', 'g-isp'); }
  const members = new Map<string, Set<string>>([['g-admin', new Set([ANNA])], ['g-uhd', new Set([UWE])], ['g-vc', new Set([ANNA])], ['g-isp', new Set()]]);
  const required = new Map<string, string[]>();
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  const byId = (id: string) => [...G].find(([, v]) => v === id)?.[0];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    if (state.down) throw new TypeError('fetch failed');
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (url.pathname.endsWith('/protocol/openid-connect/token')) return json({ access_token: 't', expires_in: 300 });
    const path = decodeURIComponent(url.pathname.replace('/auth/admin/realms/itportal', ''));
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/group-by-path(\/.+)$/))) return G.has(m[1]!) ? json({ id: G.get(m[1]!), name: m[1]!.split('/').pop(), path: m[1] }) : json({}, 404);
    if ((m = path.match(/^\/groups\/([\w-]+)\/children$/))) {
      const parent = byId(m[1]!)!;
      if (method === 'POST') {
        const name = (JSON.parse(String(init!.body)) as { name: string }).name;
        const id = `g-${n++}`; G.set(`${parent}/${name}`, id); members.set(id, new Set());
        return new Response(null, { status: 201 });
      }
      return json([...G].filter(([p]) => p.startsWith(`${parent}/`)).map(([p, id]) => ({ id, name: p.split('/').pop(), path: p })));
    }
    if ((m = path.match(/^\/groups\/([\w-]+)\/members$/))) return json([...(members.get(m[1]!) ?? [])].map((id) => ({ id, username: id.slice(0, 4), enabled: true })));
    if ((m = path.match(/^\/users\/([0-9a-f-]+)\/groups\/([\w-]+)$/))) {
      if (method === 'PUT') members.get(m[2]!)!.add(m[1]!);
      if (method === 'DELETE') members.get(m[2]!)!.delete(m[1]!);
      return new Response(null, { status: 204 });
    }
    if ((m = path.match(/^\/users\/([0-9a-f-]+)\/groups$/))) return json([...members].filter(([, s]) => s.has(m![1]!)).map(([id]) => ({ id, path: byId(id) })));
    if ((m = path.match(/^\/users\/([0-9a-f-]+)\/credentials$/))) return json([]);
    if ((m = path.match(/^\/users\/([0-9a-f-]+)\/logout$/))) return new Response(null, { status: 204 });
    if ((m = path.match(/^\/users\/([0-9a-f-]+)$/))) {
      if (method === 'PUT') { required.set(m[1]!, (JSON.parse(String(init!.body)) as { requiredActions: string[] }).requiredActions); return new Response(null, { status: 204 }); }
      const names: Record<string, string> = { [ANNA]: 'anna', [UWE]: 'uwe', [PETRA]: 'petra' };
      return json({ id: m[1], username: names[m[1]!] ?? 'x', enabled: true, requiredActions: required.get(m[1]!) ?? [] });
    }
    return json({ error: 'unexpected' }, 500);
  }) as typeof fetch;
  const groupMembers = (path: string) => members.get(G.get(path)!) ?? new Set<string>();
  const addGroup = (path: string, user: string) => { const id = `g-${n++}`; G.set(path, id); members.set(id, new Set([user])); };
  const state = { calls, impl, groupMembers, addGroup, required, G, down: false };
  return state;
}

const bastionFetch = (ok = true) => (async () => (ok ? new Response(JSON.stringify(APPS), { status: 200, headers: { 'content-type': 'application/json' } })
  : new Response('nein', { status: 503 }))) as unknown as typeof fetch;

describe('Bastion: Rechte je Oberfläche über die Werkbank', () => {
  let key: KeyLike;
  let jwks: ReturnType<typeof createLocalJWKSet>;
  const audits: unknown[][] = [];
  const pool = { query: async (sql: string, params?: unknown[]) => { if (sql.includes('INSERT INTO audit_log')) audits.push(params ?? []); return { rows: [], rowCount: 0 }; } } as unknown as pg.Pool;
  const apps: FastifyInstance[] = [];
  const build = async (o: { bastion?: boolean; parent?: boolean; reachable?: boolean } = {}) => {
    const kc = fakeKeycloak({ parent: o.parent });
    const app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, null, null),
      kc: new KeycloakAdmin({ baseUrl: 'http://keycloak:8080/auth', realm: 'itportal', clientId: 'werkbank-admin-api', clientSecret: 'x'.repeat(32), fetchImpl: kc.impl }),
      auth: { issuer: 'https://kc/realms/itportal', audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks, requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true },
      bastion: o.bastion === false ? null : new BastionApps({ url: BASTION, group: '/Bastion', fetchImpl: bastionFetch(o.reachable !== false) }),
    });
    apps.push(app);
    return { app, kc };
  };
  const token = (roles = ['werkbank-admin'], sub = ANNA) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: 'anna', name: 'Anna Admin', realm_access: { roles }, amr: ['pwd', 'otp'], sid: 's1' })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer('https://kc/realms/itportal').setAudience('werkbank-api').setSubject(sub)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (app: FastifyInstance, method: 'GET' | 'PUT', url: string, payload?: object, roles?: string[], sub?: string) => {
    const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${await token(roles, sub)}`, origin: ORIGIN } });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    jwks = createLocalJWKSet({ keys: [jwk] });
  });
  afterAll(async () => { for (const a of apps) await a.close(); });

  it('Status und Liste: Spalten aus apps.json des Bastions, Rechte je Person', async () => {
    const { app } = await build();
    const st = await call(app, 'GET', '/api/admin/users/status');
    expect(st.body.bastion.apps.map((a: { name: string }) => a.name)).toEqual(['vcenter', 'isp', 'ppdm']);
    const list = await call(app, 'GET', '/api/admin/users');
    expect(list.body.bastionCounts).toEqual({ vcenter: 1, isp: 0, ppdm: 0 });
    expect(list.body.users.find((u: { id: string }) => u.id === ANNA).bastion).toEqual(['vcenter']);
  });

  it('vergibt ein Recht: Gruppe, TOTP-Pflicht, Protokoll', async () => {
    const { app, kc } = await build();
    const r = await call(app, 'PUT', `/api/admin/users/${UWE}/bastion/isp`, { enabled: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, app: 'isp', enabled: true, otpRequired: true });
    expect(kc.groupMembers('/Bastion/isp').has(UWE)).toBe(true);
    expect(kc.groupMembers('/Bastion/vcenter').has(UWE)).toBe(false);
    expect(kc.required.get(UWE)).toContain('CONFIGURE_TOTP');
    expect(audits.at(-1)![3]).toBe('user.bastion_grant');
  });

  it('neue Oberfläche (PPDM): fehlende Gruppe wird unter /Bastion angelegt', async () => {
    const { app, kc } = await build();
    expect(kc.G.has('/Bastion/ppdm')).toBe(false);
    const r = await call(app, 'PUT', `/api/admin/users/${UWE}/bastion/ppdm`, { enabled: true });
    expect(r.status).toBe(200);
    expect(kc.calls.some((c) => c.method === 'POST' && c.path === '/groups/g-bastion/children' && (c.body as { name: string }).name === 'ppdm')).toBe(true);
    expect(kc.groupMembers('/Bastion/ppdm').has(UWE)).toBe(true);
  });

  it('entzieht ein Recht und beendet die Sitzungen; unbekannte Oberfläche 404', async () => {
    const { app, kc } = await build();
    kc.groupMembers('/Bastion/isp').add(UWE);
    const r = await call(app, 'PUT', `/api/admin/users/${UWE}/bastion/isp`, { enabled: false });
    expect(r.body.enabled).toBe(false);
    expect(kc.groupMembers('/Bastion/isp').has(UWE)).toBe(false);
    expect(kc.calls.some((c) => c.method === 'POST' && c.path === `/users/${UWE}/logout`)).toBe(true);
    expect(audits.at(-1)![3]).toBe('user.bastion_revoke');
    expect((await call(app, 'PUT', `/api/admin/users/${UWE}/bastion/gibtsnicht`, { enabled: true })).status).toBe(404);
  });

  it('Entzug des Werkbank-Zugangs entzieht alle Bastion-Rechte', async () => {
    const { app, kc } = await build();
    kc.groupMembers('/Bastion/vcenter').add(UWE); kc.groupMembers('/Bastion/isp').add(UWE);
    const r = await call(app, 'PUT', `/api/admin/users/${UWE}/access`, { access: 'none' });
    expect(r.body).toMatchObject({ access: 'none', bastionRevoked: ['vcenter', 'isp'] });
    expect(kc.groupMembers('/Bastion/vcenter').has(UWE)).toBe(false);
    expect(kc.groupMembers('/Bastion/isp').has(UWE)).toBe(false);
  });

  it('entzieht auch Oberflächen, die der Bastion nicht mehr meldet', async () => {
    const { app, kc } = await build();
    kc.addGroup('/Bastion/alt', UWE);
    const r = await call(app, 'PUT', `/api/admin/users/${UWE}/access`, { access: 'none' });
    expect(r.body.bastionRevoked).toEqual(['alt']);
    expect(kc.groupMembers('/Bastion/alt').has(UWE)).toBe(false);
  });

  it('nur für Konten mit Werkbank-Zugang, nicht am eigenen Konto, nicht für UHD', async () => {
    const { app } = await build();
    expect((await call(app, 'PUT', `/api/admin/users/${PETRA}/bastion/vcenter`, { enabled: true })).status).toBe(403);
    expect((await call(app, 'PUT', `/api/admin/users/${ANNA}/bastion/vcenter`, { enabled: true })).status).toBe(403);
    expect((await call(app, 'PUT', `/api/admin/users/${UWE}/bastion/vcenter`, { enabled: true }, ['werkbank-uhd'])).status).toBe(403);
    expect((await call(app, 'PUT', `/api/admin/users/${UWE}/bastion/vcenter`, { enabled: 'ja' })).status).toBe(400);
  });

  it('klare Meldung, wenn /Bastion in Keycloak fehlt; 404, wenn nicht eingerichtet', async () => {
    const { app } = await build({ parent: false });
    const r = await call(app, 'PUT', `/api/admin/users/${UWE}/bastion/isp`, { enabled: true });
    expect(r.status).toBe(409);
    expect(r.body.message ?? r.body.error).toMatch(/install\.sh/);
    const off = await build({ bastion: false });
    expect((await call(off.app, 'PUT', `/api/admin/users/${UWE}/bastion/vcenter`, { enabled: true })).status).toBe(404);
    expect((await call(off.app, 'GET', '/api/admin/users/status')).body.bastion).toBeNull();
  });

  it('Bastion nicht erreichbar: Spalten aus den Untergruppen in Keycloak', async () => {
    const { app } = await build({ reachable: false });
    const st = await call(app, 'GET', '/api/admin/users/status');
    expect(st.body.bastion.apps.map((a: { name: string }) => a.name).sort()).toEqual(['isp', 'vcenter']);
  });

  it('Ausfall des Bastions: nur ein Versuch je Minute, letzte Liste gilt weiter und wird danach erneuert', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let up = false; let n = 0;
      const b = new BastionApps({ url: BASTION, group: '/Bastion', fetchImpl: (async () => { n++; return bastionFetch(up)(BASTION); }) as unknown as typeof fetch });
      expect(await Promise.all([b.known(), b.known()])).toEqual([[], []]);
      await b.known(); await b.list(null);
      expect(n).toBe(1);
      up = true; vi.advanceTimersByTime(61_000);
      expect((await b.known()).map((a) => a.name)).toEqual(['vcenter', 'isp', 'ppdm']);
      up = false; vi.advanceTimersByTime(6 * 60_000);
      expect(await b.known()).toHaveLength(3); // sofort, Abfrage läuft im Hintergrund
      expect(await b.list(null)).toHaveLength(3);
      await b.list(null);
      expect(n).toBe(3);
    } finally { vi.useRealTimers(); }
  });

  it('Navigation: Keycloak antwortet nicht → keine Oberflächen statt aller', async () => {
    const { app, kc } = await build();
    kc.down = true;
    const me = await call(app, 'GET', '/api/me');
    expect(me.status).toBe(200);
    expect(me.body.bastion.apps).toEqual([]);
  });

  it('Navigation: nur Oberflächen mit Recht', async () => {
    const { app } = await build();
    const me = await call(app, 'GET', '/api/me');
    expect(me.body.bastion).toEqual({ url: BASTION, apps: [{ name: 'vcenter', title: 'vCenter', url: 'https://vcenter.mgmt.example.local/ui/' }] });
    const off = await build({ bastion: false });
    expect((await call(off.app, 'GET', '/api/me')).body.bastion).toBeNull();
  });
});
