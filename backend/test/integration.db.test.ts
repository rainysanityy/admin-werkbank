/**
 * Kopplung mit dem Service-Portal gegen eine echte PostgreSQL: Lager lesen und aus dem Ticket ausbuchen.
 * Läuft nur mit TEST_DB_HOST (CI-Job „Datenbank“); sonst übersprungen.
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
import { createVaultCrypto } from '../src/vaultCrypto.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';

describe.skipIf(!HOST)('Kopplung Service-Portal → Lager', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const person = (roles = ['werkbank-admin']) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: 'anna', name: 'Anna Admin', realm_access: { roles }, amr: ['pwd', 'otp'], sid: 's-anna' })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject('sub-anna')
      .setIssuedAt().setExpirationTime('5m').sign(key);
  // So sieht das Client-Credentials-Token des Portals aus (Keycloak-Dienstkonto)
  const service = (roles = ['werkbank-integration']) =>
    new SignJWT({ azp: 'servicerequest-werkbank', typ: 'Bearer', preferred_username: 'service-account-servicerequest-werkbank', realm_access: { roles } })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject('sub-sa')
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (tok: Promise<string>, method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await tok}`, origin: ORIGIN } });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, 'sub-anna');
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, auditKey: { id: 'i20261215', key: Buffer.alloc(32, 9) },
      tls: { dir: mkdtempSync(join(tmpdir(), 'wb-tls-')), proxyAddr: '127.0.0.1:1' },
      vaultCrypto: createVaultCrypto(null, null, null), deployTargets: ['portal'],
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', requireMfa: true,
        integration: { azp: 'servicerequest-werkbank', role: 'werkbank-integration' } },
    });
  });
  afterAll(async () => { await app?.close(); await pool?.end(); });

  it('liest den Bestand, bucht Gerät und Menge mit Ticketnummer aus, Wiederholung bucht nicht doppelt', async () => {
    const tag = randomUUID().slice(0, 8);
    const laptop = await call(person(), 'POST', '/api/stock/articles', { category: 'laptop', name: `Laptop ${tag}`, serialized: true, min_quantity: 2 });
    expect(laptop.status).toBe(201);
    const dev = await call(person(), 'POST', `/api/stock/articles/${laptop.body.id}/devices`, { serial_no: `SN-${tag}` });
    expect(dev.status).toBe(201);
    const maus = await call(person(), 'POST', '/api/stock/articles', { category: 'mouse', name: `Maus ${tag}`, min_quantity: 1 });
    expect((await call(person(), 'POST', `/api/stock/articles/${maus.body.id}/book`, { kind: 'in', quantity: 3 })).status).toBe(200);

    const stock = await call(service(), 'GET', '/api/integration/stock');
    expect(stock.status).toBe(200);
    const l = stock.body.find((a: { id: string }) => a.id === laptop.body.id);
    expect(l).toMatchObject({ in_stock: 1, low: true, empty: false });
    const devs = await call(service(), 'GET', `/api/integration/stock/${laptop.body.id}/devices`);
    expect(devs.body.map((d: { serial_no: string }) => d.serial_no)).toEqual([`SN-${tag}`]);

    const issue = { ref: `SR-${tag}:1`, ticket: `SR-${tag}`, person: 'Max Muster', actor: 'udo', articleId: laptop.body.id, deviceId: dev.body.id };
    const first = await call(service(), 'POST', '/api/integration/stock/issue', issue);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ duplicate: false, movement: { serial_no: `SN-${tag}` } });
    const again = await call(service(), 'POST', '/api/integration/stock/issue', issue);
    expect(again.body.duplicate).toBe(true);
    // Gerät ist weg, Laptop jetzt leer
    const after = (await call(service(), 'GET', '/api/integration/stock')).body.find((a: { id: string }) => a.id === laptop.body.id);
    expect(after).toMatchObject({ in_stock: 0, empty: true });
    expect((await call(service(), 'POST', '/api/integration/stock/issue', { ...issue, ref: `SR-${tag}:2` })).status).toBe(409);

    // Menge: 2 von 3, dann zu viel
    expect((await call(service(), 'POST', '/api/integration/stock/issue', { ref: `SR-${tag}:3`, ticket: `SR-${tag}`, person: 'Max', articleId: maus.body.id, quantity: 2 })).status).toBe(201);
    const zuviel = await call(service(), 'POST', '/api/integration/stock/issue', { ref: `SR-${tag}:4`, ticket: `SR-${tag}`, person: 'Max', articleId: maus.body.id, quantity: 5 });
    expect(zuviel.status).toBe(409);
    expect(zuviel.body.message).toMatch(/Nicht genug/);

    // Journal der Werkbank zeigt Ticket und Portal-Konto
    const { rows } = await pool.query('SELECT ticket, created_by FROM stock_movements WHERE external_ref = $1', [`SR-${tag}:1`]);
    expect(rows[0]).toEqual({ ticket: `SR-${tag}`, created_by: 'portal:udo' });
  });

  it('trennt Dienstkonto und Personen', async () => {
    expect((await call(service(), 'GET', '/api/stock/articles')).status).toBe(403);
    expect((await call(person(), 'GET', '/api/integration/stock')).status).toBe(403);
    expect((await call(service([]), 'GET', '/api/integration/stock')).status).toBe(403);
  });
});
