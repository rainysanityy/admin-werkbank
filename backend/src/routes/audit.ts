import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { APP_VERSION } from '../config.js';
import { pagination } from '../util.js';

export async function auditRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;

  app.get('/api/me', async (req) => ({ ...req.user, version: APP_VERSION }));

  app.get('/api/audit', async (req) => {
    const q = pagination.extend({ entity: z.enum(['', 'monitor', 'host', 'subnet', 'vault', 'tool', 'user', 'system']).default('') }).parse(req.query);
    const where = q.entity ? 'WHERE entity_type = $3' : '';
    const params: unknown[] = [q.pageSize, (q.page - 1) * q.pageSize];
    if (q.entity) params.push(q.entity);
    const [items, total] = await Promise.all([
      pool.query(`SELECT id, ts, actor_name, action, entity_type, entity_id, outcome, details FROM audit_log ${where} ORDER BY id DESC LIMIT $1 OFFSET $2`, params),
      pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log ${q.entity ? 'WHERE entity_type = $1' : ''}`, q.entity ? [q.entity] : []),
    ]);
    return { items: items.rows, total: total.rows[0]?.n ?? 0 };
  });
}
