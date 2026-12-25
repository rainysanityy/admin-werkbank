import type { FastifyInstance } from 'fastify';
import { isIP } from 'node:net';
import type pg from 'pg';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { mustUser } from '../auth.js';
import { withTx } from '../db.js';
import { freeAddresses, parseCidr } from '../ipv4.js';
import { requireSite, siteForNew, siteScope, vaultVisible } from '../sites.js';
import { conflict, HttpError, line, notFound, text, uuid } from '../util.js';
import { sameSite, SITES_ON } from '../sitesSwitch.js';

const ip = z.string().trim().refine((v) => isIP(v) !== 0, 'Ungültige IP-Adresse');
const mac = z.string().trim().regex(/^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/, 'MAC-Adresse im Format aa:bb:cc:dd:ee:ff');
const tags = z.array(line(1, 40)).max(20).default([]);

const subnetBody = z.object({
  cidr: z.string().trim().regex(/^[0-9a-fA-F:.]+\/\d{1,3}$/, 'Netz in CIDR-Schreibweise, z. B. 10.20.30.0/24'),
  name: line(1, 120),
  vlan: z.number().int().min(1).max(4094).nullable().default(null),
  gateway: ip.nullable().default(null),
  dns_servers: line(0, 200).default(''),
  location: line(0, 120).default(''),
  notes: text(0, 2000).default(''),
  // Dienststelle; beim Ändern ohne Angabe unverändert
  site_id: uuid.optional(),
  // Beim Wechsel der Dienststelle die Server des Netzes samt Monitoren mitnehmen
  move_hosts: z.boolean().default(false),
});

const hostBody = z.object({
  hostname: z.string().trim().regex(/^[A-Za-z0-9]([A-Za-z0-9.-]{0,252})$/, 'Hostname: Buchstaben, Ziffern, Punkt und Bindestrich'),
  ip,
  mac: mac.nullable().default(null),
  kind: z.enum(['server', 'vm', 'container', 'network', 'storage', 'printer', 'appliance', 'other']).default('server'),
  environment: z.enum(['prod', 'test', 'dev', 'other']).default('prod'),
  os: line(0, 120).default(''),
  purpose: line(0, 300).default(''),
  location: line(0, 120).default(''),
  responsible: line(0, 120).default(''),
  tags,
  notes: text(0, 4000).default(''),
  site_id: uuid.optional(),
});

function pgError(e: unknown): never {
  const err = e as { code?: string; constraint?: string };
  if (err.code === '23505' && err.constraint === 'hosts_ip_uniq') throw conflict('Diese IP-Adresse ist bereits einem anderen Eintrag zugeordnet.');
  if (err.code === '23505') throw conflict('Dieses Netz ist bereits erfasst.');
  if (err.code === '22P02' || err.code === '23514') throw new HttpError(400, 'Eingaben ungültig', 'validation_error');
  throw e;
}

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : String(v);
  // Formel-Injection in Tabellenkalkulationen verhindern
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Server mit Netz und schlechtestem Monitor-Status (Liste, Einzelansicht, Steckbrief) */
export const HOST_SELECT = `SELECT h.id, h.hostname, host(h.ip) AS ip, h.mac::text AS mac, h.kind, h.environment, h.os, h.purpose, h.location,
       h.responsible, h.tags, h.notes, h.updated_by, h.updated_at, h.site_id, (SELECT x.name FROM sites x WHERE x.id = h.site_id) AS site_name,
       (SELECT s.id FROM subnets s WHERE ${sameSite('s.site_id', 'h.site_id')} AND h.ip << s.cidr ORDER BY masklen(s.cidr) DESC LIMIT 1) AS subnet_id,
       (SELECT s.name FROM subnets s WHERE ${sameSite('s.site_id', 'h.site_id')} AND h.ip << s.cidr ORDER BY masklen(s.cidr) DESC LIMIT 1) AS subnet_name,
       (SELECT s.vlan FROM subnets s WHERE ${sameSite('s.site_id', 'h.site_id')} AND h.ip << s.cidr ORDER BY masklen(s.cidr) DESC LIMIT 1) AS vlan,
       (SELECT m.status FROM monitors m WHERE m.host_id = h.id AND m.enabled
          ORDER BY CASE m.status WHEN 'down' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END LIMIT 1) AS monitor_status
     FROM hosts h`;

/**
 * Server an eine andere Dienststelle geben: ihre Monitore gehen mit. Vault-Einträge bleiben, wo sie sind; gehören sie zu einer
 * dritten Dienststelle, verlieren sie den Verweis auf den Server, damit dort kein fremder Name steht.
 */
async function moveHosts(c: pg.PoolClient, ids: string[], site: string): Promise<void> {
  if (!ids.length) return;
  await c.query('UPDATE hosts SET site_id = $2, updated_at = now() WHERE id = ANY($1::uuid[])', [ids, site]);
  await c.query('UPDATE monitors SET site_id = $2, updated_at = now() WHERE host_id = ANY($1::uuid[])', [ids, site]);
  await c.query('UPDATE vault_items v SET host_id = NULL FROM sites s WHERE s.id = v.site_id AND NOT s.is_main AND v.site_id <> $2 AND v.host_id = ANY($1::uuid[])', [ids, site]);
}

export async function inventoryRoutes(app: FastifyInstance, opts: { pool: pg.Pool }): Promise<void> {
  const { pool } = opts;

  // ---------------- Netze ----------------
  app.get('/api/subnets', async (req) => {
    const { rows } = await pool.query(`
      SELECT s.*, host(s.gateway) AS gateway, x.name AS site_name, (SELECT count(*)::int FROM hosts h WHERE ${sameSite('h.site_id', 's.site_id')} AND h.ip << s.cidr) AS used
        FROM subnets s JOIN sites x ON x.id = s.site_id WHERE s.site_id = ANY($1::uuid[]) ORDER BY s.vlan NULLS LAST, s.cidr`, [await siteScope(pool, req)]);
    return rows.map((r: { cidr: string }) => ({ ...r, size: parseCidr(r.cidr)?.size ?? null }));
  });

  app.get('/api/subnets/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const site = await requireSite(pool, req, 'subnets', id);
    const s = await pool.query('SELECT s.*, host(s.gateway) AS gateway, x.name AS site_name FROM subnets s JOIN sites x ON x.id = s.site_id WHERE s.id = $1', [id]);
    const subnet = s.rows[0] as { cidr: string; gateway: string | null } | undefined;
    if (!subnet) throw notFound();
    const hosts = await pool.query(`SELECT id, hostname, host(ip) AS ip, kind, environment, os, purpose, responsible
                                      FROM hosts WHERE ip << $1::cidr AND ${sameSite('site_id', '$2::uuid')} ORDER BY ip`, [subnet.cidr, site]);
    const used = hosts.rows.map((h: { ip: string }) => h.ip);
    if (subnet.gateway) used.push(subnet.gateway);
    const range = parseCidr(subnet.cidr);
    return { subnet: { ...subnet, size: range?.size ?? null }, hosts: hosts.rows, free: freeAddresses(subnet.cidr, used, 12) };
  });

  app.post('/api/subnets', async (req, reply) => {
    const b = subnetBody.parse(req.body);
    const site = await siteForNew(pool, mustUser(req), b.site_id);
    try {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO subnets (cidr, name, vlan, gateway, dns_servers, location, notes, updated_by, site_id)
         VALUES ($1::cidr,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [b.cidr, b.name, b.vlan, b.gateway, b.dns_servers, b.location, b.notes, req.user!.username, site]);
      await writeAudit(pool, req, { action: 'subnet.create', entityType: 'subnet', entityId: rows[0]!.id, details: { cidr: b.cidr, name: b.name } });
      reply.code(201);
      return rows[0];
    } catch (e) {
      if ((e as { code?: string }).code === '22P02') throw new HttpError(400, 'Ungültiges Netz (Hostbits gesetzt? z. B. 10.0.0.0/24 statt 10.0.0.5/24)', 'validation_error');
      pgError(e);
    }
  });

  app.put('/api/subnets/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = subnetBody.parse(req.body);
    const from = await requireSite(pool, req, 'subnets', id);
    const to = b.site_id && b.site_id !== from ? await siteForNew(pool, mustUser(req), b.site_id) : from;
    let moved = 0;
    try {
      moved = await withTx(pool, async (c) => {
        const hosts = to !== from && b.move_hosts
          ? (await c.query<{ id: string }>('SELECT h.id FROM hosts h JOIN subnets s ON s.id = $1 AND h.site_id = s.site_id AND h.ip << s.cidr FOR UPDATE OF h', [id])).rows.map((h) => h.id) : [];
        const r = await c.query(
          `UPDATE subnets SET cidr=$1::cidr, name=$2, vlan=$3, gateway=$4, dns_servers=$5, location=$6, notes=$7, updated_by=$8, updated_at=now(), site_id=$10 WHERE id=$9`,
          [b.cidr, b.name, b.vlan, b.gateway, b.dns_servers, b.location, b.notes, req.user!.username, id, to]);
        if (!r.rowCount) throw notFound();
        await moveHosts(c, hosts, to);
        return hosts.length;
      });
    } catch (e) { if (e instanceof HttpError) throw e; pgError(e); }
    await writeAudit(pool, req, { action: 'subnet.update', entityType: 'subnet', entityId: id, details: { cidr: b.cidr, name: b.name, ...(to !== from ? { moved_site: true, hosts: moved } : {}) } });
    return { ok: true, moved };
  });

  app.delete('/api/subnets/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const siteId = await requireSite(pool, req, 'subnets', id);
    const r = await pool.query<{ cidr: string }>('DELETE FROM subnets WHERE id = $1 RETURNING cidr::text', [id]);
    if (!r.rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'subnet.delete', entityType: 'subnet', entityId: id, siteId, details: { cidr: r.rows[0].cidr } });
    return { ok: true };
  });

  // ---------------- Server / Geräte ----------------

  app.get('/api/hosts', async (req) => (await pool.query(`${HOST_SELECT} WHERE h.site_id = ANY($1::uuid[]) ORDER BY h.ip`, [await siteScope(pool, req)])).rows);

  app.get('/api/hosts/export.csv', async (req, reply) => {
    const { rows } = await pool.query(`${HOST_SELECT} WHERE h.site_id = ANY($1::uuid[]) ORDER BY h.ip`, [await siteScope(pool, req)]);
    const cols = [...(SITES_ON ? ['site_name'] : []), 'hostname', 'ip', 'mac', 'kind', 'environment', 'os', 'purpose', 'location', 'responsible', 'subnet_name', 'vlan', 'tags', 'notes'];
    const body = [cols.join(';'), ...rows.map((r: Record<string, unknown>) => cols.map((c) => csvCell(r[c])).join(';'))].join('\r\n') + '\r\n';
    await writeAudit(pool, req, { action: 'host.export', entityType: 'host', details: { count: rows.length } });
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="server-ip-liste.csv"');
    return '﻿' + body; // BOM, damit Excel UTF-8 erkennt
  });

  app.get('/api/hosts/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    await requireSite(pool, req, 'hosts', id);
    const h = await pool.query(`${HOST_SELECT} WHERE h.id = $1`, [id]);
    if (!h.rows[0]) throw notFound();
    const admin = req.user?.role === 'admin'; // Vault-Einträge am Server sehen nur Admins
    const [monitors, vault] = await Promise.all([
      pool.query('SELECT id, name, kind, status, last_message FROM monitors WHERE host_id = $1 ORDER BY name', [id]),
      admin ? pool.query(`SELECT v.id, v.name, v.kind, v.cert_not_after FROM vault_items v WHERE v.host_id = $1 AND ${vaultVisible('$2')} ORDER BY v.name`, [id, req.user!.sub]) : { rows: [] },
    ]);
    return { host: h.rows[0], monitors: monitors.rows, vault: vault.rows };
  });

  const hostValues = (b: z.infer<typeof hostBody>) => [b.hostname, b.ip, b.mac, b.kind, b.environment, b.os, b.purpose, b.location, b.responsible, b.tags, b.notes];

  /** Der Index gilt je Dienststelle; ohne Trennung gibt es jede IP-Adresse insgesamt nur einmal */
  const ipFree = async (ip: string, self: string | null) => {
    if (!SITES_ON && (await pool.query('SELECT 1 FROM hosts WHERE ip = $1::inet AND id IS DISTINCT FROM $2::uuid LIMIT 1', [ip, self])).rowCount) {
      throw conflict('Diese IP-Adresse ist bereits einem anderen Eintrag zugeordnet.');
    }
  };

  app.post('/api/hosts', async (req, reply) => {
    const b = hostBody.parse(req.body);
    await ipFree(b.ip, null);
    const site = await siteForNew(pool, mustUser(req), b.site_id);
    try {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO hosts (hostname, ip, mac, kind, environment, os, purpose, location, responsible, tags, notes, updated_by, site_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`, [...hostValues(b), req.user!.username, site]);
      await writeAudit(pool, req, { action: 'host.create', entityType: 'host', entityId: rows[0]!.id, details: { hostname: b.hostname, ip: b.ip } });
      reply.code(201);
      return rows[0];
    } catch (e) { pgError(e); }
  });

  app.put('/api/hosts/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = hostBody.parse(req.body);
    const from = await requireSite(pool, req, 'hosts', id);
    if (b.ip !== (await pool.query<{ ip: string }>('SELECT host(ip) AS ip FROM hosts WHERE id = $1', [id])).rows[0]?.ip) await ipFree(b.ip, id);
    const to = b.site_id && b.site_id !== from ? await siteForNew(pool, mustUser(req), b.site_id) : from;
    try {
      await withTx(pool, async (c) => {
        const r = await c.query(
          `UPDATE hosts SET hostname=$1, ip=$2, mac=$3, kind=$4, environment=$5, os=$6, purpose=$7, location=$8, responsible=$9, tags=$10,
                  notes=$11, updated_by=$12, updated_at=now(), site_id=$14 WHERE id=$13`, [...hostValues(b), req.user!.username, id, to]);
        if (!r.rowCount) throw notFound();
        if (to !== from) await moveHosts(c, [id], to);
      });
    } catch (e) { if (e instanceof HttpError) throw e; pgError(e); }
    await writeAudit(pool, req, { action: 'host.update', entityType: 'host', entityId: id, details: { hostname: b.hostname, ip: b.ip, ...(to !== from ? { moved_site: true } : {}) } });
    return { ok: true };
  });

  app.delete('/api/hosts/:id', async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const siteId = await requireSite(pool, req, 'hosts', id);
    const r = await pool.query<{ hostname: string; ip: string }>('DELETE FROM hosts WHERE id = $1 RETURNING hostname, host(ip) AS ip', [id]);
    if (!r.rows[0]) throw notFound();
    await writeAudit(pool, req, { action: 'host.delete', entityType: 'host', entityId: id, siteId, details: r.rows[0] });
    return { ok: true };
  });
}
