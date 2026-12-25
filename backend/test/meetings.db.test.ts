/**
 * Besprechungen (Teilnahme, Beschlüsse, Aufgaben ins Kanban, Folgetermin) und Anwesenheit & Vertretung.
 * Reine Prüfungen immer; API-Teil gegen eine echte PostgreSQL (TEST_DB_HOST), sonst übersprungen.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import { allSites } from './siteHelper.js';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { pageOf } from '../src/pageAccess.js';
import { checkMeeting, taskTitle } from '../src/routes/meetings.js';
import { checkEntry, purgeTeamCalendar } from '../src/routes/teamCalendar.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.firma.de';

describe('Besprechungen und Anwesenheit: Prüfungen', () => {
  it('ordnet die neuen Seiten zu', () => {
    expect(pageOf('/api/meetings/abc/tasks')).toBe('besprechungen');
    expect(pageOf('/api/team-calendar?from=2026-12-01&to=2026-12-31')).toBe('anwesenheit');
    expect(pageOf('/api/meetingsx')).toBe(null);
  });
  it('Aufgabentitel aus der ersten Zeile, höchstens 200 Zeichen', () => {
    expect(taskTitle('\n  Firewall-Regeln prüfen \nDetails')).toBe('Firewall-Regeln prüfen');
    expect(taskTitle('x'.repeat(300))).toHaveLength(200);
  });
  it('lehnt doppelte Teilnehmende und verkehrte Uhrzeiten ab', () => {
    const p = (name: string, person_sub: string | null = null) => ({ name, person_sub, function: '', attendance: 'open' as const });
    expect(() => checkMeeting({ start_time: '10:00', end_time: '09:00', participants: [] })).toThrow(/Ende/);
    expect(() => checkMeeting({ start_time: null, end_time: null, participants: [p('Anna'), p('anna')] })).toThrow(/doppelt/);
    expect(() => checkMeeting({ start_time: null, end_time: null, participants: [p('Anna', 's1'), p('Anna B.', 's1')] })).toThrow(/doppelt/);
    expect(() => checkMeeting({ start_time: '09:00', end_time: '10:00', participants: [p('Anna'), p('Ben')] })).not.toThrow();
  });
  it('Anwesenheit: Vertretung nur bei Abwesenheit, Erreichbarkeit nur bei Rufbereitschaft', () => {
    const base = { person_name: 'Anna', person_sub: null, start_date: '2026-12-20', end_date: '2026-12-24', deputy_name: 'Ben', deputy_sub: null, contact: '0170 1', note: '', label: 'Schulung', away: true };
    expect(checkEntry({ ...base, kind: 'persoenlich' })).toMatchObject({ deputy_name: 'Ben', contact: '' });
    expect(checkEntry({ ...base, kind: 'rufbereitschaft' })).toMatchObject({ deputy_name: '', contact: '0170 1' });
    expect(checkEntry({ ...base, kind: 'mobil' })).toMatchObject({ deputy_name: '', contact: '', label: '', away: false });
    // eigene Kategorie: Bezeichnung Pflicht, Vertretung nur, wenn sie als abwesend zählt
    expect(checkEntry({ ...base, kind: 'freitext' })).toMatchObject({ label: 'Schulung', away: true, deputy_name: 'Ben', contact: '' });
    expect(checkEntry({ ...base, kind: 'freitext', away: false })).toMatchObject({ label: 'Schulung', away: false, deputy_name: '' });
    expect(() => checkEntry({ ...base, kind: 'freitext', label: '' })).toThrow(/Bezeichnung/);
    expect(() => checkEntry({ ...base, kind: 'persoenlich', end_date: '2026-12-19' })).toThrow(/Ende/);
    expect(() => checkEntry({ ...base, kind: 'persoenlich', deputy_name: 'anna' })).toThrow(/selbst/);
    expect(() => checkEntry({ ...base, kind: 'persoenlich', end_date: '2028-01-01' })).toThrow(/Jahr/);
  });
});

describe.skipIf(!HOST)('API gegen PostgreSQL: Besprechungen und Anwesenheit', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const tag = randomUUID().slice(0, 8);
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const roleOf = { admin: ['werkbank-admin'], lead: ['werkbank-abteilungsleiter'], lead2: ['werkbank-abteilungsleiter'] };
  const token = (who: string, roles: string[]) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: who, name: `Name ${who}`, realm_access: { roles }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${who}`)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (who: keyof typeof roleOf, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(`${who}-${tag}`, roleOf[who])}`, origin: ORIGIN } });
    let body: unknown = null; try { body = res.body ? JSON.parse(res.body) : null; } catch { body = res.body; }
    return { status: res.statusCode, body: body as any };
  };
  const PAGES = ['besprechungen', 'anwesenheit', 'aufgaben'];
  const setLead = async (want: Record<string, 'read' | 'write'>) => {
    const cur = (await call('admin', 'GET', '/api/admin/roles')).body.grants as { page: string; role: string; level: string }[];
    const keep = cur.filter((g) => !(g.role === 'lead' && PAGES.includes(g.page))).map(({ page, role, level }) => ({ page, role, level }));
    const res = await call('admin', 'PUT', '/api/admin/roles', { grants: [...keep, ...Object.entries(want).map(([page, level]) => ({ page, role: 'lead', level }))] });
    expect(res.status).toBe(200);
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, ...Object.keys(roleOf).map((w) => `sub-${w}-${tag}`));
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000,
      vaultCrypto: createVaultCrypto(null, null, null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true },
    });
    // Konten bekannt machen (Auswahl „verantwortlich“)
    for (const who of ['admin', 'lead', 'lead2'] as const) await call(who, 'GET', '/api/me');
    await new Promise((r) => setTimeout(r, 200));
  });
  afterAll(async () => {
    await setLead({}).catch(() => undefined);
    await app?.close(); await pool?.end();
  });

  it('Besprechung: Freigabe, Teilnahme, Aufgaben ins Kanban, Abschließen, Folgetermin', async () => {
    await setLead({});
    expect((await call('lead', 'GET', '/api/meetings')).status).toBe(403);
    await setLead({ besprechungen: 'write' });

    const created = await call('lead', 'POST', '/api/meetings', {
      title: `Abteilungsrunde ${tag}`, series: `Runde ${tag}`, meeting_date: '2026-12-18', start_time: '09:00', end_time: '10:00', location: 'Raum 1.12',
      chair: 'Name lead', agenda: '1. Lage\n2. Projekte',
      participants: [
        { name: `Name admin-${tag}`, person_sub: `sub-admin-${tag}`, attendance: 'present' },
        { name: 'Gast ohne Konto', attendance: 'excused' },
        { name: 'Fehlt', person_sub: 'gibt-es-nicht', attendance: 'absent' },
      ],
      items: [
        { kind: 'decision', text: 'Patchday künftig am zweiten Dienstag' },
        { kind: 'task', text: 'Firewall-Regeln prüfen\nmit Netzteam', owner_name: `Name admin-${tag}`, owner_sub: `sub-admin-${tag}`, due_date: '2027-01-15' },
        { kind: 'task', text: 'Raumplanung klären', owner_name: `Name lead2-${tag}`, owner_sub: `sub-lead2-${tag}` },
        { kind: 'info', text: 'Neue Kollegin ab Januar' },
      ],
    });
    expect(created.status).toBe(201);
    const m = created.body;
    expect(m.participants.map((p: { attendance: string }) => p.attendance)).toEqual(['present', 'excused', 'absent']);
    expect(m.participants[2].person_sub).toBe(null); // unbekanntes Konto → nur Name
    expect(m.can_create_tasks).toBe(false);
    expect(m.can_reopen).toBe(true);

    // Lead ohne Aufgaben-Freigabe darf nichts ins Kanban übernehmen
    expect((await call('lead', 'POST', `/api/meetings/${m.id}/tasks`, {})).status).toBe(403);
    const decision = m.items[0].id;
    expect((await call('admin', 'POST', `/api/meetings/${m.id}/items/${decision}/task`, {})).status).toBe(400);

    // Admin übernimmt alle Aufgaben: Zuständig aus dem Protokoll, wenn die Person Aufgaben übernehmen kann
    const t = await call('admin', 'POST', `/api/meetings/${m.id}/tasks`, { priority: 'high' });
    expect(t.status).toBe(200);
    expect(t.body.created).toHaveLength(2);
    const items = t.body.meeting.items as { kind: string; task_id: string | null; task_number: number; task_title: string; task_status: string; task_assignee: string }[];
    expect(items[1]).toMatchObject({ task_title: 'Firewall-Regeln prüfen', task_status: 'open', task_assignee: `Name admin-${tag}` });
    expect(items[2]!.task_assignee).toBe(''); // lead2 darf keine Aufgaben übernehmen → ohne Zuständige
    const task = await call('admin', 'GET', `/api/tasks/${items[1]!.task_id}`);
    expect(task.body).toMatchObject({ priority: 'high', due_date: '2027-01-15', labels: ['Besprechung'] });
    expect(task.body.description).toContain(`Abteilungsrunde ${tag}`);
    expect((await call('admin', 'POST', `/api/meetings/${m.id}/items/${items[1]!.task_id ? (m.items[1].id) : ''}/task`, {})).status).toBe(409);

    // Speichern behält die Verknüpfung, Version schützt vor Überschreiben
    const d = (await call('lead', 'GET', `/api/meetings/${m.id}`)).body;
    const save = { ...d, notes: 'Protokoll: alles besprochen.', items: d.items.map((x: Record<string, unknown>) => ({ id: x.id, kind: x.kind, text: x.text, owner_name: x.owner_name, owner_sub: x.owner_sub, due_date: x.due_date })),
      participants: d.participants.map((p: Record<string, unknown>) => ({ name: p.name, person_sub: p.person_sub, function: p.function, attendance: p.attendance })) };
    const put = await call('lead', 'PUT', `/api/meetings/${m.id}`, save);
    expect(put.status).toBe(200);
    expect(put.body.items[1].task_number).toBe(items[1]!.task_number);
    expect((await call('lead', 'PUT', `/api/meetings/${m.id}`, save)).status).toBe(409); // alte Version

    // Abschließen sperrt; wieder öffnen nur Admin oder wer angelegt hat
    expect((await call('lead', 'POST', `/api/meetings/${m.id}/finalize`)).status).toBe(200);
    expect((await call('lead', 'PUT', `/api/meetings/${m.id}`, { ...save, version: put.body.version + 1 })).status).toBe(409);
    expect((await call('lead2', 'POST', `/api/meetings/${m.id}/reopen`)).status).toBe(403); // lead2 ohne Freigabe
    await setLead({ besprechungen: 'read' });
    expect((await call('lead', 'POST', `/api/meetings/${m.id}/reopen`)).status).toBe(403); // nur lesen
    await setLead({ besprechungen: 'write' });

    // erste Aufgabe erledigen → Folgetermin übernimmt nur die offene
    const col = (await call('admin', 'GET', '/api/tasks/columns')).body.find((c: { status: string }) => c.status === 'done');
    expect((await call('admin', 'POST', `/api/tasks/${items[1]!.task_id}/move`, { column_id: col.id })).status).toBe(200);
    const next = await call('lead', 'POST', '/api/meetings', { title: `Abteilungsrunde ${tag} II`, series: `Runde ${tag}`, meeting_date: '2027-01-08', follow_up_of: m.id });
    expect(next.status).toBe(201);
    expect(next.body.participants).toHaveLength(3);
    expect(next.body.participants.every((p: { attendance: string }) => p.attendance === 'open')).toBe(true);
    expect(next.body.items).toHaveLength(1);
    expect(next.body.items[0]).toMatchObject({ text: 'Raumplanung klären', task_id: items[2]!.task_id });

    const meta = await call('lead', 'GET', '/api/meetings/meta');
    expect(meta.body.series).toContain(`Runde ${tag}`);
    expect(meta.body.can_create_tasks).toBe(false);
    const list = await call('lead', 'GET', `/api/meetings?q=${encodeURIComponent('Raumplanung')}`);
    expect(list.body.filter((x: { series: string }) => x.series === `Runde ${tag}`)).toHaveLength(2);
    expect(list.body.find((x: { id: string }) => x.id === m.id)).toMatchObject({ status: 'final', present: 1, excused: 1, absent: 1, decisions: 1, tasks: 2, tasks_pending: 0, tasks_open: 1 });

    // Löschen: Aufgaben im Kanban bleiben
    expect((await call('lead', 'DELETE', `/api/meetings/${next.body.id}`)).status).toBe(200);
    expect((await call('admin', 'DELETE', `/api/meetings/${m.id}`)).status).toBe(200);
    expect((await call('admin', 'GET', `/api/tasks/${items[2]!.task_id}`)).status).toBe(200);
    const audit = await pool.query("SELECT action FROM audit_log WHERE entity_type = 'meeting' AND entity_id = $1 ORDER BY id", [m.id]);
    expect(audit.rows.map((r) => r.action)).toEqual(['meeting.create', 'meeting.tasks', 'meeting.update', 'meeting.finalize', 'meeting.delete']);
  });

  it('Anwesenheit: Abwesenheit mit Vertretung, Überschneidung, Rufbereitschaft, Aufbewahrung', async () => {
    await setLead({ anwesenheit: 'read' });
    expect((await call('lead', 'GET', '/api/team-calendar?from=2026-12-01&to=2026-12-31')).status).toBe(200);
    const body = { kind: 'persoenlich', person_name: `Anna ${tag}`, start_date: '2026-12-21', end_date: '2026-12-31', deputy_name: `Ben ${tag}`, note: 'Übergabe liegt in der Doku.\r\nSchlüssel bei Ben.' };
    expect((await call('lead', 'POST', '/api/team-calendar', body)).status).toBe(403);
    await setLead({ anwesenheit: 'write' });
    const a = await call('lead', 'POST', '/api/team-calendar', body);
    expect(a.status).toBe(201);
    expect(a.body.warnings).toEqual([]);
    // Bemerkung: Zeilenumbrüche bleiben, höchstens 300 Zeichen, steht nicht im Protokoll
    expect(a.body.note).toBe('Übergabe liegt in der Doku.\nSchlüssel bei Ben.');
    expect((await call('lead', 'POST', '/api/team-calendar', { ...body, note: 'x'.repeat(301) })).status).toBe(400);
    const log = await pool.query("SELECT details::text AS d FROM audit_log WHERE action = 'team_calendar.create' AND entity_id = $1", [a.body.id]);
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0].d).not.toContain('Schlüssel');
    expect((await call('lead', 'POST', '/api/team-calendar', { ...body, kind: 'mobil', start_date: '2026-12-30', end_date: '2027-01-02' })).status).toBe(409);
    // Vertretung selbst abwesend → Hinweis, aber gespeichert
    const b = await call('lead', 'POST', '/api/team-calendar', { kind: 'dienstlich', person_name: `Ben ${tag}`, start_date: '2026-12-28', end_date: '2026-12-29', deputy_name: `Anna ${tag}` });
    expect(b.status).toBe(201);
    expect(b.body.warnings[0]).toMatch(/selbst abwesend/);
    const r = await call('lead', 'POST', '/api/team-calendar', { kind: 'rufbereitschaft', person_name: `Name lead-${tag}`, person_sub: `sub-lead-${tag}`, start_date: '2026-12-21', end_date: '2026-12-27', contact: 'Bereitschaftshandy', deputy_name: 'x' });
    expect(r.body).toMatchObject({ person_sub: `sub-lead-${tag}`, contact: 'Bereitschaftshandy', deputy_name: '' });
    const upd = await call('lead', 'PUT', `/api/team-calendar/${a.body.id}`, { ...body, end_date: '2027-01-03' });
    expect(upd.status).toBe(200);
    expect(upd.body.end_date).toBe('2027-01-03');
    const range = await call('lead', 'GET', '/api/team-calendar?from=2027-01-01&to=2027-01-31');
    expect(range.body.map((x: { id: string }) => x.id)).toContain(a.body.id);
    expect((await call('lead', 'GET', '/api/team-calendar?from=2026-01-01&to=2027-12-31')).status).toBe(400);
    const people = await call('lead', 'GET', '/api/team-calendar/people');
    expect(people.body.map((p: { name: string }) => p.name)).toContain(`Anna ${tag}`);
    // frei eingetragener Name = Kontoname → dem Konto zugeordnet, Person nur einmal in der Liste
    const own = await call('lead', 'POST', '/api/team-calendar', { kind: 'mobil', person_name: ` name LEAD-${tag}`, start_date: '2027-01-05', end_date: '2027-01-05' });
    expect(own.status).toBe(201);
    expect(own.body.person_sub).toBe(`sub-lead-${tag}`);
    await pool.query(`INSERT INTO team_calendar (kind, person_name, start_date, end_date, created_by, updated_by) VALUES ('mobil', $1, '2027-01-06', '2027-01-06', 'x', 'x')`, [`Name lead-${tag}`]);
    const people2 = (await call('lead', 'GET', '/api/team-calendar/people')).body.filter((p: { name: string }) => p.name.toLowerCase() === `name lead-${tag}`);
    expect(people2).toEqual([{ sub: `sub-lead-${tag}`, name: `Name lead-${tag}` }]);
    await pool.query("DELETE FROM team_calendar WHERE kind = 'mobil' AND lower(trim(person_name)) = lower($1)", [`Name lead-${tag}`]);

    // Eigene Kategorie: Bezeichnung wird bereinigt, steht nicht im Protokoll und zählt je nach Angabe als abwesend
    const own2 = { kind: 'freitext', label: ' Schulung\nExtern ', away: true, person_name: `Cleo ${tag}`, start_date: '2026-12-21', end_date: '2026-12-22', deputy_name: `Dora ${tag}` };
    const f = await call('lead', 'POST', '/api/team-calendar', own2);
    expect(f.status).toBe(201);
    expect(f.body).toMatchObject({ kind: 'freitext', label: 'Schulung Extern', away: true, deputy_name: `Dora ${tag}` });
    expect((await call('lead', 'POST', '/api/team-calendar', { ...own2, label: ' ', start_date: '2026-12-26', end_date: '2026-12-26' })).status).toBe(400);
    expect((await call('lead', 'POST', '/api/team-calendar', { ...own2, label: 'x'.repeat(41), start_date: '2026-12-26', end_date: '2026-12-26' })).status).toBe(400);
    expect((await call('lead', 'POST', '/api/team-calendar', { ...own2, kind: 'mobil' })).status).toBe(409);
    const dep = await call('lead', 'POST', '/api/team-calendar', { kind: 'persoenlich', person_name: `Emil ${tag}`, start_date: '2026-12-22', end_date: '2026-12-22', deputy_name: `Cleo ${tag}` });
    expect(dep.body.warnings[0]).toMatch(/selbst abwesend/);
    const here = await call('lead', 'PUT', `/api/team-calendar/${f.body.id}`, { ...own2, away: false });
    expect(here.body).toMatchObject({ away: false, deputy_name: '' });
    const back = await call('lead', 'PUT', `/api/team-calendar/${f.body.id}`, { ...own2, kind: 'dienstlich' });
    expect(back.body).toMatchObject({ kind: 'dienstlich', label: '', away: false });
    expect((await pool.query("SELECT string_agg(details::text, '') AS d FROM audit_log WHERE entity_type = 'team_calendar' AND entity_id = $1", [f.body.id])).rows[0].d).not.toContain('Schulung');
    for (const id of [f.body.id, dep.body.id]) expect((await call('lead', 'DELETE', `/api/team-calendar/${id}`)).status).toBe(200);

    // Aufbewahrung: 400 Tage nach dem Ende gelöscht
    await pool.query(`UPDATE team_calendar SET start_date = current_date - 500, end_date = current_date - 450 WHERE id = $1`, [b.body.id]);
    expect(await purgeTeamCalendar(pool)).toBeGreaterThanOrEqual(1);
    expect((await pool.query('SELECT 1 FROM team_calendar WHERE id = $1', [b.body.id])).rowCount).toBe(0);
    for (const id of [a.body.id, r.body.id]) expect((await call('lead', 'DELETE', `/api/team-calendar/${id}`)).status).toBe(200);
  });
});
