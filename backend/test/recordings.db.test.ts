/**
 * Aufbewahrung der SSH-/RDP-Aufzeichnungen: Frist, Speichergrenze (älteste zuerst, laufende bleiben),
 * Einstellungen per API, Protokoll. Nur mit TEST_DB_HOST.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import { allSites } from './siteHelper.js';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import { enforceRecordingCap, runRecordingRetention } from '../src/routes/recordings.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.test';
const tag = `r${Date.now().toString(36)}`;
const MB = 1024 * 1024;
const defaults = { sshDays: 180, rdpDays: 180, maxMb: 20480, sshMaxHours: 8, rdpMaxHours: 8 };

describe.skipIf(!HOST)('API gegen PostgreSQL: Aufbewahrung der Aufzeichnungen', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const roleOf = { admin: ['werkbank-admin'], lead: ['werkbank-abteilungsleiter'] };
  const token = (who: string, roles: string[]) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: who, name: who, realm_access: { roles }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${who}`)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (who: keyof typeof roleOf, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(`${who}-${tag}`, roleOf[who])}`, origin: ORIGIN } });
    let body: unknown = null; try { body = res.body ? JSON.parse(res.body) : null; } catch { body = res.body; }
    return { status: res.statusCode, body: body as any };
  };
  /** SSH-Sitzung mit einem Aufzeichnungsblock der Größe bytes */
  const ssh = async (created: string, bytes: number, status = 'ended') => {
    const id = (await pool.query<{ id: string }>(
      `INSERT INTO ssh_sessions (ticket_hash, ticket_expires, sub, sid, username, hostname, target_ip, port, login_user, status, created_at, started_at)
       VALUES ($1, now(), 'sub-x', 'sid-x', 'x', $2, '10.0.0.1', 22, 'root', $3, $4::timestamptz, $4::timestamptz) RETURNING id`,
      [randomBytes(32), `rec-${tag}`, status, created])).rows[0]!.id;
    if (bytes > 0) await pool.query(`INSERT INTO ssh_recordings (session_id, seq, enc_key_id, enc_iv, enc_tag, enc_data) VALUES ($1, 0, 'k1', $2, $3, $4)`,
      [id, randomBytes(12), randomBytes(16), Buffer.alloc(bytes, 1)]);
    return id;
  };
  const exists = async (id: string) => (await pool.query('SELECT 1 FROM ssh_sessions WHERE id = $1', [id])).rowCount === 1;

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, ...Object.keys(roleOf).map((w) => `sub-${w}-${tag}`));
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, recordings: defaults,
      vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true },
    });
    await pool.query('UPDATE recording_retention SET ssh_days = NULL, rdp_days = NULL, max_mb = NULL WHERE id');
  });
  afterAll(async () => {
    await pool?.query('DELETE FROM ssh_sessions WHERE hostname = $1', [`rec-${tag}`]);
    await pool?.query('UPDATE recording_retention SET ssh_days = NULL, rdp_days = NULL, max_mb = NULL WHERE id');
    await app?.close(); await pool?.end();
  });

  it('Speichergrenze: älteste beendete zuerst, laufende bleiben', async () => {
    const live = await ssh('1999-01-01T00:00:00Z', MB, 'active');
    const s1 = await ssh('2000-01-01T00:00:00Z', MB);
    const s2 = await ssh('2000-01-02T00:00:00Z', MB);
    // Gesamtsumme ohne s3 berechnen und s3 so groß wählen, dass „alles außer s1, s2“ genau auf eine MB-Grenze fällt
    const others = Number((await pool.query(`SELECT (coalesce((SELECT sum(octet_length(enc_data)) FROM ssh_recordings), 0)
      + coalesce((SELECT sum(octet_length(data)) FROM rdp_recordings), 0))::bigint AS b`)).rows[0].b) - 2 * MB;
    const pad = Math.ceil(others / MB) * MB - others + MB;
    const s3 = await ssh('2000-01-03T00:00:00Z', pad);
    const cap = (others + pad) / MB;
    expect(Number.isInteger(cap)).toBe(true);
    const r = await enforceRecordingCap(pool, cap);
    expect(r).toMatchObject({ ssh: 2, bytes: 2 * MB });
    expect([await exists(s1), await exists(s2), await exists(s3), await exists(live)]).toEqual([false, false, true, true]);
    expect((await pool.query('SELECT count(*)::int AS n FROM ssh_recordings WHERE session_id = ANY($1::uuid[])', [[s1, s2]])).rows[0].n).toBe(0);
    expect(await enforceRecordingCap(pool, 0)).toEqual({ ssh: 0, rdp: 0, bytes: 0 });
  });

  it('Einstellungen per API (nur Admins), Frist greift, Protokoll', async () => {
    expect((await call('lead', 'GET', '/api/recordings/retention')).status).toBe(403);
    const g = await call('admin', 'GET', '/api/recordings/retention');
    expect(g.body).toMatchObject({ ssh_days: 180, rdp_days: 180, max_mb: 20480, custom: false, defaults: { ssh_days: 180 } });
    expect(g.body.usage.ssh.count).toBeGreaterThan(0);
    expect((await call('admin', 'PUT', '/api/recordings/retention', { ssh_days: 0, rdp_days: 30, max_mb: 100 })).status).toBe(400);
    const p = await call('admin', 'PUT', '/api/recordings/retention', { ssh_days: 2, rdp_days: 30, max_mb: 50000 });
    expect(p.body).toMatchObject({ ssh_days: 2, rdp_days: 30, max_mb: 50000, custom: true, updated_by: `admin-${tag}` });

    const old = await ssh(new Date(Date.now() - 3 * 86400_000).toISOString(), 1000);
    const fresh = await ssh(new Date(Date.now() - 86400_000).toISOString(), 1000);
    const run = await call('admin', 'POST', '/api/recordings/retention/run');
    expect(run.status).toBe(200);
    expect(run.body.result.ageSsh).toBeGreaterThanOrEqual(1);
    expect([await exists(old), await exists(fresh)]).toEqual([false, true]);
    const audit = (await pool.query(`SELECT action, details FROM audit_log WHERE action LIKE 'recording.%' ORDER BY id DESC LIMIT 3`)).rows;
    expect(audit[0]).toMatchObject({ action: 'recording.purge', details: { reason: 'Aufbewahrungsfrist', ssh_days: 2 } });
    expect(audit.some((a) => a.action === 'recording.retention.update')).toBe(true);

    const d = await call('admin', 'DELETE', '/api/recordings/retention');
    expect(d.body).toMatchObject({ ssh_days: 180, max_mb: 20480, custom: false });
    // stündlicher Lauf ohne Request
    expect(await runRecordingRetention(pool, defaults)).toMatchObject({ maxMb: 20480 });
  });
});
