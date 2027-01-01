import { PortalSites } from './portalSites.js';
import { buildApp } from './app.js';
import { BastionApps } from './bastion.js';
import { BastionRoles } from './bastionRoles.js';
import { remoteJwks } from './auth.js';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { startMonitorScheduler } from './monitorRunner.js';
import { loadVaultKeys } from './vault.js';
import { purgeShares } from './routes/shares.js';
import { expireTransfers } from './routes/vaultTransfers.js';
import { readFileSync } from 'node:fs';
import { KeycloakAdmin } from './keycloakAdmin.js';
import { readHardeningReport, type HardeningCheck } from './routes/hardening.js';
import { runNoticeJob } from './notify.js';
import { taskDueNotices } from './routes/tasks.js';
import { runRecurrences } from './routes/taskRecurrences.js';
import { PageAccess } from './pageAccess.js';
import { purgeWhiteboardTombstones } from './routes/whiteboard.js';
import { purgeTeamCalendar } from './routes/teamCalendar.js';
import { offboardingNotices, purgeOffboardings } from './routes/offboarding.js';
import { runRecordingRetention } from './routes/recordings.js';
import { parseDays, parseHours, purgeLoginEvents } from './routes/security.js';
import { honeytokenReminders, purgeHoneytokenHits } from './routes/honeytokens.js';
import { accessReviewNotice } from './routes/accessReviews.js';
import { loadAuditKey, verifyChain, writeCheckpoint } from './auditChain.js';
import { notify } from './notify.js';
import { loadBundledDocs, syncBundledDocs } from './bundledDocs.js';
import { baoOptionsFromEnv, createVaultCrypto } from './vaultCrypto.js';
import { TlsMirror } from './tlsMirror.js';

const cfg = loadConfig();
const { env } = cfg;
const pool = createPool(cfg);
const auditKey = loadAuditKey(env.AUDIT_KEY_FILE);
const vaultCrypto = createVaultCrypto(baoOptionsFromEnv(env), loadVaultKeys(env.VAULT_KEY_FILE));

// Nutzerverwaltung: nur mit Secret-Datei (Keycloak-Skript mit WERKBANK_USER_ADMIN=1)
const kcSecret = (() => { try { return readFileSync(env.KC_ADMIN_SECRET_FILE, 'utf8').trim(); } catch { return ''; } })();
const issuer = env.OIDC_ISSUER ?? '';
const m = /^(.*)\/realms\/([^/]+)\/?$/.exec(issuer);
const kc = kcSecret.length >= 16 && m
  ? new KeycloakAdmin({ baseUrl: env.KC_ADMIN_URL ?? m[1]!, realm: decodeURIComponent(m[2]!), clientId: env.KC_ADMIN_CLIENT_ID, clientSecret: kcSecret })
  : null;

// Service-Portal für den Zertifikats-Push: ausdrücklich gesetzt oder Ursprung des Keycloak-Issuers (Portal stellt Keycloak bereit)
const portalUrl = (() => { try { return env.CERT_PORTAL_URL ?? (issuer ? new URL(issuer).origin : null); } catch { return null; } })();
// Links auf Tickets im Portal (Lager → Ticket): nur wenn das Portal bekannt ist
const portalLinkUrl = env.PORTAL_URL ?? env.CERT_PORTAL_URL ?? (env.INTEGRATION_ENABLED === 1 ? portalUrl : null);
// Dienststellen samt Ticketsystem anlegen: braucht beide Richtungen, das Portal schickt Änderungen über die Kopplung zurück
const portalSitesUrl = env.CERT_PORTAL_URL ?? env.PORTAL_URL ?? portalUrl;
const portalSites = env.INTEGRATION_ENABLED === 1 && kc && portalSitesUrl ? new PortalSites({ url: portalSitesUrl, token: () => kc.serviceToken() }) : null;

// Web-SSH: Gateway-Token (gemeinsames Docker-Secret mit dem Container sshgw); fehlt es, ist SSH aus
const sshGatewayToken = (() => { try { const t = readFileSync(env.SSH_GATEWAY_TOKEN_FILE, 'utf8').trim(); return t.length >= 32 ? t : null; } catch { return null; } })();
// Web-RDP: eigenes Gateway-Token (Container rdpgw); fehlt es, ist RDP aus
const rdpGatewayToken = (() => { try { const t = readFileSync(env.RDP_GATEWAY_TOKEN_FILE, 'utf8').trim(); return t.length >= 32 ? t : null; } catch { return null; } })();

// Prüfungen der Anwendungskonfiguration (erscheinen in der Härtungsübersicht neben dem Host-Bericht)
const A = 'Anwendung';
/** hardened_malloc im eigenen Prozess? (Image setzt LD_PRELOAD, siehe backend/Dockerfile) */
const ownHeapHardened = (() => { try { return readFileSync('/proc/self/maps', 'utf8').includes('libhardened_malloc'); } catch { return false; } })();
const appChecks: HardeningCheck[] = [
  { section: A, title: 'Zweiter Faktor für die Anmeldung', status: env.REQUIRE_MFA === 1 ? 'pass' : 'fail', detail: env.REQUIRE_MFA === 1 ? 'REQUIRE_MFA=1' : 'REQUIRE_MFA=0 – Zugriff ohne zweiten Faktor möglich' },
  { section: A, title: 'Vault zusätzlich mit TOTP entsperren', status: env.VAULT_REQUIRE_TOTP === 1 ? 'pass' : 'warn', detail: env.VAULT_REQUIRE_TOTP === 1 ? `Entsperrung gilt ${env.VAULT_UNLOCK_MINUTES} Minuten` : 'VAULT_REQUIRE_TOTP=0' },
  { section: A, title: 'OpenBao über die Oberfläche entsperren', status: env.VAULT_WEB_UNSEAL === 0 ? 'info' : env.REQUIRE_MFA === 1 && env.VAULT_UNSEAL_DISTINCT === 1 ? 'pass' : 'warn',
    detail: env.VAULT_WEB_UNSEAL === 0 ? 'aus – nur scripts/openbao-unseal.sh' : env.REQUIRE_MFA !== 1 ? 'gesperrt, solange REQUIRE_MFA=0' : env.VAULT_UNSEAL_DISTINCT === 1 ? 'nur Admins mit 2FA, ein Teil je Konto und Vorgang, Teile werden weder gespeichert noch protokolliert' : 'VAULT_UNSEAL_DISTINCT=0 – ein Konto darf alle Teile eingeben (kein Vier-Augen-Prinzip)' },
  { section: A, title: 'OpenBao über die Oberfläche versiegeln', status: env.VAULT_WEB_SEAL === 0 ? 'info' : env.REQUIRE_MFA === 1 ? 'pass' : 'warn',
    detail: env.VAULT_WEB_SEAL === 0 ? 'aus – nur auf dem Server (bao operator seal mit Quorum-Token)' : env.REQUIRE_MFA !== 1 ? 'gesperrt, solange REQUIRE_MFA=0' : 'nur Admins mit 2FA und frischem Vault-Code; Protokoll und Glocke an alle Admins. OpenBao-Recht: scripts/openbao-seal-recht.sh' },
  { section: A, title: 'Vault-Schlüssel in OpenBao (Transit)', status: env.BAO_ADDR ? 'pass' : 'warn', detail: env.BAO_ADDR ? 'Schlüssel verlassen OpenBao nicht' : 'nur lokale Schlüsseldatei (Fallback)' },
  { section: A, title: 'Datenbankverbindung verschlüsselt', status: env.DB_SSLMODE === 'verify-full' ? 'pass' : env.DB_SSLMODE === 'require' ? 'warn' : 'skip', detail: env.DB_SSLMODE === 'disable' ? 'Nicht umgesetzt: Backend und Datenbank sprechen nur über das interne Container-Netz ohne Host-Port (internal: true); die Daten verlassen den Server nicht. Bei externer Datenbank DB_SSLMODE=verify-full setzen.' : `DB_SSLMODE=${env.DB_SSLMODE}` },
  { section: A, title: 'Protokoll: Hashkette mit signierten Checkpoints', status: auditKey ? 'pass' : 'warn', detail: auditKey ? `HMAC-SHA256, Schlüssel ${auditKey.id} außerhalb der Datenbank; tägliche Prüfung` : 'Hashkette aktiv, aber ohne Schlüssel (secrets/werkbank_audit_key) keine signierten Checkpoints' },
  { section: A, title: 'Nutzerverwaltung (Keycloak-Admin-API)', status: kc ? 'pass' : 'info', detail: kc ? `Client ${env.KC_ADMIN_CLIENT_ID} mit minimalen Rechten` : 'nicht eingerichtet' },
  { section: A, title: 'Kopplung mit dem Service-Portal', status: 'info', detail: env.INTEGRATION_ENABLED === 1 ? `an (Dienstkonto ${env.INTEGRATION_CLIENT_ID}, nur /api/integration/)` : 'aus' },
  { section: A, title: 'Zertifikate aus dem Vault ausrollen', status: 'info', detail: `${env.CERT_AUTO_ROLLOUT === 1 ? 'automatisch bei passendem Hostnamen' : 'nur nach Zuweisung'}; Werkbank selbst${env.CERT_PORTAL_PUSH === 1 && kc && portalUrl ? `, Service-Portal per Push (${portalUrl})` : ''}; Prüfung per TLS-Handshake, sonst Zurückrollen. Privater Schlüssel verlässt das Backend nur per TLS an das Ziel.` },
  { section: A, title: 'hardened_malloc: Werkbank-Backend', status: ownHeapHardened ? 'pass' : 'fail', detail: ownHeapHardened ? 'Heap-Härtung im Backend-Prozess aktiv (LD_PRELOAD aus dem Image)' : 'Backend läuft ohne hardened_malloc – Image neu bauen (sudo ./install.sh --update)' },
  { section: A, title: 'Container-Basis: Prozesse ohne Root, Dateisystem nur lesend', status: 'pass', detail: 'ReadOnly, alle Capabilities entzogen, NoNewPrivileges, eigene Nutzer-IDs (rootless Podman, Quadlet-Units aus docker-compose.yml)' },
  { section: A, title: 'Web Application Firewall (WAF)', status: 'skip', detail: 'Nicht umgesetzt: kleine, nur intern erreichbare Anwendung. Kompensation: strikte Eingabeprüfung (zod) an jeder Schnittstelle, CSP ohne Inline-Skripte, Rate-Limits in nginx und Backend, Default-Deny-Rollenprüfung. Bei Veröffentlichung ins Internet WAF vorschalten.' },
  { section: A, title: 'Signaturprüfung der Container-Images', status: 'skip', detail: 'Nicht umgesetzt: Eigene Images werden lokal aus dem Repository gebaut; Basis- und Fremd-Images (Node, nginx, PostgreSQL, OpenBao) kommen mit fester Version aus den offiziellen Quellen. Docker Hub/Quay bieten dafür keine einheitliche Signaturprüfung (Podman-policy.json mit sigstore nur für signierte Quellen); Kompensation: feste Versionen, Update nur bewusst per Release.' },
  { section: A, title: 'Web-SSH: Sitzungsaufzeichnung und Schlüssel aus dem Vault', status: sshGatewayToken ? 'pass' : 'info',
    detail: sshGatewayToken ? `an – nur Admins, Vault-TOTP nötig, Host-Schlüssel fest, Aufzeichnung verschlüsselt (Aufbewahrung unter Sicherheit → SSH-Sitzungen), Leerlauf ${env.SSH_IDLE_MINUTES} min, höchstens ${env.SSH_MAX_HOURS} h${env.SSH_ALLOW_CIDR ? `, nur ${env.SSH_ALLOW_CIDR}` : ''}` : 'aus (kein Gateway-Token)' },
  { section: A, title: 'Web-RDP: Zertifikat fest, Zugangsdaten aus dem Vault, Aufzeichnung', status: !rdpGatewayToken ? 'info' : env.RDP_SECURITY === 'tls' || env.RDP_RECORDING === 0 ? 'warn' : 'pass',
    detail: rdpGatewayToken ? `an – nur Admins, Vault-TOTP nötig, ${env.RDP_SECURITY === 'tls' ? 'nur TLS ohne NLA (RDP_SECURITY=tls)' : 'NLA + TLS'}, RDP-Zertifikat gepinnt, ${env.RDP_RECORDING === 1 ? `Aufzeichnung verschlüsselt (Aufbewahrung unter Sicherheit → RDP-Sitzungen)` : 'OHNE Aufzeichnung (RDP_RECORDING=0)'}, keine Laufwerke/Drucker/Dateiübertragung, Zwischenablage ${env.RDP_CLIPBOARD}, Leerlauf ${env.RDP_IDLE_MINUTES} min, höchstens ${env.RDP_MAX_HOURS} h${env.RDP_ALLOW_CIDR ? `, nur ${env.RDP_ALLOW_CIDR}` : ''}` : 'aus (kein Gateway-Token)' },
  { section: A, title: 'Patch-Agenten nur von der Server-IP', status: env.PATCH_STRICT_IP === 1 ? 'pass' : 'warn', detail: env.PATCH_STRICT_IP === 1 ? 'Meldung nur von der im Inventar hinterlegten IP, Token je Server' : 'PATCH_STRICT_IP=0 – Token allein genügt' },
  { section: A, title: 'Öffentliche Statusseite', status: 'info', detail: env.PUBLIC_STATUS_ENABLED === 1 ? 'an – nur Monitore mit öffentlichem Namen, ohne Ziele und Meldungen' : 'aus' },
];
const recordingDefaults = { sshDays: env.SSH_RECORDING_DAYS, rdpDays: env.RDP_RECORDING_DAYS, maxMb: env.RECORDING_MAX_MB,
  sshMaxHours: env.SSH_MAX_HOURS, rdpMaxHours: env.RDP_MAX_HOURS };
const hardening = { reportFile: env.SECURITY_REPORT_FILE, appChecks };

const bastion = env.BASTION_URL ? new BastionApps({ url: env.BASTION_URL, group: env.BASTION_GROUP }) : null;
const bastionRoles = kc && bastion ? new BastionRoles(pool, kc, bastion) : null;
const app = await buildApp({
  pool,
  kc,
  auditKey,
  vaultCrypto,
  patches: { strictIp: env.PATCH_STRICT_IP === 1, staleHours: env.PATCH_STALE_HOURS, securityDays: env.PATCH_SECURITY_DAYS },
  logins: { failBurst: env.LOGIN_FAIL_BURST, failWindowMin: env.LOGIN_FAIL_WINDOW_MIN, hours: parseHours(env.LOGIN_HOURS), days: parseDays(env.LOGIN_WORKDAYS),
    tz: env.LOGIN_TZ, retentionDays: env.LOGIN_EVENTS_DAYS },
  ssh: { gatewayToken: sshGatewayToken, idleMinutes: env.SSH_IDLE_MINUTES, maxHours: env.SSH_MAX_HOURS, allowCidr: env.SSH_ALLOW_CIDR, gatewayUrl: env.SSH_GATEWAY_URL },
  rdp: { gatewayToken: rdpGatewayToken, idleMinutes: env.RDP_IDLE_MINUTES, maxHours: env.RDP_MAX_HOURS, allowCidr: env.RDP_ALLOW_CIDR, security: env.RDP_SECURITY,
    clipboard: env.RDP_CLIPBOARD, keyboard: env.RDP_KEYBOARD, recording: env.RDP_RECORDING === 1, maxRecordingMb: env.RDP_MAX_RECORDING_MB },
  recordings: recordingDefaults,
  vaultLock: { required: env.VAULT_REQUIRE_TOTP === 1, minutes: env.VAULT_UNLOCK_MINUTES },
  passwordMaxDays: env.VAULT_PASSWORD_MAX_DAYS,
  vaultUnseal: { enabled: env.VAULT_WEB_UNSEAL === 1, distinct: env.VAULT_UNSEAL_DISTINCT === 1, sealEnabled: env.VAULT_WEB_SEAL === 1 },
  publicOrigin: env.PUBLIC_ORIGIN!,
  tls: { dir: env.TLS_DIR, proxyAddr: env.PROXY_TLS_ADDR },
  logLevel: env.LOG_LEVEL,
  rateLimitMax: env.RATE_LIMIT_MAX,
  auth: {
    issuer: env.OIDC_ISSUER!,
    audience: env.OIDC_AUDIENCE,
    allowedAzp: env.OIDC_ALLOWED_AZP,
    jwks: remoteJwks(env.OIDC_JWKS_URL!),
    requiredRole: env.WERKBANK_ROLE,
    uhdRole: env.WERKBANK_UHD_ROLE || undefined,
    leadRole: env.WERKBANK_LEAD_ROLE || undefined,
    externRole: env.WERKBANK_EXTERN_ROLE || undefined,
    requireMfa: env.REQUIRE_MFA === 1,
    integration: env.INTEGRATION_ENABLED === 1 ? { azp: env.INTEGRATION_CLIENT_ID, role: env.INTEGRATION_ROLE } : undefined,
  },
  portalUrl: portalLinkUrl,
  portalSites,
  bastion,
  bastionRoles,
  deployTargets: env.CERT_DEPLOY_TARGETS.split(',').filter(Boolean),
  certRollout: {
    auto: env.CERT_AUTO_ROLLOUT === 1,
    verifySeconds: env.CERT_VERIFY_SECONDS,
    // Push an das Portal mit dem Dienstkonto der Werkbank (werkbank-admin-api); ohne Client bleibt es bei der Abholung
    portal: env.CERT_PORTAL_PUSH === 1 && kc && portalUrl ? { url: portalUrl, token: () => kc.serviceToken() } : null,
  },
  hardening,
  bundledDocsDir: env.BUNDLED_DOCS_DIR,
  publicStatus: env.PUBLIC_STATUS_ENABLED === 1 ? { title: env.PUBLIC_STATUS_TITLE } : null,
});
vaultCrypto.status().then((st) => {
  if (!st.ready) app.log.warn({ vault: st }, 'vault not ready');
  else app.log.info({ backend: st.backend }, 'vault ready');
}).catch((err) => app.log.warn({ err }, 'vault status check failed'));

// Bastion-Cluster: hochgeladenes Zertifikat zwischen Volume und Datenbank abgleichen (alle 30 s)
const tlsMirror = env.HA_TLS_SPIEGEL === 1 ? new TlsMirror({ pool, dir: env.TLS_DIR, vault: vaultCrypto, log: app.log }) : null;
const tlsMirrorTimer = tlsMirror ? setInterval(() => void tlsMirror.sync(), 30_000) : null;
tlsMirrorTimer?.unref();
if (tlsMirror) setTimeout(() => void tlsMirror.sync(), 5_000).unref();

// Uptime-Prüfungen
const stopScheduler = env.MONITOR_SCHEDULER ? startMonitorScheduler(pool, app.log, env.MONITOR_CONCURRENCY) : () => undefined;

// Täglich: Aufbewahrung (Prüfergebnisse, Audit-Log)
async function runRetention(): Promise<void> {
  try {
    const { rows } = await pool.query('SELECT * FROM apply_retention($1, $2)', [env.RETENTION_CHECK_DAYS, env.RETENTION_AUDIT_DAYS]);
    await pool.query(`INSERT INTO audit_log (action, entity_type, entity_id, details) VALUES ('system.retention','system','retention',$1)`,
      [JSON.stringify(rows[0] ?? {})]);
    app.log.info({ retention: rows[0] }, 'retention job finished');
  } catch (err) {
    app.log.error({ err }, 'retention job failed');
  }
  await runAuditCheck();
  await purgeWhiteboardTombstones(pool).catch((err) => app.log.error({ err }, 'whiteboard purge failed'));
  await purgeTeamCalendar(pool).then((n) => { if (n) app.log.info({ teamCalendarDeleted: n }, 'team calendar retention'); })
    .catch((err) => app.log.error({ err }, 'team calendar retention failed'));
  await purgeOffboardings(pool).then((n) => { if (n) app.log.info({ offboardingsDeleted: n }, 'offboarding retention'); })
    .catch((err) => app.log.error({ err }, 'offboarding retention failed'));
  await pool.query('SELECT purge_transponder_events($1) AS n', [env.TRANSPONDER_HISTORY_DAYS])
    .then((r) => app.log.info({ transponderEventsDeleted: r.rows[0]?.n }, 'transponder history retention'))
    .catch((err) => app.log.error({ err }, 'transponder retention failed'));
}

// Täglich (nach der Aufbewahrung): Hashkette prüfen; intakt → signierter Checkpoint, Kopf ins Log (externe Kopie
// über journald/Log-Server); gebrochen → Glocke für alle Admins
async function runAuditCheck(): Promise<void> {
  try {
    const r = await verifyChain(pool, auditKey);
    if (r.ok) {
      const cp = await writeCheckpoint(pool, auditKey);
      app.log.info({ auditChain: { entries: r.entries, head: r.head, checkpoint: cp } }, 'audit chain verified');
    } else {
      app.log.error({ auditChain: { entries: r.entries, problems: r.problems.slice(0, 5) } }, 'AUDIT CHAIN BROKEN');
      await notify(pool, { audience: 'admin', kind: 'audit.chain', severity: 'error', title: 'Protokoll: Hashkette nicht intakt',
        body: r.problems[0]?.text ?? '', link: '/protokoll', dedupeKey: `audit-chain:${new Date().toISOString().slice(0, 10)}` });
    }
  } catch (err) {
    app.log.error({ err }, 'audit chain check failed');
  }
}
const retentionTimer = setInterval(runRetention, 24 * 60 * 60 * 1000);
retentionTimer.unref();
setTimeout(runRetention, 60_000).unref();

// Stündlich: abgelaufene Bereitstellungen – verschlüsselte Datei sofort löschen
const shareTimer = setInterval(() => {
  purgeShares(pool).then((r) => { if (r.purged || r.deleted) app.log.info({ shares: r }, 'share purge finished'); })
    .catch((err) => app.log.error({ err }, 'share purge failed'));
}, 60 * 60 * 1000);
shareTimer.unref();

// Jede Minute: Übergaben zwischen Dienststellen nach Ablauf der Frist löschen
const transferTimer = setInterval(() => {
  expireTransfers(pool).then((r) => { if (r.expired || r.deleted) app.log.info({ transfers: r }, 'vault transfers expired'); })
    .catch((err) => app.log.error({ err }, 'vault transfer expiry failed'));
}, 60 * 1000);
transferTimer.unref();

// Alle fünf Minuten: Rollenfreigaben der Infrastruktur mit den Keycloak-Gruppen abgleichen (neue Mitglieder, Nachholen nach Ausfall)
const runBastionRoles = () => bastionRoles?.sync()
  .then((r) => { if (r.added || r.removed || r.failed) app.log.info({ bastionRoles: r }, 'infrastructure role sync finished'); })
  .catch((err) => app.log.warn({ err }, 'infrastructure role sync failed'));
const bastionRolesTimer = bastionRoles ? setInterval(runBastionRoles, 5 * 60 * 1000) : null;
bastionRolesTimer?.unref();
if (bastionRoles) setTimeout(runBastionRoles, 20_000).unref();

const recurrencePages = new PageAccess(pool);

// Stündlich: Hinweise für die Glocke (Zertifikate, Lager, Härtung) und Aufräumen nach 90 Tagen
const runNotices = () => runNoticeJob(pool, { hardening: () => readHardeningReport(env.SECURITY_REPORT_FILE),
  patches: { securityDays: env.PATCH_SECURITY_DAYS, staleHours: env.PATCH_STALE_HOURS } })
  .then(() => runRecordingRetention(pool, recordingDefaults))
  .then((r) => { if (r.ageSsh || r.ageRdp || r.capSsh || r.capRdp) app.log.info({ recordings: r }, 'recording retention finished'); })
  // wiederkehrende Aufgaben vor den Fälligkeitshinweisen anlegen (heute fällige erscheinen sofort in der Glocke)
  .then(() => runRecurrences(pool, recurrencePages))
  .then((r) => { if (r.created || r.skipped) app.log.info({ recurrences: r }, 'recurring tasks created'); })
  .then(() => taskDueNotices(pool))
  .then(() => offboardingNotices(pool))
  .then(() => purgeLoginEvents(pool, env.LOGIN_EVENTS_DAYS))
  .then(() => purgeHoneytokenHits(pool))
  .then(() => honeytokenReminders(pool))
  .then(() => accessReviewNotice(pool))
  .catch((err) => app.log.error({ err }, 'notice job failed'));
const noticeTimer = setInterval(runNotices, 60 * 60 * 1000);
noticeTimer.unref();
setTimeout(runNotices, 90_000).unref();

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  stopScheduler();
  clearInterval(retentionTimer);
  clearInterval(shareTimer);
  clearInterval(transferTimer);
  clearInterval(noticeTimer);
  if (bastionRolesTimer) clearInterval(bastionRolesTimer);
  if (tlsMirrorTimer) clearInterval(tlsMirrorTimer);
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

if (env.REQUIRE_MFA !== 1) app.log.warn('REQUIRE_MFA=0 – Zugriff ohne zweiten Faktor möglich');

// Mitgelieferte Doku (Konzepte, Handbuch, Installationsanleitung) im Ordner „Werkbank-Dokumentation“ aktuell halten
try {
  const r = await syncBundledDocs(pool, loadBundledDocs(env.BUNDLED_DOCS_DIR));
  app.log.info({ created: r.created, updated: r.updated, unchanged: r.unchanged }, 'bundled docs synced');
} catch (err) {
  app.log.error({ err }, 'bundled docs sync failed');
}

await app.listen({ host: '0.0.0.0', port: env.PORT });
