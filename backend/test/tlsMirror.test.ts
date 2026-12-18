import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TlsMirror } from '../src/tlsMirror.js';
import type { VaultCrypto } from '../src/vaultCrypto.js';

// Datenbank-Attrappe: eine Zeile ha_tls_mirror
function fakePool() {
  const st: { row: Record<string, unknown> | null } = { row: null };
  const pool = {
    st,
    async query(sql: string, p: unknown[] = []) {
      if (sql.startsWith('SELECT')) return { rows: st.row ? [st.row] : [] };
      if (sql.includes('fingerprint = NULL')) { st.row = { fingerprint: null, enc_key_id: null, enc_iv: null, enc_tag: null, enc_data: null }; return { rows: [] }; }
      st.row = { fingerprint: p[0], enc_key_id: p[1], enc_iv: p[2], enc_tag: p[3], enc_data: p[4] };
      return { rows: [] };
    },
  };
  return pool;
}
// Tresor-Attrappe: „verschlüsselt“ als JSON
const vault = {
  async seal(id: string, s: Record<string, string>) { return { keyId: id, iv: Buffer.alloc(12), tag: Buffer.alloc(16), data: Buffer.from(JSON.stringify(s)) }; },
  async unseal(id: string, s: { keyId: string; data: Buffer }) { expect(s.keyId).toBe(id); return JSON.parse(s.data.toString()) as Record<string, string>; },
} as unknown as VaultCrypto;
const log = { info() {}, warn() {} };
const put = (dir: string, fp: string) => {
  writeFileSync(join(dir, 'tls.key'), `KEY-${fp}`); writeFileSync(join(dir, 'tls.crt'), `CRT-${fp}`);
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ fingerprint256: fp }));
};

describe('TlsMirror (Bastion-Cluster)', () => {
  it('übernimmt beim ersten Start das Volume, wenn die Datenbank leer ist, danach jede Änderung', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tls-')); const pool = fakePool();
    put(dir, 'AA');
    const m = new TlsMirror({ pool: pool as never, dir, vault, log });
    expect(await m.sync()).toBe('to-db');
    expect(pool.st.row?.fingerprint).toBe('AA');
    expect(await m.sync()).toBe('none');
    put(dir, 'BB');
    expect(await m.sync()).toBe('to-db');
    expect(pool.st.row?.fingerprint).toBe('BB');
  });

  it('schreibt nach einer Umschaltung das Zertifikat aus der Datenbank ins veraltete Volume', async () => {
    const a = mkdtempSync(join(tmpdir(), 'tls-a-')); const b = mkdtempSync(join(tmpdir(), 'tls-b-')); const pool = fakePool();
    put(a, 'NEU'); put(b, 'ALT');
    await new TlsMirror({ pool: pool as never, dir: a, vault, log }).sync();
    const m2 = new TlsMirror({ pool: pool as never, dir: b, vault, log });
    expect(await m2.sync()).toBe('to-volume');
    expect(readFileSync(join(b, 'tls.key'), 'utf8')).toBe('KEY-NEU');
    expect(JSON.parse(readFileSync(join(b, 'meta.json'), 'utf8')).fingerprint256).toBe('NEU');
    expect(await m2.sync()).toBe('none');
  });

  it('gibt ein entferntes Zertifikat weiter (Server-Zertifikat)', async () => {
    const a = mkdtempSync(join(tmpdir(), 'tls-a-')); const b = mkdtempSync(join(tmpdir(), 'tls-b-')); const pool = fakePool();
    put(b, 'ALT');
    await new TlsMirror({ pool: pool as never, dir: a, vault, log }).sync(); // a ohne Zertifikat → Datenbank: keins
    expect(pool.st.row?.fingerprint).toBeNull();
    expect(await new TlsMirror({ pool: pool as never, dir: b, vault, log }).sync()).toBe('to-volume');
    expect(existsSync(join(b, 'meta.json'))).toBe(false);
  });

  it('versucht es später erneut, wenn der Tresor nicht bereit ist', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tls-')); const pool = fakePool(); put(dir, 'AA');
    const sealed = { async seal() { throw new Error('sealed'); } } as unknown as VaultCrypto;
    const m = new TlsMirror({ pool: pool as never, dir, vault: sealed, log });
    expect(await m.sync()).toBe('skipped');
    expect(pool.st.row).toBeNull();
  });
});
