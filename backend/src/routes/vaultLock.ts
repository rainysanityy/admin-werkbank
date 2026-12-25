/**
 * Zusätzliche Vault-Sperre: Auch angemeldete Admins (Keycloak + 2FA) müssen den Vault
 * mit einem eigenen TOTP-Code entsperren. Die Entsperrung gilt je Konto UND Keycloak-Sitzung
 * für VAULT_UNLOCK_MINUTES und kann jederzeit beendet werden.
 *
 *  - Einrichtung beim ersten Mal (QR-Code), danach nur noch Code eingeben
 *  - Schutz gegen Wiederverwendung eines Codes, Sperre nach 5 Fehlversuchen für 15 Minuten
 *  - Zurücksetzen nur durch eine ANDERE Person mit Werkbank-Rolle (Vier-Augen-Prinzip)
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { newTotpSecret, otpauthUri, verifyTotp } from '../totp.js';
import { HttpError, notFound } from '../util.js';
import type { VaultCrypto } from '../vaultCrypto.js';

export const MAX_FAILS = 5;
export const LOCKOUT_MINUTES = 15;
export const totpCodeSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Bitte den 6-stelligen Code eingeben') });
const totpId = (sub: string) => `totp:${sub}`;

interface TotpRow { sub: string; username: string; enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer;
  confirmed_at: Date | null; last_step: string | null; failed_count: number; locked_until: Date | null }

export interface VaultLockOptions { pool: pg.Pool; crypto: VaultCrypto; unlockMinutes: number; required: boolean }

/** Wirft 403 vault_locked, wenn der Vault für diese Sitzung nicht entsperrt ist. */
export async function assertUnlocked(pool: pg.Pool, req: FastifyRequest, required: boolean): Promise<void> {
  if (!required) return;
  const u = req.user!;
  const { rowCount } = await pool.query('SELECT 1 FROM vault_unlocks WHERE sub = $1 AND sid = $2 AND expires_at > now()', [u.sub, u.sid]);
  if (!rowCount) throw new HttpError(403, 'Der Vault ist gesperrt. Bitte mit dem TOTP-Code entsperren.', 'vault_locked');
}

/**
 * Prüft den persönlichen Vault-Code (TOTP) eines Kontos: Schutz gegen Wiederverwendung,
 * Fehlversuchszähler und Sperre wie beim Entsperren. Auch zur Bestätigung heikler Aktionen
 * (z. B. OpenBao versiegeln). Wirft HttpError bei falschem Code oder fehlender Einrichtung.
 */
export async function verifyVaultCode(pool: pg.Pool, crypto: VaultCrypto, req: FastifyRequest, c: string,
  purpose: 'enroll' | 'unlock' | 'confirm'): Promise<void> {
  const u = req.user!;
  const enrolling = purpose === 'enroll';
  const auditAction = purpose === 'enroll' ? 'vault.totp.enroll' : purpose === 'unlock' ? 'vault.unlock' : 'vault.totp.confirm';
  const row = (await pool.query<TotpRow>('SELECT * FROM vault_totp WHERE sub = $1', [u.sub])).rows[0] ?? null;
  if (!row) throw new HttpError(409, 'TOTP ist noch nicht eingerichtet.', 'totp_missing');
  if (enrolling !== !row.confirmed_at) throw new HttpError(409, enrolling ? 'TOTP ist bereits eingerichtet.' : 'TOTP ist noch nicht eingerichtet.', enrolling ? 'totp_enrolled' : 'totp_missing');
  if (row.locked_until && row.locked_until > new Date()) {
    throw new HttpError(429, `Zu viele Fehlversuche. Der Vault-Code ist bis ${row.locked_until.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })} Uhr gesperrt.`, 'totp_lockout');
  }
  const secret = (await crypto.unseal(totpId(row.sub), { keyId: row.enc_key_id, iv: row.enc_iv, tag: row.enc_tag, data: row.enc_data }))['secret']!;
  const step = verifyTotp(secret, c, row.last_step === null ? null : Number(row.last_step));
  if (step === null) {
    const fails = row.failed_count + 1;
    const lock = fails >= MAX_FAILS;
    await pool.query(`UPDATE vault_totp SET failed_count = $2, locked_until = CASE WHEN $3 THEN now() + make_interval(mins => $4) ELSE locked_until END WHERE sub = $1`,
      [u.sub, lock ? 0 : fails, lock, LOCKOUT_MINUTES]);
    await writeAudit(pool, req, { action: auditAction, entityType: 'vault', entityId: 'tresor', outcome: 'denied',
      details: { reason: lock ? 'lockout' : 'wrong_code', fails } });
    throw new HttpError(lock ? 429 : 400, lock ? `Zu viele Fehlversuche. Der Vault-Code ist ${LOCKOUT_MINUTES} Minuten gesperrt.` : `Der Code stimmt nicht (Versuch ${fails} von ${MAX_FAILS}).`, lock ? 'totp_lockout' : 'totp_invalid');
  }
  await pool.query(`UPDATE vault_totp SET last_step = $2, failed_count = 0, locked_until = NULL${enrolling ? ', confirmed_at = now()' : ''} WHERE sub = $1`, [u.sub, step]);
}

/** Haupt-Dienststelle ($1) sieht alle Konten; andere ($2) sich selbst und Admins, die nur an ihren eigenen Dienststellen sind. */
const COLLEAGUE = `($1::boolean OR t.sub = $2 OR (EXISTS (SELECT 1 FROM site_admins a JOIN site_admins me ON me.site_id = a.site_id AND me.sub = $2 WHERE a.sub = t.sub)
  AND NOT EXISTS (SELECT 1 FROM site_admins a WHERE a.sub = t.sub AND a.site_id NOT IN (SELECT site_id FROM site_admins WHERE sub = $2))))`;

export async function vaultLockRoutes(app: FastifyInstance, opts: VaultLockOptions): Promise<void> {
  const { pool, crypto, unlockMinutes, required } = opts;

  const load = async (sub: string) =>
    (await pool.query<TotpRow>('SELECT * FROM vault_totp WHERE sub = $1', [sub])).rows[0] ?? null;
  const unlock = async (req: FastifyRequest) => {
    const u = req.user!;
    await pool.query('DELETE FROM vault_unlocks WHERE expires_at < now()');
    const { rows } = await pool.query<{ expires_at: Date }>(
      `INSERT INTO vault_unlocks (sub, sid, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))
       ON CONFLICT (sub, sid) DO UPDATE SET expires_at = EXCLUDED.expires_at RETURNING expires_at`, [u.sub, u.sid, unlockMinutes]);
    return rows[0]!.expires_at;
  };

  // Zustand für die Oberfläche
  app.get('/api/vault/lock', async (req) => {
    const u = req.user!;
    if (!required) return { required: false, enrolled: true, unlockedUntil: null, lockedUntil: null, minutes: unlockMinutes };
    const row = await load(u.sub);
    const { rows } = await pool.query<{ expires_at: Date }>('SELECT expires_at FROM vault_unlocks WHERE sub = $1 AND sid = $2 AND expires_at > now()', [u.sub, u.sid]);
    return {
      required: true,
      enrolled: !!row?.confirmed_at,
      unlockedUntil: rows[0]?.expires_at ?? null,
      lockedUntil: row?.locked_until && row.locked_until > new Date() ? row.locked_until : null,
      minutes: unlockMinutes,
    };
  });

  // Einrichtung starten: neues Geheimnis (überschreibt eine nicht abgeschlossene Einrichtung)
  app.post('/api/vault/totp/setup', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const u = req.user!;
    const row = await load(u.sub);
    if (row?.confirmed_at) throw new HttpError(409, 'TOTP ist bereits eingerichtet. Zurücksetzen kann nur eine andere Person mit Werkbank-Rolle.', 'totp_enrolled');
    const secret = newTotpSecret();
    const s = await crypto.seal(totpId(u.sub), { secret });
    await pool.query(
      `INSERT INTO vault_totp (sub, username, enc_key_id, enc_iv, enc_tag, enc_data) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (sub) DO UPDATE SET username = EXCLUDED.username, enc_key_id = EXCLUDED.enc_key_id, enc_iv = EXCLUDED.enc_iv,
         enc_tag = EXCLUDED.enc_tag, enc_data = EXCLUDED.enc_data, failed_count = 0, locked_until = NULL, last_step = NULL, created_at = now()`,
      [u.sub, u.username, s.keyId, s.iv, s.tag, s.data]);
    return { secret, uri: otpauthUri(secret, u.username) };
  });

  // Code prüfen: schließt die Einrichtung ab bzw. entsperrt
  const check = async (req: FastifyRequest, enrolling: boolean) => {
    const { code: c } = totpCodeSchema.parse(req.body);
    await verifyVaultCode(pool, crypto, req, c, enrolling ? 'enroll' : 'unlock');
    const until = await unlock(req);
    await writeAudit(pool, req, { action: enrolling ? 'vault.totp.enroll' : 'vault.unlock', entityType: 'vault', entityId: 'tresor', details: { minutes: unlockMinutes } });
    return { unlockedUntil: until };
  };
  app.post('/api/vault/totp/confirm', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, (req) => check(req, true));
  app.post('/api/vault/unlock', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, (req) => check(req, false));

  // Sofort sperren (alle Sitzungen des Kontos)
  app.post('/api/vault/lock', async (req) => {
    await pool.query('DELETE FROM vault_unlocks WHERE sub = $1', [req.user!.sub]);
    await writeAudit(pool, req, { action: 'vault.lock', entityType: 'vault', entityId: 'tresor' });
    return { ok: true };
  });

  // Übersicht und Zurücksetzen (nur bei entsperrtem Vault, nie das eigene Konto)
  app.get('/api/vault/totp', async (req) => {
    await assertUnlocked(pool, req, required);
    const { rows } = await pool.query(`SELECT sub, username, confirmed_at, locked_until, created_at FROM vault_totp t WHERE ${COLLEAGUE} ORDER BY lower(username)`, [req.user!.main, req.user!.sub]);
    return rows.map((r) => ({ ...r, self: r.sub === req.user!.sub }));
  });
  app.delete('/api/vault/totp/:sub', async (req) => {
    await assertUnlocked(pool, req, required);
    const sub = z.string().min(1).max(200).parse((req.params as { sub: string }).sub);
    if (sub === req.user!.sub) throw new HttpError(403, 'Das eigene TOTP kann nur eine andere Person zurücksetzen.', 'totp_self_reset');
    const { rows } = await pool.query<{ username: string }>(`DELETE FROM vault_totp t WHERE sub = $3 AND ${COLLEAGUE} RETURNING username`, [req.user!.main, req.user!.sub, sub]);
    if (!rows[0]) throw notFound();
    await pool.query('DELETE FROM vault_unlocks WHERE sub = $1', [sub]);
    await writeAudit(pool, req, { action: 'vault.totp.reset', entityType: 'user', entityId: rows[0].username, details: { username: rows[0].username } });
    return { ok: true };
  });
}
