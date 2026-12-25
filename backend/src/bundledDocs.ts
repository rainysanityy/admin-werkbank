/**
 * Mitgelieferte Dokumentation (Benutzerhandbuch, Installationsanleitung, Informationssicherheits-, Datenschutz-,
 * Betriebs-, Krypto-, Rollen- und Berechtigungskonzept): Quelle ist docs/src/*.md im Repository, das Image
 * enthält sie unter BUNDLED_DOCS_DIR (dazu pdf/ mit den gebauten PDFs).
 *
 * Beim Start legt das Backend den Ordner „Werkbank-Dokumentation“ an und spielt jede Datei als Seite ein.
 * Ändert sich eine Fassung mit einem Update, entsteht eine neue Version (ältere bleiben in der Historie).
 * Änderungen in der Werkbank bleiben bis zur nächsten geänderten Fassung stehen; Verschieben in einen
 * anderen Ordner bleibt erhalten. Ein gelöschtes Dokument wird beim nächsten Start wieder angelegt.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';

export const BUNDLED_FOLDER = { key: 'werkbank-doku', name: 'Werkbank-Dokumentation' };
export const BUNDLED_USER = 'werkbank';
export const BUNDLED_APPROVER = 'Werkbank (mitgeliefert)';

export interface BundledDoc {
  /** Name ohne Nummer, z. B. „Betriebskonzept“ – zugleich Name der PDF-Datei */
  key: string;
  order: number;
  title: string;
  classification: string;
  tags: string[];
  /** Fassung laut Kopf der Datei, z. B. „1.2 (Dezember 2026)“ */
  edition: string;
  content: string;
  sha: string;
}

const LABEL: Record<string, string> = { tip: 'Tipp', note: 'Hinweis', warning: 'Achtung', important: 'Wichtig', caution: 'Vorsicht', info: 'Info' };

function frontMatter(src: string): { meta: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(src);
  if (!m) return { meta: {}, body: src };
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]!] = kv[2]!.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  }
  return { meta, body: src.slice(m[0].length) };
}

/** Einstufung aus dem Dokumentkopf: „Vertraulich – nur …“ → vertraulich, sonst intern */
export function classify(raw: string | undefined): string {
  const c = (raw ?? '').toLowerCase();
  if (c.startsWith('vertraulich')) return 'vertraulich';
  if (c.startsWith('offen') || c.startsWith('öffentlich')) return 'offen';
  return 'intern';
}

/**
 * Pandoc-Markdown → Markdown, das die Werkbank darstellt: Kopf entfernt, Hinweisboxen (::: tip) als Zitat,
 * Bilder als Verweis aufs PDF (Abbildungen sind nur dort enthalten), Attribute an Überschriften entfernt.
 */
export function toWerkbankMarkdown(body: string): string {
  const out: string[] = [];
  let inCode = false;
  let box: string | null = null;
  let boxFirst = false;
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    let line = raw;
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    if (!inCode) {
      const open = /^:::+\s*\{?\.?([A-Za-z-]+)\}?\s*$/.exec(line);
      if (open && box === null) { box = LABEL[open[1]!.toLowerCase()] ?? open[1]!; boxFirst = true; continue; }
      if (/^:::+\s*$/.test(line) && box !== null) { box = null; continue; }
      // Zeile nur aus Bildern (auch mehrere nebeneinander) → Verweis aufs PDF
      if (/^\s*(!\[[^\]]*\]\([^)]*\)(\{[^}]*\})?\s*)+$/.test(line)) {
        const caps = [...line.matchAll(/!\[([^\]]*)\]/g)].map((m) => m[1]!.trim()).filter(Boolean);
        line = `*${caps.length > 1 ? 'Abbildungen' : 'Abbildung'}${caps.length ? `: ${caps.join(', ')}` : ''} (im PDF enthalten)*`;
      }
      if (/^#{1,6}\s/.test(line)) line = line.replace(/\s*\{[^}]*\}\s*$/, '');
    }
    if (box !== null) {
      if (boxFirst && line.trim()) { line = `**${box}:** ${line.trim()}`; boxFirst = false; }
      out.push(line.trim() ? `> ${line}` : '>');
      continue;
    }
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function loadBundledDocs(dir: string): BundledDoc[] {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => /^\d{2}-[A-Za-z0-9-]+\.md$/.test(f)).sort();
  return files.map((f) => {
    const { meta, body } = frontMatter(readFileSync(join(dir, f), 'utf8'));
    const key = f.replace(/^\d{2}-/, '').replace(/\.md$/, '');
    const title = (meta.title || key.replace(/-/g, ' ')).slice(0, 160);
    const edition = [meta.version ? `Fassung ${meta.version}` : '', meta.date ?? ''].filter(Boolean).join(', ');
    const head = [meta.subtitle ? `*${meta.subtitle}*` : '', [edition, meta.classification ? `Einstufung: ${meta.classification}` : ''].filter(Boolean).join(' · ')]
      .filter(Boolean).join('\n\n');
    const content = `${head ? `${head}\n\n` : ''}${toWerkbankMarkdown(body)}`;
    const isConcept = /konzept/i.test(key);
    return {
      key, order: Number(f.slice(0, 2)), title, classification: classify(meta.classification),
      tags: ['Werkbank', isConcept ? 'Konzept' : 'Anleitung'], edition, content,
      sha: createHash('sha256').update(content).digest('hex'),
    };
  });
}

export interface SyncResult { created: string[]; updated: string[]; unchanged: number }

/** Spielt die mitgelieferten Dokumente ein bzw. aktualisiert sie (idempotent, mehrfach startfest). */
export async function syncBundledDocs(pool: pg.Pool, docs: BundledDoc[]): Promise<SyncResult> {
  const res: SyncResult = { created: [], updated: [], unchanged: 0 };
  if (!docs.length) return res;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // nur ein Backend-Prozess gleichzeitig
    await client.query("SELECT pg_advisory_xact_lock(hashtext('werkbank.bundled_docs'))");
    let folderId = (await client.query<{ id: string }>('SELECT id FROM doc_folders WHERE system_key = $1', [BUNDLED_FOLDER.key])).rows[0]?.id;
    if (!folderId) {
      // gleichnamigen Ordner von Hand übernehmen, sonst neu anlegen
      folderId = (await client.query<{ id: string }>(
        `UPDATE doc_folders SET system_key = $1 WHERE parent_id IS NULL AND lower(name) = lower($2) AND system_key IS NULL AND site_id = main_site() RETURNING id`,
        [BUNDLED_FOLDER.key, BUNDLED_FOLDER.name])).rows[0]?.id;
      folderId ??= (await client.query<{ id: string }>(
        `INSERT INTO doc_folders (parent_id, name, sort_order, created_by, system_key) VALUES (NULL, $1, -1, $2, $3) RETURNING id`,
        [BUNDLED_FOLDER.name, BUNDLED_USER, BUNDLED_FOLDER.key])).rows[0]!.id;
    }
    for (const d of docs) {
      const cur = (await client.query<{ id: string; version: number; system_sha: string | null }>(
        'SELECT id, version, system_sha FROM docs WHERE system_key = $1 FOR UPDATE', [d.key])).rows[0];
      const comment = `Mitgeliefert${d.edition ? `: ${d.edition}` : ''}`.slice(0, 300);
      if (!cur) {
        const id = (await client.query<{ id: string }>(
          `INSERT INTO docs (folder_id, kind, title, classification, status, tags, owner, version, approved_by, approved_at, created_by, updated_by, system_key, system_sha, site_id)
           VALUES ($1,'page',$2,$3,'freigegeben',$4,'',1,$5,now(),$6,$6,$7,$8,(SELECT site_id FROM doc_folders WHERE id = $1)) RETURNING id`,
          [folderId, d.title, d.classification, d.tags, BUNDLED_APPROVER, BUNDLED_USER, d.key, d.sha])).rows[0]!.id;
        await client.query(`INSERT INTO doc_versions (doc_id, version, content, format, comment, created_by) VALUES ($1, 1, $2, 'markdown', $3, $4)`,
          [id, d.content, comment, BUNDLED_USER]);
        res.created.push(d.title);
        continue;
      }
      if (cur.system_sha === d.sha) { res.unchanged++; continue; }
      const v = cur.version + 1;
      await client.query(`INSERT INTO doc_versions (doc_id, version, content, format, comment, created_by) VALUES ($1, $2, $3, 'markdown', $4, $5)`,
        [cur.id, v, d.content, comment, BUNDLED_USER]);
      await client.query(
        `UPDATE docs SET title = $2, classification = $3, version = $4, system_sha = $5, status = 'freigegeben', approved_by = $6, approved_at = now(),
                updated_by = $7, updated_at = now() WHERE id = $1`,
        [cur.id, d.title, d.classification, v, d.sha, BUNDLED_APPROVER, BUNDLED_USER]);
      res.updated.push(d.title);
    }
    if (res.created.length || res.updated.length) {
      await client.query(`INSERT INTO audit_log (action, entity_type, entity_id, details) VALUES ('doc.bundled.sync', 'doc', $1, $2)`,
        [folderId, JSON.stringify({ created: res.created, updated: res.updated })]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
  return res;
}

/** Pfad der mitgelieferten PDF-Datei zu einem Dokument (oder null) */
export function bundledPdfPath(dir: string, key: string | null): string | null {
  if (!key || !/^[A-Za-z0-9-]{1,80}$/.test(key)) return null;
  const p = join(dir, 'pdf', `${key}.pdf`);
  return existsSync(p) ? p : null;
}
