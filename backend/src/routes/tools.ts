import { X509Certificate } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { buildCsv, csvFileName, DEFAULT_CSV_SETTINGS, parseAddressCsv, type CsvSettings } from '../csvTool.js';
import { HttpError, uuid } from '../util.js';

const settingsBody = z.object({
  fields: z.array(z.string().max(100).regex(/^[^;\r\n"]*$/, 'Felder dürfen kein Semikolon, Anführungszeichen oder Zeilenumbruch enthalten')).min(1).max(20),
  delimiter: z.literal(';').default(';'),
  lineEnding: z.enum(['crlf', 'lf']).default('crlf'),
});

async function getSettings(pool: pg.Pool): Promise<CsvSettings> {
  const { rows } = await pool.query<{ value: CsvSettings }>("SELECT value FROM tool_settings WHERE key = 'csv.settings'");
  return rows[0]?.value ?? DEFAULT_CSV_SETTINGS;
}

export async function toolRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;

  app.get('/api/tools/csv', async () => {
    const [addresses, settings] = await Promise.all([
      pool.query('SELECT id, name, email FROM csv_addresses ORDER BY lower(name)'),
      getSettings(pool),
    ]);
    return { addresses: addresses.rows, settings, configured: settings.fields.length > 0 };
  });

  app.put('/api/tools/csv/settings', async (req) => {
    const b = settingsBody.parse(req.body);
    await pool.query(
      `INSERT INTO tool_settings (key, value, updated_by) VALUES ('csv.settings', $1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(b), req.user!.username]);
    // Feldinhalte nicht protokollieren (können ein Kennwort enthalten)
    await writeAudit(pool, req, { action: 'tool.csv.settings', entityType: 'tool', entityId: 'csv', details: { fieldCount: b.fields.length, lineEnding: b.lineEnding } });
    return { ok: true };
  });

  app.post('/api/tools/csv/import', { bodyLimit: 512 * 1024 }, async (req) => {
    const b = z.object({ csv: z.string().min(1).max(500 * 1024), mode: z.enum(['merge', 'replace']).default('merge') }).parse(req.body);
    let parsed: ReturnType<typeof parseAddressCsv>;
    try { parsed = parseAddressCsv(b.csv); } catch (e) { throw new HttpError(400, (e as Error).message, 'csv_invalid'); }
    if (parsed.rows.length === 0) throw new HttpError(400, 'Keine gültigen Zeilen gefunden', 'csv_empty');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (b.mode === 'replace') await client.query('DELETE FROM csv_addresses');
      for (const r of parsed.rows) {
        await client.query(
          `INSERT INTO csv_addresses (name, email) VALUES ($1, $2)
           ON CONFLICT (lower(email)) DO UPDATE SET name = EXCLUDED.name`, [r.name, r.email]);
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    await writeAudit(pool, req, { action: 'tool.csv.import', entityType: 'tool', entityId: 'csv', details: { imported: parsed.rows.length, skipped: parsed.skipped, mode: b.mode } });
    return { imported: parsed.rows.length, skipped: parsed.skipped };
  });

  app.post('/api/tools/csv/export', async (req, reply) => {
    const b = z.object({ ids: z.array(uuid).min(1).max(1000) }).parse(req.body);
    const settings = await getSettings(pool);
    if (settings.fields.length === 0) throw new HttpError(409, 'Die festen Felder sind noch nicht eingestellt', 'csv_unconfigured');
    const { rows } = await pool.query<{ email: string }>('SELECT email FROM csv_addresses WHERE id = ANY($1::uuid[]) ORDER BY lower(name)', [b.ids]);
    const name = csvFileName();
    await writeAudit(pool, req, { action: 'tool.csv.export', entityType: 'tool', entityId: 'csv', details: { name: 'CSV-Ersteller', count: rows.length, file: name } });
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${name}"`);
    return buildCsv(rows.map((r) => r.email), settings); // UTF-8 ohne BOM
  });

  // Zertifikat(e) auslesen – nur öffentliche Daten; private Schlüssel werden abgewiesen
  app.post('/api/tools/x509', async (req) => {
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
