/**
 * OpenBao nach einem Neustart über die Oberfläche entsperren (Unseal mit Shamir-Schlüsselteilen).
 *
 * Sicherheitsregeln (BSI APP.4.4 / CON.1, Vier-Augen-Prinzip):
 *  - nur Rolle Admin (werkbank-admin) und nur mit Anmeldung über zweiten Faktor (REQUIRE_MFA=1),
 *    sonst ist die Funktion abgeschaltet (dann bleibt scripts/openbao-unseal.sh)
 *  - der Schlüsselteil wird nur an OpenBao (sys/unseal, TLS im internen Netz) weitergereicht:
 *    nicht gespeichert, nicht protokolliert, nicht im Audit-Log (nur wer, wann, Fortschritt)
 *  - je Entsperrvorgang (Nonce von OpenBao) darf ein Konto nur EINEN Teil eingeben
 *    (VAULT_UNSEAL_DISTINCT=1, Standard) – sonst könnte ein einzelnes Konto alle Teile einspielen
 *  - enges Rate-Limit; Fehlversuche, Abbruch und erfolgreiches Entsperren stehen im Protokoll
 *
 * Versiegeln (z. B. bei Verdacht auf Kompromittierung oder vor Wartung):
 *  - dieselben Voraussetzungen (Admin, REQUIRE_MFA=1) und zusätzlich der persönliche Vault-Code (TOTP)
 *    als frische Bestätigung; abschaltbar mit VAULT_WEB_SEAL=0
 *  - OpenBao braucht dafür die Policy werkbank-seal (sys/seal mit sudo), einmalig mit
 *    scripts/openbao-seal-recht.sh und 3 Schlüsselteilen eingerichtet
 *  - danach sind alle Vault-Entsperrungen (TOTP) beendet; Protokoll vault.seal, Glocke an alle Admins
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { mustUser } from '../auth.js';
import { writeAudit } from '../audit.js';
import { HttpError } from '../util.js';
import { notify } from '../notify.js';
import type { SealStatus, Unsealer, VaultCrypto } from '../vaultCrypto.js';
import { totpCodeSchema, verifyVaultCode } from './vaultLock.js';

export interface UnsealOptions { pool: pg.Pool; unsealer: Unsealer | undefined; crypto?: VaultCrypto; enabled: boolean; sealEnabled?: boolean; requireMfa: boolean; distinct: boolean }

// OpenBao-Teile sind Base64 (33 Byte → 44 Zeichen) oder Hex (66 Zeichen); Leerzeichen/Zeilenumbrüche beim Einfügen tolerieren
const ShareBody = z.object({
  key: z.string().max(400).transform((s) => s.replace(/\s+/g, ''))
    .pipe(z.string().regex(/^(?:[A-Za-z0-9+/]{20,300}={0,2}|[0-9a-fA-F]{20,300})$/, 'Das sieht nicht wie ein Schlüsselteil aus (Base64 oder Hex).')),
  nonce: z.string().max(100).optional(),
});

const SealBody = totpCodeSchema.extend({ reason: z.string().trim().max(300).optional() });

/** Nonce nur gekürzt ins Protokoll (ordnet Einträge einem Vorgang zu, ist aber kein Geheimnis) */
const shortNonce = (n: string) => n.slice(0, 8);

export async function vaultUnsealRoutes(app: FastifyInstance, opts: UnsealOptions): Promise<void> {
  const { pool, unsealer } = opts;

  const guard = async (req: FastifyRequest): Promise<Unsealer> => {
    if (mustUser(req).role !== 'admin') throw new HttpError(403, 'Nur für Admins', 'admin_only');
    if (!unsealer) throw new HttpError(409, 'OpenBao ist nicht eingerichtet.', 'vault_no_openbao');
    if (!opts.enabled) throw new HttpError(403, 'Entsperren über die Oberfläche ist abgeschaltet (VAULT_WEB_UNSEAL=0). Bitte scripts/openbao-unseal.sh nutzen.', 'unseal_disabled');
    if (!opts.requireMfa) throw new HttpError(403, 'Entsperren über die Oberfläche geht nur mit Pflicht zum zweiten Faktor (REQUIRE_MFA=1). Bitte scripts/openbao-unseal.sh nutzen.', 'unseal_needs_mfa');
    return unsealer;
  };

  /** Wer hat im laufenden Vorgang schon einen Teil eingegeben (aus dem Protokoll, nur Namen) */
  const contributors = async (nonce: string, action: 'vault.unseal.share' | 'vault.sealright.share' = 'vault.unseal.share') => {
    if (!nonce) return [] as { sub: string; name: string }[];
    const { rows } = await pool.query<{ actor_sub: string; actor_name: string | null }>(
      `SELECT DISTINCT ON (actor_sub) actor_sub, actor_name FROM audit_log
        WHERE action = '${action}' AND outcome = 'success' AND details->>'nonce' = $1 AND ts > now() - interval '1 day'
        ORDER BY actor_sub, ts`, [shortNonce(nonce)]);
    return rows.map((r) => ({ sub: r.actor_sub, name: r.actor_name ?? 'unbekannt' }));
  };

  /** Laufende SSH-/RDP-Sitzungen (für die Warnung vor dem Versiegeln) */
  const activeSessions = async () => {
    const { rows } = await pool.query<{ ssh: number; rdp: number }>(
      `SELECT (SELECT count(*)::int FROM ssh_sessions WHERE status = 'active') AS ssh,
              (SELECT count(*)::int FROM rdp_sessions WHERE status = 'active') AS rdp`).catch(() => ({ rows: [] as { ssh: number; rdp: number }[] }));
    return { ssh: rows[0]?.ssh ?? 0, rdp: rows[0]?.rdp ?? 0 };
  };
  const sealAllowed = () => !!unsealer && (opts.sealEnabled ?? true) && opts.requireMfa;

  /** Letztes Versiegeln aus dem Protokoll (wer, wann, Grund) – zeigt die Karte „Vault versiegelt“ */
  const lastSeal = async () => {
    const { rows } = await pool.query<{ actor_name: string | null; ts: Date; details: { reason?: string } | null }>(
      `SELECT actor_name, ts, details FROM audit_log WHERE action = 'vault.seal' AND outcome = 'success' ORDER BY ts DESC LIMIT 1`).catch(() => ({ rows: [] }));
    const r = rows[0];
    return r ? { by: r.actor_name ?? 'unbekannt', at: r.ts, reason: r.details?.reason ?? '' } : null;
  };

  const view = async (req: FastifyRequest, st: SealStatus) => {
    const who = st.sealed && st.progress > 0 ? await contributors(st.nonce) : [];
    const sealOk = sealAllowed();
    return {
      webSeal: sealOk,
      canSeal: !st.sealed && sealOk ? await unsealer!.canSeal() : null,
      active: !st.sealed && sealOk ? await activeSessions() : null,
      lastSeal: st.sealed ? await lastSeal() : null,
      initialized: st.initialized, sealed: st.sealed, threshold: st.t, shares: st.n, progress: st.progress, nonce: st.nonce,
      contributors: who.map((c) => c.name),
      youContributed: who.some((c) => c.sub === req.user!.sub),
      distinct: opts.distinct,
      webUnseal: opts.enabled && opts.requireMfa,
    };
  };

  app.get('/api/vault/seal', async (req) => {
    const u = await guard(req).catch((e: unknown) => {
      // Status auch ohne Web-Entsperren zeigen (Hinweis auf das Skript); nur Admin-Prüfung ist hart
      if (e instanceof HttpError && (e.code === 'unseal_disabled' || e.code === 'unseal_needs_mfa')) return unsealer!;
      throw e;
    });
    return view(req, await u.sealStatus());
  });

  app.post('/api/vault/seal/share', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const u = await guard(req);
    const body = ShareBody.safeParse(req.body);
    if (!body.success) {
      // Fehlermeldung ohne Eingabewert zurückgeben
      throw new HttpError(400, body.error.issues[0]?.message ?? 'Eingabe ungültig', 'unseal_format');
    }
    const before = await u.sealStatus();
    if (!before.initialized) throw new HttpError(409, 'OpenBao ist noch nicht initialisiert (scripts/openbao-init.sh).', 'vault_uninitialized');
    if (!before.sealed) return view(req, before);
    if (body.data.nonce && before.progress > 0 && body.data.nonce !== before.nonce) {
      throw new HttpError(409, 'Inzwischen wurde ein neuer Entsperrvorgang begonnen. Bitte die Anzeige prüfen und erneut eingeben.', 'unseal_nonce');
    }
    if (opts.distinct && before.progress > 0 && (await contributors(before.nonce)).some((c) => c.sub === req.user!.sub)) {
      await writeAudit(pool, req, { action: 'vault.unseal.share', entityType: 'vault', entityId: 'openbao', outcome: 'denied',
        details: { reason: 'already_contributed', nonce: shortNonce(before.nonce), progress: before.progress, threshold: before.t } });
      throw new HttpError(409, 'Du hast für diesen Entsperrvorgang schon einen Teil eingegeben. Die weiteren Teile geben andere Admins ein (Vier-Augen-Prinzip).', 'unseal_already');
    }

    let after: SealStatus;
    try {
      after = await u.submitShare(body.data.key);
    } catch (e) {
      const failedAtThreshold = before.progress === before.t - 1;
      await writeAudit(pool, req, { action: 'vault.unseal.share', entityType: 'vault', entityId: 'openbao', outcome: 'failure',
        details: { reason: e instanceof HttpError ? e.code : 'error', nonce: shortNonce(before.nonce), progress: before.progress, threshold: before.t } });
      if (failedAtThreshold && e instanceof HttpError && e.code === 'unseal_rejected') {
        throw new HttpError(400, 'Die Teile passen nicht zusammen (mindestens einer ist falsch). Der Vorgang wurde verworfen, bitte neu beginnen.', 'unseal_failed');
      }
      throw e;
    }

    // Gleicher Teil ein zweites Mal: OpenBao ignoriert ihn still, der Fortschritt bleibt stehen
    if (after.sealed && after.nonce === before.nonce && after.progress === before.progress && before.progress > 0) {
      throw new HttpError(409, 'Dieser Schlüsselteil wurde für diesen Vorgang schon eingegeben.', 'unseal_duplicate');
    }
    const nonce = after.sealed ? after.nonce : before.nonce || after.nonce;
    await writeAudit(pool, req, { action: 'vault.unseal.share', entityType: 'vault', entityId: 'openbao',
      details: { nonce: shortNonce(nonce), progress: after.sealed ? after.progress : after.t, threshold: after.t } });
    if (!after.sealed) {
      await writeAudit(pool, req, { action: 'vault.unseal', entityType: 'vault', entityId: 'openbao', details: { threshold: after.t, shares: after.n } });
      await notify(pool, { audience: 'admin', kind: 'vault.unsealed', severity: 'success', title: 'Vault wieder entsperrt',
        body: `${after.t} von ${after.n} Schlüsselteilen eingegeben, zuletzt von ${req.user!.name || req.user!.username}.`, link: '/vault' }).catch(() => undefined);
    }
    return view(req, after);
  });

  app.post('/api/vault/seal/reset', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const u = await guard(req);
    const before = await u.sealStatus();
    if (!before.sealed || before.progress === 0) return view(req, before);
    const st = await u.reset();
    await writeAudit(pool, req, { action: 'vault.unseal.reset', entityType: 'vault', entityId: 'openbao',
      details: { nonce: shortNonce(before.nonce), progress: before.progress, threshold: before.t } });
    return view(req, st);
  });

  /** OpenBao sofort versiegeln – nur Admin mit 2FA-Pflicht und frischem Vault-Code */
  app.post('/api/vault/seal/now', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    if (mustUser(req).role !== 'admin') throw new HttpError(403, 'Nur für Admins', 'admin_only');
    if (!unsealer || !opts.crypto) throw new HttpError(409, 'OpenBao ist nicht eingerichtet.', 'vault_no_openbao');
    if (!(opts.sealEnabled ?? true)) throw new HttpError(403, 'Versiegeln über die Oberfläche ist abgeschaltet (VAULT_WEB_SEAL=0).', 'seal_disabled');
    if (!opts.requireMfa) throw new HttpError(403, 'Versiegeln über die Oberfläche geht nur mit Pflicht zum zweiten Faktor (REQUIRE_MFA=1).', 'seal_needs_mfa');
    const body = SealBody.safeParse(req.body);
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? 'Eingabe ungültig', 'seal_format');
    const before = await unsealer.sealStatus();
    if (before.sealed) return view(req, before);
    // frische Bestätigung mit dem persönlichen Vault-Code (Fehlversuche zählen wie beim Entsperren)
    await verifyVaultCode(pool, opts.crypto, req, body.data.code, 'confirm').catch((e: unknown) => {
      if (e instanceof HttpError && e.code === 'totp_missing') throw new HttpError(409, 'Zum Versiegeln wird dein persönlicher Vault-Code (TOTP) gebraucht. Bitte zuerst im Vault einrichten.', 'totp_missing');
      throw e;
    });
    const active = await activeSessions();
    const reason = body.data.reason ?? '';
    try {
      await unsealer.seal();
    } catch (e) {
      await writeAudit(pool, req, { action: 'vault.seal', entityType: 'vault', entityId: 'openbao', outcome: 'failure',
        details: { reason, error: e instanceof HttpError ? e.code : 'error' } });
      throw e;
    }
    // Alle persönlichen Vault-Entsperrungen beenden: nach dem Entsperren von OpenBao erneut mit TOTP öffnen
    await pool.query('DELETE FROM vault_unlocks');
    await writeAudit(pool, req, { action: 'vault.seal', entityType: 'vault', entityId: 'openbao',
      details: { reason, ssh_active: active.ssh, rdp_active: active.rdp, threshold: before.t, shares: before.n } });
    const name = req.user!.name || req.user!.username;
    await notify(pool, { audience: 'admin', kind: 'vault.sealed', severity: 'error', title: `Vault versiegelt von ${name}`,
      body: `${reason ? `Grund: ${reason}. ` : ''}Vault, SSH/RDP mit Vault-Zugangsdaten, Freigaben und Zertifikats-Ausrollen stehen still, bis ${before.t} von ${before.n} Schlüsselteilen eingegeben sind.`,
      link: '/vault' });
    return view(req, await unsealer.sealStatus());
  });

  // ---------------------------------------------------------------------------------------------
  // Recht zum Versiegeln einrichten (statt scripts/openbao-seal-recht.sh): drei Admins geben je einen
  // Schlüsselteil ein, daraus entsteht in OpenBao ein Root-Token, das nur das Backend sieht. Es setzt
  // ausschließlich die Policy werkbank-seal und wird sofort widerrufen.
  const rightGuard = (req: FastifyRequest) => {
    if (mustUser(req).role !== 'admin') throw new HttpError(403, 'Nur für Admins', 'admin_only');
    if (!unsealer) throw new HttpError(409, 'OpenBao ist nicht eingerichtet.', 'vault_no_openbao');
    if (!(opts.sealEnabled ?? true)) throw new HttpError(403, 'Versiegeln über die Oberfläche ist abgeschaltet (VAULT_WEB_SEAL=0).', 'seal_disabled');
    if (!opts.requireMfa) throw new HttpError(403, 'Geht nur mit Pflicht zum zweiten Faktor (REQUIRE_MFA=1).', 'seal_needs_mfa');
    return unsealer;
  };
  const rightView = async (req: FastifyRequest, u: Unsealer, granted = false) => {
    const st = await u.sealRight.status();
    const who = st.started ? await contributors(st.nonce, 'vault.sealright.share') : [];
    return { ...st, granted, canSeal: await u.canSeal(), distinct: opts.distinct,
      contributors: who.map((c) => c.name), youContributed: who.some((c) => c.sub === req.user!.sub) };
  };

  app.get('/api/vault/seal/right', async (req) => rightView(req, rightGuard(req)));

  app.post('/api/vault/seal/right/start', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const u = rightGuard(req);
    if (await u.canSeal()) return rightView(req, u);
    const st = await u.sealRight.start();
    await writeAudit(pool, req, { action: 'vault.sealright.start', entityType: 'vault', entityId: 'openbao', details: { nonce: shortNonce(st.nonce), required: st.required } });
    return rightView(req, u);
  });

  app.post('/api/vault/seal/right/cancel', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const u = rightGuard(req);
    const st = await u.sealRight.status();
    if (st.started) {
      await u.sealRight.cancel();
      await writeAudit(pool, req, { action: 'vault.sealright.cancel', entityType: 'vault', entityId: 'openbao', details: { nonce: shortNonce(st.nonce), progress: st.progress } });
    }
    return rightView(req, u);
  });

  app.post('/api/vault/seal/right/share', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    const u = rightGuard(req);
    const body = ShareBody.safeParse(req.body);
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? 'Eingabe ungültig', 'unseal_format');
    const before = await u.sealRight.status();
    if (!before.started) throw new HttpError(409, 'Es läuft kein Vorgang. Bitte zuerst „Einrichten beginnen“.', 'sealright_none');
    if (body.data.nonce && body.data.nonce !== before.nonce) throw new HttpError(409, 'Inzwischen wurde ein neuer Vorgang begonnen. Bitte die Anzeige prüfen und erneut eingeben.', 'unseal_nonce');
    if (opts.distinct && (await contributors(before.nonce, 'vault.sealright.share')).some((c) => c.sub === req.user!.sub)) {
      await writeAudit(pool, req, { action: 'vault.sealright.share', entityType: 'vault', entityId: 'openbao', outcome: 'denied',
        details: { reason: 'already_contributed', nonce: shortNonce(before.nonce), progress: before.progress } });
      throw new HttpError(409, 'Du hast für diesen Vorgang schon einen Teil eingegeben. Die weiteren Teile geben andere Admins ein (Vier-Augen-Prinzip).', 'unseal_already');
    }
    let after: Awaited<ReturnType<Unsealer['sealRight']['submit']>>;
    try {
      after = await u.sealRight.submit(body.data.key, before.nonce);
    } catch (e) {
      await writeAudit(pool, req, { action: 'vault.sealright.share', entityType: 'vault', entityId: 'openbao', outcome: 'failure',
        details: { reason: e instanceof HttpError ? e.code : 'error', nonce: shortNonce(before.nonce), progress: before.progress } });
      throw e;
    }
    if (!after.granted && after.progress === before.progress) throw new HttpError(409, 'Dieser Schlüsselteil wurde für diesen Vorgang schon eingegeben.', 'unseal_duplicate');
    await writeAudit(pool, req, { action: 'vault.sealright.share', entityType: 'vault', entityId: 'openbao',
      details: { nonce: shortNonce(before.nonce), progress: after.granted ? before.required : after.progress, required: before.required } });
    if (after.granted) {
      const names = [...(await contributors(before.nonce, 'vault.sealright.share')).map((c) => c.name)];
      await writeAudit(pool, req, { action: 'vault.sealright.granted', entityType: 'vault', entityId: 'openbao', details: { policy: 'werkbank-seal', by: names } });
      await notify(pool, { audience: 'admin', kind: 'vault.sealright', severity: 'info', title: 'Werkbank darf OpenBao jetzt versiegeln',
        body: `Eingerichtet mit Schlüsselteilen von ${names.join(', ')}. Das kurzlebige Root-Token wurde sofort widerrufen.`, link: '/vault' }).catch(() => undefined);
    }
    return rightView(req, u, after.granted);
  });

  // ---------------------------------------------------------------------------------------------
  // Ersteinrichtung von OpenBao über die Oberfläche (statt scripts/openbao-init.sh).
  // Die Schlüsselteile gehen genau einmal an den Browser der einrichtenden Person und werden nirgends gespeichert.
  let initRunning = false;
  const InitBody = z.object({
    shares: z.coerce.number().int().min(1).max(10).default(5),
    threshold: z.coerce.number().int().min(1).max(10).default(3),
    code: z.string().trim().regex(/^\d{6}$/).optional(),
  }).refine((b) => b.threshold <= b.shares, { message: 'Die Schwelle darf nicht größer als die Zahl der Teile sein.' })
    .refine((b) => b.shares === 1 || b.threshold >= 2, { message: 'Bei mehreren Teilen müssen mindestens 2 zum Entsperren nötig sein.' });

  app.get('/api/vault/openbao', async (req) => {
    if (mustUser(req).role !== 'admin') throw new HttpError(403, 'Nur für Admins', 'admin_only');
    if (!unsealer) return { available: false };
    const st = await unsealer.sealStatus().catch(() => null);
    const enrolled = (await pool.query('SELECT 1 FROM vault_totp WHERE sub = $1 AND confirmed_at IS NOT NULL', [req.user!.sub])).rowCount ?? 0;
    return {
      available: true, reachable: !!st, initialized: st?.initialized ?? false, sealed: st?.sealed ?? null,
      credentials: unsealer.hasCredentials(), allowed: opts.requireMfa && (opts.sealEnabled ?? true), needsCode: enrolled > 0,
      defaults: { shares: 5, threshold: 3 },
    };
  });

  app.post('/api/vault/openbao/init', { config: { rateLimit: { max: 3, timeWindow: '1 minute' } } }, async (req) => {
    if (mustUser(req).role !== 'admin') throw new HttpError(403, 'Nur für Admins', 'admin_only');
    if (!unsealer || !opts.crypto) throw new HttpError(409, 'OpenBao ist in dieser Installation nicht vorhanden (BAO_ADDR fehlt).', 'vault_no_openbao');
    if (!opts.requireMfa) throw new HttpError(403, 'Einrichten über die Oberfläche geht nur mit Pflicht zum zweiten Faktor (REQUIRE_MFA=1). Sonst: scripts/openbao-init.sh.', 'seal_needs_mfa');
    if (!(opts.sealEnabled ?? true)) throw new HttpError(403, 'Über die Oberfläche abgeschaltet (VAULT_WEB_SEAL=0). Bitte scripts/openbao-init.sh nutzen.', 'seal_disabled');
    const body = InitBody.safeParse(req.body);
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? 'Eingabe ungültig', 'bao_init_format');
    // Wer einen Vault-Code hat, bestätigt damit (frisch, gegen Wiederverwendung geschützt)
    const enrolled = (await pool.query('SELECT 1 FROM vault_totp WHERE sub = $1 AND confirmed_at IS NOT NULL', [req.user!.sub])).rowCount ?? 0;
    if (enrolled) {
      if (!body.data.code) throw new HttpError(400, 'Bitte deinen Vault-Code (6 Ziffern) eingeben.', 'totp_required');
      await verifyVaultCode(pool, opts.crypto, req, body.data.code, 'confirm');
    }
    if (initRunning) throw new HttpError(409, 'Die Einrichtung läuft bereits.', 'bao_init_running');
    initRunning = true;
    try {
      const r = await unsealer.initialize(body.data.shares, body.data.threshold);
      await writeAudit(pool, req, { action: 'vault.openbao.init', entityType: 'vault', entityId: 'openbao', outcome: r.error ? 'failure' : 'success',
        details: { shares: r.shares, threshold: r.threshold, credentials_saved: r.credentialsSaved, ...(r.error ? { error: r.error } : {}) } });
      const name = req.user!.name || req.user!.username;
      await notify(pool, { audience: 'admin', kind: 'vault.openbao', severity: r.error ? 'warning' : 'success',
        title: r.error ? 'OpenBao-Einrichtung unvollständig' : 'OpenBao eingerichtet',
        body: `${name} hat OpenBao eingerichtet (${r.shares} Schlüsselteile, ${r.threshold} zum Entsperren). ${r.error ? `Fehler: ${r.error}` : 'Neue Vault-Einträge werden jetzt über OpenBao verschlüsselt.'}`,
        link: '/vault' }).catch(() => undefined);
      return r;
    } finally { initRunning = false; }
  });

  /** Bestätigung „alle Teile verteilt“ – nur fürs Protokoll */
  app.post('/api/vault/openbao/verteilt', async (req) => {
    if (mustUser(req).role !== 'admin') throw new HttpError(403, 'Nur für Admins', 'admin_only');
    await writeAudit(pool, req, { action: 'vault.openbao.shares_distributed', entityType: 'vault', entityId: 'openbao' });
    return { ok: true };
  });
}
