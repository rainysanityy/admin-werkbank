// =============================================================================
// Richtet die Werkbank im zentralen Keycloak ein (idempotent, Node ≥ 20, ohne Abhängigkeiten)
//
//  - Realm-Rolle "werkbank-admin" und Gruppe /Werkbank-Admins (Mitglieder = voller Zugang)
//  - Realm-Rolle "werkbank-uhd" und Gruppe /Werkbank-UHD (User-Help-Desk: Lager + freigegebene Werkzeuge; WERKBANK_UHD_ROLE= leer → aus)
//  - Realm-Rolle "werkbank-abteilungsleiter" und Gruppe /Werkbank-Abteilungsleiter (nur freigegebene Werkzeuge;
//    WERKBANK_LEAD_ROLE= leer → aus)
//  - Realm-Rolle "werkbank-extern" und Gruppe /Werkbank-Extern (Externe: nur einzeln freigegebene Werkzeuge;
//    WERKBANK_EXTERN_ROLE= leer → aus)
//  - Client "werkbank-api" (nur Audience, bearer-only)
//  - Client "werkbank-frontend" (public, Authorization Code + PKCE S256, nur https://WERKBANK_HOSTNAME)
//      mit Audience-Mapper (aud = werkbank-api) und AMR-Mapper (Claim "amr" = pwd/otp)
//
// Die Werkbank verlangt standardmäßig einen zweiten Faktor (REQUIRE_MFA=1, Claim amr enthält "otp").
// Mitglieder von /Werkbank-Admins müssen also TOTP eingerichtet haben.
//
// Aufruf (üblich über install/keycloak-setup.sh vom Werkbank-Server aus):
//   KC_URL=https://login.example.local/auth KC_ADMIN_USER=… KC_ADMIN_PASSWORD=… \
//   WERKBANK_HOSTNAME=werkbank.example.local node scripts/keycloak-client.mjs
// Optional: KC_REALM (Standard itportal), KC_ADMIN_OTP (Einmalcode, falls der Master-Admin TOTP hat),
//           ADD_USER=<Anmeldename> (Konto in die Gruppe aufnehmen),
//           WERKBANK_USER_ADMIN=1 (Client für die Nutzerverwaltung), INTEGRATION=1 (Dienstkonto für die Portal-Kopplung)
// =============================================================================
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
const env = (k, d) => process.env[k] ?? d;
const KC = env('KC_URL', 'http://127.0.0.1:8080/auth').replace(/\/$/, '');
const REALM = env('KC_REALM', 'itportal');
const HOST = env('WERKBANK_HOSTNAME', '').trim();
const ROLE = env('WERKBANK_ROLE', 'werkbank-admin');
const UHD_ROLE = env('WERKBANK_UHD_ROLE', 'werkbank-uhd').trim();
const LEAD_ROLE = env('WERKBANK_LEAD_ROLE', 'werkbank-abteilungsleiter').trim();
const EXTERN_ROLE = env('WERKBANK_EXTERN_ROLE', 'werkbank-extern').trim();
const A = `${KC}/admin/realms/${encodeURIComponent(REALM)}`;
const log = (m) => console.log(m);
const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };

if (!env('KC_ADMIN_USER') || !env('KC_ADMIN_PASSWORD')) die('KC_ADMIN_USER und KC_ADMIN_PASSWORD fehlen.');
if (!/^[a-z0-9.-]+$/i.test(HOST)) die('WERKBANK_HOSTNAME fehlt oder ist ungültig.');
const origin = `https://${HOST}`;

const tr = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'password', client_id: 'admin-cli', username: env('KC_ADMIN_USER'), password: env('KC_ADMIN_PASSWORD'),
    // Master-Admins mit TOTP: aktueller Einmalcode (Keycloak liest je nach Version "otp" oder "totp")
    ...(env('KC_ADMIN_OTP') ? { otp: env('KC_ADMIN_OTP'), totp: env('KC_ADMIN_OTP') } : {}),
  }),
});
if (tr.status === 403) die('Anmeldung am Master-Realm abgelehnt (HTTP 403) – /auth/realms/master ist am Keycloak auf bestimmte Netze beschränkt. IP dieses Servers dort freigeben: KC_ADMIN_CIDR auf den Keycloak-Knoten (Keycloak im Portal: ADMIN_ALLOW_CIDR).');
if (!tr.ok) die(`Anmeldung am Master-Realm fehlgeschlagen (HTTP ${tr.status})${env('KC_ADMIN_OTP') ? '' : ' – hat das Admin-Konto TOTP? Dann KC_ADMIN_OTP setzen.'}`);
const TOKEN = (await tr.json()).access_token;

async function api(method, path, body, allow404 = false) {
  const r = await fetch(`${A}${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (allow404 && r.status === 404) return null;
  if (!r.ok) die(`${method} ${path} → HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// Rollen und Gruppen: Admins (alles) und User-Help-Desk (nur Lager)
async function roleWithGroup(roleName, description, groupName) {
  if (!(await api('GET', `/roles/${encodeURIComponent(roleName)}`, undefined, true))) {
    await api('POST', '/roles', { name: roleName, description });
    log(`✓ Realm-Rolle ${roleName} angelegt`);
  } else log(`• Realm-Rolle ${roleName} vorhanden`);
  const role = await api('GET', `/roles/${encodeURIComponent(roleName)}`);
  let group = await api('GET', `/group-by-path/${groupName}`, undefined, true);
  if (!group) {
    await api('POST', '/groups', { name: groupName });
    group = await api('GET', `/group-by-path/${groupName}`);
    log(`✓ Gruppe /${groupName} angelegt`);
  }
  const groupRoles = await api('GET', `/groups/${group.id}/role-mappings/realm`);
  if (!groupRoles.some((r) => r.name === roleName)) await api('POST', `/groups/${group.id}/role-mappings/realm`, [role]);
  log(`✓ Gruppe /${groupName} hat Rolle ${roleName}`);
  return group;
}
const group = await roleWithGroup(ROLE, 'Zugang zur Admin-Werkbank (voll)', 'Werkbank-Admins');
if (UHD_ROLE) await roleWithGroup(UHD_ROLE, 'Admin-Werkbank: User-Help-Desk (Lager, freigegebene Werkzeuge)', 'Werkbank-UHD');
if (LEAD_ROLE) await roleWithGroup(LEAD_ROLE, 'Admin-Werkbank: Abteilungsleiter (freigegebene Werkzeuge)', 'Werkbank-Abteilungsleiter');
if (EXTERN_ROLE) await roleWithGroup(EXTERN_ROLE, 'Admin-Werkbank: Externe (einzeln freigegebene Werkzeuge)', 'Werkbank-Extern');

// Neue Konten (auch im Portal selbst registrierte) dürfen NICHTS in der Werkbank haben:
// Werkbank-Rollen raus aus den Standardrollen, Werkbank-Gruppen raus aus den Standardgruppen.
// Die Selbstregistrierung des Portals selbst bleibt unverändert.
{
  const realmRep = await api('GET', '');
  const defRole = realmRep.defaultRole?.name ?? `default-roles-${String(realmRep.realm).toLowerCase()}`;
  const wbRoles = [ROLE, UHD_ROLE, LEAD_ROLE, EXTERN_ROLE].filter(Boolean);
  const defs = await api('GET', `/roles/${encodeURIComponent(defRole)}/composites/realm`, undefined, true) ?? [];
  const bad = defs.filter((r) => wbRoles.includes(r.name));
  if (bad.length) {
    const dr = await api('GET', `/roles/${encodeURIComponent(defRole)}`);
    await api('DELETE', `/roles-by-id/${dr.id}/composites`, bad);
    log(`✓ aus den Standardrollen entfernt: ${bad.map((r) => r.name).join(', ')}`);
  }
  for (const g of await api('GET', '/default-groups')) {
    if (['/Werkbank-Admins', '/Werkbank-UHD', '/Werkbank-Abteilungsleiter', '/Werkbank-Extern'].includes(g.path)) {
      await api('DELETE', `/default-groups/${g.id}`);
      log(`✓ ${g.path} ist keine Standardgruppe mehr`);
    }
  }
  log(`✓ Neue Konten bekommen keinen Werkbank-Zugang (Selbstregistrierung im Realm: ${realmRep.registrationAllowed ? 'an – Sache des Portals' : 'aus'})`);
}

// API-Client (nur als Audience)
if (!(await api('GET', '/clients?clientId=werkbank-api')).length) {
  await api('POST', '/clients', { clientId: 'werkbank-api', name: 'Admin-Werkbank API', bearerOnly: true, publicClient: false,
    standardFlowEnabled: false, directAccessGrantsEnabled: false, serviceAccountsEnabled: false });
  log('✓ Client werkbank-api angelegt');
}

// SPA-Client
const spaDef = {
  clientId: 'werkbank-frontend', name: 'Admin-Werkbank', publicClient: true, protocol: 'openid-connect',
  standardFlowEnabled: true, implicitFlowEnabled: false, directAccessGrantsEnabled: false, serviceAccountsEnabled: false,
  frontchannelLogout: true, fullScopeAllowed: true,
  rootUrl: origin, baseUrl: '/', redirectUris: [`${origin}/*`], webOrigins: [origin],
  attributes: { 'pkce.code.challenge.method': 'S256', 'post.logout.redirect.uris': `${origin}/*` },
};
let [spa] = await api('GET', '/clients?clientId=werkbank-frontend');
if (!spa) {
  await api('POST', '/clients', spaDef);
  [spa] = await api('GET', '/clients?clientId=werkbank-frontend');
  log('✓ Client werkbank-frontend angelegt');
} else {
  await api('PUT', `/clients/${spa.id}`, { ...spa, ...spaDef, attributes: { ...(spa.attributes ?? {}), ...spaDef.attributes } });
  log(`✓ Client werkbank-frontend auf ${origin} abgeglichen`);
}
const mappers = await api('GET', `/clients/${spa.id}/protocol-mappers/models`);
if (!mappers.some((m) => m.name === 'audience-werkbank-api')) {
  await api('POST', `/clients/${spa.id}/protocol-mappers/models`, {
    name: 'audience-werkbank-api', protocol: 'openid-connect', protocolMapper: 'oidc-audience-mapper',
    config: { 'included.client.audience': 'werkbank-api', 'access.token.claim': 'true', 'id.token.claim': 'false' },
  });
  log('✓ Audience-Mapper (werkbank-api)');
}
if (!mappers.some((m) => m.name === 'amr')) {
  await api('POST', `/clients/${spa.id}/protocol-mappers/models`, {
    name: 'amr', protocol: 'openid-connect', protocolMapper: 'oidc-amr-mapper',
    config: { 'access.token.claim': 'true', 'id.token.claim': 'true', 'introspection.token.claim': 'true' },
  });
  log('✓ AMR-Mapper (Nachweis des zweiten Faktors im Token)');
}

// Der AMR-Mapper schreibt nur Werte, die an den Ausführungen des Login-Flows hinterlegt sind
// ("default.reference.value", gültig für "default.reference.maxAge" Sekunden). Ohne diese
// Konfiguration bleibt "amr" leer und die Werkbank meldet trotz eingerichtetem TOTP
// „Zweiter Faktor erforderlich“. Deshalb am Browser-Flow des Realms setzen (idempotent).
{
  const realmRep = await api('GET', '');
  const flowAlias = realmRep.browserFlow || 'browser';
  const maxAge = String(Math.max(3600, Number(realmRep.ssoSessionMaxLifespan) || 36000));
  const REF = {
    'auth-otp-form': 'otp', 'auth-conditional-otp-form': 'otp',
    'webauthn-authenticator': 'hwk', 'webauthn-authenticator-passwordless': 'hwk',
    'auth-username-password-form': 'pwd', 'auth-password-form': 'pwd',
  };
  const execs = await api('GET', `/authentication/flows/${encodeURIComponent(flowAlias)}/executions`);
  let n = 0;
  for (const e of execs) {
    const ref = REF[e.providerId];
    if (!ref) continue;
    const want = { 'default.reference.value': ref, 'default.reference.maxAge': maxAge };
    if (e.authenticationConfig) {
      const cfg = await api('GET', `/authentication/config/${e.authenticationConfig}`);
      if (cfg.config?.['default.reference.value'] === ref && cfg.config?.['default.reference.maxAge'] === maxAge) continue;
      await api('PUT', `/authentication/config/${e.authenticationConfig}`, { ...cfg, config: { ...(cfg.config ?? {}), ...want } });
    } else {
      await api('POST', `/authentication/executions/${e.id}/config`, { alias: `amr-${ref}-${e.id.slice(0, 8)}`, config: want });
    }
    n++;
  }
  log(n ? `✓ AMR-Werte an ${n} Schritt(en) des Login-Flows „${flowAlias}“ gesetzt (pwd/otp, gültig ${maxAge} s)`
        : `• AMR-Werte im Login-Flow „${flowAlias}“ vorhanden`);
}

// Vertraulicher Client mit Service-Account; Secret wird nach secrets/<datei> geschrieben (0600), nie ausgegeben
async function confidentialClient(clientId, name, secretFile) {
  let [c] = await api('GET', `/clients?clientId=${clientId}`);
  if (!c) {
    await api('POST', '/clients', { clientId, name, publicClient: false, protocol: 'openid-connect', standardFlowEnabled: false, implicitFlowEnabled: false,
      directAccessGrantsEnabled: false, serviceAccountsEnabled: true, fullScopeAllowed: false, clientAuthenticatorType: 'client-secret' });
    [c] = await api('GET', `/clients?clientId=${clientId}`);
    log(`✓ Client ${clientId} angelegt`);
  } else log(`• Client ${clientId} vorhanden`);
  const sec = await api('GET', `/clients/${c.id}/client-secret`);
  mkdirSync('secrets', { recursive: true, mode: 0o700 });
  // Wie init-secrets.sh: Datei lesbar für die (rootless) Container-UID, Schutz über secrets/ (0700).
  // Vorher löschen: der leere Platzhalter ist schreibgeschützt.
  rmSync(`secrets/${secretFile}`, { force: true });
  writeFileSync(`secrets/${secretFile}`, `${sec.value}\n`, { mode: 0o444 });
  log(`✓ Client-Secret nach secrets/${secretFile} geschrieben`);
  return { client: c, sa: await api('GET', `/clients/${c.id}/service-account-user`) };
}

// Nutzerverwaltung in der Werkbank (WERKBANK_USER_ADMIN=1): Service-Account mit Rechten aus realm-management
if (env('WERKBANK_USER_ADMIN', '0') === '1') {
  const { client, sa } = await confidentialClient('werkbank-admin-api', 'Admin-Werkbank Nutzerverwaltung', 'werkbank_kc_admin_secret');
  const [rm] = await api('GET', '/clients?clientId=realm-management');
  // view-realm nur lesend: Prüfung, was neue Konten automatisch bekommen (kein manage-realm)
  const wanted = ['query-users', 'view-users', 'query-groups', 'manage-users', 'view-realm'];
  const roles = (await api('GET', `/clients/${rm.id}/roles`)).filter((r) => wanted.includes(r.name)).map(({ id, name }) => ({ id, name }));
  await api('POST', `/users/${sa.id}/role-mappings/clients/${rm.id}`, roles);
  // fullScopeAllowed=false: ohne Scope-Mapping fehlen die Rollen im Token → Keycloak antwortet 403
  const scoped = new Set((await api('GET', `/clients/${client.id}/scope-mappings/clients/${rm.id}`)).map((r) => r.name));
  const missing = roles.filter((r) => !scoped.has(r.name));
  if (missing.length) await api('POST', `/clients/${client.id}/scope-mappings/clients/${rm.id}`, missing);
  log(`✓ werkbank-admin-api darf: ${wanted.join(', ')} (Rollen und Token-Scope)`);
  // Neuere Keycloak-Versionen (zentraler Cluster: 26.8) lassen die Admin-Schnittstelle nur mit dem Client-Scope
  // „kc-admin-api“ zu, sonst 401. Ältere Versionen kennen den Scope nicht – dann bleibt alles, wie es ist.
  const adminScope = (await api('GET', '/client-scopes')).find((c) => c.name === 'kc-admin-api');
  if (adminScope && !(await api('GET', `/clients/${client.id}/default-client-scopes`)).some((c) => c.id === adminScope.id)) {
    await api('PUT', `/clients/${client.id}/default-client-scopes/${adminScope.id}`);
    log('✓ werkbank-admin-api: Scope „kc-admin-api“ ergänzt (Zugriff auf die Admin-Schnittstelle)');
  }
}

// Kopplung mit dem Service-Portal (INTEGRATION=1): Dienstkonto, das nur /api/integration/* der Werkbank nutzen darf
if (env('INTEGRATION', '0') === '1') {
  const INT_ROLE = env('INTEGRATION_ROLE', 'werkbank-integration');
  if (!(await api('GET', `/roles/${encodeURIComponent(INT_ROLE)}`, undefined, true))) {
    await api('POST', '/roles', { name: INT_ROLE, description: 'Service-Portal → Werkbank (Lager, Zertifikate abholen)' });
  }
  const { client, sa } = await confidentialClient('servicerequest-werkbank', 'Service-Portal ↔ Werkbank', 'servicerequest_werkbank_secret');
  await api('POST', `/users/${sa.id}/role-mappings/realm`, [await api('GET', `/roles/${encodeURIComponent(INT_ROLE)}`)]);
  // fullScopeAllowed=false → Rolle explizit in den Scope, Audience werkbank-api
  await api('POST', `/clients/${client.id}/scope-mappings/realm`, [await api('GET', `/roles/${encodeURIComponent(INT_ROLE)}`)]);
  const ms = await api('GET', `/clients/${client.id}/protocol-mappers/models`);
  if (!ms.some((m) => m.name === 'audience-werkbank-api')) {
    await api('POST', `/clients/${client.id}/protocol-mappers/models`, { name: 'audience-werkbank-api', protocol: 'openid-connect', protocolMapper: 'oidc-audience-mapper',
      config: { 'included.client.audience': 'werkbank-api', 'access.token.claim': 'true', 'id.token.claim': 'false' } });
  }
  log(`✓ Dienstkonto servicerequest-werkbank mit Rolle ${INT_ROLE} (Secret → Portal: WERKBANK_CLIENT_SECRET_FILE)`);
}

// Optional: Konto aufnehmen
const add = env('ADD_USER', '').trim();
if (add) {
  const [u] = await api('GET', `/users?username=${encodeURIComponent(add)}&exact=true`);
  if (!u) die(`Konto ${add} nicht gefunden`);
  await api('PUT', `/users/${u.id}/groups/${group.id}`);
  const creds = await api('GET', `/users/${u.id}/credentials`);
  log(`✓ ${add} ist Mitglied von /Werkbank-Admins${creds.some((c) => c.type === 'otp') ? '' : ' – ACHTUNG: noch kein TOTP eingerichtet'}`);
}
log('Fertig.');
