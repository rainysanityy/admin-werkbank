/**
 * API-Tests gegen PostgreSQL: Web-RDP (Zertifikats-Pinning, Ticket, Zugangsdaten nur fürs Gateway, verschlüsselte Aufzeichnung).
 * Der Zertifikatsabruf vom RDP-Server ist durch eine Attrappe ersetzt. Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { allSites } from './siteHelper.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import type { RdpCert } from '../src/rdpProbe.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.test';
const GW = 'r'.repeat(48);
const tag = `r${Date.now().toString(36)}`;
const fp = (b: string) => Array.from({ length: 32 }, () => b).join(':');

describe.skipIf(!HOST)('API gegen PostgreSQL: Web-RDP', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  let cert: RdpCert = { sha256: fp('aa'), sha1: Array.from({ length: 20 }, () => 'bb').join(':'), subject: 'CN=WIN-SRV01', issuer: 'CN=WIN-SRV01',
    validFrom: new Date().toISOString(), validTo: new Date(Date.now() + 86400e3 * 180).toISOString(), trusted: false, selfSigned: true, protocol: 'nla', tlsVersion: 'TLSv1.2' };
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const roleOf = { admin: ['werkbank-admin'], admin2: ['werkbank-admin'], lead: ['werkbank-abteilungsleiter'] };
  const token = (who: string, roles: string[]) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: who, name: who, realm_access: { roles }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${who}`)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (who: keyof typeof roleOf, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(`${who}-${tag}`, roleOf[who])}`, origin: ORIGIN } });
    let body: unknown = null; try { body = res.body ? JSON.parse(res.body) : null; } catch { body = res.body; }
    return { status: res.statusCode, body: body as any, raw: res };
  };
  const internal = async (url: string, payload: unknown, tokenValue = GW) => {
    const res = await app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-gateway-token': tokenValue } });
    return { status: res.statusCode, body: JSON.parse(res.body || 'null') };
  };

  let hostId = '';
  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, ...Object.keys(roleOf).map((w) => `sub-${w}-${tag}`));
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000,
      vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      rdp: { gatewayToken: GW, idleMinutes: 15, maxHours: 8, allowCidr: '10.0.0.0/8', security: 'nla', clipboard: 'both', keyboard: 'de-de-qwertz',
        recording: true, maxRecordingMb: 100, probe: async () => ({ ...cert }) },
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true },
    });
    await pool.query("DELETE FROM hosts WHERE hostname LIKE 'wbrdp-%' OR ip = '10.98.0.5'");
    hostId = (await pool.query<{ id: string }>(`INSERT INTO hosts (hostname, ip, os, kind) VALUES ($1, '10.98.0.5', 'Windows Server 2022', 'server') RETURNING id`, [`wbrdp-${tag}`])).rows[0]!.id;
  });
  afterAll(async () => {
    await pool.query('DELETE FROM hosts WHERE id = $1', [hostId]);
    await app?.close(); await pool?.end();
  });

  it('Zertifikat bestätigen, Ticket, Zugangsdaten nur fürs Gateway, Aufzeichnung verschlüsselt', async () => {
    const size = { width: 1600, height: 900, dpi: 96 };
    expect((await call('admin', 'POST', '/api/rdp/sessions', { host_id: hostId, vault_id: hostId, login_user: 'admin', ...size })).body.error).toBe('vault_locked');
    await pool.query(`INSERT INTO vault_unlocks (sub, sid, expires_at) VALUES ($1, $2, now() + interval '10 minutes')
                      ON CONFLICT (sub, sid) DO UPDATE SET expires_at = EXCLUDED.expires_at`, [`sub-admin-${tag}`, `s-admin-${tag}`]);
    const v = await call('admin', 'POST', '/api/vault', { kind: 'password', name: `RDP ${tag}`, username: 'Administrator', host_id: hostId, secret: { password: 'Geheim-123!' } });
    expect(v.status).toBe(201);
    const creds = await call('admin', 'GET', '/api/rdp/credentials');
    expect(creds.body.some((k: { id: string }) => k.id === v.body.id)).toBe(true);
    expect(JSON.stringify(creds.body)).not.toContain('Geheim');
    expect(creds.body.find((k: { id: string }) => k.id === v.body.id).rdp_only).toBe(false);
    // vor der ersten Nutzung noch anzeigbar
    expect((await call('admin', 'POST', `/api/vault/${v.body.id}/reveal`)).body.secret.password).toBe('Geheim-123!');
    expect((await call('lead', 'POST', '/api/rdp/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'Administrator', ...size })).status).toBe(403);
    expect((await call('admin', 'POST', '/api/rdp/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'Admin;"x', ...size })).status).toBe(400);

    // unbekanntes Zertifikat → 409 mit Fingerabdruck; Bestätigen nur mit dem aktuellen
    const first = await call('admin', 'POST', '/api/rdp/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'Administrator', domain: 'ZSAN', ...size });
    expect(first.status).toBe(409);
    expect(first.body.error).toBe('rdp_cert_unknown');
    expect(first.body.current.sha256).toBe(cert.sha256);
    expect((await call('admin', 'POST', `/api/rdp/cert/${hostId}`, { sha256: fp('cc') })).body.error).toBe('rdp_cert_moved');
    expect((await call('admin', 'POST', `/api/rdp/cert/${hostId}`, { sha256: cert.sha256 })).status).toBe(200);
    const info = await call('admin', 'GET', `/api/rdp/cert/${hostId}`);
    expect(info.body.state).toBe('ok');

    const s = await call('admin', 'POST', '/api/rdp/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'Administrator', domain: 'ZSAN', ...size });
    expect(s.status).toBe(201);
    expect(s.body.ticket).toMatch(/^wbr_/);
    // ab der ersten RDP-Nutzung gesperrt: Anzeigen verweigert, Sperre nicht umkehrbar
    const rev = await call('admin', 'POST', `/api/vault/${v.body.id}/reveal`);
    expect(rev.status).toBe(403);
    expect(rev.body.error).toBe('vault_rdp_only');
    expect(JSON.stringify(rev.body)).not.toContain('Geheim');
    await expect(pool.query('UPDATE vault_items SET rdp_only = false WHERE id = $1', [v.body.id])).rejects.toThrow(/RDP-Sperre/);
    expect((await call('admin', 'GET', '/api/vault')).body.find((i: { id: string }) => i.id === v.body.id).rdp_only).toBe(true);
    expect(JSON.stringify(s.body)).not.toContain('Geheim');
    expect((await internal('/internal/rdp/claim', { ticket: s.body.ticket, client_ip: '127.0.0.1', origin: ORIGIN }, 'x'.repeat(48))).status).toBe(401);
    const c = await internal('/internal/rdp/claim', { ticket: s.body.ticket, client_ip: '127.0.0.1', origin: ORIGIN });
    expect(c.status).toBe(200);
    expect(c.body.password).toBe('Geheim-123!');
    expect(c.body.domain).toBe('ZSAN');
    expect(c.body.cert_fingerprint).toBe(cert.sha256);
    expect(c.body.security).toBe('nla');
    expect((await internal('/internal/rdp/claim', { ticket: s.body.ticket, client_ip: '127.0.0.1', origin: ORIGIN })).status).toBe(401);

    // Aufzeichnung: verschlüsselt gespeichert, als Guacamole-Strom wieder lesbar
    const id = c.body.session_id;
    expect((await internal(`/internal/rdp/${id}/chunk`, { seq: 0, data: '4.size,1.0,4.1600,3.900;4.sync,4.1000;' })).body.terminate).toBe(false);
    expect((await internal(`/internal/rdp/${id}/chunk`, { seq: 1, data: '4.sync,4.2000,1.0;' })).status).toBe(200);
    const raw = await pool.query('SELECT data FROM rdp_recordings WHERE session_id = $1', [id]);
    expect(raw.rows).toHaveLength(2);
    expect(raw.rows.every((r) => !r.data.toString('latin1').includes('sync'))).toBe(true);
    const keyRow = await pool.query('SELECT rec_key_data FROM rdp_sessions WHERE id = $1', [id]);
    expect(keyRow.rows[0].rec_key_data.length).toBeGreaterThan(32);
    const rec = await call('admin', 'GET', `/api/rdp/sessions/${id}/recording`);
    expect(rec.status).toBe(200);
    expect(rec.raw.body).toBe('4.size,1.0,4.1600,3.900;4.sync,4.1000;4.sync,4.2000,1.0;');

    // Beenden durch Admin
    expect((await call('admin', 'POST', `/api/rdp/sessions/${id}/terminate`)).status).toBe(200);
    expect((await internal(`/internal/rdp/${id}/chunk`, { seq: 2, data: '' })).body.terminate).toBe(true);
    expect((await internal(`/internal/rdp/${id}/end`, { reason: 'Von einer Admin-Person beendet', bytes_out: 42 })).status).toBe(200);
    // nach dem Ende: Schlüssel aus der DB, Aufzeichnung weiter lesbar
    expect((await call('admin', 'GET', `/api/rdp/sessions/${id}/recording`)).raw.body).toContain('4.2000');
    const list = await call('admin', 'GET', `/api/rdp/sessions?host=${hostId}`);
    expect(list.body[0].status).toBe('ended');
    const actions = await pool.query('SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id', [id]);
    expect(actions.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['rdp.session.create', 'rdp.session.start', 'rdp.recording.view', 'rdp.session.terminate', 'rdp.session.end']));

    // Zertifikat geändert → 409 changed, Protokoll; nach Bestätigung Benachrichtigung der Admins
    cert = { ...cert, sha256: fp('dd') };
    const changed = await call('admin', 'POST', '/api/rdp/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'Administrator', ...size });
    expect(changed.body.error).toBe('rdp_cert_changed');
    expect(changed.body.pinned.sha256).toBe(fp('aa'));
    expect((await call('admin', 'POST', `/api/rdp/cert/${hostId}`, { sha256: fp('dd') })).status).toBe(200);
    const n = await pool.query("SELECT 1 FROM notifications WHERE kind = 'rdp.cert' AND link = $1", [`/inventar?host=${hostId}`]);
    expect(n.rowCount).toBe(2); // Dienststelle des Servers und Haupt-Dienststelle

    // gültige CA-Kette → automatisch übernommen
    cert = { ...cert, sha256: fp('ee'), trusted: true };
    expect((await call('admin', 'POST', '/api/rdp/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'Administrator', ...size })).status).toBe(201);
    expect((await pool.query('SELECT mode FROM rdp_certs WHERE host_id = $1', [hostId])).rows[0].mode).toBe('ca');

    // Server ohne NLA bei RDP_SECURITY=nla
    cert = { ...cert, protocol: 'tls' };
    expect((await call('admin', 'POST', '/api/rdp/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'Administrator', ...size })).body.error).toBe('rdp_no_nla');

    // falscher Eintragstyp
    expect((await call('admin', 'DELETE', `/api/rdp/cert/${hostId}`)).body.removed).toBe(1);
    await call('admin', 'DELETE', `/api/vault/${v.body.id}`);
  });

  it('Kennwort direkt für RDP sperren und anlegen; nur Kennwort-Einträge', async () => {
    const a = await call('admin', 'POST', '/api/vault', { kind: 'password', name: `Sperre ${tag}`, secret: { password: 'Pw-1' } });
    expect((await call('admin', 'POST', `/api/vault/${a.body.id}/rdp-lock`)).status).toBe(200);
    expect((await call('admin', 'POST', `/api/vault/${a.body.id}/reveal`)).status).toBe(403);
    const b = await call('admin', 'POST', '/api/vault', { kind: 'password', name: `Neu ${tag}`, rdp_only: true, secret: { password: 'Pw-2' } });
    expect((await call('admin', 'POST', `/api/vault/${b.body.id}/reveal`)).status).toBe(403);
    const n = await call('admin', 'POST', '/api/vault', { kind: 'note', name: `Notiz ${tag}`, rdp_only: true, secret: { text: 'x' } });
    expect((await call('admin', 'POST', `/api/vault/${n.body.id}/reveal`)).body.secret.text).toBe('x');
    expect((await call('admin', 'POST', `/api/vault/${n.body.id}/rdp-lock`)).status).toBe(400);
    for (const id of [a.body.id, b.body.id, n.body.id]) await call('admin', 'DELETE', `/api/vault/${id}`);
  });

  it('RDP-Zugänge gehören einer Person: andere sehen und nutzen sie nicht', async () => {
    const size = { width: 1600, height: 900, dpi: 96 };
    await pool.query(`INSERT INTO vault_unlocks (sub, sid, expires_at) VALUES ($1, $2, now() + interval '10 minutes')
                      ON CONFLICT (sub, sid) DO UPDATE SET expires_at = EXCLUDED.expires_at`, [`sub-admin2-${tag}`, `s-admin2-${tag}`]);
    const mine = await call('admin', 'POST', '/api/vault', { kind: 'password', name: `Mein RDP ${tag}`, username: 'adm-a', rdp_only: true, secret: { password: 'A-1' } });
    const plain = await call('admin', 'POST', '/api/vault', { kind: 'password', name: `Gemeinsam ${tag}`, username: 'svc', secret: { password: 'S-1' } });
    // admin2 sieht den RDP-Zugang nirgends, das gemeinsame Kennwort schon (aber nicht in der RDP-Auswahl)
    const list2 = (await call('admin2', 'GET', '/api/vault')).body.map((i: { id: string }) => i.id);
    expect(list2).not.toContain(mine.body.id);
    expect(list2).toContain(plain.body.id);
    const creds2 = (await call('admin2', 'GET', '/api/rdp/credentials')).body.map((i: { id: string }) => i.id);
    expect(creds2).not.toContain(mine.body.id);
    expect(creds2).not.toContain(plain.body.id);
    expect((await call('admin2', 'DELETE', `/api/vault/${mine.body.id}`)).status).toBe(404);
    expect((await call('admin2', 'POST', `/api/vault/${mine.body.id}/reveal`)).status).toBe(404);
    const hit = (b: { results: { id: string }[] }) => b.results.some((h) => h.id === mine.body.id);
    expect(hit((await call('admin2', 'GET', `/api/search?q=${encodeURIComponent('Mein RDP ' + tag)}`)).body)).toBe(false);
    expect(hit((await call('admin', 'GET', `/api/search?q=${encodeURIComponent('Mein RDP ' + tag)}`)).body)).toBe(true);
    expect((await call('admin2', 'POST', '/api/rdp/sessions', { host_id: hostId, vault_id: mine.body.id, login_user: 'adm-a', ...size })).body.error).toBe('rdp_cred_not_own');
    expect((await call('admin2', 'POST', '/api/rdp/sessions', { host_id: hostId, vault_id: plain.body.id, login_user: 'svc', ...size })).body.error).toBe('rdp_cred_not_own');
    expect((await call('admin2', 'POST', `/api/vault/${plain.body.id}/rdp-lock`)).body.error).toBe('vault_rdp_not_creator');
    // Eigentümer sieht beides in der Auswahl
    const creds = (await call('admin', 'GET', '/api/rdp/credentials')).body.map((i: { id: string }) => i.id);
    expect(creds).toEqual(expect.arrayContaining([mine.body.id, plain.body.id]));
    // Altbestand ohne Besitz: anlegende Person übernimmt ihn
    await pool.query('UPDATE vault_items SET owner_sub = NULL, owner_name = NULL WHERE id = $1', [mine.body.id]);
    expect((await call('admin2', 'GET', '/api/vault')).body.map((i: { id: string }) => i.id)).toContain(mine.body.id);
    expect((await call('admin', 'GET', '/api/rdp/credentials')).body.map((i: { id: string }) => i.id)).toContain(mine.body.id);
    expect((await pool.query('SELECT owner_sub FROM vault_items WHERE id = $1', [mine.body.id])).rows[0].owner_sub).toBe(`sub-admin-${tag}`);
    for (const id of [mine.body.id, plain.body.id]) expect((await call('admin', 'DELETE', `/api/vault/${id}`)).status).toBe(200);
  });

  it('Reihenfolge und Favoriten je Person und Seite', async () => {
    expect((await call('admin', 'GET', '/api/rdp/order')).body).toEqual({ host_ids: [], favorites: [] });
    expect((await call('admin', 'PUT', '/api/rdp/order', { host_ids: [hostId, hostId], favorites: [hostId] })).status).toBe(200);
    expect((await call('admin', 'GET', '/api/rdp/order')).body).toEqual({ host_ids: [hostId], favorites: [hostId] });
    expect((await call('admin', 'GET', '/api/ssh/order')).body).toEqual({ host_ids: [], favorites: [] });
    expect((await call('lead', 'GET', '/api/rdp/order')).status).toBe(403);
    expect((await call('admin', 'PUT', '/api/rdp/order', { host_ids: ['x'], favorites: [] })).status).toBe(400);
    expect((await call('admin', 'PUT', '/api/rdp/order', { host_ids: [], favorites: [] })).status).toBe(200);
    expect((await call('admin', 'GET', '/api/rdp/order')).body.host_ids).toEqual([]);
  });
});
