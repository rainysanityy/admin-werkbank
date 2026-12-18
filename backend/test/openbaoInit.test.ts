/**
 * OpenBao-Ersteinrichtung über die Oberfläche: nachgebautes, frisches OpenBao.
 * Prüft Ablauf (Init, Entsperren, Transit, Policies, AppRoles, Root widerrufen), Zugangsdaten im Volume,
 * Umschalten ohne Neustart (neue Einträge über OpenBao, alte lokal lesbar), Rechte und dass nichts Geheimes ins Protokoll gelangt.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { BaoClient, createVaultCrypto, type BaoOptions } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';

const ORIGIN = 'https://werkbank.example.local';

class FreshBao extends BaoClient {
  initialized = false; sealed = true; keys: string[] = []; root = 's.root-init-token-000000000'; rootRevoked = false;
  given: string[] = []; mounts: Record<string, unknown> = { 'sys/': {} }; auths: Record<string, unknown> = { 'token/': {} };
  transitKeys = new Set<string>(); policies: Record<string, string> = {}; roles: Record<string, Record<string, unknown>> = {};
  constructor(o: BaoOptions) { super(o); }
  override async request<T>(method: string, path: string, body?: unknown, token?: string | null): Promise<{ status: number; data: T }> {
    const R = (status: number, data: unknown = {}) => ({ status, data: data as T });
    const st = () => ({ initialized: this.initialized, sealed: this.sealed, t: 3, n: 5, progress: this.given.length, nonce: '' });
    if (path.startsWith('sys/health')) return path.includes('sealedcode') ? R(200, { initialized: this.initialized, sealed: this.sealed }) : R(!this.initialized ? 501 : this.sealed ? 503 : 200);
    if (path === 'sys/seal-status') return R(200, st());
    if (path === 'sys/init') {
      if (this.initialized) return R(400, { errors: ['already initialized'] });
      const b = body as { secret_shares: number; secret_threshold: number };
      this.initialized = true; this.keys = Array.from({ length: b.secret_shares }, () => randomBytes(33).toString('base64'));
      return R(200, { keys_base64: this.keys, root_token: this.root });
    }
    if (path === 'sys/unseal') { const k = (body as { key: string }).key; if (this.keys.includes(k) && !this.given.includes(k)) this.given.push(k); if (this.given.length >= 3) { this.sealed = false; this.given = []; } return R(200, st()); }
    if (path === 'auth/approle/login') {
      const b = body as { role_id: string; secret_id: string };
      const ok = Object.values(this.roles).some((r) => r['role_id'] === b.role_id && (r['secrets'] as string[]).includes(b.secret_id));
      return ok ? R(200, { auth: { client_token: 'app-token', lease_duration: 3600 } }) : R(400, { errors: ['invalid'] });
    }
    if (path.startsWith('transit/encrypt/')) return token === 'app-token' ? R(200, { data: { ciphertext: `vault:v1:${(body as { plaintext: string }).plaintext}` } }) : R(403);
    if (path.startsWith('transit/decrypt/')) return token === 'app-token' ? R(200, { data: { plaintext: (body as { ciphertext: string }).ciphertext.slice(9) } }) : R(403);
    if (path === 'auth/token/revoke-self') { if (token === this.root) this.rootRevoked = true; return R(204); }
    // ab hier nur mit Root-Token
    if (token !== this.root || this.rootRevoked) return R(403, { errors: ['permission denied'] });
    if (path === 'sys/mounts' && method === 'GET') return R(200, { data: this.mounts });
    if (path.startsWith('sys/mounts/')) { this.mounts[`${path.slice(11)}/`] = body; return R(204); }
    if (path === 'sys/auth' && method === 'GET') return R(200, { data: this.auths });
    if (path.startsWith('sys/auth/')) { this.auths[`${path.slice(9)}/`] = body; return R(204); }
    let m = /^transit\/keys\/([^/]+)$/.exec(path);
    if (m) { if (method === 'GET') return R(this.transitKeys.has(m[1]!) ? 200 : 404); this.transitKeys.add(m[1]!); return R(204); }
    if (/^transit\/keys\/[^/]+\/config$/.test(path)) return R(204);
    if (path.startsWith('sys/policies/acl/')) { this.policies[path.slice(17)] = (body as { policy: string }).policy; return R(204); }
    m = /^auth\/approle\/role\/([^/]+)(\/role-id|\/secret-id)?$/.exec(path);
    if (m) {
      const name = m[1]!;
      if (!m[2]) { this.roles[name] = { ...(this.roles[name] ?? { role_id: `rid-${name}`, secrets: [] }), ...(body as object) }; return R(204); }
      if (m[2] === '/role-id') return R(200, { data: { role_id: this.roles[name]!['role_id'] } });
      const sid = `sid-${name}-${randomBytes(4).toString('hex')}`; (this.roles[name]!['secrets'] as string[]).push(sid); return R(200, { data: { secret_id: sid } });
    }
    return R(404);
  }
}

describe('OpenBao über die Oberfläche einrichten', () => {
  let key: KeyLike;
  let jwks: ReturnType<typeof createLocalJWKSet>;
  const audits: unknown[][] = [];
  const notices: unknown[][] = [];
  const pool = { query: async (sql: string, params?: unknown[]) => {
    if (sql.includes('INSERT INTO audit_log')) { audits.push(params ?? []); return { rows: [], rowCount: 1 }; }
    if (sql.includes('INSERT INTO notifications')) { notices.push(params ?? []); return { rows: [], rowCount: 1 }; }
    return { rows: [], rowCount: 0 };
  } } as unknown as pg.Pool;
  const apps: FastifyInstance[] = [];
  const local = parseVaultKeys(`k1:${Buffer.alloc(32, 7).toString('base64')}`);
  const build = async (bao: FreshBao, requireMfa = true) => {
    const app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, local, bao),
      vaultUnseal: { enabled: true, distinct: true },
      auth: { issuer: 'https://kc/realms/itportal', audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks, requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa },
    });
    apps.push(app);
    return app;
  };
  const token = (sub: string, name: string, role = 'werkbank-admin') =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: name, name, realm_access: { roles: [role] }, amr: ['pwd', 'otp'], sid: `s-${name}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer('https://kc/realms/itportal').setAudience('werkbank-api').setSubject(sub)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (app: FastifyInstance, who: [string, string, string?], method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const r = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(...who)}`, origin: ORIGIN } });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };
  const anna: [string, string] = ['00000000-0000-4000-8000-00000000000a', 'anna'];

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    jwks = createLocalJWKSet({ keys: [jwk] });
  });
  afterAll(async () => { for (const a of apps) await a.close(); });

  const opts = (credDir: string): BaoOptions => ({ addr: 'https://openbao:8200', ca: null, roleId: '', secretId: '', mount: 'transit', key: 'werkbank-tresor',
    credDir, subnet: '172.31.250.0/28', roleIdFile: join(credDir, 'gibt-es-nicht'), secretIdFile: join(credDir, 'gibt-es-nicht') });

  it('richtet ein, gibt die Teile genau einmal zurück, schaltet ohne Neustart auf OpenBao um', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bao-cred-'));
    const bao = new FreshBao(opts(dir));
    const crypto = createVaultCrypto(null, local, bao);
    const old = await crypto.seal('alt-1', { password: 'lokal' });
    expect(old.keyId.startsWith('bao:')).toBe(false);
    const app = await build(bao);
    expect((await call(app, anna, 'GET', '/api/vault/status')).body).toMatchObject({ backend: 'local', ready: true, setup: 'uninitialized' });
    expect((await call(app, anna, 'GET', '/api/vault/openbao')).body).toMatchObject({ available: true, initialized: false, credentials: false, allowed: true });
    expect((await call(app, anna, 'POST', '/api/vault/openbao/init', { shares: 5, threshold: 6 })).body.error).toBe('bao_init_format');
    const r = await call(app, anna, 'POST', '/api/vault/openbao/init', { shares: 5, threshold: 3 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ shares: 5, threshold: 3, credentialsSaved: true });
    expect(r.body.error).toBeUndefined();
    expect(r.body.keys).toEqual(bao.keys);
    expect(bao.rootRevoked).toBe(true);
    expect(bao.sealed).toBe(false);
    expect(bao.transitKeys.has('werkbank-tresor')).toBe(true);
    expect(bao.roles['werkbank']!['token_policies']).toEqual(['werkbank-tresor', 'werkbank-seal']);
    expect(bao.roles['werkbank']!['secret_id_bound_cidrs']).toEqual(['172.31.250.0/28']);
    expect(Object.keys(bao.policies).sort()).toEqual(['werkbank-backup', 'werkbank-seal', 'werkbank-tresor']);
    // Zugangsdaten im Volume, nur für das Dienstkonto
    expect(readFileSync(join(dir, 'role_id'), 'utf8').trim()).toBe('rid-werkbank');
    expect(statSync(join(dir, 'secret_id')).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(dir, 'backup_approle'), 'utf8').split('\n')[0]).toBe('rid-werkbank-backup');
    // sofort OpenBao, alte Einträge weiter lesbar
    expect((await call(app, anna, 'GET', '/api/vault/status')).body).toMatchObject({ backend: 'openbao', ready: true });
    const fresh = await crypto.seal('neu-1', { password: 'bao' });
    expect(fresh.keyId).toBe('bao:werkbank-tresor');
    expect(await crypto.unseal('alt-1', old)).toEqual({ password: 'lokal' });
    expect(await crypto.unseal('neu-1', fresh)).toEqual({ password: 'bao' });
    // nichts Geheimes im Protokoll / in der Glocke
    const all = JSON.stringify(audits) + JSON.stringify(notices);
    for (const k of bao.keys) expect(all).not.toContain(k);
    expect(all).not.toContain(bao.root);
    expect(audits.map((a) => a[3])).toContain('vault.openbao.init');
    // zweites Mal geht nicht
    expect((await call(app, anna, 'POST', '/api/vault/openbao/init', {})).body.error).toBe('bao_initialized');
  });

  it('nur Admins, nur mit 2FA-Pflicht', async () => {
    const bao = new FreshBao(opts(mkdtempSync(join(tmpdir(), 'bao-cred-'))));
    const app = await build(bao);
    expect((await call(app, ['00000000-0000-4000-8000-00000000000d', 'uwe', 'werkbank-uhd'], 'POST', '/api/vault/openbao/init', {})).status).toBe(403);
    const noMfa = await build(bao, false);
    expect((await call(noMfa, anna, 'POST', '/api/vault/openbao/init', {})).body.error).toBe('seal_needs_mfa');
    expect(bao.initialized).toBe(false);
  });
});
