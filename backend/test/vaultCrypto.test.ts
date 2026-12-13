import { describe, expect, it } from 'vitest';
import { BaoClient, createVaultCrypto, type BaoOptions } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import { randomBytes } from 'node:crypto';

const opts: BaoOptions = { addr: 'https://openbao:8200', ca: null, roleId: 'r', secretId: 's', mount: 'transit', key: 'werkbank-tresor' };

/** Nachgebautes OpenBao: Transit „verschlüsselt“ reversibel und prüft den Kontext. */
class FakeBao extends BaoClient {
  sealed = false;
  logins = 0;
  calls: string[] = [];
  revokeOnce = false;
  constructor() { super(opts); }
  override async request<T>(method: string, path: string, body?: unknown, token?: string | null): Promise<{ status: number; data: T }> {
    this.calls.push(`${method} ${path}`);
    const b = (body ?? {}) as Record<string, string>;
    if (path.startsWith('sys/health')) return { status: 200, data: { initialized: true, sealed: this.sealed } as T };
    if (this.sealed) return { status: 503, data: {} as T };
    if (path === 'auth/approle/login') {
      this.logins++;
      return { status: 200, data: { auth: { client_token: `t${this.logins}`, lease_duration: 3600 } } as T };
    }
    if (this.revokeOnce) { this.revokeOnce = false; return { status: 403, data: {} as T }; }
    if (!token) return { status: 403, data: {} as T };
    if (path === 'transit/encrypt/werkbank-tresor') {
      return { status: 200, data: { data: { ciphertext: `vault:v1:${b['context']}:${b['plaintext']}` } } as T };
    }
    if (path === 'transit/decrypt/werkbank-tresor') {
      const [, , ctx, pt] = b['ciphertext']!.split(':');
      if (ctx !== b['context']) return { status: 400, data: { errors: ['cipher: message authentication failed'] } as T };
      return { status: 200, data: { data: { plaintext: pt } } as T };
    }
    return { status: 404, data: {} as T };
  }
}

const localKeys = () => parseVaultKeys(`k1:${randomBytes(32).toString('base64')}\n`);

describe('Tresor über OpenBao', () => {
  it('verschlüsselt neue Einträge über Transit und entschlüsselt sie wieder', async () => {
    const bao = new FakeBao();
    const c = createVaultCrypto(opts, null, bao);
    const s = await c.seal('id-1', { password: 'geheim' });
    expect(s.keyId).toBe('bao:werkbank-tresor');
    expect(s.data.toString()).not.toContain('geheim');
    expect(await c.unseal('id-1', s)).toEqual({ password: 'geheim' });
    expect(bao.logins).toBe(1); // Token wird wiederverwendet
  });

  it('bindet den Schlüssel an die Eintrags-ID (Kontext)', async () => {
    const c = createVaultCrypto(opts, null, new FakeBao());
    const s = await c.seal('id-1', { password: 'x' });
    await expect(c.unseal('id-2', s)).rejects.toMatchObject({ statusCode: 502 });
  });

  it('meldet sich nach widerrufenem Token neu an', async () => {
    const bao = new FakeBao();
    const c = createVaultCrypto(opts, null, bao);
    await c.seal('a', { text: '1' });
    bao.revokeOnce = true;
    await c.seal('b', { text: '2' });
    expect(bao.logins).toBe(2);
  });

  it('sperrt bei versiegeltem OpenBao und meldet den Status', async () => {
    const bao = new FakeBao();
    const c = createVaultCrypto(opts, localKeys(), bao);
    bao.sealed = true;
    await expect(c.seal('a', { text: '1' })).rejects.toMatchObject({ statusCode: 503, code: 'vault_sealed' });
    expect(await c.status()).toMatchObject({ backend: 'openbao', ready: false, sealed: true });
  });

  it('liest alte lokal verschlüsselte Einträge weiter, neue gehen an OpenBao', async () => {
    const keys = localKeys();
    const old = await createVaultCrypto(null, keys).seal('id-1', { password: 'alt' });
    expect(old.keyId).toBe('k1');
    const c = createVaultCrypto(opts, keys, new FakeBao());
    expect(await c.unseal('id-1', old)).toEqual({ password: 'alt' });
    expect((await c.seal('id-2', { password: 'neu' })).keyId).toBe('bao:werkbank-tresor');
  });

  it('ohne Schlüssel und ohne OpenBao ist der Tresor aus', async () => {
    const c = createVaultCrypto(null, null);
    expect((await c.status()).backend).toBe('none');
    await expect(c.seal('a', {})).rejects.toMatchObject({ statusCode: 503 });
  });
});
