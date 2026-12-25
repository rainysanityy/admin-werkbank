/**
 * Zertifikate aus dem Tresor selbst ausrollen (Push durch die Werkbank).
 *
 * Ablauf je Ziel: Tresor-Eintrag entschlüsseln (nur im Backend) → als TLS-Serverzertifikat für den Hostnamen des Ziels
 * prüfen → ausliefern → per TLS-Handshake prüfen, dass das Ziel das neue Zertifikat zeigt → Protokoll + Glocke.
 * Kommt das neue Zertifikat nicht an, wird automatisch zurückgerollt (Werkbank: vorheriger Stand der Ablage,
 * Portal: vorheriges Zertifikat aus dem Tresor, falls bekannt).
 *
 * Ziele:
 *  - „werkbank“: die Werkbank selbst (Volume „tls“, wie Einstellungen → Zertifikat; der Proxy lädt neu)
 *  - „portal“:   das Service-Portal per HTTPS (POST /api/integration/werkbank/tls, Keycloak-Dienstkonto der Werkbank).
 *                Ist der Empfang im Portal nicht eingeschaltet, wartet der Vorgang auf die Abholung (bisheriger Pull).
 *  - weitere Namen aus CERT_DEPLOY_TARGETS: nur Abholung durch das Ziel (Pull, /api/integration/certs/:target).
 *
 * Der private Schlüssel geht nie an den Browser, steht nie im Protokoll und liegt nur im Arbeitsspeicher des Backends.
 */
import { createPrivateKey, randomUUID, X509Certificate } from 'node:crypto';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { writeAudit } from './audit.js';
import { notify } from './notify.js';
import { HIDDEN, vaultAudience } from './sites.js';
import { checkServerCertificate, type CertInfo, type ServerCertCheck } from './pkcs12.js';
import { activeCertificate, installTlsFiles, restoreTls, snapshotTls, tlsWritable } from './routes/tls.js';
import { privateKeyPem } from './routes/shares.js';
import { HttpError } from './util.js';
import type { VaultCrypto } from './vaultCrypto.js';
import { SITES_ON } from './sitesSwitch.js';

export type TargetMode = 'push' | 'pull';
export interface TargetInfo {
  name: string;
  label: string;
  mode: TargetMode;
  hostname: string | null;
  /** Adresse für die Prüfung per TLS-Handshake (host:port) */
  address: string | null;
  /** Warum ein Push-Ziel gerade nicht ausrollen kann (z. B. Ablage fehlt) */
  problem?: string;
}

export type RolloutKind = 'auto' | 'manual' | 'retry' | 'rollback';
export type RolloutStatus = 'running' | 'ok' | 'failed' | 'rolled_back' | 'waiting';

export interface CertRolloutOptions {
  pool: pg.Pool;
  crypto: VaultCrypto;
  /** Werkbank selbst: Hostname aus PUBLIC_ORIGIN, Ablage und Proxy-Adresse */
  self: { hostname: string | null; dir: string; proxyAddr: string };
  /** Service-Portal per Push (null = nur Abholung) */
  portal: { url: string; token: () => Promise<string> } | null;
  /** Ziele aus CERT_DEPLOY_TARGETS (Abholung; „portal“ wird mit portal zum Push-Ziel) */
  pullTargets: string[];
  /** Neues Zertifikat im Tresor automatisch zuweisen und ausrollen, wenn es zum Hostnamen eines Ziels passt */
  auto: boolean;
  /** Wie lange auf das neue Zertifikat am Ziel gewartet wird */
  verifySeconds: number;
  log?: FastifyBaseLogger;
  /** Für Tests: Handshake und HTTP ersetzen */
  probe?: (address: string, servername: string) => Promise<CertInfo | null>;
  fetchImpl?: typeof fetch;
}

interface ItemRow {
  id: string; name: string; kind: string; secret_fields: string[]; cert_sha256: string | null; cert_not_after: Date | null;
  enc_key_id: string; enc_iv: Buffer; enc_tag: Buffer; enc_data: Buffer;
}

const CERT_RE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
const short = (s: string, n = 1000) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Ursache eines fetch-Fehlers lesbar machen (undici meldet nur „fetch failed“, die Ursache steht in cause). */
export function netCause(e: unknown): string {
  const c = (e as { cause?: { code?: string; message?: string } }).cause;
  const code = c?.code ?? '';
  const hint: Record<string, string> = {
    ENOTFOUND: 'Name nicht auflösbar (DNS)', ECONNREFUSED: 'Verbindung abgelehnt (Port/Firewall)', ETIMEDOUT: 'Zeitüberschreitung (Firewall?)',
    UND_ERR_CONNECT_TIMEOUT: 'Zeitüberschreitung beim Verbinden (Firewall?)', EHOSTUNREACH: 'Host nicht erreichbar',
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'Zertifikat des Portals nicht vertrauenswürdig (CA fehlt im CA-Speicher der Werkbank)',
    UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'Zertifikat des Portals nicht vertrauenswürdig (CA fehlt im CA-Speicher der Werkbank)',
    SELF_SIGNED_CERT_IN_CHAIN: 'Zertifikat des Portals nicht vertrauenswürdig (selbstsignierte CA fehlt im CA-Speicher der Werkbank)',
    DEPTH_ZERO_SELF_SIGNED_CERT: 'Portal nutzt ein selbstsigniertes Zertifikat, dem die Werkbank nicht vertraut',
    CERT_HAS_EXPIRED: 'Zertifikat des Portals ist abgelaufen', ERR_TLS_CERT_ALTNAME_INVALID: 'Zertifikat des Portals passt nicht zum Hostnamen',
  };
  if (code && hint[code]) return `${hint[code]} [${code}]`;
  if (e instanceof Error && e.name === 'TimeoutError') return 'keine Antwort innerhalb von 20 s';
  return [code, c?.message ?? (e as Error).message].filter(Boolean).join(' ');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class CertRollout {
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly probe: (address: string, servername: string) => Promise<CertInfo | null>;
  private readonly f: typeof fetch;

  constructor(private readonly o: CertRolloutOptions) {
    this.probe = o.probe ?? ((addr, sn) => activeCertificate(addr, sn));
    this.f = o.fetchImpl ?? fetch;
  }

  /** Nach einem Neustart: abgebrochene Vorgänge als fehlgeschlagen markieren. */
  async recover(): Promise<void> {
    await this.o.pool.query(`UPDATE cert_rollouts SET status = 'failed', message = 'Abgebrochen: Werkbank wurde neu gestartet', finished_at = now()
      WHERE status = 'running'`);
  }

  async targets(): Promise<TargetInfo[]> {
    const { self, portal } = this.o;
    const out: TargetInfo[] = [];
    const selfProblem = !self.hostname ? 'PUBLIC_ORIGIN ist nicht gesetzt' : !(await tlsWritable(self.dir)) ? 'Zertifikatsablage (Volume „tls“) ist nicht beschreibbar' : undefined;
    out.push({ name: 'werkbank', label: 'Admin-Werkbank', mode: 'push', hostname: self.hostname, address: self.proxyAddr, ...(selfProblem ? { problem: selfProblem } : {}) });
    for (const name of this.o.pullTargets) {
      if (name === 'werkbank') continue;
      if (name === 'portal' && portal) {
        const u = new URL(portal.url);
        out.push({ name, label: 'Service-Portal', mode: 'push', hostname: u.hostname, address: `${u.hostname}:${u.port || 443}` });
      } else {
        out.push({ name, label: name === 'portal' ? 'Service-Portal' : name, mode: 'pull', hostname: null, address: null });
      }
    }
    return out;
  }

  private async target(name: string): Promise<TargetInfo> {
    const t = (await this.targets()).find((x) => x.name === name);
    if (!t) throw new HttpError(400, `Unbekanntes Ziel „${name}“`, 'deploy_target');
    return t;
  }

  private async loadItem(id: string): Promise<ItemRow> {
    const { rows } = await this.o.pool.query<ItemRow>(
      `SELECT id, name, kind, secret_fields, cert_sha256, cert_not_after, enc_key_id, enc_iv, enc_tag, enc_data FROM vault_items WHERE id = $1`, [id]);
    if (!rows[0]) throw new HttpError(404, 'Tresor-Eintrag nicht gefunden', 'not_found');
    return rows[0];
  }

  /** Zertifikat und Schlüssel aus dem Tresor (nur im Arbeitsspeicher). */
  private async material(item: ItemRow): Promise<{ certs: X509Certificate[]; keyPem: string }> {
    if (item.kind !== 'tls') throw new HttpError(400, 'Nur TLS-Zertifikate lassen sich ausrollen', 'deploy_kind');
    const secret = await this.o.crypto.unseal(item.id, { keyId: item.enc_key_id, iv: item.enc_iv, tag: item.enc_tag, data: item.enc_data });
    const keyPem = privateKeyPem(secret);
    const certs = (secret['certPem'] ?? '').match(CERT_RE)?.map((p) => new X509Certificate(p)) ?? [];
    if (!keyPem || !certs.length) throw new HttpError(409, 'Zertifikat oder privater Schlüssel fehlt im Tresor-Eintrag', 'deploy_incomplete');
    return { certs, keyPem };
  }

  private check(m: { certs: X509Certificate[]; keyPem: string }, hostname: string): ServerCertCheck {
    return checkServerCertificate({ keys: [createPrivateKey(m.keyPem)], certs: m.certs }, hostname);
  }

  /**
   * Nach dem Anlegen eines TLS-Eintrags: passt das Zertifikat zum Hostnamen eines Push-Ziels und ist es neuer als das
   * dortige, wird es diesem Ziel zugewiesen und ausgerollt. Liefert die Ziele, auf die ausgerollt wird.
   */
  async autoAssign(itemId: string, by: string, req: FastifyRequest | null): Promise<string[]> {
    if (!this.o.auto) return [];
    const item = await this.loadItem(itemId);
    if (item.kind !== 'tls' || !(item.secret_fields.includes('p12') || item.secret_fields.includes('privateKey'))) return [];
    let m;
    try { m = await this.material(item); } catch { return []; }
    const now = Date.now();
    const started: string[] = [];
    for (const t of await this.targets()) {
      if (t.mode !== 'push' || !t.hostname || t.problem) continue;
      const r = this.check(m, t.hostname);
      if (!r.ok || !r.info) continue;
      const newTo = Date.parse(r.info.validTo);
      if (Date.parse(r.info.validFrom) > now || newTo <= now) continue;
      // Vergleich mit dem bisher zugewiesenen bzw. (ohne Zuweisung) dem gerade ausgelieferten Zertifikat
      const { rows } = await this.o.pool.query<{ vault_item_id: string; cert_not_after: Date | null; other_site: boolean }>(
        `SELECT d.vault_item_id, v.cert_not_after, v.site_id <> (SELECT n.site_id FROM vault_items n WHERE n.id = $2) AS other_site FROM cert_deployments d JOIN vault_items v ON v.id = d.vault_item_id WHERE d.target = $1`, [t.name, itemId]);
      // ein Ziel, das ein Zertifikat einer anderen Dienststelle nutzt, nie automatisch umstellen
      if (SITES_ON && rows[0]?.other_site) continue;
      let curTo: number | null = rows[0]?.cert_not_after ? rows[0].cert_not_after.getTime() : null;
      if (rows[0]?.vault_item_id === itemId) continue;
      if (!rows[0] && t.address) {
        const live = await this.probe(t.address, t.hostname).catch(() => null);
        if (live?.fingerprint256 === r.info.fingerprint256) continue;
        curTo = live ? Date.parse(live.validTo) : null;
      }
      if (curTo !== null && newTo <= curTo) continue;
      await this.assign(t.name, itemId, by);
      await writeAudit(this.o.pool, req, { action: 'cert.deploy.assign', entityType: 'vault', entityId: itemId, details: { name: item.name, target: t.name, auto: true } });
      void this.start(t.name, itemId, 'auto', by);
      started.push(t.name);
    }
    return started;
  }

  async assign(target: string, itemId: string, by: string): Promise<void> {
    await this.o.pool.query(
      `INSERT INTO cert_deployments (target, vault_item_id, assigned_by) VALUES ($1,$2,$3)
       ON CONFLICT (target) DO UPDATE SET vault_item_id = EXCLUDED.vault_item_id, assigned_by = EXCLUDED.assigned_by, assigned_at = now()`,
      [target, itemId, by.slice(0, 120)]);
  }

  /** Ausrollen im Hintergrund starten (je Ziel nacheinander). Liefert sofort die ID des Vorgangs. */
  start(target: string, itemId: string, kind: RolloutKind, by: string): { id: string; done: Promise<void> } {
    const id = randomUUID();
    const prev = this.chains.get(target) ?? Promise.resolve();
    const done = prev.then(() => this.run(id, target, itemId, kind, by))
      .then(() => undefined, (err: unknown) => { this.o.log?.error({ err, target }, 'cert rollout failed unexpectedly'); });
    this.chains.set(target, done);
    return { id, done };
  }

  /** Erneut ausrollen: aktuell zugewiesenes Zertifikat. */
  async retry(target: string, by: string): Promise<{ id: string; done: Promise<void> }> {
    await this.target(target);
    const { rows } = await this.o.pool.query<{ vault_item_id: string }>('SELECT vault_item_id FROM cert_deployments WHERE target = $1', [target]);
    if (!rows[0]) throw new HttpError(409, 'Diesem Ziel ist kein Zertifikat zugewiesen', 'deploy_none');
    return this.start(target, rows[0].vault_item_id, 'retry', by);
  }

  /** Zurückrollen: das Zertifikat vor dem letzten erfolgreichen Ausrollen (muss noch im Tresor sein). */
  async rollback(target: string, by: string, allowed: (itemId: string) => Promise<boolean>): Promise<{ id: string; done: Promise<void>; name: string }> {
    await this.target(target);
    const { rows } = await this.o.pool.query<{ prev_vault_item_id: string | null; name: string | null }>(
      `SELECT r.prev_vault_item_id, v.name FROM cert_rollouts r LEFT JOIN vault_items v ON v.id = r.prev_vault_item_id
        WHERE r.target = $1 AND r.status = 'ok' ORDER BY r.started_at DESC LIMIT 1`, [target]);
    const p = rows[0];
    if (!p?.prev_vault_item_id || !p.name) throw new HttpError(409, 'Kein vorheriges Zertifikat im Tresor – Zurückrollen ist nicht möglich', 'deploy_no_previous');
    if (!(await allowed(p.prev_vault_item_id))) throw new HttpError(403, 'Das vorherige Zertifikat gehört einer anderen Dienststelle. Zurückrollen können nur deren Admins.', 'deploy_site');
    await this.assign(target, p.prev_vault_item_id, by);
    return { ...this.start(target, p.prev_vault_item_id, 'rollback', by), name: p.name };
  }

  private async run(id: string, targetName: string, itemId: string, kind: RolloutKind, by: string): Promise<string> {
    const { pool } = this.o;
    let item: ItemRow | null = null;
    const finish = async (status: RolloutStatus, message: string) => {
      await pool.query(`UPDATE cert_rollouts SET status = $2::text, message = $3, finished_at = CASE WHEN $2::text = 'waiting' THEN NULL ELSE now() END WHERE id = $1`,
        [id, status, short(message)]);
      const name = item?.name ?? '?';
      const label = targetName === 'werkbank' ? 'Admin-Werkbank' : targetName === 'portal' ? 'Service-Portal' : targetName;
      await writeAudit(pool, null, { action: `cert.rollout.${status}`, entityType: 'vault', entityId: itemId, outcome: status === 'ok' || status === 'waiting' ? 'success' : 'failure',
        details: { target: targetName, name, kind, by, message: short(message, 300) } });
      if (status !== 'waiting') {
        await notify(pool, {
          audience: await vaultAudience(pool, itemId), kind: 'cert.rollout', severity: status === 'ok' ? 'success' : 'error',
          title: status === 'ok' ? `Zertifikat ausgerollt: ${label}` : status === 'rolled_back' ? `Ausrollen zurückgenommen: ${label}` : `Ausrollen fehlgeschlagen: ${label}`,
          body: `${name}: ${message}`, link: '/einstellungen/zertifikat', dedupeKey: `cert.rollout:${id}`,
        }).catch(() => undefined);
      }
      return id;
    };

    // Vorgang anlegen (auch wenn die Prüfung gleich scheitert – das Protokoll soll es zeigen)
    item = await this.loadItem(itemId);
    const target = await this.target(targetName);
    const prev = (await pool.query<{ vault_item_id: string | null; sha256: string }>(
      `SELECT vault_item_id, sha256 FROM cert_rollouts WHERE target = $1 AND status IN ('ok','waiting') AND vault_item_id IS DISTINCT FROM $2
        ORDER BY started_at DESC LIMIT 1`, [targetName, itemId])).rows[0];
    await pool.query(
      `INSERT INTO cert_rollouts (id, target, vault_item_id, item_name, sha256, prev_vault_item_id, prev_sha256, kind, started_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, targetName, itemId, item.name.slice(0, 120), item.cert_sha256 ?? '', prev?.vault_item_id ?? null, prev?.sha256 ?? null, kind, by.slice(0, 120)]);

    try {
      if (target.mode === 'pull') {
        return await finish('waiting', 'Das Ziel holt Zertifikat und Schlüssel selbst ab (regelmäßige Abfrage).');
      }
      if (target.problem) return await finish('failed', target.problem);
      const m = await this.material(item);
      const result = this.check(m, target.hostname!);
      if (!result.ok || !result.info) return await finish('failed', `Zertifikat passt nicht: ${result.errors.join(' ')}`);
      const fp = result.info.fingerprint256;
      await pool.query('UPDATE cert_rollouts SET sha256 = $2 WHERE id = $1', [id, fp]);

      if (targetName === 'werkbank') {
        const snap = await snapshotTls(this.o.self.dir);
        await installTlsFiles(this.o.self.dir, { keyPem: result.keyPem, certPem: result.certPem, info: result.info }, `Tresor: ${item.name} (${by})`);
        const seen = await this.verify(target, fp);
        if (seen.ok) return await finish('ok', `Wird ausgeliefert (geprüft per TLS-Handshake, gültig bis ${new Date(result.info.validTo).toLocaleDateString('de-DE')}).`);
        await restoreTls(this.o.self.dir, snap);
        return await finish('rolled_back', `${seen.message} Vorheriger Stand wiederhergestellt.`);
      }

      // Service-Portal: Push per HTTPS
      const push = await this.pushPortal(result);
      if (push.status === 'not_enabled') {
        return await finish('waiting', 'Im Portal ist der Empfang nicht eingeschaltet (scripts/werkbank-kopplung.sh). Das Portal holt das Zertifikat bei eingeschalteter Abholung selbst ab.');
      }
      if (push.status === 'rejected') return await finish('failed', `Portal hat abgelehnt: ${push.message}`);
      const seen = await this.verify(target, fp);
      if (seen.ok) return await finish('ok', `Portal liefert es aus (geprüft per TLS-Handshake, gültig bis ${new Date(result.info.validTo).toLocaleDateString('de-DE')}).`);
      // Zurück auf das vorherige Zertifikat aus dem Tresor (falls bekannt)
      if (prev?.vault_item_id && kind !== 'rollback') {
        try {
          const back = this.check(await this.material(await this.loadItem(prev.vault_item_id)), target.hostname!);
          if (back.ok && (await this.pushPortal(back)).status === 'ok') {
            await this.assign(targetName, prev.vault_item_id, 'automatisch');
            return await finish('rolled_back', `${seen.message} Vorheriges Zertifikat wieder ausgerollt.`);
          }
        } catch (e) { this.o.log?.warn({ err: e }, 'cert rollback to previous failed'); }
      }
      return await finish('failed', seen.message);
    } catch (e) {
      const msg = e instanceof HttpError ? e.message : `Technischer Fehler: ${(e as Error).message}`;
      this.o.log?.warn({ err: e, target: targetName }, 'cert rollout failed');
      return finish('failed', msg);
    }
  }

  private async pushPortal(r: ServerCertCheck): Promise<{ status: 'ok' | 'not_enabled' | 'rejected'; message: string }> {
    const p = this.o.portal!;
    const res = await this.f(new URL('/api/integration/werkbank/tls', p.url), {
      method: 'POST',
      headers: { Authorization: `Bearer ${await p.token()}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ certPem: r.certPem, keyPem: r.keyPem, sha256: r.info!.fingerprint256 }),
      signal: AbortSignal.timeout(20_000),
    }).catch((e: Error) => { throw new HttpError(502, `Portal nicht erreichbar: ${netCause(e)}`, 'deploy_unreachable'); });
    const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string; errors?: string[] };
    if (res.ok) return { status: 'ok', message: '' };
    if (res.status === 404) return { status: 'not_enabled', message: '' };
    if (res.status === 401 || res.status === 403) {
      // Portal nennt die Ursache (gesehene IP bzw. Grund der Token-Ablehnung); ältere Portale nur allgemein
      const why = body.message && body.message !== 'Nicht erlaubt' && !/^Ungültiges oder abgelaufenes Token$/.test(body.message) ? ` ${body.message}.` : '';
      return { status: 'rejected', message: res.status === 403
        ? `Portal lässt die IP der Werkbank nicht zu (HTTP 403).${why} Im Portal: ./scripts/werkbank-kopplung.sh --zertifikat`
        : `Portal lehnt die Anmeldung der Werkbank ab (HTTP 401).${why} Im Portal: sudo srp-ctl logs backend | grep "werkbank push"` };
    }
    return { status: 'rejected', message: body.errors?.join(' ') || body.message || `HTTP ${res.status}` };
  }

  /**
   * Verbindung zum Portal prüfen, ohne etwas auszurollen: Token holen → leere Anfrage an den Empfang
   * (Anmeldung ok ⇒ Portal antwortet 400 „Eingaben ungültig“) → TLS-Handshake. Keine Geheimnisse beteiligt.
   */
  async checkPortal(): Promise<{ step: string; ok: boolean; detail: string }[]> {
    const out: { step: string; ok: boolean; detail: string }[] = [];
    const p = this.o.portal;
    if (!p) return [{ step: 'Push eingeschaltet', ok: false, detail: 'Kein Push an das Portal: CERT_PORTAL_PUSH=0, kein Client werkbank-admin-api (Nutzerverwaltung) oder keine Portal-Adresse.' }];
    out.push({ step: 'Portal-Adresse', ok: true, detail: p.url });
    let token = '';
    try { token = await p.token(); out.push({ step: 'Token von Keycloak (Client werkbank-admin-api)', ok: true, detail: 'erhalten' }); }
    catch (e) { out.push({ step: 'Token von Keycloak (Client werkbank-admin-api)', ok: false, detail: (e as Error).message }); return out; }
    try {
      const res = await this.f(new URL('/api/integration/werkbank/tls', p.url), {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: '{}', signal: AbortSignal.timeout(20_000),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      const detail = body.message ? `HTTP ${res.status}: ${body.message}` : `HTTP ${res.status}`;
      if (res.status === 400) out.push({ step: 'Empfang im Portal', ok: true, detail: 'Anmeldung und IP angenommen – bereit' });
      else if (res.status === 404) out.push({ step: 'Empfang im Portal', ok: false, detail: `${detail} – Empfang ist aus. Im Portal: ./scripts/werkbank-kopplung.sh --zertifikat` });
      else if (res.status === 403) out.push({ step: 'Empfang im Portal', ok: false, detail: `${detail} – Im Portal WERKBANK_PUSH_ALLOW_CIDR prüfen (./scripts/werkbank-kopplung.sh --zertifikat)` });
      else if (res.status === 401) out.push({ step: 'Empfang im Portal', ok: false, detail: `${detail} – Im Portal: sudo srp-ctl logs backend | grep "werkbank push"` });
      else out.push({ step: 'Empfang im Portal', ok: false, detail });
    } catch (e) { out.push({ step: 'Empfang im Portal', ok: false, detail: `Portal nicht erreichbar: ${netCause(e)}` }); }
    const t = (await this.targets()).find((x) => x.name === 'portal');
    if (t?.address && t.hostname) {
      const live = await this.probe(t.address, t.hostname).catch(() => null);
      out.push({ step: 'TLS-Prüfung danach (Handshake)', ok: !!live, detail: live
        ? `${t.address} liefert ${live.subject.replace(/^.*CN=([^,]+).*$/, '$1')} bis ${new Date(live.validTo).toLocaleDateString('de-DE')} (${live.fingerprint256.slice(0, 23)}…)`
        : `keine TLS-Verbindung zu ${t.address}` });
    }
    return out;
  }

  /** Wartet, bis das Ziel beim TLS-Handshake den erwarteten Fingerabdruck zeigt. */
  private async verify(t: TargetInfo, fingerprint: string): Promise<{ ok: boolean; message: string }> {
    const until = Date.now() + this.o.verifySeconds * 1000;
    let last: CertInfo | null = null;
    for (;;) {
      last = await this.probe(t.address!, t.hostname!).catch(() => null);
      if (last?.fingerprint256 === fingerprint) return { ok: true, message: '' };
      if (Date.now() >= until) break;
      await sleep(Math.min(3000, Math.max(200, this.o.verifySeconds * 50)));
    }
    return { ok: false, message: last
      ? `Nach ${this.o.verifySeconds} s liefert das Ziel noch das alte Zertifikat aus (${last.fingerprint256.slice(0, 23)}…).`
      : `Nach ${this.o.verifySeconds} s keine TLS-Verbindung zu ${t.address} möglich.` };
  }

  /** Bei Abholung durch das Ziel (Pull): wartenden Vorgang abschließen. */
  async markFetched(target: string, sha256: string): Promise<void> {
    const { rows } = await this.o.pool.query<{ id: string; item_name: string; vault_item_id: string }>(
      `UPDATE cert_rollouts SET status = 'ok', message = 'Vom Ziel abgeholt.', finished_at = now()
        WHERE target = $1 AND status = 'waiting' AND sha256 IN ($2, '') RETURNING id, item_name, vault_item_id`, [target, sha256]);
    for (const r of rows) {
      await notify(this.o.pool, { audience: await vaultAudience(this.o.pool, r.vault_item_id), kind: 'cert.rollout', severity: 'success', title: `Zertifikat abgeholt: ${target === 'portal' ? 'Service-Portal' : target}`,
        body: r.item_name, link: '/einstellungen/zertifikat', dedupeKey: `cert.rollout:${r.id}` }).catch(() => undefined);
    }
  }

  /** canSee: Darf der Name dieses Vault-Eintrags gezeigt werden? Sonst nur Ziel, Zeit und Ergebnis. */
  async overview(canSee: (itemId: string | null) => boolean): Promise<{ targets: (TargetInfo & { assignment: unknown; last: unknown })[]; history: unknown[] }> {
    const targets = await this.targets();
    const { rows: assignRows } = await this.o.pool.query(
      `SELECT d.target, d.vault_item_id, v.name, v.cert_sha256, v.cert_not_after, d.assigned_by, d.assigned_at, d.last_fetch_at, d.last_fetch_sha256
         FROM cert_deployments d JOIN vault_items v ON v.id = d.vault_item_id`);
    const { rows: historyRows } = await this.o.pool.query(
      `SELECT r.id, r.target, r.vault_item_id, r.item_name, r.sha256, r.prev_sha256, r.kind, r.status, r.message, r.started_by, r.started_at, r.finished_at,
              (r.prev_vault_item_id IS NOT NULL AND EXISTS (SELECT 1 FROM vault_items v WHERE v.id = r.prev_vault_item_id)) AS can_rollback
         FROM cert_rollouts r ORDER BY r.started_at DESC LIMIT 50`);
    const assign = assignRows.map((a) => (canSee(a.vault_item_id) ? a : { ...a, vault_item_id: null, name: HIDDEN, cert_sha256: null, last_fetch_sha256: null, assigned_by: '' }));
    const history = historyRows.map((h) => (canSee(h.vault_item_id) ? h
      : { ...h, vault_item_id: null, item_name: HIDDEN, sha256: '', prev_sha256: null, message: '', started_by: '', can_rollback: false }));
    return {
      targets: targets.map((t) => ({ ...t, assignment: assign.find((a: { target: string }) => a.target === t.name) ?? null,
        last: history.find((h: { target: string }) => h.target === t.name) ?? null })),
      history,
    };
  }
}
