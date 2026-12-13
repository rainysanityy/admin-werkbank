import { buildApp } from './app.js';
import { remoteJwks } from './auth.js';
import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { startMonitorScheduler } from './monitorRunner.js';
import { loadVaultKeys } from './vault.js';
import { purgeShares } from './routes/shares.js';
import { baoOptionsFromEnv, createVaultCrypto } from './vaultCrypto.js';

const cfg = loadConfig();
const { env } = cfg;
const pool = createPool(cfg);
const vaultCrypto = createVaultCrypto(baoOptionsFromEnv(env), loadVaultKeys(env.VAULT_KEY_FILE));

const app = await buildApp({
  pool,
  vaultCrypto,
  vaultLock: { required: env.VAULT_REQUIRE_TOTP === 1, minutes: env.VAULT_UNLOCK_MINUTES },
  publicOrigin: env.PUBLIC_ORIGIN!,
  logLevel: env.LOG_LEVEL,
  rateLimitMax: env.RATE_LIMIT_MAX,
  auth: {
    issuer: env.OIDC_ISSUER!,
    audience: env.OIDC_AUDIENCE,
    allowedAzp: env.OIDC_ALLOWED_AZP,
    jwks: remoteJwks(env.OIDC_JWKS_URL!),
    requiredRole: env.WERKBANK_ROLE,
    uhdRole: env.WERKBANK_UHD_ROLE || undefined,
    requireMfa: env.REQUIRE_MFA === 1,
    integration: env.INTEGRATION_ENABLED === 1 ? { azp: env.INTEGRATION_CLIENT_ID, role: env.INTEGRATION_ROLE } : undefined,
  },
  deployTargets: env.CERT_DEPLOY_TARGETS.split(',').filter(Boolean),
});
vaultCrypto.status().then((st) => {
  if (!st.ready) app.log.warn({ vault: st }, 'vault not ready');
  else app.log.info({ backend: st.backend }, 'vault ready');
}).catch((err) => app.log.warn({ err }, 'vault status check failed'));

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

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  stopScheduler();
  clearInterval(retentionTimer);
  clearInterval(shareTimer);
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

if (env.REQUIRE_MFA !== 1) app.log.warn('REQUIRE_MFA=0 – Zugriff ohne zweiten Faktor möglich');

await app.listen({ host: '0.0.0.0', port: env.PORT });
