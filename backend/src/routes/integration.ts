/**
 * Kopplung mit dem Service-Portal (standardmäßig AUS, INTEGRATION_ENABLED=1 schaltet sie ein).
 *
 *  - Zugang nur mit Dienstkonto-Token (Keycloak Client-Credentials, eigene azp und Realm-Rolle),
 *    nur auf /api/integration/*, im Proxy zusätzlich auf INTEGRATION_ALLOW_CIDR beschränkt.
 *  - Lager: Bestand lesen, Geräte/Mengen mit Ticketnummer ausbuchen (idempotent über "ref").
 *  - Zertifikate: Das Portal holt das ihm zugewiesene Zertifikat ab (Pull). Die Werkbank greift auf keinen Server zu.
 * Jeder Zugriff steht im Protokoll.
 */
import { createHash, X509Certificate } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { HttpError, line, notFound, uuid } from '../util.js';
import type { VaultCrypto } from '../vaultCrypto.js';
import { privateKeyPem } from './shares.js';

const targetParam = z.string().regex(/^[a-z0-9-]{1,40}$/);

/** Admin-Seite (im Tresor-Plugin registriert, Tresor muss entsperrt sein): Zertifikat einem Ziel zuweisen. */
export function registerDeployAdminRoutes(app: FastifyInstance, pool: pg.Pool, targets: string[]): void {
  app.get('/api/vault/deploy-targets', async () => {
    const { rows } = await pool.query(
      `SELECT d.target, d.vault_item_id, v.name, v.cert_sha256, v.cert_not_after, d.assigned_by, d.assigned_at, d.last_fetch_at, d.last_fetch_sha256
         FROM cert_deployments d JOIN vault_items v ON v.id = d.vault_item_id ORDER BY d.target`);
    return { targets, assignments: rows };
  });

  app.put('/api/vault/:id/deploy', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const { target } = z.object({ target: targetParam.nullable() }).parse(req.body);
    const { rows } = await pool.query<{ name: string; kind: string; secret_fields: string[] }>('SELECT name, kind, secret_fields FROM vault_items WHERE id = $1', [id]);
    const item = rows[0];
    if (!item) throw notFound();
    if (target === null) {
      await pool.query('DELETE FROM cert_deployments WHERE vault_item_id = $1', [id]);
      await writeAudit(pool, req, { action: 'cert.deploy.unassign', entityType: 'vault', entityId: id, details: { name: item.name } });
      return { ok: true };
    }
    if (!targets.includes(target)) throw new HttpError(400, `Unbekanntes Ziel „${target}“ (CERT_DEPLOY_TARGETS)`, 'deploy_target');
    if (item.kind !== 'tls') throw new HttpError(400, 'Nur TLS-Zertifikate lassen sich ausrollen', 'deploy_kind');
    if (!item.secret_fields.includes('p12') && !item.secret_fields.includes('privateKey')) {
      throw new HttpError(400, 'Zum Ausrollen wird der private Schlüssel gebraucht (.p12 oder Schlüssel)', 'deploy_no_key');
    }
    // Ein Ziel hat genau ein Zertifikat; ein Zertifikat genau ein Ziel
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM cert_deployments WHERE vault_item_id = $1 AND target <> $2', [id, target]);
      await client.query(
        `INSERT INTO cert_deployments (target, vault_item_id, assigned_by) VALUES ($1,$2,$3)
         ON CONFLICT (target) DO UPDATE SET vault_item_id = EXCLUDED.vault_item_id, assigned_by = EXCLUDED.assigned_by, assigned_at = now()`,
        [target, id, u.username]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
    await writeAudit(pool, req, { action: 'cert.deploy.assign', entityType: 'vault', entityId: id, details: { name: item.name, target } });
    return { ok: true };
  });
}

const issueBody = z.object({
  ref: line(1, 120),                    // eindeutig je Ticketposition, z. B. "SR-2026-0142:1"
  ticket: line(1, 60),
  person: line(1, 160),                 // wer das Gerät bekommt
  actor: line(0, 120).default(''),      // wer im Portal gebucht hat (Anmeldename)
  articleId: uuid,
  deviceId: uuid.optional(),            // bei Geräten mit Seriennummer Pflicht
  quantity: z.number().int().min(1).max(100).default(1),
  note: line(0, 300).default(''),
});

export async function integrationRoutes(app: FastifyInstance, opts: { pool: pg.Pool; crypto: VaultCrypto; targets: string[] }): Promise<void> {
  const { pool, crypto } = opts;

  // ---------------------------------------------------------------- Lager
  app.get('/api/integration/stock', async () => {
    const { rows } = await pool.query(
      `SELECT a.id, a.category, a.manufacturer, a.name, a.serialized, a.min_quantity,
              CASE WHEN a.serialized THEN (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status = 'stock') ELSE a.quantity END AS in_stock
         FROM stock_articles a ORDER BY a.category, lower(a.manufacturer), lower(a.name)`);
    return rows.map((r: { in_stock: number; min_quantity: number }) => ({ ...r, low: r.min_quantity > 0 && r.in_stock < r.min_quantity, empty: r.in_stock === 0 }));
  });

  app.get('/api/integration/stock/:id/devices', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const { rows } = await pool.query(
      `SELECT id, serial_no, asset_tag, warranty_until FROM stock_devices WHERE article_id = $1 AND status = 'stock' ORDER BY lower(serial_no)`, [id]);
    return rows;
  });

  app.post('/api/integration/stock/issue', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = issueBody.parse(req.body);
    const by = `portal:${b.actor || 'unbekannt'}`.slice(0, 120);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Wiederholung derselben Ticketposition → vorhandene Buchung zurückgeben
      const dup = await client.query('SELECT id, kind, quantity, serial_no FROM stock_movements WHERE external_ref = $1', [b.ref]);
      if (dup.rows[0]) { await client.query('ROLLBACK'); return { duplicate: true, movement: dup.rows[0] }; }
      const { rows: arts } = await client.query<{ name: string; serialized: boolean; quantity: number }>(
        'SELECT name, serialized, quantity FROM stock_articles WHERE id = $1 FOR UPDATE', [b.articleId]);
      const a = arts[0];
      if (!a) throw notFound();
      let serial = '';
      if (a.serialized) {
        if (!b.deviceId) throw new HttpError(400, 'Für diesen Artikel muss ein Gerät (Seriennummer) gewählt werden', 'stock_device_required');
        const { rows: ds } = await client.query<{ status: string; serial_no: string }>(
          'SELECT status, serial_no FROM stock_devices WHERE id = $1 AND article_id = $2 FOR UPDATE', [b.deviceId, b.articleId]);
        const d = ds[0];
        if (!d) throw notFound();
        if (d.status !== 'stock') throw new HttpError(409, 'Das Gerät ist nicht mehr auf Lager', 'stock_status');
        serial = d.serial_no;
        await client.query(`UPDATE stock_devices SET status='issued', assigned_to=$2, assigned_at=now(), updated_by=$3, updated_at=now() WHERE id=$1`, [b.deviceId, b.person, by]);
      } else {
        if (a.quantity < b.quantity) throw new HttpError(409, `Nicht genug auf Lager (Bestand ${a.quantity})`, 'stock_insufficient');
        await client.query('UPDATE stock_articles SET quantity = quantity - $2, updated_by = $3, updated_at = now() WHERE id = $1', [b.articleId, b.quantity, by]);
      }
      const { rows: mv } = await client.query(
        `INSERT INTO stock_movements (article_id, device_id, article_name, serial_no, kind, quantity, person, ticket, note, created_by, external_ref)
         VALUES ($1,$2,$3,$4,'out',$5,$6,$7,$8,$9,$10) RETURNING id, kind, quantity, serial_no`,
        [b.articleId, a.serialized ? b.deviceId : null, a.name, serial, a.serialized ? -1 : -b.quantity, b.person, b.ticket, b.note, by, b.ref]);
      await client.query('COMMIT');
      await writeAudit(pool, req, { action: 'stock.integration.out', entityType: 'stock', entityId: b.deviceId ?? b.articleId,
        details: { name: a.name, serial, quantity: a.serialized ? 1 : b.quantity, person: b.person, ticket: b.ticket, actor: b.actor, ref: b.ref } });
      reply.code(201);
      return { duplicate: false, movement: mv[0] };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally { client.release(); }
  });

  // ---------------------------------------------------------------- Zertifikate (Pull durch das Ziel)
  const loadTarget = async (target: string) => {
    if (!opts.targets.includes(target)) throw notFound();
    const { rows } = await pool.query<{ vault_item_id: string; name: string; cert_sha256: string | null; cert_not_after: Date | null; updated_at: Date;
      enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer }>(
      `SELECT d.vault_item_id, v.name, v.cert_sha256, v.cert_not_after, v.updated_at, v.enc_key_id, v.enc_iv, v.enc_tag, v.enc_data
         FROM cert_deployments d JOIN vault_items v ON v.id = d.vault_item_id WHERE d.target = $1`, [target]);
    if (!rows[0]) throw new HttpError(404, 'Für dieses Ziel ist kein Zertifikat hinterlegt', 'deploy_none');
    return rows[0];
  };

  // Leichtgewichtig: nur Fingerabdruck und Ablauf – das Ziel holt das Paket nur bei Änderung
  app.get('/api/integration/certs/:target', async (req) => {
    const target = targetParam.parse((req.params as { target: string }).target);
    const r = await loadTarget(target);
    return { target, sha256: r.cert_sha256, notAfter: r.cert_not_after, name: r.name, updatedAt: r.updated_at };
  });

  app.post('/api/integration/certs/:target/fetch', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const target = targetParam.parse((req.params as { target: string }).target);
    const r = await loadTarget(target);
    const secret = await crypto.unseal(r.vault_item_id, { keyId: r.enc_key_id, iv: r.enc_iv, tag: r.enc_tag, data: r.enc_data });
    const chain = secret['certPem'] ?? '';
    const key = privateKeyPem(secret);
    if (!chain || !key) throw new HttpError(409, 'Zertifikat oder Schlüssel fehlt im Tresor-Eintrag', 'deploy_incomplete');
    // Zur Sicherheit vor der Ausgabe prüfen, dass Schlüssel und Zertifikat zusammenpassen
    const leaf = new X509Certificate(chain.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)![0]);
    const { createPrivateKey } = await import('node:crypto');
    if (!leaf.checkPrivateKey(createPrivateKey(key))) throw new HttpError(409, 'Schlüssel passt nicht zum Zertifikat', 'deploy_mismatch');
    await pool.query('UPDATE cert_deployments SET last_fetch_at = now(), last_fetch_sha256 = $2 WHERE target = $1', [target, leaf.fingerprint256]);
    await writeAudit(pool, req, { action: 'cert.deploy.fetch', entityType: 'vault', entityId: r.vault_item_id,
      details: { name: r.name, target, sha256: leaf.fingerprint256 } });
    return { target, sha256: leaf.fingerprint256, notAfter: new Date(leaf.validTo), certPem: chain, keyPem: key,
      checksum: createHash('sha256').update(chain + key).digest('hex') };
  });
}
