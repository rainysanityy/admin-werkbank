import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import { writeAudit } from './audit.js';
import type { AuthUser } from './auth.js';

/**
 * SSH-Schlüssel aus der Zeit vor dem Besitz-Feld (Migration 025) nachträglich der hochladenden Person zuordnen.
 *
 * 025 hat den Besitz nur über werkbank_people zugeordnet. Das klappte nicht, wenn die Person dort (noch) fehlte,
 * der Anmeldename anders geschrieben war oder es zum Anmeldenamen eine alte Keycloak-ID gab (Realm neu eingerichtet).
 * Hier übernimmt die angemeldete Person ihre eigenen Schlüssel: angelegt unter ihrem Anmeldenamen (created_by)
 * und bisher ohne Besitz oder im Besitz einer alten ID desselben Anmeldenamens. Schlüssel anderer Personen bleiben unberührt.
 */
export async function claimLegacySshKeys(pool: pg.Pool, req: FastifyRequest, u: AuthUser): Promise<void> {
  if (u.role === 'integration') return;
  const { rows } = await pool.query<{ id: string; name: string; prev: string | null }>(
    `UPDATE vault_items v SET owner_sub = $1, owner_name = $3
       FROM (SELECT id, owner_sub AS prev FROM vault_items WHERE kind = 'ssh' AND lower(created_by) = lower($2) AND owner_sub IS DISTINCT FROM $1) o
      WHERE v.id = o.id
        AND (o.prev IS NULL OR NOT EXISTS (SELECT 1 FROM werkbank_people p WHERE p.sub = o.prev AND lower(p.username) <> lower($2)))
      RETURNING v.id, v.name, o.prev`,
    [u.sub.slice(0, 100), u.username, (u.name || u.username).slice(0, 160)]);
  for (const r of rows) {
    await writeAudit(pool, req, { action: 'vault.ssh.owner', entityType: 'vault', entityId: r.id, details: { name: r.name, reason: r.prev ? 'stale_owner' : 'no_owner' } });
  }
}

/**
 * RDP-Zugänge (Kennwort-Einträge mit rdp_only) gehören wie SSH-Schlüssel einer Person: der, die sie angelegt hat.
 * Gleiche Regel wie oben: die angemeldete Person übernimmt eigene Einträge (created_by) ohne Besitz
 * oder im Besitz einer alten ID desselben Anmeldenamens. Einträge anderer Personen bleiben unberührt.
 */
export async function claimLegacyRdpCredentials(pool: pg.Pool, req: FastifyRequest, u: AuthUser): Promise<void> {
  if (u.role === 'integration') return;
  const { rows } = await pool.query<{ id: string; name: string; prev: string | null }>(
    `UPDATE vault_items v SET owner_sub = $1, owner_name = $3
       FROM (SELECT id, owner_sub AS prev FROM vault_items WHERE kind = 'password' AND rdp_only AND lower(created_by) = lower($2) AND owner_sub IS DISTINCT FROM $1) o
      WHERE v.id = o.id
        AND (o.prev IS NULL OR NOT EXISTS (SELECT 1 FROM werkbank_people p WHERE p.sub = o.prev AND lower(p.username) <> lower($2)))
      RETURNING v.id, v.name, o.prev`,
    [u.sub.slice(0, 100), u.username, (u.name || u.username).slice(0, 160)]);
  for (const r of rows) {
    await writeAudit(pool, req, { action: 'vault.rdp.owner', entityType: 'vault', entityId: r.id, details: { name: r.name, reason: r.prev ? 'stale_owner' : 'no_owner' } });
  }
}

/** SQL-Bedingung: RDP-Zugänge anderer Personen ausblenden (Alias v, Parameter = eigene sub). */
export const hideForeignRdp = (param: string) => `NOT (v.rdp_only AND v.owner_sub IS NOT NULL AND v.owner_sub <> ${param})`;
