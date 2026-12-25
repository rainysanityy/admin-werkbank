/**
 * Zertifikate aus dem Tresor selbst ausrollen (Werkbank + Service-Portal per Push) gegen PostgreSQL.
 * Handshake und Portal sind nachgebildet: Die Werkbank „liefert“ aus, was in der Ablage steht; das Portal übernimmt,
 * was gepusht wird (oder in einem Testfall nicht). Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { allSites } from './siteHelper.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import { describePem, type CertInfo } from '../src/pkcs12.js';

const HOST = process.env.TEST_DB_HOST;
// Hostname passend zu den PKCS#12-Testdateien (test/fixtures): Werkbank und Portal tragen hier denselben Namen
const ORIGIN = 'https://portal.firma.de';
const TLS_DIR = mkdtempSync(join(tmpdir(), 'wb-tls-'));
const fixture = (f: string) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url)).toString('base64');

describe.skipIf(!HOST)('Zertifikate aus dem Tresor ausrollen', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const token = (roles = ['werkbank-admin']) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: 'anna', name: 'Anna Admin', realm_access: { roles }, amr: ['pwd', 'otp'], sid: 's-anna' })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject('sub-anna-rollout')
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, roles?: string[]) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(roles)}`, origin: ORIGIN } });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };

  // Nachgebildetes Portal
  let portalMode: 'take' | 'ignore' | 'off' = 'take';
  let portalServed: CertInfo | null = null;
  const pushes: { certPem: string; keyPem: string; auth: string }[] = [];
  const fetchImpl = (async (_url: URL, init: RequestInit) => {
    if (portalMode === 'off') return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
    const b = JSON.parse(String(init.body)) as { certPem: string; keyPem: string };
    if (!b.certPem) return new Response(JSON.stringify({ error: 'validation_error', message: 'Eingaben ungültig' }), { status: 400 });
    pushes.push({ ...b, auth: String((init.headers as Record<string, string>).Authorization) });
    if (portalMode === 'take') portalServed = describePem(b.certPem);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;
  const probe = async (address: string): Promise<CertInfo | null> => {
    if (address === 'proxy:8443') {
      try { return describePem(readFileSync(join(TLS_DIR, 'tls.crt'))); } catch { return null; }
    }
    return portalServed;
  };

  const waitDone = async (ids: string[]) => {
    for (let i = 0; i < 100; i++) {
      const { rows } = await pool.query<{ status: string }>(`SELECT status FROM cert_rollouts WHERE id = ANY($1::uuid[])`, [ids]);
      if (rows.length === ids.length && rows.every((r) => r.status !== 'running')) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Ausrollen hängt');
  };
  const latest = async (target: string) => (await pool.query(
    'SELECT id, status, kind, message, sha256, vault_item_id FROM cert_rollouts WHERE target = $1 ORDER BY started_at DESC LIMIT 1', [target])).rows[0];
  const settle = async (itemId: string, n: number) => {
    // Auf die automatisch gestarteten Vorgänge des Eintrags warten (sie haben keine ID in der Antwort)
    for (let i = 0; i < 100; i++) {
      const { rows } = await pool.query<{ status: string }>(`SELECT status FROM cert_rollouts WHERE vault_item_id = $1 AND kind = 'auto'`, [itemId]);
      if (rows.length >= n && rows.every((r) => r.status !== 'running')) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Ausrollen hängt');
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4, options: '-c search_path=werkbank' });
    await pool.query('DELETE FROM cert_deployments');
    await pool.query(`UPDATE cert_rollouts SET status = 'failed' WHERE status = 'running'`);
    await allSites(pool, 'sub-anna-rollout');
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultLock: { required: false, minutes: 10 },
      vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      tls: { dir: TLS_DIR, proxyAddr: 'proxy:8443' }, deployTargets: ['portal'],
      certRollout: { portal: { url: 'https://portal.firma.de', token: async () => 'dienstkonto-token' }, auto: true, verifySeconds: 1, probe, fetchImpl },
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true },
    });
  });
  afterAll(async () => { await pool?.query('DELETE FROM cert_deployments'); await app?.close(); await pool?.end(); });

  it('neues Zertifikat im Tresor → automatisch auf Werkbank und Portal, geprüft, Glocke, kein Schlüssel im Protokoll', async () => {
    const t = await call('GET', '/api/vault/deploy-targets');
    expect(t.body.targets.map((x: { name: string; mode: string }) => `${x.name}:${x.mode}`)).toEqual(['werkbank:push', 'portal:push']);

    const v = await call('POST', '/api/vault', { kind: 'tls', name: 'Portal 2027', secret: { p12: fixture('ec-aes.p12'), p12Password: 'Geheim123!' } });
    expect(v.status).toBe(201);
    expect(v.body.rollout).toEqual(['werkbank', 'portal']);
    await settle(v.body.id, 2);
    const w = await latest('werkbank');
    const p = await latest('portal');
    expect(w).toMatchObject({ status: 'ok', kind: 'auto', vault_item_id: v.body.id });
    expect(p).toMatchObject({ status: 'ok', kind: 'auto' });
    // Werkbank: Ablage geschrieben; Portal: Schlüssel per Push mit Dienstkonto-Token
    expect(readFileSync(join(TLS_DIR, 'tls.key'), 'utf8')).toContain('PRIVATE KEY');
    const leaf = new X509Certificate(readFileSync(join(TLS_DIR, 'tls.crt')));
    expect(w.sha256).toBe(leaf.fingerprint256);
    expect(pushes.at(-1)!.auth).toBe('Bearer dienstkonto-token');
    expect(pushes.at(-1)!.keyPem).toContain('PRIVATE KEY');
    // Die Glocke wird nach dem Abschluss des Vorgangs geschrieben – kurz darauf warten
    let bell = await pool.query(`SELECT title, severity FROM notifications WHERE kind = 'cert.rollout' ORDER BY id DESC LIMIT 2`);
    for (let i = 0; i < 30 && bell.rows.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 100));
      bell = await pool.query(`SELECT title, severity FROM notifications WHERE kind = 'cert.rollout' ORDER BY id DESC LIMIT 2`);
    }
    expect(bell.rows.map((r) => r.severity)).toEqual(['success', 'success']);
    const audit = await pool.query(`SELECT details::text AS d FROM audit_log WHERE action LIKE 'cert.%' ORDER BY id DESC LIMIT 10`);
    expect(audit.rows.map((r) => r.d).join()).not.toContain('PRIVATE KEY');
    expect(audit.rows.map((r) => r.d).join()).not.toContain('Geheim123');

    // Übersicht ohne Tresor-Entsperrung, nur Admins
    expect((await call('GET', '/api/admin/cert-rollouts', undefined, ['werkbank-uhd'])).status).toBe(403);
    const o = await call('GET', '/api/admin/cert-rollouts');
    expect(o.body.targets.find((x: { name: string }) => x.name === 'portal').assignment.vault_item_id).toBe(v.body.id);
  });

  it('Verbindung zum Portal prüfen: bereit bzw. Empfang aus', async () => {
    const ok = await call('POST', '/api/admin/cert-rollouts/portal/check', {});
    expect(ok.body.steps.map((x: { ok: boolean }) => x.ok)).toEqual([true, true, true, true]);
    portalMode = 'off';
    const off = await call('POST', '/api/admin/cert-rollouts/portal/check', {});
    expect(off.body.steps[2]).toMatchObject({ ok: false });
    expect(off.body.steps[2].detail).toMatch(/--zertifikat/);
    portalMode = 'take';
    expect((await call('POST', '/api/admin/cert-rollouts/portal/check', {}, ['werkbank-uhd'])).status).toBe(403);
  });

  it('älteres Zertifikat wird nicht automatisch ausgerollt', async () => {
    const before = pushes.length;
    const v = await call('POST', '/api/vault', { kind: 'tls', name: 'Alt selbstsigniert', secret: { p12: fixture('selfsigned.p12'), p12Password: 'x' } });
    expect(v.status).toBe(201);
    expect(v.body.rollout).toEqual([]);
    expect(pushes.length).toBe(before);
  });

  it('Portal liefert das neue Zertifikat nicht aus → automatisch zurück auf das vorherige', async () => {
    const prev = await latest('portal');
    portalMode = 'ignore';
    const v = await call('POST', '/api/vault', { kind: 'tls', name: 'Portal 2027 RSA', secret: { p12: fixture('rsa-nopass.p12'), p12Password: '' } });
    expect(v.body.rollout).toEqual(['werkbank', 'portal']);
    await settle(v.body.id, 2);
    const p = await latest('portal');
    expect(p.status).toBe('rolled_back');
    expect(p.message).toMatch(/Vorheriges Zertifikat wieder ausgerollt/);
    // Zuweisung wieder beim vorherigen, letzter Push war das vorherige Zertifikat
    const a = await pool.query(`SELECT vault_item_id FROM cert_deployments WHERE target = 'portal'`);
    expect(a.rows[0].vault_item_id).toBe(prev.vault_item_id);
    expect((await latest('werkbank')).status).toBe('ok');
    portalMode = 'take';
  });

  it('Zurückrollen und erneut ausrollen per Knopf; Portal ohne Empfang → wartet auf Abholung', async () => {
    const before = readFileSync(join(TLS_DIR, 'tls.crt'), 'utf8');
    const rb = await call('POST', '/api/vault/deploy/werkbank/rollback', {});
    expect(rb.status).toBe(202);
    await waitDone([rb.body.id]);
    expect(await latest('werkbank')).toMatchObject({ status: 'ok', kind: 'rollback' });
    expect(readFileSync(join(TLS_DIR, 'tls.crt'), 'utf8')).not.toBe(before);

    portalMode = 'off';
    const rt = await call('POST', '/api/vault/deploy/portal/retry', {});
    await waitDone([rt.body.id]);
    expect(await latest('portal')).toMatchObject({ status: 'waiting' });
    portalMode = 'take';

    // Ziele per Hand: Zertifikat vom Portal nehmen
    const o = await call('GET', '/api/vault/deploy-targets');
    const item = o.body.targets.find((x: { name: string }) => x.name === 'portal').assignment.vault_item_id;
    const put = await call('PUT', `/api/vault/${item}/deploy`, { targets: [] });
    expect(put.status).toBe(200);
    expect((await pool.query(`SELECT 1 FROM cert_deployments WHERE target = 'portal'`)).rowCount).toBe(0);
    expect((await call('PUT', `/api/vault/${item}/deploy`, { targets: ['gibtsnicht'] })).status).toBe(400);
    expect(existsSync(join(TLS_DIR, 'meta.json'))).toBe(true);
  });

  it('Ziel mit Zertifikat eines anderen Standorts: kein automatisches Umstellen, kein Zurückrollen', async () => {
    const own = (await pool.query<{ id: string }>(`SELECT id FROM vault_items WHERE name = 'Portal 2027' ORDER BY created_at DESC LIMIT 1`)).rows[0]!.id;
    const site = (await pool.query<{ id: string }>(`INSERT INTO sites (name) VALUES ($1) RETURNING id`, [`Fremd ${Date.now()}`])).rows[0]!.id;
    const main = (await pool.query<{ id: string }>('SELECT id FROM sites WHERE is_main')).rows[0]!.id;
    // ein fremder Standort ohne diese Person; dessen Zertifikat ist auf beiden Zielen und schon abgelaufen (ein neues wäre „neuer“)
    await pool.query(`UPDATE vault_items SET site_id = $2, cert_not_after = now() - interval '1 day' WHERE id = $1`, [own, site]);
    for (const t of ['werkbank', 'portal']) {
      await pool.query(`INSERT INTO cert_deployments (target, vault_item_id, assigned_by) VALUES ($1, $2, 'test') ON CONFLICT (target) DO UPDATE SET vault_item_id = EXCLUDED.vault_item_id`, [t, own]);
    }
    const upload = () => call('POST', '/api/vault', { kind: 'tls', name: 'Portal neu', site_id: main, secret: { p12: fixture('ec-aes.p12'), p12Password: 'Geheim123!' } });
    expect((await upload()).body.rollout).toEqual([]);
    expect((await call('POST', '/api/vault/deploy/portal/rollback', {})).body.error).toBe('deploy_site');
    expect((await call('POST', '/api/vault/deploy/portal/retry', {})).body.error).toBe('deploy_site');
    // Gegenprobe: gehört das Zertifikat zum eigenen Standort, wird umgestellt
    await pool.query(`UPDATE vault_items SET site_id = (SELECT id FROM sites WHERE name = 'Hauptstandort') WHERE id = $1`, [own]);
    const v = await upload();
    expect(v.body.rollout).toEqual(['werkbank', 'portal']);
    await settle(v.body.id, 2);
  });
});
