/**
 * Aufgaben: Zeitstrahl (Gantt) – Projekte und ihre Aufgaben nebeneinander auf einer Zeitlinie.
 * Balken ziehen verschiebt, die Ränder ziehen verlängert/verkürzt. Projektbalken verschiebt das Projekt samt offener Aufgaben.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import type { ProjectColor, TaskItem, TaskProject, TaskProjectInput } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { defaultTarget, SiteSelect, useSites } from '../components/sites';
import { Dialog, ErrorBanner, ReadOnlyNote, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDate, initials } from '../util/format';
import { absencesIn, awayRuns } from '../util/taskPresence';
import { calTitle, loadPresence, PresenceLegend, PresenceRows } from './TaskPresence';

/* ---------------------------------------------------------------- Datum als Tageszahl (UTC, ohne Zeitzonen-Sprünge) */
const DAY = 86_400_000;
export const toDay = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return Math.round(Date.UTC(y!, m! - 1, d!) / DAY); };
export const toIso = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const todayDay = () => { const n = new Date(); return Math.round(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / DAY); };
const weekday = (day: number) => (new Date(day * DAY).getUTCDay() + 6) % 7; // 0 = Montag
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
function isoWeek(day: number): number {
  const d = new Date(day * DAY);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7)));
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((t.getTime() - y.getTime()) / DAY - 3 + ((y.getUTCDay() + 6) % 7)) / 7);
}

const STATUS_LABEL: Record<TaskItem['status'], string> = { open: 'Offen', progress: 'In Arbeit', waiting: 'Wartet', done: 'Erledigt' };
export type Zoom = 'week' | 'month' | 'quarter';
const PX: Record<Zoom, number> = { week: 44, month: 16, quarter: 5 };
export const PROJECT_COLORS: { id: ProjectColor; label: string }[] = [
  { id: 'indigo', label: 'Indigo' }, { id: 'blue', label: 'Blau' }, { id: 'teal', label: 'Petrol' }, { id: 'green', label: 'Grün' }, { id: 'amber', label: 'Gelb' },
  { id: 'orange', label: 'Orange' }, { id: 'red', label: 'Rot' }, { id: 'pink', label: 'Pink' }, { id: 'violet', label: 'Violett' }, { id: 'slate', label: 'Grau' },
];

/** Balken einer Aufgabe: Start…Fälligkeit; nur Fälligkeit = Meilenstein, nur Start = ein Tag */
export function taskSpan(t: Pick<TaskItem, 'start_date' | 'due_date'>): { from: number; to: number; milestone: boolean } | null {
  if (!t.start_date && !t.due_date) return null;
  if (!t.start_date) return { from: toDay(t.due_date!), to: toDay(t.due_date!), milestone: true };
  const from = toDay(t.start_date);
  return { from, to: t.due_date ? toDay(t.due_date) : from, milestone: false };
}
/** Zeitraum eines Projekts: eigene Daten, sonst aus den Aufgaben abgeleitet */
export function projectSpan(p: TaskProject, tasks: TaskItem[]): { from: number; to: number; derived: boolean } | null {
  const spans = tasks.map(taskSpan).filter((x): x is NonNullable<typeof x> => !!x);
  const tFrom = spans.length ? Math.min(...spans.map((s) => s.from)) : p.tasks_from ? toDay(p.tasks_from) : null;
  const tTo = spans.length ? Math.max(...spans.map((s) => s.to)) : p.tasks_to ? toDay(p.tasks_to) : null;
  const from = p.start_date ? toDay(p.start_date) : tFrom;
  const to = p.end_date ? toDay(p.end_date) : tTo;
  if (from === null && to === null) return null;
  return { from: from ?? to!, to: Math.max(to ?? from!, from ?? to!), derived: !p.start_date || !p.end_date };
}

/* ---------------------------------------------------------------- Projekt anlegen/bearbeiten */
const EMPTY_PROJECT: TaskProjectInput = { name: '', description: '', color: 'indigo', start_date: null, end_date: null, archived: false };

export function ProjectDialog({ project, open, onClose, onSaved }: { project: TaskProject | null; open: boolean; onClose: () => void; onSaved: (p: TaskProject | null) => void }) {
  const { me } = useAuth();
  const ctx = useSites('aufgaben');
  const first = defaultTarget(ctx);
  const canEdit = !project || ctx.canEdit(project.site_id);
  const [p, setP] = useState<TaskProjectInput>(EMPTY_PROJECT);
  const { busy, error, save, setError } = useSaver();
  useEffect(() => {
    if (!open) return;
    setError(null);
    setP(project ? { name: project.name, description: project.description, color: project.color, start_date: project.start_date, end_date: project.end_date, archived: project.archived }
      : { ...EMPTY_PROJECT, site_id: first, color: PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)]!.id });
  }, [open, project, first, setError]);
  if (!open) return null;
  const set = <K extends keyof TaskProjectInput>(k: K, v: TaskProjectInput[K]) => setP((x) => ({ ...x, [k]: v }));
  const bad = !!(p.start_date && p.end_date && p.start_date > p.end_date);
  const submit = () => save(async () => {
    const saved = project
      ? await api.put<TaskProject>(`/api/tasks/projects/${project.id}`, { ...p, version: project.version })
      : await api.post<TaskProject>('/api/tasks/projects', p);
    onSaved(saved);
  }, project ? 'Projekt gespeichert' : 'Projekt angelegt');
  const remove = () => project && window.confirm(`Projekt „${project.name}“ löschen? Die ${project.tasks_total} Aufgaben bleiben erhalten, nur ohne Projekt.`)
    && save(async () => { await api.del(`/api/tasks/projects/${project.id}`); onSaved(null); }, 'Projekt gelöscht');
  return (
    <Dialog open title={project ? 'Projekt bearbeiten' : 'Neues Projekt'} onClose={onClose}
      actions={<>
        {project && canEdit && me.role === 'admin' ? <button className="btn text" onClick={() => void remove()}><Icon name="delete" size={20} /> Löschen</button> : null}
        <span className="grow" /><button className="btn text" onClick={onClose}>{canEdit ? 'Abbrechen' : 'Schließen'}</button>
        {canEdit ? <button className="btn filled" disabled={busy || !p.name.trim() || bad} onClick={() => void submit()}>{project ? 'Speichern' : 'Anlegen'}</button> : null}</>}>
      <ErrorBanner error={error} />
      {canEdit ? null : <ReadOnlyNote />}
      <fieldset className="bare" disabled={!canEdit}>
      {project ? null : <SiteSelect page="aufgaben" id="p-site" value={p.site_id ?? ''} onChange={(v) => set('site_id', v)} />}
      <div className="field"><label htmlFor="p-name">Name <span className="req">*</span></label>
        <input id="p-name" className="input" value={p.name} maxLength={80} autoFocus onChange={(e) => set('name', e.target.value)} placeholder="z. B. Patchday Q1, Umzug Rechenzentrum" /></div>
      <div className="form-grid two">
        <div className="field"><label htmlFor="p-start">Start</label>
          <input id="p-start" className="input" type="date" value={p.start_date ?? ''} onChange={(e) => set('start_date', e.target.value || null)} /></div>
        <div className="field"><label htmlFor="p-end">Ende</label>
          <input id="p-end" className="input" type="date" value={p.end_date ?? ''} min={p.start_date ?? undefined} onChange={(e) => set('end_date', e.target.value || null)} />
          {bad ? <span className="error-text">Das Ende liegt vor dem Start.</span> : null}</div>
      </div>
      <p className="body-s muted mt-0">Ohne Start oder Ende ergibt sich der Zeitraum aus den Aufgaben des Projekts.</p>
      <div className="field"><span className="label">Farbe</span>
        <div className="row wrap gap-xs" role="radiogroup" aria-label="Farbe">
          {PROJECT_COLORS.map((c) => <button key={c.id} type="button" role="radio" aria-checked={p.color === c.id} title={c.label} aria-label={c.label}
            className={`tl-swatch pc-${c.id}`} onClick={() => set('color', c.id)}>{p.color === c.id ? <Icon name="check" size={16} /> : null}</button>)}
        </div></div>
      <div className="field"><label htmlFor="p-desc">Beschreibung</label>
        <textarea id="p-desc" className="textarea" rows={3} value={p.description} maxLength={2000} onChange={(e) => set('description', e.target.value)} placeholder="Ziel, Ansprechpartner, Links …" /></div>
      {project ? <label className="row body-m"><input type="checkbox" checked={p.archived} onChange={(e) => set('archived', e.target.checked)} /> Archiviert (nicht mehr auf dem Zeitstrahl)</label> : null}
      </fieldset>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Zeitstrahl */
type Drag = { kind: 'task' | 'project'; id: string; mode: 'move' | 'start' | 'end'; x0: number; from: number; to: number; milestone: boolean; dx: number };
type Row =
  | { kind: 'project'; key: string; project: TaskProject | null; tasks: TaskItem[]; undated: TaskItem[] }
  | { kind: 'task'; key: string; task: TaskItem; color: ProjectColor | null };

const ZOOM_KEY = 'wb.tasks.zoom';
const LABEL_W = 320;

export function Timeline({ tasks, projects, onOpenTask, onReload, onEditProject, showPresence }: {
  /** Anwesenheit über die Aufgaben legen */ showPresence: boolean;
  tasks: TaskItem[]; projects: TaskProject[]; onOpenTask: (id: string) => void; onReload: () => void; onEditProject: (p: TaskProject | null) => void;
}) {
  const ctx = useSites('aufgaben');
  const canEdit = ctx.canCreate;
  const mayMove = (kind: 'task' | 'project', id: string) => ctx.canEdit((kind === 'task' ? tasks : projects as { id: string; site_id: string }[]).find((x) => x.id === id)?.site_id);
  const snack = useSnackbar();
  const [zoom, setZoom] = useState<Zoom>(() => (localStorage.getItem(ZOOM_KEY) as Zoom | null) ?? 'month');
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const [showUndated, setShowUndated] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [pending, setPending] = useState<Record<string, { from: number; to: number }>>({});
  const scroller = useRef<HTMLDivElement>(null);
  const px = PX[zoom];
  const today = todayDay();

  // Gruppen: Projekte (nach Start), dann „Ohne Projekt“
  const groups = useMemo(() => {
    const byProject = new Map<string, TaskItem[]>();
    for (const t of tasks) { const k = t.project_id ?? ''; byProject.set(k, [...(byProject.get(k) ?? []), t]); }
    const sortTasks = (list: TaskItem[]) => [...list].sort((a, b) => (taskSpan(a)?.from ?? 1e9) - (taskSpan(b)?.from ?? 1e9) || a.number - b.number);
    const out = projects.map((p) => ({ project: p, tasks: sortTasks(byProject.get(p.id) ?? []) }))
      .sort((a, b) => (projectSpan(a.project, a.tasks)?.from ?? 1e9) - (projectSpan(b.project, b.tasks)?.from ?? 1e9) || a.project.name.localeCompare(b.project.name, 'de'));
    const none = sortTasks(byProject.get('') ?? []);
    return [...out, ...(none.length ? [{ project: null as TaskProject | null, tasks: none }] : [])];
  }, [tasks, projects]);

  // Sichtbarer Bereich: mindestens 2 Wochen zurück und 3 Monate voraus, sonst alles mit Termin
  const range = useMemo(() => {
    let lo = today - 21; let hi = today + (zoom === 'quarter' ? 270 : zoom === 'month' ? 120 : 42);
    for (const g of groups) {
      const s = g.project ? projectSpan(g.project, g.tasks) : null;
      if (s) { lo = Math.min(lo, s.from - 7); hi = Math.max(hi, s.to + 14); }
      for (const t of g.tasks) { const ts = taskSpan(t); if (ts) { lo = Math.min(lo, ts.from - 7); hi = Math.max(hi, ts.to + 14); } }
    }
    // auf Montag bzw. Monatsanfang runden
    lo -= weekday(lo);
    if (zoom === 'quarter') { const d = new Date(lo * DAY); lo = Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / DAY); }
    return { lo, hi, days: hi - lo + 1 };
  }, [groups, today, zoom]);
  const presence = useApi(() => (showPresence ? loadPresence(toIso(range.lo), toIso(range.hi), ctx.query) : Promise.resolve([])), [showPresence, range.lo, range.hi, ctx.site]);
  const entries = showPresence ? presence.data ?? [] : [];
  const x = (day: number) => (day - range.lo) * px;
  const width = range.days * px;

  // Beim Öffnen und Zoomen auf „heute“ scrollen (heute etwa im ersten Drittel)
  const scrollToday = () => { const el = scroller.current; if (el) el.scrollLeft = Math.max(0, x(today) - (el.clientWidth - LABEL_W) / 3); };
  useLayoutEffect(scrollToday, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows: Row[] = [];
  for (const g of groups) {
    const key = g.project?.id ?? 'none';
    const undated = g.tasks.filter((t) => !taskSpan(t));
    rows.push({ kind: 'project', key, project: g.project, tasks: g.tasks, undated });
    if (folded.has(key)) continue;
    const list = showUndated.has(key) ? g.tasks : g.tasks.filter((t) => taskSpan(t));
    for (const t of list) rows.push({ kind: 'task', key: t.id, task: t, color: g.project?.color ?? null });
  }

  // Kopfzeilen: oben Monate (bzw. Quartale), unten Tage / Kalenderwochen / Monate
  const head = useMemo(() => {
    const top: { from: number; to: number; label: string }[] = [];
    const bottom: { at: number; span: number; label: string; weekend?: boolean; today?: boolean }[] = [];
    for (let d = range.lo; d <= range.hi; d++) {
      const dt = new Date(d * DAY); const m = dt.getUTCMonth(); const y = dt.getUTCFullYear();
      const label = zoom === 'quarter' ? `Q${Math.floor(m / 3) + 1} ${y}` : `${MONTHS[m]} ${y}`;
      if (!top.length || top[top.length - 1]!.label !== label) top.push({ from: d, to: d, label }); else top[top.length - 1]!.to = d;
      if (zoom === 'week') bottom.push({ at: d, span: 1, label: `${WD[weekday(d)]} ${dt.getUTCDate()}`, weekend: weekday(d) >= 5, today: d === today });
      else if (zoom === 'month' && weekday(d) === 0) bottom.push({ at: d, span: 7, label: `KW ${isoWeek(d)}` });
      else if (zoom === 'quarter' && dt.getUTCDate() === 1) bottom.push({ at: d, span: new Date(Date.UTC(y, m + 1, 0)).getUTCDate(), label: MONTHS_SHORT[m]! });
    }
    return { top, bottom };
  }, [range, zoom, today]);
  const weekends = useMemo(() => {
    if (zoom === 'quarter') return [];
    const out: number[] = []; for (let d = range.lo; d <= range.hi; d++) if (weekday(d) === 5) out.push(d);
    return out;
  }, [range, zoom]);

  /* ---------------------------------------------------------------- Ziehen */
  const begin = (e: React.PointerEvent, kind: Drag['kind'], id: string, mode: Drag['mode'], from: number, to: number, milestone = false) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    if (!mayMove(kind, id)) { if (kind === 'task') onOpenTask(id); else onEditProject(projects.find((p) => p.id === id) ?? null); return; }
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag({ kind, id, mode, x0: e.clientX, from, to, milestone, dx: 0 });
  };
  const shifted = (d: Drag) => {
    const n = Math.round(d.dx / px);
    if (d.mode === 'move' || d.milestone) return { from: d.from + n, to: d.to + n, n };
    if (d.mode === 'start') return { from: Math.min(d.from + n, d.to), to: d.to, n };
    return { from: d.from, to: Math.max(d.to + n, d.from), n };
  };
  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => setDrag((d) => (d ? { ...d, dx: e.clientX - d.x0 } : d));
    const up = () => {
      const d = drag; setDrag(null);
      const r = shifted(d);
      if (Math.abs(d.dx) < 4 && r.n === 0) { // Klick statt Ziehen
        if (d.kind === 'task') onOpenTask(d.id); else onEditProject(projects.find((p) => p.id === d.id) ?? null);
        return;
      }
      if (r.from === d.from && r.to === d.to) return;
      void commit(d, r);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up, { once: true });
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = async (d: Drag, r: { from: number; to: number; n: number }) => {
    setPending((x) => ({ ...x, [d.id]: { from: r.from, to: r.to } }));
    try {
      if (d.kind === 'task') {
        const t = tasks.find((x) => x.id === d.id)!;
        const body = d.milestone ? { start_date: null, due_date: toIso(r.to) } : { start_date: toIso(r.from), due_date: t.due_date || d.mode !== 'move' || r.from !== r.to ? toIso(r.to) : null };
        await api.post(`/api/tasks/${d.id}/schedule`, body);
        snack(`#${t.number}: ${d.milestone ? `fällig ${fmtDate(toIso(r.to))}` : `${fmtDate(toIso(r.from))} – ${fmtDate(toIso(r.to))}`}`);
      } else {
        const p = projects.find((x) => x.id === d.id)!;
        if (d.mode === 'move') {
          const res = await api.post<{ shifted_tasks: number }>(`/api/tasks/projects/${p.id}/shift`, { days: r.n });
          snack(`„${p.name}“ um ${Math.abs(r.n)} Tag${Math.abs(r.n) === 1 ? '' : 'e'} ${r.n > 0 ? 'später' : 'früher'}${res.shifted_tasks ? ` (mit ${res.shifted_tasks} Aufgabe${res.shifted_tasks === 1 ? '' : 'n'})` : ''}`);
        } else {
          await api.put(`/api/tasks/projects/${p.id}`, { name: p.name, description: p.description, color: p.color, archived: p.archived, version: p.version,
            start_date: toIso(r.from), end_date: toIso(r.to) });
          snack(`„${p.name}“: ${fmtDate(toIso(r.from))} – ${fmtDate(toIso(r.to))}`);
        }
      }
    } catch (e) { snack(e instanceof Error ? e.message : 'Speichern fehlgeschlagen', true); }
    onReload();
  };
  // Nach dem Neuladen die vorläufige Position verwerfen
  useEffect(() => { setPending({}); }, [tasks, projects]);

  /** Tastatur: Alt+←/→ verschiebt um einen Tag, Alt+Umschalt+←/→ ändert das Ende */
  const keyMove = (e: React.KeyboardEvent, kind: Drag['kind'], id: string, from: number, to: number, milestone: boolean) => {
    if (!e.altKey || !mayMove(kind, id) || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const n = e.key === 'ArrowLeft' ? -1 : 1;
    const d: Drag = { kind, id, mode: e.shiftKey ? 'end' : 'move', x0: 0, from, to, milestone, dx: n * px };
    const r = shifted(d);
    if (r.from !== from || r.to !== to) void commit(d, r);
  };

  const live = (kind: Drag['kind'], id: string, from: number, to: number, milestone: boolean) => {
    if (drag && drag.kind === kind && drag.id === id) return shifted(drag);
    if (pending[id]) return { ...pending[id]!, n: 0 };
    return { from, to, n: 0, milestone };
  };

  const bar = (kind: Drag['kind'], id: string, span: { from: number; to: number }, milestone: boolean, cls: string, label: string, title: string, aria: string) => {
    const r = live(kind, id, span.from, span.to, milestone);
    const left = x(r.from); const w = (r.to - r.from + 1) * px;
    const active = drag?.id === id;
    const movable = mayMove(kind, id);
    if (milestone) {
      return (
        <button type="button" className={`tl-milestone ${cls} ${active ? 'dragging' : ''}`} style={{ left: left + px / 2 }} title={title} aria-label={aria}
          onPointerDown={(e) => begin(e, kind, id, 'move', span.from, span.to, true)} onKeyDown={(e) => { if (e.key === 'Enter') onOpenTask(id); keyMove(e, kind, id, span.from, span.to, true); }}>
          <span className="tl-diamond" /><span className="tl-milestone-label">{label}</span>
        </button>
      );
    }
    return (
      <div className={`tl-bar ${cls} ${active ? 'dragging' : ''} ${w < 120 ? 'narrow' : ''}`} style={{ left, width: Math.max(w, 6) }} title={title}>
        {movable ? <span className="tl-handle start" aria-hidden="true" onPointerDown={(e) => begin(e, kind, id, 'start', span.from, span.to)} /> : null}
        <button type="button" className="tl-bar-btn" aria-label={aria}
          onPointerDown={(e) => begin(e, kind, id, 'move', span.from, span.to)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (kind === 'task') onOpenTask(id); else onEditProject(projects.find((p) => p.id === id) ?? null); } keyMove(e, kind, id, span.from, span.to, false); }}>
          <span className="tl-bar-label">{label}</span>
        </button>
        {movable ? <span className="tl-handle end" aria-hidden="true" onPointerDown={(e) => begin(e, kind, id, 'end', span.from, span.to)} /> : null}
        {w < 120 ? <span className="tl-outside-label" aria-hidden="true">{label}</span> : null}
        {active && drag ? <span className="tl-drag-tip">{fmtDate(toIso(r.from))} – {fmtDate(toIso(r.to))}</span> : null}
      </div>
    );
  };

  // Termin für Aufgaben ohne Datum: Klick in die Zeile setzt drei Tage ab diesem Tag
  const placeUndated = async (t: TaskItem, e: React.MouseEvent<HTMLDivElement>) => {
    if (!ctx.canEdit(t.site_id) || taskSpan(t)) return;
    const r = e.currentTarget.getBoundingClientRect();
    const day = range.lo + Math.floor((e.clientX - r.left) / px);
    try { await api.post(`/api/tasks/${t.id}/schedule`, { start_date: toIso(day), due_date: toIso(day + 2) }); snack(`#${t.number}: ab ${fmtDate(toIso(day))} eingeplant`); }
    catch (err) { snack(err instanceof Error ? err.message : 'Speichern fehlgeschlagen', true); }
    onReload();
  };

  const undatedTotal = groups.reduce((n, g) => n + g.tasks.filter((t) => !taskSpan(t)).length, 0);

  return (
    <div className="tl-wrap">
      <div className="tl-toolbar">
        <Segmented<Zoom> label="Zeitraum" value={zoom} onChange={(z) => { setZoom(z); localStorage.setItem(ZOOM_KEY, z); }}
          options={[{ value: 'week', label: 'Woche' }, { value: 'month', label: 'Monat' }, { value: 'quarter', label: 'Quartal' }]} />
        <button className="btn tonal" onClick={scrollToday}><Icon name="calendar" size={20} /> Heute</button>
        <span className="grow" />
        {undatedTotal ? <span className="body-s muted">{undatedTotal} Aufgabe{undatedTotal === 1 ? '' : 'n'} ohne Termin</span> : null}
        {canEdit ? <button className="btn filled" onClick={() => onEditProject(null)}><Icon name="add" size={20} /> Neues Projekt</button> : null}
      </div>
      {canEdit ? <p className="body-s muted tl-hint">Balken ziehen verschiebt, an den Rändern ziehen ändert Start oder Ende. Ein Projektbalken nimmt seine offenen Aufgaben mit. Tastatur: Alt+←/→ (mit Umschalt: Ende).</p> : null}
      {showPresence ? <><ErrorBanner error={presence.error} />{presence.data ? <PresenceLegend entries={entries} /> : null}</> : null}
      <div className="tl-scroll" ref={scroller} role="region" aria-label="Zeitstrahl der Projekte und Aufgaben" tabIndex={0}>
        <div className="tl-grid" style={{ width: width + LABEL_W }}>
          {/* Kopf */}
          <div className="tl-row tl-head">
            <div className="tl-label tl-corner"><strong>Projekt / Aufgabe</strong></div>
            <div className="tl-track" style={{ width }}>
              <div className="tl-head-top">{head.top.map((m) => <span key={m.from} style={{ left: x(m.from), width: (m.to - m.from + 1) * px }}>{m.label}</span>)}</div>
              <div className="tl-head-bottom">{head.bottom.map((b) => <span key={b.at} className={`${b.weekend ? 'we' : ''} ${b.today ? 'today' : ''}`} style={{ left: x(b.at), width: b.span * px }}>{b.label}</span>)}
                {zoom !== 'week' ? <b className="tl-head-today" style={{ left: x(today) + px / 2 }}>Heute</b> : null}</div>
            </div>
          </div>
          {/* Hintergrund: Wochenenden, Heute-Linie */}
          <div className="tl-bg" style={{ left: LABEL_W, width }} aria-hidden="true">
            {weekends.map((d) => <span key={d} className="tl-weekend" style={{ left: x(d), width: 2 * px }} />)}
            {head.top.slice(1).map((m) => <span key={m.from} className="tl-month-line" style={{ left: x(m.from) }} />)}
            <span className="tl-today" style={{ left: x(today) + px / 2 }} />
          </div>
          {showPresence && presence.data ? <PresenceRows entries={entries} first={tasks.flatMap((t) => t.assignees.map((a) => a.name))} range={range} px={px} width={width} day={toDay} /> : null}
          {rows.map((row) => {
            if (row.kind === 'project') {
              const p = row.project;
              const span = p ? projectSpan(p, row.tasks) : null;
              const isFolded = folded.has(row.key);
              const done = row.tasks.filter((t) => t.status === 'done').length;
              return (
                <div key={`p-${row.key}`} className={`tl-row tl-project pc-${p?.color ?? 'slate'}`}>
                  <div className="tl-label">
                    <button type="button" className="icon-btn small" aria-expanded={!isFolded} aria-label={`${p?.name ?? 'Ohne Projekt'} ${isFolded ? 'aufklappen' : 'zuklappen'}`}
                      onClick={() => setFolded((s) => { const n = new Set(s); if (n.has(row.key)) n.delete(row.key); else n.add(row.key); return n; })}>
                      <Icon name="expand_more" size={18} /></button>
                    <span className="tl-dot" aria-hidden="true" />
                    {p ? <button type="button" className="tl-name" onClick={() => onEditProject(p)} title={ctx.canEdit(p.site_id) ? 'Projekt bearbeiten' : 'Projekt ansehen'}>{p.name}{ctx.showSite ? ` · ${p.site_name}` : ''}</button>
                      : <span className="tl-name muted">Ohne Projekt</span>}
                    <span className="count" title={`${done} von ${row.tasks.length} erledigt`}>{done}/{row.tasks.length}</span>
                    {row.undated.length ? (
                      <button type="button" className="chip-btn small tl-undated" aria-pressed={showUndated.has(row.key)}
                        title="Aufgaben ohne Start und Fälligkeit zeigen – Klick in die Zeile plant sie ein"
                        onClick={() => setShowUndated((s) => { const n = new Set(s); if (n.has(row.key)) n.delete(row.key); else n.add(row.key); return n; })}>
                        +{row.undated.length} ohne Termin</button>
                    ) : null}
                  </div>
                  <div className="tl-track" style={{ width }}>
                    {p && span ? bar('project', p.id, span, false, `tl-project-bar ${span.derived ? 'derived' : ''}`,
                      p.name, `${p.name}: ${fmtDate(toIso(span.from))} – ${fmtDate(toIso(span.to))}${span.derived ? ' (aus den Aufgaben)' : ''}`,
                      `Projekt ${p.name}, ${fmtDate(toIso(span.from))} bis ${fmtDate(toIso(span.to))}`) : null}
                    {p && span && row.tasks.length ? <span className="tl-progress" style={{ left: x(span.from), width: (span.to - span.from + 1) * px * (done / row.tasks.length) }} aria-hidden="true" /> : null}
                    {p && !span ? <span className="tl-empty body-s muted" style={{ left: x(today) + 8 }}>noch kein Zeitraum – Projekt bearbeiten oder Aufgaben einplanen</span> : null}
                  </div>
                </div>
              );
            }
            const t = row.task;
            const span = taskSpan(t);
            const place = !span && ctx.canEdit(t.site_id);
            const who = t.assignees.map((a) => a.name).join(', ');
            // Abwesenheiten der Zuständigen im Zeitraum der Aufgabe (beim Ziehen mit dem neuen Zeitraum)
            const at = span ? live('task', t.id, span.from, span.to, span.milestone) : null;
            const absent = at && t.status !== 'done' ? absencesIn(t.assignees, entries, toIso(at.from), toIso(at.to)) : [];
            const overdue = t.status !== 'done' && !!t.due_date && toDay(t.due_date) < today;
            return (
              <div key={`t-${t.id}`} className={`tl-row tl-task pc-${row.color ?? 'slate'}`}>
                <div className="tl-label">
                  <span className={`tl-status s-${t.status}`} title={STATUS_LABEL[t.status]} aria-hidden="true" />
                  <button type="button" className="tl-name" onClick={() => onOpenTask(t.id)} title={t.title}><span className="task-no">#{t.number}</span> {t.title}</button>
                  {who ? <span className="tl-whos" title={`Zuständig: ${who}`} role="img" aria-label={`Zuständig: ${who}`}>
                    {t.assignees.slice(0, t.assignees.length > 3 ? 2 : 3).map((a) => <span key={a.sub} className={`tl-who ${absent.some((b) => b.person.sub === a.sub) ? 'away' : ''}`}>{initials(a.name)}</span>)}
                    {t.assignees.length > 3 ? <span className="tl-who">+{t.assignees.length - 2}</span> : null}</span> : null}
                </div>
                <div className={`tl-track ${place ? 'placeable' : ''}`} style={{ width }} onClick={!span ? (e) => void placeUndated(t, e) : undefined}
                  title={place ? 'Klicken, um die Aufgabe ab diesem Tag einzuplanen' : undefined}>
                  {span ? bar('task', t.id, span, span.milestone,
                    `tl-task-bar ${t.status === 'done' ? 'done' : ''} ${overdue ? 'overdue' : ''} prio-${t.priority}`,
                    span.milestone ? `#${t.number} ${t.title}` : `#${t.number} ${t.title}`,
                    `#${t.number} ${t.title}\n${span.milestone ? `fällig ${fmtDate(t.due_date)}` : `${fmtDate(toIso(span.from))} – ${fmtDate(toIso(span.to))}`}${who ? `\n${who}` : ''}${absent.map((a) => `\n${calTitle(a.entry)}`).join('')}`,
                    `Aufgabe #${t.number} ${t.title}, ${span.milestone ? `fällig ${fmtDate(t.due_date)}` : `${fmtDate(toIso(span.from))} bis ${fmtDate(toIso(span.to))}`}${absent.length ? `, abwesend: ${[...new Set(absent.map((a) => a.person.name))].join(', ')}` : ''}`)
                    : <span className="tl-empty body-s muted" style={{ left: x(today) + 8 }}>{place ? 'ohne Termin – in die Zeile klicken zum Einplanen' : 'ohne Termin'}</span>}
                  {at && absent.length ? awayRuns(t.assignees, entries, toIso(at.from), toIso(at.to)).map((r) => (
                    <span key={r.from} className={`tl-away ${r.all ? 'all' : 'some'}`} style={{ left: x(toDay(r.from)), width: (toDay(r.to) - toDay(r.from) + 1) * px }} aria-hidden="true" />)) : null}
                </div>
              </div>
            );
          })}
          {!rows.length ? <div className="tl-row"><div className="tl-label muted">Noch keine Projekte oder Aufgaben mit Termin.</div><div className="tl-track" style={{ width }} /></div> : null}
        </div>
      </div>
    </div>
  );
}

export function ProjectChip({ name, color }: { name: string | null; color: ProjectColor | null }) {
  if (!name) return null;
  return <span className={`tag task-project pc-${color ?? 'slate'}`}><span className="tl-dot" aria-hidden="true" /> {name}</span>;
}
