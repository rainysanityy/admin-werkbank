import type pg from 'pg';
import type { FastifyBaseLogger } from 'fastify';
import { notify } from './notify.js';
import { siteAndMain } from './sites.js';
import { nextStatus, runCheck, type MonitorSpec } from './checks.js';
import { sameSite } from './sitesSwitch.js';

interface DueMonitor extends MonitorSpec {
  id: string;
  site_id: string;
  name: string;
  status: string;
  fail_count: number;
  fail_threshold: number;
}

/** Führt eine Prüfung aus und speichert Ergebnis, Status und ggf. Statuswechsel. */
/** Liegt der Monitor gerade in einem Wartungsfenster? */
export const IN_MAINTENANCE_SQL = `EXISTS (SELECT 1 FROM maintenance_windows w
   WHERE w.cancelled_at IS NULL AND now() >= w.starts_at AND now() < w.ends_at AND ${sameSite('w.site_id', 'm.site_id')} AND (w.all_monitors OR m.id = ANY(w.monitor_ids)))`;

export async function checkAndStore(pool: pg.Pool, m: DueMonitor): Promise<{ status: string; message: string; latencyMs: number | null }> {
  const r = await runCheck(m);
  const maint = (await pool.query<{ x: boolean }>(`SELECT ${IN_MAINTENANCE_SQL} AS x FROM monitors m WHERE m.id = $1`, [m.id])).rows[0]?.x ?? false;
  if (maint) {
    // Wartung: Ergebnis speichern (markiert), Status „maintenance“, keine Statuswechsel und keine Alarme
    await pool.query('INSERT INTO monitor_checks (monitor_id, ok, status, latency_ms, message, maint) VALUES ($1,$2,$3,$4,$5,true)',
      [m.id, r.status !== 'down', r.status, r.latencyMs, r.message.slice(0, 500)]);
    await pool.query(`UPDATE monitors SET status = 'maintenance', fail_count = 0, last_checked_at = now(), last_message = $2, last_latency_ms = $3,
                        cert_expires_at = COALESCE($4, cert_expires_at), status_since = CASE WHEN status <> 'maintenance' THEN now() ELSE status_since END
                      WHERE id = $1`, [m.id, r.message.slice(0, 500), r.latencyMs, r.certExpiresAt]);
    return { status: 'maintenance', message: r.message, latencyMs: r.latencyMs };
  }
  // Nach einer Wartung neu bewerten wie nach dem Anlegen (kein „Wieder erreichbar“-Alarm)
  const prev = m.status === 'maintenance' ? 'pending' : m.status;
  const next = nextStatus(prev, m.status === 'maintenance' ? 0 : m.fail_count, r.status, m.fail_threshold);
  m = { ...m, status: prev };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'INSERT INTO monitor_checks (monitor_id, ok, status, latency_ms, message) VALUES ($1,$2,$3,$4,$5)',
      [m.id, r.status !== 'down', r.status, r.latencyMs, r.message.slice(0, 500)],
    );
    const changed = next.status !== m.status && next.status !== 'pending';
    await client.query(
      `UPDATE monitors SET status = $2, fail_count = $3, last_checked_at = now(), last_message = $4, last_latency_ms = $5,
              cert_expires_at = COALESCE($6, cert_expires_at), status_since = CASE WHEN $7 THEN now() ELSE status_since END
        WHERE id = $1`,
      [m.id, next.status, next.fails, r.message.slice(0, 500), r.latencyMs, r.certExpiresAt, changed],
    );
    if (changed) {
      await client.query('INSERT INTO monitor_events (monitor_id, from_status, to_status, message) VALUES ($1,$2,$3,$4)',
        [m.id, m.status, next.status, r.message.slice(0, 500)]);
      const bad = next.status === 'down' || next.status === 'warn';
      if (bad || (next.status === 'up' && (m.status === 'down' || m.status === 'warn'))) {
        for (const audience of siteAndMain(m.site_id)) await notify(client, {
          audience, kind: `monitor.${next.status}`,
          severity: next.status === 'down' ? 'error' : bad ? 'warning' : 'success',
          title: next.status === 'down' ? `Ausfall: ${m.name}` : bad ? `Warnung: ${m.name}` : `Wieder erreichbar: ${m.name}`,
          body: r.message.slice(0, 300), link: `/monitore/${m.id}`,
        });
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  return { status: next.status, message: r.message, latencyMs: r.latencyMs };
}

export const MONITOR_COLUMNS = `id, site_id, name, kind, target, port, timeout_ms, expect_status, keyword, verify_tls, cert_warn_days,
  status, fail_count, fail_threshold`;

/**
 * Scheduler: alle 5 s fällige Monitore holen und mit begrenzter Parallelität prüfen.
 * FOR UPDATE SKIP LOCKED + sofortiges Setzen von last_checked_at verhindert Doppelprüfungen,
 * falls doch zwei Instanzen laufen.
 */
export function startMonitorScheduler(pool: pg.Pool, log: FastifyBaseLogger, concurrency: number): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      // Wartungsfenster: Beginn sofort anzeigen, nach dem Ende sofort neu prüfen
      await pool.query(`UPDATE monitors m SET status = 'maintenance', status_since = now(), fail_count = 0
                          WHERE m.enabled AND m.status <> 'maintenance' AND ${IN_MAINTENANCE_SQL}`);
      await pool.query(`UPDATE monitors m SET status = 'pending', status_since = now(), last_checked_at = NULL
                          WHERE m.status = 'maintenance' AND NOT ${IN_MAINTENANCE_SQL}`);
      const { rows } = await pool.query<DueMonitor>(
        `UPDATE monitors SET last_checked_at = now()
          WHERE id IN (
            SELECT id FROM monitors
             WHERE enabled AND (last_checked_at IS NULL OR last_checked_at + make_interval(secs => interval_s) <= now())
             ORDER BY last_checked_at NULLS FIRST LIMIT 200 FOR UPDATE SKIP LOCKED)
          RETURNING ${MONITOR_COLUMNS}`,
      );
      const queue = [...rows];
      const worker = async () => {
        for (let m = queue.shift(); m; m = queue.shift()) {
          try { await checkAndStore(pool, m); } catch (err) { log.error({ err, monitor: m.id }, 'monitor check failed'); }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
    } catch (err) {
      log.error({ err }, 'monitor scheduler failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 5_000);
  timer.unref();
  setTimeout(() => void tick(), 3_000).unref();
  return () => clearInterval(timer);
}
