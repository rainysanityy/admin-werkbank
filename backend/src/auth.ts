import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type pg from 'pg';
import { cleanLine, forbidden, HttpError } from './util.js';
import { writeAudit } from './audit.js';

export interface AuthUser {
  sub: string;
  username: string;
  name: string;
  email: string | null;
  /** Keycloak-Sitzung (Claim sid); bindet die Tresor-Entsperrung an die Anmeldung */
  sid: string;
  /** admin: alles; uhd: User-Help-Desk (Lager); integration: Dienstkonto des Service-Portals */
  role: WerkbankRole;
}

export type WerkbankRole = 'admin' | 'uhd' | 'integration';

/** Bereiche, die die UHD-Rolle nutzen darf. Alles andere ist nur für Admins (Default-Deny). */
export const UHD_PREFIXES = ['/api/me', '/api/stock/', '/api/home', '/api/links', '/api/links/', '/api/notifications', '/api/notifications/'];
export function uhdAllowed(url: string): boolean {
  const path = url.split('?')[0]!;
  return UHD_PREFIXES.some((p) => path === p || (p.endsWith('/') && path.startsWith(p)));
}

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export interface AuthOptions {
  issuer: string;
  audience: string;
  allowedAzp: string;
  jwks: JWTVerifyGetKey;
  /** Realm-Rolle für Admins (voller Zugriff) */
  requiredRole: string;
  /** Realm-Rolle für den User-Help-Desk (nur Lager); leer = deaktiviert */
  uhdRole?: string;
  /**
   * Kopplung mit dem Service-Portal: Dienstkonto (Client-Credentials) mit eigener azp und Realm-Rolle.
   * Nicht gesetzt = Kopplung aus (Standard). Das Dienstkonto darf nur /api/integration/*.
   */
  integration?: { azp: string; role: string };
  /** Zweiter Faktor Pflicht: Claim "amr" (Keycloak-AMR-Mapper) muss einen starken Faktor enthalten */
  requireMfa?: boolean;
}

/** AMR-Werte, die als zweiter Faktor zählen (RFC 8176; Keycloak: otp, WebAuthn: hwk/swk) */
const STRONG_AMR = new Set(['otp', 'hwk', 'swk', 'mfa']);

export function hasMfa(payload: JWTPayload): boolean {
  const amr = payload['amr'];
  return Array.isArray(amr) && amr.some((v) => typeof v === 'string' && STRONG_AMR.has(v));
}

export function remoteJwks(url: string): JWTVerifyGetKey {
  // Fest konfigurierte JWKS-URL (kein Nutzer-Input -> kein SSRF)
  return createRemoteJWKSet(new URL(url), {
    timeoutDuration: 5_000,
    cooldownDuration: 30_000,
    cacheMaxAge: 10 * 60_000,
  });
}

export function realmRoles(payload: JWTPayload): string[] {
  const realmAccess = payload['realm_access'] as { roles?: unknown } | undefined;
  const raw = Array.isArray(realmAccess?.roles) ? realmAccess.roles : [];
  return raw.filter((r): r is string => typeof r === 'string');
}

export async function verifyAccessToken(token: string, opts: AuthOptions): Promise<{ user: AuthUser; allowed: boolean; mfa: boolean }> {
  const { payload } = await jwtVerify(token, opts.jwks, {
    issuer: opts.issuer,
    audience: opts.audience,
    algorithms: ['RS256', 'PS256', 'ES256'],
    clockTolerance: 30,
    requiredClaims: ['sub', 'exp', 'iat'],
  });
  if (payload['typ'] !== undefined && payload['typ'] !== 'Bearer') {
    throw new HttpError(401, 'Ungültiger Token-Typ', 'invalid_token');
  }
  const isIntegration = !!opts.integration && payload['azp'] === opts.integration.azp;
  if (payload['azp'] !== opts.allowedAzp && !isIntegration) {
    throw new HttpError(401, 'Token wurde für einen anderen Client ausgestellt', 'invalid_token');
  }
  const sub = String(payload.sub);
  const username = cleanLine(String(payload['preferred_username'] ?? sub)).slice(0, 120);
  const name = cleanLine(String(payload['name'] ?? username)).slice(0, 160) || username;
  const emailRaw = payload['email'];
  const email = typeof emailRaw === 'string' ? cleanLine(emailRaw).slice(0, 254) : null;
  const sid = typeof payload['sid'] === 'string' ? payload['sid'].slice(0, 100) : '';
  const roles = realmRoles(payload);
  if (isIntegration) {
    return { user: { sub, username: `dienst:${username}`.slice(0, 120), name: 'Service-Portal (Kopplung)', email: null, sid: '', role: 'integration' },
      allowed: roles.includes(opts.integration!.role), mfa: true };
  }
  const role: WerkbankRole | null = roles.includes(opts.requiredRole) ? 'admin' : opts.uhdRole && roles.includes(opts.uhdRole) ? 'uhd' : null;
  return { user: { sub, username, name, email, sid, role: role ?? 'uhd' }, allowed: role !== null, mfa: hasMfa(payload) };
}

/**
 * Jede /api-Anfrage außer /api/health* und /api/public/* braucht ein gültiges Bearer-Token MIT einer Werkbank-Rolle.
 * Zwei Rollen: Admin (alles) und UHD (nur Lager). Für UHD gilt eine Positivliste, alles andere wird abgewiesen.
 */
export function registerAuth(app: FastifyInstance, pool: pg.Pool, opts: AuthOptions): void {
  app.decorateRequest('user', null);
  // Wer sich anmeldet, steht in werkbank_people (Auswahl „Zuständig“ bei Aufgaben). Höchstens alle 10 Minuten je Konto.
  const seen = new Map<string, number>();
  const remember = (u: AuthUser) => {
    if (u.role === 'integration') return;
    const now = Date.now();
    const key = `${u.sub}|${u.role}|${u.name}`;
    if ((seen.get(key) ?? 0) > now - 10 * 60_000) return;
    if (seen.size > 5000) seen.clear();
    seen.set(key, now);
    pool.query(
      `INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1,$2,$3,$4)
       ON CONFLICT (sub) DO UPDATE SET username = EXCLUDED.username, name = EXCLUDED.name, role = EXCLUDED.role, last_seen_at = now()`,
      [u.sub.slice(0, 100), u.username.slice(0, 120) || u.sub.slice(0, 100), u.name.slice(0, 160) || u.username.slice(0, 160), u.role],
    ).catch((err: Error) => { seen.delete(key); app.log.warn({ err: err.name }, 'werkbank_people update failed'); });
  };

  app.addHook('onRequest', async (req: FastifyRequest) => {
    if (!req.url.startsWith('/api/') || req.url.startsWith('/api/health') || req.url.startsWith('/api/public/')) return;

    const header = req.headers.authorization;
    if (!header || !/^Bearer [A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(header)) {
      throw new HttpError(401, 'Anmeldung erforderlich', 'unauthenticated');
    }
    let result: { user: AuthUser; allowed: boolean; mfa: boolean };
    try {
      result = await verifyAccessToken(header.slice(7), opts);
    } catch (err) {
      req.log.warn({ err: (err as Error).name }, 'token verification failed');
      throw new HttpError(401, 'Ungültiges oder abgelaufenes Token', 'invalid_token');
    }
    req.user = result.user;
    if (!result.allowed) {
      await writeAudit(pool, req, {
        action: 'auth.denied', entityType: 'user', entityId: result.user.username, outcome: 'denied',
        details: { reason: 'missing_role', route: req.routeOptions.url ?? req.url },
      });
      throw new HttpError(403, `Für die Werkbank fehlt die Rolle „${opts.requiredRole}“${opts.uhdRole ? ` oder „${opts.uhdRole}“` : ''}.`, 'missing_role');
    }
    // Dienstkonto: ausschließlich /api/integration/*; Personen dürfen diese Pfade nicht nutzen
    const isIntegrationPath = req.url.startsWith('/api/integration/');
    if ((result.user.role === 'integration') !== isIntegrationPath) {
      await writeAudit(pool, req, {
        action: 'auth.denied', entityType: 'user', entityId: result.user.username, outcome: 'denied',
        details: { reason: 'integration_scope', role: result.user.role, route: req.routeOptions.url ?? req.url },
      });
      throw new HttpError(403, 'Dieser Zugang ist für diesen Bereich nicht vorgesehen.', 'integration_scope');
    }
    if (opts.requireMfa && !result.mfa) {
      await writeAudit(pool, req, {
        action: 'auth.denied', entityType: 'user', entityId: result.user.username, outcome: 'denied',
        details: { reason: 'mfa_required', route: req.routeOptions.url ?? req.url },
      });
      throw new HttpError(403, 'Für die Werkbank ist eine Anmeldung mit zweitem Faktor (OTP) Pflicht.', 'mfa_required');
    }
    if (result.user.role === 'uhd' && !uhdAllowed(req.url)) {
      await writeAudit(pool, req, {
        action: 'auth.denied', entityType: 'user', entityId: result.user.username, outcome: 'denied',
        details: { reason: 'admin_only', role: 'uhd', route: req.routeOptions.url ?? req.url },
      });
      throw new HttpError(403, 'Dieser Bereich ist nur für Administratorinnen und Administratoren.', 'admin_only');
    }
    remember(result.user);
  });
}

export function mustUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw forbidden();
  return req.user;
}
