/**
 * Lager (User-Help-Desk): Artikel, Geräte mit Seriennummer, Buchungen.
 * Zugriff: Rollen mit Lager-Freigabe, jeweils nur auf die eigenen Dienststellen (sites.ts). Jede Buchung steht im Lagerjournal und im Protokoll.
 */
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { siteForNew, siteScope } from '../sites.js';
import { conflict, HttpError, line, notFound, text, uuid } from '../util.js';

export const CATEGORIES = ['laptop', 'desktop', 'monitor', 'dock', 'keyboard', 'mouse', 'headset', 'phone', 'tablet', 'cable', 'printer', 'other'] as const;

/** Lagerort genau: Lagerort (z. B. Gebäude/Lager), Raum, Regal, Fach */
/** Buchungen mit Unterschrift (PNG als Data-URL, bis 280.000 Zeichen); gleiche Grenze im Proxy beachten */
export const SIGNATURE_BODY = 320 * 1024;

const placeFields = {
  location: line(0, 120).default(''),
  room: line(0, 60).default(''),
  shelf: line(0, 60).default(''),
  bin: line(0, 60).default(''),
};
const articleBody = z.object({
  category: z.enum(CATEGORIES),
  name: line(1, 160),
  manufacturer: line(0, 120).default(''),
  serialized: z.boolean().default(false),
  min_quantity: z.number().int().min(0).max(100_000).default(0),
  ...placeFields,
  notes: text(0, 2000).default(''),
});

const deviceBody = z.object({
  serial_no: line(1, 120),
  ...placeFields,
  notes: text(0, 2000).default(''),
});

/** Unterschrift als PNG-Data-URL (Unterschriftenfeld im Browser), max. 200 KB */
const handoverSchema = z.object({
  signer_name: line(2, 160),
  signature: z.string().max(280_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/, 'Unterschrift fehlt oder ist ungültig'),
}).optional();
/** Person: Name (Pflicht bei Ausgabe), optional verknüpft mit dem Keycloak-Konto (sub + Anmeldename) */
export const personFields = {
  person: line(0, 160).default(''),
  person_sub: z.string().trim().regex(/^[A-Za-z0-9._:@-]{1,64}$/, 'Ungültige Konto-ID').optional(),
  person_username: line(0, 120).default(''),
};
const bookingMeta = { ...personFields, ticket: line(0, 60).default(''), note: line(0, 500).default(''), handover: handoverSchema };

export function decodeSignature(dataUrl: string): Buffer {
  const png = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (png.length < 100 || png.length > 204_800 || !png.subarray(0, 8).equals(magic)) throw new HttpError(400, 'Unterschrift ist kein gültiges Bild', 'stock_signature');
  return png;
}

/** Erklärungstext des Übernahmeprotokolls (wird mit der Unterschrift gespeichert und gehasht). */
export function handoverStatement(o: { direction: 'out' | 'return'; signer: string; item: string; serial?: string; asset?: string; quantity: number; ticket: string; at: Date }): string {
  const when = o.at.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });
  const what = `${o.quantity > 1 ? `${o.quantity} × ` : ''}${o.item}${o.serial ? `, Seriennummer ${o.serial}` : ''}${o.asset ? `, Inventarnummer ${o.asset}` : ''}`;
  return o.direction === 'out'
    ? `Ich, ${o.signer}, bestätige, am ${when} Uhr folgendes Betriebsmittel erhalten zu haben: ${what}.${o.ticket ? ` Vorgang ${o.ticket}.` : ''} Ich verpflichte mich, es sorgfältig zu behandeln, nur dienstlich zu nutzen und bei Verlust oder Defekt sofort die IT zu informieren.`
    : `Ich, ${o.signer}, bestätige, am ${when} Uhr folgendes Betriebsmittel zurückgegeben zu haben: ${what}.${o.ticket ? ` Vorgang ${o.ticket}.` : ''}`;
}

async function saveHandover(c: pg.PoolClient, o: { movementId: string; direction: 'out' | 'return'; signer: string; signature: string; statement: string; by: string }): Promise<string> {
  const png = decodeSignature(o.signature);
  const sha = createHash('sha256').update(o.statement, 'utf8').update(png).digest('hex');
  const r = await c.query<{ id: string }>(
    `INSERT INTO stock_handovers (movement_id, direction, signer_name, statement, signature_png, sha256, witnessed_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [o.movementId, o.direction, o.signer, o.statement, png, sha, o.by]);
  return r.rows[0]!.id;
}

/**
 * Prognose: Verbrauch je Tag aus Ausgaben minus Rücknahmen, gewichtet (letzte 30 Tage doppelt so stark wie Tag 31–120).
 * Bei weniger als 2 Ausgaben im Zeitraum keine Prognose.
 */
export function forecast(o: { available: number; min: number; used30: number; used120: number; outs: number; now?: Date }) {
  const now = o.now ?? new Date();
  if (o.outs < 2 || o.used120 <= 0) return { perWeek: 0, daysLeft: null, emptyOn: null, belowMinOn: null, confidence: 'none' as const };
  const rateOld = Math.max(0, o.used120 - o.used30) / 90;
  const rate30 = Math.max(0, o.used30) / 30;
  const rate = (2 * rate30 + rateOld) / 3;
  if (rate <= 0) return { perWeek: 0, daysLeft: null, emptyOn: null, belowMinOn: null, confidence: 'low' as const };
  const day = (d: number) => new Date(now.getTime() + Math.ceil(d) * 86_400_000).toISOString().slice(0, 10);
  const daysLeft = Math.max(0, o.available / rate);
  const toMin = Math.max(0, (o.available - o.min) / rate);
  return {
    perWeek: Math.round(rate * 7 * 10) / 10,
    daysLeft: Math.floor(daysLeft),
    emptyOn: day(daysLeft),
    belowMinOn: o.min > 0 ? day(toMin) : null,
    confidence: (o.outs >= 8 ? 'high' : o.outs >= 4 ? 'medium' : 'low') as 'high' | 'medium' | 'low',
  };
}

export const FORECAST_SQL = `
  SELECT a.id, a.site_id, a.name, a.manufacturer, a.category, a.min_quantity,
         CASE WHEN a.serialized THEN (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status = 'stock') ELSE a.quantity END AS available,
         coalesce(sum(CASE WHEN m.created_at > now() - interval '30 days' THEN
           CASE m.kind WHEN 'out' THEN -m.quantity WHEN 'return' THEN -m.quantity ELSE 0 END END), 0)::int AS used30,
         coalesce(sum(CASE m.kind WHEN 'out' THEN -m.quantity WHEN 'return' THEN -m.quantity ELSE 0 END), 0)::int AS used120,
         count(*) FILTER (WHERE m.kind = 'out')::int AS outs
    FROM stock_articles a
    LEFT JOIN stock_movements m ON m.article_id = a.id AND m.created_at > now() - interval '120 days' AND m.kind IN ('out','return')
   GROUP BY a.id`;

const bookBody = z.object({
  kind: z.enum(['in', 'out', 'correct']),
  quantity: z.number().int().min(-100_000).max(100_000),
  ...bookingMeta,
});

const moveBody = z.object({
  kind: z.enum(['out', 'return', 'repair', 'retire']),
  ...bookingMeta,
});

/** Neuer Gerätestatus je Buchungsart; null = nicht erlaubt */
export function nextDeviceStatus(current: string, kind: 'out' | 'return' | 'repair' | 'retire'): string | null {
  if (current === 'retired') return null;
  switch (kind) {
    case 'out': return current === 'stock' ? 'issued' : null;
    case 'return': return current === 'issued' || current === 'repair' ? 'stock' : null;
    case 'repair': return current === 'stock' || current === 'issued' ? 'repair' : null;
    case 'retire': return current === 'stock' || current === 'repair' ? 'retired' : null;
  }
}

/** Mengenänderung bei Zubehör: Eingang +, Ausgabe −, Korrektur ± */
export function quantityDelta(kind: 'in' | 'out' | 'correct', quantity: number): number {
  if (kind === 'correct') return quantity;
  if (quantity <= 0) throw new HttpError(400, 'Die Menge muss größer als 0 sein', 'stock_quantity');
  return kind === 'in' ? quantity : -quantity;
}

const ARTICLE_SQL = `SELECT a.*, (SELECT s.name FROM sites s WHERE s.id = a.site_id) AS site_name,
    CASE WHEN a.serialized THEN (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status = 'stock') ELSE a.quantity END AS in_stock,
    (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status = 'issued') AS issued,
    (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status = 'repair') AS repair,
    (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status <> 'retired') AS devices
  FROM stock_articles a`;

export const DEVICE_SQL = `SELECT d.id, d.article_id, d.serial_no, d.status, d.assigned_to, d.assigned_sub, d.assigned_username, d.assigned_ticket, d.assigned_at, d.location, d.room, d.shelf, d.bin, d.notes,
    d.created_by, d.created_at, d.updated_by, d.updated_at, a.name AS article_name, a.category, a.manufacturer,
    a.site_id, (SELECT s.name FROM sites s WHERE s.id = a.site_id) AS site_name,
    a.location AS a_location, a.room AS a_room, a.shelf AS a_shelf, a.bin AS a_bin FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id`;

function pgError(e: unknown): never {
  const err = e as { code?: string; constraint?: string };
  if (err.code === '23505' && err.constraint === 'stock_articles_name_uniq') throw conflict('Diesen Artikel gibt es schon.');
  if (err.code === '23505' && err.constraint === 'stock_devices_serial_uniq') throw conflict('Diese Seriennummer ist für den Artikel schon erfasst.');
  if (err.code === '23505' && err.constraint === 'stock_devices_asset_uniq') throw conflict('Diese Inventarnummer ist schon vergeben.');
  if (err.code === '23503') throw conflict('Der Artikel hat noch Geräte und kann nicht gelöscht werden.');
  throw e;
}

export type MoveInput = z.infer<typeof moveBody>;

/**
 * Eine Gerätebuchung in einer offenen Transaktion: Status prüfen, Gerät ändern, Journal + ggf. Übernahmeprotokoll.
 * Ausgabe merkt sich Person (Name, Konto) und Ticket am Gerät; jede andere Buchung löst die Zuordnung.
 * sites: Dienststellen der buchenden Person, Geräte anderer Dienststellen gelten als nicht vorhanden.
 * Liefert die Angaben für das Protokoll.
 */
export async function moveDevice(c: pg.PoolClient, id: string, b: MoveInput, by: string, sites: string[]): Promise<Record<string, unknown>> {
  if (b.kind === 'out' && !b.person) throw new HttpError(400, 'Bitte angeben, wer das Gerät bekommt', 'stock_person');
  const { rows } = await c.query<{ status: string; serial_no: string; assigned_to: string; assigned_sub: string | null; assigned_ticket: string; article_id: string; name: string; site_id: string }>(
    `SELECT d.status, d.serial_no, d.assigned_to, d.assigned_sub, d.assigned_ticket, d.article_id, a.name, a.site_id FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id
      WHERE d.id = $1 AND a.site_id = ANY($2::uuid[]) FOR UPDATE OF d`, [id, sites]);
  const d = rows[0];
  if (!d) throw notFound();
  const next = nextDeviceStatus(d.status, b.kind);
  if (!next) throw new HttpError(409, `${d.name} (${d.serial_no}): Diese Buchung passt nicht zum aktuellen Status des Geräts`, 'stock_status');
  const out = b.kind === 'out';
  await c.query(
    `UPDATE stock_devices SET status=$2, assigned_to=$3, assigned_sub=$4, assigned_username=$5, assigned_ticket=$6, assigned_at=$7, updated_by=$8, updated_at=now() WHERE id=$1`,
    [id, next, out ? b.person : '', out ? b.person_sub ?? null : null, out ? b.person_username : '', out ? b.ticket : '', out ? new Date() : null, by]);
  const person = out ? b.person : b.person || d.assigned_to;
  const personSub = out ? b.person_sub ?? null : b.person ? b.person_sub ?? null : d.assigned_sub;
  // Ticket: bei Rücknahme ohne Angabe das Ticket der Ausgabe weiterführen
  const ticket = b.ticket || (b.kind === 'return' ? d.assigned_ticket : '');
  const mv = await c.query<{ id: string }>(
    `INSERT INTO stock_movements (article_id, device_id, article_name, serial_no, kind, quantity, person, person_sub, ticket, note, created_by, site_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [d.article_id, id, d.name, d.serial_no, b.kind, out || b.kind === 'retire' ? -1 : b.kind === 'return' ? 1 : 0, person, personSub, ticket, b.note, by, d.site_id]);
  let handover: string | null = null;
  if (b.handover && (b.kind === 'out' || b.kind === 'return')) {
    handover = await saveHandover(c, { movementId: mv.rows[0]!.id, direction: b.kind, signer: b.handover.signer_name, signature: b.handover.signature, by,
      statement: handoverStatement({ direction: b.kind, signer: b.handover.signer_name, item: d.name, serial: d.serial_no, quantity: 1, ticket, at: new Date() }) });
  }
  return { name: d.name, serial: d.serial_no, from: d.status, to: next, person, account: personSub ? 'verknüpft' : null, ticket, handover };
}

export async function stockRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;
  const idParam = (req: { params: unknown }) => uuid.parse((req.params as { id: string }).id);

  app.get('/api/stock/articles', async (req) =>
    (await pool.query(`${ARTICLE_SQL} WHERE a.site_id = ANY($1::uuid[]) ORDER BY a.category, lower(a.manufacturer), lower(a.name)`, [await siteScope(pool, req)])).rows);

  app.post('/api/stock/articles', async (req, reply) => {
    const u = mustUser(req);
    const { site_id, ...b } = articleBody.extend({ site_id: uuid.optional() }).parse(req.body);
    const site = await siteForNew(pool, u, site_id);
    try {
      const { rows } = await pool.query(
        `INSERT INTO stock_articles (category, name, manufacturer, serialized, min_quantity, location, room, shelf, bin, notes, created_by, updated_by, site_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12) RETURNING id`,
        [b.category, b.name, b.manufacturer, b.serialized, b.min_quantity, b.location, b.room, b.shelf, b.bin, b.notes, u.username, site]);
      await writeAudit(pool, req, { action: 'stock.article.create', entityType: 'stock', entityId: rows[0].id, details: { name: b.name, category: b.category } });
      reply.code(201);
      return (await pool.query(`${ARTICLE_SQL} WHERE a.id = $1`, [rows[0].id])).rows[0];
    } catch (e) { pgError(e); }
  });

  app.put('/api/stock/articles/:id', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const b = articleBody.omit({ serialized: true }).parse(req.body);
    const sites = await siteScope(pool, req);
    try {
      const r = await pool.query(
        `UPDATE stock_articles SET category=$2, name=$3, manufacturer=$4, min_quantity=$5, location=$6, room=$7, shelf=$8, bin=$9, notes=$10, updated_by=$11, updated_at=now()
         WHERE id=$1 AND site_id = ANY($12::uuid[]) RETURNING id`, [id, b.category, b.name, b.manufacturer, b.min_quantity, b.location, b.room, b.shelf, b.bin, b.notes, u.username, sites]);
      if (!r.rowCount) throw notFound();
    } catch (e) { pgError(e); }
    await writeAudit(pool, req, { action: 'stock.article.update', entityType: 'stock', entityId: id, details: { name: b.name } });
    return (await pool.query(`${ARTICLE_SQL} WHERE a.id = $1`, [id])).rows[0];
  });

  app.delete('/api/stock/articles/:id', async (req) => {
    const id = idParam(req);
    const sites = await siteScope(pool, req);
    let name: string;
    let siteId: string;
    try {
      const r = await pool.query<{ name: string; site_id: string }>('DELETE FROM stock_articles WHERE id = $1 AND site_id = ANY($2::uuid[]) RETURNING name, site_id', [id, sites]);
      if (!r.rows[0]) throw notFound();
      name = r.rows[0].name;
      siteId = r.rows[0].site_id;
    } catch (e) { pgError(e); }
    await writeAudit(pool, req, { action: 'stock.article.delete', entityType: 'stock', entityId: id, siteId, details: { name } });
    return { ok: true };
  });

  // Zubehör ohne Seriennummer: Menge buchen
  app.post('/api/stock/articles/:id/book', { bodyLimit: SIGNATURE_BODY }, async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const b = bookBody.parse(req.body);
    const delta = quantityDelta(b.kind, b.quantity);
    if (delta === 0) throw new HttpError(400, 'Die Korrektur ändert nichts', 'stock_quantity');
    if (b.kind === 'out' && !b.person) throw new HttpError(400, 'Bitte angeben, wer den Artikel bekommt', 'stock_person');
    const sites = await siteScope(pool, req);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ name: string; serialized: boolean; quantity: number; site_id: string }>(
        'SELECT name, serialized, quantity, site_id FROM stock_articles WHERE id = $1 AND site_id = ANY($2::uuid[]) FOR UPDATE', [id, sites]);
      const a = rows[0];
      if (!a) throw notFound();
      if (a.serialized) throw new HttpError(400, 'Geräte mit Seriennummer werden einzeln gebucht', 'stock_serialized');
      if (a.quantity + delta < 0) throw new HttpError(409, `Nicht genug auf Lager (Bestand ${a.quantity})`, 'stock_insufficient');
      await client.query('UPDATE stock_articles SET quantity = quantity + $2, updated_by = $3, updated_at = now() WHERE id = $1', [id, delta, u.username]);
      const mv = await client.query<{ id: string }>(
        `INSERT INTO stock_movements (article_id, article_name, kind, quantity, person, person_sub, ticket, note, created_by, site_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [id, a.name, b.kind, delta, b.person, b.kind === 'out' ? b.person_sub ?? null : null, b.ticket, b.note, u.username, a.site_id]);
      let handover: string | null = null;
      if (b.handover && b.kind === 'out') {
        handover = await saveHandover(client, { movementId: mv.rows[0]!.id, direction: 'out', signer: b.handover.signer_name, signature: b.handover.signature, by: u.username,
          statement: handoverStatement({ direction: 'out', signer: b.handover.signer_name, item: a.name, quantity: -delta, ticket: b.ticket, at: new Date() }) });
      }
      await client.query('COMMIT');
      await writeAudit(pool, req, { action: `stock.book.${b.kind}`, entityType: 'stock', entityId: id,
        details: { name: a.name, quantity: delta, person: b.person, ticket: b.ticket, handover } });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally { client.release(); }
    return (await pool.query(`${ARTICLE_SQL} WHERE a.id = $1`, [id])).rows[0];
  });

  app.get('/api/stock/devices', async (req) => {
    const q = z.object({ article: uuid.optional() }).parse(req.query);
    const sites = await siteScope(pool, req);
    const { rows } = q.article
      ? await pool.query(`${DEVICE_SQL} WHERE a.site_id = ANY($1::uuid[]) AND d.article_id = $2 ORDER BY d.status, lower(d.serial_no)`, [sites, q.article])
      : await pool.query(`${DEVICE_SQL} WHERE a.site_id = ANY($1::uuid[]) ORDER BY a.category, lower(a.name), d.status, lower(d.serial_no)`, [sites]);
    return rows;
  });

  // Gerät einbuchen (Eingang)
  app.post('/api/stock/articles/:id/devices', async (req, reply) => {
    const u = mustUser(req);
    const articleId = idParam(req);
    const b = deviceBody.parse(req.body);
    const sites = await siteScope(pool, req);
    const client = await pool.connect();
    let deviceId: string;
    try {
      await client.query('BEGIN');
      const { rows: arts } = await client.query<{ name: string; serialized: boolean; site_id: string }>(
        'SELECT name, serialized, site_id FROM stock_articles WHERE id = $1 AND site_id = ANY($2::uuid[])', [articleId, sites]);
      const a = arts[0];
      if (!a) throw notFound();
      if (!a.serialized) throw new HttpError(400, 'Dieser Artikel wird als Menge geführt', 'stock_not_serialized');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO stock_devices (article_id, serial_no, location, room, shelf, bin, notes, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
        [articleId, b.serial_no, b.location, b.room, b.shelf, b.bin, b.notes, u.username]);
      deviceId = rows[0]!.id;
      await client.query(
        `INSERT INTO stock_movements (article_id, device_id, article_name, serial_no, kind, quantity, created_by, site_id) VALUES ($1,$2,$3,$4,'in',1,$5,$6)`,
        [articleId, deviceId, a.name, b.serial_no, u.username, a.site_id]);
      await client.query('COMMIT');
      await writeAudit(pool, req, { action: 'stock.device.create', entityType: 'stock', entityId: deviceId, details: { name: a.name, serial: b.serial_no } });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      pgError(e);
    } finally { client.release(); }
    reply.code(201);
    return (await pool.query(`${DEVICE_SQL} WHERE d.id = $1`, [deviceId])).rows[0];
  });

  app.put('/api/stock/devices/:id', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const b = deviceBody.parse(req.body);
    const sites = await siteScope(pool, req);
    try {
      const r = await pool.query(
        `UPDATE stock_devices SET serial_no=$2, location=$3, room=$4, shelf=$5, bin=$6, notes=$7, updated_by=$8, updated_at=now()
         WHERE id=$1 AND article_id IN (SELECT id FROM stock_articles WHERE site_id = ANY($9::uuid[]))`, [id, b.serial_no, b.location, b.room, b.shelf, b.bin, b.notes, u.username, sites]);
      if (!r.rowCount) throw notFound();
    } catch (e) { pgError(e); }
    await writeAudit(pool, req, { action: 'stock.device.update', entityType: 'stock', entityId: id, details: { serial: b.serial_no } });
    return (await pool.query(`${DEVICE_SQL} WHERE d.id = $1`, [id])).rows[0];
  });

  // Gerät ausgeben, zurücknehmen, in Reparatur geben, ausmustern
  app.post('/api/stock/devices/:id/move', { bodyLimit: SIGNATURE_BODY }, async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const b = moveBody.parse(req.body);
    const sites = await siteScope(pool, req);
    const client = await pool.connect();
    let audit: Record<string, unknown>;
    try {
      await client.query('BEGIN');
      audit = await moveDevice(client, id, b, u.username, sites);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally { client.release(); }
    await writeAudit(pool, req, { action: `stock.device.${b.kind}`, entityType: 'stock', entityId: id, details: audit });
    return (await pool.query(`${DEVICE_SQL} WHERE d.id = $1`, [id])).rows[0];
  });

  app.get('/api/stock/movements', async (req) => {
    const q = z.object({ article: uuid.optional(), device: uuid.optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }).parse(req.query);
    const where: string[] = ['site_id = ANY($1::uuid[])'];
    const args: unknown[] = [await siteScope(pool, req)];
    if (q.article) { args.push(q.article); where.push(`article_id = $${args.length}`); }
    if (q.device) { args.push(q.device); where.push(`device_id = $${args.length}`); }
    args.push(q.limit);
    return (await pool.query(`SELECT m.*, (SELECT s.name FROM sites s WHERE s.id = m.site_id) AS site_name, h.id AS handover_id FROM stock_movements m LEFT JOIN stock_handovers h ON h.movement_id = m.id
      WHERE ${where.map((w) => `m.${w}`).join(' AND ')} ORDER BY m.created_at DESC, m.id DESC LIMIT $${args.length}`, args)).rows;
  });

  // Gerät löschen (z. B. Fehlerfassung, verschrottet und abgerechnet). Ausgegebene Geräte erst zurücknehmen.
  // Das Journal bleibt erhalten und bekommt einen Eintrag „gelöscht“; Übernahmeprotokolle bleiben ebenfalls.
  app.delete('/api/stock/devices/:id', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const b = z.object({ reason: line(3, 500) }).parse(req.body ?? {});
    const sites = await siteScope(pool, req);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ status: string; serial_no: string; asset_tag: string; article_id: string; name: string; site_id: string }>(
        `SELECT d.status, d.serial_no, d.asset_tag, d.article_id, a.name, a.site_id FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id WHERE d.id = $1 AND a.site_id = ANY($2::uuid[]) FOR UPDATE OF d`, [id, sites]);
      const d = rows[0];
      if (!d) throw notFound();
      if (d.status === 'issued') throw new HttpError(409, 'Das Gerät ist ausgegeben. Bitte erst zurücknehmen.', 'stock_issued');
      await client.query(
        `INSERT INTO stock_movements (article_id, device_id, article_name, serial_no, kind, quantity, note, created_by, site_id) VALUES ($1,$2,$3,$4,'delete',$5,$6,$7,$8)`,
        [d.article_id, id, d.name, d.serial_no, d.status === 'stock' ? -1 : 0, b.reason, u.username, d.site_id]);
      await client.query('DELETE FROM stock_devices WHERE id = $1', [id]);
      await client.query('COMMIT');
      await writeAudit(pool, req, { action: 'stock.device.delete', entityType: 'stock', entityId: id, siteId: d.site_id,
        details: { name: d.name, serial: d.serial_no, asset: d.asset_tag, status: d.status, reason: b.reason } });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally { client.release(); }
    return { ok: true };
  });

  // Umlagern an eine andere eigene Dienststelle. Gibt es den Artikel dort noch nicht, wird er mit denselben Angaben angelegt.
  // Im Journal steht bei beiden Dienststellen eine Korrektur; ältere Buchungen bleiben bei der alten Dienststelle.
  const relocate = async (req: FastifyRequest, fn: (c: pg.PoolClient, o: { from: string[]; to: string; toName: string; by: string }) => Promise<{ entityId: string; details: Record<string, unknown> }>) => {
    const u = mustUser(req);
    const from = await siteScope(pool, req);
    const to = await siteForNew(pool, u, z.object({ site_id: uuid }).passthrough().parse(req.body).site_id);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const toName = (await client.query<{ name: string }>('SELECT name FROM sites WHERE id = $1', [to])).rows[0]!.name;
      const r = await fn(client, { from, to, toName, by: u.username });
      await client.query('COMMIT');
      await writeAudit(pool, req, { action: 'stock.relocate', entityType: 'stock', entityId: r.entityId, details: { ...r.details, to: toName } });
      return { ok: true };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      return pgError(e);
    } finally { client.release(); }
  };
  type ArticleRow = { id: string; name: string; manufacturer: string; category: string; serialized: boolean; quantity: number; site_id: string; site_name: string };
  const lockArticle = async (c: pg.PoolClient, id: string, from: string[], to: string): Promise<ArticleRow> => {
    const a = (await c.query<ArticleRow>(`SELECT a.id, a.name, a.manufacturer, a.category, a.serialized, a.quantity, a.site_id, s.name AS site_name
        FROM stock_articles a JOIN sites s ON s.id = a.site_id WHERE a.id = $1 AND a.site_id = ANY($2::uuid[]) FOR UPDATE OF a`, [id, from])).rows[0];
    if (!a) throw notFound();
    if (a.site_id === to) throw new HttpError(409, `${a.name} liegt schon an dieser Dienststelle.`, 'stock_same_site');
    return a;
  };
  const targetArticle = async (c: pg.PoolClient, a: ArticleRow, to: string, by: string): Promise<string> => {
    await c.query(`INSERT INTO stock_articles (category, name, manufacturer, serialized, notes, created_by, updated_by, site_id)
      SELECT category, name, manufacturer, serialized, notes, $2, $2, $3 FROM stock_articles WHERE id = $1
      ON CONFLICT (site_id, category, lower(manufacturer), lower(name)) DO NOTHING`, [a.id, by, to]);
    const t = (await c.query<{ id: string; serialized: boolean }>(`SELECT id, serialized FROM stock_articles
      WHERE site_id = $1 AND category = $2 AND lower(manufacturer) = lower($3) AND lower(name) = lower($4) FOR UPDATE`, [to, a.category, a.manufacturer, a.name])).rows[0]!;
    if (t.serialized !== a.serialized) throw conflict('An der Ziel-Dienststelle wird dieser Artikel anders geführt (Menge statt Seriennummer oder umgekehrt).');
    return t.id;
  };
  const journal = (c: pg.PoolClient, m: { site: string; article: string; device?: string; name: string; serial?: string; quantity: number; note: string; by: string }) => c.query(
    `INSERT INTO stock_movements (article_id, device_id, article_name, serial_no, kind, quantity, note, created_by, site_id) VALUES ($1,$2,$3,$4,'correct',$5,$6,$7,$8)`,
    [m.article, m.device ?? null, m.name, m.serial ?? '', m.quantity, m.note, m.by, m.site]);

  // Zubehör: eine Menge umlagern
  app.post('/api/stock/articles/:id/relocate', async (req) => relocate(req, async (c, o) => {
    const { quantity } = z.object({ site_id: uuid, quantity: z.number().int().min(1).max(100_000) }).strict().parse(req.body);
    const a = await lockArticle(c, idParam(req), o.from, o.to);
    if (a.serialized) throw new HttpError(400, 'Geräte mit Seriennummer werden einzeln umgelagert', 'stock_serialized');
    if (a.quantity < quantity) throw new HttpError(409, `Nicht genug auf Lager (Bestand ${a.quantity})`, 'stock_insufficient');
    const target = await targetArticle(c, a, o.to, o.by);
    await c.query('UPDATE stock_articles SET quantity = quantity - $2, updated_by = $3, updated_at = now() WHERE id = $1', [a.id, quantity, o.by]);
    await c.query('UPDATE stock_articles SET quantity = quantity + $2, updated_by = $3, updated_at = now() WHERE id = $1', [target, quantity, o.by]);
    await journal(c, { site: a.site_id, article: a.id, name: a.name, quantity: -quantity, note: `Umgelagert nach ${o.toName}`, by: o.by });
    await journal(c, { site: o.to, article: target, name: a.name, quantity, note: `Umgelagert von ${a.site_name}`, by: o.by });
    return { entityId: a.id, details: { name: a.name, quantity, from: a.site_name } };
  }));

  // Ein Gerät umlagern, auch ein ausgegebenes (Person und Ticket bleiben)
  app.post('/api/stock/devices/:id/relocate', async (req) => relocate(req, async (c, o) => {
    z.object({ site_id: uuid }).strict().parse(req.body);
    const id = idParam(req);
    const d = (await c.query<{ article_id: string; serial_no: string; status: string }>('SELECT article_id, serial_no, status FROM stock_devices WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!d) throw notFound();
    const a = await lockArticle(c, d.article_id, o.from, o.to);
    const target = await targetArticle(c, a, o.to, o.by);
    // Der Lagerort galt an der alten Dienststelle
    await c.query(`UPDATE stock_devices SET article_id = $2, location = '', room = '', shelf = '', bin = '', updated_by = $3, updated_at = now() WHERE id = $1`, [id, target, o.by]);
    const n = d.status === 'stock' ? 1 : 0;
    await journal(c, { site: a.site_id, article: a.id, device: id, name: a.name, serial: d.serial_no, quantity: -n, note: `Umgelagert nach ${o.toName}`, by: o.by });
    await journal(c, { site: o.to, article: target, device: id, name: a.name, serial: d.serial_no, quantity: n, note: `Umgelagert von ${a.site_name}`, by: o.by });
    return { entityId: id, details: { name: a.name, serial: d.serial_no, from: a.site_name } };
  }));

  // Prognose je Artikel: wann wird er voraussichtlich leer / unter Mindestbestand fallen
  app.get('/api/stock/forecast', async (req) => {
    const sites = await siteScope(pool, req);
    const { rows } = await pool.query<{ id: string; site_id: string; name: string; manufacturer: string; category: string; min_quantity: number; available: number; used30: number; used120: number; outs: number }>(
      `SELECT * FROM (${FORECAST_SQL}) f WHERE f.site_id = ANY($1::uuid[])`, [sites]);
    return rows.map((r) => ({ article_id: r.id, site_id: r.site_id, name: r.name, manufacturer: r.manufacturer, category: r.category, available: r.available, min_quantity: r.min_quantity,
      used30: r.used30, used120: r.used120, ...forecast({ available: r.available, min: r.min_quantity, used30: r.used30, used120: r.used120, outs: r.outs }) }));
  });

  // Übernahmeprotokoll (mit Unterschrift) anzeigen
  app.get('/api/stock/handovers/:id', async (req) => {
    const id = idParam(req);
    const { rows } = await pool.query<{ signature_png: Buffer; [k: string]: unknown }>(
      `SELECT h.id, h.direction, h.signer_name, h.statement, h.signature_png, h.sha256, h.signed_at, h.witnessed_by,
              m.article_name, m.serial_no, m.quantity, m.person, m.ticket, m.created_at
         FROM stock_handovers h JOIN stock_movements m ON m.id = h.movement_id WHERE h.id = $1 AND m.site_id = ANY($2::uuid[])`, [id, await siteScope(pool, req)]);
    const h = rows[0];
    if (!h) throw notFound();
    const { signature_png, ...rest } = h;
    // Der Abruf zeigt Name und Unterschrift einer Person: steht im Protokoll (ohne Namen)
    await writeAudit(pool, req, { action: 'stock.handover.view', entityType: 'stock', entityId: id, details: { name: rest['article_name'], serial: rest['serial_no'] } });
    const ok = createHash('sha256').update(String(rest['statement']), 'utf8').update(signature_png).digest('hex') === rest['sha256'];
    return { ...rest, signature: `data:image/png;base64,${signature_png.toString('base64')}`, intact: ok };
  });
}
