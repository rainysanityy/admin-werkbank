/**
 * Mehrere Zuständige je Aufgabe: anlegen, ändern, Bahnen, Filter, Glocke, Fälligkeit, wiederkehrende Aufgaben,
 * Offboarding und Konto löschen gegen eine echte PostgreSQL (TEST_DB_HOST), sonst übersprungen.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { KeycloakAdmin } from '../src/keycloakAdmin.js';
import { PageAccess } from '../src/pageAccess.js';
import { laneAssignees, taskDueNotices } from '../src/routes/tasks.js';
import { runRecurrences } from '../src/routes/taskRecurrences.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { allSites } from './siteHelper.js';

describe('Bahnen nach Zuständigen', () => {
  it('ersetzt die Person der Ausgangsbahn, die übrigen bleiben', () => {
    expect(laneAssignees(['a', 'b'], 'c', 'a')).toEqual(['c', 'b']);
    expect(laneAssignees(['a', 'b'], 'b', 'a')).toEqual(['b']);
    expect(laneAssignees([], 'c')).toEqual(['c']);
    expect(laneAssignees(['a'], 'c', 'x')).toEqual(['a', 'c']);
    expect(laneAssignees(['a', 'b'], null, 'a')).toEqual([]);
  });
});

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.firma.de';

describe.skipIf(!HOST)('API gegen PostgreSQL: mehrere Zuständige', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const tag = randomUUID().slice(0, 8);
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const people = ['anna', 'ben', 'cora', 'dirk'] as const;
  type Who = (typeof people)[number];
  const sub = Object.fromEntries(people.map((p) => [p, randomUUID()])) as Record<Who, string>;
  const name = (w: Who) => `Name ${w} ${tag}`;
  const call = async (who: Who, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const token = await new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: `${who}-${tag}`, name: name(who), realm_access: { roles: ['werkbank-admin'] }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(sub[who]).setIssuedAt().setExpirationTime('5m').sign(key);
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${token}`, origin: ORIGIN } });
    return { status: res.statusCode, body: (res.body ? JSON.parse(res.body) : null) as any };
  };
  const make = async (title: string, subs: Who[], more: object = {}) => {
    const r = await call('anna', 'POST', '/api/tasks', { title: `${title} ${tag}`, assignee_subs: subs.map((s) => sub[s]), ...more });
    expect(r.status).toBe(201);
    return r.body;
  };
  const who = (t: { assignees: { sub: string }[] }) => t.assignees.map((a) => people.find((p) => sub[p] === a.sub));
  const bell = async (w: Who, kind: string, text: string) =>
    ((await call(w, 'GET', '/api/notifications')).body.items as { kind: string; title: string }[]).filter((n) => n.kind === kind && n.title.includes(`${text} ${tag}`)).length;
  const lastChange = async (id: string) => {
    const a = (await call('anna', 'GET', `/api/tasks/${id}`)).body.activity.filter((x: { field: string }) => x.field === 'assignee').at(-1);
    return [a.old_value, a.new_value];
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, ...Object.values(sub));
    const kc = {
      groupMemberIds: async (g: string) => new Set(g.includes('Admin') ? Object.values(sub) : []),
      getUser: async (id: string) => { const w = people.find((p) => sub[p] === id)!; return { id, username: `${w}-${tag}`, firstName: 'Name', lastName: w, enabled: true }; },
      logout: async () => undefined, deleteUser: async () => undefined,
    } as unknown as KeycloakAdmin;
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, null, null), kc,
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true },
    });
    for (const p of people) await call(p, 'GET', '/api/me');
    await new Promise((r) => setTimeout(r, 200));
  });
  afterAll(async () => { await app?.close(); await pool?.end(); });

  it('anlegen und ändern: Reihenfolge, Doppelte, Verlauf, Glocke nur für neu Zuständige', async () => {
    const t = await make('Umzug', ['ben', 'anna', 'ben']);
    expect(who(t)).toEqual(['ben', 'anna']);
    expect([await bell('ben', 'task.assigned', 'Umzug'), await bell('anna', 'task.assigned', 'Umzug')]).toEqual([1, 0]);

    const r = await call('anna', 'PUT', `/api/tasks/${t.id}`, { ...t, assignee_subs: [sub.ben, sub.cora] });
    expect(who(r.body)).toEqual(['ben', 'cora']);
    expect(await lastChange(t.id)).toEqual([`${name('ben')}, ${name('anna')}`, `${name('ben')}, ${name('cora')}`]);
    expect([await bell('ben', 'task.assigned', 'Umzug'), await bell('cora', 'task.assigned', 'Umzug')]).toEqual([1, 1]);

    // Ohne das Feld (ältere Oberfläche noch offen) bleiben die Zuständigen
    const keep = await call('anna', 'PUT', `/api/tasks/${t.id}`, { ...r.body, assignee_subs: undefined, title: `Umzug neu ${tag}` });
    expect(who(keep.body)).toEqual(['ben', 'cora']);
    expect((await call('anna', 'PUT', `/api/tasks/${t.id}`, { ...keep.body, assignee_subs: [sub.ben, 'gibt-es-nicht'] })).body).toMatchObject({ error: 'task_assignee' });
    expect((await call('anna', 'POST', '/api/tasks', { title: 'x', assignee_subs: Array.from({ length: 21 }, (_, i) => `s${i}`) })).status).toBe(400);
  });

  it('Filter, Suche und Startseite zeigen die Aufgabe bei allen Zuständigen', async () => {
    const t = await make('Gemeinsam', ['ben', 'cora']);
    const none = await make('Niemand', []);
    const ids = async (w: Who, q: string) => ((await call(w, 'GET', `/api/tasks?${q}`)).body as { id: string }[]).map((x) => x.id);
    for (const w of ['ben', 'cora'] as const) expect(await ids(w, 'assignee=me')).toContain(t.id);
    expect(await ids('dirk', 'assignee=me')).not.toContain(t.id);
    expect(await ids('dirk', `assignee=${sub.cora}`)).toContain(t.id);
    const free = await ids('dirk', 'assignee=none');
    expect([free.includes(none.id), free.includes(t.id)]).toEqual([true, false]);
    expect(await ids('dirk', `q=${encodeURIComponent(name('cora'))}`)).toContain(t.id);
    const hit = (await call('dirk', 'GET', `/api/search?q=${encodeURIComponent(`Gemeinsam ${tag}`)}`)).body;
    expect(JSON.stringify(hit)).toContain(`${name('ben')}, ${name('cora')}`);
    expect((await call('cora', 'GET', '/api/home')).body.tasks.items.map((x: { id: string }) => x.id)).toContain(t.id);
  });

  it('Bahnen: Ziehen tauscht nur die Person der Bahn', async () => {
    const t = await make('Bahn', ['ben', 'cora']);
    const move = (b: object) => call('anna', 'POST', `/api/tasks/${t.id}/move`, { status: 'open', before: null, ...b });
    expect(who((await move({ assignee_sub: sub.dirk, assignee_from: sub.ben })).body)).toEqual(['dirk', 'cora']);
    expect(await bell('dirk', 'task.assigned', 'Bahn')).toBe(1);
    expect(who((await move({ assignee_sub: sub.cora, assignee_from: sub.dirk })).body)).toEqual(['cora']);
    expect(who((await move({ status: 'progress' })).body)).toEqual(['cora']);
    expect(who((await move({ assignee_sub: null, assignee_from: sub.cora })).body)).toEqual([]);
    expect(who((await move({ assignee_sub: sub.ben })).body)).toEqual(['ben']);
  });

  it('Kommentare und Fälligkeit erreichen alle Zuständigen, jede Person einmal', async () => {
    const day = (await pool.query("SELECT to_char(current_date, 'YYYY-MM-DD') AS d")).rows[0].d;
    const t = await make('Fällig', ['ben', 'cora'], { due_date: day });
    await call('ben', 'POST', `/api/tasks/${t.id}/comments`, { body: 'Stand' });
    expect([await bell('anna', 'task.comment', 'Fällig'), await bell('ben', 'task.comment', 'Fällig'), await bell('cora', 'task.comment', 'Fällig')]).toEqual([1, 0, 1]);
    await taskDueNotices(pool); await taskDueNotices(pool);
    expect([await bell('ben', 'task.due', 'Fällig'), await bell('cora', 'task.due', 'Fällig')]).toEqual([1, 1]);
    // Später dazu: bekommt den Hinweis noch, die anderen nicht erneut
    const cur = (await call('anna', 'GET', `/api/tasks/${t.id}`)).body;
    await call('anna', 'PUT', `/api/tasks/${t.id}`, { ...cur, assignee_subs: [sub.ben, sub.cora, sub.dirk] });
    await taskDueNotices(pool);
    expect([await bell('ben', 'task.due', 'Fällig'), await bell('dirk', 'task.due', 'Fällig')]).toEqual([1, 1]);
  });

  it('Wiederkehrende Aufgaben legen Karten mit allen an, die noch dürfen', async () => {
    const r = await call('anna', 'POST', '/api/tasks/recurrences', { title: `Regel ${tag}`, freq: 'daily', assignee_subs: [sub.ben, sub.cora] });
    expect(r.status).toBe(201);
    expect(who(r.body)).toEqual(['ben', 'cora']);
    await pool.query("UPDATE werkbank_people SET role = 'extern' WHERE sub = $1", [sub.cora]);
    await runRecurrences(pool, new PageAccess(pool));
    const t = ((await call('anna', 'GET', '/api/tasks')).body as { id: string; title: string; assignees: { sub: string }[] }[]).find((x) => x.title === `Regel ${tag}`)!;
    expect(who(t)).toEqual(['ben']);
    expect((await call('anna', 'GET', `/api/tasks/${t.id}`)).body.description).toContain('Nicht alle hinterlegten Zuständigen');
    await pool.query("UPDATE werkbank_people SET role = 'admin' WHERE sub = $1", [sub.cora]);
  });

  it('Offboarding: die Nachfolge tritt an die Stelle der Person, weitere bleiben', async () => {
    const site_id = (await pool.query<{ id: string }>('SELECT id FROM werkbank.sites WHERE is_main')).rows[0]!.id;
    const a = await make('Übergabe A', ['cora', 'ben'], { site_id });
    const b = await make('Übergabe B', ['cora', 'dirk'], { site_id });
    const rule = (await call('anna', 'POST', '/api/tasks/recurrences', { title: `Regel B ${tag}`, freq: 'yearly', assignee_subs: [sub.dirk, sub.cora], site_id })).body;
    const o = await call('anna', 'POST', '/api/offboarding', { person_name: name('cora'), person_sub: sub.cora, last_day: '2027-01-31', successor_sub: sub.dirk, site_id });
    expect(o.status).toBe(201);
    expect((await call('anna', 'POST', `/api/offboarding/${o.body.id}/transfer`, { what: ['tasks', 'recurrences'] })).status).toBe(200);
    expect(who((await call('anna', 'GET', `/api/tasks/${a.id}`)).body)).toEqual(['dirk', 'ben']);
    expect(who((await call('anna', 'GET', `/api/tasks/${b.id}`)).body)).toEqual(['dirk']);
    expect(await lastChange(a.id)).toEqual([`${name('cora')}, ${name('ben')}`, `${name('dirk')}, ${name('ben')}`]);
    const rules = (await call('anna', 'GET', '/api/tasks/recurrences')).body as { id: string; assignees: { sub: string }[] }[];
    expect(who(rules.find((x) => x.id === rule.id)!)).toEqual(['dirk']);
  });

  it('Konto löschen: Person verschwindet aus offenen Aufgaben, bei erledigten bleibt sie stehen', async () => {
    const open = await make('Offen', ['ben', 'dirk']);
    const done = await make('Fertig', ['ben', 'dirk'], { status: 'done' });
    const r = await call('anna', 'DELETE', `/api/admin/users/${sub.dirk}`, { confirm: `dirk-${tag}` });
    expect(r).toMatchObject({ status: 200, body: { ok: true } });
    expect(r.body.error).toBeUndefined();
    expect(who((await call('anna', 'GET', `/api/tasks/${open.id}`)).body)).toEqual(['ben']);
    expect(await lastChange(open.id)).toEqual([`${name('ben')}, ${name('dirk')}`, name('ben')]);
    expect(who((await call('anna', 'GET', `/api/tasks/${done.id}`)).body)).toEqual(['ben', 'dirk']);
  });
});
