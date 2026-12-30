import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { CalEntry, HostItem, MonitorListItem, TaskActivity, TaskAssignee, TaskColumn, TaskProject, TaskComment, TaskDetail, TaskInput, TaskItem, TaskLink, TaskPerson, TaskPriority, TaskStatus } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { CountUp, Flip } from '../motion';
import { MAX_LINKS, MultiPick, PeoplePicker } from '../components/MultiPick';
import type { Win } from '../components/Success';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, ReadOnlyNote, useApi, useSaver, useSnackbar } from '../components/ui';
import { defaultTarget, SitePicker, SiteSelect, useSites } from '../components/sites';
import { dropped, grabbed } from '../motion/motion';
import { addDays } from '../util/recurrence';
import type { Absence } from '../util/taskPresence';
import { fmtDate, fmtDateTime, fmtRelative, initials } from '../util/format';
import { ProjectChip, ProjectDialog, Timeline } from './TaskTimeline';
import { Recurrences } from './TaskRecurrences';
import { AbsenceHints, cardAbsences, loadPresence, PresenceStrip, todayIso, usePresenceSwitch } from './TaskPresence';

/* ---------------------------------------------------------------- Stammdaten */
export const TASK_STATUS: Record<TaskStatus, { label: string; tone: string; icon: string }> = {
  open: { label: 'Offen', tone: 'tone-neutral', icon: 'inbox' },
  progress: { label: 'In Arbeit', tone: 'tone-primary', icon: 'bolt' },
  waiting: { label: 'Wartet', tone: 'tone-warning', icon: 'hourglass' },
  done: { label: 'Erledigt', tone: 'tone-success', icon: 'check' },
};
const STATUS_ORDER: TaskStatus[] = ['open', 'progress', 'waiting', 'done'];
export const TASK_PRIORITY: Record<TaskPriority, { label: string; tone: string; rank: number }> = {
  urgent: { label: 'Dringend', tone: 'tone-error', rank: 0 },
  high: { label: 'Hoch', tone: 'tone-warning', rank: 1 },
  normal: { label: 'Normal', tone: 'tone-neutral', rank: 2 },
  low: { label: 'Niedrig', tone: 'tone-neutral', rank: 3 },
};
const FIELD_LABEL: Record<string, string> = {
  title: 'Titel', description: 'Beschreibung', status: 'Status', priority: 'Priorität', assignee: 'Zuständig', due_date: 'Fälligkeit',
  host: 'Server', monitor: 'Monitor', labels: 'Schlagworte', ticket: 'Ticket', column: 'Spalte', project: 'Projekt', start_date: 'Start', site: 'Dienststelle',
};

/** Tage bis zur Fälligkeit (Kalendertage, lokale Zeit) */
function dueDays(due: string | null): number | null {
  if (!due) return null;
  const [y, m, d] = due.split('-').map(Number);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(y!, m! - 1, d!).getTime() - today.getTime()) / 86_400_000);
}
export function DueChip({ due, status }: { due: string | null; status: TaskStatus }) {
  const d = dueDays(due);
  if (d === null) return null;
  const done = status === 'done';
  const text = d === 0 ? 'heute' : d === 1 ? 'morgen' : d === -1 ? 'gestern' : d < 0 ? `${-d} Tage überfällig` : d < 7 ? `in ${d} Tagen` : fmtDate(due);
  const tone = done ? 'tone-neutral' : d < 0 ? 'tone-error' : d <= 1 ? 'tone-warning' : 'tone-neutral';
  return <span className={`chip task-due ${tone}`} title={`Fällig am ${fmtDate(due)}`}><Icon name="calendar" size={14} /> {done ? fmtDate(due) : text}</span>;
}
function Avatar({ name, small }: { name: string; small?: boolean }) {
  if (!name) return <span className={`task-avatar unassigned ${small ? 'small' : ''}`} title="Noch niemand zuständig" role="img" aria-label="Noch niemand zuständig"><Icon name="person" size={small ? 14 : 16} /></span>;
  return <span className={`task-avatar ${small ? 'small' : ''}`} title={name} role="img" aria-label={`Zuständig: ${name}`}>{initials(name)}</span>;
}
const namesOf = (l: TaskAssignee[]) => l.map((p) => p.name).join(', ');
/** Zuständige einer Aufgabe: bis zu drei Kürzel, sonst zwei und „+n“; wer fehlt, ist markiert */
function Avatars({ people, absent = [] }: { people: TaskAssignee[]; absent?: Absence[] }) {
  if (people.length < 2 && !absent.length) return <Avatar name={people[0]?.name ?? ''} small />;
  const shown = people.length > 3 ? people.slice(0, 2) : people;
  const today = todayIso();
  const gone = (sub: string) => absent.some((a) => a.person.sub === sub && a.entry.start_date <= today);
  return (
    <span className="task-avatars" title={namesOf(people)} role="img" aria-label={`Zuständig: ${namesOf(people)}`}>
      {shown.map((p) => <span key={p.sub} className={`task-avatar small ${gone(p.sub) ? 'away' : ''}`}>{initials(p.name)}</span>)}
      {people.length > shown.length ? <span className="task-avatar small more">+{people.length - shown.length}</span> : null}
    </span>
  );
}
function PrioMark({ p }: { p: TaskPriority }) {
  if (p === 'normal') return null;
  return <span className={`chip task-prio ${TASK_PRIORITY[p].tone}`}>{p === 'low' ? <Icon name="arrow_down" size={14} /> : <Icon name="arrow_up" size={14} />}{TASK_PRIORITY[p].label}</span>;
}

/** Text mit klickbaren http(s)-Adressen – alles andere bleibt reiner Text (kein HTML) */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<>"']+)/g);
  return <>{parts.map((p, i) => (i % 2 === 1
    ? <a key={i} href={p} target="_blank" rel="noopener noreferrer">{p}</a>
    : <Fragment key={i}>{p}</Fragment>))}</>;
}

export interface Meta { people: TaskPerson[]; labels: string[]; hosts: HostItem[]; monitors: MonitorListItem[]; columns: TaskColumn[]; projects: TaskProject[] }
export function useMeta() {
  return useApi<Meta>(async () => {
    const [people, labels, hosts, monitors, columns, projects] = await Promise.all([
      api.get<TaskPerson[]>('/api/tasks/people'), api.get<string[]>('/api/tasks/labels'),
      api.get<HostItem[]>('/api/hosts'), api.get<MonitorListItem[]>('/api/monitors'), api.get<TaskColumn[]>('/api/tasks/columns'),
      api.get<TaskProject[]>('/api/tasks/projects'),
    ]);
    return { people, labels, hosts, monitors, columns, projects };
  }, []);
}

/** Nur, was zur Dienststelle der Aufgabe passt; anderes lehnt das Backend ab */
export function metaAt(meta: Meta | null, site: string | undefined) {
  const at = <T extends { site_id?: string }>(l: T[] | undefined) => (l ?? []).filter((x) => !site || x.site_id === site);
  return { people: (meta?.people ?? []).filter((p) => !site || p.sites.includes(site)), hosts: at(meta?.hosts), monitors: at(meta?.monitors), projects: at(meta?.projects) };
}

export function ProjectSelect({ id, value, projects, onChange }: { id: string; value: string | null; projects: TaskProject[]; onChange: (v: string | null) => void }) {
  return (
    <select id={id} className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">– kein Projekt –</option>
      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
}

/** Auswahl der Kanban-Spalte (Status folgt der Spalte) */
function ColumnSelect({ id, value, columns, onChange, disabled }: { id: string; value: string | null; columns: TaskColumn[]; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <select id={id} className="select" value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {columns.map((c) => <option key={c.id} value={c.id}>{c.name}{c.name !== TASK_STATUS[c.status].label ? ` (${TASK_STATUS[c.status].label})` : ''}</option>)}
    </select>
  );
}

/* ---------------------------------------------------------------- Schlagworte */
export function LabelInput({ value, onChange, suggestions }: { value: string[]; onChange: (v: string[]) => void; suggestions: string[] }) {
  const [draft, setDraft] = useState('');
  const add = (raw: string) => {
    const l = raw.trim().replace(/[,;]/g, '').slice(0, 30);
    if (!l || value.some((x) => x.toLowerCase() === l.toLowerCase()) || value.length >= 8) { setDraft(''); return; }
    onChange([...value, l]); setDraft('');
  };
  const free = suggestions.filter((s) => !value.some((v) => v.toLowerCase() === s.toLowerCase())).slice(0, 8);
  return (
    <div className="stack gap-xs">
      <div className="label-input">
        {value.map((l) => (
          <span key={l} className="tag task-label">{l}
            <button type="button" className="tag-x" aria-label={`Schlagwort ${l} entfernen`} onClick={() => onChange(value.filter((x) => x !== l))}><Icon name="close" size={12} /></button>
          </span>
        ))}
        <input className="label-draft" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Schlagwort hinzufügen"
          placeholder={value.length ? '' : 'z. B. Backup, Patchday …'} list="task-label-list"
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(draft); } if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1)); }}
          onBlur={() => draft && add(draft)} />
        <datalist id="task-label-list">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
      </div>
      {free.length ? <div className="row wrap gap-xs">{free.map((s) => <button key={s} type="button" className="chip-btn small" onClick={() => add(s)}>+ {s}</button>)}</div> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- Felder (Anlegen und Seitenleiste) */
export function HostsPicker({ id, value, hosts, onChange, disabled, known }: { id: string; value: string[]; hosts: HostItem[]; onChange: (v: string[]) => void; disabled?: boolean; known?: TaskLink[] }) {
  return <MultiPick id={id} value={value} options={hosts.map((h) => ({ id: h.id, label: h.hostname, hint: h.ip }))} icon="server" what="Server"
    onChange={onChange} disabled={disabled} known={known} />;
}
export function MonitorsPicker({ id, value, monitors, onChange, disabled, known }: { id: string; value: string[]; monitors: MonitorListItem[]; onChange: (v: string[]) => void; disabled?: boolean; known?: TaskLink[] }) {
  return <MultiPick id={id} value={value} options={monitors.map((m) => ({ id: m.id, label: m.name }))} icon="activity" what="Monitor"
    onChange={onChange} disabled={disabled} known={known} />;
}
/** Server- und Monitor-Schildchen auf Karten: die ersten zwei, dann „+n“ */
function LinkTags({ list, icon }: { list: TaskLink[]; icon: string }) {
  if (!list.length) return null;
  const shown = list.slice(0, 2);
  return <>{shown.map((x) => <span key={x.id} className="tag task-ref"><Icon name={icon} size={12} /> {x.name}</span>)}
    {list.length > 2 ? <span className="tag task-ref" title={list.slice(2).map((x) => x.name).join(', ')}>+{list.length - 2}</span> : null}</>;
}

/* ---------------------------------------------------------------- Anlegen */
const EMPTY: TaskInput = { title: '', description: '', status: 'open', priority: 'normal', assignee_subs: [], due_date: null, host_ids: [], monitor_ids: [], labels: [], ticket: '', project_id: null, start_date: null };

function NewTaskDialog({ preset, meta, onClose, onSaved }: { preset: Partial<TaskInput> | null; meta: Meta | null; onClose: () => void; onSaved: (t: TaskItem) => void }) {
  const { me } = useAuth();
  const [t, setT] = useState<TaskInput>(EMPTY);
  const [checklist, setChecklist] = useState('');
  const ctx = useSites('aufgaben');
  const first = defaultTarget(ctx);
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { if (preset) { setT({ ...EMPTY, ...preset, site_id: ctx.targets.some((s) => s.id === preset.site_id) ? preset.site_id : first }); setChecklist(''); setError(null); } }, [preset, first, ctx.targets, setError]);
  if (!preset) return null;
  const set = <K extends keyof TaskInput>(k: K, v: TaskInput[K]) => setT((x) => ({ ...x, [k]: v }));
  const local = metaAt(meta, t.site_id);
  // Andere Dienststelle: Bezüge der bisherigen passen dort nicht
  const setSite = (id: string) => setT((x) => ({ ...x, site_id: id, host_ids: [], monitor_ids: [], project_id: null,
    assignee_subs: x.assignee_subs.filter((s) => meta?.people.some((p) => p.sub === s && p.sites.includes(id))) }));
  const submit = () => save(async () => {
    const items = checklist.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 30);
    const created = await api.post<TaskItem>('/api/tasks', { ...t, checklist: items });
    onSaved(created);
  }, 'Aufgabe angelegt');
  return (
    <Dialog open title="Neue Aufgabe" onClose={onClose}
      actions={<><span className="grow" /><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !t.title.trim()} onClick={() => void submit()}>Anlegen</button></>}>
      <ErrorBanner error={error} />
      <div className="field"><label htmlFor="t-title">Was ist zu tun? <span className="req">*</span></label>
        <input id="t-title" className="input" value={t.title} maxLength={200} autoFocus onChange={(e) => set('title', e.target.value)}
          placeholder="z. B. Zertifikat für intranet.example.local erneuern"
          onKeyDown={(e) => { if (e.key === 'Enter' && t.title.trim() && !busy) void submit(); }} /></div>
      <SiteSelect page="aufgaben" id="t-site" value={t.site_id ?? ''} onChange={setSite} />
      <div className="form-grid two">
        <div className="field"><label htmlFor="t-assignee">Zuständig</label>
          <PeoplePicker id="t-assignee" value={t.assignee_subs} people={local.people} me={me.sub} known={meta?.people} onChange={(v) => set('assignee_subs', v)} /></div>
        <div className="field"><label htmlFor="t-project">Projekt</label>
          <ProjectSelect id="t-project" value={t.project_id ?? null} projects={local.projects} onChange={(v) => set('project_id', v)} /></div>
        <div className="field"><label htmlFor="t-start">Start</label>
          <input id="t-start" className="input" type="date" value={t.start_date ?? ''} max={t.due_date ?? undefined} onChange={(e) => set('start_date', e.target.value || null)} /></div>
        <div className="field"><label htmlFor="t-due">Fällig am</label>
          <input id="t-due" className="input" type="date" value={t.due_date ?? ''} min={t.start_date ?? undefined} onChange={(e) => set('due_date', e.target.value || null)} /></div>
        <div className="field"><label htmlFor="t-status">Spalte</label>
          {meta?.columns.length
            ? <ColumnSelect id="t-status" value={t.column_id ?? meta.columns.find((c) => c.status === t.status)?.id ?? null} columns={meta.columns}
                onChange={(v) => setT((x) => ({ ...x, column_id: v, status: meta.columns.find((c) => c.id === v)?.status ?? x.status }))} />
            : <select id="t-status" className="select" value={t.status} onChange={(e) => set('status', e.target.value as TaskStatus)}>
              {STATUS_ORDER.map((s) => <option key={s} value={s}>{TASK_STATUS[s].label}</option>)}</select>}</div>
        <div className="field"><label htmlFor="t-prio">Priorität</label>
          <select id="t-prio" className="select" value={t.priority} onChange={(e) => set('priority', e.target.value as TaskPriority)}>
            {(['urgent', 'high', 'normal', 'low'] as TaskPriority[]).map((p) => <option key={p} value={p}>{TASK_PRIORITY[p].label}</option>)}</select></div>
      </div>
      <div className="field"><label htmlFor="t-desc">Beschreibung</label>
        <textarea id="t-desc" className="textarea" rows={4} value={t.description} onChange={(e) => set('description', e.target.value)}
          placeholder="Hintergrund, Links, was „fertig“ heißt …" /></div>
      <div className="field"><label htmlFor="t-check">Checkliste</label>
        <textarea id="t-check" className="textarea" rows={3} value={checklist} onChange={(e) => setChecklist(e.target.value)} placeholder={'Ein Schritt pro Zeile\nz. B. CSR erzeugen\nZertifikat einspielen'} /></div>
      <details className="task-more" open={!!(t.host_ids.length || t.monitor_ids.length || t.labels.length || t.ticket)}>
        <summary>Server, Monitore, Schlagworte, Ticket</summary>
        <div className="form-grid two">
          <div className="field"><label htmlFor="t-host">Server</label><HostsPicker id="t-host" value={t.host_ids} hosts={local.hosts} known={meta?.hosts.map((h) => ({ id: h.id, name: h.hostname }))} onChange={(v) => set('host_ids', v)} /></div>
          <div className="field"><label htmlFor="t-mon">Monitore</label><MonitorsPicker id="t-mon" value={t.monitor_ids} monitors={local.monitors} known={meta?.monitors} onChange={(v) => set('monitor_ids', v)} /></div>
          <div className="field"><label htmlFor="t-ticket">Ticket im Service-Portal</label>
            <input id="t-ticket" className="input mono" value={t.ticket} maxLength={60} onChange={(e) => set('ticket', e.target.value)} placeholder="z. B. SR-2026-0142" /></div>
        </div>
        <div className="field"><label>Schlagworte</label><LabelInput value={t.labels} onChange={(v) => set('labels', v)} suggestions={meta?.labels ?? []} /></div>
      </details>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Detail */
type Entry = { kind: 'comment'; at: string; c: TaskComment } | { kind: 'activity'; at: string; a: TaskActivity };

function activityText(a: TaskActivity): ReactNode {
  if (a.field === 'created') return <>hat die Aufgabe angelegt</>;
  if (a.field === 'description') return <>hat die Beschreibung geändert</>;
  const f = FIELD_LABEL[a.field] ?? a.field;
  const v = (x: string) => (a.field === 'due_date' || a.field === 'start_date' ? fmtDate(x) : x);
  if (!a.old_value) return <>hat {f} auf <strong>{v(a.new_value)}</strong> gesetzt</>;
  if (!a.new_value) return <>hat {f} entfernt (<s>{v(a.old_value)}</s>)</>;
  return <>hat {f} von <s>{v(a.old_value)}</s> auf <strong>{v(a.new_value)}</strong> geändert</>;
}

function TaskDialog({ id, meta, onClose, onChanged }: { id: string | null; meta: Meta | null; onClose: () => void; onChanged: () => void }) {
  const { me } = useAuth();
  const ctx = useSites('aufgaben');
  const snack = useSnackbar();
  const detail = useApi(() => (id ? api.get<TaskDetail>(`/api/tasks/${id}`) : Promise.resolve(null)), [id]);
  const t = detail.data;
  const canEdit = !t || ctx.canEdit(t.site_id);
  const local = metaAt(meta, t?.site_id);
  const [edit, setEdit] = useState(false);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [comment, setComment] = useState('');
  const [newItem, setNewItem] = useState('');
  const [showActivity, setShowActivity] = useState(true);
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { setEdit(false); setComment(''); setNewItem(''); setError(null); }, [id, setError]);
  if (!id) return null;

  const input = (x: TaskDetail): TaskInput & { version: number } => ({
    title: x.title, description: x.description, status: x.status, priority: x.priority, assignee_subs: x.assignees.map((p) => p.sub), due_date: x.due_date,
    host_ids: x.host_ids, monitor_ids: x.monitor_ids, labels: x.labels, ticket: x.ticket, column_id: x.column_id, project_id: x.project_id, start_date: x.start_date, version: x.version,
  });
  const update = (patch: Partial<TaskInput>, msg = 'Gespeichert', win?: Win) => t && save(async () => {
    await api.put(`/api/tasks/${t.id}`, { ...input(t), ...patch });
    detail.reload(); onChanged();
  }, msg, undefined, win);
  const changeSite = (id: string) => {
    const to = ctx.targets.find((s) => s.id === id);
    if (!t || !to || id === t.site_id) return;
    const stay = t.assignees.filter((a) => meta?.people.some((p) => p.sub === a.sub && p.sites.includes(id)));
    const lost = [t.hosts.length ? 'Server' : '', t.monitors.length ? 'Monitore' : '', t.project_id ? 'Projekt' : '', stay.length < t.assignees.length ? 'Zuständigkeit' : ''].filter(Boolean);
    if (!window.confirm(`Aufgabe #${t.number} mit Kommentaren und Verlauf an „${to.name}“ übergeben?${lost.length ? ` Nicht übernommen: ${lost.join(', ')}.` : ''}`)) return;
    void update({ site_id: id, host_ids: [], monitor_ids: [], project_id: null, assignee_subs: stay.map((a) => a.sub) }, `Übergeben an ${to.name}`);
  };
  const sendComment = () => t && comment.trim() && save(async () => {
    await api.post(`/api/tasks/${t.id}/comments`, { body: comment });
    setComment(''); detail.reload(); onChanged();
  }, 'Kommentar gespeichert');
  const toggle = async (itemId: string, done: boolean) => {
    if (!t) return;
    detail.setData({ ...t, checklist: t.checklist.map((c) => (c.id === itemId ? { ...c, done, done_by: done ? me.name : '' } : c)) });
    try { await api.put(`/api/tasks/${t.id}/checklist/${itemId}`, { done }); onChanged(); } catch (e) { setError(e); detail.reload(); }
  };
  const addItem = () => t && newItem.trim() && save(async () => {
    await api.post(`/api/tasks/${t.id}/checklist`, { text: newItem }); setNewItem(''); detail.reload(); onChanged();
  }, 'Punkt ergänzt');
  const removeItem = async (itemId: string) => {
    if (!t) return;
    try { await api.del(`/api/tasks/${t.id}/checklist/${itemId}`); detail.reload(); onChanged(); } catch (e) { setError(e); }
  };
  const remove = async () => {
    if (!t || !window.confirm(`Aufgabe #${t.number} „${t.title}“ mit Kommentaren und Verlauf löschen? Im Protokoll bleibt die Löschung sichtbar.`)) return;
    try { await api.del(`/api/tasks/${t.id}`); snack('Aufgabe gelöscht'); onChanged(); onClose(); } catch (e) { setError(e); }
  };

  const entries: Entry[] = t ? [
    ...t.comments.map((c): Entry => ({ kind: 'comment', at: c.created_at, c })),
    ...(showActivity ? t.activity.map((a): Entry => ({ kind: 'activity', at: a.created_at, a })) : []),
  ].sort((a, b) => a.at.localeCompare(b.at)) : [];
  const done = t?.checklist.filter((c) => c.done).length ?? 0;

  return (
    <Dialog open wide title={t ? `#${t.number} · ${meta?.columns.find((c) => c.id === t.column_id)?.name ?? TASK_STATUS[t.status].label}` : 'Aufgabe'} onClose={onClose} closeOnBackdrop={!edit && !comment}
      actions={<>
        {t && canEdit ? <button className="btn text" onClick={() => void remove()}><Icon name="delete" size={20} /> Löschen</button> : null}
        <span className="grow" />
        {edit ? <>
          <button className="btn text" onClick={() => setEdit(false)}>Abbrechen</button>
          <button className="btn filled" disabled={busy || !title.trim()} onClick={() => void update({ title, description: desc })?.then((ok) => ok && setEdit(false))}>Speichern</button>
        </> : <>
          {t && canEdit && t.status !== 'done' ? <button className="btn tonal" disabled={busy} onClick={() => void update({ status: 'done', column_id: null }, 'Als erledigt markiert', { title: 'Erledigt', sub: `#${t.number} ${t.title}` })}><Icon name="check" size={20} /> Erledigt</button> : null}
          <button className="btn text" onClick={onClose}>Schließen</button>
        </>}
      </>}>
      {canEdit ? null : <ReadOnlyNote />}
      <ErrorBanner error={error ?? detail.error} />
      {!t ? <ListSkeleton rows={3} /> : (
        <div className="task-detail">
          <div className="stack task-main">
            {edit ? (
              <>
                <div className="field"><label htmlFor="e-title">Titel</label>
                  <input id="e-title" className="input" value={title} maxLength={200} autoFocus onChange={(e) => setTitle(e.target.value)} /></div>
                <div className="field"><label htmlFor="e-desc">Beschreibung</label>
                  <textarea id="e-desc" className="textarea" rows={8} value={desc} onChange={(e) => setDesc(e.target.value)} /></div>
              </>
            ) : (
              <>
                <div className="row between task-title-row">
                  <h3 className="headline-s mt-0 mb-0 task-title">{t.title}</h3>
                  {canEdit ? <button className="icon-btn" aria-label="Titel und Beschreibung bearbeiten" title="Bearbeiten" onClick={() => { setTitle(t.title); setDesc(t.description); setEdit(true); }}><Icon name="edit" size={20} /></button> : null}
                </div>
                <div className="row wrap">
                  <PrioMark p={t.priority} /><DueChip due={t.due_date} status={t.status} />
                  {t.labels.map((l) => <span key={l} className="tag task-label">{l}</span>)}
                </div>
                {t.description
                  ? <div className="body-m pre task-desc"><Linkified text={t.description} /></div>
                  : canEdit ? <button className="btn text small task-add-desc" onClick={() => { setTitle(t.title); setDesc(''); setEdit(true); }}><Icon name="add" size={18} /> Beschreibung hinzufügen</button> : null}
              </>
            )}

            <section className="stack gap-xs" aria-label="Checkliste"><fieldset className="bare" disabled={!canEdit}>
              <div className="row between"><strong>Checkliste</strong>{t.checklist.length ? <span className="body-s muted">{done} von {t.checklist.length} erledigt</span> : null}</div>
              {t.checklist.length ? <div className={`meter task-meter w${Math.round((done / t.checklist.length) * 20) * 5}`}><span /></div> : null}
              <ul className="task-checklist">
                {t.checklist.map((c) => (
                  <li key={c.id} className={c.done ? 'done' : ''}>
                    <label><input type="checkbox" checked={c.done} onChange={(e) => void toggle(c.id, e.target.checked)} /> <span>{c.text}</span></label>
                    {c.done && c.done_by ? <span className="body-s muted">{c.done_by}</span> : null}
                    <button className="icon-btn small" aria-label={`Punkt „${c.text}“ entfernen`} onClick={() => void removeItem(c.id)}><Icon name="close" size={16} /></button>
                  </li>
                ))}
              </ul>
              <div className="row task-add-item">
                <input className="input" value={newItem} maxLength={300} onChange={(e) => setNewItem(e.target.value)} placeholder="Schritt hinzufügen …" aria-label="Schritt hinzufügen"
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addItem(); } }} />
                <button className="btn tonal small" disabled={!newItem.trim() || busy} onClick={() => void addItem()}><Icon name="add" size={18} /> Hinzufügen</button>
              </div>
            </fieldset></section>

            <section className="stack gap-xs" aria-label="Kommentare und Verlauf">
              <div className="row between"><strong>Kommentare {t.comments.length ? `(${t.comments.length})` : ''}</strong>
                <label className="row body-s muted task-toggle"><input type="checkbox" checked={showActivity} onChange={(e) => setShowActivity(e.target.checked)} /> Änderungen zeigen</label></div>
              <ol className="task-timeline">
                {entries.map((e) => e.kind === 'comment' ? (
                  <li key={`c${e.c.id}`} className="task-comment">
                    <Avatar name={e.c.author_name} small />
                    <div className="task-bubble">
                      <div className="body-s"><strong>{e.c.author_name}</strong> <span className="muted" title={fmtDateTime(e.c.created_at)}>{fmtRelative(e.c.created_at)}</span></div>
                      <div className="body-m pre"><Linkified text={e.c.body} /></div>
                    </div>
                  </li>
                ) : (
                  <li key={`a${e.a.id}`} className="task-activity body-s muted">
                    <Icon name="history" size={14} /><span><strong>{e.a.actor_name}</strong> {activityText(e.a)} · <span title={fmtDateTime(e.a.created_at)}>{fmtRelative(e.a.created_at)}</span></span>
                  </li>
                ))}
              </ol>
              {canEdit ? <><div className="field mb-0">
                <textarea className="textarea" rows={2} value={comment} maxLength={5000} onChange={(e) => setComment(e.target.value)} aria-label="Kommentar schreiben"
                  placeholder="Kommentar schreiben … (Strg+Enter zum Senden)" onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void sendComment(); }} />
              </div>
              <div className="row"><span className="grow" /><button className="btn filled small" disabled={!comment.trim() || busy} onClick={() => void sendComment()}><Icon name="send" size={18} /> Kommentieren</button></div></> : null}
            </section>
          </div>

          <aside className="task-side stack" aria-label="Eigenschaften"><fieldset className="bare" disabled={!canEdit}>
            {canEdit && ctx.targets.length > 1 ? <SiteSelect page="aufgaben" id="s-site" value={t.site_id} onChange={changeSite} />
              : ctx.sites.length > 1 ? <div className="body-m"><Icon name="map_pin" size={16} /> {t.site_name}</div> : null}
            <div className="field"><label htmlFor="s-status">Spalte</label>
              {meta?.columns.length
                ? <ColumnSelect id="s-status" value={t.column_id} columns={meta.columns} disabled={busy}
                    onChange={(v) => void update({ column_id: v, status: meta.columns.find((c) => c.id === v)?.status ?? t.status }, 'Verschoben')} />
                : <select id="s-status" className="select" value={t.status} disabled={busy} onChange={(e) => void update({ status: e.target.value as TaskStatus }, 'Status geändert')}>
                  {STATUS_ORDER.map((s) => <option key={s} value={s}>{TASK_STATUS[s].label}</option>)}</select>}</div>
            <div className="field"><label htmlFor="s-assignee">Zuständig</label>
              <PeoplePicker id="s-assignee" value={t.assignees.map((a) => a.sub)} people={local.people} me={me.sub} known={t.assignees} disabled={busy || !canEdit}
                onChange={(v) => void update({ assignee_subs: v }, v.length > t.assignees.length ? 'Zugewiesen' : 'Zuständigkeit entfernt')} />
              {canEdit && !t.assignees.some((a) => a.sub === me.sub) && t.assignees.length < MAX_LINKS && local.people.some((p) => p.sub === me.sub)
                ? <button className="btn text small task-take" disabled={busy} onClick={() => void update({ assignee_subs: [...t.assignees.map((a) => a.sub), me.sub] }, 'Du bist jetzt zuständig')}>{t.assignees.length ? 'Mich auch eintragen' : 'Ich übernehme'}</button> : null}</div>
            <div className="field"><label htmlFor="s-prio">Priorität</label>
              <select id="s-prio" className="select" value={t.priority} disabled={busy} onChange={(e) => void update({ priority: e.target.value as TaskPriority })}>
                {(['urgent', 'high', 'normal', 'low'] as TaskPriority[]).map((p) => <option key={p} value={p}>{TASK_PRIORITY[p].label}</option>)}</select></div>
            <div className="field"><label htmlFor="s-project">Projekt</label>
              <ProjectSelect id="s-project" value={t.project_id} projects={local.projects} onChange={(v) => void update({ project_id: v }, v ? 'Projekt zugeordnet' : 'Projekt entfernt')} /></div>
            <div className="form-grid two task-dates">
              <div className="field"><label htmlFor="s-start">Start</label>
                <input id="s-start" className="input" type="date" value={t.start_date ?? ''} max={t.due_date ?? undefined} disabled={busy} onChange={(e) => void update({ start_date: e.target.value || null })} /></div>
              <div className="field"><label htmlFor="s-due">Fällig am</label>
                <input id="s-due" className="input" type="date" value={t.due_date ?? ''} min={t.start_date ?? undefined} disabled={busy} onChange={(e) => void update({ due_date: e.target.value || null })} /></div>
            </div>
            <div className="field"><label htmlFor="s-host">Server</label>
              <HostsPicker id="s-host" value={t.host_ids} hosts={local.hosts} known={t.hosts} disabled={busy || !canEdit} onChange={(v) => void update({ host_ids: v })} />
              {t.hosts.length ? <div className="task-link-list body-s">{t.hosts.map((h) => (
                <Link key={h.id} to={`/aufgaben/liste?host=${h.id}`} onClick={onClose}>Alle Aufgaben zu {h.name}</Link>))}</div> : null}</div>
            <div className="field"><label htmlFor="s-mon">Monitore</label>
              <MonitorsPicker id="s-mon" value={t.monitor_ids} monitors={local.monitors} known={t.monitors} disabled={busy || !canEdit} onChange={(v) => void update({ monitor_ids: v })} />
              {t.monitors.length ? <div className="task-link-list body-s">{t.monitors.map((m) => (
                <Link key={m.id} to={`/monitore/${m.id}`}>Monitor „{m.name}“ öffnen</Link>))}</div> : null}</div>
            <div className="field"><label htmlFor="s-ticket">Ticket</label>
              <input id="s-ticket" className="input mono" defaultValue={t.ticket} key={`${t.id}-${t.version}`} maxLength={60} placeholder="SR-…"
                onBlur={(e) => { if (e.target.value.trim() !== t.ticket) void update({ ticket: e.target.value.trim() }); }} /></div>
            <div className="field"><label>Schlagworte</label>
              <LabelInput value={t.labels} suggestions={meta?.labels ?? []} onChange={(v) => void update({ labels: v })} /></div>
            <dl className="kv body-s task-meta">
              <dt>Angelegt</dt><dd>{fmtDateTime(t.created_at)}<br />von {t.created_by}</dd>
              {t.recurrence_id ? <><dt>Wiederkehrend</dt><dd><Link to="/aufgaben/wiederkehrend"><Icon name="repeat" size={14} /> {t.recurrence_title}</Link></dd></> : null}
              <dt>Geändert</dt><dd>{fmtRelative(t.updated_at)} von {t.updated_by}</dd>
              {t.done_at ? <><dt>Erledigt</dt><dd>{fmtDateTime(t.done_at)}</dd></> : null}
            </dl>
          </fieldset></aside>
        </div>
      )}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Karte */
function TaskCard({ t, flip, glow, absent, onOpen, dragging, onDragStart, onDragEnd, onDragOver, dropBefore }: {
  t: TaskItem; flip: string; glow: boolean; absent: Absence[]; onOpen: () => void; dragging: boolean; dropBefore: boolean;
  onDragStart: () => void; onDragEnd: () => void; onDragOver: (e: React.DragEvent<HTMLElement>) => void;
}) {
  const ctx = useSites('aufgaben');
  const canEdit = ctx.canEdit(t.site_id);
  return (
    <article className={`task-card prio-${t.priority} ${dragging ? 'dragging' : ''} ${dropBefore ? 'drop-before' : ''} ${t.status === 'done' ? 'is-done' : ''} ${glow ? 'just-done' : ''}`}
      data-flip={flip} draggable={canEdit} onDragStart={(e) => { grabbed(e); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id); onDragStart(); }} onDragEnd={onDragEnd} onDragOver={onDragOver}>
      <button type="button" className="task-card-btn" onClick={onOpen} aria-label={`#${t.number} ${t.title} öffnen`}>
        <div className="task-card-top"><span className="task-no">#{t.number}{t.recurrence_id ? <span className="task-rec" title={`Wiederkehrend: ${t.recurrence_title ?? ''}`}><Icon name="repeat" size={12} /></span> : null}</span><PrioMark p={t.priority} /></div>
        <div className="task-card-title">{t.title}</div>
        {ctx.showSite ? <div className="body-s muted">{t.site_name}</div> : null}
        {t.labels.length || t.hosts.length || t.monitors.length || t.project_name ? (
          <div className="task-card-tags">
            <ProjectChip name={t.project_name} color={t.project_color} />
            <LinkTags list={t.hosts} icon="server" />
            <LinkTags list={t.monitors} icon="activity" />
            {t.labels.map((l) => <span key={l} className="tag task-label">{l}</span>)}
          </div>
        ) : null}
        <div className="task-card-foot">
          <DueChip due={t.due_date} status={t.status} />
          {t.checklist_total ? <span className={`task-count ${t.checklist_done === t.checklist_total ? 'all' : ''}`} title="Checkliste"><Icon name="list_check" size={14} /> {t.checklist_done}/{t.checklist_total}</span> : null}
          {t.comments ? <span className="task-count" title="Kommentare"><Icon name="chat" size={14} /> {t.comments}</span> : null}
          <span className="grow" />
          <Avatars people={t.assignees} absent={absent} />
        </div>
        <AbsenceHints list={absent} />
      </button>
    </article>
  );
}

/* ---------------------------------------------------------------- Board (Kanban) */
export type LaneMode = 'none' | 'assignee' | 'priority' | 'host' | 'project';
const LANE_LABEL: Record<LaneMode, string> = { none: 'Keine Bahnen', project: 'Bahnen nach Projekt', assignee: 'Bahnen nach Zuständigen', priority: 'Bahnen nach Priorität', host: 'Bahnen nach Server' };
/** Was das Ablegen in einer Bahn an der Aufgabe setzt */
type LanePatch = { assignee_sub?: string | null; assignee_from?: string; priority?: TaskPriority; host_id?: string | null; project_id?: string | null };
interface Lane { key: string; label: string; site?: string; icon: string; patch: LanePatch; match: (t: TaskItem) => boolean }

/** Bahnen (Swimlanes) für die gewählte Gruppierung – leere Bahnen nur, wo sie als Ablageziel sinnvoll sind */
export function buildLanes(mode: LaneMode, tasks: TaskItem[], people: TaskPerson[], meSub: string, hosts: { id: string; hostname: string; site_id?: string }[], projects: TaskProject[] = []): Lane[] {
  if (mode === 'none') return [{ key: '', label: '', icon: '', patch: {}, match: () => true }];
  if (mode === 'project') {
    return [
      ...projects.map((p): Lane => ({ key: p.id, label: p.name, site: p.site_id, icon: 'flag', patch: { project_id: p.id }, match: (t) => t.project_id === p.id })),
      { key: '-', label: 'Ohne Projekt', icon: 'flag', patch: { project_id: null }, match: (t) => !t.project_id },
    ];
  }
  if (mode === 'priority') {
    return (['urgent', 'high', 'normal', 'low'] as TaskPriority[]).map((p) => ({
      key: p, label: TASK_PRIORITY[p].label, icon: p === 'low' ? 'arrow_down' : p === 'normal' ? 'flag' : 'arrow_up', patch: { priority: p }, match: (t) => t.priority === p }));
  }
  if (mode === 'assignee') {
    // Eine Aufgabe mit mehreren Zuständigen steht in der Bahn jeder Person
    const assigned = new Map(tasks.flatMap((t) => t.assignees.map((a) => [a.sub, a] as const)));
    const subs = new Set(assigned.keys());
    subs.add(meSub);
    const known = people.filter((p) => subs.has(p.sub));
    // Zuständige, die (noch) nicht in der Personenliste stehen, trotzdem zeigen
    const extra = [...assigned.values()].filter((a) => !known.some((p) => p.sub === a.sub));
    const list = [...known, ...extra].sort((a, b) => (a.sub === meSub ? -1 : b.sub === meSub ? 1 : a.name.localeCompare(b.name, 'de')));
    return [
      ...list.map((p): Lane => ({ key: p.sub, label: p.sub === meSub ? `${p.name} (ich)` : p.name, icon: 'person', patch: { assignee_sub: p.sub }, match: (t) => t.assignees.some((a) => a.sub === p.sub) })),
      { key: '-', label: 'Ohne Zuständige', icon: 'user_x', patch: { assignee_sub: null }, match: (t) => !t.assignees.length },
    ];
  }
  const ids = [...new Set(tasks.map((t) => t.host_id).filter((x): x is string => !!x))];
  const name = (id: string) => hosts.find((h) => h.id === id)?.hostname ?? tasks.find((t) => t.host_id === id)?.host_name ?? 'Server';
  return [
    ...ids.sort((a, b) => name(a).localeCompare(name(b), 'de')).map((id): Lane => ({ key: id, label: name(id), site: hosts.find((h) => h.id === id)?.site_id, icon: 'server', patch: { host_id: id }, match: (t) => t.host_id === id })),
    { key: '-', label: 'Ohne Server', icon: 'server', patch: { host_id: null }, match: (t) => !t.host_id },
  ];
}

/** WIP-Stand einer Spalte: unter, am oder über dem Limit */
export function wipState(count: number, limit: number | null): 'none' | 'ok' | 'full' | 'over' {
  if (!limit) return 'none';
  return count > limit ? 'over' : count === limit ? 'full' : 'ok';
}

function QuickAdd({ column, patch, laneLabel, laneSite, onAdded }: { column: TaskColumn; patch: LanePatch; laneLabel: string; laneSite?: string; onAdded: () => void }) {
  const ctx = useSites('aufgaben');
  const [picked, setPicked] = useState('');
  const site = laneSite ?? (ctx.targets.some((s) => s.id === picked) ? picked : defaultTarget(ctx));
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const { busy, error, save } = useSaver();
  const submit = () => title.trim() && save(async () => { await api.post('/api/tasks', { title, column_id: column.id, priority: patch.priority, project_id: patch.project_id,
    assignee_subs: patch.assignee_sub ? [patch.assignee_sub] : [], host_ids: patch.host_id ? [patch.host_id] : [], site_id: site }); setTitle(''); onAdded(); }, 'Aufgabe angelegt');
  if (laneSite ? !ctx.canEdit(laneSite) : !ctx.canCreate) return null;
  if (!open) return <button className="btn text small task-quick" onClick={() => setOpen(true)} aria-label={`Aufgabe in „${column.name}“${laneLabel ? ` für ${laneLabel}` : ''} anlegen`}><Icon name="add" size={18} /> Aufgabe</button>;
  return (
    <div className="task-quick-form stack gap-xs">
      <ErrorBanner error={error} />
      <textarea className="textarea" rows={2} autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Titel … (Enter speichert)"
        aria-label={`Neue Aufgabe in „${column.name}“`}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); } if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }} />
      {!laneSite && !ctx.site && ctx.targets.length > 1 ? (
        <select className="select" aria-label="Dienststelle" value={site} onChange={(e) => setPicked(e.target.value)}>
          {ctx.targets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      ) : null}
      <div className="row"><button className="btn filled small" disabled={busy || !title.trim()} onClick={() => void submit()}>Anlegen</button>
        <button className="btn text small" onClick={() => { setOpen(false); setTitle(''); }}>Abbrechen</button></div>
    </div>
  );
}

const COLLAPSED_KEY = 'wb.tasks.collapsed';
function useCollapsed() {
  const [set, setSet] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]') as string[]); } catch { return new Set(); } });
  const toggle = (id: string) => setSet((x) => {
    const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id);
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...n])); return n;
  });
  return [set, toggle] as const;
}

function Board({ tasks, all, entries, columns, lanes, onOpen, onMoved, onReload }: {
  entries: CalEntry[] | null;
  tasks: TaskItem[]; all: TaskItem[]; columns: TaskColumn[]; lanes: Lane[];
  onOpen: (id: string) => void; onMoved: (list: TaskItem[]) => void; onReload: () => void;
}) {
  const snack = useSnackbar();
  /** gezogene Karte und die Bahn, aus der sie kommt (bei mehreren Zuständigen steht sie in mehreren) */
  const [drag, setDrag] = useState<{ id: string; lane: string } | null>(null);
  const [drop, setDrop] = useState<{ col: string; lane: string; before: string | null } | null>(null);
  /** eben auf „Erledigt“ gezogen: die Karte leuchtet einmal auf */
  const [justDone, setJustDone] = useState<string | null>(null);
  const [collapsed, toggleCollapsed] = useCollapsed();
  const [foldedLanes, setFoldedLanes] = useState<Set<string>>(new Set());
  const withLanes = lanes.length > 1 || lanes[0]!.key !== '';
  const totals = useMemo(() => Object.fromEntries(columns.map((c) => [c.id, all.filter((t) => t.column_id === c.id).length])), [all, columns]);

  const doMove = async (id: string, fromLane: string | null, col: TaskColumn, lane: Lane, before: string | null) => {
    if (before === id) return;
    const moving = tasks.find((t) => t.id === id);
    if (!moving) return;
    const from = 'assignee_sub' in lane.patch && fromLane !== lane.key ? moving.assignees.find((a) => a.sub === fromLane)?.sub : undefined;
    const patch: LanePatch = from ? { ...lane.patch, assignee_from: from } : lane.match(moving) ? {} : lane.patch;
    if (moving.column_id === col.id && !Object.keys(patch).length) {
      // gleiche Stelle? (vor sich selbst oder vor dem direkten Nachfolger)
      const inCol = tasks.filter((t) => t.column_id === col.id);
      const i = inCol.findIndex((t) => t.id === id);
      if ((before === null && i === inCol.length - 1) || (before !== null && inCol[i + 1]?.id === before)) return;
    }
    const rest = tasks.filter((t) => t.id !== id);
    const person = 'assignee_sub' in patch ? lane : null;
    const moved: TaskItem = {
      ...moving, column_id: col.id, status: col.status, done_at: col.status === 'done' ? moving.done_at ?? new Date().toISOString() : null,
      ...(patch.priority ? { priority: patch.priority } : {}),
      ...(person ? (() => {
        if (!patch.assignee_sub) return { assignees: [] };
        const to = { sub: patch.assignee_sub, name: person.label.replace(/ \(ich\)$/, '') };
        const list = from ? moving.assignees.map((a) => (a.sub === from ? to : a)) : [...moving.assignees, to];
        return { assignees: list.filter((a, i) => list.findIndex((b) => b.sub === a.sub) === i) };
      })() : {}),
      ...('host_id' in patch ? (() => {
        const hid = patch.host_id ?? null;
        const hosts = hid ? [{ id: hid, name: lane.label }, ...moving.hosts.filter((h) => h.id !== hid)] : [];
        return { host_id: hid, host_name: hid ? lane.label : null, hosts, host_ids: hosts.map((h) => h.id) };
      })() : {}),
      ...('project_id' in patch ? { project_id: patch.project_id ?? null, project_name: patch.project_id ? lane.label : null } : {}),
    };
    const idx = before ? rest.findIndex((t) => t.id === before) : -1;
    // ohne „before“: hinter die letzte Karte der Spalte
    const lastInCol = rest.map((t) => t.column_id).lastIndexOf(col.id);
    const colPos = columns.findIndex((c) => c.id === col.id);
    const after = lastInCol >= 0 ? lastInCol + 1 : rest.findIndex((t) => columns.findIndex((c) => c.id === t.column_id) > colPos);
    const at = idx >= 0 ? idx : after >= 0 ? after : rest.length;
    if (col.status === 'done' && moving.status !== 'done') setJustDone(id);
    onMoved([...rest.slice(0, at), moved, ...rest.slice(at)]);
    try {
      await api.post(`/api/tasks/${id}/move`, { column_id: col.id, before, ...patch });
      const parts = [moving.column_id !== col.id ? col.name : '', Object.keys(patch).length ? lane.label : ''].filter(Boolean);
      if (parts.length) snack(`#${moving.number} → ${parts.join(' · ')}`);
      onReload();
    } catch (e) { snack(e instanceof Error ? e.message : 'Verschieben fehlgeschlagen', true); onReload(); }
  };

  const overCard = (col: string, lane: string, list: TaskItem[], i: number) => (e: React.DragEvent<HTMLElement>) => {
    if (!drag) return;
    e.preventDefault(); e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const before = e.clientY < r.top + r.height / 2 ? list[i]!.id : list[i + 1]?.id ?? null;
    if (drop?.col !== col || drop.lane !== lane || drop.before !== before) setDrop({ col, lane, before });
  };

  const template = columns.map((c) => (collapsed.has(c.id) ? '56px' : 'minmax(230px, 1fr)')).join(' ');
  return (
    <Flip className={`kanban ${withLanes ? 'with-lanes' : ''}`} style={{ gridTemplateColumns: template }} role="region" aria-label="Kanban-Board"
      items=".task-card" when={tasks}>
      {columns.map((c) => {
        const n = totals[c.id] ?? 0;
        const wip = wipState(n, c.wip_limit);
        const shown = tasks.filter((t) => t.column_id === c.id).length;
        const isCollapsed = collapsed.has(c.id);
        return (
          <header key={c.id} className={`kanban-head s-${c.status} wip-${wip} ${isCollapsed ? 'collapsed' : ''}`}>
            <button type="button" className="icon-btn small kanban-fold" onClick={() => toggleCollapsed(c.id)} aria-expanded={!isCollapsed}
              aria-label={isCollapsed ? `Spalte „${c.name}“ aufklappen` : `Spalte „${c.name}“ einklappen`} title={isCollapsed ? 'Aufklappen' : 'Einklappen'}>
              <Icon name="expand_more" size={18} /></button>
            <span className={`task-col-dot s-${c.status}`} aria-hidden="true" />
            <h2 className="title-s mt-0 mb-0 kanban-title" title={`${c.name} · Status „${TASK_STATUS[c.status].label}“`}>{c.name}</h2>
            <span className={`count wip-${wip}`} title={c.wip_limit ? `WIP-Limit: höchstens ${c.wip_limit} Karten gleichzeitig${wip === 'over' ? ' – überschritten' : ''}` : `${n} Karten`}
              aria-label={c.wip_limit ? `${n} von höchstens ${c.wip_limit} Karten${wip === 'over' ? ', Limit überschritten' : ''}` : `${n} Karten`}>
              {shown !== n ? `${shown}/` : ''}{n}{c.wip_limit ? ` / max. ${c.wip_limit}` : ''}</span>
          </header>
        );
      })}
      {lanes.map((lane) => {
        const folded = foldedLanes.has(lane.key);
        const laneTasks = tasks.filter(lane.match);
        return (
          <Fragment key={lane.key || 'all'}>
            {withLanes ? (
              <div className="kanban-lane-head">
                <button type="button" className="kanban-lane-btn" aria-expanded={!folded}
                  onClick={() => setFoldedLanes((x) => { const n = new Set(x); if (n.has(lane.key)) n.delete(lane.key); else n.add(lane.key); return n; })}>
                  <Icon name="expand_more" size={18} />
                  {lane.key && lane.patch.assignee_sub ? <Avatar name={lane.label.replace(/ \(ich\)$/, '')} small /> : <Icon name={lane.icon} size={18} />}
                  <strong>{lane.label}</strong><span className="count">{laneTasks.length}</span>
                </button>
              </div>
            ) : null}
            {folded ? null : columns.map((c) => {
              const list = laneTasks.filter((t) => t.column_id === c.id);
              const isCollapsed = collapsed.has(c.id);
              const target = drop?.col === c.id && drop.lane === lane.key;
              const over = wipState(totals[c.id] ?? 0, c.wip_limit) === 'over';
              return (
                <section key={c.id} className={`kanban-cell s-${c.status} ${target ? 'drop-target' : ''} ${isCollapsed ? 'collapsed' : ''} ${over ? 'wip-over' : ''}`}
                  aria-label={`${c.name}${withLanes ? ` · ${lane.label}` : ''}: ${list.length}`}
                  onDragOver={(e) => {
                    if (!drag) return; e.preventDefault();
                    const toEnd = isCollapsed || e.target === e.currentTarget;
                    if (!target || (toEnd && drop?.before !== null)) setDrop({ col: c.id, lane: lane.key, before: toEnd ? null : drop?.before ?? null });
                  }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}
                  onDrop={(e) => {
                    e.preventDefault(); const id = drag?.id ?? e.dataTransfer.getData('text/plain'); const from = drag?.lane ?? null; const tgt = drop; setDrag(null); setDrop(null);
                    if (!id || !tgt) return;
                    dropped(e, `${from ?? ''}:${id}`, `${lane.key}:${id}`);
                    void doMove(id, from, c, lane, tgt.before);
                  }}>
                  {isCollapsed ? (
                    <button type="button" className="kanban-collapsed" onClick={() => toggleCollapsed(c.id)} title={`„${c.name}“ aufklappen`} aria-label={`Spalte „${c.name}“ aufklappen (${list.length} Karten)`}>
                      <span className={`task-col-dot s-${c.status}`} aria-hidden="true" /><span className="kanban-collapsed-name">{c.name}</span>
                      <span className={`count wip-${wipState(totals[c.id] ?? 0, c.wip_limit)}`}>{list.length}</span>
                    </button>
                  ) : (
                    <>
                      <div className="task-col-body">
                        {list.map((t, i) => (
                          <TaskCard key={t.id} t={t} flip={`${lane.key}:${t.id}`} glow={justDone === t.id} absent={cardAbsences(t, entries)} onOpen={() => onOpen(t.id)} dragging={drag?.id === t.id && drag.lane === lane.key}
                            dropBefore={!!drag && target && drop?.before === t.id && drag.id !== t.id}
                            onDragStart={() => setDrag({ id: t.id, lane: lane.key })} onDragEnd={() => { setDrag(null); setDrop(null); }} onDragOver={overCard(c.id, lane.key, list, i)} />
                        ))}
                        {drag && target && drop?.before === null ? <div className="task-drop-end" aria-hidden="true" /> : null}
                        {!list.length && !drag && !withLanes ? <p className="body-s muted task-col-empty">{c.status === 'done' ? 'Erledigtes der letzten 14 Tage erscheint hier.' : 'Keine Aufgaben'}</p> : null}
                      </div>
                      {c.status !== 'done' ? <QuickAdd column={c} patch={lane.patch} laneLabel={lane.label} laneSite={lane.site} onAdded={onReload} /> : null}
                    </>
                  )}
                </section>
              );
            })}
          </Fragment>
        );
      })}
    </Flip>
  );
}

/* ---------------------------------------------------------------- Spalten einstellen (nur Admins) */
type ColDraft = { id: string | null; key: string; name: string; status: TaskStatus; wip: string };

function ColumnsDialog({ open, columns, tasks, onClose, onSaved }: { open: boolean; columns: TaskColumn[]; tasks: TaskItem[]; onClose: () => void; onSaved: () => void }) {
  const [rows, setRows] = useState<ColDraft[]>([]);
  const { busy, error, save, setError } = useSaver();
  useEffect(() => {
    if (open) { setRows(columns.map((c) => ({ id: c.id, key: c.id, name: c.name, status: c.status, wip: c.wip_limit ? String(c.wip_limit) : '' }))); setError(null); }
  }, [open, columns, setError]);
  if (!open) return null;
  const set = (i: number, patch: Partial<ColDraft>) => setRows((x) => x.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const moveRow = (i: number, d: -1 | 1) => setRows((x) => { const n = [...x]; const [r] = n.splice(i, 1); n.splice(i + d, 0, r!); return n; });
  const count = (id: string | null) => (id ? tasks.filter((t) => t.column_id === id).length : 0);
  const removed = columns.filter((c) => !rows.some((r) => r.id === c.id));
  const missing = STATUS_ORDER.filter((s) => !rows.some((r) => r.status === s));
  const names = rows.map((r) => r.name.trim().toLowerCase());
  const dup = names.find((n, i) => n && names.indexOf(n) !== i);
  const badWip = rows.some((r) => r.wip && !/^([1-9]|[1-9]\d)$/.test(r.wip.trim()));
  const invalid = !!missing.length || !!dup || badWip || rows.some((r) => !r.name.trim());
  const submit = () => save(async () => {
    await api.put('/api/tasks/columns', { columns: rows.map((r) => ({ id: r.id, name: r.name.trim(), status: r.status, wip_limit: r.wip.trim() ? Number(r.wip) : null })) });
    onSaved();
  }, 'Spalten gespeichert');
  return (
    <Dialog open wide title="Spalten anpassen" onClose={onClose}
      actions={<>
        <button className="btn text" disabled={rows.length >= 12} onClick={() => setRows((x) => [...x, { id: null, key: `n${Date.now()}`, name: '', status: 'progress', wip: '' }])}>
          <Icon name="add" size={20} /> Spalte hinzufügen</button>
        <span className="grow" /><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || invalid} onClick={() => void submit()}>Speichern</button></>}>
      <ErrorBanner error={error} />
      <p className="body-m muted mt-0">Jede Spalte gehört zu einem Status. Der Status bestimmt, was als offen, in Arbeit, wartend oder erledigt zählt (Startseite, Glocke, Fälligkeiten).
        Das WIP-Limit ist die Höchstzahl gleichzeitiger Karten – darüber färbt sich die Spalte rot, Verschieben bleibt aber möglich.</p>
      <div className="table-wrap">
        <table className="data kanban-cols-table">
          <thead><tr><th>Reihenfolge</th><th>Name</th><th>Status</th><th>WIP-Limit</th><th className="num">Karten</th><th><span className="sr-only">Entfernen</span></th></tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const lastOfStatus = rows.filter((x) => x.status === r.status).length === 1;
              return (
                <tr key={r.key}>
                  <td className="nowrap">
                    <button className="icon-btn small" disabled={i === 0} aria-label={`„${r.name || 'Neue Spalte'}“ nach links`} onClick={() => moveRow(i, -1)}><Icon name="arrow_up" size={18} /></button>
                    <button className="icon-btn small" disabled={i === rows.length - 1} aria-label={`„${r.name || 'Neue Spalte'}“ nach rechts`} onClick={() => moveRow(i, 1)}><Icon name="arrow_down" size={18} /></button>
                  </td>
                  <td><input className="input" value={r.name} maxLength={40} aria-label="Name der Spalte" placeholder="z. B. Review" autoFocus={!r.id && !r.name} onChange={(e) => set(i, { name: e.target.value })} /></td>
                  <td><select className="select" value={r.status} aria-label="Status" onChange={(e) => set(i, { status: e.target.value as TaskStatus })}>
                    {STATUS_ORDER.map((s) => <option key={s} value={s}>{TASK_STATUS[s].label}</option>)}</select></td>
                  <td><input className="input kanban-wip-input" inputMode="numeric" value={r.wip} maxLength={2} placeholder="kein" aria-label="WIP-Limit" onChange={(e) => set(i, { wip: e.target.value.replace(/\D/g, '') })} /></td>
                  <td className="num">{r.id ? count(r.id) : '–'}</td>
                  <td><button className="icon-btn small" disabled={lastOfStatus} title={lastOfStatus ? `Letzte Spalte mit Status „${TASK_STATUS[r.status].label}“` : 'Spalte entfernen'}
                    aria-label={`Spalte „${r.name || 'Neue Spalte'}“ entfernen`} onClick={() => setRows((x) => x.filter((_, k) => k !== i))}><Icon name="delete" size={18} /></button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {missing.length ? <p className="body-s error-text">Jeder Status braucht mindestens eine Spalte – es fehlt: {missing.map((s) => TASK_STATUS[s].label).join(', ')}.</p> : null}
      {dup ? <p className="body-s error-text">Jeder Spaltenname nur einmal.</p> : null}
      {removed.length ? (
        <ul className="body-s muted kanban-moves">
          {removed.map((c) => {
            const to = rows.find((r) => r.status === c.status);
            return <li key={c.id}>„{c.name}“ wird entfernt{count(c.id) ? <> – {count(c.id)} Karte{count(c.id) === 1 ? '' : 'n'} wander{count(c.id) === 1 ? 't' : 'n'} nach „{to?.name || 'Neue Spalte'}“</> : null}.</li>;
          })}
        </ul>
      ) : null}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Liste */
type SortKey = 'due' | 'priority' | 'updated' | 'number';
function TaskList({ tasks, columns, entries, onOpen }: { entries: CalEntry[] | null; tasks: TaskItem[]; columns: TaskColumn[]; onOpen: (id: string) => void }) {
  const { showSite } = useSites('aufgaben');
  const [sort, setSort] = useState<SortKey>('due');
  const list = useMemo(() => [...tasks].sort((a, b) => {
    if (sort === 'number') return b.number - a.number;
    if (sort === 'updated') return b.updated_at.localeCompare(a.updated_at);
    if (sort === 'priority') return TASK_PRIORITY[a.priority].rank - TASK_PRIORITY[b.priority].rank || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999');
    return (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || TASK_PRIORITY[a.priority].rank - TASK_PRIORITY[b.priority].rank;
  }), [tasks, sort]);
  return (
    <>
      <div className="task-list-head"><span className="body-s muted">{list.length} Aufgaben</span>
        <label className="task-sort body-s" htmlFor="task-sort">Sortieren nach</label>
        <select id="task-sort" className="select select-compact" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          <option value="due">Fälligkeit</option><option value="priority">Priorität</option><option value="updated">Zuletzt geändert</option><option value="number">Neueste zuerst</option>
        </select></div>
      <div className="table-wrap">
        <table className="data task-table">
          <thead><tr><th className="num">Nr.</th><th>Aufgabe</th><th>Spalte</th><th>Priorität</th><th>Zuständig</th><th>Fällig</th><th>Bezug</th><th>Geändert</th></tr></thead>
          <Flip as="tbody" items=":scope > tr">
            {list.map((t) => (
              <tr key={t.id} className={`clickable ${t.status === 'done' ? 'row-muted' : ''}`} tabIndex={0} onClick={() => onOpen(t.id)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(t.id); }}>
                <td className="num mono">#{t.number}</td>
                <td><strong>{t.title}</strong>
                  {showSite ? <div className="body-s muted">{t.site_name}</div> : null}
                  <div className="row wrap gap-xs task-row-meta">{t.labels.map((l) => <span key={l} className="tag task-label">{l}</span>)}
                    {t.checklist_total ? <span className="task-count"><Icon name="list_check" size={14} /> {t.checklist_done}/{t.checklist_total}</span> : null}
                    {t.comments ? <span className="task-count"><Icon name="chat" size={14} /> {t.comments}</span> : null}</div></td>
                <td><span className={`chip status ${TASK_STATUS[t.status].tone}`}>{columns.find((c) => c.id === t.column_id)?.name ?? TASK_STATUS[t.status].label}</span></td>
                <td>{t.priority === 'normal' ? <span className="muted">Normal</span> : <PrioMark p={t.priority} />}</td>
                <td><span className="row nowrap"><Avatars people={t.assignees} absent={cardAbsences(t, entries)} /> <span>{namesOf(t.assignees) || <span className="muted">niemand</span>}</span></span>
                  <AbsenceHints list={cardAbsences(t, entries)} /></td>
                <td>{t.due_date ? <DueChip due={t.due_date} status={t.status} /> : <span className="muted">–</span>}</td>
                <td className="body-s">{t.project_name ? <div><ProjectChip name={t.project_name} color={t.project_color} /></div> : null}
                  {t.hosts.map((h) => <div key={h.id} className="row nowrap"><Icon name="server" size={14} /> {h.name}</div>)}
                  {t.monitors.map((m) => <div key={m.id} className="row nowrap"><Icon name="activity" size={14} /> {m.name}</div>)}
                  {t.ticket ? <div className="mono">{t.ticket}</div> : null}
                  {!t.hosts.length && !t.monitors.length && !t.ticket && !t.project_name ? <span className="muted">–</span> : null}</td>
                <td className="body-s nowrap" title={fmtDateTime(t.updated_at)}>{fmtRelative(t.updated_at)}</td>
              </tr>
            ))}
          </Flip>
        </table>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- Seite */
type Quick = '' | 'mine' | 'overdue' | 'none';

const LANE_KEY = 'wb.tasks.lanes';

export default function Tasks({ view = 'board' }: { view?: 'board' | 'list' | 'timeline' | 'recurring' }) {
  const { me } = useAuth();
  const { site, query, showSite, canCreate: canEdit } = useSites('aufgaben');
  const [params, setParams] = useSearchParams();
  const [showDone, setShowDone] = useState(false);
  const { data, error, loading, reload, setData } = useApi(
    () => api.get<TaskItem[]>('/api/tasks', { ...query, done: view === 'board' ? 'recent' : view === 'timeline' || showDone ? 'all' : 'none' }), [view, showDone, site]);
  const meta = useMeta();
  const [q, setQ] = useState('');
  const [quick, setQuick] = useState<Quick>('');
  const [assignee, setAssignee] = useState('');
  const [prio, setPrio] = useState('');
  const [label, setLabel] = useState('');
  const [preset, setPreset] = useState<Partial<TaskInput> | null>(null);
  const [lane, setLane] = useState<LaneMode>(() => { const v = localStorage.getItem(LANE_KEY); return v && v in LANE_LABEL ? v as LaneMode : 'none'; });
  const [colsOpen, setColsOpen] = useState(false);
  const [projectEdit, setProjectEdit] = useState<{ p: TaskProject | null } | null>(null);
  const projectFilter = params.get('project') ?? '';
  const setProjectFilter = (v: string) => { const p = new URLSearchParams(params); if (v) p.set('project', v); else p.delete('project'); setParams(p, { replace: true }); };
  const openId = params.get('id');
  const hostFilter = params.get('host');
  const monitorFilter = params.get('monitor');

  // Deep-Links: ?neu=1&host=…&monitor=… öffnet „Neue Aufgabe“ mit Bezug
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current || params.get('neu') !== '1' || ((hostFilter || monitorFilter) && !meta.data)) return;
    handled.current = true;
    setPreset(presetFor());
    const p = new URLSearchParams(params); p.delete('neu'); setParams(p, { replace: true });
  }, [params, setParams, hostFilter, monitorFilter, meta.data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible' && !openId && !preset) reload(); }, 60_000);
    return () => window.clearInterval(t);
  }, [reload, openId, preset]);

  const presence = usePresenceSwitch();
  const overlay = presence.on && (view === 'board' || view === 'list');
  const cal = useApi(() => (overlay ? loadPresence(todayIso(), addDays(todayIso(), 180), query) : Promise.resolve(null)), [overlay, site]);
  const entries = overlay ? cal.data : null;
  const all = data ?? [];
  const active = all.filter((t) => t.status !== 'done');
  const isMine = (t: TaskItem) => t.assignees.some((a) => a.sub === me.sub);
  const counts = {
    open: active.length,
    mine: active.filter((t) => isMine(t)).length,
    overdue: active.filter((t) => (dueDays(t.due_date) ?? 0) < 0).length,
    none: active.filter((t) => !t.assignees.length).length,
  };
  const list = useMemo(() => {
    const n = q.trim().toLowerCase().replace(/^#/, '');
    return all.filter((t) =>
      (!quick || (quick === 'mine' ? isMine(t) : quick === 'none' ? !t.assignees.length : (dueDays(t.due_date) ?? 0) < 0 && t.status !== 'done'))
      && (!assignee || (assignee === '-' ? !t.assignees.length : t.assignees.some((a) => a.sub === assignee)))
      && (!prio || t.priority === prio)
      && (!label || t.labels.some((l) => l.toLowerCase() === label.toLowerCase()))
      && (!hostFilter || t.host_ids.includes(hostFilter)) && (!monitorFilter || t.monitor_ids.includes(monitorFilter))
      && (!projectFilter || (projectFilter === '-' ? !t.project_id : t.project_id === projectFilter))
      && (!n || String(t.number) === n || [t.title, t.ticket, ...t.assignees.map((a) => a.name), ...t.hosts.map((h) => h.name), ...t.monitors.map((m) => m.name), ...t.labels].some((v) => v.toLowerCase().includes(n))));
  }, [all, q, quick, assignee, prio, label, hostFilter, monitorFilter, projectFilter, me.sub]);

  const setOpen = (id: string | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set('id', id); else p.delete('id');
    setParams(p);
  };
  const clearRef = () => { const p = new URLSearchParams(params); p.delete('host'); p.delete('monitor'); setParams(p); };
  // Auswahllisten passend zur gewählten Dienststelle; bei „Alle“ mit deren Namen, gleiche Projektnamen gibt es mehrfach
  const local = metaAt(meta.data, site || undefined);
  const projectName = (p: TaskProject) => (showSite ? `${p.name} · ${p.site_name}` : p.name);
  const presetFor = (): Partial<TaskInput> => {
    const at = hostFilter ? meta.data?.hosts.find((h) => h.id === hostFilter)?.site_id : monitorFilter ? meta.data?.monitors.find((m) => m.id === monitorFilter)?.site_id : undefined;
    return { assignee_subs: [me.sub], host_ids: hostFilter ? [hostFilter] : [], monitor_ids: monitorFilter ? [monitorFilter] : [], ...(at ? { site_id: at } : {}) };
  };
  const refName = hostFilter ? meta.data?.hosts.find((h) => h.id === hostFilter)?.hostname : monitorFilter ? meta.data?.monitors.find((m) => m.id === monitorFilter)?.name : null;
  const filtered = !!(q || quick || assignee || prio || label || hostFilter || monitorFilter || projectFilter);

  const kpi = (key: Quick, icon: string, tone: string, value: number, text: string) => (
    <button className={`kpi kpi-btn ${tone}`} aria-pressed={quick === key} onClick={() => setQuick((x) => (x === key ? '' : key))}>
      <Icon name={icon} size={28} /><div><div className="value"><CountUp text={value} /></div><div className="label">{text}</div></div>
    </button>
  );

  return (
    <>
      <PageHead title="Aufgaben" sub="Was im Team ansteht – auf dem Kanban-Board ziehen, in der Liste sortieren, auf dem Zeitstrahl planen">
        {canEdit && view !== 'recurring' ? <button className="btn filled" onClick={() => setPreset(presetFor())}><Icon name="add" size={20} /> Neue Aufgabe</button> : null}
      </PageHead>
      <SitePicker page="aufgaben" />
      <nav className="tabs" aria-label="Ansicht">
        <NavLink to={{ pathname: '/aufgaben', search: params.toString() ? `?${params.toString()}` : '' }} end className="tab"><Icon name="category" size={20} /> Board</NavLink>
        <NavLink to={{ pathname: '/aufgaben/liste', search: params.toString() ? `?${params.toString()}` : '' }} className="tab"><Icon name="list" size={20} /> Liste</NavLink>
        <NavLink to={{ pathname: '/aufgaben/zeitstrahl', search: params.toString() ? `?${params.toString()}` : '' }} className="tab"><Icon name="calendar_time" size={20} /> Zeitstrahl</NavLink>
        <NavLink to="/aufgaben/wiederkehrend" className="tab"><Icon name="repeat" size={20} /> Wiederkehrend</NavLink>
      </nav>
      {view === 'recurring' ? <Recurrences meta={meta.data} onOpenTask={setOpen} onCreated={() => { reload(); meta.reload(); }} /> : <>
      <div className="kpi-row task-kpis">
        {kpi('', 'inbox', 'tone-neutral', counts.open, 'offen')}
        {kpi('mine', 'person', 'tone-primary', counts.mine, 'mir zugewiesen')}
        {kpi('overdue', 'alarm', counts.overdue ? 'tone-error' : 'tone-success', counts.overdue, 'überfällig')}
        {kpi('none', 'user_x', counts.none ? 'tone-warning' : 'tone-success', counts.none, 'ohne Zuständige')}
      </div>
      <div className="wb-toolbar task-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Titel, #Nummer, Server, Ticket, Schlagwort …" aria-label="Aufgaben suchen" /></div>
        <select className="select" value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Zuständig">
          <option value="">Alle Zuständigen</option><option value="-">Ohne Zuständige</option>
          {local.people.map((p) => <option key={p.sub} value={p.sub}>{p.name}{p.sub === me.sub ? ' (ich)' : ''}</option>)}</select>
        <select className="select" value={prio} onChange={(e) => setPrio(e.target.value)} aria-label="Priorität">
          <option value="">Alle Prioritäten</option>{(['urgent', 'high', 'normal', 'low'] as TaskPriority[]).map((p) => <option key={p} value={p}>{TASK_PRIORITY[p].label}</option>)}</select>
        {local.projects.length ? (
          <select className="select" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} aria-label="Projekt">
            <option value="">Alle Projekte</option><option value="-">Ohne Projekt</option>
            {local.projects.map((p) => <option key={p.id} value={p.id}>{projectName(p)}</option>)}</select>
        ) : null}
        {meta.data?.labels.length ? (
          <select className="select" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Schlagwort">
            <option value="">Alle Schlagworte</option>{meta.data.labels.map((l) => <option key={l} value={l}>{l}</option>)}</select>
        ) : null}
        {view === 'list' ? <label className="row body-m"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Erledigte zeigen</label> : null}
        {view === 'board' ? (
          <select className="select" value={lane} aria-label="Bahnen (Swimlanes)" onChange={(e) => { const v = e.target.value as LaneMode; setLane(v); localStorage.setItem(LANE_KEY, v); }}>
            {(Object.keys(LANE_LABEL) as LaneMode[]).map((k) => <option key={k} value={k}>{LANE_LABEL[k]}</option>)}</select>
        ) : null}
        {presence.allowed ? <button className="btn tonal" onClick={presence.toggle}><Icon name="calendar_user" size={20} /> {presence.on ? 'Anwesenheit ausblenden' : 'Anwesenheit einblenden'}</button> : null}
        {view === 'board' && me.role === 'admin' && me.main ? <button className="btn tonal" onClick={() => setColsOpen(true)}><Icon name="columns" size={20} /> Spalten anpassen</button> : null}
      </div>
      {hostFilter || monitorFilter ? (
        <div className="row wrap"><button className="chip filter" aria-pressed onClick={clearRef}><Icon name="close" size={16} /> {hostFilter ? 'Server' : 'Monitor'}: {refName ?? '…'}</button></div>
      ) : null}
      <ErrorBanner error={error ?? (overlay ? cal.error : null)} />
      {entries ? <PresenceStrip entries={entries} /> : null}
      {loading && !data ? <ListSkeleton /> : null}
      {data && !all.length && view !== 'timeline' ? (
        <EmptyState icon="list_check" title="Noch keine Aufgaben">
          <p className="body-m muted">Lege die erste Aufgabe an – z. B. „Zertifikat erneuern“ oder „Patchday vorbereiten“.</p>
          {canEdit ? <button className="btn filled" onClick={() => setPreset({ assignee_subs: [me.sub] })}><Icon name="add" size={20} /> Neue Aufgabe</button> : null}
        </EmptyState>
      ) : null}
      {data && view === 'timeline' && meta.data ? (
        <Timeline showPresence={presence.on} tasks={list} projects={projectFilter && projectFilter !== '-' ? local.projects.filter((p) => p.id === projectFilter) : projectFilter === '-' ? [] : local.projects}
          onOpenTask={setOpen} onReload={() => { reload(); meta.reload(); }} onEditProject={(p) => setProjectEdit({ p })} />
      ) : null}
      {data && all.length && view !== 'timeline' && (view === 'list' || meta.data) ? (view === 'board'
        ? <Board tasks={list} all={all} entries={entries} columns={meta.data!.columns} lanes={buildLanes(lane, list, local.people, me.sub, local.hosts, local.projects.map((p) => ({ ...p, name: projectName(p) })))}
          onOpen={setOpen} onReload={reload} onMoved={(next) => {
          // nur die gefilterten Karten wurden umsortiert – die übrigen bleiben erhalten
          const ids = new Set(next.map((t) => t.id));
          setData([...next, ...all.filter((t) => !ids.has(t.id))]);
        }} />
        : list.length ? <TaskList entries={entries} tasks={list} columns={meta.data?.columns ?? []} onOpen={setOpen} /> : <EmptyState icon="search" title="Keine Treffer" />) : null}
      {data && all.length && filtered && view === 'board' ? <p className="body-s muted">Gefiltert: {list.length} von {all.length} Aufgaben.</p> : null}
      </>}
      <NewTaskDialog preset={preset} meta={meta.data} onClose={() => setPreset(null)}
        onSaved={(t) => { setPreset(null); reload(); meta.reload(); setOpen(t.id); }} />
      <ProjectDialog open={!!projectEdit} project={projectEdit?.p ?? null} onClose={() => setProjectEdit(null)}
        onSaved={() => { setProjectEdit(null); meta.reload(); reload(); }} />
      <ColumnsDialog open={colsOpen} columns={meta.data?.columns ?? []} tasks={all} onClose={() => setColsOpen(false)}
        onSaved={() => { setColsOpen(false); meta.reload(); reload(); }} />
      <TaskDialog id={openId} meta={meta.data} onClose={() => setOpen(null)} onChanged={() => { reload(); meta.reload(); }} />
    </>
  );
}
