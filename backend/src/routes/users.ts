/**
 * Nutzerverwaltung (nur Admins): Konten anlegen, Werkbank-Zugang (Admin/UHD) über Keycloak-Gruppen vergeben und entziehen,
 * Kennwort zurücksetzen (temporär), zweiten Faktor zurücksetzen, Konto sperren, Sitzungen beenden.
 *
 * Schutzregeln:
 *  - Nicht am eigenen Konto (Aussperren, Rechteausweitung).
 *  - Der letzte Admin kann nicht entfernt oder gesperrt werden.
 *  - Kennwort, 2FA und Sperre nur für Konten MIT Werkbank-Zugang – die Werkbank verwaltet keine fremden Portal-Konten.
 *  - Nach jeder Rechte-/Sicherheitsänderung werden die Sitzungen des Kontos beendet.
 *  - Neue Konten (angelegt oder im Portal selbst registriert) haben KEINEN Werkbank-Zugang, bis ein Admin ihn vergibt.
 *    Die Werkbank prüft das beim Anlegen (effektive Rollen) und zeigt, was der Realm neuen Konten automatisch gibt.
 * Alles steht im Protokoll; das temporäre Kennwort wird nur einmal angezeigt und nie protokolliert.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { accessFromGroups, temporaryPassword, WERKBANK_GROUPS, type KeycloakAdmin, type WerkbankAccess } from '../keycloakAdmin.js';
import { HttpError, line, uuid } from '../util.js';

const idParam = (req: FastifyRequest) => uuid.parse((req.params as { id: string }).id);

export async function userRoutes(app: FastifyInstance, opts: { pool: pg.Pool; kc: KeycloakAdmin | null; werkbankRoles?: string[] }) {
  const { pool, kc } = opts;
  // Reihenfolge: [Admin, UHD, Abteilungsleiter]; leere Einträge = Rolle abgeschaltet
  const [roleAdmin = 'werkbank-admin', roleUhd = 'werkbank-uhd', roleLead = 'werkbank-abteilungsleiter'] = opts.werkbankRoles ?? [];
  const wbRoles = [roleAdmin, roleUhd, roleLead].filter(Boolean);
  const roleOf = { admin: roleAdmin, uhd: roleUhd, lead: roleLead } as const;
  const leaks = (roles: string[], groups: string[]) => [
    ...roles.filter((r) => wbRoles.includes(r)),
    ...groups.filter((g) => (Object.values(WERKBANK_GROUPS) as string[]).includes(g)),
  ];
  const need = (): KeycloakAdmin => {
    if (!kc) throw new HttpError(503, 'Nutzerverwaltung ist nicht eingerichtet (Client werkbank-admin-api, siehe Installationsanleitung)', 'not_configured');
    return kc;
  };
  const members = async (k: KeycloakAdmin) => {
    const [admins, uhd, lead] = await Promise.all([k.groupMemberIds(WERKBANK_GROUPS.admin), k.groupMemberIds(WERKBANK_GROUPS.uhd), k.groupMemberIds(WERKBANK_GROUPS.lead)]);
    return { admins, uhd, lead };
  };
  /** Prüft: nicht das eigene Konto, Konto hat Werkbank-Zugang; liefert Zugang + Mitglieder */
  const guard = async (req: FastifyRequest, id: string, needsAccess = true) => {
    const me = mustUser(req);
    if (me.sub === id) throw new HttpError(403, 'Das eigene Konto lässt sich hier nicht ändern (bitte über ein anderes Admin-Konto).', 'self');
    const k = need();
    const m = await members(k);
    const access = accessFromGroups(id, m.admins, m.uhd, m.lead);
    if (needsAccess && access === 'none') throw new HttpError(403, 'Dieses Konto hat keinen Werkbank-Zugang. Kennwort und 2FA verwaltet dafür das Service-Portal.', 'not_member');
    return { k, m, access, me };
  };

  app.get('/api/admin/users/status', async () => ({ enabled: kc !== null }));

  // Ohne Suche: alle Konten mit Werkbank-Zugang. Mit Suche: Keycloak-Suche (für das Vergeben neuer Zugänge).
  app.get('/api/admin/users', async (req) => {
    const k = need();
    const q = z.object({ q: line(0, 100).default('') }).parse(req.query);
    const m = await members(k);
    let users;
    if (q.q.length >= 2) users = (await k.searchUsers(q.q, 0, 30)).users;
    else users = await Promise.all([...new Set([...m.admins, ...m.uhd, ...m.lead])].slice(0, 200).map((id) => k.getUser(id)));
    const rows = await Promise.all(users.map(async (u) => {
      const access = accessFromGroups(u.id, m.admins, m.uhd, m.lead);
      const creds = access !== 'none' ? await k.credentials(u.id).catch(() => []) : [];
      return {
        id: u.id, username: u.username, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username, email: u.email ?? null,
        enabled: u.enabled, access, otp: creds.some((c) => c.type === 'otp'), otpPending: (u.requiredActions ?? []).includes('CONFIGURE_TOTP'),
        created: u.createdTimestamp ? new Date(u.createdTimestamp).toISOString() : null,
      };
    }));
    const rank = { admin: 0, uhd: 1, lead: 2, none: 3 } as const;
    rows.sort((a, b) => rank[a.access] - rank[b.access] || a.name.localeCompare(b.name, 'de'));
    return { users: rows, adminCount: m.admins.size, uhdCount: m.uhd.size, leadCount: m.lead.size };
  });

  // Was bekommen neue Konten automatisch? (Selbstregistrierung bleibt Sache des Portals)
  app.get('/api/admin/users/registration', async () => {
    const d = await need().realmDefaults();
    if (!d) return { checked: false, registrationAllowed: null, leaks: [] as string[] };
    return { checked: true, registrationAllowed: d.registrationAllowed, leaks: leaks(d.defaultRoles, d.defaultGroups) };
  });

  const createBody = z.object({
    username: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{1,59}$/, 'Anmeldename: 2–60 Zeichen, nur a–z, 0–9, Punkt, Binde- und Unterstrich'),
    firstName: line(1, 80),
    lastName: line(1, 80),
    email: z.union([z.literal(''), z.string().trim().toLowerCase().max(254).pipe(z.email('Ungültige E-Mail-Adresse'))]).default(''),
    access: z.enum(['admin', 'uhd', 'lead', 'none']).default('none'),
  });

  app.post('/api/admin/users', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const k = need();
    const b = createBody.parse(req.body);
    const pw = temporaryPassword();
    // Erstes Login: eigenes Kennwort; mit Werkbank-Zugang zusätzlich TOTP einrichten
    const id = await k.createUser({ username: b.username, firstName: b.firstName, lastName: b.lastName, email: b.email || null, password: pw,
      requiredActions: b.access === 'none' ? ['UPDATE_PASSWORD'] : ['UPDATE_PASSWORD', 'CONFIGURE_TOTP'] });
    if (b.access !== 'none') await k.addToGroup(id, WERKBANK_GROUPS[b.access]);
    // Gegenprobe: hat das Konto mehr bekommen als vergeben (Standardrollen/-gruppen des Realms)?
    const [roles, groups] = await Promise.all([k.effectiveRealmRoles(id), k.userGroups(id)]);
    const expected: string[] = b.access === 'none' ? [] : [WERKBANK_GROUPS[b.access], roleOf[b.access]];
    const unexpected = leaks(roles, groups).filter((x) => !expected.includes(x));
    await writeAudit(pool, req, { action: 'user.create', entityType: 'user', entityId: b.username,
      outcome: unexpected.length ? 'failure' : 'success', details: { access: b.access, email: b.email ? 'gesetzt' : 'leer', unexpected } });
    reply.code(201);
    return { ok: true, id, username: b.username, access: b.access, temporaryPassword: pw, unexpected };
  });

  app.put('/api/admin/users/:id/access', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const id = idParam(req);
    const { access } = z.object({ access: z.enum(['admin', 'uhd', 'lead', 'none']) }).parse(req.body);
    const { k, m, access: before } = await guard(req, id, false);
    if (before === access) return { ok: true, access };
    if (before === 'admin' && m.admins.size <= 1) throw new HttpError(409, 'Der letzte Admin kann nicht entfernt werden.', 'last_admin');
    const user = await k.getUser(id);
    if (access !== 'admin' && m.admins.has(id)) await k.removeFromGroup(id, WERKBANK_GROUPS.admin);
    if (access !== 'uhd' && m.uhd.has(id)) await k.removeFromGroup(id, WERKBANK_GROUPS.uhd);
    if (access !== 'lead' && m.lead.has(id)) await k.removeFromGroup(id, WERKBANK_GROUPS.lead);
    if (access !== 'none') await k.addToGroup(id, WERKBANK_GROUPS[access]);
    // Neue Rechte/Entzug sofort wirksam; beim Vergeben 2FA-Einrichtung erzwingen (Werkbank verlangt OTP)
    await k.logout(id).catch(() => undefined);
    const otpRequired = access !== 'none' ? await k.requireOtpSetup(id).catch(() => false) : false;
    await writeAudit(pool, req, { action: 'user.access', entityType: 'user', entityId: user.username, details: { from: before, to: access, otpRequired } });
    return { ok: true, access, otpRequired };
  });

  app.post('/api/admin/users/:id/password-reset', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const id = idParam(req);
    const { k } = await guard(req, id);
    const user = await k.getUser(id);
    const pw = temporaryPassword();
    await k.resetPassword(id, pw);
    await k.logout(id).catch(() => undefined);
    await writeAudit(pool, req, { action: 'user.password_reset', entityType: 'user', entityId: user.username });
    // Nur jetzt sichtbar; Keycloak verlangt beim nächsten Login ein eigenes Kennwort
    return { ok: true, temporaryPassword: pw };
  });

  app.post('/api/admin/users/:id/otp-reset', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const id = idParam(req);
    const { k } = await guard(req, id);
    const user = await k.getUser(id);
    const removed = await k.removeOtp(id);
    await k.requireOtpSetup(id).catch(() => false);
    await k.logout(id).catch(() => undefined);
    await writeAudit(pool, req, { action: 'user.otp_reset', entityType: 'user', entityId: user.username, details: { removed } });
    return { ok: true, removed };
  });

  app.put('/api/admin/users/:id/enabled', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const id = idParam(req);
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    const { k, m, access } = await guard(req, id);
    if (!enabled && access === 'admin' && m.admins.size <= 1) throw new HttpError(409, 'Der letzte Admin kann nicht gesperrt werden.', 'last_admin');
    const user = await k.getUser(id);
    await k.setEnabled(id, enabled);
    if (!enabled) await k.logout(id).catch(() => undefined);
    await writeAudit(pool, req, { action: enabled ? 'user.enable' : 'user.disable', entityType: 'user', entityId: user.username });
    return { ok: true, enabled };
  });

  app.post('/api/admin/users/:id/logout', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const id = idParam(req);
    const { k } = await guard(req, id);
    const user = await k.getUser(id);
    await k.logout(id);
    await writeAudit(pool, req, { action: 'user.logout', entityType: 'user', entityId: user.username });
    return { ok: true };
  });
}
export type { WerkbankAccess };
