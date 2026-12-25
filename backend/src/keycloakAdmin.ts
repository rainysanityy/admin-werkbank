/**
 * Minimaler Client für die Keycloak-Admin-REST-API (übernommen aus dem Service-Portal).
 *
 * Sicherheit:
 *  - Authentisierung per Client-Credentials des vertraulichen Clients "werkbank-admin-api"
 *    (Service-Account mit query-users, view-users, query-groups, manage-users, view-realm nur lesend
 *    für die Prüfung der Standardrollen/-gruppen; KEIN manage-realm).
 *  - Feste, konfigurierte Basis-URL im internen Docker-Netz (kein Nutzer-Input → kein SSRF).
 *  - Alle Pfadbestandteile werden URL-kodiert, IDs vorher als UUID validiert.
 *  - Die Werkbank nutzt ausschließlich: Benutzer suchen und anlegen, Mitgliedschaft in den beiden Werkbank-Gruppen
 *    ändern, Konto sperren/entsperren, Sitzungen beenden, temporäres Passwort setzen, OTP entfernen.
 *    Kennwort, 2FA und Sperre nur für Konten mit Werkbank-Zugang (siehe routes/users.ts).
 */
import { randomInt } from 'node:crypto';
import { HttpError } from './util.js';

/** Gruppen, über die der Werkbank-Zugang vergeben wird (siehe scripts/keycloak-client.mjs) */
export const WERKBANK_GROUPS = {
  admin: '/Werkbank-Admins',
  uhd: '/Werkbank-UHD',
  lead: '/Werkbank-Abteilungsleiter',
  extern: '/Werkbank-Extern',
} as const;
export type WerkbankAccess = keyof typeof WERKBANK_GROUPS | 'none';

export interface KcUser {
  id: string;
  username: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  emailVerified?: boolean;
  enabled: boolean;
  createdTimestamp?: number;
  requiredActions?: string[];
}

interface KcGroup {
  id: string;
  name: string;
  path: string;
}

export interface AccessSnapshot {
  /** kcAdminRoles: Rollen des Clients realm-management, die die Gruppe vergibt (Adminrechte in Keycloak) */
  groups: { path: string; realmRoles: string[]; kcAdminRoles?: string[]; members: KcUser[] }[];
  roles: { name: string; members: KcUser[] }[];
  keycloakAdmin: { name: string; members: KcUser[] }[];
  /** Bereiche, die mangels Recht nicht abgefragt werden konnten */
  missing: string[];
}

export interface KeycloakAdminOptions {
  baseUrl: string; // z. B. http://keycloak:8080/auth
  realm: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}

export class KeycloakAdmin {
  private token: { value: string; exp: number } | null = null;
  private groupIds = new Map<string, string>();
  private readonly f: typeof fetch;

  constructor(private readonly o: KeycloakAdminOptions) {
    this.f = o.fetchImpl ?? fetch;
  }

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.exp - 20_000) return this.token.value;
    const res = await this.f(`${this.o.baseUrl}/realms/${encodeURIComponent(this.o.realm)}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: this.o.clientId, client_secret: this.o.clientSecret }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new HttpError(502, 'Anmeldung an der Benutzerverwaltung fehlgeschlagen', 'idp_unavailable');
    const data = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: data.access_token, exp: Date.now() + data.expires_in * 1000 };
    return data.access_token;
  }

  /** Token des Dienstkontos (Client-Credentials), z. B. für den Zertifikats-Push an das Portal. */
  serviceToken(): Promise<string> { return this.accessToken(); }

  private async raw(method: string, path: string, body?: unknown): Promise<Response> {
    return this.f(`${this.o.baseUrl}/admin/realms/${encodeURIComponent(this.o.realm)}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await this.accessToken()}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.raw(method, path, body);
    if (res.status === 404) throw new HttpError(404, 'Benutzer nicht gefunden', 'not_found');
    if (res.status === 409) throw new HttpError(409, 'Anmeldename oder E-Mail-Adresse ist bereits vergeben.', 'conflict');
    if (res.status === 403) throw new HttpError(502, 'Der Werkbank-Client hat für diese Abfrage keine Berechtigung in Keycloak.', 'idp_forbidden');
    if (!res.ok) throw new HttpError(502, `Benutzerverwaltung antwortet mit Fehler ${res.status}`, 'idp_error');
    if (res.status === 201 || res.status === 204 || res.headers.get('content-length') === '0') return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async groupId(path: string): Promise<string> {
    const cached = this.groupIds.get(path);
    if (cached) return cached;
    const g = await this.call<KcGroup>('GET', `/group-by-path/${path.split('/').filter(Boolean).map(encodeURIComponent).join('/')}`);
    this.groupIds.set(path, g.id);
    return g.id;
  }

  async searchUsers(search: string, first: number, max: number): Promise<{ users: KcUser[]; total: number }> {
    const q = new URLSearchParams({ first: String(first), max: String(max), briefRepresentation: 'true' });
    const c = new URLSearchParams();
    if (search) {
      q.set('search', search);
      c.set('search', search);
    }
    const [users, total] = await Promise.all([
      this.call<KcUser[]>('GET', `/users?${q.toString()}`),
      this.call<number>('GET', `/users/count?${c.toString()}`),
    ]);
    return { users: users.filter((u) => !u.username.startsWith('service-account-')), total };
  }

  async getUser(id: string): Promise<KcUser> {
    return this.call<KcUser>('GET', `/users/${encodeURIComponent(id)}`);
  }

  /** Mitglieder einer Gruppe; fehlt die Gruppe (älteres Setup ohne Abteilungsleiter), ist die Menge leer. */
  async groupMemberIds(path: string): Promise<Set<string>> {
    let gid: string;
    try { gid = await this.groupId(path); } catch (e) { if (e instanceof HttpError && e.statusCode === 404) return new Set(); throw e; }
    const ids = new Set<string>();
    for (let first = 0; first < 10_000; first += 500) {
      const page = await this.call<KcUser[]>('GET', `/groups/${encodeURIComponent(gid)}/members?first=${first}&max=500&briefRepresentation=true`);
      page.forEach((u) => ids.add(u.id));
      if (page.length < 500) break;
    }
    return ids;
  }

  async addToGroup(userId: string, path: string): Promise<void> {
    await this.call('PUT', `/users/${encodeURIComponent(userId)}/groups/${encodeURIComponent(await this.groupId(path))}`);
  }

  async removeFromGroup(userId: string, path: string): Promise<void> {
    await this.call('DELETE', `/users/${encodeURIComponent(userId)}/groups/${encodeURIComponent(await this.groupId(path))}`);
  }

  /** Untergruppen einer Gruppe (z. B. /Bastion → /Bastion/vcenter, /Bastion/isp) */
  async subGroups(parentPath: string): Promise<{ name: string; path: string }[]> {
    const id = await this.groupId(parentPath);
    const kids = await this.call<KcGroup[]>('GET', `/groups/${encodeURIComponent(id)}/children?first=0&max=500&briefRepresentation=true`);
    return kids.map((g) => ({ name: g.name ?? g.path.split('/').pop()!, path: g.path ?? `${parentPath}/${g.name}` }));
  }

  /** Legt eine Untergruppe an (Rollen der Elterngruppe werden vererbt). Braucht manage-users. */
  async createSubGroup(parentPath: string, name: string): Promise<void> {
    const id = await this.groupId(parentPath);
    await this.call('POST', `/groups/${encodeURIComponent(id)}/children`, { name });
  }

  /** Löscht das Konto im Realm endgültig (auch für alle anderen Clients des Realms, z. B. das Service-Portal). */
  async deleteUser(userId: string): Promise<void> {
    await this.call('DELETE', `/users/${encodeURIComponent(userId)}`);
  }

  async setEnabled(userId: string, enabled: boolean): Promise<void> {
    await this.call('PUT', `/users/${encodeURIComponent(userId)}`, { enabled });
  }

  /** Setzt ein temporäres Passwort – Keycloak verlangt beim nächsten Login ein eigenes. */
  async resetPassword(userId: string, value: string): Promise<void> {
    await this.call('PUT', `/users/${encodeURIComponent(userId)}/reset-password`, { type: 'password', value, temporary: true });
  }

  async credentials(userId: string): Promise<{ id: string; type: string; createdDate?: number }[]> {
    return this.call('GET', `/users/${encodeURIComponent(userId)}/credentials`);
  }

  /** Entfernt alle OTP-Geräte (z. B. Handy verloren); die Einrichtung folgt beim nächsten Login. */
  async removeOtp(userId: string): Promise<number> {
    const otp = (await this.credentials(userId)).filter((c) => c.type === 'otp');
    for (const c of otp) await this.call('DELETE', `/users/${encodeURIComponent(userId)}/credentials/${encodeURIComponent(c.id)}`);
    return otp.length;
  }

  /**
   * Erzwingt die Einrichtung des zweiten Faktors beim nächsten Login, sofern noch kein OTP-Gerät
   * hinterlegt ist (z. B. nach Hochstufung zu UHD/Admin). Liefert true, wenn die Pflicht neu gesetzt wurde.
   */
  async requireOtpSetup(userId: string): Promise<boolean> {
    if ((await this.credentials(userId)).some((c) => c.type === 'otp')) return false;
    const user = await this.getUser(userId);
    const actions = user.requiredActions ?? [];
    if (actions.includes('CONFIGURE_TOTP')) return false;
    await this.call('PUT', `/users/${encodeURIComponent(userId)}`, { requiredActions: [...actions, 'CONFIGURE_TOTP'] });
    return true;
  }

  /**
   * Legt ein Konto an (aktiv, temporäres Kennwort, Pflichtaktionen beim ersten Login). Liefert die neue ID
   * aus dem Location-Header. Gruppen vergibt routes/users.ts danach ausdrücklich.
   */
  async createUser(u: { username: string; firstName: string; lastName: string; email: string | null; password: string; requiredActions: string[] }): Promise<string> {
    const res = await this.raw('POST', '/users', {
      username: u.username, firstName: u.firstName, lastName: u.lastName,
      ...(u.email ? { email: u.email, emailVerified: true } : {}),
      enabled: true,
      requiredActions: u.requiredActions,
      credentials: [{ type: 'password', value: u.password, temporary: true }],
    });
    if (res.status === 409) throw new HttpError(409, 'Anmeldename oder E-Mail-Adresse ist bereits vergeben.', 'conflict');
    if (res.status === 400) throw new HttpError(400, 'Keycloak lehnt die Angaben ab (z. B. Kennwortrichtlinie oder ungültige E-Mail).', 'idp_rejected');
    if (!res.ok) throw new HttpError(502, `Benutzerverwaltung antwortet mit Fehler ${res.status}`, 'idp_error');
    const id = /\/users\/([0-9a-f-]{36})$/i.exec(res.headers.get('location') ?? '')?.[1];
    if (!id) throw new HttpError(502, 'Keycloak hat keine Konto-ID geliefert', 'idp_error');
    return id.toLowerCase();
  }

  /** Effektive Realm-Rollen (inkl. Standardrollen und Gruppen) – reicht view-users */
  async effectiveRealmRoles(userId: string): Promise<string[]> {
    const roles = await this.call<{ name: string }[]>('GET', `/users/${encodeURIComponent(userId)}/role-mappings/realm/composite`);
    return roles.map((r) => r.name);
  }

  async userGroups(userId: string): Promise<string[]> {
    const groups = await this.call<KcGroup[]>('GET', `/users/${encodeURIComponent(userId)}/groups`);
    return groups.map((g) => g.path);
  }

  /**
   * Was bekommt ein neues (auch selbst registriertes) Konto automatisch? Braucht view-realm;
   * ohne das Recht liefert die Funktion null (die Werkbank prüft dann nur beim Anlegen).
   */
  /** Sicherheitsrelevante Realm-Einstellungen (nur lesend, Recht view-realm). null = keine Berechtigung. */
  async realmSecurity(): Promise<Record<string, unknown> | null> {
    const realm = await this.raw('GET', '');
    if (realm.status === 403) return null;
    if (!realm.ok) throw new HttpError(502, `Benutzerverwaltung antwortet mit Fehler ${realm.status}`, 'idp_error');
    const r = (await realm.json()) as Record<string, unknown>;
    const keys = ['bruteForceProtected', 'failureFactor', 'sslRequired', 'passwordPolicy', 'accessTokenLifespan', 'ssoSessionIdleTimeout',
      'ssoSessionMaxLifespan', 'eventsEnabled', 'adminEventsEnabled', 'registrationAllowed', 'otpPolicyAlgorithm', 'revokeRefreshToken'];
    return Object.fromEntries(keys.map((k) => [k, r[k]]));
  }

  async realmDefaults(): Promise<{ registrationAllowed: boolean; defaultRoles: string[]; defaultGroups: string[] } | null> {
    const realm = await this.raw('GET', '');
    if (realm.status === 403) return null;
    if (!realm.ok) throw new HttpError(502, `Benutzerverwaltung antwortet mit Fehler ${realm.status}`, 'idp_error');
    const r = (await realm.json()) as { registrationAllowed?: boolean; defaultRole?: { name: string } };
    const defName = r.defaultRole?.name ?? `default-roles-${this.o.realm.toLowerCase()}`;
    const [roles, groups] = await Promise.all([
      this.call<{ name: string }[]>('GET', `/roles/${encodeURIComponent(defName)}/composites/realm`).catch(() => []),
      this.call<KcGroup[]>('GET', '/default-groups'),
    ]);
    return { registrationAllowed: r.registrationAllowed === true, defaultRoles: roles.map((x) => x.name), defaultGroups: groups.map((g) => g.path) };
  }

  /** GET mit Seitenweise-Abruf; 403 → null (Recht fehlt), 404 → [] */
  private async paged<T>(path: string, limit = 10_000): Promise<T[] | null> {
    const out: T[] = [];
    const sep = path.includes('?') ? '&' : '?';
    for (let first = 0; first < limit; first += 200) {
      const res = await this.raw('GET', `${path}${sep}first=${first}&max=200`);
      if (res.status === 403) return null;
      if (res.status === 404) return out;
      if (!res.ok) throw new HttpError(502, `Benutzerverwaltung antwortet mit Fehler ${res.status}`, 'idp_error');
      const page = (await res.json()) as T[];
      out.push(...page);
      if (page.length < 200) break;
    }
    return out;
  }

  /**
   * Momentaufnahme für die Zugriffsüberprüfung (nur lesend): alle Gruppen (eine Unterebene) mit Mitgliedern und
   * Realm-Rollen, direkte Zuweisungen der Realm-Rollen und – wenn erlaubt (view-clients) – Admin-Rechte in Keycloak
   * (Client realm-management). Fehlende Rechte werden als „nicht prüfbar“ zurückgemeldet, nicht als Fehler.
   */
  async accessSnapshot(): Promise<AccessSnapshot> {
    const missing: string[] = [];
    type G = KcGroup & { realmRoles?: string[]; clientRoles?: Record<string, string[]>; subGroupCount?: number; subGroups?: G[] };
    const top = (await this.paged<G>('/groups?briefRepresentation=false')) ?? (missing.push('Gruppen (query-groups)'), []);
    const groups: G[] = [];
    for (const g of top) {
      groups.push(g);
      const subs = g.subGroups?.length ? g.subGroups
        : g.subGroupCount ? (await this.paged<G>(`/groups/${encodeURIComponent(g.id)}/children?briefRepresentation=false`)) ?? [] : [];
      groups.push(...subs);
    }
    const groupMembers: AccessSnapshot['groups'] = [];
    for (const g of groups) {
      const members = (await this.paged<KcUser>(`/groups/${encodeURIComponent(g.id)}/members?briefRepresentation=true`)) ?? [];
      groupMembers.push({ path: g.path, realmRoles: g.realmRoles ?? [], kcAdminRoles: g.clientRoles?.['realm-management'] ?? [], members: members.filter((u) => !u.username.startsWith('service-account-')) });
    }
    const IGNORE = /^(default-roles-.*|offline_access|uma_authorization)$/;
    const roles = await this.paged<{ name: string; composite?: boolean }>('/roles');
    const roleMembers: AccessSnapshot['roles'] = [];
    if (roles === null) missing.push('Realm-Rollen (view-realm)');
    for (const r of (roles ?? []).filter((x) => !IGNORE.test(x.name))) {
      const users = (await this.paged<KcUser>(`/roles/${encodeURIComponent(r.name)}/users?briefRepresentation=true`)) ?? [];
      roleMembers.push({ name: r.name, members: users.filter((u) => !u.username.startsWith('service-account-')) });
    }
    const kcAdmin: AccessSnapshot['keycloakAdmin'] = [];
    const clients = await this.paged<{ id: string; clientId: string }>('/clients?clientId=realm-management');
    // view-clients wird bewusst nicht vergeben (macht Client-Secrets lesbar): dann nur Adminrechte über Gruppen sichtbar
    if (clients === null || !clients[0]) missing.push('direkt zugewiesene Keycloak-Adminrechte (nur über Gruppen sichtbar; view-clients bewusst nicht vergeben)');
    else {
      for (const role of ['realm-admin', 'manage-users', 'manage-realm', 'manage-clients', 'manage-authorization']) {
        const users = (await this.paged<KcUser>(`/clients/${encodeURIComponent(clients[0].id)}/roles/${role}/users?briefRepresentation=true`)) ?? [];
        kcAdmin.push({ name: role, members: users.filter((u) => !u.username.startsWith('service-account-')) });
      }
    }
    return { groups: groupMembers, roles: roleMembers, keycloakAdmin: kcAdmin, missing };
  }

  /** Beendet alle Sitzungen (Rechteentzug wirkt sofort, nicht erst nach Token-Ablauf). */
  async logout(userId: string): Promise<void> {
    await this.call('POST', `/users/${encodeURIComponent(userId)}/logout`);
  }
}

/** Effektiver Werkbank-Zugang aus den Gruppen (Admin vor UHD vor Abteilungsleiter). */
export function accessFromGroups(id: string, admins: Set<string>, uhd: Set<string>, lead: Set<string> = new Set(), extern: Set<string> = new Set()): WerkbankAccess {
  if (admins.has(id)) return 'admin';
  if (uhd.has(id)) return 'uhd';
  if (lead.has(id)) return 'lead';
  if (extern.has(id)) return 'extern';
  return 'none';
}

/**
 * Zufälliges temporäres Passwort, das die Realm-Richtlinie erfüllt (≥ 12 Zeichen, Groß-/Kleinbuchstaben,
 * Ziffer, Sonderzeichen). 16 Zeichen ohne verwechselbare Zeichen (0/O, 1/l/I), damit es sich diktieren lässt.
 */
export function temporaryPassword(length = 16): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!#%+-=?@'];
  const all = sets.join('');
  const chars = sets.map((set) => set[randomInt(set.length)]!);
  while (chars.length < length) chars.push(all[randomInt(all.length)]!);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}
