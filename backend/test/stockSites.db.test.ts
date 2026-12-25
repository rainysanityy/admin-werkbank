/**
 * Lager je Dienststelle gegen eine echte PostgreSQL. Nina (User-Help-Desk) und Ben (Admin) gehören zur Dienststelle B,
 * Hugo (User-Help-Desk) zur Haupt-Dienststelle, Olaf zu keiner. Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { runNoticeJob } from '../src/notify.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const tag = `l${Date.now().toString(36)}`;
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Row = Record<string, unknown> & { id: string };

describe.skipIf(!HOST)('API gegen PostgreSQL: Lager je Dienststelle', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  let H = '', B = '';
  const PORTAL_B = randomUUID();
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const sub = (who: string) => `sub-${who}-${tag}`;
  const sign = (claims: Record<string, unknown>, subject: string) => new SignJWT({ typ: 'Bearer', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(key);
  const send = async (tok: string, method: Method, url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${tok}`, origin: ORIGIN } });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  const ADMINS = ['ben', 'gina'];
  const call = async (who: string, method: Method, url: string, payload?: unknown) =>
    send(await sign({ azp: 'werkbank-frontend', preferred_username: `${who}-${tag}`, name: `${who} ${tag}`, realm_access: { roles: [ADMINS.includes(who) ? 'werkbank-admin' : 'werkbank-uhd'] }, amr: ['pwd', 'otp'], sid: `s-${who}` }, sub(who)), method, url, payload);
  const portal = async (method: Method, url: string, payload?: unknown) =>
    send(await sign({ azp: 'servicerequest-werkbank', preferred_username: 'service-account', realm_access: { roles: ['werkbank-integration'] } }, 'sub-sa'), method, url, payload);
  const article = async (who: string, name: string, extra: Record<string, unknown> = {}) => {
    const r = await call(who, 'POST', '/api/stock/articles', { category: 'laptop', name: `${name} ${tag}`, serialized: true, ...extra });
    expect(r.status).toBe(201);
    return r.body as Row;
  };
  const device = async (who: string, art: string, serial: string) => (await call(who, 'POST', `/api/stock/articles/${art}/devices`, { serial_no: `${serial}-${tag}` })).body as Row;
  const bell = async (who: string) => ((await call(who, 'GET', '/api/notifications?limit=100')).body.items as { title: string }[]).map((n) => n.title);

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256'); key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 6, options: '-c search_path=werkbank' });
    H = (await pool.query('SELECT id FROM sites WHERE is_main')).rows[0].id;
    B = (await pool.query('INSERT INTO sites (name, sort_order, portal_id) VALUES ($1, 90, $2) RETURNING id', [`Neben ${tag}`, PORTAL_B])).rows[0].id;
    for (const w of [...ADMINS, 'nina', 'hugo', 'olaf']) {
      await pool.query('INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $2, $3, $4)', [sub(w), `${w}-${tag}`, `${w} ${tag}`, ADMINS.includes(w) ? 'admin' : 'uhd']);
    }
    await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) VALUES ($1, $2, 'test'), ($3, $4, 'test')`, [B, sub('ben'), H, sub('gina')]);
    await pool.query(`INSERT INTO site_members (site_id, sub, added_by) VALUES ($1, $2, 'test')`, [H, sub('hugo')]);
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, null, null), deployTargets: [],
      tls: { dir: mkdtempSync(join(tmpdir(), 'wb-tls-')), proxyAddr: '127.0.0.1:1' },
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true, integration: { azp: 'servicerequest-werkbank', role: 'werkbank-integration' } },
    });
  });
  afterAll(async () => { await pool?.query('UPDATE sites SET portal_id = NULL WHERE id = ANY($1::uuid[])', [[B, H]]); await app?.close(); await pool?.end(); });

  it('Admins ordnen Personen zu; vorher sieht der User-Help-Desk kein Lager', async () => {
    expect((await call('nina', 'POST', '/api/stock/articles', { category: 'laptop', name: 'x' })).body.error).toBe('site_none');
    expect((await call('ben', 'POST', `/api/sites/${H}/members`, { sub: sub('nina') })).body.error).toBe('site_forbidden');
    expect((await call('ben', 'POST', `/api/sites/${B}/members`, { sub: sub('gina') })).body.error).toBe('site_not_member');
    expect((await call('nina', 'POST', `/api/sites/${B}/members`, { sub: sub('nina') })).status).toBe(403);
    expect((await call('ben', 'POST', `/api/sites/${B}/members`, { sub: sub('nina') })).status).toBe(201);
    expect((await call('nina', 'GET', '/api/stock/meta')).body.sites).toEqual([{ id: B, name: `Neben ${tag}`, active: true, main: false, write: true }]);
    expect((await call('olaf', 'GET', '/api/stock/articles')).body).toEqual([]);
  });

  it('Nebenstelle sieht und bucht nichts der Haupt-Dienststelle; die Haupt-Dienststelle sieht beides, bucht nur bei sich', async () => {
    const a = await article('hugo', 'Haupt', { min_quantity: 5 });
    expect(a['site_id']).toBe(H);
    const d = await device('hugo', a.id, 'H1');
    const d2 = await device('hugo', a.id, 'H2');
    expect((await call('hugo', 'POST', `/api/stock/devices/${d2.id}/move`, { kind: 'out', person: `Geheim ${tag}`, ticket: `T-${tag}` })).status).toBe(200);
    const t = (await call('hugo', 'POST', '/api/stock/transponders', { numbers: [`TP-${tag}`] })).body.ids[0];
    await call('hugo', 'POST', `/api/stock/transponders/${t}/action`, { action: 'issue', holder: `Geheim ${tag}` });
    const b = await article('nina', 'Haupt'); // gleicher Name ist je Dienststelle möglich
    const db = await device('nina', b.id, 'N1');

    for (const who of ['nina', 'ben', 'olaf']) {
      for (const url of ['/api/stock/articles', '/api/stock/devices', `/api/stock/devices?article=${a.id}`, '/api/stock/movements', `/api/stock/movements?device=${d.id}`, '/api/stock/forecast',
        '/api/stock/people', `/api/stock/people/search?q=Geheim`, `/api/stock/tickets/T-${tag}`, '/api/stock/transponders', `/api/stock/transponders/${t}/events`, `/api/search?q=${tag}`, '/api/home']) {
        const text = JSON.stringify((await call(who, 'GET', url)).body);
        for (const x of [a.id, d.id, d2.id, `Geheim ${tag}`, `H1-${tag}`, `TP-${tag}`]) expect({ who, url, x, found: text.includes(x) && !url.includes(x) }).toEqual({ who, url, x, found: false });
      }
      expect((await call(who, 'GET', `/api/stock/people/detail?key=${encodeURIComponent(`name:geheim ${tag}`)}`)).status).toBe(404);
      expect((await call(who, 'GET', `/api/stock/articles?site=${H}`)).body.error).toBe('site_forbidden');
    }
    const forbidden: [Method, string, unknown?][] = [
      ['PUT', `/api/stock/articles/${a.id}`, { category: 'laptop', name: 'x' }], ['DELETE', `/api/stock/articles/${a.id}`], ['POST', `/api/stock/articles/${a.id}/book`, { kind: 'in', quantity: 1 }],
      ['POST', `/api/stock/articles/${a.id}/devices`, { serial_no: 'x' }], ['PUT', `/api/stock/devices/${d.id}`, { serial_no: 'x' }], ['DELETE', `/api/stock/devices/${d.id}`, { reason: 'test' }],
      ['POST', `/api/stock/devices/${d.id}/move`, { kind: 'repair' }], ['PUT', `/api/stock/devices/${d2.id}/holder`, { person: 'Wer anders' }],
      ['POST', '/api/stock/people/return', { device_ids: [d2.id] }], ['POST', '/api/stock/people/return', { transponder_ids: [t] }],
      ['PUT', `/api/stock/transponders/${t}`, { number: 'x' }], ['POST', `/api/stock/transponders/${t}/action`, { action: 'return' }],
      ['POST', `/api/stock/devices/${d.id}/relocate`, { site_id: B }], ['POST', `/api/stock/articles/${a.id}/relocate`, { site_id: B, quantity: 1 }],
    ];
    for (const [m, url, body] of forbidden) expect({ url, status: (await call('nina', m, url, body)).status }).toEqual({ url, status: 404 });
    expect((await call('nina', 'POST', '/api/stock/articles', { category: 'laptop', name: 'x', site_id: H })).body.error).toBe('site_forbidden');

    const all = ((await call('hugo', 'GET', '/api/stock/articles')).body as Row[]).map((x) => x.id);
    expect(all).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(((await call('hugo', 'GET', `/api/stock/articles?site=${B}`)).body as Row[]).map((x) => x.id)).toEqual([b.id]);
    expect((await call('hugo', 'POST', `/api/stock/devices/${db.id}/move`, { kind: 'repair' })).status).toBe(404);
    expect((await call('nina', 'POST', `/api/stock/devices/${db.id}/move`, { kind: 'repair' })).status).toBe(200);

    await runNoticeJob(pool, {});
    const low = (l: string[]) => l.some((x) => x.startsWith('Lager') && x.includes(`Haupt ${tag}`));
    expect(low(await bell('hugo'))).toBe(true);
    for (const who of ['nina', 'ben', 'olaf']) expect(low(await bell(who))).toBe(false);
    // Protokoll: Ben sieht Ninas Buchung, nicht Hugos
    const log = JSON.stringify((await call('ben', 'GET', '/api/audit?entity=stock&pageSize=100')).body);
    expect(log).toContain(`N1-${tag}`);
    expect(log).not.toContain(`H1-${tag}`);
  });

  it('Umlagern zwischen eigenen Dienststellen, mit Buchung auf beiden Seiten', async () => {
    await pool.query(`INSERT INTO site_members (site_id, sub, added_by) VALUES ($1, $2, 'test')`, [B, sub('hugo')]);
    const a = await article('hugo', 'Umzug', { site_id: H });
    const d = await device('hugo', a.id, 'U1');
    expect((await call('hugo', 'POST', `/api/stock/devices/${d.id}/relocate`, { site_id: B })).body).toEqual({ ok: true });
    const moved = ((await call('nina', 'GET', '/api/stock/devices')).body as Row[]).find((x) => x.id === d.id)!;
    expect(moved).toMatchObject({ article_name: `Umzug ${tag}`, site_id: B, status: 'stock' });
    expect((await call('hugo', 'POST', `/api/stock/devices/${d.id}/relocate`, { site_id: B })).body.error).toBe('stock_same_site');
    const m = (await call('nina', 'GET', `/api/stock/movements?device=${d.id}`)).body as Row[];
    expect(m.map((x) => [x['quantity'], x['note']])).toEqual([[1, 'Umgelagert von Hauptstandort']]);

    const k = await article('hugo', 'Kabel', { category: 'cable', serialized: false, site_id: H });
    await call('hugo', 'POST', `/api/stock/articles/${k.id}/book`, { kind: 'in', quantity: 10 });
    expect((await call('hugo', 'POST', `/api/stock/articles/${k.id}/relocate`, { site_id: B, quantity: 11 })).body.error).toBe('stock_insufficient');
    for (const n of [3, 2]) expect((await call('hugo', 'POST', `/api/stock/articles/${k.id}/relocate`, { site_id: B, quantity: n })).status).toBe(200);
    const list = ((await call('hugo', 'GET', '/api/stock/articles')).body as Row[]).filter((x) => x['name'] === `Kabel ${tag}`);
    expect(Object.fromEntries(list.map((x) => [x['site_id'], x['in_stock']]))).toEqual({ [H]: 5, [B]: 5 });
    await pool.query('DELETE FROM site_members WHERE site_id = $1 AND sub = $2', [B, sub('hugo')]);
  });

  it('Portal: Bestand, Geräte, Ausgabe und Ticketansicht je Dienststelle', async () => {
    const a = await article('hugo', 'Portal', {});
    const d = await device('hugo', a.id, 'P1');
    const b = await article('nina', 'Portal', {});
    const e = await device('nina', b.id, 'P2');
    const q = `siteId=${PORTAL_B}`;
    const stock = (await portal('GET', `/api/integration/stock?${q}`)).body as Row[];
    expect(stock.map((x) => x.id)).toContain(b.id);
    expect(stock.map((x) => x.id)).not.toContain(a.id);
    expect(new Set(stock.map((x) => x['siteId']))).toEqual(new Set([PORTAL_B]));
    // ohne siteId: alles, was das Portal kennt; reine Werkbank-Dienststellen nicht
    const all = async () => ((await portal('GET', '/api/integration/stock')).body as Row[]).map((x) => x.id);
    expect(await all()).not.toContain(a.id);
    expect((await portal('GET', `/api/integration/stock/${a.id}/devices`)).body).toEqual([]);
    await pool.query('UPDATE sites SET portal_id = $2 WHERE id = $1', [H, randomUUID()]);
    expect(await all()).toEqual(expect.arrayContaining([a.id, b.id]));
    expect((await portal('GET', `/api/integration/stock?siteId=${randomUUID()}`)).body.error).toBe('site_unknown');
    expect((await portal('GET', `/api/integration/stock/${a.id}/devices?${q}`)).body).toEqual([]);
    expect((await portal('GET', `/api/integration/stock/${b.id}/devices?${q}`)).body).toHaveLength(1);
    const issue = (ref: string, art: string, dev: string, siteId?: string) => portal('POST', '/api/integration/stock/issue',
      { ref: `${ref}-${tag}`, ticket: `SR-${tag}`, person: 'Max', personSub: sub('max'), articleId: art, deviceId: dev, siteId });
    expect((await issue('1', a.id, d.id, PORTAL_B)).body.error).toBe('stock_site');
    expect((await issue('1', b.id, e.id, PORTAL_B)).status).toBe(201);
    expect((await issue('1', b.id, e.id, PORTAL_B)).body.duplicate).toBe(true);
    expect((await issue('2', a.id, d.id)).status).toBe(201); // ohne siteId wie bisher
    const seen = (await portal('GET', `/api/integration/stock/issued?ticket=SR-${tag}&sub=${sub('max')}&${q}`)).body;
    expect(seen.ticket.map((x: Row) => x['serial_no'])).toEqual([`P2-${tag}`]);
    expect(seen.person.map((x: Row) => x['serial_no'])).toEqual([`P2-${tag}`]);
  });
});
