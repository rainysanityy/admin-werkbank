/**
 * Austausch zwischen Dienststellen: ein Vault-Eintrag wird mit Zweck und Frist an eine andere Dienststelle übergeben.
 *
 *  - Übergeben lassen sich TLS- und S/MIME-Zertifikate, Kennwörter und Notizen. SSH-Schlüssel und RDP-Zugänge gehören
 *    einer Person und werden nie übergeben.
 *  - Das Paket ist ein eigenes Chiffrat mit eigenem Kontext (transfer:<id>), nicht als Vault-Eintrag lesbar.
 *    Bis zur Annahme sehen beide Dienststellen nur Name, Art, Zweck, Absender und Frist.
 *  - Annehmen legt am Zielstandort einen eigenen, neu verschlüsselten Eintrag an. Ausgerollt wird dabei nie etwas.
 *  - Nach Annehmen, Ablehnen, Widerrufen oder Ablauf ist das Paket gelöscht (Bedingung in der Tabelle).
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { notify } from '../notify.js';
import { mySites } from '../sites.js';
import { HttpError, line, notFound, uuid } from '../util.js';
import { hmacFor } from '../vaultHygiene.js';
import type { VaultCrypto } from '../vaultCrypto.js';
import { vaultDecoyCheck } from './honeytokens.js';
import { SITES_ON } from '../sitesSwitch.js';

export const TRANSFER_MAX_DAYS = 7;
const TRANSFER_KINDS = ['password', 'tls', 'smime', 'note'];
const LINK = '/vault?bereich=austausch';
const context = (id: string) => `transfer:${id}`;
const CLEAR = 'enc_key_id = NULL, enc_iv = NULL, enc_tag = NULL, enc_data = NULL';

const createBody = z.object({
  to_site: uuid,
  purpose: line(1, 300),
  days: z.number().int().min(1).max(TRANSFER_MAX_DAYS).default(3),
  delete_source: z.boolean().default(false),
}).strict();

interface SourceRow {
  name: string; kind: string; username: string; url: string; description: string; tags: string[]; rdp_only: boolean; site_id: string; site_name: string; updated: string;
  secret_fields: string[]; cert_subject: string | null; cert_issuer: string | null; cert_serial: string | null; cert_sha256: string | null;
  cert_not_before: Date | null; cert_not_after: Date | null; cert_san: string | null;
  enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer;
}
/** Beschreibende Felder, die mit dem Paket reisen (im Chiffrat). Der zugehörige Server bleibt beim Absender. */
type Meta = Pick<SourceRow, 'username' | 'url' | 'description' | 'tags' | 'secret_fields' | 'cert_subject' | 'cert_issuer' | 'cert_serial' | 'cert_sha256' | 'cert_san'>
  & { cert_not_before: string | null; cert_not_after: string | null };
interface TransferRow {
  id: string; source_item_id: string | null; item_name: string; item_kind: string; from_site: string; to_site: string; from_name: string; to_name: string;
  delete_source: boolean; expired: boolean; enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer;
}

const expiredError = () => new HttpError(410, 'Die Frist dieser Übergabe ist abgelaufen.', 'transfer_expired');

/** Im Vault-Plugin registriert: gleicher Entsperr-Hook; der Eintrag unter :id muss für die Person sichtbar sein. */
export function registerTransferRoutes(app: FastifyInstance, pool: pg.Pool, crypto: VaultCrypto): void {
  // Mögliche Ziele: aktive Dienststellen; ohne Admins kann niemand annehmen
  app.get('/api/vault/sites', async (req) => {
    const u = mustUser(req);
    if (!SITES_ON) return { mine: (await mySites(pool, u.sub)).filter((s) => s.main), targets: [] };
    const [mine, all] = await Promise.all([
      mySites(pool, u.sub),
      pool.query('SELECT s.id, s.name, EXISTS (SELECT 1 FROM site_admins a WHERE a.site_id = s.id) AS has_admins FROM sites s WHERE s.active ORDER BY s.sort_order, lower(s.name)'),
    ]);
    return { mine, targets: all.rows };
  });
  if (!SITES_ON) return;   // Austausch gibt es nur zwischen Dienststellen; schon übernommene Einträge sind gewöhnliche Vault-Einträge

  app.post('/api/vault/:id/transfers', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const u = mustUser(req);
    const itemId = uuid.parse((req.params as { id: string }).id);
    const b = createBody.parse(req.body);
    const item = (await pool.query<SourceRow>(
      `SELECT v.name, v.kind, v.username, v.url, v.description, v.tags, v.rdp_only, v.site_id, s.name AS site_name, v.updated_at::text AS updated, v.secret_fields,
              v.cert_subject, v.cert_issuer, v.cert_serial, v.cert_sha256, v.cert_not_before, v.cert_not_after, v.cert_san, v.enc_key_id, v.enc_iv, v.enc_tag, v.enc_data
         FROM vault_items v JOIN sites s ON s.id = v.site_id WHERE v.id = $1`, [itemId])).rows[0];
    if (!item) throw notFound();
    if (item.rdp_only || !TRANSFER_KINDS.includes(item.kind)) {
      throw new HttpError(400, 'SSH-Schlüssel und RDP-Zugänge gehören einer Person und lassen sich nicht übergeben.', 'transfer_kind');
    }
    if (b.to_site === item.site_id) throw new HttpError(400, 'Der Eintrag liegt schon an dieser Dienststelle.', 'transfer_same_site');
    const to = (await pool.query<{ name: string; has_admins: boolean }>(
      'SELECT s.name, EXISTS (SELECT 1 FROM site_admins a WHERE a.site_id = s.id) AS has_admins FROM sites s WHERE s.id = $1 AND s.active', [b.to_site])).rows[0];
    if (!to) throw new HttpError(400, 'Diese Dienststelle gibt es nicht, oder sie ist nicht aktiv.', 'transfer_site');
    if (!to.has_admins) throw new HttpError(409, `An der Dienststelle ${to.name} gibt es noch keine Admins, die annehmen könnten.`, 'transfer_no_admins');

    const secret = await crypto.unseal(itemId, { keyId: item.enc_key_id, iv: item.enc_iv, tag: item.enc_tag, data: item.enc_data });
    const meta: Meta = {
      username: item.username, url: item.url, description: item.description, tags: item.tags, secret_fields: item.secret_fields,
      cert_subject: item.cert_subject, cert_issuer: item.cert_issuer, cert_serial: item.cert_serial, cert_sha256: item.cert_sha256, cert_san: item.cert_san,
      cert_not_before: item.cert_not_before?.toISOString() ?? null, cert_not_after: item.cert_not_after?.toISOString() ?? null,
    };
    const id = randomUUID();
    const s = await crypto.seal(context(id), { secret: JSON.stringify(secret), meta: JSON.stringify(meta) });
    const r = await pool.query<{ expires_at: Date }>(
      `INSERT INTO vault_transfers (id, source_item_id, source_updated_at, item_name, item_kind, from_site, to_site, purpose, delete_source,
                                    enc_key_id, enc_iv, enc_tag, enc_data, created_by_sub, created_by, expires_at)
       VALUES ($1,$2,$3::timestamptz,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, now() + make_interval(days => $16)) RETURNING expires_at`,
      [id, itemId, item.updated, item.name, item.kind, item.site_id, b.to_site, b.purpose, b.delete_source, s.keyId, s.iv, s.tag, s.data, u.sub, u.name || u.username, b.days])
      .catch((err: { code?: string }) => {
        if (err.code === '23505') throw new HttpError(409, `Dieser Eintrag ist schon an ${to.name} übergeben und wartet dort auf Annahme.`, 'transfer_open');
        throw err;
      });
    await writeAudit(pool, req, { action: 'vault.transfer.create', entityType: 'vault', entityId: itemId,
      details: { name: item.name, transfer: id, from: item.site_name, to: to.name, days: b.days, deleteSource: b.delete_source } });
    await vaultDecoyCheck(pool, req, itemId, 'An eine andere Dienststelle übergeben');
    await notify(pool, { audience: `site:${b.to_site}`, kind: 'vault.transfer', severity: 'info', title: `Übergabe von ${item.site_name}: ${item.name}`,
      body: `${u.name || u.username}: ${b.purpose}`, link: LINK, dedupeKey: `transfer:new:${id}` });
    reply.code(201);
    return { id, expires_at: r.rows[0]!.expires_at };
  });

  app.get('/api/vault/transfers', async (req) => {
    const u = mustUser(req);
    const { rows } = await pool.query(
      `SELECT t.id, t.item_name, t.item_kind, t.purpose, t.delete_source, t.source_deleted, t.created_by, t.created_at, t.expires_at, t.decided_by, t.decided_at, t.decide_note,
              f.name AS from_name, z.name AS to_name,
              CASE WHEN t.status = 'pending' AND t.expires_at <= now() THEN 'expired' ELSE t.status END AS status,
              t.to_site IN (SELECT site_id FROM site_admins WHERE sub = $1) AS incoming,
              t.from_site IN (SELECT site_id FROM site_admins WHERE sub = $1) AS outgoing,
              CASE WHEN t.to_site IN (SELECT site_id FROM site_admins WHERE sub = $1) THEN t.new_item_id END AS new_item_id
         FROM vault_transfers t JOIN sites f ON f.id = t.from_site JOIN sites z ON z.id = t.to_site
        WHERE t.to_site IN (SELECT site_id FROM site_admins WHERE sub = $1) OR t.from_site IN (SELECT site_id FROM site_admins WHERE sub = $1)
        ORDER BY (t.status = 'pending') DESC, t.created_at DESC LIMIT 200`, [u.sub]);
    return rows;
  });

  /**
   * Übergabe sperren, prüfen, abschließen. side = welche Dienststelle entscheiden darf.
   * Wer nicht zu dieser Dienststelle gehört, bekommt 404 (verrät nicht, dass es die Übergabe gibt).
   */
  const decide = async <T>(id: string, sub: string, side: 'to_site' | 'from_site', fn: (c: pg.PoolClient, t: TransferRow) => Promise<T>): Promise<{ t: TransferRow; result: T }> => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const t = (await c.query<TransferRow & { status: string }>(
        `SELECT t.*, f.name AS from_name, z.name AS to_name, t.expires_at <= now() AS expired
           FROM vault_transfers t JOIN sites f ON f.id = t.from_site JOIN sites z ON z.id = t.to_site
          WHERE t.id = $1 AND EXISTS (SELECT 1 FROM site_admins a WHERE a.site_id = t.${side} AND a.sub = $2) FOR UPDATE OF t`, [id, sub])).rows[0];
      if (!t) throw notFound();
      if (t.status === 'expired' || (t.status === 'pending' && t.expired)) throw expiredError();
      if (t.status !== 'pending') throw new HttpError(409, 'Diese Übergabe ist schon abgeschlossen.', 'transfer_done');
      const result = await fn(c, t);
      await c.query('COMMIT');
      return { t, result };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally { c.release(); }
  };
  const idOf = (req: { params: unknown }) => uuid.parse((req.params as { transferId: string }).transferId);

  app.post('/api/vault/transfers/:transferId/accept', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const u = mustUser(req);
    const id = idOf(req);
    const by = u.name || u.username;
    const newId = randomUUID();
    const { t, result: sourceDeleted } = await decide(id, u.sub, 'to_site', async (c, tr) => {
      const box = await crypto.unseal(context(id), { keyId: tr.enc_key_id, iv: tr.enc_iv, tag: tr.enc_tag, data: tr.enc_data });
      const secret = JSON.parse(box['secret']!) as Record<string, string>;
      const m = JSON.parse(box['meta']!) as Meta;
      const s = await crypto.seal(newId, secret);
      const hmac = tr.item_kind === 'password' ? await hmacFor(pool, crypto, secret['password']) : null;
      await c.query(
        `INSERT INTO vault_items (id, kind, name, username, url, tags, description, cert_subject, cert_issuer, cert_serial, cert_sha256, cert_not_before, cert_not_after, cert_san,
                                  enc_key_id, enc_iv, enc_tag, enc_data, secret_fields, created_by, updated_by, secret_hmac, site_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$20,$21,$22)`,
        [newId, tr.item_kind, tr.item_name, m.username, m.url, m.tags, m.description, m.cert_subject, m.cert_issuer, m.cert_serial, m.cert_sha256, m.cert_not_before, m.cert_not_after,
          m.cert_san, s.keyId, s.iv, s.tag, s.data, m.secret_fields, u.username, hmac, tr.to_site]);
      // „Danach löschen“ nur, wenn der Eintrag unverändert, nirgends ausgerollt und kein Honeypot ist
      const gone = tr.delete_source ? !!(await c.query(
        `DELETE FROM vault_items v USING vault_transfers t
          WHERE t.id = $1 AND v.id = t.source_item_id AND v.site_id = t.from_site AND v.updated_at = t.source_updated_at AND NOT v.rdp_only
            AND NOT EXISTS (SELECT 1 FROM cert_deployments d WHERE d.vault_item_id = v.id) AND NOT EXISTS (SELECT 1 FROM honeytokens h WHERE h.vault_item_id = v.id)`, [id])).rowCount : null;
      await c.query(`UPDATE vault_transfers SET status = 'accepted', ${CLEAR}, new_item_id = $2, source_deleted = $3, decided_by = $4, decided_at = now() WHERE id = $1`, [id, newId, gone, by]);
      return gone;
    });
    await writeAudit(pool, req, { action: 'vault.transfer.accept', entityType: 'vault', entityId: newId,
      details: { name: t.item_name, transfer: id, from: t.from_name, to: t.to_name, ...(sourceDeleted === null ? {} : { sourceDeleted }) } });
    if (sourceDeleted) await writeAudit(pool, req, { action: 'vault.delete', entityType: 'vault', entityId: t.source_item_id, siteId: t.from_site, details: { name: t.item_name, kind: t.item_kind, transfer: id } });
    await notify(pool, { audience: `site:${t.from_site}`, kind: 'vault.transfer', severity: sourceDeleted === false ? 'warning' : 'success', title: `Angenommen von ${t.to_name}: ${t.item_name}`,
      body: `Angenommen von ${by}.${sourceDeleted ? ' Der Eintrag bei euch ist gelöscht.' : sourceDeleted === false ? ' Der Eintrag bei euch wurde nicht gelöscht, weil er geändert wurde oder noch benutzt wird.' : ''}`,
      link: LINK, dedupeKey: `transfer:end:${id}` });
    reply.code(201);
    return { id: newId, source_deleted: sourceDeleted };
  });

  app.post('/api/vault/transfers/:transferId/decline', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const { note } = z.object({ note: line(0, 300).default('') }).strict().parse(req.body ?? {});
    const by = u.name || u.username;
    const { t } = await decide(id, u.sub, 'to_site', (c) =>
      c.query(`UPDATE vault_transfers SET status = 'declined', ${CLEAR}, decided_by = $2, decided_at = now(), decide_note = $3 WHERE id = $1`, [id, by, note]));
    await writeAudit(pool, req, { action: 'vault.transfer.decline', entityType: 'vault', entityId: t.source_item_id, siteId: t.from_site, details: { name: t.item_name, transfer: id, from: t.from_name, to: t.to_name } });
    await notify(pool, { audience: `site:${t.from_site}`, kind: 'vault.transfer', severity: 'warning', title: `Abgelehnt von ${t.to_name}: ${t.item_name}`,
      body: `${by}${note ? `: ${note}` : ' hat die Übergabe abgelehnt.'}`, link: LINK, dedupeKey: `transfer:end:${id}` });
    return { ok: true };
  });

  app.post('/api/vault/transfers/:transferId/revoke', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const by = u.name || u.username;
    const { t } = await decide(id, u.sub, 'from_site', (c) =>
      c.query(`UPDATE vault_transfers SET status = 'revoked', ${CLEAR}, decided_by = $2, decided_at = now() WHERE id = $1`, [id, by]));
    await writeAudit(pool, req, { action: 'vault.transfer.revoke', entityType: 'vault', entityId: t.source_item_id, siteId: t.from_site, details: { name: t.item_name, transfer: id, from: t.from_name, to: t.to_name } });
    await notify(pool, { audience: `site:${t.to_site}`, kind: 'vault.transfer', severity: 'info', title: `Zurückgezogen von ${t.from_name}: ${t.item_name}`,
      body: `${by} hat die Übergabe zurückgezogen.`, link: LINK, dedupeKey: `transfer:end:${id}` });
    return { ok: true };
  });
}

/** Jede Minute: Pakete nach Ablauf der Frist löschen und den Absender informieren; Verlauf nach 365 Tagen löschen. */
export async function expireTransfers(pool: pg.Pool): Promise<{ expired: number; deleted: number }> {
  const { rows } = await pool.query<{ id: string; item_name: string; source_item_id: string | null; from_site: string; to_name: string }>(
    `UPDATE vault_transfers t SET status = 'expired', ${CLEAR}, decided_at = now() FROM sites z
      WHERE z.id = t.to_site AND t.status = 'pending' AND t.expires_at <= now() RETURNING t.id, t.item_name, t.source_item_id, t.from_site, z.name AS to_name`);
  for (const t of rows) {
    await writeAudit(pool, null, { action: 'vault.transfer.expire', entityType: 'vault', entityId: t.source_item_id, siteId: t.from_site, details: { name: t.item_name, transfer: t.id, to: t.to_name } });
    await notify(pool, { audience: `site:${t.from_site}`, kind: 'vault.transfer', severity: 'warning', title: `Übergabe abgelaufen: ${t.item_name}`,
      body: `${t.to_name} hat nicht rechtzeitig angenommen. Das Paket ist gelöscht, der Eintrag bei euch bleibt.`, link: LINK, dedupeKey: `transfer:end:${t.id}` });
  }
  const d = await pool.query(`DELETE FROM vault_transfers WHERE status <> 'pending' AND created_at < now() - interval '365 days'`);
  return { expired: rows.length, deleted: d.rowCount ?? 0 };
}
