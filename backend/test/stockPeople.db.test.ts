/**
 * Lager: Geräte je Person und je Ticket, Verknüpfen mit Keycloak-Konto, Sammelrücknahme, Kopplung mit dem Portal.
 * Gegen eine echte PostgreSQL (TEST_DB_HOST), Keycloak als Attrappe (fetchImpl). Ohne TEST_DB_HOST übersprungen.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import { allSites } from './siteHelper.js';
import { mkdtempSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { KeycloakAdmin } from '../src/keycloakAdmin.js';
import { personKey } from '../src/routes/stockPeople.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.firma.de';
// 1×1-PNG reicht nicht (min. 100 Byte) – einfaches Bild mit Füllbytes
const SIG = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]).toString('base64')}`;

describe('Personenschlüssel', () => {
  it('Konto vor Name, Name ohne Groß-/Kleinschreibung und Leerzeichen', () => {
    expect(personKey('abc', 'Max')).toBe('sub:abc');
    expect(personKey(null, '  Max Muster ')).toBe('name:max muster');
  });
});

describe.skipIf(!HOST)('Lager: Personen und Tickets', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const tag = randomUUID().slice(0, 8);
  const SUB_MAX = `00000000-0000-4000-8000-${tag}0001`;
  const SUB_GONE = `00000000-0000-4000-8000-${tag}0002`;
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const admin = () => new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: 'anna', name: 'Anna Admin', realm_access: { roles: ['werkbank-admin'] }, amr: ['pwd', 'otp'], sid: 's-anna' })
    .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject('sub-anna').setIssuedAt().setExpirationTime('5m').sign(key);
  const service = () => new SignJWT({ azp: 'servicerequest-werkbank', typ: 'Bearer', preferred_username: 'service-account-servicerequest-werkbank', realm_access: { roles: ['werkbank-integration'] } })
    .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject('sub-sa').setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (tok: Promise<string>, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await tok}`, origin: ORIGIN } });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  // Keycloak-Attrappe: Max aktiv, das zweite Konto gelöscht
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  const kcFetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/protocol/openid-connect/token')) return json({ access_token: 't', expires_in: 300 });
    const path = url.pathname.replace('/auth/admin/realms/itportal', '');
    if (path === `/users/${SUB_MAX}`) return json({ id: SUB_MAX, username: 'mmuster', firstName: 'Max', lastName: `Muster ${tag}`, enabled: true });
    if (path === `/users/${SUB_GONE}`) return json({ error: 'not found' }, 404);
    if (path === '/users') return json([{ id: SUB_MAX, username: 'mmuster', firstName: 'Max', lastName: `Muster ${tag}`, enabled: true }]);
    if (path === '/users/count') return json(1);
    return json({ error: 'unexpected' }, 500);
  }) as typeof fetch;

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, 'sub-anna');
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, auditKey: { id: 'i20261218', key: Buffer.alloc(32, 7) },
      tls: { dir: mkdtempSync(join(tmpdir(), 'wb-tls-')), proxyAddr: '127.0.0.1:1' },
      vaultCrypto: createVaultCrypto(null, null, null), deployTargets: ['portal'], portalUrl: 'https://portal.firma.de',
      kc: new KeycloakAdmin({ baseUrl: 'http://keycloak:8080/auth', realm: 'itportal', clientId: 'werkbank-admin-api', clientSecret: 'x'.repeat(32), fetchImpl: kcFetch }),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', requireMfa: true,
        integration: { azp: 'servicerequest-werkbank', role: 'werkbank-integration' } },
    });
  });
  afterAll(async () => { await app?.close(); await pool?.end(); });

  it('zeigt Geräte je Person, verknüpft Altbestand mit dem Konto, nimmt gesammelt zurück', async () => {
    const meta = await call(admin(), 'GET', '/api/stock/meta');
    expect(meta.body).toMatchObject({ portalUrl: 'https://portal.firma.de', accounts: true });

    const laptop = await call(admin(), 'POST', '/api/stock/articles', { category: 'laptop', name: `Laptop ${tag}`, serialized: true });
    const d1 = await call(admin(), 'POST', `/api/stock/articles/${laptop.body.id}/devices`, { serial_no: `A-${tag}` });
    const d2 = await call(admin(), 'POST', `/api/stock/articles/${laptop.body.id}/devices`, { serial_no: `B-${tag}` });
    const d3 = await call(admin(), 'POST', `/api/stock/articles/${laptop.body.id}/devices`, { serial_no: `C-${tag}` });
    const tr = await call(admin(), 'POST', '/api/stock/transponders', { numbers: [`T-${tag}`] });
    expect(tr.status).toBe(201);
    const trId = tr.body.ids[0] as string;

    // Altbestand: nur Name (andere Schreibweise), Ticket an der Ausgabe
    const name = `Max Muster ${tag}`;
    let r = await call(admin(), 'POST', `/api/stock/devices/${d1.body.id}/move`, { kind: 'out', person: name, ticket: `SR-${tag}` });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'issued', assigned_ticket: `SR-${tag}`, assigned_sub: null });
    r = await call(admin(), 'POST', `/api/stock/transponders/${trId}/action`, { action: 'issue', holder: ` ${name.toUpperCase()} ` });
    expect(r.status).toBe(200);
    // Neu: mit Konto
    r = await call(admin(), 'POST', `/api/stock/devices/${d2.body.id}/move`, { kind: 'out', person: name, person_sub: SUB_MAX, person_username: 'mmuster', ticket: `SR-${tag}` });
    expect(r.body).toMatchObject({ assigned_sub: SUB_MAX, assigned_username: 'mmuster' });
    // Jemand, dessen Konto gelöscht ist
    await call(admin(), 'POST', `/api/stock/devices/${d3.body.id}/move`, { kind: 'out', person: `Gina Gone ${tag}`, person_sub: SUB_GONE });

    let people = (await call(admin(), 'GET', '/api/stock/people')).body as { key: string; devices: number; transponders: number; account: string }[];
    const byKey = new Map(people.map((p) => [p.key, p]));
    expect(byKey.get(`name:${name.toLowerCase()}`)).toMatchObject({ devices: 1, transponders: 1, account: 'none' });
    expect(byKey.get(`sub:${SUB_MAX}`)).toMatchObject({ devices: 1, transponders: 0, account: 'active' });
    expect(byKey.get(`sub:${SUB_GONE}`)).toMatchObject({ devices: 1, account: 'deleted' });

    // Detail ohne Konto: Vorschlag aus Keycloak
    const nameKey = `name:${name.toLowerCase()}`;
    const det = await call(admin(), 'GET', `/api/stock/people/detail?key=${encodeURIComponent(nameKey)}`);
    expect(det.status).toBe(200);
    expect(det.body.devices).toHaveLength(1);
    expect(det.body.transponders).toHaveLength(1);
    expect(det.body.suggestions[0]).toMatchObject({ sub: SUB_MAX, username: 'mmuster' });

    // Verknüpfen: Gerät und Transponder hängen danach am Konto
    const link = await call(admin(), 'POST', '/api/stock/people/link', { key: nameKey, person: name, person_sub: SUB_MAX, person_username: 'mmuster' });
    expect(link.status).toBe(200);
    expect(link.body).toEqual({ key: `sub:${SUB_MAX}`, devices: 1, transponders: 1 });
    people = (await call(admin(), 'GET', '/api/stock/people')).body;
    expect(people.find((p) => p.key === nameKey)).toBeUndefined();
    expect(people.find((p) => p.key === `sub:${SUB_MAX}`)).toMatchObject({ devices: 2, transponders: 1 });

    const subDet = await call(admin(), 'GET', `/api/stock/people/detail?key=${encodeURIComponent(`sub:${SUB_MAX}`)}`);
    expect(subDet.body.account).toMatchObject({ state: 'active', username: 'mmuster' });
    expect(subDet.body.devices.map((d: { serial_no: string }) => d.serial_no).sort()).toEqual([`A-${tag}`, `B-${tag}`]);
    // Verlauf enthält auch die alte Ausgabe ohne Konto
    expect(subDet.body.history.filter((h: { kind: string; source: string }) => h.kind === 'out' && h.source === 'stock')).toHaveLength(2);

    // Ticket-Ansicht
    const t = await call(admin(), 'GET', `/api/stock/tickets/${encodeURIComponent(`sr-${tag}`)}`);
    expect(t.status).toBe(200);
    expect(t.body.devices).toHaveLength(2);
    expect(t.body.history.some((h: { kind: string }) => h.kind === 'out')).toBe(true);

    // Portal: Ticket und Geräte der anfragenden Person
    const issued = await call(service(), 'GET', `/api/integration/stock/issued?ticket=SR-${tag}&sub=${SUB_MAX}`);
    expect(issued.status).toBe(200);
    expect(issued.body.person).toHaveLength(3);
    expect(issued.body.ticket.filter((x: { still_out: boolean }) => x.still_out)).toHaveLength(2);

    // Zuordnung ändern ohne Rücknahme: Ticket nachtragen
    const hold = await call(admin(), 'PUT', `/api/stock/devices/${d3.body.id}/holder`, { person: `Gina Gone ${tag}`, person_sub: SUB_GONE, ticket: `SR-${tag}-2` });
    expect(hold.status).toBe(200);
    expect(hold.body.assigned_ticket).toBe(`SR-${tag}-2`);

    // Sammelrücknahme mit einer Unterschrift: zwei Geräte + Transponder
    const ret = await call(admin(), 'POST', '/api/stock/people/return', {
      device_ids: [d1.body.id, d2.body.id], transponder_ids: [trId], note: 'Austritt', handover: { signer_name: name, signature: SIG } });
    expect(ret.status).toBe(200);
    expect(ret.body).toEqual({ devices: 2, transponders: 1 });
    const { rows } = await pool.query(`SELECT m.ticket, m.person_sub, h.direction FROM stock_movements m JOIN stock_handovers h ON h.movement_id = m.id
      WHERE m.device_id = ANY($1::uuid[]) AND m.kind = 'return'`, [[d1.body.id, d2.body.id]]);
    expect(rows).toHaveLength(2);
    expect(rows.every((x) => x.ticket === `SR-${tag}` && x.person_sub === SUB_MAX && x.direction === 'return')).toBe(true);
    people = (await call(admin(), 'GET', '/api/stock/people')).body;
    expect(people.find((p) => p.key === `sub:${SUB_MAX}`)).toBeUndefined();
    // Zweimal zurücknehmen geht nicht, nichts wird halb gebucht
    const again = await call(admin(), 'POST', '/api/stock/people/return', { device_ids: [d3.body.id, d1.body.id] });
    expect(again.status).toBe(409);
    expect((await call(admin(), 'GET', `/api/stock/devices?article=${laptop.body.id}`)).body.find((d: { id: string }) => d.id === d3.body.id).status).toBe('issued');
  });

  it('Ausgabe aus dem Portal merkt sich Konto und Ticket am Gerät', async () => {
    const laptop = await call(admin(), 'POST', '/api/stock/articles', { category: 'laptop', name: `Portal ${tag}`, serialized: true });
    const dev = await call(admin(), 'POST', `/api/stock/articles/${laptop.body.id}/devices`, { serial_no: `P-${tag}` });
    const r = await call(service(), 'POST', '/api/integration/stock/issue', { ref: `SR-P${tag}:1`, ticket: `SR-P${tag}`, person: 'Max Muster', personSub: SUB_MAX,
      personUsername: 'mmuster', actor: 'udo', articleId: laptop.body.id, deviceId: dev.body.id });
    expect(r.status).toBe(201);
    const d = (await call(admin(), 'GET', `/api/stock/devices?article=${laptop.body.id}`)).body[0];
    expect(d).toMatchObject({ assigned_sub: SUB_MAX, assigned_username: 'mmuster', assigned_ticket: `SR-P${tag}` });
  });
});
