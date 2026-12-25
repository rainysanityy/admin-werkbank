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
import { requireSite, visibleSites } from '../sites.js';
import { HttpError, line, notFound, uuid } from '../util.js';
import { SNIPPET_BUILTINS, type BuiltinSnippet } from '../sshSnippetBuiltins.js';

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
  description: z.string().max(400).transform((x) => x.replace(/\r\n?|\n/g, ' ').replace(CONTROL, '').trim()).default(''),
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
  return { name: b.name, category: b.category, description: b.description, host_id: b.host_id, run: b.run, pinned: b.pinned, chain: b.chain, steps, command, confirm: steps.some((x) => x.confirm) };
});
/** Schritte zu einer Zeile: && stoppt beim ersten Fehler, ; macht immer weiter */
export const compileSteps = (steps: { cmd: string }[], chain: 'and' | 'seq'): string => steps.map((x) => x.cmd).join(chain === 'and' ? ' && ' : '; ');
const COLS = 'id, host_id, name, category, description, command, steps, chain, run, pinned, confirm, sort, builtin, builtin_rev';

/** Mitgelieferte Befehle als Zeilen (fertige Befehlszeile wie beim Speichern) */
const catalogRows = (list: BuiltinSnippet[]) => list.map((b, i) => ({
  key: b.key, rev: b.rev, name: b.name, category: b.category, description: b.description, chain: b.chain, run: b.run,
  steps: b.steps, command: compileSteps(b.steps, b.chain), confirm: b.steps.some((x) => x.confirm), ord: i + 1,
}));
const CAT = `jsonb_to_recordset($2::jsonb) AS c(key text, rev int, name text, category text, description text, chain text, run boolean, steps jsonb, command text, confirm boolean, ord int)`;

/**
 * Mitgelieferte Befehle einer Person geben: noch nie gesehene anlegen (gelöschte bleiben weg),
 * unveränderte Kopien auf den neuen Stand bringen (angepasste – builtin_rev NULL – bleiben, wie sie sind).
 */
export async function ensureBuiltins(pool: pg.Pool, sub: string, list: BuiltinSnippet[] = SNIPPET_BUILTINS): Promise<void> {
  const cat = JSON.stringify(catalogRows(list));
  await pool.query(
    `WITH c AS (SELECT * FROM ${CAT}),
          seen AS (INSERT INTO ssh_snippet_builtins_seen (owner_sub, builtin) SELECT $1, key FROM c ON CONFLICT DO NOTHING RETURNING builtin)
     INSERT INTO ssh_snippets (owner_sub, host_id, name, category, description, command, steps, chain, run, confirm, pinned, builtin, builtin_rev, sort)
     SELECT $1, NULL, c.name, c.category, c.description, c.command, c.steps, c.chain, c.run, c.confirm, false, c.key, c.rev,
            (SELECT coalesce(max(sort), 0) FROM ssh_snippets WHERE owner_sub = $1) + c.ord
       FROM c JOIN seen ON seen.builtin = c.key
     ON CONFLICT DO NOTHING`, [sub, cat]);
  await pool.query(
    `UPDATE ssh_snippets s SET name = c.name, category = c.category, description = c.description, command = c.command, steps = c.steps,
            chain = c.chain, run = c.run, confirm = c.confirm, builtin_rev = c.rev, updated_at = now()
       FROM ${CAT} WHERE s.owner_sub = $1 AND s.builtin = c.key AND s.builtin_rev IS NOT NULL AND s.builtin_rev < c.rev`, [sub, cat]);
}

export function registerSshSnippetRoutes(app: FastifyInstance, pool: pg.Pool, admin: { preHandler: preHandlerHookHandler }): void {
  // ?host_id=… → globale + die dieses Servers; ohne → alle eigenen (Verwaltung)
  app.get('/api/ssh/snippets', admin, async (req) => {
    const u = mustUser(req);
    const q = z.object({ host_id: uuid.optional() }).parse(req.query);
    await ensureBuiltins(pool, u.sub);
    const { rows } = await pool.query(
      `SELECT s.id, s.host_id, h.hostname AS host_name, s.name, s.category, s.description, s.command, s.steps, s.chain, s.run, s.pinned, s.confirm, s.sort,
              s.builtin, s.builtin_rev FROM ssh_snippets s LEFT JOIN hosts h ON h.id = s.host_id AND h.site_id = ANY($3::uuid[])
        WHERE s.owner_sub = $1 AND ($2::uuid IS NULL OR s.host_id IS NULL OR s.host_id = $2) ORDER BY lower(s.category), s.sort, lower(s.name)`, [u.sub, q.host_id ?? null, (await visibleSites(pool, u)).map((s) => s.id)]);
    return rows;
  });

  app.post('/api/ssh/snippets', admin, async (req, reply) => {
    const u = mustUser(req);
    const b = body.parse(req.body);
    if (b.host_id) await requireSite(pool, req, 'hosts', b.host_id);
    const n = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM ssh_snippets WHERE owner_sub = $1', [u.sub])).rows[0]!.n;
    if (n >= 200) throw new HttpError(409, 'Höchstens 200 Schnellbefehle je Person.', 'ssh_snippets_too_many');
    const { rows } = await pool.query(
      `INSERT INTO ssh_snippets (owner_sub, host_id, name, command, run, confirm, category, pinned, chain, steps, description, sort)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, (SELECT coalesce(max(sort), 0) + 1 FROM ssh_snippets WHERE owner_sub = $1)) RETURNING ${COLS}`,
      [u.sub, b.host_id, b.name, b.command, b.run, b.confirm, b.category, b.pinned, b.chain, JSON.stringify(b.steps), b.description]);
    await writeAudit(pool, req, { action: 'ssh.snippet.create', entityType: 'ssh', entityId: rows[0].id, details: { name: b.name, host_id: b.host_id, steps: b.steps.length, command: b.command.slice(0, 500) } });
    reply.code(201);
    return rows[0];
  });

  app.put('/api/ssh/snippets/:id', admin, async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = body.parse(req.body);
    // Bezug auf einen Server nur prüfen, wenn er sich ändert (der Server kann inzwischen umgezogen sein)
    const before = (await pool.query<{ host_id: string | null }>('SELECT host_id FROM ssh_snippets WHERE id = $1 AND owner_sub = $2', [id, u.sub])).rows[0];
    if (!before) throw notFound();
    if (b.host_id && b.host_id !== before.host_id) await requireSite(pool, req, 'hosts', b.host_id);
    const { rows } = await pool.query(
      // Mitgelieferter Befehl: nur bei geändertem Inhalt als „angepasst“ markieren (dann kein Nachziehen mehr)
      `UPDATE ssh_snippets SET host_id=$3, name=$4, command=$5, run=$6, confirm=$7, category=$8, pinned=$9, chain=$10, steps=$11, description=$12,
              builtin_rev = CASE WHEN name=$4 AND command=$5 AND run=$6 AND category=$8 AND chain=$10 AND steps=$11::jsonb AND description=$12 THEN builtin_rev ELSE NULL END,
              updated_at=now()
        WHERE id=$1 AND owner_sub=$2 RETURNING ${COLS}`,
      [id, u.sub, b.host_id, b.name, b.command, b.run, b.confirm, b.category, b.pinned, b.chain, JSON.stringify(b.steps), b.description]);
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

  // Mitgelieferte Befehle: Liste mit eigenem Stand (aktiv, angepasst, ausgeblendet)
  app.get('/api/ssh/snippet-builtins', admin, async (req) => {
    const u = mustUser(req);
    await ensureBuiltins(pool, u.sub);
    const { rows } = await pool.query<{ id: string; builtin: string; builtin_rev: number | null }>(
      'SELECT id, builtin, builtin_rev FROM ssh_snippets WHERE owner_sub = $1 AND builtin IS NOT NULL', [u.sub]);
    return SNIPPET_BUILTINS.map((b) => {
      const r = rows.find((x) => x.builtin === b.key);
      return { ...b, command: compileSteps(b.steps, b.chain), snippet_id: r?.id ?? null, state: !r ? 'hidden' : r.builtin_rev === null ? 'changed' : 'active' };
    });
  });

  // Wiederherstellen: mit key einen (ausgeblendet → wieder da, angepasst → Original), ohne key alle ausgeblendeten
  app.post('/api/ssh/snippet-builtins/restore', admin, async (req) => {
    const u = mustUser(req);
    const { key } = z.object({ key: z.string().max(60).optional() }).parse(req.body ?? {});
    const list = key ? SNIPPET_BUILTINS.filter((b) => b.key === key) : SNIPPET_BUILTINS;
    if (!list.length) throw notFound();
    const keys = list.map((b) => b.key);
    await pool.query(
      `DELETE FROM ssh_snippet_builtins_seen e WHERE e.owner_sub = $1 AND e.builtin = ANY($2::text[])
         AND NOT EXISTS (SELECT 1 FROM ssh_snippets s WHERE s.owner_sub = $1 AND s.builtin = e.builtin)`, [u.sub, keys]);
    if (key) await pool.query('UPDATE ssh_snippets SET builtin_rev = 0 WHERE owner_sub = $1 AND builtin = $2', [u.sub, key]);
    await ensureBuiltins(pool, u.sub, list);
    await writeAudit(pool, req, { action: 'ssh.snippet.restore', entityType: 'ssh', entityId: key ?? 'alle', details: { keys } });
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
