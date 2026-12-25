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
import { notifySite } from '../notify.js';
import { HIDDEN, canSeeItem, siteForNew, siteScope, vaultNameCheck, vaultVisible, visibleSites } from '../sites.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, line, notFound, uuid } from '../util.js';
import { mayLink, SITES_ON } from '../sitesSwitch.js';

export const HIT_RETENTION_DAYS = 365;

type Db = pg.Pool | pg.PoolClient;

/** Treffer speichern und melden. fp = Fingerabdruck gegen doppelte Agent-Meldungen. Gibt true zurück, wenn neu. */
export async function recordHit(db: Db, req: FastifyRequest | null, h: {
  tokenId: string | null; kind: 'ssh_user' | 'vault' | 'file'; at?: Date; hostId?: string | null; hostname?: string;
  actor: string; ip?: string | null; detail: string; fp?: Buffer | null;
  /** Dienststelle des Servers bzw. des Vault-Eintrags. Gemeldet wird nur ihr und der Haupt-Dienststelle. */
  siteId: string;
}): Promise<boolean> {
  const ip = h.ip && isIP(h.ip) ? h.ip : null;
  const r = await db.query<{ id: string }>(
    `INSERT INTO honeytoken_hits (token_id, kind, at, host_id, hostname, actor, src_ip, detail, fp, site_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (fp) DO NOTHING RETURNING id::text`,
    [h.tokenId, h.kind, h.at ?? new Date(), h.hostId ?? null, (h.hostname ?? '').slice(0, 255), h.actor.slice(0, 200), ip,
      h.detail.slice(0, 500), h.fp ?? null, h.siteId]);
  const id = r.rows[0]?.id;
  if (!id) return false;
  const where = h.hostname ? `${h.hostname}: ` : '';
  const what = h.kind === 'vault' ? 'Honeypot im Vault benutzt' : h.kind === 'file' ? 'Honeypot-Datei gelesen' : 'Anmeldeversuch mit Honeypot-Konto';
  await notifySite(db, h.siteId, { kind: 'honeytoken.hit', severity: 'error',
    title: `ALARM ${where}${what}${h.actor ? ` (${h.actor})` : ''}`,
    body: [h.detail, ip ? `von ${ip}` : ''].filter(Boolean).join(' · '),
    link: '/sicherheit/honeypot', dedupeKey: `honeytoken:${id}` });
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

interface AgentHost { host_id: string; hostname: string; site_id: string }

/**
 * Anmeldeereignisse eines Agenten: Versuche mit einem Honeypot-Konto (gleich welches Ergebnis) sind Treffer.
 * Es zählen die Konten der Dienststelle des Servers und die der Haupt-Dienststelle; gibt es beide, das eigene.
 */
export async function loginDecoyHits(db: Db, { host_id: hostId, hostname, site_id: siteId }: AgentHost,
  events: { at: Date; kind: string; user: string; ip: string }[]): Promise<number> {
  const names = [...new Set(events.map((e) => e.user.toLowerCase()).filter(Boolean))];
  if (!names.length) return 0;
  const t = await db.query<{ id: string; u: string }>(
    `SELECT id::text, lower(username) AS u FROM honeytokens WHERE kind = 'ssh_user' AND lower(username) = ANY($1)
        AND ${mayLink('site_id', '$2::uuid')} ORDER BY (site_id = $2)`, [names, siteId]);
  if (!t.rows.length) return 0;
  const byName = new Map(t.rows.map((r) => [r.u, r.id]));
  let n = 0;
  for (const e of events) {
    const id = byName.get(e.user.toLowerCase());
    if (!id) continue;
    const label = e.kind === 'ssh_ok' ? 'SSH-Anmeldung ERFOLGREICH' : e.kind === 'sudo_fail' ? 'sudo-Versuch' : 'SSH-Anmeldeversuch';
    const fp = createHash('sha256').update(`login|${hostId}|${e.at.toISOString()}|${e.kind}|${e.user}|${e.ip}`).digest().subarray(0, 16);
    if (await recordHit(db, null, { siteId, tokenId: id, kind: 'ssh_user', at: e.at, hostId, hostname, actor: e.user, ip: e.ip, detail: label, fp })) n++;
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

export async function purgeHoneytokenHits(pool: pg.Pool): Promise<number> {
  const r = await pool.query('DELETE FROM honeytoken_hits WHERE at < now() - make_interval(days => $1)', [HIT_RETENTION_DAYS]);
  return r.rowCount ?? 0;
}

const createBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ssh_user'), username: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._@$-]+$/, 'Nur Buchstaben, Ziffern und . _ @ $ -'), note: line(0, 500).default(''), site_id: uuid.optional() }).strict(),
  z.object({ kind: z.literal('vault'), vault_item_id: uuid, note: line(0, 500).default('') }).strict(),
]);

export async function honeytokenRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;

  app.get('/api/security/decoys', { preHandler: requireAdmin }, async (req) => {
    const scope = await siteScope(pool, req);
    // Vault-Inhalte sehen nur Admins der jeweiligen Dienststelle: allen anderen nur, dass es den Honeypot gibt
    const canSee = await vaultNameCheck(pool, mustUser(req));
    const tokens = await pool.query(
      `SELECT h.id, h.kind, h.username, h.vault_item_id, v.name AS vault_name, v.kind AS vault_kind, h.note, h.created_by, h.created_at,
              s.id AS site_id, s.name AS site_name,
              (SELECT count(*)::int FROM honeytoken_hits x WHERE x.token_id = h.id AND x.site_id = ANY($1::uuid[])) AS hits,
              (SELECT max(x.at) FROM honeytoken_hits x WHERE x.token_id = h.id AND x.site_id = ANY($1::uuid[])) AS last_hit
         FROM honeytokens h LEFT JOIN vault_items v ON v.id = h.vault_item_id JOIN sites s ON s.id = coalesce(h.site_id, v.site_id)
        WHERE s.id = ANY($1::uuid[])
        ORDER BY h.kind, lower(coalesce(h.username, v.name))`, [scope]);
    const hits = await pool.query(
      `SELECT x.id::text, x.token_id, x.kind, x.at, x.host_id, x.hostname, x.actor, host(x.src_ip) AS src_ip, x.detail,
              x.acknowledged_at, x.acknowledged_by, coalesce(h.username, v.name) AS token_label, h.kind AS token_kind, h.vault_item_id, x.site_id, s.name AS site_name
         FROM honeytoken_hits x JOIN sites s ON s.id = x.site_id LEFT JOIN honeytokens h ON h.id = x.token_id LEFT JOIN vault_items v ON v.id = h.vault_item_id
        WHERE x.site_id = ANY($1::uuid[]) ORDER BY x.at DESC LIMIT 300`, [scope]);
    const open = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM honeytoken_hits WHERE acknowledged_at IS NULL AND site_id = ANY($1::uuid[])`, [scope]);
    return {
      tokens: tokens.rows.map((t) => (t.kind !== 'vault' || canSee(t.vault_item_id) ? t : { ...t, vault_item_id: null, vault_name: HIDDEN, note: '', created_by: '' })),
      hits: hits.rows.map(({ token_kind: kind, vault_item_id: item, ...x }) => (kind !== 'vault' || canSee(item) ? x : { ...x, token_label: HIDDEN, detail: String(x.detail ?? '').replace(/: „.*“$/s, '') })), open: open.rows[0]?.n ?? 0, retentionDays: HIT_RETENTION_DAYS,
    };
  });

  /** Ändern nur an der eigenen Dienststelle; was die Person nicht sehen darf, gibt es für sie nicht. */
  const assertWrite = async (req: FastifyRequest, siteId: string | undefined) => {
    const hit = siteId ? (await visibleSites(pool, mustUser(req))).find((s) => s.id === siteId) : undefined;
    if (!hit) throw notFound();
    if (!hit.write) throw new HttpError(403, `Ändern können hier nur Personen, die bei ${hit.name} eingetragen sind.`, 'site_forbidden');
  };

  const tokenSite = async (id: string) => (await pool.query<{ site_id: string }>(
    'SELECT coalesce(h.site_id, v.site_id) AS site_id FROM honeytokens h LEFT JOIN vault_items v ON v.id = h.vault_item_id WHERE h.id = $1', [id])).rows[0]?.site_id;

  app.post('/api/security/decoys', { preHandler: requireAdmin }, async (req, reply) => {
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

  app.delete('/api/security/decoys/:id', { preHandler: requireAdmin }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const siteId = await tokenSite(id);
    await assertWrite(req, siteId);
    const item = (await pool.query<{ vault_item_id: string | null }>('SELECT vault_item_id FROM honeytokens WHERE id = $1', [id])).rows[0]?.vault_item_id;
    if (!SITES_ON && item && !(await canSeeItem(pool, item, req.user!.sub))) throw notFound();
    const r = await pool.query('DELETE FROM honeytokens WHERE id = $1 RETURNING kind, username, vault_item_id', [id]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'honeytoken.delete', entityType: 'honeytoken', entityId: id, siteId, details: r.rows[0] });
    return { ok: true };
  });

  // Treffer als erledigt markieren (geprüft, z. B. eigener Test) – bleibt sichtbar
  app.post('/api/security/decoys/hits/:id/ack', { preHandler: requireAdmin }, async (req) => {
    const id = z.coerce.number().int().positive().parse((req.params as { id: string }).id);
    const siteId = (await pool.query<{ site_id: string }>('SELECT site_id FROM honeytoken_hits WHERE id = $1', [id])).rows[0]?.site_id;
    await assertWrite(req, siteId);
    const r = await pool.query(
      `UPDATE honeytoken_hits SET acknowledged_at = now(), acknowledged_by = $2 WHERE id = $1 AND acknowledged_at IS NULL RETURNING id`,
      [id, req.user!.username]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'honeytoken.ack', entityType: 'honeytoken_hit', entityId: String(id), siteId });
    return { ok: true };
  });
}
