/**
 * Private SSH-Schlüssel verlassen die Werkbank nach dem Speichern nie wieder:
 * Anzeigen liefert nur öffentlichen Schlüssel und Fingerabdruck. Vergleich mit ssh2 (Fixture).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import { sshPublicFromPrivate } from '../src/sshPublic.js';

const KEYS = JSON.parse(readFileSync(new URL('./fixtures/ssh-test-keys.json', import.meta.url), 'utf8')) as Record<string, { priv: string; pub: string }>;
const fp = (pub: string) => `SHA256:${createHash('sha256').update(Buffer.from(pub.split(' ')[1]!, 'base64')).digest('base64').replace(/=+$/, '')}`;

describe('Öffentlicher SSH-Schlüssel aus privatem', () => {
  for (const name of ['ed25519', 'rsa', 'ecdsa', 'enc', 'rsa_pem_pkcs1']) {
    it(name, () => {
      const k = KEYS[name]!;
      const r = sshPublicFromPrivate(k.priv);
      expect(r?.publicKey).toBe(k.pub.split(' ').slice(0, 2).join(' '));
      expect(r?.fingerprint).toBe(fp(k.pub));
    });
  }
  it('PKCS#8 (Ed25519, ECDSA) und verschlüsseltes PEM', () => {
    for (const [t, o] of [['ed25519', {}], ['ec', { namedCurve: 'P-256' }]] as const) {
      const { privateKey } = generateKeyPairSync(t as 'ed25519', o as object);
      expect(sshPublicFromPrivate(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string)?.publicKey).toMatch(/^(ssh-ed25519|ecdsa-sha2-nistp256) AAAA/);
    }
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const enc = privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'pw' }) as string;
    expect(sshPublicFromPrivate(enc, 'falsch')).toBeNull();
    expect(sshPublicFromPrivate(enc, 'pw')?.type).toBe('ssh-rsa');
    expect(sshPublicFromPrivate('kein schlüssel')).toBeNull();
  });
});

describe('Vault: privater SSH-Schlüssel nicht abrufbar', () => {
  const ORIGIN = 'https://werkbank.example.local';
  let key: KeyLike;
  let jwks: ReturnType<typeof createLocalJWKSet>;
  const items = new Map<string, Record<string, unknown>>();
  const audits: unknown[][] = [];
  const pool = { query: async (sql: string, p: unknown[] = []) => {
    if (sql.includes('INSERT INTO audit_log')) { audits.push(p); return { rows: [], rowCount: 1 }; }
    if (sql.includes('FROM vault_unlocks')) return { rows: [{ expires_at: new Date(Date.now() + 60_000) }], rowCount: 1 };
    if (sql.includes('INSERT INTO vault_items')) {
      items.set(String(p[0]), { name: p[2], kind: p[1], enc_key_id: p[15], enc_iv: p[16], enc_tag: p[17], enc_data: p[18] });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM vault_items WHERE id')) { const r = items.get(String(p[0])); return { rows: r ? [r] : [], rowCount: r ? 1 : 0 }; }
    if (sql.includes('FROM sites s JOIN site_admins')) return { rows: [{ id: 'site-1', name: 'Hauptstandort', active: true }], rowCount: 1 };
    if (sql.startsWith('SELECT 1 FROM vault_items v')) return { rows: [], rowCount: items.has(String(p[0])) ? 1 : 0 };
    return { rows: [], rowCount: 0 };
  } } as unknown as pg.Pool;
  let app: FastifyInstance;
  const call = async (method: 'POST', url: string, payload?: unknown) => {
    const token = await new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: 'anna', realm_access: { roles: ['werkbank-admin'] }, amr: ['otp'], sid: 's1' })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer('https://kc/realms/itportal').setAudience('werkbank-api').setSubject('00000000-0000-4000-8000-00000000000a')
      .setIssuedAt().setExpirationTime('5m').sign(key);
    const r = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${token}`, origin: ORIGIN } });
    return { status: r.statusCode, body: JSON.parse(r.body), raw: r.body };
  };
  beforeAll(async () => {
    const kp = await generateKeyPair('RS256'); key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    jwks = createLocalJWKSet({ keys: [jwk] });
    app = await buildApp({ pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000,
      vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${randomBytes(32).toString('base64')}\n`), null),
      auth: { issuer: 'https://kc/realms/itportal', audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks, requiredRole: 'werkbank-admin', requireMfa: true } });
  });
  afterAll(async () => { await app.close(); });

  it('speichert, zeigt aber nur den öffentlichen Teil', async () => {
    const k = KEYS['enc']!;
    const c = await call('POST', '/api/vault', { kind: 'ssh', name: 'deploy', secret: { privateKey: k.priv, password: 'geheim' } });
    expect(c.status).toBe(201);
    expect(c.body.fingerprint).toBe(fp(k.pub));
    const r = await call('POST', `/api/vault/${c.body.id}/reveal`);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.secret).sort()).toEqual(['fingerprint', 'publicKey']);
    expect(r.raw).not.toContain('PRIVATE KEY');
    expect(r.raw).not.toContain('geheim');
  });

  it('weist unlesbare SSH-Schlüssel ab', async () => {
    expect((await call('POST', '/api/vault', { kind: 'ssh', name: 'x', secret: { privateKey: 'quatsch' } })).body.error).toBe('ssh_key_invalid');
    expect((await call('POST', '/api/vault', { kind: 'ssh', name: 'x', secret: {} })).body.error).toBe('ssh_key_missing');
  });
});
