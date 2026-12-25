/**
 * API-Tests gegen PostgreSQL: Wartungsfenster, Patch-Stand, globale Suche, Web-SSH (Backend-Seite), Dokumentation.
 * Läuft nur mit TEST_DB_HOST.
 */
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { allSites } from './siteHelper.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import { checkAndStore, MONITOR_COLUMNS } from '../src/monitorRunner.js';
import { runNoticeJob } from '../src/notify.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.test';
const GW = 'g'.repeat(48);
const tag = `t${Date.now().toString(36)}`;

describe.skipIf(!HOST)('API gegen PostgreSQL: Wartung, Patches, Suche, SSH, Doku', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const roleOf = { admin: ['werkbank-admin'], admin2: ['werkbank-admin'], lead: ['werkbank-abteilungsleiter'], uhd: ['werkbank-uhd'], extern: ['werkbank-extern'] };
  const token = (who: string, roles: string[]) =>
    new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: who, name: who, realm_access: { roles }, amr: ['pwd', 'otp'], sid: `s-${who}` })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject(`sub-${who}`)
      .setIssuedAt().setExpirationTime('5m').sign(key);
  const call = async (who: keyof typeof roleOf, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${await token(`${who}-${tag}`, roleOf[who])}`, origin: ORIGIN, ...headers } });
    let body: unknown = null; try { body = res.body ? JSON.parse(res.body) : null; } catch { body = res.body; }
    return { status: res.statusCode, body: body as any, raw: res };
  };
  const internal = async (url: string, payload: unknown, tokenValue = GW) => {
    const res = await app.inject({ method: 'POST', url, payload: payload as object, headers: { 'x-gateway-token': tokenValue } });
    return { status: res.statusCode, body: JSON.parse(res.body || 'null') };
  };

  let hostId = '';
  let otherHostId = '';
  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    await allSites(pool, ...Object.keys(roleOf).map((w) => `sub-${w}-${tag}`));
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000,
      vaultCrypto: createVaultCrypto(null, parseVaultKeys(`k1:${Buffer.alloc(32, 9).toString('base64')}`), null),
      patches: { strictIp: true, staleHours: 48, securityDays: 7 },
      ssh: { gatewayToken: GW, idleMinutes: 15, maxHours: 8, allowCidr: '127.0.0.0/8,10.0.0.0/8' },
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true },
    });
    // Testserver: einer mit der Adresse, von der inject() kommt (127.0.0.1), einer woanders
    await pool.query("DELETE FROM hosts WHERE hostname LIKE 'wbtest-%' OR ip IN ('127.0.0.1','10.99.0.7')");
    hostId = (await pool.query<{ id: string }>(`INSERT INTO hosts (hostname, ip, purpose, kind) VALUES ($1, '127.0.0.1', 'Testserver ${tag}', 'server') RETURNING id`, [`wbtest-${tag}`])).rows[0]!.id;
    otherHostId = (await pool.query<{ id: string }>(`INSERT INTO hosts (hostname, ip, kind) VALUES ($1, '10.99.0.7', 'vm') RETURNING id`, [`wbtest-b-${tag}`])).rows[0]!.id;
  });
  afterAll(async () => {
    await pool.query("DELETE FROM page_grants WHERE NOT (page='lager' AND role='uhd')");
    await pool.query('DELETE FROM hosts WHERE id = ANY($1::uuid[])', [[hostId, otherHostId]]);
    await app?.close(); await pool?.end();
  });

  it('Wartungsfenster: Monitor in Wartung, keine Alarme, Statusseite kündigt an', async () => {
    const m = await call('admin', 'POST', '/api/monitors', { name: `Wartungstest ${tag}`, kind: 'tcp', target: '127.0.0.1', port: 1, fail_threshold: 1, public_name: `Dienst ${tag}` });
    expect(m.status).toBe(201);
    const now = Date.now();
    const bad = await call('admin', 'POST', '/api/maintenance', { title: 'x', starts_at: new Date(now).toISOString(), ends_at: new Date(now - 1000).toISOString(), monitor_ids: [m.body.id] });
    expect(bad.status).toBe(400);
    const w = await call('admin', 'POST', '/api/maintenance', { title: `Patchday ${tag}`, description: 'Updates', starts_at: new Date(now - 60_000).toISOString(),
      ends_at: new Date(now + 3600_000).toISOString(), monitor_ids: [m.body.id] });
    expect(w.status).toBe(201);
    const row = (await pool.query(`SELECT ${MONITOR_COLUMNS} FROM monitors WHERE id = $1`, [m.body.id])).rows[0];
    const r = await checkAndStore(pool, row);
    expect(r.status).toBe('maintenance');
    const ev = await pool.query('SELECT count(*)::int AS n FROM monitor_events WHERE monitor_id = $1', [m.body.id]);
    expect(ev.rows[0].n).toBe(0);
    const checks = await pool.query('SELECT maint FROM monitor_checks WHERE monitor_id = $1', [m.body.id]);
    expect(checks.rows.every((c) => c.maint)).toBe(true);
    const list = await call('admin', 'GET', '/api/maintenance');
    expect(list.body.find((x: { id: string }) => x.id === w.body.id).state).toBe('active');
    // Ende: danach normal prüfen → Ausfall wird gemeldet
    expect((await call('admin', 'POST', `/api/maintenance/${w.body.id}/end`)).status).toBe(200);
    const r2 = await checkAndStore(pool, { ...row, status: 'maintenance' });
    expect(r2.status).toBe('down');
    // Lesend freigegeben: ansehen ja, planen nein
    await pool.query("INSERT INTO page_grants (page, role, level, granted_by) VALUES ('uptime','lead','read','test') ON CONFLICT (page, role) DO UPDATE SET level='read'");
    await new Promise((res) => setTimeout(res, 16_000));
    expect((await call('lead', 'GET', '/api/maintenance')).status).toBe(200);
    expect((await call('lead', 'POST', '/api/maintenance', { title: 'y', starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 1000).toISOString(), all_monitors: true })).body.error).toBe('read_only');
    await call('admin', 'DELETE', `/api/monitors/${m.body.id}`);
  }, 30_000);

  it('Patch-Stand: Token einmal, Meldung nur von der Server-IP, Hinweise', async () => {
    expect((await call('lead', 'POST', `/api/patches/${hostId}/token`)).status).toBe(403);
    const t = await call('admin', 'POST', `/api/patches/${hostId}/token`);
    expect(t.status).toBe(200);
    expect(t.body.token).toMatch(/^wbp_/);
    const report = { pkg_manager: 'dnf', os_name: 'Fedora Linux', os_version: '43', kernel_running: '6.17.1-300.fc43.x86_64', kernel_latest: '6.17.4-300.fc43.x86_64',
      reboot_required: true, updates_total: 12, updates_security: 3, packages: [{ name: 'openssl', from: '3.5.1-1', to: '3.5.2-1', security: true }] };
    const send = (tok: string, body: unknown = report) => app.inject({ method: 'POST', url: '/api/agent/patch-report', payload: body as object, headers: { authorization: `Bearer ${tok}` } });
    expect((await send('wbp_falsch')).statusCode).toBe(401);
    expect((await send(t.body.token, { ...report, evil: 1 })).statusCode).toBe(400);
    expect((await send(t.body.token)).statusCode).toBe(200);
    const detail = await call('admin', 'GET', `/api/patches/${hostId}`);
    expect(detail.body.updates_security).toBe(3);
    expect(detail.body.packages[0].name).toBe('openssl');
    // Anderer Server: Token stimmt, IP nicht
    const t2 = await call('admin', 'POST', `/api/patches/${otherHostId}/token`);
    const mism = await send(t2.body.token);
    expect(mism.statusCode).toBe(403);
    // Token erneuern → alter ungültig
    const t3 = await call('admin', 'POST', `/api/patches/${hostId}/token`);
    expect((await send(t.body.token)).statusCode).toBe(401);
    expect((await send(t3.body.token)).statusCode).toBe(200);
    // Agent 1.3: Details je Paket und je Server; ungültige CVE/Schweregrade werden abgelehnt
    const rich = { ...report, agent_version: '1.3.0',
      packages: [{ name: 'openssl', from: '3.5.1-1', to: '3.5.2-1', security: true, repo: 'updates', advisory: 'RHSA-2026:1234', severity: 'important', cves: ['CVE-2026-1111', 'CVE-2026-22222'] }],
      details: { auto_updates: 'dnf5-automatic, security, installiert', reboot_reasons: ['Kernel 6.17.4 installiert, läuft noch 6.17.1'], services_restart: ['sshd.service'],
        kernels: ['6.17.1-300.fc43.x86_64', '6.17.4-300.fc43.x86_64'], repos: ['fedora', 'updates'], history: [{ date: '2026-12-10', count: 31 }] } };
    expect((await send(t3.body.token, rich)).statusCode).toBe(200);
    const d2 = await call('admin', 'GET', `/api/patches/${hostId}`);
    expect(d2.body.packages[0]).toMatchObject({ advisory: 'RHSA-2026:1234', severity: 'important', cves: ['CVE-2026-1111', 'CVE-2026-22222'], repo: 'updates' });
    expect(d2.body.details).toMatchObject({ services_restart: ['sshd.service'], history: [{ date: '2026-12-10', count: 31 }] });
    expect((await send(t3.body.token, { ...rich, packages: [{ ...rich.packages[0], cves: ['CVE-x; rm -rf'] }] })).statusCode).toBe(400);
    expect((await send(t3.body.token, { ...rich, packages: [{ ...rich.packages[0], severity: 'egal' }] })).statusCode).toBe(400);
    expect((await send(t3.body.token, { ...rich, details: { ...rich.details, services_restart: ['a b'] } })).statusCode).toBe(400);
    // älterer Agent ohne Details: Details werden geleert
    expect((await send(t3.body.token)).statusCode).toBe(200);
    expect((await call('admin', 'GET', `/api/patches/${hostId}`)).body.details.services_restart).toEqual([]);
    // Hinweise: Sicherheitsupdates über Frist
    await pool.query("UPDATE patch_reports SET security_since = now() - interval '10 days' WHERE host_id = $1", [hostId]);
    await runNoticeJob(pool, { patches: { securityDays: 7, staleHours: 48 } });
    const n = await pool.query("SELECT kind FROM notifications WHERE link = $1", [`/sicherheit/patches?host=${hostId}`]);
    expect(n.rows.map((r) => r.kind)).toEqual(expect.arrayContaining(['patch.security', 'patch.reboot']));
    const audit = await pool.query("SELECT details->>'reason' AS r FROM audit_log WHERE action = 'patch.report' AND outcome = 'denied' ORDER BY id DESC LIMIT 2");
    expect(audit.rows.map((r) => r.r)).toEqual(expect.arrayContaining(['ip_mismatch', 'unknown_token']));
  });

  it('Suche: Treffer nur aus freigegebenen Bereichen', async () => {
    const a = await call('admin', 'GET', `/api/search?q=${tag}`);
    expect(a.body.results.some((r: { type: string; id: string }) => r.type === 'host' && r.id === hostId)).toBe(true);
    const ip = await call('admin', 'GET', '/api/search?q=127.0.0.1');
    expect(ip.body.results.some((r: { type: string }) => r.type === 'host')).toBe(true);
    const l = await call('lead', 'GET', `/api/search?q=${tag}`);
    expect(l.status).toBe(200);
    expect(l.body.results.some((r: { type: string }) => r.type === 'host' || r.type === 'vault')).toBe(false);
    expect((await call('admin', 'GET', '/api/search?q=a')).status).toBe(400);
  });

  it('SSH: Ticket nur mit entsperrtem Vault, einmal einlösbar, Aufzeichnung verschlüsselt', async () => {
    // echter (Wegwerf-)Schlüssel: der Vault prüft beim Speichern, ob er lesbar ist
    const pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    expect((await call('admin', 'POST', '/api/ssh/sessions', { host_id: hostId, vault_id: hostId, login_user: 'root' })).body.error).toBe('vault_locked');
    await pool.query(`INSERT INTO vault_unlocks (sub, sid, expires_at) VALUES ($1, $2, now() + interval '10 minutes')
                      ON CONFLICT (sub, sid) DO UPDATE SET expires_at = EXCLUDED.expires_at`, [`sub-admin-${tag}`, `s-admin-${tag}`]);
    const v = await call('admin', 'POST', '/api/vault', { kind: 'ssh', name: `SSH ${tag}`, username: 'deploy', host_id: hostId, secret: { privateKey: pem } });
    expect(v.status).toBe(201);
    const keys = await call('admin', 'GET', '/api/ssh/keys');
    expect(keys.body.some((k: { id: string }) => k.id === v.body.id)).toBe(true);
    expect((await call('lead', 'POST', '/api/ssh/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'deploy' })).status).toBe(403);
    // andere Admins sehen den Eintrag, dürfen den Schlüssel aber nicht nutzen
    await pool.query(`INSERT INTO vault_unlocks (sub, sid, expires_at) VALUES ($1, $2, now() + interval '10 minutes')
                      ON CONFLICT (sub, sid) DO UPDATE SET expires_at = EXCLUDED.expires_at`, [`sub-admin2-${tag}`, `s-admin2-${tag}`]);
    expect((await call('admin2', 'GET', '/api/ssh/keys')).body.some((k: { id: string }) => k.id === v.body.id)).toBe(false);
    const other = (await call('admin2', 'GET', '/api/vault')).body.find((i: { id: string }) => i.id === v.body.id);
    expect(other).toMatchObject({ mine: false, owner_name: `admin-${tag}` });
    expect((await call('admin2', 'POST', '/api/ssh/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'deploy' })).body.error).toBe('ssh_key_not_owner');
    // Vault-Einträge nachträglich ändern: Metadaten, Kennwort/Notiz nur ersetzen, Art passt nicht → 400; Protokoll nennt Felder
    const pw = await call('admin', 'POST', '/api/vault', { kind: 'password', name: `PW ${tag}`, username: 'a', secret: { password: 'alt' } });
    expect((await call('admin', 'PUT', `/api/vault/${pw.body.id}`, { name: `PW neu ${tag}`, username: 'b', tags: ['x'], password: 'neu' })).status).toBe(200);
    expect((await call('admin', 'POST', `/api/vault/${pw.body.id}/reveal`)).body.secret.password).toBe('neu');
    const au = (await pool.query(`SELECT details FROM audit_log WHERE action = 'vault.update' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [pw.body.id])).rows[0].details;
    expect(au).toMatchObject({ oldName: `PW ${tag}`, changed: 'name,username,tags', secretChanged: true });
    expect((await call('admin', 'PUT', `/api/vault/${pw.body.id}`, { name: 'x', text: 'y' })).status).toBe(400);
    expect((await call('admin', 'PUT', `/api/vault/${v.body.id}`, { name: `SSH umbenannt ${tag}`, username: 'deploy', host_id: hostId })).status).toBe(200);
    expect((await call('admin', 'PUT', `/api/vault/${v.body.id}`, { name: 'x', password: 'y' })).status).toBe(400);
    expect((await call('admin', 'GET', '/api/ssh/keys')).body.find((k: { id: string }) => k.id === v.body.id)?.name).toBe(`SSH umbenannt ${tag}`);
    // Schnellbefehle: je Person, global oder je Server; fremde Befehle unsichtbar und nicht änderbar
    const g = await call('admin', 'POST', '/api/ssh/snippets', { name: 'Uptime', command: 'uptime\r\n', host_id: null });
    expect(g.status).toBe(201);
    expect(g.body.command).toBe('uptime');
    const h = await call('admin', 'POST', '/api/ssh/snippets', { name: 'Neustart', command: 'sudo systemctl restart nginx', host_id: otherHostId, confirm: true });
    expect(h.status).toBe(201);
    const own = (r: { body: { id: string; builtin: string | null }[] }) => r.body.filter((x) => !x.builtin).map((x) => x.id);
    expect(own(await call('admin', 'GET', `/api/ssh/snippets?host_id=${hostId}`))).toEqual([g.body.id]);
    expect(own(await call('admin', 'GET', `/api/ssh/snippets?host_id=${otherHostId}`))).toEqual([g.body.id, h.body.id]);
    expect((await call('admin', 'PUT', '/api/ssh/snippets-order', { ids: [h.body.id, g.body.id] })).status).toBe(200);
    expect(own(await call('admin', 'GET', '/api/ssh/snippets'))).toEqual([h.body.id, g.body.id]);
    expect(own(await call('admin2', 'GET', '/api/ssh/snippets'))).toEqual([]);
    expect((await call('admin2', 'PUT', `/api/ssh/snippets/${g.body.id}`, { name: 'x', command: 'id' })).status).toBe(404);
    expect((await call('admin2', 'DELETE', `/api/ssh/snippets/${g.body.id}`)).status).toBe(404);
    expect((await call('lead', 'GET', '/api/ssh/snippets')).status).toBe(403);
    expect((await call('admin', 'PUT', `/api/ssh/snippets/${g.body.id}`, { name: 'Last', command: 'uptime; free -h', run: false })).body).toMatchObject({ name: 'Last', run: false });
    expect((await call('admin', 'POST', '/api/ssh/snippets', { name: '', command: 'x' })).status).toBe(400);
    expect((await call('admin', 'DELETE', `/api/ssh/snippets/${h.body.id}`)).status).toBe(200);
    // Schritte + Verkettung: && stoppt bei Fehler, ; macht weiter; Zeilenumbruch im Schritt wird Leerzeichen
    const ch = await call('admin', 'POST', '/api/ssh/snippets', { name: 'Update', category: 'Pakete', pinned: true, chain: 'and',
      steps: [{ cmd: 'sudo dnf -y upgrade', confirm: true }, { cmd: 'needs-restarting\n-r' }] });
    expect(ch.status).toBe(201);
    expect(ch.body).toMatchObject({ command: 'sudo dnf -y upgrade && needs-restarting -r', confirm: true, category: 'Pakete', pinned: true, chain: 'and' });
    expect(ch.body.steps).toHaveLength(2);
    const ch2 = await call('admin', 'PUT', `/api/ssh/snippets/${ch.body.id}`, { name: 'Update', chain: 'seq', steps: [{ cmd: 'a' }, { cmd: 'b' }] });
    expect(ch2.body).toMatchObject({ command: 'a; b', confirm: false, pinned: false });
    expect((await call('admin', 'PUT', `/api/ssh/snippets/${ch.body.id}/pin`, { pinned: true })).status).toBe(200);
    expect((await call('admin2', 'PUT', `/api/ssh/snippets/${ch.body.id}/pin`, { pinned: true })).status).toBe(404);
    expect((await call('admin', 'POST', '/api/ssh/snippets', { name: 'leer', steps: [] })).status).toBe(400);
    expect((await call('admin', 'POST', '/api/ssh/snippets', { name: 'lang', steps: Array.from({ length: 5 }, () => ({ cmd: 'x'.repeat(999) })) })).status).toBe(400);
    expect((await call('admin', 'DELETE', `/api/ssh/snippets/${ch.body.id}`)).status).toBe(200);
    // Schlüssel aus der Zeit vor Migration 025 (ohne Besitz bzw. alte Keycloak-ID): nur die anlegende Person übernimmt ihn
    const legacy = await call('admin', 'POST', '/api/vault', { kind: 'ssh', name: `SSH alt ${tag}`, username: 'deploy', host_id: hostId, secret: { privateKey: pem } });
    await pool.query(`UPDATE vault_items SET owner_sub = NULL, owner_name = NULL, created_by = upper(created_by) WHERE id = $1`, [legacy.body.id]);
    expect((await call('admin2', 'GET', '/api/ssh/keys')).body.some((k: { id: string }) => k.id === legacy.body.id)).toBe(false);
    expect((await call('admin2', 'POST', '/api/ssh/sessions', { host_id: hostId, vault_id: legacy.body.id, login_user: 'deploy' })).body.error).toBe('ssh_key_not_owner');
    const ls = await call('admin', 'POST', '/api/ssh/sessions', { host_id: hostId, vault_id: legacy.body.id, login_user: 'deploy' });
    expect(ls.status).toBe(201);
    expect((await pool.query('SELECT owner_sub FROM vault_items WHERE id = $1', [legacy.body.id])).rows[0].owner_sub).toBe(`sub-admin-${tag}`);
    await pool.query(`INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1, $2, 'alt', 'admin') ON CONFLICT (sub) DO NOTHING`, [`sub-old-${tag}`, `admin-${tag}`]);
    await pool.query(`UPDATE vault_items SET owner_sub = $2 WHERE id = $1`, [legacy.body.id, `sub-old-${tag}`]);
    expect((await call('admin', 'GET', '/api/ssh/keys')).body.some((k: { id: string }) => k.id === legacy.body.id)).toBe(true);
    await pool.query(`UPDATE vault_items SET owner_sub = $2 WHERE id = $1`, [legacy.body.id, `sub-admin2-${tag}`]);
    expect((await call('admin', 'GET', '/api/ssh/keys')).body.some((k: { id: string }) => k.id === legacy.body.id)).toBe(false);
    await pool.query('UPDATE ssh_sessions SET status = $2 WHERE id = $1', [ls.body.id, 'ended']);
    expect((await call('admin', 'POST', '/api/ssh/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'Root;rm' })).status).toBe(400);
    const s = await call('admin', 'POST', '/api/ssh/sessions', { host_id: hostId, vault_id: v.body.id, login_user: 'deploy' });
    expect(s.status).toBe(201);
    expect(s.body.ticket).toMatch(/^wbs_/);
    // falsches Gateway-Token, falscher Origin
    expect((await internal('/internal/ssh/claim', { ticket: s.body.ticket, client_ip: '127.0.0.1', origin: ORIGIN }, 'x'.repeat(48))).status).toBe(401);
    const c = await internal('/internal/ssh/claim', { ticket: s.body.ticket, client_ip: '127.0.0.1', origin: ORIGIN });
    expect(c.status).toBe(200);
    expect(c.body.private_key).toBe(pem);
    expect(c.body.username).toBe('deploy');
    // zweites Einlösen scheitert
    expect((await internal('/internal/ssh/claim', { ticket: s.body.ticket, client_ip: '127.0.0.1', origin: ORIGIN })).status).toBe(401);
    // Host-Schlüssel bestätigen, zweiter gleicher Typ wird abgelehnt
    const fp = `SHA256:${'A'.repeat(43)}`;
    expect((await internal(`/internal/ssh/${c.body.session_id}/hostkey`, { key_type: 'ssh-ed25519', fingerprint: fp })).status).toBe(200);
    expect((await internal(`/internal/ssh/${c.body.session_id}/hostkey`, { key_type: 'ssh-ed25519', fingerprint: fp })).status).toBe(409);
    // Aufzeichnung
    expect((await internal(`/internal/ssh/${c.body.session_id}/chunk`, { seq: 0, events: [[0, 'r', '120x32'], [0.5, 'o', 'deploy@srv:~$ ']] })).body.terminate).toBe(false);
    expect((await internal(`/internal/ssh/${c.body.session_id}/chunk`, { seq: 1, events: [[1.2, 'o', 'uptime\r\n 10:00 up 3 days\r\n']] })).status).toBe(200);
    const raw = await pool.query('SELECT enc_data FROM ssh_recordings WHERE session_id = $1', [c.body.session_id]);
    expect(raw.rows.every((r) => !r.enc_data.toString('latin1').includes('uptime'))).toBe(true);
    const rec = await call('admin', 'GET', `/api/ssh/sessions/${c.body.session_id}/recording`);
    expect(rec.body.events.map((e: string[]) => e[2]).join('')).toContain('10:00 up 3 days');
    // Beenden durch Admin → nächste Antwort an das Gateway: terminate
    expect((await call('admin', 'POST', `/api/ssh/sessions/${c.body.session_id}/terminate`)).status).toBe(200);
    expect((await internal(`/internal/ssh/${c.body.session_id}/chunk`, { seq: 2, events: [] })).body.terminate).toBe(true);
    expect((await internal(`/internal/ssh/${c.body.session_id}/end`, { reason: 'Von einer Admin-Person beendet', bytes_out: 42 })).status).toBe(200);
    const list = await call('admin', 'GET', `/api/ssh/sessions?host=${hostId}`);
    expect(list.body[0].status).toBe('ended');
    const actions = await pool.query("SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id", [c.body.session_id]);
    expect(actions.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['ssh.session.create', 'ssh.session.start', 'ssh.recording.view', 'ssh.session.terminate', 'ssh.session.end']));
    // Ziel außerhalb SSH_ALLOW_CIDR
    await pool.query("UPDATE hosts SET ip = '192.168.77.7' WHERE id = $1", [otherHostId]);
    expect((await call('admin', 'POST', '/api/ssh/sessions', { host_id: otherHostId, vault_id: v.body.id, login_user: 'deploy' })).body.error).toBe('ssh_target_denied');
    await call('admin', 'DELETE', `/api/vault/${v.body.id}`);
  });

  it('Dokumentation: Seiten mit Versionen, keine Datei-Uploads, alte Dateien lesbar, Rollen', async () => {
    const f = await call('admin', 'POST', '/api/docs/folders', { name: `Konzepte ${tag}` });
    expect(f.status).toBe(201);
    const d = await call('admin', 'POST', '/api/docs', { title: `ISK ${tag}`, folder_id: f.body.id, content: '# Einleitung\n\nText', classification: 'intern' });
    expect(d.status).toBe(201);
    const up = await call('admin', 'PUT', `/api/docs/${d.body.id}`, { title: `ISK ${tag}`, folder_id: f.body.id, base_version: 1, content: '# Einleitung\n\nNeuer Text', comment: 'Kapitel 1' });
    expect(up.body.version).toBe(2);
    expect((await call('admin', 'PUT', `/api/docs/${d.body.id}`, { title: 'x', base_version: 1, content: 'alt' })).status).toBe(409);
    expect((await call('admin', 'POST', `/api/docs/${d.body.id}/status`, { status: 'freigegeben' })).status).toBe(200);
    const doc = await call('admin', 'GET', `/api/docs/${d.body.id}`);
    expect(doc.body.status).toBe('freigegeben');
    expect(doc.body.versions).toHaveLength(2);
    // Keine Datei-Uploads mehr (Schutz vor Schadsoftware): Endpunkte gibt es nicht mehr
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF\n');
    const upl = (path: string) => call('admin', 'POST', path, pdf, { 'content-type': 'application/octet-stream', 'x-filename': 'Notfallhandbuch.pdf' });
    expect((await upl(`/api/docs/upload?folder_id=${f.body.id}`)).status).toBe(404);
    // Früher abgelegte Dateien bleiben abrufbar
    const p = { body: { id: (await pool.query<{ id: string }>(
      `INSERT INTO docs (folder_id, kind, title, classification, created_by, updated_by) VALUES ($1,'file','Notfallhandbuch','intern','test','test') RETURNING id`, [f.body.id])).rows[0]!.id } };
    await pool.query(`INSERT INTO doc_versions (doc_id, version, file_name, file_mime, file_size, file_sha256, file_data, comment, created_by)
      VALUES ($1, 1, 'Notfallhandbuch.pdf', 'application/pdf', $2, repeat('0', 64), $3, 'Abgelegt', 'test')`, [p.body.id, pdf.length, pdf]);
    expect((await upl(`/api/docs/${p.body.id}/upload`)).status).toBe(404);
    const dl = await call('admin', 'GET', `/api/docs/${p.body.id}/file`);
    expect(dl.raw.headers['content-disposition']).toContain('attachment');
    expect(dl.raw.rawPayload.equals(pdf)).toBe(true);
    // Suche über Inhalt
    const s = await call('admin', 'GET', `/api/search?q=Neuer Text`);
    expect(s.body.results.some((r: { type: string; id: string }) => r.type === 'doc' && r.id === d.body.id)).toBe(true);
    // Formatierter Text (Editor wie Word): geprüft, Suchtext, Export als .doc
    const rich = { type: 'doc', content: [
      { type: 'heading', attrs: { level: 1, textAlign: 'center' }, content: [{ type: 'text', text: 'Notfallplan' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Rufbereitschaft Kalinowski', marks: [{ type: 'bold' }, { type: 'textColor', attrs: { color: 'red' } }] }] },
    ] };
    const r1 = await call('admin', 'PUT', `/api/docs/${d.body.id}`, { title: `ISK ${tag}`, folder_id: f.body.id, base_version: 2, content: JSON.stringify(rich), format: 'richtext' });
    expect(r1.status).toBe(200);
    expect((await call('admin', 'GET', `/api/docs/${d.body.id}`)).body.format).toBe('richtext');
    expect((await call('admin', 'GET', `/api/search?q=Kalinowski`)).body.results.some((r: { id: string }) => r.id === d.body.id)).toBe(true);
    const bad = await call('admin', 'PUT', `/api/docs/${d.body.id}`, { title: `ISK ${tag}`, base_version: 3, format: 'richtext',
      content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }] }) });
    expect(bad.body.error).toBe('doc_link');
    const word = await call('admin', 'GET', `/api/docs/${d.body.id}/file`);
    expect(word.raw.headers['content-type']).toContain('application/msword');
    expect(word.raw.payload).toContain('Kalinowski');
    // zurück auf Version mit Markdown-Inhalt für die folgenden Prüfungen nicht nötig: Version jetzt 3
    // Abteilungsleiter: ohne Freigabe nichts, mit „Lesen“ nur lesen
    expect((await call('lead', 'GET', '/api/docs')).body.error).toBe('page_not_granted');
    await pool.query("INSERT INTO page_grants (page, role, level, granted_by) VALUES ('doku','lead','read','test') ON CONFLICT (page, role) DO UPDATE SET level='read'");
    await new Promise((res) => setTimeout(res, 16_000));
    expect((await call('lead', 'GET', `/api/docs/${d.body.id}`)).status).toBe(200);
    expect((await call('lead', 'PUT', `/api/docs/${d.body.id}`, { title: 'x', base_version: 3 })).body.error).toBe('read_only');
    // Ordnerrechte: Ordner nur für UHD → Abteilungsleitung sieht weder Ordner, Unterordner noch Dokumente (404, nicht in Liste/Suche)
    const sub = await call('admin', 'POST', '/api/docs/folders', { name: `Intern ${tag}`, parent_id: f.body.id });
    const d2 = await call('admin', 'POST', '/api/docs', { title: `Unterlage ${tag}`, folder_id: sub.body.id, content: 'Geheimwort Zebrafink' });
    expect((await call('lead', 'PUT', `/api/docs/folders/${f.body.id}/access`, { roles: ['lead'] })).status).toBe(403);
    expect((await call('admin', 'PUT', `/api/docs/folders/${f.body.id}/access`, { roles: ['uhd'] })).body.access_roles).toEqual(['uhd']);
    expect((await call('lead', 'GET', `/api/docs/${d.body.id}`)).status).toBe(404);
    expect((await call('lead', 'GET', `/api/docs/${d2.body.id}`)).status).toBe(404);
    expect((await call('lead', 'GET', `/api/docs/${p.body.id}/file`)).status).toBe(404);
    const leadList = (await call('lead', 'GET', '/api/docs')).body;
    expect(leadList.folders.some((x: { id: string }) => x.id === f.body.id || x.id === sub.body.id)).toBe(false);
    expect(leadList.docs.some((x: { id: string }) => x.id === d2.body.id)).toBe(false);
    expect((await call('lead', 'GET', '/api/search?q=Zebrafink')).body.results.some((r: { id: string }) => r.id === d2.body.id)).toBe(false);
    expect((await call('admin', 'GET', '/api/docs')).body.folders.find((x: { id: string }) => x.id === sub.body.id).effective_roles).toEqual(['uhd']);
    // Unterordner zusätzlich beschränken: Schnittmenge (UHD ∩ Leitung = nur Admins)
    await call('admin', 'PUT', `/api/docs/folders/${f.body.id}/access`, { roles: ['lead', 'uhd'] });
    await call('admin', 'PUT', `/api/docs/folders/${sub.body.id}/access`, { roles: ['uhd'] });
    expect((await call('lead', 'GET', `/api/docs/${d.body.id}`)).status).toBe(200);
    expect((await call('lead', 'GET', `/api/docs/${d2.body.id}`)).status).toBe(404);
    await call('admin', 'PUT', `/api/docs/folders/${sub.body.id}/access`, { roles: [] });
    expect((await call('admin', 'GET', '/api/docs')).body.folders.find((x: { id: string }) => x.id === sub.body.id).effective_roles).toEqual([]);
    expect((await call('admin', 'PUT', `/api/docs/folders/${f.body.id}/access`, { roles: null })).status).toBe(200);
    const acc = await pool.query("SELECT details FROM audit_log WHERE action = 'doc.folder.access' AND entity_id = $1 ORDER BY id", [f.body.id]);
    expect(acc.rows.at(-1)!.details).toMatchObject({ before: ['lead', 'uhd'], after: 'alle' });
    expect((await call('admin', 'DELETE', `/api/docs/${d2.body.id}`)).status).toBe(200);
    expect((await call('admin', 'DELETE', `/api/docs/folders/${sub.body.id}`)).status).toBe(200);
    expect((await call('admin', 'DELETE', `/api/docs/folders/${f.body.id}`)).status).toBe(409);
    for (const id of [d.body.id, p.body.id]) expect((await call('admin', 'DELETE', `/api/docs/${id}`)).status).toBe(200);
    expect((await call('admin', 'DELETE', `/api/docs/folders/${f.body.id}`)).status).toBe(200);
  }, 30_000);

  it('Türtransponder: Ausgabe, Verlust, Sperre, Rückgabe; Rollen; Abteilungs-Links', async () => {
    const n1 = `T-${tag}-1`; const n2 = `T-${tag}-2`;
    const c = await call('uhd', 'POST', '/api/stock/transponders', { numbers: [n1, n2, n1], profile: 'Haupteingang, Etage 2' });
    expect(c.status).toBe(201);
    expect(c.body.ids.length).toBe(2);
    expect((await call('uhd', 'POST', '/api/stock/transponders', { numbers: [n1] })).status).toBe(409);
    const id = c.body.ids[0];
    const act = (who: 'uhd' | 'admin' | 'lead', body: object) => call(who, 'POST', `/api/stock/transponders/${id}/action`, body);
    expect((await act('uhd', { action: 'issue' })).body.error).toBe('transponder_holder');
    const iss2 = await act('uhd', { action: 'issue', holder: 'Erika Muster', department: 'Personal', due_back: '2099-01-31', ticket: 'INC-1' });
    expect(iss2.body.status).toBe('issued');
    expect((await act('uhd', { action: 'issue', holder: 'X' })).body.error).toBe('transponder_status');
    expect((await act('uhd', { action: 'block' })).body.error).toBe('transponder_status');
    expect((await act('uhd', { action: 'lost', note: 'in der Kantine verloren' })).body.status).toBe('lost');
    expect((await act('uhd', { action: 'block' })).body.status).toBe('blocked');
    const back = await act('uhd', { action: 'return', note: 'wiedergefunden, neu angelernt' });
    expect(back.body.status).toBe('stock');
    expect(back.body.holder).toBe('');
    const ev = await call('uhd', 'GET', `/api/stock/transponders/${id}/events`);
    expect(ev.body.map((e: { kind: string }) => e.kind)).toEqual(['return', 'block', 'lost', 'issue', 'create']);
    expect(ev.body.find((e: { kind: string }) => e.kind === 'issue').holder).toBe('Erika Muster');
    const s = await call('admin', 'GET', '/api/search?q=' + encodeURIComponent(n2));
    expect(s.body.results.some((r: { type: string }) => r.type === 'transponder')).toBe(true);
    // Abteilungsleiter ohne Lager-Freigabe: nichts; UHD darf nicht löschen
    expect((await call('lead', 'GET', '/api/stock/transponders')).status).toBe(403);
    expect((await call('uhd', 'DELETE', `/api/stock/transponders/${id}`)).status).toBe(403);
    for (const x of c.body.ids) expect((await call('admin', 'DELETE', `/api/stock/transponders/${x}`)).status).toBe(200);
    // Verlauf bleibt nach dem Löschen erhalten (append-only)
    expect((await pool.query('SELECT count(*)::int AS n FROM transponder_events WHERE number = $1', [n1])).rows[0].n).toBeGreaterThan(4);

    // Abteilungs-Links: Admin pflegt, alle lesen
    const l = await call('admin', 'POST', '/api/team-links', { title: `Wiki ${tag}`, url: 'https://wiki.example.local', group_name: 'Abteilung' });
    expect(l.status).toBe(201);
    expect((await call('uhd', 'GET', '/api/team-links')).body.some((x: { id: string }) => x.id === l.body.id)).toBe(true);
    expect((await call('lead', 'GET', '/api/team-links')).status).toBe(200);
    expect((await call('uhd', 'POST', '/api/team-links', { title: 'x', url: 'https://x.example' })).status).toBe(403);
    expect((await call('lead', 'DELETE', `/api/team-links/${l.body.id}`)).status).toBe(403);
    expect((await call('admin', 'POST', '/api/team-links', { title: 'x', url: 'javascript:alert(1)' })).status).toBe(400);
    expect((await call('admin', 'DELETE', `/api/team-links/${l.body.id}`)).status).toBe(200);
  });
  it('Link-Kategorien: Unterkategorien, Farben, Rechte, Löschen ohne Linkverlust', async () => {
    // Abteilung: Admin legt „Abteilung“ → „Admins“, „UHD“ an; alle lesen, nur Admins ändern
    const top = await call('admin', 'POST', '/api/team-links/categories', { name: `Abteilung ${tag}`, color: '#EF6C00' });
    expect(top.status).toBe(201);
    const adm = await call('admin', 'POST', '/api/team-links/categories', { name: 'Admins', parent_id: top.body.id });
    const uhdc = await call('admin', 'POST', '/api/team-links/categories', { name: 'UHD', parent_id: top.body.id, color: 'success' });
    expect([adm.status, uhdc.status]).toEqual([201, 201]);
    expect((await call('admin', 'POST', '/api/team-links/categories', { name: 'admins', parent_id: top.body.id })).status).toBe(409);
    expect((await call('admin', 'POST', '/api/team-links/categories', { name: 'Zu tief', parent_id: adm.body.id })).status).toBe(400);
    expect((await call('admin', 'PUT', `/api/team-links/categories/${top.body.id}`, { name: `Abteilung ${tag}`, parent_id: uhdc.body.id })).status).toBe(400);
    expect((await call('admin', 'POST', '/api/team-links/categories', { name: 'x', color: 'red; background:url(x)' })).status).toBe(400);
    expect((await call('uhd', 'POST', '/api/team-links/categories', { name: 'x' })).status).toBe(403);
    expect((await call('lead', 'GET', '/api/team-links/categories')).status).toBe(200);
    expect((await call('extern', 'GET', '/api/team-links/categories')).status).toBe(403);
    const l = await call('admin', 'POST', '/api/team-links', { title: `Runbooks ${tag}`, url: 'https://wiki.example.local/admins', category_id: adm.body.id });
    expect(l.status).toBe(201);
    const row = (await call('uhd', 'GET', '/api/team-links')).body.find((x: { id: string }) => x.id === l.body.id);
    expect(row).toMatchObject({ category_id: adm.body.id, group_name: `Abteilung ${tag} / Admins`, color: '#ef6c00', tone_key: `Abteilung ${tag}` });
    // persönliche Kategorie passt nicht zu Abteilungs-Links
    const mine = await call('admin', 'POST', '/api/links/categories', { name: `Privat ${tag}`, color: 'tertiary' });
    expect(mine.status).toBe(201);
    expect((await call('admin', 'PUT', `/api/team-links/${l.body.id}`, { title: 'x', url: 'https://x.example', category_id: mine.body.id })).status).toBe(400);
    // fremde persönliche Kategorie ist unsichtbar und unbenutzbar
    expect((await call('uhd', 'GET', '/api/links/categories')).body.some((c: { id: string }) => c.id === mine.body.id)).toBe(false);
    expect((await call('uhd', 'POST', '/api/links', { title: 'x', url: 'https://x.example', category_id: mine.body.id })).status).toBe(400);
    expect((await call('uhd', 'DELETE', `/api/links/categories/${mine.body.id}`)).status).toBe(404);
    // Reihenfolge
    expect((await call('admin', 'PUT', '/api/team-links/categories/order', { ids: [uhdc.body.id, adm.body.id] })).status).toBe(200);
    const cats = (await call('admin', 'GET', '/api/team-links/categories')).body as { id: string; sort_order: number; link_count: number }[];
    expect(cats.find((c) => c.id === uhdc.body.id)!.sort_order).toBeLessThan(cats.find((c) => c.id === adm.body.id)!.sort_order);
    expect(cats.find((c) => c.id === adm.body.id)!.link_count).toBe(1);
    // Unterkategorie löschen: Link wandert in die Oberkategorie; Oberkategorie löschen: nach „Ohne Kategorie“
    expect((await call('admin', 'DELETE', `/api/team-links/categories/${adm.body.id}`)).status).toBe(200);
    expect((await pool.query('SELECT category_id FROM team_links WHERE id = $1', [l.body.id])).rows[0].category_id).toBe(top.body.id);
    expect((await call('admin', 'DELETE', `/api/team-links/categories/${top.body.id}`)).status).toBe(200);
    expect((await pool.query('SELECT category_id FROM team_links WHERE id = $1', [l.body.id])).rows[0].category_id).toBeNull();
    expect((await pool.query('SELECT count(*)::int AS n FROM link_categories WHERE id = $1', [uhdc.body.id])).rows[0].n).toBe(0);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'teamlink.category.%' AND entity_id = $1", [top.body.id])).rows[0].n).toBe(2);
    await call('admin', 'DELETE', `/api/team-links/${l.body.id}`);
    await call('admin', 'DELETE', `/api/links/categories/${mine.body.id}`);
  });
  it('Onboarding: Ablauf aus Vorlage, Abhaken, eigene Sicht der Person, Vorlagen', async () => {
    const uname = `uhd-${tag}`;
    const c = await call('admin', 'POST', '/api/onboarding', { person_name: 'Uta Neu', username: uname, role: 'uhd', start_date: '2026-12-15', mentor: 'Max' });
    expect(c.status).toBe(201);
    expect((await call('admin', 'POST', '/api/onboarding', { person_name: 'Doppelt', username: uname, role: 'uhd', start_date: '2026-12-15' })).status).toBe(409);
    expect((await call('uhd', 'GET', '/api/onboarding')).status).toBe(403);
    const d = await call('admin', 'GET', `/api/onboarding/${c.body.id}`);
    expect(d.body.total).toBeGreaterThan(5);
    expect(d.body.steps[0].phase).toBe('before');
    const it0 = d.body.steps.find((x: { owner: string }) => x.owner === 'it');
    const own = d.body.steps.find((x: { owner: string }) => x.owner === 'person');
    expect((await call('admin', 'PUT', `/api/onboarding/${c.body.id}/steps/${it0.id}`, { done: true })).status).toBe(200);
    // die Person sieht ihr Onboarding und hakt nur eigene Schritte ab
    const mine = await call('uhd', 'GET', '/api/onboarding/mine');
    expect(mine.body.onboarding.id).toBe(c.body.id);
    expect(mine.body.onboarding.done).toBe(1);
    expect((await call('uhd', 'PUT', `/api/onboarding/mine/steps/${it0.id}`, { done: false })).status).toBe(403);
    expect((await call('uhd', 'PUT', `/api/onboarding/mine/steps/${own.id}`, { done: true })).status).toBe(200);
    expect((await call('lead', 'GET', '/api/onboarding/mine')).body.onboarding).toBe(null);
    const list = await call('admin', 'GET', '/api/onboarding');
    const row = list.body.find((x: { id: string }) => x.id === c.body.id);
    expect(row.done).toBe(2);
    expect(row.phases.length).toBe(4);
    // eigener Schritt, nur interne Links
    expect((await call('admin', 'POST', `/api/onboarding/${c.body.id}/steps`, { phase: 'week1', title: 'X', owner: 'it', link: 'https://evil.example' })).status).toBe(400);
    expect((await call('admin', 'POST', `/api/onboarding/${c.body.id}/steps`, { phase: 'week1', title: 'Zusatz', owner: 'it', link: '/lager' })).status).toBe(201);
    // Vorlage anpassen und zurücksetzen
    const t = await call('admin', 'GET', '/api/onboarding-templates');
    expect(t.body.lead.custom).toBe(false);
    expect((await call('admin', 'PUT', '/api/onboarding-templates/lead', { steps: [{ phase: 'day1', title: 'Nur einer', owner: 'person' }] })).status).toBe(200);
    expect((await call('admin', 'GET', '/api/onboarding-templates')).body.lead.steps.length).toBe(1);
    expect((await call('admin', 'DELETE', '/api/onboarding-templates/lead')).status).toBe(200);
    expect((await call('admin', 'PUT', `/api/onboarding/${c.body.id}`, { person_name: 'Uta Neu', username: uname, start_date: '2026-12-15', status: 'done' })).status).toBe(200);
    expect((await call('uhd', 'GET', '/api/onboarding/mine')).body.onboarding).toBe(null);
    expect((await call('admin', 'DELETE', `/api/onboarding/${c.body.id}`)).status).toBe(200);
  });
  it('Extern: nur einzeln freigegebene Werkzeuge und Seiten, keine Abteilungs-Links', async () => {
    const me = await call('extern', 'GET', '/api/me');
    expect(me.body.role).toBe('extern');
    expect(me.body.pages).toEqual({});
    expect((await call('extern', 'GET', '/api/team-links')).status).toBe(403);
    expect((await call('extern', 'GET', '/api/stock/transponders')).status).toBe(403);
    // Seiten-Freigabe für Externe: lesen erlaubt GET, schreiben bleibt verboten; danach zurücksetzen
    const rolesBefore = (await call('admin', 'GET', '/api/admin/roles')).body;
    expect(rolesBefore.roles).toContain('extern');
    const keepPages = rolesBefore.grants.map((g: { page: string; role: string; level: string }) => ({ page: g.page, role: g.role, level: g.level }));
    expect((await call('admin', 'PUT', '/api/admin/roles', { grants: [...keepPages, { page: 'server', role: 'extern', level: 'read' }] })).status).toBe(200);
    expect((await call('extern', 'GET', '/api/me')).body.pages).toEqual({ server: 'read' });
    expect((await call('extern', 'GET', '/api/hosts')).status).toBe(200);
    expect((await call('extern', 'POST', '/api/hosts', { hostname: 'x', ip: '10.9.9.9' })).status).toBe(403);
    expect((await call('extern', 'GET', '/api/stock/articles')).status).toBe(403);
    expect((await call('extern', 'GET', '/api/team-links')).status).toBe(403);
    expect((await call('admin', 'PUT', '/api/admin/roles', { grants: keepPages })).status).toBe(200);
    expect((await call('extern', 'GET', '/api/me')).body.pages).toEqual({});
    const before = (await call('admin', 'GET', '/api/tools/permissions')).body;
    expect(before.roles).toContain('extern');
    const keep = before.grants.map((g: { tool: string; role: string }) => ({ tool: g.tool, role: g.role }));
    expect((await call('admin', 'PUT', '/api/tools/permissions', { grants: [...keep, { tool: 'zertifikat', role: 'extern' }] })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
    expect((await call('extern', 'GET', '/api/me')).body.tools).toContain('zertifikat');
    expect((await call('admin', 'PUT', '/api/tools/permissions', { grants: keep })).status).toBe(200);
  });
  it('Lager: Lagerort mit Raum/Regal/Fach, Gerät erbt Artikel-Lagerort, Suche findet Regal; Doku-Einstufung als Freitext', async () => {
    const a = await call('admin', 'POST', '/api/stock/articles', { category: 'laptop', name: `Lagerort ${tag}`, serialized: true, location: 'IT-Lager Haus B', room: '0.12', shelf: `R9${tag}`, bin: 'Ebene 2' });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ location: 'IT-Lager Haus B', room: '0.12', bin: 'Ebene 2' });
    const d = await call('admin', 'POST', `/api/stock/articles/${a.body.id}/devices`, { serial_no: `SN-${tag}`, asset_tag: 'INV-ALT', purchase_date: '2026-01-01' });
    expect(d.status).toBe(201);
    expect(d.body).toMatchObject({ room: '', a_room: '0.12', a_shelf: `R9${tag}` });
    expect(d.body.asset_tag).toBeUndefined();
    expect(d.body.warranty_until).toBeUndefined();
    const e = await call('admin', 'PUT', `/api/stock/devices/${d.body.id}`, { serial_no: `SN-${tag}`, location: 'Werkstatt', room: '0.03', shelf: 'W1', bin: '' });
    expect(e.body).toMatchObject({ location: 'Werkstatt', shelf: 'W1' });
    const s = await call('admin', 'GET', `/api/search?q=${encodeURIComponent('W1')}`);
    expect(JSON.stringify(s.body)).toContain(`SN ${'SN-' + tag}`);
    // Portal-Kopplung bekommt weiter dieselbe Form (Inventarnummer leer)
    const { rows } = await pool.query('SELECT asset_tag FROM stock_devices WHERE id = $1', [d.body.id]);
    expect(rows[0].asset_tag).toBe('');
    await call('admin', 'DELETE', `/api/stock/devices/${d.body.id}`, { reason: 'Testdaten' });
    await call('admin', 'DELETE', `/api/stock/articles/${a.body.id}`);

    const doc = await call('admin', 'POST', '/api/docs', { title: `Einstufung ${tag}`, content: 'x', classification: 'VS-NfD' });
    expect(doc.status).toBe(201);
    expect((await call('admin', 'GET', `/api/docs/${doc.body.id}`)).body.classification).toBe('VS-NfD');
    expect((await call('admin', 'POST', '/api/docs', { title: 'leer', content: 'x', classification: '' })).status).toBe(400);
    expect((await call('admin', 'POST', '/api/docs', { title: 'lang', content: 'x', classification: 'x'.repeat(61) })).status).toBe(400);
  });
});
