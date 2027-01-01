import { generateKeyPairSync } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import ssh2 from 'ssh2';
import { createGateway, fingerprint } from '../src/gateway.js';
import { createLogserver, LOGIN, type LogserverRequest } from '../src/logserver.js';

const pem = () => generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey.export({ type: 'sec1', format: 'pem' }).toString();
const hostKey = pem(), userKey = pem();
const parsed = (k: string) => ssh2.utils.parseKey(k) as ssh2.ParsedKey;
const fp = fingerprint(parsed(hostKey).getPublicSSH());
const KNOWN = [{ key_type: fp.type, fingerprint: fp.fp }];

describe('Lesezugang zum Log-Server', () => {
  let connections = 0, commands: string[] = [], port = 0;
  let respond: (line: string, ch: ssh2.ServerChannel) => void = (l, ch) => { ch.end(JSON.stringify({ ok: true, data: JSON.parse(l) })); };
  const server = new ssh2.Server({ hostKeys: [hostKey] }, (c) => {
    connections++;
    c.on('authentication', (ctx) => {
      if (ctx.username === LOGIN && ctx.method === 'publickey' && ctx.key.data.equals(parsed(userKey).getPublicSSH())) ctx.accept(); else ctx.reject(['publickey']);
    });
    c.on('error', () => undefined);
    c.on('ready', () => c.on('session', (accept) => accept().on('exec', (ok, _no, info) => {
      commands.push(info.command);
      const ch = ok(); let buf = '';
      ch.on('data', (d: Buffer) => { buf += d.toString(); if (buf.endsWith('\n')) respond(buf, ch); });
    })));
  });
  const req = (o: Partial<LogserverRequest> = {}): LogserverRequest => ({ host: '127.0.0.1', port, private_key: userKey, known_host_keys: KNOWN, query: { op: 'status' }, ...o });
  let ls: ReturnType<typeof createLogserver>;
  beforeAll(async () => { await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); }); port = (server.address() as AddressInfo).port; });
  beforeEach(() => { ls?.close(); ls = createLogserver({ connectTimeoutMs: 3_000, answerMs: 500 }); connections = 0; commands = []; });
  afterAll(() => { ls.close(); server.close(); });

  it('fragt über eine Verbindung und verwendet sie wieder', async () => {
    const r = await Promise.all([1, 2].map((n) => ls.request(req({ query: { n, text: 'ä\n' } }))));
    expect(r).toEqual([{ state: 'ok', answer: { ok: true, data: { n: 1, text: 'ä\n' } } }, { state: 'ok', answer: { ok: true, data: { n: 2, text: 'ä\n' } } }]);
    await ls.request(req());
    expect(connections).toBe(1);
    expect(new Set(commands)).toEqual(new Set(['lesen']));
  });
  it('unbekannter Host-Schlüssel: nur Fingerabdruck, keine Anmeldung', async () => {
    for (const q of [null, { op: 'status' }]) expect(await ls.request(req({ known_host_keys: [], query: q }))).toEqual({ state: 'hostkey', key_type: fp.type, fingerprint: fp.fp });
    expect(commands).toEqual([]);
  });
  it('anderer Host-Schlüssel: Abbruch', async () => {
    expect(await ls.request(req({ known_host_keys: [{ key_type: fp.type, fingerprint: 'SHA256:falsch' }] }))).toMatchObject({ state: 'mismatch', fingerprint: fp.fp });
    expect(commands).toEqual([]);
  });
  it('meldet falschen Schlüssel, fehlenden Server, Unsinn und Zeitüberschreitung', async () => {
    expect(await ls.request(req({ private_key: pem() }))).toMatchObject({ state: 'failed', reason: 'auth' });
    expect(await ls.request(req({ port: 1 }))).toMatchObject({ state: 'failed', reason: 'connect' });
    respond = (_l, ch) => { ch.end('kein json'); };
    expect(await ls.request(req())).toMatchObject({ state: 'failed', reason: 'answer' });
    respond = () => undefined;
    const r = await Promise.all([1, 2, 3, 4].map((n) => ls.request(req({ query: { n } }))));
    expect(r.map((x) => x.state).sort()).toEqual(['busy', 'failed', 'failed', 'failed']);
    respond = (l, ch) => { ch.end(JSON.stringify({ ok: true, data: JSON.parse(l) })); };
    expect(await ls.request(req())).toMatchObject({ state: 'ok' });
  });

  it('HTTP: nur mit Token, aus ohne Gateway', async () => {
    const start = async (maxSessions: number) => {
      const gw = createGateway({ port: 0, backendUrl: 'http://127.0.0.1:1', token: 't'.repeat(40), publicOrigin: 'https://w.test', maxSessions, flushMs: 1000, connectTimeoutMs: 3000 });
      await new Promise<void>((r) => { gw.server.listen(0, '127.0.0.1', r); });
      const post = (token: string, body: unknown) => fetch(`http://127.0.0.1:${(gw.server.address() as AddressInfo).port}/internal/logserver`, { method: 'POST', headers: { 'x-gateway-token': token }, body: JSON.stringify(body) });
      return { post, stop: () => gw.server.close() };
    };
    const on = await start(5), off = await start(0);
    expect((await on.post('falsch', req())).status).toBe(401);
    expect((await on.post('t'.repeat(40), { host: 1 })).status).toBe(400);
    expect((await on.post('t'.repeat(40), { ...req(), x: 'y'.repeat(70_000) })).status).toBe(413);
    expect(await (await on.post('t'.repeat(40), req())).json()).toMatchObject({ state: 'ok' });
    expect((await off.post('t'.repeat(40), req())).status).toBe(404);
    on.stop(); off.stop();
  });
});
