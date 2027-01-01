import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type pg from 'pg';
import { ZodError } from 'zod';
import { registerAuth, type AuthOptions } from './auth.js';
import { HttpError } from './util.js';
import type { VaultCrypto } from './vaultCrypto.js';
import { monitorRoutes } from './routes/monitors.js';
import { inventoryRoutes } from './routes/inventory.js';
import { vaultRoutes } from './routes/vault.js';
import { siteRoutes } from './routes/sites.js';
import type { PortalSites } from './portalSites.js';
import { vaultLockRoutes } from './routes/vaultLock.js';
import { vaultUnsealRoutes } from './routes/vaultUnseal.js';
import { toolRoutes } from './routes/tools.js';
import { ToolAccess } from './toolAccess.js';
import { PageAccess } from './pageAccess.js';
import { createLiveChecks } from './liveChecks.js';
import { roleRoutes } from './routes/roles.js';
import { whiteboardRoutes } from './routes/whiteboard.js';
import { auditRoutes } from './routes/audit.js';
import { publicShareRoutes } from './routes/shares.js';
import { stockRoutes } from './routes/stock.js';
import { transponderRoutes } from './routes/transponders.js';
import { onboardingRoutes } from './routes/onboarding.js';
import { offboardingRoutes } from './routes/offboarding.js';
import { stockPeopleRoutes } from './routes/stockPeople.js';
import { requirePlainPath } from './plainPath.js';
import { integrationRoutes, registerRolloutOverview } from './routes/integration.js';
import { kcPerson, userRoutes } from './routes/users.js';
import { linkRoutes } from './routes/links.js';
import { logserverRoutes } from './routes/logserver.js';
import { notificationRoutes } from './routes/notifications.js';
import { homeRoutes } from './routes/home.js';
import { hardeningRoutes, type HardeningCheck } from './routes/hardening.js';
import { publicStatusRoutes } from './routes/publicStatus.js';
import { taskRoutes } from './routes/tasks.js';
import { taskRecurrenceRoutes } from './routes/taskRecurrences.js';
import { meetingRoutes } from './routes/meetings.js';
import { teamCalendarRoutes } from './routes/teamCalendar.js';
import { tlsRoutes } from './routes/tls.js';
import { maintenanceRoutes } from './routes/maintenance.js';
import { patchRoutes } from './routes/patches.js';
import { searchRoutes } from './routes/search.js';
import { sshRoutes } from './routes/ssh.js';
import { recordingRoutes, type RetentionDefaults } from './routes/recordings.js';
import { rdpRoutes, type RdpClipboard, type RdpSecurity } from './routes/rdp.js';
import { docRoutes } from './routes/docs.js';
import { certRoutes } from './routes/certs.js';
import { hostProfileRoutes } from './routes/hostProfile.js';
import { securityRoutes, DEFAULT_LOGIN_POLICY, type LoginPolicy } from './routes/security.js';
import { honeytokenRoutes } from './routes/honeytokens.js';
import { accessReviewRoutes } from './routes/accessReviews.js';
import type { KeycloakAdmin } from './keycloakAdmin.js';
import type { BastionApps } from './bastion.js';
import { BastionRoles } from './bastionRoles.js';
import { CertRollout, type CertRolloutOptions } from './certRollout.js';
import type { AuditKey } from './auditChain.js';
import { SITES_ON, registerOneSite } from './sitesSwitch.js';

export interface BuildOptions {
  pool: pg.Pool;
  auth: AuthOptions;
  publicOrigin: string;
  vaultCrypto: VaultCrypto;
  /** Keycloak-Admin-API für die Nutzerverwaltung (null = aus) */
  kc?: KeycloakAdmin | null;
  /** Bastion (vCenter, Backup, Proxy): Rechte je Oberfläche in der Nutzerverwaltung, Einstieg unter Infrastruktur (null = aus) */
  bastion?: BastionApps | null;
  /** Infrastruktur je Rolle; server.ts übergibt dieselbe Instanz wie dem regelmäßigen Abgleich */
  bastionRoles?: BastionRoles | null;
  /** Ziele, die Zertifikate selbst abholen (Pull); „portal“ wird mit certRollout.portal zum Push-Ziel */
  deployTargets?: string[];
  /** Service-Portal für Ticket-Links im Lager (null = keine Links) */
  portalUrl?: string | null;
  /** Ticketsystem einer Dienststelle im Service-Portal anlegen und ändern (null = nur im Portal) */
  portalSites?: PortalSites | null;
  /** Zertifikate aus dem Vault selbst ausrollen (Werkbank selbst, Service-Portal per Push) */
  certRollout?: Partial<Pick<CertRolloutOptions, 'portal' | 'auto' | 'verifySeconds' | 'probe' | 'fetchImpl'>>;
  /** Härtungsübersicht: Pfad zum Host-Bericht und Prüfungen der App-Konfiguration */
  hardening?: { reportFile: string; appChecks: HardeningCheck[] };
  /** Ordner der mitgelieferten Doku (PDF-Abruf) */
  bundledDocsDir?: string;
  /** Öffentliche Statusseite (null = aus) */
  publicStatus?: { title: string } | null;
  /** Hochgeladenes TLS-Zertifikat (Volume „tls“) und Proxy-Adresse für die Abfrage des aktiven Zertifikats */
  tls?: { dir: string; proxyAddr: string };
  /** Vault-Entsperrung mit TOTP (Standard: Pflicht, 10 Minuten) */
  vaultLock?: { required: boolean; minutes: number };
  /** Vault-Hygiene: Kennwörter ab so vielen Tagen ohne Änderung als alt markieren (Standard 180) */
  passwordMaxDays?: number;
  /** OpenBao über die Oberfläche entsperren (Standard: an, ein Teil je Konto und Vorgang) */
  vaultUnseal?: { enabled: boolean; distinct: boolean; sealEnabled?: boolean };
  /** HMAC-Schlüssel für signierte Checkpoints der Protokoll-Hashkette (null = unsigniert) */
  auditKey?: AuditKey | null;
  /** Patch-Stand: IP-Bindung der Agenten, Fristen */
  patches?: { strictIp: boolean; staleHours: number; securityDays: number };
  /** Anmeldungen der Server: Schwellen für die Glocke, Arbeitszeit, Aufbewahrung */
  logins?: LoginPolicy;
  /** Web-SSH (gatewayToken null = aus) */
  ssh?: { gatewayToken: string | null; idleMinutes: number; maxHours: number; allowCidr: string; gatewayUrl?: string };
  /** Web-RDP (gatewayToken null = aus) */
  rdp?: { gatewayToken: string | null; idleMinutes: number; maxHours: number; allowCidr: string; security: RdpSecurity; clipboard: RdpClipboard;
    keyboard: string; recording: boolean; maxRecordingMb: number; probe?: Parameters<typeof rdpRoutes>[1]['probe'] };
  /** Aufbewahrung der Aufzeichnungen (Standardwerte aus .env, in der Oberfläche überschreibbar) */
  recordings?: RetentionDefaults;
  logLevel?: string;
  rateLimitMax?: number;
}

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

export async function buildApp(opts: BuildOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: opts.logLevel ?? 'info',
      redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'], remove: true },
      serializers: { req: (req) => ({ method: req.method, url: req.url.split('?')[0], reqId: req.id }) },
    },
    // Genau ein vertrauenswürdiger Hop: der Reverse Proxy
    trustProxy: (_address: string, hop: number) => hop === 0,
    bodyLimit: 64 * 1024,
    routerOptions: { maxParamLength: 100 },
    genReqId: (req) => {
      const h = req.headers['x-request-id'];
      return typeof h === 'string' && REQUEST_ID.test(h) ? h : randomUUID();
    },
  });

  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: false },
    referrerPolicy: { policy: 'no-referrer' },
  });

  await app.register(rateLimit, {
    global: true,
    max: opts.rateLimitMax ?? 300,
    timeWindow: '1 minute',
    allowList: (req) => req.url.startsWith('/api/health'),
    errorResponseBuilder: (_req, ctx) => ({
      statusCode: 429, error: 'too_many_requests', message: `Zu viele Anfragen. Bitte in ${Math.ceil(ctx.ttl / 1000)} s erneut versuchen.`,
    }),
  });

  // Origin-Prüfung für zustandsändernde Requests (CSRF, Defense in Depth)
  app.addHook('onRequest', async (req) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin !== undefined && origin !== opts.publicOrigin) throw new HttpError(403, 'Ungültiger Origin', 'bad_origin');
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      reply.code(400).send({
        error: 'validation_error', message: 'Eingaben ungültig',
        issues: err.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
      return;
    }
    if (err instanceof HttpError) {
      reply.code(err.statusCode).send({ error: err.code, message: err.message });
      return;
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      reply.code(status).send({ error: 'bad_request', message: status === 429 ? (err as Error).message : status === 413 ? 'Anfrage zu groß' : 'Ungültige Anfrage' });
      return;
    }
    req.log.error({ err }, 'unhandled error');
    reply.code(500).send({ error: 'internal_error', message: 'Interner Fehler', requestId: req.id });
  });

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Pragma', 'no-cache');
    return payload;
  });

  app.get('/api/health/live', async () => ({ status: 'ok' }));
  app.get('/api/health/ready', async (_req, reply) => {
    try { await opts.pool.query('SELECT 1'); return { status: 'ok' }; } catch { reply.code(503); return { status: 'unavailable' }; }
  });

  requirePlainPath(app);
  const pageAccess = new PageAccess(opts.pool);
  const toolAccess = new ToolAccess(opts.pool);
  registerAuth(app, opts.pool, opts.auth, pageAccess);

  // Öffentliche Abholung (ohne Anmeldung, eigener Rate-Limit, PIN + Schlüssel im Link-Fragment)
  await app.register(publicShareRoutes, { pool: opts.pool });

  registerOneSite(app, opts.pool);
  await app.register(auditRoutes, { pool: opts.pool, auditKey: opts.auditKey ?? null });
  await app.register(monitorRoutes, { pool: opts.pool });
  await app.register(inventoryRoutes, { pool: opts.pool });
  let tlsHost: string | null = null;
  try { tlsHost = new URL(opts.publicOrigin).hostname; } catch { tlsHost = null; }
  const rollout = new CertRollout({
    pool: opts.pool, crypto: opts.vaultCrypto, log: app.log,
    self: { hostname: tlsHost, dir: opts.tls?.dir ?? '/tls', proxyAddr: opts.tls?.proxyAddr ?? 'proxy:9443' },
    pullTargets: opts.deployTargets ?? [], portal: opts.certRollout?.portal ?? null, auto: opts.certRollout?.auto ?? true,
    verifySeconds: opts.certRollout?.verifySeconds ?? 120, probe: opts.certRollout?.probe, fetchImpl: opts.certRollout?.fetchImpl,
  });
  await rollout.recover().catch((err) => app.log.warn({ err }, 'cert rollout recover failed'));
  registerRolloutOverview(app, opts.pool, rollout);
  await app.register(vaultRoutes, { pool: opts.pool, crypto: opts.vaultCrypto, requireUnlock: opts.vaultLock?.required ?? true, publicOrigin: opts.publicOrigin, rollout, passwordMaxDays: opts.passwordMaxDays });
  const bastionRoles = opts.bastionRoles ?? (opts.kc && opts.bastion ? new BastionRoles(opts.pool, opts.kc, opts.bastion) : null);
  // Zuordnung zur Haupt-Dienststelle entscheidet über Rollenfreigaben der Infrastruktur: gleich nachziehen, sonst holt es der regelmäßige Lauf nach
  if (SITES_ON) await app.register(siteRoutes, { pool: opts.pool, portalUrl: opts.portalUrl ?? null, portal: opts.portalSites ?? null, person: opts.kc ? (sub) => kcPerson(opts.kc!, sub) : undefined, onMembers: () => bastionRoles?.sync().catch((err: unknown) => app.log.warn({ err }, 'infrastructure role sync failed')) });
  await app.register(vaultLockRoutes, { pool: opts.pool, crypto: opts.vaultCrypto, required: opts.vaultLock?.required ?? true, unlockMinutes: opts.vaultLock?.minutes ?? 10 });
  await app.register(vaultUnsealRoutes, { pool: opts.pool, unsealer: opts.vaultCrypto.unsealer, crypto: opts.vaultCrypto, enabled: opts.vaultUnseal?.enabled ?? true,
    sealEnabled: opts.vaultUnseal?.sealEnabled ?? true, requireMfa: opts.auth.requireMfa ?? false, distinct: opts.vaultUnseal?.distinct ?? true });
  await app.register(roleRoutes, { pool: opts.pool, pages: pageAccess, tools: toolAccess, bastion: opts.bastion ?? null, bastionRoles, kc: opts.kc ?? null });
  await app.register(toolRoutes, { pool: opts.pool, crypto: opts.vaultCrypto, access: toolAccess });
  await app.register(whiteboardRoutes, { pool: opts.pool, access: toolAccess });
  await app.register(stockRoutes, { pool: opts.pool });
  await app.register(transponderRoutes, { pool: opts.pool });
  await app.register(stockPeopleRoutes, { pool: opts.pool, kc: opts.kc ?? null, portalUrl: opts.portalUrl ?? null });
  await app.register(onboardingRoutes, { pool: opts.pool });
  await app.register(offboardingRoutes, { pool: opts.pool, kc: opts.kc ?? null, pages: pageAccess });
  await app.register(userRoutes, { pool: opts.pool, kc: opts.kc ?? null, werkbankRoles: [opts.auth.requiredRole, opts.auth.uhdRole ?? '', opts.auth.leadRole ?? '', opts.auth.externRole ?? ''], bastion: opts.bastion ?? null, bastionRoles });
  const hardening = opts.hardening ?? { reportFile: '/host-report/report.json', appChecks: [] };
  const liveChecks = createLiveChecks({ pool: opts.pool, kc: opts.kc ?? null, wbRoles: [opts.auth.requiredRole, opts.auth.uhdRole ?? '', opts.auth.leadRole ?? '', opts.auth.externRole ?? ''].filter(Boolean), auditKey: !!opts.auditKey });
  await app.register(hardeningRoutes, { ...hardening, liveChecks });
  await app.register(homeRoutes, { pool: opts.pool, ...hardening, access: toolAccess, pages: pageAccess });
  await app.register(linkRoutes, { pool: opts.pool });
  await app.register(publicStatusRoutes, { pool: opts.pool, title: opts.publicStatus?.title ?? 'IT-Systemstatus', enabled: !!opts.publicStatus });
  await app.register(notificationRoutes, { pool: opts.pool, pages: pageAccess });
  await app.register(taskRoutes, { pool: opts.pool, pages: pageAccess });
  await app.register(taskRecurrenceRoutes, { pool: opts.pool, pages: pageAccess });
  await app.register(meetingRoutes, { pool: opts.pool, pages: pageAccess });
  await app.register(teamCalendarRoutes, { pool: opts.pool });
  await app.register(maintenanceRoutes, { pool: opts.pool });
  await app.register(docRoutes, { pool: opts.pool, bundledDir: opts.bundledDocsDir ?? '/app/werkbank-docs' });
  await app.register(certRoutes, { pool: opts.pool });
  await app.register(hostProfileRoutes, { pool: opts.pool, pages: pageAccess, securityDays: opts.patches?.securityDays ?? 7, staleHours: opts.patches?.staleHours ?? 48 });
  await app.register(patchRoutes, { pool: opts.pool, ...(opts.patches ?? { strictIp: true, staleHours: 48, securityDays: 7 }) });
  await app.register(securityRoutes, { pool: opts.pool, strictIp: opts.patches?.strictIp ?? true, policy: opts.logins ?? DEFAULT_LOGIN_POLICY });
  await app.register(honeytokenRoutes, { pool: opts.pool });
  await app.register(accessReviewRoutes, { pool: opts.pool, kc: opts.kc ?? null, bastionGroup: opts.bastion?.group });
  await app.register(searchRoutes, { pool: opts.pool, pages: pageAccess, tools: toolAccess });
  await app.register(sshRoutes, { pool: opts.pool, crypto: opts.vaultCrypto, requireUnlock: opts.vaultLock?.required ?? true, publicOrigin: opts.publicOrigin,
    ...(opts.ssh ?? { gatewayToken: null, idleMinutes: 15, maxHours: 8, allowCidr: '' }) });
  await app.register(logserverRoutes, { pool: opts.pool, crypto: opts.vaultCrypto, publicOrigin: opts.publicOrigin, gatewayToken: opts.ssh?.gatewayToken ?? null,
    gatewayUrl: opts.ssh?.gatewayUrl ?? 'http://sshgw:3100', allowCidr: opts.ssh?.allowCidr ?? '' });
  await app.register(recordingRoutes, { pool: opts.pool, defaults: opts.recordings ?? { sshDays: 180, rdpDays: 180, maxMb: 20480, sshMaxHours: 8, rdpMaxHours: 8 } });
  await app.register(rdpRoutes, { pool: opts.pool, crypto: opts.vaultCrypto, requireUnlock: opts.vaultLock?.required ?? true, publicOrigin: opts.publicOrigin,
    ...(opts.rdp ?? { gatewayToken: null, idleMinutes: 15, maxHours: 8, allowCidr: '', security: 'nla', clipboard: 'both', keyboard: 'de-de-qwertz', recording: true, maxRecordingMb: 2000 }) });
  await app.register(tlsRoutes, { pool: opts.pool, hostname: tlsHost, dir: opts.tls?.dir ?? '/tls', proxyAddr: opts.tls?.proxyAddr ?? 'proxy:9443' });
  // Kopplung mit dem Service-Portal nur, wenn eingeschaltet (INTEGRATION_ENABLED=1)
  if (opts.auth.integration) await app.register(integrationRoutes, { pool: opts.pool, crypto: opts.vaultCrypto, targets: opts.deployTargets ?? [], rollout });

  app.setNotFoundHandler((_req, reply) => { reply.code(404).send({ error: 'not_found', message: 'Nicht gefunden' }); });
  return app;
}
