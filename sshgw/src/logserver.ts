/**
 * Leseanfragen an den zentralen Log-Server (Sicherheit → Log-Server in der Werkbank).
 *
 *  Backend ──HTTP (internes Netz, Token)──► Gateway ──SSH (Konto werkbank-lesen)──► Log-Server
 *
 *  - Der Log-Server lässt mit diesem Schlüssel nur einen festen Befehl zu (command= in authorized_keys). Der hier gesendete
 *    Befehlsname hat deshalb keine Wirkung; die Anfrage geht als eine JSON-Zeile über die Standardeingabe.
 *  - Ohne bekannten Host-Schlüssel wird nicht angemeldet, sondern nur der Fingerabdruck gemeldet.
 *  - Eine Verbindung bleibt kurz offen und wird wiederverwendet (die Firewall des Log-Servers begrenzt neue SSH-Verbindungen).
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Client, type ConnectConfig } from 'ssh2';
import { ALGORITHMS, algorithmsForKeyTypes, decideHostKey, fingerprint } from './gateway.js';

export interface LogserverRequest {
  host: string; port: number; private_key: string; known_host_keys: { key_type: string; fingerprint: string }[];
  /** Anfrage an den Lesedienst; null = nur Host-Schlüssel ermitteln */
  query: Record<string, unknown> | null;
}
export type LogserverResult =
  | { state: 'ok'; answer: unknown }
  | { state: 'hostkey'; key_type: string; fingerprint: string }
  | { state: 'mismatch'; key_type: string; fingerprint: string; expected: string }
  | { state: 'busy' }
  | { state: 'failed'; reason: 'connect' | 'auth' | 'timeout' | 'answer'; message: string };

export const LOGIN = 'werkbank-lesen';
const IDLE_MS = 60_000, ANSWER_MS = 25_000, MAX_ANSWER = 16 * 1024 * 1024, MAX_PARALLEL = 3;

class Failure extends Error { constructor(readonly result: LogserverResult) { super('logserver'); } }

interface Link { client: Promise<Client>; running: number; idle: NodeJS.Timeout | null }

export function createLogserver(opts: { connectTimeoutMs: number; idleMs?: number; answerMs?: number }) {
  const links = new Map<string, Link>();

  function connect(r: LogserverRequest, gone: () => void): Promise<Client> {
    return new Promise((resolve, reject) => {
      const c = new Client();
      let seen: LogserverResult | null = null;
      const known = r.query ? r.known_host_keys : [];
      const types = known.map((k) => k.key_type);
      const config: ConnectConfig = {
        host: r.host, port: r.port, username: LOGIN, privateKey: r.private_key, readyTimeout: opts.connectTimeoutMs, keepaliveInterval: 15_000, keepaliveCountMax: 2,
        algorithms: { ...ALGORITHMS, serverHostKey: types.length ? algorithmsForKeyTypes(types) : [...ALGORITHMS.serverHostKey] } as unknown as ConnectConfig['algorithms'],
        hostVerifier: (key: Buffer, verify: (ok: boolean) => void) => {
          const { type, fp } = fingerprint(key);
          const d = decideHostKey(known, type, fp);
          if (d.action === 'ok') { verify(true); return; }
          seen = d.action === 'ask' ? { state: 'hostkey', key_type: type, fingerprint: fp } : { state: 'mismatch', key_type: type, fingerprint: fp, expected: d.expected };
          verify(false);
        },
      };
      c.on('ready', () => resolve(c));
      c.on('error', (err: Error & { level?: string }) => {
        gone();
        reject(new Failure(seen ?? { state: 'failed', reason: err.level === 'client-authentication' ? 'auth' : err.level === 'client-timeout' ? 'timeout' : 'connect', message: err.message.slice(0, 200) }));
      });
      c.on('close', () => { gone(); reject(new Failure(seen ?? { state: 'failed', reason: 'connect', message: 'Verbindung getrennt' })); });
      try { c.connect(config); } catch (err) { gone(); reject(new Failure({ state: 'failed', reason: 'connect', message: (err as Error).message.slice(0, 200) })); }
    });
  }

  function ask(c: Client, query: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const fail = (reason: 'timeout' | 'answer', message: string) => reject(new Failure({ state: 'failed', reason, message }));
      c.exec('lesen', (err, ch) => {
        if (err) { fail('answer', err.message.slice(0, 200)); return; }
        const parts: Buffer[] = [];
        let size = 0;
        const timer = setTimeout(() => { fail('timeout', 'Keine Antwort'); ch.close(); }, opts.answerMs ?? ANSWER_MS);
        ch.on('data', (d: Buffer) => { size += d.length; if (size > MAX_ANSWER) { fail('answer', 'Antwort zu groß'); ch.close(); } else parts.push(d); });
        ch.stderr.on('data', () => undefined);
        ch.on('close', () => {
          clearTimeout(timer);
          try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch { fail('answer', 'Antwort nicht lesbar'); }
        });
        ch.end(`${JSON.stringify(query)}\n`);
      });
    });
  }

  async function request(r: LogserverRequest): Promise<LogserverResult> {
    const id = createHash('sha256').update(JSON.stringify([r.host, r.port, r.private_key, r.known_host_keys, !r.query])).digest('hex');
    let link = links.get(id);
    if (!link) {
      const fresh: Link = { running: 0, idle: null, client: connect(r, () => { if (links.get(id) === fresh) links.delete(id); }) };
      links.set(id, link = fresh);
    }
    const l = link;
    if (l.running >= MAX_PARALLEL) return { state: 'busy' };
    if (l.idle) { clearTimeout(l.idle); l.idle = null; }
    l.running++;
    try {
      const c = await l.client;
      return r.query ? { state: 'ok', answer: await ask(c, r.query) } : { state: 'failed', reason: 'connect', message: 'Kein Host-Schlüssel' };
    } catch (err) {
      if (err instanceof Failure) return err.result;
      return { state: 'failed', reason: 'connect', message: (err as Error).message.slice(0, 200) };
    } finally {
      l.running--;
      if (!l.running) {
        l.idle = setTimeout(() => { if (links.get(id) === l) links.delete(id); l.client.then((c) => c.end(), () => undefined); }, opts.idleMs ?? IDLE_MS);
        l.idle.unref();
      }
    }
  }

  return { request, close: () => { for (const l of links.values()) l.client.then((c) => c.end(), () => undefined); links.clear(); } };
}

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();
const isRequest = (b: unknown): b is LogserverRequest => {
  const r = b as Partial<LogserverRequest> | null;
  return !!r && typeof r.host === 'string' && Number.isInteger(r.port) && typeof r.private_key === 'string' && Array.isArray(r.known_host_keys)
    && r.known_host_keys.every((k) => typeof k?.key_type === 'string' && typeof k?.fingerprint === 'string') && (r.query === null || typeof r.query === 'object');
};

/** POST /internal/logserver – nur mit Gateway-Token (der Proxy leitet ausschließlich /ssh/ws hierher) */
export async function handleLogserver(req: IncomingMessage, res: ServerResponse, token: string, logserver: ReturnType<typeof createLogserver>): Promise<void> {
  const reply = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body)); };
  const given = req.headers['x-gateway-token'];
  if (typeof given !== 'string' || !timingSafeEqual(sha(given), sha(token))) { req.resume(); reply(401, { error: 'unauthenticated' }); return; }
  const parts: Buffer[] = [];
  let size = 0;
  for await (const d of req as AsyncIterable<Buffer>) {
    size += d.length;
    if (size > 64 * 1024) { reply(413, { error: 'too_large' }); req.destroy(); return; }
    parts.push(d);
  }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { body = null; }
  if (!isRequest(body)) { reply(400, { error: 'invalid' }); return; }
  reply(200, await logserver.request(body));
}
