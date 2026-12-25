/**
 * Lager: ausgegebene Geräte und Transponder je Person und je Ticket.
 *
 *  - Personen: gruppiert nach Keycloak-Konto (sub), ohne Konto nach dem Namen (Groß-/Kleinschreibung egal).
 *    Schlüssel „sub:<id>“ bzw. „name:<name klein>“.
 *  - Konto-Status (gesperrt/gelöscht) aus Keycloak, wenn die Nutzerverwaltung eingerichtet ist: so fällt auf,
 *    wer noch Geräte hat, aber nicht mehr da ist (Rücknahme klären).
 *  - Altbestand ohne Konto lässt sich nachträglich mit einem Konto verknüpfen (Journal „Korrektur“, Transponder-Verlauf „verknüpft“).
 *  - Sammelrücknahme: mehrere Geräte und Transponder einer Person in einem Schritt, auf Wunsch mit einer Unterschrift
 *    (je Gerät ein eigenes Rückgabeprotokoll, gleiche Unterschrift).
 *  - Ticket: was wurde zu einem Ticket ausgegeben und zurückgenommen, was ist noch draußen.
 * Jede Abfrage zeigt nur Geräte, Transponder und Buchungen der eigenen Dienststellen.
 * Alles unter /api/stock (Seite „Lager“, Lesen/Bearbeiten wie die übrigen Lagerfunktionen).
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import type { KeycloakAdmin, KcUser } from '../keycloakAdmin.js';
import { stockScope, visibleSites } from '../sites.js';
import { HttpError, line, notFound, uuid } from '../util.js';
import { DEVICE_SQL, SIGNATURE_BODY, moveDevice, personFields } from './stock.js';
import { transponderAction } from './transponders.js';

export type AccountState = 'active' | 'disabled' | 'deleted' | 'unknown' | 'none';

const subRe = /^[A-Za-z0-9._:@-]{1,64}$/;
const keySchema = z.string().max(240).regex(/^(sub:[A-Za-z0-9._:@-]{1,64}|name:.{1,160})$/, 'Ungültiger Personenschlüssel');

/** Schlüssel einer Person: Konto, sonst Name (getrimmt, klein) */
export function personKey(sub: string | null | undefined, name: string): string {
  return sub ? `sub:${sub}` : `name:${name.trim().toLowerCase()}`;
}
export function parseKey(key: string): { sub: string | null; name: string | null } {
  if (key.startsWith('sub:')) return { sub: key.slice(4), name: null };
  return { sub: null, name: key.slice(5) };
}
const displayName = (u: KcUser) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;

/** Konto-Status mit kurzem Zwischenspeicher (Keycloak nicht bei jedem Seitenaufruf je Person fragen) */
class AccountCache {
  private map = new Map<string, { at: number; state: AccountState; user?: KcUser }>();
  constructor(private readonly kc: KeycloakAdmin | null) {}
  async get(sub: string): Promise<{ state: AccountState; user?: KcUser }> {
    if (!this.kc) return { state: 'unknown' };
    const hit = this.map.get(sub);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit;
    let v: { state: AccountState; user?: KcUser };
    try {
      const user = await this.kc.getUser(sub);
      v = { state: user.enabled ? 'active' : 'disabled', user };
    } catch (e) {
      v = { state: e instanceof HttpError && e.statusCode === 404 ? 'deleted' : 'unknown' };
    }
    if (v.state !== 'unknown') this.map.set(sub, { ...v, at: Date.now() });
    return v;
  }
  async many(subs: string[]): Promise<Map<string, AccountState>> {
    const out = new Map<string, AccountState>();
    const list = [...new Set(subs)].slice(0, 500);
    for (let i = 0; i < list.length; i += 8) {
      const part = list.slice(i, i + 8);
      const res = await Promise.all(part.map((s) => this.get(s)));
      part.forEach((s, j) => out.set(s, res[j]!.state));
    }
    return out;
  }
  forget(sub: string): void { this.map.delete(sub); }
}

/** Was eine Person gerade hat: Geräte (ausgegeben) und Transponder (ausgegeben oder als verloren gemeldet). $1 = Dienststellen */
const HOLDINGS_SQL = `
  SELECT CASE WHEN d.assigned_sub IS NOT NULL THEN 'sub:' || d.assigned_sub ELSE 'name:' || lower(btrim(d.assigned_to)) END AS key,
         d.assigned_to AS name, d.assigned_sub AS sub, d.assigned_username AS username, 'device' AS type, d.assigned_at AS since, d.assigned_ticket AS ticket
    FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id WHERE d.status = 'issued' AND a.site_id = ANY($1::uuid[])
  UNION ALL
  SELECT CASE WHEN t.holder_sub IS NOT NULL THEN 'sub:' || t.holder_sub ELSE 'name:' || lower(btrim(t.holder)) END,
         t.holder, t.holder_sub, t.holder_username, CASE WHEN t.status = 'lost' THEN 'lost' ELSE 'transponder' END, t.issued_at, t.ticket
    FROM transponders t WHERE t.status IN ('issued','lost') AND t.holder <> '' AND t.site_id = ANY($1::uuid[])`;

const TRANSPONDER_SQL = `SELECT t.id, t.number, t.kind, t.profile, t.status, t.holder, t.holder_sub, t.holder_username, t.department, t.issued_at, t.due_back, t.ticket, t.site_id, (SELECT s.name FROM sites s WHERE s.id = t.site_id) AS site_name,
  (t.status = 'issued' AND t.due_back IS NOT NULL AND t.due_back < current_date) AS overdue FROM transponders t`;

/** WHERE-Teil für „gehört zu dieser Person“: Konto, oder ohne Konto gleicher Name; bei Konto zusätzlich frühere Namen ohne Konto */
function matchPerson(col: { sub: string; name: string }, who: { sub: string | null; names: string[] }, args: unknown[]): string {
  const parts: string[] = [];
  if (who.sub) { args.push(who.sub); parts.push(`${col.sub} = $${args.length}`); }
  if (who.names.length) { args.push(who.names); parts.push(`(${col.sub} IS NULL AND lower(btrim(${col.name})) = ANY($${args.length}::text[]))`); }
  return parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
}

const returnBody = z.object({
  device_ids: z.array(uuid).max(100).default([]),
  transponder_ids: z.array(uuid).max(100).default([]),
  ticket: line(0, 60).default(''),
  note: line(0, 500).default(''),
  handover: z.object({
    signer_name: line(2, 160),
    signature: z.string().max(280_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/, 'Unterschrift fehlt oder ist ungültig'),
  }).optional(),
}).strict();

const linkBody = z.object({
  key: keySchema,
  person: line(2, 160),
  person_sub: z.string().trim().regex(subRe, 'Ungültige Konto-ID'),
  person_username: line(0, 120).default(''),
}).strict();

const holderBody = z.object({ ...personFields, ticket: line(0, 60).default(''), note: line(0, 500).default('') }).strict();

export async function stockPeopleRoutes(app: FastifyInstance, opts: { pool: pg.Pool; kc: KeycloakAdmin | null; portalUrl: string | null }): Promise<void> {
  const { pool, kc } = opts;
  const accounts = new AccountCache(kc);

  app.get('/api/stock/meta', async (req) => ({ portalUrl: opts.portalUrl, accounts: kc !== null && mustUser(req).main, sites: await visibleSites(pool, mustUser(req)) }));

  // Personen mit Geräten/Transpondern (aktueller Stand)
  app.get('/api/stock/people', async (req) => {
    const { rows } = await pool.query<{ key: string; name: string; sub: string | null; username: string; type: 'device' | 'transponder' | 'lost'; since: Date | null; ticket: string }>(
      `${HOLDINGS_SQL} ORDER BY since DESC NULLS LAST`, [await stockScope(pool, req)]);
    const by = new Map<string, { key: string; name: string; sub: string | null; username: string; devices: number; transponders: number; lost: number; since: Date | null; tickets: string[] }>();
    for (const r of rows) {
      let p = by.get(r.key);
      if (!p) { p = { key: r.key, name: r.name.trim(), sub: r.sub, username: r.username, devices: 0, transponders: 0, lost: 0, since: r.since, tickets: [] }; by.set(r.key, p); }
      if (!p.username && r.username) p.username = r.username;
      if (r.type === 'device') p.devices++; else if (r.type === 'transponder') p.transponders++; else p.lost++;
      if (r.since && (!p.since || r.since < p.since)) p.since = r.since;
      if (r.ticket && !p.tickets.includes(r.ticket)) p.tickets.push(r.ticket);
    }
    const list = [...by.values()];
    const states = await accounts.many(list.filter((p) => p.sub).map((p) => p.sub!));
    return list
      .map((p) => ({ ...p, account: (p.sub ? states.get(p.sub) ?? 'unknown' : 'none') as AccountState }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  });

  // Personen suchen: Keycloak-Konten und bereits bekannte Namen aus dem Lager
  app.get('/api/stock/people/search', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const q = z.object({ q: line(0, 100).default('') }).parse(req.query);
    if (q.q.length < 2) return { accounts: [], known: [] };
    const like = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const known = (await pool.query<{ name: string; sub: string | null; username: string }>(
      `SELECT DISTINCT ON (lower(btrim(name)), sub) btrim(name) AS name, sub, username FROM (
         SELECT assigned_to AS name, assigned_sub AS sub, assigned_username AS username, updated_at AS at FROM stock_devices WHERE assigned_to <> '' AND article_id IN (SELECT id FROM stock_articles WHERE site_id = ANY($2::uuid[]))
         UNION ALL SELECT person, person_sub, '', created_at FROM stock_movements WHERE person <> '' AND kind IN ('out','return') AND created_at > now() - interval '2 years' AND site_id = ANY($2::uuid[])
         UNION ALL SELECT holder, holder_sub, holder_username, updated_at FROM transponders WHERE holder <> '' AND site_id = ANY($2::uuid[])
       ) x WHERE name ILIKE $1 OR username ILIKE $1 ORDER BY lower(btrim(name)), sub, at DESC LIMIT 15`, [like, await stockScope(pool, req)])).rows;
    let found: { sub: string; username: string; name: string; email: string | null; enabled: boolean }[] = [];
    let error: string | null = null;
    if (kc && mustUser(req).main) {   // Konten aller Dienststellen: nur Haupt-Dienststelle
      try {
        found = (await kc.searchUsers(q.q, 0, 10)).users.map((u) => ({ sub: u.id, username: u.username, name: displayName(u), email: u.email ?? null, enabled: u.enabled }));
      } catch (e) { error = (e as Error).message; }
    }
    const subs = new Set(found.map((f) => f.sub));
    return { accounts: found, known: known.filter((k) => !k.sub || !subs.has(k.sub)).map((k) => ({ ...k, key: personKey(k.sub, k.name) })), error };
  });

  // Eine Person: aktuelle Geräte, Transponder, Zubehör (2 Jahre), Verlauf, Konto, Vorschläge zum Verknüpfen
  app.get('/api/stock/people/detail', async (req) => {
    const { key } = z.object({ key: keySchema }).parse(req.query);
    const sites = await stockScope(pool, req);
    const k = parseKey(key);
    // Namen, unter denen die Person im Lager steht (für Altbuchungen ohne Konto)
    let names: string[] = k.name ? [k.name] : [];
    let account: { state: AccountState; username?: string; name?: string; email?: string | null } = { state: 'none' };
    if (k.sub) {
      const a = await accounts.get(k.sub);
      account = { state: a.state, username: a.user?.username, name: a.user ? displayName(a.user) : undefined, email: a.user?.email ?? null };
      const n = await pool.query<{ n: string }>(
        `SELECT DISTINCT lower(btrim(n)) AS n FROM (SELECT assigned_to AS n FROM stock_devices WHERE assigned_sub = $1 UNION ALL SELECT holder FROM transponders WHERE holder_sub = $1
           UNION ALL SELECT person FROM stock_movements WHERE person_sub = $1) x WHERE n <> ''`, [k.sub]);
      names = n.rows.map((r) => r.n);
      if (account.name) names.push(account.name.toLowerCase());
      names = [...new Set(names)];
    }
    const who = { sub: k.sub, names: k.sub ? [] : names };
    const a1: unknown[] = [sites];
    const devices = (await pool.query(`${DEVICE_SQL} WHERE a.site_id = ANY($1::uuid[]) AND d.status = 'issued' AND ${matchPerson({ sub: 'd.assigned_sub', name: 'd.assigned_to' }, who, a1)}
      ORDER BY d.assigned_at DESC NULLS LAST`, a1)).rows;
    const a2: unknown[] = [sites];
    const transponders = (await pool.query(`${TRANSPONDER_SQL} WHERE t.site_id = ANY($1::uuid[]) AND t.status IN ('issued','lost') AND ${matchPerson({ sub: 't.holder_sub', name: 't.holder' }, who, a2)}
      ORDER BY lower(t.number)`, a2)).rows;
    // Verlauf: bei Konto auch Altbuchungen unter einem der Namen ohne Konto
    const histWho = { sub: k.sub, names };
    const a3: unknown[] = [sites];
    const movements = (await pool.query(`SELECT m.id::text, m.created_at, m.kind, m.article_name, m.serial_no, m.quantity, m.person, m.ticket, m.note, m.created_by,
        m.device_id, (m.device_id IS NULL) AS accessory, h.id AS handover_id
        FROM stock_movements m LEFT JOIN stock_handovers h ON h.movement_id = m.id
       WHERE m.site_id = ANY($1::uuid[]) AND m.kind IN ('out','return','repair','retire','correct') AND ${matchPerson({ sub: 'm.person_sub', name: 'm.person' }, histWho, a3)}
       ORDER BY m.created_at DESC, m.id DESC LIMIT 300`, a3)).rows;
    const a4: unknown[] = [sites];
    const tEvents = (await pool.query(`SELECT e.id::text, e.created_at, e.kind, e.number, e.holder AS person, e.ticket, e.note, e.created_by, e.transponder_id
        FROM transponder_events e WHERE e.site_id = ANY($1::uuid[]) AND e.kind IN ('issue','return','lost','block','link') AND ${matchPerson({ sub: 'e.holder_sub', name: 'e.holder' }, histWho, a4)}
       ORDER BY e.created_at DESC, e.id DESC LIMIT 200`, a4)).rows;
    if (!devices.length && !transponders.length && !movements.length && !tEvents.length && !(k.sub && mustUser(req).main)) throw notFound();
    const name = (devices[0] as { assigned_to?: string } | undefined)?.assigned_to ?? (transponders[0] as { holder?: string } | undefined)?.holder
      ?? account.name ?? (movements[0] as { person?: string } | undefined)?.person ?? (tEvents[0] as { person?: string } | undefined)?.person ?? k.name ?? '';
    // Ohne Konto: passende Keycloak-Konten vorschlagen (Name als Suchbegriff)
    let suggestions: { sub: string; username: string; name: string; email: string | null; enabled: boolean }[] = [];
    if (!k.sub && kc && mustUser(req).main && name.trim().length >= 3) {
      suggestions = await kc.searchUsers(name.trim(), 0, 5)
        .then((r) => r.users.map((u) => ({ sub: u.id, username: u.username, name: displayName(u), email: u.email ?? null, enabled: u.enabled })))
        .catch(() => []);
    }
    return {
      key, sub: k.sub, name: name.trim(), account, devices, transponders,
      history: [
        ...movements.map((m) => ({ ...m, source: 'stock' as const })),
        ...tEvents.map((e) => ({ ...e, source: 'transponder' as const })),
      ].sort((x, y) => new Date(y.created_at as string).getTime() - new Date(x.created_at as string).getTime()).slice(0, 400),
      suggestions,
    };
  });

  // Altbestand mit einem Konto verknüpfen: alle aktuell ausgegebenen Geräte/Transponder unter diesem Namen
  app.post('/api/stock/people/link', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const u = mustUser(req);
    const b = linkBody.parse(req.body);
    const k = parseKey(b.key);
    if (!k.name) throw new HttpError(400, 'Diese Person ist schon mit einem Konto verknüpft', 'stock_linked');
    if (kc) {
      const a = await accounts.get(b.person_sub);
      if (a.state === 'deleted') throw new HttpError(400, 'Dieses Konto gibt es nicht (mehr)', 'stock_account');
    }
    const sites = await stockScope(pool, req);
    const client = await pool.connect();
    let devs: { id: string; serial_no: string; article_id: string; name: string; assigned_ticket: string; site_id: string }[] = [];
    let trs: { id: string; number: string; ticket: string; site_id: string }[] = [];
    try {
      await client.query('BEGIN');
      devs = (await client.query(`UPDATE stock_devices d SET assigned_sub = $2, assigned_username = $3, assigned_to = $4, updated_by = $5, updated_at = now()
          FROM stock_articles a WHERE a.id = d.article_id AND d.status = 'issued' AND d.assigned_sub IS NULL AND lower(btrim(d.assigned_to)) = $1 AND a.site_id = ANY($6::uuid[])
          RETURNING d.id, d.serial_no, d.article_id, a.name, a.site_id, d.assigned_ticket`, [k.name, b.person_sub, b.person_username, b.person, u.username, sites])).rows;
      for (const d of devs) {
        await client.query(`INSERT INTO stock_movements (article_id, device_id, article_name, serial_no, kind, quantity, person, person_sub, ticket, note, created_by, site_id)
          VALUES ($1,$2,$3,$4,'correct',0,$5,$6,$7,$8,$9,$10)`, [d.article_id, d.id, d.name, d.serial_no, b.person, b.person_sub, d.assigned_ticket, 'Person mit Konto verknüpft', u.username, d.site_id]);
      }
      trs = (await client.query(`UPDATE transponders SET holder_sub = $2, holder_username = $3, holder = $4, updated_by = $5, updated_at = now()
          WHERE status IN ('issued','lost') AND holder_sub IS NULL AND lower(btrim(holder)) = $1 AND site_id = ANY($6::uuid[]) RETURNING id, number, ticket, site_id`,
        [k.name, b.person_sub, b.person_username, b.person, u.username, sites])).rows;
      for (const t of trs) {
        await client.query(`INSERT INTO transponder_events (transponder_id, number, kind, holder, holder_sub, ticket, note, created_by, site_id) VALUES ($1,$2,'link',$3,$4,$5,$6,$7,$8)`,
          [t.id, t.number, b.person, b.person_sub, t.ticket, 'Person mit Konto verknüpft', u.username, t.site_id]);
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
    if (!devs.length && !trs.length) throw new HttpError(409, 'Unter diesem Namen ist nichts mehr ausgegeben', 'stock_nothing');
    await writeAudit(pool, req, { action: 'stock.person.link', entityType: 'stock', entityId: b.person_username || b.person,
      details: { from: k.name, person: b.person, devices: devs.length, transponders: trs.length } });
    return { key: personKey(b.person_sub, b.person), devices: devs.length, transponders: trs.length };
  });

  // Zuordnung eines ausgegebenen Geräts ändern (andere Person/Konto, Ticket nachtragen) – ohne Rücknahme
  app.put('/api/stock/devices/:id/holder', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = holderBody.parse(req.body);
    if (b.person.length < 2) throw new HttpError(400, 'Bitte angeben, wer das Gerät hat', 'stock_person');
    const sites = await stockScope(pool, req);
    const client = await pool.connect();
    let before: { assigned_to: string; assigned_ticket: string; serial_no: string; name: string };
    try {
      await client.query('BEGIN');
      const d = (await client.query<{ status: string; assigned_to: string; assigned_ticket: string; serial_no: string; article_id: string; name: string; site_id: string }>(
        `SELECT d.status, d.assigned_to, d.assigned_ticket, d.serial_no, d.article_id, a.name, a.site_id FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id WHERE d.id = $1 AND a.site_id = ANY($2::uuid[]) FOR UPDATE OF d`, [id, sites])).rows[0];
      if (!d) throw notFound();
      if (d.status !== 'issued') throw new HttpError(409, 'Nur ausgegebene Geräte haben eine Person', 'stock_status');
      before = d;
      await client.query(`UPDATE stock_devices SET assigned_to = $2, assigned_sub = $3, assigned_username = $4, assigned_ticket = $5, updated_by = $6, updated_at = now() WHERE id = $1`,
        [id, b.person, b.person_sub ?? null, b.person_username, b.ticket, u.username]);
      const what = [d.assigned_to.trim().toLowerCase() !== b.person.toLowerCase() ? `Person: ${d.assigned_to} → ${b.person}` : 'Konto/Person aktualisiert',
        d.assigned_ticket !== b.ticket ? `Ticket: ${d.assigned_ticket || '–'} → ${b.ticket || '–'}` : ''].filter(Boolean).join('; ');
      await client.query(`INSERT INTO stock_movements (article_id, device_id, article_name, serial_no, kind, quantity, person, person_sub, ticket, note, created_by, site_id)
        VALUES ($1,$2,$3,$4,'correct',0,$5,$6,$7,$8,$9,$10)`,
        [d.article_id, id, d.name, d.serial_no, b.person, b.person_sub ?? null, b.ticket, `${what}${b.note ? ` (${b.note})` : ''}`.slice(0, 500), u.username, d.site_id]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
    await writeAudit(pool, req, { action: 'stock.device.holder', entityType: 'stock', entityId: id,
      details: { name: before.name, serial: before.serial_no, from: before.assigned_to, to: b.person, ticketFrom: before.assigned_ticket, ticket: b.ticket } });
    return (await pool.query(`${DEVICE_SQL} WHERE d.id = $1`, [id])).rows[0];
  });

  // Sammelrücknahme: alles oder eine Auswahl auf einmal zurücknehmen (z. B. beim Austritt)
  app.post('/api/stock/people/return', { bodyLimit: SIGNATURE_BODY, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const u = mustUser(req);
    const b = returnBody.parse(req.body);
    if (!b.device_ids.length && !b.transponder_ids.length) throw new HttpError(400, 'Bitte mindestens ein Gerät oder einen Transponder wählen', 'stock_empty');
    const sites = await stockScope(pool, req);
    const client = await pool.connect();
    const done: { devices: Record<string, unknown>[]; transponders: Record<string, unknown>[] } = { devices: [], transponders: [] };
    try {
      await client.query('BEGIN');
      for (const id of [...new Set(b.device_ids)]) {
        const st = (await client.query<{ status: string }>('SELECT d.status FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id WHERE d.id = $1 AND a.site_id = ANY($2::uuid[])', [id, sites])).rows[0];
        if (st && st.status !== 'issued') throw new HttpError(409, 'Ein gewähltes Gerät ist nicht mehr ausgegeben. Bitte neu laden.', 'stock_status');
        done.devices.push({ id, ...(await moveDevice(client, id, { kind: 'return', person: '', person_username: '', ticket: b.ticket, note: b.note, handover: b.handover }, u.username, sites)) });
      }
      for (const id of [...new Set(b.transponder_ids)]) {
        done.transponders.push({ id, ...(await transponderAction(client, id, { action: 'return', ticket: b.ticket, note: b.note }, u.username, sites)) });
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
    for (const d of done.devices) await writeAudit(pool, req, { action: 'stock.device.return', entityType: 'stock', entityId: String(d['id']), details: { ...d, id: undefined, bulk: true } });
    for (const t of done.transponders) await writeAudit(pool, req, { action: 'transponder.return', entityType: 'stock', entityId: String(t['id']), details: { ...t, id: undefined, bulk: true } });
    return { devices: done.devices.length, transponders: done.transponders.length };
  });

  // Ticket: was wurde dazu ausgegeben/zurückgenommen, was ist noch draußen
  app.get('/api/stock/tickets/:ticket', async (req) => {
    const ticket = line(1, 60).parse((req.params as { ticket: string }).ticket);
    const args = [ticket.toLowerCase(), await stockScope(pool, req)];
    const devices = (await pool.query(`${DEVICE_SQL} WHERE d.status = 'issued' AND lower(d.assigned_ticket) = $1 AND a.site_id = ANY($2::uuid[]) ORDER BY d.assigned_at DESC`, args)).rows;
    const transponders = (await pool.query(`${TRANSPONDER_SQL} WHERE t.status IN ('issued','lost') AND lower(t.ticket) = $1 AND t.site_id = ANY($2::uuid[]) ORDER BY lower(t.number)`, args)).rows;
    const movements = (await pool.query(`SELECT m.id::text, m.created_at, m.kind, m.article_name, m.serial_no, m.quantity, m.person, m.person_sub, m.ticket, m.note, m.created_by,
        m.device_id, h.id AS handover_id FROM stock_movements m LEFT JOIN stock_handovers h ON h.movement_id = m.id
       WHERE lower(m.ticket) = $1 AND m.site_id = ANY($2::uuid[]) ORDER BY m.created_at DESC, m.id DESC LIMIT 300`, args)).rows;
    const events = (await pool.query(`SELECT e.id::text, e.created_at, e.kind, e.number, e.holder AS person, e.holder_sub AS person_sub, e.ticket, e.note, e.created_by
        FROM transponder_events e WHERE lower(e.ticket) = $1 AND e.site_id = ANY($2::uuid[]) ORDER BY e.created_at DESC, e.id DESC LIMIT 200`, args)).rows;
    return {
      ticket, devices, transponders,
      history: [...movements.map((m) => ({ ...m, source: 'stock' as const })), ...events.map((e) => ({ ...e, source: 'transponder' as const }))]
        .sort((x, y) => new Date(y.created_at as string).getTime() - new Date(x.created_at as string).getTime()),
      people: [...new Map([...movements, ...events].filter((m) => (m as { person: string }).person)
        .map((m) => { const x = m as { person: string; person_sub: string | null }; return [personKey(x.person_sub, x.person), { key: personKey(x.person_sub, x.person), name: x.person.trim() }]; })).values()],
    };
  });
}
