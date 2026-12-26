/**
 * SSH, RDP, Patch-Stand, Härtung, Anmeldungen und Honeypot je Dienststelle gegen eine echte PostgreSQL.
 * Gina gehört zur Haupt-Dienststelle und zu A, Hugo nur zur Haupt-Dienststelle, Anna zu A, Ben zu B. Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { runNoticeJob } from '../src/notify.js';
import type { RdpCert } from '../src/rdpProbe.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const GW = 'g'.repeat(40);
const RDP = { gatewayToken: GW, idleMinutes: 15, maxHours: 8, allowCidr: '', security: 'nla' as const, clipboard: 'both' as const, keyboard: 'de-de-qwertz', recording: true, maxRecordingMb: 100,
  probe: async () => ({ sha256: 'fp', sha1: '', subject: 'CN=x', issuer: 'CN=x', validTo: null, trusted: false, protocol: 'nla' }) as unknown as RdpCert };
const tag = `w${Date.now().toString(36)}`;
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Row = Record<string, unknown> & { id: string };

describe.skipIf(!HOST)('API gegen PostgreSQL: SSH, RDP und Sicherheit je Dienststelle', () => {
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
  const make = async (who: string, url: string, body: unknown) => {
    const r = await call(who, 'POST', url, body);
    expect(r).toMatchObject({ status: 201 });
    return r.body.id as string;
  };
  const ids = async (who: string, url: string) => ((await call(who, 'GET', url)).body as Row[]).map((r) => r.id);
  const bell = async (who: string) => ((await call(who, 'GET', '/api/notifications?limit=100')).body.items as { title: string }[]).map((n) => n.title);
  const internal = async (url: string, payload: unknown) => {
    const res = await app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-gateway-token': GW } });
    return { status: res.statusCode, body: JSON.parse(res.body || 'null') };
  };
  const agent = async (url: string, token: string, payload: unknown) => {
    const res = await app.inject({ method: 'POST', url, payload: payload as object, headers: { authorization: `Bearer ${token}` } });
    return { status: res.statusCode, body: JSON.parse(res.body || 'null') };
  };
  /** Wer sieht was: ben (B) nichts, hugo (Haupt-Dienststelle, nicht bei A) nur lesen */
  const closed = async (list: [Method, string, unknown?][]) => {
    for (const [m, url, body] of list) {
      expect({ m, url, status: (await call('ben', m, url, body)).status }).toEqual({ m, url, status: 404 });
      if (m !== 'GET') expect({ m, url, error: (await call('hugo', m, url, body)).body.error }).toEqual({ m, url, error: 'site_forbidden' });
    }
  };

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
    app = await buildApp({ pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultLock: { required: false }, patches: { strictIp: false, staleHours: 48, securityDays: 7 },
      ssh: { gatewayToken: GW, idleMinutes: 15, maxHours: 8, allowCidr: '' },
      rdp: RDP, vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }), requiredRole: 'werkbank-admin', requireMfa: true } });
  });
  afterAll(async () => {
    const own = [[A, B], `%-${tag}`];
    for (const t of ['ssh_sessions', 'rdp_sessions']) await pool.query(`DELETE FROM ${t} WHERE site_id = ANY($1::uuid[]) OR hostname LIKE $2`, own);
    await pool.query('DELETE FROM hosts WHERE site_id = ANY($1::uuid[]) OR hostname LIKE $2', own);
    await app?.close(); await pool?.end();
  });

  it('SSH: Sitzungen, Aufzeichnungen, Host-Schlüssel und Schnellbefehle', async () => {
    const h = await make('anna', '/api/hosts', host('ssh-a', '10.96.0.10'));
    const mainHost = await make('hugo', '/api/hosts', host('ssh-h', '10.96.0.11'));
    const key = async (who: string) => (await pool.query<{ id: string }>(
      `INSERT INTO vault_items (kind, name, owner_sub, created_by, updated_by, secret_fields, enc_key_id, enc_iv, enc_tag, enc_data, site_id, host_id)
       VALUES ('ssh', $1, $2, $3, $3, '{privateKey}', 'k1', '\\x000000000000000000000000', '\\x00000000000000000000000000000000', '\\x00', $4, $5) RETURNING id`,
      [`Key ${who} ${tag}`, sub(who), `${who}-${tag}`, who === 'anna' ? A : who === 'ben' ? B : H, who === 'anna' ? h : null])).rows[0]!.id;
    const [ka, kb, kh] = [await key('anna'), await key('ben'), await key('hugo')];
    const start = (host_id: string, vault_id: string) => ({ host_id, vault_id, login_user: 'root' });
    for (const url of ['/api/ssh/status', '/api/ssh/keys', '/api/ssh/order', '/api/ssh/snippets', '/api/patches/tls']) expect({ url, s: (await call('ben', 'GET', url)).status }).toEqual({ url, s: 200 });
    expect((await call('ben', 'POST', '/api/ssh/sessions', start(h, kb))).status).toBe(404);
    expect((await call('anna', 'POST', '/api/ssh/sessions', start(mainHost, ka))).status).toBe(404);
    expect((await call('hugo', 'POST', '/api/ssh/sessions', start(h, kh))).body.error).toBe('site_forbidden');
    expect((await call('anna', 'POST', '/api/ssh/batch', { host_ids: [h, mainHost], command: 'uptime' })).status).toBe(404);
    const s = await make('anna', '/api/ssh/sessions', start(h, ka));
    const ms = await make('hugo', '/api/ssh/sessions', start(mainHost, kh));
    expect((await pool.query('SELECT site_id FROM ssh_sessions WHERE id = $1', [s])).rows[0].site_id).toBe(A);
    expect(await ids('anna', '/api/ssh/sessions')).toEqual([s]);
    expect(await ids('ben', '/api/ssh/sessions')).toEqual([]);
    expect(await ids('hugo', '/api/ssh/sessions')).toEqual(expect.arrayContaining([s, ms]));
    expect(await ids('hugo', `/api/ssh/sessions?site=${A}`)).toEqual([s]);
    expect((await call('anna', 'GET', `/api/ssh/sessions?site=${H}`)).status).toBe(403);
    expect(await ids('anna', `/api/ssh/sessions?host=${mainHost}`)).toEqual([]);
    await closed([['GET', `/api/ssh/sessions/${s}`], ['GET', `/api/ssh/sessions/${s}/recording`], ['POST', `/api/ssh/sessions/${s}/terminate`],
      ['GET', `/api/ssh/hostkeys/${h}`], ['DELETE', `/api/ssh/hostkeys/${h}`]]);
    expect((await call('anna', 'GET', `/api/ssh/sessions/${ms}/recording`)).status).toBe(404);
    expect((await call('hugo', 'GET', `/api/ssh/sessions/${s}/recording`)).status).toBe(200);
    // Geänderter Host-Schlüssel: A und die Haupt-Dienststelle erfahren es, B nicht
    expect((await internal(`/internal/ssh/${s}/hostkey-mismatch`, { key_type: 'ssh-ed25519', fingerprint: `SHA256:${'a'.repeat(43)}` })).status).toBe(200);
    const title = `SSH: Host-Schlüssel von ssh-a-${tag} hat sich geändert`;
    for (const who of ['anna', 'hugo', 'gina']) expect({ who, n: (await bell(who)).filter((t) => t === title).length }).toEqual({ who, n: 1 });
    expect(await bell('ben')).not.toContain(title);
    // Protokoll
    const log = async (who: string) => JSON.stringify((await call(who, 'GET', '/api/audit?limit=200')).body);
    expect(await log('anna')).toContain(`ssh-a-${tag}`);
    expect(await log('anna')).not.toContain(`ssh-h-${tag}`);
    expect(await log('ben')).not.toContain(`ssh-a-${tag}`);
    // Schnellbefehl nur für sichtbare Server
    const snip = (host_id: string) => ({ name: `S ${tag}`, host_id, steps: [{ cmd: 'uptime' }] });
    expect((await call('ben', 'POST', '/api/ssh/snippets', snip(h))).status).toBe(404);
    const sn = await make('gina', '/api/ssh/snippets', snip(h));
    // Der Server zieht zur Haupt-Dienststelle: frühere Sitzungen bleiben bei A, sein Name verschwindet dort aus Schlüssel und Steckbrief
    expect((await call('gina', 'PUT', `/api/hosts/${h}`, host('ssh-a', '10.96.0.10', H))).status).toBe(200);
    expect(await ids('anna', '/api/ssh/sessions')).toEqual([s]);
    expect(((await call('anna', 'GET', '/api/ssh/keys')).body as Row[])[0]!.host_name).toBeNull();
    expect((await call('hugo', 'GET', `/api/hosts/${h}/profile`)).body.sessions.ssh).toHaveLength(1);
    // … und zu B: dort beginnt die Liste leer
    await pool.query('UPDATE hosts SET site_id = $2 WHERE id = $1', [h, B]);
    expect((await call('ben', 'GET', `/api/hosts/${h}/profile`)).body.sessions).toEqual({ ssh: [], rdp: [] });
    expect((await call('gina', 'PUT', `/api/ssh/snippets/${sn}`, { ...snip(h), name: 'neu' })).status).toBe(200);
    await pool.query('DELETE FROM ssh_snippets WHERE owner_sub = ANY($1)', [['gina', 'ben'].map(sub)]);
    await pool.query('DELETE FROM vault_items WHERE id = ANY($1::uuid[])', [[ka, kb, kh]]);
  });

  it('Verbinden: die Adresse eines Servers der Haupt-Dienststelle bei sich einzutragen hilft nicht', async () => {
    const trap = await make('anna', '/api/hosts', host('falle', '10.96.3.10'));
    expect((await call('anna', 'GET', `/api/rdp/cert/${trap}`)).body.current.sha256).toBe('fp');
    const mainHost = await make('hugo', '/api/hosts', host('ziel', '10.96.3.10'));
    const none = '00000000-0000-4000-8000-000000000000';
    expect((await call('anna', 'POST', '/api/ssh/sessions', { host_id: trap, vault_id: none, login_user: 'root' })).body.error).toBe('host_ip_shared');
    expect((await call('anna', 'POST', '/api/rdp/sessions', { host_id: trap, vault_id: none, login_user: 'x', width: 1280, height: 720 })).body.error).toBe('host_ip_shared');
    expect((await call('anna', 'GET', `/api/rdp/cert/${trap}`)).body).toMatchObject({ current: null, state: 'error' });
    expect((await call('hugo', 'POST', '/api/ssh/sessions', { host_id: mainHost, vault_id: none, login_user: 'root' })).body.error).toBe('ssh_key_invalid');
  });

  it('RDP: Zertifikat, Sitzungen und Aufzeichnungen', async () => {
    const h = await make('anna', '/api/hosts', host('rdp-a', '10.96.1.10'));
    const s = (await pool.query<{ id: string }>(
      `INSERT INTO rdp_sessions (id, ticket_hash, ticket_expires, sub, sid, username, display_name, host_id, hostname, target_ip, port, login_user, login_domain, vault_name, cert_sha256, width, height, dpi, site_id)
       VALUES (gen_random_uuid(), decode(md5($1) || md5($1), 'hex'), now(), $2, 's', 'anna', 'Anna', $3, $4, '10.96.1.10', 3389, 'x', '', 'v', repeat('A', 95), 1280, 720, 96, $5) RETURNING id`,
      [tag, sub('anna'), h, `rdp-a-${tag}`, A])).rows[0]!.id;
    expect(await ids('anna', '/api/rdp/sessions')).toEqual([s]);
    expect(await ids('ben', '/api/rdp/sessions')).toEqual([]);
    expect(await ids('hugo', '/api/rdp/sessions')).toContain(s);
    await closed([['GET', `/api/rdp/sessions/${s}`], ['GET', `/api/rdp/sessions/${s}/recording`], ['POST', `/api/rdp/sessions/${s}/terminate`],
      ['GET', `/api/rdp/cert/${h}`], ['DELETE', `/api/rdp/cert/${h}`]]);
    expect((await call('ben', 'GET', '/api/rdp/credentials')).body).toEqual([]);
    expect((await call('ben', 'POST', '/api/rdp/sessions', { host_id: h, vault_id: s, login_user: 'x', width: 1280, height: 720 })).status).toBe(404);
  });

  it('Patch-Stand, Härtung, Anmeldungen und Honeypot', async () => {
    const h = await make('anna', '/api/hosts', host('sec-a', '10.96.2.10'));
    const mainHost = await make('hugo', '/api/hosts', host('sec-h', '10.96.2.11'));
    await closed([['GET', `/api/patches/${h}`], ['POST', `/api/patches/${h}/token`], ['DELETE', `/api/patches/${h}/token`], ['GET', `/api/security/hosts/${h}/hardening`]]);
    const t = (await call('anna', 'POST', `/api/patches/${h}/token`)).body.token as string;
    const mt = (await call('hugo', 'POST', `/api/patches/${mainHost}/token`)).body.token as string;
    const patchHosts = async (who: string, q = '') => ((await call(who, 'GET', `/api/patches${q}`)).body.hosts as { host_id: string }[]).map((x) => x.host_id);
    expect(await patchHosts('anna')).toContain(h);
    expect(await patchHosts('anna')).not.toContain(mainHost);
    expect(await patchHosts('ben')).not.toContain(h);
    expect(await patchHosts('hugo')).toEqual(expect.arrayContaining([h, mainHost]));
    expect(await patchHosts('hugo', `?site=${A}`)).toEqual(await patchHosts('anna'));

    // Honeypot-Konten: je Dienststelle eigene, die der Haupt-Dienststelle gelten überall, sind bei A aber nicht aufgeführt
    const decoy = (who: string, username: string, site_id?: string) => call(who, 'POST', '/api/security/decoys', { kind: 'ssh_user', username, site_id });
    const own = (await decoy('anna', `falle-${tag}`)).body.id as string;
    expect((await decoy('ben', `falle-${tag}`)).status).toBe(201); // gleicher Name an anderer Dienststelle verrät nichts
    expect((await decoy('hugo', `haupt-${tag}`)).status).toBe(201);
    expect((await decoy('hugo', `x-${tag}`, A)).status).toBe(403);
    const at = new Date(Date.now() - 5_000).toISOString();
    const fail = (user: string) => ({ at, kind: 'ssh_fail', user, ip: '198.51.100.9' });
    const checks = [{ section: 'SSH', title: 'Test', status: 'fail', detail: '' }];
    const rep = { agent_version: '1.4.0', hardening: { generatedAt: at, hostname: 'x', checks }, logins: [fail(`falle-${tag}`), fail(`haupt-${tag}`), { at, kind: 'sudo_fail', user: 'bob', ip: '' }] };
    expect((await agent('/api/agent/security-report', t, rep)).body).toMatchObject({ logins: 3, decoys: 2 });
    expect((await agent('/api/agent/security-report', mt, { ...rep, logins: [fail(`falle-${tag}`), fail('root')] })).body).toMatchObject({ logins: 2, decoys: 0 });
    const secHosts = async (who: string) => ((await call(who, 'GET', '/api/security/hosts')).body.hosts as { host_id: string }[]).map((x) => x.host_id);
    expect([await secHosts('anna'), await secHosts('ben')]).toEqual([[h], []]);
    expect(await secHosts('hugo')).toEqual(expect.arrayContaining([h, mainHost]));
    const logins = async (who: string, q = '') => (await call(who, 'GET', `/api/security/logins${q}`)).body as { events: { host_id: string }[]; top: { n: number }[] };
    const mine = await logins('anna');
    expect(mine.events.map((e) => e.host_id)).toEqual([h, h, h]);
    expect(mine.top.reduce((a, x) => a + x.n, 0)).toBe(3);
    expect(await logins('anna', `?host=${mainHost}`)).toMatchObject({ events: [], top: [] });
    expect(await logins('ben')).toMatchObject({ events: [], top: [] });
    const decoys = async (who: string) => ({ ...(await call(who, 'GET', '/api/security/decoys')).body, ...(await call(who, 'GET', '/api/security/decoys/hits')).body }) as { tokens: { username: string }[]; hits: { id: string; actor: string }[]; open: number };
    const da = await decoys('anna');
    expect(da.tokens.map((x) => x.username)).toEqual([`falle-${tag}`]);
    expect(da.hits.map((x) => x.actor).sort()).toEqual([`falle-${tag}`, `haupt-${tag}`]);
    expect(da.open).toBe(2);
    expect(await decoys('ben')).toMatchObject({ hits: [], open: 0 });
    expect((await decoys('hugo')).hits.map((x) => x.actor)).toEqual(expect.arrayContaining([`falle-${tag}`, `haupt-${tag}`]));
    const ack = { ids: [da.hits[0]!.id], result: 'test' };
    expect((await call('ben', 'POST', '/api/security/decoys/hits/ack', ack)).status).toBe(404);
    expect((await call('ben', 'GET', `/api/security/decoys/hits/${da.hits[0]!.id}`)).status).toBe(404);
    expect((await call('anna', 'PUT', '/api/security/decoys/settings', { bell_ssh_user: false, bell_vault: false, bell_file: false, group_minutes: 0, remind_hours: 0, retention_days: 365 })).status).toBe(403);
    await closed([['DELETE', `/api/security/decoys/${own}`]]);
    expect((await call('anna', 'POST', '/api/security/decoys/hits/ack', ack)).status).toBe(200);

    // Glocke, auch aus dem stündlichen Lauf
    await agent('/api/agent/patch-report', t, { pkg_manager: 'dnf', updates_total: 0, updates_security: 0, reboot_required: true });
    await runNoticeJob(pool, { patches: { securityDays: 7, staleHours: 48 } });
    const about = async (who: string) => (await bell(who)).filter((x) => x.includes(`sec-a-${tag}`));
    const a = await about('anna');
    expect(a).toHaveLength(5); // Härtung, sudo, zwei Honeypot-Treffer, Neustart
    expect((await about('hugo')).sort()).toEqual([...a].sort());
    expect((await about('gina')).sort()).toEqual([...a].sort());
    expect(await about('ben')).toEqual([]);
    expect((await bell('anna')).join()).not.toContain(`sec-h-${tag}`);
    expect((await call('anna', 'DELETE', `/api/security/decoys/${own}`)).status).toBe(200);
    await pool.query('DELETE FROM honeytokens WHERE username LIKE $1', [`%-${tag}`]);
  });
});
