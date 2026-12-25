/**
 * API-Tests gegen PostgreSQL: Server-Steckbrief, Zertifikats-Ablauf (Liste + Glocke), Vault-Hygiene, SSH auf mehreren Servern.
 * Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { allSites } from './siteHelper.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import { runNoticeJob } from '../src/notify.js';
import { isRiskyCommand } from '../src/routes/ssh.js';
import { certStep } from '../src/routes/certs.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.test';
const tag = `t${Date.now().toString(36)}`;

describe('Riskante Befehle und Warnstufen (ohne DB)', () => {
  it('erkennt Neustarts, Löschen, Paketänderungen – harmlose Befehle nicht', () => {
    for (const c of ['sudo reboot', 'systemctl restart nginx', 'rm -rf /tmp/x', 'dnf -y update', 'apt-get upgrade', 'shutdown -h now', 'userdel bob', 'chmod -R 777 /srv'])
      expect(isRiskyCommand(c), c).toBe(true);
    for (const c of ['df -h', 'uptime', 'dnf check-update', 'systemctl --failed', 'systemctl status sshd', 'ls -la /var/log', 'apt list --upgradable', 'free -m'])
      expect(isRiskyCommand(c), c).toBe(false);
  });
  it('Glocke: 30, 14, 7 Tage und abgelaufen', () => {
    expect([45, 30, 20, 14, 8, 7, 0, -1].map(certStep)).toEqual([null, '30', '30', '14', '14', '7', '7', 'abgelaufen']);
  });
});

describe.skipIf(!HOST)('API gegen PostgreSQL: Steckbrief, Zertifikate, Vault-Hygiene, SSH mehrere Server', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const roleOf = { admin: ['werkbank-admin'], admin2: ['werkbank-admin'], lead: ['werkbank-abteilungsleiter'] };
  const token = (who: string, roles: string[]) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: who, name: who, realm_access: { roles }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${who}`)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (who: keyof typeof roleOf, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(`${who}-${tag}`, roleOf[who])}`, origin: ORIGIN } });
    let body: unknown = null; try { body = res.body ? JSON.parse(res.body) : null; } catch { body = res.body; }
    return { status: res.statusCode, body: body as any };
  };
  const unlock = async (who: keyof typeof roleOf) => pool.query(
    `INSERT INTO vault_unlocks (sub, sid, expires_at) VALUES ($1, $2, now() + interval '10 minutes') ON CONFLICT (sub, sid) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
    [`sub-${who}-${tag}`, `s-${who}-${tag}`]);
  const hostIds: string[] = [];

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    // Abteilungsleiter: Server lesen, sonst nichts (vor dem ersten Aufruf, PageAccess cacht 15 s)
    await pool.query("DELETE FROM page_grants WHERE role = 'lead' AND page IN ('uptime','aufgaben','doku')");
    await pool.query("INSERT INTO page_grants (page, role, level, granted_by) VALUES ('server','lead','read','test') ON CONFLICT (page, role) DO UPDATE SET level='read'");
    await allSites(pool, ...Object.keys(roleOf).map((w) => `sub-${w}-${tag}`));
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000,
      vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      ssh: { gatewayToken: 'x'.repeat(40), idleMinutes: 15, maxHours: 8, allowCidr: '' },
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true },
    });
    for (let i = 0; i < 3; i++) {
      hostIds.push((await pool.query<{ id: string }>(`INSERT INTO hosts (hostname, ip, os) VALUES ($1, $2, 'Fedora Server 43') RETURNING id`,
        [`wbp${i}-${tag}`, `10.97.${Math.floor(Math.random() * 200)}.${10 + i}`])).rows[0]!.id);
    }
  });
  afterAll(async () => {
    await pool.query("DELETE FROM vault_items WHERE name LIKE $1", [`%${tag}%`]);
    await pool.query('DELETE FROM monitors WHERE host_id = ANY($1::uuid[])', [hostIds]);
    await pool.query('DELETE FROM hosts WHERE id = ANY($1::uuid[])', [hostIds]);
    await pool.query("DELETE FROM page_grants WHERE role = 'lead' AND page = 'server' AND granted_by = 'test'");
    await app?.close(); await pool?.end();
  });

  it('Steckbrief: Abschnitte je nach Rolle, Doku per Schlagwort, Zertifikat des Servers', async () => {
    const h = hostIds[0]!;
    const hostname = `wbp0-${tag}`;
    await pool.query(`INSERT INTO monitors (name, kind, target, port, host_id, cert_expires_at, status) VALUES ($1, 'tls', 'x.example', 443, $2, now() + interval '10 days', 'warn')`,
      [`TLS ${tag}`, h]);
    await pool.query(`INSERT INTO tasks (title, host_ids, created_by_sub, created_by, updated_by) VALUES ($1, ARRAY[$2::uuid], 's', 'test', 'test')`, [`Aufgabe ${tag}`, h]);
    await pool.query(`INSERT INTO docs (kind, title, tags, created_by, updated_by) VALUES ('page', $1, $2, 'test', 'test')`, [`Betriebshandbuch ${tag}`, [hostname.toUpperCase()]]);
    const a = await call('admin', 'GET', `/api/hosts/${h}/profile`);
    expect(a.status).toBe(200);
    expect(a.body.host.hostname).toBe(hostname);
    expect(a.body.monitors).toHaveLength(1);
    expect(a.body.tasks.map((t: { title: string }) => t.title)).toContain(`Aufgabe ${tag}`);
    expect(a.body.docs.map((d: { title: string }) => d.title)).toContain(`Betriebshandbuch ${tag}`);
    expect(a.body.certs[0]).toMatchObject({ source: 'monitor', days: expect.any(Number) });
    expect(a.body.sessions).toEqual({ ssh: [], rdp: [] });
    expect(a.body.patch).toMatchObject({ agent: false });
    // Abteilungsleiter mit Freigabe „Server lesen“: Stammdaten und Patch-Stand, aber keine Uptime, Aufgaben, Doku, Sitzungen, Zertifikate
    const l = await call('lead', 'GET', `/api/hosts/${h}/profile`);
    expect(l.status).toBe(200);
    expect(l.body).toMatchObject({ monitors: null, maintenance: null, tasks: null, docs: null, certs: null, sessions: null });
    expect(l.body.patch).not.toBeNull();
    expect((await call('admin', 'GET', '/api/hosts/00000000-0000-0000-0000-000000000000/profile')).status).toBe(404);
    await pool.query('DELETE FROM docs WHERE title = $1', [`Betriebshandbuch ${tag}`]);
    await pool.query('DELETE FROM tasks WHERE title = $1', [`Aufgabe ${tag}`]);
  });

  it('Zertifikate: Liste nach Ablauf sortiert, nur Admins; Glocke mit 14-Tage-Stufe', async () => {
    const l = await call('admin', 'GET', '/api/certs');
    expect(l.status).toBe(200);
    const mine = (l.body.items as { name: string; days: number; link: string }[]).filter((c) => c.name.includes(tag));
    expect(mine[0]).toMatchObject({ name: `TLS ${tag}`, link: expect.stringMatching(/^\/monitore\//) });
    const days = (l.body.items as { days: number }[]).map((c) => c.days);
    expect([...days].sort((x, y) => x - y)).toEqual(days);
    expect((await call('lead', 'GET', '/api/certs')).status).toBe(403);
    await runNoticeJob(pool, {});
    const n = await pool.query<{ dedupe_key: string }>("SELECT dedupe_key FROM notifications WHERE title LIKE $1", [`%TLS ${tag}%`]);
    expect(n.rows.map((r) => r.dedupe_key)[0]).toMatch(/^cert:monitor:.+:14$/);
  });

  it('Vault-Hygiene: gleiche und alte Kennwörter, ohne Werte; fremde RDP-Zugänge zählen nicht', async () => {
    await unlock('admin'); await unlock('admin2');
    const mk = async (who: 'admin' | 'admin2', name: string, password: string) =>
      (await call(who, 'POST', '/api/vault', { kind: 'password', name: `${name} ${tag}`, secret: { password } })).body.id as string;
    const a = await mk('admin', 'A', 'Gleich-123!');
    const b = await mk('admin', 'B', 'Gleich-123!');
    await mk('admin', 'C', 'Anders-456?');
    // eigener RDP-Zugang von admin2 mit demselben Kennwort: für admin unsichtbar, darf keine Gruppe bilden
    const r = await mk('admin2', 'R', 'Einzeln-789#');
    expect((await call('admin2', 'POST', `/api/vault/${r}/rdp-lock`)).status).toBe(200);
    const r2 = await mk('admin', 'D', 'Einzeln-789#');
    // altes Kennwort ohne HMAC (Bestand vor der Migration)
    await pool.query("UPDATE vault_items SET secret_changed_at = now() - interval '400 days', secret_hmac = NULL WHERE id = $1", [a]);

    const res = await call('admin', 'GET', '/api/vault/hygiene');
    expect(res.status).toBe(200);
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain('Gleich-123');
    expect(raw).not.toContain('hmac');
    expect(res.body.computed).toBeGreaterThanOrEqual(1);
    const groups = (res.body.duplicates as { id: string }[][]).map((g) => g.map((x) => x.id).sort());
    expect(groups).toContainEqual([a, b].sort());
    expect(groups.flat()).not.toContain(r);
    expect(groups.flat()).not.toContain(r2);
    expect((res.body.old as { id: string; days: number }[]).find((x) => x.id === a)?.days).toBeGreaterThanOrEqual(400);
    // admin2 sieht die eigene RDP-Gruppe (eigener Zugang + gemeinsamer Eintrag)
    const res2 = await call('admin2', 'GET', '/api/vault/hygiene');
    expect((res2.body.duplicates as { id: string }[][]).map((g) => g.map((x) => x.id).sort())).toContainEqual([r, r2].sort());
    // Kennwort ändern: nicht mehr gleich, Alter neu
    expect((await call('admin', 'PUT', `/api/vault/${a}`, { name: `A ${tag}`, password: 'Neu-000!' })).status).toBe(200);
    const res3 = await call('admin', 'GET', '/api/vault/hygiene');
    expect((res3.body.duplicates as { id: string }[][]).flat().map((x) => x.id)).not.toContain(a);
    expect((res3.body.old as { id: string }[]).map((x) => x.id)).not.toContain(a);
    // Vault gesperrt → keine Prüfung
    await pool.query('DELETE FROM vault_unlocks WHERE sub = $1', [`sub-admin-${tag}`]);
    expect((await call('admin', 'GET', '/api/vault/hygiene')).body.error).toBe('vault_locked');
    const audit = await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'vault.hygiene.check' AND actor_sub = $1", [`sub-admin-${tag}`]);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(2);
  });

  it('SSH mehrere Server: protokolliert, riskante Befehle nur mit Bestätigung, nur Admins', async () => {
    await unlock('admin');
    const ok = await call('admin', 'POST', '/api/ssh/batch', { host_ids: hostIds.slice(0, 2), command: 'df -h', snippet_name: 'Platz' });
    expect(ok.status).toBe(201);
    expect(ok.body.hosts).toHaveLength(2);
    const risky = await call('admin', 'POST', '/api/ssh/batch', { host_ids: hostIds, command: 'sudo systemctl restart nginx' });
    expect(risky.status).toBe(409);
    expect(risky.body.error).toBe('ssh_batch_confirm');
    expect((await call('admin', 'POST', '/api/ssh/batch', { host_ids: hostIds, command: 'sudo systemctl restart nginx', confirmed: true })).status).toBe(201);
    expect((await call('admin', 'POST', '/api/ssh/batch', { host_ids: [hostIds[0]], command: 'df -h' })).status).toBe(400);
    expect((await call('admin', 'POST', '/api/ssh/batch', { host_ids: [hostIds[0], hostIds[0]], command: 'df -h' })).status).toBe(400);
    expect((await call('lead', 'POST', '/api/ssh/batch', { host_ids: hostIds.slice(0, 2), command: 'df -h' })).status).toBe(403);
    const log = await pool.query("SELECT details FROM audit_log WHERE action = 'ssh.batch.run' AND actor_sub = $1 ORDER BY ts", [`sub-admin-${tag}`]);
    expect(log.rows).toHaveLength(2);
    expect(log.rows[1].details).toMatchObject({ risky: true, count: 3, command: 'sudo systemctl restart nginx' });
  });
});
