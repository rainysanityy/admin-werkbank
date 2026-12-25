/**
 * Zugriffsüberprüfung (Rezertifizierung, nur Admins): Momentaufnahme, wer in Werkbank, Service-Portal und Keycloak
 * welche Gruppe bzw. Rolle hat (gemeinsamer Realm – die Portal-Rollen stehen dort), dazu die Seiten- und
 * Werkzeug-Freigaben der Werkbank-Rollen. Je Person „bleibt“ oder „entziehen“ mit Bemerkung, Abschluss erst, wenn
 * alle entschieden sind. Die Werkbank ändert dabei nichts in Keycloak – Entzüge setzt der Admin selbst um
 * (Einstellungen → Nutzer bzw. Portal/Keycloak); die Liste ist der Nachweis.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import type { AccessSnapshot, KcUser, KeycloakAdmin } from '../keycloakAdmin.js';
import { notify } from '../notify.js';
import { requireAdmin } from '../toolAccess.js';
import { HttpError, conflict, notFound, text, uuid } from '../util.js';

export type ReviewSystem = 'Werkbank' | 'Bastion' | 'Portal' | 'Keycloak';
export interface ReviewEntry { system: ReviewSystem; access: string; via: string }
export interface ReviewItem {
  key: string; username: string; name: string; email: string; enabled: boolean;
  entries: ReviewEntry[];
  decision: 'keep' | 'remove' | null; comment: string; decided_by: string | null; decided_at: string | null;
}

export function quarterOf(d = new Date()): string {
  return `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`;
}

const isWerkbank = (s: string) => /^\/?werkbank[-_]/i.test(s) || /^\/Werkbank-/i.test(s);

/** Oberflächen hinter dem vCenter-Bastion: Gruppen /<BASTION_GROUP>/<name>, Rolle bastion-zugang */
const isBastion = (s: string, parent: string) => s === parent || s.startsWith(`${parent}/`) || s === 'bastion-zugang';

/** Momentaufnahme → eine Zeile je Person mit allen Zugängen (sortiert: Werkbank, Portal, Keycloak; dann Name). */
export function buildItems(snap: AccessSnapshot, bastionGroup = '/Bastion'): ReviewItem[] {
  const systemOf = (name: string, roles: string[] = []): ReviewSystem =>
    isWerkbank(name) || roles.some(isWerkbank) ? 'Werkbank' : isBastion(name, bastionGroup) ? 'Bastion' : 'Portal';
  const byId = new Map<string, ReviewItem>();
  const add = (u: KcUser, e: ReviewEntry) => {
    let it = byId.get(u.id);
    if (!it) {
      it = { key: u.id, username: u.username, name: [u.firstName, u.lastName].filter(Boolean).join(' '), email: u.email ?? '', enabled: u.enabled !== false,
        entries: [], decision: null, comment: '', decided_by: null, decided_at: null };
      byId.set(u.id, it);
    }
    if (!it.entries.some((x) => x.system === e.system && x.access === e.access)) it.entries.push(e);
  };
  for (const g of snap.groups) {
    const via = g.realmRoles.length ? `Gruppe, Rollen: ${g.realmRoles.join(', ')}` : 'Gruppe';
    for (const u of g.members) {
      if (g.realmRoles.length || !g.kcAdminRoles?.length) add(u, { system: systemOf(g.path, g.realmRoles), access: g.path, via });
      for (const r of g.kcAdminRoles ?? []) add(u, { system: 'Keycloak', access: `realm-management: ${r}`, via: `über Gruppe ${g.path}` });
    }
  }
  for (const r of snap.roles) for (const u of r.members) add(u, { system: systemOf(r.name), access: `Rolle ${r.name}`, via: 'direkt zugewiesen' });
  for (const r of snap.keycloakAdmin) for (const u of r.members) add(u, { system: 'Keycloak', access: `realm-management: ${r.name}`, via: 'Adminrecht in Keycloak' });
  const order: Record<ReviewSystem, number> = { Werkbank: 0, Bastion: 1, Portal: 2, Keycloak: 3 };
  const items = [...byId.values()];
  for (const it of items) it.entries.sort((a, b) => order[a.system] - order[b.system] || a.access.localeCompare(b.access));
  return items.sort((a, b) => order[a.entries[0]!.system] - order[b.entries[0]!.system] || (a.name || a.username).localeCompare(b.name || b.username, 'de'));
}

const decisionBody = z.object({
  decision: z.enum(['keep', 'remove']).nullable(),
  comment: text(0, 500).default(''),
}).strict();

export async function accessReviewRoutes(app: FastifyInstance, opts: { pool: pg.Pool; kc: KeycloakAdmin | null; bastionGroup?: string }) {
  const { pool, kc } = opts;
  app.addHook('preHandler', async (req) => { if (req.url.startsWith('/api/access-reviews')) await requireAdmin(req); });

  app.get('/api/access-reviews', async () => {
    const { rows } = await pool.query(
      `SELECT id, period, created_at, created_by, completed_at, completed_by, jsonb_array_length(items) AS people,
              (SELECT count(*)::int FROM jsonb_array_elements(items) x WHERE x->>'decision' IS NOT NULL) AS decided,
              (SELECT count(*)::int FROM jsonb_array_elements(items) x WHERE x->>'decision' = 'remove') AS removals
         FROM access_reviews ORDER BY created_at DESC LIMIT 40`);
    const last = rows.find((r) => r.completed_at);
    return { reviews: rows, current: quarterOf(), enabled: kc !== null,
      due: !rows.some((r) => r.period === quarterOf()), lastCompleted: last?.completed_at ?? null };
  });

  app.post('/api/access-reviews', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    if (!kc) throw new HttpError(503, 'Nutzerverwaltung ist nicht eingerichtet (Client werkbank-admin-api) – ohne sie keine Abfrage der Rollen.', 'not_configured');
    const u = mustUser(req);
    const open = await pool.query('SELECT id FROM access_reviews WHERE completed_at IS NULL LIMIT 1');
    if (open.rows[0]) throw new HttpError(409, 'Es gibt noch eine offene Überprüfung. Erst abschließen.', 'review_open');
    const snap = await kc.accessSnapshot();
    const items = buildItems(snap, opts.bastionGroup);
    const pages = await pool.query('SELECT page, role, level FROM page_grants ORDER BY role, page');
    const tools = await pool.query('SELECT tool, role FROM tool_grants ORDER BY role, tool');
    const infra = await pool.query('SELECT app, role FROM bastion_role_grants ORDER BY role, app');
    const sources = { missing: snap.missing, pageGrants: pages.rows, toolGrants: tools.rows, infraGrants: infra.rows,
      groups: snap.groups.map((g) => ({ path: g.path, realmRoles: g.realmRoles, members: g.members.length })) };
    const { rows } = await pool.query<{ id: string }>(
      'INSERT INTO access_reviews (period, created_by, items, sources) VALUES ($1,$2,$3,$4) RETURNING id',
      [quarterOf(), u.username, JSON.stringify(items), JSON.stringify(sources)]);
    await writeAudit(pool, req, { action: 'access_review.create', entityType: 'access_review', entityId: rows[0]!.id,
      details: { period: quarterOf(), people: items.length, missing: snap.missing } });
    return { id: rows[0]!.id };
  });

  app.get('/api/access-reviews/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const { rows } = await pool.query('SELECT * FROM access_reviews WHERE id = $1', [id]);
    if (!rows[0]) throw notFound();
    return rows[0];
  });

  app.put('/api/access-reviews/:id/items/:key', async (req) => {
    const u = mustUser(req);
    const { id: rawId, key: rawKey } = req.params as { id: string; key: string };
    const id = uuid.parse(rawId); const key = uuid.parse(rawKey);
    const b = decisionBody.parse(req.body);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ items: ReviewItem[]; completed_at: Date | null }>('SELECT items, completed_at FROM access_reviews WHERE id = $1 FOR UPDATE', [id]);
      const r = rows[0];
      if (!r) throw notFound();
      if (r.completed_at) throw conflict('Die Überprüfung ist abgeschlossen und kann nicht mehr geändert werden.');
      const it = r.items.find((x) => x.key === key);
      if (!it) throw notFound();
      const before = it.decision;
      it.decision = b.decision; it.comment = b.comment;
      it.decided_by = b.decision ? u.username : null; it.decided_at = b.decision ? new Date().toISOString() : null;
      await client.query('UPDATE access_reviews SET items = $2 WHERE id = $1', [id, JSON.stringify(r.items)]);
      await writeAudit(client, req, { action: 'access_review.decide', entityType: 'access_review', entityId: id,
        details: { username: it.username, before, decision: b.decision, comment: b.comment.slice(0, 120) } });
      await client.query('COMMIT');
      return { item: it };
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  });

  app.post('/api/access-reviews/:id/complete', async (req) => {
    const u = mustUser(req);
    const id = uuid.parse((req.params as { id: string }).id);
    const { rows } = await pool.query<{ items: ReviewItem[]; completed_at: Date | null; period: string }>('SELECT items, completed_at, period FROM access_reviews WHERE id = $1', [id]);
    const r = rows[0];
    if (!r) throw notFound();
    if (r.completed_at) throw conflict('Bereits abgeschlossen.');
    const open = r.items.filter((x) => !x.decision).length;
    if (open) throw new HttpError(409, `Noch ${open} Person${open === 1 ? '' : 'en'} ohne Entscheidung.`, 'review_incomplete');
    const removals = r.items.filter((x) => x.decision === 'remove');
    await pool.query('UPDATE access_reviews SET completed_at = now(), completed_by = $2 WHERE id = $1 AND completed_at IS NULL', [id, u.username]);
    await writeAudit(pool, req, { action: 'access_review.complete', entityType: 'access_review', entityId: id,
      details: { period: r.period, people: r.items.length, removals: removals.map((x) => x.username) } });
    return { ok: true, removals: removals.length };
  });
}

/** Stündlich: einmal je Quartal in die Glocke, solange für das laufende Quartal keine Überprüfung angelegt ist. */
export async function accessReviewNotice(pool: pg.Pool): Promise<void> {
  const period = quarterOf();
  const { rows } = await pool.query('SELECT 1 FROM access_reviews WHERE period = $1 LIMIT 1', [period]);
  if (rows[0]) return;
  await notify(pool, { audience: 'admin', kind: 'access_review.due', severity: 'warning',
    title: `Zugriffsüberprüfung ${period} fällig`,
    body: 'Einmal im Quartal prüfen, wer in Werkbank, Service-Portal und Keycloak welche Rolle hat.',
    link: '/sicherheit/zugriffe', dedupeKey: `access-review:${period}` });
}
