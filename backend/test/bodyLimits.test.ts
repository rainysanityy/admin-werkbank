/**
 * Größengrenzen von Proxy und Backend müssen zusammenpassen: Erlaubt eine Route mehr als die üblichen 64 KB,
 * muss auch die passende location in proxy/templates/werkbank.conf.template das durchlassen.
 */
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createLocalJWKSet } from 'jose';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';

const TEMPLATE = new URL('../../proxy/templates/werkbank.conf.template', import.meta.url);
const UUID = '11111111-2222-4333-8444-555555555555';

interface Location { mod: string; path: string; limit: number }

function bytes(v: string): number {
  const m = /^(\d+)([km]?)$/i.exec(v)!;
  return Number(m[1]) * ({ '': 1, k: 1024, m: 1024 * 1024 }[m[2]!.toLowerCase()] ?? 1);
}
function parse(conf: string): Location[] {
  return [...conf.matchAll(/^ {2}location (?:(=|~|\^~) )?("[^"]+"|\S+) \{\n([\s\S]*?)^ {2}\}/gm)].map((m) => ({
    mod: m[1] ?? '', path: m[2]!.replace(/^"|"$/g, ''),
    limit: bytes(/client_max_body_size (\w+);/.exec(m[3]!)?.[1] ?? '1m'),
  }));
}
/** Auswahl wie nginx: exakt, längster Anfang (^~ gewinnt), sonst erste passende Regex */
function match(locs: Location[], url: string): Location | undefined {
  const exact = locs.find((l) => l.mod === '=' && l.path === url);
  if (exact) return exact;
  const prefix = locs.filter((l) => (l.mod === '' || l.mod === '^~') && url.startsWith(l.path)).sort((a, b) => b.path.length - a.path.length)[0];
  if (prefix?.mod === '^~') return prefix;
  return locs.find((l) => l.mod === '~' && new RegExp(l.path).test(url)) ?? prefix;
}

// Im Docker-Build liegt nur backend/ vor
describe.skipIf(!existsSync(TEMPLATE))('Größengrenzen Proxy ↔ Backend', () => {
  it('Proxy lässt durch, was die Route annimmt', async () => {
    const routes: { url: string; limit: number }[] = [];
    const onInit = (m: unknown) => {
      (m as { fastify: FastifyInstance }).fastify.addHook('onRoute', (r) => { if (r.bodyLimit) routes.push({ url: r.url, limit: r.bodyLimit }); });
    };
    subscribe('fastify.initialization', onInit);
    try {
      const app = await buildApp({
        pool: { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as pg.Pool,
        publicOrigin: 'https://werkbank.example.local', logLevel: 'silent', rateLimitMax: 10_000, vaultCrypto: createVaultCrypto(null, null, null),
        kc: null,
        auth: { issuer: 'https://kc/realms/itportal', audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [] }), requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', requireMfa: true },
      });
      await app.ready();
      await app.close();
    } finally { unsubscribe('fastify.initialization', onInit); }

    const external = routes.filter((r) => !r.url.startsWith('/internal/'));
    expect(external.map((r) => r.url)).toEqual(expect.arrayContaining(['/api/whiteboards/:id/ops', '/api/stock/devices/:id/move', '/api/admin/tls', '/api/meetings/:id']));
    const locs = parse(readFileSync(TEMPLATE, 'utf8'));
    const tooSmall = external.filter((r) => (match(locs, r.url.replace(/:\w+/g, UUID))?.limit ?? 0) < r.limit);
    expect(tooSmall).toEqual([]);
  });
});
