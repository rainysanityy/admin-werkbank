import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';
import { installTlsFilesRaw, removeTlsFiles } from './routes/tls.js';
import type { VaultCrypto } from './vaultCrypto.js';

/**
 * Bastion-Cluster: das hochgeladene TLS-Zertifikat (Volume „tls“) verschlüsselt in der Datenbank spiegeln.
 *
 * Es läuft immer nur ein Backend (auf dem Knoten mit der Leader-Datenbank). Regeln:
 *  - Beim Start gilt die Datenbank: weicht das Volume ab (Knoten war Kopie, Zertifikat wurde inzwischen getauscht),
 *    wird es aus der Datenbank geschrieben. Ohne Zeile in der Datenbank wird der Stand des Volumes übernommen.
 *  - Danach: ändert sich das Volume (Upload, Ausrollen, Entfernen, Zurückrollen), wird die Datenbank nachgezogen.
 * Der private Schlüssel liegt nur verschlüsselt in der Datenbank (Tresor-Verschlüsselung; ohne entsperrten Tresor
 * wird nichts gespiegelt und es später erneut versucht).
 */
const AAD_ID = 'ha-tls-spiegel';
type Local = { fp: string | null; key?: string; crt?: string; meta?: string };

async function readLocal(dir: string): Promise<Local> {
  try {
    const [key, crt, meta] = await Promise.all(['tls.key', 'tls.crt', 'meta.json'].map((f) => readFile(join(dir, f), 'utf8')));
    const fp = (JSON.parse(meta!) as { fingerprint256?: string }).fingerprint256;
    return fp ? { fp, key: key!, crt: crt!, meta: meta! } : { fp: null };
  } catch { return { fp: null }; }
}

export interface TlsMirrorLog { info(o: object, m: string): void; warn(o: object, m: string): void }

export class TlsMirror {
  private synced: string | null | undefined = undefined; // zuletzt abgeglichener Fingerabdruck (undefined = noch nie)
  private running = false;

  constructor(private readonly o: { pool: pg.Pool; dir: string; vault: VaultCrypto; log: TlsMirrorLog }) {}

  /** Ein Abgleich; Fehler werden protokolliert, nicht geworfen. Ergebnis für Tests. */
  async sync(): Promise<'none' | 'to-db' | 'to-volume' | 'skipped'> {
    if (this.running) return 'skipped';
    this.running = true;
    try {
      const local = await readLocal(this.o.dir);
      const { rows } = await this.o.pool.query<{ fingerprint: string | null; enc_key_id: string | null; enc_iv: Buffer | null; enc_tag: Buffer | null; enc_data: Buffer | null }>(
        'SELECT fingerprint, enc_key_id, enc_iv, enc_tag, enc_data FROM ha_tls_mirror WHERE id');
      const db = rows[0];
      const first = this.synced === undefined;
      if (first && db && db.fingerprint !== local.fp) return await this.toVolume(db);
      if (!db || (!first && local.fp !== this.synced)) {
        if (db && db.fingerprint === local.fp) { this.synced = local.fp; return 'none'; }
        return await this.toDb(local);
      }
      if (db.fingerprint !== this.synced && db.fingerprint !== local.fp) return await this.toVolume(db);
      this.synced = local.fp;
      return 'none';
    } catch (err) {
      this.o.log.warn({ err }, 'tls mirror failed');
      return 'skipped';
    } finally { this.running = false; }
  }

  private async toDb(local: Local): Promise<'to-db'> {
    if (local.fp) {
      const s = await this.o.vault.seal(AAD_ID, { key: local.key!, crt: local.crt!, meta: local.meta! });
      await this.o.pool.query(
        `INSERT INTO ha_tls_mirror (id, fingerprint, enc_key_id, enc_iv, enc_tag, enc_data, updated_at, updated_by)
         VALUES (TRUE, $1, $2, $3, $4, $5, now(), 'werkbank') ON CONFLICT (id) DO UPDATE SET fingerprint = EXCLUDED.fingerprint,
         enc_key_id = EXCLUDED.enc_key_id, enc_iv = EXCLUDED.enc_iv, enc_tag = EXCLUDED.enc_tag, enc_data = EXCLUDED.enc_data, updated_at = now()`,
        [local.fp, s.keyId, s.iv, s.tag, s.data]);
    } else {
      await this.o.pool.query(
        `INSERT INTO ha_tls_mirror (id, fingerprint, updated_at) VALUES (TRUE, NULL, now())
         ON CONFLICT (id) DO UPDATE SET fingerprint = NULL, enc_key_id = NULL, enc_iv = NULL, enc_tag = NULL, enc_data = NULL, updated_at = now()`);
    }
    this.synced = local.fp;
    this.o.log.info({ fingerprint: local.fp }, 'tls mirror: database updated');
    return 'to-db';
  }

  private async toVolume(db: { fingerprint: string | null; enc_key_id: string | null; enc_iv: Buffer | null; enc_tag: Buffer | null; enc_data: Buffer | null }): Promise<'to-volume'> {
    if (db.fingerprint && db.enc_key_id && db.enc_iv && db.enc_tag && db.enc_data) {
      const v = await this.o.vault.unseal(AAD_ID, { keyId: db.enc_key_id, iv: db.enc_iv, tag: db.enc_tag, data: db.enc_data });
      if (!v.key || !v.crt || !v.meta) throw new Error('tls mirror: incomplete record');
      await installTlsFilesRaw(this.o.dir, { key: v.key, crt: v.crt, meta: v.meta });
    } else {
      await removeTlsFiles(this.o.dir);
    }
    this.synced = db.fingerprint;
    this.o.log.info({ fingerprint: db.fingerprint }, 'tls mirror: volume updated from database');
    return 'to-volume';
  }
}
