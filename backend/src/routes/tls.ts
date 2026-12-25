import { access, constants, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { connect, type DetailedPeerCertificate } from 'node:tls';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { mustUser } from '../auth.js';
import { writeAudit } from '../audit.js';
import { checkServerCertificate, describePem, parsePkcs12, P12Error, type CertInfo } from '../pkcs12.js';
import { HttpError, text } from '../util.js';

/**
 * TLS-Serverzertifikat der Werkbank per PKCS#12 (.p12/.pfx) austauschen – nur Administration.
 *
 * Ablauf: Datei + Passwort → Prüfung (Schlüssel passt, Hostname, Laufzeit, Schlüsselstärke, EKU)
 * → bei "install" Ablage als PEM im Volume `tls` (nur Backend schreibt, Proxy liest) → der Proxy
 * übernimmt das Zertifikat innerhalb von ~15 s, prüft die Konfiguration (nginx -t) und lädt neu;
 * bei Fehlern behält er das bisherige Zertifikat. Passwort und Schlüssel werden nie protokolliert.
 */
const UploadBody = z.object({
  p12: z.string().min(16).max(90_000).regex(/^[A-Za-z0-9+/=\s]+$/, 'Base64 erwartet'),
  password: z.string().max(256),
  install: z.boolean().default(false),
  reason: text(0, 300).default(''),
}).strict();
const RevertBody = z.object({ reason: text(0, 300).default('') }).strict();

interface Meta { fingerprint256: string; uploadedAt: string; uploadedBy: string; info: CertInfo }

export interface TlsOptions { pool: pg.Pool; dir: string; hostname: string | null; proxyAddr: string }

/** Liefert das aktuell vom Proxy ausgelieferte Zertifikat (TLS-Handshake mit SNI). */
export function activeCertificate(addr: string, servername: string): Promise<CertInfo | null> {
  const [host, port] = addr.split(':');
  return new Promise((resolve) => {
    const sock = connect({ host, port: Number(port ?? 8443), servername, rejectUnauthorized: false, timeout: 3000 });
    const done = (v: CertInfo | null) => { sock.destroy(); resolve(v); };
    sock.once('secureConnect', () => {
      try {
        const x = sock.getPeerX509Certificate();
        done(x ? describePem(x.toString()) : null);
      } catch { done(null); }
    });
    sock.once('timeout', () => done(null));
    sock.once('error', () => done(null));
  });
}

/**
 * CA-Kette des aktiven Werkbank-Zertifikats (Zwischen-CAs und Wurzel, ohne das Serverzertifikat) für die Agenten.
 * Node baut die Kette mit dem Vertrauensspeicher des Backends (NODE_EXTRA_CA_CERTS, u. a. Bw-PKI); fehlt die Wurzel
 * dort, enthält sie nur, was der Proxy mitschickt. Selbstsigniert → null. sha256 = Prüfsumme der PEM-Datei (sha256sum).
 */
export interface CaChain {
  pem: string; sha256: string; trusted: boolean;
  certs: { subject: string; issuer: string; fingerprint256: string; validTo: string; root: boolean }[];
}
const toPem = (der: Buffer) => `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '')}\n-----END CERTIFICATE-----\n`;
const dn = (x: Record<string, string | string[]> | undefined) => (x ? Object.entries(x).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('+') : v}`).join(', ') : '');

export function activeCaChain(addr: string, servername: string): Promise<CaChain | null> {
  const [host, port] = addr.split(':');
  return new Promise((resolve) => {
    const sock = connect({ host, port: Number(port ?? 8443), servername, rejectUnauthorized: false, timeout: 3000 });
    const done = (v: CaChain | null) => { sock.destroy(); resolve(v); };
    sock.once('secureConnect', () => {
      try {
        const leaf = sock.getPeerCertificate(true) as DetailedPeerCertificate;
        const certs: CaChain['certs'] = [];
        let pem = '';
        let prev: DetailedPeerCertificate = leaf;
        let c = leaf?.issuerCertificate;
        for (let i = 0; c && c !== prev && c.fingerprint256 !== prev.fingerprint256 && i < 8; i++) {
          const root = !!c.issuerCertificate && (c.issuerCertificate === c || c.issuerCertificate.fingerprint256 === c.fingerprint256);
          certs.push({ subject: dn(c.subject as never), issuer: dn(c.issuer as never), fingerprint256: c.fingerprint256, validTo: new Date(c.valid_to).toISOString(), root });
          pem += toPem(c.raw);
          if (root || !c.issuerCertificate) break;
          prev = c; c = c.issuerCertificate;
        }
        if (!certs.length) return done(null);
        done({ pem, sha256: createHash('sha256').update(pem).digest('hex'), trusted: sock.authorized, certs });
      } catch { done(null); }
    });
    sock.once('timeout', () => done(null));
    sock.once('error', () => done(null));
  });
}

async function atomicWrite(dir: string, name: string, data: string, mode: number): Promise<void> {
  const tmp = join(dir, `.${name}.tmp`);
  await writeFile(tmp, data, { mode });
  await rename(tmp, join(dir, name));
}

/**
 * Zertifikat + Schlüssel in die Ablage schreiben. Reihenfolge: Schlüssel → Zertifikat → meta.json
 * (der Proxy reagiert auf meta.json). Volume-Verzeichnis ist 0750 (Gruppe 101 = nginx); Dateien darin für den Proxy lesbar.
 */
export async function installTlsFiles(dir: string, r: { keyPem: string; certPem: string; info: CertInfo }, by: string): Promise<Meta> {
  await atomicWrite(dir, 'tls.key', r.keyPem, 0o644);
  await atomicWrite(dir, 'tls.crt', r.certPem, 0o644);
  const meta: Meta = { fingerprint256: r.info.fingerprint256, uploadedAt: new Date().toISOString(), uploadedBy: by, info: r.info };
  await atomicWrite(dir, 'meta.json', JSON.stringify(meta, null, 2), 0o644);
  return meta;
}

/** Bastion-Cluster (tlsMirror.ts): gespiegelten Stand unverändert in die Ablage schreiben bzw. die Ablage leeren. */
export async function installTlsFilesRaw(dir: string, f: { key: string; crt: string; meta: string }): Promise<void> {
  await atomicWrite(dir, 'tls.key', f.key, 0o644);
  await atomicWrite(dir, 'tls.crt', f.crt, 0o644);
  await atomicWrite(dir, 'meta.json', f.meta, 0o644);
}
export async function removeTlsFiles(dir: string): Promise<void> {
  await rm(join(dir, 'meta.json'), { force: true }); // zuerst meta.json: Proxy schaltet um
  await rm(join(dir, 'tls.crt'), { force: true });
  await rm(join(dir, 'tls.key'), { force: true });
}

/** Stand der Ablage (nur im Arbeitsspeicher) – für das automatische Zurückrollen, falls das neue Zertifikat nicht ankommt. */
export interface TlsSnapshot { key: string; crt: string; meta: string }
export async function snapshotTls(dir: string): Promise<TlsSnapshot | null> {
  try {
    const [key, crt, meta] = await Promise.all(['tls.key', 'tls.crt', 'meta.json'].map((f) => readFile(join(dir, f), 'utf8')));
    return { key: key!, crt: crt!, meta: meta! };
  } catch { return null; }
}
/** Stellt den Stand wieder her; ohne Stand (vorher Server-Zertifikat) wird die Ablage geleert. */
export async function restoreTls(dir: string, snap: TlsSnapshot | null): Promise<void> {
  if (!snap) {
    await rm(join(dir, 'meta.json'), { force: true });
    await rm(join(dir, 'tls.crt'), { force: true });
    await rm(join(dir, 'tls.key'), { force: true });
    return;
  }
  await atomicWrite(dir, 'tls.key', snap.key, 0o644);
  await atomicWrite(dir, 'tls.crt', snap.crt, 0o644);
  await atomicWrite(dir, 'meta.json', snap.meta, 0o644);
}

export async function tlsWritable(dir: string): Promise<boolean> {
  try { await access(dir, constants.W_OK); return true; } catch { return false; }
}

export async function tlsRoutes(app: FastifyInstance, opts: TlsOptions) {
  const { pool, dir, hostname, proxyAddr } = opts;
  // Nur Admins: /api/admin/* steht nicht auf der UHD-Positivliste (auth.ts, Default-Deny)
  const admin = async (req: FastifyRequest) => { if (mustUser(req).role !== 'admin') throw new HttpError(403, 'Nur für Admins', 'admin_only'); };
  const metaPath = join(dir, 'meta.json');

  const readMeta = async (): Promise<Meta | null> => {
    try { return JSON.parse(await readFile(metaPath, 'utf8')) as Meta; } catch { return null; }
  };
  const writable = () => tlsWritable(dir);

  // CA-Kette kurz zwischenspeichern (Agenten fragen sie beim Einrichten ab)
  let chainCache: { at: number; v: CaChain | null } | null = null;
  const caChain = async (): Promise<CaChain | null> => {
    if (!hostname) return null;
    if (chainCache && Date.now() - chainCache.at < 60_000) return chainCache.v;
    const v = await activeCaChain(proxyAddr, hostname);
    chainCache = { at: Date.now(), v };
    return v;
  };

  // Öffentlich (nur CA-Zertifikate, keine Geheimnisse): Agenten holen die Kette und prüfen sie mit der Prüfsumme aus der Oberfläche
  app.get('/api/agent/ca.pem', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (_req, reply) => {
    const c = await caChain();
    if (!c) throw new HttpError(404, 'Keine CA-Kette: Die Werkbank nutzt ein selbstsigniertes Zertifikat.', 'no_ca_chain');
    reply.type('application/x-pem-file').header('Content-Disposition', 'attachment; filename="werkbank-ca.pem"');
    return c.pem;
  });

  // Angaben zum Einrichten von Agenten und Vertrauen auf den Servern: für Admins aller Dienststellen, ohne Stand der Ablage
  app.get('/api/patches/tls', { preHandler: admin }, async () => {
    const [active, chain] = hostname ? await Promise.all([activeCertificate(proxyAddr, hostname), caChain()]) : [null, null];
    return {
      active: active ? { selfSigned: active.selfSigned, fingerprint256: active.fingerprint256 } : null,
      caChain: chain ? { sha256: chain.sha256, trusted: chain.trusted, certs: chain.certs } : null,
    };
  });

  app.get('/api/admin/tls', { preHandler: admin }, async () => {
    const [meta, canWrite, active] = await Promise.all([
      readMeta(), writable(), hostname ? activeCertificate(proxyAddr, hostname) : Promise.resolve(null),
    ]);
    const chain = hostname ? await caChain() : null;
    return {
      hostname,
      enabled: Boolean(hostname) && canWrite,
      active,
      // CA-Kette für die Agenten (/api/agent/ca.pem) – sha256 prüft „Werkbank-Zertifikat vertrauen“ auf dem Server
      caChain: chain ? { sha256: chain.sha256, trusted: chain.trusted, certs: chain.certs } : null,
      uploaded: meta,
      // aktiv = hochgeladenes Zertifikat, sobald der Proxy es übernommen hat
      activeSource: active && meta && active.fingerprint256 === meta.fingerprint256 ? 'uploaded' : active ? 'server' : null,
    };
  });

  app.post('/api/admin/tls', {
    preHandler: admin,
    bodyLimit: 128 * 1024,
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (req) => {
    const user = mustUser(req);
    if (!hostname) throw new HttpError(503, 'PUBLIC_ORIGIN ist nicht gesetzt – Hostname unbekannt', 'not_configured');
    const body = UploadBody.parse(req.body);
    const raw = Buffer.from(body.p12.replace(/\s+/g, ''), 'base64');

    let result;
    try {
      result = checkServerCertificate(parsePkcs12(raw, body.password), hostname);
    } catch (e) {
      if (e instanceof P12Error) {
        if (body.install) {
          await writeAudit(pool, req, { action: 'admin.tls.install', entityType: 'tls', outcome: 'failure', details: { reason: e.code } });
        }
        throw new HttpError(422, e.message, e.code);
      }
      throw e;
    }
    const response = { ok: result.ok, errors: result.errors, warnings: result.warnings, info: result.info, installed: false };
    if (!body.install || !result.ok) {
      if (body.install) {
        await writeAudit(pool, req, { action: 'admin.tls.install', entityType: 'tls', outcome: 'failure', details: { errors: result.errors } });
      }
      return response;
    }
    if (!(await writable())) throw new HttpError(503, 'Zertifikatsablage ist nicht beschreibbar (Volume „tls“ fehlt)', 'not_configured');

    await installTlsFiles(dir, { keyPem: result.keyPem, certPem: result.certPem, info: result.info! }, user.name);
    await writeAudit(pool, req, {
      action: 'admin.tls.install', entityType: 'tls', entityId: result.info!.fingerprint256.slice(0, 59),
      details: {
        subject: result.info!.subject, issuer: result.info!.issuer, validTo: result.info!.validTo,
        serial: result.info!.serialNumber, warnings: result.warnings.length, reason: body.reason,
      },
    });
    return { ...response, installed: true };
  });

  /** Hochgeladenes Zertifikat entfernen → Proxy verwendet wieder das Server-Zertifikat (proxy/certs). */
  app.post('/api/admin/tls/revert', { preHandler: admin, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const body = RevertBody.parse(req.body ?? {});
    const meta = await readMeta();
    if (!meta) throw new HttpError(409, 'Es ist kein hochgeladenes Zertifikat vorhanden', 'conflict');
    await rm(metaPath, { force: true }); // zuerst meta.json: Proxy schaltet um
    await rm(join(dir, 'tls.crt'), { force: true });
    await rm(join(dir, 'tls.key'), { force: true });
    await writeAudit(pool, req, {
      action: 'admin.tls.remove', entityType: 'tls', entityId: meta.fingerprint256.slice(0, 59), details: { reason: body.reason },
    });
    return { ok: true };
  });
}
