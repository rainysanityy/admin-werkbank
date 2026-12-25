/**
 * Vault-Hygiene: alte und mehrfach verwendete Kennwörter finden, ohne sie anzuzeigen.
 *
 *  - Für jedes Kennwort speichert die Werkbank einen HMAC-SHA256 (eigener Schlüssel, nur verschlüsselt in der DB
 *    wie jeder Vault-Eintrag). Gleiche HMACs = gleiches Kennwort. Der HMAC verlässt das Backend nie.
 *  - Bestand ohne HMAC wird bei der ersten Prüfung nachberechnet (Vault entsperrt, Vorgang im Protokoll).
 *  - Verglichen wird nur, was die prüfende Person ohnehin sehen darf: RDP-Zugänge anderer Personen bleiben außen vor,
 *    sonst ließe sich über „kommt mehrfach vor“ auf ein fremdes, nicht anzeigbares Kennwort schließen.
 *  - SSH-Schlüssel, Zertifikate und Notizen zählen nicht (keine Kennwörter im Sinne der Regel).
 */
import { createHmac, randomBytes } from 'node:crypto';
import type pg from 'pg';
import type { VaultCrypto } from './vaultCrypto.js';
import { vaultVisible } from './sites.js';
import { siteHidden } from './sitesSwitch.js';

const KEY_ITEM = 'vault-hygiene-key';
let cached: Buffer | null = null;

/** HMAC-Schlüssel laden oder beim ersten Mal anlegen (zufällig, verschlüsselt abgelegt, danach unveränderlich). */
export async function hygieneKey(pool: pg.Pool, crypto: VaultCrypto): Promise<Buffer> {
  if (cached) return cached;
  type Row = { enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer };
  const read = async () => (await pool.query<Row>('SELECT enc_key_id, enc_iv, enc_tag, enc_data FROM vault_hygiene_key WHERE id = 1')).rows[0];
  let row = await read();
  if (!row) {
    const s = await crypto.seal(KEY_ITEM, { k: randomBytes(32).toString('base64') });
    await pool.query('INSERT INTO vault_hygiene_key (id, enc_key_id, enc_iv, enc_tag, enc_data) VALUES (1,$1,$2,$3,$4) ON CONFLICT (id) DO NOTHING',
      [s.keyId, s.iv, s.tag, s.data]);
    row = await read();
  }
  const k = Buffer.from((await crypto.unseal(KEY_ITEM, { keyId: row!.enc_key_id, iv: row!.enc_iv, tag: row!.enc_tag, data: row!.enc_data }))['k'] ?? '', 'base64');
  if (k.length !== 32) throw new Error('vault hygiene key invalid');
  cached = k;
  return k;
}

/** Nur für Tests: Schlüssel-Cache leeren */
export const resetHygieneKeyCache = (): void => { cached = null; };

export const passwordHmac = (key: Buffer, password: string): Buffer => createHmac('sha256', key).update(password, 'utf8').digest();

/** HMAC für ein Kennwort; leere Kennwörter bekommen keinen (sie wären sonst alle „gleich“). */
export async function hmacFor(pool: pg.Pool, crypto: VaultCrypto, password: string | undefined): Promise<Buffer | null> {
  if (!password) return null;
  return passwordHmac(await hygieneKey(pool, crypto), password);
}

export interface HygieneItem { id: string; name: string; username: string; host_name: string | null; rdp_only: boolean; mine: boolean; changed_at: string; days: number }
export interface HygieneReport { maxDays: number; checked: number; computed: number; old: HygieneItem[]; duplicates: HygieneItem[][] }

/** Prüft alle für die Person sichtbaren Kennwörter. Fehlende HMACs werden nachberechnet. */
export async function hygieneReport(pool: pg.Pool, crypto: VaultCrypto, sub: string, maxDays: number): Promise<HygieneReport> {
  type Row = { id: string; name: string; username: string; host_name: string | null; rdp_only: boolean; mine: boolean; changed_at: Date; days: number;
    has_hmac: boolean; enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer };
  const { rows } = await pool.query<Row>(
    `SELECT v.id, v.name, v.username, h.hostname AS host_name, v.rdp_only, (v.owner_sub IS NOT NULL AND v.owner_sub = $1) AS mine,
            v.secret_changed_at AS changed_at, floor(extract(epoch FROM now() - v.secret_changed_at) / 86400)::int AS days,
            (v.secret_hmac IS NOT NULL) AS has_hmac, v.enc_key_id, v.enc_iv, v.enc_tag, v.enc_data
       FROM vault_items v LEFT JOIN hosts h ON h.id = v.host_id AND NOT ${siteHidden('$1', 'h.site_id')}
      WHERE v.kind = 'password' AND 'password' = ANY(v.secret_fields) AND ${vaultVisible('$1')}
      ORDER BY v.secret_changed_at`, [sub]);
  let computed = 0;
  const missing = rows.filter((r) => !r.has_hmac);
  if (missing.length) {
    const key = await hygieneKey(pool, crypto);
    for (const r of missing) {
      const secret = await crypto.unseal(r.id, { keyId: r.enc_key_id, iv: r.enc_iv, tag: r.enc_tag, data: r.enc_data });
      const h = secret['password'] ? passwordHmac(key, secret['password']) : null;
      if (h) { await pool.query('UPDATE vault_items SET secret_hmac = $2 WHERE id = $1 AND secret_hmac IS NULL', [r.id, h]); computed++; }
    }
  }
  const ids = rows.map((r) => r.id);
  // Gruppen gleicher Kennwörter – nur innerhalb der sichtbaren Einträge
  const groups = ids.length ? (await pool.query<{ ids: string[] }>(
    `SELECT array_agg(id::text ORDER BY lower(name)) AS ids FROM vault_items WHERE id = ANY($1::uuid[]) AND secret_hmac IS NOT NULL
      GROUP BY secret_hmac HAVING count(*) > 1 ORDER BY count(*) DESC, min(lower(name))`, [ids])).rows : [];
  const item = (r: Row): HygieneItem => ({ id: r.id, name: r.name, username: r.username, host_name: r.host_name, rdp_only: r.rdp_only, mine: r.mine,
    changed_at: r.changed_at.toISOString(), days: r.days });
  const byId = new Map(rows.map((r) => [r.id, item(r)]));
  return {
    maxDays, checked: rows.length, computed,
    old: rows.filter((r) => r.days >= maxDays).map(item).sort((a, b) => b.days - a.days),
    duplicates: groups.map((g) => g.ids.map((id) => byId.get(id)!).filter(Boolean)),
  };
}
