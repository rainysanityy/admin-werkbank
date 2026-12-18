/**
 * Bastion (Repo vcenter-bastion): Oberflächen im Management-Netz (vCenter, IBM Storage Protect, Storage Protect Plus,
 * PowerProtect Data Manager, Proxy …) mit eigenem Recht je Oberfläche.
 *
 * Recht = Mitgliedschaft in der Keycloak-Untergruppe <BASTION_GROUP>/<name> (z. B. /Bastion/isp). Die Untergruppen erben
 * die Rolle „bastion-zugang“ der Elterngruppe; der Bastion prüft je Name die Gruppe (oauth2-proxy allowed_groups).
 *
 * Welche Oberflächen es gibt, veröffentlicht der Bastion unter <BASTION_URL>/apps.json (ohne Anmeldung, keine Geheimnisse).
 * Neue Oberflächen (install.sh add-web) erscheinen dadurch hier automatisch; fehlende Untergruppen legt die Werkbank an.
 * Ist der Bastion nicht erreichbar, gilt die zuletzt gelesene Liste bzw. die Untergruppen in Keycloak.
 */
import { z } from 'zod';
import type { KeycloakAdmin } from './keycloakAdmin.js';

export interface BastionApp { name: string; title: string; url: string | null; group: string }

const AppsJson = z.object({
  parent: z.string().optional(),
  apps: z.array(z.object({
    name: z.string().regex(/^[a-z0-9-]{1,40}$/),
    title: z.string().min(1).max(80),
    url: z.string().url().regex(/^https:\/\//),
    group: z.string().optional(),
  })).max(50),
});

export interface BastionOptions {
  /** Startseite des Bastions, z. B. https://bastion.mgmt.example.local */
  url: string;
  /** Elterngruppe in Keycloak, z. B. /Bastion */
  group: string;
  fetchImpl?: typeof fetch;
  /** Cache der Liste in ms (Standard 5 min) */
  ttlMs?: number;
}

export class BastionApps {
  readonly url: string;
  readonly group: string;
  private readonly fetchImpl: typeof fetch;
  private readonly ttl: number;
  private cache: { at: number; apps: BastionApp[] } | null = null;
  private ensured = new Set<string>();

  constructor(opts: BastionOptions) {
    this.url = opts.url.replace(/\/+$/, '');
    this.group = opts.group.replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.ttl = opts.ttlMs ?? 5 * 60_000;
  }

  groupOf(name: string): string { return `${this.group}/${name}`; }

  /** Oberflächen laut Bastion; Rückfall: letzte bekannte Liste, sonst Untergruppen in Keycloak, sonst nur vCenter */
  async list(kc: KeycloakAdmin | null): Promise<BastionApp[]> {
    if (this.cache && Date.now() - this.cache.at < this.ttl) return this.cache.apps;
    try {
      const res = await this.fetchImpl(`${this.url}/apps.json`, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = AppsJson.parse(await res.json());
      const apps = data.apps.map((a) => ({ name: a.name, title: a.title, url: a.url, group: this.groupOf(a.name) }));
      this.cache = { at: Date.now(), apps };
      return apps;
    } catch {
      if (this.cache) return this.cache.apps;
      if (kc) {
        try {
          const kids = await kc.subGroups(this.group);
          if (kids.length) return kids.map((g) => ({ name: g.name, title: g.name === 'vcenter' ? 'vCenter' : g.name, url: null, group: this.groupOf(g.name) }));
        } catch { /* Elterngruppe fehlt: unten */ }
      }
      return [{ name: 'vcenter', title: 'vCenter', url: null, group: this.groupOf('vcenter') }];
    }
  }

  /** Legt fehlende Untergruppen an (einmal je Prozess und Gruppe). Fehler (z. B. Elterngruppe fehlt) gehen an den Aufrufer. */
  async ensureGroup(kc: KeycloakAdmin, app: BastionApp): Promise<void> {
    if (this.ensured.has(app.name)) return;
    const kids = await kc.subGroups(this.group);
    if (!kids.some((g) => g.name === app.name)) await kc.createSubGroup(this.group, app.name);
    this.ensured.add(app.name);
  }
}
