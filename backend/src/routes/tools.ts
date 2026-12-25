import { X509Certificate } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { buildCsv, csvFileName, DEFAULT_CSV_SETTINGS, parseAddressCsv, type CsvSettings } from '../csvTool.js';
import { HttpError, uuid } from '../util.js';
import type { VaultCrypto } from '../vaultCrypto.js';
import { GRANTABLE_ROLES, requireAdmin, TOOL_CATALOG, TOOL_IDS, ToolAccess, type GrantRole } from '../toolAccess.js';
import { SITE_TOOLS } from '../siteGate.js';
import { assignedSites, oneSite } from '../sites.js';
import { mustUser } from '../auth.js';
import { sameSite } from '../sitesSwitch.js';

const settingsBody = z.object({
  fields: z.array(z.string().max(100).regex(/^[^;\r\n"]*$/, 'Felder dürfen kein Semikolon, Anführungszeichen oder Zeilenumbruch enthalten')).min(1).max(20),
  delimiter: z.literal(';').default(';'),
  lineEnding: z.enum(['crlf', 'lf']).default('crlf'),
});

/** Gespeicherte Form: Zeilenende im Klartext, die festen Felder (enthalten u. a. ein Sperrkennwort) verschlüsselt wie Vault-Einträge. */
interface StoredSettings { lineEnding: CsvSettings['lineEnding']; delimiter: ';'; sealed?: { keyId: string; iv: string; tag: string; data: string }; fields?: string[] }
/** Feste Felder je Dienststelle. Die Haupt-Dienststelle behält den bisherigen Schlüssel; er geht in die Verschlüsselung ein. */
const settingsKey = async (pool: pg.Pool, site: string) =>
  ((await pool.query('SELECT 1 FROM sites WHERE id = $1 AND is_main', [site])).rowCount ? 'csv.settings' : `csv.settings.${site}`);

async function getSettings(pool: pg.Pool, crypto: VaultCrypto, key: string): Promise<CsvSettings> {
  const { rows } = await pool.query<{ value: StoredSettings }>('SELECT value FROM tool_settings WHERE key = $1', [key]);
  const v = rows[0]?.value;
  if (!v) return DEFAULT_CSV_SETTINGS;
  let fields: string[] = v.fields ?? []; // Altbestand (unverschlüsselt)
  if (v.sealed) {
    const secret = await crypto.unseal(`tool:${key}`, { keyId: v.sealed.keyId, iv: Buffer.from(v.sealed.iv, 'base64'), tag: Buffer.from(v.sealed.tag, 'base64'), data: Buffer.from(v.sealed.data, 'base64') });
    fields = JSON.parse(secret['fields'] ?? '[]') as string[];
  }
  return { fields, delimiter: ';', lineEnding: v.lineEnding };
}

export async function toolRoutes(app: FastifyInstance, opts: { pool: pg.Pool; crypto: VaultCrypto; access?: ToolAccess }): Promise<void> {
  const { pool, crypto } = opts;
  const access = opts.access ?? new ToolAccess(pool);
  const csv = { preHandler: access.require('csv-ersteller') };

  // Für alle Rollen: welche Werkzeuge darf ich?
  app.get('/api/tools/access', async (req) => {
    const u = mustUser(req);
    return { role: u.role, tools: (await access.allowedFor(u.role)).filter((t) => u.main || (SITE_TOOLS as string[]).includes(t)) };
  });

  // Nur Admins: Freigaben je Rolle ansehen und setzen
  app.get('/api/tools/permissions', { preHandler: requireAdmin }, async () => {
    const { rows } = await pool.query<{ tool: string; role: GrantRole; granted_by: string; granted_at: string }>(
      'SELECT tool, role, granted_by, granted_at FROM tool_grants ORDER BY tool, role');
    return { tools: TOOL_CATALOG, roles: GRANTABLE_ROLES, grants: rows.filter((r) => (TOOL_IDS as string[]).includes(r.tool)) };
  });

  app.put('/api/tools/permissions', { preHandler: requireAdmin, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const b = z.object({ grants: z.array(z.object({ tool: z.enum(TOOL_IDS as [string, ...string[]]), role: z.enum(GRANTABLE_ROLES) })).max(TOOL_IDS.length * GRANTABLE_ROLES.length) }).parse(req.body);
    const want = new Set(b.grants.map((g) => `${g.tool}|${g.role}`));
    const client = await pool.connect();
    let added: string[] = [], removed: string[] = [];
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(424250)'); // gleichzeitiges Speichern serialisieren
      const have = new Set((await client.query<{ k: string }>("SELECT tool || '|' || role AS k FROM tool_grants")).rows.map((r) => r.k));
      added = [...want].filter((k) => !have.has(k));
      removed = [...have].filter((k) => !want.has(k));
      for (const k of removed) { const [tool, role] = k.split('|'); await client.query('DELETE FROM tool_grants WHERE tool = $1 AND role = $2', [tool, role]); }
      for (const k of added) { const [tool, role] = k.split('|'); await client.query('INSERT INTO tool_grants (tool, role, granted_by) VALUES ($1,$2,$3)', [tool, role, mustUser(req).username]); }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    access.invalidate();
    if (added.length || removed.length) {
      await writeAudit(pool, req, { action: 'tool.permissions', entityType: 'tool', entityId: 'permissions', details: { added: added.join(', '), removed: removed.join(', ') } });
    }
    return { ok: true, added, removed };
  });

  app.get('/api/tools/csv', csv, async (req) => {
    // Die festen Felder (enthalten u. a. ein Sperrkennwort) sehen nur Admins; andere Rollen können nur erzeugen
    // und auch die nur an der eigenen Dienststelle, wie Einträge im Vault
    const u = mustUser(req);
    const site = await oneSite(pool, req);
    const canUse = (await assignedSites(pool, u)).some((s) => s.id === site);
    const admin = u.role === 'admin' && canUse;
    const addresses = await pool.query(`SELECT id, name, email FROM csv_addresses WHERE ${sameSite('site_id', '$1::uuid')} ORDER BY lower(name)`, [site]);
    try {
      const settings = await getSettings(pool, crypto, await settingsKey(pool, site));
      const shown = admin ? settings : { ...settings, fields: settings.fields.map(() => '••••') };
      return { addresses: addresses.rows, settings: shown, configured: settings.fields.length > 0, locked: false, canEdit: admin, canUse };
    } catch (err) {
      // Vault versiegelt/nicht erreichbar: Adressliste trotzdem zeigen, Export sperren
      if (!(err instanceof HttpError) || err.statusCode !== 503) throw err;
      return { addresses: addresses.rows, settings: { ...DEFAULT_CSV_SETTINGS }, configured: false, locked: true, lockedMessage: err.message, canEdit: admin, canUse };
    }
  });

  const storeSettings = async (b: CsvSettings, key: string): Promise<StoredSettings> => {
    const sealed = await crypto.seal(`tool:${key}`, { fields: JSON.stringify(b.fields) });
    return { delimiter: ';', lineEnding: b.lineEnding, sealed: { keyId: sealed.keyId, iv: sealed.iv.toString('base64'), tag: sealed.tag.toString('base64'), data: sealed.data.toString('base64') } };
  };

  app.put('/api/tools/csv/settings', { preHandler: requireAdmin }, async (req) => {
    const b = settingsBody.parse(req.body);
    const siteId = await oneSite(pool, req);
    const key = await settingsKey(pool, siteId);
    await pool.query(
      `INSERT INTO tool_settings (key, value, updated_by) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [key, JSON.stringify(await storeSettings(b, key)), req.user!.username]);
    // Feldinhalte nicht protokollieren (können ein Kennwort enthalten)
    await writeAudit(pool, req, { action: 'tool.csv.settings', entityType: 'tool', entityId: 'csv', siteId, details: { fieldCount: b.fields.length, lineEnding: b.lineEnding } });
    return { ok: true };
  });

  app.post('/api/tools/csv/import', { bodyLimit: 512 * 1024, ...csv }, async (req) => {
    const b = z.object({ csv: z.string().min(1).max(500 * 1024), mode: z.enum(['merge', 'replace']).default('merge') }).parse(req.body);
    const siteId = await oneSite(pool, req);
    let parsed: ReturnType<typeof parseAddressCsv>;
    try { parsed = parseAddressCsv(b.csv); } catch (e) { throw new HttpError(400, (e as Error).message, 'csv_invalid'); }
    if (parsed.rows.length === 0) throw new HttpError(400, 'Keine gültigen Zeilen gefunden', 'csv_empty');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (b.mode === 'replace') await client.query(`DELETE FROM csv_addresses WHERE ${sameSite('site_id', '$1::uuid')}`, [siteId]);
      for (const r of parsed.rows) {
        await client.query(
          `INSERT INTO csv_addresses (name, email, site_id) VALUES ($1, $2, $3)
           ON CONFLICT (site_id, lower(email)) DO UPDATE SET name = EXCLUDED.name`, [r.name, r.email, siteId]);
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    await writeAudit(pool, req, { action: 'tool.csv.import', entityType: 'tool', entityId: 'csv', siteId, details: { imported: parsed.rows.length, skipped: parsed.skipped, mode: b.mode } });
    return { imported: parsed.rows.length, skipped: parsed.skipped };
  });

  app.post('/api/tools/csv/export', csv, async (req, reply) => {
    const b = z.object({ ids: z.array(uuid).min(1).max(1000) }).parse(req.body);
    const siteId = await oneSite(pool, req);
    const settings = await getSettings(pool, crypto, await settingsKey(pool, siteId));
    if (settings.fields.length === 0) throw new HttpError(409, 'Die festen Felder sind noch nicht eingestellt', 'csv_unconfigured');
    const { rows } = await pool.query<{ email: string }>(`SELECT email FROM csv_addresses WHERE id = ANY($1::uuid[]) AND ${sameSite('site_id', '$2::uuid')} ORDER BY lower(name)`, [b.ids, siteId]);
    const name = csvFileName();
    await writeAudit(pool, req, { action: 'tool.csv.export', entityType: 'tool', entityId: 'csv', siteId, details: { name: 'CSV-Ersteller', count: rows.length, file: name } });
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${name}"`);
    return buildCsv(rows.map((r) => r.email), settings); // UTF-8 ohne BOM
  });

  // Zertifikat(e) auslesen – nur öffentliche Daten; private Schlüssel werden abgewiesen
  app.post('/api/tools/x509', { preHandler: access.require('zertifikat') }, async (req) => {
    const b = z.object({ pem: z.string().min(1).max(64 * 1024) }).parse(req.body);
    if (/PRIVATE KEY/.test(b.pem)) throw new HttpError(400, 'Bitte keine privaten Schlüssel einfügen', 'private_key');
    const blocks = b.pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    if (!blocks.length) throw new HttpError(400, 'Kein PEM-Zertifikat gefunden', 'cert_invalid');
    const now = Date.now();
    try {
      return {
        certs: blocks.slice(0, 10).map((pem) => {
          const c = new X509Certificate(pem);
          const pk = c.publicKey;
          const d = pk.asymmetricKeyDetails ?? {};
          return {
            subject: c.subject.replace(/\n/g, ', '), issuer: c.issuer.replace(/\n/g, ', '), subjectAltName: c.subjectAltName ?? null,
            serialNumber: c.serialNumber, validFrom: new Date(c.validFrom).toISOString(), validTo: new Date(c.validTo).toISOString(),
            daysRemaining: Math.floor((new Date(c.validTo).getTime() - now) / 86_400_000), fingerprint256: c.fingerprint256,
            key: pk.asymmetricKeyType === 'rsa' ? `RSA ${d.modulusLength} bit` : pk.asymmetricKeyType === 'ec' ? `ECDSA ${d.namedCurve}` : String(pk.asymmetricKeyType),
            selfSigned: c.checkIssued(c), keyUsage: c.keyUsage ?? null, ca: c.ca,
          };
        }),
      };
    } catch { throw new HttpError(400, 'Zertifikat ist beschädigt', 'cert_invalid'); }
  });
}
