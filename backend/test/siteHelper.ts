import type pg from 'pg';

/** Testkonten den beiden mitgelieferten Standorten zuordnen (sonst sehen sie im Vault nur persönliche Einträge und können nichts anlegen). */
export async function allSites(pool: pg.Pool, ...subs: string[]): Promise<void> {
  await pool.query(`INSERT INTO werkbank.site_admins (site_id, sub, added_by) SELECT s.id, x, 'test' FROM werkbank.sites s, unnest($1::text[]) x WHERE s.name IN ('Hauptstandort', 'Nebenstandort') ON CONFLICT DO NOTHING`, [subs]);
}
