import { readFileSync } from 'node:fs';
import { z } from 'zod';

/**
 * Zentrale, validierte Konfiguration. Die Anwendung startet nicht, wenn
 * Pflichtwerte fehlen oder ungültig sind (Fail-Secure).
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  PORT: z.coerce.number().int().min(1024).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  PUBLIC_ORIGIN: z.string().url().optional(),
  OIDC_ISSUER: z.string().url().optional(),
  OIDC_JWKS_URL: z.string().url().optional(),
  OIDC_AUDIENCE: z.string().min(1).default('werkbank-api'),
  OIDC_ALLOWED_AZP: z.string().min(1).default('werkbank-frontend'),
  // Realm-Rolle, die den Zugang zur Werkbank gewährt (alle anderen Konten: 403)
  WERKBANK_ROLE: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).default('werkbank-admin'),
  // User-Help-Desk: nur Lager. Leer lassen, um die Rolle abzuschalten.
  WERKBANK_UHD_ROLE: z.string().regex(/^[A-Za-z0-9._-]{0,64}$/).default('werkbank-uhd'),
  WERKBANK_LEAD_ROLE: z.string().regex(/^[A-Za-z0-9._-]{0,64}$/).default('werkbank-abteilungsleiter'),
  WERKBANK_EXTERN_ROLE: z.string().regex(/^[A-Za-z0-9._-]{0,64}$/).default('werkbank-extern'),
  // Bastion (Repo vcenter-bastion) für vCenter, Backup- und Proxy-Oberflächen: Startseite des Bastions (leer = aus).
  // Recht je Oberfläche = Keycloak-Gruppe BASTION_GROUP/<name>, vergeben unter Einstellungen → Nutzer; die Liste der
  // Oberflächen liest die Werkbank aus BASTION_URL/apps.json.
  BASTION_URL: z.union([z.literal(''), z.string().url().regex(/^https:\/\//, 'BASTION_URL muss mit https:// beginnen')]).default(''),
  BASTION_GROUP: z.string().regex(/^\/[A-Za-z0-9._ -]{1,64}$/).default('/Bastion'),
  // Nutzerverwaltung über die Keycloak-Admin-API (vertraulicher Client werkbank-admin-api). Ohne Secret-Datei: aus.
  KC_ADMIN_URL: z.string().url().optional(),        // z. B. https://portal.example.local/auth (Standard: aus OIDC_ISSUER)
  KC_ADMIN_CLIENT_ID: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).default('werkbank-admin-api'),
  KC_ADMIN_SECRET_FILE: z.string().min(1).default('/run/secrets/werkbank_kc_admin_secret'),
  // Kopplung mit dem Service-Portal (Lagerstand, Ausbuchen per Ticket, Zertifikate abholen). Standard: aus.
  INTEGRATION_ENABLED: z.coerce.number().int().min(0).max(1).default(0),
  INTEGRATION_CLIENT_ID: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).default('servicerequest-werkbank'),
  INTEGRATION_ROLE: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).default('werkbank-integration'),
  // Adresse des Service-Portals für Links auf Tickets im Lager (Standard: CERT_PORTAL_URL, sonst bei eingeschalteter Kopplung Ursprung von OIDC_ISSUER)
  PORTAL_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().startsWith('https://').optional()),
  // Ziele, an die Zertifikate automatisch ausgerollt werden dürfen (kommagetrennt)
  CERT_DEPLOY_TARGETS: z.string().regex(/^[a-z0-9-]{0,40}(,[a-z0-9-]{1,40})*$/).default('portal'),
  // Zertifikate aus dem Vault selbst ausrollen: neues Zertifikat → passendes Ziel (Hostname) → ausrollen (1 = an)
  CERT_AUTO_ROLLOUT: z.coerce.number().int().min(0).max(1).default(1),
  // Push an das Service-Portal (1 = an; braucht den Client werkbank-admin-api und im Portal WERKBANK_PUSH_CLIENT_ID)
  CERT_PORTAL_PUSH: z.coerce.number().int().min(0).max(1).default(1),
  // Adresse des Portals für den Push (Standard: Ursprung von OIDC_ISSUER, das Portal stellt auch Keycloak bereit)
  CERT_PORTAL_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().startsWith('https://').optional()),
  // So lange wird nach dem Ausrollen auf das neue Zertifikat am Ziel gewartet (TLS-Handshake), sonst Zurückrollen
  CERT_VERIFY_SECONDS: z.coerce.number().int().min(10).max(900).default(120),
  // Bericht der Server-Prüfung (Host-Timer, fedora-hardening/scripts/install-security-report.sh), read-only eingebunden
  /** Mitgelieferte Doku (docs/src/*.md, pdf/) im Image; fehlt der Ordner, wird nichts eingespielt */
  BUNDLED_DOCS_DIR: z.string().min(1).default('/app/werkbank-docs'),
  SECURITY_REPORT_FILE: z.string().min(1).default('/host-report/report.json'),
  /** Ablage für das per Oberfläche hochgeladene TLS-Zertifikat (Volume „tls“, der Proxy liest mit) */
  TLS_DIR: z.string().min(1).default('/tls'),
  PROXY_TLS_ADDR: z.string().regex(/^[a-z0-9.-]+:\d{2,5}$/).default('proxy:9443'),
  // Öffentliche Statusseite (/status): 1 = an. Es erscheinen nur Monitore mit öffentlichem Namen.
  PUBLIC_STATUS_ENABLED: z.coerce.number().int().min(0).max(1).default(1),
  PUBLIC_STATUS_TITLE: z.string().min(1).max(80).default('Systemstatus'),
  // 1 = Zugriff nur mit zweitem Faktor (Claim amr enthält otp/hwk/swk). 0 nur für Tests/Übergang.
  REQUIRE_MFA: z.coerce.number().int().min(0).max(1).default(1),
  DB_HOST: z.string().min(1).default('db'),
  DB_PORT: z.coerce.number().int().default(5432),
  DB_NAME: z.string().min(1).default('werkbank'),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().optional(),
  DB_PASSWORD_FILE: z.string().optional(),
  DB_SSLMODE: z.enum(['disable', 'require', 'verify-full']).default('disable'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(15),
  RATE_LIMIT_MAX: z.coerce.number().int().min(10).max(10000).default(300),
  MIGRATIONS_DIR: z.string().default('/app/migrations'),
  // Uptime: wie viele Prüfungen gleichzeitig laufen, wie lange Einzelergebnisse aufbewahrt werden
  MONITOR_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
  RETENTION_CHECK_DAYS: z.coerce.number().int().min(7).max(3650).default(90),
  RETENTION_AUDIT_DAYS: z.coerce.number().int().min(30).default(365),
  // Verlauf der Türtransponder (Ausgaben, Rückgaben) – Datenschutzkonzept
  TRANSPONDER_HISTORY_DAYS: z.coerce.number().int().min(365).max(3650).default(1095),
  // 0 = Scheduler aus (z. B. für eine zweite Instanz)
  MONITOR_SCHEDULER: z.coerce.number().int().min(0).max(1).default(1),
  // Bastion-Cluster: hochgeladenes TLS-Zertifikat verschlüsselt in der Datenbank spiegeln (docker-compose.ha.yml)
  HA_TLS_SPIEGEL: z.coerce.number().int().min(0).max(1).default(0),
  HA_ROLLE: z.string().max(20).optional(),
  // Vault: Schlüsseldatei (Docker-Secret). Fehlt sie, ist der Vault abgeschaltet.
  VAULT_KEY_FILE: z.string().min(1).default('/run/secrets/werkbank_vault_keys'),
  AUDIT_KEY_FILE: z.string().min(1).default('/run/secrets/werkbank_audit_key'),
  // Vault zusätzlich mit eigenem TOTP entsperren (1 = Pflicht) und wie lange die Entsperrung gilt
  VAULT_REQUIRE_TOTP: z.coerce.number().int().min(0).max(1).default(1),
  VAULT_UNLOCK_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
  // Vault-Hygiene: Kennwörter gelten nach so vielen Tagen ohne Änderung als alt
  VAULT_PASSWORD_MAX_DAYS: z.coerce.number().int().min(30).max(3650).default(180),
  // OpenBao nach Neustart über die Oberfläche entsperren (nur Admins mit 2FA) und je Konto nur ein Teil pro Vorgang
  VAULT_WEB_UNSEAL: z.coerce.number().int().min(0).max(1).default(1),
  VAULT_UNSEAL_DISTINCT: z.coerce.number().int().min(0).max(1).default(1),
  VAULT_WEB_SEAL: z.coerce.number().int().min(0).max(1).default(1),
  // OpenBao (Transit-Engine). Ist BAO_ADDR gesetzt, werden neue Einträge über OpenBao verschlüsselt.
  BAO_ADDR: z.string().url().optional(),
  BAO_CA_FILE: z.string().min(1).optional(),
  BAO_ROLE_ID_FILE: z.string().min(1).optional(),
  BAO_SECRET_ID_FILE: z.string().min(1).optional(),
  BAO_TRANSIT_MOUNT: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).default('transit'),
  BAO_TRANSIT_KEY: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).default('werkbank-tresor'),
  // Zugangsdaten aus der Einrichtung über die Oberfläche (Volume) und internes Netz für die AppRole-Bindung
  BAO_CRED_DIR: z.string().min(1).default('/var/lib/werkbank-bao'),
  BAO_SUBNET: z.string().regex(/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/).optional(),
  // Patch-Stand: Meldung nur von der im Inventar hinterlegten IP (1 = Pflicht), Fristen für Hinweise
  PATCH_STRICT_IP: z.coerce.number().int().min(0).max(1).default(0),
  PATCH_STALE_HOURS: z.coerce.number().int().min(2).max(720).default(48),
  PATCH_SECURITY_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  // Anmeldungen der Server (vom Agent): Glocke ab so vielen Fehlversuchen je Server im Zeitfenster, Arbeitszeit, Aufbewahrung
  LOGIN_FAIL_BURST: z.coerce.number().int().min(2).max(1000).default(10),
  LOGIN_FAIL_WINDOW_MIN: z.coerce.number().int().min(1).max(1440).default(15),
  LOGIN_HOURS: z.string().regex(/^\d{1,2}-\d{1,2}$/).default('06-20'),
  LOGIN_WORKDAYS: z.string().regex(/^[1-7](-[1-7])?(,[1-7](-[1-7])?)*$/).default('1-5'),
  LOGIN_TZ: z.string().regex(/^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/).default('Europe/Berlin'),
  LOGIN_EVENTS_DAYS: z.coerce.number().int().min(7).max(3650).default(180),
  // Web-SSH: Gateway-Token (Docker-Secret, gemeinsam mit dem Container sshgw). Ohne Datei: SSH aus.
  SSH_GATEWAY_TOKEN_FILE: z.string().min(1).default('/run/secrets/werkbank_sshgw_token'),
  /** Interne Adresse des SSH-Gateways (Abfragen an den Log-Server) */
  SSH_GATEWAY_URL: z.string().url().default('http://sshgw:3100'),
  SSH_IDLE_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
  SSH_MAX_HOURS: z.coerce.number().int().min(1).max(24).default(8),
  SSH_RECORDING_DAYS: z.coerce.number().int().min(7).max(3650).default(180),
  // Ziele nur aus diesen Netzen (kommagetrennte CIDR, leer = alle Server aus dem Inventar)
  SSH_ALLOW_CIDR: z.string().regex(/^[0-9a-fA-F:./,\s]*$/).default(''),
  // Web-RDP: Gateway-Token (Docker-Secret, gemeinsam mit dem Container rdpgw). Ohne Datei: RDP aus.
  RDP_GATEWAY_TOKEN_FILE: z.string().min(1).default('/run/secrets/werkbank_rdpgw_token'),
  RDP_IDLE_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
  RDP_MAX_HOURS: z.coerce.number().int().min(1).max(24).default(8),
  RDP_RECORDING: z.coerce.number().int().min(0).max(1).default(1),
  RDP_RECORDING_DAYS: z.coerce.number().int().min(7).max(3650).default(180),
  RDP_MAX_RECORDING_MB: z.coerce.number().int().min(50).max(20000).default(2000),
  RDP_ALLOW_CIDR: z.string().regex(/^[0-9a-fA-F:./,\s]*$/).default(''),
  // Speichergrenze aller SSH-/RDP-Aufzeichnungen in MB (0 = keine): darüber werden die ältesten zuerst gelöscht
  RECORDING_MAX_MB: z.coerce.number().int().min(0).max(10000000).default(20480),
  // nla = Anmeldung auf Netzwerkebene (Standard, BSI), tls = nur TLS (z. B. ältere Server), nla-ext = NLA mit Early User Auth
  RDP_SECURITY: z.enum(['nla', 'tls', 'nla-ext']).default('nla'),
  // Zwischenablage: both, to-server (nur in die Sitzung einfügen), from-server (nur herauskopieren), off
  RDP_CLIPBOARD: z.enum(['both', 'to-server', 'from-server', 'off']).default('both'),
  RDP_KEYBOARD: z.string().regex(/^[a-z]{2}-[a-z]{2}-[a-z]+$/).default('de-de-qwertz'),
});

export type Env = z.infer<typeof EnvSchema>;

function readSecret(env: Env): string {
  if (env.DB_PASSWORD_FILE) {
    return readFileSync(env.DB_PASSWORD_FILE, 'utf8').trim();
  }
  if (env.DB_PASSWORD) return env.DB_PASSWORD;
  throw new Error('DB_PASSWORD_FILE oder DB_PASSWORD muss gesetzt sein');
}

export interface AppConfig {
  env: Env;
  dbPassword: string;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env, requireOidc = true): AppConfig {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Ungültige Konfiguration: ${issues}`);
  }
  const env = parsed.data;
  if (requireOidc && (!env.OIDC_ISSUER || !env.OIDC_JWKS_URL || !env.PUBLIC_ORIGIN)) {
    throw new Error('OIDC_ISSUER, OIDC_JWKS_URL und PUBLIC_ORIGIN sind Pflichtwerte');
  }
  return { env, dbPassword: readSecret(env) };
}

export const APP_VERSION = '0.1.0';
