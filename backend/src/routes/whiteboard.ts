/**
 * Whiteboard: gemeinsame Zeichenflächen einer Dienststelle für alle Rollen, denen das Werkzeug „whiteboard“ freigegeben ist.
 * Die Haupt-Dienststelle sieht die Tafeln aller, zeichnet aber nur bei eigener Zuordnung.
 *
 * Zusammenarbeit ohne WebSocket (läuft durch den bestehenden Proxy, keine neue Angriffsfläche):
 *  - Änderungen werden als kleine Operationen gesendet (Element setzen/löschen), jede erhöht die Folgenummer.
 *  - Clients holen Änderungen per Long-Polling ab (`/changes?after=<seq>`, wartet bis zu 25 s auf Neues).
 *  - Cursor und Anwesenheit nur im Speicher (verschwinden nach 30 s ohne Lebenszeichen).
 * Elemente werden streng geprüft (Typ, Zahlenbereiche, Farben, Textlänge, Größe); Texte werden in der
 * Oberfläche nur als Text gerendert. Tafeln anlegen/umbenennen/löschen steht im Protokoll; einzelne Striche nicht
 * (keine Leistungskontrolle, siehe Datenschutzkonzept).
 */
import { EventEmitter } from 'node:events';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import type { ToolAccess } from '../toolAccess.js';
import { requireSite, siteForNew, siteScope } from '../sites.js';
import { HttpError, line, uuid } from '../util.js';

const MAX_ELEMENTS = 5000;
const POLL_MS = 25_000;
const coord = z.number().finite().min(-1_000_000).max(1_000_000);
const size = z.number().finite().min(0).max(1_000_000);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const elId = z.string().regex(/^[A-Za-z0-9_-]{6,40}$/);

export const elementSchema = z.object({
  id: elId,
  type: z.enum(['pen', 'line', 'arrow', 'rect', 'ellipse', 'text', 'note', 'icon']),
  x: coord, y: coord,
  w: size.default(0), h: size.default(0),
  /** pen/line/arrow: Punkte relativ zu x/y, flach [x1,y1,x2,y2,…] */
  points: z.array(coord).max(4000).refine((p) => p.length % 2 === 0, 'Punkte paarweise').optional(),
  stroke: color.default('#1f1f1f'),
  fill: z.union([color, z.literal('none')]).default('none'),
  width: z.number().min(1).max(40).default(3),
  text: z.string().max(2000).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/, 'Steuerzeichen sind nicht erlaubt').optional(),
  fontSize: z.number().min(8).max(160).optional(),
  z: z.number().finite().default(0),
}).strict().superRefine((e, ctx) => {
  // Icon: Name eines eingebauten Tabler-Icons im Feld text (kein freies SVG – es wird nur aus der eigenen Icon-Tabelle gezeichnet)
  if (e.type === 'icon') {
    if (!e.text || !/^[a-z0-9_]{1,40}$/.test(e.text)) ctx.addIssue({ code: 'custom', path: ['text'], message: 'Ungültiger Icon-Name' });
    if (e.w < 8 || e.w > 2000 || e.h < 8 || e.h > 2000) ctx.addIssue({ code: 'custom', path: ['w'], message: 'Icon-Größe 8–2000' });
  }
});
export type BoardElement = z.infer<typeof elementSchema>;

const opsBody = z.object({
  client: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/),
  ops: z.array(z.discriminatedUnion('op', [
    z.object({ op: z.literal('put'), el: elementSchema }),
    z.object({ op: z.literal('del'), id: elId }),
  ])).min(1).max(200),
});

interface Presence { client: string; sub: string; name: string; x: number | null; y: number | null; color: string; at: number }

export async function whiteboardRoutes(app: FastifyInstance, opts: { pool: pg.Pool; access: ToolAccess }) {
  const { pool } = opts;
  const guard = { preHandler: opts.access.require('whiteboard') };
  const bus = new EventEmitter();
  bus.setMaxListeners(500);
  const presence = new Map<string, Map<string, Presence>>(); // board → client → Cursor
  const idOf = (req: FastifyRequest) => uuid.parse((req.params as { id: string }).id);
  const livePresence = (board: string, exceptClient?: string) => {
    const m = presence.get(board);
    if (!m) return [];
    const now = Date.now();
    for (const [k, p] of m) if (now - p.at > 30_000) m.delete(k);
    return [...m.values()].filter((p) => p.client !== exceptClient).map(({ client, name, x, y, color }) => ({ client, name, x, y, color }));
  };
  /** Dienststelle der Tafel prüfen: Ansehen, wo man sie sehen darf, Zeichnen nur bei eigener Zuordnung */
  const gate = (req: FastifyRequest) => requireSite(pool, req, 'whiteboards', idOf(req));
  const board = async (id: string) => {
    const { rows } = await pool.query('SELECT id, site_id, name, seq::text, created_by_sub, created_by, created_at, updated_by, updated_at FROM whiteboards WHERE id = $1', [id]);
    if (!rows[0]) throw new HttpError(404, 'Whiteboard nicht gefunden', 'not_found');
    return rows[0] as { id: string; name: string; seq: string; created_by_sub: string; created_by: string };
  };

  app.get('/api/whiteboards', guard, async (req) => {
    const { rows } = await pool.query(
      `SELECT w.id, w.site_id, s.name AS site_name, w.name, w.seq::text, w.created_by, w.created_at, w.updated_by, w.updated_at,
              (SELECT count(*)::int FROM whiteboard_elements e WHERE e.board_id = w.id AND NOT e.deleted) AS elements
         FROM whiteboards w JOIN sites s ON s.id = w.site_id WHERE w.site_id = ANY($1::uuid[]) ORDER BY w.updated_at DESC LIMIT 200`, [await siteScope(pool, req)]);
    return rows.map((r) => ({ ...r, online: livePresence(r.id).length }));
  });

  app.post('/api/whiteboards', { ...guard, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const u = mustUser(req);
    const b = z.object({ name: line(1, 120), site_id: uuid.optional() }).parse(req.body);
    const { rows } = await pool.query('INSERT INTO whiteboards (name, created_by_sub, created_by, updated_by, site_id) VALUES ($1,$2,$3,$3,$4) RETURNING id, name',
      [b.name, u.sub, u.name, await siteForNew(pool, u, b.site_id)]);
    await writeAudit(pool, req, { action: 'whiteboard.create', entityType: 'tool', entityId: rows[0].id, details: { name: b.name } });
    reply.code(201);
    return rows[0];
  });

  app.put('/api/whiteboards/:id', guard, async (req) => {
    const id = idOf(req);
    const b = z.object({ name: line(1, 120) }).parse(req.body);
    await gate(req);
    const before = await board(id);
    await pool.query('UPDATE whiteboards SET name = $2, updated_by = $3, updated_at = now() WHERE id = $1', [id, b.name, mustUser(req).name]);
    await writeAudit(pool, req, { action: 'whiteboard.rename', entityType: 'tool', entityId: id, details: { name: b.name, before: before.name } });
    return { ok: true };
  });

  // Löschen: wer die Tafel angelegt hat, oder Admins
  app.delete('/api/whiteboards/:id', guard, async (req) => {
    const id = idOf(req);
    const u = mustUser(req);
    const siteId = await gate(req);
    const b = await board(id);
    if (b.created_by_sub !== u.sub && u.role !== 'admin') throw new HttpError(403, 'Nur wer die Tafel angelegt hat oder ein Admin darf sie löschen.', 'not_owner');
    await pool.query('DELETE FROM whiteboards WHERE id = $1', [id]);
    presence.delete(id);
    bus.emit(id, { deleted: true });
    await writeAudit(pool, req, { action: 'whiteboard.delete', entityType: 'tool', entityId: id, siteId, details: { name: b.name } });
    return { ok: true };
  });

  app.get('/api/whiteboards/:id', guard, async (req) => {
    const id = idOf(req);
    await gate(req);
    const b = await board(id);
    const { rows } = await pool.query<{ data: BoardElement }>('SELECT data FROM whiteboard_elements WHERE board_id = $1 AND NOT deleted ORDER BY (data->>\'z\')::float, updated_at', [id]);
    return { ...b, elements: rows.map((r) => r.data), presence: livePresence(id) };
  });

  // Änderungen anwenden (letzte Änderung je Element gewinnt)
  app.post('/api/whiteboards/:id/ops', { ...guard, bodyLimit: 1024 * 1024, config: { rateLimit: { max: 1200, timeWindow: '1 minute' } } }, async (req) => {
    const id = idOf(req);
    const u = mustUser(req);
    const b = opsBody.parse(req.body);
    await gate(req);
    const client = await pool.connect();
    let seq = '0';
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ seq: string }>('UPDATE whiteboards SET seq = seq + 1, updated_by = $2, updated_at = now() WHERE id = $1 RETURNING seq::text', [id, u.name]);
      if (!rows[0]) throw new HttpError(404, 'Whiteboard nicht gefunden', 'not_found');
      seq = rows[0].seq;
      const puts = b.ops.filter((o) => o.op === 'put').length;
      if (puts) {
        const { rows: c } = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM whiteboard_elements WHERE board_id = $1 AND NOT deleted', [id]);
        if ((c[0]?.n ?? 0) + puts > MAX_ELEMENTS) throw new HttpError(409, `Höchstens ${MAX_ELEMENTS} Elemente je Tafel`, 'too_many');
      }
      for (const o of b.ops) {
        if (o.op === 'put') {
          await client.query(
            `INSERT INTO whiteboard_elements (board_id, id, data, deleted, seq, updated_by) VALUES ($1,$2,$3,false,$4,$5)
             ON CONFLICT (board_id, id) DO UPDATE SET data = EXCLUDED.data, deleted = false, seq = EXCLUDED.seq, updated_by = EXCLUDED.updated_by, updated_at = now()`,
            [id, o.el.id, JSON.stringify(o.el), seq, u.name]);
        } else {
          await client.query('UPDATE whiteboard_elements SET deleted = true, seq = $3, updated_by = $4, updated_at = now() WHERE board_id = $1 AND id = $2', [id, o.id, seq, u.name]);
        }
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
    bus.emit(id, { seq });
    return { seq };
  });

  // Cursor/Anwesenheit (nur im Speicher)
  app.post('/api/whiteboards/:id/presence', { ...guard, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req) => {
    const id = idOf(req);
    const u = mustUser(req);
    const b = z.object({ client: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/), x: coord.nullable(), y: coord.nullable(), color }).parse(req.body);
    await gate(req);
    if (!presence.has(id)) presence.set(id, new Map());
    const m = presence.get(id)!;
    if (m.size > 50 && !m.has(b.client)) return { ok: true };
    m.set(b.client, { client: b.client, sub: u.sub, name: u.name, x: b.x, y: b.y, color: b.color, at: Date.now() });
    bus.emit(id, { presence: true });
    return { ok: true };
  });

  // Long-Polling: Änderungen seit „after“; wartet bis zu 25 s, wenn es noch nichts Neues gibt
  app.get('/api/whiteboards/:id/changes', { ...guard, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req) => {
    const id = idOf(req);
    const q = z.object({ after: z.coerce.number().int().min(0), client: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/).optional(), wait: z.coerce.number().int().min(0).max(1).default(1) }).parse(req.query);
    await gate(req);
    const load = async () => {
      const b = await board(id);
      if (Number(b.seq) <= q.after) return { seq: b.seq, name: b.name, changes: [] as { id: string; deleted: boolean; data: BoardElement }[] };
      const { rows } = await pool.query<{ id: string; deleted: boolean; data: BoardElement }>(
        'SELECT id, deleted, data FROM whiteboard_elements WHERE board_id = $1 AND seq > $2 ORDER BY seq', [id, q.after]);
      return { seq: b.seq, name: b.name, changes: rows };
    };
    let r = await load();
    if (r.changes.length === 0 && q.wait) {
      const presenceBefore = JSON.stringify(livePresence(id, q.client));
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(t); bus.off(id, onEvt); req.raw.off('close', done); resolve(); };
        const onEvt = (e: { seq?: string; presence?: boolean; deleted?: boolean }) => {
          if (e.presence && JSON.stringify(livePresence(id, q.client)) === presenceBefore) return;
          done();
        };
        const t = setTimeout(done, POLL_MS);
        bus.on(id, onEvt);
        req.raw.on('close', done);
      });
      r = await load();
    }
    return { ...r, presence: livePresence(id, q.client) };
  });
}

/** Grabsteine nach einem Tag entfernen (alle Clients haben die Löschung bis dahin abgeholt oder laden neu). */
export async function purgeWhiteboardTombstones(pool: pg.Pool): Promise<number> {
  const r = await pool.query("DELETE FROM whiteboard_elements WHERE deleted AND updated_at < now() - interval '1 day'");
  return r.rowCount ?? 0;
}
