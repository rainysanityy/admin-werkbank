/**
 * Türtransponder (Lager): Bestand, Ausgabe an Personen, Rückgabe, Verlust melden, Sperre im Schließsystem bestätigen.
 * Seite „Lager“ in der Rollenverwaltung (Lesen/Bearbeiten). Jede Aktion steht im Verlauf (append-only) und im Protokoll.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { siteForStock, stockScope } from '../sites.js';
import { requireAdmin } from '../toolAccess.js';
import { conflict, HttpError, line, notFound, text, uuid } from '../util.js';

export const T_KINDS = ['transponder', 'karte', 'schluessel'] as const;
export type TStatus = 'stock' | 'issued' | 'lost' | 'blocked' | 'retired';
export type TAction = 'issue' | 'return' | 'lost' | 'block' | 'retire';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT').nullable().default(null);
const base = {
  kind: z.enum(T_KINDS).default('transponder'),
  profile: line(0, 200).default(''),
  notes: text(0, 2000).default(''),
};
const createBody = z.object({ numbers: z.array(line(1, 60)).min(1).max(200), site_id: uuid.optional(), ...base }).strict();
const updateBody = z.object({ number: line(1, 60), site_id: uuid.optional(), ...base }).strict();
const actionBody = z.object({
  action: z.enum(['issue', 'return', 'lost', 'block', 'retire']),
  holder: line(0, 160).default(''),
  holder_sub: z.string().trim().regex(/^[A-Za-z0-9._:@-]{1,64}$/, 'Ungültige Konto-ID').optional(),
  holder_username: line(0, 120).default(''),
  department: line(0, 120).default(''),
  due_back: isoDate,
  ticket: line(0, 60).default(''),
  note: line(0, 500).default(''),
}).strict();

/** Erlaubte Übergänge: Ausgabe nur aus dem Bestand; Verlust aus Bestand/Ausgabe; Sperre nach Verlust;
 *  Rücknahme aus Ausgabe oder (wiedergefunden, neu freigeschaltet) aus Verlust/Sperre; Ausmustern aus Bestand/Sperre. */
export function nextTransponderStatus(cur: TStatus, a: TAction): TStatus | null {
  switch (a) {
    case 'issue': return cur === 'stock' ? 'issued' : null;
    case 'return': return cur === 'issued' || cur === 'lost' || cur === 'blocked' ? 'stock' : null;
    case 'lost': return cur === 'issued' || cur === 'stock' ? 'lost' : null;
    case 'block': return cur === 'lost' ? 'blocked' : null;
    case 'retire': return cur === 'stock' || cur === 'blocked' ? 'retired' : null;
  }
}

const SQL = `SELECT t.*, (SELECT s.name FROM sites s WHERE s.id = t.site_id) AS site_name, (t.status = 'issued' AND t.due_back IS NOT NULL AND t.due_back < current_date) AS overdue FROM transponders t`;

function pgError(e: unknown): never {
  const err = e as { code?: string; constraint?: string };
  if (err.code === '23505') throw conflict('Diese Transpondernummer ist an dieser Dienststelle schon erfasst.');
  throw e;
}

export type TransponderActionInput = z.input<typeof actionBody>;

/** Eine Transponder-Aktion in einer offenen Transaktion (Status prüfen, ändern, Verlauf). Liefert die Angaben für das Protokoll. */
export async function transponderAction(client: pg.PoolClient, id: string, input: TransponderActionInput, by: string, sites: string[]): Promise<Record<string, unknown>> {
  const b = actionBody.parse(input);
  if (b.action === 'issue' && !b.holder) throw new HttpError(400, 'Bitte angeben, wer den Transponder bekommt', 'transponder_holder');
  if (b.action === 'issue' && b.due_back && b.due_back < new Date().toISOString().slice(0, 10)) throw new HttpError(400, 'Das Rückgabedatum liegt in der Vergangenheit', 'transponder_due');
  const cur = (await client.query<{ status: TStatus; number: string; holder: string; holder_sub: string | null; ticket: string; site_id: string }>(
    'SELECT status, number, holder, holder_sub, ticket, site_id FROM transponders WHERE id = $1 AND site_id = ANY($2::uuid[]) FOR UPDATE', [id, sites])).rows[0];
  if (!cur) throw notFound();
  const next = nextTransponderStatus(cur.status, b.action);
  if (!next) throw new HttpError(409, `Transponder ${cur.number}: Diese Aktion passt nicht zum aktuellen Status`, 'transponder_status');
  const issue = b.action === 'issue';
  const holder = issue ? b.holder : cur.holder;
  const holderSub = issue ? b.holder_sub ?? null : cur.holder_sub;
  const ticket = b.ticket || (b.action === 'return' ? cur.ticket : '');
  if (issue) {
    await client.query(`UPDATE transponders SET status='issued', holder=$2, holder_sub=$3, holder_username=$4, department=$5, issued_at=now(), due_back=$6, ticket=$7, lost_at=NULL, updated_by=$8, updated_at=now() WHERE id=$1`,
      [id, b.holder, holderSub, b.holder_username, b.department, b.due_back, b.ticket, by]);
  } else if (b.action === 'return' || b.action === 'retire') {
    await client.query(`UPDATE transponders SET status=$2, holder='', holder_sub=NULL, holder_username='', department='', issued_at=NULL, due_back=NULL, ticket='', lost_at=NULL, updated_by=$3, updated_at=now() WHERE id=$1`,
      [id, next, by]);
  } else if (b.action === 'lost') {
    await client.query(`UPDATE transponders SET status='lost', lost_at=now(), updated_by=$2, updated_at=now() WHERE id=$1`, [id, by]);
  } else {
    await client.query(`UPDATE transponders SET status='blocked', updated_by=$2, updated_at=now() WHERE id=$1`, [id, by]);
  }
  await client.query(`INSERT INTO transponder_events (transponder_id, number, kind, holder, holder_sub, ticket, note, created_by, site_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [id, cur.number, b.action, holder, holderSub, ticket, b.note, by, cur.site_id]);
  return { number: cur.number, from: cur.status, to: next, holder, ticket };
}

export async function transponderRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;
  const idParam = (req: { params: unknown }) => uuid.parse((req.params as { id: string }).id);

  app.get('/api/stock/transponders', async (req) => {
    const { rows } = await pool.query(`${SQL} WHERE t.site_id = ANY($1::uuid[]) ORDER BY lower(t.number)`, [await stockScope(pool, req)]);
    return rows;
  });

  app.get('/api/stock/transponders/:id/events', async (req) => {
    const id = idParam(req);
    return (await pool.query('SELECT * FROM transponder_events WHERE transponder_id = $1 AND site_id = ANY($2::uuid[]) ORDER BY created_at DESC, id DESC LIMIT 500', [id, await stockScope(pool, req)])).rows;
  });

  // Einen oder mehrere Transponder (z. B. eine Lieferung) in den Bestand aufnehmen
  app.post('/api/stock/transponders', async (req, reply) => {
    const u = mustUser(req);
    const b = createBody.parse(req.body);
    const site = await siteForStock(pool, u, b.site_id);
    const numbers = [...new Set(b.numbers.map((n) => n.trim()))];
    const client = await pool.connect();
    const ids: string[] = [];
    try {
      await client.query('BEGIN');
      for (const n of numbers) {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO transponders (number, kind, profile, notes, created_by, updated_by, site_id) VALUES ($1,$2,$3,$4,$5,$5,$6) RETURNING id`,
          [n, b.kind, b.profile, b.notes, u.username, site]);
        ids.push(rows[0]!.id);
        await client.query(`INSERT INTO transponder_events (transponder_id, number, kind, created_by, site_id) VALUES ($1,$2,'create',$3,$4)`, [rows[0]!.id, n, u.username, site]);
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); pgError(e); } finally { client.release(); }
    await writeAudit(pool, req, { action: 'transponder.create', entityType: 'stock', entityId: ids[0]!, details: { count: ids.length, numbers: numbers.slice(0, 20), profile: b.profile } });
    reply.code(201);
    return { ids };
  });

  app.put('/api/stock/transponders/:id', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const b = updateBody.parse(req.body);
    const sites = await stockScope(pool, req);
    const old = (await pool.query<{ site_id: string }>('SELECT site_id FROM transponders WHERE id = $1 AND site_id = ANY($2::uuid[])', [id, sites])).rows[0];
    if (!old) throw notFound();
    // andere Dienststelle: nur eine eigene, aktive
    const site = b.site_id && b.site_id !== old.site_id ? await siteForStock(pool, u, b.site_id) : old.site_id;
    try {
      const r = await pool.query(`UPDATE transponders SET number=$2, kind=$3, profile=$4, notes=$5, updated_by=$6, updated_at=now(), site_id=$7 WHERE id=$1 AND site_id = $8`,
        [id, b.number, b.kind, b.profile, b.notes, u.username, site, old.site_id]);
      if (!r.rowCount) throw notFound();
    } catch (e) { pgError(e); }
    await pool.query(`INSERT INTO transponder_events (transponder_id, number, kind, note, created_by, site_id) VALUES ($1,$2,'update',$3,$4,$5)`, [id, b.number, b.profile ? `Profil: ${b.profile}`.slice(0, 500) : '', u.username, site]);
    await writeAudit(pool, req, { action: 'transponder.update', entityType: 'stock', entityId: id, details: { number: b.number, profile: b.profile } });
    return (await pool.query(`${SQL} WHERE t.id = $1`, [id])).rows[0];
  });

  // Ausgeben, zurücknehmen, Verlust melden, Sperre bestätigen, ausmustern
  app.post('/api/stock/transponders/:id/action', async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const b = actionBody.parse(req.body);
    const sites = await stockScope(pool, req);
    const client = await pool.connect();
    let audit: Record<string, unknown>;
    try {
      await client.query('BEGIN');
      audit = await transponderAction(client, id, b, u.username, sites);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
    await writeAudit(pool, req, { action: `transponder.${b.action}`, entityType: 'stock', entityId: id, details: audit });
    return (await pool.query(`${SQL} WHERE t.id = $1`, [id])).rows[0];
  });

  // Löschen nur durch Admins und nur, solange nicht ausgegeben (Fehlerfassung); sonst ausmustern
  app.delete('/api/stock/transponders/:id', { preHandler: requireAdmin }, async (req) => {
    const u = mustUser(req);
    const id = idParam(req);
    const { rows } = await pool.query<{ number: string; status: string; site_id: string }>('SELECT number, status, site_id FROM transponders WHERE id = $1 AND site_id = ANY($2::uuid[])', [id, await stockScope(pool, req)]);
    if (!rows[0]) throw notFound();
    if (rows[0].status === 'issued' || rows[0].status === 'lost') throw new HttpError(409, 'Ausgegebene oder verlorene Transponder können nicht gelöscht werden', 'transponder_in_use');
    await pool.query(`INSERT INTO transponder_events (transponder_id, number, kind, created_by, site_id) VALUES ($1,$2,'delete',$3,$4)`, [id, rows[0].number, u.username, rows[0].site_id]);
    await pool.query('DELETE FROM transponders WHERE id = $1', [id]);
    await writeAudit(pool, req, { action: 'transponder.delete', entityType: 'stock', entityId: id, siteId: rows[0].site_id, details: { number: rows[0].number, status: rows[0].status } });
    return { ok: true };
  });
}

/** Hinweise für die Glocke: verlorene, noch nicht gesperrte Transponder; überfällige Rückgaben */
export const TRANSPONDER_NOTICE_SQL = `SELECT id, site_id, number, holder, status, due_back, lost_at,
    (status = 'lost' AND lost_at < now() - interval '4 hours') AS lost_unblocked,
    (status = 'issued' AND due_back IS NOT NULL AND due_back < current_date) AS overdue
  FROM transponders WHERE (status = 'lost' AND lost_at < now() - interval '4 hours') OR (status = 'issued' AND due_back IS NOT NULL AND due_back < current_date)`;
