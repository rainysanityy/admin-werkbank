/**
 * API-Tests gegen PostgreSQL: Glocke entfernen, eigene Startseite, Lager (Löschen, Prognose, Übernahmeprotokoll), Zeichnungen in der Doku.
 * Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import { allSites } from './siteHelper.js';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import { notify } from '../src/notify.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.test';
const tag = `t${Date.now().toString(36)}`;
const PNG = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 1)]).toString('base64')}`;

describe.skipIf(!HOST)('API gegen PostgreSQL: Glocke, Startseite, Lager, Zeichnungen', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const roleOf = { admin: ['werkbank-admin'], uhd: ['werkbank-uhd'] };
  const token = (who: string, roles: string[]) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: who, name: who, realm_access: { roles }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${who}`)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (who: keyof typeof roleOf, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(`${who}-${tag}`, roleOf[who])}`, origin: ORIGIN } });
    let body: unknown = null; try { body = res.body ? JSON.parse(res.body) : null; } catch { body = res.body; }
    return { status: res.statusCode, body: body as any };
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, ...Object.keys(roleOf).map((w) => `sub-${w}-${tag}`), `sub-other-${tag}`);
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000,
      vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true },
    });
  });
  afterAll(async () => { await app?.close(); await pool?.end(); });

  it('Glocke: einzeln und alle entfernen, nur für das eigene Konto', async () => {
    await notify(pool, { audience: 'admin', kind: 'test', title: `A ${tag}`, dedupeKey: `t:a:${tag}` });
    await notify(pool, { audience: 'admin', kind: 'test', title: `B ${tag}`, dedupeKey: `t:b:${tag}` });
    const mine = async (who: 'admin') => ((await call(who, 'GET', '/api/notifications?limit=100')).body.items as { id: string; title: string }[]).filter((n) => n.title.endsWith(tag));
    const list = await mine('admin');
    expect(list).toHaveLength(2);
    expect((await call('admin', 'DELETE', `/api/notifications/${list[0]!.id}`)).status).toBe(200);
    expect(await mine('admin')).toHaveLength(1);
    // anderer Admin sieht beide noch
    const other = await app.inject({ method: 'GET', url: '/api/notifications?limit=100', headers: { authorization: `Bearer ${await token(`other-${tag}`, ['werkbank-admin'])}` } });
    expect((JSON.parse(other.body).items as { title: string }[]).filter((n) => n.title.endsWith(tag))).toHaveLength(2);
    await call('admin', 'POST', `/api/notifications/${list[1]!.id}/read`);
    expect((await call('admin', 'POST', '/api/notifications/clear', { onlyRead: true })).status).toBe(200);
    expect(await mine('admin')).toHaveLength(0);
  });

  it('Startseite: eigenes Layout speichern, prüfen, zurücksetzen', async () => {
    const layout = [{ id: 'notices', hidden: false, wide: true }, { id: 'kpis', hidden: true, wide: true }];
    expect((await call('uhd', 'PUT', '/api/home', { layout })).status).toBe(200);
    expect((await call('uhd', 'GET', '/api/home')).body.layout).toEqual(layout);
    expect((await call('admin', 'GET', '/api/home')).body.layout).toBeNull();
    expect((await call('uhd', 'PUT', '/api/home', { layout: [{ id: 'x', hidden: false, wide: false }, { id: 'x', hidden: false, wide: false }] })).status).toBe(400);
    expect((await call('uhd', 'PUT', '/api/home', { layout: [{ id: 'Bad-Id!' }] })).status).toBe(400);
    expect((await call('uhd', 'PUT', '/api/home', { layout: [] })).status).toBe(200);
    expect((await call('uhd', 'GET', '/api/home')).body.layout).toBeNull();
  });

  it('Lager: Ausgabe mit Unterschrift, Protokoll, Prognose, Gerät löschen', async () => {
    const a = await call('uhd', 'POST', '/api/stock/articles', { category: 'laptop', name: `Testgerät ${tag}`, serialized: true, min_quantity: 1 });
    expect(a.status).toBe(201);
    const dev = async (sn: string) => (await call('uhd', 'POST', `/api/stock/articles/${a.body.id}/devices`, { serial_no: sn })).body.id as string;
    const d1 = await dev(`SN1-${tag}`), d2 = await dev(`SN2-${tag}`), d3 = await dev(`SN3-${tag}`);
    // ungültige Unterschrift
    const bad = await call('uhd', 'POST', `/api/stock/devices/${d1}/move`, { kind: 'out', person: 'Erika Muster', handover: { signer_name: 'Erika Muster', signature: 'data:image/png;base64,AAAA' } });
    expect(bad.status).toBe(400);
    const ok = await call('uhd', 'POST', `/api/stock/devices/${d1}/move`, { kind: 'out', person: 'Erika Muster', ticket: 'SR-1', handover: { signer_name: 'Erika Muster', signature: PNG } });
    expect(ok.status).toBe(200);
    await call('uhd', 'POST', `/api/stock/devices/${d2}/move`, { kind: 'out', person: 'Max Beispiel' });
    const mv = (await call('uhd', 'GET', `/api/stock/movements?device=${d1}`)).body as { kind: string; handover_id: string | null }[];
    const hid = mv.find((m) => m.kind === 'out')!.handover_id!;
    expect(hid).toBeTruthy();
    const h = await call('uhd', 'GET', `/api/stock/handovers/${hid}`);
    expect(h.body).toMatchObject({ signer_name: 'Erika Muster', direction: 'out', intact: true });
    expect(h.body.statement).toContain(`SN1-${tag}`);
    expect(h.body.signature.startsWith('data:image/png;base64,')).toBe(true);
    // Der Abruf steht im Protokoll, ohne den Namen der Person
    const seen = (await pool.query("SELECT details FROM audit_log WHERE action = 'stock.handover.view' AND entity_id = $1", [hid])).rows;
    expect(seen).toHaveLength(1);
    expect(seen[0].details).toEqual({ name: `Testgerät ${tag}`, serial: `SN1-${tag}` });
    // Protokolle sind unveränderlich
    await expect(pool.query('UPDATE stock_handovers SET signer_name = $2 WHERE id = $1', [hid, 'X'])).rejects.toThrow();
    // Prognose
    const fc = (await call('uhd', 'GET', '/api/stock/forecast')).body as { article_id: string; available: number; daysLeft: number | null; perWeek: number }[];
    const f = fc.find((x) => x.article_id === a.body.id)!;
    expect(f.available).toBe(1);
    expect(f.daysLeft).not.toBeNull();
    expect(f.perWeek).toBeGreaterThan(0);
    // Löschen: ausgegebenes Gerät nicht, Grund Pflicht
    expect((await call('uhd', 'DELETE', `/api/stock/devices/${d1}`, { reason: 'Test' })).status).toBe(409);
    expect((await call('uhd', 'DELETE', `/api/stock/devices/${d3}`, {})).status).toBe(400);
    expect((await call('uhd', 'DELETE', `/api/stock/devices/${d3}`, { reason: 'doppelt erfasst' })).status).toBe(200);
    const j = (await call('uhd', 'GET', `/api/stock/movements?article=${a.body.id}`)).body as { kind: string; note: string }[];
    expect(j.some((m) => m.kind === 'delete' && m.note === 'doppelt erfasst')).toBe(true);
    const devices = (await call('uhd', 'GET', `/api/stock/devices?article=${a.body.id}`)).body as unknown[];
    expect(devices).toHaveLength(2);
  });

  it('Doku: Zeichnung bleibt als bereinigte Skizze am Bild', async () => {
    const sketch = JSON.stringify([{ id: 'r1', type: 'rect', x: 1, y: 1, w: 10, h: 10, stroke: '#c62828', fill: 'none', width: 4, z: 1, evil: '<script>' }]);
    const content = JSON.stringify({ type: 'doc', content: [{ type: 'image', attrs: { src: PNG, alt: 'Zeichnung', size: 'l', sketch } }] });
    const c = await call('admin', 'POST', '/api/docs', { title: `Skizze ${tag}`, classification: 'intern', content, format: 'richtext' });
    expect(c.status).toBe(201);
    const d = await call('admin', 'GET', `/api/docs/${c.body.id}`);
    const img = JSON.parse(d.body.content).content[0];
    expect(img.attrs.size).toBe('l');
    expect(JSON.parse(img.attrs.sketch)[0]).not.toHaveProperty('evil');
    await call('admin', 'DELETE', `/api/docs/${c.body.id}`);
  });
});
