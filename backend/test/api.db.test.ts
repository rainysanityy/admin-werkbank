/**
 * API-Tests der Aufgaben gegen eine echte PostgreSQL (nach den Migrationen).
 * Läuft nur mit TEST_DB_HOST (CI-Job „Datenbank“); sonst übersprungen.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import { allSites } from './siteHelper.js';
import { mkdtempSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { taskDueNotices } from '../src/routes/tasks.js';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const HOST = process.env.TEST_DB_HOST;
// Hostname passend zu den PKCS#12-Testdateien (test/fixtures)
const ORIGIN = 'https://portal.firma.de';
const TLS_DIR = mkdtempSync(join(tmpdir(), 'wb-tls-'));
const AUDIT_KEY = { id: 'a20261214', key: Buffer.alloc(32, 7) };

describe.skipIf(!HOST)('API gegen PostgreSQL: Aufgaben, TLS-Zertifikat, Protokoll-Hashkette', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const token = (sub: string, name: string, roles = ['werkbank-admin']) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: sub, name, realm_access: { roles }, amr: ['pwd', 'otp'], sid: `s-${sub}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${sub}`)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (who: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, roles?: string[]) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(who, `${who[0]!.toUpperCase()}${who.slice(1)} Admin`, roles)}`, origin: ORIGIN } });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, 'sub-anna', 'sub-ben', 'sub-lea', 'sub-udo', 'sub-uhd');
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, auditKey: AUDIT_KEY, tls: { dir: TLS_DIR, proxyAddr: '127.0.0.1:1' },
      vaultCrypto: createVaultCrypto(null, null, null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', requireMfa: true },
    });
    // Beide Admins einmal anmelden (werkbank_people wird asynchron befüllt)
    await call('anna', 'GET', '/api/me');
    await call('ben', 'GET', '/api/me');
    await new Promise((r) => setTimeout(r, 300));
  });
  afterAll(async () => { await app?.close(); await pool?.end(); });

  it('UHD darf keine Aufgaben sehen', async () => {
    const r = await call('uhd', 'GET', '/api/tasks', undefined, ['werkbank-uhd']);
    expect(r.status).toBe(403);
  });

  it('anlegen, zuweisen, kommentieren, verschieben, Verlauf, Glocke', async () => {
    const people = await call('anna', 'GET', '/api/tasks/people');
    const ben = people.body.find((p: { username: string }) => p.username === 'ben');
    expect(ben).toBeTruthy();

    const created = await call('anna', 'POST', '/api/tasks', {
      title: 'Backup-Server prüfen\u0007', priority: 'high', assignee_subs: [ben.sub], labels: ['Backup', 'backup', 'RZ 2'],
      checklist: ['Borg-Log lesen', 'Platten prüfen'], due_date: '2026-12-20',
    });
    expect(created.status).toBe(201);
    const t = created.body;
    expect(t.title).toBe('Backup-Server prüfen');
    expect(t.labels).toEqual(['Backup', 'RZ 2']);
    expect(t.checklist_total).toBe(2);
    expect(t.assignees).toEqual([{ sub: ben.sub, name: 'Ben Admin' }]);

    // Ben bekommt eine Benachrichtigung
    const bell = await call('ben', 'GET', '/api/notifications');
    expect(bell.body.items.some((n: { kind: string; link: string }) => n.kind === 'task.assigned' && n.link === `/aufgaben?id=${t.id}`)).toBe(true);

    // Unbekannte Zuständige werden abgewiesen
    expect((await call('anna', 'POST', '/api/tasks', { title: 'x', assignee_subs: ['gibt-es-nicht'] })).status).toBe(400);

    // Ändern mit veralteter Version → 409
    const upd = await call('anna', 'PUT', `/api/tasks/${t.id}`, { ...t, status: 'progress', description: 'Neu', version: t.version });
    expect(upd.status).toBe(200);
    expect(upd.body.version).toBe(t.version + 1);
    expect((await call('anna', 'PUT', `/api/tasks/${t.id}`, { ...t, version: t.version })).status).toBe(409);

    // Kommentar von Ben → Anna (Erstellerin) wird benachrichtigt
    expect((await call('ben', 'POST', `/api/tasks/${t.id}/comments`, { body: 'Platte 3 meldet SMART-Fehler' })).status).toBe(201);
    const annaBell = await call('anna', 'GET', '/api/notifications');
    expect(annaBell.body.items.some((n: { kind: string }) => n.kind === 'task.comment')).toBe(true);

    // Checkliste abhaken
    const detail = await call('ben', 'GET', `/api/tasks/${t.id}`);
    const item = detail.body.checklist[0];
    const tick = await call('ben', 'PUT', `/api/tasks/${t.id}/checklist/${item.id}`, { done: true });
    expect(tick.body.done).toBe(true);
    expect(tick.body.done_by).toBe('Ben Admin');

    // Zweite Aufgabe und Board-Reihenfolge
    const t2 = (await call('anna', 'POST', '/api/tasks', { title: 'Zertifikat Intranet erneuern', status: 'progress' })).body;
    const mv = await call('anna', 'POST', `/api/tasks/${t2.id}/move`, { status: 'progress', before: null });
    expect(mv.status).toBe(200);
    const mv2 = await call('anna', 'POST', `/api/tasks/${t2.id}/move`, { status: 'progress', before: t.id });
    expect(mv2.body.sort_order).toBeLessThan(upd.body.sort_order);
    const done = await call('anna', 'POST', `/api/tasks/${t2.id}/move`, { status: 'done', before: null });
    expect(done.body.done_at).toBeTruthy();

    // Verlauf enthält Status- und Beschreibungsänderung (ohne Inhalt)
    const d2 = await call('anna', 'GET', `/api/tasks/${t.id}`);
    const fields = d2.body.activity.map((a: { field: string }) => a.field);
    expect(fields).toEqual(expect.arrayContaining(['created', 'status', 'description']));
    expect(d2.body.activity.find((a: { field: string }) => a.field === 'description').new_value).toBe('');
    expect(d2.body.comments).toHaveLength(1);

    // Filter und Suche
    expect((await call('ben', 'GET', '/api/tasks?assignee=me')).body.map((x: { id: string }) => x.id)).toEqual([t.id]);
    expect((await call('anna', 'GET', `/api/tasks?q=%23${t.number}`)).body).toHaveLength(1);
    expect((await call('anna', 'GET', '/api/tasks?label=rz%202')).body).toHaveLength(1);
    expect((await call('anna', 'GET', '/api/tasks?q=100%25')).status).toBe(200);

    // Startseite
    const home = await call('ben', 'GET', '/api/home');
    expect(home.body.tasks.mine).toBe(1);
    expect(home.body.tasks.items[0].id).toBe(t.id);

    // Fälligkeiten
    await pool.query("UPDATE werkbank.tasks SET due_date = current_date - 3 WHERE id = $1", [t.id]);
    expect(await taskDueNotices(pool)).toBeGreaterThanOrEqual(1);
    await taskDueNotices(pool); // doppelt → keine zweite Meldung
    const due = await pool.query("SELECT count(*)::int AS n FROM werkbank.notifications WHERE kind = 'task.due' AND link = $1", [`/aufgaben?id=${t.id}`]);
    expect(due.rows[0].n).toBe(1);

    // Kommentare und Verlauf sind append-only
    await expect(pool.query('DELETE FROM werkbank.task_comments')).rejects.toThrow();
    await expect(pool.query("UPDATE werkbank.task_activity SET actor_name = 'x'")).rejects.toThrow();

    // Löschen nimmt Kommentare/Verlauf mit und steht im Protokoll
    expect((await call('anna', 'DELETE', `/api/tasks/${t.id}`)).status).toBe(200);
    expect((await call('anna', 'GET', `/api/tasks/${t.id}`)).status).toBe(404);
    const audit = await pool.query("SELECT action FROM werkbank.audit_log WHERE entity_type = 'task' AND entity_id = $1 ORDER BY id", [t.id]);
    expect(audit.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['task.create', 'task.update', 'task.comment', 'task.delete']));
  });

  it('Kanban: eigene Spalten mit WIP-Limit, Spaltenwechsel, Bahnen beim Verschieben', async () => {
    const cols0 = (await call('anna', 'GET', '/api/tasks/columns')).body as { id: string; name: string; status: string; wip_limit: number | null }[];
    expect(cols0.map((c) => c.status)).toEqual(['open', 'progress', 'waiting', 'done']);
    const [open, progress, waiting, done] = cols0;
    // Neue Spalte „Review“ (Status in Arbeit, max. 2) zwischen „In Arbeit“ und „Wartet“
    const put = await call('anna', 'PUT', '/api/tasks/columns', { columns: [
      { ...open, name: 'Eingang' }, progress, { id: null, name: 'Review', status: 'progress', wip_limit: 2 }, waiting, done] });
    expect(put.status).toBe(200);
    const cols = put.body as typeof cols0;
    expect(cols.map((c) => c.name)).toEqual(['Eingang', 'In Arbeit', 'Review', 'Wartet', 'Erledigt']);
    const review = cols[2]!;
    expect(review.wip_limit).toBe(2);
    // Ungültig: Status ohne Spalte, doppelte Namen, nur Admin
    expect((await call('anna', 'PUT', '/api/tasks/columns', { columns: cols.filter((c) => c.status !== 'waiting').concat([{ ...cols[0]!, id: null, name: 'X' }]) })).status).toBe(400);
    expect((await call('anna', 'PUT', '/api/tasks/columns', { columns: [...cols.slice(0, 4), { ...cols[4]!, name: 'review' }] })).status).toBe(400);

    // Anlegen direkt in „Review“: Status folgt der Spalte
    const t = (await call('anna', 'POST', '/api/tasks', { title: 'Firewall-Regeln prüfen', column_id: review.id })).body;
    expect(t.status).toBe('progress');
    expect(t.column_id).toBe(review.id);
    // Ohne Spalte: erste Spalte des Status
    const t2 = (await call('anna', 'POST', '/api/tasks', { title: 'Backup prüfen' })).body;
    expect(t2.column_id).toBe(open!.id);

    // Verschieben in eine andere Spalte gleichen Status + Bahn „Zuständig“ und „Priorität“
    const people = (await call('anna', 'GET', '/api/tasks/people')).body as { sub: string }[];
    const ben = people.find((p) => p.sub === 'sub-ben')!;
    const mv = await call('anna', 'POST', `/api/tasks/${t.id}/move`, { column_id: progress!.id, before: null, assignee_sub: ben.sub, priority: 'high' });
    expect(mv.status).toBe(200);
    expect(mv.body).toMatchObject({ column_id: progress!.id, status: 'progress', assignees: [{ sub: ben.sub, name: 'Ben Admin' }], priority: 'high' });
    const act = (await call('anna', 'GET', `/api/tasks/${t.id}`)).body.activity.map((a: { field: string; new_value: string }) => `${a.field}:${a.new_value}`);
    expect(act).toEqual(expect.arrayContaining(['column:In Arbeit', 'assignee:Ben Admin', 'priority:Hoch']));
    const bell = await pool.query("SELECT count(*)::int AS n FROM werkbank.notifications WHERE kind = 'task.assigned' AND link = $1", [`/aufgaben?id=${t.id}`]);
    expect(bell.rows[0].n).toBe(1);
    // Alter Aufruf nur mit Status geht weiter (erste Spalte des Status)
    expect((await call('anna', 'POST', `/api/tasks/${t2.id}/move`, { status: 'waiting', before: null })).body.column_id).toBe(waiting!.id);
    // Status im Detail ändern → erste Spalte des neuen Status; Spalte wählen → Status folgt
    const upd = await call('anna', 'PUT', `/api/tasks/${t.id}`, { ...mv.body, column_id: review.id, version: mv.body.version });
    expect(upd.body).toMatchObject({ column_id: review.id, status: 'progress' });
    const upd2 = await call('anna', 'PUT', `/api/tasks/${t.id}`, { ...upd.body, column_id: undefined, status: 'done', version: upd.body.version });
    expect(upd2.body).toMatchObject({ column_id: done!.id, status: 'done' });
    expect(upd2.body.done_at).toBeTruthy();

    // „Review“ wieder löschen: Karten wandern in die erste verbleibende Spalte desselben Status
    await call('anna', 'POST', `/api/tasks/${t.id}/move`, { column_id: review.id, before: null });
    const back = await call('anna', 'PUT', '/api/tasks/columns', { columns: [cols[0], cols[1], cols[3], cols[4]] });
    expect(back.status).toBe(200);
    expect((await call('anna', 'GET', `/api/tasks/${t.id}`)).body.column_id).toBe(progress!.id);
    // Spalte bekommt anderen Status: Karten ziehen mit
    const sw = await call('anna', 'PUT', '/api/tasks/columns', { columns: [{ ...cols[0]!, name: 'Offen' }, cols[1], cols[3], cols[4], { id: null, name: 'Später', status: 'waiting', wip_limit: null }] });
    const later = (sw.body as typeof cols0).find((c) => c.name === 'Später')!;
    await call('anna', 'POST', `/api/tasks/${t2.id}/move`, { column_id: later.id, before: null });
    const sw2 = await call('anna', 'PUT', '/api/tasks/columns', { columns: (sw.body as typeof cols0).map((c) => (c.id === later.id ? { ...c, status: 'open' } : c)) });
    expect(sw2.status).toBe(200);
    expect((await call('anna', 'GET', `/api/tasks/${t2.id}`)).body.status).toBe('open');
    // aufräumen: Grundzustand
    await call('anna', 'PUT', '/api/tasks/columns', { columns: (sw2.body as typeof cols0).filter((c) => c.id !== later.id) });
    const audit = await pool.query("SELECT count(*)::int AS n FROM werkbank.audit_log WHERE action = 'task.columns'");
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(4);
    await call('anna', 'DELETE', `/api/tasks/${t.id}`); await call('anna', 'DELETE', `/api/tasks/${t2.id}`);
  });

  it('Projekte und Zeitstrahl: anlegen, Aufgaben zuordnen, Balken verschieben, Bahn „Projekt“', async () => {
    const pr = await call('anna', 'POST', '/api/tasks/projects', { name: 'Patchday Q1', color: 'teal', start_date: '2027-01-05', end_date: '2027-01-30' });
    expect(pr.status).toBe(201);
    expect(pr.body).toMatchObject({ name: 'Patchday Q1', color: 'teal', start_date: '2027-01-05', end_date: '2027-01-30', tasks_total: 0 });
    expect((await call('anna', 'POST', '/api/tasks/projects', { name: 'patchday q1' })).status).toBe(409);
    expect((await call('anna', 'POST', '/api/tasks/projects', { name: 'X', start_date: '2027-02-01', end_date: '2027-01-01' })).status).toBe(400);
    const t = (await call('anna', 'POST', '/api/tasks', { title: 'Test-Server patchen', project_id: pr.body.id, start_date: '2027-01-05', due_date: '2027-01-08' })).body;
    expect(t).toMatchObject({ project_id: pr.body.id, project_name: 'Patchday Q1', project_color: 'teal', start_date: '2027-01-05', due_date: '2027-01-08' });
    expect((await call('anna', 'POST', '/api/tasks', { title: 'x', start_date: '2027-01-09', due_date: '2027-01-08' })).status).toBe(400);
    // Bearbeiten ohne Projekt/Start im Body lässt beides stehen
    const { project_id: _p, start_date: _s, ...rest } = t;
    const upd = await call('anna', 'PUT', `/api/tasks/${t.id}`, { ...rest, title: 'Test-Server patchen (alle)', version: t.version });
    expect(upd.body).toMatchObject({ project_id: pr.body.id, start_date: '2027-01-05' });
    // Balken verschieben
    const sch = await call('anna', 'POST', `/api/tasks/${t.id}/schedule`, { start_date: '2027-01-11', due_date: '2027-01-15' });
    expect(sch.body).toMatchObject({ start_date: '2027-01-11', due_date: '2027-01-15' });
    expect((await call('anna', 'POST', `/api/tasks/${t.id}/schedule`, { start_date: '2027-01-16', due_date: '2027-01-15' })).status).toBe(400);
    const act = (await call('anna', 'GET', `/api/tasks/${t.id}`)).body.activity.map((a: { field: string }) => a.field);
    expect(act).toEqual(expect.arrayContaining(['start_date', 'due_date']));
    // Projekt samt offenen Aufgaben verschieben
    const sh = await call('anna', 'POST', `/api/tasks/projects/${pr.body.id}/shift`, { days: 7 });
    expect(sh.body).toMatchObject({ start_date: '2027-01-12', end_date: '2027-02-06', shifted_tasks: 1 });
    expect((await call('anna', 'GET', `/api/tasks/${t.id}`)).body).toMatchObject({ start_date: '2027-01-18', due_date: '2027-01-22' });
    await call('anna', 'POST', `/api/tasks/${t.id}/schedule`, { start_date: '2027-01-11', due_date: '2027-01-15' });
    // Projektliste mit Zählern und Zeitraum der Aufgaben
    const list = (await call('anna', 'GET', '/api/tasks/projects')).body;
    expect(list.find((p: { id: string }) => p.id === pr.body.id)).toMatchObject({ tasks_total: 1, tasks_done: 0, tasks_from: '2027-01-11', tasks_to: '2027-01-15' });
    expect((await call('anna', 'GET', `/api/tasks?project=${pr.body.id}`)).body).toHaveLength(1);
    // Projekt per Bahn wechseln
    const p2 = (await call('anna', 'POST', '/api/tasks/projects', { name: 'Zertifikate 2027' })).body;
    const mv = await call('anna', 'POST', `/api/tasks/${t.id}/move`, { column_id: t.column_id, before: null, project_id: p2.id });
    expect(mv.body.project_name).toBe('Zertifikate 2027');
    // Bearbeiten mit Version, Archivieren; Löschen nur Admin, Aufgabe bleibt
    const pu = await call('anna', 'PUT', `/api/tasks/projects/${p2.id}`, { ...p2, end_date: '2027-03-31', version: p2.version });
    expect(pu.body.end_date).toBe('2027-03-31');
    expect((await call('anna', 'PUT', `/api/tasks/projects/${p2.id}`, { ...p2, version: p2.version })).status).toBe(409);
    expect((await call('anna', 'DELETE', `/api/tasks/projects/${p2.id}`)).status).toBe(200);
    expect((await call('anna', 'GET', `/api/tasks/${t.id}`)).body.project_id).toBeNull();
    await call('anna', 'PUT', `/api/tasks/projects/${pr.body.id}`, { ...pr.body, version: undefined, archived: true });
    expect((await call('anna', 'GET', '/api/tasks/projects')).body.some((p: { id: string }) => p.id === pr.body.id)).toBe(false);
    expect((await call('anna', 'GET', '/api/tasks/projects?archived=1')).body.some((p: { id: string }) => p.id === pr.body.id)).toBe(true);
    await call('anna', 'DELETE', `/api/tasks/${t.id}`);
    await call('anna', 'DELETE', `/api/tasks/projects/${pr.body.id}`);
  });

  it('TLS-Zertifikat hochladen: prüfen, aktivieren, entfernen (nur Admin)', async () => {
    const p12 = readFileSync(new URL('./fixtures/ec-aes.p12', import.meta.url)).toString('base64');
    expect((await call('uhd', 'GET', '/api/admin/tls', undefined, ['werkbank-uhd'])).status).toBe(403);
    const st = await call('anna', 'GET', '/api/admin/tls');
    expect(st.body).toMatchObject({ hostname: 'portal.firma.de', enabled: true, uploaded: null });
    expect((await call('anna', 'POST', '/api/admin/tls', { p12, password: 'falsch' })).status).toBe(422);
    const check = await call('anna', 'POST', '/api/admin/tls', { p12, password: 'Geheim123!' });
    expect(check.body.ok).toBe(true);
    expect(existsSync(join(TLS_DIR, 'tls.key'))).toBe(false);
    const inst = await call('anna', 'POST', '/api/admin/tls', { p12, password: 'Geheim123!', install: true, reason: 'CHG-1' });
    expect(inst.body.installed).toBe(true);
    expect(readFileSync(join(TLS_DIR, 'tls.key'), 'utf8')).toContain('PRIVATE KEY');
    expect(statSync(join(TLS_DIR, 'meta.json')).size).toBeGreaterThan(10);
    expect((await call('anna', 'POST', '/api/admin/tls/revert', { reason: 'Test' })).status).toBe(200);
    expect(existsSync(join(TLS_DIR, 'tls.key'))).toBe(false);
    const audit = await pool.query("SELECT action, details::text AS d FROM werkbank.audit_log WHERE entity_type = 'tls' ORDER BY id");
    expect(audit.rows.map((r) => r.action).slice(-2)).toEqual(['admin.tls.install', 'admin.tls.remove']);
    expect(audit.rows.map((r) => r.d).join()).not.toContain('Geheim123');
  });

  it('Protokoll: Hashkette v2 intakt, signierter Checkpoint, Export offline prüfbar', async () => {
    const rows = await pool.query("SELECT id, chain_v, prev_hash, row_hash FROM werkbank.audit_log ORDER BY id");
    expect(rows.rows.length).toBeGreaterThan(3);
    expect(rows.rows.at(-1).chain_v).toBe(2);
    // Jeder Eintrag verweist auf den direkten Vorgänger (ID-Reihenfolge = Kettenreihenfolge)
    const v2 = rows.rows.filter((r) => r.chain_v === 2);
    for (let i = 1; i < v2.length; i++) expect(v2[i].prev_hash).toBe(v2[i - 1].row_hash);

    expect((await call('uhd', 'POST', '/api/audit/verify', {}, ['werkbank-uhd'])).status).toBe(403);
    const r = await call('anna', 'POST', '/api/audit/verify', {});
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, problems: [] });
    expect(r.body.checkpoint).toBeTruthy();
    // Zweite Prüfung: Checkpoint aus der ersten ist gültig signiert
    const r2 = await call('anna', 'POST', '/api/audit/verify', {});
    expect(r2.body.ok).toBe(true);
    expect(r2.body.checkpoints.verified).toBeGreaterThanOrEqual(1);

    // App-Rolle kann weder Einträge noch Anker ändern
    await expect(pool.query("UPDATE werkbank.audit_log SET actor_name = 'x' WHERE id = $1", [v2[0].id])).rejects.toThrow();
    await expect(pool.query('DELETE FROM werkbank.audit_anchor')).rejects.toThrow();

    // Export + Offline-Prüfer (mit Schlüssel)
    const res = await app.inject({ method: 'GET', url: '/api/audit/export', headers: { authorization: `Bearer ${await token('anna', 'Anna Admin')}`, origin: ORIGIN } });
    expect(res.statusCode).toBe(200);
    const dir = mkdtempSync(join(tmpdir(), 'wb-audit-'));
    writeFileSync(join(dir, 'export.jsonl'), res.body);
    writeFileSync(join(dir, 'key'), `${AUDIT_KEY.id}:${AUDIT_KEY.key.toString('base64')}\n`);
    const script = new URL('../../scripts/verify-audit.mjs', import.meta.url).pathname;
    const out = execFileSync(process.execPath, [script, join(dir, 'export.jsonl'), '--key', join(dir, 'key')], { encoding: 'utf8' });
    expect(out).toContain('Hashkette intakt');
    // Manipulierte Kopie fällt auf (Exit-Code 1)
    const lines = res.body.trim().split('\n');
    const idx = lines.findLastIndex((l) => l.includes('"type":"entry"') && l.includes('task.create'));
    const e = JSON.parse(lines[idx]!); e.actor_name = 'Jemand anderes'; lines[idx] = JSON.stringify(e);
    writeFileSync(join(dir, 'bad.jsonl'), `${lines.join('\n')}\n`);
    let code = 0;
    try { execFileSync(process.execPath, [script, join(dir, 'bad.jsonl')], { encoding: 'utf8' }); } catch (err) { code = (err as { status: number }).status; }
    expect(code).toBe(1);
  });

  it('Rollen: Werkzeug-Freigaben je Rolle (Default-Deny), Abteilungsleiter nur Werkzeuge', async () => {
    const LEAD = ['werkbank-abteilungsleiter'];
    const UHD = ['werkbank-uhd'];
    // Ausgangslage: nichts freigegeben
    await call('anna', 'PUT', '/api/tools/permissions', { grants: [] });
    expect((await call('lea', 'GET', '/api/tools/access', undefined, LEAD)).body).toEqual({ role: 'lead', tools: [] });
    expect((await call('lea', 'GET', '/api/tools/csv', undefined, LEAD)).status).toBe(403);
    expect((await call('lea', 'GET', '/api/stock/articles', undefined, LEAD)).status).toBe(403);
    expect((await call('lea', 'GET', '/api/tasks', undefined, LEAD)).status).toBe(403);
    expect((await call('lea', 'GET', '/api/tools/permissions', undefined, LEAD)).status).toBe(403);
    expect((await call('lea', 'PUT', '/api/tools/permissions', { grants: [{ tool: 'csv-ersteller', role: 'lead' }] }, LEAD)).status).toBe(403);
    expect((await call('anna', 'GET', '/api/tools/access')).body.tools).toContain('whiteboard');

    // Admin gibt frei
    const put = await call('anna', 'PUT', '/api/tools/permissions', { grants: [{ tool: 'csv-ersteller', role: 'lead' }, { tool: 'zertifikat', role: 'uhd' }] });
    expect(put.body.added.sort()).toEqual(['csv-ersteller|lead', 'zertifikat|uhd']);
    expect((await call('anna', 'PUT', '/api/tools/permissions', { grants: [{ tool: 'gibtsnicht', role: 'lead' }] })).status).toBe(400);
    // entfernte Werkzeuge (Dez. 2026) lassen sich nicht mehr freigeben
    for (const tool of ['subnetz', 'chmod', 'cron', 'kennwort']) expect((await call('anna', 'PUT', '/api/tools/permissions', { grants: [{ tool, role: 'uhd' }] })).status).toBe(400);
    expect((await call('anna', 'PUT', '/api/tools/permissions', { grants: [{ tool: 'zertifikat', role: 'admin' }] })).status).toBe(400);
    expect((await call('lea', 'GET', '/api/tools/access', undefined, LEAD)).body.tools).toEqual(['csv-ersteller']);
    expect((await call('udo', 'GET', '/api/tools/access', undefined, UHD)).body.tools).toEqual(['zertifikat']);
    const csv = await call('lea', 'GET', '/api/tools/csv', undefined, LEAD);
    expect(csv.status).toBe(200);
    expect(csv.body.canEdit).toBe(false);
    expect((await call('lea', 'PUT', '/api/tools/csv/settings', { fields: ['11'] }, LEAD)).status).toBe(403);
    expect((await call('udo', 'GET', '/api/tools/csv', undefined, UHD)).status).toBe(403);
    const home = await call('lea', 'GET', '/api/home', undefined, LEAD);
    expect(home.body).toMatchObject({ role: 'lead', tools: ['csv-ersteller'] });
    expect(home.body.stock).toBeUndefined();
    const perms = await call('anna', 'GET', '/api/tools/permissions');
    expect(perms.body.grants.map((g: { tool: string; role: string }) => `${g.tool}|${g.role}`).sort()).toEqual(['csv-ersteller|lead', 'zertifikat|uhd']);
    const audit = await pool.query("SELECT details FROM werkbank.audit_log WHERE action = 'tool.permissions' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0].details.added).toContain('csv-ersteller|lead');
    await call('anna', 'PUT', '/api/tools/permissions', { grants: [] });
  });

  it('Rollenverwaltung: Seiten je Rolle (Aus/Lesen/Bearbeiten), Vault & Co. bleiben Admin', async () => {
    const LEAD = ['werkbank-abteilungsleiter'];
    const UHD = ['werkbank-uhd'];
    const roles = await call('anna', 'GET', '/api/admin/roles');
    expect(roles.status).toBe(200);
    expect(roles.body.grants).toEqual([expect.objectContaining({ page: 'lager', role: 'uhd', level: 'write' })]); // Migration 013
    expect(roles.body.locked.map((l: { id: string }) => l.id)).toEqual(['tresor', 'protokoll', 'einstellungen', 'sicherheit', 'ssh', 'rdp']);
    expect(roles.body.pages.find((p: { id: string }) => p.id === 'zertifikate')).toMatchObject({ readOnly: true });
    expect((await call('lea', 'GET', '/api/admin/roles', undefined, LEAD)).status).toBe(403);
    expect((await call('udo', 'GET', '/api/stock/articles', undefined, UHD)).status).toBe(200);

    // Abteilungsleiter: Uptime lesen, Aufgaben bearbeiten; UHD: Lager nur lesen
    const put = await call('anna', 'PUT', '/api/admin/roles', { grants: [
      { page: 'uptime', role: 'lead', level: 'read' }, { page: 'aufgaben', role: 'lead', level: 'write' }, { page: 'lager', role: 'uhd', level: 'read' }] });
    expect(put.status).toBe(200);
    expect(put.body.changes.length).toBe(3);
    expect((await call('anna', 'PUT', '/api/admin/roles', { grants: [{ page: 'tresor', role: 'lead', level: 'read' }] })).status).toBe(400);
    expect((await call('anna', 'PUT', '/api/admin/roles', { grants: [{ page: 'uptime', role: 'admin', level: 'read' }] })).status).toBe(400);
    // SSH/RDP sind nicht freigebbar, Zertifikats-Ablauf nur lesend
    expect((await call('anna', 'PUT', '/api/admin/roles', { grants: [{ page: 'ssh', role: 'lead', level: 'write' }] })).status).toBe(400);
    expect((await call('anna', 'PUT', '/api/admin/roles', { grants: [{ page: 'sicherheit', role: 'lead', level: 'read' }] })).status).toBe(400);
    expect((await call('anna', 'PUT', '/api/admin/roles', { grants: [{ page: 'zertifikate', role: 'lead', level: 'write' }] })).body.error).toBe('read_only_page');

    const me = await call('lea', 'GET', '/api/me', undefined, LEAD);
    expect(me.body.pages).toEqual({ uptime: 'read', aufgaben: 'write' });
    expect((await call('lea', 'GET', '/api/dashboard', undefined, LEAD)).status).toBe(200);
    expect((await call('lea', 'GET', '/api/dashboard', undefined, LEAD)).body.expiringCerts.every((c: { source: string }) => c.source !== 'vault')).toBe(true);
    const ro = await call('lea', 'POST', '/api/monitors', { name: 'x', kind: 'ping', target: '10.0.0.1' }, LEAD);
    expect(ro.status).toBe(403);
    expect(ro.body.error).toBe('read_only');
    expect((await call('lea', 'GET', '/api/hosts', undefined, LEAD)).status).toBe(403);
    expect((await call('lea', 'GET', '/api/vault', undefined, LEAD)).status).toBe(403);
    expect((await call('lea', 'GET', '/api/audit', undefined, LEAD)).status).toBe(403);
    // Aufgaben bearbeiten; Lea wird als Zuständige wählbar, Löschen bleibt Admin
    const t = await call('lea', 'POST', '/api/tasks', { title: 'Abteilungsaufgabe' }, LEAD);
    expect(t.status).toBe(201);
    await new Promise((r) => setTimeout(r, 300));
    expect((await call('anna', 'GET', '/api/tasks/people')).body.some((p: { username: string }) => p.username === 'lea')).toBe(true);
    expect((await call('lea', 'DELETE', `/api/tasks/${t.body.id}`, undefined, LEAD)).status).toBe(403);
    expect((await call('anna', 'DELETE', `/api/tasks/${t.body.id}`)).status).toBe(200);
    // UHD: Lager lesen ja, buchen nein
    expect((await call('udo', 'GET', '/api/stock/articles', undefined, UHD)).status).toBe(200);
    expect((await call('udo', 'POST', '/api/stock/articles', { name: 'Maus', kind: 'quantity' }, UHD)).status).toBe(403);
    const home = await call('lea', 'GET', '/api/home', undefined, LEAD);
    expect(home.body.tasks).toBeTruthy();
    expect(home.body.stock).toBeUndefined();
    const audit = await pool.query("SELECT details FROM werkbank.audit_log WHERE action = 'role.pages' ORDER BY id DESC LIMIT 1");
    expect(audit.rows[0].details.changes).toContain('uptime|lead: aus → read');
    const denied = await pool.query("SELECT details FROM werkbank.audit_log WHERE action = 'auth.denied' AND details->>'reason' = 'read_only' ORDER BY id DESC LIMIT 2");
    expect(denied.rows.map((r) => r.details.page).sort()).toEqual(['lager', 'uptime']);
    // zurück auf Ausgangslage
    await call('anna', 'PUT', '/api/admin/roles', { grants: [{ page: 'lager', role: 'uhd', level: 'write' }] });
  });

  it('Whiteboard: anlegen, gemeinsam zeichnen (Long-Polling), prüfen, löschen', async () => {
    const LEAD = ['werkbank-abteilungsleiter'];
    expect((await call('lea', 'GET', '/api/whiteboards', undefined, LEAD)).status).toBe(403);
    await call('anna', 'PUT', '/api/tools/permissions', { grants: [{ tool: 'whiteboard', role: 'lead' }] });
    const created = await call('lea', 'POST', '/api/whiteboards', { name: 'Netzplan Standort Nord' }, LEAD);
    expect(created.status).toBe(201);
    const id = created.body.id;
    const b0 = await call('anna', 'GET', `/api/whiteboards/${id}`);
    expect(b0.body.elements).toEqual([]);

    // Anna wartet auf Änderungen, Lea zeichnet → Anna bekommt sie sofort (nicht erst nach 25 s)
    const started = Date.now();
    const waiting = call('anna', 'GET', `/api/whiteboards/${id}/changes?after=${b0.body.seq}&client=anna-tab1`);
    await new Promise((r) => setTimeout(r, 100));
    const ops = await call('lea', 'POST', `/api/whiteboards/${id}/ops`, { client: 'lea-tab1', ops: [
      { op: 'put', el: { id: 'el-rect-1', type: 'rect', x: 10, y: 20, w: 200, h: 100, stroke: '#1565c0', fill: 'none', width: 3, z: 1 } },
      { op: 'put', el: { id: 'el-text-1', type: 'text', x: 30, y: 60, text: '<script>alert(1)</script> Core-Switch', fontSize: 18, z: 2 } },
    ] }, LEAD);
    expect(ops.status).toBe(200);
    const got = await waiting;
    expect(Date.now() - started).toBeLessThan(5000);
    expect(got.body.changes.map((c: { id: string }) => c.id).sort()).toEqual(['el-rect-1', 'el-text-1']);
    expect(got.body.changes.find((c: { id: string }) => c.id === 'el-text-1').data.text).toContain('<script>'); // nur Text, Oberfläche rendert ihn nicht als HTML

    // Löschen wird als Grabstein verteilt
    const seq = got.body.seq;
    await call('anna', 'POST', `/api/whiteboards/${id}/ops`, { client: 'anna-tab1', ops: [{ op: 'del', id: 'el-rect-1' }] });
    const ch = await call('lea', 'GET', `/api/whiteboards/${id}/changes?after=${seq}&wait=0`, undefined, LEAD);
    expect(ch.body.changes).toEqual([expect.objectContaining({ id: 'el-rect-1', deleted: true })]);
    expect((await call('anna', 'GET', `/api/whiteboards/${id}`)).body.elements.map((e: { id: string }) => e.id)).toEqual(['el-text-1']);

    // Validierung
    const bad = async (el: object) => (await call('lea', 'POST', `/api/whiteboards/${id}/ops`, { client: 'lea-tab1', ops: [{ op: 'put', el }] }, LEAD)).status;
    expect(await bad({ id: 'x1y2z3', type: 'rect', x: 0, y: 0, stroke: 'red' })).toBe(400);
    expect(await bad({ id: 'x1y2z3', type: 'script', x: 0, y: 0 })).toBe(400);
    expect(await bad({ id: 'x1y2z3', type: 'text', x: 0, y: 0, text: 'a\u0007b' })).toBe(400);
    expect(await bad({ id: 'x1y2z3', type: 'pen', x: 0, y: 0, points: [1, 2, 3] })).toBe(400);
    expect(await bad({ id: 'x1y2z3', type: 'rect', x: 1e9, y: 0 })).toBe(400);
    expect(await bad({ id: 'x1y2z3', type: 'rect', x: 0, y: 0, onclick: 'x' })).toBe(400);

    // Anwesenheit
    await call('lea', 'POST', `/api/whiteboards/${id}/presence`, { client: 'lea-tab1', x: 5, y: 6, color: '#c62828' }, LEAD);
    const pr = await call('anna', 'GET', `/api/whiteboards/${id}/changes?after=0&wait=0&client=anna-tab1`);
    expect(pr.body.presence).toEqual([expect.objectContaining({ name: 'Lea Admin', x: 5, y: 6 })]);

    // Löschen: nur Ersteller oder Admin
    const other = await call('anna', 'POST', '/api/whiteboards', { name: 'Annas Tafel' });
    expect((await call('lea', 'DELETE', `/api/whiteboards/${other.body.id}`, undefined, LEAD)).status).toBe(403);
    expect((await call('anna', 'DELETE', `/api/whiteboards/${other.body.id}`)).status).toBe(200);
    expect((await call('lea', 'DELETE', `/api/whiteboards/${id}`, undefined, LEAD)).status).toBe(200);
    const audit = await pool.query("SELECT action FROM werkbank.audit_log WHERE action LIKE 'whiteboard.%' AND entity_id = $1 ORDER BY id", [id]);
    expect(audit.rows.map((r) => r.action)).toEqual(['whiteboard.create', 'whiteboard.delete']);
    await call('anna', 'PUT', '/api/tools/permissions', { grants: [] });
  });
});
