/**
 * Aufbewahrung der SSH- und RDP-Aufzeichnungen.
 *
 * - Frist je Art (Tage): ältere Sitzungen samt Aufzeichnung werden gelöscht (ON DELETE CASCADE auf die Blöcke).
 * - Speichergrenze (MB, 0 = keine): liegt die Summe aller Aufzeichnungen darüber, werden die ältesten
 *   beendeten Sitzungen zuerst gelöscht, bis die Summe wieder darunter liegt. Laufende Sitzungen bleiben.
 * - Werte aus .env (SSH_RECORDING_DAYS, RDP_RECORDING_DAYS, RECORDING_MAX_MB), in der Oberfläche
 *   überschreibbar (Tabelle recording_retention). Jede Löschung steht im Protokoll, die Glocke warnt
 *   ab 90 % der Grenze.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { notify } from '../notify.js';
import { requireAdmin } from '../toolAccess.js';
import { purgeRdpSessions } from './rdp.js';
import { purgeSshSessions } from './ssh.js';

export interface RetentionDefaults { sshDays: number; rdpDays: number; maxMb: number; sshMaxHours: number; rdpMaxHours: number }
export interface Retention { sshDays: number; rdpDays: number; maxMb: number; custom: boolean; updatedAt: string | null; updatedBy: string }

const MB = 1024 * 1024;

export async function effectiveRetention(pool: pg.Pool, d: RetentionDefaults): Promise<Retention> {
  const { rows } = await pool.query('SELECT ssh_days, rdp_days, max_mb, updated_at, updated_by FROM recording_retention WHERE id');
  const r = rows[0] as { ssh_days: number | null; rdp_days: number | null; max_mb: number | null; updated_at: Date; updated_by: string } | undefined;
  return {
    sshDays: r?.ssh_days ?? d.sshDays, rdpDays: r?.rdp_days ?? d.rdpDays, maxMb: r?.max_mb ?? d.maxMb,
    custom: !!r && (r.ssh_days !== null || r.rdp_days !== null || r.max_mb !== null),
    updatedAt: r ? r.updated_at.toISOString() : null, updatedBy: r?.updated_by ?? '',
  };
}

export interface Usage { count: number; bytes: number; oldest: string | null }
export async function recordingUsage(pool: pg.Pool): Promise<{ ssh: Usage; rdp: Usage }> {
  const q = (sess: string, rec: string, col: string) => pool.query(
    `SELECT (SELECT count(*) FROM ${sess})::int AS count, (SELECT min(created_at) FROM ${sess}) AS oldest,
            coalesce((SELECT sum(octet_length(${col})) FROM ${rec}), 0)::bigint AS bytes`);
  const [s, r] = await Promise.all([q('ssh_sessions', 'ssh_recordings', 'enc_data'), q('rdp_sessions', 'rdp_recordings', 'data')]);
  const u = (x: { count: number; oldest: Date | null; bytes: string }): Usage => ({ count: x.count, bytes: Number(x.bytes), oldest: x.oldest ? x.oldest.toISOString() : null });
  return { ssh: u(s.rows[0]), rdp: u(r.rows[0]) };
}

/** Speichergrenze: älteste beendete Sitzungen löschen, bis die Summe unter maxMb liegt (laufende zählen zuerst, dann neueste zuerst). */
export async function enforceRecordingCap(pool: pg.Pool, maxMb: number): Promise<{ ssh: number; rdp: number; bytes: number }> {
  if (maxMb <= 0) return { ssh: 0, rdp: 0, bytes: 0 };
  const { rows } = await pool.query(
    `WITH s AS (
       SELECT 'ssh' AS kind, x.id, x.created_at, x.status IN ('active','pending') AS live,
              coalesce((SELECT sum(octet_length(r.enc_data)) FROM ssh_recordings r WHERE r.session_id = x.id), 0) AS bytes
         FROM ssh_sessions x
       UNION ALL
       SELECT 'rdp', x.id, x.created_at, x.status IN ('active','pending'),
              coalesce((SELECT sum(octet_length(r.data)) FROM rdp_recordings r WHERE r.session_id = x.id), 0)
         FROM rdp_sessions x
     ), c AS (SELECT kind, id, live, bytes, sum(bytes) OVER (ORDER BY live DESC, created_at DESC, id) AS cum FROM s)
     SELECT kind, id, bytes::bigint AS bytes FROM c WHERE cum > $1 AND NOT live AND bytes > 0`, [maxMb * MB]);
  const ids = (k: string) => rows.filter((r) => r.kind === k).map((r) => r.id as string);
  const ssh = ids('ssh'), rdp = ids('rdp');
  if (ssh.length) await pool.query('DELETE FROM ssh_sessions WHERE id = ANY($1::uuid[])', [ssh]);
  if (rdp.length) await pool.query('DELETE FROM rdp_sessions WHERE id = ANY($1::uuid[])', [rdp]);
  return { ssh: ssh.length, rdp: rdp.length, bytes: rows.reduce((a, r) => a + Number(r.bytes), 0) };
}

export interface RetentionResult { ageSsh: number; ageRdp: number; capSsh: number; capRdp: number; capMb: number; usedMb: number; maxMb: number }

/** Stündlich (Hinweis-Job) und auf Knopfdruck: Frist, Speichergrenze, Protokoll, Glocke. */
export async function runRecordingRetention(pool: pg.Pool, d: RetentionDefaults, req: Parameters<typeof writeAudit>[1] = null): Promise<RetentionResult> {
  const ret = await effectiveRetention(pool, d);
  const ageSsh = await purgeSshSessions(pool, ret.sshDays, d.sshMaxHours);
  const ageRdp = await purgeRdpSessions(pool, ret.rdpDays, d.rdpMaxHours);
  if (ageSsh || ageRdp)
    await writeAudit(pool, req, { action: 'recording.purge', entityType: 'recording',
      details: { reason: 'Aufbewahrungsfrist', ssh: ageSsh, rdp: ageRdp, ssh_days: ret.sshDays, rdp_days: ret.rdpDays } });
  const cap = await enforceRecordingCap(pool, ret.maxMb);
  if (cap.ssh || cap.rdp) {
    await writeAudit(pool, req, { action: 'recording.purge', entityType: 'recording',
      details: { reason: 'Speichergrenze', ssh: cap.ssh, rdp: cap.rdp, freed_mb: Math.round(cap.bytes / MB), max_mb: ret.maxMb } });
    await notify(pool, { audience: 'admin', kind: 'recording.cap', severity: 'info',
      title: 'Speichergrenze der Aufzeichnungen erreicht',
      body: `${cap.ssh + cap.rdp} älteste Sitzungen gelöscht (${Math.round(cap.bytes / MB)} MB), Grenze ${ret.maxMb} MB.`,
      link: '/sicherheit/ssh-sitzungen', dedupeKey: `recording-cap:${new Date().toISOString().slice(0, 10)}` });
  }
  const u = await recordingUsage(pool);
  const usedMb = Math.round((u.ssh.bytes + u.rdp.bytes) / MB);
  if (ret.maxMb > 0 && usedMb >= ret.maxMb * 0.9)
    await notify(pool, { audience: 'admin', kind: 'recording.full', severity: 'warning',
      title: `Aufzeichnungen belegen ${usedMb} von ${ret.maxMb} MB`,
      body: 'Laufende Sitzungen werden nicht gelöscht. Grenze oder Aufbewahrung unter Sicherheit → SSH-Sitzungen anpassen.',
      link: '/sicherheit/ssh-sitzungen', dedupeKey: `recording-full:${new Date().toISOString().slice(0, 10)}` });
  return { ageSsh, ageRdp, capSsh: cap.ssh, capRdp: cap.rdp, capMb: Math.round(cap.bytes / MB), usedMb, maxMb: ret.maxMb };
}

const putBody = z.object({
  ssh_days: z.number().int().min(1).max(3650),
  rdp_days: z.number().int().min(1).max(3650),
  max_mb: z.number().int().min(0).max(10_000_000),
}).strict();

export async function recordingRoutes(app: FastifyInstance, opts: { pool: pg.Pool; defaults: RetentionDefaults }): Promise<void> {
  const { pool, defaults } = opts;
  const admin = { preHandler: requireAdmin };

  const view = async () => {
    const [r, u] = await Promise.all([effectiveRetention(pool, defaults), recordingUsage(pool)]);
    return {
      ssh_days: r.sshDays, rdp_days: r.rdpDays, max_mb: r.maxMb, custom: r.custom, updated_at: r.updatedAt, updated_by: r.updatedBy,
      defaults: { ssh_days: defaults.sshDays, rdp_days: defaults.rdpDays, max_mb: defaults.maxMb },
      usage: {
        ssh: { count: u.ssh.count, mb: Math.round((u.ssh.bytes / MB) * 10) / 10, oldest: u.ssh.oldest },
        rdp: { count: u.rdp.count, mb: Math.round((u.rdp.bytes / MB) * 10) / 10, oldest: u.rdp.oldest },
        total_mb: Math.round(((u.ssh.bytes + u.rdp.bytes) / MB) * 10) / 10,
      },
    };
  };

  app.get('/api/recordings/retention', admin, async () => view());

  app.put('/api/recordings/retention', admin, async (req) => {
    const b = putBody.parse(req.body);
    const user = mustUser(req);
    const before = await effectiveRetention(pool, defaults);
    await pool.query(
      `INSERT INTO recording_retention (id, ssh_days, rdp_days, max_mb, updated_at, updated_by) VALUES (TRUE, $1, $2, $3, now(), $4)
       ON CONFLICT (id) DO UPDATE SET ssh_days = $1, rdp_days = $2, max_mb = $3, updated_at = now(), updated_by = $4`,
      [b.ssh_days, b.rdp_days, b.max_mb, (user.name || user.username).slice(0, 120)]);
    await writeAudit(pool, req, { action: 'recording.retention.update', entityType: 'recording',
      details: { before: { ssh_days: before.sshDays, rdp_days: before.rdpDays, max_mb: before.maxMb }, after: b } });
    return view();
  });

  // Standardwerte aus der Installation (.env) wieder gelten lassen
  app.delete('/api/recordings/retention', admin, async (req) => {
    const user = mustUser(req);
    await pool.query('UPDATE recording_retention SET ssh_days = NULL, rdp_days = NULL, max_mb = NULL, updated_at = now(), updated_by = $1 WHERE id',
      [(user.name || user.username).slice(0, 120)]);
    await writeAudit(pool, req, { action: 'recording.retention.reset', entityType: 'recording',
      details: { ssh_days: defaults.sshDays, rdp_days: defaults.rdpDays, max_mb: defaults.maxMb } });
    return view();
  });

  app.post('/api/recordings/retention/run', { ...admin, config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const r = await runRecordingRetention(pool, defaults, req);
    return { result: r, ...(await view()) };
  });
}
