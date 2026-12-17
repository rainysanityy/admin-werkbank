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
import { hotp, base32Decode, newTotpSecret } from '../src/totp.js';

const ORIGIN = 'https://werkbank.example.local';
const opts: BaoOptions = { addr: 'https://openbao:8200', ca: null, roleId: 'r', secretId: 's', mount: 'transit', key: 'werkbank-tresor' };
const SHARES = Array.from({ length: 5 }, () => randomBytes(33).toString('base64'));

class FakeBao extends BaoClient {
  sealed = true; given: string[] = []; nonce = '';
  /** hat die AppRole die Policy werkbank-seal? */
  sealRight = true; sealCalls = 0;
  /** generate-root: Stand und Ergebnis */
  gen: { nonce: string; otp: string; given: string[] } | null = null;
  rootToken = 's.ROOTTOKEN1234567890abcdefgh'; rootRevoked = false; rolePolicies = ['werkbank-tresor']; policies: Record<string, string> = {};
  constructor() { super(opts); }
  private st() { return { initialized: true, sealed: this.sealed, t: 3, n: 5, progress: this.given.length, nonce: this.nonce }; }
  override async request<T>(method: string, path: string, body?: unknown, token?: string | null): Promise<{ status: number; data: T }> {
    const genSt = () => ({ started: !!this.gen, nonce: this.gen?.nonce ?? '', progress: this.gen?.given.length ?? 0, required: 3, complete: false, otp_length: this.rootToken.length });
    if (path === 'sys/generate-root/attempt') {
      if (method === 'DELETE') { this.gen = null; return { status: 204, data: {} as T }; }
      if (method === 'PUT') {
        const otp = randomBytes(this.rootToken.length).toString('base64').replace(/[^A-Za-z0-9]/g, 'x').slice(0, this.rootToken.length);
        this.gen = { nonce: randomUUID(), otp, given: [] };
        return { status: 200, data: { ...genSt(), otp } as T };
      }
      return { status: 200, data: genSt() as T };
    }
    if (path === 'sys/generate-root/update') {
      const b = body as { key: string; nonce: string };
      if (!this.gen || b.nonce !== this.gen.nonce) return { status: 400, data: { errors: ['no root generation in progress / nonce mismatch'] } as T };
      if (!this.gen.given.includes(b.key)) this.gen.given.push(b.key);
      if (this.gen.given.length < 3) return { status: 200, data: genSt() as T };
      const ok = this.gen.given.every((k) => SHARES.includes(k));
      const otp = this.gen.otp; this.gen = null;
      if (!ok) return { status: 400, data: { errors: ['root generation aborted: failed to decrypt'] } as T };
      const enc = Buffer.from([...Buffer.from(this.rootToken)].map((c, i) => c ^ otp.charCodeAt(i))).toString('base64').replace(/=+$/, '');
      return { status: 200, data: { started: false, nonce: b.nonce, progress: 3, required: 3, complete: true, encoded_token: enc } as T };
    }
    if (path.startsWith('sys/policies/acl/')) { if (token !== this.rootToken) return { status: 403, data: {} as T }; this.policies[path.slice(17)] = (body as { policy: string }).policy; return { status: 204, data: {} as T }; }
    if (path === 'auth/approle/role/werkbank') {
      if (token !== this.rootToken || this.rootRevoked) return { status: 403, data: {} as T };
      if (method === 'GET') return { status: 200, data: { data: { token_policies: this.rolePolicies } } as T };
      this.rolePolicies = (body as { token_policies: string[] }).token_policies; this.sealRight = this.rolePolicies.includes('werkbank-seal');
      return { status: 204, data: {} as T };
    }
    if (path === 'auth/token/revoke-self') { if (token === this.rootToken) this.rootRevoked = true; return { status: 204, data: {} as T }; }
    if (path === 'sys/seal-status') return { status: 200, data: this.st() as T };
    if (path === 'auth/approle/login') return this.sealed ? { status: 503, data: {} as T } : { status: 200, data: { auth: { client_token: 't', lease_duration: 3600 } } as T };
    if (path === 'sys/capabilities-self') return this.sealRight ? { status: 200, data: { 'sys/seal': ['sudo', 'update'], capabilities: ['sudo', 'update'] } as T } : { status: 403, data: {} as T };
    if (path === 'sys/seal' && method === 'PUT') {
      this.sealCalls++;
      if (this.sealed) return { status: 503, data: {} as T };
      if (!this.sealRight) return { status: 403, data: { errors: ['permission denied'] } as T };
      this.sealed = true; return { status: 204, data: {} as T };
    }
    // Transit als einfache Attrappe (nur für den Vault-Code der Bestätigung)
    if (path === 'transit/encrypt/werkbank-tresor') return { status: 200, data: { data: { ciphertext: `vault:v1:${(body as { plaintext: string }).plaintext}` } } as T };
    if (path === 'transit/decrypt/werkbank-tresor') return { status: 200, data: { data: { plaintext: (body as { ciphertext: string }).ciphertext.slice(9) } } as T };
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
  const notices: unknown[][] = [];
  const totpRows = new Map<string, Record<string, unknown>>();
  let unlocksDeleted = 0;
  const pool = { query: async (sql: string, params?: unknown[]) => {
    if (sql.includes('INSERT INTO audit_log')) { audits.push(params ?? []); return { rows: [], rowCount: 1 }; }
    if (sql.includes('INSERT INTO notifications')) { notices.push(params ?? []); return { rows: [], rowCount: 1 }; }
    if (sql.startsWith('SELECT * FROM vault_totp')) { const r = totpRows.get(String(params![0])); return { rows: r ? [r] : [], rowCount: r ? 1 : 0 }; }
    if (sql.startsWith('UPDATE vault_totp')) {
      const r = totpRows.get(String(params![0]));
      if (r && sql.includes('last_step = $2')) { r['last_step'] = String(params![1]); r['failed_count'] = 0; }
      else if (r) r['failed_count'] = params![1];
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO vault_unlocks')) return { rows: [{ expires_at: new Date(Date.now() + 600_000) }], rowCount: 1 };
    if (sql === 'DELETE FROM vault_unlocks') { unlocksDeleted++; return { rows: [], rowCount: 2 }; }
    if (sql.includes('FROM ssh_sessions WHERE status')) return { rows: [{ ssh: 2, rdp: 1 }], rowCount: 1 };
    if (sql.includes("action = 'vault.unseal.share'") || sql.includes("action = 'vault.sealright.share'")) {
      const act = sql.includes('vault.sealright.share') ? 'vault.sealright.share' : 'vault.unseal.share';
      const seen = new Map<string, string>();
      for (const a of audits) {
        const d = JSON.parse(String(a[8])) as { nonce?: string };
        if (a[3] === act && a[6] === 'success' && d.nonce === params![0] && !seen.has(String(a[1]))) seen.set(String(a[1]), String(a[2]));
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

  /** Vault-Code (TOTP) für ein Konto hinterlegen, verschlüsselt über die Transit-Attrappe */
  const enrollTotp = async (bao: FakeBao, sub: string) => {
    const secret = newTotpSecret();
    const sealed = await createVaultCrypto(opts, null, bao).seal(`totp:${sub}`, { secret });
    totpRows.set(sub, { sub, username: 'x', enc_key_id: sealed.keyId, enc_iv: sealed.iv, enc_tag: sealed.tag, enc_data: sealed.data,
      confirmed_at: new Date(), last_step: null, failed_count: 0, locked_until: null });
    return () => hotp(base32Decode(secret), Math.floor(Date.now() / 30000));
  };

  it('Versiegeln: nur mit frischem Vault-Code, Protokoll, Glocke und beendete Entsperrungen', async () => {
    const bao = new FakeBao(); bao.sealed = false;
    const app = await build(bao);
    const code = await enrollTotp(bao, ANNA);
    const st = await call(app, anna, 'GET', '/api/vault/seal');
    expect(st.body).toMatchObject({ sealed: false, webSeal: true, canSeal: true, active: { ssh: 2, rdp: 1 } });
    // falscher Code: nichts passiert, Fehlversuch gezählt
    const wrong = await call(app, anna, 'POST', '/api/vault/seal/now', { code: '000000' === code() ? '111111' : '000000' });
    expect(wrong.body.error).toBe('totp_invalid');
    expect(bao.sealed).toBe(false);
    expect(audits.at(-1)![3]).toBe('vault.totp.confirm');
    // ohne Vault-Code eingerichtet
    expect((await call(app, bob, 'POST', '/api/vault/seal/now', { code: '123456' })).body.error).toBe('totp_missing');
    // UHD darf nicht
    expect((await call(app, ['00000000-0000-4000-8000-00000000000d', 'uwe', 'werkbank-uhd'], 'POST', '/api/vault/seal/now', { code: code() })).status).toBe(403);
    // derselbe Prüfweg entsperrt weiterhin den Vault (TOTP), Code danach verbraucht
    const c1 = code();
    expect((await call(app, anna, 'POST', '/api/vault/unlock', { code: c1 })).status).toBe(200);
    expect((await call(app, anna, 'POST', '/api/vault/seal/now', { code: c1 })).body.error).toBe('totp_invalid');
    totpRows.get(ANNA)!['last_step'] = null; totpRows.get(ANNA)!['failed_count'] = 0;
    const before = unlocksDeleted;
    const ok = await call(app, anna, 'POST', '/api/vault/seal/now', { code: code(), reason: 'Wartung Host' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ sealed: true });
    expect(bao.sealed).toBe(true);
    expect(unlocksDeleted).toBe(before + 1);
    const a = audits.at(-1)!;
    expect(a[3]).toBe('vault.seal');
    expect(JSON.parse(String(a[8]))).toMatchObject({ reason: 'Wartung Host', ssh_active: 2, rdp_active: 1 });
    expect(notices.at(-1)!.slice(0, 3)).toEqual(['admin', 'vault.sealed', 'error']);
    // derselbe Code ein zweites Mal wird nicht angenommen (bereits versiegelt → nur Status)
    expect((await call(app, anna, 'POST', '/api/vault/seal/now', { code: code() })).body.sealed).toBe(true);
    expect(bao.sealCalls).toBe(1);
  });

  it('Versiegeln ohne OpenBao-Recht: klare Meldung mit Skript, Fehlschlag im Protokoll', async () => {
    const bao = new FakeBao(); bao.sealed = false; bao.sealRight = false;
    const app = await build(bao);
    const code = await enrollTotp(bao, CARL);
    expect((await call(app, carl, 'GET', '/api/vault/seal')).body.canSeal).toBe(false);
    const r = await call(app, carl, 'POST', '/api/vault/seal/now', { code: code() });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('seal_no_permission');
    expect(r.body.message).toContain('openbao-seal-recht.sh');
    expect(audits.at(-1)![3]).toBe('vault.seal');
    expect(audits.at(-1)![6]).toBe('failure');
    expect(bao.sealed).toBe(false);
  });

  it('Versiegeln ohne 2FA-Pflicht abgeschaltet; Entsperren meldet sich in der Glocke', async () => {
    const noMfa = await build(Object.assign(new FakeBao(), { sealed: false }), { requireMfa: false });
    expect((await call(noMfa, anna, 'POST', '/api/vault/seal/now', { code: '123456' })).body.error).toBe('seal_needs_mfa');
    expect((await call(noMfa, anna, 'GET', '/api/vault/seal')).body.webSeal).toBe(false);
    const bao = new FakeBao();
    const app = await build(bao);
    for (const [who, s] of [[anna, SHARES[0]], [bob, SHARES[1]], [carl, SHARES[2]]] as const) await call(app, who, 'POST', '/api/vault/seal/share', { key: s });
    expect(bao.sealed).toBe(false);
    expect(notices.at(-1)!.slice(0, 3)).toEqual(['admin', 'vault.unsealed', 'success']);
  });

  it('Recht zum Versiegeln in der Oberfläche einrichten: drei Admins, Root-Token widerrufen, danach versiegeln möglich', async () => {
    const bao = new FakeBao(); bao.sealed = false; bao.sealRight = false;
    const app = await build(bao);
    expect((await call(app, anna, 'GET', '/api/vault/seal/right')).body).toMatchObject({ started: false, canSeal: false });
    expect((await call(app, anna, 'POST', '/api/vault/seal/right/share', { key: SHARES[0] })).body.error).toBe('sealright_none');
    const st = await call(app, anna, 'POST', '/api/vault/seal/right/start');
    expect(st.body).toMatchObject({ started: true, ours: true, progress: 0, required: 3 });
    expect(JSON.stringify(st.body)).not.toContain(bao.gen!.otp);
    expect((await call(app, anna, 'POST', '/api/vault/seal/right/share', { key: SHARES[0], nonce: st.body.nonce })).body).toMatchObject({ progress: 1, contributors: ['anna'] });
    expect((await call(app, anna, 'POST', '/api/vault/seal/right/share', { key: SHARES[1] })).body.error).toBe('unseal_already');
    expect((await call(app, bob, 'POST', '/api/vault/seal/right/share', { key: SHARES[0] })).body.error).toBe('unseal_duplicate');
    expect((await call(app, bob, 'POST', '/api/vault/seal/right/share', { key: SHARES[1] })).body.progress).toBe(2);
    const done = await call(app, carl, 'POST', '/api/vault/seal/right/share', { key: SHARES[3] });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ granted: true, canSeal: true, started: false });
    expect(bao.rolePolicies).toEqual(['werkbank-tresor', 'werkbank-seal']);
    expect(bao.policies['werkbank-seal']).toContain('path "sys/seal"');
    expect(bao.rootRevoked).toBe(true);
    const all = JSON.stringify(audits) + JSON.stringify(notices);
    expect(all).not.toContain(bao.rootToken);
    for (const sh of SHARES) expect(all).not.toContain(sh);
    expect(audits.map((a) => a[3])).toContain('vault.sealright.granted');
    expect(notices.at(-1)![1]).toBe('vault.sealright');
    // jetzt geht Versiegeln
    const code = await enrollTotp(bao, BOB);
    expect((await call(app, bob, 'POST', '/api/vault/seal/now', { code: code() })).body.sealed).toBe(true);
  });

  it('Recht einrichten: falscher Teil verwirft, fremder Vorgang (Skript) und Abbrechen', async () => {
    const bao = new FakeBao(); bao.sealed = false; bao.sealRight = false;
    const app = await build(bao);
    await call(app, anna, 'POST', '/api/vault/seal/right/start');
    await call(app, anna, 'POST', '/api/vault/seal/right/share', { key: SHARES[0] });
    await call(app, bob, 'POST', '/api/vault/seal/right/share', { key: SHARES[1] });
    const bad = await call(app, carl, 'POST', '/api/vault/seal/right/share', { key: randomBytes(33).toString('base64') });
    expect(bad.body.error).toBe('unseal_failed');
    expect(bao.rolePolicies).toEqual(['werkbank-tresor']);
    // Vorgang, den das Skript begonnen hat: Backend kennt den Einmalschlüssel nicht
    bao.gen = { nonce: 'fremd', otp: 'x'.repeat(bao.rootToken.length), given: [] };
    expect((await call(app, anna, 'GET', '/api/vault/seal/right')).body).toMatchObject({ started: true, ours: false });
    expect((await call(app, anna, 'POST', '/api/vault/seal/right/share', { key: SHARES[0] })).body.error).toBe('sealright_foreign');
    expect((await call(app, anna, 'POST', '/api/vault/seal/right/cancel')).body.started).toBe(false);
    expect(audits.at(-1)![3]).toBe('vault.sealright.cancel');
    expect((await call(app, ['00000000-0000-4000-8000-00000000000d', 'uwe', 'werkbank-uhd'], 'POST', '/api/vault/seal/right/start')).status).toBe(403);
  });
});
