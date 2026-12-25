import { randomUUID, X509Certificate } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { parsePkcs12, P12Error } from '../pkcs12.js';
import { HttpError, line, notFound, text, uuid } from '../util.js';
import type { VaultCrypto } from '../vaultCrypto.js';
import { claimLegacyRdpCredentials, claimLegacySshKeys } from '../sshOwner.js';
import { assertHostLink, canSeeItem, claimFirstSites, siteForNewItem, vaultVisible } from '../sites.js';
import { assertUnlocked } from './vaultLock.js';
import { registerShareAdminRoutes } from './shares.js';
import { registerTransferRoutes } from './vaultTransfers.js';
import { registerDeployAdminRoutes } from './integration.js';
import type { CertRollout } from '../certRollout.js';
import { sshPublicFromPrivate } from '../sshPublic.js';
import { hmacFor, hygieneReport } from '../vaultHygiene.js';
import { vaultDecoyCheck } from './honeytokens.js';
import { SITES_ON, siteHidden } from '../sitesSwitch.js';

const SECRET_KEYS = ['password', 'privateKey', 'p12', 'p12Password', 'text'] as const;

const createBody = z.object({
  kind: z.enum(['password', 'tls', 'smime', 'ssh', 'note']),
  name: line(1, 120),
  username: line(0, 200).default(''),
  url: line(0, 500).default(''),
  description: text(0, 2000).default(''),
  host_id: uuid.nullable().default(null),
  // Dienststelle; ohne Angabe die erste eigene
  site_id: uuid.optional(),
  tags: z.array(line(1, 40)).max(20).default([]),
  // Kennwort nur für Remotedesktop: danach nie mehr anzeigbar
  rdp_only: z.boolean().default(false),
  // öffentliches Zertifikat (PEM), nur bei kind tls/smime ohne PKCS#12
  certPem: z.string().max(64 * 1024).optional(),
  secret: z.object({
    password: z.string().max(1024).optional(),
    privateKey: z.string().max(32 * 1024).optional(),
    p12: z.string().max(96 * 1024).regex(/^[A-Za-z0-9+/=]*$/).optional(),
    p12Password: z.string().max(256).optional(),
    text: z.string().max(16 * 1024).optional(),
  }).strict(),
});

interface CertMeta { subject: string; issuer: string; serial: string; sha256: string; notBefore: Date; notAfter: Date; san: string | null }

function certMeta(c: X509Certificate): CertMeta {
  return {
    subject: c.subject.replace(/\n/g, ', '), issuer: c.issuer.replace(/\n/g, ', '), serial: c.serialNumber,
    sha256: c.fingerprint256, notBefore: new Date(c.validFrom), notAfter: new Date(c.validTo), san: c.subjectAltName ?? null,
  };
}

/** Zertifikatsdaten aus PKCS#12 oder PEM lesen (prüft dabei Kennwort und Format). */
function extractCert(body: z.infer<typeof createBody>): { meta: CertMeta | null; pem: string | null } {
  if (body.kind !== 'tls' && body.kind !== 'smime') return { meta: null, pem: null };
  if (body.secret.p12) {
    try {
      const contents = parsePkcs12(Buffer.from(body.secret.p12, 'base64'), body.secret.p12Password ?? '');
      const leaf = contents.keys.length
        ? contents.certs.find((c) => !c.ca && contents.keys.some((k) => c.checkPrivateKey(k))) ?? contents.certs[0]
        : contents.certs.find((c) => !c.ca) ?? contents.certs[0];
      if (!leaf) throw new HttpError(400, 'Die Datei enthält kein Zertifikat', 'p12_invalid');
      return { meta: certMeta(leaf), pem: contents.certs.map((c) => c.toString().trim()).join('\n') + '\n' };
    } catch (e) {
      if (e instanceof P12Error) throw new HttpError(400, e.code === 'p12_password' ? 'Kennwort der .p12-Datei ist falsch' : e.message, e.code);
      throw e;
    }
  }
  if (body.certPem) {
    const blocks = body.certPem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    if (!blocks.length) throw new HttpError(400, 'Kein PEM-Zertifikat gefunden', 'cert_invalid');
    try {
      const leaf = new X509Certificate(blocks[0]!);
      return { meta: certMeta(leaf), pem: blocks.join('\n') + '\n' };
    } catch { throw new HttpError(400, 'Zertifikat ist beschädigt', 'cert_invalid'); }
  }
  throw new HttpError(400, 'Bitte eine .p12-Datei oder ein PEM-Zertifikat angeben', 'cert_missing');
}

const LIST_SQL = `SELECT v.id, v.kind, v.name, v.username, v.url, v.host_id, h.hostname AS host_name, v.tags, v.description, v.secret_fields,
    v.cert_subject, v.cert_issuer, v.cert_serial, v.cert_sha256, v.cert_not_before, v.cert_not_after, v.cert_san,
    v.created_by, v.created_at, v.updated_by, v.updated_at, v.secret_changed_at, v.owner_name, (v.owner_sub IS NOT NULL AND v.owner_sub = $1) AS mine, v.rdp_only,
    v.site_id, s.name AS site_name
  FROM vault_items v JOIN sites s ON s.id = v.site_id LEFT JOIN hosts h ON h.id = v.host_id AND NOT ${siteHidden('$1', 'h.site_id')}`;

export async function vaultRoutes(app: FastifyInstance, opts: { pool: pg.Pool; crypto: VaultCrypto; requireUnlock: boolean; publicOrigin: string; rollout: CertRollout; passwordMaxDays?: number }): Promise<void> {
  const { pool, crypto } = opts;

  app.get('/api/vault/status', async () => crypto.status());

  // Alle übrigen Vault-Routen (auch die Liste) nur bei entsperrtem Vault (TOTP)
  app.addHook('preHandler', async (req) => {
    if (req.routeOptions.url === '/api/vault/status') return;
    await assertUnlocked(pool, req, opts.requireUnlock);
    // Einträge anderer Dienststellen und RDP-Zugänge anderer Personen gibt es für niemanden sonst (weder anzeigen noch ändern oder löschen)
    const pid = (req.params as { id?: string } | undefined)?.id;
    if (pid && uuid.safeParse(pid).success && !(await canSeeItem(pool, pid, req.user!.sub))) throw notFound();
  });

  app.get('/api/vault', async (req) => {
    await claimLegacySshKeys(pool, req, req.user!);
    await claimLegacyRdpCredentials(pool, req, req.user!);
    await claimFirstSites(pool, req, req.user!);
    // nur Einträge der eigenen Dienststellen und eigene persönliche Einträge
    return (await pool.query(`${LIST_SQL} WHERE ${vaultVisible('$1')} ORDER BY v.kind, lower(v.name)`, [req.user!.sub])).rows;
  });

  // Hygiene: alte und mehrfach verwendete Kennwörter (nur Namen, nie Werte oder HMACs)
  app.get('/api/vault/hygiene', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const r = await hygieneReport(pool, crypto, req.user!.sub, opts.passwordMaxDays ?? 180);
    await writeAudit(pool, req, { action: 'vault.hygiene.check', entityType: 'vault', details: {
      checked: r.checked, computed: r.computed, old: r.old.length, duplicateGroups: r.duplicates.length } });
    return r;
  });

  // Größere Anfragen nur hier (PKCS#12-Dateien)
  app.post('/api/vault', { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const b = createBody.parse(req.body);
    await claimFirstSites(pool, req, req.user!);
    // Ohne Angabe: Dienststelle des gewählten Servers, wenn die Person dort zugeordnet ist, sonst ihre erste
    const hostSite = !SITES_ON || b.site_id || !b.host_id ? undefined
      : (await pool.query<{ site_id: string }>('SELECT h.site_id FROM hosts h JOIN site_admins a ON a.site_id = h.site_id AND a.sub = $2 WHERE h.id = $1', [b.host_id, req.user!.sub])).rows[0]?.site_id;
    const siteId = await siteForNewItem(pool, req.user!.sub, b.site_id ?? hostSite);
    await assertHostLink(pool, b.host_id, siteId, req.user!.sub);
    const { meta, pem } = extractCert(b);
    const secret: Record<string, string> = {};
    for (const key of SECRET_KEYS) { const v = b.secret[key]; if (v) secret[key] = v; }
    // Private Schlüssel nur bei SSH und Zertifikaten; SSH-Schlüssel muss lesbar sein (öffentlicher Teil wird daraus abgeleitet)
    if (b.kind !== 'ssh' && b.kind !== 'tls' && b.kind !== 'smime') delete secret['privateKey'];
    let sshPub: ReturnType<typeof sshPublicFromPrivate> = null;
    if (b.kind === 'ssh') {
      if (!secret['privateKey']) throw new HttpError(400, 'Bitte den privaten SSH-Schlüssel einfügen', 'ssh_key_missing');
      sshPub = sshPublicFromPrivate(secret['privateKey'], secret['password']);
      if (!sshPub) throw new HttpError(400, 'Der SSH-Schlüssel ist nicht lesbar (Format oder Passphrase falsch). Unterstützt: OpenSSH, PEM (RSA, ECDSA, Ed25519).', 'ssh_key_invalid');
    }
    if (pem) secret['certPem'] = pem; // Kette mit im Chiffrat, damit der Download vollständig ist
    const id = randomUUID();
    const owned = b.kind === 'ssh' || (b.kind === 'password' && b.rdp_only);
    const s = await crypto.seal(id, secret);
    const hmac = b.kind === 'password' ? await hmacFor(pool, crypto, secret['password']) : null;
    await pool.query(
      `INSERT INTO vault_items (id, kind, name, username, url, host_id, tags, description, cert_subject, cert_issuer, cert_serial, cert_sha256,
                                cert_not_before, cert_not_after, cert_san, enc_key_id, enc_iv, enc_tag, enc_data, secret_fields, created_by, updated_by, owner_sub, owner_name, rdp_only,
                                secret_hmac, site_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$21,$22,$23,$24,$25,$26)`,
      [id, b.kind, b.name, b.username, b.url, b.host_id, b.tags, b.description, meta?.subject ?? null, meta?.issuer ?? null, meta?.serial ?? null,
        meta?.sha256 ?? null, meta?.notBefore ?? null, meta?.notAfter ?? null, meta?.san ?? null, s.keyId, s.iv, s.tag, s.data,
        Object.keys(secret).filter((x) => x !== 'certPem'), req.user!.username,
        // SSH-Schlüssel und RDP-Zugänge gehören der anlegenden Person (nur sie sieht bzw. nutzt sie)
        owned ? req.user!.sub : null, owned ? (req.user!.name || req.user!.username) : null,
        b.kind === 'password' && b.rdp_only, hmac, siteId],
    );
    await writeAudit(pool, req, { action: 'vault.create', entityType: 'vault', entityId: id, details: { name: b.name, kind: b.kind, site: siteId, ...(b.kind === 'password' && b.rdp_only ? { rdpOnly: true } : {}), ...(sshPub ? { fingerprint: sshPub.fingerprint } : {}) } });
    // Neues TLS-Zertifikat: passt es zum Hostnamen eines Ziels und ist neuer, rollt die Werkbank es selbst aus (nur Haupt-Dienststelle, die Ziele gehören zur ganzen Werkbank)
    const rollout = req.user!.main && b.kind === 'tls' && (secret['privateKey'] !== undefined || secret['p12'] !== undefined)
      ? await opts.rollout.autoAssign(id, req.user!.username, req).catch((err) => { req.log.warn({ err }, 'cert auto rollout failed'); return [] as string[]; })
      : [];
    reply.code(201);
    return sshPub ? { id, publicKey: sshPub.publicKey, fingerprint: sshPub.fingerprint } : { id, rollout };
  });

  const loadSealed = async (id: string) => {
    const { rows } = await pool.query<{ name: string; kind: string; rdp_only: boolean; enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer }>(
      'SELECT name, kind, rdp_only, enc_key_id, enc_iv, enc_tag, enc_data FROM vault_items WHERE id = $1', [id]);
    if (!rows[0]) throw notFound();
    return rows[0];
  };

  // Geheimnis anzeigen: jede Einsicht wird protokolliert, enges Rate-Limit gegen Massenabruf
  app.post('/api/vault/:id/reveal', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const row = await loadSealed(id);
    // RDP-Kennwörter verlassen die Werkbank nie – nur das RDP-Gateway bekommt sie
    if (row.rdp_only) {
      await writeAudit(pool, req, { action: 'vault.reveal', entityType: 'vault', entityId: id, outcome: 'denied', details: { name: row.name, reason: 'rdp_only' } });
      throw new HttpError(403, 'Dieses Kennwort ist für Remotedesktop gesperrt und wird nicht angezeigt.', 'vault_rdp_only');
    }
    let secret: Record<string, string>;
    try {
      secret = await crypto.unseal(id, { keyId: row.enc_key_id, iv: row.enc_iv, tag: row.enc_tag, data: row.enc_data });
    } catch (err) {
      if (err instanceof HttpError && err.statusCode === 503) throw err;
      await writeAudit(pool, req, { action: 'vault.reveal', entityType: 'vault', entityId: id, outcome: 'failure', details: { name: row.name } });
      req.log.error({ err }, 'vault decrypt failed');
      throw new HttpError(500, 'Eintrag konnte nicht entschlüsselt werden (Schlüssel oder Daten beschädigt)', 'vault_decrypt');
    }
    delete secret['certPem'];
    // SSH: privater Schlüssel und Passphrase verlassen die Werkbank nie – nur der öffentliche Teil (nutzbar nur intern im SSH-Gateway)
    if (row.kind === 'ssh') {
      const pub = secret['privateKey'] ? sshPublicFromPrivate(secret['privateKey'], secret['password']) : null;
      secret = pub ? { publicKey: pub.publicKey, fingerprint: pub.fingerprint } : {};
    }
    await writeAudit(pool, req, { action: 'vault.reveal', entityType: 'vault', entityId: id, details: { name: row.name, fields: Object.keys(secret).join(',') } });
    await vaultDecoyCheck(pool, req, id, row.kind === 'ssh' ? 'SSH-Schlüssel angezeigt' : 'Geheimnis angezeigt');
    return { secret };
  });

  // Öffentliches Zertifikat (mit Kette) als PEM
  app.get('/api/vault/:id/cert.pem', async (req, reply) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const row = await loadSealed(id);
    const pem = (await crypto.unseal(id, { keyId: row.enc_key_id, iv: row.enc_iv, tag: row.enc_tag, data: row.enc_data }))['certPem'];
    if (!pem) throw notFound();
    await writeAudit(pool, req, { action: 'vault.download', entityType: 'vault', entityId: id, details: { name: row.name, what: 'cert.pem' } });
    await vaultDecoyCheck(pool, req, id, 'Zertifikat heruntergeladen');
    reply.header('Content-Type', 'application/x-pem-file');
    reply.header('Content-Disposition', `attachment; filename="${row.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80)}.pem"`);
    return pem;
  });

  const metaBody = z.object({
    name: line(1, 120), username: line(0, 200).default(''), url: line(0, 500).default(''), description: text(0, 2000).default(''),
    host_id: uuid.nullable().default(null), tags: z.array(line(1, 40)).max(20).default([]),
    // Geheimnis nur ERSETZEN (nie anzeigen): Kennwort bei Kennwörtern (auch RDP-gesperrt), Inhalt bei Notizen
    password: z.string().max(1024).optional(),
    text: z.string().max(64 * 1024).optional(),
  });
  // Metadaten ändern; optional neues Geheimnis (wird neu verschlüsselt). Protokoll nennt die geänderten Felder.
  app.put('/api/vault/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = metaBody.parse(req.body);
    const cur = (await pool.query<{ kind: string; name: string; username: string; url: string; description: string; host_id: string | null; tags: string[]; site_id: string }>(
      'SELECT kind, name, username, url, description, host_id, tags, site_id FROM vault_items WHERE id = $1', [id])).rows[0];
    if (!cur) throw notFound();
    if (b.host_id !== cur.host_id) await assertHostLink(pool, b.host_id, cur.site_id, req.user!.sub);
    if (b.password !== undefined && cur.kind !== 'password') throw new HttpError(400, 'Ein Kennwort gibt es nur bei Einträgen der Art Kennwort', 'vault_secret_kind');
    if (b.text !== undefined && cur.kind !== 'note') throw new HttpError(400, 'Einen Inhalt gibt es nur bei Notizen', 'vault_secret_kind');
    const newSecret = b.password !== undefined ? { field: 'password', value: b.password } : b.text !== undefined ? { field: 'text', value: b.text } : null;
    let enc: unknown[] = [];
    let encSql = '';
    if (newSecret) {
      const row = await loadSealed(id);
      const secret = await crypto.unseal(id, { keyId: row.enc_key_id, iv: row.enc_iv, tag: row.enc_tag, data: row.enc_data });
      secret[newSecret.field] = newSecret.value;
      const sealed = await crypto.seal(id, secret);
      // Hygiene: Alter des Geheimnisses neu, HMAC nur bei Kennwörtern
      const hmac = newSecret.field === 'password' ? await hmacFor(pool, crypto, newSecret.value) : null;
      enc = [sealed.keyId, sealed.iv, sealed.tag, sealed.data, hmac];
      encSql = ', enc_key_id=$9, enc_iv=$10, enc_tag=$11, enc_data=$12, secret_hmac=$13, secret_changed_at=now()';
    }
    const r = await pool.query(
      `UPDATE vault_items SET name=$1, username=$2, url=$3, description=$4, host_id=$5, tags=$6, updated_by=$7, updated_at=now()${encSql} WHERE id=$8`,
      [b.name, b.username, b.url, b.description, b.host_id, b.tags, req.user!.username, id, ...enc]);
    if (!r.rowCount) throw notFound();
    const changed = (['name', 'username', 'url', 'description', 'host_id'] as const).filter((k) => (cur[k] ?? null) !== (b[k] ?? null)) as string[];
    if (cur.tags.join('\u0000') !== b.tags.join('\u0000')) changed.push('tags');
    await writeAudit(pool, req, { action: 'vault.update', entityType: 'vault', entityId: id, details: {
      name: b.name, ...(cur.name !== b.name ? { oldName: cur.name } : {}), changed: changed.join(','), secretChanged: !!newSecret } });
    return { ok: true };
  });

  // Kennwort für Remotedesktop sperren: danach nie mehr anzeigbar, nicht umkehrbar
  app.post('/api/vault/:id/rdp-lock', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const u = req.user!;
    const r = await pool.query<{ name: string; kind: string; rdp_only: boolean; created_by: string | null }>(
      'SELECT name, kind, rdp_only, created_by FROM vault_items WHERE id = $1', [id]);
    const row = r.rows[0];
    if (!row) throw notFound();
    if (row.kind !== 'password') throw new HttpError(400, 'Nur Kennwort-Einträge lassen sich für Remotedesktop sperren', 'vault_rdp_kind');
    if (row.rdp_only) return { ok: true };
    // Zum eigenen RDP-Zugang machen darf nur, wer den Eintrag angelegt hat (sonst ließe sich ein gemeinsames Kennwort für andere ausblenden)
    if ((row.created_by ?? '').toLowerCase() !== u.username.toLowerCase()) {
      throw new HttpError(403, 'Nur wer den Eintrag angelegt hat, kann ihn zum eigenen RDP-Zugang machen. Sonst bitte einen eigenen Eintrag anlegen.', 'vault_rdp_not_creator');
    }
    await pool.query('UPDATE vault_items SET rdp_only = true, owner_sub = $3, owner_name = $4, updated_by = $2, updated_at = now() WHERE id = $1',
      [id, u.username, u.sub.slice(0, 100), (u.name || u.username).slice(0, 160)]);
    await writeAudit(pool, req, { action: 'vault.rdp_lock', entityType: 'vault', entityId: id, details: { name: row.name, via: 'vault' } });
    return { ok: true };
  });

  app.delete('/api/vault/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const r = await pool.query<{ name: string; kind: string }>('DELETE FROM vault_items WHERE id = $1 RETURNING name, kind', [id]);
    if (!r.rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'vault.delete', entityType: 'vault', entityId: id, details: r.rows[0] });
    return { ok: true };
  });

  // Bereitstellung für Empfänger ohne Konto (Einmal-Link + PIN); gleicher Entsperr-Hook
  registerShareAdminRoutes(app, pool, crypto, opts.publicOrigin);
  // Austausch zwischen Dienststellen
  registerTransferRoutes(app, pool, crypto);
  // Automatisches Ausrollen (Zuweisung Zertifikat → Ziel)
  registerDeployAdminRoutes(app, pool, opts.rollout);
}
