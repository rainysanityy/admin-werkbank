import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { HostItem, MonitorListItem, TaskActivity, TaskComment, TaskDetail, TaskInput, TaskItem, TaskPerson, TaskPriority, TaskStatus } from '../api/types';
import { useAuth, useCanEdit } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, ReadOnlyNote, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDate, fmtDateTime, fmtRelative, initials } from '../util/format';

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
  host: 'Server', monitor: 'Monitor', labels: 'Schlagworte', ticket: 'Ticket',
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
  if (!name) return <span className={`task-avatar unassigned ${small ? 'small' : ''}`} title="Noch niemand zuständig" aria-label="Noch niemand zuständig"><Icon name="person" size={small ? 14 : 16} /></span>;
  return <span className={`task-avatar ${small ? 'small' : ''}`} title={name} aria-label={`Zuständig: ${name}`}>{initials(name)}</span>;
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

interface Meta { people: TaskPerson[]; labels: string[]; hosts: HostItem[]; monitors: MonitorListItem[] }
function useMeta() {
  return useApi<Meta>(async () => {
    const [people, labels, hosts, monitors] = await Promise.all([
      api.get<TaskPerson[]>('/api/tasks/people'), api.get<string[]>('/api/tasks/labels'),
      api.get<HostItem[]>('/api/hosts'), api.get<MonitorListItem[]>('/api/monitors'),
    ]);
    return { people, labels, hosts, monitors };
  }, []);
}

/* ---------------------------------------------------------------- Schlagworte */
function LabelInput({ value, onChange, suggestions }: { value: string[]; onChange: (v: string[]) => void; suggestions: string[] }) {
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
function PersonSelect({ id, value, people, onChange, me }: { id: string; value: string | null; people: TaskPerson[]; onChange: (v: string | null) => void; me: string }) {
  return (
    <select id={id} className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">– niemand –</option>
      {people.map((p) => <option key={p.sub} value={p.sub}>{p.name}{p.sub === me ? ' (ich)' : ''}</option>)}
    </select>
  );
}
function HostSelect({ id, value, hosts, onChange }: { id: string; value: string | null; hosts: HostItem[]; onChange: (v: string | null) => void }) {
  return (
    <select id={id} className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">– kein Server –</option>
      {[...hosts].sort((a, b) => a.hostname.localeCompare(b.hostname)).map((h) => <option key={h.id} value={h.id}>{h.hostname} · {h.ip}</option>)}
    </select>
  );
}
function MonitorSelect({ id, value, monitors, onChange }: { id: string; value: string | null; monitors: MonitorListItem[]; onChange: (v: string | null) => void }) {
  return (
    <select id={id} className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">– kein Monitor –</option>
      {[...monitors].sort((a, b) => a.name.localeCompare(b.name)).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
    </select>
  );
}

/* ---------------------------------------------------------------- Anlegen */
const EMPTY: TaskInput = { title: '', description: '', status: 'open', priority: 'normal', assignee_sub: null, due_date: null, host_id: null, monitor_id: null, labels: [], ticket: '' };

function NewTaskDialog({ preset, meta, onClose, onSaved }: { preset: Partial<TaskInput> | null; meta: Meta | null; onClose: () => void; onSaved: (t: TaskItem) => void }) {
  const { me } = useAuth();
  const [t, setT] = useState<TaskInput>(EMPTY);
  const [checklist, setChecklist] = useState('');
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { if (preset) { setT({ ...EMPTY, ...preset }); setChecklist(''); setError(null); } }, [preset, setError]);
  if (!preset) return null;
  const set = <K extends keyof TaskInput>(k: K, v: TaskInput[K]) => setT((x) => ({ ...x, [k]: v }));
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
      <div className="form-grid two">
        <div className="field"><label htmlFor="t-assignee">Zuständig</label>
          <PersonSelect id="t-assignee" value={t.assignee_sub} people={meta?.people ?? []} me={me.sub} onChange={(v) => set('assignee_sub', v)} /></div>
        <div className="field"><label htmlFor="t-due">Fällig am</label>
          <input id="t-due" className="input" type="date" value={t.due_date ?? ''} onChange={(e) => set('due_date', e.target.value || null)} /></div>
        <div className="field"><label htmlFor="t-status">Status</label>
          <select id="t-status" className="select" value={t.status} onChange={(e) => set('status', e.target.value as TaskStatus)}>
            {STATUS_ORDER.map((s) => <option key={s} value={s}>{TASK_STATUS[s].label}</option>)}</select></div>
        <div className="field"><label htmlFor="t-prio">Priorität</label>
          <select id="t-prio" className="select" value={t.priority} onChange={(e) => set('priority', e.target.value as TaskPriority)}>
            {(['urgent', 'high', 'normal', 'low'] as TaskPriority[]).map((p) => <option key={p} value={p}>{TASK_PRIORITY[p].label}</option>)}</select></div>
      </div>
      <div className="field"><label htmlFor="t-desc">Beschreibung</label>
        <textarea id="t-desc" className="textarea" rows={4} value={t.description} onChange={(e) => set('description', e.target.value)}
          placeholder="Hintergrund, Links, was „fertig“ heißt …" /></div>
      <div className="field"><label htmlFor="t-check">Checkliste</label>
        <textarea id="t-check" className="textarea" rows={3} value={checklist} onChange={(e) => setChecklist(e.target.value)} placeholder={'Ein Schritt pro Zeile\nz. B. CSR erzeugen\nZertifikat einspielen'} /></div>
      <details className="task-more" open={!!(t.host_id || t.monitor_id || t.labels.length || t.ticket)}>
        <summary>Server, Monitor, Schlagworte, Ticket</summary>
        <div className="form-grid two">
          <div className="field"><label htmlFor="t-host">Server</label><HostSelect id="t-host" value={t.host_id} hosts={meta?.hosts ?? []} onChange={(v) => set('host_id', v)} /></div>
          <div className="field"><label htmlFor="t-mon">Monitor</label><MonitorSelect id="t-mon" value={t.monitor_id} monitors={meta?.monitors ?? []} onChange={(v) => set('monitor_id', v)} /></div>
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
  if (!a.old_value) return <>hat {f} auf <strong>{a.field === 'due_date' ? fmtDate(a.new_value) : a.new_value}</strong> gesetzt</>;
  if (!a.new_value) return <>hat {f} entfernt (<s>{a.field === 'due_date' ? fmtDate(a.old_value) : a.old_value}</s>)</>;
  return <>hat {f} von <s>{a.field === 'due_date' ? fmtDate(a.old_value) : a.old_value}</s> auf <strong>{a.field === 'due_date' ? fmtDate(a.new_value) : a.new_value}</strong> geändert</>;
}

function TaskDialog({ id, meta, onClose, onChanged }: { id: string | null; meta: Meta | null; onClose: () => void; onChanged: () => void }) {
  const { me } = useAuth();
  const canEdit = useCanEdit('aufgaben');
  const snack = useSnackbar();
  const detail = useApi(() => (id ? api.get<TaskDetail>(`/api/tasks/${id}`) : Promise.resolve(null)), [id]);
  const t = detail.data;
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
    title: x.title, description: x.description, status: x.status, priority: x.priority, assignee_sub: x.assignee_sub, due_date: x.due_date,
    host_id: x.host_id, monitor_id: x.monitor_id, labels: x.labels, ticket: x.ticket, version: x.version,
  });
  const update = (patch: Partial<TaskInput>, msg = 'Gespeichert') => t && save(async () => {
    await api.put(`/api/tasks/${t.id}`, { ...input(t), ...patch });
    detail.reload(); onChanged();
  }, msg);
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
    <Dialog open wide title={t ? `#${t.number} · ${TASK_STATUS[t.status].label}` : 'Aufgabe'} onClose={onClose} closeOnBackdrop={!edit && !comment}
      actions={<>
        {t ? <button className="btn text" onClick={() => void remove()}><Icon name="delete" size={20} /> Löschen</button> : null}
        <span className="grow" />
        {edit ? <>
          <button className="btn text" onClick={() => setEdit(false)}>Abbrechen</button>
          <button className="btn filled" disabled={busy || !title.trim()} onClick={() => void update({ title, description: desc })?.then((ok) => ok && setEdit(false))}>Speichern</button>
        </> : <>
          {t && t.status !== 'done' ? <button className="btn tonal" disabled={busy} onClick={() => void update({ status: 'done' }, 'Als erledigt markiert')}><Icon name="check" size={20} /> Erledigt</button> : null}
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
                  <button className="icon-btn" aria-label="Titel und Beschreibung bearbeiten" title="Bearbeiten" onClick={() => { setTitle(t.title); setDesc(t.description); setEdit(true); }}><Icon name="edit" size={20} /></button>
                </div>
                <div className="row wrap">
                  <PrioMark p={t.priority} /><DueChip due={t.due_date} status={t.status} />
                  {t.labels.map((l) => <span key={l} className="tag task-label">{l}</span>)}
                </div>
                {t.description
                  ? <div className="body-m pre task-desc"><Linkified text={t.description} /></div>
                  : <button className="btn text small task-add-desc" onClick={() => { setTitle(t.title); setDesc(''); setEdit(true); }}><Icon name="add" size={18} /> Beschreibung hinzufügen</button>}
              </>
            )}

            <section className="stack gap-xs" aria-label="Checkliste">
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
            </section>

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
              <div className="field mb-0">
                <textarea className="textarea" rows={2} value={comment} maxLength={5000} onChange={(e) => setComment(e.target.value)} aria-label="Kommentar schreiben"
                  placeholder="Kommentar schreiben … (Strg+Enter zum Senden)" onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void sendComment(); }} />
              </div>
              <div className="row"><span className="grow" /><button className="btn filled small" disabled={!comment.trim() || busy} onClick={() => void sendComment()}><Icon name="send" size={18} /> Kommentieren</button></div>
            </section>
          </div>

          <aside className="task-side stack" aria-label="Eigenschaften">
            <div className="field"><label htmlFor="s-status">Status</label>
              <select id="s-status" className="select" value={t.status} disabled={busy} onChange={(e) => void update({ status: e.target.value as TaskStatus }, 'Status geändert')}>
                {STATUS_ORDER.map((s) => <option key={s} value={s}>{TASK_STATUS[s].label}</option>)}</select></div>
            <div className="field"><label htmlFor="s-assignee">Zuständig</label>
              <PersonSelect id="s-assignee" value={t.assignee_sub} people={meta?.people ?? []} me={me.sub} onChange={(v) => void update({ assignee_sub: v }, v ? 'Zugewiesen' : 'Zuständigkeit entfernt')} />
              {t.assignee_sub !== me.sub ? <button className="btn text small task-take" onClick={() => void update({ assignee_sub: me.sub }, 'Du bist jetzt zuständig')}>Ich übernehme</button> : null}</div>
            <div className="field"><label htmlFor="s-prio">Priorität</label>
              <select id="s-prio" className="select" value={t.priority} disabled={busy} onChange={(e) => void update({ priority: e.target.value as TaskPriority })}>
                {(['urgent', 'high', 'normal', 'low'] as TaskPriority[]).map((p) => <option key={p} value={p}>{TASK_PRIORITY[p].label}</option>)}</select></div>
            <div className="field"><label htmlFor="s-due">Fällig am</label>
              <input id="s-due" className="input" type="date" value={t.due_date ?? ''} disabled={busy} onChange={(e) => void update({ due_date: e.target.value || null })} /></div>
            <div className="field"><label htmlFor="s-host">Server</label>
              <HostSelect id="s-host" value={t.host_id} hosts={meta?.hosts ?? []} onChange={(v) => void update({ host_id: v })} />
              {t.host_id ? <Link className="body-s" to={`/aufgaben/liste?host=${t.host_id}`} onClick={onClose}>Alle Aufgaben zu {t.host_name}</Link> : null}</div>
            <div className="field"><label htmlFor="s-mon">Monitor</label>
              <MonitorSelect id="s-mon" value={t.monitor_id} monitors={meta?.monitors ?? []} onChange={(v) => void update({ monitor_id: v })} />
              {t.monitor_id ? <Link className="body-s" to={`/monitore/${t.monitor_id}`}>Monitor „{t.monitor_name}“ öffnen</Link> : null}</div>
            <div className="field"><label htmlFor="s-ticket">Ticket</label>
              <input id="s-ticket" className="input mono" defaultValue={t.ticket} key={`${t.id}-${t.version}`} maxLength={60} placeholder="SR-…"
                onBlur={(e) => { if (e.target.value.trim() !== t.ticket) void update({ ticket: e.target.value.trim() }); }} /></div>
            <div className="field"><label>Schlagworte</label>
              <LabelInput value={t.labels} suggestions={meta?.labels ?? []} onChange={(v) => void update({ labels: v })} /></div>
            <dl className="kv body-s task-meta">
              <dt>Angelegt</dt><dd>{fmtDateTime(t.created_at)}<br />von {t.created_by}</dd>
              <dt>Geändert</dt><dd>{fmtRelative(t.updated_at)} von {t.updated_by}</dd>
              {t.done_at ? <><dt>Erledigt</dt><dd>{fmtDateTime(t.done_at)}</dd></> : null}
            </dl>
          </aside>
        </div>
      )}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Karte */
function TaskCard({ t, onOpen, dragging, onDragStart, onDragEnd, onDragOver, dropBefore }: {
  t: TaskItem; onOpen: () => void; dragging: boolean; dropBefore: boolean;
  onDragStart: () => void; onDragEnd: () => void; onDragOver: (e: React.DragEvent<HTMLElement>) => void;
}) {
  const canEdit = useCanEdit('aufgaben');
  return (
    <article className={`task-card prio-${t.priority} ${dragging ? 'dragging' : ''} ${dropBefore ? 'drop-before' : ''} ${t.status === 'done' ? 'is-done' : ''}`}
      draggable={canEdit} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id); onDragStart(); }} onDragEnd={onDragEnd} onDragOver={onDragOver}>
      <button type="button" className="task-card-btn" onClick={onOpen} aria-label={`#${t.number} ${t.title} öffnen`}>
        <div className="task-card-top"><span className="task-no">#{t.number}</span><PrioMark p={t.priority} /></div>
        <div className="task-card-title">{t.title}</div>
        {t.labels.length || t.host_name || t.monitor_name ? (
          <div className="task-card-tags">
            {t.host_name ? <span className="tag task-ref"><Icon name="server" size={12} /> {t.host_name}</span> : null}
            {t.monitor_name ? <span className="tag task-ref"><Icon name="activity" size={12} /> {t.monitor_name}</span> : null}
            {t.labels.map((l) => <span key={l} className="tag task-label">{l}</span>)}
          </div>
        ) : null}
        <div className="task-card-foot">
          <DueChip due={t.due_date} status={t.status} />
          {t.checklist_total ? <span className={`task-count ${t.checklist_done === t.checklist_total ? 'all' : ''}`} title="Checkliste"><Icon name="list_check" size={14} /> {t.checklist_done}/{t.checklist_total}</span> : null}
          {t.comments ? <span className="task-count" title="Kommentare"><Icon name="chat" size={14} /> {t.comments}</span> : null}
          <span className="grow" />
          <Avatar name={t.assignee_name} small />
        </div>
      </button>
    </article>
  );
}

/* ---------------------------------------------------------------- Board */
function QuickAdd({ status, onAdded }: { status: TaskStatus; onAdded: () => void }) {
  const canEdit = useCanEdit('aufgaben');
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const { busy, error, save } = useSaver();
  const submit = () => title.trim() && save(async () => { await api.post('/api/tasks', { title, status }); setTitle(''); onAdded(); }, 'Aufgabe angelegt');
  if (!canEdit) return null;
  if (!open) return <button className="btn text small task-quick" onClick={() => setOpen(true)}><Icon name="add" size={18} /> Aufgabe</button>;
  return (
    <div className="task-quick-form stack gap-xs">
      <ErrorBanner error={error} />
      <textarea className="textarea" rows={2} autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Titel … (Enter speichert)"
        aria-label={`Neue Aufgabe in „${TASK_STATUS[status].label}“`}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); } if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }} />
      <div className="row"><button className="btn filled small" disabled={busy || !title.trim()} onClick={() => void submit()}>Anlegen</button>
        <button className="btn text small" onClick={() => { setOpen(false); setTitle(''); }}>Abbrechen</button></div>
    </div>
  );
}

function Board({ tasks, onOpen, onMoved, onReload }: { tasks: TaskItem[]; onOpen: (id: string) => void; onMoved: (list: TaskItem[]) => void; onReload: () => void }) {
  const snack = useSnackbar();
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ status: TaskStatus; before: string | null } | null>(null);
  const cols = useMemo(() => Object.fromEntries(STATUS_ORDER.map((s) => [s, tasks.filter((t) => t.status === s)])) as Record<TaskStatus, TaskItem[]>, [tasks]);

  const doMove = async (id: string, status: TaskStatus, before: string | null) => {
    if (before === id) return;
    const moving = tasks.find((t) => t.id === id);
    if (!moving) return;
    const rest = tasks.filter((t) => t.id !== id);
    const moved = { ...moving, status, done_at: status === 'done' ? moving.done_at ?? new Date().toISOString() : null };
    const idx = before ? rest.findIndex((t) => t.id === before) : -1;
    const next = idx >= 0 ? [...rest.slice(0, idx), moved, ...rest.slice(idx)] : [...rest, moved];
    onMoved(next);
    try {
      await api.post(`/api/tasks/${id}/move`, { status, before });
      if (moving.status !== status) snack(`#${moving.number} → ${TASK_STATUS[status].label}`);
      onReload();
    } catch (e) { snack(e instanceof Error ? e.message : 'Verschieben fehlgeschlagen', true); onReload(); }
  };

  const overCard = (status: TaskStatus, list: TaskItem[], i: number) => (e: React.DragEvent<HTMLElement>) => {
    if (!drag) return;
    e.preventDefault(); e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const before = e.clientY < r.top + r.height / 2 ? list[i]!.id : list[i + 1]?.id ?? null;
    if (drop?.status !== status || drop.before !== before) setDrop({ status, before });
  };

  return (
    <div className="task-board" role="list" aria-label="Aufgaben-Board">
      {STATUS_ORDER.map((s) => {
        const list = cols[s];
        return (
          <section key={s} role="listitem" className={`task-col col-${s} ${drop?.status === s ? 'drop-target' : ''}`} aria-label={`${TASK_STATUS[s].label}: ${list.length}`}
            onDragOver={(e) => { if (!drag) return; e.preventDefault(); if (drop?.status !== s || (drop.before !== null && e.target === e.currentTarget)) setDrop({ status: s, before: e.target === e.currentTarget ? null : drop?.before ?? null }); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}
            onDrop={(e) => { e.preventDefault(); const id = drag ?? e.dataTransfer.getData('text/plain'); const target = drop; setDrag(null); setDrop(null); if (id && target) void doMove(id, target.status, target.before); }}>
            <header className="task-col-head">
              <span className={`task-col-dot s-${s}`} aria-hidden="true" />
              <h2 className="title-s mt-0 mb-0">{TASK_STATUS[s].label}</h2>
              <span className="count">{list.length}</span>
            </header>
            <div className="task-col-body">
              {list.map((t, i) => (
                <TaskCard key={t.id} t={t} onOpen={() => onOpen(t.id)} dragging={drag === t.id}
                  dropBefore={!!drag && drop?.status === s && drop.before === t.id && drag !== t.id}
                  onDragStart={() => setDrag(t.id)} onDragEnd={() => { setDrag(null); setDrop(null); }} onDragOver={overCard(s, list, i)} />
              ))}
              {drag && drop?.status === s && drop.before === null ? <div className="task-drop-end" aria-hidden="true" /> : null}
              {!list.length && !drag ? <p className="body-s muted task-col-empty">{s === 'done' ? 'Erledigtes der letzten 14 Tage erscheint hier.' : 'Keine Aufgaben'}</p> : null}
            </div>
            {s !== 'done' ? <QuickAdd status={s} onAdded={onReload} /> : null}
          </section>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------- Liste */
type SortKey = 'due' | 'priority' | 'updated' | 'number';
function TaskList({ tasks, onOpen }: { tasks: TaskItem[]; onOpen: (id: string) => void }) {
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
          <thead><tr><th className="num">Nr.</th><th>Aufgabe</th><th>Status</th><th>Priorität</th><th>Zuständig</th><th>Fällig</th><th>Bezug</th><th>Geändert</th></tr></thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id} className={`clickable ${t.status === 'done' ? 'row-muted' : ''}`} tabIndex={0} onClick={() => onOpen(t.id)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(t.id); }}>
                <td className="num mono">#{t.number}</td>
                <td><strong>{t.title}</strong>
                  <div className="row wrap gap-xs task-row-meta">{t.labels.map((l) => <span key={l} className="tag task-label">{l}</span>)}
                    {t.checklist_total ? <span className="task-count"><Icon name="list_check" size={14} /> {t.checklist_done}/{t.checklist_total}</span> : null}
                    {t.comments ? <span className="task-count"><Icon name="chat" size={14} /> {t.comments}</span> : null}</div></td>
                <td><span className={`chip status ${TASK_STATUS[t.status].tone}`}>{TASK_STATUS[t.status].label}</span></td>
                <td>{t.priority === 'normal' ? <span className="muted">Normal</span> : <PrioMark p={t.priority} />}</td>
                <td><span className="row nowrap"><Avatar name={t.assignee_name} small /> {t.assignee_name || <span className="muted">niemand</span>}</span></td>
                <td>{t.due_date ? <DueChip due={t.due_date} status={t.status} /> : <span className="muted">–</span>}</td>
                <td className="body-s">{t.host_name ? <div className="row nowrap"><Icon name="server" size={14} /> {t.host_name}</div> : null}
                  {t.monitor_name ? <div className="row nowrap"><Icon name="activity" size={14} /> {t.monitor_name}</div> : null}
                  {t.ticket ? <div className="mono">{t.ticket}</div> : null}
                  {!t.host_name && !t.monitor_name && !t.ticket ? <span className="muted">–</span> : null}</td>
                <td className="body-s nowrap" title={fmtDateTime(t.updated_at)}>{fmtRelative(t.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- Seite */
type Quick = '' | 'mine' | 'overdue' | 'none';

export default function Tasks({ view = 'board' }: { view?: 'board' | 'list' }) {
  const { me } = useAuth();
  const canEdit = useCanEdit('aufgaben');
  const [params, setParams] = useSearchParams();
  const [showDone, setShowDone] = useState(false);
  const { data, error, loading, reload, setData } = useApi(
    () => api.get<TaskItem[]>('/api/tasks', { done: view === 'board' ? 'recent' : showDone ? 'all' : 'none' }), [view, showDone]);
  const meta = useMeta();
  const [q, setQ] = useState('');
  const [quick, setQuick] = useState<Quick>('');
  const [assignee, setAssignee] = useState('');
  const [prio, setPrio] = useState('');
  const [label, setLabel] = useState('');
  const [preset, setPreset] = useState<Partial<TaskInput> | null>(null);
  const openId = params.get('id');
  const hostFilter = params.get('host');
  const monitorFilter = params.get('monitor');

  // Deep-Links: ?neu=1&host=…&monitor=… öffnet „Neue Aufgabe“ mit Bezug
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current || params.get('neu') !== '1') return;
    handled.current = true;
    setPreset({ host_id: hostFilter, monitor_id: monitorFilter, assignee_sub: me.sub });
    const p = new URLSearchParams(params); p.delete('neu'); setParams(p, { replace: true });
  }, [params, setParams, hostFilter, monitorFilter, me.sub]);

  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible' && !openId && !preset) reload(); }, 60_000);
    return () => window.clearInterval(t);
  }, [reload, openId, preset]);

  const all = data ?? [];
  const active = all.filter((t) => t.status !== 'done');
  const counts = {
    open: active.length,
    mine: active.filter((t) => t.assignee_sub === me.sub).length,
    overdue: active.filter((t) => (dueDays(t.due_date) ?? 0) < 0).length,
    none: active.filter((t) => !t.assignee_sub).length,
  };
  const list = useMemo(() => {
    const n = q.trim().toLowerCase().replace(/^#/, '');
    return all.filter((t) =>
      (!quick || (quick === 'mine' ? t.assignee_sub === me.sub : quick === 'none' ? !t.assignee_sub : (dueDays(t.due_date) ?? 0) < 0 && t.status !== 'done'))
      && (!assignee || (assignee === '-' ? !t.assignee_sub : t.assignee_sub === assignee))
      && (!prio || t.priority === prio)
      && (!label || t.labels.some((l) => l.toLowerCase() === label.toLowerCase()))
      && (!hostFilter || t.host_id === hostFilter) && (!monitorFilter || t.monitor_id === monitorFilter)
      && (!n || String(t.number) === n || [t.title, t.ticket, t.assignee_name, t.host_name ?? '', t.monitor_name ?? '', ...t.labels].some((v) => v.toLowerCase().includes(n))));
  }, [all, q, quick, assignee, prio, label, hostFilter, monitorFilter, me.sub]);

  const setOpen = (id: string | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set('id', id); else p.delete('id');
    setParams(p);
  };
  const clearRef = () => { const p = new URLSearchParams(params); p.delete('host'); p.delete('monitor'); setParams(p); };
  const refName = hostFilter ? meta.data?.hosts.find((h) => h.id === hostFilter)?.hostname : monitorFilter ? meta.data?.monitors.find((m) => m.id === monitorFilter)?.name : null;
  const filtered = !!(q || quick || assignee || prio || label || hostFilter || monitorFilter);

  const kpi = (key: Quick, icon: string, tone: string, value: number, text: string) => (
    <button className={`kpi kpi-btn ${tone}`} aria-pressed={quick === key} onClick={() => setQuick((x) => (x === key ? '' : key))}>
      <Icon name={icon} size={28} /><div><div className="value">{value}</div><div className="label">{text}</div></div>
    </button>
  );

  return (
    <>
      <PageHead title="Aufgaben" sub="Was im Team ansteht – auf dem Board ziehen oder in der Liste sortieren">
        {canEdit ? <button className="btn filled" onClick={() => setPreset({ assignee_sub: me.sub, host_id: hostFilter, monitor_id: monitorFilter })}><Icon name="add" size={20} /> Neue Aufgabe</button> : null}
      </PageHead>
      <nav className="tabs" aria-label="Ansicht">
        <NavLink to={{ pathname: '/aufgaben', search: params.toString() ? `?${params.toString()}` : '' }} end className="tab"><Icon name="category" size={20} /> Board</NavLink>
        <NavLink to={{ pathname: '/aufgaben/liste', search: params.toString() ? `?${params.toString()}` : '' }} className="tab"><Icon name="list" size={20} /> Liste</NavLink>
      </nav>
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
          {(meta.data?.people ?? []).map((p) => <option key={p.sub} value={p.sub}>{p.name}{p.sub === me.sub ? ' (ich)' : ''}</option>)}</select>
        <select className="select" value={prio} onChange={(e) => setPrio(e.target.value)} aria-label="Priorität">
          <option value="">Alle Prioritäten</option>{(['urgent', 'high', 'normal', 'low'] as TaskPriority[]).map((p) => <option key={p} value={p}>{TASK_PRIORITY[p].label}</option>)}</select>
        {meta.data?.labels.length ? (
          <select className="select" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Schlagwort">
            <option value="">Alle Schlagworte</option>{meta.data.labels.map((l) => <option key={l} value={l}>{l}</option>)}</select>
        ) : null}
        {view === 'list' ? <label className="row body-m"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Erledigte zeigen</label> : null}
      </div>
      {hostFilter || monitorFilter ? (
        <div className="row wrap"><button className="chip filter" aria-pressed onClick={clearRef}><Icon name="close" size={16} /> {hostFilter ? 'Server' : 'Monitor'}: {refName ?? '…'}</button></div>
      ) : null}
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !all.length ? (
        <EmptyState icon="list_check" title="Noch keine Aufgaben">
          <p className="body-m muted">Lege die erste Aufgabe an – z. B. „Zertifikat erneuern“ oder „Patchday vorbereiten“.</p>
          {canEdit ? <button className="btn filled" onClick={() => setPreset({ assignee_sub: me.sub })}><Icon name="add" size={20} /> Neue Aufgabe</button> : null}
        </EmptyState>
      ) : null}
      {data && all.length ? (view === 'board'
        ? <Board tasks={list} onOpen={setOpen} onReload={reload} onMoved={(next) => {
          // nur die gefilterten Karten wurden umsortiert – die übrigen bleiben erhalten
          const ids = new Set(next.map((t) => t.id));
          setData([...next, ...all.filter((t) => !ids.has(t.id))]);
        }} />
        : list.length ? <TaskList tasks={list} onOpen={setOpen} /> : <EmptyState icon="search" title="Keine Treffer" />) : null}
      {data && all.length && filtered && view === 'board' ? <p className="body-s muted">Gefiltert: {list.length} von {all.length} Aufgaben.</p> : null}
      <NewTaskDialog preset={preset} meta={meta.data} onClose={() => setPreset(null)}
        onSaved={(t) => { setPreset(null); reload(); meta.reload(); setOpen(t.id); }} />
      <TaskDialog id={openId} meta={meta.data} onClose={() => setOpen(null)} onChanged={() => { reload(); meta.reload(); }} />
      {view === 'board' && canEdit ? <button className="fab-mobile btn filled" onClick={() => setPreset({ assignee_sub: me.sub })} aria-label="Neue Aufgabe"><Icon name="add" /></button> : null}
    </>
  );
}
