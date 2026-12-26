/**
 * Aufgaben, Projekte und wiederkehrende Aufgaben je Dienststelle gegen eine echte PostgreSQL.
 * Gina gehört zur Haupt-Dienststelle und zu A, Hugo nur zur Haupt-Dienststelle, Anna zu A, Ben zu B. Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { PageAccess } from '../src/pageAccess.js';
import { runRecurrences } from '../src/routes/taskRecurrences.js';
import { taskDueNotices } from '../src/routes/tasks.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const tag = `t${Date.now().toString(36)}`;
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Row = Record<string, unknown> & { id: string };

describe.skipIf(!HOST)('API gegen PostgreSQL: Aufgaben je Dienststelle', () => {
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

  it('zeigt und ändert Aufgaben nur an der eigenen Dienststelle', async () => {
    const mine = await make('anna', '/api/tasks', { title: `Router tauschen ${tag}`, labels: [`etikett-${tag}`], assignee_subs: [sub('anna')] });
    const main = await make('gina', '/api/tasks', { title: `Geheim Haupt ${tag}`, site_id: H, assignee_subs: [sub('hugo')] });
    expect(mine).toMatchObject({ site_id: A, site_name: `A ${tag}` });
    expect(await ids('anna', '/api/tasks')).toEqual([mine.id]);
    expect(await ids('ben', '/api/tasks')).toEqual([]);
    expect(await ids('hugo', '/api/tasks')).toEqual(expect.arrayContaining([mine.id, main.id]));
    expect(await ids('hugo', `/api/tasks?site=${A}`)).toEqual([mine.id]);
    expect((await call('anna', 'GET', `/api/tasks?site=${H}`)).status).toBe(403);
    expect((await call('anna', 'GET', `/api/tasks/${main.id}`)).status).toBe(404);
    expect((await call('ben', 'GET', '/api/tasks/labels')).body).toEqual([]);
    expect((await call('anna', 'POST', '/api/tasks', { title: 'x', site_id: H })).body.error).toBe('site_forbidden');
    const item = (await make('anna', `/api/tasks/${mine.id}/checklist`, { text: 'Kabel' })).id;
    await closed([['GET', `/api/tasks/${mine.id}`], ['PUT', `/api/tasks/${mine.id}`, { title: 'x', version: 1 }], ['POST', `/api/tasks/${mine.id}/move`, { status: 'done' }],
      ['POST', `/api/tasks/${mine.id}/schedule`, { start_date: null, due_date: null }], ['POST', `/api/tasks/${mine.id}/comments`, { body: 'x' }],
      ['POST', `/api/tasks/${mine.id}/checklist`, { text: 'x' }], ['PUT', `/api/tasks/${mine.id}/checklist/${item}`, { done: true }],
      ['DELETE', `/api/tasks/${mine.id}/checklist/${item}`], ['DELETE', `/api/tasks/${mine.id}`]]);
    // Suche, Startseite und Protokoll
    const found = async (who: string) => ((await call(who, 'GET', `/api/search?q=${tag}`)).body.results as Row[]).filter((r) => r.type === 'task').map((r) => r.id);
    expect(await found('anna')).toEqual([mine.id]);
    expect(await found('ben')).toEqual([]);
    expect((await call('anna', 'GET', '/api/home')).body).toMatchObject({ tasks: { open: 1, mine: 1 }, team_tasks: { open: 1 } });
    expect((await call('ben', 'GET', '/api/home')).body).toMatchObject({ tasks: { open: 0 }, team_tasks: { open: 0, people: [], projects: [] } });
    const audit = JSON.stringify((await call('anna', 'GET', '/api/audit?limit=200')).body);
    expect(audit).toContain(`Router tauschen ${tag}`);
    expect(audit).not.toContain(`Geheim Haupt ${tag}`);
    // Spalten gelten für alle: lesen ja, ändern nur Haupt-Dienststelle
    const cols = (await call('anna', 'GET', '/api/tasks/columns')).body;
    expect((await call('anna', 'PUT', '/api/tasks/columns', { columns: cols })).body.error).toBe('site_scope');
    // Verschieben vor eine Karte, die es für die Person nicht gibt
    expect((await call('anna', 'POST', `/api/tasks/${mine.id}/move`, { status: 'open', before: main.id })).status).toBe(409);
  });

  it('nimmt nur Zuständige, Projekte und Server derselben Dienststelle', async () => {
    const hA = await host('anna', 'a-srv', '10.71.0.1', A);
    const hH = await host('gina', 'h-srv', '10.71.0.2', H);
    const pA = await make('anna', '/api/tasks/projects', { name: `Umzug ${tag}` });
    const pB = await make('ben', '/api/tasks/projects', { name: `Umzug ${tag}` });
    expect(await ids('anna', '/api/tasks/projects')).toEqual([pA.id]);
    expect(await ids('hugo', '/api/tasks/projects')).toEqual(expect.arrayContaining([pA.id, pB.id]));
    await closed([['PUT', `/api/tasks/projects/${pA.id}`, { name: 'x' }], ['POST', `/api/tasks/projects/${pA.id}/shift`, { days: 1 }], ['DELETE', `/api/tasks/projects/${pA.id}`]]);
    const people = (await call('anna', 'GET', '/api/tasks/people')).body as { name: string; sites: string[] }[];
    expect(people.filter((p) => p.name.endsWith(tag)).map((p) => [p.name.split(' ')[0], p.sites])).toEqual([['anna', [A]], ['gina', [A]]]);
    for (const [body, error] of [[{ assignee_subs: [sub('hugo')] }, 'task_assignee'], [{ project_id: pB.id }, 'task_project'], [{ host_ids: [hH] }, 'task_host']] as const) {
      expect((await call('anna', 'POST', '/api/tasks', { title: 'x', ...body })).body.error).toBe(error);
    }
    // Umhängen an eine andere Dienststelle: alles muss dort passen
    const t = await make('gina', '/api/tasks', { title: `Wechsel ${tag}`, site_id: H, host_ids: [hH] });
    const put = (b: object) => call('gina', 'PUT', `/api/tasks/${t.id}`, { title: `Wechsel ${tag}`, version: 1, site_id: A, ...b });
    expect((await put({ host_ids: [hH] })).body.error).toBe('task_host');
    expect(await put({ host_ids: [hA], assignee_subs: [sub('anna')], project_id: pA.id })).toMatchObject({ status: 200, body: { site_id: A, project_name: `Umzug ${tag}` } });
    expect((await call('anna', 'GET', `/api/tasks/${t.id}`)).body).toMatchObject({ hosts: [{ id: hA }] });
    // Zieht der Server um, verschwindet er aus der Aufgabe, statt seinen Namen zu zeigen
    await pool.query('UPDATE hosts SET site_id = $2 WHERE id = $1', [hA, H]);
    const after = (await call('anna', 'GET', `/api/tasks/${t.id}`)).body;
    expect(after).toMatchObject({ hosts: [], host_ids: [], host_name: null });
    expect((await call('anna', 'PUT', `/api/tasks/${t.id}`, { ...after, description: 'neu', site_id: undefined })).status).toBe(200);
  });

  it('legt wiederkehrende Aufgaben an der Dienststelle der Regel an', async () => {
    const r = await make('anna', '/api/tasks/recurrences', { title: `Prüfen ${tag}`, freq: 'daily', assignee_subs: [sub('anna')] });
    expect(await ids('anna', '/api/tasks/recurrences')).toEqual([r.id]);
    expect(await ids('ben', '/api/tasks/recurrences')).toEqual([]);
    await closed([['PUT', `/api/tasks/recurrences/${r.id}`, { title: 'x', freq: 'daily', version: 1 }], ['POST', `/api/tasks/recurrences/${r.id}/run`, {}], ['DELETE', `/api/tasks/recurrences/${r.id}`]]);
    await runRecurrences(pool, new PageAccess(pool));
    const made = ((await call('anna', 'GET', '/api/tasks')).body as Row[]).find((t) => t.recurrence_id === r.id);
    expect(made).toMatchObject({ site_id: A, assignees: [{ sub: sub('anna') }], recurrence_title: `Prüfen ${tag}` });
  });

  it('erinnert nur Personen, die die Aufgabe noch sehen dürfen', async () => {
    const day = (await pool.query("SELECT to_char(current_date, 'YYYY-MM-DD') AS d")).rows[0].d;
    const t = await make('gina', '/api/tasks', { title: `Gewechselt ${tag}`, site_id: H, assignee_subs: [sub('gina')], due_date: day });
    await make('anna', '/api/tasks', { title: `Niemand ${tag}`, due_date: day });
    // Zuständig ist jetzt Ben, der nicht (mehr) zur Haupt-Dienststelle gehört
    await pool.query('UPDATE task_assignees SET sub = $2, username = $3, name = $3 WHERE task_id = $1', [t.id, sub('ben'), `ben-${tag}`]);
    await taskDueNotices(pool);
    const has = async (who: string, x: string) => (await bell(who)).some((n) => n.includes(`${x} ${tag}`));
    expect([await has('ben', 'Gewechselt'), await has('hugo', 'Gewechselt'), await has('anna', 'Gewechselt')]).toEqual([false, true, false]);
    expect([await has('ben', 'Niemand'), await has('hugo', 'Niemand'), await has('anna', 'Niemand')]).toEqual([false, true, true]);
    expect(((await call('ben', 'GET', '/api/home')).body.tasks as { items: unknown[] }).items).toEqual([]);
    await call('hugo', 'POST', `/api/tasks/${t.id}/comments`, { body: 'Kommentar' });
    expect((await bell('ben')).join()).not.toContain(tag);
  });
});
