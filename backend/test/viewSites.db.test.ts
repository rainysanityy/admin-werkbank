/**
 * Sicht der Haupt-Dienststelle auf andere Dienststellen einschränken, gegen eine echte PostgreSQL.
 * Gina, Hugo und Paul (Help-Desk) gehören zur Haupt-Dienststelle, Anna zu A, Ben zu B. Läuft nur mit TEST_DB_HOST.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { personAtSite } from '../src/sites.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const tag = `t${Date.now().toString(36)}`;
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Row = Record<string, unknown> & { id: string };

describe.skipIf(!HOST)('API gegen PostgreSQL: Sicht der Haupt-Dienststelle einschränken', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  let H = '', A = '', B = '';
  const host: Record<string, string> = {};
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const sub = (who: string) => `sub-${who}-${tag}`;
  const raw = async (claims: Record<string, unknown>, s: string, method: Method, url: string, payload?: unknown) => {
    const tok = await new SignJWT({ typ: 'Bearer', ...claims }).setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(s).setIssuedAt().setExpirationTime('5m').sign(key);
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${tok}`, origin: ORIGIN } });
    let body = null; try { body = JSON.parse(res.body); } catch { body = res.body; }
    return { status: res.statusCode, body };
  };
  const call = (who: string, method: Method, url: string, payload?: unknown) => raw({ azp: 'werkbank-frontend', preferred_username: `${who}-${tag}`, name: `${who} ${tag}`,
    realm_access: { roles: [who === 'paul' ? 'werkbank-uhd' : 'werkbank-admin'] }, amr: ['pwd', 'otp'], sid: `s-${who}` }, sub(who), method, url, payload);
  const make = async (who: string, url: string, body: unknown) => {
    const r = await call(who, 'POST', url, body);
    expect(r).toMatchObject({ status: 201 });
    return r.body as Row;
  };
  const people = (who: string, target: string, body: unknown) => call(who, 'PUT', `/api/sites/people/${sub(target)}`, body);
  const view = (who: string, target: string, sites: string[] | null) => people(who, target, { sites: [target === 'anna' ? A : H], view: sites ? { all: false, sites } : { all: true } });
  const sees = async (who: string) => ((await call(who, 'GET', '/api/me')).body.sites as Row[]).map((s) => s.id).filter((id) => [H, A, B].includes(id));
  const clear = () => pool.query('DELETE FROM site_view_limits WHERE sub LIKE $1', [`%${tag}`]);

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256'); key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 6, options: '-c search_path=werkbank' });
    const mk = async (n: string) => (await pool.query<{ id: string }>('INSERT INTO sites (name, sort_order) VALUES ($1, 90) RETURNING id', [`${n} ${tag}`])).rows[0]!.id;
    const net = `10.${Date.now() % 250}.${Math.floor(Date.now() / 250) % 250}`;
    H = (await pool.query('SELECT id FROM sites WHERE is_main')).rows[0].id; A = await mk('A'); B = await mk('B');
    for (const [who, site] of [['gina', H], ['hugo', H], ['anna', A], ['ben', B]] as const) {
      await pool.query(`INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $2, $3, 'admin')`, [sub(who), `${who}-${tag}`, `${who} ${tag}`]);
      await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) VALUES ($1, $2, 'test')`, [site, sub(who)]);
    }
    await pool.query(`INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $2, $3, 'uhd')`, [sub('paul'), `paul-${tag}`, `paul ${tag}`]);
    await pool.query(`INSERT INTO site_members (site_id, sub, added_by) VALUES ($1, $2, 'test')`, [H, sub('paul')]);
    for (const [n, site] of [['h', H], ['a', A], ['b', B]] as const) {
      host[n] = (await pool.query<{ id: string }>('INSERT INTO hosts (hostname, ip, site_id) VALUES ($1, $3::inet, $2) RETURNING id', [`srv-${n}-${tag}`, site, `${net}.${{ h: 1, a: 2, b: 3 }[n]}`])).rows[0]!.id;
    }
    app = await buildApp({ pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultLock: { required: false }, tls: { dir: mkdtempSync(join(tmpdir(), 'wb-tls-')), proxyAddr: '127.0.0.1:1' }, deployTargets: [],
      vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }), requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true,
        integration: { azp: 'portal-svc', role: 'werkbank-integration' } } });
  });
  afterAll(async () => { await clear(); await pool.query('UPDATE sites SET portal_id = NULL'); await app?.close(); await pool?.end(); });

  it('Vorgabe ist alles; eingeschränkt bleiben nur die eigenen und die freigegebenen, neue Dienststellen nicht', async () => {
    expect(await sees('hugo')).toEqual([H, A, B]);
    expect((await view('gina', 'hugo', [A])).status).toBe(200);
    expect(await sees('hugo')).toEqual([H, A]);
    const neu = (await call('gina', 'POST', '/api/sites', { name: `Neu ${tag}` })).body.id;
    expect(((await call('hugo', 'GET', '/api/me')).body.sites as Row[]).some((s) => s.id === neu)).toBe(false);
    expect(((await call('gina', 'GET', '/api/me')).body.sites as Row[]).some((s) => s.id === neu)).toBe(true);
    const me = (await call('hugo', 'GET', '/api/me')).body;
    expect(me).toMatchObject({ main: false });
    expect(me.sites.find((s: Row) => s.id === A).write).toBe(false);
    // Die Oberfläche zeigt damit zuerst die eigene Dienststelle
    expect(me.sites.filter((s: Row) => s.main).map((s: Row) => s.id)).toEqual([H]);
    for (const p of ['/api/hosts', '/api/tasks', '/api/stock/articles', '/api/offboarding', '/api/patches', '/api/certs']) {
      expect({ p, s: (await call('hugo', 'GET', `${p}?site=${B}`)).status }).toEqual({ p, s: 403 });
      expect({ p, s: (await call('hugo', 'GET', `${p}?site=${A}`)).status }).toEqual({ p, s: 200 });
    }
    const found = JSON.stringify((await call('hugo', 'GET', `/api/search?q=srv-`)).body);
    expect(found).toContain(`srv-a-${tag}`); expect(found).not.toContain(`srv-b-${tag}`);
    // Was die ganze Werkbank betrifft, verwaltet nur, wer alles sieht
    for (const p of ['/api/admin/users', '/api/admin/roles', '/api/audit/export', '/api/access-reviews']) expect({ p, e: (await call('hugo', 'GET', p)).body.error }).toEqual({ p, e: p === '/api/audit/export' ? 'site_main_only' : 'site_scope' });
    expect((await view('gina', 'hugo', [])).status).toBe(200);
    expect(await sees('hugo')).toEqual([H]);
    expect((await view('gina', 'hugo', null)).status).toBe(200);
    expect(await sees('hugo')).toEqual([H, A, B]);
  });

  it('gilt auch für andere Rollen; die eigene Zuordnung bleibt', async () => {
    await view('gina', 'paul', []);
    expect(await sees('paul')).toEqual([H]);
    await pool.query(`INSERT INTO site_members (site_id, sub, added_by) VALUES ($1, $2, 'test')`, [B, sub('paul')]);
    expect((await call('paul', 'GET', '/api/me')).body.sites.map((s: Row) => [s.id, s.write])).toEqual([[H, true], [B, true]]);
    await pool.query('DELETE FROM site_members WHERE site_id = $1 AND sub = $2', [B, sub('paul')]);
    expect((await view('gina', 'anna', [])).body.error).toBe('site_view_person');
  });

  it('niemand gibt sich die Sicht selbst zurück', async () => {
    await clear();
    expect((await view('gina', 'gina', [A])).body.error).toBe('site_view_self');
    expect((await view('gina', 'hugo', [])).status).toBe(200);
    expect((await view('hugo', 'hugo', null)).body.error).toBe('site_view_self');
    expect((await view('hugo', 'gina', [])).body.error).toBe('site_main_only');
    expect((await view('anna', 'hugo', null)).body.error).toBe('site_main_only');
    // auch nicht über den Umweg: neue Admins der Haupt-Dienststelle sähen alles
    expect((await call('hugo', 'POST', `/api/sites/${H}/admins`, { sub: sub('anna') })).body.error).toBe('site_main_only');
    expect((await call('hugo', 'POST', `/api/sites/${H}/members`, { sub: sub('paul') })).body.error).toBe('site_main_only');
    expect((await call('hugo', 'DELETE', `/api/sites/${H}/admins/${sub('gina')}`)).body.error).toBe('site_main_only');
    expect((await call('hugo', 'POST', `/api/sites/${B}/admins`, { sub: sub('hugo') })).body.error).toBe('site_forbidden');
    const list = (await call('hugo', 'GET', '/api/sites')).body;
    expect(list).toMatchObject({ main: false, views: [] });
    expect(list.sites.map((s: Row) => s.id)).toEqual([H]);
    // Gina ist jetzt die Letzte, die alles sieht (Admins aus anderen Testdateien kurz mit einschränken)
    await pool.query(`INSERT INTO site_view_limits (sub, source, set_by) SELECT a.sub, 'werkbank', $3 FROM site_admins a WHERE a.site_id = $1 AND a.sub <> $2 ON CONFLICT DO NOTHING`, [H, sub('gina'), `letzte-${tag}`]);
    expect((await call('gina', 'DELETE', `/api/sites/${H}/admins/${sub('gina')}`)).body.error).toBe('site_last_admin');
    await pool.query('DELETE FROM site_view_limits WHERE set_by = $1', [`letzte-${tag}`]);
    const v = (await call('gina', 'GET', '/api/sites')).body.views as Row[];
    expect(v.find((p) => p['sub'] === sub('hugo'))).toMatchObject({ own: [], portal: null, sees: [], assigned: [H] });
    expect(v.find((p) => p['sub'] === sub('gina'))).toMatchObject({ own: null, portal: null });
  });

  it('setzt Dienststellen und Sicht einer Person in einem Schritt, mit denselben Regeln', async () => {
    await clear();
    const of = async (target: string, table = 'site_admins') => (await pool.query<{ site_id: string }>(`SELECT site_id FROM ${table} WHERE sub = $1`, [sub(target)])).rows.map((r) => r.site_id).sort();
    const list = (...ids: string[]) => ids.sort();
    // Help-Desk: von der Haupt-Dienststelle nach A, dann beide mit eingeschränkter Sicht
    expect((await people('gina', 'paul', { sites: [A] })).status).toBe(200);
    expect(await of('paul', 'site_members')).toEqual([A]);
    expect(await of('paul')).toEqual([]);
    expect(await sees('paul')).toEqual([A]);
    expect((await people('gina', 'paul', { sites: [H, A], view: { all: false, sites: [B] } })).status).toBe(200);
    expect(await sees('paul')).toEqual([H, A, B]);
    expect((await people('gina', 'paul', { sites: [H], view: { all: false, sites: [] } })).status).toBe(200);
    expect(await sees('paul')).toEqual([H]);
    // Unverändert gespeichert: kein neuer Protokolleintrag
    const logged = async () => (await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'site.%'")).rows[0].n as number;
    const n = await logged();
    await people('gina', 'paul', { sites: [H], view: { all: false, sites: [] } });
    expect(await logged()).toBe(n);
    // Schlägt ein Teil fehl, ändert sich nichts
    expect((await people('gina', 'paul', { sites: [A], view: { all: true } })).body.error).toBe('site_view_person');
    expect((await people('gina', 'paul', { sites: [A, randomUUID()] })).body.error).toBe('site_unknown');
    expect(await of('paul', 'site_members')).toEqual([H]);
    expect((await people('gina', 'niemand', { sites: [A] })).body.error).toBe('site_person_unknown');
    // Admins landen in site_admins; nur wer alles sieht, darf zuordnen, und niemand trägt sich selbst ein
    expect((await people('gina', 'hugo', { sites: [H, B] })).status).toBe(200);
    expect(await of('hugo')).toEqual(list(H, B));
    expect((await people('gina', 'hugo', { sites: [H] })).status).toBe(200);
    for (const who of ['anna', 'ben']) expect((await people(who, who, { sites: [A, B] })).body.error).toBe('site_main_only');
    expect((await people('gina', 'gina', { sites: [H, A] })).body.error).toBe('site_self');
    expect(await of('gina')).toEqual([H]);
    // Letzter Admin einer Dienststelle mit Vault-Einträgen bleibt
    await pool.query(`INSERT INTO vault_items (id, kind, name, username, url, tags, description, enc_key_id, enc_iv, enc_tag, enc_data, secret_fields, created_by, updated_by, site_id)
      VALUES ($1, 'password', $2, '', '', '{}', '', 'k1', '\\x00', '\\x00', '\\x00', '{}', 'test', 'test', $3)`, [randomUUID(), `a-${tag}`, A]);
    expect((await people('gina', 'anna', { sites: [B] })).body.error).toBe('site_last_admin');
    expect(await of('anna')).toEqual([A]);
    await clear();
  });

  it('Aufgaben, Besprechungen und Zertifikate der Haupt-Dienststelle verraten keine fremden Server und Aufgaben', async () => {
    await clear();
    const t = await make('gina', '/api/tasks', { title: `Haupt ${tag}`, site_id: H, host_ids: [host['b'], host['h'], host['a']] });
    const tb = await make('ben', '/api/tasks', { title: `Geheim B ${tag}`, site_id: B });
    const m = await make('gina', '/api/meetings', { title: `Runde ${tag}`, meeting_date: '2027-01-10', items: [{ kind: 'task', text: 'x' }] });
    await pool.query('UPDATE meeting_items SET task_id = $2 WHERE meeting_id = $1', [m.id, tb.id]);
    expect(JSON.stringify((await call('hugo', 'GET', `/api/tasks/${t.id}`)).body)).toContain(`srv-b-${tag}`);
    await view('gina', 'hugo', [A]);
    const url = `/api/tasks/${t.id}`;
    const d = (await call('hugo', 'GET', url)).body;
    expect(JSON.stringify(d)).not.toContain(`srv-b-${tag}`);
    expect(d.host_ids).toEqual([host['h'], host['a']]);
    expect(JSON.stringify((await call('hugo', 'GET', `/api/tasks?q=srv-b-${tag}`)).body)).toBe('[]');
    expect(JSON.stringify((await call('hugo', 'GET', '/api/tasks')).body)).not.toContain(`srv-b-${tag}`);
    expect(JSON.stringify((await call('hugo', 'GET', `/api/meetings/${m.id}`)).body)).not.toContain('Geheim B');
    expect(JSON.stringify((await call('hugo', 'GET', '/api/home')).body)).not.toContain(`srv-b-${tag}`);
    // Bearbeiten: der verborgene Server bleibt verknüpft, neu verknüpfen geht nicht
    const put = (host_ids: unknown[], version: number) => call('hugo', 'PUT', url, { title: d.title, description: '', status: d.status, priority: d.priority, host_ids, version });
    const r = await put([host['h']], d.version);
    expect(r).toMatchObject({ status: 200, body: { host_ids: [host['h']] } });
    expect((await pool.query('SELECT host_ids FROM tasks WHERE id = $1', [t.id])).rows[0].host_ids).toEqual([host['b'], host['h']]);
    const hist = (await call('hugo', 'GET', url)).body.activity as { field: string }[];
    expect(hist.some((x) => x.field === 'host')).toBe(false);
    expect(((await call('gina', 'GET', url)).body.activity as { field: string }[]).some((x) => x.field === 'host')).toBe(true);
    const mv = await call('hugo', 'POST', `${url}/move`, { status: 'open', before: null, host_id: null });
    expect(mv).toMatchObject({ status: 200, body: { host_ids: [] } });
    expect((await pool.query('SELECT host_ids FROM tasks WHERE id = $1', [t.id])).rows[0].host_ids).toEqual([host['b']]);
    expect((await call('hugo', 'POST', '/api/tasks', { title: 'x', site_id: H, host_ids: [host['b']] })).body.error).toBe('task_host');
    // Vault-Eintrag der Haupt-Dienststelle an einem Server von B
    await pool.query(`INSERT INTO vault_items (id, kind, name, username, url, host_id, tags, description, cert_not_after, enc_key_id, enc_iv, enc_tag, enc_data, secret_fields, created_by, updated_by, site_id)
      VALUES ($1, 'tls', $2, '', '', $3, '{}', '', now() + interval '5 days', 'k1', '\\x00', '\\x00', '\\x00', '{}', 'test', 'test', $4)`, [randomUUID(), `zert-${tag}`, host['b'], H]);
    for (const p of ['/api/vault', '/api/certs', `/api/search?q=zert-${tag}`]) {
      const body = JSON.stringify((await call('hugo', 'GET', p)).body);
      expect({ p, da: body.includes(`zert-${tag}`), fremd: body.includes(`srv-b-${tag}`) }).toEqual({ p, da: true, fremd: false });
      expect(JSON.stringify((await call('gina', 'GET', p)).body)).toContain(`srv-b-${tag}`);
    }
  });

  it('ohne Admin-Rolle neu an der Haupt-Dienststelle: nur die eigene, bis jemand mehr freigibt', async () => {
    await clear();
    const neu = `neu-${tag}`;
    await pool.query(`INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $1, $1, 'uhd')`, [neu]);
    const own = async () => ((await call('gina', 'GET', '/api/sites')).body.views as Row[]).find((p) => p['sub'] === neu);
    expect((await call('gina', 'POST', `/api/sites/${H}/members`, { sub: neu })).status).toBe(201);
    expect(await own()).toMatchObject({ own: [], sees: [] });
    // ausdrücklich alle: bleibt auch, wenn später nur die Dienststellen geändert werden
    const put = (body: unknown) => call('gina', 'PUT', `/api/sites/people/${neu}`, body);
    expect((await put({ sites: [H], view: { all: true, sites: [] } })).status).toBe(200);
    expect(await own()).toMatchObject({ own: null });
    expect((await put({ sites: [H, A] })).status).toBe(200);
    expect(await own()).toMatchObject({ own: null });
    // über Einstellungen → Nutzer ohne Angabe zur Sicht
    expect((await put({ sites: [A] })).status).toBe(200);
    expect((await put({ sites: [H] })).status).toBe(200);
    expect(await own()).toMatchObject({ own: [], sees: [] });
    await pool.query('DELETE FROM site_members WHERE sub = $1', [neu]);
  });

  it('Migration 068 schränkt vorhandene Personen ohne Admin-Rolle ein, die Auswahl aus dem Portal bleibt', async () => {
    await clear();
    const sql = readFileSync(join(process.cwd(), 'migrations/068_sicht_nur_eigene.sql'), 'utf8');
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`INSERT INTO site_view_limits (sub, source, set_by) VALUES ($1, 'portal', 'test')`, [sub('paul')]);
      await c.query(`INSERT INTO site_view_grants (sub, source, site_id) VALUES ($1, 'portal', $2)`, [sub('paul'), A]);
      await c.query(sql);
      const rows = (await c.query(`SELECT l.sub, ARRAY(SELECT g.site_id FROM site_view_grants g WHERE g.sub = l.sub AND g.source = 'werkbank') AS ids
        FROM site_view_limits l WHERE l.source = 'werkbank' AND l.sub = ANY($1)`, [[sub('paul'), sub('gina'), sub('hugo')]])).rows;
      expect(rows).toEqual([{ sub: sub('paul'), ids: [A] }]);
    } finally { await c.query('ROLLBACK'); c.release(); }
  });

  it('Startseite und Suche zeigen mit ?site= nur diese Dienststelle, die Glocke nennt sie', async () => {
    await clear();
    const find = async (site?: string) => ((await call('gina', 'GET', `/api/search?q=srv-&site=${site ?? ''}`.replace(/&site=$/, ''))).body.results as Row[]).map((r) => r['title']);
    expect(await find(B)).toContain(`srv-b-${tag}`);
    expect(await find(B)).not.toContain(`srv-h-${tag}`);
    expect(await find(H)).not.toContain(`srv-b-${tag}`);
    const hosts = async (q: string) => (await call('gina', 'GET', `/api/home${q}`)).body.inventory.hosts as number;
    expect(await hosts(`?site=${H}`) + await hosts(`?site=${B}`)).toBeLessThanOrEqual(await hosts(''));
    expect(await hosts(`?site=${B}`)).toBe((await pool.query('SELECT count(*)::int AS n FROM hosts WHERE site_id = $1', [B])).rows[0].n);
    // fremde Dienststelle: leer statt fremder Zahlen
    expect((await call('ben', 'GET', `/api/home?site=${H}`)).body.inventory.hosts).toBe(0);
    expect(((await call('ben', 'GET', `/api/search?q=srv-&site=${H}`)).body.results as Row[]).filter((r) => r['type'] === 'host')).toEqual([]);
    await pool.query(`INSERT INTO notifications (audience, kind, severity, title) VALUES ($1, 'test', 'info', $2)`, [`main:${B}`, `Ort B ${tag}`]);
    expect(((await call('gina', 'GET', '/api/notifications')).body.items as Row[]).find((n) => n['title'] === `Ort B ${tag}`)).toMatchObject({ site: B });
  });

  it('Offboarding, Glocke und Protokoll richten sich nach der Sicht', async () => {
    await clear();
    await pool.query("INSERT INTO tasks (title, status, column_id, assignee_sub, assignee_username, assignee_name, created_by_sub, created_by, updated_by, site_id) SELECT $1, 'open', id, $2, 'x', 'x', 'x', 'x', 'x', $3 FROM task_columns WHERE status = 'open' LIMIT 1",
      [`Offen bei B ${tag}`, sub('paul'), B]);
    const o = await make('gina', '/api/offboarding', { person_name: `paul ${tag}`, person_sub: sub('paul'), last_day: '2027-03-01', site_id: H });
    const inv = async (who: string) => JSON.stringify((await call(who, 'GET', `/api/offboarding/${o.id}`)).body.inventory);
    expect(await inv('hugo')).toContain(`Offen bei B ${tag}`);
    await pool.query(`INSERT INTO notifications (audience, kind, severity, title) VALUES ($1, 'test', 'info', $2)`, [`main:${B}`, `Hinweis B ${tag}`]);
    await call('ben', 'PUT', `/api/hosts/${host['b']}`, { hostname: `srv-b-${tag}`, os: 'neu' });
    const bell = async () => JSON.stringify((await call('hugo', 'GET', '/api/notifications')).body).includes(`Hinweis B ${tag}`);
    expect(await bell()).toBe(true);
    await view('gina', 'hugo', [A]);
    expect(await inv('hugo')).not.toContain(`Offen bei B ${tag}`);
    expect(await inv('gina')).toContain(`Offen bei B ${tag}`);
    expect(await bell()).toBe(false);
    const log = (await call('hugo', 'GET', '/api/audit?pageSize=100')).body;
    expect(log.limited).toBe(true);
    expect((log.items as { details: { site_id?: string }; actor_name: string }[]).filter((x) => x.actor_name !== `hugo ${tag}` && ![H, A].includes(x.details.site_id ?? ''))).toEqual([]);
    const at = async (site: string) => !!(await pool.query(`SELECT 1 FROM werkbank_people p WHERE p.sub = $1 AND ${personAtSite('$2::uuid', true)}`, [sub('hugo'), site])).rowCount;
    expect([await at(H), await at(A), await at(B)]).toEqual([true, true, false]);
  });

  it('übernimmt die Einschränkungen aus dem Portal, gibt aber nie mehr frei als hier eingestellt', async () => {
    await clear();
    const cur = (await pool.query('SELECT id, name, active, portal_id FROM sites ORDER BY sort_order, name')).rows as { id: string; name: string; active: boolean; portal_id: string | null }[];
    const pid = new Map(cur.map((s) => [s.id, s.portal_id ?? randomUUID()]));
    // B bleibt eine reine Werkbank-Dienststelle
    const sites = cur.filter((s) => s.id !== B && (s.portal_id || s.id === H || s.id === A)).map((s) => ({ id: pid.get(s.id)!, name: s.name, active: s.active }));
    const sync = (views?: unknown) => raw({ azp: 'portal-svc', preferred_username: 'service-account-portal-svc', realm_access: { roles: ['werkbank-integration'] } }, 'svc', 'POST', '/api/integration/sites', { sites, ...(views ? { views } : {}) });
    expect(await sync([{ sub: sub('hugo'), sites: [pid.get(A)] }])).toMatchObject({ status: 200, body: { viewsChanged: 1 } });
    expect(await sees('hugo')).toEqual([H, A]);
    // unverändert gesendet: nichts Neues; ohne das Feld bleibt der Stand
    expect((await sync([{ sub: sub('hugo'), sites: [pid.get(A)] }])).body.viewsChanged).toBe(0);
    await sync();
    expect(await sees('hugo')).toEqual([H, A]);
    // Das Portal kennt B nicht: erst hier ausdrücklich freigeben. Hier enger eingestellt gewinnt.
    await view('gina', 'hugo', [A, B]);
    expect(await sees('hugo')).toEqual([H, A, B]);
    await view('gina', 'hugo', [B]);
    expect(await sees('hugo')).toEqual([H, B]);
    await view('gina', 'hugo', null);
    expect(await sees('hugo')).toEqual([H, A]);
    await sync([]);
    expect(await sees('hugo')).toEqual([H, A, B]);
  });
});
