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
 * (Journal → Log-Server). Treffer können nur als erledigt markiert werden; gelöscht werden sie nach 365 Tagen.
 */
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { notify } from '../notify.js';
import { HIDDEN, isMainPerson, siteAndMain, vaultNameCheck, vaultVisible } from '../sites.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, line, notFound, uuid } from '../util.js';

export const HIT_RETENTION_DAYS = 365;

type Db = pg.Pool | pg.PoolClient;

/** Treffer speichern und melden. fp = Fingerabdruck gegen doppelte Agent-Meldungen. Gibt true zurück, wenn neu. */
export async function recordHit(db: Db, req: FastifyRequest | null, h: {
  tokenId: string | null; kind: 'ssh_user' | 'vault' | 'file'; at?: Date; hostId?: string | null; hostname?: string;
  actor: string; ip?: string | null; detail: string; fp?: Buffer | null;
  /** Honeypot im Vault: dessen Dienststelle. Gemeldet wird dann nur ihr und der Haupt-Dienststelle. */
  siteId?: string;
}): Promise<boolean> {
  const ip = h.ip && isIP(h.ip) ? h.ip : null;
  const r = await db.query<{ id: string }>(
    `INSERT INTO honeytoken_hits (token_id, kind, at, host_id, hostname, actor, src_ip, detail, fp)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (fp) DO NOTHING RETURNING id::text`,
    [h.tokenId, h.kind, h.at ?? new Date(), h.hostId ?? null, (h.hostname ?? '').slice(0, 255), h.actor.slice(0, 200), ip,
      h.detail.slice(0, 500), h.fp ?? null]);
  const id = r.rows[0]?.id;
  if (!id) return false;
  const where = h.hostname ? `${h.hostname}: ` : '';
  const what = h.kind === 'vault' ? 'Honeypot im Vault benutzt' : h.kind === 'file' ? 'Honeypot-Datei gelesen' : 'Anmeldeversuch mit Honeypot-Konto';
  for (const audience of h.siteId ? siteAndMain(h.siteId) : ['admin' as const]) await notify(db, { audience, kind: 'honeytoken.hit', severity: 'error',
    title: `ALARM ${where}${what}${h.actor ? ` (${h.actor})` : ''}`,
    body: [h.detail, ip ? `von ${ip}` : ''].filter(Boolean).join(' · '),
    link: '/sicherheit/honeypot', dedupeKey: `honeytoken:${id}:${audience}` });
  await writeAudit(db, req, { action: 'honeytoken.hit', entityType: 'honeytoken', entityId: h.tokenId ?? undefined, siteId: h.siteId, outcome: 'denied',
    details: { kind: h.kind, host: h.hostname ?? '', actor: h.actor, ip: ip ?? '', detail: h.detail } });
  const entry = { honeytoken: { kind: h.kind, host: h.hostname ?? '', actor: h.actor, ip, detail: h.detail } };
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
      `SELECT h.id::text, v.name, v.site_id FROM honeytokens h JOIN vault_items v ON v.id = h.vault_item_id WHERE h.kind = 'vault' AND h.vault_item_id = $1`, [itemId]);
    if (!t.rows[0]) return;
    const u = req?.user;
    await recordHit(db, req, { tokenId: t.rows[0].id, siteId: t.rows[0].site_id, kind: 'vault', actor: u ? (u.name || u.username) : 'unbekannt',
      ip: req?.ip ?? null, detail: `${what}: „${t.rows[0].name}“` });
  } catch (err) {
    if (req) req.log.error({ err }, 'honeytoken check failed'); else console.error('honeytoken check failed', err);
  }
}

/** Anmeldeereignisse eines Agenten: Versuche mit einem Honeypot-Konto (gleich welches Ergebnis) sind Treffer. */
export async function loginDecoyHits(db: Db, hostId: string, hostname: string,
  events: { at: Date; kind: string; user: string; ip: string }[]): Promise<number> {
  const names = [...new Set(events.map((e) => e.user.toLowerCase()).filter(Boolean))];
  if (!names.length) return 0;
  const t = await db.query<{ id: string; u: string }>(
    `SELECT id::text, lower(username) AS u FROM honeytokens WHERE kind = 'ssh_user' AND lower(username) = ANY($1)`, [names]);
  if (!t.rows.length) return 0;
  const byName = new Map(t.rows.map((r) => [r.u, r.id]));
  let n = 0;
  for (const e of events) {
    const id = byName.get(e.user.toLowerCase());
    if (!id) continue;
    const label = e.kind === 'ssh_ok' ? 'SSH-Anmeldung ERFOLGREICH' : e.kind === 'sudo_fail' ? 'sudo-Versuch' : 'SSH-Anmeldeversuch';
    const fp = createHash('sha256').update(`login|${hostId}|${e.at.toISOString()}|${e.kind}|${e.user}|${e.ip}`).digest().subarray(0, 16);
    if (await recordHit(db, null, { tokenId: id, kind: 'ssh_user', at: e.at, hostId, hostname, actor: e.user, ip: e.ip, detail: label, fp })) n++;
  }
  return n;
}

/** Lesezugriff auf die Honeypot-Datei (vom Agenten aus dem Audit-Protokoll). */
export async function fileDecoyHits(db: Db, hostId: string, hostname: string,
  events: { at: Date; user: string; detail: string }[]): Promise<number> {
  let n = 0;
  for (const e of events) {
    const fp = createHash('sha256').update(`file|${hostId}|${e.at.toISOString()}|${e.user}|${e.detail}`).digest().subarray(0, 16);
    if (await recordHit(db, null, { tokenId: null, kind: 'file', at: e.at, hostId, hostname, actor: e.user, detail: e.detail || 'Honeypot-Datei gelesen', fp })) n++;
  }
  return n;
}

export async function purgeHoneytokenHits(pool: pg.Pool): Promise<number> {
  const r = await pool.query('DELETE FROM honeytoken_hits WHERE at < now() - make_interval(days => $1)', [HIT_RETENTION_DAYS]);
  return r.rowCount ?? 0;
}

const createBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ssh_user'), username: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._@$-]+$/, 'Nur Buchstaben, Ziffern und . _ @ $ -'), note: line(0, 500).default('') }).strict(),
  z.object({ kind: z.literal('vault'), vault_item_id: uuid, note: line(0, 500).default('') }).strict(),
]);

export async function honeytokenRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;

  app.get('/api/security/decoys', { preHandler: requireAdmin }, async (req) => {
    // Honeypots im Vault einer Dienststelle, die die Person nicht sehen darf: nur dass es sie gibt
    const canSee = await vaultNameCheck(pool, mustUser(req));
    const main = await isMainPerson(pool, mustUser(req));
    const tokens = await pool.query(
      `SELECT h.id, h.kind, h.username, h.vault_item_id, v.name AS vault_name, v.kind AS vault_kind, h.note, h.created_by, h.created_at,
              (SELECT count(*)::int FROM honeytoken_hits x WHERE x.token_id = h.id) AS hits,
              (SELECT max(x.at) FROM honeytoken_hits x WHERE x.token_id = h.id) AS last_hit
         FROM honeytokens h LEFT JOIN vault_items v ON v.id = h.vault_item_id
        ORDER BY h.kind, lower(coalesce(h.username, v.name))`);
    const hits = await pool.query(
      `SELECT x.id::text, x.token_id, x.kind, x.at, x.host_id, x.hostname, x.actor, host(x.src_ip) AS src_ip, x.detail,
              x.acknowledged_at, x.acknowledged_by, coalesce(h.username, v.name) AS token_label, h.vault_item_id
         FROM honeytoken_hits x LEFT JOIN honeytokens h ON h.id = x.token_id LEFT JOIN vault_items v ON v.id = h.vault_item_id
        ORDER BY x.at DESC LIMIT 300`);
    const open = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM honeytoken_hits WHERE acknowledged_at IS NULL`);
    return {
      tokens: tokens.rows.map((t) => (t.kind !== 'vault' || canSee(t.vault_item_id) ? t : { ...t, vault_item_id: null, vault_name: HIDDEN, note: '', created_by: '' })),
      hits: hits.rows.map(({ vault_item_id, ...x }) => (x.kind !== 'vault' || main || canSee(vault_item_id) ? x : { ...x, token_label: HIDDEN, actor: '', src_ip: null, detail: '' })),
      open: open.rows[0]?.n ?? 0, retentionDays: HIT_RETENTION_DAYS,
    };
  });

  app.post('/api/security/decoys', { preHandler: requireAdmin }, async (req, reply) => {
    const b = createBody.parse(req.body);
    if (b.kind === 'vault') {
      const v = await pool.query<{ name: string }>(`SELECT v.name FROM vault_items v WHERE v.id = $1 AND ${vaultVisible('$2')}`, [b.vault_item_id, req.user!.sub]);
      if (!v.rows[0]) throw notFound();
    }
    try {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO honeytokens (kind, username, vault_item_id, note, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [b.kind, b.kind === 'ssh_user' ? b.username : null, b.kind === 'vault' ? b.vault_item_id : null, b.note, req.user!.username]);
      await writeAudit(pool, req, { action: 'honeytoken.create', entityType: 'honeytoken', entityId: r.rows[0]!.id,
        details: { kind: b.kind, ...(b.kind === 'ssh_user' ? { username: b.username } : { vaultItem: b.vault_item_id }) } });
      reply.code(201);
      return { id: r.rows[0]!.id };
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Dieser Honeypot ist schon eingetragen.', 'decoy_exists');
      throw err;
    }
  });

  app.delete('/api/security/decoys/:id', { preHandler: requireAdmin }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const r = await pool.query('DELETE FROM honeytokens WHERE id = $1 RETURNING kind, username, vault_item_id', [id]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'honeytoken.delete', entityType: 'honeytoken', entityId: id, details: r.rows[0] });
    return { ok: true };
  });

  // Treffer als erledigt markieren (geprüft, z. B. eigener Test) – bleibt sichtbar
  app.post('/api/security/decoys/hits/:id/ack', { preHandler: requireAdmin }, async (req) => {
    const id = z.coerce.number().int().positive().parse((req.params as { id: string }).id);
    const r = await pool.query(
      `UPDATE honeytoken_hits SET acknowledged_at = now(), acknowledged_by = $2 WHERE id = $1 AND acknowledged_at IS NULL RETURNING id`,
      [id, req.user!.username]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'honeytoken.ack', entityType: 'honeytoken_hit', entityId: String(id) });
    return { ok: true };
  });
}
