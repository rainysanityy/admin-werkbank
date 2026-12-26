/**
 * Besprechungen und Anwesenheit je Dienststelle gegen eine echte PostgreSQL.
 * Gina gehört zur Haupt-Dienststelle und zu A, Hugo nur zur Haupt-Dienststelle, Anna zu A, Ben zu B. Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const tag = `t${Date.now().toString(36)}`;
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Row = Record<string, unknown> & { id: string };

describe.skipIf(!HOST)('API gegen PostgreSQL: Besprechungen und Anwesenheit je Dienststelle', () => {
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
  const ids = async (who: string, url: string) => ((await call(who, 'GET', url)).body as Row[]).map((r) => r.id);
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

  it('zeigt und ändert Besprechungen nur an der eigenen Dienststelle', async () => {
    const meeting = (title: string, extra = {}) => ({ title: `${title} ${tag}`, meeting_date: '2027-02-01', ...extra });
    const item = { kind: 'task', text: `Kabel ziehen ${tag}`, owner_name: 'x', owner_sub: sub('anna') };
    const mine = await make('anna', '/api/meetings', meeting('Runde A', { series: `Serie A ${tag}`, participants: [{ name: 'Anna', person_sub: sub('anna') }, { name: 'Hugo', person_sub: sub('hugo') }], items: [item] }));
    const main = await make('hugo', '/api/meetings', meeting('Geheim'));
    expect(mine).toMatchObject({ site_id: A, site_name: `A ${tag}` });
    // Konten nur von der eigenen Dienststelle, sonst bleibt der Name
    expect((mine.participants as Row[]).map((p) => p.person_sub)).toEqual([sub('anna'), null]);
    expect(await ids('anna', '/api/meetings')).toEqual([mine.id]);
    expect(await ids('ben', '/api/meetings')).toEqual([]);
    expect(await ids('hugo', '/api/meetings')).toEqual(expect.arrayContaining([mine.id, main.id]));
    expect(await ids('hugo', `/api/meetings?site=${A}`)).toEqual([mine.id]);
    expect((await call('anna', 'GET', `/api/meetings?site=${H}`)).status).toBe(403);
    const u = `/api/meetings/${mine.id}`;
    const it0 = (mine.items as Row[])[0]!.id;
    await closed([['GET', u], ['PUT', u, { ...meeting('x'), version: 1 }], ['POST', `${u}/finalize`, {}], ['POST', `${u}/reopen`, {}], ['POST', `${u}/tasks`, {}],
      ['POST', `${u}/items/${it0}/task`, {}], ['DELETE', u], ['POST', '/api/meetings', meeting('x', { follow_up_of: mine.id })]]);
    expect((await call('anna', 'POST', '/api/meetings', meeting('x', { site_id: H }))).body.error).toBe('site_forbidden');
    const meta = JSON.stringify((await call('ben', 'GET', '/api/meetings/meta')).body);
    for (const x of ['anna', 'hugo', 'Serie A']) expect(meta).not.toContain(`${x} ${tag}`);
    expect(JSON.stringify((await call('hugo', 'GET', `/api/meetings/meta?site=${A}`)).body)).toContain(`anna ${tag}`);
    // Aufgabe entsteht an derselben Dienststelle; nach der Übergabe zeigt die Besprechung sie nicht mehr
    const made = (await call('anna', 'POST', `${u}/tasks`, {})).body;
    const task = made.created[0].task_id as string;
    expect((await call('anna', 'GET', `/api/tasks/${task}`)).body).toMatchObject({ site_id: A, assignees: [{ sub: sub('anna') }] });
    expect(made.meeting.items[0]).toMatchObject({ task_id: task, task_status: 'open', task_moved: false });
    await pool.query('UPDATE tasks SET site_id = $2, title = $3 WHERE id = $1', [task, H, `Verlegt ${tag}`]);
    const after = (await call('anna', 'GET', u)).body;
    expect(after).toMatchObject({ tasks_open: 0, items: [{ task_moved: true, task_title: null, task_status: null, task_number: null }] });
    // Folgetermin bleibt an der Dienststelle, auch wenn eine andere vorgegeben wäre
    expect(await make('gina', '/api/meetings', meeting('Runde A2', { follow_up_of: mine.id, site_id: H }))).toMatchObject({ site_id: A, items: [] });
  });

  it('führt die Anwesenheit je Dienststelle', async () => {
    const day = (await pool.query<{ d: string }>("SELECT to_char(current_date, 'YYYY-MM-DD') AS d")).rows[0]!.d;
    const entry = (person: string, extra = {}) => ({ kind: 'persoenlich', person_name: `${person} ${tag}`, start_date: day, end_date: day, ...extra });
    const range = `from=${day}&to=${day}`;
    const mine = await make('anna', '/api/team-calendar', entry('gina', { deputy_name: 'Hugo', deputy_sub: sub('hugo') }));
    expect(mine).toMatchObject({ site_id: A, person_sub: sub('gina'), deputy_sub: null });
    // Gleiche Person an der anderen Dienststelle: kein Konflikt, der den fremden Eintrag verrät
    const main = await make('hugo', '/api/team-calendar', entry('gina'));
    expect((await call('anna', 'POST', '/api/team-calendar', entry('gina'))).status).toBe(409);
    expect(await ids('anna', `/api/team-calendar?${range}`)).toEqual([mine.id]);
    expect(await ids('ben', `/api/team-calendar?${range}`)).toEqual([]);
    expect(await ids('hugo', `/api/team-calendar?${range}`)).toEqual(expect.arrayContaining([mine.id, main.id]));
    expect(await ids('hugo', `/api/team-calendar?${range}&site=${A}`)).toEqual([mine.id]);
    expect((await call('anna', 'GET', `/api/team-calendar?${range}&site=${H}`)).status).toBe(403);
    for (const [m, body] of [['PUT', entry('x')], ['DELETE', undefined]] as [Method, unknown][]) await closed([[m, `/api/team-calendar/${mine.id}`, body]]);
    const people = async (who: string) => JSON.stringify((await call(who, 'GET', '/api/team-calendar/people')).body);
    expect(await people('ben')).not.toContain(`gina ${tag}`);
    expect(await people('anna')).not.toContain(`hugo ${tag}`);
    // Startseite: nur das eigene Team, auch für die Haupt-Dienststelle
    const today = async (who: string) => ((await call(who, 'GET', '/api/home')).body.team_today as Row[]).map((r) => r.id);
    expect([await today('anna'), await today('ben')]).toEqual([[mine.id], []]);
    expect(await today('hugo')).toContain(main.id);
    expect(await today('hugo')).not.toContain(mine.id);
    // Reihen: gleiche Grenzen wie einmalige Einträge
    const row = await make('anna', '/api/team-calendar/series', { kind: 'mobil', person_name: 'Reihe A', weekdays: [1], start_date: '2027-05-03' });
    const seen = async (who: string) => (await call(who, 'GET', '/api/team-calendar?from=2027-05-03&to=2027-05-03')).body.filter((x: { series_id: string }) => x.series_id === row.id).length;
    expect([await seen('anna'), await seen('hugo'), await seen('ben')]).toEqual([1, 1, 0]);
    const rule = { kind: 'mobil', person_name: 'x', weekdays: [1], start_date: '2027-05-03' };
    await closed([['PUT', `/api/team-calendar/series/${row.id}`, rule], ['DELETE', `/api/team-calendar/series/${row.id}`, undefined],
      ['DELETE', `/api/team-calendar/series/${row.id}/days/2027-05-03`, undefined], ['PUT', `/api/team-calendar/series/${row.id}/days/2027-05-03`, {}],
      ['POST', `/api/team-calendar/series/${row.id}/days/2027-05-03`, { kind: 'mobil', person_name: 'x', start_date: '2027-05-03', end_date: '2027-05-03' }]]);
    expect((await call('anna', 'DELETE', `/api/team-calendar/series/${row.id}`)).status).toBe(200);
    expect((await call('anna', 'DELETE', `/api/team-calendar/${mine.id}`)).status).toBe(200);
    expect((await pool.query("SELECT details->>'site_id' AS s FROM audit_log WHERE action = 'team_calendar.delete' AND entity_id = $1", [mine.id])).rows[0].s).toBe(A);
  });
});
