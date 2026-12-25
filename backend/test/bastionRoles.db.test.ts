/**
 * Infrastruktur je Rolle gegen PostgreSQL: Eine Rollenfreigabe wird zur echten Gruppenmitgliedschaft in Keycloak (die der
 * vCenter-Bastion prüft), der Entzug greift, einzeln vergebene Rechte bleiben, niemand schaltet sich selbst frei.
 * Keycloak als Attrappe. Läuft nur mit TEST_DB_HOST.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { BastionApps } from '../src/bastion.js';
import { BastionRoles } from '../src/bastionRoles.js';
import type { KeycloakAdmin } from '../src/keycloakAdmin.js';
import { HttpError } from '../src/util.js';
import { allSites } from './siteHelper.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';

const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.test';
const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const [ANNA, BERT, UWE, ULLA, LEO] = [id(1), id(2), id(3), id(4), id(5)];

/** Keycloak-Attrappe: Gruppen mit Mitgliedern; „down“ = nicht erreichbar */
function fakeKc() {
  const groups = new Map<string, Set<string>>();
  const s = { groups, down: false, noRemove: false, logouts: [] as string[], otp: [] as string[] };
  const up = () => { if (s.down) throw new HttpError(502, 'Keycloak nicht erreichbar', 'idp_error'); };
  const need = (p: string) => { up(); const g = groups.get(p); if (!g) throw new HttpError(404, 'fehlt', 'not_found'); return g; };
  const kc = {
    groupId: async (p: string) => { need(p); return p; },
    groupMemberIds: async (p: string) => { up(); return new Set(groups.get(p) ?? []); },
    subGroups: async (p: string) => { need(p); return [...groups.keys()].filter((x) => x.startsWith(`${p}/`)).map((x) => ({ name: x.split('/').pop()!, path: x })); },
    createSubGroup: async (p: string, n: string) => { need(p); groups.set(`${p}/${n}`, new Set()); },
    addToGroup: async (u: string, p: string) => { need(p).add(u); },
    removeFromGroup: async (u: string, p: string) => { if (s.noRemove) throw new HttpError(502, 'Fehler', 'idp_error'); need(p).delete(u); },
    userGroups: async (u: string) => { up(); return [...groups].filter(([, m]) => m.has(u)).map(([p]) => p); },
    getUser: async (u: string) => { up(); return { id: u, username: `u-${u.slice(0, 4)}`, enabled: true }; },
    credentials: async () => [],
    requireOtpSetup: async (u: string) => { s.otp.push(u); return true; },
    logout: async (u: string) => { up(); s.logouts.push(u); },
  };
  return { s, kc: kc as unknown as KeycloakAdmin };
}

describe.skipIf(!HOST)('Infrastruktur je Rolle', () => {
  let pool: pg.Pool;
  let key: KeyLike;
  let jwks: ReturnType<typeof createLocalJWKSet>;
  let app: FastifyInstance;
  let roles: BastionRoles;
  let s: ReturnType<typeof fakeKc>['s'];
  const G = (p: string) => [...(s.groups.get(p) ?? [])].sort();
  const call = async (method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: object, sub = ANNA, role = 'werkbank-admin') => {
    const t = await new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: 'anna', name: 'Anna', realm_access: { roles: [role] }, amr: ['pwd', 'otp'], sid: 's1' })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer('https://kc/realms/itportal').setAudience('werkbank-api').setSubject(sub).setIssuedAt().setExpirationTime('5m').sign(key);
    const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${t}`, origin: ORIGIN } });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  };
  const grant = (...g: string[]) => call('PUT', '/api/admin/roles/infrastruktur', { grants: g.map((x) => { const [a, role] = x.split('|'); return { app: a, role }; }) });

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    jwks = createLocalJWKSet({ keys: [jwk] });
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
  });
  beforeEach(async () => {
    await pool.query('DELETE FROM bastion_role_grants'); await pool.query('DELETE FROM bastion_role_members');
    await pool.query('DELETE FROM site_members WHERE sub = ANY($1)', [[UWE, ULLA, LEO]]);
    await allSites(pool, ANNA, BERT, UWE, ULLA, LEO);
    await app?.close();
    const f = fakeKc();
    s = f.s;
    s.groups.set('/Werkbank-Admins', new Set([ANNA, BERT]));
    s.groups.set('/Werkbank-UHD', new Set([UWE, ULLA]));
    s.groups.set('/Werkbank-Abteilungsleiter', new Set([LEO]));
    s.groups.set('/Bastion', new Set()); s.groups.set('/Bastion/vcenter', new Set([ANNA])); s.groups.set('/Bastion/isp', new Set([ULLA]));
    const apps = ['vcenter', 'isp', 'proxy'].map((name) => ({ name, title: name.toUpperCase(), url: `https://${name}.mgmt.example.local/` }));
    const bastion = new BastionApps({ url: 'https://bastion.mgmt.example.local', group: '/Bastion', fetchImpl: (async () => new Response(JSON.stringify({ apps }))) as unknown as typeof fetch });
    roles = new BastionRoles(pool, f.kc, bastion);
    app = await buildApp({ pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, null, null), kc: f.kc, bastion, bastionRoles: roles,
      auth: { issuer: 'https://kc/realms/itportal', audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks, requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', externRole: 'werkbank-extern', requireMfa: true } });
  });
  afterAll(async () => {
    if (!HOST) return;
    await pool.query('DELETE FROM bastion_role_grants'); await pool.query('DELETE FROM bastion_role_members');
    for (const t of ['site_members', 'site_admins']) await pool.query(`DELETE FROM ${t} WHERE sub = ANY($1)`, [[ANNA, BERT, UWE, ULLA, LEO]]);
    await pool.query('DELETE FROM werkbank_people WHERE sub = ANY($1)', [[ANNA, BERT, UWE, ULLA, LEO]]);
    await app.close(); await pool.end();
  });

  it('Freigabe gibt allen der Rolle den echten Zugriff (Gruppe, TOTP, Menüpunkt), anderen nicht', async () => {
    const r = await grant('proxy|uhd');
    expect(r.body).toMatchObject({ ok: true, added: 2, removed: 0, pending: false });
    expect(G('/Bastion/proxy')).toEqual([UWE, ULLA].sort()); // fehlende Gruppe wurde angelegt
    expect(s.otp).toContain(UWE);
    expect((await call('GET', '/api/me', undefined, UWE, 'werkbank-uhd')).body.bastion.apps.map((a: { name: string }) => a.name)).toEqual(['proxy']);
    expect((await call('GET', '/api/me', undefined, LEO, 'werkbank-abteilungsleiter')).body.bastion.apps).toEqual([]);
    expect((await call('GET', '/api/admin/roles')).body.infrastructure).toMatchObject({ apps: [{ name: 'vcenter' }, { name: 'isp' }, { name: 'proxy' }], grants: [{ app: 'proxy', role: 'uhd', granted_by: 'anna' }] });
  });

  it('Entzug nimmt nur, was über die Rolle kam, und beendet die Sitzungen', async () => {
    await grant('isp|uhd');
    expect(G('/Bastion/isp')).toEqual([UWE, ULLA].sort());
    const r = await grant();
    expect(r.body).toMatchObject({ added: 0, removed: 1, pending: false });
    expect(G('/Bastion/isp')).toEqual([ULLA]); // einzeln vergeben
    expect(s.logouts).toEqual([UWE]);
  });

  it('Rollenwechsel und „Kein Zugang“ ziehen die Rechte nach', async () => {
    await grant('proxy|uhd', 'vcenter|lead');
    await call('PUT', `/api/admin/users/${UWE}/access`, { access: 'lead' });
    expect(G('/Bastion/proxy')).toEqual([ULLA]);
    expect(G('/Bastion/vcenter')).toEqual([ANNA, UWE, LEO].sort());
    await call('PUT', `/api/admin/users/${UWE}/access`, { access: 'none' });
    expect(G('/Bastion/vcenter')).toEqual([ANNA, LEO].sort());
    expect((await pool.query('SELECT 1 FROM bastion_role_members WHERE sub = $1', [UWE])).rowCount).toBe(0);
  });

  it('Dienststelle direkt beim Vergeben der Rolle, auch vor der ersten Anmeldung und nach einem Rollenwechsel', async () => {
    const NEU = id(6);
    const main = (await pool.query<{ id: string }>('SELECT id FROM sites WHERE is_main')).rows[0]!.id;
    const at = async (t: string) => (await pool.query<{ site_id: string }>(`SELECT site_id FROM ${t} WHERE sub = $1`, [NEU])).rows.map((r) => r.site_id);
    const put = () => call('PUT', `/api/sites/people/${NEU}`, { sites: [main], view: { all: true } });
    try {
      expect(await put()).toMatchObject({ status: 400, body: { error: 'site_person_unknown' } });
      expect((await call('PUT', `/api/admin/users/${NEU}/access`, { access: 'uhd' })).status).toBe(200);
      await grant('proxy|uhd');
      expect(G('/Bastion/proxy')).not.toContain(NEU);
      expect((await put()).status).toBe(200);
      expect([await at('site_members'), await at('site_admins')]).toEqual([[main], []]);
      expect((await call('GET', '/api/sites')).body).toMatchObject({ userAdmin: true });
      // Ohne neue Anmeldung wird aus dem Help-Desk ein Admin: Die Zuordnung landet bei den Admins
      expect((await call('PUT', `/api/admin/users/${NEU}/access`, { access: 'admin' })).status).toBe(200);
      expect(await at('site_members')).toEqual([]);
      expect((await put()).status).toBe(200);
      expect([await at('site_members'), await at('site_admins')]).toEqual([[], [main]]);
    } finally {
      for (const t of ['site_members', 'site_admins', 'site_view_limits', 'werkbank_people']) await pool.query(`DELETE FROM ${t} WHERE sub = $1`, [NEU]);
    }
  });

  it('andere Dienststellen bekommen nichts über die Rolle; Austragen aus der Haupt-Dienststelle entzieht sofort', async () => {
    const main = (await pool.query<{ id: string }>('SELECT id FROM sites WHERE is_main')).rows[0]!.id;
    await pool.query('DELETE FROM site_members WHERE sub = $1 AND site_id = $2', [ULLA, main]);
    await grant('proxy|uhd');
    expect(G('/Bastion/proxy')).toEqual([UWE]);
    expect((await call('GET', '/api/admin/users')).body.users.find((x: { id: string }) => x.id === ULLA).bastionRole).toEqual([]);
    await pool.query('INSERT INTO werkbank_people (sub, username, name, role) VALUES ($1,$2,$2,$3) ON CONFLICT DO NOTHING', [UWE, 'uwe', 'uhd']);
    expect((await call('DELETE', `/api/sites/${main}/members/${UWE}`)).status).toBe(200);
    await roles.sync(); // wartet auf den angestoßenen Abgleich
    expect(G('/Bastion/proxy')).toEqual([]);
    expect(s.logouts).toContain(UWE);
  });

  it('Nutzerliste zeigt die Herkunft; über die Rolle freigegeben lässt sich nicht einzeln entziehen', async () => {
    await grant('isp|uhd');
    const u = (await call('GET', '/api/admin/users')).body.users.find((x: { id: string }) => x.id === UWE);
    expect(u).toMatchObject({ bastion: ['isp'], bastionRole: ['isp'] });
    const r = await call('PUT', `/api/admin/users/${UWE}/bastion/isp`, { enabled: false });
    expect(r.status).toBe(409);
    expect(G('/Bastion/isp')).toContain(UWE);
  });

  it('niemand schaltet sich über eine Rolle selbst frei; Admin ist keine wählbare Rolle; nur Admins ändern', async () => {
    s.groups.get('/Werkbank-Admins')!.delete(ANNA); s.groups.get('/Werkbank-UHD')!.add(ANNA); // Admin-Recht direkt zugewiesen
    expect((await grant('proxy|uhd')).status).toBe(403);
    expect(G('/Bastion/proxy')).toEqual([]);
    expect((await grant('proxy|admin')).status).toBe(400);
    expect((await grant('gibtsnicht|uhd')).status).toBe(404);
    expect((await call('PUT', '/api/admin/roles/infrastruktur', { grants: [] }, UWE, 'werkbank-uhd')).status).toBe(403);
  });

  it('Ausfall beim Entzug: Hinweis, der nächste Abgleich holt es nach', async () => {
    await grant('proxy|uhd');
    s.noRemove = true;
    expect((await grant()).body).toMatchObject({ removed: 0, pending: true });
    expect(G('/Bastion/proxy')).toHaveLength(2);
    s.noRemove = false;
    expect(await roles.sync()).toEqual({ added: 0, removed: 2, failed: 0 });
    expect(G('/Bastion/proxy')).toEqual([]);
  });

  it('Keycloak nicht erreichbar: Abgleich entzieht nichts; neue Mitglieder aus Keycloak bekommen das Recht nachträglich', async () => {
    await grant('proxy|uhd');
    s.down = true;
    await expect(roles.sync()).rejects.toThrow();
    s.down = false;
    expect(G('/Bastion/proxy')).toHaveLength(2);
    s.groups.get('/Werkbank-UHD')!.add(LEO);
    expect(await roles.sync()).toEqual({ added: 1, removed: 0, failed: 0 });
    expect(G('/Bastion/proxy')).toContain(LEO);
  });

  it('fehlt /Bastion in Keycloak, wird nichts gespeichert', async () => {
    s.groups.delete('/Bastion');
    expect((await grant('proxy|uhd')).status).toBe(409);
    expect(await roles.grants()).toEqual([]);
  });
});
