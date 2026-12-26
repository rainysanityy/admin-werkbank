/**
 * Live-Prüfungen für Einstellungen → Härtung: Keycloak-Realm (nur lesend) und Zustand der Anwendung in der Datenbank.
 * Ergebnis wird 5 Minuten zwischengespeichert, damit die Seite Keycloak nicht bei jedem Aufruf befragt.
 */
import type pg from 'pg';
import type { KeycloakAdmin } from './keycloakAdmin.js';
import { WERKBANK_GROUPS } from './keycloakAdmin.js';
import type { HardeningCheck } from './routes/hardening.js';

const K = 'Anmeldung (Keycloak)';
const A = 'Anwendung';

export function keycloakChecks(r: Record<string, unknown> | null, defaults: { defaultRoles: string[]; defaultGroups: string[] } | null, wbRoles: string[]): HardeningCheck[] {
  if (!r) return [{ section: K, title: 'Realm-Einstellungen', status: 'info', detail: 'nicht prüfbar – Client werkbank-admin-api braucht view-realm (install/keycloak-setup.sh erneut ausführen)' }];
  const out: HardeningCheck[] = [];
  const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? NaN));
  out.push(r['bruteForceProtected'] === true
    ? { section: K, title: 'Schutz gegen Kennwortraten', status: 'pass', detail: `Sperre nach ${num(r['failureFactor']) || '?'} Fehlversuchen` }
    : { section: K, title: 'Schutz gegen Kennwortraten', status: 'fail', detail: 'Brute-Force-Erkennung im Realm ausgeschaltet (Realm-Einstellungen → Sicherheit)' });
  const ssl = String(r['sslRequired'] ?? '');
  out.push({ section: K, title: 'HTTPS erzwungen', status: ssl === 'all' || ssl === 'external' ? 'pass' : 'fail', detail: `sslRequired=${ssl || '–'}` });
  const policy = String(r['passwordPolicy'] ?? '');
  const len = Number(/length\((\d+)\)/.exec(policy)?.[1] ?? 0);
  out.push({ section: K, title: 'Kennwortrichtlinie (Mindestlänge ≥ 12)', status: len >= 12 ? 'pass' : 'warn', detail: policy ? policy.replace(/ and /g, ', ') : 'keine Richtlinie gesetzt' });
  const at = num(r['accessTokenLifespan']);
  out.push({ section: K, title: 'Gültigkeit der Zugriffstokens', status: at > 0 && at <= 600 ? 'pass' : 'warn', detail: Number.isFinite(at) ? `${Math.round(at / 60)} Minuten (Soll: höchstens 10)` : 'unbekannt' });
  const idle = num(r['ssoSessionIdleTimeout']);
  out.push({ section: K, title: 'Abmeldung bei Inaktivität', status: idle > 0 && idle <= 3600 ? 'pass' : 'warn', detail: Number.isFinite(idle) ? `${Math.round(idle / 60)} Minuten (Soll: höchstens 60)` : 'unbekannt' });
  out.push({ section: K, title: 'Anmelde- und Admin-Ereignisse protokolliert', status: r['eventsEnabled'] === true && r['adminEventsEnabled'] === true ? 'pass' : 'warn',
    detail: `Anmeldeereignisse ${r['eventsEnabled'] === true ? 'an' : 'aus'}, Admin-Ereignisse ${r['adminEventsEnabled'] === true ? 'an' : 'aus'}` });
  out.push({ section: K, title: 'Refresh-Tokens nur einmal verwendbar', status: r['revokeRefreshToken'] === true ? 'pass' : 'skip',
    detail: r['revokeRefreshToken'] === true ? 'revokeRefreshToken an' : 'Nicht umgesetzt: Realm gehört zum Service-Portal, die Einstellung würde dort parallele Tabs abmelden. Kompensation: kurze Token-Laufzeit, Abmeldung bei Inaktivität.' });
  if (defaults) {
    const groups = Object.values(WERKBANK_GROUPS) as string[];
    const leak = [...defaults.defaultRoles.filter((x) => wbRoles.includes(x)), ...defaults.defaultGroups.filter((g) => groups.includes(g))];
    out.push({ section: K, title: 'Neue Konten erhalten keine Werkbank-Rechte', status: leak.length ? 'fail' : 'pass',
      detail: leak.length ? `Standardrollen/-gruppen enthalten: ${leak.join(', ')}` : `Selbstregistrierung ${r['registrationAllowed'] === true ? 'im Portal an' : 'aus'}; Standardrollen ohne Werkbank-Rollen` });
  }
  return out;
}

export function createLiveChecks(opts: { pool: pg.Pool; kc: KeycloakAdmin | null; wbRoles: string[]; auditKey: boolean }) {
  let cache: { at: number; checks: HardeningCheck[] } | null = null;
  return async (): Promise<HardeningCheck[]> => {
    if (cache && Date.now() - cache.at < 5 * 60_000) return cache.checks;
    const checks: HardeningCheck[] = [];
    if (opts.kc) {
      try {
        const [r, d] = await Promise.all([opts.kc.realmSecurity(), opts.kc.realmDefaults()]);
        checks.push(...keycloakChecks(r, d, opts.wbRoles));
      } catch {
        checks.push({ section: K, title: 'Realm-Einstellungen', status: 'warn', detail: 'Keycloak nicht erreichbar' });
      }
    } else {
      checks.push({ section: K, title: 'Realm-Einstellungen', status: 'info', detail: 'nicht prüfbar – Nutzerverwaltung (werkbank-admin-api) nicht eingerichtet' });
    }
    try {
      const cp = await opts.pool.query<{ ts: Date }>("SELECT ts FROM audit_anchor WHERE kind = 'checkpoint' ORDER BY id DESC LIMIT 1");
      const ageH = cp.rows[0] ? (Date.now() - cp.rows[0].ts.getTime()) / 3_600_000 : null;
      checks.push(!opts.auditKey
        ? { section: A, title: 'Letzter signierter Protokoll-Checkpoint', status: 'warn', detail: 'kein Audit-Schlüssel – keine Checkpoints' }
        : ageH === null ? { section: A, title: 'Letzter signierter Protokoll-Checkpoint', status: 'warn', detail: 'noch keiner – Protokoll → „Kette prüfen“' }
          : { section: A, title: 'Letzter signierter Protokoll-Checkpoint', status: ageH <= 26 ? 'pass' : 'warn', detail: `vor ${Math.round(ageH)} Stunden (täglich erwartet)` });
      const g = await opts.pool.query<{ role: string; pages: string }>(
        "SELECT role, string_agg(page || ':' || level, ', ' ORDER BY page) AS pages FROM page_grants GROUP BY role ORDER BY role");
      checks.push({ section: A, title: 'Seiten-Freigaben für Nicht-Admins', status: 'info',
        detail: g.rows.length ? g.rows.map((x) => `${x.role === 'uhd' ? 'UHD' : 'Abteilungsleiter'}: ${x.pages}`).join(' · ') : 'keine' });
    } catch { /* Datenbank-Fehler: Seite zeigt den Rest */ }
    cache = { at: Date.now(), checks };
    return checks;
  };
}
