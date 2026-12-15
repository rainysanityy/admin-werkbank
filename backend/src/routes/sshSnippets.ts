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

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const body = z.object({
  name: line(1, 60),
  // Befehle: Zeilenumbrüche und Tabs bleiben erhalten, sonstige Steuerzeichen nicht
  command: z.string().max(4000).transform((s) => s.replace(CONTROL, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '')).pipe(z.string().min(1).max(4000)),
  host_id: uuid.nullable().default(null),
  run: z.boolean().default(true),
  confirm: z.boolean().default(false),
});
const COLS = 'id, host_id, name, command, run, confirm, sort';

export function registerSshSnippetRoutes(app: FastifyInstance, pool: pg.Pool, admin: { preHandler: preHandlerHookHandler }): void {
  // ?host_id=… → globale + die dieses Servers; ohne → alle eigenen (Verwaltung)
  app.get('/api/ssh/snippets', admin, async (req) => {
    const u = mustUser(req);
    const q = z.object({ host_id: uuid.optional() }).parse(req.query);
    const { rows } = await pool.query(
      `SELECT s.id, s.host_id, h.hostname AS host_name, s.name, s.command, s.run, s.confirm, s.sort FROM ssh_snippets s LEFT JOIN hosts h ON h.id = s.host_id
        WHERE s.owner_sub = $1 AND ($2::uuid IS NULL OR s.host_id IS NULL OR s.host_id = $2) ORDER BY s.sort, lower(s.name)`, [u.sub, q.host_id ?? null]);
    return rows;
  });

  app.post('/api/ssh/snippets', admin, async (req, reply) => {
    const u = mustUser(req);
    const b = body.parse(req.body);
    const n = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM ssh_snippets WHERE owner_sub = $1', [u.sub])).rows[0]!.n;
    if (n >= 200) throw new HttpError(409, 'Höchstens 200 Schnellbefehle je Person.', 'ssh_snippets_too_many');
    const { rows } = await pool.query(
      `INSERT INTO ssh_snippets (owner_sub, host_id, name, command, run, confirm, sort)
       VALUES ($1,$2,$3,$4,$5,$6, (SELECT coalesce(max(sort), 0) + 1 FROM ssh_snippets WHERE owner_sub = $1)) RETURNING ${COLS}`,
      [u.sub, b.host_id, b.name, b.command, b.run, b.confirm]);
    await writeAudit(pool, req, { action: 'ssh.snippet.create', entityType: 'ssh', entityId: rows[0].id, details: { name: b.name, host_id: b.host_id } });
    reply.code(201);
    return rows[0];
  });

  app.put('/api/ssh/snippets/:id', admin, async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = body.parse(req.body);
    const { rows } = await pool.query(
      `UPDATE ssh_snippets SET host_id=$3, name=$4, command=$5, run=$6, confirm=$7, updated_at=now() WHERE id=$1 AND owner_sub=$2 RETURNING ${COLS}`,
      [id, u.sub, b.host_id, b.name, b.command, b.run, b.confirm]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'ssh.snippet.update', entityType: 'ssh', entityId: id, details: { name: b.name, host_id: b.host_id } });
    return rows[0];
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
