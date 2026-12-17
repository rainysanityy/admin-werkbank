/**
 * Dokumentation: Konzepte, Handbücher, Anleitungen in Ordnern – direkt in der Werkbank geschrieben
 * (Editor wie Word, gespeichert als geprüftes JSON; ältere Seiten als Markdown)
 * oder als Datei abgelegt (PDF, Office, Text, Bilder). Jede Änderung ist eine neue, unveränderliche Version.
 * Seite „Dokumentation“ in der Rollenverwaltung (Lesen/Bearbeiten); Löschen nur Admins.
 */
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { normalizeRich, richToWordHtml } from '../richtext.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, conflict, line, likeEscape, notFound, uuid } from '../util.js';

export const MAX_FILE = 25 * 1024 * 1024;
/** Seiten mit eingebetteten Bildern (im Browser verkleinert) */
const MAX_PAGE = 10 * 1024 * 1024;
const pageOpts = { bodyLimit: MAX_PAGE + 64 * 1024 };
const format = z.enum(['markdown', 'richtext']);

/** Erlaubte Dateien: Endung → MIME-Typ und Prüfung der ersten Bytes (kein SVG/HTML – könnte Skripte enthalten). */
const ZIP = (b: Buffer) => b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
const TEXT = (b: Buffer) => !b.subarray(0, 8192).includes(0) && isUtf8(b);
export const FILE_TYPES: Record<string, { mime: string; check: (b: Buffer) => boolean }> = {
  pdf: { mime: 'application/pdf', check: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', check: ZIP },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', check: ZIP },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', check: ZIP },
  odt: { mime: 'application/vnd.oasis.opendocument.text', check: ZIP },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', check: ZIP },
  odp: { mime: 'application/vnd.oasis.opendocument.presentation', check: ZIP },
  vsdx: { mime: 'application/vnd.ms-visio.drawing', check: ZIP },
  txt: { mime: 'text/plain; charset=utf-8', check: TEXT },
  md: { mime: 'text/markdown; charset=utf-8', check: TEXT },
  csv: { mime: 'text/csv; charset=utf-8', check: TEXT },
  png: { mime: 'image/png', check: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  jpg: { mime: 'image/jpeg', check: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  jpeg: { mime: 'image/jpeg', check: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
};
function isUtf8(b: Buffer): boolean { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; } }

export function checkFile(name: string, data: Buffer): { ext: string; mime: string } {
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1]?.toLowerCase() ?? '';
  const t = FILE_TYPES[ext];
  if (!t) throw new HttpError(400, `Dateityp .${ext || '?'} ist nicht erlaubt (erlaubt: ${Object.keys(FILE_TYPES).join(', ')})`, 'doc_type');
  if (!data.length) throw new HttpError(400, 'Die Datei ist leer', 'doc_empty');
  if (data.length > MAX_FILE) throw new HttpError(413, 'Die Datei ist größer als 25 MB', 'doc_too_large');
  if (!t.check(data)) throw new HttpError(400, `Der Inhalt passt nicht zur Endung .${ext}`, 'doc_mismatch');
  return { ext, mime: t.mime };
}

const fileName = z.string().max(400).transform((s) => { try { return decodeURIComponent(s); } catch { return s; } })
  .pipe(line(1, 200)).refine((s) => !/[\\/]/.test(s) && !s.startsWith('.'), 'Ungültiger Dateiname');

/** Einstufung ist Freitext. Abrufe werden protokolliert, sobald sie über „offen“/„intern“ hinausgeht
 *  (z. B. „vertraulich“, „VS-NfD“, „nur Admins“). */
export function needsDownloadAudit(classification: string): boolean {
  const c = classification.trim().toLowerCase();
  return c !== 'offen' && c !== 'öffentlich' && c !== 'intern';
}

const meta = {
  title: line(1, 160),
  folder_id: uuid.nullable().default(null),
  classification: line(1, 60).default('intern'),
  tags: z.array(line(1, 40)).max(20).default([]),
  owner: line(0, 120).default(''),
  review_due: z.iso.date().nullable().default(null),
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
const uploadQuery = z.object({
  title: line(0, 160).default(''), folder_id: uuid.optional(), classification: line(1, 60).default('intern'),
  base_version: z.coerce.number().int().min(1).optional(), comment: line(0, 300).default(''),
});
const folderBody = z.object({ name: line(1, 80), parent_id: uuid.nullable().default(null) }).strict();
const statusBody = z.object({ status: z.enum(['entwurf', 'freigegeben', 'veraltet']) }).strict();

const DOC_COLS = `d.id, d.folder_id, d.kind, d.title, d.classification, d.status, d.tags, d.owner, d.review_due, d.version,
  d.approved_by, d.approved_at, d.created_by, d.created_at, d.updated_by, d.updated_at,
  v.file_name, v.file_mime, v.file_size, v.format, (d.review_due IS NOT NULL AND d.review_due < current_date) AS review_overdue`;
const DOC_FROM = `FROM docs d JOIN doc_versions v ON v.doc_id = d.id AND v.version = d.version`;

export async function docRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_FILE + 1024 }, (_req, body, done) => done(null, body));

  const folderExists = async (id: string | null) => {
    if (!id) return;
    const r = await pool.query('SELECT 1 FROM doc_folders WHERE id = $1', [id]);
    if (!r.rowCount) throw new HttpError(400, 'Ordner existiert nicht', 'folder_unknown');
  };

  app.get('/api/docs', async () => {
    const [folders, docs] = await Promise.all([
      pool.query('SELECT id, parent_id, name, sort_order FROM doc_folders ORDER BY sort_order, lower(name)'),
      pool.query(`SELECT ${DOC_COLS} ${DOC_FROM} ORDER BY lower(d.title)`),
    ]);
    return { folders: folders.rows, docs: docs.rows };
  });

  app.get('/api/docs/search', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const { q } = z.object({ q: line(2, 100) }).parse(req.query);
    const like = `%${likeEscape(q)}%`;
    const { rows } = await pool.query(
      `SELECT ${DOC_COLS}, CASE WHEN coalesce(v.content_text, v.content) ILIKE $1 THEN substr(coalesce(v.content_text, v.content), greatest(1, strpos(lower(coalesce(v.content_text, v.content)), lower($2)) - 60), 180) END AS excerpt
         ${DOC_FROM} WHERE d.title ILIKE $1 OR coalesce(v.content_text, v.content) ILIKE $1 OR v.file_name ILIKE $1 OR array_to_string(d.tags, ' ') ILIKE $1
        ORDER BY (d.title ILIKE $1) DESC, d.updated_at DESC LIMIT 50`, [like, q]);
    return rows;
  });

  app.get('/api/docs/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const d = await pool.query(`SELECT ${DOC_COLS}, v.content ${DOC_FROM} WHERE d.id = $1`, [id]);
    if (!d.rows[0]) throw notFound();
    const versions = await pool.query(
      `SELECT version, comment, created_by, created_at, file_name, file_size, file_sha256, octet_length(content) AS content_size
         FROM doc_versions WHERE doc_id = $1 ORDER BY version DESC`, [id]);
    return { ...d.rows[0], versions: versions.rows };
  });

  app.get('/api/docs/:id/versions/:v', async (req) => {
    const p = z.object({ id: uuid, v: z.coerce.number().int().min(1) }).parse(req.params);
    const { rows } = await pool.query('SELECT version, content, format, file_name, file_size, comment, created_by, created_at FROM doc_versions WHERE doc_id = $1 AND version = $2', [p.id, p.v]);
    if (!rows[0]) throw notFound();
    return rows[0];
  });

  // Datei herunterladen (immer als Anhang, nie im Browser ausgeführt). Abrufe vertraulicher Dokumente werden protokolliert.
  app.get('/api/docs/:id/file', async (req, reply) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const { v } = z.object({ v: z.coerce.number().int().min(1).optional() }).parse(req.query);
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

  app.post('/api/docs', pageOpts, async (req, reply) => {
    const u = mustUser(req);
    const b = createPage.parse(req.body);
    const pc = pageContent(b.content, b.format);
    await folderExists(b.folder_id);
    const client = await pool.connect();
    let id = '';
    try {
      await client.query('BEGIN');
      id = (await client.query<{ id: string }>(
        `INSERT INTO docs (folder_id, kind, title, classification, tags, owner, review_due, created_by, updated_by)
         VALUES ($1,'page',$2,$3,$4,$5,$6,$7,$7) RETURNING id`,
        [b.folder_id, b.title, b.classification, b.tags, b.owner, b.review_due, u.username])).rows[0]!.id;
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
    await folderExists(b.folder_id);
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
                status = CASE WHEN $10 AND status = 'freigegeben' THEN 'entwurf' ELSE status END,
                approved_by = CASE WHEN $10 THEN NULL ELSE approved_by END, approved_at = CASE WHEN $10 THEN NULL ELSE approved_at END
          WHERE id = $1`,
        [id, b.title, b.folder_id, b.classification, b.tags, b.owner, b.review_due, version, u.username, newVersion]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
    await writeAudit(pool, req, { action: 'doc.update', entityType: 'doc', entityId: id, details: { title: b.title, version, newVersion, comment: b.comment } });
    return { version };
  });

  // Datei ablegen: neues Dokument (ohne :id) oder neue Version einer Datei
  const upload = async (req: FastifyRequest, docId: string | null) => {
    const u = mustUser(req);
    const q = uploadQuery.parse(req.query);
    const name = fileName.parse(req.headers['x-filename'] ?? '');
    if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'Bitte die Datei als application/octet-stream senden', 'doc_body');
    const data = req.body;
    const { mime } = checkFile(name, data);
    const sha = createHash('sha256').update(data).digest('hex');
    const client = await pool.connect();
    let id = docId ?? '';
    let version = 1;
    try {
      await client.query('BEGIN');
      if (!docId) {
        await folderExists(q.folder_id ?? null);
        id = (await client.query<{ id: string }>(
          `INSERT INTO docs (folder_id, kind, title, classification, created_by, updated_by) VALUES ($1,'file',$2,$3,$4,$4) RETURNING id`,
          [q.folder_id ?? null, q.title || name.replace(/\.[^.]+$/, ''), q.classification, u.username])).rows[0]!.id;
      } else {
        const cur = (await client.query<{ kind: string; version: number }>('SELECT kind, version FROM docs WHERE id = $1 FOR UPDATE', [docId])).rows[0];
        if (!cur) throw notFound();
        if (cur.kind !== 'file') throw new HttpError(400, 'Nur abgelegte Dateien können durch eine neue Datei ersetzt werden', 'doc_kind');
        if (q.base_version !== undefined && q.base_version !== cur.version) throw conflict();
        version = cur.version + 1;
        await client.query(`UPDATE docs SET version=$2, updated_by=$3, updated_at=now(),
            status = CASE WHEN status = 'freigegeben' THEN 'entwurf' ELSE status END, approved_by = NULL, approved_at = NULL WHERE id = $1`, [docId, version, u.username]);
      }
      await client.query(
        `INSERT INTO doc_versions (doc_id, version, file_name, file_mime, file_size, file_sha256, file_data, comment, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [id, version, name, mime, data.length, sha, data, q.comment || (docId ? 'Neue Datei' : 'Abgelegt'), u.username]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
    await writeAudit(pool, req, { action: docId ? 'doc.update' : 'doc.upload', entityType: 'doc', entityId: id, details: { file: name, size: data.length, sha256: sha, version } });
    return { id, version };
  };
  const uploadOpts = { bodyLimit: MAX_FILE + 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };
  app.post('/api/docs/upload', uploadOpts, async (req, reply) => { reply.code(201); return upload(req, null); });
  app.post('/api/docs/:id/upload', uploadOpts, async (req) => upload(req, uuid.parse((req.params as { id: string }).id)));

  app.post('/api/docs/:id/status', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const b = statusBody.parse(req.body);
    const { rows } = await pool.query<{ title: string; version: number }>(
      `UPDATE docs SET status = $2, approved_by = CASE WHEN $2 = 'freigegeben' THEN $3 ELSE NULL END,
              approved_at = CASE WHEN $2 = 'freigegeben' THEN now() ELSE NULL END, updated_at = now(), updated_by = $3
        WHERE id = $1 RETURNING title, version`, [id, b.status, u.username]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'doc.status', entityType: 'doc', entityId: id, details: { title: rows[0].title, status: b.status, version: rows[0].version } });
    return { ok: true };
  });

  app.delete('/api/docs/:id', { preHandler: requireAdmin }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const { rows } = await pool.query<{ title: string; version: number }>('DELETE FROM docs WHERE id = $1 RETURNING title, version', [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'doc.delete', entityType: 'doc', entityId: id, details: rows[0] });
    return { ok: true };
  });

  // Ordner
  app.post('/api/docs/folders', async (req, reply) => {
    const u = mustUser(req);
    const b = folderBody.parse(req.body);
    await folderExists(b.parent_id);
    try {
      const { rows } = await pool.query<{ id: string }>('INSERT INTO doc_folders (parent_id, name, created_by) VALUES ($1,$2,$3) RETURNING id', [b.parent_id, b.name, u.username]);
      await writeAudit(pool, req, { action: 'doc.folder.create', entityType: 'doc', entityId: rows[0]!.id, details: { name: b.name } });
      reply.code(201);
      return rows[0];
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'Einen Ordner mit diesem Namen gibt es hier schon', 'folder_exists');
      throw e;
    }
  });

  app.put('/api/docs/folders/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = folderBody.parse(req.body);
    await folderExists(b.parent_id);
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

  app.delete('/api/docs/folders/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const used = await pool.query('SELECT 1 FROM docs WHERE folder_id = $1 UNION ALL SELECT 1 FROM doc_folders WHERE parent_id = $1 LIMIT 1', [id]);
    if (used.rowCount) throw new HttpError(409, 'Der Ordner ist nicht leer', 'folder_not_empty');
    const { rows } = await pool.query<{ name: string }>('DELETE FROM doc_folders WHERE id = $1 RETURNING name', [id]);
    if (!rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'doc.folder.delete', entityType: 'doc', entityId: id, details: rows[0] });
    return { ok: true };
  });
}

/** Hinweis: Überprüfung fällig (Wiedervorlage), höchstens einmal pro Woche je Dokument. */
export const DOC_REVIEW_SQL = `SELECT id, title, review_due FROM docs WHERE review_due IS NOT NULL AND review_due <= current_date AND status <> 'veraltet'`;
