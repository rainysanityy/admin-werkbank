/**
 * Kopplung mit dem Service-Portal (standardmäßig AUS, INTEGRATION_ENABLED=1 schaltet sie ein).
 *
 *  - Zugang nur mit Dienstkonto-Token (Keycloak Client-Credentials, eigene azp und Realm-Rolle),
 *    nur auf /api/integration/*, im Proxy zusätzlich auf INTEGRATION_ALLOW_CIDR beschränkt.
 *  - Lager: Bestand lesen, Geräte/Mengen mit Ticketnummer ausbuchen (idempotent über "ref").
 *  - Fehlzeiten: Tage, an denen jemand nicht vor Ort ist, ohne Art oder Grund (Terminbuchung beim UHD).
 *  - Dienststellen: das Portal schickt seine Liste (Namen, Aktivstatus), nie Zuordnungen von Personen.
 *  - Zertifikate: Standard ist jetzt der Push durch die Werkbank (certRollout.ts). Die Abholung (Pull) bleibt für Ziele,
 *    die den Empfang nicht eingeschaltet haben.
 * Jeder Zugriff steht im Protokoll.
 */
import { createHash, X509Certificate } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { forbidden, HttpError, line, notFound, uuid } from '../util.js';
import type { VaultCrypto } from '../vaultCrypto.js';
import { privateKeyPem } from './shares.js';
import type { CertRollout } from '../certRollout.js';
import { registerSiteSync } from './sites.js';
import { AWAY_KINDS } from './teamCalendar.js';
import { canSeeItem, vaultNameCheck } from '../sites.js';
import { SITES_ON } from '../sitesSwitch.js';

const targetParam = z.string().regex(/^[a-z0-9-]{1,40}$/);

/** Admin-Seite (im Vault-Plugin registriert, Vault muss entsperrt sein): Zertifikat Zielen zuweisen, ausrollen, zurückrollen. */
export function registerDeployAdminRoutes(app: FastifyInstance, pool: pg.Pool, rollout: CertRollout): void {
  app.get('/api/vault/deploy-targets', async (req) => rollout.overview(await vaultNameCheck(pool, mustUser(req))));

  // Ein Ziel, das gerade ein Zertifikat einer anderen Dienststelle nutzt, ändern nur deren Admins
  const assertTargetSite = async (target: string, sub: string) => {
    const cur = (await pool.query<{ vault_item_id: string }>('SELECT vault_item_id FROM cert_deployments WHERE target = $1', [target])).rows[0];
    if (cur && !(await canSeeItem(pool, cur.vault_item_id, sub))) {
      throw new HttpError(403, `„${target}“ nutzt ein Zertifikat einer anderen Dienststelle. Ändern können es nur deren Admins.`, 'deploy_site');
    }
  };

  // Ziele eines Zertifikats festlegen; neu zugewiesene Push-Ziele werden sofort ausgerollt
  app.put('/api/vault/:id/deploy', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const { targets } = z.object({ targets: z.array(targetParam).max(20) }).strict().parse(req.body);
    const { rows } = await pool.query<{ name: string; kind: string; secret_fields: string[] }>('SELECT name, kind, secret_fields FROM vault_items WHERE id = $1', [id]);
    const item = rows[0];
    if (!item) throw notFound();
    const known = (await rollout.targets()).map((t) => t.name);
    const unknown = targets.find((t) => !known.includes(t));
    if (unknown) throw new HttpError(400, `Unbekanntes Ziel „${unknown}“`, 'deploy_target');
    if (targets.length) {
      if (item.kind !== 'tls') throw new HttpError(400, 'Nur TLS-Zertifikate lassen sich ausrollen', 'deploy_kind');
      if (!item.secret_fields.includes('p12') && !item.secret_fields.includes('privateKey')) {
        throw new HttpError(400, 'Zum Ausrollen wird der private Schlüssel gebraucht (.p12 oder Schlüssel)', 'deploy_no_key');
      }
    }
    for (const t of targets) await assertTargetSite(t, u.sub);
    const before = (await pool.query<{ target: string }>('SELECT target FROM cert_deployments WHERE vault_item_id = $1', [id])).rows.map((r) => r.target);
    const removed = before.filter((t) => !targets.includes(t));
    const added = targets.filter((t) => !before.includes(t));
    if (removed.length) await pool.query('DELETE FROM cert_deployments WHERE vault_item_id = $1 AND target = ANY($2::text[])', [id, removed]);
    const started: string[] = [];
    for (const t of added) {
      // Ein Ziel hat genau ein Zertifikat: ein bisher zugewiesenes wird ersetzt
      await rollout.assign(t, id, u.username);
      started.push(rollout.start(t, id, 'manual', u.username).id);
    }
    if (removed.length) await writeAudit(pool, req, { action: 'cert.deploy.unassign', entityType: 'vault', entityId: id, details: { name: item.name, targets: removed.join(',') } });
    if (added.length) await writeAudit(pool, req, { action: 'cert.deploy.assign', entityType: 'vault', entityId: id, details: { name: item.name, targets: added.join(',') } });
    return { ok: true, started: added, rollouts: started };
  });

  app.post('/api/vault/deploy/:target/retry', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const target = targetParam.parse((req.params as { target: string }).target);
    await assertTargetSite(target, mustUser(req).sub);
    const r = await rollout.retry(target, mustUser(req).username);
    await writeAudit(pool, req, { action: 'cert.rollout.retry', entityType: 'tls', entityId: target, details: { rollout: r.id } });
    reply.code(202);
    return { id: r.id };
  });

  app.post('/api/vault/deploy/:target/rollback', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const target = targetParam.parse((req.params as { target: string }).target);
    await assertTargetSite(target, mustUser(req).sub);
    const r = await rollout.rollback(target, mustUser(req).username, (itemId) => canSeeItem(pool, itemId, mustUser(req).sub));
    await writeAudit(pool, req, { action: 'cert.rollout.rollback', entityType: 'tls', entityId: target, details: { rollout: r.id, name: r.name } });
    reply.code(202);
    return { id: r.id, name: r.name };
  });
}

/** Übersicht für Einstellungen → Zertifikat (nur Admins, ohne Geheimnisse; Tresor muss dafür nicht entsperrt sein). */
export function registerRolloutOverview(app: FastifyInstance, pool: pg.Pool, rollout: CertRollout): void {
  app.get('/api/admin/cert-rollouts', async (req) => {
    if (mustUser(req).role !== 'admin') throw new HttpError(403, 'Nur für Admins', 'admin_only');
    return rollout.overview(await vaultNameCheck(pool, mustUser(req)));
  });
  // Verbindung zum Portal prüfen (ohne Zertifikat, ohne Vault)
  app.post('/api/admin/cert-rollouts/portal/check', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    if (mustUser(req).role !== 'admin') throw new HttpError(403, 'Nur für Admins', 'admin_only');
    return { steps: await rollout.checkPortal() };
  });
}

const issueBody = z.object({
  ref: line(1, 120),                    // eindeutig je Ticketposition, z. B. "SR-2026-0142:1"
  ticket: line(1, 60),
  person: line(1, 160),                 // wer das Gerät bekommt
  personSub: z.string().regex(/^[A-Za-z0-9._:@-]{1,64}$/).optional(),   // Keycloak-ID, wenn es die anfragende Person des Tickets ist
  personUsername: line(0, 120).default(''),
  actor: line(0, 120).default(''),      // wer im Portal gebucht hat (Anmeldename)
  articleId: uuid,
  deviceId: uuid.optional(),            // bei Geräten mit Seriennummer Pflicht
  quantity: z.number().int().min(1).max(100).default(1),
  note: line(0, 300).default(''),
  siteId: uuid.optional(),              // Dienststelle des Tickets (Kennung im Portal); passt der Artikel nicht dazu, wird nicht gebucht
});

export async function integrationRoutes(app: FastifyInstance, opts: { pool: pg.Pool; crypto: VaultCrypto; targets: string[]; rollout?: CertRollout }): Promise<void> {
  const { pool, crypto } = opts;
  // Nur das Dienstkonto
  app.addHook('onRequest', async (req) => { if (req.user?.role !== 'integration') throw forbidden(); });

  registerSiteSync(app, pool);

  // ---------------------------------------------------------------- Lager
  // siteId = Kennung der Dienststelle im Portal. Ohne siteId wie vor der Einführung der Dienststellen: alles, sobald das Portal
  // seine Liste geschickt hat aber ohne die reinen Werkbank-Dienststellen (die gehen das Portal nichts an). Sind Dienststellen ausgeschaltet, ohne siteId immer alles.
  const portalSite = async (siteId: string | undefined): Promise<string | null> => {
    if (!siteId) return null;
    const r = (await pool.query<{ id: string }>('SELECT id FROM sites WHERE portal_id = $1', [siteId])).rows[0];
    if (!r) throw new HttpError(404, 'Diese Dienststelle kennt die Werkbank noch nicht', 'site_unknown');
    return r.id;
  };
  const KNOWN = !SITES_ON ? '(SELECT id FROM sites)' : `(SELECT id FROM sites WHERE portal_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM sites WHERE portal_id IS NOT NULL))`;
  const siteQuery = z.object({ siteId: uuid.optional() });

  app.get('/api/integration/stock', async (req) => {
    const site = await portalSite(siteQuery.parse(req.query).siteId);
    const { rows } = await pool.query(
      `SELECT a.id, a.category, a.manufacturer, a.name, a.serialized, a.min_quantity,
              CASE WHEN a.serialized THEN (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status = 'stock') ELSE a.quantity END AS in_stock,
              s.portal_id AS "siteId"
         FROM stock_articles a JOIN sites s ON s.id = a.site_id WHERE ($1::uuid IS NULL OR a.site_id = $1) AND a.site_id IN ${KNOWN}
        ORDER BY a.category, lower(a.manufacturer), lower(a.name)`, [site]);
    return rows.map((r: { in_stock: number; min_quantity: number }) => ({ ...r, low: r.min_quantity > 0 && r.in_stock < r.min_quantity, empty: r.in_stock === 0 }));
  });

  app.get('/api/integration/stock/:id/devices', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const site = await portalSite(siteQuery.parse(req.query).siteId);
    const { rows } = await pool.query(
      `SELECT id, serial_no, ''::text AS asset_tag, NULL::date AS warranty_until FROM stock_devices WHERE article_id = $1 AND status = 'stock'
          AND article_id IN (SELECT id FROM stock_articles WHERE ($2::uuid IS NULL OR site_id = $2) AND site_id IN ${KNOWN}) ORDER BY lower(serial_no)`, [id, site]);
    return rows;
  });

  app.post('/api/integration/stock/issue', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = issueBody.parse(req.body);
    const by = `portal:${b.actor || 'unbekannt'}`.slice(0, 120);
    const site = await portalSite(b.siteId);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Wiederholung derselben Ticketposition → vorhandene Buchung zurückgeben
      const dup = await client.query('SELECT id, kind, quantity, serial_no FROM stock_movements WHERE external_ref = $1', [b.ref]);
      if (dup.rows[0]) { await client.query('ROLLBACK'); return { duplicate: true, movement: dup.rows[0] }; }
      const { rows: arts } = await client.query<{ name: string; serialized: boolean; quantity: number; site_id: string }>(
        `SELECT name, serialized, quantity, site_id FROM stock_articles WHERE id = $1 AND site_id IN ${KNOWN} FOR UPDATE`, [b.articleId]);
      const a = arts[0];
      if (!a) throw notFound();
      if (site && a.site_id !== site) throw new HttpError(409, 'Dieser Artikel gehört zum Lager einer anderen Dienststelle', 'stock_site');
      let serial = '';
      if (a.serialized) {
        if (!b.deviceId) throw new HttpError(400, 'Für diesen Artikel muss ein Gerät (Seriennummer) gewählt werden', 'stock_device_required');
        const { rows: ds } = await client.query<{ status: string; serial_no: string }>(
          'SELECT status, serial_no FROM stock_devices WHERE id = $1 AND article_id = $2 FOR UPDATE', [b.deviceId, b.articleId]);
        const d = ds[0];
        if (!d) throw notFound();
        if (d.status !== 'stock') throw new HttpError(409, 'Das Gerät ist nicht mehr auf Lager', 'stock_status');
        serial = d.serial_no;
        await client.query(`UPDATE stock_devices SET status='issued', assigned_to=$2, assigned_sub=$3, assigned_username=$4, assigned_ticket=$5, assigned_at=now(), updated_by=$6, updated_at=now() WHERE id=$1`,
          [b.deviceId, b.person, b.personSub ?? null, b.personUsername, b.ticket, by]);
      } else {
        if (a.quantity < b.quantity) throw new HttpError(409, `Nicht genug auf Lager (Bestand ${a.quantity})`, 'stock_insufficient');
        await client.query('UPDATE stock_articles SET quantity = quantity - $2, updated_by = $3, updated_at = now() WHERE id = $1', [b.articleId, b.quantity, by]);
      }
      const { rows: mv } = await client.query(
        `INSERT INTO stock_movements (article_id, device_id, article_name, serial_no, kind, quantity, person, person_sub, ticket, note, created_by, external_ref, site_id)
         VALUES ($1,$2,$3,$4,'out',$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, kind, quantity, serial_no`,
        [b.articleId, a.serialized ? b.deviceId : null, a.name, serial, a.serialized ? -1 : -b.quantity, b.person, b.personSub ?? null, b.ticket, b.note, by, b.ref, a.site_id]);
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

  // Für die Ticketansicht im Portal: was zu diesem Ticket ausgegeben wurde und was die anfragende Person noch hat
  app.get('/api/integration/stock/issued', async (req) => {
    const q = z.object({ ticket: line(1, 60), sub: z.string().regex(/^[A-Za-z0-9._:@-]{1,64}$/).optional(), siteId: uuid.optional() }).parse(req.query);
    const site = await portalSite(q.siteId);
    const t = q.ticket.toLowerCase();
    const ticket = (await pool.query(
      `SELECT m.created_at, m.kind, m.article_name, m.serial_no, abs(m.quantity)::int AS quantity, m.person,
              CASE WHEN m.device_id IS NULL THEN NULL ELSE d.status END AS status_now,
              (d.status = 'issued' AND lower(d.assigned_ticket) = $1) AS still_out
         FROM stock_movements m LEFT JOIN stock_devices d ON d.id = m.device_id
        WHERE lower(m.ticket) = $1 AND m.kind IN ('out','return') AND ($2::uuid IS NULL OR m.site_id = $2) AND m.site_id IN ${KNOWN}
        ORDER BY m.created_at DESC, m.id DESC LIMIT 100`, [t, site])).rows;
    const person = q.sub ? [
      ...(await pool.query(`SELECT 'device' AS type, a.name AS article_name, a.manufacturer, d.serial_no, d.assigned_at AS since, d.assigned_ticket AS ticket
           FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id WHERE d.status = 'issued' AND d.assigned_sub = $1
            AND ($2::uuid IS NULL OR a.site_id = $2) AND a.site_id IN ${KNOWN} ORDER BY d.assigned_at DESC`, [q.sub, site])).rows,
      ...(await pool.query(`SELECT 'transponder' AS type, 'Transponder ' || number AS article_name, '' AS manufacturer, number AS serial_no, issued_at AS since, ticket
           FROM transponders WHERE status IN ('issued','lost') AND holder_sub = $1 AND ($2::uuid IS NULL OR site_id = $2) AND site_id IN ${KNOWN} ORDER BY lower(number)`, [q.sub, site])).rows,
    ] : [];
    return { ticket, person };
  });

  // ---------------------------------------------------------------- Fehlzeiten für die Terminbuchung im Portal
  // Nur, wer an welchen Tagen nicht vor Ort ist (abwesend oder mobil). Art, Bezeichnung, Vertretung und Bemerkung bleiben hier,
  // der Name geht nur mit, wenn der Eintrag kein Konto hat (sonst könnte das Portal ihn niemandem zuordnen).
  app.get('/api/integration/absences', async (req) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), 'Ungültiges Datum');
    const q = z.object({ from: day, to: day, siteId: uuid.optional() }).strict().parse(req.query);
    const days = (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000;
    if (days < 0 || days > 120) throw new HttpError(400, 'Zeitraum höchstens 120 Tage.', 'cal_range');
    const site = await portalSite(q.siteId);
    const { rows } = await pool.query(
      `SELECT DISTINCT person_sub AS sub, CASE WHEN person_sub IS NULL THEN person_name ELSE '' END AS name,
              to_char(greatest(start_date, $1::date), 'YYYY-MM-DD') AS "from", to_char(least(end_date, $2::date), 'YYYY-MM-DD') AS "to"
         FROM team_calendar_all($1::date, $2::date, (SELECT coalesce(array_agg(id), '{}') FROM sites WHERE ($3::uuid IS NULL OR id = $3) AND id IN ${KNOWN}))
        WHERE kind = ANY($4) OR (kind = 'freitext' AND away) ORDER BY 3, 1, 2`, [q.from, q.to, site, [...AWAY_KINDS, 'mobil']]);
    return rows;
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
    if (!chain || !key) throw new HttpError(409, 'Zertifikat oder Schlüssel fehlt im Vault-Eintrag', 'deploy_incomplete');
    // Zur Sicherheit vor der Ausgabe prüfen, dass Schlüssel und Zertifikat zusammenpassen
    const leaf = new X509Certificate(chain.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)![0]);
    const { createPrivateKey } = await import('node:crypto');
    if (!leaf.checkPrivateKey(createPrivateKey(key))) throw new HttpError(409, 'Schlüssel passt nicht zum Zertifikat', 'deploy_mismatch');
    await pool.query('UPDATE cert_deployments SET last_fetch_at = now(), last_fetch_sha256 = $2 WHERE target = $1', [target, leaf.fingerprint256]);
    await opts.rollout?.markFetched(target, leaf.fingerprint256);
    await writeAudit(pool, req, { action: 'cert.deploy.fetch', entityType: 'vault', entityId: r.vault_item_id,
      details: { name: r.name, target, sha256: leaf.fingerprint256 } });
    return { target, sha256: leaf.fingerprint256, notAfter: new Date(leaf.validTo), certPem: chain, keyPem: key,
      checksum: createHash('sha256').update(chain + key).digest('hex') };
  });
}
