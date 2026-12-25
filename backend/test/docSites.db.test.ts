/**
 * Dokumentation und Abteilungs-Links je Dienststelle gegen eine echte PostgreSQL.
 * Gina gehört zur Haupt-Dienststelle und zu A, Hugo nur zur Haupt-Dienststelle, Anna zu A, Ben zu B. Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { runNoticeJob } from '../src/notify.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const tag = `t${Date.now().toString(36)}`;
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Row = Record<string, unknown> & { id: string };

describe.skipIf(!HOST)('API gegen PostgreSQL: Doku und Abteilungs-Links je Dienststelle', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  let H = '', A = '', B = '';
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const sub = (who: string) => `sub-${who}-${tag}`;
  const call = async (who: string, method: Method, url: string, payload?: unknown) => {
    const tok = await new SignJWT({ typ: 'Bearer', azp: 'werkbank-frontend', preferred_username: `${who}-${tag}`, name: `${who} ${tag}`, realm_access: { roles: ['werkbank-admin'] }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(sub(who)).setIssuedAt().setExpirationTime('5m').sign(key);
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${tok}`, origin: ORIGIN } });
    let body = null; try { body = JSON.parse(res.body); } catch { body = res.body; }
    return { status: res.statusCode, body };
  };
  const make = async (who: string, url: string, body: unknown) => {
    const r = await call(who, 'POST', url, body);
    expect(r).toMatchObject({ status: 201 });
    return r.body as Row;
  };
  const docs = async (who: string, q = '') => (await call(who, 'GET', `/api/docs${q}`)).body as { folders: Row[]; docs: Row[] };
  const docIds = async (who: string, q = '') => (await docs(who, q)).docs.map((d) => d.id);
  const links = async (who: string, q = '') => ((await call(who, 'GET', `/api/team-links${q}`)).body as Row[]).map((l) => l.id);
  const bell = async (who: string) => ((await call(who, 'GET', '/api/notifications?limit=100')).body.items as { title: string }[]).map((n) => n.title);
  /** ben (B) bekommt 404, hugo (Haupt-Dienststelle, nicht bei A) darf nur lesen */
  const closed = async (list: [Method, string, unknown?][]) => {
    for (const [m, url, body] of list) {
      expect({ m, url, status: (await call('ben', m, url, body)).status }).toEqual({ m, url, status: 404 });
      if (m !== 'GET') expect({ m, url, error: (await call('hugo', m, url, body)).body.error }).toEqual({ m, url, error: 'site_forbidden' });
    }
  };
  const host = async (who: string, name: string, ip: string, site_id: string) =>
    (await make(who, '/api/hosts', { hostname: `${name}-${tag}`, ip, kind: 'server', environment: 'prod', site_id })).id;

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256'); key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 6, options: '-c search_path=werkbank' });
    const mk = async (n: string) => (await pool.query<{ id: string }>('INSERT INTO sites (name, sort_order) VALUES ($1, 90) RETURNING id', [`${n} ${tag}`])).rows[0]!.id;
    H = (await pool.query('SELECT id FROM sites WHERE is_main')).rows[0].id; A = await mk('A'); B = await mk('B');
    for (const [who, site] of [['gina', H], ['gina', A], ['hugo', H], ['anna', A], ['ben', B]] as const) {
      await pool.query(`INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $2, $3, 'admin') ON CONFLICT DO NOTHING`, [sub(who), `${who}-${tag}`, `${who} ${tag}`]);
      await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) VALUES ($1, $2, 'test') ON CONFLICT DO NOTHING`, [site, sub(who)]);
    }
    app = await buildApp({ pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultLock: { required: false }, vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }), requiredRole: 'werkbank-admin', requireMfa: true } });
  });
  afterAll(async () => { await app?.close(); await pool?.end(); });

  it('zeigt und ändert Ordner und Dokumente nur an der eigenen Dienststelle', async () => {
    const page = (title: string, extra = {}) => ({ title: `${title} ${tag}`, content: `Text ${title} ${tag}`, ...extra });
    const fa = await make('anna', '/api/docs/folders', { name: `Runbooks ${tag}` });
    const fh = await make('hugo', '/api/docs/folders', { name: `Runbooks ${tag}` });
    const mine = await make('anna', '/api/docs', page('Router', { folder_id: fa.id }));
    const loose = await make('anna', '/api/docs', page('Notiz'));
    const main = await make('hugo', '/api/docs', page('Geheim', { folder_id: fh.id }));
    expect((await docIds('anna')).sort()).toEqual([mine.id, loose.id].sort());
    expect((await docs('anna')).folders.map((f) => [f.id, f.site_id, f.site_name])).toEqual([[fa.id, A, `A ${tag}`]]);
    expect(await docs('ben')).toMatchObject({ folders: [], docs: [] });
    expect(await docIds('hugo')).toEqual(expect.arrayContaining([mine.id, main.id]));
    expect((await docIds('hugo', `?site=${A}`)).sort()).toEqual([mine.id, loose.id].sort());
    expect((await call('anna', 'GET', `/api/docs?site=${H}`)).status).toBe(403);
    const found = async (who: string) => ((await call(who, 'GET', `/api/docs/search?q=${tag}`)).body as Row[]).map((r) => r.id);
    expect([(await found('anna')).includes(main.id), (await found('ben')).length, (await found('hugo')).includes(mine.id)]).toEqual([false, 0, true]);
    expect(JSON.stringify((await call('anna', 'GET', `/api/search?q=${tag}`)).body)).not.toContain('Geheim');
    const body = page('Router', { folder_id: fa.id, base_version: 1 });
    await closed([['GET', `/api/docs/${mine.id}`], ['PUT', `/api/docs/${mine.id}`, body], ['DELETE', `/api/docs/${mine.id}`],
      ['PUT', `/api/docs/folders/${fa.id}`, { name: 'x' }], ['PUT', `/api/docs/folders/${fa.id}/access`, { roles: null }], ['DELETE', `/api/docs/folders/${fa.id}`]]);
    // Fremde Ordner sind als Ziel unbekannt
    expect((await call('anna', 'POST', '/api/docs', page('x', { folder_id: fh.id }))).body.error).toBe('folder_unknown');
    expect((await call('hugo', 'POST', '/api/docs', page('x', { folder_id: fa.id }))).body.error).toBe('site_forbidden');
    expect((await call('anna', 'POST', '/api/docs', page('x', { site_id: H }))).body.error).toBe('site_forbidden');
    expect((await call('anna', 'POST', '/api/docs/folders', { name: 'x', parent_id: fh.id })).body.error).toBe('folder_unknown');
    expect((await call('gina', 'PUT', `/api/docs/folders/${fa.id}`, { name: 'x', parent_id: fh.id })).body.error).toBe('folder_site');
    // Verantwortliche nur aus der Dienststelle des Dokuments
    const people = async (who: string) => JSON.stringify((await call(who, 'GET', '/api/docs/people')).body);
    expect(await people('ben')).not.toContain(`anna ${tag}`);
    expect(await people('anna')).not.toContain(`hugo ${tag}`);
    expect((await call('anna', 'PUT', `/api/docs/${mine.id}`, { ...body, owner_sub: sub('hugo') })).body.error).toBe('doc_owner');
    // Übergabe: Ordner der anderen Dienststelle wählen, danach sieht die alte es nicht mehr
    expect((await call('gina', 'PUT', `/api/docs/${mine.id}`, { ...body, folder_id: fh.id })).status).toBe(200);
    expect((await call('anna', 'GET', `/api/docs/${mine.id}`)).status).toBe(404);
    expect((await call('gina', 'GET', `/api/docs/${mine.id}`)).body.site_id).toBe(H);
  });

  it('meldet fällige Prüfungen nur an die eigene Dienststelle', async () => {
    const due = { content: 'x', review_due: '2020-01-01' };
    const mine = await make('anna', '/api/docs', { title: `Fällig A ${tag}`, ...due });
    const main = await make('hugo', '/api/docs', { title: `Fällig Haupt ${tag}`, ...due, owner_sub: sub('hugo') });
    await runNoticeJob(pool, {});
    const has = async (who: string, what: string) => (await bell(who)).some((t) => t.includes(`${what} ${tag}`));
    expect([await has('anna', 'Fällig A'), await has('anna', 'Fällig Haupt'), await has('ben', 'Fällig A'), await has('hugo', 'Fällig Haupt')]).toEqual([true, false, false, true]);
    const home = async (who: string) => JSON.stringify((await call(who, 'GET', '/api/home')).body.doc_reviews);
    expect([(await home('anna')).includes(mine.id), (await home('anna')).includes(main.id), (await home('ben')).includes(mine.id)]).toEqual([true, false, false]);
    // Protokoll: Löschen steht nur bei der eigenen Dienststelle
    expect((await call('anna', 'DELETE', `/api/docs/${mine.id}`)).status).toBe(200);
    const entry = (await pool.query(`SELECT details->>'site_id' AS site_id FROM audit_log WHERE action = 'doc.delete' AND entity_id = $1`, [mine.id])).rows[0];
    expect(entry.site_id).toBe(A);
  });

  it('führt je Dienststelle eigene Abteilungs-Links', async () => {
    const link = (title: string, extra = {}) => ({ title: `${title} ${tag}`, url: 'https://x.example', ...extra });
    const cat = await make('anna', '/api/team-links/categories', { name: `Wichtig ${tag}` });
    const other = await make('hugo', '/api/team-links/categories', { name: `Wichtig ${tag}` });
    const mine = await make('anna', '/api/team-links', link('Wiki', { category_id: cat.id }));
    const main = await make('hugo', '/api/team-links', link('Haupt', { category_id: other.id }));
    expect(await links('anna')).toEqual([mine.id]);
    expect(await links('ben')).toEqual([]);
    // Haupt-Dienststelle: eigene Liste, andere auf Auswahl
    expect(await links('hugo')).toContain(main.id);
    expect(await links('hugo')).not.toContain(mine.id);
    expect(await links('hugo', `?site=${A}`)).toEqual([mine.id]);
    expect((await call('anna', 'GET', `/api/team-links?site=${H}`)).status).toBe(403);
    const cats = async (who: string, q = '') => ((await call(who, 'GET', `/api/team-links/categories${q}`)).body as Row[]).map((c) => c.id);
    expect([await cats('anna'), await cats('ben'), await cats('hugo', `?site=${A}`)]).toEqual([[cat.id], [], [cat.id]]);
    expect((await call('anna', 'POST', '/api/team-links', link('x', { category_id: other.id }))).status).toBe(400);
    expect((await call('hugo', 'POST', '/api/team-links', link('x', { site_id: A }))).body.error).toBe('site_forbidden');
    await closed([['PUT', `/api/team-links/${mine.id}`, link('x')], ['DELETE', `/api/team-links/${mine.id}`],
      ['PUT', `/api/team-links/categories/${cat.id}`, { name: 'x' }], ['DELETE', `/api/team-links/categories/${cat.id}`]]);
    // Reihenfolge fremder Links bleibt unverändert
    const sort = async () => (await pool.query('SELECT sort_order FROM team_links WHERE id = $1', [main.id])).rows[0].sort_order;
    const before = await sort();
    await call('anna', 'PUT', '/api/team-links/order', { ids: [mine.id, main.id] });
    expect(await sort()).toBe(before);
  });
});
