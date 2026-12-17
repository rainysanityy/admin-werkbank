/**
 * Schnellbefehle (SSH-Terminal): eigene Befehle je Person, für alle Server oder einen Server.
 * Nur die Person selbst sieht und ändert ihre Befehle. Ausgeführt wird im Browser über die laufende Sitzung
 * (wie getippt) – die Bildschirmausgabe landet wie immer in der verschlüsselten Aufzeichnung.
 */
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { HttpError, line, notFound, uuid } from '../util.js';

const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/g;
export const MAX_STEPS = 20;
const step = z.object({
  // ein Schritt = eine Zeile (Zeilenumbrüche wären ein zweiter, ungeprüfter Schritt)
  cmd: z.string().max(1000).transform((x) => x.replace(/\r\n?|\n/g, ' ').replace(CONTROL, '').trim()).pipe(z.string().min(1, 'Leerer Schritt').max(1000)),
  confirm: z.boolean().default(false),
});
const body = z.object({
  name: line(1, 60),
  category: line(0, 40).default(''),
  host_id: uuid.nullable().default(null),
  run: z.boolean().default(true),
  pinned: z.boolean().default(false),
  chain: z.enum(['and', 'seq']).default('and'),
  steps: z.array(step).min(1, 'Mindestens ein Schritt').max(MAX_STEPS).optional(),
  // älteres Format: ein Befehl, mehrere Zeilen = mehrere Schritte
  command: z.string().max(4000).optional(),
  confirm: z.boolean().default(false),
}).transform((b, ctx) => {
  const steps = b.steps ?? (b.command ?? '').split(/\r?\n/).map((x) => x.replace(CONTROL, '').trim()).filter(Boolean).slice(0, MAX_STEPS).map((cmd) => ({ cmd, confirm: b.confirm }));
  if (!steps.length) { ctx.addIssue({ code: 'custom', message: 'Mindestens ein Schritt', path: ['steps'] }); return z.NEVER; }
  const command = compileSteps(steps, b.chain);
  if (command.length > 4000) { ctx.addIssue({ code: 'custom', message: 'Befehl zu lang (höchstens 4000 Zeichen)', path: ['steps'] }); return z.NEVER; }
  return { name: b.name, category: b.category, host_id: b.host_id, run: b.run, pinned: b.pinned, chain: b.chain, steps, command, confirm: steps.some((x) => x.confirm) };
});
/** Schritte zu einer Zeile: && stoppt beim ersten Fehler, ; macht immer weiter */
export const compileSteps = (steps: { cmd: string }[], chain: 'and' | 'seq'): string => steps.map((x) => x.cmd).join(chain === 'and' ? ' && ' : '; ');
const COLS = 'id, host_id, name, category, command, steps, chain, run, pinned, confirm, sort';

export function registerSshSnippetRoutes(app: FastifyInstance, pool: pg.Pool, admin: { preHandler: preHandlerHookHandler }): void {
  // ?host_id=… → globale + die dieses Servers; ohne → alle eigenen (Verwaltung)
  app.get('/api/ssh/snippets', admin, async (req) => {
    const u = mustUser(req);
    const q = z.object({ host_id: uuid.optional() }).parse(req.query);
    const { rows } = await pool.query(
      `SELECT s.id, s.host_id, h.hostname AS host_name, s.name, s.category, s.command, s.steps, s.chain, s.run, s.pinned, s.confirm, s.sort FROM ssh_snippets s LEFT JOIN hosts h ON h.id = s.host_id
        WHERE s.owner_sub = $1 AND ($2::uuid IS NULL OR s.host_id IS NULL OR s.host_id = $2) ORDER BY lower(s.category), s.sort, lower(s.name)`, [u.sub, q.host_id ?? null]);
    return rows;
  });

  app.post('/api/ssh/snippets', admin, async (req, reply) => {
    const u = mustUser(req);
    const b = body.parse(req.body);
    const n = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM ssh_snippets WHERE owner_sub = $1', [u.sub])).rows[0]!.n;
    if (n >= 200) throw new HttpError(409, 'Höchstens 200 Schnellbefehle je Person.', 'ssh_snippets_too_many');
    const { rows } = await pool.query(
      `INSERT INTO ssh_snippets (owner_sub, host_id, name, command, run, confirm, category, pinned, chain, steps, sort)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, (SELECT coalesce(max(sort), 0) + 1 FROM ssh_snippets WHERE owner_sub = $1)) RETURNING ${COLS}`,
      [u.sub, b.host_id, b.name, b.command, b.run, b.confirm, b.category, b.pinned, b.chain, JSON.stringify(b.steps)]);
    await writeAudit(pool, req, { action: 'ssh.snippet.create', entityType: 'ssh', entityId: rows[0].id, details: { name: b.name, host_id: b.host_id, steps: b.steps.length, command: b.command.slice(0, 500) } });
    reply.code(201);
    return rows[0];
  });

  app.put('/api/ssh/snippets/:id', admin, async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = body.parse(req.body);
    const { rows } = await pool.query(
      `UPDATE ssh_snippets SET host_id=$3, name=$4, command=$5, run=$6, confirm=$7, category=$8, pinned=$9, chain=$10, steps=$11, updated_at=now()
        WHERE id=$1 AND owner_sub=$2 RETURNING ${COLS}`,
      [id, u.sub, b.host_id, b.name, b.command, b.run, b.confirm, b.category, b.pinned, b.chain, JSON.stringify(b.steps)]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'ssh.snippet.update', entityType: 'ssh', entityId: id, details: { name: b.name, host_id: b.host_id, steps: b.steps.length, command: b.command.slice(0, 500) } });
    return rows[0];
  });

  // Anheften (Knopf über dem Terminal) ohne den ganzen Befehl zu schicken
  app.put('/api/ssh/snippets/:id/pin', admin, async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const { pinned } = z.object({ pinned: z.boolean() }).parse(req.body);
    const r = await pool.query('UPDATE ssh_snippets SET pinned = $3 WHERE id = $1 AND owner_sub = $2', [id, u.sub, pinned]);
    if (!r.rowCount) throw notFound();
    return { ok: true };
  });

  // Reihenfolge der eigenen Befehle
  app.put('/api/ssh/snippets-order', admin, async (req) => {
    const u = mustUser(req);
    const ids = z.object({ ids: z.array(uuid).max(200) }).parse(req.body).ids;
    await pool.query(`UPDATE ssh_snippets s SET sort = o.i FROM unnest($2::uuid[]) WITH ORDINALITY AS o(id, i) WHERE s.id = o.id AND s.owner_sub = $1`, [u.sub, ids]);
    return { ok: true };
  });

  app.delete('/api/ssh/snippets/:id', admin, async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const { rows } = await pool.query<{ name: string }>('DELETE FROM ssh_snippets WHERE id = $1 AND owner_sub = $2 RETURNING name', [id, u.sub]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'ssh.snippet.delete', entityType: 'ssh', entityId: id, details: rows[0] });
    return { ok: true };
  });
}
