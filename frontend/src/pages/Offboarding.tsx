/**
 * Offboarding: das Gegenstück zum Onboarding. Austritt einer Person als Checkliste in drei Phasen und ein Live-Blick
 * auf alles, was die Person in der Werkbank noch hat (Geräte, Transponder, Aufgaben, Doku, Vault, Vertretungen, Konto).
 * Aufgaben und Doku-Verantwortung gehen per Knopf an die Nachfolge; Admins sperren das Konto direkt hier.
 * Abschließen mit offenen Punkten nur mit Begründung (wird festgehalten).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { OffInventory, OffInventoryKind, OffOwner, OffPerson, OffPhase, OffStep, OffTemplate, OffTemplateStep, Offboarding } from '../api/types';
import { useAuth, useCanEdit } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { CountUp } from '../motion';
import { defaultTarget, OneSitePicker, SitePicker, SiteRequired, SiteSelect, useOneSite, useSites } from '../components/sites';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, ReadOnlyNote, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDate, fmtDateTime, initials, VAULT_KIND_LABEL } from '../util/format';
import { ProgressRing } from './Onboarding';
import { TEAM_KIND } from './homeLabels';

/** Zeitraum eines Eintrags der Anwesenheit; Reihen können ohne Ende laufen */
const calSpan = (d: { start_date: string; end_date: string | null; recurring: boolean }) =>
  (d.recurring ? `wiederkehrend seit ${fmtDate(d.start_date)}, ${d.end_date ? `bis ${fmtDate(d.end_date)}` : 'ohne Ende'}` : `${fmtDate(d.start_date)} – ${fmtDate(d.end_date)}`);

export const OFF_PHASES: { id: OffPhase; label: string; short: string; icon: string }[] = [
  { id: 'before', label: 'Vor dem letzten Tag', short: 'Vorher', icon: 'calendar' },
  { id: 'lastday', label: 'Letzter Tag', short: 'Letzter Tag', icon: 'logout' },
  { id: 'after', label: 'Danach', short: 'Danach', icon: 'lock' },
];
export const OFF_OWNER: Record<OffOwner, { label: string; icon: string; tone: string }> = {
  it: { label: 'IT', icon: 'settings', tone: 'tone-primary' },
  uhd: { label: 'User-Help-Desk', icon: 'headset', tone: 'tone-success' },
  lead: { label: 'Führungskraft', icon: 'star', tone: 'tone-warning' },
};
/** Bereiche der offenen Punkte (Reihenfolge wie auf der Seite) */
export const OPEN_LABEL: Record<OffInventoryKind | 'steps', { label: string; one: string; icon: string }> = {
  account: { label: 'Konto aktiv', one: 'Konto aktiv', icon: 'user_check' },
  devices: { label: 'Geräte', one: 'Gerät', icon: 'laptop' },
  transponders: { label: 'Transponder', one: 'Transponder', icon: 'key' },
  tasks: { label: 'Aufgaben', one: 'Aufgabe', icon: 'list_check' },
  recurrences: { label: 'Wiederkehrend', one: 'Wiederkehrend', icon: 'repeat' },
  docs: { label: 'Doku', one: 'Doku', icon: 'book' },
  vault: { label: 'Vault', one: 'Vault', icon: 'lock' },
  deputy: { label: 'Vertretungen', one: 'Vertretung', icon: 'calendar_user' },
  oncall: { label: 'Rufbereitschaft', one: 'Rufbereitschaft', icon: 'phone_call' },
  mentor: { label: 'Patenschaften', one: 'Patenschaft', icon: 'users_group' },
  steps: { label: 'Schritte', one: 'Schritt', icon: 'clipboard_list' },
};

const pct = (o: { total: number; done: number }) => (o.total ? Math.round((o.done / o.total) * 100) : 0);
const today = () => new Date().toISOString().slice(0, 10);
const daysTo = (d: string) => Math.round((new Date(`${d}T00:00:00`).getTime() - new Date(`${today()}T00:00:00`).getTime()) / 86_400_000);
function lastDayText(d: string) {
  const days = daysTo(d);
  if (days > 1) return `letzter Tag in ${days} Tagen`;
  if (days === 1) return 'letzter Tag morgen';
  if (days === 0) return 'heute letzter Tag';
  return `ausgeschieden vor ${-days} Tag${days === -1 ? '' : 'en'}`;
}
/** Personenschlüssel wie im Lager (Konto, sonst Name) */
const stockKey = (o: Offboarding) => (o.person_sub ? `sub:${o.person_sub}` : `name:${o.person_name.trim().toLowerCase()}`);

function OpenChips({ open, max = 6 }: { open: Offboarding['open']; max?: number }) {
  const list = Object.entries(open ?? {}).filter(([, n]) => n) as [keyof typeof OPEN_LABEL, number][];
  if (!list.length) return null;
  return (
    <div className="row wrap off-open-chips">
      {list.slice(0, max).map(([k, n]) => <span key={k} className="chip tone-warning"><Icon name={OPEN_LABEL[k].icon} size={14} /> {k === 'account' ? OPEN_LABEL[k].label : `${n} ${n === 1 ? OPEN_LABEL[k].one : OPEN_LABEL[k].label}`}</span>)}
      {list.length > max ? <span className="chip tone-neutral">+{list.length - max}</span> : null}
    </div>
  );
}

function PhaseBar({ phases }: { phases: { phase: OffPhase; total: number; done: number }[] }) {
  return (
    <ol className="onb-phasebar off-phasebar" aria-label="Phasen">
      {OFF_PHASES.map((p) => {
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
      <NavLink to="/werkzeuge/offboarding" end className="tab"><Icon name="user_x" size={20} /> Abläufe</NavLink>
      <NavLink to="/werkzeuge/offboarding/vorlage" className="tab"><Icon name="list_check" size={20} /> Vorlage</NavLink>
    </nav>
  );
}

// ---------------------------------------------------------------- Person wählen (Werkbank-Personen und Keycloak-Konten)
type Pick = { name: string; sub: string | null; username: string };
function OffPersonPicker({ id, label, site, value, onChange, onlyWerkbank, hint, autoFocus, required }: {
  id: string; label: string; site: string; required?: boolean; value: Pick; onChange: (p: Pick) => void; onlyWerkbank?: boolean; hint?: string; autoFocus?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<{ people: OffPerson[]; error: string | null } | null>(null);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const q = value.name.trim();
  useEffect(() => {
    if (!open || q.length < 2 || value.sub) { setRes(null); return; }
    let alive = true;
    const t = window.setTimeout(() => {
      api.get<{ people: OffPerson[]; error: string | null }>('/api/offboarding/people', { q, site, own: onlyWerkbank ? '1' : undefined }).then((r) => { if (alive) { setRes(r); setActive(0); } }).catch(() => alive && setRes(null));
    }, 250);
    return () => { alive = false; window.clearTimeout(t); };
  }, [q, open, value.sub, site, onlyWerkbank]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const options = (res?.people ?? []).filter((p) => !onlyWerkbank || p.werkbank_role);
  const choose = (p: OffPerson) => { onChange({ name: p.name, sub: p.sub, username: p.username }); setOpen(false); };
  return (
    <div className="field person-picker" ref={box}>
      <label htmlFor={id}>{label}{required ? <span className="req"> *</span> : null}</label>
      <div className="person-input">
        <input id={id} className="input" value={value.name} autoComplete="off" autoFocus={autoFocus} maxLength={160}
          role="combobox" aria-expanded={open && options.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" placeholder="Name oder Anmeldename suchen …"
          onFocus={() => setOpen(true)}
          onChange={(e) => { onChange({ name: e.target.value, sub: null, username: '' }); setOpen(true); }}
          onKeyDown={(e) => {
            if (!open || !options.length) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(options.length - 1, i + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
            if (e.key === 'Enter') { e.preventDefault(); choose(options[active]!); }
            if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
          }} />
        {open && options.length ? (
          <ul id={`${id}-list`} className="person-list" role="listbox">
            {options.map((o, i) => (
              <li key={o.sub} role="option" aria-selected={i === active} className={i === active ? 'active' : ''}
                onMouseDown={(e) => { e.preventDefault(); choose(o); }} onMouseEnter={() => setActive(i)}>
                <span className="row nowrap"><Icon name={o.werkbank_role ? 'user_check' : 'person'} size={18} />
                  <span className="grow"><strong>{o.name}</strong><span className="body-s muted"> {o.username}{o.werkbank_role ? ' · Werkbank' : ''}{o.enabled === false ? ' · gesperrt' : ''}</span></span></span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {value.sub ? (
        <span className="supporting row nowrap"><Icon name="user_check" size={16} /> Konto <strong className="mono">{value.username || 'verknüpft'}</strong>
          <button type="button" className="btn text small" onClick={() => onChange({ ...value, sub: null, username: '' })}>lösen</button></span>
      ) : <span className="supporting">{hint}{res?.error ? ` Keycloak: ${res.error}` : ''}</span>}
    </div>
  );
}

// ---------------------------------------------------------------- Anlegen / Angaben
type Meta = { person: Pick; last_day: string; successor: Pick; note: string };
const metaBody = (m: Meta) => ({ person_name: m.person.name.trim(), person_sub: m.person.sub, person_username: m.person.username, last_day: m.last_day,
  successor_sub: m.successor.sub, note: m.note });
function MetaFields({ m, setM, site }: { m: Meta; setM: (m: Meta) => void; site: string }) {
  return (
    <div className="form-grid two">
      <OffPersonPicker id="off-person" label="Person" site={site} required value={m.person} onChange={(p) => setM({ ...m, person: p })} autoFocus
        hint="Mit Konto findet die Werkbank Aufgaben, Doku, Vault-Einträge und den Konto-Status. Ohne Konto nur über den Namen (Lager, Doku)." />
      <div className="field"><label htmlFor="off-day">Letzter Arbeitstag <span className="req">*</span></label>
        <input id="off-day" className="input" type="date" value={m.last_day} onChange={(e) => setM({ ...m, last_day: e.target.value })} /></div>
      <OffPersonPicker id="off-succ" label="Nachfolge" site={site} value={m.successor} onChange={(p) => setM({ ...m, successor: p })} onlyWerkbank
        hint={m.successor.name.trim() && !m.successor.sub ? 'Bitte eine Person aus der Liste wählen (nur Personen mit Werkbank-Zugang).' : 'Übernimmt auf Knopfdruck Aufgaben und Doku-Verantwortung.'} />
      <div className="field span-2"><label htmlFor="off-note">Notiz</label>
        <textarea id="off-note" className="textarea" rows={3} maxLength={1000} value={m.note} placeholder="z. B. Ticket der Personalmeldung, Besonderheiten" onChange={(e) => setM({ ...m, note: e.target.value })} /></div>
    </div>
  );
}

function NewDialog({ open, onClose, preset }: { open: boolean; onClose: () => void; preset: Pick }) {
  const nav = useNavigate();
  const empty: Meta = { person: preset, last_day: today(), successor: { name: '', sub: null, username: '' }, note: '' };
  const [m, setM] = useState<Meta>(empty);
  const sites = useSites('offboarding');
  const [site, setSite] = useState('');
  const { busy, error, save, setError } = useSaver();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) { setM({ ...empty, person: preset }); setSite(defaultTarget(sites)); setError(null); } }, [open, preset.name, preset.sub, setError]);
  const submit = async () => {
    let id = '';
    if (await save(async () => { id = (await api.post<{ id: string }>('/api/offboarding', { ...metaBody(m), ...(site ? { site_id: site } : {}) })).id; }, 'Offboarding gestartet')) nav(`/werkzeuge/offboarding/${id}`);
  };
  const succBad = !!m.successor.name.trim() && !m.successor.sub;
  return (
    <Dialog open={open} title="Offboarding starten" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !m.person.name.trim() || !m.last_day || succBad} onClick={() => void submit()}><Icon name="user_x" size={20} /> Starten</button></>}>
      <ErrorBanner error={error} />
      <SiteSelect page="offboarding" id="off-site" value={site} onChange={(id) => { setSite(id); setM({ ...m, successor: { name: '', sub: null, username: '' } }); }} />
      <MetaFields m={m} setM={setM} site={site} />
      <p className="body-s muted mb-0">Die Schritte kommen aus der Vorlage und lassen sich danach je Person ergänzen.</p>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Übersicht
function OffCard({ o, showSite }: { o: Offboarding; showSite: boolean }) {
  const days = daysTo(o.last_day);
  return (
    <Link to={`/werkzeuge/offboarding/${o.id}`} className={`onb-card off-card${o.status !== 'active' ? ' closed' : ''}${o.status === 'active' && days <= 0 ? ' due' : ''}`}>
      <div className="onb-card-top">
        <span className="onb-avatar" aria-hidden="true">{initials(o.person_name)}</span>
        <div className="onb-card-who">
          <strong className="title-s">{o.person_name}</strong>
          <span className="body-s muted"><Icon name="calendar" size={16} /> {fmtDate(o.last_day)} · {o.status === 'active' ? lastDayText(o.last_day) : o.status === 'done' ? 'abgeschlossen' : 'abgebrochen'}</span>
        </div>
        <ProgressRing value={pct(o)} size={58} stroke={6} />
      </div>
      {o.successor_name ? <div className="body-s muted onb-card-meta"><Icon name="arrows_exchange" size={16} /> Nachfolge: {o.successor_name}</div> : null}
      {showSite ? <div className="body-s muted onb-card-meta"><Icon name="map_pin" size={16} /> {o.site_name}</div> : null}
      {o.phases ? <PhaseBar phases={o.phases} /> : null}
      {o.status === 'active' ? (Object.keys(o.open ?? {}).length
        ? <div className="onb-next"><span className="body-s muted onb-next-label">Noch bei der Person</span><OpenChips open={o.open} max={4} /></div>
        : <div className="onb-next"><span className="chip tone-success"><Icon name="check" size={14} /> Nichts mehr offen</span></div>) : null}
    </Link>
  );
}

export function OffboardingList() {
  const sites = useSites('offboarding');
  const [sp, setSp] = useSearchParams();
  const [status, setStatus] = useState<'active' | 'closed'>('active');
  const list = useApi(() => api.get<Offboarding[]>('/api/offboarding', { status, ...sites.query }), [status, sites.site]);
  const canEdit = sites.canCreate;
  const [open, setOpen] = useState(sp.get('neu') !== null && canEdit);
  const preset: Pick = { name: sp.get('name') ?? '', sub: sp.get('sub') || null, username: sp.get('neu') ?? '' };
  const items = list.data ?? [];
  const stats = useMemo(() => {
    const act = status === 'active' ? items : [];
    return {
      count: act.length,
      soon: act.filter((o) => { const d = daysTo(o.last_day); return d >= 0 && d <= 7; }).length,
      held: act.reduce((n, o) => n + Object.entries(o.open ?? {}).reduce((m, [, v]) => m + (v ?? 0), 0), 0),
      steps: act.reduce((n, o) => n + (o.total - o.done), 0),
    };
  }, [items, status]);
  return (
    <>
      <nav className="breadcrumb body-m"><Link to="/werkzeuge">Werkzeuge</Link> / Offboarding</nav>
      <PageHead title="Offboarding" sub="Austritte sauber abschließen: Geräte, Transponder, Aufgaben, Doku, Vault und Konto auf einen Blick">
        {canEdit ? <button className="btn filled" onClick={() => setOpen(true)}><Icon name="user_x" size={20} /> Offboarding starten</button> : null}
      </PageHead>
      <Tabs />
      <SiteRequired>
      <SitePicker page="offboarding" />
      {status === 'active' ? (
        <div className="kpi-row onb-kpis">
          <div className="kpi tone-primary"><Icon name="user_x" size={28} /><div><div className="value"><CountUp text={stats.count} /></div><div className="label">laufend</div></div></div>
          <div className="kpi tone-tertiary"><Icon name="calendar" size={28} /><div><div className="value"><CountUp text={stats.soon} /></div><div className="label">letzter Tag in den nächsten 7 Tagen</div></div></div>
          <div className="kpi tone-warning"><Icon name="package" size={28} /><div><div className="value"><CountUp text={stats.held} /></div><div className="label">Punkte noch bei Personen</div></div></div>
          <div className="kpi tone-success"><Icon name="list_check" size={28} /><div><div className="value"><CountUp text={stats.steps} /></div><div className="label">offene Schritte</div></div></div>
        </div>
      ) : null}
      <div className="row between wrap">
        <Segmented label="Status" value={status} onChange={setStatus} options={[{ value: 'active', label: 'Laufend' }, { value: 'closed', label: 'Abgeschlossen' }]} />
      </div>
      <ErrorBanner error={list.error} />
      {list.loading && !list.data ? <ListSkeleton rows={3} /> : null}
      {list.data && items.length === 0 ? (
        <EmptyState icon="user_x" title={status === 'active' ? 'Gerade kein Offboarding' : 'Noch nichts abgeschlossen'}>
          <p className="muted">Ein Offboarding zeigt, was die Person noch hat, und führt Schritt für Schritt bis zum gesperrten Konto.</p>
        </EmptyState>
      ) : null}
      <div className="onb-grid">{items.map((o) => <OffCard key={o.id} o={o} showSite={sites.showSite} />)}</div>
      </SiteRequired>
      <NewDialog open={open} preset={preset} onClose={() => { setOpen(false); if (sp.get('neu') !== null) setSp({}, { replace: true }); }} />
    </>
  );
}

// ---------------------------------------------------------------- Was die Person noch hat
function InvBox({ k, n, title, children, actions }: { k: keyof typeof OPEN_LABEL; n: number; title?: string; children?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className={`card outlined off-inv${n ? ' open' : ' clear'}`}>
      <div className="off-inv-head">
        <span className="off-inv-icon"><Icon name={OPEN_LABEL[k].icon} size={20} /></span>
        <h3 className="title-s mt-0 mb-0">{title ?? OPEN_LABEL[k].label}</h3>
        <span className={`chip ${n ? 'tone-warning' : 'tone-success'}`}>{n ? n : <Icon name="check" size={14} />}</span>
      </div>
      {n ? <div className="off-inv-body">{children}</div> : null}
      {actions ? <div className="row wrap off-inv-actions">{actions}</div> : null}
    </section>
  );
}
const ACCOUNT_TEXT: Record<OffInventory['account']['state'], { label: string; tone: string }> = {
  active: { label: 'aktiv', tone: 'tone-warning' }, disabled: { label: 'gesperrt', tone: 'tone-success' }, deleted: { label: 'gelöscht', tone: 'tone-success' },
  unknown: { label: 'Status unbekannt', tone: 'tone-neutral' }, none: { label: 'kein Konto eingetragen', tone: 'tone-neutral' },
};

function InventoryView({ o, reload }: { o: Offboarding; reload: () => void }) {
  const inv = o.inventory!;
  const partial = o.partial ? <p className="body-s muted">Sie sehen nur, was zu Dienststellen gehört, die für Sie freigegeben sind. An anderen kann noch etwas offen sein.</p> : null;
  const { me } = useAuth();
  const canEdit = useSites('offboarding').canEdit(o.site_id);
  const [transfer, setTransfer] = useState<('tasks' | 'recurrences' | 'docs')[] | null>(null);
  const [lock, setLock] = useState(false);
  const { busy, error, save } = useSaver();
  const can = o.can ?? { tasks: false, docs: false, account: false };
  const succ = o.successor_name;
  const transferBtn = (what: ('tasks' | 'recurrences' | 'docs')[], allowed: boolean) => (canEdit && allowed && succ
    ? <button className="btn tonal small" onClick={() => setTransfer(what)}><Icon name="arrows_exchange" size={18} /> An {succ} übertragen</button> : null);
  const acc = ACCOUNT_TEXT[inv.account.state];
  const li = (key: string, main: React.ReactNode, sub?: React.ReactNode, to?: string) => (
    <li key={key}>{to ? <Link to={to}>{main}</Link> : <span>{main}</span>}{sub ? <span className="body-s muted"> {sub}</span> : null}</li>);
  return (
    <>
      <div className="row between wrap off-inv-title">
        <h2 className="title-l mt-0 mb-0">Was die Person noch hat</h2>
        {inv.open_total ? <span className="chip tone-warning"><Icon name="alert_triangle" size={16} /> {inv.open_total} offen</span>
          : <span className="chip tone-success"><Icon name="check" size={16} /> Alles zurück und übergeben</span>}
      </div>
      {partial}
      {!succ && (inv.tasks.length || inv.recurrences.length || inv.docs.length) && canEdit
        ? <div className="banner tone-info"><Icon name="info" /><span>Trag unter „Angaben“ eine Nachfolge ein, dann lassen sich Aufgaben und Doku mit einem Klick übertragen.</span></div> : null}
      <ErrorBanner error={error} />
      <div className="off-inv-grid">
        <InvBox k="account" n={inv.account.state === 'active' ? 1 : 0} title={`Konto: ${acc.label}`}
          actions={can.account && inv.account.state === 'active' && o.person_sub ? <button className="btn danger small" onClick={() => setLock(true)}><Icon name="user_off" size={18} /> Konto sperren</button> : null}>
          <p className="body-m mt-0 mb-0">Keycloak-Konto <strong className="mono">{inv.account.username ?? o.person_username}</strong> ist noch aktiv.{inv.account.werkbank_role ? ' Mit Werkbank-Zugang.' : ''}</p>
        </InvBox>
        <InvBox k="devices" n={inv.devices.length}
          actions={inv.devices.length || inv.transponders.length ? <Link className="btn tonal small" to={`/lager/personen?person=${encodeURIComponent(stockKey(o))}`}><Icon name="package_in" size={18} /> Im Lager zurücknehmen</Link> : null}>
          <ul className="off-list">{inv.devices.map((d) => li(d.id, d.article, [d.serial_no ? `SN ${d.serial_no}` : '', d.ticket ? `Ticket ${d.ticket}` : '', d.since ? `seit ${fmtDate(d.since)}` : ''].filter(Boolean).join(' · ')))}</ul>
        </InvBox>
        <InvBox k="transponders" n={inv.transponders.length}>
          <ul className="off-list">{inv.transponders.map((t) => li(t.id, t.number, t.status === 'lost' ? 'als verloren gemeldet' : t.since ? `seit ${fmtDate(t.since)}` : '', '/lager/transponder'))}</ul>
        </InvBox>
        <InvBox k="tasks" n={inv.tasks.length} title="Offene Aufgaben" actions={transferBtn(['tasks', 'recurrences'], can.tasks && (inv.tasks.length + inv.recurrences.length) > 0)}>
          <ul className="off-list">{inv.tasks.map((t) => li(t.id, `#${t.number} ${t.title}`, t.due_date ? `fällig ${fmtDate(t.due_date)}` : '', `/aufgaben?id=${t.id}`))}</ul>
        </InvBox>
        <InvBox k="recurrences" n={inv.recurrences.length} title="Wiederkehrende Aufgaben">
          <ul className="off-list">{inv.recurrences.map((r) => li(r.id, r.title, `nächste ${fmtDate(r.next_due)}`, '/aufgaben/wiederkehrend'))}</ul>
        </InvBox>
        <InvBox k="docs" n={inv.docs.length} title="Doku-Verantwortung" actions={transferBtn(['docs'], can.docs && inv.docs.length > 0)}>
          <ul className="off-list">{inv.docs.map((d) => li(d.id, d.title, d.review_due ? `Prüfung ${fmtDate(d.review_due)}` : '', `/werkzeuge/doku/${d.id}`))}</ul>
        </InvBox>
        <InvBox k="vault" n={inv.vault.count} title="Eigene Vault-Einträge"
          actions={inv.vault.count && me.role === 'admin' ? <Link className="btn tonal small" to="/vault"><Icon name="lock" size={18} /> Im Vault löschen</Link> : null}>
          {inv.vault.items
            ? <ul className="off-list">{inv.vault.items.map((v) => li(v.id, v.name, VAULT_KIND_LABEL[v.kind] ?? v.kind))}</ul>
            : <p className="body-s muted mt-0 mb-0">{inv.vault.count} persönliche SSH-Schlüssel oder RDP-Zugänge. Namen sehen nur Admins.</p>}
        </InvBox>
        <InvBox k="deputy" n={inv.deputy.length + inv.oncall.length} title="Vertretung, Rufbereitschaft und wiederkehrende Einträge nach dem letzten Tag"
          actions={inv.deputy.length + inv.oncall.length ? <Link className="btn tonal small" to="/werkzeuge/anwesenheit"><Icon name="calendar_user" size={18} /> Neu planen</Link> : null}>
          <ul className="off-list">
            {inv.deputy.map((d) => li(d.id, `Vertritt ${d.person_name}`, calSpan(d)))}
            {inv.oncall.map((d) => li(d.id, d.label || TEAM_KIND[d.kind].label, calSpan(d)))}
          </ul>
        </InvBox>
        {inv.mentor.length ? (
          <InvBox k="mentor" n={inv.mentor.length} title="Pate/Patin im Onboarding">
            <ul className="off-list">{inv.mentor.map((m) => li(m.id, m.person_name, '', `/werkzeuge/onboarding/${m.id}`))}</ul>
          </InvBox>
        ) : null}
      </div>

      <Dialog open={!!transfer} title="An die Nachfolge übertragen" onClose={() => setTransfer(null)}
        actions={<><button className="btn text" onClick={() => setTransfer(null)}>Abbrechen</button>
          <button className="btn filled" disabled={busy} onClick={() => void save(async () => {
            const r = await api.post<{ tasks: number; recurrences: number; docs: number }>(`/api/offboarding/${o.id}/transfer`, { what: transfer });
            return r;
          }, 'Übertragen', () => { setTransfer(null); reload(); })}><Icon name="arrows_exchange" size={20} /> Übertragen</button></>}>
        <p className="body-m mt-0">{transfer?.includes('docs')
          ? `${inv.docs.length} Dokument${inv.docs.length === 1 ? '' : 'e'} bekommen ${succ} als verantwortliche Person (auch für die Wiedervorlage).`
          : `${inv.tasks.length} offene und ${inv.recurrences.length} wiederkehrende Aufgabe${inv.recurrences.length === 1 ? '' : 'n'} gehen an ${succ}.`}</p>
        <p className="body-s muted mb-0">{succ} bekommt einen Hinweis in der Glocke. Der Verlauf jeder Aufgabe zeigt die Übergabe.</p>
      </Dialog>
      <Dialog open={lock} title="Konto sperren?" onClose={() => setLock(false)}
        actions={<><button className="btn text" onClick={() => setLock(false)}>Abbrechen</button>
          <button className="btn danger" disabled={busy} onClick={() => void save(() => api.put(`/api/admin/users/${o.person_sub}/enabled`, { enabled: false }), 'Konto gesperrt', () => { setLock(false); reload(); })}>
            <Icon name="user_off" size={20} /> Sperren</button></>}>
        <p className="body-m mt-0">Das Keycloak-Konto <strong className="mono">{inv.account.username}</strong> wird gesperrt und alle Sitzungen werden beendet. Die Person kann sich dann weder an der Werkbank noch am Service-Portal anmelden.</p>
        <p className="body-s muted mb-0">Entsperren geht jederzeit unter Einstellungen → Nutzer.</p>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- Schritte
function StepList({ steps, canCheck, onToggle, onDelete }: { steps: OffStep[]; canCheck: boolean; onToggle: (s: OffStep, done: boolean) => void; onDelete?: (s: OffStep) => void }) {
  return (
    <div className="onb-timeline">
      {OFF_PHASES.map((p, i) => {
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
              {list.map((s) => (
                <li key={s.id} className={`onb-step${s.done_at ? ' done' : ''}`}>
                  <label className="onb-check">
                    <input type="checkbox" checked={!!s.done_at} disabled={!canCheck} onChange={(e) => onToggle(s, e.target.checked)} aria-label={s.title} />
                    <span className="onb-box" aria-hidden="true"><Icon name="check" size={16} /></span>
                  </label>
                  <div className="onb-step-body">
                    <div className="onb-step-title">{s.title}</div>
                    {s.description ? <div className="body-s muted">{s.description}</div> : null}
                    <div className="onb-step-meta">
                      <span className={`chip ${OFF_OWNER[s.owner].tone}`}><Icon name={OFF_OWNER[s.owner].icon} size={14} /> {OFF_OWNER[s.owner].label}</span>
                      {s.done_at ? <span className="body-s muted">erledigt {fmtDateTime(s.done_at)} · {s.done_by}</span> : null}
                    </div>
                  </div>
                  <div className="onb-step-actions">
                    {s.link ? <Link to={s.link} className="btn text small"><Icon name="external" size={16} /> Öffnen</Link> : null}
                    {onDelete ? <button className="icon-btn" title="Schritt entfernen" aria-label={`Schritt entfernen: ${s.title}`} onClick={() => onDelete(s)}><Icon name="close" size={18} /></button> : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function StepFields({ v, onChange, idp }: { v: OffTemplateStep; onChange: (v: OffTemplateStep) => void; idp: string }) {
  return (
    <div className="form-grid two">
      <div className="field"><label htmlFor={`${idp}-t`}>Schritt <span className="req">*</span></label><input id={`${idp}-t`} className="input" maxLength={160} value={v.title} onChange={(e) => onChange({ ...v, title: e.target.value })} /></div>
      <div className="field"><label htmlFor={`${idp}-p`}>Phase</label><select id={`${idp}-p`} className="select" value={v.phase} onChange={(e) => onChange({ ...v, phase: e.target.value as OffPhase })}>{OFF_PHASES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></div>
      <div className="field"><label htmlFor={`${idp}-o`}>Zuständig</label><select id={`${idp}-o`} className="select" value={v.owner} onChange={(e) => onChange({ ...v, owner: e.target.value as OffOwner })}>{(Object.keys(OFF_OWNER) as OffOwner[]).map((o) => <option key={o} value={o}>{OFF_OWNER[o].label}</option>)}</select></div>
      <div className="field"><label htmlFor={`${idp}-l`}>Seite der Werkbank (optional)</label><input id={`${idp}-l`} className="input mono" maxLength={120} value={v.link} placeholder="/lager/personen" onChange={(e) => onChange({ ...v, link: e.target.value })} /></div>
      <div className="field span-2"><label htmlFor={`${idp}-d`}>Hinweis</label><textarea id={`${idp}-d`} className="textarea" rows={2} maxLength={600} value={v.description} onChange={(e) => onChange({ ...v, description: e.target.value })} /></div>
    </div>
  );
}

// ---------------------------------------------------------------- Detail
export function OffboardingDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const snack = useSnackbar();
  const d = useApi(() => api.get<Offboarding>(`/api/offboarding/${id}`), [id]);
  const [adding, setAdding] = useState<OffTemplateStep | null>(null);
  const [editing, setEditing] = useState(false);
  const [closing, setClosing] = useState<'done' | 'cancelled' | null>(null);
  const [closeNote, setCloseNote] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const { busy, error, save } = useSaver();
  const { me } = useAuth();
  const sites = useSites('offboarding');
  const canEdit = sites.canEdit(d.data?.site_id);
  const o = d.data;
  const [meta, setMeta] = useState<Meta | null>(null);
  useEffect(() => {
    if (o) setMeta({ person: { name: o.person_name, sub: o.person_sub, username: o.person_username }, last_day: o.last_day,
      successor: { name: o.successor_name, sub: o.successor_sub, username: '' }, note: o.note });
  }, [o]);
  if (!o || !meta) return <>{d.error ? <ErrorBanner error={d.error} /> : <ListSkeleton rows={6} />}</>;
  const steps = o.steps ?? [];
  const active = o.status === 'active';
  const openSteps = o.total - o.done;
  const openTotal = (o.inventory?.open_total ?? 0) + openSteps;
  const toggle = async (s: OffStep, done: boolean) => {
    try { await api.put(`/api/offboarding/${o.id}/steps/${s.id}`, { done }); d.reload(); } catch (e) { snack(e instanceof Error ? e.message : 'Fehler'); }
  };
  const setStatus = (status: Offboarding['status'], note = '') => save(() => api.post(`/api/offboarding/${o.id}/status`, { status, close_note: note }),
    status === 'done' ? 'Offboarding abgeschlossen' : status === 'active' ? 'Wieder geöffnet' : 'Offboarding abgebrochen', () => { setClosing(null); setCloseNote(''); d.reload(); },
    status === 'done' ? { title: 'Offboarding abgeschlossen', sub: o.person_name, big: true } : undefined);
  const days = daysTo(o.last_day);
  return (
    <>
      <div className="row"><Link to="/werkzeuge/offboarding" className="btn text small"><Icon name="back" size={18} /> Alle Offboardings</Link></div>
      <div className="onb-hero off-hero">
        <span className="onb-avatar large" aria-hidden="true">{initials(o.person_name)}</span>
        <div className="onb-hero-main">
          <h1 className="headline-m mt-0 mb-0">{o.person_name}</h1>
          <div className="row wrap onb-hero-chips">
            <span className={`chip ${active && days <= 0 ? 'tone-warning' : 'tone-neutral'}`}><Icon name="calendar" size={16} /> Letzter Tag {fmtDate(o.last_day)}{active ? ` · ${lastDayText(o.last_day)}` : ''}</span>
            {sites.sites.length > 1 ? <span className="chip tone-neutral"><Icon name="map_pin" size={16} /> {o.site_name}</span> : null}
            {o.successor_name ? <span className="chip tone-neutral"><Icon name="arrows_exchange" size={16} /> Nachfolge: {o.successor_name}</span> : null}
            {o.person_username ? <span className="chip tone-neutral mono"><Icon name="person" size={16} /> {o.person_username}</span> : null}
            {!active ? <span className={`chip ${o.status === 'done' ? 'tone-success' : 'tone-neutral'}`}>{o.status === 'done' ? `Abgeschlossen ${fmtDate(o.closed_at)}` : 'Abgebrochen'}</span> : null}
          </div>
          {o.note ? <p className="body-m mt-0 mb-0 off-note">{o.note}</p> : null}
          <PhaseBar phases={OFF_PHASES.map((ph) => ({ phase: ph.id, total: steps.filter((s) => s.phase === ph.id).length, done: steps.filter((s) => s.phase === ph.id && s.done_at).length }))} />
        </div>
        <div className="onb-hero-ring"><ProgressRing value={pct(o)} size={112} stroke={10} /><span className="body-s muted">{o.done} von {o.total} Schritten</span></div>
      </div>
      <ErrorBanner error={error} />
      {!canEdit ? <ReadOnlyNote /> : null}
      {canEdit ? <div className="row wrap onb-actions">
        {active ? <button className="btn tonal" onClick={() => setAdding({ phase: 'after', title: '', description: '', owner: 'it', link: '' })}><Icon name="add" size={20} /> Schritt hinzufügen</button> : null}
        {active ? <button className="btn text" onClick={() => setEditing(true)}><Icon name="edit" size={20} /> Angaben</button> : null}
        <span className="spacer" />
        {active ? <>
          <button className="btn text" disabled={busy} onClick={() => setClosing('cancelled')}><Icon name="close" size={20} /> Abbrechen</button>
          <button className="btn filled" disabled={busy} onClick={() => (openTotal ? setClosing('done') : void setStatus('done'))}><Icon name="done_all" size={20} /> Abschließen</button>
        </> : <button className="btn tonal" disabled={busy} onClick={() => void setStatus('active')}><Icon name="undo" size={20} /> Wieder öffnen</button>}
        {me.role === 'admin' ? <button className="btn text danger-text" onClick={() => setConfirmDel(true)}><Icon name="delete" size={20} /> Löschen</button> : null}
      </div> : null}
      {active && openTotal === 0 ? <div className="banner tone-success"><Icon name="trophy" /><span>Alles zurück, übergeben und abgehakt. Das Offboarding kann abgeschlossen werden.</span></div> : null}
      {!active && o.close_note ? <div className="banner tone-info"><Icon name="info" /><span>Abgeschlossen von {o.closed_by} mit offenen Punkten: „{o.close_note}“</span>
        {o.open_at_close ? <OpenChips open={o.open_at_close} max={10} /> : null}</div> : null}

      <div className="off-layout">
        {o.inventory ? <div className="off-layout-inv"><InventoryView o={o} reload={d.reload} /></div> : null}
        <div className="off-layout-steps">
          <h2 className="title-l mt-0">Checkliste</h2>
          <StepList steps={steps} canCheck={canEdit && active} onToggle={(s, v) => void toggle(s, v)}
            onDelete={canEdit && active ? (s) => void save(() => api.del(`/api/offboarding/${o.id}/steps/${s.id}`), 'Schritt entfernt', d.reload) : undefined} />
        </div>
      </div>

      <Dialog open={!!adding} title="Schritt hinzufügen" onClose={() => setAdding(null)}
        actions={<><button className="btn text" onClick={() => setAdding(null)}>Abbrechen</button>
          <button className="btn filled" disabled={busy || !adding?.title.trim()} onClick={() => void save(() => api.post(`/api/offboarding/${o.id}/steps`, adding), 'Schritt hinzugefügt', () => { setAdding(null); d.reload(); })}>Hinzufügen</button></>}>
        <ErrorBanner error={error} />
        {adding ? <StepFields v={adding} onChange={setAdding} idp="off-add" /> : null}
      </Dialog>
      <Dialog open={editing} title="Angaben" onClose={() => setEditing(false)}
        actions={<><button className="btn text" onClick={() => setEditing(false)}>Abbrechen</button>
          <button className="btn filled" disabled={busy || !meta.person.name.trim() || (!!meta.successor.name.trim() && !meta.successor.sub)}
            onClick={() => void save(() => api.put(`/api/offboarding/${o.id}`, metaBody(meta)), 'Gespeichert', () => { setEditing(false); d.reload(); })}>Speichern</button></>}>
        <ErrorBanner error={error} />
        <MetaFields m={meta} setM={setMeta} site={o.site_id} />
      </Dialog>
      <Dialog open={!!closing} title={closing === 'done' ? 'Offboarding abschließen?' : 'Offboarding abbrechen?'} onClose={() => setClosing(null)}
        actions={<><button className="btn text" onClick={() => setClosing(null)}>Zurück</button>
          <button className={`btn ${closing === 'done' ? 'filled' : 'danger'}`} disabled={busy || (closing === 'done' && closeNote.trim().length < 5)}
            onClick={() => void setStatus(closing!, closeNote)}>{closing === 'done' ? 'Trotzdem abschließen' : 'Abbrechen'}</button></>}>
        <ErrorBanner error={error} />
        {closing === 'done' ? <>
          <p className="body-m mt-0">Es ist noch etwas offen:</p>
          <OpenChips open={{ ...(o.inventory?.open ?? {}), ...(openSteps ? { steps: openSteps } : {}) }} max={12} />
          <div className="field mt-16"><label htmlFor="off-close">Begründung <span className="req">*</span></label>
            <textarea id="off-close" className="textarea" rows={3} maxLength={500} value={closeNote} placeholder="z. B. Laptop kommt per Post, Ticket 4711" onChange={(e) => setCloseNote(e.target.value)} />
            <span className="supporting">Wird mit dem offenen Stand festgehalten und steht im Protokoll.</span></div>
        </> : <>
          <p className="body-m mt-0">Zum Beispiel, wenn die Person doch bleibt. Das Offboarding lässt sich wieder öffnen.</p>
          <div className="field"><label htmlFor="off-cancel">Grund (optional)</label>
            <input id="off-cancel" className="input" maxLength={500} value={closeNote} onChange={(e) => setCloseNote(e.target.value)} /></div>
        </>}
      </Dialog>
      <Dialog open={confirmDel} title="Offboarding löschen?" onClose={() => setConfirmDel(false)}
        actions={<><button className="btn text" onClick={() => setConfirmDel(false)}>Abbrechen</button>
          <button className="btn danger" disabled={busy} onClick={() => void save(() => api.del(`/api/offboarding/${o.id}`), 'Offboarding gelöscht', () => nav('/werkzeuge/offboarding'))}>Löschen</button></>}>
        <p className="body-m mt-0">Das Offboarding von {o.person_name} mit allen Häkchen wird gelöscht. Geräte, Aufgaben und Doku bleiben unverändert. Abgeschlossene Offboardings löscht die Werkbank nach 400 Tagen selbst.</p>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- Vorlage
export function OffboardingTemplate() {
  // Die Vorlage gehört zu genau einer Dienststelle
  const { cur: cur0 } = useOneSite();
  const at = `?site=${cur0?.id ?? ''}`;
  const t = useApi(() => api.get<OffTemplate>('/api/offboarding-template', { site: cur0?.id }), [cur0?.id]);
  const [steps, setSteps] = useState<OffTemplateStep[] | null>(null);
  const [edit, setEdit] = useState<{ i: number; v: OffTemplateStep } | null>(null);
  const { busy, error, save } = useSaver();
  const canEdit = useCanEdit('offboarding') && !!cur0?.write;
  useEffect(() => { if (t.data) setSteps(t.data.steps.map((s) => ({ ...s }))); }, [t.data]);
  const cur = t.data;
  const dirty = !!(cur && steps && JSON.stringify(cur.steps) !== JSON.stringify(steps));
  const move = (i: number, dir: -1 | 1) => setSteps((l) => { if (!l) return l; const n = [...l]; const j = i + dir; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  return (
    <>
      <nav className="breadcrumb body-m"><Link to="/werkzeuge">Werkzeuge</Link> / Offboarding</nav>
      <PageHead title="Offboarding" sub="Vorlage – neue Offboardings übernehmen die Schritte beim Anlegen" />
      <Tabs />
      <SiteRequired>
      <OneSitePicker />
      <div className="row between wrap">
        {cur?.custom ? <span className="body-s muted">angepasst von {cur.updated_by}, {cur.updated_at ? fmtDateTime(cur.updated_at) : ''}</span> : <span className="body-s muted">Standardvorlage</span>}
        <div className="row">
          {cur?.custom && canEdit ? <button className="btn text" disabled={busy} onClick={() => void save(() => api.del(`/api/offboarding-template${at}`), 'Standardvorlage wiederhergestellt', t.reload)}><Icon name="undo" size={20} /> Standard</button> : null}
          {canEdit ? <button className="btn tonal" onClick={() => setEdit({ i: -1, v: { phase: 'after', title: '', description: '', owner: 'it', link: '' } })}><Icon name="add" size={20} /> Schritt</button> : null}
          {canEdit ? <button className="btn filled" disabled={!dirty || busy} onClick={() => void save(() => api.put(`/api/offboarding-template${at}`, { steps }), 'Vorlage gespeichert', t.reload)}><Icon name="check" size={20} /> Speichern</button> : null}
        </div>
      </div>
      <ErrorBanner error={error ?? t.error} />
      {!steps ? <ListSkeleton rows={6} /> : (
        <div className="onb-tpl">
          {OFF_PHASES.map((p) => {
            const idx = steps.map((s, i) => ({ s, i })).filter((x) => x.s.phase === p.id);
            return (
              <section key={p.id} className="card outlined onb-tpl-phase">
                <h2 className="title-s mt-0"><Icon name={p.icon} size={20} /> {p.label} <span className="chip tone-neutral">{idx.length}</span></h2>
                {idx.length === 0 ? <p className="body-s muted">Keine Schritte.</p> : null}
                <ul className="onb-tpl-list">
                  {idx.map(({ s, i }) => (
                    <li key={i}>
                      <span className={`chip ${OFF_OWNER[s.owner].tone}`}>{OFF_OWNER[s.owner].label}</span>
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
      {dirty ? <p className="body-s muted">Ungespeicherte Änderungen. Laufende Offboardings bleiben unverändert.</p> : null}
      </SiteRequired>
      <Dialog open={!!edit} title={edit?.i === -1 ? 'Schritt hinzufügen' : 'Schritt bearbeiten'} onClose={() => setEdit(null)}
        actions={<><button className="btn text" onClick={() => setEdit(null)}>Abbrechen</button>
          <button className="btn filled" disabled={!edit?.v.title.trim()} onClick={() => {
            if (!edit) return;
            setSteps((l) => (edit.i === -1 ? [...(l ?? []), edit.v] : l!.map((s, j) => (j === edit.i ? edit.v : s))));
            setEdit(null);
          }}>Übernehmen</button></>}>
        {edit ? <StepFields v={edit.v} onChange={(v) => setEdit({ ...edit, v })} idp="off-tpl" /> : null}
      </Dialog>
    </>
  );
}
