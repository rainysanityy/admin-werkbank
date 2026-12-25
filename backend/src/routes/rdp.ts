/**
 * Web-RDP (nur Admins) – Windows-Server aus dem Inventar im Browser.
 *
 * Ablauf:
 *  1. Admin wählt Server und Zugangsdaten (Kennwort-Eintrag aus dem Vault; Vault muss mit TOTP entsperrt sein).
 *  2. Das Backend holt das TLS-Zertifikat des RDP-Servers. Unbekannt → die Person bestätigt den Fingerabdruck,
 *     danach ist er fest (Pinning). Gültige Kette zu einer vertrauten CA (z. B. interne PKI) → automatisch.
 *     Geändert → Warnung, Verbindung erst nach ausdrücklicher Bestätigung (Admins werden benachrichtigt).
 *  3. POST /api/rdp/sessions legt eine Sitzung mit Einmal-Ticket an (30 s, nur Hash gespeichert, an Keycloak-Sitzung
 *     und Client-IP gebunden) und einen eigenen Aufzeichnungsschlüssel (AES-256, im Vault-Verfahren verschlüsselt).
 *  4. Der Browser öffnet die WebSocket-Verbindung zum Gateway (rdpgw); das löst das Ticket über /internal/rdp/claim
 *     ein (internes Netz, eigenes Token) und erhält Ziel, Kennwort und Fingerabdruck. Das Kennwort erreicht nie den Browser.
 *  5. guacd verbindet nur, wenn das Zertifikat dem gepinnten Fingerabdruck entspricht.
 *  6. Der Bildstrom wird in Blöcken verschlüsselt gespeichert (keine Tastatureingaben). Scheitert das, endet die Sitzung.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { isIPv4 } from 'node:net';
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { notifySite } from '../notify.js';
import { probeRdpCert, RdpProbeError, type RdpCert } from '../rdpProbe.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, notFound, uuid } from '../util.js';
import type { VaultCrypto } from '../vaultCrypto.js';
import { parseCidrs } from './ssh.js';
import { assertUnlocked } from './vaultLock.js';
import { registerHostOrder } from './hostOrder.js';
import { assertOwnTarget, canSeeItem, requireSite, siteScope, vaultVisible, visibleSites } from '../sites.js';
import { claimLegacyRdpCredentials } from '../sshOwner.js';
import { vaultDecoyCheck } from './honeytokens.js';

export type RdpSecurity = 'nla' | 'tls' | 'nla-ext';
export type RdpClipboard = 'both' | 'to-server' | 'from-server' | 'off';

export interface RdpOptions {
  pool: pg.Pool;
  crypto: VaultCrypto;
  /** Token des Gateways (Docker-Secret). null = RDP abgeschaltet */
  gatewayToken: string | null;
  requireUnlock: boolean;
  publicOrigin: string;
  idleMinutes: number;
  maxHours: number;
  allowCidr: string;
  security: RdpSecurity;
  clipboard: RdpClipboard;
  keyboard: string;
  recording: boolean;
  maxRecordingMb: number;
  /** für Tests austauschbar */
  probe?: (ip: string, port: number, hostname: string) => Promise<RdpCert>;
}

const TICKET_RE = /^wbr_[A-Za-z0-9_-]{43}$/;
const SHA256_RE = /^([0-9a-f]{2}:){31}[0-9a-f]{2}$/;
/** Windows-Anmeldename (sAMAccountName oder UPN) ohne die verbotenen Zeichen */
export const RDP_USER_RE = /^[^"/\\[\]:;|=,+*?<>\s][^"/\\[\]:;|=,+*?<>]{0,103}$/;
const DOMAIN_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/;
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();

const startBody = z.object({
  host_id: uuid,
  vault_id: uuid,
  login_user: z.string().trim().regex(RDP_USER_RE, 'Ungültiger Benutzername'),
  domain: z.string().trim().max(255).refine((s) => s === '' || DOMAIN_RE.test(s), 'Ungültige Domäne').default(''),
  port: z.number().int().min(1).max(65535).default(3389),
  width: z.number().int().min(320).max(8192),
  height: z.number().int().min(200).max(8192),
  dpi: z.number().int().min(48).max(480).default(96),
}).strict();
const certBody = z.object({ sha256: z.string().regex(SHA256_RE), port: z.number().int().min(1).max(65535).default(3389) }).strict();
const claimBody = z.object({ ticket: z.string().regex(TICKET_RE), client_ip: z.string().max(64), origin: z.string().max(300) }).strict();
const chunkBody = z.object({ seq: z.number().int().min(0).max(1_000_000), data: z.string().max(6 * 1024 * 1024) }).strict();
const endBody = z.object({ reason: z.string().max(200).default(''), bytes_out: z.number().int().min(0).default(0), failed: z.boolean().default(false) }).strict();

interface SessionRow {
  id: string; sub: string; sid: string; username: string; display_name: string; host_id: string | null; hostname: string; target_ip: string;
  port: number; login_user: string; login_domain: string; vault_id: string | null; vault_name: string; client_ip: string | null; status: string;
  kill_requested: boolean; cert_sha256: string; width: number; height: number; dpi: number;
  rec_key_id: string | null; rec_key_iv: Buffer | null; rec_key_tag: Buffer | null; rec_key_data: Buffer | null; rec_bytes: string;
}

interface PinRow { sha256: string; sha1: string; subject: string; issuer: string; valid_to: string | null; mode: 'confirmed' | 'ca'; accepted_by: string; accepted_at: string }

/** Was tun mit dem Zertifikat? Exportiert für Tests. */
export function decideCert(pin: Pick<PinRow, 'sha256'> | null, cur: Pick<RdpCert, 'sha256' | 'trusted'>): 'ok' | 'auto' | 'new' | 'changed' {
  if (pin && pin.sha256 === cur.sha256) return 'ok';
  if (cur.trusted) return 'auto';
  return pin ? 'changed' : 'new';
}

/* ---------------------------------------------------------------- Aufzeichnung: Umschlagverfahren */
export function encryptChunk(key: Buffer, sessionId: string, seq: number, plain: Buffer): { iv: Buffer; tag: Buffer; data: Buffer } {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(`werkbank-rdp:${sessionId}:${seq}`));
  const data = Buffer.concat([c.update(plain), c.final()]);
  return { iv, tag: c.getAuthTag(), data };
}
export function decryptChunk(key: Buffer, sessionId: string, seq: number, iv: Buffer, tag: Buffer, data: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAAD(Buffer.from(`werkbank-rdp:${sessionId}:${seq}`));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
}

export async function rdpRoutes(app: FastifyInstance, opts: RdpOptions): Promise<void> {
  const { pool, crypto } = opts;
  const allow = parseCidrs(opts.allowCidr);
  const maxRecBytes = opts.maxRecordingMb * 1024 * 1024;
  const enabled = !!opts.gatewayToken;
  const probe = opts.probe ?? ((ip: string, port: number, hostname: string) => probeRdpCert(ip, port, { hostname }));
  const admin = { preHandler: requireAdmin };
  registerHostOrder(app, pool, 'rdp');
  /** Aufzeichnungsschlüssel laufender Sitzungen (nur im Speicher; nach Neustart aus der DB entschlüsselt) */
  const keys = new Map<string, Buffer>();

  const sessionKey = async (s: SessionRow): Promise<Buffer> => {
    const k = keys.get(s.id);
    if (k) return k;
    if (!s.rec_key_id || !s.rec_key_data) throw new HttpError(409, 'Kein Aufzeichnungsschlüssel', 'rdp_no_key');
    const plain = await crypto.unseal(`rdp:${s.id}`, { keyId: s.rec_key_id, iv: s.rec_key_iv ?? Buffer.alloc(0), tag: s.rec_key_tag ?? Buffer.alloc(0), data: s.rec_key_data });
    const key = Buffer.from(plain['k'] ?? '', 'base64');
    if (key.length !== 32) throw new HttpError(500, 'Aufzeichnungsschlüssel ungültig', 'rdp_bad_key');
    if (s.status === 'active') keys.set(s.id, key);
    return key;
  };

  const loadHost = async (id: string) => {
    const host = (await pool.query<{ hostname: string; ip: string }>('SELECT hostname, host(ip) AS ip FROM hosts WHERE id = $1', [id])).rows[0];
    if (!host) throw notFound();
    return host;
  };
  const loadPin = async (hostId: string) =>
    (await pool.query<PinRow>('SELECT sha256, sha1, subject, issuer, valid_to, mode, accepted_by, accepted_at FROM rdp_certs WHERE host_id = $1', [hostId])).rows[0] ?? null;
  const doProbe = async (host: { hostname: string; ip: string }, port: number): Promise<RdpCert> => {
    try { return await probe(host.ip, port, host.hostname); } catch (e) {
      if (e instanceof RdpProbeError) throw new HttpError(e.code === 'no_tls' ? 422 : 502, e.message, `rdp_${e.code}`);
      throw e;
    }
  };
  const savePin = async (req: FastifyRequest, hostId: string, hostname: string, cur: RdpCert, mode: 'confirmed' | 'ca', previous: PinRow | null) => {
    const u = mustUser(req);
    await pool.query(
      `INSERT INTO rdp_certs (host_id, sha256, sha1, subject, issuer, valid_to, mode, accepted_by, accepted_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
       ON CONFLICT (host_id) DO UPDATE SET sha256 = EXCLUDED.sha256, sha1 = EXCLUDED.sha1, subject = EXCLUDED.subject, issuer = EXCLUDED.issuer,
         valid_to = EXCLUDED.valid_to, mode = EXCLUDED.mode, accepted_by = EXCLUDED.accepted_by, accepted_at = now()`,
      [hostId, cur.sha256, cur.sha1, cur.subject.slice(0, 500), cur.issuer.slice(0, 500), cur.validTo, mode, u.username]);
    await writeAudit(pool, req, { action: previous ? 'rdp.cert.replace' : 'rdp.cert.accept', entityType: 'host', entityId: hostId,
      details: { host: hostname, sha256: cur.sha256, mode, subject: cur.subject, ...(previous ? { previous: previous.sha256 } : {}) } });
    if (previous && mode === 'confirmed') {
      await notifySite(pool, (await pool.query<{ site_id: string }>('SELECT site_id FROM hosts WHERE id = $1', [hostId])).rows[0]!.site_id, { kind: 'rdp.cert', severity: 'warning', title: `RDP: neues Zertifikat für ${hostname} bestätigt`,
        body: `${u.name || u.username} hat ein geändertes RDP-Zertifikat bestätigt (neu ${cur.sha256.slice(0, 23)}…, vorher ${previous.sha256.slice(0, 23)}…). Falls das nicht geplant war (Zertifikatserneuerung), prüfen.`,
        link: `/inventar?host=${hostId}`, dedupeKey: `rdp:cert:${hostId}:${cur.sha256}` });
    }
  };

  app.get('/api/rdp/status', admin, async () => ({ enabled, idleMinutes: opts.idleMinutes, maxHours: opts.maxHours, recording: opts.recording,
    clipboard: opts.clipboard, security: opts.security, keyboard: opts.keyboard }));

  // Auswahl: Kennwort-Einträge aus dem Vault (nur Namen und Benutzer) – Vault muss entsperrt sein
  app.get('/api/rdp/credentials', admin, async (req) => {
    await assertUnlocked(pool, req, opts.requireUnlock);
    const u = mustUser(req);
    await claimLegacyRdpCredentials(pool, req, u);
    // Nur EIGENE Zugänge: eigene RDP-Zugänge und selbst angelegte Kennwörter (werden bei der ersten Nutzung zum RDP-Zugang)
    const { rows } = await pool.query(
      `SELECT v.id, v.name, v.username, v.host_id, h.hostname AS host_name, v.rdp_only FROM vault_items v LEFT JOIN hosts h ON h.id = v.host_id AND h.site_id = ANY($3::uuid[])
        WHERE v.kind = 'password' AND 'password' = ANY(v.secret_fields)
          AND ((v.rdp_only AND v.owner_sub = $1) OR (NOT v.rdp_only AND lower(v.created_by) = lower($2) AND ${vaultVisible('$1')}))
        ORDER BY v.rdp_only DESC, lower(v.name)`, [u.sub, u.username, (await visibleSites(pool, u)).map((s) => s.id)]);
    return rows;
  });

  // Zertifikat: gespeichert + aktuell vom Server (für den Verbinden-Dialog)
  app.get('/api/rdp/cert/:hostId', { ...admin, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const hostId = uuid.parse((req.params as { hostId: string }).hostId);
    await requireSite(pool, req, 'hosts', hostId);
    const q = z.object({ port: z.coerce.number().int().min(1).max(65535).default(3389), probe: z.enum(['0', '1']).default('1') }).parse(req.query);
    const host = await loadHost(hostId);
    const pin = await loadPin(hostId);
    if (q.probe === '0') return { pinned: pin, current: null, state: pin ? 'ok' : 'new', error: null };
    try {
      await assertOwnTarget(pool, hostId);
      const cur = await doProbe(host, q.port);
      return { pinned: pin, current: cur, state: decideCert(pin, cur), error: null };
    } catch (e) {
      return { pinned: pin, current: null, state: 'error', error: e instanceof HttpError ? e.message : 'Abruf fehlgeschlagen' };
    }
  });

  // Fingerabdruck bestätigen: nur wenn er dem Zertifikat entspricht, das der Server JETZT zeigt
  app.post('/api/rdp/cert/:hostId', { ...admin, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const hostId = uuid.parse((req.params as { hostId: string }).hostId);
    await requireSite(pool, req, 'hosts', hostId);
    const b = certBody.parse(req.body);
    const host = await loadHost(hostId);
    await assertOwnTarget(pool, hostId);
    const cur = await doProbe(host, b.port);
    if (cur.sha256 !== b.sha256) throw new HttpError(409, 'Der Server zeigt inzwischen ein anderes Zertifikat. Bitte neu prüfen.', 'rdp_cert_moved');
    const pin = await loadPin(hostId);
    if (pin?.sha256 === cur.sha256) return { ok: true };
    await savePin(req, hostId, host.hostname, cur, 'confirmed', pin);
    return { ok: true };
  });

  app.delete('/api/rdp/cert/:hostId', admin, async (req) => {
    const hostId = uuid.parse((req.params as { hostId: string }).hostId);
    await requireSite(pool, req, 'hosts', hostId);
    const { rows } = await pool.query<{ sha256: string }>('DELETE FROM rdp_certs WHERE host_id = $1 RETURNING sha256', [hostId]);
    await writeAudit(pool, req, { action: 'rdp.cert.reset', entityType: 'host', entityId: hostId, details: { removed: rows.map((r) => r.sha256) } });
    return { removed: rows.length };
  });

  app.post('/api/rdp/sessions', { ...admin, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const u = mustUser(req);
    if (!enabled) throw new HttpError(503, 'Das RDP-Gateway ist nicht eingerichtet (secrets/werkbank_rdpgw_token).', 'rdp_disabled');
    await assertUnlocked(pool, req, opts.requireUnlock);
    const b = startBody.parse(req.body);
    const site = await requireSite(pool, req, 'hosts', b.host_id);
    const host = await loadHost(b.host_id);
    if (allow && !allow.check(host.ip, isIPv4(host.ip) ? 'ipv4' : 'ipv6')) {
      await writeAudit(pool, req, { action: 'rdp.session.create', entityType: 'host', entityId: b.host_id, outcome: 'denied', details: { reason: 'target_not_allowed', ip: host.ip } });
      throw new HttpError(403, `Ziel ${host.ip} liegt nicht in RDP_ALLOW_CIDR.`, 'rdp_target_denied');
    }
    await assertOwnTarget(pool, b.host_id);
    type Cred = { name: string; kind: string; fields: string[]; rdp_only: boolean; owner_sub: string | null; created_by: string | null };
    const loadCred = async () => (await pool.query<Cred>('SELECT name, kind, secret_fields AS fields, rdp_only, owner_sub, created_by FROM vault_items WHERE id = $1', [b.vault_id])).rows[0];
    let cred = await loadCred();
    if (!cred || cred.kind !== 'password' || !cred.fields.includes('password')) throw new HttpError(400, 'Bitte einen Kennwort-Eintrag aus dem Vault wählen', 'rdp_cred_invalid');
    if (cred.rdp_only && cred.owner_sub !== u.sub) { await claimLegacyRdpCredentials(pool, req, u); cred = (await loadCred())!; }
    // Jede Person nutzt nur ihre eigenen RDP-Zugänge
    const own = cred.rdp_only ? cred.owner_sub === u.sub
      : (cred.created_by ?? '').toLowerCase() === u.username.toLowerCase() && await canSeeItem(pool, b.vault_id, u.sub);
    if (!own) {
      await writeAudit(pool, req, { action: 'rdp.session.create', entityType: 'vault', entityId: b.vault_id, outcome: 'denied', details: { reason: 'not_credential_owner', credential: cred.name } });
      throw new HttpError(403, 'Diese Zugangsdaten gehören einer anderen Person. Bitte einen eigenen RDP-Zugang im Vault anlegen.', 'rdp_cred_not_own');
    }
    const open = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM rdp_sessions WHERE sub = $1 AND status IN ('pending','active')
      AND created_at > now() - make_interval(hours => $2)`, [u.sub, opts.maxHours]);
    if (open.rows[0]!.n >= 3) throw new HttpError(429, 'Höchstens 3 gleichzeitige RDP-Sitzungen je Person.', 'rdp_too_many');

    // Zertifikat prüfen (Pinning)
    const cur = await doProbe(host, b.port);
    if ((opts.security === 'nla' || opts.security === 'nla-ext') && cur.protocol !== 'nla') {
      throw new HttpError(422, 'Der Server bietet keine Anmeldung auf Netzwerkebene (NLA) an. NLA auf dem Server einschalten oder RDP_SECURITY=tls setzen.', 'rdp_no_nla');
    }
    const pin = await loadPin(b.host_id);
    const decision = decideCert(pin, cur);
    if (decision === 'new' || decision === 'changed') {
      if (decision === 'changed') {
        await writeAudit(pool, req, { action: 'rdp.cert.mismatch', entityType: 'host', entityId: b.host_id, outcome: 'denied',
          details: { host: host.hostname, expected: pin!.sha256, got: cur.sha256 } });
      }
      reply.code(409);
      return { error: decision === 'new' ? 'rdp_cert_unknown' : 'rdp_cert_changed', message: decision === 'new' ? 'Zertifikat unbekannt – bitte bestätigen' : 'Das Zertifikat hat sich geändert',
        current: cur, pinned: pin };
    }
    if (decision === 'auto') await savePin(req, b.host_id, host.hostname, cur, 'ca', pin);
    // Ein Kennwort, das für RDP genutzt wird, ist ab jetzt nicht mehr anzeigbar (nur noch das Gateway bekommt es)
    if (!cred.rdp_only) {
      await pool.query('UPDATE vault_items SET rdp_only = true, owner_sub = $2, owner_name = $3 WHERE id = $1', [b.vault_id, u.sub.slice(0, 100), (u.name || u.username).slice(0, 160)]);
      await writeAudit(pool, req, { action: 'vault.rdp_lock', entityType: 'vault', entityId: b.vault_id, details: { name: cred.name, via: 'rdp.session' } });
    }

    const id = randomUUID();
    const recKey = randomBytes(32);
    const sealedKey = await crypto.seal(`rdp:${id}`, { k: recKey.toString('base64') });
    recKey.fill(0);
    const ticket = `wbr_${randomBytes(32).toString('base64url')}`;
    await pool.query(
      `INSERT INTO rdp_sessions (id, ticket_hash, ticket_expires, sub, sid, username, display_name, host_id, hostname, target_ip, port, login_user, login_domain,
                                 vault_id, vault_name, client_ip, cert_sha256, width, height, dpi, rec_key_id, rec_key_iv, rec_key_tag, rec_key_data, site_id)
       VALUES ($1,$2, now() + interval '30 seconds', $3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,
      [id, sha(ticket), u.sub, u.sid, u.username, u.name, b.host_id, host.hostname, host.ip, b.port, b.login_user, b.domain, b.vault_id, cred.name, req.ip,
        cur.sha256, b.width, b.height, b.dpi, sealedKey.keyId, sealedKey.iv, sealedKey.tag, sealedKey.data, site]);
    await writeAudit(pool, req, { action: 'rdp.session.create', entityType: 'rdp', entityId: id,
      details: { host: host.hostname, ip: host.ip, port: b.port, login: b.domain ? `${b.domain}\\${b.login_user}` : b.login_user, credential: cred.name } });
    await vaultDecoyCheck(pool, req, b.vault_id, `RDP-Verbindung zu ${host.hostname} damit gestartet`);
    reply.code(201);
    return { id, ticket, expiresIn: 30 };
  });

  const LIST = `SELECT s.id, s.username, s.display_name, s.host_id, s.hostname, host(s.target_ip) AS target_ip, s.port, s.login_user, s.login_domain, s.vault_name,
      host(s.client_ip) AS client_ip, CASE WHEN s.status = 'pending' AND s.ticket_expires < now() THEN 'expired' ELSE s.status END AS status,
      s.kill_requested, s.cert_sha256, s.created_at, s.started_at, s.ended_at, s.end_reason, s.bytes_out, s.rec_chunks, s.rec_bytes, s.width, s.height, s.site_id, si.name AS site_name
    FROM rdp_sessions s JOIN sites si ON si.id = s.site_id`;

  app.get('/api/rdp/sessions', admin, async (req) => {
    const q = z.object({ host: uuid.optional() }).parse(req.query);
    const { rows } = await pool.query(`${LIST} WHERE s.site_id = ANY($1::uuid[]) ${q.host ? 'AND s.host_id = $2' : ''} ORDER BY s.created_at DESC LIMIT 200`,
      [await siteScope(pool, req), ...(q.host ? [q.host] : [])]);
    return rows;
  });

  app.get('/api/rdp/sessions/:id', admin, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'rdp_sessions', id);
    const { rows } = await pool.query(`${LIST} WHERE s.id = $1`, [id]);
    if (!rows[0]) throw notFound();
    return rows[0];
  });

  // Aufzeichnung (Guacamole-Format) – Vault entsperrt, jede Einsicht im Protokoll; Blöcke werden einzeln entschlüsselt gestreamt
  app.get('/api/rdp/sessions/:id/recording', { ...admin, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    await assertUnlocked(pool, req, opts.requireUnlock);
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'rdp_sessions', id);
    const s = (await pool.query<SessionRow>('SELECT * FROM rdp_sessions WHERE id = $1', [id])).rows[0];
    if (!s) throw notFound();
    const key = await sessionKey(s);
    const seqs = (await pool.query<{ seq: number }>('SELECT seq FROM rdp_recordings WHERE session_id = $1 ORDER BY seq', [id])).rows.map((r) => r.seq);
    await writeAudit(pool, req, { action: 'rdp.recording.view', entityType: 'rdp', entityId: id, details: { host: s.hostname, of: s.username } });
    async function* chunks() {
      for (const seq of seqs) {
        const c = (await pool.query<{ iv: Buffer; tag: Buffer; data: Buffer }>('SELECT iv, tag, data FROM rdp_recordings WHERE session_id = $1 AND seq = $2', [id, seq])).rows[0];
        if (c) yield gunzipSync(decryptChunk(key, id, seq, c.iv, c.tag, c.data));
      }
    }
    reply.header('content-type', 'text/plain; charset=utf-8').header('cache-control', 'no-store').header('x-rdp-width', String(s.width)).header('x-rdp-height', String(s.height));
    return reply.send(Readable.from(chunks()));
  });

  app.post('/api/rdp/sessions/:id/terminate', admin, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'rdp_sessions', id);
    const { rows } = await pool.query<{ hostname: string; username: string }>(
      `UPDATE rdp_sessions SET kill_requested = true WHERE id = $1 AND status IN ('pending','active') RETURNING hostname, username`, [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'rdp.session.terminate', entityType: 'rdp', entityId: id, details: rows[0] });
    return { ok: true };
  });

  // ------------------------------------------------------------------ intern: nur für das Gateway
  if (!enabled) return;
  const expected = sha(opts.gatewayToken!);
  const gateway = async (req: FastifyRequest) => {
    const t = req.headers['x-gateway-token'];
    if (typeof t !== 'string' || !timingSafeEqual(sha(t), expected)) throw new HttpError(401, 'Gateway nicht berechtigt', 'gateway_unauthenticated');
  };
  const asUser = (req: FastifyRequest, s: Pick<SessionRow, 'sub' | 'username' | 'display_name' | 'client_ip'>) =>
    ({ id: req.id, ip: s.client_ip ?? '', log: req.log, user: { sub: s.sub, username: s.username, name: s.display_name || s.username } }) as unknown as FastifyRequest;
  const load = async (id: string) => {
    const s = (await pool.query<SessionRow>('SELECT * FROM rdp_sessions WHERE id = $1', [id])).rows[0];
    if (!s) throw notFound();
    return s;
  };

  app.post('/internal/rdp/claim', { preHandler: gateway, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const b = claimBody.parse(req.body);
    const { rows } = await pool.query<SessionRow>(
      `UPDATE rdp_sessions SET status = 'active', started_at = now(), ticket_expires = now()
        WHERE ticket_hash = $1 AND status = 'pending' AND ticket_expires > now() RETURNING *`, [sha(b.ticket)]);
    const s = rows[0];
    if (!s) throw new HttpError(401, 'Ticket ungültig, abgelaufen oder bereits verwendet', 'ticket_invalid');
    const fail = async (reason: string, msg: string) => {
      await pool.query(`UPDATE rdp_sessions SET status = 'failed', ended_at = now(), end_reason = $2 WHERE id = $1`, [s.id, reason]);
      await writeAudit(pool, asUser(req, s), { action: 'rdp.session.start', entityType: 'rdp', entityId: s.id, outcome: 'denied', details: { reason, host: s.hostname } });
      throw new HttpError(403, msg, reason);
    };
    if (b.origin !== opts.publicOrigin) await fail('bad_origin', 'Ungültiger Origin');
    if ((s.client_ip ?? '').replace(/^::ffff:/, '') !== b.client_ip.replace(/^::ffff:/, '')) await fail('client_ip_mismatch', 'Ticket gehört zu einer anderen Adresse');
    if (opts.requireUnlock) {
      const ok = await pool.query('SELECT 1 FROM vault_unlocks WHERE sub = $1 AND sid = $2 AND expires_at > now()', [s.sub, s.sid]);
      if (!ok.rowCount) await fail('vault_locked', 'Der Vault ist gesperrt');
    }
    // Zertifikat muss noch das gepinnte sein (könnte inzwischen zurückgesetzt worden sein)
    const pin = s.host_id ? await loadPin(s.host_id) : null;
    if (!pin || pin.sha256 !== s.cert_sha256) await fail('cert_changed', 'Das vertraute Zertifikat wurde inzwischen geändert');
    if (!s.vault_id) await fail('cred_missing', 'Die Zugangsdaten wurden gelöscht');
    const v = (await pool.query<{ enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer; owner_sub: string | null }>(
      'SELECT enc_key_id, enc_iv, enc_tag, enc_data, owner_sub FROM vault_items WHERE id = $1', [s.vault_id])).rows[0];
    if (!v) await fail('cred_missing', 'Die Zugangsdaten wurden gelöscht');
    if (v!.owner_sub !== s.sub) await fail('cred_owner', 'Die Zugangsdaten gehören nicht (mehr) dieser Person');
    const secret = await crypto.unseal(s.vault_id!, { keyId: v!.enc_key_id, iv: v!.enc_iv, tag: v!.enc_tag, data: v!.enc_data });
    if (opts.recording) await sessionKey({ ...s, status: 'active' });
    await writeAudit(pool, asUser(req, s), { action: 'rdp.session.start', entityType: 'rdp', entityId: s.id,
      details: { host: s.hostname, ip: s.target_ip, port: s.port, login: s.login_domain ? `${s.login_domain}\\${s.login_user}` : s.login_user, credential: s.vault_name } });
    return {
      session_id: s.id, host: s.target_ip, port: s.port, hostname: s.hostname, username: s.login_user, password: secret['password'] ?? '', domain: s.login_domain,
      cert_fingerprint: s.cert_sha256, security: opts.security, width: s.width, height: s.height, dpi: s.dpi,
      idle_s: opts.idleMinutes * 60, max_s: opts.maxHours * 3600, clipboard: opts.clipboard, keyboard: opts.keyboard, timezone: 'Europe/Berlin',
      recording: opts.recording,
    };
  });

  // Aufzeichnungsblock speichern; Antwort sagt dem Gateway, ob die Sitzung beendet werden soll
  app.post('/internal/rdp/:id/chunk', { preHandler: gateway, bodyLimit: 8 * 1024 * 1024, config: { rateLimit: { max: 1200, timeWindow: '1 minute' } } }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = chunkBody.parse(req.body);
    const s = await load(id);
    if (s.status !== 'active') return { terminate: true, reason: 'Sitzung nicht aktiv' };
    let stored = 0;
    if (b.data && opts.recording) {
      const key = await sessionKey(s);
      const enc = encryptChunk(key, id, b.seq, gzipSync(Buffer.from(b.data, 'utf8')));
      await pool.query('INSERT INTO rdp_recordings (session_id, seq, iv, tag, data) VALUES ($1,$2,$3,$4,$5)', [id, b.seq, enc.iv, enc.tag, enc.data]);
      stored = enc.data.length;
    }
    const { rows } = await pool.query<{ kill_requested: boolean; rec_bytes: string }>(
      'UPDATE rdp_sessions SET rec_chunks = rec_chunks + $2, rec_bytes = rec_bytes + $3 WHERE id = $1 RETURNING kill_requested, rec_bytes',
      [id, stored ? 1 : 0, stored]);
    const r = rows[0]!;
    if (r.kill_requested) return { terminate: true, reason: 'Von einer Admin-Person beendet' };
    if (Number(r.rec_bytes) > maxRecBytes) return { terminate: true, reason: 'Aufzeichnung zu groß' };
    return { terminate: false };
  });

  app.post('/internal/rdp/:id/end', { preHandler: gateway }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = endBody.parse(req.body);
    const s = await load(id);
    keys.get(id)?.fill(0);
    keys.delete(id);
    if (s.status === 'ended' || s.status === 'failed') return { ok: true };
    await pool.query(`UPDATE rdp_sessions SET status = $2, ended_at = now(), end_reason = $3, bytes_out = $4 WHERE id = $1`,
      [id, b.failed ? 'failed' : 'ended', b.reason.slice(0, 200), b.bytes_out]);
    await writeAudit(pool, asUser(req, s), { action: 'rdp.session.end', entityType: 'rdp', entityId: id, outcome: b.failed ? 'failure' : 'success',
      details: { host: s.hostname, reason: b.reason, bytes: b.bytes_out } });
    return { ok: true };
  });
}

/** Aufbewahrung: Sitzungen und Aufzeichnungen nach Frist löschen; hängende Sitzungen schließen. */
export async function purgeRdpSessions(pool: pg.Pool, days: number, maxHours: number): Promise<number> {
  await pool.query(`UPDATE rdp_sessions SET status = CASE WHEN status = 'pending' THEN 'expired' ELSE 'ended' END, ended_at = coalesce(ended_at, now()),
      end_reason = CASE WHEN status = 'pending' THEN 'Ticket nicht eingelöst' ELSE 'Gateway hat das Ende nicht gemeldet' END
    WHERE (status = 'pending' AND ticket_expires < now() - interval '5 minutes')
       OR (status = 'active' AND started_at < now() - make_interval(hours => $1 + 1))`, [maxHours]);
  const { rowCount } = await pool.query(`DELETE FROM rdp_sessions WHERE created_at < now() - make_interval(days => $1)`, [days]);
  return rowCount ?? 0;
}
