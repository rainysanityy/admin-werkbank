/**
 * Standorte, Trennung im Vault und Austausch gegen eine echte PostgreSQL.
 * Anna gehört zu A, Ben zu B, Cora zu keinem Standort. Läuft nur mit TEST_DB_HOST (CI-Job „Datenbank“).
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
import { runNoticeJob } from '../src/notify.js';
import { expireTransfers } from '../src/routes/vaultTransfers.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://portal.firma.de';
const tag = `o${Date.now().toString(36)}`;
const p12 = readFileSync(join(__dirname, 'fixtures/ec-aes.p12')).toString('base64');
type Row = Record<string, unknown> & { id: string; name: string };

describe.skipIf(!HOST)('API gegen PostgreSQL: Standorte und Austausch', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  let A = '', B = '', C = '';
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

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256'); key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 6, options: '-c search_path=werkbank' });
    const mk = async (n: string) => (await pool.query<{ id: string }>('INSERT INTO sites (name, sort_order) VALUES ($1, 90) RETURNING id', [`${n} ${tag}`])).rows[0]!.id;
    A = await mk('A'); B = await mk('B'); C = await mk('C');
    for (const w of ['anna', 'ben', 'cora', 'dora']) {
      await pool.query(`INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $2, $3, 'admin')`, [sub(w), `${w}-${tag}`, `${w} ${tag}`]);
      await unlock(w);
    }
    await unlock('uhd');
    await pool.query(`INSERT INTO site_admins (site_id, sub, added_by) VALUES ($1, $2, 'test'), ($3, $4, 'test')`, [A, sub('anna'), B, sub('ben')]);
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: crypto, vaultLock: { required: true, minutes: 10 },
      tls: { dir: mkdtempSync(join(tmpdir(), 'wb-tls-')), proxyAddr: '127.0.0.1:1' }, deployTargets: [`ziel-${tag}`],
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true, integration: { azp: 'servicerequest-werkbank', role: 'werkbank-integration' } },
    });
  });
  afterAll(async () => { await app?.close(); await pool?.end(); });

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
        expect({ url, who, status: (await call(who, m, url, body)).status }).toEqual({ url, who, status: 404 });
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
    expect(JSON.stringify((await call('anna', 'GET', '/api/certs')).body)).toContain(`Zert ${tag}`);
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
    const creds = async () => ((await call('ben', 'GET', '/api/rdp/credentials')).body as Row[]).map((x) => x.id);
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
    expect((await call('ben', 'PUT', `/api/vault/${got.id}/deploy`, { targets: [`ziel-${tag}`] })).body.error).toBe('deploy_site');
    expect((await call('ben', 'POST', `/api/vault/deploy/ziel-${tag}/retry`)).body.error).toBe('deploy_site');
    expect((await call('ben', 'POST', `/api/vault/deploy/ziel-${tag}/rollback`)).body.error).toBe('deploy_site');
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
    expect((await add('cora', A, 'cora')).body.error).toBe('site_self');
    expect((await del('cora', A, 'anna')).body.error).toBe('site_forbidden');
    expect((await del('anna', A, 'anna')).body.error).toBe('site_last_admin');
    expect((await add('anna', A, 'uhd')).body.error).toBe('site_not_admin');
    // leerer Standort lässt sich übernehmen, danach nicht mehr
    expect((await add('dora', C, 'dora')).status).toBe(201);
    expect((await add('cora', C, 'cora')).body.error).toBe('site_self');
    expect((await add('anna', A, 'cora')).status).toBe(201);
    expect(await bell('ben')).toContain(`cora ${tag} ist jetzt Admin am Standort A ${tag}`);
    expect((await names('cora')).length).toBeGreaterThan(0);
    expect((await del('cora', A, 'cora')).status).toBe(200);
    expect((await pool.query(`SELECT 1 FROM audit_log WHERE action IN ('site.admin.add','site.admin.remove') AND entity_id = $1`, [A])).rowCount).toBeGreaterThanOrEqual(3);
  });

  it('Zertifikatswarnung geht nur an die Admins des Standorts', async () => {
    await pool.query(`UPDATE vault_items SET cert_not_after = now() + interval '5 days' WHERE name = $1 AND site_id = $2`, [`Zert ${tag}`, A]);
    await runNoticeJob(pool, {});
    const hit = (l: string[]) => l.some((t) => t.includes(`Zert ${tag}`) && t.startsWith('Zertifikat läuft'));
    expect(hit(await bell('anna'))).toBe(true);
    expect(hit(await bell('cora'))).toBe(false);
  });

  it('Portal schickt die Standortliste: stabile Kennung, Umbenennen, Namenstausch, Wegfall; Zuordnungen bleiben', async () => {
    expect((await call('anna', 'POST', '/api/sites', { name: `D ${tag}` })).status).toBe(201);
    expect((await call('anna', 'POST', '/api/sites', { name: `d ${tag}` })).body.error).toBe('site_exists');
    expect((await call('anna', 'POST', '/api/integration/sites', { sites: [{ id: randomUUID(), name: 'x', active: true }] })).status).toBe(403);
    // alle vorhandenen Standorte mitschicken, damit andere Tests weiterlaufen
    const cur = (await pool.query<{ name: string; active: boolean }>('SELECT name, active FROM sites')).rows.map((s) => ({ id: randomUUID(), ...s }));
    try {
      expect((await portal({ sites: [] })).status).toBe(400);
      expect((await portal({ sites: cur })).status).toBe(200);
      expect((await portal({ sites: cur })).body.changed).toBe(0);
      expect((await call('anna', 'POST', '/api/sites', { name: `E ${tag}` })).body.error).toBe('site_portal');
      expect((await call('anna', 'PUT', `/api/sites/${A}`, { name: `Z ${tag}` })).body.error).toBe('site_portal');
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
});
