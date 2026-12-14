/**
 * Welche Rolle darf welches Werkzeug nutzen?
 * Admins: alle. UHD und Abteilungsleiter: nur, was ein Admin unter Werkzeuge → Berechtigungen freigibt
 * (Tabelle tool_grants, Default-Deny). Werkzeuge mit Server-Anteil prüfen das im Backend (requireTool);
 * reine Browser-Werkzeuge (Rechner, Generator) blendet die Oberfläche aus – sie verarbeiten keine Server-Daten.
 */
import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import { writeAudit } from './audit.js';
import { mustUser } from './auth.js';
import { HttpError } from './util.js';

export const TOOL_CATALOG = [
  { id: 'csv-ersteller', name: 'CSV-Ersteller (PKI-Karten)', server: true },
  { id: 'whiteboard', name: 'Whiteboard', server: true },
  { id: 'subnetz', name: 'Subnetz-Rechner', server: false },
  { id: 'chmod', name: 'chmod-Rechner', server: false },
  { id: 'cron', name: 'Cron-Erklärer', server: false },
  { id: 'kennwort', name: 'Kennwort-Generator', server: false },
  { id: 'zertifikat', name: 'Zertifikat auslesen', server: true },
  { id: 'konverter', name: 'Datei-Konverter', server: false },
  { id: 'nhsecure-antrag', name: 'nH-Secure-Antrag (Excel)', server: false },
] as const;
export type ToolId = (typeof TOOL_CATALOG)[number]['id'];
export const TOOL_IDS = TOOL_CATALOG.map((t) => t.id) as ToolId[];
export const GRANTABLE_ROLES = ['uhd', 'lead', 'extern'] as const;
export type GrantRole = (typeof GRANTABLE_ROLES)[number];

export class ToolAccess {
  private cache: { at: number; grants: Map<GrantRole, Set<string>> } | null = null;
  constructor(private readonly pool: pg.Pool) {}

  invalidate(): void { this.cache = null; }

  async grants(): Promise<Map<GrantRole, Set<string>>> {
    if (this.cache && Date.now() - this.cache.at < 15_000) return this.cache.grants;
    const { rows } = await this.pool.query<{ tool: string; role: GrantRole }>('SELECT tool, role FROM tool_grants');
    const grants = new Map<GrantRole, Set<string>>(GRANTABLE_ROLES.map((r) => [r, new Set<string>()]));
    for (const r of rows) grants.get(r.role)?.add(r.tool);
    this.cache = { at: Date.now(), grants };
    return grants;
  }

  async allowedFor(role: string): Promise<ToolId[]> {
    if (role === 'admin') return [...TOOL_IDS];
    if (role !== 'uhd' && role !== 'lead' && role !== 'extern') return [];
    const g = (await this.grants()).get(role)!;
    return TOOL_IDS.filter((t) => g.has(t));
  }

  /** preHandler: Werkzeug freigegeben? Sonst 403 + Protokoll (auth.denied). */
  require(tool: ToolId) {
    return async (req: FastifyRequest): Promise<void> => {
      const u = mustUser(req);
      if ((await this.allowedFor(u.role)).includes(tool)) return;
      await writeAudit(this.pool, req, { action: 'auth.denied', entityType: 'tool', entityId: tool, outcome: 'denied',
        details: { reason: 'tool_not_granted', role: u.role, route: req.routeOptions.url ?? req.url } });
      throw new HttpError(403, 'Dieses Werkzeug ist für Ihre Rolle nicht freigegeben.', 'tool_not_granted');
    };
  }
}

export const requireAdmin = async (req: FastifyRequest): Promise<void> => {
  if (mustUser(req).role !== 'admin') throw new HttpError(403, 'Nur für Admins', 'admin_only');
};
