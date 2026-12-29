/**
 * Besprechungen: Notizen je Termin mit Anwesenheitsliste (anwesend, entschuldigt, fehlt), Tagesordnung, Beschlüssen,
 * Aufgaben und Informationen. Aufgaben gehen per Knopf ins Kanban (Seite Aufgaben) und zeigen danach ihren Stand.
 * Entwurf → Abschließen (unveränderlich) → Drucken/PDF; Folgetermin übernimmt Teilnehmende und offene Aufgaben.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { Attendance, Meeting, MeetingItem, MeetingItemKind, MeetingMeta, MeetingParticipant, MeetingSummary, TaskPriority } from '../api/types';
import { defaultTarget, SitePicker, SiteRequired, SiteSelect, useSites } from '../components/sites';
import { Icon } from '../components/Icon';
import { CountUp } from '../motion';
import { PeoplePicker } from '../components/MultiPick';
import { useAuth } from '../auth/AuthProvider';
import type { Win } from '../components/Success';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, ReadOnlyNote, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDate, fmtDateTime, initials } from '../util/format';
import { useDetailTitle } from '../util/pageTitle';

export const ATTENDANCE: Record<Attendance, { label: string; short: string; icon: string; tone: string }> = {
  present: { label: 'Anwesend', short: 'anw.', icon: 'check', tone: 'tone-success' },
  excused: { label: 'Entschuldigt', short: 'entsch.', icon: 'user_pause', tone: 'tone-warning' },
  absent: { label: 'Fehlt', short: 'fehlt', icon: 'user_x', tone: 'tone-error' },
  open: { label: 'Noch offen', short: 'offen', icon: 'help', tone: 'tone-neutral' },
};
export const ITEM_KIND: Record<MeetingItemKind, { label: string; plural: string; icon: string; cls: string; add: string }> = {
  decision: { label: 'Beschluss', plural: 'Beschlüsse', icon: 'gavel', cls: 'mt-kind-decision', add: 'Beschluss' },
  task: { label: 'Aufgabe', plural: 'Aufgaben', icon: 'list_check', cls: 'mt-kind-task', add: 'Aufgabe' },
  info: { label: 'Information', plural: 'Informationen', icon: 'info', cls: 'mt-kind-info', add: 'Information' },
};
const TASK_STATUS_LABEL: Record<string, string> = { open: 'Offen', progress: 'In Arbeit', waiting: 'Wartet', done: 'Erledigt' };
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const timeText = (m: { start_time: string | null; end_time: string | null }) => (m.start_time ? `${m.start_time}${m.end_time ? `–${m.end_time}` : ''} Uhr` : '');
const monthTitle = (d: string) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(new Date(`${d}T00:00:00`));
const weekday = (d: string) => new Intl.DateTimeFormat('de-DE', { weekday: 'long' }).format(new Date(`${d}T00:00:00`));

/** Anwesenheitsbalken (Anteile als SVG-Rechtecke – keine Inline-Stile wegen CSP) */
function AttendanceBar({ present, excused, absent, total }: { present: number; excused: number; absent: number; total: number }) {
  if (!total) return <span className="body-s muted">keine Teilnehmenden</span>;
  const w = (n: number) => (n / total) * 100;
  return (
    <span className="mt-attbar-wrap">
      <svg className="mt-attbar" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label={`${present} anwesend, ${excused} entschuldigt, ${absent} fehlt von ${total}`}>
        <rect className="mt-att-track" x="0" y="0" width="100" height="8" rx="4" />
        <rect className="mt-att-present" x="0" y="0" width={w(present)} height="8" />
        <rect className="mt-att-excused" x={w(present)} y="0" width={w(excused)} height="8" />
        <rect className="mt-att-absent" x={w(present + excused)} y="0" width={w(absent)} height="8" />
      </svg>
      <span className="body-s muted">{present}/{total} anwesend{excused ? ` · ${excused} entschuldigt` : ''}{absent ? ` · ${absent} fehlt` : ''}</span>
    </span>
  );
}

// ---------------------------------------------------------------- Anlegen
function NewMeetingDialog({ open, onClose, meetings: visible, preset }: {
  open: boolean; onClose: () => void; meetings: MeetingSummary[]; preset?: { series: string; title: string; follow: string | null } | null;
}) {
  const nav = useNavigate();
  const empty = { title: '', series: '', meeting_date: today(), start_time: '', end_time: '', location: '' };
  const [f, setF] = useState(empty);
  const [follow, setFollow] = useState(true);
  const sites = useSites('besprechungen');
  const [site, setSite] = useState('');
  const meetings = useMemo(() => visible.filter((m) => m.site_id === site), [visible, site]);
  const series = [...new Set(meetings.map((m) => m.series).filter(Boolean))];
  const { busy, error, save, setError } = useSaver();
  useEffect(() => {
    if (!open) return;
    setError(null);
    setFollow(true);
    const prev = preset?.follow ? visible.find((m) => m.id === preset.follow) : null;
    setSite(prev?.site_id ?? defaultTarget(sites));
    setF({ ...empty, title: preset?.title ?? '', series: preset?.series ?? '', start_time: prev?.start_time ?? '', end_time: prev?.end_time ?? '', location: prev?.location ?? '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Letzte Besprechung derselben Reihe → Folgetermin
  const last = useMemo(() => (preset?.follow ? meetings.find((m) => m.id === preset.follow) ?? null
    : f.series.trim() ? meetings.find((m) => m.series.toLowerCase() === f.series.trim().toLowerCase()) ?? null : null), [meetings, f.series, preset?.follow]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async () => {
    let id = '';
    const body = { ...f, start_time: f.start_time || null, end_time: f.end_time || null, follow_up_of: follow && last ? last.id : null, site_id: site || undefined };
    if (await save(async () => { id = (await api.post<Meeting>('/api/meetings', body)).id; }, 'Besprechung angelegt')) nav(`/werkzeuge/besprechungen/${id}`);
  };
  return (
    <Dialog open={open} title="Neue Besprechung" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !f.title.trim() || !f.meeting_date} onClick={() => void submit()}><Icon name="add" size={20} /> Anlegen</button></>}>
      <ErrorBanner error={error} />
      <div className="form-grid two">
        <div className="field span-2"><label htmlFor="mt-n-title">Titel <span className="req">*</span></label>
          <input id="mt-n-title" className="input" maxLength={160} value={f.title} onChange={set('title')} autoFocus placeholder="z. B. Abteilungsrunde Dezember" /></div>
        {preset?.follow ? null : <SiteSelect page="besprechungen" id="mt-n-site" value={site} onChange={setSite} />}
        <div className="field"><label htmlFor="mt-n-series">Reihe</label>
          <input id="mt-n-series" className="input" maxLength={80} list="mt-series-list" value={f.series} onChange={set('series')} placeholder="z. B. Jour fixe IT" />
          <datalist id="mt-series-list">{series.map((s) => <option key={s} value={s} />)}</datalist>
          <span className="supporting">Fasst wiederkehrende Termine zusammen.</span></div>
        <div className="field"><label htmlFor="mt-n-date">Datum <span className="req">*</span></label><input id="mt-n-date" className="input" type="date" value={f.meeting_date} onChange={set('meeting_date')} /></div>
        <div className="field"><label htmlFor="mt-n-from">Beginn</label><input id="mt-n-from" className="input" type="time" value={f.start_time} onChange={set('start_time')} /></div>
        <div className="field"><label htmlFor="mt-n-to">Ende</label><input id="mt-n-to" className="input" type="time" value={f.end_time} onChange={set('end_time')} /></div>
        <div className="field span-2"><label htmlFor="mt-n-loc">Ort</label><input id="mt-n-loc" className="input" maxLength={120} value={f.location} onChange={set('location')} placeholder="Raum oder Videokonferenz" /></div>
      </div>
      {last ? (
        <label className="mt-follow">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          <span><strong>Folgetermin von „{last.title}“ ({fmtDate(last.meeting_date)})</strong><br />
            <span className="body-s muted">Übernimmt Teilnehmende{last.tasks_open + last.tasks_pending ? ` und ${last.tasks_open + last.tasks_pending} noch offene Aufgabe${last.tasks_open + last.tasks_pending === 1 ? '' : 'n'}` : ''}, Leitung, Protokoll und Tagesordnung.</span></span>
        </label>
      ) : null}
    </Dialog>
  );
}

// ---------------------------------------------------------------- Übersicht
function MeetingCard({ m, showSite }: { m: MeetingSummary; showSite: boolean }) {
  const [, mm, dd] = m.meeting_date.split('-');
  return (
    <Link to={`/werkzeuge/besprechungen/${m.id}`} className={`mt-card${m.status === 'final' ? ' final' : ''}`}>
      <span className="mt-date" aria-hidden="true"><strong>{Number(dd)}</strong><span>{MONTHS[Number(mm) - 1]}</span></span>
      <span className="mt-card-main">
        <span className="row wrap mt-card-title">
          <strong className="title-s">{m.title}</strong>
          {m.series ? <span className="chip tone-primary">{m.series}</span> : null}
          {showSite ? <span className="chip tone-neutral"><Icon name="map_pin" size={14} /> {m.site_name}</span> : null}
          <span className={`chip ${m.status === 'final' ? 'tone-success' : 'tone-neutral'}`}>{m.status === 'final' ? 'Abgeschlossen' : 'Entwurf'}</span>
        </span>
        <span className="body-s muted mt-card-meta">
          <Icon name="calendar" size={16} /> {weekday(m.meeting_date)}, {fmtDate(m.meeting_date)}{timeText(m) ? ` · ${timeText(m)}` : ''}
          {m.location ? <><span aria-hidden="true">·</span><Icon name="map_pin" size={16} /> {m.location}</> : null}
        </span>
        <AttendanceBar present={m.present} excused={m.excused} absent={m.absent} total={m.participants} />
      </span>
      <span className="mt-card-counts">
        <span title="Beschlüsse"><Icon name="gavel" size={18} /> {m.decisions}</span>
        <span title="Aufgaben"><Icon name="list_check" size={18} /> {m.tasks}</span>
        {m.tasks_pending ? <span className="chip tone-warning" title="Aufgaben, die noch nicht im Kanban sind">{m.tasks_pending} nicht im Kanban</span>
          : m.tasks_open ? <span className="chip tone-tertiary" title="Aufgaben im Kanban, noch nicht erledigt">{m.tasks_open} offen</span> : null}
      </span>
    </Link>
  );
}

export function MeetingList() {
  return <SiteRequired><List /></SiteRequired>;
}

function List() {
  const sites = useSites('besprechungen');
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(qInput.trim()), 300); return () => clearTimeout(t); }, [qInput]);
  const [series, setSeries] = useState('');
  const [status, setStatus] = useState<'all' | 'draft' | 'final'>('all');
  useEffect(() => { setSeries(''); }, [sites.site]);
  const list = useApi(() => api.get<MeetingSummary[]>('/api/meetings', { q, ...sites.query }), [q, sites.site]);
  const canEdit = sites.canCreate;
  const [open, setOpen] = useState(false);
  const all = list.data ?? [];
  const items = all.filter((m) => (!series || m.series === series) && (status === 'all' || m.status === status));
  const stats = useMemo(() => ({
    drafts: all.filter((m) => m.status === 'draft').length,
    pending: all.reduce((n, m) => n + m.tasks_pending, 0),
    open: all.reduce((n, m) => n + m.tasks_open, 0),
    decisions: all.filter((m) => m.meeting_date.slice(0, 4) === today().slice(0, 4)).reduce((n, m) => n + m.decisions, 0),
  }), [all]);
  const groups = useMemo(() => {
    const g: { key: string; items: MeetingSummary[] }[] = [];
    for (const m of items) { const k = m.meeting_date.slice(0, 7); const last = g[g.length - 1]; if (last?.key === k) last.items.push(m); else g.push({ key: k, items: [m] }); }
    return g;
  }, [items]);
  const seriesList = [...new Set(all.map((m) => m.series).filter(Boolean))];
  return (
    <>
      <nav className="breadcrumb body-m"><Link to="/werkzeuge">Werkzeuge</Link> / Besprechungen</nav>
      <PageHead title="Besprechungen" sub="Notizen mit Anwesenheit, Beschlüssen und Aufgaben – Aufgaben gehen direkt ins Kanban">
        {canEdit ? <button className="btn filled" onClick={() => setOpen(true)}><Icon name="add" size={20} /> Neue Besprechung</button> : null}
      </PageHead>
      <SitePicker page="besprechungen" />
      <div className="kpi-row">
        <div className="kpi tone-primary"><Icon name="presentation" size={28} /><div><div className="value"><CountUp text={all.length} /></div><div className="label">Besprechungen</div></div></div>
        <div className="kpi tone-tertiary"><Icon name="edit" size={28} /><div><div className="value"><CountUp text={stats.drafts} /></div><div className="label">Entwürfe</div></div></div>
        <div className="kpi tone-warning"><Icon name="list_check" size={28} /><div><div className="value"><CountUp text={stats.pending + stats.open} /></div><div className="label">offene Aufgaben{stats.pending ? ` (${stats.pending} nicht im Kanban)` : ''}</div></div></div>
        <div className="kpi tone-success"><Icon name="gavel" size={28} /><div><div className="value"><CountUp text={stats.decisions} /></div><div className="label">Beschlüsse {today().slice(0, 4)}</div></div></div>
      </div>
      <div className="wb-toolbar mt-toolbar">
        <div className="row wrap">
          <div className="search"><Icon name="search" /><input className="input" type="search" placeholder="Titel, Notizen, Punkte, Personen …" aria-label="Besprechungen durchsuchen"
            value={qInput} onChange={(e) => setQInput(e.target.value)} /></div>
          {seriesList.length ? (
            <div className="row wrap" role="group" aria-label="Reihe">
              <button type="button" className="chip filter" aria-pressed={!series} onClick={() => setSeries('')}>Alle Reihen</button>
              {seriesList.map((s) => <button key={s} type="button" className="chip filter" aria-pressed={series === s} onClick={() => setSeries(series === s ? '' : s)}>{s}</button>)}
            </div>
          ) : null}
        </div>
        <Segmented label="Status" value={status} onChange={setStatus} options={[{ value: 'all', label: 'Alle' }, { value: 'draft', label: 'Entwürfe' }, { value: 'final', label: 'Abgeschlossen' }]} />
      </div>
      <ErrorBanner error={list.error} />
      {list.loading && !list.data ? <ListSkeleton rows={4} /> : null}
      {list.data && items.length === 0 ? (
        <EmptyState icon="presentation" title={all.length ? 'Nichts gefunden' : 'Noch keine Besprechung'}>
          <p className="muted">{all.length ? 'Filter oder Suche anpassen.' : 'Lege die erste Besprechung an – Teilnehmende, Beschlüsse und Aufgaben werden direkt mitgeschrieben.'}</p>
        </EmptyState>
      ) : null}
      {groups.map((g) => (
        <section key={g.key} className="mt-month">
          <h2 className="title-s muted mt-month-title">{monthTitle(`${g.key}-01`)}</h2>
          <div className="mt-list">{g.items.map((m) => <MeetingCard key={m.id} m={m} showSite={sites.showSite} />)}</div>
        </section>
      ))}
      <NewMeetingDialog open={open} onClose={() => setOpen(false)} meetings={all} />
    </>
  );
}

// ---------------------------------------------------------------- Teilnahme (Anwesenheitsliste)
function Attendees({ list, onChange, editable, people }: {
  list: MeetingParticipant[]; onChange: (l: MeetingParticipant[]) => void; editable: boolean; people: MeetingMeta['people'];
}) {
  const [name, setName] = useState('');
  const counts = (['present', 'excused', 'absent', 'open'] as Attendance[]).map((a) => ({ a, n: list.filter((p) => p.attendance === a).length }));
  const add = () => {
    const n = name.trim();
    if (!n) return;
    if (list.some((p) => p.name.toLowerCase() === n.toLowerCase())) { setName(''); return; }
    const acc = people.find((p) => p.name.toLowerCase() === n.toLowerCase());
    onChange([...list, { name: acc?.name ?? n, person_sub: acc?.sub ?? null, function: '', attendance: 'open' }]);
    setName('');
  };
  const set = (i: number, patch: Partial<MeetingParticipant>) => onChange(list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <section className="card outlined mt-attendees" aria-labelledby="mt-att-h">
      <div className="row between">
        <h2 id="mt-att-h" className="title-m mt-0 mb-0"><Icon name="users_group" size={22} /> Anwesenheitsliste</h2>
        <span className="chip tone-neutral">{list.length}</span>
      </div>
      <div className="mt-att-sum">
        {counts.filter((c) => c.n || c.a !== 'open').map((c) => <span key={c.a} className={`chip ${ATTENDANCE[c.a].tone}`}><Icon name={ATTENDANCE[c.a].icon} size={14} /> {c.n} {ATTENDANCE[c.a].label.toLowerCase()}</span>)}
      </div>
      {editable && list.some((p) => p.attendance === 'open') ? (
        <button className="btn text small" onClick={() => onChange(list.map((p) => (p.attendance === 'open' ? { ...p, attendance: 'present' } : p)))}><Icon name="done_all" size={18} /> Alle offenen anwesend</button>
      ) : null}
      <ul className="mt-att-list">
        {list.map((p, i) => (
          <li key={`${p.name}-${i}`} className={`mt-att-row att-${p.attendance}`}>
            <span className="mt-att-avatar" aria-hidden="true">{initials(p.name)}</span>
            <span className="mt-att-who">
              <span className="mt-att-name">{p.name}{p.person_sub ? <Icon name="user_check" size={14} title="Werkbank-Konto" /> : null}</span>
              {editable ? <input className="input dense mt-att-fn" maxLength={80} placeholder="Funktion / Bereich" aria-label={`Funktion von ${p.name}`} value={p.function} onChange={(e) => set(i, { function: e.target.value })} />
                : p.function ? <span className="body-s muted">{p.function}</span> : null}
            </span>
            {editable ? (
              <span className="mt-att-toggle" role="radiogroup" aria-label={`Teilnahme von ${p.name}`}>
                {(['present', 'excused', 'absent'] as Attendance[]).map((a) => (
                  <button key={a} type="button" role="radio" aria-checked={p.attendance === a} className={`mt-att-btn ${a}`} title={ATTENDANCE[a].label}
                    onClick={() => set(i, { attendance: p.attendance === a ? 'open' : a })}><Icon name={ATTENDANCE[a].icon} size={18} /><span className="sr-only">{ATTENDANCE[a].label}</span></button>
                ))}
                <button type="button" className="icon-btn" title="Entfernen" aria-label={`${p.name} entfernen`} onClick={() => onChange(list.filter((_, j) => j !== i))}><Icon name="close" size={18} /></button>
              </span>
            ) : <span className={`chip ${ATTENDANCE[p.attendance].tone}`}>{ATTENDANCE[p.attendance].label}</span>}
          </li>
        ))}
      </ul>
      {list.length === 0 ? <p className="body-s muted">Noch niemand eingetragen.</p> : null}
      {editable ? (
        <div className="row mt-att-add">
          <input className="input" list="mt-people" maxLength={160} placeholder="Person hinzufügen" aria-label="Person hinzufügen" value={name}
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <datalist id="mt-people">{people.filter((p) => !list.some((x) => x.person_sub === p.sub)).map((p) => <option key={p.sub} value={p.name} />)}</datalist>
          <button className="btn tonal" disabled={!name.trim()} onClick={add}><Icon name="user_plus" size={20} /> Hinzufügen</button>
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------- Punkte (Beschlüsse, Aufgaben, Informationen)
function ItemRow({ it, editable, people, onChange, onRemove, onMove, onToTask, canTask }: {
  it: MeetingItem; editable: boolean; people: MeetingMeta['people']; canTask: boolean;
  onChange: (v: MeetingItem) => void; onRemove: () => void; onMove: (dir: -1 | 1) => void; onToTask: () => void;
}) {
  const k = ITEM_KIND[it.kind];
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const t = ref.current; if (t) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight + 2}px`; } }, [it.text]);
  const linked = !!it.task_id;
  return (
    <li className={`mt-item ${k.cls}`}>
      <span className="mt-item-icon" aria-hidden="true"><Icon name={k.icon} size={20} /></span>
      <div className="mt-item-body">
        {editable ? (
          <textarea ref={ref} className="textarea mt-item-text" rows={1} maxLength={1000} aria-label={k.label} value={it.text}
            placeholder={it.kind === 'decision' ? 'Was wurde beschlossen?' : it.kind === 'task' ? 'Was ist zu tun?' : 'Information'} onChange={(e) => onChange({ ...it, text: e.target.value })} />
        ) : <div className="mt-item-read">{it.text}</div>}
        {it.kind !== 'info' ? (
          <div className="mt-item-meta">
            {editable ? (
              <>
                <label className="mt-inline"><Icon name="person" size={16} /><span className="sr-only">Verantwortlich</span>
                  <input className="input dense" list="mt-people-all" maxLength={160} placeholder="Verantwortlich" value={it.owner_name}
                    onChange={(e) => { const v = e.target.value; const acc = people.find((p) => p.name.toLowerCase() === v.trim().toLowerCase()); onChange({ ...it, owner_name: v, owner_sub: acc?.sub ?? null }); }} /></label>
                {it.kind === 'task' ? <label className="mt-inline"><Icon name="calendar" size={16} /><span className="sr-only">Fällig</span>
                  <input className="input dense" type="date" value={it.due_date ?? ''} onChange={(e) => onChange({ ...it, due_date: e.target.value || null })} /></label> : null}
              </>
            ) : (
              <>
                {it.owner_name ? <span className="body-s"><Icon name="person" size={16} /> {it.owner_name}</span> : null}
                {it.due_date ? <span className="body-s"><Icon name="calendar" size={16} /> bis {fmtDate(it.due_date)}</span> : null}
              </>
            )}
            {it.kind === 'task' && it.task_moved ? <span className="chip tone-neutral"><Icon name="map_pin" size={14} /> an andere Dienststelle übergeben</span> : null}
            {it.kind === 'task' && linked && !it.task_moved ? (
              <Link to={`/aufgaben?id=${it.task_id}`} className={`chip mt-task-chip status-${it.task_status ?? 'open'}`} title="Im Kanban öffnen">
                <Icon name="external" size={14} /> #{it.task_number} · {it.task_column ?? TASK_STATUS_LABEL[it.task_status ?? 'open']}{it.task_assignee ? ` · ${it.task_assignee}` : ''}
              </Link>
            ) : null}
            {it.kind === 'task' && !linked && canTask ? (
              <button type="button" className="btn tonal small" disabled={!it.text.trim()} onClick={onToTask}><Icon name="arrow_line" size={16} /> Ins Kanban</button>
            ) : null}
          </div>
        ) : null}
      </div>
      {editable ? (
        <span className="mt-item-tools">
          <button className="icon-btn" aria-label="Nach oben" title="Nach oben" onClick={() => onMove(-1)}><Icon name="arrow_up" size={18} /></button>
          <button className="icon-btn" aria-label="Nach unten" title="Nach unten" onClick={() => onMove(1)}><Icon name="arrow_down" size={18} /></button>
          <button className="icon-btn" aria-label={`${k.label} entfernen`} title={linked ? 'Entfernen (die Aufgabe im Kanban bleibt)' : 'Entfernen'} onClick={onRemove}><Icon name="close" size={18} /></button>
        </span>
      ) : null}
    </li>
  );
}

/** Ins Kanban übernehmen: Projekt, Priorität, Zuständige (laut Protokoll oder fest) */
function ToTaskDialog({ open, count, meta, onClose, onConfirm, busy }: {
  open: boolean; count: number; meta: MeetingMeta | null; busy: boolean; onClose: () => void;
  onConfirm: (b: { project_id: string | null; priority: TaskPriority; assignee_subs?: string[] }) => void;
}) {
  const [project, setProject] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('normal');
  const { me } = useAuth();
  const [byProtocol, setByProtocol] = useState(true);
  const [people, setPeople] = useState<string[]>([]);
  useEffect(() => { if (open) { setProject(''); setPriority('normal'); setByProtocol(true); setPeople([]); } }, [open]);
  return (
    <Dialog open={open} title={count === 1 ? 'Aufgabe ins Kanban übernehmen' : `${count} Aufgaben ins Kanban übernehmen`} onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !count} onClick={() => onConfirm({ project_id: project || null, priority,
          ...(byProtocol ? {} : { assignee_subs: people }) })}><Icon name="list_check" size={20} /> Übernehmen</button></>}>
      <p className="body-m mt-0">Die Aufgabe landet in der ersten Spalte „Offen“ mit Schlagwort <span className="chip tone-neutral">Besprechung</span>, Fälligkeit aus dem Protokoll und einem Hinweis auf diese Besprechung.</p>
      <div className="form-grid two">
        <div className="field"><label htmlFor="mt-tt-a">Zuständig</label>
          <select id="mt-tt-a" className="select" value={byProtocol ? 'protocol' : 'pick'} onChange={(e) => setByProtocol(e.target.value === 'protocol')}>
            <option value="protocol">wie im Protokoll (wenn möglich)</option>
            <option value="pick">selbst auswählen</option>
          </select>
          {byProtocol ? null : <PeoplePicker id="mt-tt-people" value={people} people={meta?.task_people ?? []} me={me.sub} onChange={setPeople} />}
          <span className="supporting">Nur Personen, die Aufgaben bearbeiten dürfen.</span></div>
        <div className="field"><label htmlFor="mt-tt-p">Priorität</label>
          <select id="mt-tt-p" className="select" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
            <option value="low">Niedrig</option><option value="normal">Normal</option><option value="high">Hoch</option><option value="urgent">Dringend</option>
          </select></div>
        <div className="field span-2"><label htmlFor="mt-tt-pr">Projekt (optional)</label>
          <select id="mt-tt-pr" className="select" value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">ohne Projekt</option>
            {(meta?.projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Druckansicht (Protokoll)
function PrintProtocol({ m }: { m: Meeting }) {
  const byKind = (k: MeetingItemKind) => m.items.filter((i) => i.kind === k);
  return (
    <article className="mt-print print-area" aria-hidden="true">
      <h1>{m.title}</h1>
      <table className="mt-print-head"><tbody>
        {m.series ? <tr><th>Reihe</th><td>{m.series}</td></tr> : null}
        <tr><th>Datum</th><td>{weekday(m.meeting_date)}, {fmtDate(m.meeting_date)}{timeText(m) ? `, ${timeText(m)}` : ''}</td></tr>
        {m.location ? <tr><th>Ort</th><td>{m.location}</td></tr> : null}
        {m.chair ? <tr><th>Leitung</th><td>{m.chair}</td></tr> : null}
        {m.minute_taker ? <tr><th>Protokoll</th><td>{m.minute_taker}</td></tr> : null}
        <tr><th>Stand</th><td>{m.status === 'final' ? `abgeschlossen am ${fmtDateTime(m.finalized_at)} von ${m.finalized_by}` : `Entwurf, zuletzt geändert ${fmtDateTime(m.updated_at)}`}</td></tr>
      </tbody></table>
      <h2>Teilnehmende</h2>
      <table className="mt-print-table"><thead><tr><th>Name</th><th>Funktion / Bereich</th><th>Teilnahme</th></tr></thead><tbody>
        {m.participants.map((p, i) => <tr key={i}><td>{p.name}</td><td>{p.function}</td><td>{ATTENDANCE[p.attendance].label}</td></tr>)}
      </tbody></table>
      {m.agenda ? <><h2>Tagesordnung</h2><div className="mt-print-text">{m.agenda}</div></> : null}
      {m.notes ? <><h2>Notizen</h2><div className="mt-print-text">{m.notes}</div></> : null}
      {byKind('decision').length ? <><h2>Beschlüsse</h2><ol>{byKind('decision').map((i, n) => <li key={n}>{i.text}{i.owner_name ? ` (verantwortlich: ${i.owner_name})` : ''}</li>)}</ol></> : null}
      {byKind('task').length ? <><h2>Aufgaben</h2><table className="mt-print-table"><thead><tr><th>Aufgabe</th><th>Verantwortlich</th><th>Fällig</th><th>Kanban</th></tr></thead><tbody>
        {byKind('task').map((i, n) => <tr key={n}><td>{i.text}</td><td>{i.owner_name}</td><td>{i.due_date ? fmtDate(i.due_date) : ''}</td><td>{i.task_number ? `#${i.task_number} ${TASK_STATUS_LABEL[i.task_status ?? 'open']}` : i.task_moved ? 'an andere Dienststelle übergeben' : ''}</td></tr>)}
      </tbody></table></> : null}
      {byKind('info').length ? <><h2>Informationen</h2><ul>{byKind('info').map((i, n) => <li key={n}>{i.text}</li>)}</ul></> : null}
    </article>
  );
}

// ---------------------------------------------------------------- Detail / Bearbeiten
type Draft = Pick<Meeting, 'title' | 'series' | 'meeting_date' | 'start_time' | 'end_time' | 'location' | 'chair' | 'minute_taker' | 'agenda' | 'notes' | 'participants' | 'items'>;
const toDraft = (m: Meeting): Draft => ({ title: m.title, series: m.series, meeting_date: m.meeting_date, start_time: m.start_time, end_time: m.end_time, location: m.location,
  chair: m.chair, minute_taker: m.minute_taker, agenda: m.agenda, notes: m.notes, participants: m.participants.map((p) => ({ ...p })), items: m.items.map((i) => ({ ...i })) });
const payload = (d: Draft) => ({ ...d, start_time: d.start_time || null, end_time: d.end_time || null,
  participants: d.participants.map(({ name, person_sub, function: fn, attendance }) => ({ name, person_sub, function: fn, attendance })),
  items: d.items.filter((i) => i.text.trim()).map(({ id, kind, text, owner_name, owner_sub, due_date }) => ({ id, kind, text, owner_name: kind === 'info' ? '' : owner_name, owner_sub: kind === 'info' ? null : owner_sub, due_date: kind === 'task' ? due_date : null })) });

export function MeetingDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const snack = useSnackbar();
  const d = useApi(() => api.get<Meeting>(`/api/meetings/${id}`), [id]);
  const meta = useApi(() => (d.data ? api.get<MeetingMeta>('/api/meetings/meta', { site: d.data.site_id }) : Promise.resolve(null)), [d.data?.site_id]);
  const all = useApi(() => (d.data ? api.get<MeetingSummary[]>('/api/meetings', { site: d.data.site_id }) : Promise.resolve([] as MeetingSummary[])), [d.data?.site_id]);
  const sites = useSites('besprechungen');
  const canEdit = sites.canEdit(d.data?.site_id);
  const { busy, error, save, setError } = useSaver();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [toTask, setToTask] = useState<{ item: string | null; count: number } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [followOpen, setFollowOpen] = useState(false);
  const m = d.data;
  useDetailTitle(m?.title);
  useEffect(() => { if (m) setDraft(toDraft(m)); }, [m]);
  const editable = canEdit && m?.status === 'draft';
  const dirty = !!(m && draft && JSON.stringify(payload(draft)) !== JSON.stringify(payload(toDraft(m))));
  // Ungespeicherte Änderungen nicht stillschweigend verlieren
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  const persist = async (): Promise<Meeting | null> => {
    if (!m || !draft) return null;
    if (!dirty) return m;
    let saved: Meeting | null = null;
    const ok = await save(async () => { saved = await api.put<Meeting>(`/api/meetings/${m.id}`, { ...payload(draft), version: m.version }); }, 'Gespeichert');
    if (ok && saved) d.setData(saved);
    return ok ? saved : null;
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === 's' && editable) { e.preventDefault(); void persist(); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  if (!m || !draft) return <>{d.error ? <ErrorBanner error={d.error} /> : <ListSkeleton rows={6} />}</>;
  const people = meta.data?.people ?? [];
  const canTask = !!m.can_create_tasks && canEdit;
  const pending = draft.items.filter((i) => i.kind === 'task' && !i.task_id && i.text.trim()).length;
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((x) => (x ? { ...x, [k]: v } : x));
  const setItem = (i: number, v: MeetingItem) => set('items', draft.items.map((x, j) => (j === i ? v : x)));
  const addItem = (kind: MeetingItemKind) => set('items', [...draft.items, { id: null, kind, text: '', owner_name: '', owner_sub: null, due_date: null }]);
  const moveItem = (i: number, dir: -1 | 1) => { const n = [...draft.items]; const j = i + dir; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j]!, n[i]!]; set('items', n); };
  const action = (path: string, msg: string, win?: Win) => save(async () => { d.setData(await api.post<Meeting>(`/api/meetings/${m.id}/${path}`)); }, msg, undefined, win);
  const openToTask = async (index: number | null) => {
    // Neue oder geänderte Punkte erst speichern (die Übernahme arbeitet mit dem gespeicherten Stand)
    const saved = editable ? await persist() : m;
    if (!saved) return;
    if (index === null) { setToTask({ item: null, count: saved.items.filter((i) => i.kind === 'task' && !i.task_id).length }); return; }
    // gespeicherte Reihenfolge = Entwurf ohne leere Punkte
    const pos = draft.items.slice(0, index).filter((i) => i.text.trim()).length;
    const target = draft.items[index]!.id ? saved.items.find((i) => i.id === draft.items[index]!.id) : saved.items[pos];
    if (target?.id && target.kind === 'task' && !target.task_id) setToTask({ item: target.id, count: 1 });
  };
  const doToTask = (b: { project_id: string | null; priority: TaskPriority; assignee_subs?: string[] }) => {
    if (!toTask) return;
    void save(async () => {
      const r = await api.post<{ created: { number: number }[]; meeting: Meeting }>(toTask.item ? `/api/meetings/${m.id}/items/${toTask.item}/task` : `/api/meetings/${m.id}/tasks`, b);
      d.setData(r.meeting);
      snack(r.created.length === 1 ? `Aufgabe #${r.created[0]!.number} im Kanban angelegt` : `${r.created.length} Aufgaben im Kanban angelegt`);
    }, 'Übernommen', () => setToTask(null));
  };
  const counts = { decision: draft.items.filter((i) => i.kind === 'decision').length, task: draft.items.filter((i) => i.kind === 'task').length, info: draft.items.filter((i) => i.kind === 'info').length };
  return (
    <>
      <div className="row no-print"><nav className="breadcrumb body-m"><Link to="/werkzeuge">Werkzeuge</Link> / <Link to="/werkzeuge/besprechungen">Besprechungen</Link></nav></div>
      <div className="mt-head no-print">
        <div className="mt-head-main">
          {editable ? (
            <input className="input mt-title-input" maxLength={160} aria-label="Titel" value={draft.title} onChange={(e) => set('title', e.target.value)} />
          ) : <h1 className="headline-m mt-0 mb-0">{m.title}</h1>}
          <div className="row wrap mt-head-chips">
            {m.series ? <span className="chip tone-primary"><Icon name="history" size={16} /> {m.series}</span> : null}
            <span className="chip tone-neutral"><Icon name="calendar" size={16} /> {weekday(m.meeting_date)}, {fmtDate(m.meeting_date)}{timeText(m) ? ` · ${timeText(m)}` : ''}</span>
            {m.location ? <span className="chip tone-neutral"><Icon name="map_pin" size={16} /> {m.location}</span> : null}
            {sites.sites.length > 1 ? <span className="chip tone-neutral" title="Dienststelle"><Icon name="users_group" size={16} /> {m.site_name}</span> : null}
            <span className={`chip ${m.status === 'final' ? 'tone-success' : 'tone-neutral'}`}>{m.status === 'final' ? `Abgeschlossen ${fmtDate(m.finalized_at)} · ${m.finalized_by}` : 'Entwurf'}</span>
          </div>
        </div>
        <div className="row wrap mt-head-actions">
          {editable ? <button className="btn filled" disabled={busy || !dirty || !draft.title.trim()} onClick={() => void persist()} title="Speichern (Strg+S)"><Icon name="save" size={20} /> {dirty ? 'Speichern' : 'Gespeichert'}</button> : null}
          {canTask && pending ? <button className="btn tonal" disabled={busy} onClick={() => void openToTask(null)}><Icon name="list_check" size={20} /> {pending} ins Kanban</button> : null}
          <button className="btn text" onClick={() => window.print()} title="Drucken oder als PDF speichern"><Icon name="print" size={20} /> Drucken / PDF</button>
          {canEdit && m.status === 'draft' ? <button className="btn text" disabled={busy || !draft.title.trim()} onClick={() => void (async () => { if (await persist()) await action('finalize', 'Besprechung abgeschlossen', { title: 'Besprechung abgeschlossen', sub: draft.title }); })()}><Icon name="done_all" size={20} /> Abschließen</button> : null}
          {canEdit && m.status === 'final' && m.can_reopen ? <button className="btn text" disabled={busy} onClick={() => void action('reopen', 'Wieder geöffnet')}><Icon name="undo" size={20} /> Wieder öffnen</button> : null}
          {canEdit ? <button className="btn text" onClick={() => setFollowOpen(true)}><Icon name="calendar" size={20} /> Folgetermin</button> : null}
          {canEdit && m.can_reopen ? <button className="btn text danger-text" onClick={() => setConfirmDel(true)}><Icon name="delete" size={20} /> Löschen</button> : null}
        </div>
      </div>
      <div className="no-print">
        <ErrorBanner error={error} />
        {!canEdit ? <ReadOnlyNote /> : null}
        {canEdit && m.status === 'final' ? <div className="banner tone-neutral"><Icon name="lock" /><span>Abgeschlossen – nur noch lesen. Aufgaben lassen sich weiter ins Kanban übernehmen.{m.can_reopen ? ' Zum Ändern „Wieder öffnen“.' : ''}</span></div> : null}
      </div>
      <div className="mt-layout no-print">
        <div className="mt-main">
          {editable ? (
            <section className="card outlined">
              <div className="form-grid three">
                <div className="field"><label htmlFor="mt-series">Reihe</label><input id="mt-series" className="input" list="mt-series-detail" maxLength={80} value={draft.series} onChange={(e) => set('series', e.target.value)} />
                  <datalist id="mt-series-detail">{(meta.data?.series ?? []).map((s) => <option key={s} value={s} />)}</datalist></div>
                <div className="field"><label htmlFor="mt-date">Datum</label><input id="mt-date" className="input" type="date" value={draft.meeting_date} onChange={(e) => set('meeting_date', e.target.value)} /></div>
                <div className="field"><label htmlFor="mt-loc">Ort</label><input id="mt-loc" className="input" maxLength={120} value={draft.location} onChange={(e) => set('location', e.target.value)} /></div>
                <div className="field"><label htmlFor="mt-from">Beginn</label><input id="mt-from" className="input" type="time" value={draft.start_time ?? ''} onChange={(e) => set('start_time', e.target.value || null)} /></div>
                <div className="field"><label htmlFor="mt-to">Ende</label><input id="mt-to" className="input" type="time" value={draft.end_time ?? ''} onChange={(e) => set('end_time', e.target.value || null)} /></div>
                <div className="field"><label htmlFor="mt-chair">Leitung</label><input id="mt-chair" className="input" list="mt-people-all" maxLength={160} value={draft.chair} onChange={(e) => set('chair', e.target.value)} /></div>
                <div className="field"><label htmlFor="mt-minutes">Protokoll</label><input id="mt-minutes" className="input" list="mt-people-all" maxLength={160} value={draft.minute_taker} onChange={(e) => set('minute_taker', e.target.value)} /></div>
              </div>
            </section>
          ) : (m.chair || m.minute_taker) ? (
            <p className="body-m">{m.chair ? <><strong>Leitung:</strong> {m.chair}</> : null}{m.chair && m.minute_taker ? ' · ' : ''}{m.minute_taker ? <><strong>Protokoll:</strong> {m.minute_taker}</> : null}</p>
          ) : null}
          <datalist id="mt-people-all">{people.map((p) => <option key={p.sub} value={p.name} />)}</datalist>

          <section className="card outlined mt-text-card">
            <h2 className="title-m mt-0"><Icon name="clipboard_list" size={22} /> Tagesordnung</h2>
            {editable ? <textarea className="textarea" rows={4} maxLength={4000} aria-label="Tagesordnung" placeholder={'1. Lage\n2. Projekte\n3. Verschiedenes'} value={draft.agenda} onChange={(e) => set('agenda', e.target.value)} />
              : m.agenda ? <div className="mt-read-text">{m.agenda}</div> : <p className="body-s muted mb-0">Keine Tagesordnung.</p>}
          </section>

          <section className="card outlined mt-items-card" aria-labelledby="mt-items-h">
            <div className="row between wrap">
              <h2 id="mt-items-h" className="title-m mt-0 mb-0"><Icon name="gavel" size={22} /> Ergebnisse</h2>
              <span className="row wrap">
                {(Object.keys(ITEM_KIND) as MeetingItemKind[]).map((k) => <span key={k} className={`chip mt-count ${ITEM_KIND[k].cls}`}><Icon name={ITEM_KIND[k].icon} size={14} /> {counts[k]} {counts[k] === 1 ? ITEM_KIND[k].label : ITEM_KIND[k].plural}</span>)}
              </span>
            </div>
            {draft.items.length === 0 ? <p className="body-s muted">Noch keine Beschlüsse, Aufgaben oder Informationen.</p> : null}
            <ol className="mt-items">
              {draft.items.map((it, i) => (
                <ItemRow key={it.id ?? `new-${i}`} it={it} editable={editable} people={people} canTask={canTask} onChange={(v) => setItem(i, v)}
                  onRemove={() => set('items', draft.items.filter((_, j) => j !== i))} onMove={(dir) => moveItem(i, dir)} onToTask={() => void openToTask(i)} />
              ))}
            </ol>
            {editable ? (
              <div className="row wrap mt-add-items">
                {(Object.keys(ITEM_KIND) as MeetingItemKind[]).map((k) => <button key={k} className={`btn tonal small mt-add ${ITEM_KIND[k].cls}`} onClick={() => addItem(k)}><Icon name="add" size={18} /> {ITEM_KIND[k].add}</button>)}
              </div>
            ) : null}
          </section>

          <section className="card outlined mt-text-card">
            <h2 className="title-m mt-0"><Icon name="edit" size={22} /> Notizen</h2>
            {editable ? <textarea className="textarea" rows={10} maxLength={20000} aria-label="Notizen" placeholder="Verlauf der Besprechung, Diskussion, offene Fragen …" value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
              : m.notes ? <div className="mt-read-text">{m.notes}</div> : <p className="body-s muted mb-0">Keine Notizen.</p>}
            {editable ? <span className="body-s muted">{draft.notes.length.toLocaleString('de-DE')} / 20.000 Zeichen</span> : null}
          </section>
        </div>
        <aside className="mt-side">
          <Attendees list={draft.participants} onChange={(l) => set('participants', l)} editable={editable} people={people} />
          <p className="body-s muted">Angelegt von {m.created_by}, {fmtDateTime(m.created_at)} · zuletzt {m.updated_by}, {fmtDateTime(m.updated_at)}</p>
        </aside>
      </div>
      {editable && dirty ? <div className="mt-dirty no-print" role="status"><Icon name="edit" size={18} /> Ungespeicherte Änderungen
        <button className="btn filled small" disabled={busy || !draft.title.trim()} onClick={() => void persist()}>Speichern</button></div> : null}
      <PrintProtocol m={m} />

      <ToTaskDialog open={!!toTask} count={toTask?.count ?? 0} meta={meta.data} busy={busy} onClose={() => { setToTask(null); setError(null); }} onConfirm={doToTask} />
      <NewMeetingDialog open={followOpen} onClose={() => setFollowOpen(false)} meetings={all.data ?? []}
        preset={{ series: m.series, title: m.series ? `${m.series}` : `${m.title} (Folgetermin)`, follow: m.id }} />
      <Dialog open={confirmDel} title="Besprechung löschen?" onClose={() => setConfirmDel(false)}
        actions={<><button className="btn text" onClick={() => setConfirmDel(false)}>Abbrechen</button>
          <button className="btn danger" disabled={busy} onClick={() => void save(() => api.del(`/api/meetings/${m.id}`), 'Besprechung gelöscht', () => nav('/werkzeuge/besprechungen'))}>Löschen</button></>}>
        <p className="body-m mt-0">„{m.title}“ vom {fmtDate(m.meeting_date)} mit Anwesenheitsliste, Notizen und allen Punkten wird gelöscht. Aufgaben, die schon im Kanban sind, bleiben dort.</p>
      </Dialog>
    </>
  );
}
