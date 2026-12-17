/**
 * Härtungsübersicht (nur Admins): Bericht der Server-Prüfung (root-Timer auf dem Host schreibt report.json,
 * read-only eingebunden) plus Prüfungen der Anwendungskonfiguration.
 */
import { readFile, stat } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { enrichChecks } from '../hardeningCatalog.js';

export interface HardeningCheck { section: string; title: string; status: 'pass' | 'fail' | 'warn' | 'info' | 'na' | 'skip'; detail: string }
export interface HardeningReport { generatedAt: string; hostname: string; checks: HardeningCheck[] }

const MAX_BYTES = 2 * 1024 * 1024;
const STALE_HOURS = 3;

export const reportSchema = z.object({
  generatedAt: z.string().max(40),
  hostname: z.string().max(255).default(''),
  checks: z.array(z.object({
    section: z.string().max(80),
    title: z.string().max(200),
    status: z.enum(['pass', 'fail', 'warn', 'info', 'na', 'skip']),
    detail: z.string().max(2000).default(''),
  })).max(2000),
});

/** Liest den Host-Bericht. null = (noch) keiner vorhanden oder unlesbar. */
export async function readHardeningReport(file: string): Promise<HardeningReport | null> {
  try {
    const s = await stat(file);
    if (!s.isFile() || s.size > MAX_BYTES) return null;
    const parsed = reportSchema.safeParse(JSON.parse(await readFile(file, 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function summarize(checks: HardeningCheck[]) {
  const count = (s: HardeningCheck['status']) => checks.filter((c) => c.status === s).length;
  const pass = count('pass'); const fail = count('fail'); const warn = count('warn');
  const scored = pass + fail + warn;
  return { pass, fail, warn, info: count('info'), na: count('na'), skip: count('skip'), score: scored ? Math.round((100 * pass) / scored) : null };
}

export async function hardeningRoutes(app: FastifyInstance, opts: { reportFile: string; appChecks: HardeningCheck[]; liveChecks?: () => Promise<HardeningCheck[]> }) {
  app.get('/api/admin/hardening', async () => {
    const [report, live] = await Promise.all([readHardeningReport(opts.reportFile), opts.liveChecks ? opts.liveChecks() : []]);
    const ageH = report ? (Date.now() - Date.parse(report.generatedAt)) / 3_600_000 : null;
    const appAll = [...opts.appChecks, ...live];
    const all = [...(report?.checks ?? []), ...appAll];
    return {
      host: report ? { generatedAt: report.generatedAt, hostname: report.hostname, stale: ageH === null || !Number.isFinite(ageH) || ageH > STALE_HOURS } : null,
      checks: enrichChecks(report?.checks ?? []),
      app: enrichChecks(appAll),
      summary: summarize(all),
    };
  });
}
