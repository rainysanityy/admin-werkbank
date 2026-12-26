/**
 * Standorte, Trennung im Vault und Austausch gegen eine echte PostgreSQL.
 * Anna gehört zu A, Ben zu B, Cora zu keiner Dienststelle, Gina zur Haupt-Dienststelle. Läuft nur mit TEST_DB_HOST (CI-Job „Datenbank“).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { PortalSites } from '../src/portalSites.js';
import { runNoticeJob } from '../src/notify.js';
import { expireTransfers } from '../src/routes/vaultTransfers.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const tag = `o${Date.now().toString(36)}`;
const p12 = readFileSync(join(__dirname, 'fixtures/ec-aes.p12')).toString('base64');
type Row = Record<string, unknown> & { id: string; name: string };

describe.skipIf(!HOST)('API gegen PostgreSQL: Dienststellen und Austausch', () => {
  let app: FastifyInstance;
  let options: Parameters<typeof buildApp>[0];
  let pool: pg.Pool;
  let key: KeyLike;
  let A = '', B = '', C = '';
  /** Nachgestelltes Service-Portal: merkt sich die Aufrufe, antwortet mit `answer` */
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let answer: () => Promise<Response> = async () => new Response('{}');
  const crypto = createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null);
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const sub = (who: string) => `sub-${who}-${tag}`;
  const sign = (claims: Record<string, unknown>, subject: string) => new SignJWT({ typ: 'Bearer', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(key);
  const send = async (tok: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${tok}`, origin: ORIGIN } });
    let body = null; try { body = JSON.parse(res.body); } catch { body = res.body; }
    return { status: res.statusCode, body };
  };
  const call = async (who: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
    send(await sign({ azp: 'werkbank-frontend', preferred_username: `${who}-${tag}`, name: `${who} ${tag}`, realm_access: { roles: [who === 'uhd' ? 'werkbank-uhd' : 'werkbank-admin'] }, amr: ['pwd', 'otp'], sid: `s-${who}` }, sub(who)), method, url, payload);
  const portal = async (payload: unknown) =>
    send(await sign({ azp: 'servicerequest-werkbank', preferred_username: 'service-account', realm_access: { roles: ['werkbank-integration'] } }, 'sub-sa'), 'POST', '/api/integration/sites', payload);
  const unlock = (who: string) => pool.query(`INSERT INTO vault_unlocks (sub, sid, expires_at) VALUES ($1, $2, now() + interval '10 minutes') ON CONFLICT (sub, sid) DO UPDATE SET expires_at = EXCLUDED.expires_at`, [sub(who), `s-${who}`]);
  const create = async (who: string, body: Record<string, unknown>) => {
    const r = await call(who, 'POST', '/api/vault', body);
    expect(r.status).toBe(201);
    return r.body.id as string;
  };
  const pw = (who: string, name: string, site_id?: string, password = 'Geheim-1!') =>
    create(who, { kind: 'password', name: `${name} ${tag}`, username: 'root', url: 'https://10.0.0.1', description: 'Notiz', tags: ['x'], site_id, secret: { password } });
  const names = async (who: string) => ((await call(who, 'GET', '/api/vault')).body as Row[]).map((i) => i.id);
  const transfer = async (who: string, item: string, to: string, extra: Record<string, unknown> = {}) => call(who, 'POST', `/api/vault/${item}/transfers`, { to_site: to, purpose: 'Umzug', ...extra });
  const bell = async (who: string) => ((await call(who, 'GET', '/api/notifications?limit=100')).body.items as { title: string }[]).map((n) => n.title);
  const enc = async (id: string) => (await pool.query('SELECT status, enc_data, enc_key_id, source_deleted FROM vault_transfers WHERE id = $1', [id])).rows[0];

  /** Aktion als Mitglied der Haupt-Dienststelle (Server, Honeypots und Ausrollen gibt es nur dort) */
  const asMain = async <T>(who: string, fn: () => Promise<T>): Promise<T> => {
    await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) SELECT id, $1, 'test' FROM sites WHERE is_main`, [sub(who)]);
    try { return await fn(); } finally { await pool.query('DELETE FROM site_admins WHERE sub = $1 AND site_id = (SELECT id FROM sites WHERE is_main)', [sub(who)]); }
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256'); key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 6, options: '-c search_path=werkbank' });
    const mk = async (n: string) => (await pool.query<{ id: string }>('INSERT INTO sites (name, sort_order) VALUES ($1, 90) RETURNING id', [`${n} ${tag}`])).rows[0]!.id;
    A = await mk('A'); B = await mk('B'); C = await mk('C');
    for (const w of ['anna', 'ben', 'cora', 'dora', 'gina']) {
      await pool.query(`INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $2, $3, 'admin')`, [sub(w), `${w}-${tag}`, `${w} ${tag}`]);
      await unlock(w);
    }
    await unlock('uhd');
    await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) VALUES ($1, $2, 'test'), ($3, $4, 'test')`, [A, sub('anna'), B, sub('ben')]);
    await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) SELECT id, $1, 'test' FROM sites WHERE is_main`, [sub('gina')]);
    options = {
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: crypto, vaultLock: { required: true, minutes: 10 },
      portalSites: new PortalSites({ url: 'https://srp.test', token: async () => 't',
        fetchImpl: (async (url: URL, init: RequestInit) => { sent.push({ path: url.pathname.replace('/api/integration/werkbank/sites', ''), body: JSON.parse(String(init.body)) }); return answer(); }) as typeof fetch }),
      tls: { dir: mkdtempSync(join(tmpdir(), 'wb-tls-')), proxyAddr: '127.0.0.1:1' }, deployTargets: [`ziel-${tag}`],
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true, integration: { azp: 'servicerequest-werkbank', role: 'werkbank-integration' } },
    };
    app = await buildApp(options);
  });
  afterAll(async () => { await app?.close(); await pool?.end(); });

  it('Dienststelle und Ticketsystem entstehen zusammen oder gar nicht', async () => {
    const name = `Süd ${tag}`;
    const row = async () => (await pool.query('SELECT id, name, active, portal_id FROM sites WHERE name = $1', [name])).rows[0];
    const reply = (status: number, body: object = {}) => async () => new Response(JSON.stringify(body), { status });
    const lostReply = async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); };
    const body = { name, active: true, ticket: true, phone: '030 12', startValues: true };

    // Lehnt das Portal ab, fehlt es oder antwortet es nicht, bleibt nichts zurück
    for (const [a, status, code, calls] of [[reply(409, { message: 'Name vergeben' }), 409, 'portal_rejected', 1], [reply(404), 409, 'portal_not_ready', 1], [reply(401), 502, 'portal_denied', 1],
      [reply(500), 502, 'portal_error', 1], [async () => { throw new TypeError('fetch failed'); }, 502, 'portal_unreachable', 1], [lostReply, 504, 'portal_timeout', 2]] as const) {
      sent.length = 0; answer = a;
      const r = await call('gina', 'POST', '/api/sites', body);
      expect([r.status, r.body.error, sent.length]).toEqual([status, code, calls]);
      expect(await row()).toBeUndefined();
    }
    // Die Wiederholung nach verlorener Antwort nutzt dieselbe Kennung
    expect(sent[0]!.body).toEqual(sent[1]!.body);

    // Nur Admins der Haupt-Dienststelle, und ein vergebener Name erreicht das Portal gar nicht
    sent.length = 0; answer = reply(201);
    expect((await call('anna', 'POST', '/api/sites', body)).status).toBe(403);
    expect((await call('gina', 'POST', '/api/sites', { ...body, name: `A ${tag}` })).body.error).toBe('site_exists');
    expect(sent).toEqual([]);

    // Das Portal schickt seine Liste schon, bevor die Werkbank gespeichert hat: kein zweiter Eintrag
    let list: Promise<{ status: number }> | null = null;
    answer = async () => { list ??= portal({ sites: [{ id: sent[0]!.body.id, name, active: true }] }); await new Promise((r) => setTimeout(r, 50)); return new Response('{}', { status: 201 }); };
    expect((await call('gina', 'POST', '/api/sites', body)).status).toBe(201);
    expect((await list!).status).toBe(200);
    const s = await row();
    expect(sent).toEqual([{ path: '', body: { id: s.portal_id, name, active: true, phone: '030 12', startValues: true, actor: `gina-${tag}` } }]);
    const shown = ((await call('gina', 'GET', '/api/sites')).body.sites as Row[]).find((x) => x.id === s.id)!;
    expect([shown.portal, shown.portal_link]).toEqual([true, `https://srp.test/admin/dienststellen/${s.portal_id}`]);

    // Bearbeiten an derselben Stelle: ändern, ausschalten, wieder einschalten
    sent.length = 0; answer = reply(422, { message: 'Mindestens eine Dienststelle muss wählbar bleiben' });
    const last = await call('gina', 'PUT', `/api/sites/${s.id}`, { name, active: false });
    expect([last.status, last.body.message]).toEqual([409, 'Service-Portal: Mindestens eine Dienststelle muss wählbar bleiben']);
    expect((await row()).active).toBe(true);
    answer = reply(200);
    expect((await call('gina', 'PUT', `/api/sites/${s.id}`, { name, active: false })).status).toBe(200);
    expect(sent[1]).toEqual({ path: `/${s.portal_id}`, body: { name, active: false, actor: `gina-${tag}` } });
    expect(await row()).toMatchObject({ active: false, portal_id: s.portal_id });
    expect((await call('gina', 'PUT', `/api/sites/${s.id}`, { name, active: true, ticket: false })).status).toBe(200);
    expect(sent[2]!.path).toBe(`/${s.portal_id}/delete`);
    expect((await row()).portal_id).toBeNull();
    expect((await call('gina', 'PUT', `/api/sites/${s.id}`, { name, active: true, ticket: true })).status).toBe(200);
    expect([sent[3]!.path, sent[3]!.body.id]).toEqual(['', (await row()).portal_id]);

    // Ohne Ticketsystem erfährt das Portal nichts
    sent.length = 0;
    expect((await call('gina', 'POST', '/api/sites', { name: `Ohne ${tag}` })).status).toBe(201);
    expect(sent).toEqual([]);
    await pool.query('UPDATE sites SET portal_id = NULL WHERE id = $1', [s.id]);
  });

  it('Einträge eines anderen Standorts gibt es für fremde Admins nirgends', async () => {
    const id = await create('anna', { kind: 'tls', name: `Zert ${tag}`, secret: { p12, p12Password: 'Geheim123!' } });
    const note = await create('anna', { kind: 'note', name: `Notiz ${tag}`, secret: { text: 'geheim' } });
    const share = await call('anna', 'POST', `/api/vault/${id}/shares`, { format: 'cert' });
    expect(share.status).toBe(201);
    expect(await names('anna')).toEqual(expect.arrayContaining([id, note]));
    const before = (await pool.query('SELECT name, updated_at FROM vault_items WHERE id = $1', [id])).rows[0];
    for (const who of ['ben', 'cora']) {
      expect(await names(who)).not.toContain(id);
      for (const [m, url, body] of [
        ['POST', `/api/vault/${id}/reveal`], ['GET', `/api/vault/${id}/cert.pem`], ['PUT', `/api/vault/${id}`, { name: 'x' }], ['DELETE', `/api/vault/${id}`],
        ['POST', `/api/vault/${id}/rdp-lock`], ['GET', `/api/vault/${id}/shares`], ['POST', `/api/vault/${id}/shares`, { format: 'cert' }],
        ['PUT', `/api/vault/${id}/deploy`, { targets: [`ziel-${tag}`] }], ['POST', `/api/vault/${id}/transfers`, { to_site: B, purpose: 'x' }],
        ['DELETE', `/api/vault/shares/${share.body.id}`], ['POST', '/api/security/decoys', { kind: 'vault', vault_item_id: id }],
      ] as ['GET' | 'POST' | 'PUT' | 'DELETE', string, unknown?][]) {
        expect({ url, who, status: (await call(who, m, url, body)).status }).toEqual({ url, who, status: /deploy/.test(url) ? 403 : 404 });
      }
      const text = JSON.stringify([(await call(who, 'GET', `/api/search?q=${tag}`)).body, (await call(who, 'GET', '/api/certs')).body, (await call(who, 'GET', '/api/home')).body.certs,
        (await call(who, 'GET', '/api/dashboard')).body.expiringCerts, (await call(who, 'GET', '/api/vault/hygiene')).body]);
      expect(text).not.toContain(`Zert ${tag}`);
      expect(text).not.toContain(`Notiz ${tag}`);
    }
    expect((await call('uhd', 'GET', '/api/vault')).status).toBe(403);
    expect((await call('uhd', 'GET', '/api/vault/transfers')).status).toBe(403);
    expect((await call('uhd', 'GET', '/api/sites')).status).toBe(403);
    expect((await pool.query('SELECT name, updated_at FROM vault_items WHERE id = $1', [id])).rows[0]).toEqual(before);
    expect(JSON.stringify((await asMain('anna', () => call('anna', 'GET', '/api/certs'))).body)).toContain(`Zert ${tag}`);
    expect((await call('anna', 'DELETE', `/api/vault/shares/${share.body.id}`)).status).toBe(200);
  });

  it('Anlegen nur an eigenen Standorten; eigene SSH-Schlüssel bleiben auch ohne Zuordnung sichtbar', async () => {
    expect((await call('anna', 'POST', '/api/vault', { kind: 'note', name: 'x', site_id: B, secret: { text: 'x' } })).body.error).toBe('site_forbidden');
    expect((await call('cora', 'POST', '/api/vault', { kind: 'note', name: 'x', secret: { text: 'x' } })).body.error).toBe('site_none');
    const id = await pw('ben', 'Rdp', B);
    expect((await call('ben', 'POST', `/api/vault/${id}/rdp-lock`)).status).toBe(200);
    await pool.query('UPDATE vault_items SET owner_sub = $2 WHERE id = $1', [id, sub('cora')]);
    expect(await names('cora')).toContain(id);
    expect(await names('ben')).not.toContain(id);
  });

  it('selbst angelegtes Kennwort ist nach dem Ausscheiden aus dem Standort nicht mehr für RDP nutzbar', async () => {
    const id = await pw('ben', 'RDP-Wahl', B);
    const creds = async () => ((await asMain('ben', () => call('ben', 'GET', '/api/rdp/credentials'))).body as Row[]).map((x) => x.id);
    expect(await creds()).toContain(id);
    await pool.query('UPDATE vault_items SET site_id = $2 WHERE id = $1', [id, A]);
    expect(await creds()).not.toContain(id);
  });

  it('Übergabe: Paket verschlüsselt, Ziel sieht keinen Inhalt, Annahme legt eigenen Eintrag an', async () => {
    const id = await pw('anna', 'iDRAC', A);
    const t = await transfer('anna', id, B, { days: 2 });
    expect(t.status).toBe(201);
    expect(await bell('ben')).toContain(`Übergabe von A ${tag}: iDRAC ${tag}`);
    expect(await bell('cora')).not.toContain(`Übergabe von A ${tag}: iDRAC ${tag}`);
    expect((await transfer('anna', id, B)).body.error).toBe('transfer_open');
    const raw = (await pool.query('SELECT enc_key_id, enc_iv, enc_tag, enc_data FROM vault_transfers WHERE id = $1', [t.body.id])).rows[0];
    expect(raw.enc_data.toString('utf8')).not.toContain('Geheim');
    // eigener Kontext: das Paket lässt sich nicht als Vault-Eintrag entschlüsseln
    await expect(crypto.unseal(id, { keyId: raw.enc_key_id, iv: raw.enc_iv, tag: raw.enc_tag, data: raw.enc_data })).rejects.toThrow();

    const listed = (await call('ben', 'GET', '/api/vault/transfers')).body as Row[];
    const mine = listed.find((x) => x.id === t.body.id)!;
    expect(mine).toMatchObject({ item_name: `iDRAC ${tag}`, incoming: true, outgoing: false, status: 'pending' });
    expect(JSON.stringify(listed)).not.toMatch(/enc_|10\.0\.0\.1|Geheim/);
    expect((await call('cora', 'GET', '/api/vault/transfers')).body).toEqual([]);
    expect(await names('ben')).not.toContain(id);

    // Nur der Zielstandort entscheidet, nur der Absender zieht zurück
    for (const [who, what] of [['anna', 'accept'], ['cora', 'accept'], ['anna', 'decline'], ['cora', 'decline'], ['ben', 'revoke'], ['cora', 'revoke']] as const) {
      expect({ who, what, status: (await call(who, 'POST', `/api/vault/transfers/${t.body.id}/${what}`, {})).status }).toEqual({ who, what, status: 404 });
    }
    expect((await call('uhd', 'POST', `/api/vault/transfers/${t.body.id}/accept`)).status).toBe(403);

    const ok = await call('ben', 'POST', `/api/vault/transfers/${t.body.id}/accept`);
    expect(ok.status).toBe(201);
    expect(ok.body.id).not.toBe(id);
    expect((await call('ben', 'POST', `/api/vault/${ok.body.id}/reveal`)).body.secret).toEqual({ password: 'Geheim-1!' });
    const got = ((await call('ben', 'GET', '/api/vault')).body as Row[]).find((x) => x.id === ok.body.id);
    expect(got).toMatchObject({ name: `iDRAC ${tag}`, username: 'root', url: 'https://10.0.0.1', tags: ['x'], site_name: `B ${tag}`, host_id: null });
    expect((await call('anna', 'POST', `/api/vault/${ok.body.id}/reveal`)).status).toBe(404);
    expect(await names('anna')).toContain(id); // Original bleibt
    expect(await enc(t.body.id)).toMatchObject({ status: 'accepted', enc_data: null, enc_key_id: null, source_deleted: null });
    expect((await call('ben', 'POST', `/api/vault/transfers/${t.body.id}/accept`)).body.error).toBe('transfer_done');
    expect(await bell('anna')).toContain(`Angenommen von B ${tag}: iDRAC ${tag}`);
    // der Absender erfährt die Kennung des neuen Eintrags nicht
    expect(((await call('anna', 'GET', '/api/vault/transfers')).body as Row[]).find((x) => x.id === t.body.id)!['new_item_id']).toBeNull();
    const log = await pool.query(`SELECT details::text AS d FROM audit_log WHERE action LIKE 'vault.transfer%' AND details::text LIKE $1`, [`%${t.body.id}%`]);
    expect(log.rowCount).toBe(2);
    expect(JSON.stringify(log.rows)).not.toContain('Geheim');
  });

  it('gleichzeitiges Annehmen legt genau einen Eintrag an', async () => {
    const id = await pw('anna', 'Rennen', A);
    const t = (await transfer('anna', id, B)).body.id;
    const r = await Promise.all([1, 2, 3].map(() => call('ben', 'POST', `/api/vault/transfers/${t}/accept`)));
    expect(r.map((x) => x.status).sort()).toEqual([201, 409, 409]);
    expect((await pool.query('SELECT 1 FROM vault_items WHERE site_id = $1 AND name = $2', [B, `Rennen ${tag}`])).rowCount).toBe(1);
  });

  it('Zertifikat: Schlüssel und Ablaufdaten kommen mit, nichts wird ausgerollt; danach löschen nur unverändert und unbenutzt', async () => {
    const zert = ((await call('anna', 'GET', '/api/vault')).body as Row[]).find((x) => x.name === `Zert ${tag}`)!;
    await pool.query('INSERT INTO cert_deployments (target, vault_item_id, assigned_by) VALUES ($1, $2, $3)', [`ziel-${tag}`, zert.id, 'test']);
    // Ziel nutzt ein Zertifikat von A: B kann es weder ersetzen noch neu ausrollen
    const t = (await transfer('anna', zert.id, B, { delete_source: true })).body.id;
    const ok = await call('ben', 'POST', `/api/vault/transfers/${t}/accept`);
    expect(ok.body.source_deleted).toBe(false); // noch ausgerollt
    expect(await names('anna')).toContain(zert.id);
    const got = ((await call('ben', 'GET', '/api/vault')).body as Row[]).find((x) => x.id === ok.body.id)!;
    for (const k of ['cert_sha256', 'cert_not_after', 'cert_not_before', 'cert_subject', 'secret_fields']) expect(got[k]).toEqual(zert[k]);
    expect((await call('ben', 'GET', `/api/vault/${got.id}/cert.pem`)).body).toContain('BEGIN CERTIFICATE');
    expect((await pool.query('SELECT vault_item_id FROM cert_deployments WHERE target = $1', [`ziel-${tag}`])).rows[0].vault_item_id).toBe(zert.id);
    expect((await call('ben', 'POST', `/api/vault/deploy/ziel-${tag}/retry`)).body.error).toBe('site_scope');
    await asMain('ben', async () => {
      expect((await call('ben', 'PUT', `/api/vault/${got.id}/deploy`, { targets: [`ziel-${tag}`] })).body.error).toBe('deploy_site');
      expect((await call('ben', 'POST', `/api/vault/deploy/ziel-${tag}/retry`)).body.error).toBe('deploy_site');
      expect((await call('ben', 'POST', `/api/vault/deploy/ziel-${tag}/rollback`)).body.error).toBe('deploy_site');
    });
    await pool.query('DELETE FROM cert_deployments WHERE target = $1', [`ziel-${tag}`]);

    const del = async (change: boolean) => {
      const id = await pw('anna', `Weg-${change}`, A);
      const tr = (await transfer('anna', id, B, { delete_source: true })).body.id;
      if (change) await call('anna', 'PUT', `/api/vault/${id}`, { name: `Geändert ${tag}` });
      return { r: (await call('ben', 'POST', `/api/vault/transfers/${tr}/accept`)).body.source_deleted, still: (await names('anna')).includes(id) };
    };
    expect(await del(false)).toEqual({ r: true, still: false });
    expect(await del(true)).toEqual({ r: false, still: true });
  });

  it('SSH-Schlüssel, RDP-Zugänge, falsche Ziele und zu lange Fristen werden abgewiesen', async () => {
    const id = await pw('anna', 'Regeln', A);
    expect((await transfer('anna', id, A)).body.error).toBe('transfer_same_site');
    expect((await transfer('anna', id, C)).body.error).toBe('transfer_no_admins');
    expect((await transfer('anna', id, randomUUID())).body.error).toBe('transfer_site');
    expect((await transfer('anna', id, B, { days: 8 })).status).toBe(400);
    expect((await transfer('anna', id, B, { purpose: '' })).status).toBe(400);
    await pool.query('UPDATE sites SET active = false WHERE id = $1', [B]);
    expect((await transfer('anna', id, B)).body.error).toBe('transfer_site');
    await pool.query('UPDATE sites SET active = true WHERE id = $1', [B]);
    expect((await call('anna', 'POST', `/api/vault/${id}/rdp-lock`)).status).toBe(200);
    expect((await transfer('anna', id, B)).body.error).toBe('transfer_kind');
    const keys = JSON.parse(readFileSync(join(__dirname, 'fixtures/ssh-test-keys.json'), 'utf8'));
    const pem = JSON.stringify(keys).match(/-----BEGIN OPENSSH PRIVATE KEY-----[^"]+/)![0].replace(/\\n/g, '\n');
    const ssh = await create('anna', { kind: 'ssh', name: `SSH ${tag}`, secret: { privateKey: pem } });
    expect((await transfer('anna', ssh, B)).body.error).toBe('transfer_kind');
  });

  it('Ablehnen, Zurückziehen und Ablauf löschen das Paket sofort', async () => {
    const id = await pw('anna', 'Ende', A);
    const t1 = (await transfer('anna', id, B)).body.id;
    expect((await call('ben', 'POST', `/api/vault/transfers/${t1}/decline`, { note: 'falscher Server' })).status).toBe(200);
    expect(await enc(t1)).toMatchObject({ status: 'declined', enc_data: null });
    const t2 = (await transfer('anna', id, B)).body.id;
    expect((await call('anna', 'POST', `/api/vault/transfers/${t2}/revoke`)).status).toBe(200);
    expect(await enc(t2)).toMatchObject({ status: 'revoked', enc_data: null });
    expect((await call('ben', 'POST', `/api/vault/transfers/${t2}/accept`)).body.error).toBe('transfer_done');
    const t3 = (await transfer('anna', id, B)).body.id;
    await pool.query(`UPDATE vault_transfers SET expires_at = now() - interval '1 second' WHERE id = $1`, [t3]);
    expect((await call('ben', 'POST', `/api/vault/transfers/${t3}/accept`)).body.error).toBe('transfer_expired');
    await expireTransfers(pool);
    expect(await enc(t3)).toMatchObject({ status: 'expired', enc_data: null });
    expect(await bell('anna')).toContain(`Übergabe abgelaufen: Ende ${tag}`);
    expect(await names('anna')).toContain(id);
    // ohne entsperrten Vault geht nichts
    const t4 = (await transfer('anna', id, B)).body.id;
    await pool.query('DELETE FROM vault_unlocks WHERE sub = $1', [sub('ben')]);
    expect((await call('ben', 'POST', `/api/vault/transfers/${t4}/accept`)).body.error).toBe('vault_locked');
    expect((await call('ben', 'GET', '/api/vault/transfers')).body.error).toBe('vault_locked');
    await unlock('ben');
  });

  it('Zuordnung: nicht sich selbst, entfernen nur als Admin des Standorts, letzter Admin bleibt', async () => {
    const add = (who: string, site: string, whom: string) => call(who, 'POST', `/api/sites/${site}/admins`, { sub: sub(whom) });
    const del = (who: string, site: string, whom: string) => call(who, 'DELETE', `/api/sites/${site}/admins/${sub(whom)}`);
    expect((await add('cora', A, 'cora')).body.error).toBe('site_forbidden');
    expect((await add('gina', A, 'gina')).body.error).toBe('site_self');
    expect((await del('cora', A, 'anna')).body.error).toBe('site_forbidden');
    expect((await del('anna', A, 'anna')).body.error).toBe('site_last_admin');
    expect((await add('anna', A, 'uhd')).body.error).toBe('site_not_admin');
    // leere Dienststelle: nur die Haupt-Dienststelle ordnet zu, auch sich selbst
    expect((await add('dora', C, 'dora')).body.error).toBe('site_forbidden');
    expect((await add('gina', C, 'gina')).status).toBe(201);
    // niemand trägt über Bande jemanden in der Haupt-Dienststelle ein
    const main = (await pool.query<{ id: string }>('SELECT id FROM sites WHERE is_main')).rows[0]!.id;
    expect((await add('ben', main, 'anna')).body.error).toBe('site_forbidden');
    expect((await call('ben', 'POST', '/api/sites', { name: `X ${tag}` })).body.error).toBe('site_main_only');
    const seen = (await call('ben', 'GET', '/api/sites')).body;
    expect(seen.sites.map((s: Row) => s.id)).toEqual([B]);
    expect(seen.main).toBe(false);
    expect((await call('gina', 'GET', '/api/sites')).body.sites.length).toBeGreaterThan(3);
    expect((await add('anna', A, 'cora')).status).toBe(201);
    for (const w of ['anna', 'gina']) expect(await bell(w)).toContain(`cora ${tag} ist jetzt Admin an der Dienststelle A ${tag}`);
    expect(await bell('ben')).not.toContain(`cora ${tag} ist jetzt Admin an der Dienststelle A ${tag}`);
    expect((await names('cora')).length).toBeGreaterThan(0);
    expect((await del('cora', A, 'cora')).status).toBe(200);
    expect((await pool.query(`SELECT 1 FROM audit_log WHERE action IN ('site.admin.add','site.admin.remove') AND entity_id = $1`, [A])).rowCount).toBeGreaterThanOrEqual(3);
  });

  it('Protokoll, Ausrollen und Honeypots nennen fremden Admins keine Einträge; die Haupt-Dienststelle sieht das Protokoll ganz', async () => {
    const id = await pw('anna', 'Verborgen', A);
    await call('anna', 'POST', `/api/vault/${id}/reveal`);
    const dep = ((await call('anna', 'GET', '/api/vault')).body as Row[]).find((x) => x.name === `Zert ${tag}`)!;
    await pool.query('INSERT INTO cert_deployments (target, vault_item_id, assigned_by) VALUES ($1, $2, $3)', [`ziel-${tag}`, dep.id, 'test']);
    await pool.query(`INSERT INTO cert_rollouts (id, target, vault_item_id, item_name, sha256, kind, status, message, started_by) VALUES ($1, $2, $3, $4, '', 'manual', 'ok', $4, 'anna')`,
      [randomUUID(), `ziel-${tag}`, dep.id, `Zert ${tag}`]);
    expect((await asMain('anna', () => call('anna', 'POST', '/api/security/decoys', { kind: 'vault', vault_item_id: id }))).status).toBe(201);
    await call('anna', 'POST', `/api/vault/${id}/reveal`);
    const read = async (who: string) => JSON.stringify([(await call(who, 'GET', '/api/audit?pageSize=100')).body, (await call(who, 'GET', '/api/audit?pageSize=100&entity=vault')).body,
      (await call(who, 'GET', '/api/admin/cert-rollouts')).body, (await call(who, 'GET', '/api/security/decoys')).body, (await call(who, 'GET', '/api/security/decoys/hits')).body, (await call(who, 'GET', '/api/home')).body, await bell(who)]);
    for (const who of ['anna', 'gina']) expect(await read(who)).toContain(`Verborgen ${tag}`);
    // „iDRAC“ hat A an B übergeben, den eigenen Eintrag darf B kennen
    for (const who of ['ben', 'cora']) for (const secret of ['Verborgen', 'Regeln']) expect(await read(who)).not.toContain(`${secret} ${tag}`);
    expect(await read('ben')).toContain(`iDRAC ${tag}`);
    expect(await read('cora')).not.toContain(`Zert ${tag}`);
    expect((await call('ben', 'GET', '/api/audit')).body.limited).toBe(true);
    expect((await call('ben', 'GET', '/api/audit/export')).body.error).toBe('site_main_only');
    expect((await call('gina', 'GET', '/api/audit/export')).status).toBe(200);
    // Vault-Inhalte bleiben auch für die Haupt-Dienststelle getrennt
    expect((await call('gina', 'POST', `/api/vault/${id}/reveal`)).status).toBe(404);
    await pool.query('DELETE FROM honeytokens WHERE vault_item_id = $1', [id]);
    await pool.query('DELETE FROM cert_deployments WHERE target = $1', [`ziel-${tag}`]);
  });

  it('Zertifikatswarnung geht nur an die Admins des Standorts', async () => {
    await pool.query(`UPDATE vault_items SET cert_not_after = now() + interval '5 days' WHERE name = $1 AND site_id = $2`, [`Zert ${tag}`, A]);
    await runNoticeJob(pool, {});
    const hit = (l: string[]) => l.some((t) => t.includes(`Zert ${tag}`) && t.startsWith('Zertifikat läuft'));
    expect(hit(await bell('anna'))).toBe(true);
    expect(hit(await bell('cora'))).toBe(false);
  });

  it('Portal schickt die Liste der Dienststellen: stabile Kennung, Umbenennen, Namenstausch, Wegfall; Zuordnungen bleiben', async () => {
    expect((await call('gina', 'POST', '/api/sites', { name: `D ${tag}` })).status).toBe(201);
    expect((await call('gina', 'POST', '/api/sites', { name: `d ${tag}` })).body.error).toBe('site_exists');
    expect((await call('anna', 'POST', '/api/integration/sites', { sites: [{ id: randomUUID(), name: 'x', active: true }] })).status).toBe(403);
    // alle vorhandenen Standorte mitschicken, damit andere Tests weiterlaufen
    const cur = (await pool.query<{ name: string; active: boolean }>('SELECT name, active FROM sites')).rows.map((s) => ({ id: randomUUID(), ...s }));
    try {
      expect((await portal({ sites: [] })).status).toBe(400);
      expect((await portal({ sites: cur })).status).toBe(200);
      expect((await portal({ sites: cur })).body.changed).toBe(0);
      // reine Werkbank-Dienststelle: das Portal kennt sie nicht und lässt sie in Ruhe
      const own = (await call('gina', 'POST', '/api/sites', { name: `Eigen ${tag}` })).body.id as string;
      expect((await portal({ sites: cur })).body.changed).toBe(0);
      expect((await call('gina', 'GET', '/api/sites')).body.sites.find((x: Row) => x.id === own)).toMatchObject({ portal: false, active: true });
      expect((await call('gina', 'PUT', `/api/sites/${own}`, { name: `Eigen2 ${tag}` })).status).toBe(200);
      // im Portal auf denselben Namen umbenannt: beide bleiben; neu angelegt mit gleichem Namen: verbunden
      const toOwn = cur.map((x) => (x.name === `C ${tag}` ? { ...x, name: `Eigen2 ${tag}` } : x));
      expect((await portal({ sites: toOwn })).status).toBe(200);
      expect((await portal({ sites: toOwn })).body.changed).toBe(0);
      expect((await pool.query('SELECT name FROM sites WHERE id = $1', [C])).rows[0].name).toBe(`Eigen2 ${tag} (Portal)`);
      const linked = { id: randomUUID(), name: ` eigen2 ${tag}`, active: true };
      expect((await portal({ sites: [...cur, linked] })).status).toBe(200);
      expect((await pool.query('SELECT portal_id FROM sites WHERE id = $1', [own])).rows[0].portal_id).toBe(linked.id);
      cur.push({ ...linked, name: linked.name.trim() });
      // Ohne eingerichtete Kopplung pflegt nur das Portal die Dienststellen mit Ticketsystem
      const coupled = app;
      app = await buildApp({ ...options, portalSites: null });
      expect((await call('gina', 'PUT', `/api/sites/${A}`, { name: `Z ${tag}` })).body.error).toBe('site_portal');
      expect((await call('gina', 'POST', '/api/sites', { name: `Z ${tag}`, ticket: true })).body.error).toBe('site_portal');
      expect((await call('gina', 'GET', '/api/sites')).body.ticketsystem).toBe(false);
      await app.close();
      app = coupled;
      const swap = cur.filter((s) => s.name !== `D ${tag}`).map((s) => ({ ...s, name: s.name === `A ${tag}` ? `B ${tag}` : s.name === `B ${tag}` ? `A ${tag}` : s.name }));
      expect((await portal({ sites: [...swap, { id: randomUUID(), name: `D ${tag}`, active: true }] })).status).toBe(200);
      const rows = (await pool.query<Row & { active: boolean }>('SELECT id, name, active FROM sites WHERE name LIKE $1', [`%${tag}%`])).rows;
      expect(rows.find((r) => r.id === A)!.name).toBe(`B ${tag}`);
      expect(rows.find((r) => r.id === B)!.name).toBe(`A ${tag}`);
      expect(rows.filter((r) => r.name.startsWith(`D ${tag}`)).map((r) => r.active).sort()).toEqual([false, true]); // alter D deaktiviert, neuer D ohne Admins
      expect((await pool.query('SELECT sub FROM site_admins WHERE site_id = $1', [A])).rows).toEqual([{ sub: sub('anna') }]);
      expect(await names('ben')).not.toEqual(await names('anna'));
    } finally { await pool.query('UPDATE sites SET portal_id = NULL'); }
  });

  it('Übersicht: Lagerstand je Dienststelle und wer trotz Zuordnung alles sieht, nur für die Haupt-Dienststelle', async () => {
    const site = (await call('gina', 'POST', '/api/sites', { name: `Übersicht ${tag}` })).body.id as string;
    await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) VALUES ($1, $2, 't'), ($1, $3, 't')`, [site, sub('gina'), sub('ben')]);
    await pool.query(`INSERT INTO stock_articles (category, name, serialized, min_quantity, quantity, created_by, updated_by, site_id)
      VALUES ('mouse', 'knapp', false, 5, 2, 't', 't', $1), ('mouse', 'genug', false, 1, 2, 't', 't', $1)`, [site]);
    const of = async (who: string) => ((await call(who, 'GET', '/api/sites')).body.sites as Record<string, unknown>[]).find((x) => x.id === site)!;
    const main = await of('gina');
    expect(main).toMatchObject({ hosts: 0, down: 0, articles: 2, low: 1, lent: 0, items: 0, expiring: 0, waiting: 0 });
    expect(main.see_all).toHaveLength(1);
    expect(await of('ben')).toMatchObject({ articles: 2, low: 1, see_all: [] });
    await pool.query('DELETE FROM stock_articles WHERE site_id = $1', [site]);
    await pool.query('DELETE FROM site_admins WHERE site_id = $1', [site]);
  });

  it('Wer nicht zur Haupt-Dienststelle gehört, kommt an keine Seite, die die ganze Werkbank betrifft', async () => {
    const routes: string[] = ['/api/recordings', '/api/recordings/retention', '/api/access-reviews', '/api/admin/tls', '/api/tools/permissions',
      '/api/admin/users', '/api/admin/roles', '/api/admin/hardening', '/api/admin/cert-rollouts', '/api/vault/openbao', '/api/vault/../admin/users', '/api/vault/%2e%2e/admin/users',
      '/api//admin/users', '/api/docs/../admin/users', '/api/docs/%2e%2e/admin/users', '/api/gibt-es-nicht'];
    for (const url of routes) for (const who of ['ben', 'cora']) expect({ url, status: (await call(who, 'GET', url)).status }).toEqual({ url, status: 403 });
    expect((await call('gina', 'GET', '/api/hosts')).status).toBe(200);
    await pool.query(`INSERT INTO hosts (hostname, ip, kind) VALUES ($1, '10.98.0.9', 'vm')`, [`geheim-${tag}`]);
    await pool.query(`INSERT INTO notifications (audience, kind, title) VALUES ('admin', 'monitor.down', $1)`, [`Ausfall ${tag}`]);
    const found = async (who: string) => ((await call(who, 'GET', `/api/search?q=geheim-${tag}`)).body.results as unknown[]).length;
    expect([await found('gina'), await found('ben')]).toEqual([1, 0]);
    expect(await bell('gina')).toContain(`Ausfall ${tag}`);
    expect(await bell('ben')).not.toContain(`Ausfall ${tag}`);
    const home = (await call('ben', 'GET', '/api/home')).body;
    expect([home.monitors.total, home.inventory.hosts]).toEqual([0, 0]);
    expect([home.tasks.open, home.team_tasks.open, home.team_tasks.people]).toEqual([0, 0, []]);
    expect(home.hardening ?? null).toBeNull();
    expect([home.meetings, home.team_today]).toEqual([{ items: [], open_tasks: 0 }, []]);
    expect(home.main).toBe(false);
    // Personenauswahl und Vault-Codes: niemand von anderen Dienststellen
    const people = (await call('ben', 'GET', '/api/sites')).body;
    expect(JSON.stringify([people.people, people.staff])).not.toContain(`gina-${tag}`);
    await pool.query('DELETE FROM hosts WHERE hostname = $1', [`geheim-${tag}`]);
  });
});
