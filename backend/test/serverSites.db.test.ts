/**
 * Server, Netze, Monitore, Wartung und Zertifikate je Dienststelle gegen eine echte PostgreSQL.
 * Gina gehört zur Haupt-Dienststelle und zu A, Hugo nur zur Haupt-Dienststelle, Anna zu A, Ben zu B. Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { checkAndStore, IN_MAINTENANCE_SQL, MONITOR_COLUMNS } from '../src/monitorRunner.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const tag = `v${Date.now().toString(36)}`;
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Row = Record<string, unknown> & { id: string };

describe.skipIf(!HOST)('API gegen PostgreSQL: Server und Uptime je Dienststelle', () => {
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
  const host = (name: string, ip: string, site_id?: string) => ({ hostname: `${name}-${tag}`, ip, kind: 'server', environment: 'prod', site_id });
  const monitor = (name: string, extra: Record<string, unknown> = {}) => ({ name: `${name} ${tag}`, kind: 'tcp', target: '10.97.0.1', port: 1, enabled: false, ...extra });
  const make = async (who: string, url: string, body: unknown) => {
    const r = await call(who, 'POST', url, body);
    expect(r).toMatchObject({ status: 201 });
    return r.body.id as string;
  };
  const ids = async (who: string, url: string) => ((await call(who, 'GET', url)).body as Row[]).map((r) => r.id);
  const bell = async (who: string) => ((await call(who, 'GET', '/api/notifications?limit=100')).body.items as { title: string }[]).map((n) => n.title);
  const soon = () => ({ starts_at: new Date(Date.now() - 60_000).toISOString(), ends_at: new Date(Date.now() + 3_600_000).toISOString() });

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256'); key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 6, options: '-c search_path=werkbank' });
    const mk = async (n: string) => (await pool.query<{ id: string }>('INSERT INTO sites (name, sort_order) VALUES ($1, 90) RETURNING id', [`${n} ${tag}`])).rows[0]!.id;
    H = (await pool.query('SELECT id FROM sites WHERE is_main')).rows[0].id; A = await mk('A'); B = await mk('B');
    for (const [who, site] of [['gina', H], ['gina', A], ['hugo', H], ['anna', A], ['ben', B]] as const) {
      await pool.query(`INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $2, $3, 'admin') ON CONFLICT DO NOTHING`, [sub(who), `${who}-${tag}`, `${who} ${tag}`]);
      await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) VALUES ($1, $2, 'test')`, [site, sub(who)]);
    }
    app = await buildApp({ pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }), requiredRole: 'werkbank-admin', requireMfa: true } });
  });
  afterAll(async () => {
    for (const t of ['maintenance_windows', 'monitors', 'hosts', 'subnets']) await pool.query(`DELETE FROM ${t} WHERE site_id = ANY($1::uuid[]) OR updated_by LIKE $2`, [[A, B], `%-${tag}`]).catch(() => pool.query(`DELETE FROM ${t} WHERE site_id = ANY($1::uuid[]) OR created_by LIKE $2`, [[A, B], `%-${tag}`]));
    await app?.close(); await pool?.end();
  });

  it('Server und Netze: andere Dienststellen gibt es nicht, die Haupt-Dienststelle liest alles und ändert nur eigenes', async () => {
    const h = await make('anna', '/api/hosts', host('srv-a', '10.97.0.10'));
    const mainHost = await make('hugo', '/api/hosts', host('srv-h', '10.97.0.10')); // gleiche IP an anderer Dienststelle ist erlaubt
    expect((await call('anna', 'POST', '/api/hosts', host('doppelt', '10.97.0.10'))).status).toBe(409);
    const net = await make('anna', '/api/subnets', { cidr: '10.97.0.0/24', name: `Netz A ${tag}` });
    const mainNet = await make('hugo', '/api/subnets', { cidr: '10.97.0.0/24', name: `Netz H ${tag}` });
    expect(await ids('anna', '/api/hosts')).toEqual([h]);
    expect(await ids('ben', '/api/hosts')).toEqual([]);
    expect(await ids('ben', '/api/subnets')).toEqual([]);
    expect(await ids('hugo', '/api/hosts')).toEqual(expect.arrayContaining([h, mainHost]));
    expect(await ids('hugo', `/api/hosts?site=${A}`)).toEqual([h]);
    // Netz zählt und zeigt nur Server der eigenen Dienststelle
    const detail = (await call('anna', 'GET', `/api/subnets/${net}`)).body;
    expect(JSON.stringify(detail)).toContain(`srv-a-${tag}`);
    expect(JSON.stringify(detail)).not.toContain(`srv-h-${tag}`);
    expect(((await call('anna', 'GET', '/api/subnets')).body as Row[]).map((s) => s.used)).toEqual([1]);
    for (const [m, url, body] of [
      ['GET', `/api/hosts/${h}`], ['GET', `/api/hosts/${h}/profile`], ['PUT', `/api/hosts/${h}`, host('x', '10.97.0.11')], ['DELETE', `/api/hosts/${h}`],
      ['GET', `/api/subnets/${net}`], ['PUT', `/api/subnets/${net}`, { cidr: '10.97.0.0/24', name: 'x' }], ['DELETE', `/api/subnets/${net}`],
    ] as [Method, string, unknown?][]) expect({ m, url, status: (await call('ben', m, url, body)).status }).toEqual({ m, url, status: 404 });
    expect((await call('anna', 'GET', `/api/hosts/${mainHost}`)).status).toBe(404);
    expect((await call('anna', 'GET', '/api/hosts/export.csv')).body).not.toContain(`srv-h-${tag}`);
    // Hugo liest A, darf dort aber nichts ändern oder anlegen
    expect((await call('hugo', 'GET', `/api/hosts/${h}/profile`)).status).toBe(200);
    expect((await call('hugo', 'PUT', `/api/hosts/${h}`, host('x', '10.97.0.11'))).body.error).toBe('site_forbidden');
    expect((await call('hugo', 'DELETE', `/api/subnets/${net}`)).status).toBe(403);
    expect((await call('hugo', 'POST', '/api/hosts', host('neu', '10.97.0.12', A))).status).toBe(403);
    expect((await call('anna', 'POST', '/api/hosts', host('neu', '10.97.0.12', H))).status).toBe(403);
    // Steckbrief ohne Aufgaben, Doku und Sitzungen, solange diese Bereiche nicht getrennt sind
    const profile = (await call('anna', 'GET', `/api/hosts/${h}/profile`)).body;
    for (const k of ['tasks', 'docs', 'sessions']) expect(profile[k] ?? null).toBeNull();
    // Suche, Startseite und Protokoll
    const search = async (who: string) => ((await call(who, 'GET', `/api/search?q=${tag}`)).body.results as Row[]).map((r) => r.id);
    expect(await search('ben')).toEqual([]);
    expect(await search('anna')).toEqual(expect.arrayContaining([h, net]));
    expect(await search('anna')).not.toContain(mainNet);
    expect((await call('anna', 'GET', '/api/home')).body.inventory.hosts).toBe(1);
    const log = async (who: string) => JSON.stringify((await call(who, 'GET', '/api/audit?limit=200')).body);
    expect(await log('ben')).not.toContain(`srv-a-${tag}`);
    expect(await log('anna')).toContain(`srv-a-${tag}`);
    expect(await log('anna')).not.toContain(`srv-h-${tag}`);
    expect((await call('anna', 'DELETE', `/api/hosts/${h}`)).status).toBe(200);
    expect(await log('anna')).toContain('host.delete');
    expect(await log('ben')).not.toContain(`srv-a-${tag}`);
  });

  it('Monitore, Wartung und Glocke: getrennt, „alle Monitore“ meint die eigene Dienststelle', async () => {
    const h = await make('anna', '/api/hosts', host('mon-a', '10.97.1.10'));
    const own = await make('anna', '/api/monitors', monitor('Eigen', { host_id: h, public_name: 'Intern' }));
    const main = await make('hugo', '/api/monitors', monitor('Haupt'));
    expect((await pool.query('SELECT site_id, public_name FROM monitors WHERE id = $1', [own])).rows[0]).toEqual({ site_id: A, public_name: null });
    expect(await ids('anna', '/api/monitors')).toEqual([own]);
    expect(await ids('ben', '/api/monitors')).toEqual([]);
    expect(await ids('hugo', '/api/monitors')).toEqual(expect.arrayContaining([own, main]));
    expect(((await call('ben', 'GET', '/api/dashboard')).body.monitors as Row[])).toEqual([]);
    for (const [m, url, body] of [['GET', `/api/monitors/${own}`], ['PUT', `/api/monitors/${own}`, monitor('x')], ['DELETE', `/api/monitors/${own}`], ['POST', `/api/monitors/${own}/check`]] as [Method, string, unknown?][]) {
      expect({ m, status: (await call('ben', m, url, body)).status }).toEqual({ m, status: 404 });
      if (m !== 'GET') expect({ m, status: (await call('hugo', m, url, body)).status }).toEqual({ m, status: 403 });
    }
    expect((await call('ben', 'POST', '/api/monitors', monitor('Fremd', { host_id: h }))).body.error).toBe('monitor_host');
    // Wartung für „alle Monitore“ von A stellt nur A still
    expect((await call('anna', 'POST', '/api/maintenance', { title: `W ${tag}`, ...soon(), all_monitors: false, monitor_ids: [main] })).status).toBe(400);
    const w = await make('anna', '/api/maintenance', { title: `W ${tag}`, ...soon(), all_monitors: true, monitor_ids: [] });
    const quiet = async (id: string) => (await pool.query(`SELECT ${IN_MAINTENANCE_SQL} AS x FROM monitors m WHERE m.id = $1`, [id])).rows[0].x;
    expect([await quiet(own), await quiet(main)]).toEqual([true, false]);
    expect((await pool.query('SELECT public FROM maintenance_windows WHERE id = $1', [w])).rows[0].public).toBe(false);
    expect(await ids('ben', '/api/maintenance')).toEqual([]);
    expect(await ids('hugo', '/api/maintenance')).toContain(w);
    expect((await call('ben', 'POST', `/api/maintenance/${w}/end`)).status).toBe(404);
    expect((await call('hugo', 'POST', `/api/maintenance/${w}/end`)).status).toBe(403);
    expect((await call('anna', 'POST', `/api/maintenance/${w}/end`)).status).toBe(200);
    // Ausfall: A und die Haupt-Dienststelle erfahren es, B nicht
    const { rows: [m] } = await pool.query(`SELECT ${MONITOR_COLUMNS} FROM monitors WHERE id = $1`, [own]);
    await checkAndStore(pool, { ...m, target: '127.0.0.1', port: 1, status: 'up', fail_count: 0, fail_threshold: 1 });
    const title = `Ausfall: Eigen ${tag}`;
    expect((await bell('anna')).filter((t) => t === title)).toHaveLength(1);
    expect((await bell('hugo')).filter((t) => t === title)).toHaveLength(1);
    expect((await bell('gina')).filter((t) => t === title)).toHaveLength(1);
    expect(await bell('ben')).not.toContain(title);
    // Zertifikate aus Monitoren
    await pool.query(`UPDATE monitors SET cert_expires_at = now() + interval '5 days', enabled = true WHERE id = ANY($1::uuid[])`, [[own, main]]);
    const certs = async (who: string) => JSON.stringify((await call(who, 'GET', '/api/certs')).body);
    expect(await certs('anna')).toContain(`Eigen ${tag}`);
    expect(await certs('anna')).not.toContain(`Haupt ${tag}`);
    expect(await certs('ben')).not.toContain(tag);
    await pool.query('DELETE FROM monitors WHERE id = $1', [main]);
  });

  it('Verschieben: Server nehmen ihre Monitore mit, ein Netz auf Wunsch seine Server', async () => {
    const h = await make('gina', '/api/hosts', host('zieht-um', '10.97.2.10', H));
    const net = await make('gina', '/api/subnets', { cidr: '10.97.2.0/24', name: `Umzug ${tag}`, site_id: H });
    const m = await make('gina', '/api/monitors', monitor('Umzug', { host_id: h }));
    const at = async () => (await pool.query('SELECT (SELECT site_id FROM hosts WHERE id = $1) AS h, (SELECT site_id FROM monitors WHERE id = $2) AS m, (SELECT site_id FROM subnets WHERE id = $3) AS n', [h, m, net])).rows[0];
    expect(await at()).toEqual({ h: H, m: H, n: H });
    expect((await call('gina', 'PUT', `/api/subnets/${net}`, { cidr: '10.97.2.0/24', name: `Umzug ${tag}`, site_id: B })).status).toBe(403);
    expect((await call('gina', 'PUT', `/api/subnets/${net}`, { cidr: '10.97.2.0/24', name: `Umzug ${tag}`, site_id: A, move_hosts: true })).body).toMatchObject({ ok: true, moved: 1 });
    expect(await at()).toEqual({ h: A, m: A, n: A });
    expect((await call('gina', 'PUT', `/api/hosts/${h}`, host('zieht-um', '10.97.2.10', H))).status).toBe(200);
    expect(await at()).toEqual({ h: H, m: H, n: A });
    // Ohne Angabe bleibt alles, wo es ist
    expect((await call('gina', 'PUT', `/api/hosts/${h}`, host('zieht-um', '10.97.2.10'))).status).toBe(200);
    expect(await at()).toEqual({ h: H, m: H, n: A });
    expect((await call('gina', 'GET', `/api/hosts/${h}/profile`)).body.host.site_id).toBe(H);
  });
});
