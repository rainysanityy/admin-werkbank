/**
 * RDP-Gateway der Admin-Werkbank (Container „rdpgw“).
 *
 *  Browser ──WebSocket (Guacamole-Protokoll, über den Proxy)──► rdpgw ──TCP (Netz rdpint)──► guacd ──RDP/TLS──► Windows-Server
 *                                                                 │
 *                                                                 └─HTTP (internes Netz, Token)─► Backend
 *
 *  - Der Browser schickt nur ein Einmal-Ticket. Ziel, Benutzer, Kennwort und den gepinnten Zertifikats-Fingerabdruck
 *    holt das Gateway beim Backend ab (/internal/rdp/claim); das Kennwort liegt nur im Speicher und geht nur an guacd.
 *  - guacd prüft das RDP-Zertifikat gegen den gepinnten Fingerabdruck (cert-fingerprints), sonst Abbruch.
 *  - Vom Browser gehen nur Eingaben an guacd (Tastatur, Maus, Größe, Zwischenablage); Dateiübertragung,
 *    Laufwerke, Drucker und Parameteränderungen sind gesperrt.
 *  - Aufzeichnung: der Bildstrom von guacd (Guacamole-Format, wie guacd-eigene Aufzeichnungen) geht in Blöcken
 *    ans Backend und wird dort verschlüsselt. Tastatureingaben werden nicht aufgezeichnet.
 *    Scheitert das Speichern, wird die Sitzung beendet (fail-closed).
 *  - Leerlauf- und Höchstdauer, Beenden durch eine Admin-Person (Antwort auf den Aufzeichnungsblock).
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { connect as tcpConnect, type Socket } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { encode, GuacParser, type Instruction } from './guac.js';

/** Was der Browser an guacd schicken darf. Alles andere (file, pipe, put, argv, get, …) wird verworfen. */
export const CLIENT_OPCODES = new Set(['key', 'mouse', 'touch', 'size', 'clipboard', 'blob', 'end', 'ack', 'sync', 'nop', 'disconnect']);
/** Eingaben, die den Leerlauf-Zähler zurücksetzen */
const INPUT_OPCODES = new Set(['key', 'mouse', 'touch']);

/** Guacamole-Statuscodes (Auswahl) */
export const STATUS = { SERVER_ERROR: 512, UPSTREAM_ERROR: 515, UPSTREAM_NOT_FOUND: 519, SESSION_CLOSED: 523, CLIENT_UNAUTHORIZED: 769, CLIENT_FORBIDDEN: 771, CLIENT_TOO_MANY: 797 } as const;

export interface Claim {
  session_id: string; host: string; port: number; hostname: string;
  username: string; password: string; domain: string;
  /** gepinnter SHA-256-Fingerabdruck des RDP-Zertifikats, Form „aa:bb:…“ (klein, mit Doppelpunkten) */
  cert_fingerprint: string;
  security: 'nla' | 'tls' | 'nla-ext';
  width: number; height: number; dpi: number;
  idle_s: number; max_s: number;
  clipboard: 'both' | 'to-server' | 'from-server' | 'off';
  keyboard: string; timezone: string; recording: boolean;
}

/** Verbindungsparameter für guacd (alles, was nicht gesetzt ist, bleibt leer = Vorgabe von guacd). */
export function rdpParams(c: Claim): Record<string, string> {
  return {
    hostname: c.host, port: String(c.port), username: c.username, password: c.password, domain: c.domain,
    security: c.security, 'ignore-cert': 'false', 'cert-tofu': 'false', 'cert-fingerprints': c.cert_fingerprint ? `sha256:${c.cert_fingerprint}` : '',
    'disable-auth': 'false', 'server-layout': c.keyboard, timezone: c.timezone, 'client-name': 'Admin-Werkbank',
    width: String(c.width), height: String(c.height), dpi: String(c.dpi), 'resize-method': 'display-update',
    // keine Laufwerke, Drucker, Audio, Mikrofon, Dateiübertragung, Fernanwendungen
    'enable-drive': 'false', 'enable-printing': 'false', 'disable-audio': 'true', 'enable-audio-input': 'false', 'enable-touch': 'false',
    'enable-sftp': 'false', 'disable-download': 'true', 'disable-upload': 'true',
    'disable-copy': c.clipboard === 'both' || c.clipboard === 'from-server' ? 'false' : 'true',
    'disable-paste': c.clipboard === 'both' || c.clipboard === 'to-server' ? 'false' : 'true',
    // guacd zeichnet nicht selbst auf (das Gateway zeichnet verschlüsselt auf)
    'recording-path': '', 'create-recording-path': 'false',
  };
}

/** Antwort auf die `args`-Anweisung von guacd: zu jedem verlangten Parameter der Wert (Version zuerst). */
export function connectValues(args: string[], params: Record<string, string>): string[] {
  return args.map((name) => (name.startsWith('VERSION_') ? 'VERSION_1_5_0' : params[name] ?? ''));
}

export interface GatewayConfig {
  port: number; backendUrl: string; token: string; publicOrigin: string;
  guacdHost: string; guacdPort: number;
  maxSessions: number; flushMs: number; connectTimeoutMs: number;
}

export function createGateway(cfg: GatewayConfig) {
  let active = 0;
  const backend = async <T>(path: string, body: unknown): Promise<{ status: number; data: T }> => {
    const res = await fetch(`${cfg.backendUrl}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-gateway-token': cfg.token }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json().catch(() => ({}))) as T;
    return { status: res.status, data };
  };

  const server = createServer((req, res) => {
    if (req.url === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }).end('ok\n'); return; }
    res.writeHead(404).end();
  });
  const wss = new WebSocketServer({
    noServer: true, maxPayload: 256 * 1024, perMessageDeflate: false,
    handleProtocols: (protocols) => (protocols.has('guacamole') ? 'guacamole' : false),
  });

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const full = active >= cfg.maxSessions;
    if (url.pathname !== '/rdp/ws' || req.headers.origin !== cfg.publicOrigin || full) {
      socket.write(`HTTP/1.1 ${full ? '503 Service Unavailable' : '403 Forbidden'}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
      return;
    }
    const ticket = url.searchParams.get('ticket') ?? '';
    wss.handleUpgrade(req, socket, head, (ws) => { active++; ws.once('close', () => { active--; }); void handle(ws, req, ticket); });
  });

  async function handle(ws: WebSocket, req: IncomingMessage, ticket: string): Promise<void> {
    const clientIp = String(req.headers['x-real-ip'] ?? req.socket.remoteAddress ?? '');
    const origin = String(req.headers.origin ?? '');
    let claim: Claim | null = null;
    let guacd: Socket | null = null;
    let ready = false;
    let closed = false;
    let bytesOut = 0;
    let seq = 0;
    let rec: string[] = [];
    let buffered = 0;
    let flushing: Promise<void> | null = null;
    let lastInput = Date.now();
    let started = 0;
    const timers: NodeJS.Timeout[] = [];
    const fromBrowser = new GuacParser(256 * 1024);
    const fromGuacd = new GuacParser();
    const decoder = new TextDecoder('utf-8');

    const sendWs = (s: string) => { if (ws.readyState === ws.OPEN) { ws.send(s); bytesOut += s.length; } };
    /** Fehler an den Browser (Guacamole „error“) */
    const sendError = (msg: string, code: number) => sendWs(encode('error', msg, code));

    const finish = async (reason: string, failed = false, code: number = STATUS.SESSION_CLOSED) => {
      if (closed) return;
      closed = true;
      timers.forEach(clearInterval);
      if (guacd) { try { guacd.write(encode('disconnect')); } catch { /* egal */ } guacd.destroy(); }
      if (claim) {
        await flush().catch(() => undefined);
        await backend(`/internal/rdp/${claim.session_id}/end`, { reason: reason.slice(0, 200), bytes_out: bytesOut, failed }).catch(() => undefined);
      }
      // eigene Anweisung mit dem Grund (die Oberfläche zeigt ihn an), bei Fehlern zusätzlich „error“
      sendWs(encode('wbend', reason));
      if (failed) sendError(reason, code);
      setTimeout(() => ws.close(1000), 50);
    };

    const flush = async (): Promise<void> => {
      if (!claim) return;
      if (flushing) return flushing;
      const data = rec.join('');
      rec = []; buffered = 0;
      const body = { seq: data ? seq : 0, data };
      if (data) seq++;
      flushing = (async () => {
        let stop: { reason: string; failed: boolean } | null = null;
        try {
          const r = await backend<{ terminate?: boolean; reason?: string }>(`/internal/rdp/${claim!.session_id}/chunk`, body);
          if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
          if (r.data.terminate) stop = { reason: r.data.reason ?? 'Beendet', failed: false };
        } catch {
          stop = { reason: 'Aufzeichnung fehlgeschlagen – Sitzung aus Sicherheitsgründen beendet', failed: true };
        }
        flushing = null;
        if (stop) void finish(stop.reason, stop.failed);
      })();
      return flushing;
    };

    const record = (raw: string) => {
      if (!claim?.recording || !ready) return;
      rec.push(raw);
      buffered += raw.length;
      // große Blöcke sofort wegschreiben; solange guacd anhalten (Gegendruck)
      if (buffered > 2 * 1024 * 1024 && guacd && !guacd.isPaused()) {
        guacd.pause();
        void flush().then(() => { if (!closed) guacd?.resume(); });
      }
    };

    const authTimer = setTimeout(() => { if (!claim) void finish('Keine Anmeldung', true, STATUS.CLIENT_UNAUTHORIZED); }, 15_000);

    ws.on('message', (raw, isBinary) => {
      if (isBinary || closed) return;
      let list: Instruction[];
      try { list = fromBrowser.push(String(raw)); } catch { void finish('Ungültige Daten vom Browser', true, STATUS.SERVER_ERROR); return; }
      for (const ins of list) {
        // Verbindungstest des Browsers (interne Anweisung „ping“) direkt beantworten
        if (ins.opcode === '') { if (ins.args[0] === 'ping') sendWs(ins.raw); continue; }
        if (!ready || !guacd || !CLIENT_OPCODES.has(ins.opcode)) continue;
        if (INPUT_OPCODES.has(ins.opcode)) lastInput = Date.now();
        guacd.write(ins.raw);
      }
    });
    ws.on('close', () => { void finish('Browser getrennt'); });
    ws.on('error', () => { void finish('Verbindungsfehler', true); });

    // ---------------------------------------------------------------- Ticket einlösen
    if (!/^wbr_[A-Za-z0-9_-]{43}$/.test(ticket)) { clearTimeout(authTimer); sendError('Ticket ungültig', STATUS.CLIENT_UNAUTHORIZED); closed = true; ws.close(1000); return; }
    let r: { status: number; data: Claim & { message?: string } };
    try { r = await backend<Claim & { message?: string }>('/internal/rdp/claim', { ticket, client_ip: clientIp, origin }); }
    catch { clearTimeout(authTimer); sendError('Backend nicht erreichbar', STATUS.SERVER_ERROR); closed = true; ws.close(1000); return; }
    clearTimeout(authTimer);
    if (closed) {
      if (r.status === 200) await backend(`/internal/rdp/${r.data.session_id}/end`, { reason: 'Browser getrennt', bytes_out: 0, failed: true }).catch(() => undefined);
      return;
    }
    if (r.status !== 200) { sendError(r.data.message ?? 'Ticket ungültig', STATUS.CLIENT_UNAUTHORIZED); closed = true; ws.close(1000); return; }
    claim = r.data;
    const c = claim;
    sendWs(encode('wbinfo', JSON.stringify({ host: c.hostname, ip: c.host, port: c.port, user: c.domain ? `${c.domain}\\${c.username}` : c.username,
      idle_s: c.idle_s, max_s: c.max_s, recording: c.recording, clipboard: c.clipboard })));

    // ---------------------------------------------------------------- Handshake mit guacd
    const params = rdpParams(c);
    c.password = '';  // nicht länger als nötig im Speicher halten
    const sock = tcpConnect({ host: cfg.guacdHost, port: cfg.guacdPort });
    guacd = sock;
    sock.setNoDelay(true);
    const connectTimer = setTimeout(() => { if (!ready) void finish('Zeitüberschreitung beim Verbinden', true, STATUS.UPSTREAM_NOT_FOUND); }, cfg.connectTimeoutMs);
    sock.on('connect', () => { sock.write(encode('select', 'rdp')); });
    sock.on('error', (err) => { void finish(ready ? 'Verbindung zu guacd unterbrochen' : `guacd nicht erreichbar (${err.message})`, true, STATUS.UPSTREAM_ERROR); });
    sock.on('close', () => { void finish(ready ? 'Verbindung beendet' : 'guacd hat die Verbindung geschlossen', !ready, STATUS.UPSTREAM_ERROR); });
    sock.on('data', (d: Buffer) => {
      if (closed) return;
      let list: Instruction[];
      try { list = fromGuacd.push(decoder.decode(d, { stream: true })); } catch { void finish('Ungültige Daten von guacd', true); return; }
      let out = '';
      for (const ins of list) {
        if (!ready) {
          if (ins.opcode === 'args') {
            sock.write(
              encode('size', c.width, c.height, c.dpi) + encode('audio') + encode('video') +
              encode('image', 'image/png', 'image/jpeg', 'image/webp') + encode('timezone', c.timezone) + encode('name', 'Admin-Werkbank') +
              encode('connect', ...connectValues(ins.args, params)));
            for (const k of Object.keys(params)) params[k] = '';
          } else if (ins.opcode === 'ready') {
            ready = true;
            clearTimeout(connectTimer);
            started = Date.now();
            lastInput = Date.now();
            // Tunnel offen: interne Anweisung mit einer Kennung (wie guacamole-common), danach normaler Datenstrom
            out += encode('', randomUUID());
            timers.push(setInterval(() => { void flush(); }, cfg.flushMs));
            timers.push(setInterval(() => {
              if (Date.now() - lastInput > c.idle_s * 1000) void finish(`Leerlauf (${Math.round(c.idle_s / 60)} min)`);
              else if (Date.now() - started > c.max_s * 1000) void finish(`Höchstdauer erreicht (${Math.round(c.max_s / 3600)} h)`);
            }, 5_000));
            void flush(); // meldet dem Backend den Start (und prüft, ob die Sitzung noch laufen darf)
          } else if (ins.opcode === 'error') {
            void finish(ins.args[0] || 'Verbindung abgelehnt', true, Number(ins.args[1]) || STATUS.UPSTREAM_ERROR);
            return;
          }
          continue;
        }
        if (ins.opcode === 'error') {
          // guacd meldet Fehler der RDP-Verbindung (z. B. Anmeldung, Zertifikat) – an den Browser weiter, dann Ende
          out += ins.raw;
          sendWs(out);
          void finish(ins.args[0] || 'Fehler', true, Number(ins.args[1]) || STATUS.UPSTREAM_ERROR);
          return;
        }
        if (ins.opcode === 'disconnect') { sendWs(out); void finish('Sitzung auf dem Server beendet'); return; }
        out += ins.raw;
        record(ins.raw);
      }
      if (out) {
        sendWs(out);
        // Gegendruck: hängt der Browser hinterher, guacd kurz anhalten
        if (ws.bufferedAmount > 8 * 1024 * 1024 && !sock.isPaused()) {
          sock.pause();
          const t = setInterval(() => { if (closed || ws.bufferedAmount < 1024 * 1024) { clearInterval(t); if (!closed && !flushing) sock.resume(); } }, 50);
        }
      }
    });
  }

  return { server, sessions: () => active };
}

/* ---------------------------------------------------------------- Start */
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const readToken = (file: string) => { try { return readFileSync(file, 'utf8').trim(); } catch { return ''; } };
  const token = readToken(process.env['GATEWAY_TOKEN_FILE'] ?? '/run/secrets/werkbank_rdpgw_token');
  const publicOrigin = process.env['PUBLIC_ORIGIN'] ?? '';
  if (!/^https:\/\//.test(publicOrigin)) {
    console.error(JSON.stringify({ level: 'fatal', msg: 'PUBLIC_ORIGIN (https://…) ist Pflicht' }));
    process.exit(1);
  }
  // Ohne Token (secrets/werkbank_rdpgw_token leer) bleibt RDP aus: das Gateway läuft, nimmt aber keine Verbindungen an.
  const disabled = token.length < 32;
  if (disabled) console.warn(JSON.stringify({ level: 'warn', msg: 'kein Gateway-Token – Web-RDP ist aus' }));
  const gw = createGateway({
    port: Number(process.env['PORT'] ?? 3200), backendUrl: process.env['BACKEND_URL'] ?? 'http://backend:3000', token: disabled ? 'x'.repeat(32) : token, publicOrigin,
    guacdHost: process.env['GUACD_HOST'] ?? 'guacd', guacdPort: Number(process.env['GUACD_PORT'] ?? 4822),
    maxSessions: disabled ? 0 : Number(process.env['RDP_MAX_SESSIONS'] ?? 10), flushMs: 5_000, connectTimeoutMs: 30_000,
  });
  gw.server.listen(Number(process.env['PORT'] ?? 3200), '0.0.0.0', () => console.log(JSON.stringify({ level: 'info', msg: 'rdpgw listening' })));
  const stop = () => { gw.server.close(); setTimeout(() => process.exit(0), 2_000).unref(); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
