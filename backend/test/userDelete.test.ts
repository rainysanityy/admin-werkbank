/**
 * Konto löschen: Keycloak-Admin-API und Datenbank als Attrappen.
 * Prüft Bestätigung, Schutzregeln (eigenes Konto, letzter Admin, fremde Portal-Konten), Aufräumen und Protokoll.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { KeycloakAdmin } from '../src/keycloakAdmin.js';

const ORIGIN = 'https://werkbank.example.local';
const ID = { anna: '00000000-0000-4000-8000-00000000000a', bob: '00000000-0000-4000-8000-00000000000b', uwe: '00000000-0000-4000-8000-00000000000c',
  portal: '00000000-0000-4000-8000-00000000000d', neu: '00000000-0000-4000-8000-00000000000e' };
const NAMES: Record<string, string> = { [ID.anna]: 'anna', [ID.bob]: 'bob', [ID.uwe]: 'uwe', [ID.portal]: 'portal.user', [ID.neu]: 'neu.konto' };
const GID = { admin: 'g-admin', uhd: 'g-uhd', lead: 'g-lead' };

function fakeKeycloak(admins: string[], uhd: string[]) {
  const deleted: string[] = [];
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (url.pathname.endsWith('/protocol/openid-connect/token')) return json({ access_token: 't', expires_in: 300 });
    const path = url.pathname.replace('/auth/admin/realms/itportal', '');
    if (path === '/group-by-path/Werkbank-Admins') return json({ id: GID.admin, path: '/Werkbank-Admins' });
    if (path === '/group-by-path/Werkbank-UHD') return json({ id: GID.uhd, path: '/Werkbank-UHD' });
    if (path === '/group-by-path/Werkbank-Abteilungsleiter') return json({ id: GID.lead, path: '/Werkbank-Abteilungsleiter' });
    if (path === '/group-by-path/Werkbank-Extern') return json({ id: 'g-extern', path: '/Werkbank-Extern' });
    const gm = /^\/groups\/([^/]+)\/members$/.exec(path);
    if (gm) return json((gm[1] === GID.admin ? admins : gm[1] === GID.uhd ? uhd : []).map((id) => ({ id, username: NAMES[id] })));
    const um = /^\/users\/([^/]+)(\/logout)?$/.exec(path);
    if (um && NAMES[um[1]!]) {
      if (um[2]) return new Response(null, { status: 204 });
      if (method === 'DELETE') { deleted.push(um[1]!); return new Response(null, { status: 204 }); }
      return json({ id: um[1], username: NAMES[um[1]!], firstName: 'Vor', lastName: NAMES[um[1]!], enabled: true, createdTimestamp: Date.parse('2026-12-01T10:00:00Z') });
    }
    return json({ error: 'unexpected' }, 500);
  }) as typeof fetch;
  return { impl, deleted };
}

describe('Konto löschen', () => {
  let key: KeyLike;
  let jwks: ReturnType<typeof createLocalJWKSet>;
  const audits: unknown[][] = [];
  const sqls: string[] = [];
  const pool = { query: async (sql: string, params?: unknown[]) => {
    sqls.push(sql);
    if (sql.includes('INSERT INTO audit_log')) { audits.push(params ?? []); return { rows: [], rowCount: 1 }; }
    if (sql.includes("action = 'user.create'")) {
      const names = (params?.[0] ?? []) as string[];
      return { rows: names.includes('neu.konto') ? [{ entity_id: 'neu.konto', last: new Date('2026-12-01T10:00:01Z') }] : [], rowCount: 0 };
    }
    if (sql.includes('DELETE FROM user_links')) return { rows: [{ links: '3', tasks: '2', totp: '1' }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  } } as unknown as pg.Pool;
  const apps: FastifyInstance[] = [];
  const build = async (admins: string[], uhd: string[] = [ID.uwe]) => {
    const kc = fakeKeycloak(admins, uhd);
    const app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, null, null),
      kc: new KeycloakAdmin({ baseUrl: 'http://keycloak:8080/auth', realm: 'itportal', clientId: 'werkbank-admin-api', clientSecret: 'x'.repeat(32), fetchImpl: kc.impl }),
      auth: { issuer: 'https://kc/realms/itportal', audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks, requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true },
    });
    apps.push(app);
    return { app, deleted: kc.deleted };
  };
  const token = () =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: 'anna', name: 'Anna Admin', realm_access: { roles: ['werkbank-admin'] }, amr: ['pwd', 'otp'], sid: 's1' })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer('https://kc/realms/itportal').setAudience('werkbank-api').setSubject(ID.anna)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const del = async (app: FastifyInstance, id: string, confirm: string) => {
    const r = await app.inject({ method: 'DELETE', url: `/api/admin/users/${id}`, payload: { confirm }, headers: { authorization: `Bearer ${await token()}`, origin: ORIGIN } });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    jwks = createLocalJWKSet({ keys: [jwk] });
  });
  afterAll(async () => { for (const a of apps) await a.close(); });

  it('löscht ein UHD-Konto nach Bestätigung, räumt auf und protokolliert', async () => {
    const { app, deleted } = await build([ID.anna, ID.bob]);
    expect((await del(app, ID.uwe, 'falsch')).status).toBe(400);
    expect(deleted).toEqual([]);
    const r = await del(app, ID.uwe, 'UWE');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, links: 3, tasks: 2, totp: 1 });
    expect(deleted).toEqual([ID.uwe]);
    expect(sqls.some((s) => s.includes('DELETE FROM werkbank_people') && s.includes('INSERT INTO task_activity'))).toBe(true);
    const a = audits.at(-1)!;
    expect(a[3]).toBe('user.delete');
    expect(a[5]).toBe('uwe');
  });

  it('nie das eigene Konto, nie der letzte Admin', async () => {
    const { app, deleted } = await build([ID.anna]);
    expect((await del(app, ID.anna, 'anna')).status).toBe(403);
    const { app: app2, deleted: d2 } = await build([ID.bob]);
    expect((await del(app2, ID.bob, 'bob')).status).toBe(409);
    expect([...deleted, ...d2]).toEqual([]);
  });

  it('fremde Portal-Konten nicht, in der Werkbank angelegte ohne Zugang schon', async () => {
    const { app, deleted } = await build([ID.anna, ID.bob]);
    const r = await del(app, ID.portal, 'portal.user');
    expect(r.status).toBe(403);
    expect(audits.at(-1)![6]).toBe('denied');
    expect((await del(app, ID.neu, 'neu.konto')).status).toBe(200);
    expect(deleted).toEqual([ID.neu]);
  });
});
