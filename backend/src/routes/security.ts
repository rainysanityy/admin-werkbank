/**
 * Sicherheit über alle Server (nur Admins):
 *  - Härtung aller Server: der Patch-Agent schickt den Bericht der BSI-Härtung (security-report.sh) mit.
 *  - Anmeldungen: fehlgeschlagene SSH-/sudo-Anmeldungen und erfolgreiche SSH-Anmeldungen aus dem Journal der Server.
 *    Glocke bei Häufungen (LOGIN_FAIL_BURST in LOGIN_FAIL_WINDOW_MIN) und bei Anmeldungen außerhalb der Arbeitszeit.
 * Der Agent pusht nur (POST /api/agent/security-report, Token je Server wie beim Patch-Stand) – die Werkbank bekommt
 * keinen Zugang zu den Servern. Gespeichert werden nur Zeitpunkt, Art, Benutzername und Quell-IP, keine Kennwörter.
 */
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { notifySite } from '../notify.js';
import { requireSite, siteScope } from '../sites.js';
import { requireAdmin } from '../toolAccess.js';
import { notFound, uuid } from '../util.js';
import { reportSchema, summarize } from './hardening.js';
import { enrichChecks } from '../hardeningCatalog.js';
import { heapSummary } from '../heapHardening.js';
import { authenticateAgent } from './patches.js';
import { fileDecoyHits, loginDecoyHits } from './honeytokens.js';

export interface LoginPolicy {
  /** so viele Fehlversuche je Server im Zeitfenster → Glocke */
  failBurst: number;
  failWindowMin: number;
  /** Arbeitszeit: Stunden [von, bis) und Wochentage (1 = Montag … 7 = Sonntag) in der Zeitzone tz */
  hours: [number, number];
  days: number[];
  tz: string;
  retentionDays: number;
}

export const DEFAULT_LOGIN_POLICY: LoginPolicy = { failBurst: 10, failWindowMin: 15, hours: [6, 20], days: [1, 2, 3, 4, 5], tz: 'Europe/Berlin', retentionDays: 180 };

/** "06-20" → [6, 20]; "1-5" bzw. "1,2,3,4,5,6" → Wochentage */
export function parseHours(s: string): [number, number] {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(s.trim());
  if (!m) throw new Error('LOGIN_HOURS muss z. B. 06-20 sein');
  const a = Number(m[1]), b = Number(m[2]);
  if (a > 23 || b > 24 || a >= b) throw new Error('LOGIN_HOURS: Beginn muss vor dem Ende liegen (0–24)');
  return [a, b];
}
export function parseDays(s: string): number[] {
  const out = new Set<number>();
  for (const part of s.split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([1-7])(?:-([1-7]))?$/.exec(part);
    if (!m) throw new Error('LOGIN_WORKDAYS muss z. B. 1-5 sein (1 = Montag)');
    for (let d = Number(m[1]); d <= Number(m[2] ?? m[1]); d++) out.add(d);
  }
  return [...out].sort();
}

const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
/** Liegt der Zeitpunkt außerhalb der Arbeitszeit (in der konfigurierten Zeitzone)? */
export function outsideHours(at: Date, p: Pick<LoginPolicy, 'hours' | 'days' | 'tz'>): boolean {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: p.tz, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(at);
  const wd = WD[parts.find((x) => x.type === 'weekday')?.value ?? ''] ?? 0;
  const h = Number(parts.find((x) => x.type === 'hour')?.value ?? 0);
  return !p.days.includes(wd) || h < p.hours[0] || h >= p.hours[1];
}

const USER_RE = /^[A-Za-z0-9._@$\\-]{0,64}$/;
const loginEvent = z.object({
  at: z.iso.datetime({ offset: true }),
  // decoy_file: Lesezugriff auf die Honeypot-Datei (koeder.sh), aus dem Audit-Protokoll – ab Agent 1.4
  kind: z.enum(['ssh_fail', 'ssh_ok', 'sudo_fail', 'decoy_file']),
  user: z.string().max(64).default('').transform((u) => (USER_RE.test(u) ? u : u.replace(/[^A-Za-z0-9._@$\\-]/g, '?').slice(0, 64))),
  ip: z.string().max(45).default('').transform((ip) => (isIP(ip) ? ip : '')),
  detail: z.string().max(300).default('').transform((d) => d.replace(/[\u0000-\u001f\u007f]/g, ' ')),
}).strict();

export const securityReportBody = z.object({
  agent_version: z.string().trim().max(20).regex(/^[0-9A-Za-z.+-]*$/).default(''),
  hardening: reportSchema.nullable().default(null),
  logins: z.array(loginEvent).max(2000).default([]),
  /** Journal nicht lesbar o. Ä. – wird in der Übersicht angezeigt */
  logins_error: z.string().max(200).default(''),
}).strict();

const fingerprint = (hostId: string, e: z.infer<typeof loginEvent>) =>
  createHash('sha256').update(`${hostId}|${e.at}|${e.kind}|${e.user}|${e.ip}`).digest().subarray(0, 16);

export interface SecurityOptions { pool: pg.Pool; strictIp: boolean; policy: LoginPolicy }

export async function securityRoutes(app: FastifyInstance, opts: SecurityOptions): Promise<void> {
  const { pool, policy } = opts;

  // ---------------------------------------------------------------- Agent
  app.post('/api/agent/security-report', { bodyLimit: 1024 * 1024, config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }, async (req) => {
    const a = await authenticateAgent(pool, req, opts.strictIp, 'security.report');
    const r = securityReportBody.parse(req.body);
    if (r.hardening) {
      const s = summarize(r.hardening.checks);
      const gen = Date.parse(r.hardening.generatedAt);
      await pool.query(
        `INSERT INTO host_hardening (host_id, received_at, generated_at, hostname, checks, pass, fail, warn, skip, na)
         VALUES ($1, now(), $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (host_id) DO UPDATE SET received_at = now(), generated_at = EXCLUDED.generated_at, hostname = EXCLUDED.hostname,
           checks = EXCLUDED.checks, pass = EXCLUDED.pass, fail = EXCLUDED.fail, warn = EXCLUDED.warn, skip = EXCLUDED.skip, na = EXCLUDED.na`,
        [a.host_id, Number.isFinite(gen) ? new Date(gen) : null, r.hardening.hostname.slice(0, 255), JSON.stringify(r.hardening.checks), s.pass, s.fail, s.warn, s.skip, s.na]);
      if (s.fail > 0) {
        const day = new Date().toISOString().slice(0, 10);
        await notifySite(pool, a.site_id, { kind: 'hardening.host', severity: 'warning',
          title: `${a.hostname}: ${s.fail} Härtungsprüfung${s.fail === 1 ? '' : 'en'} nicht bestanden`,
          body: r.hardening.checks.filter((c) => c.status === 'fail').slice(0, 3).map((c) => c.title).join(' · '),
          link: `/sicherheit?host=${a.host_id}`, dedupeKey: `hosthard:${a.host_id}:${day}:${s.fail}` });
      }
    }
    let inserted = 0;
    const fresh: { at: Date; kind: string; user: string; ip: string }[] = [];
    const minAt = Date.now() - policy.retentionDays * 86400_000;
    const decoyFiles: { at: Date; user: string; detail: string }[] = [];
    for (const e of r.logins) {
      const at = new Date(e.at);
      if (at.getTime() < minAt || at.getTime() > Date.now() + 3600_000) continue;
      if (e.kind === 'decoy_file') { decoyFiles.push({ at, user: e.user, detail: e.detail }); continue; }
      const res = await pool.query(
        `INSERT INTO login_events (host_id, at, kind, username, src_ip, fp) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (host_id, fp) DO NOTHING`,
        [a.host_id, at, e.kind, e.user, e.ip || null, fingerprint(a.host_id, e)]);
      if (res.rowCount) { inserted++; fresh.push({ at, kind: e.kind, user: e.user, ip: e.ip }); }
    }
    await pool.query(`UPDATE patch_agents SET last_seen_at = now(), last_ip = $2 WHERE host_id = $1`, [a.host_id, a.clientIp]);
    if (r.logins_error) req.log.warn({ host: a.hostname, err: r.logins_error }, 'agent: logins not readable');
    if (fresh.length) await loginNotices(pool, policy, a, fresh);
    // Honeypot: Anmeldeversuche mit einem Honeypot-Konto, Lesezugriffe auf die Honeypot-Datei → Alarm
    const decoys = (fresh.length ? await loginDecoyHits(pool, a, fresh) : 0)
      + (decoyFiles.length ? await fileDecoyHits(pool, a, decoyFiles) : 0);
    return { ok: true, hardening: !!r.hardening, logins: inserted, decoys };
  });

  // ---------------------------------------------------------------- Übersicht
  app.get('/api/security/hosts', { preHandler: requireAdmin }, async (req) => {
    const { rows } = await pool.query(`
      SELECT h.id AS host_id, h.hostname, host(h.ip) AS ip, h.environment, h.site_id, s.name AS site_name, a.last_seen_at,
             hh.received_at, hh.generated_at, hh.pass, hh.fail, hh.warn, hh.skip, hh.na, hh.checks,
             (SELECT count(*)::int FROM login_events e WHERE e.host_id = h.id AND e.kind = 'ssh_fail' AND e.at > now() - interval '24 hours') AS ssh_fail_24h,
             (SELECT count(*)::int FROM login_events e WHERE e.host_id = h.id AND e.kind = 'sudo_fail' AND e.at > now() - interval '24 hours') AS sudo_fail_24h,
             (SELECT count(*)::int FROM login_events e WHERE e.host_id = h.id AND e.kind = 'ssh_ok' AND e.at > now() - interval '24 hours') AS ssh_ok_24h,
             (SELECT max(e.at) FROM login_events e WHERE e.host_id = h.id AND e.kind = 'ssh_ok') AS last_login
        FROM patch_agents a JOIN hosts h ON h.id = a.host_id JOIN sites s ON s.id = h.site_id
        LEFT JOIN host_hardening hh ON hh.host_id = h.id
       WHERE h.site_id = ANY($1::uuid[])
       ORDER BY hh.fail DESC NULLS LAST, hh.warn DESC NULLS LAST, lower(h.hostname)`, [await siteScope(pool, req)]);
    const hosts = rows.map(({ checks, ...r }) => {
      const scored = (r.pass ?? 0) + (r.fail ?? 0) + (r.warn ?? 0);
      return { ...r, score: r.received_at && scored ? Math.round((100 * r.pass) / scored) : null, heap: checks ? heapSummary(checks) : null };
    });
    return { hosts, policy: { failBurst: policy.failBurst, failWindowMin: policy.failWindowMin, hours: policy.hours, days: policy.days, tz: policy.tz, retentionDays: policy.retentionDays } };
  });

  app.get('/api/security/hosts/:id/hardening', { preHandler: requireAdmin }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'hosts', id);
    const { rows } = await pool.query(
      `SELECT h.id AS host_id, h.hostname, hh.received_at, hh.generated_at, hh.hostname AS reported_hostname, hh.checks
         FROM hosts h LEFT JOIN host_hardening hh ON hh.host_id = h.id WHERE h.id = $1`, [id]);
    if (!rows[0]) throw notFound();
    const checks = (rows[0].checks ?? []) as { section: string; title: string; status: 'pass' | 'fail' | 'warn' | 'info' | 'na' | 'skip'; detail: string }[];
    return { ...rows[0], checks: enrichChecks(checks), summary: summarize(checks) };
  });

  const loginQuery = z.object({
    host: uuid.optional(),
    kind: z.enum(['ssh_fail', 'ssh_ok', 'sudo_fail', 'fail', 'all']).default('all'),
    days: z.coerce.number().int().min(1).max(365).default(7),
    user: z.string().max(64).regex(/^[A-Za-z0-9._@$-]*$/).optional(),
    limit: z.coerce.number().int().min(1).max(2000).default(500),
  });
  app.get('/api/security/logins', { preHandler: requireAdmin }, async (req) => {
    const q = loginQuery.parse(req.query);
    const where: string[] = ['e.at > now() - make_interval(days => $1)', 'h.site_id = ANY($2::uuid[])'];
    const args: unknown[] = [q.days, await siteScope(pool, req)];
    if (q.host) { args.push(q.host); where.push(`e.host_id = $${args.length}`); }
    if (q.kind === 'fail') where.push(`e.kind IN ('ssh_fail','sudo_fail')`);
    else if (q.kind !== 'all') { args.push(q.kind); where.push(`e.kind = $${args.length}`); }
    if (q.user) { args.push(q.user); where.push(`e.username = $${args.length}`); }
    args.push(q.limit);
    const { rows } = await pool.query<{ id: string; at: Date; kind: string; username: string; src_ip: string | null; host_id: string; hostname: string; site_name: string }>(
      `SELECT e.id::text, e.at, e.kind, e.username, host(e.src_ip) AS src_ip, e.host_id, h.hostname, s.name AS site_name
         FROM login_events e JOIN hosts h ON h.id = e.host_id JOIN sites s ON s.id = h.site_id WHERE ${where.join(' AND ')} ORDER BY e.at DESC LIMIT $${args.length}`, args);
    const events = rows.map((r) => ({ ...r, offHours: r.kind === 'ssh_ok' && outsideHours(new Date(r.at), policy) }));
    // Zusammenfassung: häufigste Quellen der Fehlversuche mit den versuchten Konten
    const agg = await pool.query<{ src_ip: string | null; users: string[]; n: number; last: Date }>(
      `SELECT host(e.src_ip) AS src_ip, count(*)::int AS n, max(e.at) AS last,
              (array_agg(DISTINCT e.username) FILTER (WHERE e.username <> ''))[1:6] AS users
         FROM login_events e JOIN hosts h ON h.id = e.host_id
        WHERE ${where.slice(0, q.host ? 3 : 2).join(' AND ')} AND e.kind IN ('ssh_fail','sudo_fail')
        GROUP BY 1 ORDER BY n DESC LIMIT 10`, args.slice(0, q.host ? 3 : 2));
    return { events, top: agg.rows, days: q.days };
  });
}

/** Glocke: Häufung von Fehlversuchen, sudo-Fehler, Anmeldung außerhalb der Arbeitszeit. Dedupe je Server/Stunde bzw. Tag. */
export async function loginNotices(pool: pg.Pool, policy: LoginPolicy, { host_id: hostId, hostname, site_id: siteId }: { host_id: string; hostname: string; site_id: string }, fresh: { at: Date; kind: string; user: string; ip: string }[]): Promise<number> {
  let n = 0;
  const burst = await pool.query<{ n: number; users: string[]; ips: string[] }>(
    `SELECT count(*)::int AS n, array_agg(DISTINCT username) FILTER (WHERE username <> '') AS users, array_agg(DISTINCT host(src_ip)) FILTER (WHERE src_ip IS NOT NULL) AS ips
       FROM login_events WHERE host_id = $1 AND kind IN ('ssh_fail','sudo_fail') AND at > now() - make_interval(mins => $2)`, [hostId, policy.failWindowMin]);
  const b = burst.rows[0];
  if (b && b.n >= policy.failBurst) {
    const hour = new Date().toISOString().slice(0, 13);
    await notifySite(pool, siteId, { kind: 'login.burst', severity: 'error',
      title: `${hostname}: ${b.n} fehlgeschlagene Anmeldungen in ${policy.failWindowMin} Minuten`,
      body: [b.ips?.length ? `Quellen: ${b.ips.slice(0, 5).join(', ')}` : '', b.users?.length ? `Konten: ${b.users.slice(0, 5).join(', ')}` : ''].filter(Boolean).join(' · '),
      link: `/sicherheit/anmeldungen?host=${hostId}`, dedupeKey: `login:burst:${hostId}:${hour}` });
    n++;
  }
  for (const e of fresh) {
    const day = e.at.toISOString().slice(0, 10);
    if (e.kind === 'sudo_fail') {
      await notifySite(pool, siteId, { kind: 'login.sudo', severity: 'warning', title: `${hostname}: sudo mit falschem Kennwort${e.user ? ` (${e.user})` : ''}`,
        link: `/sicherheit/anmeldungen?host=${hostId}`, dedupeKey: `login:sudo:${hostId}:${e.user}:${day}` });
      n++;
    } else if (e.kind === 'ssh_ok' && outsideHours(e.at, policy)) {
      const t = new Intl.DateTimeFormat('de-DE', { timeZone: policy.tz, weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(e.at);
      await notifySite(pool, siteId, { kind: 'login.offhours', severity: 'warning',
        title: `${hostname}: SSH-Anmeldung außerhalb der Arbeitszeit (${e.user || 'unbekannt'}, ${t})`,
        body: e.ip ? `von ${e.ip}` : '', link: `/sicherheit/anmeldungen?host=${hostId}`, dedupeKey: `login:off:${hostId}:${e.user}:${day}` });
      n++;
    }
  }
  return n;
}

/** Aufräumen (stündlicher Job): Anmeldeereignisse älter als die Aufbewahrungsfrist */
export async function purgeLoginEvents(pool: pg.Pool, days: number): Promise<number> {
  const r = await pool.query('DELETE FROM login_events WHERE at < now() - make_interval(days => $1)', [days]);
  return r.rowCount ?? 0;
}
