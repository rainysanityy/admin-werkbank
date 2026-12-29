import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { MaintenanceInput, MaintenanceWindow, MonitorListItem } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { defaultTarget, SitePicker, SiteRequired, SiteSelect, useSites } from '../components/sites';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, ReadOnlyNote, StatusDot, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDateTime, fmtRelative } from '../util/format';

const STATE: Record<MaintenanceWindow['state'], { label: string; tone: string }> = {
  active: { label: 'läuft', tone: 'tone-tertiary' }, planned: { label: 'geplant', tone: 'tone-secondary' },
  done: { label: 'beendet', tone: 'tone-neutral' }, cancelled: { label: 'abgesagt', tone: 'tone-neutral' },
};

/** ISO → Wert für <input type="datetime-local"> in Ortszeit */
const toLocal = (iso: string) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromLocal = (v: string) => new Date(v).toISOString();

function nextSlot(): { start: string; end: string } {
  // Vorschlag: nächster Abend 18:00–20:00
  const s = new Date(); s.setHours(18, 0, 0, 0); if (s.getTime() < Date.now() + 15 * 60_000) s.setDate(s.getDate() + 1);
  const e = new Date(s.getTime() + 2 * 3600_000);
  return { start: s.toISOString(), end: e.toISOString() };
}

function MaintenanceForm({ open, edit, monitors, onClose, onSaved }: {
  open: boolean; edit: MaintenanceWindow | null; monitors: MonitorListItem[]; onClose: () => void; onSaved: () => void;
}) {
  const sites = useSites('uptime');
  const { me } = useAuth();
  // Die Statusseite gehört der Haupt-Dienststelle
  const statusPage = me.main;
  const empty = (): MaintenanceInput => { const s = nextSlot(); return { title: '', description: '', starts_at: s.start, ends_at: s.end, all_monitors: false, monitor_ids: [], public: statusPage, announce_hours: 48, site_id: defaultTarget(sites) }; };
  const [w, setW] = useState<MaintenanceInput>(empty);
  const [q, setQ] = useState('');
  const { busy, error, save, setError } = useSaver();
  useEffect(() => {
    if (!open) return;
    setError(null); setQ('');
    setW(edit ? { title: edit.title, description: edit.description, starts_at: edit.starts_at, ends_at: edit.ends_at, all_monitors: edit.all_monitors,
      // ein Monitor kann inzwischen mit seinem Server an eine andere Dienststelle gewechselt sein
      monitor_ids: edit.monitor_ids.filter((id) => edit.monitors.some((m) => m.id === id)), public: edit.public, announce_hours: edit.announce_hours, site_id: edit.site_id } : empty());
  }, [open, edit, setError]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof MaintenanceInput>(k: K, v: MaintenanceInput[K]) => setW((x) => ({ ...x, [k]: v }));
  const toggle = (id: string) => set('monitor_ids', w.monitor_ids.includes(id) ? w.monitor_ids.filter((x) => x !== id) : [...w.monitor_ids, id]);
  const shown = monitors.filter((m) => (!w.site_id || m.site_id === w.site_id) && (!q || `${m.name} ${m.group_name} ${m.host_name ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const hours = (Date.parse(w.ends_at) - Date.parse(w.starts_at)) / 3600_000;
  const submit = () => save(async () => {
    if (edit) await api.put(`/api/maintenance/${edit.id}`, w); else await api.post('/api/maintenance', w);
    onSaved();
  }, edit ? 'Wartungsfenster gespeichert' : 'Wartungsfenster geplant', undefined, edit ? undefined : { title: 'Wartung geplant', sub: w.title });

  return (
    <Dialog open={open} title={edit ? 'Wartungsfenster bearbeiten' : 'Wartungsfenster planen'} onClose={onClose} wide
      actions={<>
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !w.title || (!w.all_monitors && !w.monitor_ids.length) || !(hours > 0)} onClick={() => void submit()}>Speichern</button>
      </>}>
      <ErrorBanner error={error} />
      <div className="form-grid two">
        {edit ? null : <SiteSelect page="uptime" id="w-site" value={w.site_id ?? ''} onChange={(v) => setW((x) => ({ ...x, site_id: v, monitor_ids: [] }))} />}
        <div className="field span-2"><label htmlFor="w-title">Titel <span className="req">*</span></label>
          <input id="w-title" className="input" maxLength={120} value={w.title} onChange={(e) => set('title', e.target.value)} placeholder="z. B. Patchday Dezember" /></div>
        <div className="field"><label htmlFor="w-start">Beginn</label>
          <input id="w-start" className="input" type="datetime-local" value={toLocal(w.starts_at)} onChange={(e) => e.target.value && set('starts_at', fromLocal(e.target.value))} /></div>
        <div className="field"><label htmlFor="w-end">Ende</label>
          <input id="w-end" className="input" type="datetime-local" value={toLocal(w.ends_at)} onChange={(e) => e.target.value && set('ends_at', fromLocal(e.target.value))} />
          <span className="body-s muted">{hours > 0 ? `Dauer ${hours < 1 ? `${Math.round(hours * 60)} min` : `${Math.round(hours * 10) / 10} h`}` : 'Ende muss nach dem Beginn liegen'}</span></div>
        <div className="field span-2"><label htmlFor="w-desc">Beschreibung</label>
          <textarea id="w-desc" className="textarea" maxLength={1000} value={w.description} onChange={(e) => set('description', e.target.value)}
            placeholder="z. B. Sicherheitsupdates und Neustart; E-Mail kurz nicht erreichbar." />
          {w.public ? <span className="body-s muted">Erscheint auf der öffentlichen Statusseite – bitte keine internen Details.</span> : null}</div>
      </div>
      <fieldset className="public-box">
        <legend className="label-l"><Icon name="activity" size={18} /> Betroffene Monitore</legend>
        <label className="checkbox"><input type="checkbox" className="switch" checked={w.all_monitors} onChange={(e) => set('all_monitors', e.target.checked)} /> Alle Monitore{sites.sites.length > 1 ? ' dieser Dienststelle' : ''} (z. B. Wartung des Rechenzentrums)</label>
        {!w.all_monitors ? (
          <>
            <input className="input" type="search" placeholder="Monitor suchen …" aria-label="Monitor suchen" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="check-list" role="group" aria-label="Monitore">
              {shown.map((m) => (
                <label key={m.id} className="checkbox">
                  <input type="checkbox" checked={w.monitor_ids.includes(m.id)} onChange={() => toggle(m.id)} />
                  <StatusDot status={m.status} /> <span className="grow">{m.name}</span><span className="body-s muted">{m.group_name}</span>
                </label>
              ))}
            </div>
            <span className="body-s muted">{w.monitor_ids.length} gewählt</span>
          </>
        ) : null}
      </fieldset>
      {statusPage ? <fieldset className="public-box">
        <legend className="label-l"><Icon name="world" size={18} /> Öffentliche Statusseite</legend>
        <label className="checkbox"><input type="checkbox" className="switch" checked={w.public} onChange={(e) => set('public', e.target.checked)} /> Auf der Statusseite ankündigen</label>
        {w.public ? (
          <div className="field"><label htmlFor="w-ann">Ankündigen ab</label>
            <select id="w-ann" className="select" value={w.announce_hours} onChange={(e) => set('announce_hours', Number(e.target.value))}>
              {[0, 24, 48, 72, 168, 336].map((h) => <option key={h} value={h}>{h === 0 ? 'erst bei Beginn' : h < 168 ? `${h} Stunden vorher` : `${h / 24} Tage vorher`}</option>)}
            </select></div>
        ) : null}
        <p className="body-s muted mt-0">Gezeigt werden Titel, Beschreibung, Zeitraum und nur die öffentlichen Namen der betroffenen Dienste.</p>
      </fieldset> : null}
    </Dialog>
  );
}

export default function Maintenance() {
  const { canCreate, canEdit, query, site, showSite } = useSites('uptime');
  const snack = useSnackbar();
  const { data, error, loading, reload } = useApi(() => api.get<MaintenanceWindow[]>('/api/maintenance', query), [site]);
  const mons = useApi(() => api.get<MonitorListItem[]>('/api/monitors'), []);
  const [form, setForm] = useState<{ edit: MaintenanceWindow | null } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const open = useMemo(() => (data ?? []).filter((w) => w.state === 'active' || w.state === 'planned'), [data]);
  const past = useMemo(() => (data ?? []).filter((w) => w.state === 'done' || w.state === 'cancelled'), [data]);

  const end = async (w: MaintenanceWindow) => {
    if (!window.confirm(w.state === 'active' ? `„${w.title}“ jetzt beenden? Die Monitore werden sofort wieder geprüft.` : `„${w.title}“ absagen?`)) return;
    try { await api.post(`/api/maintenance/${w.id}/end`); snack(w.state === 'active' ? 'Wartung beendet' : 'Wartung abgesagt'); reload(); } catch (e) { setErr(e); }
  };

  const Row = ({ w }: { w: MaintenanceWindow }) => (
    <div className="card outlined stack mw-card">
      <div className="row between">
        <div className="row">
          <Icon name="tool" />
          <div>
            <div className="title-m">{w.title}</div>
            <div className="body-s muted">{fmtDateTime(w.starts_at)} – {fmtDateTime(w.ends_at)} · {w.state === 'planned' ? `beginnt ${fmtRelative(w.starts_at)}` : w.state === 'active' ? `endet ${fmtRelative(w.ends_at)}` : `von ${w.created_by}`}</div>
          </div>
        </div>
        <div className="row">
          {showSite ? <span className="chip tone-neutral"><Icon name="map_pin" size={16} /> {w.site_name}</span> : null}
          {w.public ? <span className="chip tone-neutral" title="Wird auf der öffentlichen Statusseite angekündigt"><Icon name="world" size={16} /> öffentlich</span> : null}
          <span className={`chip status ${STATE[w.state].tone}`}>{STATE[w.state].label}</span>
        </div>
      </div>
      {w.description ? <p className="body-m mt-0 mb-0">{w.description}</p> : null}
      <div className="row wrap">
        {w.all_monitors ? <span className="chip tone-tertiary">Alle Monitore</span>
          : w.monitors.map((m) => <Link key={m.id} to={`/monitore/${m.id}`} className="chip tone-neutral">{m.name}</Link>)}
      </div>
      {canEdit(w.site_id) && (w.state === 'active' || w.state === 'planned') ? (
        <div className="row end">
          <button className="btn text" onClick={() => setForm({ edit: w })}><Icon name="edit" size={18} /> Bearbeiten</button>
          <button className="btn tonal" onClick={() => void end(w)}><Icon name={w.state === 'active' ? 'player_stop' : 'close'} size={18} /> {w.state === 'active' ? 'Jetzt beenden' : 'Absagen'}</button>
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      <PageHead title="Wartungsfenster" sub={<><Link to="/uptime">Uptime</Link> · In der Wartung gibt es keine Alarme, und die Zeit zählt nicht gegen die Verfügbarkeit.</>}>
        {canCreate ? <button className="btn filled" onClick={() => setForm({ edit: null })}><Icon name="add" size={20} /> Wartung planen</button> : null}
      </PageHead>
      <SiteRequired>
      <SitePicker page="uptime" />
      {!canCreate && !site ? <ReadOnlyNote /> : null}
      <ErrorBanner error={error ?? err} />
      {loading && !data ? <ListSkeleton rows={3} /> : null}
      {data && !open.length ? (
        <EmptyState icon="tool" title="Keine Wartung geplant">
          <p className="muted">Planen Sie z. B. den Patchday: Die gewählten Monitore melden in der Zeit keine Ausfälle, und die Statusseite kündigt die Wartung an.</p>
        </EmptyState>
      ) : null}
      <div className="stack mw-list">{open.map((w) => <Row key={w.id} w={w} />)}</div>
      {past.length ? (
        <>
          <h2 className="title-m mw-section">Letzte 30 Tage</h2>
          <div className="stack mw-list">{past.map((w) => <Row key={w.id} w={w} />)}</div>
        </>
      ) : null}
      </SiteRequired>
      <MaintenanceForm open={!!form} edit={form?.edit ?? null} monitors={mons.data ?? []} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />
    </>
  );
}
