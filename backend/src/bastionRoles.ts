/**
 * Infrastruktur je Rolle (Einstellungen → Rollen): Oberflächen des vCenter-Bastions für UHD, Abteilungsleiter oder Externe.
 *
 * Der Bastion prüft allein die Keycloak-Gruppe <BASTION_GROUP>/<name>. Eine Rollenfreigabe wird deshalb in echte
 * Mitgliedschaften umgesetzt: Jede Person der Rolle kommt in die Gruppe, beim Entzug wieder heraus (Sitzungen enden).
 *
 *  - bastion_role_members merkt sich, welche Mitgliedschaft aus einer Rolle stammt. Nur diese werden entfernt;
 *    wer eine Oberfläche einzeln bekommen hat, behält sie.
 *  - Der Abgleich ist wiederholbar und läuft nach jeder Änderung an Rollen, Zugängen und Dienststellen sowie alle fünf Minuten
 *    (neue Mitglieder aus Keycloak, Nachholen nach einem Ausfall).
 *  - Nur Personen der Haupt-Dienststelle: Andere bekommen Oberflächen nur mit ausdrücklichem Recht (siteGate.ts).
 *  - Admins sind ausgenommen: Oberflächen für Admins vergibt immer eine andere Admin-Person einzeln.
 */
import type pg from 'pg';
import { writeAudit } from './audit.js';
import type { BastionApps } from './bastion.js';
import { accessFromGroups, WERKBANK_GROUPS, type KeycloakAdmin, type WerkbankAccess } from './keycloakAdmin.js';
import { HttpError } from './util.js';
import type { FastifyRequest } from 'fastify';
import { SITES_ON } from './sitesSwitch.js';

export const BASTION_ROLES = ['uhd', 'lead', 'extern'] as const;
export type BastionRole = (typeof BASTION_ROLES)[number];
export interface BastionRoleGrant { app: string; role: BastionRole; granted_by: string; granted_at: string }
export interface SyncResult { added: number; removed: number; failed: number }

const isGone = (e: unknown) => e instanceof HttpError && e.statusCode === 404;

export class BastionRoles {
  /** Abgleiche laufen nacheinander, sonst könnten sich Vergabe und Entzug überholen */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly pool: pg.Pool, private readonly kc: KeycloakAdmin, readonly bastion: BastionApps) {}

  async grants(): Promise<BastionRoleGrant[]> {
    return (await this.pool.query<BastionRoleGrant>('SELECT app, role, granted_by, granted_at FROM bastion_role_grants ORDER BY app, role')).rows;
  }

  /** Oberflächen, die eine Person über ihre Rolle bekommt; für viele Personen einmal laden und mehrfach fragen */
  async viaRole(): Promise<(sub: string, access: WerkbankAccess) => string[]> {
    const [grants, main] = await Promise.all([this.grants(), this.mainMembers()]);
    return (sub, access) => (!SITES_ON || main.has(sub) ? grants.filter((g) => g.role === access).map((g) => g.app) : []);
  }

  private async mainMembers(): Promise<Set<string>> {
    return new Set((await this.pool.query<{ sub: string }>('SELECT m.sub FROM site_members m JOIN sites s ON s.id = m.site_id WHERE s.is_main')).rows.map((r) => r.sub));
  }

  /** Werkbank-Zugang aller Personen mit einer der Rollen (Admin geht vor) */
  async people(): Promise<Map<string, WerkbankAccess>> {
    const [admins, uhd, lead, extern] = await Promise.all([this.kc.groupMemberIds(WERKBANK_GROUPS.admin), this.kc.groupMemberIds(WERKBANK_GROUPS.uhd),
      this.kc.groupMemberIds(WERKBANK_GROUPS.lead), this.kc.groupMemberIds(WERKBANK_GROUPS.extern)]);
    return new Map([...uhd, ...lead, ...extern].map((id) => [id, accessFromGroups(id, admins, uhd, lead, extern)]));
  }

  /** Gleicht die Gruppen mit den Rollenfreigaben ab. Einzelne Fehler zählen als „failed“ und werden beim nächsten Lauf nachgeholt. */
  sync(req: FastifyRequest | null = null): Promise<SyncResult> {
    const run = this.queue.then(() => this.run(req));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async run(req: FastifyRequest | null): Promise<SyncResult> {
    const result: SyncResult = { added: 0, removed: 0, failed: 0 };
    const [grants, tracked] = await Promise.all([this.grants(),
      this.pool.query<{ sub: string; app: string }>('SELECT sub, app FROM bastion_role_members').then((r) => r.rows)]);
    if (!grants.length && !tracked.length) return result;
    const [people, viaRole] = await Promise.all([this.people(), this.viaRole()]);
    const wanted = (sub: string, app: string) => viaRole(sub, people.get(sub) ?? 'none').includes(app);

    // Zuerst entziehen
    for (const t of tracked.filter((x) => !wanted(x.sub, x.app))) {
      try {
        await this.kc.removeFromGroup(t.sub, this.bastion.groupOf(t.app)).catch((e) => { if (!isGone(e)) throw e; });
        await this.kc.logout(t.sub).catch(() => undefined);
        await this.pool.query('DELETE FROM bastion_role_members WHERE sub = $1 AND app = $2', [t.sub, t.app]);
        await this.audit(req, 'user.bastion_revoke', t.sub, t.app);
        result.removed++;
      } catch { result.failed++; }
    }

    for (const app of new Set(grants.map((g) => g.app))) {
      const subs = [...people.keys()].filter((sub) => wanted(sub, app));
      if (!subs.length) continue;
      const group = this.bastion.groupOf(app);
      let members: Set<string>;
      try {
        await this.bastion.ensureGroup(this.kc, { name: app, title: app, url: null, group });
        members = await this.kc.groupMemberIds(group);
      } catch { result.failed += subs.length; continue; }
      for (const sub of subs.filter((s) => !members.has(s))) {
        try {
          // Erst merken, dann vergeben: Bricht es dazwischen ab, bleibt nie ein Recht zurück, das wie einzeln vergeben aussieht
          await this.pool.query('INSERT INTO bastion_role_members (sub, app) VALUES ($1,$2) ON CONFLICT DO NOTHING', [sub, app]);
          await this.kc.addToGroup(sub, group);
          await this.kc.requireOtpSetup(sub).catch(() => false);
          await this.audit(req, 'user.bastion_grant', sub, app);
          result.added++;
        } catch { result.failed++; }
      }
    }
    return result;
  }

  private async audit(req: FastifyRequest | null, action: string, sub: string, app: string): Promise<void> {
    const username = await this.kc.getUser(sub).then((u) => u.username, () => sub);
    await writeAudit(this.pool, req, { action, entityType: 'user', entityId: username, details: { app, group: this.bastion.groupOf(app), via: 'rolle' } });
  }
}
