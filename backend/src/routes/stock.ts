/**
 * Lager (User-Help-Desk): Artikel, Geräte mit Seriennummer, Buchungen.
 * Zugriff: Rolle UHD und Admin. Jede Buchung steht im Lagerjournal und im Protokoll.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { conflict, HttpError, line, notFound, text, uuid } from '../util.js';

export const CATEGORIES = ['laptop', 'desktop', 'monitor', 'dock', 'keyboard', 'mouse', 'headset', 'phone', 'tablet', 'cable', 'printer', 'other'] as const;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT').nullable().default(null);

const articleBody = z.object({
  category: z.enum(CATEGORIES),
  name: line(1, 160),
  manufacturer: line(0, 120).default(''),
  serialized: z.boolean().default(false),
  min_quantity: z.number().int().min(0).max(100_000).default(0),
  location: line(0, 120).default(''),
  notes: text(0, 2000).default(''),
});

const deviceBody = z.object({
  serial_no: line(1, 120),
  asset_tag: line(0, 60).default(''),
  location: line(0, 120).default(''),
  purchase_date: isoDate,
  warranty_until: isoDate,
  notes: text(0, 2000).default(''),
});

const bookingMeta = { person: line(0, 160).default(''), ticket: line(0, 60).default(''), note: line(0, 500).default('') };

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

const ARTICLE_SQL = `SELECT a.*,
    CASE WHEN a.serialized THEN (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status = 'stock') ELSE a.quantity END AS in_stock,
    (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status = 'issued') AS issued,
    (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status = 'repair') AS repair,
    (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status <> 'retired') AS devices
  FROM stock_articles a`;

const DEVICE_SQL = `SELECT d.*, a.name AS article_name, a.category, a.manufacturer FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id`;

function pgError(e: unknown): never {
  const err = e as { code?: string; constraint?: string };
  if (err.code === '23505' && err.constraint === 'stock_articles_name_uniq') throw conflict('Diesen Artikel gibt es schon.');
  if (err.code === '23505' && err.constraint === 'stock_devices_serial_uniq') throw conflict('Diese Seriennummer ist für den Artikel schon erfasst.');
  if (err.code === '23505' && err.constraint === 'stock_devices_asset_uniq') throw conflict('Diese Inventarnummer ist schon vergeben.');
  if (err.code === '23503') throw conflict('Der Artikel hat noch Geräte und kann nicht gelöscht werden.');
  throw e;
}

export async function stockRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;
  const idParam = (req: { params: unknown }) => uuid.parse((req.params as { id: string }).id);

  app.get('/api/stock/articles', async () => (await pool.query(`${ARTICLE_SQL} ORDER BY a.category, lower(a.manufacturer), lower(a.name)`)).rows);

  app.post('/api/stock/articles', async (req, reply) => {
    const u = mustUser(req);
    const b = articleBody.parse(req.body);
    try {
      const { rows } = await pool.query(
        `INSERT INTO stock_articles (category, name, manufacturer, serialized, min_quantity, location, notes, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
        [b.category, b.name, b.manufacturer, b.serialized, b.min_quantity, b.location, b.notes, u.username]);
      await writeAudit(pool, req, { action: 'stock.article.create', entityType: 'stock', entityId: rows[0].id, details: { name: b.name, category: b.category } });
      reply.code(201);
      return (await pool.query(`${ARTICLE_SQL} WHERE a.id = $1`, [rows[0].id])).rows[0];
    } catch (e) { pgError(e); }
  });

  app.put('/api/stock/articles/:id', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const b = articleBody.omit({ serialized: true }).parse(req.body);
    try {
      const r = await pool.query(
        `UPDATE stock_articles SET category=$2, name=$3, manufacturer=$4, min_quantity=$5, location=$6, notes=$7, updated_by=$8, updated_at=now()
         WHERE id=$1 RETURNING id`, [id, b.category, b.name, b.manufacturer, b.min_quantity, b.location, b.notes, u.username]);
      if (!r.rowCount) throw notFound();
    } catch (e) { pgError(e); }
    await writeAudit(pool, req, { action: 'stock.article.update', entityType: 'stock', entityId: id, details: { name: b.name } });
    return (await pool.query(`${ARTICLE_SQL} WHERE a.id = $1`, [id])).rows[0];
  });

  app.delete('/api/stock/articles/:id', async (req) => {
    const id = idParam(req);
    let name: string;
    try {
      const r = await pool.query<{ name: string }>('DELETE FROM stock_articles WHERE id = $1 RETURNING name', [id]);
      if (!r.rows[0]) throw notFound();
      name = r.rows[0].name;
    } catch (e) { pgError(e); }
    await writeAudit(pool, req, { action: 'stock.article.delete', entityType: 'stock', entityId: id, details: { name } });
    return { ok: true };
  });

  // Zubehör ohne Seriennummer: Menge buchen
  app.post('/api/stock/articles/:id/book', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const b = bookBody.parse(req.body);
    const delta = quantityDelta(b.kind, b.quantity);
    if (delta === 0) throw new HttpError(400, 'Die Korrektur ändert nichts', 'stock_quantity');
    if (b.kind === 'out' && !b.person) throw new HttpError(400, 'Bitte angeben, wer den Artikel bekommt', 'stock_person');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ name: string; serialized: boolean; quantity: number }>(
        'SELECT name, serialized, quantity FROM stock_articles WHERE id = $1 FOR UPDATE', [id]);
      const a = rows[0];
      if (!a) throw notFound();
      if (a.serialized) throw new HttpError(400, 'Geräte mit Seriennummer werden einzeln gebucht', 'stock_serialized');
      if (a.quantity + delta < 0) throw new HttpError(409, `Nicht genug auf Lager (Bestand ${a.quantity})`, 'stock_insufficient');
      await client.query('UPDATE stock_articles SET quantity = quantity + $2, updated_by = $3, updated_at = now() WHERE id = $1', [id, delta, u.username]);
      await client.query(
        `INSERT INTO stock_movements (article_id, article_name, kind, quantity, person, ticket, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, a.name, b.kind, delta, b.person, b.ticket, b.note, u.username]);
      await client.query('COMMIT');
      await writeAudit(pool, req, { action: `stock.book.${b.kind}`, entityType: 'stock', entityId: id,
        details: { name: a.name, quantity: delta, person: b.person, ticket: b.ticket } });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally { client.release(); }
    return (await pool.query(`${ARTICLE_SQL} WHERE a.id = $1`, [id])).rows[0];
  });

  app.get('/api/stock/devices', async (req) => {
    const q = z.object({ article: uuid.optional() }).parse(req.query);
    const { rows } = q.article
      ? await pool.query(`${DEVICE_SQL} WHERE d.article_id = $1 ORDER BY d.status, lower(d.serial_no)`, [q.article])
      : await pool.query(`${DEVICE_SQL} ORDER BY a.category, lower(a.name), d.status, lower(d.serial_no)`);
    return rows;
  });

  // Gerät einbuchen (Eingang)
  app.post('/api/stock/articles/:id/devices', async (req, reply) => {
    const u = mustUser(req);
    const articleId = idParam(req);
    const b = deviceBody.parse(req.body);
    const client = await pool.connect();
    let deviceId: string;
    try {
      await client.query('BEGIN');
      const { rows: arts } = await client.query<{ name: string; serialized: boolean }>('SELECT name, serialized FROM stock_articles WHERE id = $1', [articleId]);
      const a = arts[0];
      if (!a) throw notFound();
      if (!a.serialized) throw new HttpError(400, 'Dieser Artikel wird als Menge geführt', 'stock_not_serialized');
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO stock_devices (article_id, serial_no, asset_tag, location, purchase_date, warranty_until, notes, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
        [articleId, b.serial_no, b.asset_tag, b.location, b.purchase_date, b.warranty_until, b.notes, u.username]);
      deviceId = rows[0]!.id;
      await client.query(
        `INSERT INTO stock_movements (article_id, device_id, article_name, serial_no, kind, quantity, created_by) VALUES ($1,$2,$3,$4,'in',1,$5)`,
        [articleId, deviceId, a.name, b.serial_no, u.username]);
      await client.query('COMMIT');
      await writeAudit(pool, req, { action: 'stock.device.create', entityType: 'stock', entityId: deviceId, details: { name: a.name, serial: b.serial_no, asset: b.asset_tag } });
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
    try {
      const r = await pool.query(
        `UPDATE stock_devices SET serial_no=$2, asset_tag=$3, location=$4, purchase_date=$5, warranty_until=$6, notes=$7, updated_by=$8, updated_at=now()
         WHERE id=$1`, [id, b.serial_no, b.asset_tag, b.location, b.purchase_date, b.warranty_until, b.notes, u.username]);
      if (!r.rowCount) throw notFound();
    } catch (e) { pgError(e); }
    await writeAudit(pool, req, { action: 'stock.device.update', entityType: 'stock', entityId: id, details: { serial: b.serial_no } });
    return (await pool.query(`${DEVICE_SQL} WHERE d.id = $1`, [id])).rows[0];
  });

  // Gerät ausgeben, zurücknehmen, in Reparatur geben, ausmustern
  app.post('/api/stock/devices/:id/move', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const b = moveBody.parse(req.body);
    if (b.kind === 'out' && !b.person) throw new HttpError(400, 'Bitte angeben, wer das Gerät bekommt', 'stock_person');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ status: string; serial_no: string; assigned_to: string; article_id: string; name: string }>(
        `SELECT d.status, d.serial_no, d.assigned_to, d.article_id, a.name FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id
          WHERE d.id = $1 FOR UPDATE OF d`, [id]);
      const d = rows[0];
      if (!d) throw notFound();
      const next = nextDeviceStatus(d.status, b.kind);
      if (!next) throw new HttpError(409, 'Diese Buchung passt nicht zum aktuellen Status des Geräts', 'stock_status');
      const person = b.kind === 'out' ? b.person : '';
      await client.query(
        `UPDATE stock_devices SET status=$2, assigned_to=$3, assigned_at=$4, updated_by=$5, updated_at=now() WHERE id=$1`,
        [id, next, person, b.kind === 'out' ? new Date() : null, u.username]);
      await client.query(
        `INSERT INTO stock_movements (article_id, device_id, article_name, serial_no, kind, quantity, person, ticket, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [d.article_id, id, d.name, d.serial_no, b.kind, b.kind === 'out' || b.kind === 'retire' ? -1 : b.kind === 'return' ? 1 : 0,
          b.kind === 'out' ? b.person : b.person || d.assigned_to, b.ticket, b.note, u.username]);
      await client.query('COMMIT');
      await writeAudit(pool, req, { action: `stock.device.${b.kind}`, entityType: 'stock', entityId: id,
        details: { name: d.name, serial: d.serial_no, from: d.status, to: next, person: b.person || d.assigned_to, ticket: b.ticket } });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally { client.release(); }
    return (await pool.query(`${DEVICE_SQL} WHERE d.id = $1`, [id])).rows[0];
  });

  app.get('/api/stock/movements', async (req) => {
    const q = z.object({ article: uuid.optional(), device: uuid.optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }).parse(req.query);
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.article) { args.push(q.article); where.push(`article_id = $${args.length}`); }
    if (q.device) { args.push(q.device); where.push(`device_id = $${args.length}`); }
    args.push(q.limit);
    return (await pool.query(`SELECT * FROM stock_movements ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT $${args.length}`, args)).rows;
  });
}
