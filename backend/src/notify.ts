import { TRANSPONDER_NOTICE_SQL } from './routes/transponders.js';
import { FORECAST_SQL, forecast } from './routes/stock.js';
import { PATCH_NOTICE_SQL } from './routes/patches.js';
import { DOC_REVIEW_SQL } from './routes/docs.js';
import { CERT_SQL, certLink, certStep } from './routes/certs.js';
import type { DbClient } from './db.js';
import { siteAndMain, vaultAudience } from './sites.js';
import { cleanLine, cleanText } from './util.js';
import { SITES_ON } from './sitesSwitch.js';

export type Audience = 'admin' | `stock:${string}` | `site:${string}` | `main:${string}` | `user:${string}`;
export type Severity = 'info' | 'success' | 'warning' | 'error';

export interface Notice {
  audience: Audience;
  kind: string;
  severity?: Severity;
  title: string;
  body?: string;
  link?: string;
  /** Gleicher Schlüssel = nur einmal anlegen (z. B. „cert:<id>:30“) */
  dedupeKey?: string;
}

/** Artikel mit Mindestbestand > 0 und aktuellem Bestand (auch von der Startseite genutzt) */
export const LOW_STOCK_SQL = `
  SELECT a.id, a.site_id, a.name, a.category, a.min_quantity AS min_stock,
         CASE WHEN a.serialized THEN (SELECT count(*)::int FROM stock_devices d WHERE d.article_id = a.id AND d.status = 'stock')
              ELSE a.quantity END AS available
    FROM stock_articles a WHERE a.min_quantity > 0`;

const LINK_RE = /^\/[A-Za-z0-9/_?=&#.-]*$/;

/** Legt eine Benachrichtigung für die Glocke an. Doppelte (gleicher dedupeKey) werden ignoriert. */
export async function notify(db: DbClient, n: Notice): Promise<void> {
  const link = n.link && LINK_RE.test(n.link) ? n.link : '';
  await db.query(
    `INSERT INTO notifications (audience, kind, severity, title, body, link, dedupe_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
    [n.audience, n.kind, n.severity ?? 'info', cleanLine(n.title).slice(0, 160) || '–', cleanText(n.body ?? '').slice(0, 500), link, n.dedupeKey?.slice(0, 200) ?? null],
  );
}

/** Hinweis zu einer Dienststelle: an ihre Admins und die der Haupt-Dienststelle (wer zu beiden gehört, bekommt ihn einmal). */
export async function notifySite(db: DbClient, siteId: string, n: Omit<Notice, 'audience'>): Promise<void> {
  for (const audience of siteAndMain(siteId)) {
    await notify(db, { ...n, audience, dedupeKey: n.dedupeKey && audience.startsWith('main:') ? `${n.dedupeKey}:main` : n.dedupeKey });
  }
}

/** Zielgruppen, die eine Person sieht (Hinweise je Dienststelle: siteAudiences und stockAudiences in sites.ts) */
/** „admin“ meint die ganze Werkbank (Server, Monitore, Anmeldungen) und geht deshalb nur an Admins der Haupt-Dienststelle. */
export function audiencesFor(user: { role: string; username: string; main: boolean }): string[] {
  const own = `user:${user.username}`;
  return user.role === 'admin' && user.main ? ['admin', own] : [own];
}

/**
 * Regelmäßige Hinweise (stündlich): ablaufende Zertifikate, Lagerbestand unter Mindestmenge,
 * fehlgeschlagene Härtungsprüfungen; danach Aufräumen (90 Tage).
 */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${Math.ceil(((t.getTime() - y.getTime()) / 86400000 + 1) / 7)}`;
}

export async function runNoticeJob(db: DbClient, opts: { hardening?: () => Promise<{ generatedAt?: string; checks?: { status: string; title: string }[] } | null>;
  patches?: { securityDays: number; staleHours: number } } = {}): Promise<number> {
  let count = 0;
  if (opts.patches) {
    const week = isoWeek(new Date());
    const rows = await db.query<{ id: string; site_id: string; hostname: string; updates_security: number | null; reboot_required: boolean | null; overdue: boolean; stale: boolean }>(
      PATCH_NOTICE_SQL, [opts.patches.securityDays, opts.patches.staleHours]);
    for (const h of rows.rows) {
      if (h.overdue) {
        await notifySite(db, h.site_id, { kind: 'patch.security', severity: 'error',
          title: `${h.hostname}: ${h.updates_security} Sicherheitsupdate${h.updates_security === 1 ? '' : 's'} seit über ${opts.patches.securityDays} Tagen offen`,
          link: `/sicherheit/patches?host=${h.id}`, dedupeKey: `patch:sec:${h.id}:${week}` });
        count++;
      }
      if (h.reboot_required) {
        await notifySite(db, h.site_id, { kind: 'patch.reboot', severity: 'warning', title: `${h.hostname}: Neustart nötig (Kernel oder Bibliotheken aktualisiert)`,
          link: `/sicherheit/patches?host=${h.id}`, dedupeKey: `patch:reboot:${h.id}:${week}` });
        count++;
      }
      if (h.stale) {
        await notifySite(db, h.site_id, { kind: 'patch.stale', severity: 'warning', title: `${h.hostname}: Patch-Agent meldet sich nicht (über ${opts.patches.staleHours} h)`,
          link: `/sicherheit/patches?host=${h.id}`, dedupeKey: `patch:stale:${h.id}:${week}` });
        count++;
      }
    }
  }
  // Zertifikate: Vault, TLS-Monitore, gepinnte RDP-Zertifikate – Hinweis 30, 14 und 7 Tage vorher und nach Ablauf (je Stufe einmal)
  const certs = await db.query<{ source: 'vault' | 'monitor' | 'rdp'; id: string; name: string; host_name: string | null; days: number; site_id: string | null; site_name: string | null; }>(
    `SELECT x.source, x.id, x.name, x.host_name, x.site_id, s.name AS site_name,
            floor(extract(epoch FROM x.not_after - now()) / 86400)::int AS days
       FROM (${CERT_SQL}) x LEFT JOIN sites s ON s.id = x.site_id WHERE x.not_after < now() + interval '31 days'`);
  for (const c of certs.rows) {
    const step = certStep(c.days);
    if (!step) continue;
    // Vault-Zertifikate: nur die Admins der Dienststelle (hat sie keine, die der Haupt-Dienststelle)
    for (const audience of c.source === 'vault' ? [await vaultAudience(db, c.id)] : siteAndMain(c.site_id!)) await notify(db, {
      audience, kind: 'cert.expiring', severity: c.days <= 7 ? 'error' : 'warning',
      title: c.days < 0 ? `Zertifikat abgelaufen: ${c.name}` : `Zertifikat läuft in ${c.days} Tag${c.days === 1 ? '' : 'en'} ab: ${c.name}`,
      body: c.source === 'vault' ? SITES_ON ? `Eintrag im Vault (${c.site_name})` : 'Eintrag im Vault' : c.source === 'monitor' ? 'Gesehen bei einer TLS-Prüfung' : `RDP-Zertifikat von ${c.host_name ?? 'Server'}`,
      link: certLink(c),
      dedupeKey: `cert:${c.source}:${c.id}:${step}${audience.startsWith('main:') ? ':main' : ''}`,
    });
    count++;
  }
  // Doku-Wiedervorlage: an die verantwortliche Person (Konto), sonst an die Admins der Dienststelle; 7 Tage vorher einmal, ab Fälligkeit wöchentlich
  const reviews = await db.query<{ id: string; title: string; due: string; days: number; site_id: string; owner_username: string | null }>(DOC_REVIEW_SQL);
  for (const d of reviews.rows) {
    const soon = d.days > 0;
    const n = { kind: 'doc.review' as const, severity: soon ? 'info' as const : 'warning' as const,
      title: soon ? `Dokument in ${d.days} Tag${d.days === 1 ? '' : 'en'} überprüfen: ${d.title}` : `Dokument überprüfen: ${d.title}`,
      body: soon ? `Nächste Überprüfung am ${d.due.split('-').reverse().join('.')}.` : 'Die Wiedervorlage ist fällig.',
      link: `/werkzeuge/doku/${d.id}`, dedupeKey: soon ? `doc:review-soon:${d.id}:${d.due}` : `doc:review:${d.id}:${d.due}:${isoWeek(new Date())}` };
    await (d.owner_username ? notify(db, { ...n, audience: `user:${d.owner_username}` }) : notifySite(db, d.site_id, n));
    count++;
  }
  // Lager: an die Leute der Dienststelle (hat sie keine, an die Haupt-Dienststelle)
  const staffed = new Set((await db.query<{ site_id: string }>('SELECT site_id FROM site_admins UNION SELECT site_id FROM site_members')).rows.map((r) => r.site_id));
  const main = (await db.query<{ id: string }>('SELECT id FROM sites WHERE is_main')).rows[0]?.id;
  const stockAudience = (site: string): Audience => (!SITES_ON || staffed.has(site) ? `stock:${site}` : main && staffed.has(main) ? `stock:${main}` : 'admin');
  const low = await db.query<{ id: string; site_id: string; name: string; available: number; min_stock: number }>(`${LOW_STOCK_SQL}`);
  const day = new Date().toISOString().slice(0, 10);
  for (const a of low.rows) {
    if (a.available >= a.min_stock) continue;
    await notify(db, {
      audience: stockAudience(a.site_id), kind: 'stock.low', severity: a.available === 0 ? 'error' : 'warning',
      title: a.available === 0 ? `Lager leer: ${a.name}` : `Lager knapp: ${a.name} (${a.available} von mind. ${a.min_stock})`,
      link: '/lager', dedupeKey: `stock:${a.id}:${a.available === 0 ? 'leer' : 'knapp'}:${day}`,
    });
    count++;
  }
  // Prognose: Artikel, die in den nächsten 14 Tagen voraussichtlich leer werden (einmal pro Woche)
  const fc = await db.query<{ id: string; site_id: string; name: string; min_quantity: number; available: number; used30: number; used120: number; outs: number }>(FORECAST_SQL);
  for (const a of fc.rows) {
    if (a.available === 0 || (a.min_quantity > 0 && a.available < a.min_quantity)) continue; // meldet schon „leer/knapp“
    const f = forecast({ available: a.available, min: a.min_quantity, used30: a.used30, used120: a.used120, outs: a.outs });
    if (f.daysLeft === null || f.daysLeft > 14) continue;
    await notify(db, { audience: stockAudience(a.site_id), kind: 'stock.forecast', severity: 'warning',
      title: `Lager: ${a.name} reicht voraussichtlich nur noch ${f.daysLeft} Tag${f.daysLeft === 1 ? '' : 'e'}`,
      body: `Bestand ${a.available}, Verbrauch etwa ${f.perWeek.toLocaleString('de-DE')} pro Woche – rechtzeitig nachbestellen.`,
      link: '/lager/prognose', dedupeKey: `stock:forecast:${a.id}:${isoWeek(new Date())}` });
    count++;
  }
  const tp = await db.query<{ id: string; site_id: string; number: string; holder: string; lost_unblocked: boolean; overdue: boolean; due_back: string | null }>(TRANSPONDER_NOTICE_SQL);
  for (const t of tp.rows) {
    if (t.lost_unblocked) {
      await notify(db, { audience: stockAudience(t.site_id), kind: 'transponder.lost', severity: 'error', title: `Transponder ${t.number} verloren – im Schließsystem sperren`,
        body: t.holder ? `Zuletzt bei ${t.holder}. Nach dem Sperren „Gesperrt bestätigen“.` : 'Nach dem Sperren „Gesperrt bestätigen“.',
        link: '/lager/transponder', dedupeKey: `transponder:lost:${t.id}:${day}` });
      count++;
    } else if (t.overdue) {
      await notify(db, { audience: stockAudience(t.site_id), kind: 'transponder.overdue', severity: 'warning', title: `Transponder ${t.number}: Rückgabe überfällig`,
        body: t.holder ? `Ausgegeben an ${t.holder}` : '', link: '/lager/transponder', dedupeKey: `transponder:overdue:${t.id}:${isoWeek(new Date())}` });
      count++;
    }
  }
  const report = opts.hardening ? await opts.hardening().catch(() => null) : null;
  const failed = report?.checks?.filter((c) => c.status === 'fail') ?? [];
  if (report && failed.length) {
    await notify(db, {
      audience: 'admin', kind: 'hardening.fail', severity: 'warning',
      title: `Härtung: ${failed.length} Prüfung${failed.length === 1 ? '' : 'en'} nicht bestanden`,
      body: failed.slice(0, 3).map((c) => c.title).join(' · '),
      link: '/einstellungen/haertung', dedupeKey: `hardening:${report.generatedAt ?? day}`,
    });
    count++;
  }
  await db.query("DELETE FROM notifications WHERE created_at < now() - interval '90 days'");
  return count;
}
