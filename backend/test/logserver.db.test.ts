/**
 * Log-Server-Ansicht: Einrichtung, Fingerabdruck, Suche mit Anlass und Protokoll. Das SSH-Gateway ist hier ein kleiner HTTP-Server.
 * Läuft nur mit TEST_DB_HOST.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createPrivateKey } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { allSites } from './siteHelper.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.test', GW = 'g'.repeat(40);
const tag = `l${Date.now().toString(36)}`;
const FP = `SHA256:${'A'.repeat(43)}`, FP2 = `SHA256:${'B'.repeat(43)}`;
const LINE = { id: 'web-01/2027-01-01/l7', received: '2027-01-01T10:00:00+01:00', sent: '2027-01-01T10:00:00+01:00', host: 'web-01', reported_host: 'web', ip: '10.0.0.1', facility: 'auth', level: 'info', program: 'sshd[1]', message: 'x', file: 'web-01/2027-01-01.log', raw: 'x' };
const STATUS = { name: 'log-01.test', unknown: [], clients: [{ name: 'log-01', ip: '', self: true, state: 'ok', last_at: null, cert_until: null, bytes_today: 1 }], disk: { used: 1, total: 2, warnPct: 80 }, retentionDays: 180, silentHours: 24,
  chain: { ok: true, checked: true, problems: 0, entries: 0, head: '', quick_at: null, full_at: null, recent: [] } };

describe.skipIf(!HOST)('API gegen PostgreSQL: Log-Server', () => {
  let app: FastifyInstance, pool: pg.Pool, key: KeyLike, gw: Server, hostId = '';
  const sent: any[] = [];
  let answer: (b: any) => unknown = () => ({ state: 'hostkey', key_type: 'ssh-ed25519', fingerprint: FP });
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const roleOf = { admin: ['werkbank-admin'], lead: ['werkbank-abteilungsleiter'], uhd: ['werkbank-uhd'] };
  const call = async (who: keyof typeof roleOf, method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const t = await new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: `${who}-${tag}`, name: 'Anna Test', realm_access: { roles: roleOf[who] }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${who}-${tag}`).setIssuedAt().setExpirationTime('5m').sign(key);
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${t}`, origin: ORIGIN } });
    return { status: res.statusCode, body: JSON.parse(res.body) as any };
  };
  const L = '/api/security/logserver';
  const audits = async (action: string) => (await pool.query<{ details: any }>('SELECT details FROM audit_log WHERE action = $1 AND actor_sub = $2 ORDER BY id DESC', [action, `sub-admin-${tag}`])).rows.map((r) => r.details);

  beforeAll(async () => {
    gw = createServer((req, res) => {
      let b = ''; req.on('data', (c) => { b += c; });
      req.on('end', () => {
        if (req.headers['x-gateway-token'] !== GW || req.url !== '/internal/logserver') { res.writeHead(401).end(); return; }
        const body = JSON.parse(b); sent.push(body); res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer(body)));
      });
    });
    await new Promise<void>((r) => { gw.listen(0, '127.0.0.1', r); });
    const kp = await generateKeyPair('RS256'); key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank', user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, ...Object.keys(roleOf).map((w) => `sub-${w}-${tag}`));
    app = await buildApp({
      pool, kc: null, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      ssh: { gatewayToken: GW, idleMinutes: 15, maxHours: 8, allowCidr: '10.0.0.0/8', gatewayUrl: `http://127.0.0.1:${(gw.address() as AddressInfo).port}` },
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }), requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true },
    });
    await pool.query('DELETE FROM logserver_access');
    hostId = (await pool.query<{ id: string }>(`INSERT INTO hosts (hostname, ip, os) VALUES ($1, '10.97.1.10', 'AlmaLinux 10') RETURNING id`, [`log-${tag}`])).rows[0]!.id;
  });
  afterAll(async () => {
    if (hostId) await pool?.query('DELETE FROM hosts WHERE id = $1', [hostId]);
    await app?.close(); await pool?.end(); gw?.close();
  });

  it('nur Admins', async () => {
    for (const who of ['lead', 'uhd'] as const) {
      expect((await call(who, 'GET', L)).status).toBe(403);
      expect((await call(who, 'POST', `${L}/search`, { reason: 'Störung' })).status).toBe(403);
      expect((await call(who, 'POST', `${L}/open`, { reason: 'Störung' })).status).toBe(403);
      expect((await call(who, 'POST', `${L}/access`, { host_id: hostId, from_ips: '10.0.0.1' })).status).toBe(403);
    }
  });

  it('Einrichtung: Schlüssel entsteht hier, Fingerabdruck wird bestätigt', async () => {
    const none = await call('admin', 'GET', L);
    expect(none.body).toMatchObject({ state: 'none', enabled: true });
    expect(none.body.hosts.some((h: any) => h.id === hostId)).toBe(true);
    expect((await call('admin', 'POST', `${L}/search`, { reason: 'Störung' })).body.error).toBe('logserver_setup');
    for (const from_ips of ['', 'x', "10.0.0.1'; rm -rf /"]) expect((await call('admin', 'POST', `${L}/access`, { host_id: hostId, from_ips })).status).toBe(400);
    expect((await call('admin', 'POST', `${L}/access`, { host_id: hostId, from_ips: '10.0.0.1, 10.0.0.2' })).status).toBe(201);
    expect((await call('admin', 'POST', `${L}/access`, { host_id: hostId, from_ips: '10.0.0.1' })).status).toBe(409);

    const ask = await call('admin', 'GET', L);
    expect(ask.body).toMatchObject({ state: 'hostkey', key_type: 'ssh-ed25519', fingerprint: FP });
    expect(ask.body.access.command).toMatch(/^sudo logserver-ctl werkbank-freigeben 10\.0\.0\.1,10\.0\.0\.2 'ecdsa-sha2-nistp384 [A-Za-z0-9+/=]+'$/);
    expect(JSON.stringify(ask.body)).not.toContain('PRIVATE');
    expect(createPrivateKey(sent.at(-1).private_key).asymmetricKeyDetails?.namedCurve).toBe('secp384r1');
    expect(sent.at(-1)).toMatchObject({ host: '10.97.1.10', port: 22, query: null, known_host_keys: [] });
    const row = (await pool.query('SELECT enc_data::text AS d FROM logserver_access')).rows[0].d as string;
    expect(Buffer.from(row.slice(2), 'hex').toString('latin1')).not.toContain('PRIVATE');

    // ohne bestätigten Fingerabdruck keine Suche, und nur der gerade gezeigte lässt sich bestätigen
    expect((await call('admin', 'POST', `${L}/search`, { reason: 'Störung' })).body.error).toBe('logserver_hostkey');
    expect((await call('admin', 'POST', `${L}/hostkey`, { key_type: 'ssh-ed25519', fingerprint: FP2 })).status).toBe(409);
    expect((await call('admin', 'POST', `${L}/hostkey`, { key_type: 'ssh-ed25519', fingerprint: FP })).status).toBe(200);
    expect((await audits('ssh.hostkey.accept'))[0]).toMatchObject({ fingerprint: FP });
    answer = () => ({ state: 'ok', answer: { ok: true, data: STATUS } });
  });

  it('Server und Siegelkette: erst mit Anlass, im Protokoll und beim Log-Server', async () => {
    const before = sent.length;
    const closed = (await call('admin', 'GET', L)).body;
    expect(closed.state).toBe('ready');
    expect(closed).not.toHaveProperty('status');
    for (const b of [{}, { reason: '' }, { reason: 'ab' }, { reason: 'Störung', person: 'Jemand anders' }]) expect((await call('admin', 'POST', `${L}/open`, b)).status).toBe(400);
    expect(sent).toHaveLength(before);
    expect(await audits('logserver.open')).toHaveLength(0);
    expect((await call('admin', 'POST', `${L}/open`, { reason: 'Störung, INC-7' })).body).toMatchObject({ state: 'ready', status: { name: 'log-01.test' } });
    expect(sent.at(-1)).toMatchObject({ query: { op: 'status', person: `Anna Test (admin-${tag})`, reason: 'Störung, INC-7' }, known_host_keys: [{ key_type: 'ssh-ed25519', fingerprint: FP }] });
    expect(await audits('logserver.open')).toEqual([expect.objectContaining({ reason: 'Störung, INC-7' })]);
  });

  it('Suche: Anlass Pflicht, im Protokoll und beim Log-Server', async () => {
    answer = () => ({ state: 'ok', answer: { ok: true, data: { total: 1, lines: [LINE], unit: 'hour', buckets: [], complete: true, complete_from: null } } });
    const before = sent.length;
    for (const b of [{}, { reason: '' }, { reason: 'ab' }, { reason: 'Störung', host: '../etc' }, { reason: 'Störung', days: 365 }, { reason: 'Störung', preset: 'x' }, { reason: 'Störung', limit: 5001 }, { reason: 'Störung', op: 'status' }, { reason: 'Störung', person: 'Jemand anders' }]) {
      expect((await call('admin', 'POST', `${L}/search`, b)).status).toBe(400);
    }
    expect(sent).toHaveLength(before);
    const r = await call('admin', 'POST', `${L}/search`, { reason: 'Störung, INC-7\u2028', q: 'failed\nroot', host: 'web-01', purpose: 'export' });
    expect(r.status).toBe(200);
    expect(r.body.lines[0].id).toBe(LINE.id);
    expect(sent.at(-1).query).toMatchObject({ op: 'search', person: `Anna Test (admin-${tag})`, reason: 'Störung, INC-7', q: 'failed root', host: 'web-01' });
    expect((await audits('logserver.export'))[0]).toMatchObject({ reason: 'Störung, INC-7', text: 'failed root', server: 'web-01' });
    answer = () => ({ state: 'ok', answer: { ok: true, data: { lines: [LINE] } } });
    expect((await call('admin', 'POST', `${L}/context`, { reason: 'Störung', id: LINE.id })).body.lines).toHaveLength(1);
    expect((await call('admin', 'POST', `${L}/context`, { reason: 'Störung', id: '../../etc/passwd' })).status).toBe(400);
  });

  it('Störungen: verständliche Meldung statt Serverfehler', async () => {
    const search = () => call('admin', 'POST', `${L}/search`, { reason: 'Störung' });
    answer = () => ({ state: 'busy' });
    expect((await search()).status).toBe(429);
    answer = () => ({ state: 'failed', reason: 'auth', message: 'intern' });
    expect((await search()).body).toMatchObject({ error: 'logserver_auth' });
    expect((await call('admin', 'POST', `${L}/open`, { reason: 'Störung' })).body).toMatchObject({ state: 'error', code: 'auth' });
    answer = () => ({ state: 'ok', answer: { ok: true, data: { total: 'viele' } } });
    expect((await search()).status).toBe(502);
    answer = () => ({ state: 'mismatch', key_type: 'ssh-ed25519', fingerprint: FP2, expected: FP });
    expect((await search()).body.error).toBe('logserver_hostkey');
    await search();
    expect(await audits('ssh.hostkey.mismatch')).toHaveLength(1);
    expect((await pool.query('SELECT 1 FROM notifications WHERE dedupe_key LIKE $1', [`ssh:hostkey:${hostId}:%`])).rowCount).toBeGreaterThan(0);
  });

  it('Trennen entfernt den Schlüssel', async () => {
    expect((await call('admin', 'POST', `${L}/access/delete`)).status).toBe(200);
    expect((await pool.query('SELECT 1 FROM logserver_access')).rowCount).toBe(0);
    expect((await call('admin', 'GET', L)).body.state).toBe('none');
    expect((await audits('logserver.disconnect'))).toHaveLength(1);
  });
});
