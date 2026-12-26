/**
 * On- und Offboarding, Whiteboard und CSV-Ersteller je Dienststelle gegen eine echte PostgreSQL.
 * Gina gehört zur Haupt-Dienststelle und zu A, Hugo nur zur Haupt-Dienststelle, Anna zu A, Ben zu B. Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import { offboardingNotices } from '../src/routes/offboarding.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const tag = `t${Date.now().toString(36)}`;
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Row = Record<string, unknown> & { id: string };

describe.skipIf(!HOST)('API gegen PostgreSQL: On- und Offboarding, Whiteboard und CSV-Ersteller je Dienststelle', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  let H = '', A = '', B = '';
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const sub = (who: string) => `sub-${who}-${tag}`;
  const call = async (who: string, method: Method, url: string, payload?: unknown) => {
    const tok = await new SignJWT({ typ: 'Bearer', azp: 'werkbank-frontend', preferred_username: `${who}-${tag}`, name: `${who} ${tag}`, realm_access: { roles: ['werkbank-admin'] }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(sub(who)).setIssuedAt().setExpirationTime('5m').sign(key);
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${tok}`, origin: ORIGIN } });
    let body = null; try { body = JSON.parse(res.body); } catch { body = res.body; }
    return { status: res.statusCode, body };
  };
  const make = async (who: string, url: string, body: unknown) => {
    const r = await call(who, 'POST', url, body);
    expect(r).toMatchObject({ status: 201 });
    return r.body as Row;
  };
  const ids = async (who: string, url: string) => ((await call(who, 'GET', url)).body as Row[]).map((r) => r.id);
  /** ben (B) bekommt 404, hugo (Haupt-Dienststelle, nicht bei A) darf nur lesen */
  const closed = async (list: [Method, string, unknown?][]) => {
    for (const [m, url, body] of list) {
      expect({ m, url, status: (await call('ben', m, url, body)).status }).toEqual({ m, url, status: 404 });
      if (m !== 'GET') expect({ m, url, error: (await call('hugo', m, url, body)).body.error }).toEqual({ m, url, error: 'site_forbidden' });
    }
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256'); key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 6, options: '-c search_path=werkbank' });
    const mk = async (n: string) => (await pool.query<{ id: string }>('INSERT INTO sites (name, sort_order) VALUES ($1, 90) RETURNING id', [`${n} ${tag}`])).rows[0]!.id;
    H = (await pool.query('SELECT id FROM sites WHERE is_main')).rows[0].id; A = await mk('A'); B = await mk('B');
    for (const [who, site] of [['gina', H], ['gina', A], ['hugo', H], ['anna', A], ['ben', B]] as const) {
      await pool.query(`INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $2, $3, 'admin') ON CONFLICT DO NOTHING`, [sub(who), `${who}-${tag}`, `${who} ${tag}`]);
      await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) VALUES ($1, $2, 'test') ON CONFLICT DO NOTHING`, [site, sub(who)]);
    }
    app = await buildApp({ pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultLock: { required: false }, vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }), requiredRole: 'werkbank-admin', requireMfa: true } });
  });
  afterAll(async () => { await app?.close(); await pool?.end(); });

  it('trennt das Onboarding und seine Vorlagen', async () => {
    const onb = (name: string, extra = {}) => ({ person_name: `${name} ${tag}`, role: 'uhd', start_date: '2027-02-01', username: `neu-${tag}`, ...extra });
    const tpl = [{ phase: 'day1', title: `Nur bei A ${tag}`, owner: 'it' }];
    expect((await call('anna', 'PUT', '/api/onboarding-templates/uhd', { steps: tpl })).status).toBe(200);
    const mine = await make('anna', '/api/onboarding', onb('Neu A'));
    // Derselbe Anmeldename an der anderen Dienststelle: kein Konflikt, der den fremden Ablauf verrät
    const main = await make('hugo', '/api/onboarding', onb('Neu H'));
    expect((await call('anna', 'POST', '/api/onboarding', onb('Doppelt'))).status).toBe(409);
    expect(await ids('anna', '/api/onboarding')).toEqual([mine.id]);
    expect(await ids('ben', '/api/onboarding')).toEqual([]);
    expect(await ids('hugo', '/api/onboarding')).toEqual(expect.arrayContaining([mine.id, main.id]));
    const u = `/api/onboarding/${mine.id}`;
    const d = (await call('hugo', 'GET', u)).body;
    expect(d).toMatchObject({ site_id: A, site_name: `A ${tag}`, total: 1 });
    await closed([['GET', u], ['PUT', u, { ...onb('x'), status: 'active' }], ['PUT', `${u}/steps/${d.steps[0].id}`, { done: true }], ['POST', `${u}/steps`, tpl[0]],
      ['DELETE', `${u}/steps/${d.steps[0].id}`], ['DELETE', u]]);
    expect((await call('anna', 'POST', '/api/onboarding', onb('x', { site_id: H }))).body.error).toBe('site_forbidden');
    // Vorlage: B und die Haupt-Dienststelle behalten den Standard
    expect((await call('ben', 'GET', '/api/onboarding-templates')).body.uhd.custom).toBe(false);
    expect((await call('hugo', 'GET', `/api/onboarding-templates?site=${A}`)).body.uhd.steps).toHaveLength(1);
    expect((await call('hugo', 'PUT', `/api/onboarding-templates/uhd?site=${A}`, { steps: tpl })).status).toBe(403);
    expect((await call('anna', 'GET', `/api/onboarding-templates?site=${H}`)).status).toBe(403);
    expect((await call('ben', 'DELETE', '/api/onboarding-templates/uhd')).status).toBe(200);
    expect((await call('anna', 'GET', '/api/onboarding-templates')).body.uhd.custom).toBe(true);
    expect((await call('anna', 'DELETE', u)).status).toBe(200);
    expect((await pool.query("SELECT details->>'site_id' AS s FROM audit_log WHERE action = 'onboarding.delete' AND entity_id = $1", [mine.id])).rows[0].s).toBe(A);
  });

  it('trennt das Offboarding: fremde Personen, Aufgaben und Konten bleiben verborgen', async () => {
    const off = (extra = {}) => ({ person_name: `gina ${tag}`, person_sub: sub('gina'), person_username: `gina-${tag}`, last_day: '2027-01-31', ...extra });
    await make('gina', '/api/tasks', { title: `Aufgabe A ${tag}`, assignee_subs: [sub('gina')], site_id: A });
    await make('gina', '/api/tasks', { title: `Aufgabe H ${tag}`, assignee_subs: [sub('gina')], site_id: H });
    const mine = await make('anna', '/api/offboarding', off());
    const main = await make('hugo', '/api/offboarding', off());
    expect((await call('anna', 'POST', '/api/offboarding', off())).status).toBe(409);
    const titles = async (who: string, id: string) => ((await call(who, 'GET', `/api/offboarding/${id}`)).body.inventory.tasks as { title: string }[]).map((t) => t.title);
    // Ein Offboarding von A zeigt allen nur, was zu A gehört; das der Haupt-Dienststelle alles
    expect(await titles('anna', mine.id)).toEqual([`Aufgabe A ${tag}`]);
    expect(await titles('hugo', mine.id)).toEqual([`Aufgabe A ${tag}`]);
    expect((await titles('hugo', main.id)).sort()).toEqual([`Aufgabe A ${tag}`, `Aufgabe H ${tag}`]);
    expect(await ids('anna', '/api/offboarding')).toEqual([mine.id]);
    expect(await ids('ben', '/api/offboarding')).toEqual([]);
    // Konten, Nachfolge und Suche nur von der eigenen Dienststelle
    expect((await call('anna', 'POST', '/api/offboarding', off({ person_sub: sub('hugo') }))).body.error).toBe('offboarding_account');
    expect((await call('anna', 'PUT', `/api/offboarding/${mine.id}`, off({ successor_sub: sub('hugo') }))).body.error).toBe('offboarding_successor');
    const people = async (who: string, q = '') => ((await call(who, 'GET', `/api/offboarding/people?q=${tag}${q}`)).body.people as { sub: string }[]).map((p) => p.sub).sort();
    expect(await people('anna')).toEqual([sub('anna'), sub('gina')]);
    expect(await people('hugo')).toEqual([sub('anna'), sub('ben'), sub('gina'), sub('hugo')]);
    expect(await people('hugo', `&own=1`)).toEqual([sub('gina'), sub('hugo')]);
    expect(await people('hugo', `&site=${B}`)).toEqual([sub('ben')]);
    const u = `/api/offboarding/${mine.id}`;
    const step = (await call('anna', 'GET', u)).body.steps[0].id;
    await closed([['GET', u], ['PUT', u, off()], ['POST', `${u}/status`, { status: 'cancelled' }], ['POST', `${u}/transfer`, { what: ['tasks'] }],
      ['PUT', `${u}/steps/${step}`, { done: true }], ['POST', `${u}/steps`, { phase: 'after', title: 'x', owner: 'it' }], ['DELETE', `${u}/steps/${step}`], ['DELETE', u]]);
    // Übertragen: auch wer an beiden eingetragen ist, verschiebt hier nur die Aufgaben von A
    expect((await call('gina', 'PUT', u, off({ successor_sub: sub('anna') }))).status).toBe(200);
    expect((await call('gina', 'POST', `${u}/transfer`, { what: ['tasks'] })).body.tasks).toBe(1);
    expect(await titles('hugo', main.id)).toEqual([`Aufgabe H ${tag}`]);
    // Vorlage und Glocke
    expect((await call('anna', 'PUT', '/api/offboarding-template', { steps: [{ phase: 'after', title: 'A', owner: 'it' }] })).status).toBe(200);
    expect((await call('ben', 'GET', '/api/offboarding-template')).body.custom).toBe(false);
    await pool.query('UPDATE offboardings SET last_day = current_date - 1 WHERE id = ANY($1::uuid[])', [[mine.id, main.id]]);
    await offboardingNotices(pool, `t-${tag}`);
    const bell = async (who: string) => ((await call(who, 'GET', '/api/notifications?limit=100')).body.items as { title: string }[]).filter((n) => n.title.startsWith(`Offboarding gina ${tag}`)).length;
    expect([await bell('anna'), await bell('ben'), await bell('hugo')]).toEqual([1, 0, 2]);
  });

  it('trennt Whiteboards', async () => {
    const mine = await make('anna', '/api/whiteboards', { name: `Tafel A ${tag}` });
    const main = await make('hugo', '/api/whiteboards', { name: `Tafel H ${tag}` });
    expect(await ids('anna', '/api/whiteboards')).toEqual([mine.id]);
    expect(await ids('ben', '/api/whiteboards')).toEqual([]);
    expect(await ids('hugo', '/api/whiteboards')).toEqual(expect.arrayContaining([mine.id, main.id]));
    const u = `/api/whiteboards/${mine.id}`;
    const ops = { client: 'client-1', ops: [{ op: 'del', id: 'element-1' }] };
    await closed([['GET', u], ['GET', `${u}/changes?after=0&wait=0`], ['PUT', u, { name: 'x' }], ['POST', `${u}/ops`, ops],
      ['POST', `${u}/presence`, { client: 'client-1', x: 1, y: 1, color: '#000000' }], ['DELETE', u]]);
    expect((await call('anna', 'POST', `${u}/ops`, ops)).status).toBe(200);
    expect((await call('hugo', 'GET', `${u}/changes?after=0&wait=0`)).status).toBe(200);
    const found = async (who: string) => ((await call(who, 'GET', `/api/search?q=${encodeURIComponent(`Tafel H ${tag}`)}`)).body.results as unknown[]).length;
    expect([await found('hugo'), await found('anna')]).toEqual([1, 0]);
  });

  it('trennt Adressliste und feste Felder des CSV-Erstellers', async () => {
    const put = (who: string, field: string, q = '') => call(who, 'PUT', `/api/tools/csv/settings${q}`, { fields: [field] });
    const imp = (who: string, mail: string, q = '') => call(who, 'POST', `/api/tools/csv/import${q}`, { csv: `Name;Email\nPostfach;${mail}` });
    expect([(await put('anna', 'geheim-a')).status, (await put('hugo', 'geheim-h')).status]).toEqual([200, 200]);
    expect([(await imp('anna', `p-${tag}@example.org`)).status, (await imp('hugo', `p-${tag}@example.org`)).status]).toEqual([200, 200]);
    const a = (await call('anna', 'GET', '/api/tools/csv')).body;
    expect(a).toMatchObject({ settings: { fields: ['geheim-a'] }, addresses: [{ email: `p-${tag}@example.org` }], canEdit: true, canUse: true });
    expect((await call('ben', 'GET', '/api/tools/csv')).body).toMatchObject({ addresses: [], configured: false });
    // Haupt-Dienststelle liest die Adressen von A, die Felder (Kennwort) nicht, und ändert nichts
    expect((await call('hugo', 'GET', `/api/tools/csv?site=${A}`)).body).toMatchObject({ settings: { fields: ['••••'] }, canEdit: false, canUse: false });
    expect((await call('hugo', 'GET', '/api/tools/csv')).body.settings.fields).toEqual(['geheim-h']);
    const sel = { ids: [a.addresses[0].id] };
    for (const st of [await put('hugo', 'x', `?site=${A}`), await imp('hugo', 'x@example.org', `?site=${A}`), await call('hugo', 'POST', `/api/tools/csv/export?site=${A}`, sel),
      await call('anna', 'GET', `/api/tools/csv?site=${H}`)]) expect(st.status).toBe(403);
    expect((await call('anna', 'POST', '/api/tools/csv/export', sel)).body).toContain(`p-${tag}@example.org;geheim-a`);
    // Fremde Adresse: keine Zeile
    expect((await call('hugo', 'POST', '/api/tools/csv/export', sel)).body).not.toContain(tag);
    await pool.query("DELETE FROM tool_settings WHERE key = 'csv.settings'");
    await pool.query('DELETE FROM csv_addresses WHERE email = $1', [`p-${tag}@example.org`]);
  });
});
