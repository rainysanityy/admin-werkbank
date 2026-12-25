/**
 * Anwesenheit & Vertretung (Seite „anwesenheit“, Admins und Rollen mit Freigabe – Prüfung im Auth-Hook):
 * wer ist wann nicht da (persönlich oder dienstlich abwesend) und wer vertritt, wer arbeitet mobil,
 * wer hat Rufbereitschaft (mit Erreichbarkeit).
 *
 * Ein Eintrag gehört zu einer Dienststelle; Personen, Vertretungen und Überschneidungen werden nur dort geprüft.
 *
 * Datenschutz: kein Grund (Urlaub, krank …) – „persönlich abwesend“ nennt keinen Grund (Gesundheitsdaten). Einträge werden
 * 400 Tage nach ihrem Ende gelöscht (purgeTeamCalendar, täglich). Protokoll ohne Bemerkung und ohne
 * Bezeichnung einer eigenen Kategorie.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import type { DbClient } from '../db.js';
import { withTx } from '../db.js';
import { personAtSite, requireSite, siteForNew, siteScope } from '../sites.js';
import { HttpError, line, notFound, text, uuid } from '../util.js';

/** persönlich abwesend, dienstlich abwesend, mobiles Arbeiten (Migration 050), Rufbereitschaft und Freitext mit eigener Bezeichnung (Migration 066) */
export const CAL_KINDS = ['persoenlich', 'dienstlich', 'mobil', 'rufbereitschaft', 'freitext'] as const;
export type CalKind = (typeof CAL_KINDS)[number];
/** Arten, bei denen die Person nicht erreichbar ist (mit Vertretung); bei „freitext“ entscheidet das Feld away */
export const AWAY_KINDS: CalKind[] = ['persoenlich', 'dienstlich'];
export const KEEP_DAYS = 400;
const MAX_RANGE_DAYS = 400;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT').refine((s) => !Number.isNaN(Date.parse(s)), 'Ungültiges Datum');
const sub = z.string().min(1).max(100);
const entryBody = z.object({
  kind: z.enum(CAL_KINDS),
  // nur bei „freitext“: Bezeichnung (z. B. Schulung) und ob die Person damit als abwesend zählt
  label: line(0, 40).default(''),
  away: z.boolean().default(false),
  person_name: line(1, 160),
  person_sub: sub.nullable().default(null),
  start_date: isoDate,
  end_date: isoDate,
  deputy_name: line(0, 160).default(''),
  deputy_sub: sub.nullable().default(null),
  contact: line(0, 80).default(''),
  // Bemerkung, mehrzeilig
  note: text(0, 300).default(''),
});
export type CalEntry = z.infer<typeof entryBody>;

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Fachliche Prüfung eines Eintrags (ohne Datenbank) */
export function checkEntry(e: CalEntry): CalEntry {
  if (e.end_date < e.start_date) throw new HttpError(400, 'Das Ende liegt vor dem Beginn.', 'cal_dates');
  if (days(e.start_date, e.end_date) > 366) throw new HttpError(400, 'Ein Eintrag umfasst höchstens ein Jahr.', 'cal_dates');
  const out = { ...e };
  if (e.kind !== 'freitext') { out.label = ''; out.away = false; }
  else if (!e.label) throw new HttpError(400, 'Bitte eine Bezeichnung für die Kategorie eingeben.', 'cal_label');
  const away = AWAY_KINDS.includes(e.kind) || out.away;
  if (!away) { out.deputy_name = ''; out.deputy_sub = null; }
  if (e.kind !== 'rufbereitschaft') out.contact = '';
  if (away && out.deputy_name) {
    const same = (out.deputy_sub && out.deputy_sub === out.person_sub) || out.deputy_name.toLowerCase() === out.person_name.toLowerCase();
    if (same) throw new HttpError(400, 'Die Person kann sich nicht selbst vertreten.', 'cal_deputy');
  }
  if (!out.deputy_name) out.deputy_sub = null;
  return out;
}

const siteBody = z.object({ site_id: uuid.optional() });
const SELECT = `SELECT id, site_id, kind, label, away, person_name, person_sub, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date,
  deputy_name, deputy_sub, contact, note, created_by, created_at, updated_by, updated_at FROM team_calendar`;
/** Gleiche Person: über das Konto, sonst über den Namen */
const SAME_PERSON = `((person_sub IS NOT NULL AND person_sub = $1) OR lower(person_name) = lower($2))`;

export async function teamCalendarRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;
  const idOf = (req: FastifyRequest) => uuid.parse((req.params as { id: string }).id);

  /** Konto an der Dienststelle prüfen; ohne Konto wird es über den exakt gleichen Namen zugeordnet (nur wenn eindeutig) */
  const known = async (db: DbClient, e: CalEntry, site: string) => {
    const one = async (sub: string | null, name: string | null) => {
      if (sub) { const r = await db.query(`SELECT 1 FROM werkbank_people p WHERE p.sub = $1 AND ${personAtSite('$2::uuid')}`, [sub, site]); if (r.rowCount) return sub; }
      if (!name) return null;
      const { rows } = await db.query<{ sub: string }>(
        `SELECT p.sub FROM werkbank_people p WHERE lower(trim(p.name)) = lower(trim($1)) AND p.role IN ('admin','uhd','lead') AND ${personAtSite('$2::uuid')} LIMIT 2`, [name, site]);
      return rows.length === 1 ? rows[0]!.sub : null;
    };
    return { ...e, person_sub: await one(e.person_sub, e.person_name), deputy_sub: await one(e.deputy_sub, e.deputy_name || null) };
  };
  /** Abwesenheiten derselben Person dürfen sich nicht überschneiden; Hinweis, wenn die Vertretung selbst fehlt */
  const conflicts = async (db: DbClient, e: CalEntry, self: string | null, site: string) => {
    const warnings: string[] = [];
    if (e.kind !== 'rufbereitschaft') {
      const { rows } = await db.query<{ kind: string; start_date: string; end_date: string }>(
        `SELECT kind, to_char(start_date, 'DD.MM.YYYY') AS start_date, to_char(end_date, 'DD.MM.YYYY') AS end_date FROM team_calendar
          WHERE ${SAME_PERSON} AND kind <> 'rufbereitschaft' AND start_date <= $4 AND end_date >= $3 AND ($5::uuid IS NULL OR id <> $5) AND site_id = $6 LIMIT 1`,
        [e.person_sub, e.person_name, e.start_date, e.end_date, self, site]);
      if (rows[0]) throw new HttpError(409, `Für ${e.person_name} gibt es in dieser Zeit schon einen Eintrag (${rows[0].start_date} – ${rows[0].end_date}).`, 'cal_overlap');
    }
    if (e.deputy_name) {
      const { rows } = await db.query<{ start_date: string; end_date: string }>(
        `SELECT to_char(start_date, 'DD.MM.YYYY') AS start_date, to_char(end_date, 'DD.MM.YYYY') AS end_date FROM team_calendar
          WHERE ${SAME_PERSON} AND (kind = ANY($5) OR (kind = 'freitext' AND away)) AND start_date <= $4 AND end_date >= $3 AND site_id = $6 LIMIT 1`,
        [e.deputy_sub, e.deputy_name, e.start_date, e.end_date, AWAY_KINDS, site]);
      if (rows[0]) warnings.push(`Die Vertretung ${e.deputy_name} ist in dieser Zeit selbst abwesend (${rows[0].start_date} – ${rows[0].end_date}).`);
    }
    return warnings;
  };

  app.get('/api/team-calendar', async (req) => {
    const q = z.object({ from: isoDate, to: isoDate }).loose().parse(req.query);
    if (q.to < q.from || days(q.from, q.to) > MAX_RANGE_DAYS) throw new HttpError(400, `Zeitraum höchstens ${MAX_RANGE_DAYS} Tage.`, 'cal_range');
    const { rows } = await pool.query(`${SELECT} WHERE start_date <= $2 AND end_date >= $1 AND site_id = ANY($3::uuid[]) ORDER BY start_date, lower(person_name) LIMIT 2000`, [q.from, q.to, await siteScope(pool, req)]);
    return rows;
  });

  /** Personen für die Auswahl: Werkbank-Konten (ohne Externe) und schon verwendete Namen */
  app.get('/api/team-calendar/people', async (req) => {
    const { rows } = await pool.query<{ sub: string | null; name: string }>(
      `SELECT p.sub, p.name FROM werkbank_people p WHERE p.role IN ('admin','uhd','lead')
          AND EXISTS (SELECT 1 FROM unnest($1::uuid[]) AS w(id) WHERE ${personAtSite('w.id')})
       UNION
       SELECT DISTINCT ON (lower(person_name)) NULL, person_name FROM team_calendar
        WHERE person_sub IS NULL AND end_date >= current_date - 365 AND site_id = ANY($1::uuid[])
       ORDER BY 2 LIMIT 600`, [await siteScope(pool, req)]);
    // eine Person je Name; ein Konto geht einem frei eingetragenen Namen vor
    const byName = new Map<string, { sub: string | null; name: string }>();
    for (const r of rows) { const k = r.name.trim().toLowerCase(); if (!byName.get(k)?.sub) byName.set(k, r); }
    return [...byName.values()];
  });

  app.post('/api/team-calendar', async (req, reply) => {
    const u = mustUser(req);
    const e = checkEntry(entryBody.parse(req.body));
    const site = await siteForNew(pool, u, siteBody.parse(req.body).site_id);
    const r = await withTx(pool, async (c) => {
      const x = await known(c, e, site);
      const warnings = await conflicts(c, x, null, site);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO team_calendar (kind, person_name, person_sub, start_date, end_date, deputy_name, deputy_sub, contact, note, created_by, updated_by, site_id, label, away)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13) RETURNING id`,
        [x.kind, x.person_name, x.person_sub, x.start_date, x.end_date, x.deputy_name, x.deputy_sub, x.contact, x.note, u.name, site, x.label, x.away]);
      return { id: rows[0]!.id, warnings };
    });
    await writeAudit(pool, req, { action: 'team_calendar.create', entityType: 'team_calendar', entityId: r.id,
      details: { kind: e.kind, person: e.person_name, from: e.start_date, to: e.end_date, deputy: e.deputy_name || null } });
    reply.code(201);
    return { ...(await pool.query(`${SELECT} WHERE id = $1`, [r.id])).rows[0], warnings: r.warnings };
  });

  app.put('/api/team-calendar/:id', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const e = checkEntry(entryBody.parse(req.body));
    const site = await requireSite(pool, req, 'team_calendar', id);
    const warnings = await withTx(pool, async (c) => {
      const { rowCount } = await c.query('SELECT 1 FROM team_calendar WHERE id = $1 FOR UPDATE', [id]);
      if (!rowCount) throw notFound();
      const x = await known(c, e, site);
      const w = await conflicts(c, x, id, site);
      await c.query(
        `UPDATE team_calendar SET kind=$2, person_name=$3, person_sub=$4, start_date=$5, end_date=$6, deputy_name=$7, deputy_sub=$8, contact=$9, note=$10,
           updated_by=$11, updated_at=now(), label=$12, away=$13 WHERE id=$1`,
        [id, x.kind, x.person_name, x.person_sub, x.start_date, x.end_date, x.deputy_name, x.deputy_sub, x.contact, x.note, u.name, x.label, x.away]);
      return w;
    });
    await writeAudit(pool, req, { action: 'team_calendar.update', entityType: 'team_calendar', entityId: id,
      details: { kind: e.kind, person: e.person_name, from: e.start_date, to: e.end_date, deputy: e.deputy_name || null } });
    return { ...(await pool.query(`${SELECT} WHERE id = $1`, [id])).rows[0], warnings };
  });

  app.delete('/api/team-calendar/:id', async (req) => {
    const id = idOf(req);
    const siteId = await requireSite(pool, req, 'team_calendar', id);
    const { rows } = await pool.query<{ kind: string; person_name: string; start_date: string; end_date: string }>(
      `DELETE FROM team_calendar WHERE id = $1 RETURNING kind, person_name, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date`, [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'team_calendar.delete', entityType: 'team_calendar', entityId: id,
      details: { kind: rows[0].kind, person: rows[0].person_name, from: rows[0].start_date, to: rows[0].end_date }, siteId });
    return { ok: true };
  });
}

/** Einträge 400 Tage nach ihrem Ende löschen (Datenminimierung, täglich) */
export async function purgeTeamCalendar(pool: pg.Pool, keepDays = KEEP_DAYS): Promise<number> {
  const r = await pool.query('DELETE FROM team_calendar WHERE end_date < current_date - $1::int', [keepDays]);
  return r.rowCount ?? 0;
}
