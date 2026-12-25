/**
 * Dienststellen sind zurückgestellt (Stand 25.12.2026, siehe docs/dienststellen-zurueckgestellt.md).
 *
 * Ohne SITES_ENABLED=1 arbeitet die Werkbank wie für einen Standort: Jede Person sieht, was ihre Rolle erlaubt, Neues gehört zur
 * Haupt-Dienststelle, und nach außen gibt es nur diese eine. Tabellen, Zuordnungen und die Dienststelle vorhandener Einträge
 * bleiben unverändert gespeichert und wirken wieder, sobald der Schalter an ist.
 */
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';

export const SITES_ON = process.env['SITES_ENABLED'] === '1';

/** SQL: zwei Einträge gehören zur selben Dienststelle (Parameter mit ::uuid angeben) */
export const sameSite = (a: string, b: string) => (SITES_ON ? `${a} = ${b}` : `(${a} IS NOT NULL AND ${b} IS NOT NULL)`);
/** SQL: Eintrag der Dienststelle `site` darf auf einen der Dienststelle `other` verweisen (die Haupt-Dienststelle auf alle) */
export const mayLink = (site: string, other: string) => (SITES_ON ? `(${other} = ${site} OR ${site} = werkbank.main_site())` : sameSite(site, other));
/** SQL: bleibt der Person (sub) eine Dienststelle verborgen? */
export const siteHidden = (sub: string, site: string) => (SITES_ON ? `site_hidden(${sub}, ${site})` : `(${sub}::text IS NULL AND ${site} IS NULL)`);
/** SQL: Liste mit einer Dienststelle, ausgeschaltet mit allen */
export const siteList = (site: string) => (SITES_ON ? `ARRAY[${site}]` : `(SELECT array_agg(id) FROM werkbank.sites WHERE ${site} IS NOT NULL)`);

/** SQL: Hinweise zu Zuordnungen und zum Austausch zwischen Dienststellen (Alias n) gibt es nur mit eingeschalteter Trennung */
export const siteNotices = SITES_ON ? 'TRUE' : "(n.kind NOT LIKE 'site.%' AND n.kind <> 'vault.transfer')";

type Json = Record<string, unknown>;
/** Einträge aller Dienststellen erscheinen als die der Haupt-Dienststelle; kopiert nur, was sich ändert. */
export function asOneSite(v: unknown, main: { id: string; name: string }): unknown {
  if (Array.isArray(v)) {
    let out: unknown[] | null = null;
    v.forEach((x, i) => { const y = asOneSite(x, main); if (y !== x) (out ??= [...(v as unknown[])])[i] = y; });
    return out ?? v;
  }
  if (!v || typeof v !== 'object' || (Object.getPrototypeOf(v) !== Object.prototype && !('site_id' in v))) return v;
  let out: Json | null = null;
  for (const [k, x] of Object.entries(v)) {
    const y = k === 'site_id' && typeof x === 'string' ? main.id : k === 'site_name' && typeof x === 'string' ? main.name : asOneSite(x, main);
    if (y !== x) (out ??= { ...(v as Json) })[k] = y;
  }
  return out ?? v;
}

/**
 * Ausgeschaltet kennt die Oberfläche nur die Haupt-Dienststelle: Eine mitgeschickte Dienststelle zählt nicht (Vorhandenes bleibt, wo es
 * ist, Neues gehört zur Haupt-Dienststelle), und Antworten nennen keine andere. Die Kopplung mit dem Portal ist ausgenommen.
 */
export function registerOneSite(app: FastifyInstance, pool: pg.Pool): void {
  if (SITES_ON) return;
  const applies = (url: string) => url.startsWith('/api/') && !/^\/api\/(integration|public|agent|health)\b/.test(url);
  app.addHook('preValidation', async (req) => {
    if (!applies(req.url)) return;
    for (const [part, key] of [[req.query, 'site'], [req.body, 'site_id']] as const) {
      if (part && typeof part === 'object' && !Array.isArray(part)) delete (part as Json)[key];
    }
  });
  app.addHook('preSerialization', async (req, _reply, payload) => {
    if (!applies(req.url) || !payload || typeof payload !== 'object') return payload;
    const main = (await pool.query<{ id: string; name: string }>('SELECT id, name FROM sites WHERE is_main')).rows[0];
    return main ? asOneSite(payload, main) : payload;
  });
}
