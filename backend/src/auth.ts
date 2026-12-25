import type { PageAccess } from './pageAccess.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type pg from 'pg';
import { cleanLine, forbidden, HttpError } from './util.js';
import { notify } from './notify.js';
import { siteOpen } from './siteGate.js';
import { seesAll } from './sites.js';
import { writeAudit } from './audit.js';
import { SITES_ON } from './sitesSwitch.js';

export interface AuthUser {
  sub: string;
  username: string;
  name: string;
  email: string | null;
  /** Keycloak-Sitzung (Claim sid); bindet die Vault-Entsperrung an die Anmeldung */
  sid: string;
  /** admin: alles; uhd: User-Help-Desk (Lager + freigegebene Werkzeuge); lead: Abteilungsleiter (nur freigegebene Werkzeuge);
   *  integration: Dienstkonto des Service-Portals */
  role: WerkbankRole;
  /** Gehört zur Haupt-Dienststelle und sieht die ganze Werkbank; sonst nur die je Dienststelle getrennten Bereiche (siteGate.ts) */
  main: boolean;
}

export type WerkbankRole = 'admin' | 'uhd' | 'lead' | 'extern' | 'integration';

/**
 * Bereiche je eingeschränkter Rolle (Positivliste, alles andere nur für Admins = Default-Deny).
 * /api/tools/ ist nur die Tür: welches Werkzeug eine Rolle wirklich nutzen darf, entscheidet routes/tools.ts
 * anhand der Freigaben, die Admins unter Werkzeuge → Berechtigungen setzen (tool_grants, ebenfalls Default-Deny).
 */
const COMMON_PREFIXES = ['/api/me', '/api/home', '/api/links', '/api/links/',
  // Abteilungs-Links: lesen alle, ändern nur Admins (requireAdmin in routes/links.ts)
  '/api/team-links', '/api/team-links/categories', '/api/notifications', '/api/notifications/', '/api/tools/',
  // Whiteboard: Tür für alle Rollen, die eigentliche Freigabe prüft routes/whiteboard.ts (Werkzeug „whiteboard“)
  '/api/whiteboards', '/api/whiteboards/',
  // Globale Suche: Tür für alle, Treffer nur aus freigegebenen Seiten (routes/search.ts)
  '/api/search',
  // Eigenes Onboarding (nur das zum eigenen Anmeldenamen, nur eigene Schritte abhaken – routes/onboarding.ts)
  '/api/onboarding/mine', '/api/onboarding/mine/'];
// Feste Positivliste je Rolle. Weitere Bereiche (Aufgaben, Uptime, Server & IPs, Lager) nur über die
// Rollenverwaltung (page_grants, siehe pageAccess.ts) – lesen oder bearbeiten.
export const ROLE_PREFIXES: Record<'uhd' | 'lead' | 'extern', string[]> = {
  uhd: [...COMMON_PREFIXES],
  lead: [...COMMON_PREFIXES],
  // Externe (Dienstleister, Partner): nur freigegebene Werkzeuge, eigene Links, Glocke, Suche – keine Abteilungs-Links
  // (interne Admin-Adressen). Seiten nur, wenn ein Admin sie unter Einstellungen → Rollen freigibt.
  extern: COMMON_PREFIXES.filter((p) => !p.startsWith('/api/team-links')),
};
export const UHD_PREFIXES = ROLE_PREFIXES.uhd;
export function roleAllowed(role: 'uhd' | 'lead' | 'extern', url: string): boolean {
  const path = url.split('?')[0]!;
  return ROLE_PREFIXES[role].some((p) => path === p || (p.endsWith('/') && path.startsWith(p)));
}
export const uhdAllowed = (url: string): boolean => roleAllowed('uhd', url);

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
  /** Realm-Rolle für den User-Help-Desk (Lager + freigegebene Werkzeuge); leer = deaktiviert */
  uhdRole?: string;
  /** Realm-Rolle für Abteilungsleiter (nur freigegebene Werkzeuge); leer = deaktiviert */
  leadRole?: string;
  /** Realm-Rolle für Externe (nur einzeln freigegebene Werkzeuge); leer = deaktiviert */
  externRole?: string;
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
  const keys = createRemoteJWKSet(new URL(url), {
    timeoutDuration: 5_000,
    cooldownDuration: 30_000,
    cacheMaxAge: 10 * 60_000,
  });
  return async (header, token) => {
    try {
      return await keys(header, token);
    } catch (err) {
      // Keycloak nicht erreichbar ist kein ungültiges Token: 503 statt 401, sonst meldet die Oberfläche alle ab
      const answered = err instanceof joseErrors.JOSEError && !(err instanceof joseErrors.JWKSTimeout) && err.code !== 'ERR_JOSE_GENERIC';
      if (answered) throw err;
      throw new HttpError(503, 'Der Anmeldedienst ist gerade nicht erreichbar', 'auth_unavailable');
    }
  };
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
    return { user: { sub, username: `dienst:${username}`.slice(0, 120), name: 'Service-Portal (Kopplung)', email: null, sid: '', role: 'integration', main: false },
      allowed: roles.includes(opts.integration!.role), mfa: true };
  }
  // Bei mehreren Rollen gilt die weitreichendste: Admin vor UHD vor Abteilungsleiter
  const role: WerkbankRole | null = roles.includes(opts.requiredRole) ? 'admin'
    : opts.uhdRole && roles.includes(opts.uhdRole) ? 'uhd'
      : opts.leadRole && roles.includes(opts.leadRole) ? 'lead'
        : opts.externRole && roles.includes(opts.externRole) ? 'extern' : null;
  return { user: { sub, username, name, email, sid, role: role ?? 'uhd', main: false }, allowed: role !== null, mfa: hasMfa(payload) };
}

/**
 * Jede /api-Anfrage außer /api/health* und /api/public/* braucht ein gültiges Bearer-Token MIT einer Werkbank-Rolle.
 * Zwei Rollen: Admin (alles) und UHD (nur Lager). Für UHD gilt eine Positivliste, alles andere wird abgewiesen.
 */
export function registerAuth(app: FastifyInstance, pool: pg.Pool, opts: AuthOptions, pages?: PageAccess): void {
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
       ON CONFLICT (sub) DO UPDATE SET username = EXCLUDED.username, name = EXCLUDED.name, role = EXCLUDED.role, last_seen_at = now()
       RETURNING (xmax = 0) AS fresh`,
      [u.sub.slice(0, 100), u.username.slice(0, 120) || u.sub.slice(0, 100), u.name.slice(0, 160) || u.username.slice(0, 160), u.role],
    ).then(async (res) => {
      // Neue Person: ohne Dienststelle sieht sie weder Lager noch Vault, die Haupt-Dienststelle ordnet sie zu
      if (SITES_ON && res.rows[0]?.fresh && !(await pool.query('SELECT 1 FROM site_admins WHERE sub = $1 UNION ALL SELECT 1 FROM site_members WHERE sub = $1', [u.sub])).rowCount) {
        await notify(pool, { audience: 'admin', kind: 'site.person', severity: 'info', title: `${u.name} ist noch keiner Dienststelle zugeordnet`,
          body: 'Neu angemeldet. Unter Einstellungen → Nutzer zuordnen.', link: '/einstellungen', dedupeKey: `site.person:${u.sub}` });
      }
    }).catch((err: Error) => { seen.delete(key); app.log.warn({ err: err.name }, 'werkbank_people update failed'); });
  };

  app.addHook('onRequest', async (req: FastifyRequest) => {
    // /api/agent/: Patch-Agenten der Server mit eigenem Token je Server (routes/patches.ts), kein Keycloak
    if (!req.url.startsWith('/api/') || req.url.startsWith('/api/health') || req.url.startsWith('/api/public/') || req.url.startsWith('/api/agent/')) return;

    const header = req.headers.authorization;
    if (!header || !/^Bearer [A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(header)) {
      throw new HttpError(401, 'Anmeldung erforderlich', 'unauthenticated');
    }
    let result: { user: AuthUser; allowed: boolean; mfa: boolean };
    try {
      result = await verifyAccessToken(header.slice(7), opts);
    } catch (err) {
      req.log.warn({ err: (err as Error).name }, 'token verification failed');
      if (err instanceof HttpError && err.statusCode === 503) throw err;
      throw new HttpError(401, 'Ungültiges oder abgelaufenes Token', 'invalid_token');
    }
    req.user = result.user;
    if (!result.allowed) {
      await writeAudit(pool, req, {
        action: 'auth.denied', entityType: 'user', entityId: result.user.username, outcome: 'denied',
        details: { reason: 'missing_role', route: req.routeOptions.url ?? req.url },
      });
      throw new HttpError(403, `Für die Werkbank fehlt eine Rolle (${[opts.requiredRole, opts.uhdRole, opts.leadRole, opts.externRole].filter(Boolean).map((r) => `„${r}“`).join(', ')}).`, 'missing_role');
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
    const r = result.user.role;
    if ((r === 'uhd' || r === 'lead' || r === 'extern') && !roleAllowed(r, req.url)) {
      const res = pages ? await pages.check(r, req.method, req.url) : null;
      if (!res?.ok) {
        const reason = res?.reason ?? 'admin_only';
        await writeAudit(pool, req, {
          action: 'auth.denied', entityType: 'user', entityId: result.user.username, outcome: 'denied',
          details: { reason, role: r, page: res?.page ?? null, route: req.routeOptions.url ?? req.url },
        });
        throw reason === 'read_only'
          ? new HttpError(403, 'Dieser Bereich ist für Ihre Rolle nur zum Lesen freigegeben.', 'read_only')
          : reason === 'page_not_granted'
            ? new HttpError(403, 'Dieser Bereich ist für Ihre Rolle nicht freigegeben.', 'page_not_granted')
            : new HttpError(403, 'Dieser Bereich ist nur für Administratorinnen und Administratoren.', 'admin_only');
      }
    }
    remember(result.user);
    if (r === 'integration') return;
    result.user.main = await seesAll(pool, result.user);
    if (!result.user.main && !siteOpen(req.method, req.url)) {
      await writeAudit(pool, req, {
        action: 'auth.denied', entityType: 'user', entityId: result.user.username, outcome: 'denied',
        details: { reason: 'site_scope', role: r, route: req.routeOptions.url ?? req.url },
      });
      throw new HttpError(403, 'Dieser Bereich ist nur für die Haupt-Dienststelle freigegeben.', 'site_scope');
    }
  });
}

export function mustUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw forbidden();
  return req.user;
}
