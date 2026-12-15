/**
 * TLS-Zertifikat eines RDP-Servers abrufen (für das Pinning vor der Verbindung).
 *
 * RDP beginnt unverschlüsselt mit einer X.224-Verbindungsanfrage (MS-RDPBCGR 2.2.1.1), in der wir TLS bzw.
 * CredSSP (NLA) verlangen. Bestätigt der Server, folgt auf derselben TCP-Verbindung der TLS-Handshake – daraus
 * lesen wir das Zertifikat und trennen. Server, die nur die alte „Standard RDP Security“ (RC4) können, lehnen wir ab.
 */
import { connect as tcpConnect, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

export interface RdpCert {
  /** SHA-256, Form „aa:bb:…“ (klein) – so erwartet es FreeRDP/guacd in cert-fingerprints */
  sha256: string;
  /** SHA-1 wie der „Fingerabdruck“ in der Windows-Zertifikatsverwaltung (zum Vergleichen) */
  sha1: string;
  subject: string; issuer: string; validFrom: string; validTo: string;
  /** gültige Kette zu einer vertrauten CA (z. B. interne PKI) und Name/IP passt */
  trusted: boolean;
  selfSigned: boolean;
  /** vom Server gewählt: tls oder nla */
  protocol: 'tls' | 'nla';
  tlsVersion: string;
}

export class RdpProbeError extends Error {
  constructor(message: string, readonly code: 'unreachable' | 'no_tls' | 'protocol' | 'timeout') { super(message); }
}

/** X.224 Connection Request mit RDP_NEG_REQ (TLS | CredSSP | CredSSP-EX) */
export const X224_REQUEST = Buffer.from([
  0x03, 0x00, 0x00, 0x13,                         // TPKT, Länge 19
  0x0e, 0xe0, 0x00, 0x00, 0x00, 0x00, 0x00,       // X.224 CR
  0x01, 0x00, 0x08, 0x00, 0x0b, 0x00, 0x00, 0x00, // RDP_NEG_REQ: PROTOCOL_SSL | PROTOCOL_HYBRID | PROTOCOL_HYBRID_EX
]);

const NEG_FAILURE: Record<number, string> = {
  1: 'Der Server verlangt TLS, lehnt es aber ab', 2: 'Der Server kann kein TLS (nur unsichere RDP-Verschlüsselung)',
  3: 'Kein Zertifikat auf dem Server eingerichtet', 4: 'Inkonsistente Anmeldeflags', 5: 'Der Server verlangt CredSSP mit Early User Auth',
  6: 'Der Server verlangt eine Smartcard-Anmeldung (RDSTLS)',
};

/** Antwort des Servers auswerten: gewähltes Protokoll oder Fehler. Exportiert für Tests. */
export function parseNegotiation(b: Buffer): 'tls' | 'nla' {
  if (b.length < 11 || b[0] !== 0x03) throw new RdpProbeError('Keine RDP-Antwort (ist Port und Dienst richtig?)', 'protocol');
  if ((b[5]! & 0xf0) !== 0xd0) throw new RdpProbeError('Unerwartete RDP-Antwort', 'protocol');
  if (b.length < 19) throw new RdpProbeError('Der Server bietet kein TLS an (nur die unsichere Standard-RDP-Verschlüsselung). Bitte auf dem Server „SSL (TLS 1.0)“/NLA erzwingen.', 'no_tls');
  const type = b[11];
  const value = b.readUInt32LE(15);
  if (type === 0x03) throw new RdpProbeError(NEG_FAILURE[value] ?? `RDP-Aushandlung fehlgeschlagen (Code ${value})`, 'no_tls');
  if (type !== 0x02) throw new RdpProbeError('Unerwartete RDP-Antwort', 'protocol');
  if (value === 0) throw new RdpProbeError('Der Server bietet kein TLS an (nur die unsichere Standard-RDP-Verschlüsselung).', 'no_tls');
  return value & 0x0a ? 'nla' : 'tls';
}

const name = (dn: string) => dn.split('\n').filter(Boolean).join(', ');

export async function probeRdpCert(host: string, port: number, opts: { hostname?: string; timeoutMs?: number } = {}): Promise<RdpCert> {
  const timeoutMs = opts.timeoutMs ?? 8_000;
  return new Promise<RdpCert>((resolve, reject) => {
    let done = false;
    let tcp: Socket | null = null;
    const fail = (e: Error) => { if (done) return; done = true; clearTimeout(timer); tcp?.destroy(); reject(e); };
    const timer = setTimeout(() => fail(new RdpProbeError(`Keine Antwort von ${host}:${port}`, 'timeout')), timeoutMs);
    tcp = tcpConnect({ host, port });
    tcp.once('error', (err) => fail(new RdpProbeError(`${host}:${port} nicht erreichbar (${(err as NodeJS.ErrnoException).code ?? err.message})`, 'unreachable')));
    tcp.once('connect', () => tcp!.write(X224_REQUEST));
    let buf = Buffer.alloc(0);
    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length < 4) return;
      const len = buf.readUInt16BE(2);
      if (len > 512) return fail(new RdpProbeError('Unerwartete RDP-Antwort', 'protocol'));
      if (buf.length < len) return;
      tcp!.off('data', onData);
      let protocol: 'tls' | 'nla';
      try { protocol = parseNegotiation(buf.subarray(0, len)); } catch (e) { return fail(e as Error); }
      // TLS auf derselben Verbindung; die Kette prüfen wir selbst (authorized), abgelehnt wird hier nichts
      const tls = tlsConnect({ socket: tcp!, rejectUnauthorized: false, minVersion: 'TLSv1.2', ...(opts.hostname && !/^[\d.:]+$/.test(opts.hostname) ? { servername: opts.hostname } : {}) });
      tls.once('error', (err) => fail(new RdpProbeError(`TLS-Handshake fehlgeschlagen: ${err.message}`, 'protocol')));
      tls.once('secureConnect', () => {
        const x = tls.getPeerX509Certificate();
        const version = tls.getProtocol() ?? '';
        tls.destroy();
        if (!x) return fail(new RdpProbeError('Der Server hat kein Zertifikat gesendet', 'protocol'));
        const nameOk = !!(x.checkIP(host) || (opts.hostname && x.checkHost(opts.hostname)));
        if (done) return;
        done = true; clearTimeout(timer);
        resolve({
          sha256: x.fingerprint256.toLowerCase(), sha1: x.fingerprint.toLowerCase(),
          subject: name(x.subject), issuer: name(x.issuer), validFrom: new Date(x.validFrom).toISOString(), validTo: new Date(x.validTo).toISOString(),
          trusted: tls.authorized && nameOk, selfSigned: x.subject === x.issuer, protocol, tlsVersion: version,
        });
      });
    };
    tcp.on('data', onData);
  });
}
