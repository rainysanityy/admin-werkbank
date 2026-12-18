/**
 * Mitgelieferte Doku (docs/src → Ordner „Werkbank-Dokumentation“).
 * Ohne DB: Umwandlung des Pandoc-Markdowns, alle sieben Dokumente aus dem Repository.
 * Mit TEST_DB_HOST: Einspielen, idempotent, neue Version bei geänderter Fassung, PDF-Abruf.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { createVaultCrypto } from '../src/vaultCrypto.js';
import { classify, loadBundledDocs, syncBundledDocs, toWerkbankMarkdown, type BundledDoc } from '../src/bundledDocs.js';

const REPO_DOCS = fileURLToPath(new URL('../../docs/src', import.meta.url));
const HOST = process.env.TEST_DB_HOST;
const ORIGIN = 'https://werkbank.test';

describe('Mitgelieferte Doku (ohne DB)', () => {
  it('Pandoc-Markdown: Hinweisbox als Zitat, Bild als Verweis, Attribute weg, Code unverändert', () => {
    const md = toWerkbankMarkdown([
      '# Kapitel {#kap .unnumbered}', '', '::: warning', 'Erst sichern.', '', 'Dann löschen.', ':::', '',
      '![Startseite](../screenshots/38-startseite.png){width=80%}', '', '![A](a.png){width=32%} ![B](b.png)', '', '```bash', '::: tip', '![x](y)', '```',
    ].join('\n'));
    expect(md).toContain('# Kapitel\n');
    expect(md).toContain('> **Achtung:** Erst sichern.\n>\n> Dann löschen.');
    expect(md).toContain('*Abbildung: Startseite (im PDF enthalten)*');
    expect(md).toContain('```bash\n::: tip\n![x](y)\n```');
    expect(md).toContain('*Abbildungen: A, B (im PDF enthalten)*');
    expect(md.split('```')[0]).not.toMatch(/^:::|!\[/m);
  });

  it('Einstufung aus dem Dokumentkopf', () => {
    expect(classify('Vertraulich – nur für den internen Gebrauch')).toBe('vertraulich');
    expect(classify('Intern')).toBe('intern');
    expect(classify(undefined)).toBe('intern');
  });

  // Im Docker-Build ist nur backend/ Kontext – dort fehlt docs/src, der Test läuft dann nur in CI/lokal
  it.skipIf(!existsSync(REPO_DOCS))('alle sieben Dokumente des Repositorys', () => {
    const docs = loadBundledDocs(REPO_DOCS);
    expect(docs.map((d) => d.key)).toEqual(['Benutzerhandbuch', 'Installationsanleitung', 'Infosicherheitskonzept', 'Datenschutzkonzept',
      'Betriebskonzept', 'Kryptokonzept', 'Rollen-und-Berechtigungskonzept']);
    const isk = docs.find((d) => d.key === 'Infosicherheitskonzept')!;
    expect(isk.title).toBe('Informationssicherheitskonzept');
    expect(isk.classification).toBe('vertraulich');
    expect(isk.tags).toEqual(['Werkbank', 'Konzept']);
    for (const d of docs) {
      // außerhalb von Codeblöcken kein Pandoc-Rest
      const prose = d.content.split(/^```.*$/m).filter((_, i) => i % 2 === 0).join('\n');
      expect(prose, d.key).not.toMatch(/^---$|^:::|!\[/m);
      expect(Buffer.byteLength(d.content)).toBeLessThan(10 * 1024 * 1024);
      expect(d.title.length).toBeLessThanOrEqual(160);
    }
  });
});

describe.skipIf(!HOST)('Mitgelieferte Doku gegen PostgreSQL', () => {
  let app: FastifyInstance;
  let pool: pg.Pool;
  let key: KeyLike;
  const dir = mkdtempSync(join(tmpdir(), 'wb-bdocs-'));
  const iss = 'https://kc.example.local/auth/realms/itportal';
  const tag = `T${Date.now().toString(36)}`;
  const mk = (sha: string, content: string): BundledDoc => ({ key: `${tag}-Testkonzept`, order: 1, title: `Testkonzept ${tag}`, classification: 'vertraulich',
    tags: ['Werkbank', 'Konzept'], edition: 'Fassung 1.0', content, sha: sha.repeat(64) });
  const get = async (url: string) => {
    const t = await new SignJWT({ azp: 'werkbank-frontend', typ: 'Bearer', preferred_username: 'anna', name: 'Anna Admin', realm_access: { roles: ['werkbank-admin'] }, amr: ['pwd', 'otp'], sid: 's-a' })
      .setProtectedHeader({ alg: 'RS256', kid: 't1' }).setIssuer(iss).setAudience('werkbank-api').setSubject('sub-anna').setIssuedAt().setExpirationTime('5m').sign(key);
    return app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${t}`, origin: ORIGIN } });
  };

  beforeAll(async () => {
    const kp = await generateKeyPair('RS256');
    key = kp.privateKey;
    const jwk = await exportJWK(kp.publicKey); jwk.kid = 't1'; jwk.alg = 'RS256';
    pool = new pg.Pool({ host: HOST, port: Number(process.env.TEST_DB_PORT ?? 5432), database: process.env.TEST_DB_NAME ?? 'werkbank',
      user: 'werkbank_app', password: process.env.TEST_DB_PASSWORD ?? 'apppw', max: 4 });
    mkdirSync(join(dir, 'pdf'));
    writeFileSync(join(dir, 'pdf', `${tag}-Testkonzept.pdf`), '%PDF-1.7 test');
    app = await buildApp({
      pool, publicOrigin: ORIGIN, logLevel: 'silent', rateLimitMax: 10_000, bundledDocsDir: dir, vaultCrypto: createVaultCrypto(null, null, null),
      auth: { issuer: iss, audience: 'werkbank-api', allowedAzp: 'werkbank-frontend', jwks: createLocalJWKSet({ keys: [jwk] }),
        requiredRole: 'werkbank-admin', uhdRole: 'werkbank-uhd', leadRole: 'werkbank-abteilungsleiter', requireMfa: true },
    });
  });
  afterAll(async () => {
    await pool?.query('DELETE FROM docs WHERE system_key LIKE $1', [`${tag}%`]);
    await app?.close(); await pool?.end();
  });

  it('einspielen, unverändert lassen, neue Fassung als neue Version, PDF abrufen', async () => {
    const r1 = await syncBundledDocs(pool, [mk('a', '# Eins\n\nText')]);
    expect(r1.created).toEqual([`Testkonzept ${tag}`]);
    const r2 = await syncBundledDocs(pool, [mk('a', '# Eins\n\nText')]);
    expect(r2).toMatchObject({ created: [], updated: [], unchanged: 1 });

    const tree = JSON.parse((await get('/api/docs')).body) as { folders: { id: string; name: string }[]; docs: { id: string; title: string; folder_id: string; status: string; system_key: string; classification: string }[] };
    const folder = tree.folders.find((f) => f.name === 'Werkbank-Dokumentation')!;
    const d = tree.docs.find((x) => x.title === `Testkonzept ${tag}`)!;
    expect(d).toMatchObject({ folder_id: folder.id, status: 'freigegeben', system_key: `${tag}-Testkonzept`, classification: 'vertraulich' });

    const r3 = await syncBundledDocs(pool, [mk('b', '# Eins\n\nNeuer Text')]);
    expect(r3.updated).toEqual([`Testkonzept ${tag}`]);
    const detail = JSON.parse((await get(`/api/docs/${d.id}`)).body) as { version: number; content: string; status: string; versions: { comment: string }[] };
    expect(detail.version).toBe(2);
    expect(detail.content).toContain('Neuer Text');
    expect(detail.versions).toHaveLength(2);
    expect(detail.versions[0]!.comment).toBe('Mitgeliefert: Fassung 1.0');

    const pdf = await get(`/api/docs/${d.id}/pdf`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body).toBe('%PDF-1.7 test');
    // vertraulich → Abruf protokolliert
    const audit = await pool.query(`SELECT 1 FROM audit_log WHERE action = 'doc.download' AND entity_id = $1`, [d.id]);
    expect(audit.rowCount).toBeGreaterThan(0);
  });

  it('eigene Dokumente haben kein mitgeliefertes PDF', async () => {
    const own = await pool.query<{ id: string }>(`INSERT INTO docs (kind, title, created_by, updated_by) VALUES ('page', $1, 'anna', 'anna') RETURNING id`, [`Eigen ${tag}`]);
    await pool.query(`INSERT INTO doc_versions (doc_id, version, content, created_by) VALUES ($1, 1, 'x', 'anna')`, [own.rows[0]!.id]);
    expect((await get(`/api/docs/${own.rows[0]!.id}/pdf`)).statusCode).toBe(404);
    await pool.query('DELETE FROM docs WHERE id = $1', [own.rows[0]!.id]);
  });
});
