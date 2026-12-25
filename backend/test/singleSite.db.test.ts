/**
 * Dienststellen ausgeschaltet (Auslieferungszustand): Eine Datenbank, in der schon getrennt gearbeitet wurde, verhält sich wieder wie für
 * einen Standort, und nichts davon geht verloren. Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';

vi.hoisted(() => { process.env['SITES_ENABLED'] = '0'; });
const { buildApp } = await import('../src/app.js');
const { runNoticeJob } = await import('../src/notify.js');
const { createVaultCrypto } = await import('../src/vaultCrypto.js');
const { parseVaultKeys } = await import('../src/vault.js');
const { asOneSite } = await import('../src/sitesSwitch.js');

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const tag = `e${Date.now().toString(36)}`;
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Row = Record<string, unknown> & { id: string };

it('Antworten nennen nur eine Dienststelle und ändern das Original nicht', () => {
  const at = new Date();
  const v = { items: [{ site_id: 'b', site_name: 'Neben', at }, { site_id: null }], n: 1 };
  expect(asOneSite(v, { id: 'a', name: 'Haupt' })).toEqual({ items: [{ site_id: 'a', site_name: 'Haupt', at }, { site_id: null }], n: 1 });
  expect(v.items[0]!.site_id).toBe('b');
  const same = [{ id: 1 }];
  expect(asOneSite(same, { id: 'a', name: 'Haupt' })).toBe(same);
});

describe.skipIf(!HOST)('API gegen PostgreSQL: Dienststellen ausgeschaltet', () => {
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
  // Ben (Admin) und Nina (UHD) gehörten nur zur Dienststelle B, Gina (Admin) nur zur Haupt-Dienststelle mit eingeschränkter Sicht, Olaf zu keiner
  const ADMINS = ['ben', 'gina'];
  const call = async (who: string, method: Method, url: string, payload?: unknown) =>
    send(await sign({ azp: 'werkbank-frontend', preferred_username: `${who}-${tag}`, name: `${who} ${tag}`, realm_access: { roles: [ADMINS.includes(who) ? 'werkbank-admin' : 'werkbank-uhd'] }, amr: ['pwd', 'otp'], sid: `s-${who}` }, sub(who)), method, url, payload);
  const portal = async (method: Method, url: string, payload?: unknown) =>
    send(await sign({ azp: 'servicerequest-werkbank', preferred_username: 'service-account', realm_access: { roles: ['werkbank-integration'] } }, 'sub-sa'), method, url, payload);
  const siteOf = async (table: string, id: string) => (await pool.query(`SELECT site_id FROM ${table} WHERE id = $1`, [id])).rows[0]?.site_id as string;
  const names = (r: { body: unknown }, k = 'name') => (r.body as Row[]).map((x) => x[k]);
  const ids = { host: '', net: '', art: '', monitor: '', secret: '', cat: '', project: '' };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256'); key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 6, options: '-c search_path=werkbank' });
    H = (await pool.query('SELECT id FROM sites WHERE is_main')).rows[0].id;
    B = (await pool.query('INSERT INTO sites (name, sort_order, portal_id) VALUES ($1, 0, $2) RETURNING id', [`Neben ${tag}`, PORTAL_B])).rows[0].id;
    for (const w of [...ADMINS, 'nina']) await pool.query('INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $2, $3, $4)', [sub(w), `${w}-${tag}`, `${w} ${tag}`, ADMINS.includes(w) ? 'admin' : 'uhd']);
    await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) VALUES ($1, $2, 'test'), ($3, $4, 'test')`, [B, sub('ben'), H, sub('gina')]);
    await pool.query(`INSERT INTO site_members (site_id, sub, added_by) VALUES ($1, $2, 'test')`, [B, sub('nina')]);
    await pool.query(`INSERT INTO site_view_limits (sub, source, set_by) VALUES ($1, 'werkbank', 'test')`, [sub('gina')]);
    await pool.query(`INSERT INTO page_grants (page, role, level, granted_by) VALUES ('lager','uhd','write','test'), ('aufgaben','uhd','write','test') ON CONFLICT (page, role) DO UPDATE SET level = 'write'`);
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null), deployTargets: [], vaultLock: { required: false, minutes: 10 },
      tls: { dir: mkdtempSync(join(tmpdir(), 'wb-tls-')), proxyAddr: '127.0.0.1:1' },
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true, integration: { azp: 'servicerequest-werkbank', role: 'werkbank-integration' } },
    });
    // Was an der Dienststelle B liegt: angelegt und dann dorthin gegeben, wie es die getrennte Werkbank gespeichert hätte
    const make = async (url: string, body: unknown) => { const r = await call('ben', 'POST', url, body); expect(r.status, JSON.stringify(r.body)).toBe(201); return (r.body as Row).id; };
    ids.net = await make('/api/subnets', { cidr: '10.77.0.0/24', name: `Netz ${tag}` });
    ids.host = await make('/api/hosts', { hostname: `srv-${tag}`, ip: '10.77.0.5' });
    ids.monitor = await make('/api/monitors', { name: `Mon ${tag}`, kind: 'tcp', target: '10.77.0.5', port: 22, host_id: ids.host });
    ids.art = await make('/api/stock/articles', { category: 'laptop', name: `Laptop ${tag}`, serialized: false, min_quantity: 5 });
    await pool.query('UPDATE stock_articles SET quantity = 1 WHERE id = $1', [ids.art]);
    ids.secret = await make('/api/vault', { kind: 'password', name: `Geheim ${tag}`, secret: { password: 'xYz!12345678' } });
    ids.cat = await make('/api/team-links/categories', { name: `Kat ${tag}` });
    ids.project = await make('/api/tasks/projects', { name: `Projekt ${tag}` });
    for (const [t, id] of [['subnets', ids.net], ['hosts', ids.host], ['monitors', ids.monitor], ['stock_articles', ids.art], ['vault_items', ids.secret], ['link_categories', ids.cat], ['task_projects', ids.project]] as const) {
      expect(await siteOf(t, id)).toBe(H);
      await pool.query(`UPDATE ${t} SET site_id = $2 WHERE id = $1`, [id, B]);
    }
  });
  afterAll(async () => { await app?.close(); await pool?.end(); });

  it('alle sehen und ändern alles, was ihre Rolle erlaubt; nur eine Dienststelle ist sichtbar', async () => {
    for (const w of ADMINS) {
      const me = (await call(w, 'GET', '/api/me')).body;
      expect(me).toMatchObject({ main: true, hasSite: true, sitesOn: false, sites: [{ id: H, write: true, active: true }] });
      const hosts = (await call(w, 'GET', '/api/hosts')).body as Row[];
      expect(hosts.find((h) => h.id === ids.host)).toMatchObject({ site_id: H, subnet_id: ids.net });
      expect(names(await call(w, 'GET', '/api/vault'))).toContain(`Geheim ${tag}`);
      expect((await call(w, 'POST', `/api/vault/${ids.secret}/reveal`, {})).body).toMatchObject({ secret: { password: 'xYz!12345678' } });
      expect((await call(w, 'GET', '/api/audit')).body.limited).toBeFalsy();
    }
    for (const w of ['nina', 'olaf']) expect(names(await call(w, 'GET', '/api/stock/articles'))).toContain(`Laptop ${tag}`);
    expect((await call('olaf', 'GET', '/api/vault')).status).toBe(403);
    // Eine Auswahl aus einem noch offenen Browserfenster engt nichts mehr ein
    expect(names(await call('gina', 'GET', `/api/stock/articles?site=${H}`))).toContain(`Laptop ${tag}`);
  });

  it('Vorhandenes bleibt beim Bearbeiten, wo es ist; Neues gehört zur Haupt-Dienststelle', async () => {
    const h = ((await call('gina', 'GET', '/api/hosts')).body as Row[]).find((x) => x.id === ids.host)!;
    const put = await call('gina', 'PUT', `/api/hosts/${ids.host}`, { hostname: h.hostname, ip: h.ip, purpose: 'Test', site_id: h.site_id });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(await siteOf('hosts', ids.host)).toBe(B);
    const t = await call('olaf', 'POST', '/api/tasks', { title: `Aufgabe ${tag}`, host_ids: [ids.host], monitor_ids: [ids.monitor], project_id: ids.project, assignee_sub: sub('nina'), site_id: B });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    expect((await call('gina', 'POST', '/api/hosts', { hostname: `zwei-${tag}`, ip: '10.77.0.5' })).status).toBe(409);
    expect(await siteOf('tasks', (t.body as Row).id)).toBe(H);
    expect((await call('gina', 'GET', `/api/tasks/${(t.body as Row).id}`)).body).toMatchObject({ host_ids: [ids.host], monitor_ids: [ids.monitor], project_id: ids.project });
    const l = await call('gina', 'POST', '/api/team-links', { title: `Link ${tag}`, url: 'https://x.example.local', category_id: ids.cat });
    expect(l.status, JSON.stringify(l.body)).toBe(201);
    expect(names(await call('nina', 'GET', '/api/team-links'), 'title')).toContain(`Link ${tag}`);
    const w = await call('gina', 'POST', '/api/maintenance', { title: `Wartung ${tag}`, starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 3600_000).toISOString(), all_monitors: false, monitor_ids: [ids.monitor] });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    expect((await call('gina', 'GET', `/api/hosts/${ids.host}/profile`)).body.maintenance).toHaveLength(1);
  });

  it('Glocke: ein Lagerhinweis je Person, auch ohne Zuordnung; nichts zu Dienststellen', async () => {
    await pool.query(`INSERT INTO notifications (audience, kind, title) VALUES ('admin', 'site.person', $1)`, [`Zuordnung ${tag}`]);
    await runNoticeJob(pool, {} as never);
    for (const w of ['gina', 'ben', 'nina', 'olaf']) {
      const items = (await call(w, 'GET', '/api/notifications?limit=100')).body.items as { title: string }[];
      expect(items.filter((n) => n.title.includes(`Laptop ${tag}`))).toHaveLength(1);
      expect(items.filter((n) => n.title.includes('Zuordnung') || n.title.includes('Dienststelle'))).toEqual([]);
    }
  });

  it('Verwaltung und Austausch sind weg, die Zuordnungen bleiben gespeichert', async () => {
    expect((await call('gina', 'GET', '/api/sites')).status).toBe(404);
    expect((await call('gina', 'GET', '/api/vault/transfers')).status).toBe(404);
    expect((await call('gina', 'POST', `/api/vault/${ids.secret}/transfers`, { to_site: H, purpose: 'x' })).status).toBe(404);
    expect((await call('gina', 'GET', '/api/vault/sites')).body).toMatchObject({ mine: [{ id: H }], targets: [] });
    const n = (await pool.query(`SELECT (SELECT count(*)::int FROM site_admins WHERE sub = ANY($1)) AS a, (SELECT count(*)::int FROM site_members WHERE sub = ANY($1)) AS m,
      (SELECT count(*)::int FROM site_view_limits WHERE sub = ANY($1)) AS v`, [[...ADMINS, 'nina', 'olaf'].map(sub)])).rows[0];
    expect(n).toEqual({ a: 2, m: 1, v: 1 });
  });

  it('Portal: ohne Dienststelle das ganze Lager, auch einer reinen Werkbank-Dienststelle; ein älteres Portal läuft weiter', async () => {
    const stock = async (q = '') => names(await portal('GET', `/api/integration/stock${q}`));
    expect(await stock()).toContain(`Laptop ${tag}`);
    expect(await stock(`?siteId=${PORTAL_B}`)).toContain(`Laptop ${tag}`);
    await pool.query('UPDATE sites SET portal_id = NULL WHERE id = $1', [B]);
    expect(await stock()).toContain(`Laptop ${tag}`);
    const out = await portal('POST', '/api/integration/stock/issue', { ref: `SR-${tag}:1`, ticket: `SR-${tag}`, person: 'Eva', personSub: sub('eva'), articleId: ids.art });
    expect(out.status, JSON.stringify(out.body)).toBe(201);
    expect((await portal('GET', `/api/integration/stock/issued?ticket=SR-${tag}`)).body.ticket).toHaveLength(1);
    const list = (await pool.query('SELECT coalesce(portal_id, id) AS id, name, active FROM sites')).rows;
    expect((await portal('POST', '/api/integration/sites', { sites: list })).status).toBe(200);
  });
});
