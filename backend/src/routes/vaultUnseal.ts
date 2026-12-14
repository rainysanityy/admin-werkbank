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
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { mustUser } from '../auth.js';
import { writeAudit } from '../audit.js';
import { HttpError } from '../util.js';
import type { SealStatus, Unsealer } from '../vaultCrypto.js';

export interface UnsealOptions { pool: pg.Pool; unsealer: Unsealer | undefined; enabled: boolean; requireMfa: boolean; distinct: boolean }

// OpenBao-Teile sind Base64 (33 Byte → 44 Zeichen) oder Hex (66 Zeichen); Leerzeichen/Zeilenumbrüche beim Einfügen tolerieren
const ShareBody = z.object({
  key: z.string().max(400).transform((s) => s.replace(/\s+/g, ''))
    .pipe(z.string().regex(/^(?:[A-Za-z0-9+/]{20,300}={0,2}|[0-9a-fA-F]{20,300})$/, 'Das sieht nicht wie ein Schlüsselteil aus (Base64 oder Hex).')),
  nonce: z.string().max(100).optional(),
});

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
  const contributors = async (nonce: string) => {
    if (!nonce) return [] as { sub: string; name: string }[];
    const { rows } = await pool.query<{ actor_sub: string; actor_name: string | null }>(
      `SELECT DISTINCT ON (actor_sub) actor_sub, actor_name FROM audit_log
        WHERE action = 'vault.unseal.share' AND outcome = 'success' AND details->>'nonce' = $1 AND ts > now() - interval '1 day'
        ORDER BY actor_sub, ts`, [shortNonce(nonce)]);
    return rows.map((r) => ({ sub: r.actor_sub, name: r.actor_name ?? 'unbekannt' }));
  };

  const view = async (req: FastifyRequest, st: SealStatus) => {
    const who = st.sealed && st.progress > 0 ? await contributors(st.nonce) : [];
    return {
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
}
