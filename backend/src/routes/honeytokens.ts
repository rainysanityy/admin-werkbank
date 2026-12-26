/**
 * Honeypot (Honeytokens) – Sicherheit → Honeypot (nur Admins).
 *
 *  - Honeypot-Konten (ssh_user): Kontonamen, die es nirgends gibt und die niemand benutzt (z. B. svc-sicherung aus der
 *    Honeypot-Datei der Härtung). Meldet ein Patch-Agent einen Anmeldeversuch mit so einem Namen, ist das ein Treffer.
 *  - Honeypot im Vault (vault): ein Vault-Eintrag, den niemand öffnen soll. Anzeigen, Zertifikat laden, Teilen,
 *    Ausrollen und SSH/RDP damit sind Treffer.
 *  - Honeypot-Datei (file): Lesezugriffe auf die Honeypot-Datei der Server (koeder.sh, auditd), gemeldet vom Patch-Agenten.
 *
 * Jeder Treffer: Eintrag in honeytoken_hits, Glocke (rot, je Treffer), Audit-Protokoll und Anwendungs-Log
 * (Journal → Log-Server). Treffer lassen sich nur bewerten (Ergebnis und Notiz); gelöscht werden sie nach der eingestellten
 * Frist (Standard 365 Tage).
 *
 * Einstellbar: Honeypots pausieren, Ausnahmen für bekannte Zugriffe (Treffer wird gespeichert, löst aber keinen Alarm aus),
 * Glocke je Art, Zusammenfassen gleicher Treffer, Erinnerung und Aufbewahrung. Eine ERFOLGREICHE Anmeldung mit einem
 * Honeypot-Konto meldet die Glocke immer, daran ändern weder Ausnahme noch Einstellung etwas.
 */
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { notifySite } from '../notify.js';
import { HIDDEN, canSeeItem, requireSite, siteForNew, siteScope, vaultNameCheck, vaultVisible, visibleSites } from '../sites.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, forbidden, likeEscape, line, notFound, uuid } from '../util.js';
import { mayLink, SITES_ON } from '../sitesSwitch.js';

export interface HoneypotSettings {
  bell_ssh_user: boolean; bell_vault: boolean; bell_file: boolean;
  group_minutes: number; remind_hours: number; retention_days: number; updated_by: string; updated_at: string | null;
}
const loadSettings = async (db: Db): Promise<HoneypotSettings> => (await db.query<HoneypotSettings>(
  'SELECT bell_ssh_user, bell_vault, bell_file, group_minutes, remind_hours, retention_days, updated_by, updated_at FROM honeytoken_settings WHERE id')).rows[0]!;

/** SQL: Honeypot (Alias h) ist gerade nicht pausiert. at = Zeitpunkt der Benutzung (der Agent meldet verspätet). */
const activeAt = (at: string) => `(h.paused_at IS NULL OR ${at} < h.paused_at OR ${at} >= coalesce(h.paused_until, 'infinity'))`;
/** SQL: Treffer (Alias x) wartet auf eine Bewertung */
const OPEN = '(x.acknowledged_at IS NULL AND x.suppressed_by IS NULL)';

/** Meldung des Patch-Agenten zerlegen: „Zugriff auf <Datei> mit <Programm> (als <Konto>, Systemaufruf <Nr.>)“ */
export function parseFileDetail(detail: string): { path: string; program: string; run_as: string; syscall: string } | null {
  const m = /^Zugriff auf (.+) mit (\S+) \(als (.+), Systemaufruf (\S+)\)$/.exec(detail);
  return m ? { path: m[1]!, program: m[2] === '?' ? '' : m[2]!, run_as: m[3]!, syscall: m[4] === '?' ? '' : m[4]! } : null;
}

type Db = pg.Pool | pg.PoolClient;

/** Treffer speichern und melden. fp = Fingerabdruck gegen doppelte Agent-Meldungen. Gibt true zurück, wenn neu. */
export async function recordHit(db: Db, req: FastifyRequest | null, h: {
  tokenId: string | null; kind: 'ssh_user' | 'vault' | 'file'; at?: Date; hostId?: string | null; hostname?: string;
  actor: string; ip?: string | null; detail: string; fp?: Buffer | null;
  vaultItemId?: string | null;
  /** erfolgreiche Anmeldung: keine Ausnahme, Glocke immer */
  critical?: boolean;
  /** Dienststelle des Servers bzw. des Vault-Eintrags. Gemeldet wird nur ihr und der Haupt-Dienststelle. */
  siteId: string;
}): Promise<boolean> {
  const ip = h.ip && isIP(h.ip) ? h.ip : null;
  const at = h.at ?? new Date();
  const program = h.kind === 'file' ? parseFileDetail(h.detail)?.program ?? '' : '';
  const exc = h.kind === 'vault' || h.critical ? undefined : (await db.query<{ id: string; note: string }>(
    `SELECT e.id, e.note FROM honeytoken_exceptions e
      WHERE e.kind = $1 AND (e.expires_at IS NULL OR e.expires_at > $2) AND (e.host_id IS NULL OR e.host_id = $3)
        AND (e.actor = '' OR lower(e.actor) = lower($4)) AND (e.program = '' OR e.program = $5) AND (e.src IS NULL OR $6::inet <<= e.src)
        AND ${mayLink('e.site_id', '$7::uuid')} ORDER BY e.created_at LIMIT 1`, [h.kind, at, h.hostId ?? null, h.actor, program, ip, h.siteId])).rows[0];
  const r = await db.query<{ id: string }>(
    `INSERT INTO honeytoken_hits (token_id, kind, at, host_id, hostname, actor, src_ip, detail, fp, site_id, vault_item_id, exception_id, suppressed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (fp) DO NOTHING RETURNING id::text`,
    [h.tokenId, h.kind, at, h.hostId ?? null, (h.hostname ?? '').slice(0, 255), h.actor.slice(0, 200), ip,
      h.detail.slice(0, 500), h.fp ?? null, h.siteId, h.vaultItemId ?? null, exc?.id ?? null, exc?.note ?? null]);
  const id = r.rows[0]?.id;
  if (!id) return false;
  const entry = { honeytoken: { kind: h.kind, host: h.hostname ?? '', actor: h.actor, ip, detail: h.detail, ...(exc ? { exception: exc.note } : {}) } };
  if (exc) {
    if (req) req.log.info(entry, 'honeytoken hit matched exception'); else console.info(JSON.stringify({ level: 30, msg: 'honeytoken hit matched exception', ...entry }));
    return true;
  }
  const set = await loadSettings(db);
  const where = h.hostname ? `${h.hostname}: ` : '';
  const what = h.kind === 'vault' ? 'Honeypot im Vault benutzt' : h.kind === 'file' ? 'Honeypot-Datei gelesen' : 'Anmeldeversuch mit Honeypot-Konto';
  const grouped = set.group_minutes > 0 && !h.critical;
  const same = [h.kind, h.tokenId, h.hostId, h.actor, ip].join('|');
  if (h.critical || set[`bell_${h.kind}`]) await notifySite(db, h.siteId, { kind: 'honeytoken.hit', severity: 'error',
    title: `ALARM ${where}${what}${h.actor ? ` (${h.actor})` : ''}`,
    body: [h.detail, ip ? `von ${ip}` : ''].filter(Boolean).join(' · '),
    link: `/sicherheit/honeypot?treffer=${id}`, dedupeKey: grouped
      ? `honeytoken:g:${createHash('sha256').update(same).digest('hex').slice(0, 32)}:${set.group_minutes}:${Math.floor(Date.now() / (set.group_minutes * 60_000))}` : `honeytoken:${id}` });
  await writeAudit(db, req, { action: 'honeytoken.hit', entityType: 'honeytoken', entityId: h.tokenId ?? undefined, siteId: h.siteId, outcome: 'denied',
    details: { kind: h.kind, host: h.hostname ?? '', actor: h.actor, ip: ip ?? '', detail: h.detail } });
  if (req) req.log.warn(entry, 'HONEYTOKEN HIT'); else console.warn(JSON.stringify({ level: 40, msg: 'HONEYTOKEN HIT', ...entry }));
  return true;
}

/**
 * Vault: ist der Eintrag ein Honeypot? Dann Treffer melden. what = was passiert ist (z. B. „Kennwort angezeigt“).
 * Wirft nie – die eigentliche Aktion läuft weiter (der Angreifer soll nichts merken).
 */
export async function vaultDecoyCheck(db: Db, req: FastifyRequest | null, itemId: string, what: string): Promise<void> {
  try {
    const t = await db.query<{ id: string; name: string; site_id: string }>(
      `SELECT h.id::text, v.name, v.site_id FROM honeytokens h JOIN vault_items v ON v.id = h.vault_item_id WHERE h.kind = 'vault' AND h.vault_item_id = $1 AND ${activeAt('now()')}`, [itemId]);
    if (!t.rows[0]) return;
    const u = req?.user;
    await recordHit(db, req, { tokenId: t.rows[0].id, siteId: t.rows[0].site_id, vaultItemId: itemId, kind: 'vault', actor: u ? (u.name || u.username) : 'unbekannt',
      ip: req?.ip ?? null, detail: `${what}: „${t.rows[0].name}“` });
  } catch (err) {
    if (req) req.log.error({ err }, 'honeytoken check failed'); else console.error('honeytoken check failed', err);
  }
}

interface AgentHost { host_id: string; hostname: string; site_id: string }

/**
 * Anmeldeereignisse eines Agenten: Versuche mit einem Honeypot-Konto (gleich welches Ergebnis) sind Treffer.
 * Es zählen die Konten der Dienststelle des Servers und die der Haupt-Dienststelle; gibt es beide, das eigene.
 */
export async function loginDecoyHits(db: Db, { host_id: hostId, hostname, site_id: siteId }: AgentHost,
  events: { at: Date; kind: string; user: string; ip: string }[]): Promise<number> {
  const names = [...new Set(events.map((e) => e.user.toLowerCase()).filter(Boolean))];
  if (!names.length) return 0;
  const t = await db.query<{ id: string; u: string; paused_at: Date | null; paused_until: Date | null }>(
    `SELECT id::text, lower(username) AS u, paused_at, paused_until FROM honeytokens WHERE kind = 'ssh_user' AND lower(username) = ANY($1)
        AND ${mayLink('site_id', '$2::uuid')} ORDER BY (site_id = $2)`, [names, siteId]);
  if (!t.rows.length) return 0;
  let n = 0;
  for (const e of events) {
    // wie activeAt(), je Ereignis: der letzte passende (eigene Dienststelle) gewinnt
    const id = t.rows.filter((x) => x.u === e.user.toLowerCase()
      && (!x.paused_at || e.at < x.paused_at || (x.paused_until && e.at >= x.paused_until))).at(-1)?.id;
    if (!id) continue;
    const label = e.kind === 'ssh_ok' ? 'SSH-Anmeldung ERFOLGREICH' : e.kind === 'sudo_fail' ? 'sudo-Versuch' : 'SSH-Anmeldeversuch';
    const fp = createHash('sha256').update(`login|${hostId}|${e.at.toISOString()}|${e.kind}|${e.user}|${e.ip}`).digest().subarray(0, 16);
    if (await recordHit(db, null, { siteId, tokenId: id, kind: 'ssh_user', at: e.at, hostId, hostname, actor: e.user, ip: e.ip, detail: label, fp, critical: e.kind === 'ssh_ok' })) n++;
  }
  return n;
}

/** Lesezugriff auf die Honeypot-Datei (vom Agenten aus dem Audit-Protokoll). */
export async function fileDecoyHits(db: Db, { host_id: hostId, hostname, site_id: siteId }: AgentHost,
  events: { at: Date; user: string; detail: string }[]): Promise<number> {
  let n = 0;
  for (const e of events) {
    const fp = createHash('sha256').update(`file|${hostId}|${e.at.toISOString()}|${e.user}|${e.detail}`).digest().subarray(0, 16);
    if (await recordHit(db, null, { siteId, tokenId: null, kind: 'file', at: e.at, hostId, hostname, actor: e.user, detail: e.detail || 'Honeypot-Datei gelesen', fp })) n++;
  }
  return n;
}

/** Stündlich: Treffer nach der eingestellten Frist löschen */
export async function purgeHoneytokenHits(pool: Db): Promise<number> {
  const r = await pool.query('DELETE FROM honeytoken_hits WHERE at < now() - make_interval(days => (SELECT retention_days FROM honeytoken_settings WHERE id))');
  return r.rowCount ?? 0;
}

/** Stündlich: an Treffer erinnern, die länger als eingestellt offen sind (je Dienststelle einmal am Tag) */
export async function honeytokenReminders(pool: Db): Promise<number> {
  const { remind_hours: hours } = await loadSettings(pool);
  if (!hours) return 0;
  const { rows } = await pool.query<{ site_id: string; n: number }>(
    `SELECT x.site_id, count(*)::int AS n FROM honeytoken_hits x WHERE ${OPEN} AND coalesce(x.received_at, x.at) < now() - make_interval(hours => $1) GROUP BY 1`, [hours]);
  const day = new Date().toISOString().slice(0, 10);
  for (const r of rows) {
    await notifySite(pool, r.site_id, { kind: 'honeytoken.open', severity: 'warning',
      title: r.n === 1 ? `Ein Honeypot-Treffer ist seit über ${hours} Stunden offen` : `${r.n} Honeypot-Treffer sind seit über ${hours} Stunden offen`,
      body: 'Bitte prüfen und bewerten.', link: '/sicherheit/honeypot', dedupeKey: `honeytoken:open:${r.site_id}:${day}` });
  }
  return rows.length;
}

const createBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ssh_user'), username: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._@$-]+$/, 'Nur Buchstaben, Ziffern und . _ @ $ -'), note: line(0, 500).default(''), site_id: uuid.optional() }).strict(),
  z.object({ kind: z.literal('vault'), vault_item_id: uuid, note: line(0, 500).default('') }).strict(),
]);
const future = z.iso.datetime({ offset: true }).refine((d) => Date.parse(d) > Date.now(), 'Der Zeitpunkt liegt in der Vergangenheit');
const updateBody = z.object({ note: line(0, 500), paused: z.boolean(), paused_until: future.nullable().default(null) }).strict()
  .refine((b) => b.paused || !b.paused_until, 'Ein Ende gibt es nur für eine Pause');

/** „10.1.2.3“ oder „10.1.2.0/24“; Hostbits werden abgeschnitten (cidr verlangt das) */
const network = z.string().trim().max(49).refine((s) => {
  const m = /^([0-9a-fA-F.:]+)(?:\/(\d{1,3}))?$/.exec(s);
  const v = m ? isIP(m[1]!) : 0;
  return !!v && (m![2] === undefined || (Number(m![2]) >= (v === 4 ? 8 : 32) && Number(m![2]) <= (v === 4 ? 32 : 128)));
}, 'IP-Adresse oder Netz, z. B. 10.1.2.3 oder 10.1.2.0/24 (höchstens /8, bei IPv6 /32)');
const exceptionBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('file'), host_id: uuid.nullable().default(null), actor: line(0, 64).default(''),
    program: z.string().trim().max(200).regex(/^(\/\S+)?$/, 'Vollständiger Pfad des Programms, z. B. /usr/bin/borg').default(''),
    note: line(1, 300), expires_at: future.nullable().default(null) }).strict(),
  z.object({ kind: z.literal('ssh_user'), host_id: uuid.nullable().default(null), actor: line(0, 64).default(''), src: network,
    note: line(1, 300), expires_at: future.nullable().default(null) }).strict(),
]).refine((b) => b.kind !== 'file' || b.actor || b.program, 'Bitte ein Programm oder ein Konto angeben');

const settingsBody = z.object({
  bell_ssh_user: z.boolean(), bell_vault: z.boolean(), bell_file: z.boolean(),
  group_minutes: z.number().int().min(0).max(1440), remind_hours: z.number().int().min(0).max(720), retention_days: z.number().int().min(30).max(3650),
}).strict();

const ids = z.array(z.string().regex(/^\d{1,18}$/)).min(1).max(500);
const ackBody = z.object({ ids, result: z.enum(['test', 'harmless', 'incident']), note: line(0, 1000).default('') }).strict();
const reopenBody = z.object({ ids }).strict();

const hitQuery = z.object({
  site: uuid.optional(),
  status: z.enum(['open', 'done', 'incident', 'excepted', 'all']).default('open'),
  kind: z.enum(['ssh_user', 'vault', 'file']).optional(),
  host: uuid.optional(),
  token: uuid.optional(),
  days: z.coerce.number().int().min(1).max(3650).default(30),
  /** Suche in Server, Konto, Quell-IP, Vorgang und Notiz */
  q: z.string().trim().max(100).default(''),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  page_size: z.coerce.number().int().min(1).max(5000).default(50),
});

const HIT_COLS = `x.id::text, x.token_id, x.kind, x.at, x.received_at, x.host_id, x.hostname, x.actor, host(x.src_ip) AS src_ip, x.detail,
  x.acknowledged_at, x.acknowledged_by, x.ack_result, x.ack_note, x.exception_id, x.suppressed_by, x.vault_item_id,
  coalesce(h.username, v.name) AS token_label, x.site_id, s.name AS site_name`;
const HIT_FROM = `FROM honeytoken_hits x JOIN sites s ON s.id = x.site_id LEFT JOIN honeytokens h ON h.id = x.token_id LEFT JOIN vault_items v ON v.id = x.vault_item_id`;

export async function honeytokenRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;
  const admin = { preHandler: requireAdmin };

  /** Vault-Namen nur für Personen, die den Eintrag sehen dürfen; Datei-Meldungen zerlegt */
  const present = (canSee: (id: string | null) => boolean) => ({ vault_item_id: item, ...x }: Record<string, unknown>) => ({
    ...x, file: x['kind'] === 'file' ? parseFileDetail(String(x['detail'])) : null,
    ...(x['kind'] !== 'vault' || canSee(item as string | null) ? {} : { token_label: HIDDEN, detail: String(x['detail'] ?? '').replace(/: „.*“$/s, '') }),
  });

  // ---------------------------------------------------------------- Überblick
  app.get('/api/security/decoys', admin, async (req) => {
    const scope = await siteScope(pool, req);
    // Vault-Inhalte sehen nur Admins der jeweiligen Dienststelle: allen anderen nur, dass es den Honeypot gibt
    const canSee = await vaultNameCheck(pool, mustUser(req));
    const [tokens, exceptions, counts, servers, settings] = await Promise.all([
      pool.query(
        `SELECT h.id, h.kind, h.username, h.vault_item_id, v.name AS vault_name, v.kind AS vault_kind, h.note, h.created_by, h.created_at,
                NOT ${activeAt('now()')} AS paused, h.paused_at, h.paused_until, h.paused_by, s.id AS site_id, s.name AS site_name,
                (SELECT count(*)::int FROM honeytoken_hits x WHERE x.token_id = h.id AND x.site_id = ANY($1::uuid[])) AS hits,
                (SELECT max(x.at) FROM honeytoken_hits x WHERE x.token_id = h.id AND x.site_id = ANY($1::uuid[])) AS last_hit
           FROM honeytokens h LEFT JOIN vault_items v ON v.id = h.vault_item_id JOIN sites s ON s.id = coalesce(h.site_id, v.site_id)
          WHERE s.id = ANY($1::uuid[])
          ORDER BY h.kind, lower(coalesce(h.username, v.name))`, [scope]),
      pool.query(
        `SELECT e.id, e.kind, e.host_id, o.hostname, e.actor, e.program, e.src::text AS src, e.note, e.expires_at, coalesce(e.expires_at <= now(), false) AS expired,
                e.created_by, e.created_at, e.site_id, s.name AS site_name,
                (SELECT count(*)::int FROM honeytoken_hits x WHERE x.exception_id = e.id) AS hits,
                (SELECT max(x.at) FROM honeytoken_hits x WHERE x.exception_id = e.id) AS last_hit
           FROM honeytoken_exceptions e JOIN sites s ON s.id = e.site_id LEFT JOIN hosts o ON o.id = e.host_id
          WHERE e.site_id = ANY($1::uuid[]) ORDER BY e.created_at DESC`, [scope]),
      pool.query(
        `SELECT count(*) FILTER (WHERE ${OPEN})::int AS open,
                count(*) FILTER (WHERE x.suppressed_by IS NULL AND x.at > now() - interval '30 days')::int AS last30,
                count(*) FILTER (WHERE x.suppressed_by IS NOT NULL AND x.at > now() - interval '30 days')::int AS excepted30
           FROM honeytoken_hits x WHERE x.site_id = ANY($1::uuid[])`, [scope]),
      // Wo wirkt der Honeypot? Aus dem letzten Härtungsbericht und der Agent-Version, nichts wird vermutet.
      pool.query(
        `SELECT o.id AS host_id, o.hostname, host(o.ip) AS ip, s.name AS site_name, a.host_id IS NOT NULL AS agent, a.last_seen_at, p.agent_version, p.pkg_manager,
                hh.generated_at AS report_at, c.status AS file_status, c.detail AS file_detail,
                (SELECT count(*)::int FROM honeytoken_hits x WHERE x.host_id = o.id AND x.suppressed_by IS NULL AND x.at > now() - interval '30 days') AS hits30,
                (SELECT max(x.at) FROM honeytoken_hits x WHERE x.host_id = o.id AND x.suppressed_by IS NULL) AS last_hit
           FROM hosts o JOIN sites s ON s.id = o.site_id LEFT JOIN patch_agents a ON a.host_id = o.id LEFT JOIN patch_reports p ON p.host_id = o.id
           LEFT JOIN host_hardening hh ON hh.host_id = o.id
           LEFT JOIN LATERAL (SELECT e->>'status' AS status, e->>'detail' AS detail FROM jsonb_array_elements(hh.checks) e WHERE e->>'title' = 'Honeypot-Datei mit Alarm' LIMIT 1) c ON true
          WHERE o.site_id = ANY($1::uuid[]) AND (o.kind IN ('server','vm') OR a.host_id IS NOT NULL) ORDER BY lower(o.hostname)`, [scope]),
      loadSettings(pool),
    ]);
    return {
      tokens: tokens.rows.map((t) => (t.kind !== 'vault' || canSee(t.vault_item_id) ? t : { ...t, vault_item_id: null, vault_name: HIDDEN, note: '', created_by: '', paused_by: null })),
      exceptions: exceptions.rows, servers: servers.rows, settings, ...counts.rows[0], canConfigure: mustUser(req).main,
    };
  });

  // ---------------------------------------------------------------- Treffer: Liste mit Filter, Verlauf und Häufungen
  app.get('/api/security/decoys/hits', admin, async (req) => {
    const q = hitQuery.parse(req.query);
    const u = mustUser(req);
    const args: unknown[] = [await siteScope(pool, req), q.days];
    const p = (v: unknown) => `$${args.push(v)}`;
    const where = ['x.site_id = ANY($1::uuid[])', 'x.at > now() - make_interval(days => $2)'];
    if (q.status === 'open') where.push(OPEN);
    if (q.status === 'done') where.push('x.acknowledged_at IS NOT NULL');
    if (q.status === 'incident') where.push(`x.ack_result = 'incident'`);
    if (q.status === 'excepted') where.push('x.suppressed_by IS NOT NULL');
    if (q.kind) where.push(`x.kind = ${p(q.kind)}`);
    if (q.host) where.push(`x.host_id = ${p(q.host)}`);
    if (q.token) where.push(`x.token_id = ${p(q.token)}`);
    if (q.q) {
      const like = p(`%${likeEscape(q.q)}%`);
      // Der Vorgang nennt den Vault-Eintrag: dort nur suchen, wenn die Person ihn sehen darf
      where.push(`(x.hostname ILIKE ${like} OR x.actor ILIKE ${like} OR host(x.src_ip) ILIKE ${like} OR x.ack_note ILIKE ${like} OR x.suppressed_by ILIKE ${like}
        OR (x.detail ILIKE ${like} AND (x.kind <> 'vault' OR (v.id IS NOT NULL AND ${vaultVisible(p(u.sub))}))))`);
    }
    const cond = `${HIT_FROM} WHERE ${where.join(' AND ')}`;
    const top = (expr: string) => pool.query<{ label: string; n: number; last: Date }>(
      `SELECT ${expr} AS label, count(*)::int AS n, max(x.at) AS last ${cond} AND ${expr} <> '' GROUP BY 1 ORDER BY n DESC, last DESC LIMIT 5`, args);
    const [rows, daily, ips, hosts, actors] = await Promise.all([
      pool.query(`SELECT ${HIT_COLS} ${cond} ORDER BY x.at DESC, x.id DESC LIMIT ${q.page_size} OFFSET ${(q.page - 1) * q.page_size}`, args),
      pool.query<{ day: string; kind: string; n: number }>(
        `SELECT to_char(x.at AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD') AS day, x.kind, count(*)::int AS n ${cond} GROUP BY 1, 2 ORDER BY 1`, args),
      top('host(x.src_ip)'), top('x.hostname'), top('x.actor'),
    ]);
    const canSee = await vaultNameCheck(pool, u);
    return { hits: rows.rows.map(present(canSee)), total: daily.rows.reduce((a, r) => a + r.n, 0), page: q.page, page_size: q.page_size, days: q.days,
      daily: daily.rows, top: { ips: ips.rows, hosts: hosts.rows, actors: actors.rows } };
  });

  // Einzelner Treffer mit Umfeld: Anmeldungen am selben Server und von derselben Adresse, weitere Treffer
  app.get('/api/security/decoys/hits/:id', admin, async (req) => {
    const id = z.string().regex(/^\d{1,18}$/).parse((req.params as { id: string }).id);
    const scope = await siteScope(pool, req);
    const canSee = await vaultNameCheck(pool, mustUser(req));
    const hit = (await pool.query(`SELECT ${HIT_COLS} ${HIT_FROM} WHERE x.id = $1 AND x.site_id = ANY($2::uuid[])`, [id, scope])).rows[0];
    if (!hit) throw notFound();
    const logins = hit.host_id || hit.src_ip ? (await pool.query(
      `SELECT e.id::text, e.at, e.kind, e.username, host(e.src_ip) AS src_ip, e.host_id, o.hostname
         FROM login_events e JOIN hosts o ON o.id = e.host_id
        WHERE o.site_id = ANY($4::uuid[]) AND ((e.host_id = $1 AND e.at BETWEEN $2::timestamptz - interval '1 hour' AND $2::timestamptz + interval '1 hour')
           OR (e.src_ip = $3::inet AND e.at BETWEEN $2::timestamptz - interval '1 day' AND $2::timestamptz + interval '1 day'))
        ORDER BY abs(extract(epoch FROM e.at - $2::timestamptz)) LIMIT 30`, [hit.host_id, hit.at, hit.src_ip, scope])).rows : [];
    // Datei-Treffer kennen keine Quell-IP: die letzte SSH-Anmeldung desselben Kontos an diesem Server ist der beste Hinweis
    const session = hit.kind === 'file' && hit.host_id ? (await pool.query(
      `SELECT at, host(src_ip) AS src_ip, username FROM login_events
        WHERE host_id = $1 AND kind = 'ssh_ok' AND lower(username) = lower($2) AND at <= $3 AND at > $3::timestamptz - interval '1 day' ORDER BY at DESC LIMIT 1`,
      [hit.host_id, hit.actor, hit.at])).rows[0] ?? null : null;
    const related = (await pool.query(
      `SELECT ${HIT_COLS} ${HIT_FROM} WHERE x.id <> $1 AND x.site_id = ANY($2::uuid[]) AND x.at BETWEEN $3::timestamptz - interval '30 days' AND $3::timestamptz + interval '30 days'
          AND (x.src_ip = $4::inet OR x.host_id = $5 OR (x.kind = $6 AND x.actor <> '' AND x.actor = $7)) ORDER BY x.at DESC LIMIT 20`,
      [id, scope, hit.at, hit.src_ip, hit.host_id, hit.kind, hit.actor])).rows;
    return { hit: present(canSee)(hit), session, logins: logins.sort((a, b) => b.at - a.at), related: related.map(present(canSee)) };
  });

  /** Ändern nur an der eigenen Dienststelle; was die Person nicht sehen darf, gibt es für sie nicht. */
  const assertWrite = async (req: FastifyRequest, siteId: string | undefined) => {
    const hit = siteId ? (await visibleSites(pool, mustUser(req))).find((s) => s.id === siteId) : undefined;
    if (!hit) throw notFound();
    if (!hit.write) throw new HttpError(403, `Ändern können hier nur Personen, die bei ${hit.name} eingetragen sind.`, 'site_forbidden');
  };

  // ---------------------------------------------------------------- Treffer bewerten (bleiben sichtbar), wieder öffnen
  const writableHits = async (req: FastifyRequest, list: string[]) => {
    const { rows } = await pool.query<{ site_id: string; n: number }>('SELECT site_id, count(*)::int AS n FROM honeytoken_hits WHERE id = ANY($1::bigint[]) GROUP BY 1', [list]);
    if (rows.reduce((a, r) => a + r.n, 0) !== new Set(list).size) throw notFound();
    for (const r of rows) await assertWrite(req, r.site_id);
  };

  app.post('/api/security/decoys/hits/ack', admin, async (req) => {
    const b = ackBody.parse(req.body);
    await writableHits(req, b.ids);
    const r = await pool.query<{ id: string; site_id: string }>(
      `UPDATE honeytoken_hits SET acknowledged_at = now(), acknowledged_by = $2, ack_result = $3, ack_note = $4
        WHERE id = ANY($1::bigint[]) AND suppressed_by IS NULL RETURNING id::text, site_id`, [b.ids, req.user!.username, b.result, b.note]);
    for (const x of r.rows) await writeAudit(pool, req, { action: 'honeytoken.ack', entityType: 'honeytoken_hit', entityId: x.id, siteId: x.site_id, details: { result: b.result, note: b.note } });
    return { ok: true, changed: r.rowCount };
  });

  app.post('/api/security/decoys/hits/reopen', admin, async (req) => {
    const b = reopenBody.parse(req.body);
    await writableHits(req, b.ids);
    const r = await pool.query<{ id: string; site_id: string; result: string | null; note: string; by: string }>(
      `UPDATE honeytoken_hits x SET acknowledged_at = NULL, acknowledged_by = NULL, ack_result = NULL, ack_note = ''
         FROM (SELECT id, ack_result, ack_note, acknowledged_by FROM honeytoken_hits WHERE id = ANY($1::bigint[]) AND acknowledged_at IS NOT NULL FOR UPDATE) o
        WHERE x.id = o.id RETURNING x.id::text, x.site_id, o.ack_result AS result, o.ack_note AS note, o.acknowledged_by AS by`, [b.ids]);
    // die bisherige Bewertung steht danach nur noch im Protokoll
    for (const x of r.rows) await writeAudit(pool, req, { action: 'honeytoken.reopen', entityType: 'honeytoken_hit', entityId: x.id, siteId: x.site_id, details: { before: { result: x.result, note: x.note, by: x.by } } });
    return { ok: true, changed: r.rowCount };
  });

  // ---------------------------------------------------------------- Honeypots auslegen, pausieren, entfernen
  const tokenSite = async (id: string) => (await pool.query<{ site_id: string }>(
    'SELECT coalesce(h.site_id, v.site_id) AS site_id FROM honeytokens h LEFT JOIN vault_items v ON v.id = h.vault_item_id WHERE h.id = $1', [id])).rows[0]?.site_id;

  /** Honeypot ändern oder entfernen: eigene Dienststelle, beim Vault nur mit Zugriff auf den Eintrag. Gibt die Dienststelle zurück. */
  const assertToken = async (req: FastifyRequest, id: string) => {
    const siteId = await tokenSite(id);
    await assertWrite(req, siteId);
    const item = (await pool.query<{ vault_item_id: string | null }>('SELECT vault_item_id FROM honeytokens WHERE id = $1', [id])).rows[0]?.vault_item_id;
    if (!SITES_ON && item && !(await canSeeItem(pool, item, req.user!.sub))) throw notFound();
    return siteId;
  };

  app.post('/api/security/decoys', admin, async (req, reply) => {
    const b = createBody.parse(req.body);
    if (b.kind === 'vault') {
      const v = await pool.query<{ name: string }>(`SELECT v.name FROM vault_items v WHERE v.id = $1 AND ${vaultVisible('$2')}`, [b.vault_item_id, req.user!.sub]);
      if (!v.rows[0]) throw notFound();
    }
    const site = b.kind === 'ssh_user' ? await siteForNew(pool, mustUser(req), b.site_id) : null;
    try {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO honeytokens (kind, username, vault_item_id, note, created_by, site_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [b.kind, b.kind === 'ssh_user' ? b.username : null, b.kind === 'vault' ? b.vault_item_id : null, b.note, req.user!.username, site]);
      await writeAudit(pool, req, { action: 'honeytoken.create', entityType: 'honeytoken', entityId: r.rows[0]!.id, siteId: await tokenSite(r.rows[0]!.id),
        details: { kind: b.kind, ...(b.kind === 'ssh_user' ? { username: b.username } : { vaultItem: b.vault_item_id }) } });
      reply.code(201);
      return { id: r.rows[0]!.id };
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Dieser Honeypot ist schon eingetragen.', 'decoy_exists');
      throw err;
    }
  });

  app.put('/api/security/decoys/:id', admin, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = updateBody.parse(req.body);
    const siteId = await assertToken(req, id);
    // Fortsetzen beendet die Pause jetzt, statt sie zu löschen: der Agent meldet verspätet, die Zeit der Pause zählt weiter nicht
    const on = activeAt('now()');
    const r = await pool.query(
      b.paused
        ? `UPDATE honeytokens h SET note = $2, paused_until = $3, paused_at = CASE WHEN ${on} THEN now() ELSE h.paused_at END,
                  paused_by = CASE WHEN ${on} THEN $4 ELSE h.paused_by END WHERE h.id = $1`
        : `UPDATE honeytokens h SET note = $2, paused_until = CASE WHEN ${on} THEN h.paused_until ELSE now() END WHERE h.id = $1`,
      b.paused ? [id, b.note, b.paused_until, req.user!.username] : [id, b.note]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'honeytoken.update', entityType: 'honeytoken', entityId: id, siteId, details: { paused: b.paused, until: b.paused_until } });
    return { ok: true };
  });

  app.delete('/api/security/decoys/:id', admin, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const siteId = await assertToken(req, id);
    const r = await pool.query('DELETE FROM honeytokens WHERE id = $1 RETURNING kind, username, vault_item_id', [id]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'honeytoken.delete', entityType: 'honeytoken', entityId: id, siteId, details: r.rows[0] });
    return { ok: true };
  });

  // ---------------------------------------------------------------- Ausnahmen
  app.post('/api/security/decoys/exceptions', admin, async (req, reply) => {
    const b = exceptionBody.parse(req.body);
    const u = mustUser(req);
    // Ausnahme für einen Server gehört zu dessen Dienststelle
    const site = b.host_id ? await requireSite(pool, req, 'hosts', b.host_id) : await siteForNew(pool, u, undefined);
    const src = b.kind === 'ssh_user' ? b.src : null;
    const r = await pool.query<{ id: string }>(
      `INSERT INTO honeytoken_exceptions (site_id, kind, host_id, actor, program, src, note, expires_at, created_by)
       VALUES ($1,$2,$3,$4,$5,network($6::inet),$7,$8,$9) RETURNING id`,
      [site, b.kind, b.host_id, b.actor, b.kind === 'file' ? b.program : '', src, b.note, b.expires_at, u.username]);
    await writeAudit(pool, req, { action: 'honeytoken.exception_create', entityType: 'honeytoken', entityId: r.rows[0]!.id, siteId: site, details: b });
    reply.code(201);
    return { id: r.rows[0]!.id };
  });

  app.delete('/api/security/decoys/exceptions/:id', admin, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const siteId = (await pool.query<{ site_id: string }>('SELECT site_id FROM honeytoken_exceptions WHERE id = $1', [id])).rows[0]?.site_id;
    await assertWrite(req, siteId);
    const r = await pool.query('DELETE FROM honeytoken_exceptions WHERE id = $1 RETURNING kind, host_id, actor, program, src::text AS src, note, expires_at', [id]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'honeytoken.exception_delete', entityType: 'honeytoken', entityId: id, siteId, details: r.rows[0] });
    return { ok: true };
  });

  // ---------------------------------------------------------------- Einstellungen (gelten für die ganze Werkbank)
  app.put('/api/security/decoys/settings', admin, async (req) => {
    const u = mustUser(req);
    if (!u.main) throw forbidden();
    const b = settingsBody.parse(req.body);
    const before = await loadSettings(pool);
    await pool.query(
      `UPDATE honeytoken_settings SET bell_ssh_user = $1, bell_vault = $2, bell_file = $3, group_minutes = $4, remind_hours = $5, retention_days = $6,
              updated_by = $7, updated_at = now() WHERE id`,
      [b.bell_ssh_user, b.bell_vault, b.bell_file, b.group_minutes, b.remind_hours, b.retention_days, u.username]);
    await writeAudit(pool, req, { action: 'honeytoken.settings', entityType: 'honeytoken', details: { before, after: b } });
    return loadSettings(pool);
  });
}
