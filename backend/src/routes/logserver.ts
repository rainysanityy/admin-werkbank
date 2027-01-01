/**
 * Sicherheit → Log-Server: Zustand des zentralen Log-Servers und Suche in seinen Protokollen, nur lesend, nur Admins.
 *
 *  - Einrichtung in der Oberfläche: Server aus dem Inventar wählen; die Werkbank erzeugt ein eigenes Schlüsselpaar. Der öffentliche
 *    Teil wird mit `logserver-ctl werkbank-freigeben` auf dem Log-Server hinterlegt, der private verlässt das Backend nur zum SSH-Gateway.
 *  - Der Log-Server erlaubt diesem Schlüssel nur seinen Lesedienst (drei Anfragen: status, search, context).
 *  - Ohne Anlass verlässt nichts den Log-Server, auch nicht Serverliste und Siegelkette. Er steht mit Person und Suchtext im Protokoll
 *    der Werkbank und auf dem Log-Server.
 */
import { generateKeyPairSync } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP, isIPv4 } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { notifySite } from '../notify.js';
import { assertOwnTarget, requireSite } from '../sites.js';
import { sshPublicFromPrivate } from '../sshPublic.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, uuid } from '../util.js';
import type { Sealed } from '../vault.js';
import type { VaultCrypto } from '../vaultCrypto.js';
import { parseCidrs } from './ssh.js';

export interface LogserverOptions {
  pool: pg.Pool;
  crypto: VaultCrypto;
  /** Token des SSH-Gateways. null = Web-SSH und damit auch der Log-Server sind aus */
  gatewayToken: string | null;
  gatewayUrl: string;
  allowCidr: string;
  publicOrigin: string;
}

const KEY_ITEM = 'logserver-access';
const FP = /^SHA256:[A-Za-z0-9+/]{43}$/;
const ips = z.string().max(200).transform((s) => s.split(/[\s,]+/).filter(Boolean)).pipe(z.array(z.string().refine((s) => isIP(s) > 0, 'Keine gültige IP-Adresse')).min(1, 'IP-Adresse fehlt').max(4));
const accessBody = z.object({ host_id: uuid, port: z.number().int().min(1).max(65535).default(22), from_ips: ips }).strict();
const hostkeyBody = z.object({ key_type: z.string().regex(/^[a-z0-9@.-]{1,60}$/), fingerprint: z.string().regex(FP) }).strict();
/** Der Lesedienst lehnt Steuer- und Trennzeichen ab, weil alles in einer Protokollzeile landet */
const plain = (s: string) => s.replace(/[\p{C}\u2028\u2029]/gu, ' ').trim();
const reason = z.string().max(200).transform(plain).pipe(z.string().min(3, 'Anlass fehlt'));
const name = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,80}$/);
const time = z.string().datetime({ offset: true });
const searchBody = z.object({
  q: z.string().max(200).default('').transform(plain), host: z.union([z.literal(''), name]).default(''), level: z.enum(['', 'warning', 'err']).default(''),
  preset: z.enum(['', 'anmeldung', 'sudo', 'dienste', 'suchen']).default(''), days: z.union([z.literal(1), z.literal(7), z.literal(30)]).default(1),
  from: time.optional(), to: time.optional(), limit: z.number().int().min(1).max(5000).default(100), purpose: z.enum(['', 'export']).default(''), reason,
}).strict();
const openBody = z.object({ reason }).strict();
const contextBody = z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,80}\/\d{4}-\d{2}-\d{2}\/[lz]\d{1,10}$/), reason }).strict();

// Antworten des Log-Servers: geprüft, bevor sie in die Oberfläche gehen
const n = z.number().finite();
const logLine = z.object({
  id: z.string(), received: z.string(), sent: z.string(), host: z.string(), ip: z.string(), facility: z.string(),
  level: z.enum(['emerg', 'alert', 'crit', 'err', 'warning', 'notice', 'info', 'debug']), program: z.string(), message: z.string(), file: z.string(), raw: z.string(),
});
const statusAnswer = z.object({
  name: z.string(), unknown: z.array(z.string()),
  clients: z.array(z.object({ name: z.string(), ip: z.string(), self: z.boolean(), state: z.enum(['ok', 'silent', 'blocked']), last_at: z.string().nullable(), cert_until: z.string().nullable(), bytes_today: n })),
  disk: z.object({ used: n, total: n, warnPct: n }), retentionDays: n, silentHours: n,
  chain: z.object({ ok: z.boolean(), checked: z.boolean(), problems: n, entries: n, head: z.string(), quick_at: z.string().nullable(), full_at: z.string().nullable(),
    recent: z.array(z.object({ nr: n, at: z.string(), action: z.enum(['versiegelt', 'geloescht']), path: z.string(), sha256: z.string() })) }),
});
const searchAnswer = z.object({
  total: n, lines: z.array(logLine), unit: z.enum(['hour', 'day']), buckets: z.array(z.object({ from: z.string(), to: z.string(), total: n, severe: n })),
  complete: z.boolean(), complete_from: z.string().nullable(),
});
const contextAnswer = z.object({ lines: z.array(logLine) });
const envelope = z.union([z.object({ ok: z.literal(true), data: z.unknown() }), z.object({ ok: z.literal(false), error: z.string(), message: z.string().max(500) })]);
const gatewayAnswer = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ok'), answer: z.unknown() }),
  z.object({ state: z.literal('hostkey'), key_type: z.string(), fingerprint: z.string() }),
  z.object({ state: z.literal('mismatch'), key_type: z.string(), fingerprint: z.string(), expected: z.string() }),
  z.object({ state: z.literal('busy') }),
  z.object({ state: z.literal('failed'), reason: z.enum(['connect', 'auth', 'timeout', 'answer']), message: z.string() }),
]);
type GatewayAnswer = z.infer<typeof gatewayAnswer>;

interface AccessRow {
  host_id: string; port: number; from_ips: string; public_key: string; enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer;
  created_by: string; created_at: Date; hostname: string; ip: string; site_id: string;
}

const FAILED: Record<'connect' | 'auth' | 'timeout' | 'answer', string> = {
  connect: 'Der Log-Server ist per SSH nicht erreichbar.', auth: 'Der Log-Server lässt die Werkbank nicht zu. Dort den Befehl zur Freigabe ausführen.',
  timeout: 'Der Log-Server antwortet nicht rechtzeitig.', answer: 'Der Log-Server hat unerwartet geantwortet. Ist er auf dem aktuellen Stand (logserver-install.sh --update)?',
};

export async function logserverRoutes(app: FastifyInstance, opts: LogserverOptions): Promise<void> {
  const { pool, crypto } = opts;
  const allow = parseCidrs(opts.allowCidr);
  const admin = { preHandler: requireAdmin };
  const limited = (max: number) => ({ ...admin, config: { rateLimit: { max, timeWindow: '1 minute' } } });

  const load = async () => (await pool.query<AccessRow>(
    `SELECT a.*, h.hostname, host(h.ip) AS ip, h.site_id FROM logserver_access a JOIN hosts h ON h.id = a.host_id WHERE a.id = 1`)).rows[0] ?? null;
  const assertAllowed = (ip: string) => {
    if (allow && !allow.check(ip, isIPv4(ip) ? 'ipv4' : 'ipv6')) throw new HttpError(403, `Ziel ${ip} liegt nicht in SSH_ALLOW_CIDR.`, 'ssh_target_denied');
  };

  /** Eine Anfrage über das SSH-Gateway. query = null ermittelt nur den Host-Schlüssel. */
  async function gateway(a: AccessRow, query: Record<string, unknown> | null): Promise<GatewayAnswer> {
    if (!opts.gatewayToken) throw new HttpError(503, 'Das SSH-Gateway ist nicht eingerichtet (secrets/werkbank_sshgw_token).', 'ssh_disabled');
    assertAllowed(a.ip);
    const secret = await crypto.unseal(KEY_ITEM, { keyId: a.enc_key_id, iv: a.enc_iv, tag: a.enc_tag, data: a.enc_data });
    const known = (await pool.query<{ key_type: string; fingerprint: string }>('SELECT key_type, fingerprint FROM ssh_host_keys WHERE host_id = $1 ORDER BY key_type', [a.host_id])).rows;
    try {
      const res = await fetch(`${opts.gatewayUrl}/internal/logserver`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gateway-token': opts.gatewayToken },
        body: JSON.stringify({ host: a.ip, port: a.port, private_key: secret['privateKey'] ?? '', known_host_keys: known, query }), signal: AbortSignal.timeout(28_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return gatewayAnswer.parse(await res.json());
    } catch (err) {
      app.log.warn({ err: (err as Error).message }, 'logserver: Gateway');
      throw new HttpError(502, 'Das SSH-Gateway der Werkbank antwortet nicht.', 'logserver_gateway');
    }
  }

  /** Alarm nur einmal je neuem Fingerabdruck */
  async function mismatch(req: FastifyRequest, a: AccessRow, k: { key_type: string; fingerprint: string }) {
    const seen = await pool.query(`SELECT 1 FROM audit_log WHERE action = 'ssh.hostkey.mismatch' AND entity_id = $1 AND details->>'fingerprint' = $2 LIMIT 1`, [a.host_id, k.fingerprint]);
    if (seen.rowCount) return;
    await writeAudit(pool, req, { action: 'ssh.hostkey.mismatch', entityType: 'host', entityId: a.host_id, outcome: 'denied', details: { host: a.hostname, key_type: k.key_type, fingerprint: k.fingerprint } });
    await notifySite(pool, a.site_id, { kind: 'ssh.hostkey', severity: 'error', title: `SSH: Host-Schlüssel von ${a.hostname} hat sich geändert`,
      body: `Abfrage des Log-Servers abgebrochen. Neuer Fingerabdruck ${k.fingerprint} (${k.key_type}). Bei geplanter Neuinstallation unter Server & IPs zurücksetzen, sonst Angriff prüfen.`,
      link: `/inventar?host=${a.host_id}`, dedupeKey: `ssh:hostkey:${a.host_id}:${k.fingerprint}` });
  }

  async function ask<S extends z.ZodType>(req: FastifyRequest, schema: S, query: Record<string, unknown>): Promise<z.output<S>> {
    const a = await load();
    if (!a) throw new HttpError(409, 'Der Log-Server ist noch nicht verbunden.', 'logserver_setup');
    const g = await gateway(a, query);
    if (g.state === 'busy') throw new HttpError(429, 'Es laufen schon mehrere Suchen auf dem Log-Server. Bitte kurz warten.', 'logserver_busy');
    if (g.state === 'mismatch') { await mismatch(req, a, g); throw new HttpError(409, 'Der Host-Schlüssel des Log-Servers hat sich geändert. Die Verbindung wurde abgebrochen.', 'logserver_hostkey'); }
    if (g.state === 'hostkey') throw new HttpError(409, 'Der Fingerabdruck des Log-Servers ist noch nicht bestätigt.', 'logserver_hostkey');
    if (g.state === 'failed') throw new HttpError(502, FAILED[g.reason], `logserver_${g.reason}`);
    const e = envelope.safeParse(g.answer);
    if (!e.success) throw new HttpError(502, FAILED.answer, 'logserver_answer');
    if (!e.data.ok) throw new HttpError(e.data.error === 'invalid' ? 400 : 502, e.data.message, 'logserver_answer');
    const d = schema.safeParse(e.data.data);
    if (!d.success) { req.log.warn({ issues: d.error.issues.slice(0, 3) }, 'logserver: Antwort passt nicht'); throw new HttpError(502, FAILED.answer, 'logserver_answer'); }
    return d.data;
  }

  // ------------------------------------------------------------------ Zustand und Einrichtung
  const accessOf = (a: AccessRow) => ({ hostname: a.hostname, ip: a.ip, port: a.port, created_by: a.created_by, created_at: a.created_at, command: `sudo logserver-ctl werkbank-freigeben ${a.from_ips} '${a.public_key}'` });
  /** Störung als Zustand, damit die Seite Befehl und „Erneut versuchen“ zeigen kann */
  const failed = (access: ReturnType<typeof accessOf>, err: unknown) => {
    if (err instanceof HttpError) return { state: 'error', access, pending: false, code: err.code.replace('logserver_', ''), message: err.message };
    throw err;
  };

  app.get('/api/security/logserver', limited(60), async () => {
    const a = await load();
    if (!a) {
      const hosts = (await pool.query(`SELECT id, hostname, host(ip) AS ip FROM hosts WHERE ip IS NOT NULL ORDER BY lower(hostname)`)).rows;
      const own = await lookup(new URL(opts.publicOrigin).hostname).then((r) => r.address, () => '');
      return { state: 'none', enabled: !!opts.gatewayToken, hosts, own_ip: /^(127\.|::1$)/.test(own) ? '' : own };
    }
    const access = accessOf(a);
    const known = await pool.query('SELECT 1 FROM ssh_host_keys WHERE host_id = $1 LIMIT 1', [a.host_id]);
    // Verbunden: mehr gibt es erst mit Anlass (POST …/open)
    if (known.rowCount) return { state: 'ready', access };
    try {
      const g = await gateway(a, null);
      if (g.state === 'hostkey') return { state: 'hostkey', access, key_type: g.key_type, fingerprint: g.fingerprint };
      return { state: 'error', access, pending: true, code: g.state === 'failed' ? g.reason : g.state, message: g.state === 'failed' ? FAILED[g.reason] : FAILED.connect };
    } catch (err) { return failed(access, err); }
  });

  app.post('/api/security/logserver/access', limited(10), async (req, reply) => {
    if (!opts.gatewayToken) throw new HttpError(503, 'Das SSH-Gateway ist nicht eingerichtet (secrets/werkbank_sshgw_token).', 'ssh_disabled');
    const b = accessBody.parse(req.body);
    await requireSite(pool, req, 'hosts', b.host_id);
    const host = (await pool.query<{ hostname: string; ip: string | null }>('SELECT hostname, host(ip) AS ip FROM hosts WHERE id = $1', [b.host_id])).rows[0]!;
    if (!host.ip) throw new HttpError(400, 'Der Server hat im Inventar keine IP-Adresse.', 'host_no_ip');
    assertAllowed(host.ip);
    await assertOwnTarget(pool, b.host_id);
    const privateKey = generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey.export({ type: 'sec1', format: 'pem' }).toString();
    const pub = sshPublicFromPrivate(privateKey)!;
    const s: Sealed = await crypto.seal(KEY_ITEM, { privateKey });
    const r = await pool.query(
      `INSERT INTO logserver_access (host_id, port, from_ips, public_key, enc_key_id, enc_iv, enc_tag, enc_data, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
      [b.host_id, b.port, b.from_ips.join(','), pub.publicKey, s.keyId, s.iv, s.tag, s.data, mustUser(req).username]);
    if (!r.rowCount) throw new HttpError(409, 'Es ist schon ein Log-Server verbunden.', 'logserver_exists');
    await writeAudit(pool, req, { action: 'logserver.connect', entityType: 'host', entityId: b.host_id, details: { host: host.hostname, ip: host.ip, port: b.port, key: pub.fingerprint } });
    reply.code(201);
    return { ok: true };
  });

  app.post('/api/security/logserver/access/delete', limited(10), async (req) => {
    const { rows } = await pool.query<{ host_id: string; hostname: string }>('DELETE FROM logserver_access a USING hosts h WHERE h.id = a.host_id RETURNING a.host_id, h.hostname');
    if (rows[0]) await writeAudit(pool, req, { action: 'logserver.disconnect', entityType: 'host', entityId: rows[0].host_id, details: { host: rows[0].hostname } });
    return { ok: true };
  });

  // Fingerabdruck bestätigen: gespeichert wird nur, was der Server in diesem Moment wirklich zeigt
  app.post('/api/security/logserver/hostkey', limited(10), async (req) => {
    const b = hostkeyBody.parse(req.body);
    const a = await load();
    if (!a) throw new HttpError(409, 'Der Log-Server ist noch nicht verbunden.', 'logserver_setup');
    const g = await gateway(a, null);
    if (g.state !== 'hostkey' || g.key_type !== b.key_type || g.fingerprint !== b.fingerprint) throw new HttpError(409, 'Der Server zeigt jetzt einen anderen Fingerabdruck. Bitte neu laden und erneut vergleichen.', 'hostkey_changed');
    const r = await pool.query(`INSERT INTO ssh_host_keys (host_id, key_type, fingerprint, accepted_by) SELECT $1,$2,$3,$4 WHERE NOT EXISTS (SELECT 1 FROM ssh_host_keys WHERE host_id = $1) ON CONFLICT DO NOTHING`,
      [a.host_id, b.key_type, b.fingerprint, mustUser(req).username]);
    if (!r.rowCount) throw new HttpError(409, 'Für diesen Server ist bereits ein Host-Schlüssel bekannt', 'hostkey_exists');
    await writeAudit(pool, req, { action: 'ssh.hostkey.accept', entityType: 'host', entityId: a.host_id, details: { host: a.hostname, ...b } });
    return { ok: true };
  });

  // ------------------------------------------------------------------ Einsicht, immer mit Anlass (POST: Suchtext und Anlass stehen in keiner Adresse)
  const person = (req: FastifyRequest) => { const u = mustUser(req); return plain(`${u.name || u.username} (${u.username})`).slice(0, 120); };

  /** Öffnen der Seite: Zustand, Server und Siegelkette */
  app.post('/api/security/logserver/open', limited(40), async (req) => {
    const b = openBody.parse(req.body);
    const a = await load();
    if (!a) throw new HttpError(409, 'Der Log-Server ist noch nicht verbunden.', 'logserver_setup');
    await writeAudit(pool, req, { action: 'logserver.open', entityType: 'logserver', details: { reason: b.reason } });
    try { return { state: 'ready', access: accessOf(a), status: await ask(req, statusAnswer, { op: 'status', person: person(req), reason: b.reason }) }; } catch (err) { return failed(accessOf(a), err); }
  });

  app.post('/api/security/logserver/search', limited(40), async (req) => {
    const b = searchBody.parse(req.body);
    // Erst protokollieren, dann suchen: ohne Eintrag keine Einsicht
    await writeAudit(pool, req, { action: b.purpose ? 'logserver.export' : 'logserver.search', entityType: 'logserver', details: {
      reason: b.reason, text: b.q, server: b.host || 'alle', level: b.level || 'alle', preset: b.preset || undefined, days: b.days, from: b.from, to: b.to, limit: b.limit } });
    return ask(req, searchAnswer, { op: 'search', person: person(req), ...b });
  });

  app.post('/api/security/logserver/context', limited(60), async (req) => {
    const b = contextBody.parse(req.body);
    await writeAudit(pool, req, { action: 'logserver.context', entityType: 'logserver', details: { reason: b.reason, line: b.id } });
    return ask(req, contextAnswer, { op: 'context', person: person(req), ...b });
  });
}
