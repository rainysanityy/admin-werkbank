/**
 * Offboarding (Admins und Rollen mit Freigabe „Offboarding“, Prüfung im Auth-Hook): Austritt einer Person als Checkliste
 * in drei Phasen und ein Live-Blick auf alles, was die Person in der Werkbank noch hat:
 *   Geräte und Transponder (Lager), offene und wiederkehrende Aufgaben, Doku-Verantwortung, eigene Vault-Einträge
 *   (SSH-Schlüssel, RDP-Zugänge), Vertretungen/Rufbereitschaft nach dem letzten Tag, Patenschaften im Onboarding
 *   und den Konto-Status in Keycloak.
 * Aufgaben, wiederkehrende Aufgaben und Doku-Verantwortung gehen auf Knopfdruck an die Nachfolge – nur, wenn die
 * Person auch die jeweilige Seite bearbeiten darf (Aufgaben bzw. Dokumentation). Vault-Namen sehen nur Admins.
 * Abschließen mit offenen Punkten geht nur mit Begründung; der offene Stand wird beim Abschluss festgehalten.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser, type AuthUser } from '../auth.js';
import { withTx, type DbClient } from '../db.js';
import type { KeycloakAdmin } from '../keycloakAdmin.js';
import { isoWeek, notify, notifySite, type Notice } from '../notify.js';
import { DEFAULT_OFFBOARDING, OFF_OWNERS, OFF_PHASES, type OffTemplateStep } from '../offboardingTemplates.js';
import type { PageAccess, PageId } from '../pageAccess.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, line, notFound, text, uuid } from '../util.js';
import { assignedSites, oneSite, personAtSite, personSees, requireSite, siteForNew, siteScope, viewLimited } from '../sites.js';
import { assigneesOf, isAssigned, laneAssignees, peopleNames, setAssignees, taskPeople } from './tasks.js';
import { mayLink, sameSite, siteHidden, SITES_ON } from '../sitesSwitch.js';

/** Abgeschlossene Offboardings so viele Tage nach dem Abschluss löschen (personenbezogen) */
export const OFFBOARDING_KEEP_DAYS = 400;

const idOf = (req: FastifyRequest, key = 'id') => uuid.parse((req.params as Record<string, string>)[key]);
const subRe = /^[A-Za-z0-9._:@-]{1,100}$/;
const internalLink = z.string().trim().max(120).regex(/^(\/[a-z0-9_\-/]*)?$/, 'Link: nur Seiten der Werkbank, z. B. /lager/personen').default('');
const stepBody = z.object({
  phase: z.enum(OFF_PHASES),
  title: line(1, 160),
  description: text(0, 600).default(''),
  owner: z.enum(OFF_OWNERS),
  link: internalLink,
});
const metaBody = z.object({
  person_name: line(1, 160),
  person_sub: z.string().trim().regex(subRe, 'Ungültige Konto-ID').nullable().default(null),
  person_username: z.string().trim().toLowerCase().max(120).default(''),
  last_day: z.iso.date(),
  successor_sub: z.string().trim().regex(subRe, 'Ungültige Konto-ID').nullable().default(null),
  note: text(0, 1000).default(''),
});

export type InventoryKind = 'devices' | 'transponders' | 'tasks' | 'recurrences' | 'docs' | 'vault' | 'deputy' | 'oncall' | 'mentor' | 'account';
export interface Inventory {
  account: { state: 'active' | 'disabled' | 'deleted' | 'unknown' | 'none'; username: string | null; werkbank_role: string | null };
  devices: { id: string; article: string; serial_no: string; ticket: string; site: string; since: string | null }[];
  transponders: { id: string; number: string; kind: string; status: string; site: string; since: string | null }[];
  tasks: { id: string; number: number; title: string; status: string; due_date: string | null }[];
  recurrences: { id: string; title: string; next_due: string }[];
  docs: { id: string; title: string; review_due: string | null }[];
  /** Namen nur für Admins; sonst nur die Anzahl */
  vault: { count: number; items: { id: string; name: string; kind: string }[] | null };
  /** end_date null: wiederkehrender Eintrag ohne Ende */
  deputy: { id: string; person_name: string; kind: string; start_date: string; end_date: string | null; recurring: boolean }[];
  /** Rufbereitschaften und alle eigenen wiederkehrenden Einträge, die über den letzten Tag hinaus laufen */
  oncall: { id: string; kind: string; label: string; start_date: string; end_date: string | null; recurring: boolean }[];
  mentor: { id: string; person_name: string }[];
  /** Offene Punkte je Bereich (Konto: 1, solange es aktiv ist) */
  open: Partial<Record<InventoryKind, number>>;
  open_total: number;
}

type Row = { id: string; site_id: string; site_name: string; person_name: string; person_sub: string | null; person_username: string; last_day: string; successor_sub: string | null; successor_name: string;
  note: string; status: 'active' | 'done' | 'cancelled'; close_note: string; open_at_close: Record<string, number> | null; created_by_sub: string; created_by: string;
  created_at: string; closed_by: string; closed_at: string | null; version: number; total: number; done: number };

const LIST_SQL = `SELECT o.id, o.site_id, st.name AS site_name, o.person_name, o.person_sub, o.person_username, to_char(o.last_day, 'YYYY-MM-DD') AS last_day, o.successor_sub, o.successor_name,
    o.note, o.status, o.close_note, o.open_at_close, o.created_by_sub, o.created_by, o.created_at, o.closed_by, o.closed_at, o.version,
    (SELECT count(*)::int FROM offboarding_steps s WHERE s.offboarding_id = o.id) AS total,
    (SELECT count(*)::int FROM offboarding_steps s WHERE s.offboarding_id = o.id AND s.done_at IS NOT NULL) AS done
  FROM offboardings o JOIN sites st ON st.id = o.site_id`;

/** Namen (klein, getrimmt), unter denen die Person in Lager, Doku und Anwesenheit ohne Konto stehen kann */
async function namesOf(db: DbClient, o: { person_name: string; person_sub: string | null }): Promise<string[]> {
  const names = new Set([o.person_name.trim().toLowerCase()]);
  if (o.person_sub) {
    const p = await db.query<{ name: string }>('SELECT name FROM werkbank_people WHERE sub = $1', [o.person_sub]);
    if (p.rows[0]) names.add(p.rows[0].name.trim().toLowerCase());
  }
  return [...names].filter(Boolean);
}

/**
 * Was die Person noch hat – live aus den übrigen Bereichen. Gezählt wird, was zur Dienststelle des Offboardings gehört;
 * bei einem Offboarding der Haupt-Dienststelle alles, was die lesende Person (viewer) sehen darf, damit beim Austritt nichts übersehen wird.
 */
export async function inventoryOf(db: DbClient, o: { site_id: string; person_name: string; person_sub: string | null; last_day: string },
  role: string, kc: KeycloakAdmin | null, viewer: string | null = null): Promise<Inventory> {
  const sub = o.person_sub;
  const names = await namesOf(db, o);
  const sites = (await db.query<{ id: string }>(`SELECT s.id FROM sites s WHERE s.id = $1 OR (${mayLink('$1::uuid', 's.id')} AND NOT ${siteHidden('$2', 's.id')})`, [o.site_id, viewer])).rows.map((s) => s.id);
  const [devices, transponders, tasks, recurrences, docs, vault, deputy, oncall, mentor, wb] = await Promise.all([
    db.query(`SELECT d.id, a.name AS article, (SELECT s.name FROM sites s WHERE s.id = a.site_id) AS site, d.serial_no, d.assigned_ticket AS ticket, d.assigned_at AS since
        FROM stock_devices d JOIN stock_articles a ON a.id = d.article_id
       WHERE a.site_id = ANY($3::uuid[]) AND d.status = 'issued' AND (d.assigned_sub = $1 OR (d.assigned_sub IS NULL AND lower(btrim(d.assigned_to)) = ANY($2::text[])))
       ORDER BY d.assigned_at NULLS LAST LIMIT 200`, [sub, names, sites]),
    db.query(`SELECT id, number, kind, status, (SELECT s.name FROM sites s WHERE s.id = site_id) AS site, issued_at AS since FROM transponders
       WHERE site_id = ANY($3::uuid[]) AND status IN ('issued','lost') AND holder <> '' AND (holder_sub = $1 OR (holder_sub IS NULL AND lower(btrim(holder)) = ANY($2::text[])))
       ORDER BY lower(number) LIMIT 200`, [sub, names, sites]),
    sub ? db.query(`SELECT id, number, title, status, to_char(due_date, 'YYYY-MM-DD') AS due_date FROM tasks
       WHERE site_id = ANY($2::uuid[]) AND status <> 'done' AND ${isAssigned('tasks', '$1')} ORDER BY due_date NULLS LAST, number LIMIT 200`, [sub, sites]) : null,
    sub ? db.query(`SELECT id, title, to_char(next_due, 'YYYY-MM-DD') AS next_due FROM task_recurrences
       WHERE site_id = ANY($2::uuid[]) AND active AND $1 = ANY(assignee_subs) ORDER BY next_due LIMIT 200`, [sub, sites]) : null,
    db.query(`SELECT d.id, d.title, to_char(d.review_due, 'YYYY-MM-DD') AS review_due FROM docs d
       WHERE (d.owner_sub = $1 OR (d.owner_sub IS NULL AND d.owner <> '' AND lower(btrim(d.owner)) = ANY($2::text[])))
         AND doc_folder_visible(d.folder_id, $3) AND d.site_id = ANY($4::uuid[]) ORDER BY lower(d.title) LIMIT 200`, [sub, names, role, sites]),
    sub ? db.query<{ id: string; name: string; kind: string }>(`SELECT id, name, kind FROM vault_items WHERE owner_sub = $1 AND site_id = ANY($2::uuid[]) ORDER BY lower(name) LIMIT 200`, [sub, sites]) : null,
    db.query(`SELECT id, person_name, kind, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date, recurring FROM (
         SELECT id, person_name, kind, start_date, end_date, site_id, deputy_sub, deputy_name, FALSE AS recurring FROM team_calendar
         UNION ALL SELECT id, person_name, kind, start_date, end_date, site_id, deputy_sub, deputy_name, TRUE FROM team_calendar_series) c
       WHERE site_id = ANY($4::uuid[]) AND (end_date IS NULL OR end_date > $3::date) AND (deputy_sub = $1 OR (deputy_sub IS NULL AND deputy_name <> '' AND lower(btrim(deputy_name)) = ANY($2::text[])))
       ORDER BY c.start_date LIMIT 100`, [sub, names, o.last_day, sites]),
    db.query(`SELECT id, kind, label, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date, recurring FROM (
         SELECT id, kind, label, start_date, end_date, site_id, person_sub, person_name, FALSE AS recurring FROM team_calendar WHERE kind = 'rufbereitschaft'
         UNION ALL SELECT id, kind, label, start_date, end_date, site_id, person_sub, person_name, TRUE FROM team_calendar_series) c
       WHERE site_id = ANY($4::uuid[]) AND (end_date IS NULL OR end_date > $3::date) AND (person_sub = $1 OR (person_sub IS NULL AND lower(btrim(person_name)) = ANY($2::text[])))
       ORDER BY c.start_date LIMIT 100`, [sub, names, o.last_day, sites]),
    db.query(`SELECT id, person_name FROM onboardings WHERE status = 'active' AND mentor <> '' AND lower(btrim(mentor)) = ANY($1::text[]) AND site_id = ANY($2::uuid[]) ORDER BY start_date`, [names, sites]),
    sub ? db.query<{ username: string; role: string }>('SELECT username, role FROM werkbank_people WHERE sub = $1', [sub]) : null,
  ]);
  let account: Inventory['account'] = { state: 'none', username: wb?.rows[0]?.username ?? null, werkbank_role: wb?.rows[0]?.role ?? null };
  if (sub) {
    account = { ...account, state: 'unknown' };
    if (kc) {
      try {
        const user = await kc.getUser(sub);
        account = { ...account, state: user.enabled ? 'active' : 'disabled', username: user.username };
      } catch (e) {
        if (e instanceof HttpError && e.statusCode === 404) account = { ...account, state: 'deleted' };
      }
    }
  }
  const vaultRows = vault?.rows ?? [];
  const inv: Omit<Inventory, 'open' | 'open_total'> = {
    account,
    devices: devices.rows as Inventory['devices'],
    transponders: transponders.rows as Inventory['transponders'],
    tasks: (tasks?.rows ?? []) as Inventory['tasks'],
    recurrences: (recurrences?.rows ?? []) as Inventory['recurrences'],
    docs: docs.rows as Inventory['docs'],
    vault: { count: vaultRows.length, items: role === 'admin' ? vaultRows : null },
    deputy: deputy.rows as Inventory['deputy'],
    oncall: oncall.rows as Inventory['oncall'],
    mentor: mentor.rows as Inventory['mentor'],
  };
  return { ...inv, ...openCount(inv) };
}

/** Offene Punkte zählen (rein, für Tests) */
export function openCount(inv: Omit<Inventory, 'open' | 'open_total'>): { open: Inventory['open']; open_total: number } {
  const open: Inventory['open'] = {
    devices: inv.devices.length, transponders: inv.transponders.length, tasks: inv.tasks.length, recurrences: inv.recurrences.length,
    docs: inv.docs.length, vault: inv.vault.count, deputy: inv.deputy.length, oncall: inv.oncall.length, mentor: inv.mentor.length,
    account: inv.account.state === 'active' ? 1 : 0,
  };
  for (const k of Object.keys(open) as InventoryKind[]) if (!open[k]) delete open[k];
  return { open, open_total: Object.values(open).reduce((n, v) => n + (v ?? 0), 0) };
}

/** Hinweise für die Glocke: 3 Tage vor dem letzten Tag einmal, ab dem letzten Tag wöchentlich, solange Schritte offen sind */
export const OFFBOARDING_NOTICE_SQL = `
  SELECT o.id, o.site_id, o.person_name, to_char(o.last_day, 'YYYY-MM-DD') AS last_day, (o.last_day - current_date)::int AS days, p.username AS creator, p.sub AS creator_sub,
         (SELECT count(*)::int FROM offboarding_steps s WHERE s.offboarding_id = o.id AND s.done_at IS NULL) AS open_steps
    FROM offboardings o LEFT JOIN werkbank_people p ON p.sub = o.created_by_sub AND p.role <> 'admin'
   WHERE o.status = 'active' AND o.last_day <= current_date + 3`;

export async function offboardingNotices(db: DbClient, week = isoWeek(new Date())): Promise<number> {
  const { rows } = await db.query<{ id: string; site_id: string; person_name: string; last_day: string; days: number; creator: string | null; creator_sub: string | null; open_steps: number }>(OFFBOARDING_NOTICE_SQL);
  let n = 0;
  for (const o of rows) {
    if (!o.open_steps) continue;
    const soon = o.days > 0;
    const title = soon ? `Offboarding ${o.person_name}: letzter Tag in ${o.days} Tag${o.days === 1 ? '' : 'en'}` : o.days === 0 ? `Offboarding ${o.person_name}: heute letzter Tag` : `Offboarding ${o.person_name} noch offen`;
    const body = `${o.open_steps} Schritt${o.open_steps === 1 ? '' : 'e'} offen.`;
    const key = soon ? `offboarding:soon:${o.id}:${o.last_day}` : `offboarding:open:${o.id}:${week}`;
    const notice: Omit<Notice, 'audience'> = { kind: 'offboarding', severity: soon ? 'info' : 'warning', title, body, link: `/werkzeuge/offboarding/${o.id}` };
    await notifySite(db, o.site_id, { ...notice, dedupeKey: `${key}:site` });
    n++;
    // Wer das Offboarding angelegt hat, nur solange die Person es noch sehen darf
    if (o.creator && await personSees(db, o.creator_sub!, o.site_id)) { await notify(db, { ...notice, audience: `user:${o.creator}`, dedupeKey: `${key}:user:${o.creator}` }); n++; }
  }
  return n;
}

export async function purgeOffboardings(pool: pg.Pool, keepDays = OFFBOARDING_KEEP_DAYS): Promise<number> {
  const r = await pool.query(`DELETE FROM offboardings WHERE status <> 'active' AND closed_at < now() - make_interval(days => $1::int)`, [keepDays]);
  return r.rowCount ?? 0;
}

export async function offboardingRoutes(app: FastifyInstance, opts: { pool: pg.Pool; kc: KeycloakAdmin | null; pages: PageAccess }) {
  const { pool, kc, pages } = opts;
  const canPage = async (u: AuthUser, page: PageId) => u.role === 'admin' || (await pages.pagesFor(u.role))[page] === 'write';

  const template = async (db: DbClient, site: string): Promise<{ steps: OffTemplateStep[]; custom: boolean; updated_by?: string; updated_at?: string }> => {
    const { rows } = await db.query<{ steps: OffTemplateStep[]; updated_by: string; updated_at: string }>(`SELECT steps, updated_by, updated_at FROM offboarding_templates WHERE key = 'default' AND site_id = $1`, [site]);
    return rows[0] ? { steps: rows[0].steps, custom: true, updated_by: rows[0].updated_by, updated_at: rows[0].updated_at } : { steps: DEFAULT_OFFBOARDING, custom: false };
  };
  const steps = async (id: string) => (await pool.query(
    `SELECT id, position, phase, title, description, owner, link, done_at, done_by FROM offboarding_steps WHERE offboarding_id = $1 ORDER BY position`, [id])).rows;
  const load = async (db: DbClient, id: string, lock = false) => {
    const { rows } = await db.query<Row>(`${LIST_SQL} WHERE o.id = $1${lock ? ' FOR UPDATE OF o' : ''}`, [id]);
    if (!rows[0]) throw notFound();
    return rows[0];
  };
  /** Kennung des Offboardings, wenn die Person es an seiner Dienststelle ansehen bzw. ändern darf */
  const gate = async (req: FastifyRequest) => { const id = idOf(req); await requireSite(pool, req, 'offboardings', id); return id; };
  const isMain = async (db: DbClient, site: string) => !SITES_ON || !!(await db.query('SELECT 1 FROM sites WHERE id = $1 AND is_main', [site])).rowCount;
  /** Andere Dienststellen verknüpfen nur eigene Konten: das Offboarding zeigt den Keycloak-Status */
  const ownAccount = async (db: DbClient, u: AuthUser, sub: string | null, site: string) => {
    if (sub && !(u.main && await isMain(db, site)) && !(await db.query(`SELECT 1 FROM werkbank_people p WHERE p.sub = $1 AND ${personAtSite('$2::uuid')}`, [sub, site])).rowCount) {
      throw new HttpError(400, 'Dieses Konto ist hier nicht eingetragen. Ohne Konto geht es mit dem Namen.', 'offboarding_account');
    }
  };
  /** Nachfolge: muss an der Dienststelle eingetragen sein (und sich schon angemeldet haben) */
  const successor = async (db: DbClient, sub: string | null, personSub: string | null, site: string) => {
    if (!sub) return { sub: null, name: '' };
    if (sub === personSub) throw new HttpError(400, 'Die Nachfolge kann nicht die Person selbst sein.', 'offboarding_successor');
    const { rows } = await db.query<{ name: string }>(`SELECT p.name FROM werkbank_people p WHERE p.sub = $1 AND ${personAtSite('$2::uuid')}`, [sub, site]);
    if (!rows[0]) throw new HttpError(400, 'Die Nachfolge muss hier eingetragen sein und sich schon einmal an der Werkbank angemeldet haben.', 'offboarding_successor');
    return { sub, name: rows[0].name };
  };

  // Personen suchen: Haupt-Dienststelle alle Werkbank-Personen und Keycloak-Konten (auch ohne Werkbank-Zugang, z. B. Portal-Nutzer),
  // andere Dienststellen und die Nachfolge (?own=1) nur Personen, die dort eingetragen sind
  app.get('/api/offboarding/people', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const q = z.object({ q: line(0, 100).default(''), own: z.literal('1').optional() }).parse(req.query);
    const site = await oneSite(pool, req);
    const all = !q.own && mustUser(req).main && await isMain(pool, site);
    if (q.q.length < 2) return { people: [], error: null };
    const like = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const wb = (await pool.query<{ sub: string; username: string; name: string; role: string }>(
      `SELECT p.sub, p.username, p.name, p.role FROM werkbank_people p WHERE (p.name ILIKE $1 OR p.username ILIKE $1) AND ($2 OR ${personAtSite('$3::uuid')}) ORDER BY lower(p.name) LIMIT 10`, [like, all, site])).rows;
    type Person = { sub: string; username: string; name: string; werkbank_role: string | null; enabled: boolean | null };
    const out = new Map<string, Person>(wb.map((p) => [p.sub, { sub: p.sub, username: p.username, name: p.name, werkbank_role: p.role, enabled: null }]));
    let error: string | null = null;
    if (kc && all) {
      try {
        for (const u of (await kc.searchUsers(q.q, 0, 10)).users) {
          const name = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;
          const cur = out.get(u.id);
          out.set(u.id, { sub: u.id, username: u.username, name: cur?.name ?? name, werkbank_role: cur?.werkbank_role ?? null, enabled: u.enabled });
        }
      } catch (e) { error = (e as Error).message; }
    }
    return { people: [...out.values()].slice(0, 15), error };
  });

  app.get('/api/offboarding', async (req) => {
    const q = z.object({ status: z.enum(['active', 'closed', 'all']).default('active') }).parse(req.query);
    const where = q.status === 'active' ? `AND o.status = 'active'` : q.status === 'closed' ? `AND o.status <> 'active'` : '';
    const { rows } = await pool.query<Row>(`${LIST_SQL} WHERE o.site_id = ANY($1::uuid[]) ${where} ORDER BY o.status = 'active' DESC, o.last_day ${q.status === 'active' ? 'ASC' : 'DESC'} LIMIT 500`, [await siteScope(pool, req)]);
    const ids = rows.map((r) => r.id);
    const ph = ids.length ? (await pool.query<{ offboarding_id: string; phase: string; total: number; done: number }>(
      `SELECT offboarding_id, phase, count(*)::int AS total, count(done_at)::int AS done FROM offboarding_steps WHERE offboarding_id = ANY($1) GROUP BY 1, 2`, [ids])).rows : [];
    // Offene Punkte nur für laufende (Lager, Aufgaben … je Person live), höchstens 50 auf einmal
    const u = mustUser(req);
    const inv = new Map<string, Inventory['open']>();
    for (const r of rows.filter((x) => x.status === 'active').slice(0, 50)) inv.set(r.id, (await inventoryOf(pool, r, u.role, null, u.sub)).open);
    return rows.map((r) => ({
      ...r,
      phases: OFF_PHASES.map((p) => { const x = ph.find((y) => y.offboarding_id === r.id && y.phase === p); return { phase: p, total: x?.total ?? 0, done: x?.done ?? 0 }; }),
      open: r.status === 'active' ? inv.get(r.id) ?? null : r.open_at_close,
    }));
  });

  app.get('/api/offboarding/:id', async (req) => {
    const u = mustUser(req);
    const o = await load(pool, await gate(req));
    return {
      ...o, steps: await steps(o.id),
      inventory: o.status === 'active' ? await inventoryOf(pool, o, u.role, kc, u.sub) : null,
      // Eingeschränkte Sicht: an anderen Dienststellen kann noch etwas offen sein, das hier nicht steht
      partial: await viewLimited(pool, u.sub) && await isMain(pool, o.site_id),
      can: { tasks: await canPage(u, 'aufgaben'), docs: await canPage(u, 'doku'), account: u.role === 'admin' && u.main && kc !== null },
    };
  });

  app.post('/api/offboarding', async (req, reply) => {
    const u = mustUser(req);
    const b = metaBody.extend({ site_id: uuid.optional() }).parse(req.body);
    const site = await siteForNew(pool, u, b.site_id);
    const id = await withTx(pool, async (c) => {
      await ownAccount(c, u, b.person_sub, site);
      const succ = await successor(c, b.successor_sub, b.person_sub, site);
      if (b.person_sub) {
        const dup = await c.query(`SELECT 1 FROM offboardings WHERE status = 'active' AND person_sub = $1 AND ${sameSite('site_id', '$2::uuid')}`, [b.person_sub, site]);
        if (dup.rowCount) throw new HttpError(409, 'Für diese Person läuft bereits ein Offboarding.', 'duplicate');
      }
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO offboardings (person_name, person_sub, person_username, last_day, successor_sub, successor_name, note, created_by_sub, created_by, site_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [b.person_name, b.person_sub, b.person_sub ? b.person_username : '', b.last_day, succ.sub, succ.name, b.note, u.sub, u.name, site]);
      const t = await template(c, site);
      let pos = 0;
      for (const p of OFF_PHASES) {
        for (const st of t.steps.filter((x) => x.phase === p)) {
          await c.query(`INSERT INTO offboarding_steps (offboarding_id, position, phase, title, description, owner, link) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [rows[0]!.id, ++pos * 10, st.phase, st.title, st.description, st.owner, st.link]);
        }
      }
      return rows[0]!.id;
    });
    await writeAudit(pool, req, { action: 'offboarding.create', entityType: 'offboarding', entityId: id, details: { person: b.person_name, username: b.person_username || null, last_day: b.last_day } });
    reply.code(201);
    return { id };
  });

  app.put('/api/offboarding/:id', async (req) => {
    const id = await gate(req);
    const b = metaBody.parse(req.body);
    const u = mustUser(req);
    await withTx(pool, async (c) => {
      const cur = await load(c, id, true);
      if (cur.status !== 'active') throw new HttpError(409, 'Abgeschlossene Offboardings lassen sich nicht mehr ändern. Erst wieder öffnen.', 'offboarding_closed');
      // Unverändert darf stehen bleiben, wer inzwischen ausgetragen ist: das gehört zum Austritt
      const succ = b.successor_sub && b.successor_sub === cur.successor_sub && b.successor_sub !== b.person_sub ? { sub: cur.successor_sub, name: cur.successor_name } : await successor(c, b.successor_sub, b.person_sub, cur.site_id);
      if (b.person_sub && b.person_sub !== cur.person_sub) {
        await ownAccount(c, u, b.person_sub, cur.site_id);
        const dup = await c.query(`SELECT 1 FROM offboardings WHERE status = 'active' AND person_sub = $1 AND id <> $2 AND ${sameSite('site_id', '$3::uuid')}`, [b.person_sub, id, cur.site_id]);
        if (dup.rowCount) throw new HttpError(409, 'Für diese Person läuft bereits ein Offboarding.', 'duplicate');
      }
      await c.query(`UPDATE offboardings SET person_name=$2, person_sub=$3, person_username=$4, last_day=$5, successor_sub=$6, successor_name=$7, note=$8, version = version + 1 WHERE id = $1`,
        [id, b.person_name, b.person_sub, b.person_sub ? b.person_username : '', b.last_day, succ.sub, succ.name, b.note]);
    });
    await writeAudit(pool, req, { action: 'offboarding.update', entityType: 'offboarding', entityId: id, details: { person: b.person_name, last_day: b.last_day } });
    return { ok: true };
  });

  // Abschließen (mit offenen Punkten nur mit Begründung), abbrechen, wieder öffnen
  app.post('/api/offboarding/:id/status', async (req) => {
    const u = mustUser(req);
    const id = await gate(req);
    const b = z.object({ status: z.enum(['active', 'done', 'cancelled']), close_note: text(0, 500).default('') }).parse(req.body);
    const o = await load(pool, id);
    if (o.status === b.status) return { ok: true };
    let open: Inventory['open'] | null = null;
    if (b.status === 'done') {
      const inv = await inventoryOf(pool, o, 'admin', kc, u.sub);
      const openSteps = o.total - o.done;
      open = { ...inv.open };
      if ((inv.open_total || openSteps) && b.close_note.trim().length < 5) {
        throw new HttpError(409, `Es ist noch etwas offen (${inv.open_total} Punkt${inv.open_total === 1 ? '' : 'e'} bei der Person, ${openSteps} Schritt${openSteps === 1 ? '' : 'e'}). Zum Abschließen bitte begründen.`, 'open_items');
      }
      if (openSteps) (open as Record<string, number>)['steps'] = openSteps;
    }
    const r = await pool.query(
      `UPDATE offboardings SET status = $2, close_note = CASE WHEN $2 = 'active' THEN '' ELSE $3 END, open_at_close = CASE WHEN $2 = 'done' THEN $4::jsonb ELSE NULL END,
         closed_by = CASE WHEN $2 = 'active' THEN '' ELSE $5 END, closed_at = CASE WHEN $2 = 'active' THEN NULL ELSE now() END, version = version + 1
       WHERE id = $1 AND status <> $2`, [id, b.status, b.close_note.trim(), open && Object.keys(open).length ? JSON.stringify(open) : null, u.name.slice(0, 160)]);
    if (!r.rowCount) throw new HttpError(409, 'Der Stand hat sich geändert. Bitte neu laden.', 'conflict');
    await writeAudit(pool, req, { action: `offboarding.${b.status === 'active' ? 'reopen' : b.status === 'done' ? 'close' : 'cancel'}`, entityType: 'offboarding', entityId: id,
      details: { person: o.person_name, open: open ?? undefined, note: b.close_note || undefined } });
    return { ok: true };
  });

  app.delete('/api/offboarding/:id', { preHandler: requireAdmin }, async (req) => {
    const id = idOf(req);
    const siteId = await requireSite(pool, req, 'offboardings', id);
    const r = await pool.query<{ person_name: string }>('DELETE FROM offboardings WHERE id = $1 RETURNING person_name', [id]);
    if (!r.rowCount) throw notFound();
    await writeAudit(pool, req, { action: 'offboarding.delete', entityType: 'offboarding', entityId: id, siteId, details: { person: r.rows[0]!.person_name } });
    return { ok: true };
  });

  // Übertragen an die Nachfolge: offene Aufgaben, wiederkehrende Aufgaben, Doku-Verantwortung
  app.post('/api/offboarding/:id/transfer', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const u = mustUser(req);
    const id = await gate(req);
    const b = z.object({ what: z.array(z.enum(['tasks', 'recurrences', 'docs'])).min(1).max(3) }).parse(req.body);
    const what = new Set(b.what);
    if ((what.has('tasks') || what.has('recurrences')) && !(await canPage(u, 'aufgaben'))) throw new HttpError(403, 'Aufgaben übertragen braucht „Aufgaben: Bearbeiten“.', 'page_not_granted');
    if (what.has('docs') && !(await canPage(u, 'doku'))) throw new HttpError(403, 'Doku-Verantwortung übertragen braucht „Dokumentation: Bearbeiten“.', 'page_not_granted');
    const out = { tasks: 0, recurrences: 0, docs: 0 };
    let o: Row | null = null;
    let to = { sub: '', username: '', name: '' };
    await withTx(pool, async (c) => {
      o = await load(c, id, true);
      if (o.status !== 'active') throw new HttpError(409, 'Das Offboarding ist abgeschlossen.', 'offboarding_closed');
      if (!o.successor_sub) throw new HttpError(400, 'Bitte zuerst eine Nachfolge eintragen.', 'offboarding_successor');
      if ((what.has('tasks') || what.has('recurrences')) && !o.person_sub) throw new HttpError(400, 'Aufgaben hängen an Konten: bitte das Konto der Person eintragen.', 'offboarding_account');
      if (what.has('tasks') || what.has('recurrences')) {
        to = (await taskPeople(c, pages, [o.successor_sub], null))[0]!;
      } else {
        const p = (await c.query<{ sub: string; username: string; name: string }>('SELECT sub, username, name FROM werkbank_people WHERE sub = $1', [o.successor_sub])).rows[0];
        if (!p) throw new HttpError(400, 'Die Nachfolge hat (noch) keinen Werkbank-Zugang.', 'offboarding_successor');
        to = p;
      }
      // Nur Aufgaben und Dokumente der Dienststellen, an denen die Nachfolge eingetragen ist und die übertragende Person ändern darf; der Rest bleibt in der Liste
      const own = o.site_id;
      const all = await isMain(c, own);
      const mine = (await assignedSites(c, u)).map((s) => s.id).filter((s) => all || s === own);
      const sites = (await c.query<{ id: string }>(`SELECT s.id FROM sites s JOIN werkbank_people p ON p.sub = $1 WHERE s.id = ANY($2::uuid[]) AND ${personAtSite('s.id')}`, [o.successor_sub, mine])).rows.map((s) => s.id);
      if (what.has('tasks')) {
        const t = await c.query<{ id: string }>(
          `UPDATE tasks t SET version = t.version + 1, updated_by = $2, updated_at = now()
            WHERE t.status <> 'done' AND ${isAssigned('t', '$1')} AND t.site_id = ANY($3::uuid[]) RETURNING t.id`, [o.person_sub, u.name, sites]);
        // Die Nachfolge tritt an die Stelle der Person, weitere Zuständige bleiben
        for (const r of t.rows) {
          const before = await assigneesOf(c, r.id);
          const subs = laneAssignees(before.map((p) => p.sub), to.sub, o.person_sub!);
          const after = subs.map((s) => before.find((p) => p.sub === s) ?? to);
          await setAssignees(c, r.id, after);
          await c.query(`INSERT INTO task_activity (task_id, actor_name, field, old_value, new_value) VALUES ($1,$2,'assignee',$3,$4)`,
            [r.id, u.name, peopleNames(before).slice(0, 300), peopleNames(after).slice(0, 300)]);
        }
        out.tasks = t.rowCount ?? 0;
      }
      if (what.has('recurrences')) {
        const r = await c.query(`UPDATE task_recurrences SET assignee_subs = CASE WHEN $2 = ANY(assignee_subs) AND $1 <> $2 THEN array_remove(assignee_subs, $1) ELSE array_replace(assignee_subs, $1, $2) END,
             version = version + 1, updated_by = $3, updated_at = now() WHERE active AND $1 = ANY(assignee_subs) AND site_id = ANY($4::uuid[])`,
          [o.person_sub, to.sub, u.name, sites]);
        out.recurrences = r.rowCount ?? 0;
      }
      if (what.has('docs')) {
        const names = await namesOf(c, o);
        const r = await c.query(`UPDATE docs d SET owner = $3, owner_sub = $4, updated_by = $5, updated_at = now()
           WHERE (d.owner_sub = $1 OR (d.owner_sub IS NULL AND d.owner <> '' AND lower(btrim(d.owner)) = ANY($2::text[]))) AND doc_folder_visible(d.folder_id, $6) AND d.site_id = ANY($7::uuid[])`,
          [o.person_sub, names, to.name.slice(0, 120), to.sub, u.name, u.role, sites]);
        out.docs = r.rowCount ?? 0;
      }
      const n = out.tasks + out.recurrences + out.docs;
      if (n && to.sub !== u.sub) {
        const parts = [out.tasks ? `${out.tasks} Aufgabe${out.tasks === 1 ? '' : 'n'}` : '', out.recurrences ? `${out.recurrences} wiederkehrende` : '', out.docs ? `${out.docs} Dokument${out.docs === 1 ? '' : 'e'}` : ''].filter(Boolean);
        await notify(c, { audience: `user:${to.username}`, kind: 'offboarding.transfer', severity: 'info', title: `Von ${o.person_name} übernommen: ${parts.join(', ')}`,
          body: `Übertragen von ${u.name} im Offboarding.`, link: out.tasks || out.recurrences ? '/aufgaben' : '/werkzeuge/doku' });
      }
    });
    const ob = o as Row | null;
    await writeAudit(pool, req, { action: 'offboarding.transfer', entityType: 'offboarding', entityId: id, details: { person: ob?.person_name, to: to.name, ...out } });
    return out;
  });

  // ---------------------------------------------------------------- Schritte
  app.put('/api/offboarding/:id/steps/:sid', async (req) => {
    const u = mustUser(req);
    const id = await gate(req); const sid = idOf(req, 'sid');
    const { done } = z.object({ done: z.boolean() }).parse(req.body);
    const r = await pool.query(
      `UPDATE offboarding_steps s SET done_at = CASE WHEN $3 THEN coalesce(s.done_at, now()) ELSE NULL END,
              done_by = CASE WHEN $3 THEN CASE WHEN s.done_by = '' THEN $4 ELSE s.done_by END ELSE '' END
         FROM offboardings o WHERE s.id = $2 AND s.offboarding_id = $1 AND o.id = s.offboarding_id AND o.status = 'active'`, [id, sid, done, u.name.slice(0, 160)]);
    if (!r.rowCount) throw new HttpError(404, 'Schritt nicht gefunden oder Offboarding abgeschlossen.', 'not_found');
    return { ok: true };
  });

  app.post('/api/offboarding/:id/steps', async (req, reply) => {
    const id = await gate(req);
    const b = stepBody.parse(req.body);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO offboarding_steps (offboarding_id, position, phase, title, description, owner, link)
       SELECT $1, coalesce((SELECT max(position) FROM offboarding_steps WHERE offboarding_id = $1 AND phase = $2), (SELECT coalesce(max(position), 0) FROM offboarding_steps WHERE offboarding_id = $1)) + 1, $2, $3, $4, $5, $6
       WHERE EXISTS (SELECT 1 FROM offboardings WHERE id = $1 AND status = 'active') AND (SELECT count(*) FROM offboarding_steps WHERE offboarding_id = $1) < 120
       RETURNING id`, [id, b.phase, b.title, b.description, b.owner, b.link]);
    if (!rows[0]) throw new HttpError(400, 'Offboarding nicht gefunden, abgeschlossen oder zu viele Schritte.', 'invalid');
    reply.code(201);
    return { id: rows[0].id };
  });

  app.delete('/api/offboarding/:id/steps/:sid', async (req) => {
    const r = await pool.query(`DELETE FROM offboarding_steps s USING offboardings o WHERE s.id = $2 AND s.offboarding_id = $1 AND o.id = s.offboarding_id AND o.status = 'active'`,
      [await gate(req), idOf(req, 'sid')]);
    if (!r.rowCount) throw notFound();
    return { ok: true };
  });

  // ---------------------------------------------------------------- Vorlage (je Dienststelle: ?site=<id>, sonst die erste eigene)
  app.get('/api/offboarding-template', async (req) => template(pool, await oneSite(pool, req)));

  app.put('/api/offboarding-template', async (req) => {
    const u = mustUser(req);
    const { steps: list } = z.object({ steps: z.array(stepBody).min(1).max(80) }).parse(req.body);
    const siteId = await oneSite(pool, req);
    await pool.query(`INSERT INTO offboarding_templates (key, steps, updated_by, site_id) VALUES ('default', $1, $2, $3)
      ON CONFLICT (site_id, key) DO UPDATE SET steps = EXCLUDED.steps, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(list), u.name, siteId]);
    await writeAudit(pool, req, { action: 'offboarding.template', entityType: 'offboarding', entityId: 'default', siteId, details: { steps: list.length } });
    return { ok: true };
  });

  app.delete('/api/offboarding-template', async (req) => {
    const siteId = await oneSite(pool, req);
    await pool.query(`DELETE FROM offboarding_templates WHERE key = 'default' AND site_id = $1`, [siteId]);
    await writeAudit(pool, req, { action: 'offboarding.template', entityType: 'offboarding', entityId: 'default', siteId, details: { reset: true } });
    return { ok: true };
  });
}
