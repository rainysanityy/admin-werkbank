/**
 * Wiederkehrende Aufgaben, Doku-Überprüfung (Verantwortliche, Prüfintervall, Nachweis) und Startseite je Rolle
 * gegen eine echte PostgreSQL (TEST_DB_HOST), sonst übersprungen.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import { allSites } from './siteHelper.js';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { PageAccess } from '../src/pageAccess.js';
import { DOC_REVIEW_SQL } from '../src/routes/docs.js';
import { runRecurrences } from '../src/routes/taskRecurrences.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.firma.de';

describe.skipIf(!HOST)('API gegen PostgreSQL: Wiederkehrend, Doku-Prüfung, Startseite je Rolle', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const tag = randomUUID().slice(0, 8);
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const roleOf = { admin: ['werkbank-admin'], lead: ['werkbank-abteilungsleiter'], lead2: ['werkbank-abteilungsleiter'] };
  const token = (who: string, roles: string[]) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: who, name: `Name ${who}`, realm_access: { roles }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${who}`)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (who: keyof typeof roleOf, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(`${who}-${tag}`, roleOf[who])}`, origin: ORIGIN } });
    let body: unknown = null; try { body = res.body ? JSON.parse(res.body) : null; } catch { body = res.body; }
    return { status: res.statusCode, body: body as any };
  };
  const PAGES = ['aufgaben', 'doku', 'anwesenheit'];
  const setLead = async (want: Record<string, 'read' | 'write'>) => {
    const cur = (await call('admin', 'GET', '/api/admin/roles')).body.grants as { page: string; role: string; level: string }[];
    const keep = cur.filter((g) => !(g.role === 'lead' && PAGES.includes(g.page))).map(({ page, role, level }) => ({ page, role, level }));
    expect((await call('admin', 'PUT', '/api/admin/roles', { grants: [...keep, ...Object.entries(want).map(([page, level]) => ({ page, role: 'lead', level }))] })).status).toBe(200);
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, ...Object.keys(roleOf).map((w) => `sub-${w}-${tag}`));
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000,
      vaultCrypto: createVaultCrypto(null, null, null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true },
    });
    for (const who of ['admin', 'lead', 'lead2'] as const) await call(who, 'GET', '/api/me');
    await new Promise((r) => setTimeout(r, 200));
  });
  afterAll(async () => {
    await setLead({}).catch(() => undefined);
    await call('admin', 'PUT', '/api/home/rollen/lead', { layout: [] }).catch(() => undefined);
    await app?.close(); await pool?.end();
  });

  it('Wiederkehrende Aufgabe: legt im Vorlauf genau einmal an, überspringt bei offener Aufgabe, Freigaben', async () => {
    await setLead({});
    expect((await call('lead', 'GET', '/api/tasks/recurrences')).status).toBe(403);
    await setLead({ aufgaben: 'write' });
    const pages = new PageAccess(pool);
    const rule = {
      title: `Zertifikate prüfen ${tag}`, description: 'Ablaufdaten ansehen', priority: 'high', assignee_subs: [`sub-admin-${tag}`],
      labels: ['Zertifikate'], checklist: ['Zertifikats-Ablauf ansehen', 'Verlängerungen beantragen'],
      freq: 'monthly', month_day: 1, lead_days: 3, start_from: '2027-01-01',
    };
    expect((await call('lead', 'POST', '/api/tasks/recurrences', { ...rule, freq: 'weekly' })).status).toBe(400); // ohne Wochentag
    const created = await call('lead', 'POST', '/api/tasks/recurrences', rule);
    expect(created.status).toBe(201);
    const r = created.body;
    expect(r).toMatchObject({ next_due: '2027-01-01', next_create: '2026-12-29', rule_text: 'Monatlich am 1.', assignees: [{ sub: `sub-admin-${tag}`, name: `Name admin-${tag}` }] });
    expect(r.upcoming).toEqual(['2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01']);

    const tasksOf = async () => (await pool.query<{ id: string; number: number; due: string; status: string; assignees: string[]; priority: string; labels: string[] }>(
      `SELECT id, number, to_char(due_date, 'YYYY-MM-DD') AS due, status, ARRAY(SELECT sub FROM task_assignees a WHERE a.task_id = tasks.id ORDER BY a.position) AS assignees, priority, labels FROM tasks WHERE recurrence_id = $1 ORDER BY number`, [r.id])).rows;
    await runRecurrences(pool, pages, '2026-12-28');
    expect(await tasksOf()).toHaveLength(0);
    await runRecurrences(pool, pages, '2026-12-29');
    await runRecurrences(pool, pages, '2026-12-29'); // zweiter Lauf (z. B. anderer Bastion-Knoten): nichts doppelt
    let ts = await tasksOf();
    expect(ts).toHaveLength(1);
    expect(ts[0]).toMatchObject({ due: '2027-01-01', status: 'open', assignees: [`sub-admin-${tag}`], priority: 'high', labels: ['Zertifikate'] });
    const detail = (await call('admin', 'GET', `/api/tasks/${ts[0]!.id}`)).body;
    expect(detail.checklist.map((c: { text: string }) => c.text)).toEqual(rule.checklist);
    expect(detail.recurrence_title).toBe(rule.title);
    expect(detail.activity[0]).toMatchObject({ actor_name: 'Wiederkehrend', field: 'created' });

    // Februar: letzte Aufgabe noch offen → übersprungen
    await runRecurrences(pool, pages, '2027-01-29');
    expect(await tasksOf()).toHaveLength(1);
    let list = (await call('lead', 'GET', '/api/tasks/recurrences')).body.find((x: { id: string }) => x.id === r.id);
    expect(list).toMatchObject({ next_due: '2027-03-01', skipped_count: 1, last_skipped_due: '2027-02-01', created_count: 1, last_task_number: ts[0]!.number });

    // erledigt → März wird angelegt
    const done = (await call('admin', 'GET', '/api/tasks/columns')).body.find((c: { status: string }) => c.status === 'done');
    expect((await call('admin', 'POST', `/api/tasks/${ts[0]!.id}/move`, { column_id: done.id })).status).toBe(200);
    await runRecurrences(pool, pages, '2027-02-26');
    ts = await tasksOf();
    expect(ts.map((t) => t.due)).toEqual(['2027-01-01', '2027-03-01']);

    // sofort anlegen (Knopf „Jetzt anlegen“) rückt weiter
    const run = await call('lead', 'POST', `/api/tasks/recurrences/${r.id}/run`);
    expect(run.status).toBe(200);
    expect(run.body.due).toBe('2027-04-01');
    list = (await call('lead', 'GET', '/api/tasks/recurrences')).body.find((x: { id: string }) => x.id === r.id);
    expect(list.next_due).toBe('2027-05-01');

    // Rhythmus ändern berechnet neu; alte Version → 409; pausiert legt nichts an
    const upd = await call('lead', 'PUT', `/api/tasks/recurrences/${r.id}`, { ...rule, month_day: null, month_week: 2, weekday: 2, start_from: '2027-05-01', active: false, version: list.version });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ next_due: '2027-05-11', rule_text: 'Monatlich am zweiten Dienstag', active: false });
    expect((await call('lead', 'PUT', `/api/tasks/recurrences/${r.id}`, { ...rule, version: list.version })).status).toBe(409);
    await runRecurrences(pool, pages, '2027-05-20');
    expect(await tasksOf()).toHaveLength(3);

    // Löschen: nur Admin oder wer angelegt hat; Aufgaben bleiben
    await setLead({ aufgaben: 'write' });
    expect((await call('lead2', 'DELETE', `/api/tasks/recurrences/${r.id}`)).status).toBe(403);
    expect((await call('lead', 'DELETE', `/api/tasks/recurrences/${r.id}`)).status).toBe(200);
    expect((await pool.query('SELECT count(*)::int AS n FROM tasks WHERE id = $1', [ts[0]!.id])).rows[0].n).toBe(1);
  });

  it('Aufgaben mit mehreren Servern und Monitoren: Filter, Bahn, Verlauf, Löschen eines Servers, Regel', async () => {
    const h = async (n: string, ip: string) => (await pool.query<{ id: string }>(`INSERT INTO hosts (hostname, ip, kind) VALUES ($1, $2, 'vm') RETURNING id`, [`${n}-${tag}`, ip])).rows[0]!.id;
    const h1 = await h('multi-a', '10.98.0.1'); const h2 = await h('multi-b', '10.98.0.2'); const h3 = await h('multi-c', '10.98.0.3');
    const m1 = (await pool.query<{ id: string }>(`INSERT INTO monitors (name, kind, target) VALUES ($1, 'ping', '10.98.0.1') RETURNING id`, [`Mon ${tag}`])).rows[0]!.id;
    const site_id = (await pool.query<{ id: string }>('SELECT main_site() AS id')).rows[0]!.id; // dort liegen die Server
    try {
      const c = await call('admin', 'POST', '/api/tasks', { title: `Patch ${tag}`, site_id, host_ids: [h1, h2, h1], monitor_ids: [m1] });
      expect(c.status).toBe(201);
      expect(c.body.host_ids).toEqual([h1, h2]);
      expect(c.body.hosts.map((x: { name: string }) => x.name)).toEqual([`multi-a-${tag}`, `multi-b-${tag}`]);
      expect(c.body.host_id).toBe(h1);
      expect(c.body.monitors).toEqual([{ id: m1, name: `Mon ${tag}` }]);
      expect((await call('admin', 'POST', '/api/tasks', { title: 'x', host_ids: [randomUUID()] })).body.error).toBe('task_host');
      expect((await call('admin', 'POST', '/api/tasks', { title: 'x', host_ids: Array.from({ length: 21 }, () => randomUUID()) })).status).toBe(400);
      // Filter je Server/Monitor findet die Aufgabe über jeden Eintrag
      for (const q of [`host=${h2}`, `monitor=${m1}`]) expect((await call('admin', 'GET', `/api/tasks?${q}`)).body.map((t: { id: string }) => t.id)).toContain(c.body.id);
      expect((await call('admin', 'GET', `/api/tasks?host=${h3}`)).body.map((t: { id: string }) => t.id)).not.toContain(c.body.id);
      // Ändern: Server dazu, Verlauf mit allen Namen
      const u = await call('admin', 'PUT', `/api/tasks/${c.body.id}`, { title: c.body.title, host_ids: [h1, h2, h3], monitor_ids: [], version: c.body.version });
      expect(u.status).toBe(200);
      expect(u.body.host_ids).toEqual([h1, h2, h3]);
      expect(u.body.monitor_ids).toEqual([]);
      const act = (await call('admin', 'GET', `/api/tasks/${c.body.id}`)).body.activity as { field: string; old_value: string; new_value: string }[];
      expect(act.find((a) => a.field === 'host')).toMatchObject({ old_value: `multi-a-${tag}, multi-b-${tag}`, new_value: `multi-a-${tag}, multi-b-${tag}, multi-c-${tag}` });
      // Bahn „Server“: gewählter Server wird erster, die anderen bleiben; „ohne Server“ leert
      const col = u.body.column_id;
      expect((await call('admin', 'POST', `/api/tasks/${c.body.id}/move`, { column_id: col, host_id: h3 })).body.host_ids).toEqual([h3, h1, h2]);
      // Server löschen: verschwindet aus der Aufgabe, Aufgabe bleibt
      await pool.query('DELETE FROM hosts WHERE id = $1', [h1]);
      expect((await call('admin', 'GET', `/api/tasks/${c.body.id}`)).body.host_ids).toEqual([h3, h2]);
      // Steckbrief zeigt die Aufgabe bei jedem Server
      expect((await call('admin', 'GET', `/api/hosts/${h2}/profile`)).body.tasks.map((t: { id: string }) => t.id)).toContain(c.body.id);
      expect((await call('admin', 'POST', `/api/tasks/${c.body.id}/move`, { column_id: col, host_id: null })).body.host_ids).toEqual([]);
      // Wiederkehrende Regel mit mehreren Servern gibt sie an die Aufgabe weiter
      const r = await call('admin', 'POST', '/api/tasks/recurrences', { title: `Multi ${tag}`, site_id, freq: 'weekly', weekday: 1, host_ids: [h2, h3], monitor_ids: [m1] });
      expect(r.status).toBe(201);
      expect(r.body.hosts.length).toBe(2);
      const run = await call('admin', 'POST', `/api/tasks/recurrences/${r.body.id}/run`);
      expect(run.status).toBe(200);
      const made = (await call('admin', 'GET', `/api/tasks?q=${encodeURIComponent(`Multi ${tag}`)}`)).body[0];
      expect(made.host_ids).toEqual([h2, h3]);
      expect(made.monitor_ids).toEqual([m1]);
      await pool.query('DELETE FROM monitors WHERE id = $1', [m1]);
      expect((await call('admin', 'GET', '/api/tasks/recurrences')).body.find((x: { id: string }) => x.id === r.body.id).monitor_ids).toEqual([]);
      await call('admin', 'DELETE', `/api/tasks/recurrences/${r.body.id}`);
    } finally {
      await pool.query('DELETE FROM monitors WHERE id = $1', [m1]);
      await pool.query('DELETE FROM hosts WHERE id = ANY($1::uuid[])', [[h1, h2, h3]]);
    }
  });

  it('Doku: Verantwortliche per Namen verknüpft, Prüfintervall, Überprüfung mit Nachweis, Erinnerung an die Person', async () => {
    await setLead({ doku: 'write' });
    const people = await call('lead', 'GET', '/api/docs/people');
    expect(people.body.map((p: { name: string }) => p.name)).toContain(`Name lead-${tag}`);
    const c = await call('admin', 'POST', '/api/docs', { title: `Serverdoku ${tag}`, owner: `name lead-${tag}`, review_months: 12, content: '# x', format: 'markdown' });
    expect(c.status).toBe(201);
    let d = (await call('lead', 'GET', `/api/docs/${c.body.id}`)).body;
    const inYear = (await pool.query("SELECT to_char(current_date + interval '12 months', 'YYYY-MM-DD') AS d")).rows[0].d;
    expect(d).toMatchObject({ owner_sub: `sub-lead-${tag}`, review_months: 12, review_due: expect.any(String), reviews: [] });
    expect(String(d.review_due).slice(0, 10) <= inYear).toBe(true);

    // Erinnerung geht an die verantwortliche Person
    await pool.query("UPDATE docs SET review_due = current_date + 3 WHERE id = $1", [c.body.id]);
    const due = (await pool.query(`SELECT * FROM (${DOC_REVIEW_SQL}) x WHERE id = $1`, [c.body.id])).rows[0];
    expect(due).toMatchObject({ days: 3, owner_username: `lead-${tag}` });

    expect((await call('lead', 'POST', `/api/docs/${c.body.id}/reviewed`, { next_due: '2020-01-01' })).status).toBe(400);
    const rv = await call('lead', 'POST', `/api/docs/${c.body.id}/reviewed`, { note: 'Alles aktuell' });
    expect(rv.status).toBe(200);
    expect(rv.body.review_due).toBe(inYear);
    d = (await call('lead', 'GET', `/api/docs/${c.body.id}`)).body;
    expect(d.reviewed_by).toBe(`Name lead-${tag}`);
    expect(d.reviews[0]).toMatchObject({ version: 1, reviewed_by: `Name lead-${tag}`, note: 'Alles aktuell', next_due: inYear });
    // Nachweis ist unveränderlich (nur Anlegen/Lesen für die App)
    await expect(pool.query('DELETE FROM doc_reviews WHERE doc_id = $1', [c.body.id])).rejects.toThrow(/permission/);
    // Unbekanntes Konto als Auswahl → 400; Freitext ohne Treffer bleibt Freitext
    expect((await call('lead', 'PUT', `/api/docs/${c.body.id}`, { title: d.title, owner: 'x', owner_sub: 'gibt-es-nicht', base_version: d.version })).status).toBe(400);
    const p = await call('lead', 'PUT', `/api/docs/${c.body.id}`, { title: d.title, owner: 'Fachbereich Netze', base_version: d.version, review_months: 6, review_due: d.review_due?.slice(0, 10) });
    expect(p.status).toBe(200);
    d = (await call('lead', 'GET', `/api/docs/${c.body.id}`)).body;
    expect(d).toMatchObject({ owner: 'Fachbereich Netze', owner_sub: null, review_months: 6 });
    expect((await call('admin', 'DELETE', `/api/docs/${c.body.id}`)).status).toBe(200); // Nachweise gehen mit
  });

  it('Startseite je Rolle: Vorgabe nur durch Admins, Vorschau, persönliche Anpassung zurücksetzen', async () => {
    await setLead({ anwesenheit: 'read', aufgaben: 'read' });
    await pool.query(`INSERT INTO team_calendar (kind, person_name, start_date, end_date, deputy_name, created_by, updated_by)
                      VALUES ('persoenlich', $1, current_date, current_date + 1, 'Vertretung X', 't', 't')`, [`Abwesend ${tag}`]);
    let h = (await call('lead', 'GET', '/api/home')).body;
    expect(h.role).toBe('lead');
    expect(h.role_layout).toBe(null);
    expect(h.team_today.some((x: { person_name: string; deputy_name: string }) => x.person_name === `Abwesend ${tag}` && x.deputy_name === 'Vertretung X')).toBe(true);
    expect(h.team_tasks).toMatchObject({ open: expect.any(Number), projects: expect.any(Array) });
    expect(h.meetings).toBeUndefined(); // Besprechungen nicht freigegeben
    expect(h.doc_reviews).toBeUndefined();

    expect((await call('lead', 'GET', '/api/home?als=admin')).status).toBe(403);
    expect((await call('lead', 'PUT', '/api/home/rollen/lead', { layout: [{ id: 'kpis' }] })).status).toBe(403);
    const pv = await call('admin', 'GET', '/api/home?als=lead');
    expect(pv.status).toBe(200);
    expect(pv.body).toMatchObject({ role: 'lead', preview: true, layout: null });
    expect(pv.body.certs).toBeUndefined();

    // Lead passt selbst an, Admin setzt die Vorgabe und verwirft persönliche Anpassungen
    expect((await call('lead', 'PUT', '/api/home', { layout: [{ id: 'notices' }] })).status).toBe(200);
    const layout = [{ id: 'team_today', hidden: false, wide: true }, { id: 'team_tasks', hidden: false, wide: false }, { id: 'activity', hidden: true, wide: false }];
    let put = await call('admin', 'PUT', '/api/home/rollen/lead', { layout });
    expect(put.body.reset_personal).toBe(0);
    h = (await call('lead', 'GET', '/api/home')).body;
    expect(h.role_layout).toEqual(layout);
    expect(h.layout).toEqual([{ id: 'notices', hidden: false, wide: false }]);
    const roles = (await call('admin', 'GET', '/api/home/rollen')).body;
    expect(roles.find((x: { role: string }) => x.role === 'lead')).toMatchObject({ layout, personal: expect.any(Number) });
    put = await call('admin', 'PUT', '/api/home/rollen/lead', { layout, reset_personal: true });
    expect(put.body.reset_personal).toBeGreaterThanOrEqual(1);
    expect((await call('lead', 'GET', '/api/home')).body.layout).toBe(null);
    const audit = await pool.query("SELECT details FROM audit_log WHERE action = 'home.role_layout' AND entity_id = 'lead' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0].details.cards).toEqual(['team_today', 'team_tasks']);
    await pool.query('DELETE FROM team_calendar WHERE person_name = $1', [`Abwesend ${tag}`]);
  });
});
