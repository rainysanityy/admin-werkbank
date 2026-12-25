import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { nextStatus, parsePingMs, runCheck, statusMatches, HOST_RE, type MonitorSpec } from '../src/checks.js';
import { buildCsv, csvFileName, parseAddressCsv } from '../src/csvTool.js';
import { freeAddresses, parseCidr } from '../src/ipv4.js';
import { parseVaultKeys, seal, unseal } from '../src/vault.js';
import { hasMfa, remoteJwks, uhdAllowed, verifyAccessToken } from '../src/auth.js';
import { nextDeviceStatus, quantityDelta } from '../src/routes/stock.js';

const spec = (s: Partial<MonitorSpec>): MonitorSpec => ({
  kind: 'tcp', target: '127.0.0.1', port: null, timeout_ms: 2000, expect_status: '200-399', keyword: '', verify_tls: true, cert_warn_days: 21, ...s,
});

describe('Uptime-Prüfungen', () => {
  let server: http.Server;
  let port = 0;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/fail') { res.writeHead(503); res.end('kaputt'); return; }
      res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('alles gut');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as net.AddressInfo).port;
  });
  afterAll(() => { server.close(); });

  it('Statuscode-Bereiche', () => {
    expect(statusMatches(200, '200-399')).toBe(true);
    expect(statusMatches(404, '200-399')).toBe(false);
    expect(statusMatches(401, '200,401')).toBe(true);
  });
  it('Ping-Ausgabe lesen', () => {
    expect(parsePingMs('64 bytes from 10.0.0.1: seq=0 ttl=64 time=0.412 ms')).toBe(0);
    expect(parsePingMs('time=12.7 ms')).toBe(13);
  });
  it('Ziele: keine Optionen fürs ping-Kommando', () => {
    expect(HOST_RE.test('srv-db01.example.local')).toBe(true);
    expect(HOST_RE.test('10.20.30.40')).toBe(true);
    expect(HOST_RE.test('-f')).toBe(false);
    expect(HOST_RE.test('a b')).toBe(false);
  });
  it('Ausfall erst ab Schwelle', () => {
    expect(nextStatus('up', 0, 'down', 2)).toEqual({ status: 'up', fails: 1 });
    expect(nextStatus('up', 1, 'down', 2)).toEqual({ status: 'down', fails: 2 });
    expect(nextStatus('down', 5, 'up', 2)).toEqual({ status: 'up', fails: 0 });
  });
  it('HTTP: ok, falscher Status, Stichwort', async () => {
    expect((await runCheck(spec({ kind: 'http', target: `http://127.0.0.1:${port}/` }))).status).toBe('up');
    const fail = await runCheck(spec({ kind: 'http', target: `http://127.0.0.1:${port}/fail` }));
    expect(fail.status).toBe('down');
    expect(fail.message).toContain('503');
    expect((await runCheck(spec({ kind: 'http', target: `http://127.0.0.1:${port}/`, keyword: 'fehlt' }))).status).toBe('down');
  });
  it('TCP: offen und geschlossen', async () => {
    expect((await runCheck(spec({ port }))).status).toBe('up');
    const closed = await runCheck(spec({ port: 1 }));
    expect(closed.status).toBe('down');
  });
});

describe('Vault-Verschlüsselung', () => {
  const keyfile = `# Kommentar\nk2:${randomBytes(32).toString('base64')}\nk1:${randomBytes(32).toString('base64')}\n`;
  const keys = parseVaultKeys(keyfile);
  it('erste Zeile ist aktiv, Rundweg klappt', () => {
    expect(keys.activeId).toBe('k2');
    const s = seal(keys, 'id-1', { password: 'geheim' });
    expect(s.data.toString('utf8')).not.toContain('geheim');
    expect(unseal(keys, 'id-1', s)).toEqual({ password: 'geheim' });
  });
  it('Chiffrat ist an die ID gebunden und manipulationssicher', () => {
    const s = seal(keys, 'id-1', { password: 'geheim' });
    expect(() => unseal(keys, 'id-2', s)).toThrow();
    const bad = { ...s, data: Buffer.from(s.data) };
    bad.data[0] = bad.data[0]! ^ 1;
    expect(() => unseal(keys, 'id-1', bad)).toThrow();
  });
  it('ungültige Schlüsseldateien', () => {
    expect(() => parseVaultKeys('')).toThrow();
    expect(() => parseVaultKeys(`k1:${randomBytes(16).toString('base64')}AAAAAAAAAAAAAAAAAAAAAAAA`)).toThrow();
  });
});

describe('CSV-Ersteller', () => {
  it('Format wie das PowerShell-Skript', () => {
    const csv = buildCsv(['a@example.org', 'b@example.org'], { fields: ['11', '30', 'X00'], delimiter: ';', lineEnding: 'crlf' });
    expect(csv).toBe('a@example.org;11;30;X00\r\nb@example.org;11;30;X00\r\n');
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
  });
  it('Dateiname = Zeitstempel', () => {
    expect(csvFileName(new Date(2026, 11, 13, 9, 5, 7))).toBe('20261213-090507.csv');
  });
  it('Adressliste mit BOM, Anführungszeichen und Fehlern', () => {
    const r = parseAddressCsv('﻿"Name";"Email";"Ort"\r\nIT;it@example.org;A\r\nkaputt;keine-mail;B\r\nIT doppelt;IT@example.org;C\r\n');
    expect(r.rows).toEqual([{ name: 'IT', email: 'it@example.org' }]);
    expect(r.skipped).toBe(2);
    expect(() => parseAddressCsv('a;b\n1;2')).toThrow();
  });
});

describe('IPv4', () => {
  it('Netz und freie Adressen', () => {
    const r = parseCidr('10.20.30.0/29')!;
    expect(r.size).toBe(6);
    expect(freeAddresses('10.20.30.0/29', ['10.20.30.1', '10.20.30.3'], 3)).toEqual(['10.20.30.2', '10.20.30.4', '10.20.30.5']);
  });
});

describe('Anmeldung', () => {
  it('Zugang nur mit Werkbank-Rolle', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey); jwk.kid = 'k1'; jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const iss = 'https://portal.example.local/auth/realms/itportal';
    const sign = (roles: string[], azp = 'werkbank-frontend') => new SignJWT({ azp, typ: 'Bearer', preferred_username: 'max', realm_access: { roles } })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(iss).setAudience('werkbank-api').setSubject('u1').setIssuedAt().setExpirationTime('5m').sign(privateKey);
    const opts = { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks, requiredRole: 'werkbank-admin' };
    expect((await verifyAccessToken(await sign(['werkbank-admin']), opts)).allowed).toBe(true);
    expect((await verifyAccessToken(await sign(['admin', 'user']), opts)).allowed).toBe(false);
    await expect(verifyAccessToken(await sign(['werkbank-admin'], 'portal-frontend'), opts)).rejects.toThrow();
    // UHD-Rolle nur, wenn konfiguriert; Admin gewinnt bei beiden Rollen
    expect((await verifyAccessToken(await sign(['werkbank-uhd']), opts)).allowed).toBe(false);
    const withUhd = { ...opts, uhdRole: 'werkbank-uhd' };
    const uhd = await verifyAccessToken(await sign(['werkbank-uhd']), withUhd);
    expect(uhd.allowed).toBe(true);
    expect(uhd.user.role).toBe('uhd');
    expect((await verifyAccessToken(await sign(['werkbank-uhd', 'werkbank-admin']), withUhd)).user.role).toBe('admin');
  });

  it('Keycloak nicht erreichbar: 503 statt „ungültiges Token“; fremder Schlüssel bleibt abgelehnt', async () => {
    const { privateKey } = await generateKeyPair('RS256');
    const iss = 'https://portal.example.local/auth/realms/itportal';
    const t = await new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', realm_access: { roles: ['werkbank-admin'] } })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(iss).setAudience('werkbank-api').setSubject('u1').setIssuedAt().setExpirationTime('5m').sign(privateKey);
    let status = 503;
    const kc = http.createServer((_req, res) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end('{"keys":[]}'); });
    await new Promise<void>((r) => kc.listen(0, '127.0.0.1', () => r()));
    const url = `http://127.0.0.1:${(kc.address() as net.AddressInfo).port}/certs`;
    const verify = () => verifyAccessToken(t, { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: remoteJwks(url), requiredRole: 'werkbank-admin' });
    const down = { statusCode: 503, code: 'auth_unavailable' };
    await expect(verify()).rejects.toMatchObject(down);
    status = 200;
    await expect(verify()).rejects.toMatchObject({ code: 'ERR_JWKS_NO_MATCHING_KEY' });
    await new Promise((r) => kc.close(r));
    await expect(verify()).rejects.toMatchObject(down);
  });

  it('Dienstkonto der Kopplung nur, wenn eingeschaltet', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey); jwk.kid = 'k2'; jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const iss = 'https://portal.example.local/auth/realms/itportal';
    const sign = (roles: string[]) => new SignJWT({ azp: 'servicerequest-werkbank', typ: 'Bearer', preferred_username: 'service-account-x', realm_access: { roles } })
      .setProtectedHeader({ alg: 'RS256', kid: 'k2' }).setIssuer(iss).setAudience('werkbank-api').setSubject('svc').setIssuedAt().setExpirationTime('5m').sign(privateKey);
    const base = { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks, requiredRole: 'werkbank-admin' };
    await expect(verifyAccessToken(await sign(['werkbank-integration']), base)).rejects.toThrow();
    const on = { ...base, integration: { azp: 'servicerequest-werkbank', role: 'werkbank-integration' } };
    const r = await verifyAccessToken(await sign(['werkbank-integration']), on);
    expect(r.allowed && r.user.role === 'integration').toBe(true);
    expect((await verifyAccessToken(await sign(['werkbank-admin']), on)).allowed).toBe(false);
  });

  it('UHD: nur Lager und /api/me (Default-Deny)', () => {
    expect(uhdAllowed('/api/me')).toBe(true);
    // Lager kommt über die Rollenverwaltung (page_grants), nicht mehr über die feste Liste
    expect(uhdAllowed('/api/stock/articles?x=1')).toBe(false);
    for (const u of ['/api/home', '/api/links', '/api/links/abc', '/api/notifications?limit=5', '/api/notifications/read-all'])
      expect(uhdAllowed(u)).toBe(true);
    for (const u of ['/api/vault', '/api/vault/status', '/api/hosts', '/api/monitors', '/api/audit', '/api/mex', '/api/stockx', '/api/stock',
      '/api/admin/users', '/api/admin/hardening', '/api/homex', '/api/linksx'])
      expect(uhdAllowed(u)).toBe(false);
  });

  it('zweiter Faktor über den amr-Claim', () => {
    expect(hasMfa({ amr: ['pwd', 'otp'] })).toBe(true);
    expect(hasMfa({ amr: ['pwd', 'hwk'] })).toBe(true);
    expect(hasMfa({ amr: ['pwd'] })).toBe(false);
    expect(hasMfa({})).toBe(false);
    expect(hasMfa({ amr: 'otp' })).toBe(false);
  });
});

describe('Lager', () => {
  it('Gerätestatus: erlaubte Buchungen', () => {
    expect(nextDeviceStatus('stock', 'out')).toBe('issued');
    expect(nextDeviceStatus('issued', 'out')).toBeNull();
    expect(nextDeviceStatus('issued', 'return')).toBe('stock');
    expect(nextDeviceStatus('repair', 'return')).toBe('stock');
    expect(nextDeviceStatus('issued', 'repair')).toBe('repair');
    expect(nextDeviceStatus('issued', 'retire')).toBeNull();
    expect(nextDeviceStatus('stock', 'retire')).toBe('retired');
    expect(nextDeviceStatus('retired', 'return')).toBeNull();
  });
  it('Mengenbuchung', () => {
    expect(quantityDelta('in', 5)).toBe(5);
    expect(quantityDelta('out', 2)).toBe(-2);
    expect(quantityDelta('correct', -3)).toBe(-3);
    expect(() => quantityDelta('out', 0)).toThrow();
    expect(() => quantityDelta('in', -1)).toThrow();
  });
});
