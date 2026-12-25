/**
 * Anwesenheit & Vertretung (Seite „anwesenheit“, Admins und Rollen mit Freigabe – Prüfung im Auth-Hook):
 * wer ist wann nicht da (persönlich oder dienstlich abwesend) und wer vertritt, wer arbeitet mobil,
 * wer hat Rufbereitschaft (mit Erreichbarkeit).
 *
 * Ein Eintrag gehört zu einer Dienststelle; Personen, Vertretungen und Überschneidungen werden nur dort geprüft.
 *
 * Wiederkehrend (Migration 068): eine Reihe (team_calendar_series) nennt Wochentage, Abstand in Wochen und optional ein Ende.
 * Ihre Termine berechnet team_calendar_all(); ein einmaliger Eintrag derselben Person geht vor, einzelne Termine können ausfallen.
 *
 * Datenschutz: kein Grund (Urlaub, krank …) – „persönlich abwesend“ nennt keinen Grund (Gesundheitsdaten). Einträge werden
 * 400 Tage nach ihrem Ende gelöscht (purgeTeamCalendar, täglich), ältere Termine laufender Reihen nicht mehr angezeigt. Protokoll ohne Bemerkung und ohne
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
import { sameSite, siteList } from '../sitesSwitch.js';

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

const seriesBody = entryBody.extend({
  // 1 = Montag … 7 = Sonntag
  weekdays: z.array(z.number().int().min(1).max(7)).min(1, 'Bitte mindestens einen Wochentag wählen.').max(7),
  every: z.number().int().min(1).max(12).default(1),
  end_date: isoDate.nullable().default(null),
});
export type CalSeries = z.infer<typeof seriesBody>;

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

const isoDow = (iso: string) => ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Reihe prüfen; der Beginn rückt auf den ersten Termin, damit „alle 2 Wochen“ ab diesem zählt (ohne Datenbank) */
export function checkSeries(s: CalSeries): CalSeries {
  const weekdays = [...new Set(s.weekdays)].sort((a, b) => a - b);
  let first = s.start_date;
  while (!weekdays.includes(isoDow(first))) first = addDays(first, 1);
  if (s.end_date && s.end_date < s.start_date) throw new HttpError(400, 'Das Ende liegt vor dem Beginn.', 'cal_dates');
  if (s.end_date && s.end_date < first) throw new HttpError(400, 'In diesem Zeitraum liegt kein Termin.', 'cal_dates');
  return { ...s, ...checkEntry({ ...s, end_date: s.start_date }), weekdays, start_date: first, end_date: s.end_date };
}

const siteBody = z.object({ site_id: uuid.optional() });
const SELECT = `SELECT id, site_id, kind, label, away, person_name, person_sub, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date,
  deputy_name, deputy_sub, contact, note, created_by, created_at, updated_by, updated_at FROM team_calendar`;
/** Einmalige Einträge und Termine der Reihen; ein Termin hat die Kennung „<Reihe>:<Tag>“ */
const ALL_COLS = `CASE WHEN series_id IS NULL THEN id::text ELSE series_id || ':' || to_char(start_date, 'YYYY-MM-DD') END AS id, series_id, site_id, kind, label, away, person_name, person_sub,
  to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date, deputy_name, deputy_sub, contact, note, created_by, created_at, updated_by, updated_at`;
const SERIES_SELECT = `SELECT s.id, s.site_id, s.kind, s.label, s.away, s.person_name, s.person_sub, s.weekdays, s.every, to_char(s.start_date, 'YYYY-MM-DD') AS start_date, to_char(s.end_date, 'YYYY-MM-DD') AS end_date,
  s.deputy_name, s.deputy_sub, s.contact, s.note, s.created_by, s.created_at, s.updated_by, s.updated_at,
  ARRAY(SELECT to_char(k.day, 'YYYY-MM-DD') FROM team_calendar_skips k WHERE k.series_id = s.id AND k.day >= current_date - 31 ORDER BY k.day) AS skipped FROM team_calendar_series s`;
type SeriesRow = CalSeries & { id: string; skipped: string[] };
/** Gleiche Person: über das Konto, sonst über den Namen */
const SAME_PERSON = `((person_sub IS NOT NULL AND person_sub = $1) OR lower(person_name) = lower($2))`;

export async function teamCalendarRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;
  const idOf = (req: FastifyRequest) => uuid.parse((req.params as { id: string }).id);

  /** Konto an der Dienststelle prüfen; ohne Konto wird es über den exakt gleichen Namen zugeordnet (nur wenn eindeutig) */
  const known = async <E extends Pick<CalEntry, 'person_name' | 'person_sub' | 'deputy_name' | 'deputy_sub'>>(db: DbClient, e: E, site: string): Promise<E> => {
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
          WHERE ${SAME_PERSON} AND kind <> 'rufbereitschaft' AND start_date <= $4 AND end_date >= $3 AND ($5::uuid IS NULL OR id <> $5) AND ${sameSite('site_id', '$6::uuid')} LIMIT 1`,
        [e.person_sub, e.person_name, e.start_date, e.end_date, self, site]);
      if (rows[0]) throw new HttpError(409, `Für ${e.person_name} gibt es in dieser Zeit schon einen Eintrag (${rows[0].start_date} – ${rows[0].end_date}).`, 'cal_overlap');
    }
    if (e.deputy_name) {
      const { rows } = await db.query<{ start_date: string; end_date: string }>(
        `SELECT to_char(start_date, 'DD.MM.YYYY') AS start_date, to_char(end_date, 'DD.MM.YYYY') AS end_date FROM team_calendar_all($3::date, $4::date, ${siteList('$6::uuid')})
          WHERE ${SAME_PERSON} AND (kind = ANY($5) OR (kind = 'freitext' AND away)) ORDER BY team_calendar_all.start_date LIMIT 1`,
        [e.deputy_sub, e.deputy_name, e.start_date, e.end_date, AWAY_KINDS, site]);
      if (rows[0]) warnings.push(`Die Vertretung ${e.deputy_name} ist in dieser Zeit selbst abwesend (${rows[0].start_date} – ${rows[0].end_date}).`);
    }
    return warnings;
  };
  /** Zwei Reihen derselben Person dürfen nicht auf denselben Tag fallen; Hinweis auf den nächsten Termin, an dem die Vertretung fehlt */
  const seriesConflicts = async (db: DbClient, e: CalSeries, self: string | null, site: string) => {
    if (e.kind === 'rufbereitschaft') return;
    // Nach höchstens 132 Wochen (kleinstes gemeinsames Vielfaches der Abstände bis 12) wiederholt sich das Muster zweier Reihen
    const { rows } = await db.query<{ day: string }>(
      `SELECT to_char(d.day, 'DD.MM.YYYY') AS day FROM team_calendar_series s
         CROSS JOIN LATERAL (SELECT greatest(s.start_date, $3::date) + i AS day FROM generate_series(0, 931) AS i) d
        WHERE ${SAME_PERSON} AND s.kind <> 'rufbereitschaft' AND ${sameSite('s.site_id', '$7::uuid')} AND ($8::uuid IS NULL OR s.id <> $8)
          AND team_series_on(s.start_date, s.end_date, s.weekdays, s.every, d.day) AND team_series_on($3::date, $4::date, $5::smallint[], $6::int, d.day)
        ORDER BY d.day LIMIT 1`, [e.person_sub, e.person_name, e.start_date, e.end_date, e.weekdays, e.every, site, self]);
    if (rows[0]) throw new HttpError(409, `Für ${e.person_name} gibt es schon einen wiederkehrenden Eintrag, der auf dieselben Tage fällt (zuerst am ${rows[0].day}).`, 'cal_overlap');
  };
  const seriesWarnings = async (db: DbClient, id: string, e: CalSeries, site: string) => {
    if (!e.deputy_name) return [];
    const { rows } = await db.query<{ day: string }>(
      `WITH a AS MATERIALIZED (SELECT * FROM team_calendar_all(current_date, current_date + 366, ${siteList('$1::uuid')}))
       SELECT to_char(x.start_date, 'DD.MM.YYYY') AS day FROM a x JOIN a y ON y.start_date <= x.start_date AND y.end_date >= x.start_date
        WHERE x.series_id = $2 AND ((y.person_sub IS NOT NULL AND y.person_sub = $3) OR lower(y.person_name) = lower($4))
          AND (y.kind = ANY($5) OR (y.kind = 'freitext' AND y.away)) ORDER BY x.start_date LIMIT 1`, [site, id, e.deputy_sub, e.deputy_name, AWAY_KINDS]);
    return rows[0] ? [`Die Vertretung ${e.deputy_name} ist an einem der Termine selbst abwesend (zuerst am ${rows[0].day}).`] : [];
  };
  const insertEntry = async (db: DbClient, x: CalEntry, by: string, site: string) => (await db.query<{ id: string }>(
    `INSERT INTO team_calendar (kind, person_name, person_sub, start_date, end_date, deputy_name, deputy_sub, contact, note, created_by, updated_by, site_id, label, away)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13) RETURNING id`,
    [x.kind, x.person_name, x.person_sub, x.start_date, x.end_date, x.deputy_name, x.deputy_sub, x.contact, x.note, by, site, x.label, x.away])).rows[0]!.id;
  const insertSeries = async (db: DbClient, x: CalSeries, by: string, site: string) => (await db.query<{ id: string }>(
    `INSERT INTO team_calendar_series (kind, person_name, person_sub, start_date, end_date, deputy_name, deputy_sub, contact, note, created_by, updated_by, site_id, label, away, weekdays, every)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [x.kind, x.person_name, x.person_sub, x.start_date, x.end_date, x.deputy_name, x.deputy_sub, x.contact, x.note, by, site, x.label, x.away, x.weekdays, x.every])).rows[0]!.id;
  const lockSeries = async (db: DbClient, id: string) => {
    if (!(await db.query('SELECT 1 FROM team_calendar_series WHERE id = $1 FOR UPDATE', [id])).rowCount) throw notFound();
    return (await db.query<SeriesRow>(`${SERIES_SELECT} WHERE s.id = $1`, [id])).rows[0]!;
  };
  /** Einen Termin der Reihe streichen; nur Tage, auf die die Regel fällt */
  const skipDay = async (db: DbClient, id: string, day: string, by: string) => {
    const r = await db.query(
      `INSERT INTO team_calendar_skips (series_id, day, created_by) SELECT s.id, $2::date, $3 FROM team_calendar_series s
        WHERE s.id = $1 AND team_series_on(s.start_date, s.end_date, s.weekdays, s.every, $2::date) ON CONFLICT DO NOTHING`, [id, day, by]);
    if (!r.rowCount) throw new HttpError(404, 'An diesem Tag gibt es keinen Termin der Reihe (mehr).', 'cal_day');
  };
  const seriesDetails = (e: CalSeries) => ({ kind: e.kind, person: e.person_name, from: e.start_date, to: e.end_date, weekdays: e.weekdays, every: e.every, deputy: e.deputy_name || null });

  app.get('/api/team-calendar', async (req) => {
    const q = z.object({ from: isoDate, to: isoDate }).loose().parse(req.query);
    if (q.to < q.from || days(q.from, q.to) > MAX_RANGE_DAYS) throw new HttpError(400, `Zeitraum höchstens ${MAX_RANGE_DAYS} Tage.`, 'cal_range');
    const { rows } = await pool.query<{ series_id: string | null }>(
      `SELECT ${ALL_COLS} FROM team_calendar_all($1::date, $2::date, $3::uuid[]) a ORDER BY a.start_date, lower(person_name) LIMIT 10000`, [q.from, q.to, await siteScope(pool, req)]);
    const ids = [...new Set(rows.flatMap((r) => (r.series_id ? [r.series_id] : [])))];
    if (!ids.length) return rows;
    // Regel der Reihe an jedem Termin, damit die Oberfläche sie anzeigen und bearbeiten kann
    const rules = new Map((await pool.query<SeriesRow>(`${SERIES_SELECT} WHERE s.id = ANY($1::uuid[])`, [ids])).rows
      .map((s) => [s.id, { weekdays: s.weekdays, every: s.every, start_date: s.start_date, end_date: s.end_date, skipped: s.skipped }]));
    return rows.map((r) => (r.series_id ? { ...r, repeat: rules.get(r.series_id) } : r));
  });

  /** Personen für die Auswahl: Werkbank-Konten (ohne Externe) und schon verwendete Namen */
  app.get('/api/team-calendar/people', async (req) => {
    const { rows } = await pool.query<{ sub: string | null; name: string }>(
      `SELECT p.sub, p.name FROM werkbank_people p WHERE p.role IN ('admin','uhd','lead')
          AND EXISTS (SELECT 1 FROM unnest($1::uuid[]) AS w(id) WHERE ${personAtSite('w.id')})
       UNION
       SELECT DISTINCT ON (lower(person_name)) NULL, person_name FROM (
         SELECT person_name, person_sub, end_date, site_id FROM team_calendar UNION ALL SELECT person_name, person_sub, end_date, site_id FROM team_calendar_series) c
        WHERE person_sub IS NULL AND (end_date IS NULL OR end_date >= current_date - 365) AND site_id = ANY($1::uuid[])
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
      return { id: await insertEntry(c, x, u.name, site), warnings };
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

  // ------------------------------------------------------------ Wiederkehrende Einträge
  const seriesOut = async (id: string, warnings: string[]) => ({ ...(await pool.query(`${SERIES_SELECT} WHERE s.id = $1`, [id])).rows[0], warnings });
  const dayOf = (req: FastifyRequest) => isoDate.parse((req.params as { day: string }).day);

  app.post('/api/team-calendar/series', async (req, reply) => {
    const u = mustUser(req);
    const e = checkSeries(seriesBody.parse(req.body));
    const site = await siteForNew(pool, u, siteBody.parse(req.body).site_id);
    const r = await withTx(pool, async (c) => {
      const x = await known(c, e, site);
      await seriesConflicts(c, x, null, site);
      const id = await insertSeries(c, x, u.name, site);
      return { id, warnings: await seriesWarnings(c, id, x, site) };
    });
    await writeAudit(pool, req, { action: 'team_calendar.series_create', entityType: 'team_calendar', entityId: r.id, details: seriesDetails(e) });
    reply.code(201);
    return seriesOut(r.id, r.warnings);
  });

  /** Ganze Reihe ändern oder mit ?from=TAG erst ab diesem Termin: die bisherige endet am Tag davor, eine neue übernimmt */
  app.put('/api/team-calendar/series/:id', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const from = z.object({ from: isoDate.optional() }).loose().parse(req.query).from;
    const e = checkSeries(seriesBody.parse(req.body));
    const site = await requireSite(pool, req, 'team_calendar_series', id);
    const r = await withTx(pool, async (c) => {
      const old = await lockSeries(c, id);
      const x = await known(c, e, site);
      const split = !!from && from > old.start_date;
      if (split) {
        if (old.end_date && from > old.end_date) throw new HttpError(400, 'Die Reihe endet vor diesem Tag.', 'cal_dates');
        if (e.start_date < from) throw new HttpError(400, 'Der neue Beginn liegt vor dem gewählten Termin.', 'cal_dates');
        await c.query('UPDATE team_calendar_series SET end_date = $2::date - 1, updated_by = $3, updated_at = now() WHERE id = $1', [id, from, u.name]);
      }
      await seriesConflicts(c, x, split ? null : id, site);
      let target = id;
      if (split) {
        target = await insertSeries(c, x, u.name, site);
        await c.query('UPDATE team_calendar_skips SET series_id = $2 WHERE series_id = $1 AND day >= $3', [id, target, from]);
      } else {
        await c.query(
          `UPDATE team_calendar_series SET kind=$2, person_name=$3, person_sub=$4, start_date=$5, end_date=$6, deputy_name=$7, deputy_sub=$8, contact=$9, note=$10,
             updated_by=$11, updated_at=now(), label=$12, away=$13, weekdays=$14, every=$15 WHERE id=$1`,
          [id, x.kind, x.person_name, x.person_sub, x.start_date, x.end_date, x.deputy_name, x.deputy_sub, x.contact, x.note, u.name, x.label, x.away, x.weekdays, x.every]);
      }
      // Ausgefallene Termine, auf die die neue Regel nicht mehr fällt, sind gegenstandslos
      await c.query(`DELETE FROM team_calendar_skips k USING team_calendar_series s
        WHERE k.series_id = $1 AND s.id = k.series_id AND NOT team_series_on(s.start_date, s.end_date, s.weekdays, s.every, k.day)`, [target]);
      return { id: target, split, warnings: await seriesWarnings(c, target, x, site) };
    });
    await writeAudit(pool, req, { action: 'team_calendar.series_update', entityType: 'team_calendar', entityId: r.id,
      details: { ...seriesDetails(e), ...(r.split ? { split_from: id } : {}) } });
    return seriesOut(r.id, r.warnings);
  });

  /** Ganze Reihe löschen oder mit ?from=TAG ab diesem Termin beenden */
  app.delete('/api/team-calendar/series/:id', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const from = z.object({ from: isoDate.optional() }).loose().parse(req.query).from;
    const siteId = await requireSite(pool, req, 'team_calendar_series', id);
    const { old, ended } = await withTx(pool, async (c) => {
      const s = await lockSeries(c, id);
      const end = !!from && from > s.start_date;
      if (end) {
        if (s.end_date && from > s.end_date) throw new HttpError(400, 'Die Reihe endet vor diesem Tag.', 'cal_dates');
        await c.query('UPDATE team_calendar_series SET end_date = $2::date - 1, updated_by = $3, updated_at = now() WHERE id = $1', [id, from, u.name]);
        await c.query('DELETE FROM team_calendar_skips WHERE series_id = $1 AND day >= $2', [id, from]);
      } else await c.query('DELETE FROM team_calendar_series WHERE id = $1', [id]);
      return { old: s, ended: end };
    });
    await writeAudit(pool, req, { action: ended ? 'team_calendar.series_end' : 'team_calendar.series_delete', entityType: 'team_calendar', entityId: id,
      details: { ...seriesDetails(old), ...(ended ? { to: addDays(from!, -1) } : {}) }, siteId });
    return { ok: true };
  });

  /** Nur diesen Termin ändern: er fällt in der Reihe aus und wird ein einmaliger Eintrag */
  app.post('/api/team-calendar/series/:id/days/:day', async (req, reply) => {
    const u = mustUser(req);
    const id = idOf(req);
    const day = dayOf(req);
    const e = checkEntry(entryBody.parse(req.body));
    const site = await requireSite(pool, req, 'team_calendar_series', id);
    const r = await withTx(pool, async (c) => {
      await lockSeries(c, id);
      await skipDay(c, id, day, u.name);
      const x = await known(c, e, site);
      const warnings = await conflicts(c, x, null, site);
      return { id: await insertEntry(c, x, u.name, site), warnings };
    });
    await writeAudit(pool, req, { action: 'team_calendar.create', entityType: 'team_calendar', entityId: r.id,
      details: { kind: e.kind, person: e.person_name, from: e.start_date, to: e.end_date, deputy: e.deputy_name || null, series: id, instead_of: day } });
    reply.code(201);
    return { ...(await pool.query(`${SELECT} WHERE id = $1`, [r.id])).rows[0], warnings: r.warnings };
  });

  /** Nur diesen Termin ausfallen lassen */
  app.delete('/api/team-calendar/series/:id/days/:day', async (req) => {
    const u = mustUser(req);
    const id = idOf(req);
    const day = dayOf(req);
    await requireSite(pool, req, 'team_calendar_series', id);
    const s = await withTx(pool, async (c) => { const x = await lockSeries(c, id); await skipDay(c, id, day, u.name); return x; });
    await writeAudit(pool, req, { action: 'team_calendar.series_skip', entityType: 'team_calendar', entityId: id, details: { kind: s.kind, person: s.person_name, day } });
    return { ok: true };
  });

  /** Ausgefallenen Termin wieder aufnehmen */
  app.put('/api/team-calendar/series/:id/days/:day', async (req) => {
    const id = idOf(req);
    const day = dayOf(req);
    await requireSite(pool, req, 'team_calendar_series', id);
    const { rows } = await pool.query<{ kind: string; person_name: string }>(
      'DELETE FROM team_calendar_skips k USING team_calendar_series s WHERE k.series_id = $1 AND k.day = $2 AND s.id = k.series_id RETURNING s.kind, s.person_name', [id, day]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'team_calendar.series_restore', entityType: 'team_calendar', entityId: id, details: { kind: rows[0].kind, person: rows[0].person_name, day } });
    return { ok: true };
  });
}

/** Einträge 400 Tage nach ihrem Ende löschen (Datenminimierung, täglich) */
export async function purgeTeamCalendar(pool: pg.Pool, keepDays = KEEP_DAYS): Promise<number> {
  const r = await pool.query('DELETE FROM team_calendar WHERE end_date < current_date - $1::int', [keepDays]);
  const s = await pool.query('DELETE FROM team_calendar_series WHERE end_date < current_date - $1::int', [keepDays]);
  await pool.query('DELETE FROM team_calendar_skips WHERE day < current_date - $1::int', [keepDays]);
  return (r.rowCount ?? 0) + (s.rowCount ?? 0);
}
