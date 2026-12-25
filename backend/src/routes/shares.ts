/**
 * Zertifikate an Personen ohne Konto bereitstellen (Einmal-Link + PIN).
 *
 * Sicherheitsmodell:
 *  - Inhalt (Datei) wird mit einem frischen Zufallsschlüssel K (AES-256-GCM, AAD = Freigabe-ID) verschlüsselt.
 *    K steht nur im #-Teil des Links. Browser senden den #-Teil nie an den Server → K landet in keinem Log
 *    und nicht in der Datenbank. Entschlüsselt wird im Browser der empfangenden Person (WebCrypto).
 *  - Zusätzlich eine 8-stellige PIN, die auf einem zweiten Weg übermittelt wird (Telefon, SMS).
 *    Gespeichert nur als scrypt-Hash; nach 5 falschen PINs ist die Freigabe gesperrt.
 *  - Ablaufzeit (max. 7 Tage) und Download-Limit (1–5); danach wird das Chiffrat gelöscht.
 *  - Widerruf jederzeit; Anlegen, Abruf, Fehlversuche und Widerruf stehen im Protokoll.
 */
import { createCipheriv, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { notify } from '../notify.js';
import { parsePkcs12 } from '../pkcs12.js';
import { HttpError, line, notFound, text, uuid } from '../util.js';
import type { VaultCrypto } from '../vaultCrypto.js';
import { vaultVisible } from '../sites.js';
import { vaultDecoyCheck } from './honeytokens.js';

export const MAX_PIN_FAILS = 5;
const b64url = (b: Buffer) => b.toString('base64url');

export function hashPin(pin: string, salt = randomBytes(16)): string {
  return `scrypt$${salt.toString('base64')}$${scryptSync(pin, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('base64')}`;
}
export function checkPin(pin: string, stored: string): boolean {
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const exp = Buffer.from(hash, 'base64');
  const got = scryptSync(pin, Buffer.from(salt, 'base64'), exp.length, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(exp, got);
}

/** Verschlüsselt die Nutzlast für den Browser (WebCrypto erwartet Chiffrat || Tag). */
export function sealForLink(shareId: string, payload: unknown): { key: Buffer; iv: Buffer; data: Buffer } {
  const key = randomBytes(32), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(shareId));
  const ct = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final()]);
  return { key, iv, data: Buffer.concat([ct, c.getAuthTag()]) };
}

/** Privaten Schlüssel als PEM (PKCS#8) aus einem Vault-Geheimnis lesen – direkt oder aus der .p12. */
export function privateKeyPem(secret: Record<string, string>): string {
  if (secret['privateKey']) return secret['privateKey'];
  if (!secret['p12']) return '';
  const k = parsePkcs12(Buffer.from(secret['p12'], 'base64'), secret['p12Password'] ?? '').keys[0];
  return k ? String(k.export({ type: 'pkcs8', format: 'pem' })) : '';
}

const safeName = (s: string) => s.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'zertifikat';

const createBody = z.object({
  format: z.enum(['p12', 'pem', 'cert']),
  expiresHours: z.number().int().min(1).max(168).default(72),
  maxDownloads: z.number().int().min(1).max(5).default(1),
  includePassword: z.boolean().default(false),
  recipient: line(0, 200).default(''),
  message: text(0, 500).default(''),
});

interface ShareRow { id: string; vault_item_id: string | null; item_name: string; file_name: string; format: string; recipient: string; message: string; pin_hash: string;
  enc_iv: Buffer | null; enc_data: Buffer | null; expires_at: Date; max_downloads: number; downloads: number; failed_pins: number; revoked_at: Date | null; created_by: string }

function shareState(r: Pick<ShareRow, 'revoked_at' | 'expires_at' | 'downloads' | 'max_downloads' | 'failed_pins' | 'enc_data'>): 'ready' | 'revoked' | 'expired' | 'used' | 'blocked' {
  if (r.revoked_at) return 'revoked';
  if (r.failed_pins >= MAX_PIN_FAILS) return 'blocked';
  if (r.downloads >= r.max_downloads) return 'used';
  if (r.expires_at <= new Date() || !r.enc_data) return 'expired';
  return 'ready';
}

/** Verwaltung durch Admins – innerhalb des Vault-Plugins registriert (Vault muss entsperrt sein). */
export function registerShareAdminRoutes(app: FastifyInstance, pool: pg.Pool, crypto: VaultCrypto, publicOrigin: string): void {
  app.post('/api/vault/:id/shares', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const itemId = uuid.parse((req.params as { id: string }).id);
    const b = createBody.parse(req.body);
    const { rows } = await pool.query<{ name: string; kind: string; enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer }>(
      'SELECT name, kind, enc_key_id, enc_iv, enc_tag, enc_data FROM vault_items WHERE id = $1', [itemId]);
    const item = rows[0];
    if (!item) throw notFound();
    if (item.kind !== 'tls' && item.kind !== 'smime') throw new HttpError(400, 'Bereitstellen ist nur für TLS- und S/MIME-Zertifikate möglich', 'share_kind');
    const secret = await crypto.unseal(itemId, { keyId: item.enc_key_id, iv: item.enc_iv, tag: item.enc_tag, data: item.enc_data });
    await vaultDecoyCheck(pool, req, itemId, 'Zum Abholen bereitgestellt');
    const base = safeName(item.name);
    let payload: { fileName: string; mime: string; dataB64: string; password?: string };
    if (b.format === 'p12') {
      if (!secret['p12']) throw new HttpError(400, 'Für diesen Eintrag liegt keine .p12-Datei vor. Bitte „PEM“ wählen.', 'share_no_p12');
      payload = { fileName: `${base}.p12`, mime: 'application/x-pkcs12', dataB64: secret['p12'] };
      if (b.includePassword) payload.password = secret['p12Password'] ?? '';
    } else {
      const chain = secret['certPem'] ?? '';
      if (!chain) throw new HttpError(400, 'Für diesen Eintrag liegt kein Zertifikat vor', 'share_no_cert');
      let pem = chain.trim() + '\n';
      if (b.format === 'pem') {
        const key = privateKeyPem(secret);
        if (!key) throw new HttpError(400, 'Für diesen Eintrag liegt kein privater Schlüssel vor. Bitte „Nur Zertifikat“ wählen.', 'share_no_key');
        pem = key.trim() + '\n' + pem;
      }
      payload = { fileName: `${base}${b.format === 'cert' ? '.crt' : '.pem'}`, mime: 'application/x-pem-file', dataB64: Buffer.from(pem).toString('base64') };
    }
    const id = randomUUID();
    const pin = String(randomInt(0, 100_000_000)).padStart(8, '0');
    const sealed = sealForLink(id, payload);
    const { rows: ins } = await pool.query<{ expires_at: Date }>(
      `INSERT INTO shares (id, vault_item_id, item_name, format, file_name, recipient, message, pin_hash, enc_iv, enc_data, expires_at, max_downloads, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() + make_interval(hours => $11), $12, $13) RETURNING expires_at`,
      [id, itemId, item.name, b.format, payload.fileName, b.recipient, b.message, hashPin(pin), sealed.iv, sealed.data, b.expiresHours, b.maxDownloads, req.user!.username]);
    await writeAudit(pool, req, { action: 'share.create', entityType: 'vault', entityId: itemId,
      details: { name: item.name, share: id, format: b.format, recipient: b.recipient, expiresHours: b.expiresHours, maxDownloads: b.maxDownloads, withPassword: !!payload.password } });
    reply.code(201);
    // Link und PIN werden nur JETZT einmal angezeigt
    return { id, url: `${publicOrigin}/abholen/${id}#${b64url(sealed.key)}`, pin, expiresAt: ins[0]!.expires_at, fileName: payload.fileName };
  });

  app.get('/api/vault/:id/shares', async (req) => {
    const itemId = uuid.parse((req.params as { id: string }).id);
    const { rows } = await pool.query<{ has_data: boolean; revoked_at: Date | null; expires_at: Date; downloads: number; max_downloads: number; failed_pins: number }>(
      `SELECT id, file_name, format, recipient, message, enc_data IS NOT NULL AS has_data, expires_at, max_downloads, downloads, failed_pins,
              revoked_at, revoked_by, created_by, created_at, last_access_at
         FROM shares WHERE vault_item_id = $1 ORDER BY created_at DESC LIMIT 50`, [itemId]);
    return rows.map(({ has_data, ...r }) => ({ ...r, state: shareState({ ...r, enc_data: has_data ? Buffer.alloc(1) : null }) }));
  });

  app.delete('/api/vault/shares/:shareId', async (req) => {
    const id = uuid.parse((req.params as { shareId: string }).shareId);
    const { rows } = await pool.query<{ item_name: string; vault_item_id: string | null }>(
      `UPDATE shares SET revoked_at = now(), revoked_by = $2, enc_data = NULL, enc_iv = NULL WHERE id = $1 AND revoked_at IS NULL
         AND (created_by = $2 OR EXISTS (SELECT 1 FROM vault_items v WHERE v.id = shares.vault_item_id AND ${vaultVisible('$3')}))
       RETURNING item_name, vault_item_id`, [id, req.user!.username, req.user!.sub]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'share.revoke', entityType: 'vault', entityId: rows[0].vault_item_id ?? id, details: { name: rows[0].item_name, share: id } });
    return { ok: true };
  });
}

/** Öffentliche Abholung – ohne Anmeldung, eigene Ratenbegrenzung. */
export async function publicShareRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;
  const load = async (id: string) => (await pool.query<ShareRow>('SELECT * FROM shares WHERE id = $1', [id])).rows[0] ?? null;
  const idOf = (req: { params: unknown }) => {
    const r = uuid.safeParse((req.params as { id: string }).id);
    if (!r.success) throw new HttpError(404, 'Diese Freigabe gibt es nicht', 'share_missing');
    return r.data;
  };

  app.get('/api/public/shares/:id', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const s = await load(idOf(req));
    if (!s) throw new HttpError(404, 'Diese Freigabe gibt es nicht', 'share_missing');
    return { state: shareState(s), fileName: s.file_name, expiresAt: s.expires_at, message: s.message, remaining: Math.max(0, s.max_downloads - s.downloads) };
  });

  app.post('/api/public/shares/:id/open', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const id = idOf(req);
    const { pin } = z.object({ pin: z.string().trim().regex(/^\d{8}$/, 'Die PIN hat 8 Ziffern') }).parse(req.body);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<ShareRow>('SELECT * FROM shares WHERE id = $1 FOR UPDATE', [id]);
      const s = rows[0];
      if (!s) throw new HttpError(404, 'Diese Freigabe gibt es nicht', 'share_missing');
      const state = shareState(s);
      if (state !== 'ready') {
        throw new HttpError(410, { revoked: 'Diese Freigabe wurde zurückgezogen.', blocked: 'Diese Freigabe ist nach zu vielen falschen PINs gesperrt.',
          used: 'Diese Freigabe wurde bereits abgerufen.', expired: 'Diese Freigabe ist abgelaufen.' }[state], `share_${state}`);
      }
      if (!checkPin(pin, s.pin_hash)) {
        const fails = s.failed_pins + 1;
        await client.query(`UPDATE shares SET failed_pins = $2, last_access_at = now()${fails >= MAX_PIN_FAILS ? ', enc_data = NULL, enc_iv = NULL' : ''} WHERE id = $1`, [id, fails]);
        await client.query('COMMIT');
        await writeAudit(pool, req, { action: 'share.open', entityType: 'vault', entityId: s.vault_item_id ?? id, outcome: 'denied',
          details: { name: s.item_name, share: id, reason: 'wrong_pin', fails } });
        if (fails >= MAX_PIN_FAILS) {
          await notify(pool, { audience: `user:${s.created_by}`, kind: 'share.blocked', severity: 'error',
            title: `Freigabe gesperrt: ${s.item_name}`, body: `Nach ${fails} falschen PINs gesperrt (Empfänger: ${s.recipient || '–'}).`, link: '/vault' }).catch(() => undefined);
        }
        throw new HttpError(fails >= MAX_PIN_FAILS ? 410 : 400, fails >= MAX_PIN_FAILS ? 'Zu viele falsche PINs. Die Freigabe ist jetzt gesperrt.' : `PIN falsch (Versuch ${fails} von ${MAX_PIN_FAILS}).`,
          fails >= MAX_PIN_FAILS ? 'share_blocked' : 'share_pin');
      }
      const downloads = s.downloads + 1;
      const last = downloads >= s.max_downloads;
      await client.query(`UPDATE shares SET downloads = $2, last_access_at = now()${last ? ', enc_data = NULL, enc_iv = NULL' : ''} WHERE id = $1`, [id, downloads]);
      await client.query('COMMIT');
      await writeAudit(pool, req, { action: 'share.open', entityType: 'vault', entityId: s.vault_item_id ?? id,
        details: { name: s.item_name, share: id, download: downloads, of: s.max_downloads, recipient: s.recipient } });
      await notify(pool, { audience: `user:${s.created_by}`, kind: 'share.opened', severity: 'success',
        title: `Abgeholt: ${s.item_name}`, body: `${s.recipient || 'Empfänger'} hat das Zertifikat abgerufen (${downloads} von ${s.max_downloads}).`, link: '/vault' }).catch(() => undefined);
      return { iv: s.enc_iv!.toString('base64'), data: s.enc_data!.toString('base64'), fileName: s.file_name, remaining: s.max_downloads - downloads };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  });
}

/** Aufräumen: Chiffrate abgelaufener Freigaben löschen, Metadaten nach 365 Tagen. */
export async function purgeShares(pool: pg.Pool): Promise<{ purged: number; deleted: number }> {
  const a = await pool.query('UPDATE shares SET enc_data = NULL, enc_iv = NULL WHERE enc_data IS NOT NULL AND expires_at < now()');
  const b = await pool.query("DELETE FROM shares WHERE created_at < now() - interval '365 days'");
  return { purged: a.rowCount ?? 0, deleted: b.rowCount ?? 0 };
}
