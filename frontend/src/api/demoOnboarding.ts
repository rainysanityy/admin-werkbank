/** Demo-Daten: Onboarding (nur im Demo-Modus) */
import { DEFAULT_TEMPLATES, PHASES, type OnboardingRole, type TemplateStep } from './onboardingDefaults';
import { ctx, demoAtSite, demoNewSite } from './demoTaskSites';
import type { OnbStep, Onboarding } from './types';

const day = (d: number) => new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10);
const ago = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
let seq = 1;
const tpl: Partial<Record<string, { steps: TemplateStep[]; updated_by: string; updated_at: string }>> = {};
/** Eigene Vorlagen je Dienststelle und Rolle (Schlüssel z. B. st1:uhd) */
const template = (r: OnboardingRole, site: string) => tpl[`${site}:${r}`]?.steps ?? DEFAULT_TEMPLATES[r];

interface DemoOnb extends Onboarding { steps: OnbStep[] }
function mk(person: string, username: string, role: OnboardingRole, start: number, mentor: string, doneCount: number, status: Onboarding['status'] = 'active', site = 'st1'): DemoOnb {
  const id = `onb${seq++}`;
  let pos = 0;
  const steps: OnbStep[] = PHASES.flatMap((p) => template(role, site).filter((s) => s.phase === p)).map((s, i) => ({
    id: `${id}-s${i}`, position: ++pos * 10, ...s,
    done_at: i < doneCount ? ago(Math.max(0, -start - i / 3 + 2)) : null, done_by: i < doneCount ? (s.owner === 'person' ? person : site === 'st3' ? 'Tom Muster' : 'Max Beispiel') : '',
  }));
  return { id, ...demoNewSite(site), person_name: person, username, role, start_date: day(start), mentor, note: '', status, created_by: site === 'st3' ? 'Tom Muster' : 'Max Beispiel', created_at: ago(14 - start),
    closed_at: status === 'active' ? null : ago(5), total: 0, done: 0, steps };
}
const ONB: DemoOnb[] = [
  mk('Lena Weber', 'uhd.weber', 'uhd', -3, 'Paul Krause', 6),
  mk('Tim Beispiel', 'tbeispiel', 'admin', 4, 'Lara Muster', 2),
  mk('Sabine Hoffmann', 'al.hoffmann', 'lead', -12, '', 7),
  mk('Jonas Brandt', '', 'uhd', 18, 'Lena Weber', 0),
  mk('Lara Muster', 'lmuster', 'admin', -150, 'Max Beispiel', 16, 'done'),
  mk('Alex Winter', 'awinter', 'uhd', 6, 'Kim Nord', 2, 'active', 'st3'),
];
const view = (o: DemoOnb, withSteps = false): Onboarding => {
  const total = o.steps.length; const done = o.steps.filter((s) => s.done_at).length;
  const next = o.steps.find((s) => !s.done_at);
  return { ...o, total, done, steps: withSteps ? o.steps : undefined,
    phases: PHASES.map((p) => ({ phase: p, total: o.steps.filter((s) => s.phase === p).length, done: o.steps.filter((s) => s.phase === p && s.done_at).length })),
    next: next ? { title: next.title, owner: next.owner } : null };
};

export function demoOnboarding(method: string, path: string, query: URLSearchParams, body: unknown, role: string): unknown {
  const me = role === 'uhd' ? { u: 'uhd.weber', n: 'Lena Weber' } : role === 'lead' ? { u: 'al.hoffmann', n: 'Sabine Hoffmann' } : { u: ctx.sub === 'p4' ? 'tmuster' : 'mbeispiel', n: ctx.name };
  if (path === '/api/onboarding/mine') {
    const o = ONB.find((x) => x.status === 'active' && x.username === me.u);
    return { onboarding: o ? view(o, true) : null };
  }
  let m = /^\/api\/onboarding\/mine\/steps\/([^/]+)$/.exec(path);
  if (m) {
    const s = ONB.flatMap((o) => (o.username === me.u ? o.steps : [])).find((x) => x.id === m![1]);
    if (!s || s.owner !== 'person') throw new Error('Diesen Schritt hakt die IT bzw. die zuständige Person ab.');
    const done = !!(body as { done: boolean }).done; s.done_at = done ? new Date().toISOString() : null; s.done_by = done ? me.n : '';
    return { ok: true };
  }
  if (role !== 'admin') return undefined;
  if (path === '/api/onboarding' && method === 'GET') {
    const st = query.get('status') ?? 'active';
    return demoAtSite(ONB, query.get('site')).filter((o) => (st === 'active' ? o.status === 'active' : o.status !== 'active')).sort((a, b) => b.start_date.localeCompare(a.start_date)).map((o) => view(o));
  }
  if (path === '/api/onboarding' && method === 'POST') {
    const b = body as { person_name: string; username: string; role: OnboardingRole; start_date: string; mentor: string; site_id?: string };
    const site = demoNewSite(b.site_id).site_id;
    if (b.username && ONB.some((o) => o.site_id === site && o.status === 'active' && o.username === b.username.toLowerCase())) throw new Error('Für dieses Konto läuft bereits ein Onboarding.');
    const o = mk(b.person_name, b.username.toLowerCase(), b.role, 0, b.mentor, 0, 'active', site);
    o.start_date = b.start_date; ONB.unshift(o);
    return { id: o.id };
  }
  const at = query.get('site') || ctx.sites[0]!;
  if (path === '/api/onboarding-templates' && method === 'GET') {
    const out: Record<string, unknown> = {};
    for (const r of ['admin', 'uhd', 'lead'] as OnboardingRole[]) out[r] = tpl[`${at}:${r}`] ? { ...tpl[`${at}:${r}`], custom: true } : { steps: DEFAULT_TEMPLATES[r], custom: false };
    return out;
  }
  m = /^\/api\/onboarding-templates\/(admin|uhd|lead)$/.exec(path);
  if (m) {
    const r = m[1] as OnboardingRole;
    if (method === 'DELETE') delete tpl[`${at}:${r}`];
    else tpl[`${at}:${r}`] = { steps: (body as { steps: TemplateStep[] }).steps, updated_by: me.n, updated_at: new Date().toISOString() };
    return { ok: true };
  }
  m = /^\/api\/onboarding\/([^/]+)(?:\/steps(?:\/([^/]+))?)?$/.exec(path);
  if (m) {
    const o = demoAtSite(ONB).find((x) => x.id === m![1]);
    if (!o) throw new Error('Nicht gefunden');
    const sid = m[2];
    if (path.includes('/steps')) {
      if (!sid && method === 'POST') { const b = body as TemplateStep; o.steps.push({ id: `${o.id}-x${seq++}`, position: 9999, ...b, done_at: null, done_by: '' }); return { id: 'x' }; }
      const s = o.steps.find((x) => x.id === sid);
      if (!s) throw new Error('Nicht gefunden');
      if (method === 'DELETE') { o.steps.splice(o.steps.indexOf(s), 1); return { ok: true }; }
      const done = !!(body as { done: boolean }).done; s.done_at = done ? (s.done_at ?? new Date().toISOString()) : null; s.done_by = done ? (s.done_by || me.n) : '';
      return { ok: true };
    }
    if (method === 'GET') {
      const v = view(o, true);
      // Schritte nach Phase sortiert (eigene Schritte stehen am Ende ihrer Phase)
      v.steps = PHASES.flatMap((p) => o.steps.filter((s) => s.phase === p));
      delete v.phases;
      return v;
    }
    if (method === 'PUT') {
      const b = body as Partial<Onboarding>;
      Object.assign(o, { person_name: b.person_name, username: b.username, start_date: b.start_date, mentor: b.mentor, note: b.note, status: b.status,
        closed_at: b.status === 'active' ? null : (o.closed_at ?? new Date().toISOString()) });
      return { ok: true };
    }
    if (method === 'DELETE') { ONB.splice(ONB.indexOf(o), 1); return { ok: true }; }
  }
  return undefined;
}
