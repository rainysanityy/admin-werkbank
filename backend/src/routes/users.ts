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
 *  - Löschen: endgültig im Realm (auch für das Service-Portal). Nur Konten MIT Werkbank-Zugang oder in der Werkbank
 *    angelegte Konten, nie das eigene, nie der letzte Admin; Bestätigung durch Eingabe des Anmeldenamens.
 *    Werkbank-eigene Daten der Person (Links, Gelesen-Vermerke, Vault-TOTP, Personenliste) werden entfernt,
 *    offene Aufgaben werden frei. Protokoll, Aufgabenverlauf und Lagerjournal bleiben (Nachweis).
 *  - Bastion (optional, BASTION_URL gesetzt): Recht je Oberfläche (vCenter, Backup, Proxy …) = Mitgliedschaft in
 *    <BASTION_GROUP>/<name>, die der Bastion prüft. Nur für Konten MIT Werkbank-Zugang; Entzug des Werkbank-Zugangs entzieht
 *    alle Bastion-Rechte. Beim Vergeben wird die TOTP-Einrichtung erzwungen, beim Entzug werden alle Sitzungen beendet.
 *    Kommt eine Oberfläche über die Rolle der Person (Einstellungen → Rollen, bastionRoles.ts), lässt sie sich hier nicht
 *    einzeln entziehen; jede Änderung am Zugang gleicht die Rollenfreigaben ab.
 * Alles steht im Protokoll; das temporäre Kennwort wird nur einmal angezeigt und nie protokolliert.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { accessFromGroups, temporaryPassword, WERKBANK_GROUPS, type KeycloakAdmin, type WerkbankAccess } from '../keycloakAdmin.js';
import { HttpError, line, uuid } from '../util.js';
import type { BastionApp, BastionApps } from '../bastion.js';
import type { BastionRoles } from '../bastionRoles.js';

const idParam = (req: FastifyRequest) => uuid.parse((req.params as { id: string }).id);

/** Name und Rolle eines Kontos aus Keycloak: Dienststellen lassen sich so schon vor der ersten Anmeldung zuordnen. null = kein Werkbank-Zugang */
export async function kcPerson(kc: KeycloakAdmin, id: string): Promise<{ username: string; name: string; role: Exclude<WerkbankAccess, 'none'> } | null> {
  const [admins, uhd, lead, extern] = await Promise.all([WERKBANK_GROUPS.admin, WERKBANK_GROUPS.uhd, WERKBANK_GROUPS.lead, WERKBANK_GROUPS.extern].map((g) => kc.groupMemberIds(g)));
  const role = accessFromGroups(id, admins!, uhd!, lead, extern);
  if (role === 'none') return null;
  const u = await kc.getUser(id);
  return { username: u.username, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username, role };
}

export async function userRoutes(app: FastifyInstance, opts: { pool: pg.Pool; kc: KeycloakAdmin | null; werkbankRoles?: string[]; bastion?: BastionApps | null; bastionRoles?: BastionRoles | null }) {
  const { pool, kc } = opts;
  const bastion = opts.bastion ?? null;
  const bastionRoles = opts.bastionRoles ?? null;
  /** Rollenfreigaben der Infrastruktur nachziehen; true = Keycloak antwortete nicht vollständig, der regelmäßige Abgleich holt es nach */
  const syncRoles = async (req: FastifyRequest): Promise<boolean> => {
    if (!bastionRoles) return false;
    return bastionRoles.sync(req).then((r) => r.failed > 0, (err: unknown) => { req.log.warn({ err }, 'infrastructure role sync failed'); return true; });
  };
  // Reihenfolge: [Admin, UHD, Abteilungsleiter]; leere Einträge = Rolle abgeschaltet
  const [roleAdmin = 'werkbank-admin', roleUhd = 'werkbank-uhd', roleLead = 'werkbank-abteilungsleiter', roleExtern = 'werkbank-extern'] = opts.werkbankRoles ?? [];
  const wbRoles = [roleAdmin, roleUhd, roleLead, roleExtern].filter(Boolean);
  const roleOf = { admin: roleAdmin, uhd: roleUhd, lead: roleLead, extern: roleExtern } as const;
  const leaks = (roles: string[], groups: string[]) => [
    ...roles.filter((r) => wbRoles.includes(r)),
    ...groups.filter((g) => (Object.values(WERKBANK_GROUPS) as string[]).includes(g)),
  ];
  const need = (): KeycloakAdmin => {
    if (!kc) throw new HttpError(503, 'Nutzerverwaltung ist nicht eingerichtet (Client werkbank-admin-api, siehe Installationsanleitung)', 'not_configured');
    return kc;
  };
  const members = async (k: KeycloakAdmin) => {
    const apps: BastionApp[] = bastion ? await bastion.list(k) : [];
    const [admins, uhd, lead, extern, ...appMembers] = await Promise.all([k.groupMemberIds(WERKBANK_GROUPS.admin), k.groupMemberIds(WERKBANK_GROUPS.uhd),
      k.groupMemberIds(WERKBANK_GROUPS.lead), k.groupMemberIds(WERKBANK_GROUPS.extern),
      // Gruppe einer Oberfläche fehlt noch (neu auf dem Bastion): keine Mitglieder, angelegt wird sie beim ersten Vergeben
      ...apps.map((a) => k.groupMemberIds(a.group))]);
    const bastionMembers = new Map(apps.map((a, i) => [a.name, appMembers[i]!]));
    const bastionOf = (id: string) => apps.filter((a) => bastionMembers.get(a.name)!.has(id)).map((a) => a.name);
    return { admins, uhd, lead, extern, apps, bastionMembers, bastionOf };
  };
  /** Prüft: nicht das eigene Konto, Konto hat Werkbank-Zugang; liefert Zugang + Mitglieder */
  const guard = async (req: FastifyRequest, id: string, needsAccess = true) => {
    const me = mustUser(req);
    if (me.sub === id) throw new HttpError(403, 'Das eigene Konto lässt sich hier nicht ändern (bitte über ein anderes Admin-Konto).', 'self');
    const k = need();
    const m = await members(k);
    const access = accessFromGroups(id, m.admins, m.uhd, m.lead, m.extern);
    if (needsAccess && access === 'none') throw new HttpError(403, 'Dieses Konto hat keinen Werkbank-Zugang. Kennwort und 2FA verwaltet dafür das Service-Portal.', 'not_member');
    return { k, m, access, me };
  };

  /** In der Werkbank angelegt? (Protokolleintrag user.create zum Anmeldenamen, nicht vor dem Anlegedatum in Keycloak) */
  const createdHere = async (users: { username: string; createdTimestamp?: number }[]): Promise<Set<string>> => {
    if (!users.length) return new Set();
    const { rows } = await pool.query<{ entity_id: string; last: Date }>(
      `SELECT entity_id, max(ts) AS last FROM audit_log WHERE action = 'user.create' AND entity_id = ANY($1) GROUP BY entity_id`,
      [users.map((u) => u.username)]);
    const last = new Map(rows.map((r) => [r.entity_id, new Date(r.last).getTime()]));
    return new Set(users.filter((u) => { const t = last.get(u.username); return t !== undefined && (!u.createdTimestamp || t >= u.createdTimestamp - 5 * 60_000); }).map((u) => u.username));
  };

  app.get('/api/admin/users/status', async () => ({
    enabled: kc !== null,
    bastion: bastion ? { url: bastion.url, group: bastion.group, apps: (await bastion.list(kc)).map((a) => ({ name: a.name, title: a.title, group: a.group })) } : null,
  }));

  // Ohne Suche: alle Konten mit Werkbank-Zugang. Mit Suche: Keycloak-Suche (für das Vergeben neuer Zugänge).
  app.get('/api/admin/users', async (req) => {
    const k = need();
    const q = z.object({ q: line(0, 100).default('') }).parse(req.query);
    const m = await members(k);
    let users;
    if (q.q.length >= 2) users = (await k.searchUsers(q.q, 0, 30)).users;
    else users = await Promise.all([...new Set([...m.admins, ...m.uhd, ...m.lead, ...m.extern, ...[...m.bastionMembers.values()].flatMap((x) => [...x])])].slice(0, 200).map((id) => k.getUser(id)));
    const viaRole = bastionRoles ? await bastionRoles.viaRole() : () => [];
    const me = mustUser(req);
    const here = await createdHere(users.filter((u) => accessFromGroups(u.id, m.admins, m.uhd, m.lead, m.extern) === 'none'));
    const rows = await Promise.all(users.map(async (u) => {
      const access = accessFromGroups(u.id, m.admins, m.uhd, m.lead, m.extern);
      const creds = access !== 'none' ? await k.credentials(u.id).catch(() => []) : [];
      return {
        id: u.id, username: u.username, name: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username, email: u.email ?? null,
        enabled: u.enabled, access, bastion: m.bastionOf(u.id), bastionRole: viaRole(u.id, access), otp: creds.some((c) => c.type === 'otp'), otpPending: (u.requiredActions ?? []).includes('CONFIGURE_TOTP'),
        created: u.createdTimestamp ? new Date(u.createdTimestamp).toISOString() : null,
        deletable: u.id !== me.sub && (access !== 'none' || here.has(u.username)) && !(access === 'admin' && m.admins.size <= 1),
      };
    }));
    const rank = { admin: 0, uhd: 1, lead: 2, extern: 3, none: 4 } as const;
    rows.sort((a, b) => rank[a.access] - rank[b.access] || a.name.localeCompare(b.name, 'de'));
    return { users: rows, adminCount: m.admins.size, uhdCount: m.uhd.size, leadCount: m.lead.size, externCount: m.extern.size,
      bastionCounts: Object.fromEntries([...m.bastionMembers].map(([name, ids]) => [name, ids.size])) };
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
    access: z.enum(['admin', 'uhd', 'lead', 'extern', 'none']).default('none'),
  });

  app.post('/api/admin/users', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const k = need();
    const b = createBody.parse(req.body);
    const pw = temporaryPassword();
    // Erstes Login: eigenes Kennwort; mit Werkbank-Zugang zusätzlich TOTP einrichten
    const id = await k.createUser({ username: b.username, firstName: b.firstName, lastName: b.lastName, email: b.email || null, password: pw,
      requiredActions: b.access === 'none' ? ['UPDATE_PASSWORD'] : ['UPDATE_PASSWORD', 'CONFIGURE_TOTP'] });
    if (b.access !== 'none') await k.addToGroup(id, WERKBANK_GROUPS[b.access]);
    const bastionPending = b.access !== 'none' ? await syncRoles(req) : false;
    // Gegenprobe: hat das Konto mehr bekommen als vergeben (Standardrollen/-gruppen des Realms)?
    const [roles, groups] = await Promise.all([k.effectiveRealmRoles(id), k.userGroups(id)]);
    const expected: string[] = b.access === 'none' ? [] : [WERKBANK_GROUPS[b.access], roleOf[b.access]];
    const unexpected = leaks(roles, groups).filter((x) => !expected.includes(x));
    await writeAudit(pool, req, { action: 'user.create', entityType: 'user', entityId: b.username,
      outcome: unexpected.length ? 'failure' : 'success', details: { access: b.access, email: b.email ? 'gesetzt' : 'leer', unexpected } });
    reply.code(201);
    return { ok: true, id, username: b.username, access: b.access, temporaryPassword: pw, unexpected, bastionPending };
  });

  app.put('/api/admin/users/:id/access', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const id = idParam(req);
    const { access } = z.object({ access: z.enum(['admin', 'uhd', 'lead', 'extern', 'none']) }).parse(req.body);
    const { k, m, access: before } = await guard(req, id, false);
    if (before === access) return { ok: true, access };
    if (before === 'admin' && m.admins.size <= 1) throw new HttpError(409, 'Der letzte Admin kann nicht entfernt werden.', 'last_admin');
    const user = await k.getUser(id);
    if (access !== 'admin' && m.admins.has(id)) await k.removeFromGroup(id, WERKBANK_GROUPS.admin);
    if (access !== 'uhd' && m.uhd.has(id)) await k.removeFromGroup(id, WERKBANK_GROUPS.uhd);
    if (access !== 'lead' && m.lead.has(id)) await k.removeFromGroup(id, WERKBANK_GROUPS.lead);
    if (access !== 'extern' && m.extern.has(id)) await k.removeFromGroup(id, WERKBANK_GROUPS.extern);
    if (access !== 'none') await k.addToGroup(id, WERKBANK_GROUPS[access]);
    // Ohne Werkbank-Zugang auch keine Bastion-Rechte (Einstieg und Verwaltung laufen über die Werkbank)
    // Aus den Gruppen der Person, nicht aus der Liste des Bastions: erfasst auch dort schon entfernte Oberflächen
    const bastionRevoked = bastion && access === 'none' ? (await k.userGroups(id)).filter((p) => p === bastion.group || p.startsWith(`${bastion.group}/`)) : [];
    for (const path of bastionRevoked) await k.removeFromGroup(id, path);
    if (bastionRoles && access === 'none') await pool.query('DELETE FROM bastion_role_members WHERE sub = $1', [id]);
    const revokedNames = bastionRevoked.map((p) => p.slice(p.lastIndexOf('/') + 1));
    // Kein Admin mehr: auch keine Dienststellen im Vault (bei erneuter Vergabe neu zuordnen)
    if (before === 'admin') await pool.query('DELETE FROM site_admins WHERE sub = $1', [id]);
    // Admins haben eigene Zuordnungen, ohne Zugang braucht es keine
    if (access === 'admin' || access === 'none') await pool.query('DELETE FROM site_members WHERE sub = $1', [id]);
    // Neue Rolle: Oberflächen der alten Rolle entziehen, die der neuen vergeben
    const bastionPending = await syncRoles(req);
    // Neue Rechte/Entzug sofort wirksam; beim Vergeben 2FA-Einrichtung erzwingen (Werkbank verlangt OTP)
    await k.logout(id).catch(() => undefined);
    const otpRequired = access !== 'none' ? await k.requireOtpSetup(id).catch(() => false) : false;
    await writeAudit(pool, req, { action: 'user.access', entityType: 'user', entityId: user.username, details: { from: before, to: access, otpRequired, ...(bastionRevoked.length ? { bastionRevoked: revokedNames } : {}) } });
    return { ok: true, access, otpRequired, bastionRevoked: revokedNames, bastionPending };
  });

  // Recht für eine Oberfläche des Bastions vergeben oder entziehen (Gruppe <BASTION_GROUP>/<name>)
  app.put('/api/admin/users/:id/bastion/:app', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    if (!bastion) throw new HttpError(404, 'Bastion ist nicht eingerichtet (BASTION_URL)', 'not_configured');
    const id = idParam(req);
    const name = z.string().regex(/^[a-z0-9-]{1,40}$/).parse((req.params as { app: string }).app);
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    const { k, m, access } = await guard(req, id);
    const target = m.apps.find((a) => a.name === name);
    if (!target) throw new HttpError(404, `Oberfläche ${name} gibt es auf dem Bastion nicht`, 'unknown_app');
    const before = m.bastionMembers.get(name)!.has(id);
    if (bastionRoles) {
      const viaRole = (await bastionRoles.viaRole())(id, access).includes(name);
      if (viaRole && !enabled) throw new HttpError(409, `„${target.title}“ kommt über die Rolle der Person. Entziehen unter Einstellungen → Rollen.`, 'via_role');
      // Einzeln vergeben heißt: Der Abgleich der Rollen darf das Recht nicht mehr entfernen
      if (!viaRole && enabled) await pool.query('DELETE FROM bastion_role_members WHERE sub = $1 AND app = $2', [id, name]);
    }
    if (before === enabled) return { ok: true, app: name, enabled, otpRequired: false };
    const user = await k.getUser(id);
    let otpRequired = false;
    if (enabled) {
      try {
        await bastion.ensureGroup(k, target);
        await k.addToGroup(id, target.group);
      } catch (e) {
        if (e instanceof HttpError && e.statusCode === 404) {
          throw new HttpError(409, `Gruppe ${bastion.group} fehlt in Keycloak – zuerst die Keycloak-Einrichtung des Bastions ausführen (install.sh bzw. keycloak/keycloak-setup.sh im Repo vcenter-bastion).`, 'group_missing');
        }
        throw e;
      }
      // Der Bastion verlangt immer TOTP: Einrichtung beim nächsten Login erzwingen, falls noch kein Gerät
      otpRequired = await k.requireOtpSetup(id).catch(() => false);
    } else {
      await k.removeFromGroup(id, target.group);
      // Entzug sofort wirksam: Keycloak-Sitzungen beenden, der Bastion verliert die Sitzung bei der nächsten Erneuerung
      await k.logout(id).catch(() => undefined);
    }
    await writeAudit(pool, req, { action: enabled ? 'user.bastion_grant' : 'user.bastion_revoke', entityType: 'user', entityId: user.username,
      details: { app: name, title: target.title, group: target.group, otpRequired } });
    return { ok: true, app: name, enabled, otpRequired };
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

  app.delete('/api/admin/users/:id', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const id = idParam(req);
    const { confirm } = z.object({ confirm: line(1, 120) }).parse(req.body ?? {});
    const { k, m, access, me } = await guard(req, id, false);
    const user = await k.getUser(id);
    if (confirm.toLowerCase() !== user.username.toLowerCase()) throw new HttpError(400, 'Zur Bestätigung den Anmeldenamen genau eingeben.', 'confirm');
    if (access === 'admin' && m.admins.size <= 1) throw new HttpError(409, 'Der letzte Admin kann nicht gelöscht werden.', 'last_admin');
    if (access === 'none' && !(await createdHere([user])).has(user.username)) {
      await writeAudit(pool, req, { action: 'user.delete', entityType: 'user', entityId: user.username, outcome: 'denied', details: { reason: 'not_member' } });
      throw new HttpError(403, 'Dieses Konto hat keinen Werkbank-Zugang und wurde nicht in der Werkbank angelegt. Es gehört zum Service-Portal und wird dort verwaltet.', 'not_member');
    }
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username;
    await k.logout(id).catch(() => undefined);
    await k.deleteUser(id);
    // Werkbank-eigene Daten der Person; Protokoll, Aufgabenverlauf, Kommentare und Lagerjournal bleiben als Nachweis
    let cleanup: Record<string, number> | { error: string };
    try {
      const { rows } = await pool.query<{ links: string; tasks: string; totp: string; ssh_keys?: string }>(
        `WITH l AS (DELETE FROM user_links WHERE owner_sub = $1 RETURNING 1),
              lc AS (DELETE FROM link_categories WHERE owner_sub = $1 RETURNING 1),
              r AS (DELETE FROM notification_reads WHERE user_sub = $1 RETURNING 1),
              o AS (DELETE FROM vault_totp WHERE sub = $1 RETURNING 1),
              u AS (DELETE FROM vault_unlocks WHERE sub = $1 RETURNING 1),
              sa AS (DELETE FROM site_admins WHERE sub = $1 RETURNING 1),
              vl AS (DELETE FROM site_view_limits WHERE sub = $1 AND source = 'werkbank' RETURNING 1),
              bm AS (DELETE FROM bastion_role_members WHERE sub = $1 RETURNING 1),
              sm AS (DELETE FROM site_members WHERE sub = $1 RETURNING 1),
              p AS (DELETE FROM werkbank_people WHERE sub = $1 RETURNING 1),
              k AS (DELETE FROM vault_items WHERE (kind = 'ssh' OR rdp_only) AND owner_sub = $1 RETURNING 1),
              sn AS (DELETE FROM ssh_snippets WHERE owner_sub = $1 RETURNING 1),
              sb AS (DELETE FROM ssh_snippet_builtins_seen WHERE owner_sub = $1 RETURNING 1),
              ta AS (DELETE FROM task_assignees x USING tasks y WHERE y.id = x.task_id AND x.sub = $1 AND y.status <> 'done' RETURNING x.task_id),
              t AS (UPDATE tasks SET version = version + 1, updated_by = $2, updated_at = now() WHERE id IN (SELECT task_id FROM ta) RETURNING id),
              -- alle Teile sehen noch den Stand vor dem Löschen: vorher mit, nachher ohne die Person
              a AS (INSERT INTO task_activity (task_id, actor_name, field, old_value, new_value)
                    SELECT t.id, $2, 'assignee', left(string_agg(x.name, ', ' ORDER BY x.position), 300),
                           left(coalesce(string_agg(x.name, ', ' ORDER BY x.position) FILTER (WHERE x.sub <> $1), ''), 300)
                      FROM t JOIN task_assignees x ON x.task_id = t.id GROUP BY t.id RETURNING 1)
         SELECT (SELECT count(*) FROM l) AS links, (SELECT count(*) FROM t) AS tasks, (SELECT count(*) FROM o) AS totp, (SELECT count(*) FROM k) AS ssh_keys`,
        [id, me.name]);
      cleanup = { links: Number(rows[0]?.links ?? 0), tasks: Number(rows[0]?.tasks ?? 0), totp: Number(rows[0]?.totp ?? 0), sshKeys: Number(rows[0]?.ssh_keys ?? 0) };
    } catch (err) {
      req.log.warn({ err: (err as Error).name }, 'user delete cleanup failed');
      cleanup = { error: 'cleanup_failed' };
    }
    await writeAudit(pool, req, { action: 'user.delete', entityType: 'user', entityId: user.username, details: { access, name, ...cleanup } });
    return { ok: true, ...cleanup };
  });
}
export type { WerkbankAccess };
