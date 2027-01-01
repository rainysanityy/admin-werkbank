/**
 * SSH-Gateway der Admin-Werkbank (Container „sshgw“).
 *
 *  Browser ──WebSocket (wss, über den Proxy)──► Gateway ──SSH──► Server aus dem Inventar
 *                                                 │
 *                                                 └─HTTP (internes Netz, Token)─► Backend
 *
 *  - Der Browser schickt nur ein Einmal-Ticket. Ziel, Benutzer und privaten Schlüssel holt das Gateway
 *    beim Backend ab (/internal/ssh/claim); der Schlüssel liegt nur im Speicher und erreicht nie den Browser.
 *  - Host-Schlüssel: bekannt → muss passen (sonst Abbruch + Alarm); unbekannt → Person bestätigt den Fingerabdruck.
 *  - Nur starke Verfahren (BSI TR-02102-4).
 *  - Aufzeichnung der Bildschirmausgabe (asciicast v2) in Blöcken ans Backend, dort verschlüsselt gespeichert.
 *    Scheitert das Speichern, wird die Sitzung beendet (fail-closed).
 *  - Leerlauf- und Höchstdauer, Beenden durch eine Admin-Person (Antwort auf den Aufzeichnungsblock).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { Client, type ClientChannel, type ConnectConfig } from 'ssh2';
import { WebSocketServer, type WebSocket } from 'ws';
import { createLogserver, handleLogserver } from './logserver.js';

export const ALGORITHMS = {
  kex: ['curve25519-sha256', 'curve25519-sha256@libssh.org', 'ecdh-sha2-nistp521', 'ecdh-sha2-nistp384', 'ecdh-sha2-nistp256',
    'diffie-hellman-group18-sha512', 'diffie-hellman-group16-sha512'],
  cipher: ['aes256-gcm@openssh.com', 'aes128-gcm@openssh.com', 'aes256-ctr', 'aes192-ctr', 'aes128-ctr'],
  hmac: ['hmac-sha2-512-etm@openssh.com', 'hmac-sha2-256-etm@openssh.com', 'hmac-sha2-512', 'hmac-sha2-256'],
  serverHostKey: ['ssh-ed25519', 'ecdsa-sha2-nistp521', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp256', 'rsa-sha2-512', 'rsa-sha2-256'],
  compress: ['none'],
} as const;

/** Welche Host-Key-Algorithmen gehören zu einem gespeicherten Schlüsseltyp? */
export function algorithmsForKeyTypes(types: string[]): string[] {
  const out: string[] = [];
  for (const t of types) {
    if (t === 'ssh-rsa') out.push('rsa-sha2-512', 'rsa-sha2-256');
    else if ((ALGORITHMS.serverHostKey as readonly string[]).includes(t)) out.push(t);
  }
  return out;
}

/** Typ und SHA256-Fingerabdruck (wie ssh-keygen -l) aus dem Schlüssel-Blob. */
export function fingerprint(blob: Buffer): { type: string; fp: string } {
  const len = blob.readUInt32BE(0);
  const type = blob.subarray(4, 4 + len).toString('ascii');
  const fp = `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
  return { type, fp };
}

export type HostKeyDecision = { action: 'ok' } | { action: 'ask' } | { action: 'mismatch'; expected: string };
export function decideHostKey(known: { key_type: string; fingerprint: string }[], type: string, fp: string): HostKeyDecision {
  if (!known.length) return { action: 'ask' };
  const same = known.find((k) => k.key_type === type);
  if (same) return same.fingerprint === fp ? { action: 'ok' } : { action: 'mismatch', expected: same.fingerprint };
  // Ein anderer Typ ist bekannt – der Server hätte ihn anbieten müssen (wir verlangen nur bekannte Typen)
  return { action: 'mismatch', expected: known.map((k) => `${k.key_type} ${k.fingerprint}`).join(', ') };
}

interface Claim {
  session_id: string; host: string; port: number; hostname: string; username: string; private_key: string; passphrase: string;
  known_host_keys: { key_type: string; fingerprint: string }[]; idle_s: number; max_s: number; cols: number; rows: number; operator: string;
}

export interface GatewayConfig {
  port: number; backendUrl: string; token: string; publicOrigin: string;
  maxSessions: number; flushMs: number; connectTimeoutMs: number;
}

const send = (ws: WebSocket, msg: Record<string, unknown>) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); };

export function createGateway(cfg: GatewayConfig) {
  let active = 0;
  const backend = async <T>(path: string, body: unknown): Promise<{ status: number; data: T }> => {
    const res = await fetch(`${cfg.backendUrl}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-gateway-token': cfg.token }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => ({}))) as T;
    return { status: res.status, data };
  };

  const logserver = createLogserver({ connectTimeoutMs: Math.min(cfg.connectTimeoutMs, 10_000) });
  const server = createServer((req, res) => {
    if (req.url === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }).end('ok\n'); return; }
    // Lesezugang zum zentralen Log-Server, nur für das Backend; ohne Gateway-Token (maxSessions 0) aus
    if (req.method === 'POST' && req.url === '/internal/logserver' && cfg.maxSessions > 0) {
      handleLogserver(req, res, cfg.token, logserver).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
      return;
    }
    res.writeHead(404).end();
  });
  server.on('close', () => logserver.close());
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const origin = req.headers.origin;
    if (req.url !== '/ssh/ws' || origin !== cfg.publicOrigin || active >= cfg.maxSessions) {
      socket.write(`HTTP/1.1 ${active >= cfg.maxSessions ? '503 Service Unavailable' : '403 Forbidden'}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => { active++; ws.once('close', () => { active--; }); void handle(ws, req); });
  });

  async function handle(ws: WebSocket, req: IncomingMessage): Promise<void> {
    const clientIp = String(req.headers['x-real-ip'] ?? req.socket.remoteAddress ?? '');
    const origin = String(req.headers.origin ?? '');
    let claim: Claim | null = null;
    let ssh: Client | null = null;
    let stream: ClientChannel | null = null;
    let closed = false;
    let bytesOut = 0;
    let seq = 0;
    let events: [number, 'o' | 'r', string][] = [];
    let buffered = 0;
    let flushing: Promise<void> | null = null;
    let lastInput = Date.now();
    let started = 0;
    let hostKeyAnswer: ((ok: boolean) => void) | null = null;
    const timers: NodeJS.Timeout[] = [];
    const decoder = new TextDecoder('utf-8');

    const finish = async (reason: string, failed = false) => {
      if (closed) return;
      closed = true;
      timers.forEach(clearInterval);
      try { stream?.close(); } catch { /* egal */ }
      try { ssh?.end(); } catch { /* egal */ }
      if (claim) {
        await flush().catch(() => undefined);
        await backend(`/internal/ssh/${claim.session_id}/end`, { reason: reason.slice(0, 200), bytes_out: bytesOut, failed }).catch(() => undefined);
      }
      send(ws, { t: 'closed', reason });
      ws.close(1000, 'bye');
    };

    const flush = async (): Promise<void> => {
      if (!claim) return;
      if (flushing) return flushing;
      const batch = events;
      events = []; buffered = 0;
      const body = { seq: batch.length ? seq : 0, events: batch };
      if (batch.length) seq++;
      flushing = (async () => {
        let stop: { reason: string; failed: boolean } | null = null;
        try {
          const r = await backend<{ terminate?: boolean; reason?: string }>(`/internal/ssh/${claim!.session_id}/chunk`, body);
          if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
          if (r.data.terminate) stop = { reason: r.data.reason ?? 'Beendet', failed: false };
        } catch {
          // Fail-closed: ohne Aufzeichnung keine Sitzung
          stop = { reason: 'Aufzeichnung fehlgeschlagen – Sitzung aus Sicherheitsgründen beendet', failed: true };
        }
        flushing = null;
        // nicht abwarten: finish() schreibt selbst noch den letzten Block
        if (stop) void finish(stop.reason, stop.failed);
      })();
      return flushing;
    };
    const record = (type: 'o' | 'r', data: string) => {
      if (!started) return;
      events.push([Math.round((Date.now() - started) / 1000 * 1000) / 1000, type, data]);
      buffered += data.length;
      if (buffered > 256 * 1024 && stream) {
        stream.pause();
        void flush().then(() => stream?.resume());
      }
    };

    const authTimer = setTimeout(() => { if (!claim) void finish('Keine Anmeldung', true); }, 10_000);

    ws.on('message', (raw, isBinary) => {
      if (isBinary || closed) return;
      let m: Record<string, unknown>;
      try { m = JSON.parse(String(raw)) as Record<string, unknown>; } catch { return; }
      if (m['t'] === 'auth' && !claim && typeof m['ticket'] === 'string') { clearTimeout(authTimer); void start(String(m['ticket'])); return; }
      if (m['t'] === 'in' && typeof m['d'] === 'string' && stream) { lastInput = Date.now(); stream.write(m['d']); return; }
      if (m['t'] === 'resize' && stream) {
        const cols = Math.min(500, Math.max(20, Number(m['cols']) | 0)); const rows = Math.min(200, Math.max(5, Number(m['rows']) | 0));
        stream.setWindow(rows, cols, 0, 0); record('r', `${cols}x${rows}`); return;
      }
      if (m['t'] === 'hostkey' && hostKeyAnswer) { const a = hostKeyAnswer; hostKeyAnswer = null; a(m['accept'] === true); }
    });
    ws.on('close', () => { void finish('Browser getrennt'); });
    ws.on('error', () => { void finish('Verbindungsfehler', true); });

    async function start(ticket: string) {
      send(ws, { t: 'status', s: 'claim' });
      let r: { status: number; data: Claim & { message?: string } };
      try { r = await backend<Claim & { message?: string }>('/internal/ssh/claim', { ticket, client_ip: clientIp, origin }); }
      catch { send(ws, { t: 'error', msg: 'Backend nicht erreichbar' }); ws.close(); closed = true; return; }
      if (r.status !== 200) { send(ws, { t: 'error', msg: r.data.message ?? 'Ticket ungültig' }); ws.close(); closed = true; return; }
      claim = r.data;
      const c = claim;
      send(ws, { t: 'info', host: c.hostname, ip: c.host, port: c.port, user: c.username, idle_s: c.idle_s, max_s: c.max_s });
      send(ws, { t: 'status', s: 'connecting' });
      ssh = new Client();
      const knownTypes = c.known_host_keys.map((k) => k.key_type);
      const hostKeyAlgos = knownTypes.length ? algorithmsForKeyTypes(knownTypes) : [...ALGORITHMS.serverHostKey];
      const config: ConnectConfig = {
        host: c.host, port: c.port, username: c.username, privateKey: c.private_key, passphrase: c.passphrase || undefined,
        readyTimeout: cfg.connectTimeoutMs, keepaliveInterval: 30_000, keepaliveCountMax: 3,
        algorithms: { ...ALGORITHMS, serverHostKey: hostKeyAlgos } as unknown as ConnectConfig['algorithms'],
        hostVerifier: (key: Buffer, verify: (ok: boolean) => void) => {
          const { type, fp } = fingerprint(key);
          const d = decideHostKey(c.known_host_keys, type, fp);
          if (d.action === 'ok') { void backend(`/internal/ssh/${c.session_id}/hostkey-ok`, { key_type: type, fingerprint: fp }).catch(() => undefined); verify(true); return; }
          if (d.action === 'mismatch') {
            send(ws, { t: 'hostkey-mismatch', type, fp, expected: d.expected });
            void backend(`/internal/ssh/${c.session_id}/hostkey-mismatch`, { key_type: type, fingerprint: fp }).catch(() => undefined);
            verify(false);
            void finish('Host-Schlüssel hat sich geändert – Verbindung abgebrochen', true);
            return;
          }
          send(ws, { t: 'hostkey', type, fp });
          const t = setTimeout(() => { hostKeyAnswer = null; verify(false); void finish('Fingerabdruck nicht bestätigt', true); }, 120_000);
          hostKeyAnswer = (ok) => {
            clearTimeout(t);
            if (!ok) { verify(false); void finish('Fingerabdruck abgelehnt', true); return; }
            void backend(`/internal/ssh/${c.session_id}/hostkey`, { key_type: type, fingerprint: fp })
              .then((res) => { if (res.status === 200) verify(true); else { verify(false); void finish('Host-Schlüssel konnte nicht gespeichert werden', true); } })
              .catch(() => { verify(false); void finish('Host-Schlüssel konnte nicht gespeichert werden', true); });
          };
        },
      };
      // Schlüssel nicht länger als nötig im Speicher halten
      c.private_key = ''; c.passphrase = '';
      ssh.on('ready', () => {
        ssh!.shell({ term: 'xterm-256color', cols: c.cols, rows: c.rows }, (err, ch) => {
          if (err) { void finish(`Shell konnte nicht geöffnet werden: ${err.message}`, true); return; }
          stream = ch;
          started = Date.now();
          lastInput = Date.now();
          record('r', `${c.cols}x${c.rows}`);
          send(ws, { t: 'status', s: 'ready' });
          ch.on('data', (d: Buffer) => { const s = decoder.decode(d, { stream: true }); bytesOut += d.length; send(ws, { t: 'out', d: s }); record('o', s); });
          ch.stderr.on('data', (d: Buffer) => { const s = d.toString('utf8'); bytesOut += d.length; send(ws, { t: 'out', d: s }); record('o', s); });
          ch.on('close', () => { void finish('Sitzung auf dem Server beendet'); });
          timers.push(setInterval(() => { void flush(); }, cfg.flushMs));
          timers.push(setInterval(() => {
            if (Date.now() - lastInput > c.idle_s * 1000) void finish(`Leerlauf (${Math.round(c.idle_s / 60)} min)`);
            else if (Date.now() - started > c.max_s * 1000) void finish(`Höchstdauer erreicht (${Math.round(c.max_s / 3600)} h)`);
          }, 5_000));
        });
      });
      ssh.on('error', (err) => { void finish(`SSH-Fehler: ${err.message}`, true); });
      ssh.on('close', () => { void finish('Verbindung getrennt'); });
      try { ssh.connect(config); } catch (err) { void finish(`SSH-Fehler: ${(err as Error).message}`, true); }
    }
  }

  return { server, sessions: () => active };
}

/* ---------------------------------------------------------------- Start */
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const readToken = (file: string) => { try { return readFileSync(file, 'utf8').trim(); } catch { return ''; } };
  const token = readToken(process.env['GATEWAY_TOKEN_FILE'] ?? '/run/secrets/werkbank_sshgw_token');
  const publicOrigin = process.env['PUBLIC_ORIGIN'] ?? '';
  if (!/^https:\/\//.test(publicOrigin)) {
    console.error(JSON.stringify({ level: 'fatal', msg: 'PUBLIC_ORIGIN (https://…) ist Pflicht' }));
    process.exit(1);
  }
  // Ohne Token (secrets/werkbank_sshgw_token leer) bleibt SSH aus: das Gateway läuft, nimmt aber keine Verbindungen an.
  const disabled = token.length < 32;
  if (disabled) console.warn(JSON.stringify({ level: 'warn', msg: 'kein Gateway-Token – Web-SSH ist aus' }));
  const gw = createGateway({
    port: Number(process.env['PORT'] ?? 3100), backendUrl: process.env['BACKEND_URL'] ?? 'http://backend:3000', token: disabled ? 'x'.repeat(32) : token, publicOrigin,
    maxSessions: disabled ? 0 : Number(process.env['SSH_MAX_SESSIONS'] ?? 20), flushMs: 5_000, connectTimeoutMs: 15_000,
  });
  gw.server.listen(Number(process.env['PORT'] ?? 3100), '0.0.0.0', () => console.log(JSON.stringify({ level: 'info', msg: 'sshgw listening' })));
  const stop = () => { gw.server.close(); setTimeout(() => process.exit(0), 2_000).unref(); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
