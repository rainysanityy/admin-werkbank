import type pg from 'pg';

/** Testkonten den beiden mitgelieferten Standorten zuordnen (sonst sehen sie in Vault und Lager nur Persönliches und können nichts anlegen). */
export async function allSites(pool: pg.Pool, ...subs: string[]): Promise<void> {
  for (const table of ['site_admins', 'site_members']) {
    await pool.query(`INSERT INTO werkbank.${table} (site_id, sub, added_by) SELECT s.id, x, 'test' FROM werkbank.sites s, unnest($1::text[]) x WHERE s.name IN ('Hauptstandort', 'Nebenstandort') ON CONFLICT DO NOTHING`, [subs]);
  }
}
