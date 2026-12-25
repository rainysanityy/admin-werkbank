/**
 * Dokumentation: Konzepte, Handbücher, Anleitungen in Ordnern – direkt in der Werkbank geschrieben
 * (Editor wie Word, gespeichert als geprüftes JSON; ältere Seiten als Markdown)
 * Neue Dateien können nicht mehr abgelegt werden (Schutz vor Schadsoftware); früher abgelegte bleiben abrufbar.
 * Jede Änderung ist eine neue, unveränderliche Version.
 * Seite „Dokumentation“ in der Rollenverwaltung (Lesen/Bearbeiten); Löschen nur Admins.
 * Ordner lassen sich auf Gruppen (UHD, Abteilungsleitung, Extern) beschränken – gilt für alles darin;
 * nicht freigegebene Ordner und Dokumente existieren für die anderen Gruppen nicht (404). Admins sehen alles.
 * Ordner und Dokumente gehören zu einer Dienststelle; alles in einem Ordner gehört zu dessen Dienststelle (Fremdschlüssel).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { personAtSite, requireSite, siteForNew, siteScope, visibleSites } from '../sites.js';
import { normalizeRich, richToWordHtml } from '../richtext.js';
import { requireAdmin } from '../toolAccess.js';
import { createReadStream } from 'node:fs';
import { bundledPdfPath } from '../bundledDocs.js';
import { HttpError, conflict, line, likeEscape, notFound, uuid } from '../util.js';
import { withTx } from '../db.js';
import { SITES_ON } from '../sitesSwitch.js';

/** Seiten mit eingebetteten Bildern (im Browser verkleinert) */
const MAX_PAGE = 10 * 1024 * 1024;
const pageOpts = { bodyLimit: MAX_PAGE + 64 * 1024 };
const format = z.enum(['markdown', 'richtext']);

/** Einstufung ist Freitext. Abrufe werden protokolliert, sobald sie über „offen“/„intern“ hinausgeht
 *  (z. B. „vertraulich“, „VS-NfD“, „nur Admins“). */
export function needsDownloadAudit(classification: string): boolean {
  const c = classification.trim().toLowerCase();
  return c !== 'offen' && c !== 'öffentlich' && c !== 'intern';
}

const meta = {
  title: line(1, 160),
  folder_id: uuid.nullable().default(null),
  /** nur ohne Ordner von Bedeutung, sonst gilt die Dienststelle des Ordners */
  site_id: uuid.optional(),
  classification: line(1, 60).default('intern'),
  tags: z.array(line(1, 40)).max(20).default([]),
  owner: line(0, 120).default(''),
  /** Konto der verantwortlichen Person (Auswahl); ohne Angabe per eindeutigem Namen ermittelt */
  owner_sub: z.string().min(1).max(100).nullable().default(null),
  review_due: z.iso.date().nullable().default(null),
  /** Prüfintervall in Monaten; nach „Geprüft“ wird die nächste Überprüfung daraus berechnet */
  review_months: z.number().int().min(1).max(60).nullable().default(null),
};
const createPage = z.object({ ...meta, content: z.string().max(MAX_PAGE).default(''), format: format.default('markdown'), comment: line(0, 300).default('') }).strict();
const updateDoc = z.object({
  ...meta, base_version: z.number().int().min(1),
  content: z.string().max(MAX_PAGE).optional(), format: format.default('markdown'), comment: line(0, 300).default(''),
}).strict();

/** Inhalt für die Speicherung: formatierter Text wird geprüft/normalisiert, Markdown bleibt Text. */
function pageContent(content: string, fmt: 'markdown' | 'richtext'): { content: string; text: string | null } {
  if (fmt === 'markdown') return { content, text: null };
  const r = normalizeRich(content);
  return { content: r.json, text: r.text };
}
const folderBody = z.object({ name: line(1, 80), parent_id: uuid.nullable().default(null), site_id: uuid.optional() }).strict();
const ACCESS_ROLES = ['uhd', 'lead', 'extern'] as const;
/** null = alle mit Doku-Zugriff, [] = nur Admins */
const accessBody = z.object({ roles: z.array(z.enum(ACCESS_ROLES)).max(3).nullable() }).strict();
const statusBody = z.object({ status: z.enum(['entwurf', 'freigegeben', 'veraltet']) }).strict();
const reviewBody = z.object({ note: line(0, 500).default(''), next_due: z.iso.date().nullable().default(null) }).strict();

/** Verantwortliche Person: ausgewähltes Konto an dieser Dienststelle (oder unverändert) oder eindeutiger Namenstreffer; sonst nur Freitext */
async function resolveOwner(db: pg.Pool, owner: string, ownerSub: string | null, site: string, before: string | null = null): Promise<{ owner: string; owner_sub: string | null }> {
  if (ownerSub) {
    const { rows } = await db.query<{ name: string }>(`SELECT p.name FROM werkbank_people p WHERE p.sub = $1 AND (p.sub = $3 OR ${personAtSite('$2::uuid')})`, [ownerSub, site, before]);
    if (!rows[0]) throw new HttpError(400, 'Diese Person gibt es hier nicht (mehr).', 'doc_owner');
    return { owner: owner.trim() || rows[0].name, owner_sub: ownerSub };
  }
  if (!owner.trim()) return { owner: '', owner_sub: null };
  const { rows } = await db.query<{ sub: string }>(`SELECT p.sub FROM werkbank_people p WHERE lower(p.name) = lower($1) AND ${personAtSite('$2::uuid')}`, [owner.trim(), site]);
  return { owner: owner.trim(), owner_sub: rows.length === 1 ? rows[0]!.sub : null };
}

const DOC_COLS = `d.id, d.folder_id, d.site_id, s.name AS site_name, d.kind, d.title, d.classification, d.status, d.tags, d.owner, d.owner_sub, d.review_due, d.review_months,
  d.reviewed_at, d.reviewed_by, d.version,
  d.approved_by, d.approved_at, d.created_by, d.created_at, d.updated_by, d.updated_at,
  v.file_name, v.file_mime, v.file_size, v.format, d.system_key, (d.review_due IS NOT NULL AND d.review_due < current_date) AS review_overdue`;
const DOC_FROM = `FROM docs d JOIN doc_versions v ON v.doc_id = d.id AND v.version = d.version JOIN sites s ON s.id = d.site_id`;

export async function docRoutes(app: FastifyInstance, opts: { pool: pg.Pool; bundledDir: string }): Promise<void> {
  const { pool } = opts;

  const roleOf = (req: FastifyRequest) => mustUser(req).role;
  const seen = async (req: FastifyRequest) => (await visibleSites(pool, mustUser(req))).map((x) => x.id);
  /** Zielordner: muss existieren, für die Gruppe sichtbar sein und an einer Dienststelle liegen, an der die Person ändern darf. Ergebnis: Dienststelle */
  const folderSite = async (req: FastifyRequest, id: string): Promise<string> => {
    const r = await pool.query<{ site_id: string }>('SELECT site_id FROM doc_folders WHERE id = $1 AND site_id = ANY($3::uuid[]) AND doc_folder_visible(id, $2)', [id, roleOf(req), await seen(req)]);
    if (!r.rows[0]) throw new HttpError(400, 'Ordner existiert nicht', 'folder_unknown');
    return requireSite(pool, req, 'doc_folders', id);
  };
  /** Dokument sichtbar? Sonst 404 – beschränkte Inhalte verraten nicht, dass es sie gibt. Ändern nur an der eigenen Dienststelle (403). */
  const docVisible = async (req: FastifyRequest, id: string): Promise<string> => {
    const r = await pool.query('SELECT 1 FROM docs WHERE id = $1 AND doc_folder_visible(folder_id, $2)', [id, roleOf(req)]);
    if (!r.rowCount) throw notFound();
    return requireSite(pool, req, 'docs', id);
  };
  /** Wer nicht Admin ist, darf Inhalte nur in Ordner verschieben, die höchstens so weit freigegeben sind wie bisher */
  const noWidening = async (from: string | null, to: string | null, role: string) => {
    if (role === 'admin' || from === to) return;
    const r = await pool.query<{ ok: boolean }>('SELECT doc_folder_roles($1) <@ doc_folder_roles($2) AS ok', [to, from]);
    if (!r.rows[0]?.ok) throw new HttpError(403, 'Das Ziel ist für mehr Gruppen freigegeben als der bisherige Ordner. Verschieben kann hier nur eine Admin-Person.', 'folder_widening');
  };

  app.get('/api/docs', async (req) => {
    const role = roleOf(req);
    const sites = await siteScope(pool, req);
    const [folders, docs] = await Promise.all([
      pool.query(`SELECT f.id, f.parent_id, f.name, f.sort_order, f.access_roles, doc_folder_roles(f.id) AS effective_roles, f.site_id, s.name AS site_name
                    FROM doc_folders f JOIN sites s ON s.id = f.site_id
                   WHERE f.site_id = ANY($2::uuid[]) AND doc_folder_visible(f.id, $1) ORDER BY s.sort_order, lower(s.name), f.sort_order, lower(f.name)`, [role, sites]),
      pool.query(`SELECT ${DOC_COLS} ${DOC_FROM} WHERE d.site_id = ANY($2::uuid[]) AND doc_folder_visible(d.folder_id, $1) ORDER BY lower(d.title)`, [role, sites]),
    ]);
    return { folders: folders.rows, docs: docs.rows };
  });

  /** Auswahl „Verantwortlich“: Konten (ohne Externe), die an einer sichtbaren Dienststelle eingetragen sind */
  app.get('/api/docs/people', async (req) =>
    (await pool.query(`SELECT * FROM (SELECT p.sub, p.name, ARRAY(SELECT s.id FROM sites s WHERE s.id = ANY($1::uuid[]) AND ${personAtSite('s.id')}) AS sites
        FROM werkbank_people p WHERE p.role IN ('admin','uhd','lead')) y WHERE cardinality(y.sites) > 0 ORDER BY lower(y.name)`, [await siteScope(pool, req)])).rows);

  app.get('/api/docs/search', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const { q } = z.object({ q: line(2, 100) }).loose().parse(req.query);
    const like = `%${likeEscape(q)}%`;
    const { rows } = await pool.query(
      `SELECT ${DOC_COLS}, CASE WHEN coalesce(v.content_text, v.content) ILIKE $1 THEN substr(coalesce(v.content_text, v.content), greatest(1, strpos(lower(coalesce(v.content_text, v.content)), lower($2)) - 60), 180) END AS excerpt
         ${DOC_FROM} WHERE (d.title ILIKE $1 OR coalesce(v.content_text, v.content) ILIKE $1 OR v.file_name ILIKE $1 OR array_to_string(d.tags, ' ') ILIKE $1)
          AND d.site_id = ANY($4::uuid[]) AND doc_folder_visible(d.folder_id, $3)
        ORDER BY (d.title ILIKE $1) DESC, d.updated_at DESC LIMIT 50`, [like, q, roleOf(req), await siteScope(pool, req)]);
    return rows;
  });

  app.get('/api/docs/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    await docVisible(req, id);
    const d = await pool.query(`SELECT ${DOC_COLS}, v.content ${DOC_FROM} WHERE d.id = $1`, [id]);
    if (!d.rows[0]) throw notFound();
    const [versions, reviews] = await Promise.all([
      pool.query(`SELECT version, comment, created_by, created_at, file_name, file_size, file_sha256, octet_length(content) AS content_size
         FROM doc_versions WHERE doc_id = $1 ORDER BY version DESC`, [id]),
      pool.query(`SELECT id, version, reviewed_by, reviewed_at, note, to_char(next_due, 'YYYY-MM-DD') AS next_due
         FROM doc_reviews WHERE doc_id = $1 ORDER BY reviewed_at DESC LIMIT 50`, [id]),
    ]);
    return { ...d.rows[0], versions: versions.rows, reviews: reviews.rows };
  });

  app.get('/api/docs/:id/versions/:v', async (req) => {
    const p = z.object({ id: uuid, v: z.coerce.number().int().min(1) }).parse(req.params);
    await docVisible(req, p.id);
    const { rows } = await pool.query('SELECT version, content, format, file_name, file_size, comment, created_by, created_at FROM doc_versions WHERE doc_id = $1 AND version = $2', [p.id, p.v]);
    if (!rows[0]) throw notFound();
    return rows[0];
  });

  // Datei herunterladen (immer als Anhang, nie im Browser ausgeführt). Abrufe vertraulicher Dokumente werden protokolliert.
  app.get('/api/docs/:id/file', async (req, reply) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const { v } = z.object({ v: z.coerce.number().int().min(1).optional() }).parse(req.query);
    await docVisible(req, id);
    const { rows } = await pool.query<{ title: string; classification: string; status: string; file_name: string | null; file_mime: string | null; file_data: Buffer | null; content: string | null; format: string; version: number }>(
      `SELECT d.title, d.classification, d.status, x.file_name, x.file_mime, x.file_data, x.content, x.format, x.version FROM docs d
         JOIN doc_versions x ON x.doc_id = d.id AND x.version = coalesce($2, d.version) WHERE d.id = $1`, [id, v ?? null]);
    const r = rows[0];
    if (!r) throw notFound();
    if (needsDownloadAudit(r.classification)) {
      await writeAudit(pool, req, { action: 'doc.download', entityType: 'doc', entityId: id, details: { title: r.title, version: r.version } });
    }
    const rich = !r.file_data && r.format === 'richtext';
    const name = (r.file_name ?? `${r.title.replace(/[^\p{L}\p{N} ._-]+/gu, '_').slice(0, 120)}.${rich ? 'doc' : 'md'}`);
    reply.header('Content-Type', r.file_data ? (r.file_mime ?? 'application/octet-stream') : rich ? 'application/msword' : 'text/markdown; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${name.replace(/[^A-Za-z0-9._ -]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    reply.header('X-Content-Type-Options', 'nosniff');
    if (rich) return richToWordHtml(r.content ?? '{"type":"doc"}', { title: r.title, version: r.version, classification: r.classification, status: r.status });
    return r.file_data ?? r.content ?? '';
  });

  // Mitgelieferte Dokumente (Konzepte, Handbuch): gebautes PDF aus dem Image, immer die Fassung des installierten Stands
  app.get('/api/docs/:id/pdf', async (req, reply) => {
    const id = uuid.parse((req.params as { id: string }).id);
    await docVisible(req, id);
    const { rows } = await pool.query<{ title: string; classification: string; system_key: string | null; version: number }>(
      'SELECT title, classification, system_key, version FROM docs WHERE id = $1', [id]);
    const r = rows[0];
    if (!r) throw notFound();
    const file = bundledPdfPath(opts.bundledDir, r.system_key);
    if (!file) throw new HttpError(404, 'Zu diesem Dokument gibt es kein mitgeliefertes PDF', 'pdf_missing');
    if (needsDownloadAudit(r.classification)) {
      await writeAudit(pool, req, { action: 'doc.download', entityType: 'doc', entityId: id, details: { title: r.title, version: r.version, pdf: true } });
    }
    const name = `${r.system_key}.pdf`;
    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', `attachment; filename="${name}"`);
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(createReadStream(file));
  });

  app.post('/api/docs', pageOpts, async (req, reply) => {
    const u = mustUser(req);
    const b = createPage.parse(req.body);
    const pc = pageContent(b.content, b.format);
    const site = b.folder_id ? await folderSite(req, b.folder_id) : await siteForNew(pool, u, b.site_id);
    const own = await resolveOwner(pool, b.owner, b.owner_sub, site);
    const client = await pool.connect();
    let id = '';
    try {
      await client.query('BEGIN');
      id = (await client.query<{ id: string }>(
        `INSERT INTO docs (folder_id, kind, title, classification, tags, owner, owner_sub, review_due, review_months, created_by, updated_by, site_id)
         VALUES ($1,'page',$2,$3,$4,$5,$8,
                 coalesce($6::date, CASE WHEN $9::int IS NOT NULL THEN (current_date + make_interval(months => $9::int))::date END), $9,$7,$7,$10) RETURNING id`,
        [b.folder_id, b.title, b.classification, b.tags, own.owner, b.review_due, u.username, own.owner_sub, b.review_months, site])).rows[0]!.id;
      await client.query('INSERT INTO doc_versions (doc_id, version, content, format, content_text, comment, created_by) VALUES ($1, 1, $2, $3, $4, $5, $6)',
        [id, pc.content, b.format, pc.text, b.comment || 'Erstellt', u.username]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
    await writeAudit(pool, req, { action: 'doc.create', entityType: 'doc', entityId: id, details: { title: b.title, classification: b.classification } });
    reply.code(201);
    return { id };
  });

  // Metadaten ändern und – bei Seiten – neuen Inhalt als neue Version speichern (optimistische Sperre über base_version)
  app.put('/api/docs/:id', pageOpts, async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = updateDoc.parse(req.body);
    const pc = b.content !== undefined ? pageContent(b.content, b.format) : null;
    const from = await docVisible(req, id);
    const prev = (await pool.query<{ folder_id: string | null; owner_sub: string | null; system_key: string | null }>('SELECT folder_id, owner_sub, system_key FROM docs WHERE id = $1', [id])).rows[0];
    const site = b.folder_id ? await folderSite(req, b.folder_id) : b.site_id && b.site_id !== from ? await siteForNew(pool, u, b.site_id) : from;
    if (SITES_ON && site !== from) {
      // Mit dem Dokument sieht die andere Dienststelle auch alle früheren Versionen
      if (u.role !== 'admin') throw new HttpError(403, 'An eine andere Dienststelle übergeben kann hier nur eine Admin-Person.', 'doc_site');
      if (prev?.system_key) throw new HttpError(400, 'Mitgelieferte Dokumente bleiben bei der Haupt-Dienststelle.', 'doc_system_site');
    }
    await noWidening(prev?.folder_id ?? null, b.folder_id, u.role);
    const own = await resolveOwner(pool, b.owner, b.owner_sub, site, prev?.owner_sub);
    const client = await pool.connect();
    let version = b.base_version;
    let newVersion = false;
    try {
      await client.query('BEGIN');
      const cur = (await client.query<{ kind: string; version: number; content: string | null; format: string; status: string }>(
        `SELECT d.kind, d.version, v.content, v.format, d.status FROM docs d JOIN doc_versions v ON v.doc_id = d.id AND v.version = d.version WHERE d.id = $1 FOR UPDATE OF d`, [id])).rows[0];
      if (!cur) throw notFound();
      if (cur.version !== b.base_version) throw conflict('Das Dokument wurde inzwischen geändert (neue Version). Bitte neu laden – Ihr Text bleibt im Editor.');
      if (pc && cur.kind === 'page' && (pc.content !== cur.content || b.format !== cur.format)) {
        version = cur.version + 1;
        newVersion = true;
        await client.query('INSERT INTO doc_versions (doc_id, version, content, format, content_text, comment, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [id, version, pc.content, b.format, pc.text, b.comment, u.username]);
      }
      // Inhaltliche Änderung an einem freigegebenen Dokument → wieder Entwurf (Freigabe gilt für eine Version)
      await client.query(
        `UPDATE docs SET title=$2, folder_id=$3, classification=$4, tags=$5, owner=$6, review_due=$7, version=$8, updated_by=$9, updated_at=now(),
                owner_sub=$11, review_months=$12, site_id=$13,
                status = CASE WHEN $10 AND status = 'freigegeben' THEN 'entwurf' ELSE status END,
                approved_by = CASE WHEN $10 THEN NULL ELSE approved_by END, approved_at = CASE WHEN $10 THEN NULL ELSE approved_at END
          WHERE id = $1`,
        [id, b.title, b.folder_id, b.classification, b.tags, own.owner, b.review_due, version, u.username, newVersion, own.owner_sub, b.review_months, site]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
    await writeAudit(pool, req, { action: 'doc.update', entityType: 'doc', entityId: id, details: { title: b.title, version, newVersion, comment: b.comment, ...(site !== from ? { from_site: from } : {}) } });
    return { version };
  });

  // Neue Dateien werden nicht mehr angenommen (Schutz vor Schadsoftware): früher abgelegte Dateien bleiben
  // lesbar, herunterladbar und löschbar; Inhalte entstehen nur noch im Editor.

  app.post('/api/docs/:id/status', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = statusBody.parse(req.body);
    await docVisible(req, id);
    const { rows } = await pool.query<{ title: string; version: number }>(
      `UPDATE docs SET status = $2, approved_by = CASE WHEN $2 = 'freigegeben' THEN $3 ELSE NULL END,
              approved_at = CASE WHEN $2 = 'freigegeben' THEN now() ELSE NULL END, updated_at = now(), updated_by = $3
        WHERE id = $1 RETURNING title, version`, [id, b.status, u.username]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'doc.status', entityType: 'doc', entityId: id, details: { title: rows[0].title, status: b.status, version: rows[0].version } });
    return { ok: true };
  });

  // Überprüfung bestätigen (Nachweis): wer, wann, welche Version, Notiz; nächste Überprüfung aus dem Intervall oder angegeben
  app.post('/api/docs/:id/reviewed', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = reviewBody.parse(req.body);
    if (b.next_due && b.next_due < new Date().toISOString().slice(0, 10)) throw new HttpError(400, 'Die nächste Überprüfung muss in der Zukunft liegen.', 'doc_review_date');
    await docVisible(req, id);
    const r = await withTx(pool, async (c) => {
      const { rows } = await c.query<{ title: string; version: number; next: string | null }>(
        `UPDATE docs SET reviewed_at = now(), reviewed_by = $2,
                review_due = coalesce($3::date, CASE WHEN review_months IS NOT NULL THEN (current_date + make_interval(months => review_months))::date END)
          WHERE id = $1 RETURNING title, version, to_char(review_due, 'YYYY-MM-DD') AS next`, [id, u.name, b.next_due]);
      if (!rows[0]) throw notFound();
      await c.query('INSERT INTO doc_reviews (doc_id, version, reviewed_by, note, next_due) VALUES ($1,$2,$3,$4,$5)', [id, rows[0].version, u.name, b.note, rows[0].next]);
      return rows[0];
    });
    await writeAudit(pool, req, { action: 'doc.review', entityType: 'doc', entityId: id, details: { title: r.title, version: r.version, next_due: r.next } });
    return { ok: true, review_due: r.next };
  });

  app.delete('/api/docs/:id', { preHandler: requireAdmin }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const siteId = await docVisible(req, id);
    const { rows } = await pool.query<{ title: string; version: number }>('DELETE FROM docs WHERE id = $1 RETURNING title, version', [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'doc.delete', entityType: 'doc', entityId: id, details: rows[0], siteId });
    return { ok: true };
  });

  // Ordner
  app.post('/api/docs/folders', async (req, reply) => {
    const u = mustUser(req);
    const b = folderBody.parse(req.body);
    const site = b.parent_id ? await folderSite(req, b.parent_id) : await siteForNew(pool, u, b.site_id);
    try {
      const { rows } = await pool.query<{ id: string }>('INSERT INTO doc_folders (parent_id, name, created_by, site_id) VALUES ($1,$2,$3,$4) RETURNING id', [b.parent_id, b.name, u.username, site]);
      await writeAudit(pool, req, { action: 'doc.folder.create', entityType: 'doc', entityId: rows[0]!.id, details: { name: b.name } });
      reply.code(201);
      return rows[0];
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'Einen Ordner mit diesem Namen gibt es hier schon', 'folder_exists');
      throw e;
    }
  });

  app.put('/api/docs/folders/:id', async (req) => {
    const role = roleOf(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = folderBody.parse(req.body);
    const cur = (await pool.query<{ parent_id: string | null }>('SELECT parent_id FROM doc_folders WHERE id = $1 AND doc_folder_visible(id, $2)', [id, role])).rows[0];
    if (!cur) throw notFound();
    const site = await requireSite(pool, req, 'doc_folders', id);
    if (b.parent_id && (await folderSite(req, b.parent_id)) !== site) throw new HttpError(400, SITES_ON ? 'Ordner lassen sich nicht in eine andere Dienststelle verschieben, nur einzelne Dokumente.' : 'Dieser Ordner lässt sich nicht dorthin verschieben. Einzelne Dokumente daraus schon.', 'folder_site');
    await noWidening(cur.parent_id, b.parent_id, role);
    // keine Schleifen: neuer Elternordner darf nicht unterhalb liegen
    if (b.parent_id) {
      const loop = await pool.query(`WITH RECURSIVE up AS (SELECT id, parent_id FROM doc_folders WHERE id = $1
                                       UNION ALL SELECT f.id, f.parent_id FROM doc_folders f JOIN up ON f.id = up.parent_id)
                                     SELECT 1 FROM up WHERE id = $2`, [b.parent_id, id]);
      if (loop.rowCount) throw new HttpError(400, 'Ein Ordner kann nicht in sich selbst verschoben werden', 'folder_loop');
    }
    try {
      const r = await pool.query('UPDATE doc_folders SET name = $2, parent_id = $3 WHERE id = $1', [id, b.name, b.parent_id]);
      if (!r.rowCount) throw notFound();
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'Einen Ordner mit diesem Namen gibt es hier schon', 'folder_exists');
      throw e;
    }
    await writeAudit(pool, req, { action: 'doc.folder.update', entityType: 'doc', entityId: id, details: { name: b.name } });
    return { ok: true };
  });

  // Ordner auf Gruppen beschränken (nur Admins). roles null = alle mit Doku-Zugriff, [] = nur Admins.
  app.put('/api/docs/folders/:id/access', { preHandler: requireAdmin }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = accessBody.parse(req.body);
    await requireSite(pool, req, 'doc_folders', id);
    const roles = b.roles ? [...new Set(b.roles)].sort() : null;
    const { rows } = await pool.query<{ name: string; before: string[] | null }>(
      `UPDATE doc_folders f SET access_roles = $2 FROM (SELECT access_roles FROM doc_folders WHERE id = $1) o
        WHERE f.id = $1 RETURNING f.name, o.access_roles AS before`, [id, roles]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'doc.folder.access', entityType: 'doc', entityId: id,
      details: { name: rows[0].name, before: rows[0].before ?? 'alle', after: roles ?? 'alle' } });
    return { ok: true, access_roles: roles };
  });

  app.delete('/api/docs/folders/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const vis = await pool.query('SELECT 1 FROM doc_folders WHERE id = $1 AND doc_folder_visible(id, $2)', [id, roleOf(req)]);
    if (!vis.rowCount) throw notFound();
    const siteId = await requireSite(pool, req, 'doc_folders', id);
    const used = await pool.query('SELECT 1 FROM docs WHERE folder_id = $1 UNION ALL SELECT 1 FROM doc_folders WHERE parent_id = $1 LIMIT 1', [id]);
    if (used.rowCount) throw new HttpError(409, 'Der Ordner ist nicht leer', 'folder_not_empty');
    const { rows } = await pool.query<{ name: string }>('DELETE FROM doc_folders WHERE id = $1 RETURNING name', [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'doc.folder.delete', entityType: 'doc', entityId: id, details: rows[0], siteId });
    return { ok: true };
  });
}

/** Hinweis: Überprüfung in 7 Tagen oder fällig (Wiedervorlage) – mit dem Konto der verantwortlichen Person, falls bekannt. */
export const DOC_REVIEW_SQL = `SELECT d.id, d.title, to_char(d.review_due, 'YYYY-MM-DD') AS due, (d.review_due - current_date)::int AS days, d.site_id, p.username AS owner_username
  FROM docs d LEFT JOIN werkbank_people p ON p.sub = d.owner_sub AND ${personAtSite('d.site_id', true)}
 WHERE d.review_due IS NOT NULL AND d.review_due <= current_date + 7 AND d.status <> 'veraltet'`;
