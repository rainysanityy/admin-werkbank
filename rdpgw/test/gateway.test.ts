import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CLIENT_OPCODES, connectValues, createGateway, rdpParams, type Claim } from '../src/gateway.js';
import { cpLength, encode, GuacParser } from '../src/guac.js';

describe('Guacamole-Protokoll', () => {
  it('kodiert mit Längen in Unicode-Zeichen', () => {
    expect(encode('size', 0, 1024, 768)).toBe('4.size,1.0,4.1024,3.768;');
    expect(encode('', 'ping', '1')).toBe('0.,4.ping,1.1;');
    expect(cpLength('Grüße 😀')).toBe(7);
    expect(encode('clipboard', 'ä😀')).toBe('9.clipboard,2.ä😀;');
  });
  it('setzt zerschnittene Anweisungen zusammen (auch mitten in Ersatzpaaren)', () => {
    const p = new GuacParser();
    const s = encode('name', 'Grüße 😀') + encode('sync', '123');
    const out = [];
    for (let i = 0; i < s.length; i += 3) out.push(...p.push(s.slice(i, i + 3)));
    expect(out.map((x) => x.opcode)).toEqual(['name', 'sync']);
    expect(out[0]!.args).toEqual(['Grüße 😀']);
    expect(out.map((x) => x.raw).join('')).toBe(s);
    expect(p.pending).toBe(0);
  });
  it('lehnt kaputte Daten ab', () => {
    expect(() => new GuacParser().push('x.abc;')).toThrow();
    expect(() => new GuacParser().push('3.abcd;')).toThrow();
    expect(() => new GuacParser(100).push('999999.')).toThrow();
  });
  it('lässt nur Eingaben durch, keine Dateiübertragung', () => {
    for (const op of ['key', 'mouse', 'size', 'clipboard', 'sync']) expect(CLIENT_OPCODES.has(op)).toBe(true);
    for (const op of ['file', 'pipe', 'put', 'get', 'argv', 'select', 'connect']) expect(CLIENT_OPCODES.has(op)).toBe(false);
  });
  it('setzt die Parameter für guacd sicher', () => {
    const c = { host: '10.0.0.5', port: 3389, username: 'admin', password: 'pw', domain: 'ZSAN', cert_fingerprint: 'aa:bb', security: 'nla', width: 1280, height: 720, dpi: 96,
      clipboard: 'to-server', keyboard: 'de-de-qwertz', timezone: 'Europe/Berlin' } as Claim;
    const p = rdpParams(c);
    expect(p['ignore-cert']).toBe('false');
    expect(p['cert-tofu']).toBe('false');
    expect(p['cert-fingerprints']).toBe('sha256:aa:bb');
    expect(p['enable-drive']).toBe('false');
    expect(p['disable-copy']).toBe('true');
    expect(p['disable-paste']).toBe('false');
    expect(connectValues(['VERSION_1_5_0', 'hostname', 'security', 'unbekannt'], p)).toEqual(['VERSION_1_5_0', '10.0.0.5', 'nla', '']);
  });
});

/**
 * Ende-zu-Ende gegen guacd und einen RDP-Server (nur wenn RDP_TEST_GUACD gesetzt ist), z. B. lokal:
 *   docker network create rdptest
 *   docker run -d --name xrdp  --network rdptest -p 13389:3389 <xrdp-Image mit Benutzer wbtest>
 *   docker run -d --name guacd --network rdptest -p 14822:4822 guacamole/guacd:1.6.0
 *   RDP_TEST_GUACD=127.0.0.1:14822 RDP_TEST_HOST=xrdp RDP_TEST_FP=<sha256 aa:bb:…> RDP_TEST_USER=wbtest RDP_TEST_PASSWORD=… npm test
 */
const GUACD = process.env['RDP_TEST_GUACD'];
describe.skipIf(!GUACD)('Gateway gegen guacd + RDP-Server', () => {
  const ORIGIN = 'https://werkbank.test';
  const TOKEN = 'x'.repeat(40);
  const chunks: { seq: number; data: string }[] = [];
  const ends: { reason: string; failed: boolean }[] = [];
  let fingerprint = process.env['RDP_TEST_FP'] ?? '';
  let kill = false;
  let backend: Server;
  let gwPort = 0;
  let gw: ReturnType<typeof createGateway>;

  beforeAll(async () => {
    backend = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        if (req.headers['x-gateway-token'] !== TOKEN) { res.writeHead(401).end('{}'); return; }
        const b = JSON.parse(body || '{}');
        const json = (s: number, d: unknown) => { res.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify(d)); };
        if (req.url === '/internal/rdp/claim') {
          if (b.ticket !== `wbr_${'a'.repeat(43)}`) return json(401, { message: 'Ticket ungültig' });
          return json(200, { session_id: '00000000-0000-4000-8000-000000000002', host: process.env['RDP_TEST_HOST'] ?? 'xrdp', port: 3389, hostname: 'testwin',
            username: process.env['RDP_TEST_USER'] ?? 'wbtest', password: process.env['RDP_TEST_PASSWORD'] ?? '', domain: '', cert_fingerprint: fingerprint,
            security: process.env['RDP_TEST_SECURITY'] ?? 'tls', width: 1024, height: 768, dpi: 96, idle_s: 60, max_s: 600, clipboard: 'both',
            keyboard: 'de-de-qwertz', timezone: 'Europe/Berlin', recording: true } satisfies Claim);
        }
        if (req.url?.endsWith('/chunk')) { if (b.data) chunks.push(b); return json(200, { terminate: kill, reason: 'Von einer Admin-Person beendet' }); }
        if (req.url?.endsWith('/end')) { ends.push(b); return json(200, { ok: true }); }
        return json(200, { ok: true });
      });
    }).listen(0);
    await new Promise((r) => backend.once('listening', r));
    const [gh, gp] = GUACD!.split(':');
    gw = createGateway({ port: 0, backendUrl: `http://127.0.0.1:${(backend.address() as AddressInfo).port}`, token: TOKEN, publicOrigin: ORIGIN,
      guacdHost: gh!, guacdPort: Number(gp), maxSessions: 5, flushMs: 500, connectTimeoutMs: 20_000 });
    gw.server.listen(0);
    await new Promise((r) => gw.server.once('listening', r));
    gwPort = (gw.server.address() as AddressInfo).port;
  });
  afterAll(() => { gw.server.close(); backend.close(); });

  /** Minimaler Guacamole-Client: beantwortet sync, sammelt Anweisungen */
  const session = (ticket: string, onIns: (op: string, args: string[], ws: WebSocket) => void, origin = ORIGIN) =>
    new Promise<{ ops: string[]; errors: string[]; code: number }>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${gwPort}/rdp/ws?ticket=${ticket}`, 'guacamole', { headers: { origin } });
      const ops: string[] = []; const errors: string[] = [];
      const parser = new GuacParser();
      // wie Guacamole.Client: regelmäßig „nop“, sonst trennt guacd während langer Anmeldungen („User is not responding“)
      const keepAlive = setInterval(() => { if (ws.readyState === ws.OPEN) ws.send(encode('nop')); }, 3000);
      ws.on('message', (d) => {
        for (const i of parser.push(String(d))) {
          ops.push(i.opcode);
          if (i.opcode === 'sync') ws.send(encode('sync', i.args[0]!));
          if (i.opcode === 'error') errors.push(i.args[0]!);
          onIns(i.opcode, i.args, ws);
        }
      });
      ws.on('close', (code) => { clearInterval(keepAlive); resolve({ ops, errors, code }); });
      ws.on('error', () => { clearInterval(keepAlive); resolve({ ops, errors, code: -1 }); });
    });
  const good = `wbr_${'a'.repeat(43)}`;

  it('weist fremden Origin und ungültiges Ticket ab', async () => {
    expect((await session(good, () => undefined, 'https://evil.test')).code).toBe(-1);
    const r = await session(`wbr_${'b'.repeat(43)}`, () => undefined);
    expect(r.errors[0]).toContain('Ticket');
  });

  it('verbindet mit gepinntem Zertifikat, zeigt den Desktop und zeichnet auf', async () => {
    let img = false;
    const r = await session(good, (op, _a, ws) => { if (op === 'img') img = true; if (op === 'sync' && img) setTimeout(() => ws.close(), 300); });
    expect(r.errors).toEqual([]);
    expect(r.ops[0]).toBe('wbinfo');
    expect(r.ops).toContain('');
    expect(r.ops).toContain('img');
    await new Promise((res) => setTimeout(res, 800));
    const rec = chunks.map((c) => c.data).join('');
    expect(rec).toContain('4.sync,');
    expect(rec).toContain('3.img,');
    expect(rec).not.toContain('wbinfo');
    expect(ends.at(-1)!.failed).toBe(false);
  }, 40_000);

  it('bricht bei falschem Zertifikat ab', async () => {
    const saved = fingerprint;
    fingerprint = Array.from({ length: 32 }, () => '00').join(':');
    const r = await session(good, () => undefined);
    fingerprint = saved;
    expect(r.ops).not.toContain('img');
    expect(r.errors.length).toBeGreaterThan(0);
    expect(ends.at(-1)!.failed).toBe(true);
  }, 40_000);

  it('beendet die Sitzung, wenn eine Admin-Person sie abbricht', async () => {
    kill = false;
    let wbend = '';
    const r = await session(good, (op, a) => { if (op === 'img') kill = true; if (op === 'wbend') wbend = a[0]!; });
    kill = false;
    expect(wbend).toContain('Admin');
    expect(r.ops).toContain('img');
  }, 40_000);
});
