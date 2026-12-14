import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { algorithmsForKeyTypes, createGateway, decideHostKey, fingerprint } from '../src/gateway.js';

describe('Host-Schlüssel', () => {
  it('berechnet Typ und Fingerabdruck wie ssh-keygen', () => {
    // ssh-ed25519-Blob: string "ssh-ed25519" + 32 Byte Schlüssel
    const type = Buffer.from('ssh-ed25519');
    const blob = Buffer.concat([Buffer.from([0, 0, 0, type.length]), type, Buffer.from([0, 0, 0, 32]), Buffer.alloc(32, 7)]);
    const r = fingerprint(blob);
    expect(r.type).toBe('ssh-ed25519');
    expect(r.fp).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
  });
  it('entscheidet: unbekannt → fragen, gleich → ok, anders → Abbruch', () => {
    expect(decideHostKey([], 'ssh-ed25519', 'SHA256:a').action).toBe('ask');
    expect(decideHostKey([{ key_type: 'ssh-ed25519', fingerprint: 'SHA256:a' }], 'ssh-ed25519', 'SHA256:a').action).toBe('ok');
    expect(decideHostKey([{ key_type: 'ssh-ed25519', fingerprint: 'SHA256:a' }], 'ssh-ed25519', 'SHA256:b').action).toBe('mismatch');
    expect(decideHostKey([{ key_type: 'ssh-rsa', fingerprint: 'SHA256:a' }], 'ssh-ed25519', 'SHA256:b').action).toBe('mismatch');
  });
  it('verlangt nur bekannte Typen, RSA nur mit SHA-2', () => {
    expect(algorithmsForKeyTypes(['ssh-rsa', 'ssh-ed25519'])).toEqual(['rsa-sha2-512', 'rsa-sha2-256', 'ssh-ed25519']);
    expect(algorithmsForKeyTypes(['ssh-dss'])).toEqual([]);
  });
});

/**
 * Ende-zu-Ende gegen einen echten sshd (nur wenn SSH_TEST_KEY gesetzt ist, z. B. lokal:
 * SSH_TEST_HOST=127.0.0.1 SSH_TEST_PORT=2222 SSH_TEST_USER=wbtest SSH_TEST_KEY=/tmp/sshtest/userkey).
 */
const KEY = process.env['SSH_TEST_KEY'];
describe.skipIf(!KEY)('Gateway gegen sshd', () => {
  const ORIGIN = 'https://werkbank.test';
  const TOKEN = 'x'.repeat(40);
  const known: { key_type: string; fingerprint: string }[] = [];
  const chunks: { seq: number; events: [number, string, string][] }[] = [];
  const ends: { reason: string; failed: boolean }[] = [];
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
        if (req.url === '/internal/ssh/claim') {
          if (b.ticket !== 'good') return json(401, { message: 'Ticket ungültig' });
          return json(200, { session_id: '00000000-0000-4000-8000-000000000001', host: process.env['SSH_TEST_HOST'] ?? '127.0.0.1',
            port: Number(process.env['SSH_TEST_PORT'] ?? 22), hostname: 'testhost', username: process.env['SSH_TEST_USER'] ?? 'wbtest',
            private_key: readFileSync(KEY!, 'utf8'), passphrase: '', known_host_keys: [...known], idle_s: 60, max_s: 600, cols: 100, rows: 30, operator: 'Test' });
        }
        if (req.url?.endsWith('/hostkey')) { known.push({ key_type: b.key_type, fingerprint: b.fingerprint }); return json(200, { ok: true }); }
        if (req.url?.endsWith('/chunk')) { if (b.events.length) chunks.push(b); return json(200, { terminate: kill, reason: 'Von einer Admin-Person beendet' }); }
        if (req.url?.endsWith('/end')) { ends.push(b); return json(200, { ok: true }); }
        return json(200, { ok: true });
      });
    }).listen(0);
    await new Promise((r) => backend.once('listening', r));
    gw = createGateway({ port: 0, backendUrl: `http://127.0.0.1:${(backend.address() as AddressInfo).port}`, token: TOKEN, publicOrigin: ORIGIN,
      maxSessions: 5, flushMs: 300, connectTimeoutMs: 5000 });
    gw.server.listen(0);
    await new Promise((r) => gw.server.once('listening', r));
    gwPort = (gw.server.address() as AddressInfo).port;
  });
  afterAll(() => { gw.server.close(); backend.close(); });

  const session = (ticket: string, onMsg: (m: Record<string, unknown>, ws: WebSocket) => void, origin = ORIGIN) =>
    new Promise<{ msgs: Record<string, unknown>[]; code: number }>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${gwPort}/ssh/ws`, { headers: { origin } });
      const msgs: Record<string, unknown>[] = [];
      ws.on('open', () => ws.send(JSON.stringify({ t: 'auth', ticket })));
      ws.on('message', (d) => { const m = JSON.parse(String(d)); msgs.push(m); onMsg(m, ws); });
      ws.on('close', (code) => resolve({ msgs, code }));
      ws.on('error', () => resolve({ msgs, code: -1 }));
    });

  it('weist fremden Origin ab', async () => {
    const r = await session('good', () => undefined, 'https://evil.test');
    expect(r.code).toBe(-1);
  });

  it('weist ungültiges Ticket ab', async () => {
    const r = await session('bad', () => undefined);
    expect(r.msgs.some((m) => m['t'] === 'error')).toBe(true);
  });

  it('fragt beim ersten Mal nach dem Fingerabdruck, führt Befehle aus und zeichnet auf', async () => {
    let sent = false;
    const r = await session('good', (m, ws) => {
      if (m['t'] === 'hostkey') ws.send(JSON.stringify({ t: 'hostkey', accept: true }));
      if (m['t'] === 'status' && m['s'] === 'ready' && !sent) { sent = true; ws.send(JSON.stringify({ t: 'in', d: 'echo WERKBANK_$((40+2)); exit\n' })); }
    });
    const out = r.msgs.filter((m) => m['t'] === 'out').map((m) => m['d']).join('');
    expect(out).toContain('WERKBANK_42');
    expect(known).toHaveLength(1);
    expect(known[0]!.fingerprint).toMatch(/^SHA256:/);
    expect(chunks.flatMap((c) => c.events).map((e) => e[2]).join('')).toContain('WERKBANK_42');
    expect(ends.at(-1)!.failed).toBe(false);
  }, 20_000);

  it('verbindet beim zweiten Mal ohne Rückfrage', async () => {
    let asked = false;
    const r = await session('good', (m, ws) => {
      if (m['t'] === 'hostkey') asked = true;
      if (m['t'] === 'status' && m['s'] === 'ready') ws.send(JSON.stringify({ t: 'in', d: 'exit\n' }));
    });
    expect(asked).toBe(false);
    expect(r.msgs.some((m) => m['t'] === 'status' && m['s'] === 'ready')).toBe(true);
  }, 20_000);

  it('bricht bei geändertem Host-Schlüssel ab', async () => {
    known[0] = { ...known[0]!, fingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
    const r = await session('good', () => undefined);
    expect(r.msgs.some((m) => m['t'] === 'hostkey-mismatch')).toBe(true);
    expect(r.msgs.some((m) => m['t'] === 'status' && m['s'] === 'ready')).toBe(false);
    known.length = 0;
  }, 20_000);

  it('beendet die Sitzung, wenn eine Admin-Person sie abbricht', async () => {
    kill = false;
    const r = await session('good', (m, ws) => {
      if (m['t'] === 'hostkey') ws.send(JSON.stringify({ t: 'hostkey', accept: true }));
      if (m['t'] === 'status' && m['s'] === 'ready') { ws.send(JSON.stringify({ t: 'in', d: 'echo x\n' })); kill = true; }
    });
    expect(String(r.msgs.find((m) => m['t'] === 'closed')?.['reason'])).toContain('Admin');
    kill = false;
  }, 20_000);
});
