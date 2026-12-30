/**
 * Onboarding: Abläufe für neue Admins, UHD-Mitarbeitende und Abteilungsleitungen – Schritte in vier Phasen zum Abhaken.
 * Admins legen Onboardings an (Vorlage je Rolle), haken ab und pflegen die Vorlagen.
 * Die neue Person sieht ihr eigenes Onboarding auf der Startseite (MyOnboardingCard) und hakt ihre eigenen Schritte ab.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { OnbOwner, OnbPhase, OnbRole, OnbStep, OnbTemplate, OnbTemplateStep, Onboarding } from '../api/types';
import { useAuth, useCanEdit } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { CountUp } from '../motion';
import { defaultTarget, OneSitePicker, SitePicker, SiteRequired, SiteSelect, useOneSite, useSites } from '../components/sites';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, ReadOnlyNote, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDate, fmtDateTime, initials } from '../util/format';

export const PHASES: { id: OnbPhase; label: string; short: string; icon: string }[] = [
  { id: 'before', label: 'Vor dem ersten Tag', short: 'Vorher', icon: 'calendar' },
  { id: 'day1', label: 'Erster Tag', short: 'Tag 1', icon: 'rocket' },
  { id: 'week1', label: 'Erste Woche', short: 'Woche 1', icon: 'calendar_stats' },
  { id: 'month1', label: 'Erster Monat', short: 'Monat 1', icon: 'trophy' },
];
export const OWNER: Record<OnbOwner, { label: string; icon: string; tone: string }> = {
  it: { label: 'IT', icon: 'settings', tone: 'tone-primary' },
  person: { label: 'Neue Person', icon: 'person', tone: 'tone-success' },
  mentor: { label: 'Pate/Patin', icon: 'users_group', tone: 'tone-tertiary' },
  lead: { label: 'Führungskraft', icon: 'star', tone: 'tone-warning' },
};
export const ROLE: Record<OnbRole, { label: string; icon: string; cls: string }> = {
  admin: { label: 'Admin', icon: 'shield_lock', cls: 'onb-role-admin' },
  uhd: { label: 'User-Help-Desk', icon: 'headset', cls: 'onb-role-uhd' },
  lead: { label: 'Abteilungsleitung', icon: 'users_group', cls: 'onb-role-lead' },
};

const pct = (o: { total: number; done: number }) => (o.total ? Math.round((o.done / o.total) * 100) : 0);
const today = () => new Date().toISOString().slice(0, 10);
function startText(d: string) {
  const days = Math.round((new Date(`${d}T00:00:00`).getTime() - new Date(`${today()}T00:00:00`).getTime()) / 86_400_000);
  if (days > 1) return `startet in ${days} Tagen`;
  if (days === 1) return 'startet morgen';
  if (days === 0) return 'erster Tag heute';
  return `seit ${-days} Tag${days === -1 ? '' : 'en'}`;
}

/** Fortschrittsring als SVG (Attribute statt Inline-Stile → strenge CSP) */
export function ProgressRing({ value, size = 64, stroke = 7, label }: { value: number; size?: number; stroke?: number; label?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg className={`onb-ring${value >= 100 ? ' complete' : ''}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label ?? `${value} % erledigt`}>
      <circle className="onb-ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" />
      {value > 0 ? <circle className="onb-ring-value" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" strokeLinecap="round"
        strokeDasharray={`${(c * value) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} /> : null}
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="onb-ring-text">{value >= 100 ? '✓' : `${value}%`}</text>
    </svg>
  );
}

function PhaseBar({ phases }: { phases: { phase: OnbPhase; total: number; done: number }[] }) {
  return (
    <ol className="onb-phasebar" aria-label="Phasen">
      {PHASES.map((p) => {
        const x = phases.find((y) => y.phase === p.id) ?? { total: 0, done: 0 };
        const state = x.total === 0 ? 'empty' : x.done === x.total ? 'done' : x.done > 0 ? 'partial' : 'open';
        return <li key={p.id} className={`onb-phase-pill ${state}`} title={`${p.label}: ${x.done}/${x.total}`}><span>{p.short}</span><em>{x.done}/{x.total}</em></li>;
      })}
    </ol>
  );
}

function Tabs() {
  return (
    <nav className="tabs" aria-label="Bereiche">
      <NavLink to="/werkzeuge/onboarding" end className="tab"><Icon name="rocket" size={20} /> Abläufe</NavLink>
      <NavLink to="/werkzeuge/onboarding/vorlagen" className="tab"><Icon name="list_check" size={20} /> Vorlagen</NavLink>
    </nav>
  );
}

// ---------------------------------------------------------------- Anlegen
function NewDialog({ open, onClose, preset }: { open: boolean; onClose: () => void; preset: { name: string; username: string; role: OnbRole } }) {
  const nav = useNavigate();
  const sites = useSites('onboarding');
  const [site, setSite] = useState('');
  const [f, setF] = useState({ person_name: '', username: '', role: 'uhd' as OnbRole, start_date: today(), mentor: '', note: '' });
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { if (open) { setF({ person_name: preset.name, username: preset.username, role: preset.role, start_date: today(), mentor: '', note: '' }); setSite(defaultTarget(sites)); setError(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preset.name, preset.username, preset.role, setError]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async () => {
    let id = '';
    if (await save(async () => { id = (await api.post<{ id: string }>('/api/onboarding', { ...f, ...(site ? { site_id: site } : {}) })).id; }, 'Onboarding gestartet')) nav(`/werkzeuge/onboarding/${id}`);
  };
  return (
    <Dialog open={open} title="Onboarding starten" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !f.person_name.trim() || !f.start_date} onClick={() => void submit()}><Icon name="rocket" size={20} /> Starten</button></>}>
      <ErrorBanner error={error} />
      <div className="onb-role-pick" role="radiogroup" aria-label="Rolle">
        {(Object.keys(ROLE) as OnbRole[]).map((r) => (
          <button key={r} type="button" role="radio" aria-checked={f.role === r} className={`onb-role-card ${ROLE[r].cls}`} onClick={() => setF((x) => ({ ...x, role: r }))}>
            <span className="onb-role-icon"><Icon name={ROLE[r].icon} /></span><strong>{ROLE[r].label}</strong>
          </button>
        ))}
      </div>
      <div className="form-grid two">
        <SiteSelect page="onboarding" id="onb-site" value={site} onChange={setSite} />
        <div className="field"><label htmlFor="onb-name">Name <span className="req">*</span></label><input id="onb-name" className="input" maxLength={120} value={f.person_name} onChange={set('person_name')} autoFocus /></div>
        <div className="field"><label htmlFor="onb-start">Erster Arbeitstag <span className="req">*</span></label><input id="onb-start" className="input" type="date" value={f.start_date} onChange={set('start_date')} /></div>
        <div className="field"><label htmlFor="onb-user">Anmeldename (optional)</label><input id="onb-user" className="input mono" maxLength={120} value={f.username} onChange={set('username')} placeholder="vorname.nachname" />
          <span className="supporting">Mit Anmeldename sieht die Person ihr Onboarding auf der Startseite.</span></div>
        <div className="field"><label htmlFor="onb-mentor">Pate/Patin</label><input id="onb-mentor" className="input" maxLength={120} value={f.mentor} onChange={set('mentor')} /></div>
      </div>
      <p className="body-s muted mb-0">Die Schritte kommen aus der Vorlage „{ROLE[f.role].label}“ und lassen sich danach je Person ergänzen.</p>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Übersicht
function OnbCard({ o, showSite }: { o: Onboarding; showSite: boolean }) {
  const p = pct(o);
  return (
    <Link to={`/werkzeuge/onboarding/${o.id}`} className={`onb-card ${ROLE[o.role].cls}${o.status !== 'active' ? ' closed' : ''}`}>
      <div className="onb-card-top">
        <span className="onb-avatar" aria-hidden="true">{initials(o.person_name)}</span>
        <div className="onb-card-who">
          <strong className="title-s">{o.person_name}</strong>
          <span className="body-s muted"><Icon name={ROLE[o.role].icon} size={16} /> {ROLE[o.role].label}</span>
        </div>
        <ProgressRing value={p} size={58} stroke={6} />
      </div>
      <div className="body-s muted onb-card-meta"><Icon name="calendar" size={16} /> {fmtDate(o.start_date)} · {o.status === 'active' ? startText(o.start_date) : o.status === 'done' ? 'abgeschlossen' : 'abgebrochen'}
        {o.mentor ? <> · <Icon name="users_group" size={16} /> {o.mentor}</> : null}
        {showSite ? <> · <Icon name="map_pin" size={16} /> {o.site_name}</> : null}</div>
      {o.phases ? <PhaseBar phases={o.phases} /> : null}
      {o.status === 'active' && o.next ? (
        <div className="onb-next"><span className="body-s muted onb-next-label">Als Nächstes</span><span className="body-s">{o.next.title}</span>
          <span className={`chip ${OWNER[o.next.owner].tone}`}>{OWNER[o.next.owner].label}</span></div>
      ) : null}
    </Link>
  );
}

export function OnboardingList() {
  const sites = useSites('onboarding');
  const { me } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [status, setStatus] = useState<'active' | 'closed'>('active');
  const list = useApi(() => api.get<Onboarding[]>('/api/onboarding', { status, ...sites.query }), [status, sites.site]);
  const canEdit = sites.canCreate;
  const [open, setOpen] = useState(!!sp.get('neu') && canEdit);
  const preset = { name: sp.get('name') ?? '', username: sp.get('neu') ?? '', role: (['admin', 'uhd', 'lead'].includes(sp.get('role') ?? '') ? sp.get('role') : 'uhd') as OnbRole };
  const items = list.data ?? [];
  const stats = useMemo(() => {
    const act = status === 'active' ? items : [];
    const soon = act.filter((o) => { const d = (new Date(`${o.start_date}T00:00:00`).getTime() - Date.now()) / 86_400_000; return d > -1 && d <= 7; }).length;
    const open = act.reduce((n, o) => n + (o.total - o.done), 0);
    return { count: act.length, soon, open, avg: act.length ? Math.round(act.reduce((n, o) => n + pct(o), 0) / act.length) : 0 };
  }, [items, status]);
  return (
    <>
      <nav className="breadcrumb body-m"><Link to="/werkzeuge">Werkzeuge</Link> / Onboarding intern</nav>
      <PageHead title="Onboarding intern" sub="Neue Admins, UHD-Mitarbeitende und Abteilungsleitungen Schritt für Schritt startklar machen">
        {canEdit ? <button className="btn filled" onClick={() => setOpen(true)}><Icon name="user_plus" size={20} /> Onboarding starten</button> : null}
      </PageHead>
      <Tabs />
      <SiteRequired>
      <SitePicker page="onboarding" />
      {status === 'active' ? (
        <div className="kpi-row onb-kpis">
          <div className="kpi tone-primary"><Icon name="rocket" size={28} /><div><div className="value"><CountUp text={stats.count} /></div><div className="label">laufend</div></div></div>
          <div className="kpi tone-tertiary"><Icon name="calendar" size={28} /><div><div className="value"><CountUp text={stats.soon} /></div><div className="label">starten in den nächsten 7 Tagen</div></div></div>
          <div className="kpi tone-warning"><Icon name="list_check" size={28} /><div><div className="value"><CountUp text={stats.open} /></div><div className="label">offene Schritte</div></div></div>
          <div className="kpi tone-success"><Icon name="chart_pie" size={28} /><div><div className="value"><CountUp text={stats.avg} /> %</div><div className="label">durchschnittlich erledigt</div></div></div>
        </div>
      ) : null}
      <div className="row between wrap">
        <Segmented label="Status" value={status} onChange={setStatus} options={[{ value: 'active', label: 'Laufend' }, { value: 'closed', label: 'Abgeschlossen' }]} />
      </div>
      <ErrorBanner error={list.error} />
      {list.loading && !list.data ? <ListSkeleton rows={3} /> : null}
      {list.data && items.length === 0 ? (
        <EmptyState icon="rocket" title={status === 'active' ? 'Gerade kein Onboarding' : 'Noch nichts abgeschlossen'}>
          {me.main ? <p className="muted">Beim Anlegen eines Kontos unter Einstellungen → Nutzer lässt sich das Onboarding direkt starten.</p> : null}
        </EmptyState>
      ) : null}
      <div className="onb-grid">{items.map((o) => <OnbCard key={o.id} o={o} showSite={sites.showSite} />)}</div>
      </SiteRequired>
      <NewDialog open={open} preset={preset} onClose={() => { setOpen(false); if (sp.get('neu') !== null) setSp({}, { replace: true }); }} />
    </>
  );
}

// ---------------------------------------------------------------- Schritte (auch für die eigene Sicht)
export function StepList({ steps, canCheck, onToggle, onDelete }: {
  steps: OnbStep[]; canCheck: (s: OnbStep) => boolean; onToggle: (s: OnbStep, done: boolean) => void; onDelete?: (s: OnbStep) => void;
}) {
  return (
    <div className="onb-timeline">
      {PHASES.map((p, i) => {
        const list = steps.filter((s) => s.phase === p.id);
        if (!list.length) return null;
        const done = list.filter((s) => s.done_at).length;
        return (
          <section key={p.id} className={`onb-phase${done === list.length ? ' done' : ''}`}>
            <div className="onb-phase-head">
              <span className="onb-phase-dot" aria-hidden="true">{done === list.length ? <Icon name="check" size={18} /> : i + 1}</span>
              <h2 className="title-m mt-0 mb-0">{p.label}</h2>
              <span className="chip tone-neutral">{done}/{list.length}</span>
            </div>
            <ul className="onb-steps">
              {list.map((s) => {
                const allowed = canCheck(s);
                return (
                  <li key={s.id} className={`onb-step${s.done_at ? ' done' : ''}`}>
                    <label className="onb-check">
                      <input type="checkbox" checked={!!s.done_at} disabled={!allowed} onChange={(e) => onToggle(s, e.target.checked)} aria-label={s.title} />
                      <span className="onb-box" aria-hidden="true"><Icon name="check" size={16} /></span>
                    </label>
                    <div className="onb-step-body">
                      <div className="onb-step-title">{s.title}</div>
                      {s.description ? <div className="body-s muted">{s.description}</div> : null}
                      <div className="onb-step-meta">
                        <span className={`chip ${OWNER[s.owner].tone}`}><Icon name={OWNER[s.owner].icon} size={14} /> {OWNER[s.owner].label}</span>
                        {s.done_at ? <span className="body-s muted">erledigt {fmtDateTime(s.done_at)} · {s.done_by}</span> : null}
                      </div>
                    </div>
                    <div className="onb-step-actions">
                      {s.link ? <Link to={s.link} className="btn text small"><Icon name="external" size={16} /> Öffnen</Link> : null}
                      {onDelete ? <button className="icon-btn" title="Schritt entfernen" aria-label={`Schritt entfernen: ${s.title}`} onClick={() => onDelete(s)}><Icon name="close" size={18} /></button> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function StepFields({ v, onChange, idp }: { v: OnbTemplateStep; onChange: (v: OnbTemplateStep) => void; idp: string }) {
  return (
    <div className="form-grid two">
      <div className="field"><label htmlFor={`${idp}-t`}>Schritt <span className="req">*</span></label><input id={`${idp}-t`} className="input" maxLength={160} value={v.title} onChange={(e) => onChange({ ...v, title: e.target.value })} /></div>
      <div className="field"><label htmlFor={`${idp}-p`}>Phase</label><select id={`${idp}-p`} className="select" value={v.phase} onChange={(e) => onChange({ ...v, phase: e.target.value as OnbPhase })}>{PHASES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></div>
      <div className="field"><label htmlFor={`${idp}-o`}>Zuständig</label><select id={`${idp}-o`} className="select" value={v.owner} onChange={(e) => onChange({ ...v, owner: e.target.value as OnbOwner })}>{(Object.keys(OWNER) as OnbOwner[]).map((o) => <option key={o} value={o}>{OWNER[o].label}</option>)}</select></div>
      <div className="field"><label htmlFor={`${idp}-l`}>Seite der Werkbank (optional)</label><input id={`${idp}-l`} className="input mono" maxLength={120} value={v.link} placeholder="/lager/transponder" onChange={(e) => onChange({ ...v, link: e.target.value })} /></div>
      <div className="field span-2"><label htmlFor={`${idp}-d`}>Hinweis</label><textarea id={`${idp}-d`} className="textarea" rows={2} maxLength={600} value={v.description} onChange={(e) => onChange({ ...v, description: e.target.value })} /></div>
    </div>
  );
}

// ---------------------------------------------------------------- Detail
export function OnboardingDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const snack = useSnackbar();
  const d = useApi(() => api.get<Onboarding>(`/api/onboarding/${id}`), [id]);
  const [adding, setAdding] = useState<OnbTemplateStep | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const { busy, error, save } = useSaver();
  const { me } = useAuth();
  const sites = useSites('onboarding');
  const canEdit = sites.canEdit(d.data?.site_id);
  const o = d.data;
  const [meta, setMeta] = useState({ person_name: '', username: '', start_date: '', mentor: '', note: '' });
  useEffect(() => { if (o) setMeta({ person_name: o.person_name, username: o.username, start_date: o.start_date, mentor: o.mentor, note: o.note }); }, [o]);
  if (!o) return <>{d.error ? <ErrorBanner error={d.error} /> : <ListSkeleton rows={6} />}</>;
  const steps = o.steps ?? [];
  const p = pct(o);
  const toggle = async (s: OnbStep, done: boolean) => {
    try { await api.put(`/api/onboarding/${o.id}/steps/${s.id}`, { done }); d.reload(); } catch (e) { snack(e instanceof Error ? e.message : 'Fehler'); }
  };
  const setStatus = (status: Onboarding['status']) => save(() => api.put(`/api/onboarding/${o.id}`, { ...meta, status }), status === 'done' ? 'Onboarding abgeschlossen' : status === 'active' ? 'Wieder geöffnet' : 'Onboarding abgebrochen', d.reload,
    status === 'done' ? { title: 'Onboarding abgeschlossen', sub: o.person_name, big: true } : undefined);
  return (
    <>
      <div className="row"><Link to="/werkzeuge/onboarding" className="btn text small"><Icon name="back" size={18} /> Alle Onboardings</Link></div>
      <div className={`onb-hero ${ROLE[o.role].cls}`}>
        <span className="onb-avatar large" aria-hidden="true">{initials(o.person_name)}</span>
        <div className="onb-hero-main">
          <h1 className="headline-m mt-0 mb-0">{o.person_name}</h1>
          <div className="row wrap onb-hero-chips">
            <span className="chip onb-role-chip"><Icon name={ROLE[o.role].icon} size={16} /> {ROLE[o.role].label}</span>
            <span className="chip tone-neutral"><Icon name="calendar" size={16} /> {fmtDate(o.start_date)} · {startText(o.start_date)}</span>
            {sites.sites.length > 1 ? <span className="chip tone-neutral"><Icon name="map_pin" size={16} /> {o.site_name}</span> : null}
            {o.mentor ? <span className="chip tone-neutral"><Icon name="users_group" size={16} /> Pate/Patin: {o.mentor}</span> : null}
            {o.username ? <span className="chip tone-neutral mono"><Icon name="person" size={16} /> {o.username}</span> : null}
            {o.status !== 'active' ? <span className="chip tone-success">{o.status === 'done' ? 'Abgeschlossen' : 'Abgebrochen'}</span> : null}
          </div>
          {o.phases ? null : <PhaseBar phases={PHASES.map((ph) => ({ phase: ph.id, total: steps.filter((s) => s.phase === ph.id).length, done: steps.filter((s) => s.phase === ph.id && s.done_at).length }))} />}
        </div>
        <div className="onb-hero-ring"><ProgressRing value={p} size={112} stroke={10} /><span className="body-s muted">{o.done} von {o.total} Schritten</span></div>
      </div>
      <ErrorBanner error={error} />
      {!canEdit ? <ReadOnlyNote /> : null}
      {canEdit ? <div className="row wrap onb-actions">
        <button className="btn tonal" onClick={() => setAdding({ phase: 'week1', title: '', description: '', owner: 'it', link: '' })}><Icon name="add" size={20} /> Schritt hinzufügen</button>
        <button className="btn text" onClick={() => setEditing(true)}><Icon name="edit" size={20} /> Angaben</button>
        <span className="spacer" />
        {o.status === 'active'
          ? <button className="btn filled" disabled={busy} onClick={() => void setStatus('done')}><Icon name="done_all" size={20} /> Abschließen</button>
          : <button className="btn tonal" disabled={busy} onClick={() => void setStatus('active')}><Icon name="undo" size={20} /> Wieder öffnen</button>}
        {me.role === 'admin' ? <button className="btn text danger-text" onClick={() => setConfirmDel(true)}><Icon name="delete" size={20} /> Löschen</button> : null}
      </div> : null}
      {p === 100 && o.status === 'active' ? <div className="banner tone-success"><Icon name="trophy" /><span>Alle Schritte erledigt – Zeit, das Onboarding abzuschließen.</span></div> : null}
      <StepList steps={steps} canCheck={() => canEdit && o.status === 'active'} onToggle={(s, v) => void toggle(s, v)}
        onDelete={canEdit && o.status === 'active' ? (s) => void save(() => api.del(`/api/onboarding/${o.id}/steps/${s.id}`), 'Schritt entfernt', d.reload) : undefined} />

      <Dialog open={!!adding} title="Schritt hinzufügen" onClose={() => setAdding(null)}
        actions={<><button className="btn text" onClick={() => setAdding(null)}>Abbrechen</button>
          <button className="btn filled" disabled={busy || !adding?.title.trim()} onClick={() => void save(() => api.post(`/api/onboarding/${o.id}/steps`, adding), 'Schritt hinzugefügt', () => { setAdding(null); d.reload(); })}>Hinzufügen</button></>}>
        <ErrorBanner error={error} />
        {adding ? <StepFields v={adding} onChange={setAdding} idp="onb-add" /> : null}
      </Dialog>
      <Dialog open={editing} title="Angaben" onClose={() => setEditing(false)}
        actions={<><button className="btn text" onClick={() => setEditing(false)}>Abbrechen</button>
          <button className="btn filled" disabled={busy || !meta.person_name.trim()} onClick={() => void save(() => api.put(`/api/onboarding/${o.id}`, { ...meta, status: o.status }), 'Gespeichert', () => { setEditing(false); d.reload(); })}>Speichern</button></>}>
        <ErrorBanner error={error} />
        <div className="form-grid two">
          <div className="field"><label htmlFor="om-n">Name</label><input id="om-n" className="input" maxLength={120} value={meta.person_name} onChange={(e) => setMeta({ ...meta, person_name: e.target.value })} /></div>
          <div className="field"><label htmlFor="om-s">Erster Arbeitstag</label><input id="om-s" className="input" type="date" value={meta.start_date} onChange={(e) => setMeta({ ...meta, start_date: e.target.value })} /></div>
          <div className="field"><label htmlFor="om-u">Anmeldename</label><input id="om-u" className="input mono" maxLength={120} value={meta.username} onChange={(e) => setMeta({ ...meta, username: e.target.value })} /></div>
          <div className="field"><label htmlFor="om-m">Pate/Patin</label><input id="om-m" className="input" maxLength={120} value={meta.mentor} onChange={(e) => setMeta({ ...meta, mentor: e.target.value })} /></div>
          <div className="field span-2"><label htmlFor="om-note">Notiz</label><textarea id="om-note" className="textarea" rows={3} maxLength={1000} value={meta.note} onChange={(e) => setMeta({ ...meta, note: e.target.value })} /></div>
        </div>
      </Dialog>
      <Dialog open={confirmDel} title="Onboarding löschen?" onClose={() => setConfirmDel(false)}
        actions={<><button className="btn text" onClick={() => setConfirmDel(false)}>Abbrechen</button>
          <button className="btn danger" disabled={busy} onClick={() => void save(() => api.del(`/api/onboarding/${o.id}`), 'Onboarding gelöscht', () => nav('/werkzeuge/onboarding'))}>Löschen</button></>}>
        <p className="body-m mt-0">Das Onboarding von {o.person_name} mit allen Häkchen wird gelöscht. Abgeschlossene Onboardings besser nur abschließen.</p>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- Vorlagen
export function OnboardingTemplates() {
  // Vorlagen gehören zu genau einer Dienststelle
  const { cur: cur0 } = useOneSite();
  const at = `?site=${cur0?.id ?? ''}`;
  const t = useApi(() => api.get<Record<OnbRole, OnbTemplate>>('/api/onboarding-templates', { site: cur0?.id }), [cur0?.id]);
  const [role, setRole] = useState<OnbRole>('admin');
  const [steps, setSteps] = useState<OnbTemplateStep[] | null>(null);
  const [edit, setEdit] = useState<{ i: number; v: OnbTemplateStep } | null>(null);
  const { busy, error, save } = useSaver();
  const canEdit = useCanEdit('onboarding') && !!cur0?.write;
  useEffect(() => { if (t.data) setSteps(t.data[role].steps.map((s) => ({ ...s }))); }, [t.data, role]);
  const cur = t.data?.[role];
  const dirty = !!(cur && steps && JSON.stringify(cur.steps) !== JSON.stringify(steps));
  const move = (i: number, dir: -1 | 1) => setSteps((l) => { if (!l) return l; const n = [...l]; const j = i + dir; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  return (
    <>
      <nav className="breadcrumb body-m"><Link to="/werkzeuge">Werkzeuge</Link> / Onboarding intern</nav>
      <PageHead title="Onboarding intern" sub="Vorlagen je Rolle – neue Onboardings übernehmen die Schritte beim Anlegen" />
      <Tabs />
      <SiteRequired>
      <OneSitePicker />
      <div className="row between wrap">
        <Segmented label="Rolle" value={role} onChange={setRole} options={(Object.keys(ROLE) as OnbRole[]).map((r) => ({ value: r, label: ROLE[r].label, icon: ROLE[r].icon }))} />
        <div className="row">
          {cur?.custom ? <span className="body-s muted">angepasst von {cur.updated_by}, {cur.updated_at ? fmtDateTime(cur.updated_at) : ''}</span> : <span className="body-s muted">Standardvorlage</span>}
          {cur?.custom && canEdit ? <button className="btn text" disabled={busy} onClick={() => void save(() => api.del(`/api/onboarding-templates/${role}${at}`), 'Standardvorlage wiederhergestellt', t.reload)}><Icon name="undo" size={20} /> Standard</button> : null}
          {canEdit ? <button className="btn tonal" onClick={() => setEdit({ i: -1, v: { phase: 'week1', title: '', description: '', owner: 'it', link: '' } })}><Icon name="add" size={20} /> Schritt</button> : null}
          {canEdit ? <button className="btn filled" disabled={!dirty || busy} onClick={() => void save(() => api.put(`/api/onboarding-templates/${role}${at}`, { steps }), 'Vorlage gespeichert', t.reload)}><Icon name="check" size={20} /> Speichern</button> : null}
        </div>
      </div>
      <ErrorBanner error={error ?? t.error} />
      {!steps ? <ListSkeleton rows={6} /> : (
        <div className="onb-tpl">
          {PHASES.map((p) => {
            const idx = steps.map((s, i) => ({ s, i })).filter((x) => x.s.phase === p.id);
            return (
              <section key={p.id} className="card outlined onb-tpl-phase">
                <h2 className="title-s mt-0"><Icon name={p.icon} size={20} /> {p.label} <span className="chip tone-neutral">{idx.length}</span></h2>
                {idx.length === 0 ? <p className="body-s muted">Keine Schritte.</p> : null}
                <ul className="onb-tpl-list">
                  {idx.map(({ s, i }) => (
                    <li key={i}>
                      <span className={`chip ${OWNER[s.owner].tone}`}>{OWNER[s.owner].label}</span>
                      <span className="onb-tpl-title">{s.title}{s.link ? <span className="mono body-s muted"> {s.link}</span> : null}</span>
                      {canEdit ? <span className="row nowrap">
                        <button className="icon-btn" aria-label="Nach oben" title="Nach oben" onClick={() => move(i, -1)}><Icon name="arrow_up" size={18} /></button>
                        <button className="icon-btn" aria-label="Nach unten" title="Nach unten" onClick={() => move(i, 1)}><Icon name="arrow_down" size={18} /></button>
                        <button className="icon-btn" aria-label={`Bearbeiten: ${s.title}`} title="Bearbeiten" onClick={() => setEdit({ i, v: { ...s } })}><Icon name="edit" size={18} /></button>
                        <button className="icon-btn" aria-label={`Entfernen: ${s.title}`} title="Entfernen" onClick={() => setSteps((l) => l!.filter((_, j) => j !== i))}><Icon name="close" size={18} /></button>
                      </span> : null}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {dirty ? <p className="body-s muted">Ungespeicherte Änderungen. Laufende Onboardings bleiben unverändert.</p> : null}
      </SiteRequired>
      <Dialog open={!!edit} title={edit?.i === -1 ? 'Schritt hinzufügen' : 'Schritt bearbeiten'} onClose={() => setEdit(null)}
        actions={<><button className="btn text" onClick={() => setEdit(null)}>Abbrechen</button>
          <button className="btn filled" disabled={!edit?.v.title.trim()} onClick={() => {
            if (!edit) return;
            setSteps((l) => (edit.i === -1 ? [...(l ?? []), edit.v] : l!.map((s, j) => (j === edit.i ? edit.v : s))));
            setEdit(null);
          }}>Übernehmen</button></>}>
        {edit ? <StepFields v={edit.v} onChange={(v) => setEdit({ ...edit, v })} idp="onb-tpl" /> : null}
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- Startseite der neuen Person
export function MyOnboardingCard() {
  const d = useApi(() => api.get<{ onboarding: Onboarding | null }>('/api/onboarding/mine'), []);
  const snack = useSnackbar();
  const o = d.data?.onboarding;
  if (!o) return null;
  const steps = o.steps ?? [];
  const toggle = async (s: OnbStep, done: boolean) => {
    try { await api.put(`/api/onboarding/mine/steps/${s.id}`, { done }); d.reload(); } catch (e) { snack(e instanceof Error ? e.message : 'Fehler'); }
  };
  return (
    <section className="card onb-mine">
      <div className="onb-mine-head">
        <ProgressRing value={pct(o)} size={84} stroke={8} />
        <div>
          <h2 className="title-l mt-0 mb-0">Willkommen, {o.person_name.split(' ')[0]}!</h2>
          <p className="body-m muted mt-0 mb-0">Dein Start als {ROLE[o.role].label}: {o.done} von {o.total} Schritten erledigt.{o.mentor ? ` Bei Fragen hilft ${o.mentor}.` : ''} Deine eigenen Schritte hakst du hier selbst ab.</p>
        </div>
      </div>
      <StepList steps={steps} canCheck={(s) => s.owner === 'person'} onToggle={(s, v) => void toggle(s, v)} />
    </section>
  );
}
