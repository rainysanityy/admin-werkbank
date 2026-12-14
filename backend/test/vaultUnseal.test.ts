/**
 * OpenBao über die Oberfläche entsperren: nachgebautes OpenBao (Shamir 3/5) und Datenbank als Attrappe.
 * Prüft Rollen, Vier-Augen-Regel (ein Teil je Konto und Vorgang), Protokoll ohne Schlüsselteil und Fehlerfälle.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { BaoClient, createVaultCrypto, type BaoOptions } from '../src/vaultCrypto.js';

const ORIGIN = 'https://werkbank.example.local';
const opts: BaoOptions = { addr: 'https://openbao:8200', ca: null, roleId: 'r', secretId: 's', mount: 'transit', key: 'werkbank-tresor' };
const SHARES = Array.from({ length: 5 }, () => randomBytes(33).toString('base64'));

class FakeBao extends BaoClient {
  sealed = true; given: string[] = []; nonce = '';
  constructor() { super(opts); }
  private st() { return { initialized: true, sealed: this.sealed, t: 3, n: 5, progress: this.given.length, nonce: this.nonce }; }
  override async request<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    if (path === 'sys/seal-status') return { status: 200, data: this.st() as T };
    if (path === 'sys/unseal' && method === 'PUT') {
      const b = body as { key?: string; reset?: boolean };
      if (b.reset) { this.given = []; this.nonce = ''; return { status: 200, data: this.st() as T }; }
      if (!this.sealed) return { status: 200, data: this.st() as T };
      if (!/^[A-Za-z0-9+/=]+$/.test(b.key ?? '')) return { status: 400, data: { errors: ["'key' must be a valid hex or base64 string"] } as T };
      if (this.given.includes(b.key!)) return { status: 200, data: this.st() as T }; // still ignoriert wie OpenBao
      if (!this.nonce) this.nonce = randomUUID();
      this.given.push(b.key!);
      if (this.given.length === 3) {
        const ok = this.given.every((k) => SHARES.includes(k));
        this.given = []; this.nonce = '';
        if (!ok) return { status: 400, data: { errors: ['failed to unseal: cipher: message authentication failed'] } as T };
        this.sealed = false;
      }
      return { status: 200, data: this.st() as T };
    }
    return { status: 404, data: {} as T };
  }
}

describe('OpenBao über die Oberfläche entsperren', () => {
  let key: KeyLike;
  let jwks: ReturnType<typeof createLocalJWKSet>;
  const audits: unknown[][] = [];
  const pool = { query: async (sql: string, params?: unknown[]) => {
    if (sql.includes('INSERT INTO audit_log')) { audits.push(params ?? []); return { rows: [], rowCount: 1 }; }
    if (sql.includes("action = 'vault.unseal.share'")) {
      const seen = new Map<string, string>();
      for (const a of audits) {
        const d = JSON.parse(String(a[8])) as { nonce?: string };
        if (a[3] === 'vault.unseal.share' && a[6] === 'success' && d.nonce === params![0] && !seen.has(String(a[1]))) seen.set(String(a[1]), String(a[2]));
      }
      return { rows: [...seen].map(([actor_sub, actor_name]) => ({ actor_sub, actor_name })), rowCount: seen.size };
    }
    return { rows: [], rowCount: 0 };
  } } as unknown as pg.Pool;
  const apps: FastifyInstance[] = [];
  const build = async (bao: FakeBao, extra: { requireMfa?: boolean; distinct?: boolean } = {}) => {
    const app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(opts, null, bao),
      vaultUnseal: { enabled: true, distinct: extra.distinct ?? true },
      auth: { issuer: 'https://kc/realms/itportal', audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks, requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: extra.requireMfa ?? true },
    });
    apps.push(app);
    return app;
  };
  const token = (sub: string, name: string, role = 'werkbank-admin') =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: name, name, realm_access: { roles: [role] }, amr: ['pwd', 'otp'], sid: `s-${name}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer('https://kc/realms/itportal').setAudience('werkbank-api').setSubject(sub)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const ANNA = '00000000-0000-4000-8000-00000000000a', BOB = '00000000-0000-4000-8000-00000000000b', CARL = '00000000-0000-4000-8000-00000000000c';
  const call = async (app: FastifyInstance, who: [string, string, string?], method: 'GET' | 'POST', url: string, payload?: unknown) => {
    const r = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(...who)}`, origin: ORIGIN } });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };
  const anna: [string, string] = [ANNA, 'anna'], bob: [string, string] = [BOB, 'bob'], carl: [string, string] = [CARL, 'carl'];

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    jwks = createLocalJWKSet({ keys: [jwk] });
  });
  afterAll(async () => { for (const a of apps) await a.close(); });

  it('drei Admins entsperren nacheinander, das Protokoll enthält keinen Teil', async () => {
    const bao = new FakeBao();
    const app = await build(bao);
    expect((await call(app, anna, 'GET', '/api/vault/seal')).body).toMatchObject({ sealed: true, threshold: 3, progress: 0, webUnseal: true });
    const r1 = await call(app, anna, 'POST', '/api/vault/seal/share', { key: ` ${SHARES[0]!.slice(0, 20)}\n${SHARES[0]!.slice(20)} ` });
    expect(r1.body).toMatchObject({ sealed: true, progress: 1, contributors: ['anna'], youContributed: true });
    // gleiches Konto darf im selben Vorgang keinen zweiten Teil eingeben
    expect((await call(app, anna, 'POST', '/api/vault/seal/share', { key: SHARES[1] })).body.error).toBe('unseal_already');
    expect(bao.given.length).toBe(1);
    // gleicher Teil durch andere Person: erkannt
    expect((await call(app, bob, 'POST', '/api/vault/seal/share', { key: SHARES[0] })).body.error).toBe('unseal_duplicate');
    expect((await call(app, bob, 'POST', '/api/vault/seal/share', { key: SHARES[1] })).body.progress).toBe(2);
    const done = await call(app, carl, 'POST', '/api/vault/seal/share', { key: SHARES[2] });
    expect(done.status).toBe(200);
    expect(done.body.sealed).toBe(false);
    expect(audits.map((a) => a[3])).toContain('vault.unseal');
    const all = JSON.stringify(audits);
    for (const s of SHARES) { expect(all).not.toContain(s); expect(all).not.toContain(s.slice(0, 20)); }
  });

  it('falsche Teile: Vorgang verworfen, Meldung ohne Eingabe', async () => {
    const bao = new FakeBao();
    const app = await build(bao);
    await call(app, anna, 'POST', '/api/vault/seal/share', { key: SHARES[0] });
    await call(app, bob, 'POST', '/api/vault/seal/share', { key: SHARES[1] });
    const bad = randomBytes(33).toString('base64');
    const r = await call(app, carl, 'POST', '/api/vault/seal/share', { key: bad });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('unseal_failed');
    expect(JSON.stringify(r.body)).not.toContain(bad);
    expect(bao.sealed).toBe(true);
    expect((await call(app, anna, 'POST', '/api/vault/seal/share', { key: 'kein teil!' })).body.error).toBe('unseal_format');
  });

  it('Abbrechen setzt den Fortschritt zurück und wird protokolliert', async () => {
    const bao = new FakeBao();
    const app = await build(bao);
    await call(app, anna, 'POST', '/api/vault/seal/share', { key: SHARES[0] });
    const r = await call(app, bob, 'POST', '/api/vault/seal/reset');
    expect(r.body.progress).toBe(0);
    expect(audits.at(-1)![3]).toBe('vault.unseal.reset');
  });

  it('nur Admins, nur mit 2FA-Pflicht; ohne Vier-Augen-Regel darf ein Konto mehrere Teile geben', async () => {
    const bao = new FakeBao();
    const app = await build(bao);
    expect((await call(app, ['00000000-0000-4000-8000-00000000000d', 'uwe', 'werkbank-uhd'], 'POST', '/api/vault/seal/share', { key: SHARES[0] })).status).toBe(403);
    const noMfa = await build(new FakeBao(), { requireMfa: false });
    expect((await call(noMfa, anna, 'POST', '/api/vault/seal/share', { key: SHARES[0] })).body.error).toBe('unseal_needs_mfa');
    expect((await call(noMfa, anna, 'GET', '/api/vault/seal')).body.webUnseal).toBe(false);
    const solo = await build(new FakeBao(), { distinct: false });
    for (const s of SHARES.slice(0, 2)) expect((await call(solo, anna, 'POST', '/api/vault/seal/share', { key: s })).status).toBe(200);
    expect((await call(solo, anna, 'POST', '/api/vault/seal/share', { key: SHARES[2] })).body.sealed).toBe(false);
  });
});
