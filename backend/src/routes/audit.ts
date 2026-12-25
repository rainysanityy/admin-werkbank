import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { loadChain, verifyRows, writeCheckpoint, type AuditKey } from '../auditChain.js';
import { APP_VERSION } from '../config.js';
import { mustUser } from '../auth.js';
import { auditFilter, seesFullAudit } from '../sites.js';
import { SITES_ON } from '../sitesSwitch.js';
import { HttpError, pagination } from '../util.js';

export async function auditRoutes(app: FastifyInstance, opts: { pool: pg.Pool; auditKey?: AuditKey | null }): Promise<void> {
  const { pool } = opts;
  const key = opts.auditKey ?? null;

  app.get('/api/audit', async (req) => {
    const q = pagination.extend({ entity: z.enum(['', 'monitor', 'host', 'subnet', 'vault', 'tool', 'user', 'system', 'stock', 'task', 'onboarding', 'offboarding', 'meeting', 'team_calendar', 'site']).default('') }).parse(req.query);
    // $1 = Bereich ('' = alle)
    const f = await auditFilter(pool, mustUser(req), 2);
    const where = `WHERE ($1 = '' OR entity_type = $1) AND ${f.sql}`;
    const params: unknown[] = [q.entity, ...f.params];
    const [items, total] = await Promise.all([
      pool.query(`SELECT id, ts, actor_name, action, entity_type, entity_id, outcome, details, chain_v, prev_hash, row_hash FROM audit_log ${where} ORDER BY id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, q.pageSize, (q.page - 1) * q.pageSize]),
      pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log ${where}`, params),
    ]);
    return { items: items.rows, total: total.rows[0]?.n ?? 0, limited: f.params.length > 0 };
  });

  // Hashkette vollständig nachrechnen; nur bei intakter Kette wird danach ein neuer signierter Checkpoint gesetzt
  app.post('/api/audit/verify', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const started = Date.now();
    const { rows, anchors } = await loadChain(pool);
    const result = verifyRows(rows, anchors, key);
    await writeAudit(pool, req, { action: 'audit.verify', entityType: 'system', entityId: 'audit_log',
      outcome: result.ok ? 'success' : 'failure', details: { entries: result.entries, problems: result.problems.length } });
    const checkpoint = result.ok ? await writeCheckpoint(pool, key) : null;
    return { ...result, checkedAt: new Date().toISOString(), durationMs: Date.now() - started, checkpoint };
  });

  // Export für die Prüfung außerhalb der Werkbank (scripts/verify-audit.mjs): JSON Lines mit allen gehashten Feldern
  app.get('/api/audit/export', { config: { rateLimit: { max: 3, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!(await seesFullAudit(pool, mustUser(req)))) throw new HttpError(403, SITES_ON ? 'Das vollständige Protokoll exportieren nur Admins der Haupt-Dienststelle.' : 'Das Protokoll enthält Vorgänge zu Vault-Einträgen, die Sie nicht sehen dürfen. Der Export ist deshalb gesperrt.', 'site_main_only');
    const { rows, anchors } = await loadChain(pool);
    await writeAudit(pool, req, { action: 'audit.export', entityType: 'system', entityId: 'audit_log', details: { entries: rows.length } });
    const stamp = new Date().toISOString();
    const lines = [
      JSON.stringify({ type: 'meta', format: 'werkbank-audit-export', version: 1, exportedAt: stamp, app: APP_VERSION, entries: rows.length, anchors: anchors.length }),
      ...anchors.map((a) => JSON.stringify({ type: 'anchor', ...a })),
      ...rows.map((r) => JSON.stringify({ type: 'entry', ...r })),
    ];
    reply.header('content-type', 'application/x-ndjson; charset=utf-8')
      .header('content-disposition', `attachment; filename="werkbank-protokoll-${stamp.slice(0, 19).replace(/[:T]/g, '-')}.jsonl"`)
      .header('cache-control', 'no-store');
    return `${lines.join('\n')}\n`;
  });
}
