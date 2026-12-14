/**
 * Hashkette des Protokolls prüfen und signierte Checkpoints schreiben.
 *
 * Jede Zeile in audit_log trägt prev_hash (Hash des Vorgängers) und row_hash = SHA-256 über die kanonische Form
 * (Trigger in migrations/001 + 010). Die Prüfung rechnet jeden Hash nach und folgt den Verweisen:
 *  - inhalt:   ein Eintrag wurde nachträglich geändert (Hash passt nicht zum Inhalt)
 *  - lücke:    Vorgänger fehlt und ist kein bekannter Anfang (GENESIS oder Aufbewahrungs-Anker) → gelöscht
 *  - gabel:    zwei Einträge verweisen auf denselben Vorgänger → eingeschoben/ersetzt
 *  - checkpoint: signierter Kopf passt nicht mehr (z. B. Ende abgeschnitten oder Kette komplett neu berechnet)
 * Dieselbe Logik steckt offline in scripts/verify-audit.mjs (prüft einen Export ohne Datenbank-Zugang).
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DbClient } from './db.js';

export interface ChainRow {
  id: string; chain_v: number; prev_hash: string | null; row_hash: string | null;
  ts_v2: string; request_id: string | null; actor_sub: string | null; actor_name: string | null;
  action: string; entity_type: string; entity_id: string | null; outcome: string; client_ip: string | null; details: string;
}
export interface Anchor { id: string; kind: 'retention' | 'checkpoint'; last_id: string; last_hash: string; entries: string; signed_at: string | null; mac: string | null; key_id: string | null }
export interface ChainProblem { id: string | null; kind: 'inhalt' | 'luecke' | 'gabel' | 'kopf' | 'checkpoint'; text: string }
export interface ChainResult {
  ok: boolean; entries: number; v1: number; v2: number;
  start: 'GENESIS' | 'aufbewahrung' | null; head: { id: string; hash: string } | null;
  problems: ChainProblem[];
  checkpoints: { total: number; signed: number; verified: number; failed: number; last: { at: string; id: string } | null; keyLoaded: boolean };
}
export interface AuditKey { id: string; key: Buffer }

const field = (v: string | null) => (v === null ? '-;' : `${Buffer.byteLength(v, 'utf8')}:${v};`);
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** Kanonische Form einer Zeile (v1 = Format aus 001, v2 = alle Felder, siehe 010) */
/** v1 hashte (ts AT TIME ZONE 'UTC')::text mit DateStyle ISO: "YYYY-MM-DD HH:MM:SS[.ffffff ohne Endnullen]" */
export function tsV1(tsV2: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})\.(\d{6})Z$/.exec(tsV2);
  if (!m) return tsV2;
  const frac = m[3]!.replace(/0+$/, '');
  return `${m[1]} ${m[2]}${frac ? `.${frac}` : ''}`;
}

export function canonical(r: ChainRow): string {
  if (r.chain_v === 1) {
    return [r.prev_hash ?? '', tsV1(r.ts_v2), r.actor_sub ?? '', r.action, r.entity_type, r.entity_id ?? '', r.outcome, r.details].join('|');
  }
  return [ 'werkbank-audit-v2', r.prev_hash, r.id, r.ts_v2, r.request_id, r.actor_sub, r.actor_name, r.action, r.entity_type,
    r.entity_id, r.outcome, r.client_ip, r.details ].map(field).join('');
}
export const rowHash = (r: ChainRow) => sha(canonical(r));

export function checkpointMessage(a: { last_id: string; last_hash: string; entries: string; signed_at: string }): string {
  return `werkbank-audit-checkpoint|v1|${a.last_id}|${a.last_hash}|${a.entries}|${a.signed_at}`;
}
export function checkpointMac(key: Buffer, a: { last_id: string; last_hash: string; entries: string; signed_at: string }): string {
  return createHmac('sha256', key).update(checkpointMessage(a), 'utf8').digest('hex');
}

/** Schlüsseldatei "id:base64(32 Byte)" (wie der Tresor-Schlüssel, aber eigener Schlüssel). Fehlt sie: null. */
export function loadAuditKey(file: string | undefined): AuditKey | null {
  if (!file) return null;
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch { return null; }
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  const m = line ? /^([a-z0-9-]{1,32}):([A-Za-z0-9+/=]{40,})$/.exec(line) : null;
  if (!m) return null;
  const key = Buffer.from(m[2]!, 'base64');
  return key.length >= 32 ? { id: m[1]!, key } : null;
}

/** Reine Prüfung (ohne Datenbank) – auch für Tests und den Offline-Prüfer */
export function verifyRows(rows: ChainRow[], anchors: Anchor[], key: AuditKey | null): ChainResult {
  const problems: ChainProblem[] = [];
  const byHash = new Map<string, ChainRow>();
  const byId = new Map<string, ChainRow>();
  const children = new Map<string, ChainRow[]>();
  let v1 = 0;
  for (const r of rows) {
    if (r.chain_v === 1) v1++;
    byId.set(r.id, r);
    if (!r.row_hash || rowHash(r) !== r.row_hash) problems.push({ id: r.id, kind: 'inhalt', text: `Eintrag ${r.id}: Inhalt passt nicht zum gespeicherten Hash (nachträglich geändert)` });
    if (r.row_hash) byHash.set(r.row_hash, r);
    const p = r.prev_hash ?? '';
    children.set(p, [...(children.get(p) ?? []), r]);
  }
  const retentionHashes = new Set(anchors.filter((a) => a.kind === 'retention').map((a) => a.last_hash));
  let start: ChainResult['start'] = null;
  for (const [prev, kids] of children) {
    if (kids.length > 1) problems.push({ id: kids[1]!.id, kind: 'gabel', text: `Einträge ${kids.map((k) => k.id).join(', ')} verweisen auf denselben Vorgänger` });
    if (byHash.has(prev)) continue;
    if (prev === 'GENESIS') start = start ?? 'GENESIS';
    else if (retentionHashes.has(prev)) start = start ?? 'aufbewahrung';
    else problems.push({ id: kids[0]!.id, kind: 'luecke', text: `Vor Eintrag ${kids[0]!.id} fehlt der Vorgänger (gelöscht?)` });
  }
  const roots = [...children.keys()].filter((p) => !byHash.has(p));
  if (rows.length && roots.length > 1 && !problems.some((p) => p.kind === 'luecke')) {
    problems.push({ id: null, kind: 'luecke', text: `Die Kette hat ${roots.length} Anfänge statt einem` });
  }
  // Kopf: der Eintrag, auf den niemand verweist
  const heads = rows.filter((r) => r.row_hash && !children.has(r.row_hash));
  const maxId = rows.reduce<ChainRow | null>((m, r) => (!m || BigInt(r.id) > BigInt(m.id) ? r : m), null);
  if (rows.length && heads.length !== 1) problems.push({ id: null, kind: 'kopf', text: `Die Kette hat ${heads.length} Enden statt einem` });
  const v2Head = heads.length === 1 ? heads[0]! : maxId;

  // Checkpoints: signierter Kopf muss weiter in der Kette stehen (oder durch Aufbewahrung gelöscht sein)
  const retentionMax = anchors.filter((a) => a.kind === 'retention').reduce((m, a) => (BigInt(a.last_id) > m ? BigInt(a.last_id) : m), 0n);
  const cps = anchors.filter((a) => a.kind === 'checkpoint');
  let signed = 0, verified = 0, failed = 0;
  for (const c of cps) {
    if (c.mac && c.signed_at) signed++;
    let bad: string | null = null;
    if (key && c.mac && c.signed_at) {
      if (c.key_id !== key.id) bad = `Checkpoint ${c.id}: mit anderem Schlüssel (${c.key_id}) signiert`;
      else {
        const want = Buffer.from(checkpointMac(key.key, { ...c, signed_at: c.signed_at }), 'hex');
        if (!timingSafeEqual(want, Buffer.from(c.mac, 'hex'))) bad = `Checkpoint ${c.id}: Signatur ungültig (gefälscht?)`;
      }
    }
    const row = byId.get(c.last_id);
    if (!bad) {
      if (row && row.row_hash !== c.last_hash) bad = `Checkpoint ${c.id}: Eintrag ${c.last_id} hat heute einen anderen Hash (Kette neu berechnet?)`;
      else if (!row && BigInt(c.last_id) > retentionMax) bad = `Checkpoint ${c.id}: Eintrag ${c.last_id} fehlt (Ende abgeschnitten?)`;
    }
    if (bad) { failed++; problems.push({ id: c.last_id, kind: 'checkpoint', text: bad }); }
    else if (key && c.mac) verified++;
  }
  const last = cps.at(-1);
  return {
    ok: problems.length === 0, entries: rows.length, v1, v2: rows.length - v1, start: rows.length ? start : null,
    head: v2Head?.row_hash ? { id: v2Head.id, hash: v2Head.row_hash } : null,
    problems: problems.slice(0, 50),
    checkpoints: { total: cps.length, signed, verified, failed, last: last ? { at: last.signed_at ?? '', id: last.last_id } : null, keyLoaded: !!key },
  };
}

/** Spalten in genau der Textform, die die Trigger hashen */
// Achtung: "id" ist hier Text – ORDER BY daher immer mit Tabellennamen (sonst Textsortierung)
export const CHAIN_SELECT = `id::text, chain_v, prev_hash, row_hash,
  to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ts_v2,
  request_id, actor_sub, actor_name, action, entity_type, entity_id, outcome, client_ip::text AS client_ip, details::text AS details`;

export async function loadChain(db: DbClient): Promise<{ rows: ChainRow[]; anchors: Anchor[] }> {
  const rows: ChainRow[] = [];
  let after = '0';
  for (;;) {
    const page = await db.query<ChainRow>(`SELECT ${CHAIN_SELECT} FROM audit_log WHERE audit_log.id > $1 ORDER BY audit_log.id LIMIT 5000`, [after]);
    rows.push(...page.rows);
    if (page.rows.length < 5000) break;
    after = page.rows.at(-1)!.id;
  }
  const anchors = (await db.query<Anchor>(`SELECT id::text, kind, last_id::text, last_hash, entries::text, signed_at, mac, key_id FROM audit_anchor ORDER BY audit_anchor.id`)).rows;
  return { rows, anchors };
}

export async function verifyChain(db: DbClient, key: AuditKey | null): Promise<ChainResult> {
  const { rows, anchors } = await loadChain(db);
  return verifyRows(rows, anchors, key);
}

/** Signierten Checkpoint auf den aktuellen Kopf setzen (nur wenn sich seit dem letzten etwas geändert hat). */
export async function writeCheckpoint(db: DbClient, key: AuditKey | null): Promise<{ id: string; hash: string } | null> {
  if (!key) return null;
  const head = (await db.query<{ id: string; row_hash: string; n: string }>(
    `SELECT id::text, row_hash, (SELECT count(*) FROM audit_log)::text AS n FROM audit_log ORDER BY audit_log.id DESC LIMIT 1`)).rows[0];
  if (!head) return null;
  const last = (await db.query<{ last_id: string }>(`SELECT last_id::text FROM audit_anchor WHERE kind = 'checkpoint' ORDER BY id DESC LIMIT 1`)).rows[0];
  if (last?.last_id === head.id) return null;
  const a = { last_id: head.id, last_hash: head.row_hash, entries: head.n, signed_at: new Date().toISOString() };
  await db.query(`INSERT INTO audit_anchor (kind, last_id, last_hash, entries, signed_at, mac, key_id) VALUES ('checkpoint',$1,$2,$3,$4,$5,$6)`,
    [a.last_id, a.last_hash, a.entries, a.signed_at, checkpointMac(key.key, a), key.id]);
  return { id: head.id, hash: head.row_hash };
}
