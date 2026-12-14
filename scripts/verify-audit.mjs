#!/usr/bin/env node
// =============================================================================
// Protokoll der Admin-Werkbank offline prüfen (ohne Datenbank, ohne Abhängigkeiten)
//
//   node scripts/verify-audit.mjs werkbank-protokoll-….jsonl [--key secrets/werkbank_audit_key]
//
// Der Export (Protokoll → Exportieren) enthält jeden Eintrag in genau der Textform, die gehasht wurde,
// und die Ankerpunkte (Aufbewahrung, signierte Checkpoints). Das Skript rechnet jeden SHA-256 nach,
// folgt den Verweisen prev_hash → row_hash und prüft – mit --key – die HMAC-Signaturen der Checkpoints.
// Dieselbe Logik wie backend/src/auditChain.ts. Exit-Code 0 = intakt, 1 = Abweichungen, 2 = Bedienfehler.
// =============================================================================
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--key');
const keyFile = args.includes('--key') ? args[args.indexOf('--key') + 1] : undefined;
if (!file) { console.error('Aufruf: node scripts/verify-audit.mjs <export.jsonl> [--key <schlüsseldatei>]'); process.exit(2); }

const field = (v) => (v === null || v === undefined ? '-;' : `${Buffer.byteLength(v, 'utf8')}:${v};`);
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const tsV1 = (t) => {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})\.(\d{6})Z$/.exec(t);
  if (!m) return t;
  const f = m[3].replace(/0+$/, '');
  return `${m[1]} ${m[2]}${f ? `.${f}` : ''}`;
};
const canonical = (r) => (r.chain_v === 1
  ? [r.prev_hash ?? '', tsV1(r.ts_v2), r.actor_sub ?? '', r.action, r.entity_type, r.entity_id ?? '', r.outcome, r.details].join('|')
  : ['werkbank-audit-v2', r.prev_hash, r.id, r.ts_v2, r.request_id, r.actor_sub, r.actor_name, r.action, r.entity_type,
    r.entity_id, r.outcome, r.client_ip, r.details].map(field).join(''));

let key = null;
if (keyFile) {
  const line = readFileSync(keyFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  const m = line && /^([a-z0-9-]{1,32}):([A-Za-z0-9+/=]{40,})$/.exec(line);
  if (!m) { console.error('Schlüsseldatei: Format "id:base64" erwartet'); process.exit(2); }
  key = { id: m[1], key: Buffer.from(m[2], 'base64') };
}

const rows = [];
const anchors = [];
let meta = null;
for (const [i, line] of readFileSync(file, 'utf8').split('\n').entries()) {
  if (!line.trim()) continue;
  let o;
  try { o = JSON.parse(line); } catch { console.error(`Zeile ${i + 1}: kein JSON`); process.exit(2); }
  if (o.type === 'meta') meta = o;
  else if (o.type === 'anchor') anchors.push(o);
  else if (o.type === 'entry') rows.push(o);
}
if (meta?.format !== 'werkbank-audit-export') { console.error('Keine Export-Datei der Werkbank'); process.exit(2); }

const problems = [];
const byHash = new Map(); const byId = new Map(); const children = new Map();
for (const r of rows) {
  byId.set(r.id, r);
  if (!r.row_hash || sha(canonical(r)) !== r.row_hash) problems.push(`Eintrag ${r.id}: Inhalt passt nicht zum Hash (geändert)`);
  // details muss gültiges JSON sein (die Anzeige nutzt den geparsten Wert)
  try { JSON.parse(r.details); } catch { problems.push(`Eintrag ${r.id}: details ist kein JSON`); }
  if (r.row_hash) byHash.set(r.row_hash, r);
  const p = r.prev_hash ?? '';
  children.set(p, [...(children.get(p) ?? []), r]);
}
const retention = new Set(anchors.filter((a) => a.kind === 'retention').map((a) => a.last_hash));
let starts = 0;
for (const [prev, kids] of children) {
  if (kids.length > 1) problems.push(`Einträge ${kids.map((k) => k.id).join(', ')} verweisen auf denselben Vorgänger (Gabel)`);
  if (byHash.has(prev)) continue;
  starts++;
  if (prev !== 'GENESIS' && !retention.has(prev)) problems.push(`Vor Eintrag ${kids[0].id} fehlt der Vorgänger (gelöscht?)`);
}
if (starts > 1) problems.push(`Die Kette hat ${starts} Anfänge statt einem`);
const heads = rows.filter((r) => r.row_hash && !children.has(r.row_hash));
if (rows.length && heads.length !== 1) problems.push(`Die Kette hat ${heads.length} Enden statt einem`);

const retentionMax = anchors.filter((a) => a.kind === 'retention').reduce((m, a) => (BigInt(a.last_id) > m ? BigInt(a.last_id) : m), 0n);
let verified = 0;
for (const c of anchors.filter((a) => a.kind === 'checkpoint')) {
  if (key && c.mac && c.signed_at) {
    const want = createHmac('sha256', key.key).update(`werkbank-audit-checkpoint|v1|${c.last_id}|${c.last_hash}|${c.entries}|${c.signed_at}`, 'utf8').digest();
    if (c.key_id !== key.id) { problems.push(`Checkpoint ${c.id}: anderer Schlüssel (${c.key_id})`); continue; }
    if (!timingSafeEqual(want, Buffer.from(c.mac, 'hex'))) { problems.push(`Checkpoint ${c.id}: Signatur ungültig`); continue; }
  }
  const row = byId.get(c.last_id);
  if (row && row.row_hash !== c.last_hash) problems.push(`Checkpoint ${c.id}: Eintrag ${c.last_id} hat einen anderen Hash`);
  else if (!row && BigInt(c.last_id) > retentionMax) problems.push(`Checkpoint ${c.id}: Eintrag ${c.last_id} fehlt (Ende abgeschnitten?)`);
  else if (key) verified++;
}

const head = heads[0];
console.log(`Export vom ${meta.exportedAt} (Werkbank ${meta.app}): ${rows.length} Einträge, ${anchors.length} Ankerpunkte`);
if (head) console.log(`Kopf der Kette: Eintrag ${head.id}, Hash ${head.row_hash}`);
console.log(key ? `Checkpoints mit gültiger Signatur: ${verified}` : 'Checkpoints: Signatur nicht geprüft (--key fehlt)');
if (problems.length) {
  console.log(`\n✗ ${problems.length} Abweichung(en):`);
  for (const p of problems.slice(0, 100)) console.log(`  - ${p}`);
  process.exit(1);
}
console.log('\n✓ Hashkette intakt');
