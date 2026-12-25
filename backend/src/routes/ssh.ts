/**
 * Web-SSH-Terminal (nur Admins).
 *
 * Ablauf:
 *  1. Admin wählt Server und SSH-Schlüssel aus dem Vault (Vault muss mit TOTP entsperrt sein).
 *     POST /api/ssh/sessions legt eine Sitzung mit Einmal-Ticket an (30 s gültig, nur Hash gespeichert,
 *     an Keycloak-Sitzung und Client-IP gebunden).
 *  2. Der Browser öffnet die WebSocket-Verbindung zum Gateway (Container sshgw) und schickt das Ticket.
 *  3. Das Gateway löst das Ticket über /internal/ssh/claim ein (internes Netz, eigenes Token) und erhält
 *     Ziel und privaten Schlüssel – der Schlüssel verlässt nie Backend/Gateway und erreicht nie den Browser.
 *  4. Host-Schlüssel werden geprüft (beim ersten Mal bestätigt die Person den Fingerabdruck, danach fest).
 *  5. Die Bildschirmausgabe wird in Blöcken verschlüsselt aufgezeichnet (keine Tastatureingaben).
 *     Scheitert die Aufzeichnung, beendet das Gateway die Sitzung (fail-closed).
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { BlockList, isIPv4 } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { notifySite } from '../notify.js';
import { assertOwnTarget, requireSite, siteScope, visibleSites } from '../sites.js';
import { claimLegacySshKeys } from '../sshOwner.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, notFound, uuid } from '../util.js';
import type { VaultCrypto } from '../vaultCrypto.js';
import { assertUnlocked } from './vaultLock.js';
import { registerHostOrder } from './hostOrder.js';
import { registerSshSnippetRoutes } from './sshSnippets.js';
import { vaultDecoyCheck } from './honeytokens.js';

export interface SshOptions {
  pool: pg.Pool;
  crypto: VaultCrypto;
  /** Token des Gateways (Docker-Secret). null = SSH abgeschaltet */
  gatewayToken: string | null;
  requireUnlock: boolean;
  publicOrigin: string;
  idleMinutes: number;
  maxHours: number;
  allowCidr: string;
  maxRecordingMb?: number;
}

const TICKET_RE = /^wbs_[A-Za-z0-9_-]{43}$/;
const FP_RE = /^SHA256:[A-Za-z0-9+/]{43}$/;
const LOGIN_RE = /^[a-z_][a-z0-9_.-]{0,31}$/;
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();

const startBody = z.object({
  host_id: uuid,
  vault_id: uuid,
  login_user: z.string().trim().regex(LOGIN_RE, 'Ungültiger Benutzername (Kleinbuchstaben, Ziffern, _ . -)'),
  port: z.number().int().min(1).max(65535).default(22),
  cols: z.number().int().min(20).max(500).default(120),
  rows: z.number().int().min(5).max(200).default(32),
}).strict();

/** Höchstens so viele Server je Mehrfach-Ausführung; offene Sitzungen je Person (Einzel + Mehrfach) */
export const MAX_BATCH = 10;
const MAX_OPEN = 15;
/**
 * Befehle, die Dienste unterbrechen, Daten löschen oder Pakete/Benutzer ändern. Nur ein Schutz vor dem versehentlichen
 * Klick – kein Sicherheitsfilter (wer SSH-Zugang hat, kann alles tippen).
 */
const RISKY = [
  /\b(reboot|shutdown|poweroff|halt)\b(?![-.])/, /\binit\s+[06]\b/, /\brm\s+(-[a-zA-Z]*\s+)*-[a-zA-Z]*[rRf]/, /\bmkfs(\.\w+)?\b/, /\bdd\s+.*\bof=/, /\bwipefs\b/,
  /\b(fdisk|parted|sgdisk|lvremove|vgremove|pvremove)\b/,
  /\bsystemctl\s+(.*\s)?(stop|restart|disable|mask|kill|isolate|reboot|poweroff|halt)\b/,
  /\b(dnf|yum)\s+(.*\s)?(update|upgrade|remove|erase|autoremove|distro-sync|downgrade)\b/,
  /\bapt(-get)?\s+(.*\s)?(upgrade|dist-upgrade|full-upgrade|remove|purge|autoremove)\b/,
  /\bzypper\s+(.*\s)?(up|update|dup|dist-upgrade|rm|remove|patch)\b/,
  /(?<!\/etc\/)\b(userdel|usermod|groupdel|passwd|chpasswd)\b(?![-.])/, /\b(chmod|chown|chgrp)\s+(.*\s)?-[a-zA-Z]*R/,
  /\b(iptables|ip6tables|nft|firewall-cmd|ufw)\b(?![/.-])(?!\s+(status|--state|--list-all|--list-services|--list-ports|--get-default-zone|list\s+ruleset|-n?L|-S)(?=\s|$|[;&|)]))/, /\bkill(all)?\s+-9\b/, /\bpkill\b/, /\b(docker|podman)\s+(.*\s)?(rm|rmi|stop|kill|prune)\b/,
  /\bpodman\s+(.*\s)?(rm|rmi|stop|kill|prune)\b/, />\s*\/(etc|boot|dev\/sd)/, /\bcrontab\s+-r\b/,
];
export const isRiskyCommand = (cmd: string): boolean => RISKY.some((r) => r.test(cmd));

const batchBody = z.object({
  host_ids: z.array(uuid).min(2, 'Mindestens zwei Server wählen').max(MAX_BATCH, `Höchstens ${MAX_BATCH} Server auf einmal`)
    .refine((a) => new Set(a).size === a.length, 'Server doppelt gewählt'),
  command: z.string().max(4000).transform((s) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n').trim()).pipe(z.string().min(1).max(4000)),
  snippet_name: z.string().trim().max(60).default(''),
  logout: z.boolean().default(true),
  confirmed: z.boolean().default(false),
}).strict();

const claimBody = z.object({ ticket: z.string().regex(TICKET_RE), client_ip: z.string().max(64), origin: z.string().max(300) }).strict();
const hostkeyBody = z.object({ key_type: z.string().regex(/^[a-z0-9@.-]{1,60}$/), fingerprint: z.string().regex(FP_RE) }).strict();
const chunkBody = z.object({
  seq: z.number().int().min(0).max(1_000_000),
  // asciicast v2: [Sekunden seit Start, "o" | "r", Daten]
  events: z.array(z.tuple([z.number().min(0).max(86400 * 2), z.enum(['o', 'r']), z.string().max(256 * 1024)])).max(20000),
}).strict();
const endBody = z.object({ reason: z.string().max(200).default(''), bytes_out: z.number().int().min(0).default(0), failed: z.boolean().default(false) }).strict();

interface SessionRow {
  id: string; sub: string; sid: string; username: string; display_name: string; host_id: string | null; hostname: string; target_ip: string;
  port: number; login_user: string; vault_id: string | null; vault_name: string; client_ip: string | null; status: string;
  kill_requested: boolean; rec_bytes: string; cols: number; rows: number; site_id: string;
}

export function parseCidrs(list: string): BlockList | null {
  const parts = list.split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const bl = new BlockList();
  for (const p of parts) {
    const [net, bits] = p.split('/');
    if (!net) continue;
    const type = isIPv4(net) ? 'ipv4' : 'ipv6';
    bl.addSubnet(net, Number(bits ?? (type === 'ipv4' ? 32 : 128)), type);
  }
  return bl;
}

export async function sshRoutes(app: FastifyInstance, opts: SshOptions): Promise<void> {
  const { pool, crypto } = opts;
  const allow = parseCidrs(opts.allowCidr);
  const maxRecBytes = (opts.maxRecordingMb ?? 200) * 1024 * 1024;
  const enabled = !!opts.gatewayToken;

  // ------------------------------------------------------------------ für die Oberfläche (nur Admins)
  const admin = { preHandler: requireAdmin };
  registerHostOrder(app, pool, 'ssh');
  registerSshSnippetRoutes(app, pool, admin);

  app.get('/api/ssh/status', admin, async () => ({ enabled, idleMinutes: opts.idleMinutes, maxHours: opts.maxHours }));

  // Auswahl: nur die EIGENEN SSH-Schlüssel aus dem Vault (nur Namen) – Vault muss entsperrt sein
  app.get('/api/ssh/keys', admin, async (req) => {
    await assertUnlocked(pool, req, opts.requireUnlock);
    await claimLegacySshKeys(pool, req, mustUser(req));
    const { rows } = await pool.query(
      `SELECT v.id, v.name, v.username, v.host_id, h.hostname AS host_name FROM vault_items v LEFT JOIN hosts h ON h.id = v.host_id AND h.site_id = ANY($2::uuid[])
        WHERE v.kind = 'ssh' AND 'privateKey' = ANY(v.secret_fields) AND v.owner_sub = $1 ORDER BY lower(v.name)`,
      [mustUser(req).sub, (await visibleSites(pool, mustUser(req))).map((s) => s.id)]);
    return rows;
  });

  // Mehrere Server: einen Befehl auf bis zu MAX_BATCH Servern gleichzeitig. Die Oberfläche öffnet je Server eine normale
  // Sitzung (gleiche Prüfungen, eigene Aufzeichnung); hier wird der Lauf vorher als Ganzes protokolliert.
  // Riskante Befehle (Neustart, Löschen, Pakete entfernen …) brauchen eine ausdrückliche Bestätigung.
  app.post('/api/ssh/batch', { ...admin, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!enabled) throw new HttpError(503, 'Das SSH-Gateway ist nicht eingerichtet (secrets/werkbank_sshgw_token).', 'ssh_disabled');
    await assertUnlocked(pool, req, opts.requireUnlock);
    const b = batchBody.parse(req.body);
    for (const h of b.host_ids) await requireSite(pool, req, 'hosts', h);
    const hosts = (await pool.query<{ id: string; hostname: string }>('SELECT id, hostname FROM hosts WHERE id = ANY($1::uuid[]) ORDER BY lower(hostname)', [b.host_ids])).rows;
    if (hosts.length !== b.host_ids.length) throw notFound();
    const risky = isRiskyCommand(b.command);
    if (risky && !b.confirmed) {
      throw new HttpError(409, 'Dieser Befehl kann Dienste unterbrechen oder Daten löschen. Bitte ausdrücklich bestätigen.', 'ssh_batch_confirm');
    }
    const id = randomBytes(8).toString('hex');
    await writeAudit(pool, req, { action: 'ssh.batch.run', entityType: 'ssh', entityId: id, details: {
      hosts: hosts.map((h) => h.hostname).join(', '), count: hosts.length, command: b.command.slice(0, 500), snippet: b.snippet_name, risky, logout: b.logout } });
    reply.code(201);
    return { id, risky, hosts };
  });

  app.post('/api/ssh/sessions', { ...admin, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const u = mustUser(req);
    if (!enabled) throw new HttpError(503, 'Das SSH-Gateway ist nicht eingerichtet (secrets/werkbank_sshgw_token).', 'ssh_disabled');
    await assertUnlocked(pool, req, opts.requireUnlock);
    const b = startBody.parse(req.body);
    const site = await requireSite(pool, req, 'hosts', b.host_id);
    const host = (await pool.query<{ hostname: string; ip: string }>('SELECT hostname, host(ip) AS ip FROM hosts WHERE id = $1', [b.host_id])).rows[0];
    if (!host) throw notFound();
    if (allow && !allow.check(host.ip, isIPv4(host.ip) ? 'ipv4' : 'ipv6')) {
      await writeAudit(pool, req, { action: 'ssh.session.create', entityType: 'host', entityId: b.host_id, outcome: 'denied', details: { reason: 'target_not_allowed', ip: host.ip } });
      throw new HttpError(403, `Ziel ${host.ip} liegt nicht in SSH_ALLOW_CIDR.`, 'ssh_target_denied');
    }
    await assertOwnTarget(pool, b.host_id);
    const key = (await pool.query<{ name: string; kind: string; fields: string[]; owner_sub: string | null }>('SELECT name, kind, secret_fields AS fields, owner_sub FROM vault_items WHERE id = $1', [b.vault_id])).rows[0];
    if (!key || key.kind !== 'ssh' || !key.fields.includes('privateKey')) throw new HttpError(400, 'Bitte einen SSH-Schlüssel aus dem Vault wählen', 'ssh_key_invalid');
    if (key.owner_sub !== u.sub) {
      await claimLegacySshKeys(pool, req, u);
      key.owner_sub = (await pool.query<{ owner_sub: string | null }>('SELECT owner_sub FROM vault_items WHERE id = $1', [b.vault_id])).rows[0]?.owner_sub ?? null;
    }
    // Nur wer den Schlüssel hochgeladen hat, darf ihn nutzen
    if (key.owner_sub !== u.sub) {
      await writeAudit(pool, req, { action: 'ssh.session.create', entityType: 'vault', entityId: b.vault_id, outcome: 'denied', details: { reason: 'not_key_owner', key: key.name } });
      throw new HttpError(403, 'Diesen SSH-Schlüssel darf nur die Person nutzen, die ihn hochgeladen hat.', 'ssh_key_not_owner');
    }
    const open = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ssh_sessions WHERE sub = $1 AND status IN ('pending','active')
      AND created_at > now() - make_interval(hours => $2)`, [u.sub, opts.maxHours]);
    if (open.rows[0]!.n >= MAX_OPEN) throw new HttpError(429, `Höchstens ${MAX_OPEN} gleichzeitige SSH-Sitzungen je Person.`, 'ssh_too_many');
    const ticket = `wbs_${randomBytes(32).toString('base64url')}`;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO ssh_sessions (ticket_hash, ticket_expires, sub, sid, username, display_name, host_id, hostname, target_ip, port, login_user,
                                 vault_id, vault_name, client_ip, cols, rows, site_id)
       VALUES ($1, now() + interval '30 seconds', $2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [sha(ticket), u.sub, u.sid, u.username, u.name, b.host_id, host.hostname, host.ip, b.port, b.login_user, b.vault_id, key.name, req.ip, b.cols, b.rows, site]);
    const id = rows[0]!.id;
    await writeAudit(pool, req, { action: 'ssh.session.create', entityType: 'ssh', entityId: id,
      details: { host: host.hostname, ip: host.ip, port: b.port, login: b.login_user, key: key.name } });
    await vaultDecoyCheck(pool, req, b.vault_id, `SSH-Verbindung zu ${host.hostname} damit gestartet`);
    reply.code(201);
    return { id, ticket, expiresIn: 30 };
  });

  const LIST = `SELECT s.id, s.username, s.display_name, s.host_id, s.hostname, host(s.target_ip) AS target_ip, s.port, s.login_user, s.vault_name,
      host(s.client_ip) AS client_ip, CASE WHEN s.status = 'pending' AND s.ticket_expires < now() THEN 'expired' ELSE s.status END AS status,
      s.kill_requested, s.host_key_fp, s.created_at, s.started_at, s.ended_at, s.end_reason, s.bytes_out, s.rec_chunks, s.rec_bytes, s.cols, s.rows, s.site_id, si.name AS site_name
    FROM ssh_sessions s JOIN sites si ON si.id = s.site_id`;

  app.get('/api/ssh/sessions', admin, async (req) => {
    const q = z.object({ host: uuid.optional() }).parse(req.query);
    const { rows } = await pool.query(`${LIST} WHERE s.site_id = ANY($1::uuid[]) ${q.host ? 'AND s.host_id = $2' : ''} ORDER BY s.created_at DESC LIMIT 200`,
      [await siteScope(pool, req), ...(q.host ? [q.host] : [])]);
    return rows;
  });

  app.get('/api/ssh/sessions/:id', admin, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'ssh_sessions', id);
    const { rows } = await pool.query(`${LIST} WHERE s.id = $1`, [id]);
    if (!rows[0]) throw notFound();
    return rows[0];
  });

  // Aufzeichnung ansehen: Vault entsperrt, jede Einsicht im Protokoll
  app.get('/api/ssh/sessions/:id/recording', { ...admin, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    await assertUnlocked(pool, req, opts.requireUnlock);
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'ssh_sessions', id);
    const s = (await pool.query<SessionRow>('SELECT * FROM ssh_sessions WHERE id = $1', [id])).rows[0];
    if (!s) throw notFound();
    const chunks = await pool.query<{ seq: number; enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer }>(
      'SELECT seq, enc_key_id, enc_iv, enc_tag, enc_data FROM ssh_recordings WHERE session_id = $1 ORDER BY seq', [id]);
    const events: [number, string, string][] = [];
    for (const c of chunks.rows) {
      const plain = await crypto.unseal(`ssh:${id}:${c.seq}`, { keyId: c.enc_key_id, iv: c.enc_iv, tag: c.enc_tag, data: c.enc_data });
      events.push(...(JSON.parse(gunzipSync(Buffer.from(plain['d'] ?? '', 'base64')).toString('utf8')) as [number, string, string][]));
    }
    await writeAudit(pool, req, { action: 'ssh.recording.view', entityType: 'ssh', entityId: id, details: { host: s.hostname, of: s.username } });
    return { cols: s.cols, rows: s.rows, hostname: s.hostname, login_user: s.login_user, username: s.username, events };
  });

  app.post('/api/ssh/sessions/:id/terminate', admin, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'ssh_sessions', id);
    const { rows } = await pool.query<{ hostname: string; username: string }>(
      `UPDATE ssh_sessions SET kill_requested = true WHERE id = $1 AND status IN ('pending','active') RETURNING hostname, username`, [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'ssh.session.terminate', entityType: 'ssh', entityId: id, details: rows[0] });
    return { ok: true };
  });

  app.get('/api/ssh/hostkeys/:hostId', admin, async (req) => {
    const hostId = uuid.parse((req.params as { hostId: string }).hostId);
    await requireSite(pool, req, 'hosts', hostId);
    return (await pool.query('SELECT key_type, fingerprint, accepted_by, accepted_at FROM ssh_host_keys WHERE host_id = $1 ORDER BY key_type', [hostId])).rows;
  });

  // Host-Schlüssel vergessen (z. B. nach Neuinstallation) – nächste Verbindung fragt neu nach
  app.delete('/api/ssh/hostkeys/:hostId', admin, async (req) => {
    const hostId = uuid.parse((req.params as { hostId: string }).hostId);
    await requireSite(pool, req, 'hosts', hostId);
    const { rows } = await pool.query<{ key_type: string; fingerprint: string }>('DELETE FROM ssh_host_keys WHERE host_id = $1 RETURNING key_type, fingerprint', [hostId]);
    await writeAudit(pool, req, { action: 'ssh.hostkey.reset', entityType: 'host', entityId: hostId, details: { removed: rows.map((r) => `${r.key_type} ${r.fingerprint}`) } });
    return { removed: rows.length };
  });

  // ------------------------------------------------------------------ intern: nur für das Gateway
  if (!enabled) return;
  const expected = sha(opts.gatewayToken!);
  const gateway = async (req: FastifyRequest) => {
    const t = req.headers['x-gateway-token'];
    if (typeof t !== 'string' || !timingSafeEqual(sha(t), expected)) throw new HttpError(401, 'Gateway nicht berechtigt', 'gateway_unauthenticated');
  };
  // Protokolleintrag im Namen der Person, die die Sitzung gestartet hat
  const asUser = (req: FastifyRequest, s: Pick<SessionRow, 'sub' | 'username' | 'display_name' | 'client_ip'>) =>
    ({ id: req.id, ip: s.client_ip ?? '', log: req.log, user: { sub: s.sub, username: s.username, name: s.display_name || s.username } }) as unknown as FastifyRequest;
  const load = async (id: string) => {
    const s = (await pool.query<SessionRow>('SELECT * FROM ssh_sessions WHERE id = $1', [id])).rows[0];
    if (!s) throw notFound();
    return s;
  };

  app.post('/internal/ssh/claim', { preHandler: gateway, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const b = claimBody.parse(req.body);
    // Einlösen nur einmal: Status wechselt im selben Schritt auf „active“
    const { rows } = await pool.query<SessionRow>(
      `UPDATE ssh_sessions SET status = 'active', started_at = now(), ticket_expires = now()
        WHERE ticket_hash = $1 AND status = 'pending' AND ticket_expires > now() RETURNING *`, [sha(b.ticket)]);
    const s = rows[0];
    if (!s) throw new HttpError(401, 'Ticket ungültig, abgelaufen oder bereits verwendet', 'ticket_invalid');
    const fail = async (reason: string, msg: string) => {
      await pool.query(`UPDATE ssh_sessions SET status = 'failed', ended_at = now(), end_reason = $2 WHERE id = $1`, [s.id, reason]);
      await writeAudit(pool, asUser(req, s), { action: 'ssh.session.start', entityType: 'ssh', entityId: s.id, outcome: 'denied', details: { reason, host: s.hostname } });
      throw new HttpError(403, msg, reason);
    };
    if (b.origin !== opts.publicOrigin) await fail('bad_origin', 'Ungültiger Origin');
    if ((s.client_ip ?? '').replace(/^::ffff:/, '') !== b.client_ip.replace(/^::ffff:/, '')) await fail('client_ip_mismatch', 'Ticket gehört zu einer anderen Adresse');
    if (opts.requireUnlock) {
      const ok = await pool.query('SELECT 1 FROM vault_unlocks WHERE sub = $1 AND sid = $2 AND expires_at > now()', [s.sub, s.sid]);
      if (!ok.rowCount) await fail('vault_locked', 'Der Vault ist gesperrt');
    }
    if (!s.vault_id) await fail('key_missing', 'SSH-Schlüssel wurde gelöscht');
    const v = (await pool.query<{ enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer; owner_sub: string | null }>(
      'SELECT enc_key_id, enc_iv, enc_tag, enc_data, owner_sub FROM vault_items WHERE id = $1', [s.vault_id])).rows[0];
    if (!v) await fail('key_missing', 'SSH-Schlüssel wurde gelöscht');
    if (v!.owner_sub !== s.sub) await fail('not_key_owner', 'Diesen SSH-Schlüssel darf nur die Person nutzen, die ihn hochgeladen hat.');
    const secret = await crypto.unseal(s.vault_id!, { keyId: v!.enc_key_id, iv: v!.enc_iv, tag: v!.enc_tag, data: v!.enc_data });
    const known = await pool.query<{ key_type: string; fingerprint: string }>('SELECT key_type, fingerprint FROM ssh_host_keys WHERE host_id = $1', [s.host_id]);
    await writeAudit(pool, asUser(req, s), { action: 'ssh.session.start', entityType: 'ssh', entityId: s.id,
      details: { host: s.hostname, ip: s.target_ip, port: s.port, login: s.login_user, key: s.vault_name } });
    return {
      session_id: s.id, host: s.target_ip, port: s.port, hostname: s.hostname, username: s.login_user,
      private_key: secret['privateKey'] ?? '', passphrase: secret['password'] ?? '',
      known_host_keys: known.rows, idle_s: opts.idleMinutes * 60, max_s: opts.maxHours * 3600, cols: s.cols, rows: s.rows,
      operator: s.display_name || s.username,
    };
  });

  app.post('/internal/ssh/:id/hostkey', { preHandler: gateway }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = hostkeyBody.parse(req.body);
    const s = await load(id);
    if (s.status !== 'active' || !s.host_id) throw new HttpError(409, 'Sitzung nicht aktiv', 'session_inactive');
    const r = await pool.query('INSERT INTO ssh_host_keys (host_id, key_type, fingerprint, accepted_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [s.host_id, b.key_type, b.fingerprint, s.username]);
    if (!r.rowCount) throw new HttpError(409, 'Für diesen Server ist bereits ein Schlüssel dieses Typs bekannt', 'hostkey_exists');
    await pool.query('UPDATE ssh_sessions SET host_key_fp = $2 WHERE id = $1', [id, b.fingerprint]);
    await writeAudit(pool, asUser(req, s), { action: 'ssh.hostkey.accept', entityType: 'host', entityId: s.host_id, details: { host: s.hostname, ...b } });
    return { ok: true };
  });

  app.post('/internal/ssh/:id/hostkey-ok', { preHandler: gateway }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = hostkeyBody.parse(req.body);
    await pool.query('UPDATE ssh_sessions SET host_key_fp = $2 WHERE id = $1', [id, b.fingerprint]);
    return { ok: true };
  });

  app.post('/internal/ssh/:id/hostkey-mismatch', { preHandler: gateway }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = hostkeyBody.parse(req.body);
    const s = await load(id);
    await writeAudit(pool, asUser(req, s), { action: 'ssh.hostkey.mismatch', entityType: 'host', entityId: s.host_id, outcome: 'denied', details: { host: s.hostname, ...b } });
    await notifySite(pool, s.site_id, { kind: 'ssh.hostkey', severity: 'error', title: `SSH: Host-Schlüssel von ${s.hostname} hat sich geändert`,
      body: `Verbindung abgebrochen. Neuer Fingerabdruck ${b.fingerprint} (${b.key_type}). Bei geplanter Neuinstallation unter Server & IPs zurücksetzen, sonst Angriff prüfen.`,
      link: `/inventar?host=${s.host_id}`, dedupeKey: `ssh:hostkey:${s.host_id}:${b.fingerprint}` });
    return { ok: true };
  });

  // Aufzeichnungsblock speichern; Antwort sagt dem Gateway, ob die Sitzung beendet werden soll
  app.post('/internal/ssh/:id/chunk', { preHandler: gateway, bodyLimit: 2 * 1024 * 1024, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = chunkBody.parse(req.body);
    const s = await load(id);
    if (s.status !== 'active') return { terminate: true, reason: 'Sitzung nicht aktiv' };
    let stored = 0;
    if (b.events.length) {
      const packed = gzipSync(Buffer.from(JSON.stringify(b.events), 'utf8')).toString('base64');
      const sealed = await crypto.seal(`ssh:${id}:${b.seq}`, { d: packed });
      await pool.query('INSERT INTO ssh_recordings (session_id, seq, enc_key_id, enc_iv, enc_tag, enc_data) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, b.seq, sealed.keyId, sealed.iv, sealed.tag, sealed.data]);
      stored = sealed.data.length;
    }
    const { rows } = await pool.query<{ kill_requested: boolean; rec_bytes: string }>(
      'UPDATE ssh_sessions SET rec_chunks = rec_chunks + $2, rec_bytes = rec_bytes + $3 WHERE id = $1 RETURNING kill_requested, rec_bytes',
      [id, b.events.length ? 1 : 0, stored]);
    const r = rows[0]!;
    if (r.kill_requested) return { terminate: true, reason: 'Von einer Admin-Person beendet' };
    if (Number(r.rec_bytes) > maxRecBytes) return { terminate: true, reason: 'Aufzeichnung zu groß' };
    return { terminate: false };
  });

  app.post('/internal/ssh/:id/end', { preHandler: gateway }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = endBody.parse(req.body);
    const s = await load(id);
    if (s.status === 'ended' || s.status === 'failed') return { ok: true };
    await pool.query(`UPDATE ssh_sessions SET status = $2, ended_at = now(), end_reason = $3, bytes_out = $4 WHERE id = $1`,
      [id, b.failed ? 'failed' : 'ended', b.reason.slice(0, 200), b.bytes_out]);
    await writeAudit(pool, asUser(req, s), { action: 'ssh.session.end', entityType: 'ssh', entityId: id, outcome: b.failed ? 'failure' : 'success',
      details: { host: s.hostname, reason: b.reason, bytes: b.bytes_out } });
    return { ok: true };
  });
}

/** Aufbewahrung: Sitzungen und Aufzeichnungen nach Frist löschen; hängende Sitzungen schließen. */
export async function purgeSshSessions(pool: pg.Pool, days: number, maxHours: number): Promise<number> {
  await pool.query(`UPDATE ssh_sessions SET status = CASE WHEN status = 'pending' THEN 'expired' ELSE 'ended' END, ended_at = coalesce(ended_at, now()),
      end_reason = CASE WHEN status = 'pending' THEN 'Ticket nicht eingelöst' ELSE 'Gateway hat das Ende nicht gemeldet' END
    WHERE (status = 'pending' AND ticket_expires < now() - interval '5 minutes')
       OR (status = 'active' AND started_at < now() - make_interval(hours => $1 + 1))`, [maxHours]);
  const { rowCount } = await pool.query(`DELETE FROM ssh_sessions WHERE created_at < now() - make_interval(days => $1)`, [days]);
  return rowCount ?? 0;
}
