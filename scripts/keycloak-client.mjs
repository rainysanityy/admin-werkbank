// =============================================================================
// Richtet die Werkbank im Keycloak des Service-Portals ein (idempotent, Node ≥ 20, ohne Abhängigkeiten)
//
//  - Realm-Rolle "werkbank-admin" und Gruppe /Werkbank-Admins (Mitglieder = Zugang zur Werkbank)
//  - Client "werkbank-api" (nur Audience, bearer-only)
//  - Client "werkbank-frontend" (public, Authorization Code + PKCE S256, nur https://WERKBANK_HOSTNAME)
//      mit Audience-Mapper (aud = werkbank-api) und AMR-Mapper (Claim "amr" = pwd/otp)
//
// Die Werkbank verlangt standardmäßig einen zweiten Faktor (REQUIRE_MFA=1, Claim amr enthält "otp").
// Mitglieder von /Werkbank-Admins müssen also TOTP eingerichtet haben.
//
// Aufruf (z. B. auf dem Portal-Server, Keycloak lokal):
//   KC_URL=http://127.0.0.1:8080/auth KC_ADMIN_USER=… KC_ADMIN_PASSWORD=… \
//   WERKBANK_HOSTNAME=werkbank.example.local node scripts/keycloak-client.mjs
// Optional: KC_REALM (Standard itportal), ADD_USER=<Anmeldename> (Konto in die Gruppe aufnehmen)
// =============================================================================
const env = (k, d) => process.env[k] ?? d;
const KC = env('KC_URL', 'http://127.0.0.1:8080/auth').replace(/\/$/, '');
const REALM = env('KC_REALM', 'itportal');
const HOST = env('WERKBANK_HOSTNAME', '').trim();
const ROLE = env('WERKBANK_ROLE', 'werkbank-admin');
const A = `${KC}/admin/realms/${encodeURIComponent(REALM)}`;
const log = (m) => console.log(m);
const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };

if (!env('KC_ADMIN_USER') || !env('KC_ADMIN_PASSWORD')) die('KC_ADMIN_USER und KC_ADMIN_PASSWORD fehlen.');
if (!/^[a-z0-9.-]+$/i.test(HOST)) die('WERKBANK_HOSTNAME fehlt oder ist ungültig.');
const origin = `https://${HOST}`;

const tr = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: env('KC_ADMIN_USER'), password: env('KC_ADMIN_PASSWORD') }),
});
if (!tr.ok) die(`Anmeldung am Master-Realm fehlgeschlagen (HTTP ${tr.status})`);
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

// Rolle
if (!(await api('GET', `/roles/${encodeURIComponent(ROLE)}`, undefined, true))) {
  await api('POST', '/roles', { name: ROLE, description: 'Zugang zur Admin-Werkbank' });
  log(`✓ Realm-Rolle ${ROLE} angelegt`);
} else log(`• Realm-Rolle ${ROLE} vorhanden`);
const role = await api('GET', `/roles/${encodeURIComponent(ROLE)}`);

// Gruppe
let group = await api('GET', '/group-by-path/Werkbank-Admins', undefined, true);
if (!group) {
  await api('POST', '/groups', { name: 'Werkbank-Admins' });
  group = await api('GET', '/group-by-path/Werkbank-Admins');
  log('✓ Gruppe /Werkbank-Admins angelegt');
}
const groupRoles = await api('GET', `/groups/${group.id}/role-mappings/realm`);
if (!groupRoles.some((r) => r.name === ROLE)) await api('POST', `/groups/${group.id}/role-mappings/realm`, [role]);
log(`✓ Gruppe /Werkbank-Admins hat Rolle ${ROLE}`);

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
