/**
 * Uptime-Prüfungen: Ping (ICMP über das System-"ping"), TCP-Verbindung, HTTP(S), TLS-Zertifikat.
 * Keine Agenten auf den Zielsystemen nötig.
 */
import { execFile } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type { TLSSocket } from 'node:tls';

export type MonitorKind = 'ping' | 'tcp' | 'http' | 'tls';
export type CheckStatus = 'up' | 'warn' | 'down';

export interface MonitorSpec {
  kind: MonitorKind;
  target: string;
  port: number | null;
  timeout_ms: number;
  expect_status: string;
  keyword: string;
  verify_tls: boolean;
  cert_warn_days: number;
}

export interface CheckResult {
  status: CheckStatus;
  latencyMs: number | null;
  message: string;
  certExpiresAt: Date | null;
}

/** Hostname oder IPv4/IPv6 – keine Leerzeichen, keine Optionen ("-…") für das ping-Kommando. */
export const HOST_RE = /^(?!-)[A-Za-z0-9.-]{1,253}$|^[0-9a-fA-F:]{2,39}$/;

export function statusMatches(code: number, spec: string): boolean {
  return spec.split(',').some((part) => {
    const [a, b] = part.split('-').map(Number);
    if (a === undefined || Number.isNaN(a)) return false;
    return b === undefined || Number.isNaN(b) ? code === a : code >= a && code <= b;
  });
}

const DAY = 86_400_000;
function certStatus(notAfter: Date | null, warnDays: number, now = Date.now()): { status: CheckStatus; note: string } {
  if (!notAfter) return { status: 'up', note: '' };
  const days = Math.floor((notAfter.getTime() - now) / DAY);
  if (days < 0) return { status: 'down', note: `Zertifikat abgelaufen seit ${-days} Tag(en)` };
  if (days < warnDays) return { status: 'warn', note: `Zertifikat läuft in ${days} Tag(en) ab` };
  return { status: 'up', note: `Zertifikat gültig noch ${days} Tage` };
}

export function parsePingMs(out: string): number | null {
  const m = /time[=<]\s*([0-9.]+)\s*ms/.exec(out);
  return m ? Math.round(Number(m[1])) : null;
}

function checkPing(spec: MonitorSpec): Promise<CheckResult> {
  if (!HOST_RE.test(spec.target)) return Promise.resolve({ status: 'down', latencyMs: null, message: 'Ungültiges Ziel', certExpiresAt: null });
  const waitS = String(Math.max(1, Math.ceil(spec.timeout_ms / 1000)));
  const started = Date.now();
  return new Promise((resolve) => {
    // execFile ohne Shell; Ziel ist per HOST_RE geprüft (kein führendes "-")
    execFile('ping', ['-c', '1', '-W', waitS, spec.target], { timeout: spec.timeout_ms + 2000 }, (err, stdout) => {
      const ms = parsePingMs(String(stdout)) ?? Date.now() - started;
      if (err) resolve({ status: 'down', latencyMs: null, message: 'Keine Antwort auf Ping', certExpiresAt: null });
      else resolve({ status: 'up', latencyMs: ms, message: `Antwort in ${ms} ms`, certExpiresAt: null });
    });
  });
}

function checkTcp(spec: MonitorSpec): Promise<CheckResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    const sock = net.connect({ host: spec.target, port: spec.port ?? 0 });
    const done = (r: CheckResult) => { sock.destroy(); resolve(r); };
    sock.setTimeout(spec.timeout_ms, () => done({ status: 'down', latencyMs: null, message: `Zeitüberschreitung (Port ${spec.port})`, certExpiresAt: null }));
    sock.once('connect', () => {
      const ms = Date.now() - started;
      done({ status: 'up', latencyMs: ms, message: `Port ${spec.port} erreichbar`, certExpiresAt: null });
    });
    sock.once('error', (e: NodeJS.ErrnoException) => done({ status: 'down', latencyMs: null, message: netError(e), certExpiresAt: null }));
  });
}

function netError(e: NodeJS.ErrnoException): string {
  switch (e.code) {
    case 'ECONNREFUSED': return 'Verbindung abgelehnt';
    case 'ENOTFOUND': case 'EAI_AGAIN': return 'Name nicht auflösbar (DNS)';
    case 'EHOSTUNREACH': case 'ENETUNREACH': return 'Host nicht erreichbar';
    case 'ECONNRESET': return 'Verbindung zurückgesetzt';
    case 'CERT_HAS_EXPIRED': return 'Zertifikat abgelaufen';
    case 'DEPTH_ZERO_SELF_SIGNED_CERT': case 'SELF_SIGNED_CERT_IN_CHAIN': case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      return 'Zertifikat nicht vertrauenswürdig (CA fehlt?)';
    case 'ERR_TLS_CERT_ALTNAME_INVALID': return 'Zertifikat passt nicht zum Hostnamen';
    default: return `Fehler: ${e.code ?? e.message}`.slice(0, 200);
  }
}

function peerNotAfter(sock: TLSSocket | undefined): Date | null {
  const cert = sock?.getPeerCertificate?.();
  if (!cert || !cert.valid_to) return null;
  const d = new Date(cert.valid_to);
  return Number.isNaN(d.getTime()) ? null : d;
}

function checkTls(spec: MonitorSpec): Promise<CheckResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    const servername = net.isIP(spec.target) ? undefined : spec.target;
    const sock = tls.connect({ host: spec.target, port: spec.port ?? 443, servername, rejectUnauthorized: spec.verify_tls });
    const done = (r: CheckResult) => { sock.destroy(); resolve(r); };
    sock.setTimeout(spec.timeout_ms, () => done({ status: 'down', latencyMs: null, message: 'Zeitüberschreitung beim TLS-Handshake', certExpiresAt: null }));
    sock.once('secureConnect', () => {
      const ms = Date.now() - started;
      const notAfter = peerNotAfter(sock);
      const c = certStatus(notAfter, spec.cert_warn_days);
      done({ status: c.status, latencyMs: ms, message: `${sock.getProtocol() ?? 'TLS'} · ${c.note}`, certExpiresAt: notAfter });
    });
    sock.once('error', (e: NodeJS.ErrnoException) => done({ status: 'down', latencyMs: null, message: netError(e), certExpiresAt: null }));
  });
}

function checkHttp(spec: MonitorSpec): Promise<CheckResult> {
  let url: URL;
  try { url = new URL(spec.target); } catch { return Promise.resolve({ status: 'down', latencyMs: null, message: 'Ungültige URL', certExpiresAt: null }); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return Promise.resolve({ status: 'down', latencyMs: null, message: 'Nur http:// und https:// sind erlaubt', certExpiresAt: null });
  }
  const lib = url.protocol === 'https:' ? https : http;
  const started = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (r: CheckResult) => { if (!settled) { settled = true; resolve(r); } };
    const req = lib.request(url, {
      method: 'GET',
      timeout: spec.timeout_ms,
      rejectUnauthorized: spec.verify_tls,
      agent: false,
      headers: { 'User-Agent': 'Admin-Werkbank-Uptime/0.1', Accept: '*/*' },
    }, (res) => {
      const ms = Date.now() - started;
      const notAfter = url.protocol === 'https:' ? peerNotAfter(res.socket as TLSSocket) : null;
      const code = res.statusCode ?? 0;
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        // Stichwortsuche nur in den ersten 256 KiB
        if (size < 256 * 1024) { chunks.push(c); size += c.length; }
      });
      res.on('end', () => {
        if (!statusMatches(code, spec.expect_status)) {
          finish({ status: 'down', latencyMs: ms, message: `HTTP ${code} (erwartet ${spec.expect_status})`, certExpiresAt: notAfter });
          return;
        }
        if (spec.keyword && !Buffer.concat(chunks).toString('utf8').includes(spec.keyword)) {
          finish({ status: 'down', latencyMs: ms, message: `HTTP ${code}, Stichwort nicht gefunden`, certExpiresAt: notAfter });
          return;
        }
        const c = certStatus(notAfter, spec.cert_warn_days);
        finish({ status: c.status, latencyMs: ms, message: `HTTP ${code}${c.note ? ` · ${c.note}` : ''}`, certExpiresAt: notAfter });
      });
      res.on('error', () => finish({ status: 'down', latencyMs: null, message: 'Antwort abgebrochen', certExpiresAt: null }));
    });
    req.on('timeout', () => { req.destroy(); finish({ status: 'down', latencyMs: null, message: 'Zeitüberschreitung', certExpiresAt: null }); });
    req.on('error', (e: NodeJS.ErrnoException) => finish({ status: 'down', latencyMs: null, message: netError(e), certExpiresAt: null }));
    req.end();
  });
}

export async function runCheck(spec: MonitorSpec): Promise<CheckResult> {
  try {
    switch (spec.kind) {
      case 'ping': return await checkPing(spec);
      case 'tcp': return await checkTcp(spec);
      case 'tls': return await checkTls(spec);
      case 'http': return await checkHttp(spec);
    }
  } catch (e) {
    return { status: 'down', latencyMs: null, message: `Fehler: ${(e as Error).message}`.slice(0, 200), certExpiresAt: null };
  }
}

/** Fehlschläge zählen erst ab fail_threshold als "down" (Flattern vermeiden). */
export function nextStatus(prev: string, prevFails: number, result: CheckStatus, threshold: number): { status: CheckStatus | 'pending'; fails: number } {
  if (result !== 'down') return { status: result, fails: 0 };
  const fails = prevFails + 1;
  if (fails >= threshold) return { status: 'down', fails };
  // noch unter der Schwelle: bisherigen Status behalten (bei "pending" bleibt es pending)
  const keep = prev === 'up' || prev === 'warn' || prev === 'pending' ? prev : 'pending';
  return { status: keep as CheckStatus | 'pending', fails };
}
