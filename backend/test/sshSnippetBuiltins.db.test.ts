/**
 * Mitgelieferte SSH-Schnellbefehle (Patch-Agent, Härtung prüfen): anlegen, nachziehen, ausblenden, wiederherstellen.
 * Ohne DB: Katalog (Länge, riskante Schritte, gleiche Kopie im Frontend). Mit TEST_DB_HOST: API.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { ensureBuiltins } from '../src/routes/sshSnippets.js';
import { allSites } from './siteHelper.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { parseVaultKeys } from '../src/vault.js';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isRiskyCommand } from '../src/routes/ssh.js';
import { compileSteps, MAX_STEPS } from '../src/routes/sshSnippets.js';
import { SNIPPET_BUILTINS } from '../src/sshSnippetBuiltins.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.test';
const tag = `t${Date.now().toString(36)}`;

describe('Mitgelieferte Schnellbefehle (ohne DB)', () => {
  it('Katalog: eindeutige Schlüssel, Grenzen der API, keine Tokens, Frontend-Kopie identisch', () => {
    const keys = SNIPPET_BUILTINS.map((b) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const b of SNIPPET_BUILTINS) {
      expect(b.name.length).toBeLessThanOrEqual(60);
      expect(b.description.length).toBeLessThanOrEqual(400);
      expect(b.steps.length).toBeLessThanOrEqual(MAX_STEPS);
      for (const s of b.steps) { expect(s.cmd.length).toBeLessThanOrEqual(1000); expect(s.cmd).not.toMatch(/\n|wbp_[A-Za-z0-9_-]{20,}/); }
      expect(compileSteps(b.steps, b.chain).length).toBeLessThanOrEqual(4000);
    }
    // nur lesende Prüfungen: ohne Rückfrage ausführbar
    for (const k of ['hardening-quick', 'hardening-verify', 'hardening-sshd', 'hardening-firewall', 'hardening-ports', 'agent-status'])
      expect(SNIPPET_BUILTINS.find((b) => b.key === k)!.steps.some((s) => s.confirm || isRiskyCommand(s.cmd)), k).toBe(false);
    // Härtungsprüfung: Download fragt nach, die Prüfung selbst ist nicht riskant
    const hc = SNIPPET_BUILTINS.find((b) => b.key === 'hardening-check')!;
    expect(hc.steps.every((s) => s.confirm || !isRiskyCommand(s.cmd))).toBe(true);
    expect(hc.steps.find((s) => s.cmd.includes('/agent/werkbank-security-check.sh'))).toMatchObject({ confirm: true });
    // frischer Server: CA-Kette vorher einrichten (nur wenn curl der Werkbank noch nicht vertraut)
    for (const k of ['hardening-check', 'agent-install', 'agent-update'])
      expect(SNIPPET_BUILTINS.find((b) => b.key === k)!.steps.map((s) => s.cmd).join(' '), k).toContain('{{WERKBANK_CA_SHA256}}');
    // CA-Kette: Prüfsumme aus der Werkbank, nur der Einbau in den Zertifikatsspeicher fragt nach; altes selbstsigniertes bleibt als eigener Befehl
    const ca = SNIPPET_BUILTINS.find((b) => b.key === 'werkbank-ca')!;
    expect(ca.steps.map((s) => s.cmd).join(' ')).toContain('{{WERKBANK_CA_SHA256}}');
    expect(ca.steps.filter((s) => s.confirm)).toHaveLength(1);
    expect(ca.steps.every((s) => s.confirm || !isRiskyCommand(s.cmd))).toBe(true);
    expect(SNIPPET_BUILTINS.find((b) => b.key === 'agent-cert-switch')!.steps.slice(0, ca.steps.length)).toEqual(ca.steps);
    expect(SNIPPET_BUILTINS.find((b) => b.key === 'werkbank-selfsigned')!.steps.map((s) => s.cmd).join(' ')).toContain('{{WERKBANK_SHA256}}');
    // Installieren ändert den Server: fragt nach
    expect(SNIPPET_BUILTINS.find((b) => b.key === 'agent-install')!.steps.some((s) => s.confirm)).toBe(true);
    // Frontend-Kopie nur im Repository prüfbar (im Docker-Build des Backends gibt es kein frontend/)
    const frontPath = fileURLToPath(new URL('../../frontend/src/api/sshSnippetBuiltins.ts', import.meta.url));
    if (existsSync(frontPath)) {
      const here = readFileSync(fileURLToPath(new URL('../src/sshSnippetBuiltins.ts', import.meta.url)), 'utf8');
      expect(readFileSync(frontPath, 'utf8')).toBe(here);
    }
  });
  it('Riskant-Erkennung: Dateipfade und lesende Firewall-Befehle sind harmlos', () => {
    for (const c of ['grep -qs ENABLED=yes /etc/ufw/ufw.conf', 'ufw status verbose', 'firewall-cmd --list-all', 'nft list ruleset', 'awk -F: x /etc/passwd', '[ -e /var/run/reboot-required ]'])
      expect(isRiskyCommand(c), c).toBe(false);
    for (const c of ['ufw disable', 'sudo ufw status; sudo ufw disable', 'firewall-cmd --reload', 'nft flush ruleset', 'passwd bob', 'sudo reboot', 'systemctl reboot'])
      expect(isRiskyCommand(c), c).toBe(true);
  });
});

describe.skipIf(!HOST)('API gegen PostgreSQL: mitgelieferte Schnellbefehle', () => {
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

  afterAll(async () => {
    for (const who of ['admin', 'admin2']) {
      await pool.query('DELETE FROM ssh_snippets WHERE owner_sub = $1', [`sub-${who}-${tag}`]);
      await pool.query('DELETE FROM ssh_snippet_builtins_seen WHERE owner_sub = $1', [`sub-${who}-${tag}`]);
    }
  });

  it('erster Abruf legt sie an; Ausblenden bleibt, Wiederherstellen holt zurück', async () => {
    const l = await call('admin', 'GET', '/api/ssh/snippets');
    expect(l.status).toBe(200);
    const mine = (l.body as { builtin: string | null }[]).filter((x) => x.builtin);
    expect(mine).toHaveLength(SNIPPET_BUILTINS.length);
    const inst = l.body.find((x: { builtin: string }) => x.builtin === 'agent-install');
    expect(inst).toMatchObject({ category: 'Patch-Agent', builtin_rev: 5, host_id: null, pinned: false, confirm: true });
    expect(inst.command).toContain('{{WERKBANK_URL}}/agent/werkbank-patch-agent.sh');
    expect(inst.description).toMatch(/Token/);
    // zweiter Abruf legt nichts doppelt an
    expect((await call('admin', 'GET', '/api/ssh/snippets')).body.filter((x: { builtin: string | null }) => x.builtin)).toHaveLength(SNIPPET_BUILTINS.length);
    // ausblenden (löschen) – kommt nicht von selbst wieder
    expect((await call('admin', 'DELETE', `/api/ssh/snippets/${inst.id}`)).status).toBe(200);
    expect((await call('admin', 'GET', '/api/ssh/snippets')).body.some((x: { builtin: string }) => x.builtin === 'agent-install')).toBe(false);
    const b = await call('admin', 'GET', '/api/ssh/snippet-builtins');
    expect(b.body.find((x: { key: string }) => x.key === 'agent-install').state).toBe('hidden');
    expect(b.body.find((x: { key: string }) => x.key === 'agent-run').state).toBe('active');
    expect((await call('admin', 'POST', '/api/ssh/snippet-builtins/restore', { key: 'agent-install' })).status).toBe(200);
    expect((await call('admin', 'GET', '/api/ssh/snippets')).body.some((x: { builtin: string }) => x.builtin === 'agent-install')).toBe(true);
    expect((await call('admin', 'POST', '/api/ssh/snippet-builtins/restore', { key: 'gibts-nicht' })).status).toBe(404);
    // andere Person: eigene Kopien, sieht meine nicht
    const o = await call('admin2', 'GET', '/api/ssh/snippets');
    expect(o.body.filter((x: { builtin: string | null }) => x.builtin)).toHaveLength(SNIPPET_BUILTINS.length);
    expect(o.body.some((x: { id: string }) => x.id === inst.id)).toBe(false);
    expect((await call('lead', 'GET', '/api/ssh/snippet-builtins')).status).toBe(403);
  });

  it('Anpassen markiert als angepasst (kein Nachziehen), Anheften nicht; Original wiederherstellen', async () => {
    const l = (await call('admin', 'GET', '/api/ssh/snippets')).body as { id: string; builtin: string; builtin_rev: number | null; steps: unknown[]; chain: string; name: string; category: string; description: string; run: boolean }[];
    const run = l.find((x) => x.builtin === 'agent-run')!;
    const body = { name: run.name, category: run.category, description: run.description, steps: run.steps, chain: run.chain, run: run.run, host_id: null, pinned: true };
    expect((await call('admin', 'PUT', `/api/ssh/snippets/${run.id}`, body)).body).toMatchObject({ builtin_rev: 1, pinned: true });
    const changed = await call('admin', 'PUT', `/api/ssh/snippets/${run.id}`, { ...body, steps: [{ cmd: 'sudo /usr/local/sbin/werkbank-patch-agent --dry-run' }] });
    expect(changed.body).toMatchObject({ builtin_rev: null, command: 'sudo /usr/local/sbin/werkbank-patch-agent --dry-run' });
    // neuere Katalogversion: unveränderte werden nachgezogen, angepasste nicht
    const status = l.find((x) => x.builtin === 'agent-status')!;
    const newer = SNIPPET_BUILTINS.map((b) => ({ ...b, rev: b.rev + 1, name: `${b.name} v2` }));
    await ensureBuiltins(pool, `sub-admin-${tag}`, newer);
    const after = (await pool.query('SELECT id, name, builtin_rev FROM ssh_snippets WHERE id = ANY($1::uuid[])', [[run.id, status.id]])).rows;
    expect(after.find((r) => r.id === status.id)).toMatchObject({ name: 'Patch-Agent: Status und Timer v2', builtin_rev: status.builtin_rev! + 1 });
    expect(after.find((r) => r.id === run.id)).toMatchObject({ name: 'Patch-Agent jetzt melden', builtin_rev: null });
    // Original: Inhalt zurück, angeheftet bleibt
    expect((await call('admin', 'POST', '/api/ssh/snippet-builtins/restore', { key: 'agent-run' })).status).toBe(200);
    const back = (await call('admin', 'GET', '/api/ssh/snippets')).body.find((x: { id: string }) => x.id === run.id);
    expect(back).toMatchObject({ builtin_rev: 1, pinned: true, command: 'sudo /usr/local/sbin/werkbank-patch-agent && echo \'Meldung gesendet.\'' });
    // alle ausgeblendeten auf einmal
    for (const x of l.filter((y) => y.builtin.startsWith('hardening-'))) await call('admin', 'DELETE', `/api/ssh/snippets/${x.id}`);
    expect((await call('admin', 'GET', '/api/ssh/snippet-builtins')).body.filter((x: { state: string }) => x.state === 'hidden').length).toBeGreaterThan(3);
    await call('admin', 'POST', '/api/ssh/snippet-builtins/restore', {});
    expect((await call('admin', 'GET', '/api/ssh/snippet-builtins')).body.filter((x: { state: string }) => x.state === 'hidden')).toEqual([]);
    const log = await pool.query("SELECT entity_id FROM audit_log WHERE action = 'ssh.snippet.restore' AND actor_sub = $1", [`sub-admin-${tag}`]);
    expect(log.rows.map((r) => r.entity_id)).toEqual(expect.arrayContaining(['agent-install', 'agent-run', 'alle']));
  });
});
