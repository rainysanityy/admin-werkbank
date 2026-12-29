/**
 * Lager → Türtransponder: wer hat welchen Transponder (bzw. Zutrittskarte/Schlüssel), seit wann, mit welchem Schließprofil.
 * Ausgabe, Rückgabe, Verlust melden und Sperre im Schließsystem bestätigen; Verlauf je Transponder; Export als CSV.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, saveBlob } from '../api/client';
import type { Transponder, TransponderEvent, TransponderStatus } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { CountUp, Flip } from '../motion';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDate, fmtDateTime, fmtRelative } from '../util/format';
import type { PersonPick } from '../api/types';
import { defaultTarget, SiteSelect, useSites, useSitesOn } from '../components/sites';
import { EMPTY_PERSON, PersonPicker } from './StockPeople';

export const T_STATUS: Record<TransponderStatus, { label: string; tone: string; icon: string }> = {
  issued: { label: 'Ausgegeben', tone: 'tone-primary', icon: 'user_check' },
  stock: { label: 'Im Lager', tone: 'tone-success', icon: 'package' },
  lost: { label: 'Verloren – sperren!', tone: 'tone-error', icon: 'alert_triangle' },
  blocked: { label: 'Gesperrt', tone: 'tone-warning', icon: 'lock' },
  retired: { label: 'Ausgemustert', tone: 'tone-neutral', icon: 'archive' },
};
const KIND: Record<Transponder['kind'], string> = { transponder: 'Transponder', karte: 'Zutrittskarte', schluessel: 'Schlüssel' };
const EVENT: Record<TransponderEvent['kind'], { label: string; tone: string }> = {
  create: { label: 'Erfasst', tone: 'tone-neutral' }, update: { label: 'Geändert', tone: 'tone-neutral' },
  issue: { label: 'Ausgegeben', tone: 'tone-primary' }, return: { label: 'Zurück', tone: 'tone-success' },
  lost: { label: 'Verloren', tone: 'tone-error' }, block: { label: 'Gesperrt', tone: 'tone-warning' },
  retire: { label: 'Ausgemustert', tone: 'tone-neutral' }, delete: { label: 'Gelöscht', tone: 'tone-neutral' },
  link: { label: 'Mit Konto verknüpft', tone: 'tone-neutral' },
};
type Action = 'issue' | 'return' | 'lost' | 'block' | 'retire';
const ACTIONS: Record<Action, { label: string; icon: string; from: TransponderStatus[]; tone?: string; hint?: string }> = {
  issue: { label: 'Ausgeben', icon: 'user_plus', from: ['stock'] },
  return: { label: 'Zurücknehmen', icon: 'package_in', from: ['issued', 'lost', 'blocked'], hint: 'Bei verlorenen/gesperrten Transpondern: wiedergefunden und im Schließsystem wieder freigeschaltet.' },
  lost: { label: 'Verlust melden', icon: 'alert_triangle', from: ['issued', 'stock'], tone: 'danger-text', hint: 'Danach im Schließsystem sperren und hier „Gesperrt bestätigen“. Bis dahin erinnert die Glocke.' },
  block: { label: 'Gesperrt bestätigen', icon: 'lock', from: ['lost'], hint: 'Bestätigt, dass der Transponder im Schließsystem gesperrt ist.' },
  retire: { label: 'Ausmustern', icon: 'archive', from: ['stock', 'blocked'] },
};
const today = () => new Date().toISOString().slice(0, 10);

function NewDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const sites = useSites('lager');
  const [siteId, setSiteId] = useState(() => defaultTarget(sites));
  const [numbers, setNumbers] = useState('');
  const [kind, setKind] = useState<Transponder['kind']>('transponder');
  const [profile, setProfile] = useState('');
  const { busy, error, save } = useSaver();
  const list = [...new Set(numbers.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean))];
  return (
    <Dialog open={open} title="Transponder erfassen" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !list.length || list.length > 200}
          onClick={() => void save(() => api.post('/api/stock/transponders', { numbers: list, kind, profile: profile.trim(), site_id: siteId || undefined }), `${list.length} erfasst`, () => { setNumbers(''); onSaved(); })}>
          {list.length > 1 ? `${list.length} erfassen` : 'Erfassen'}</button></>}>
      <ErrorBanner error={error} />
      <SiteSelect page="lager" id="tp-site" value={siteId} onChange={setSiteId} />
      <div className="field"><label htmlFor="tp-nums">Nummern <span className="req">*</span></label>
        <textarea id="tp-nums" className="textarea mono" rows={5} value={numbers} onChange={(e) => setNumbers(e.target.value)} placeholder={'T-0142\nT-0143\nT-0144'} autoFocus />
        <span className="body-s muted">Eine Nummer je Zeile (wie auf dem Transponder aufgedruckt) – so lässt sich eine ganze Lieferung auf einmal erfassen.</span></div>
      <div className="form-grid two">
        <div className="field"><label htmlFor="tp-kind">Art</label>
          <select id="tp-kind" className="select" value={kind} onChange={(e) => setKind(e.target.value as Transponder['kind'])}>
            {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label htmlFor="tp-prof">Schließprofil / Bereiche</label>
          <input id="tp-prof" className="input" maxLength={200} value={profile} onChange={(e) => setProfile(e.target.value)} placeholder="z. B. Haupteingang, Etage 2" /></div>
      </div>
    </Dialog>
  );
}

function ActionDialog({ t, action, onClose, onSaved }: { t: Transponder; action: Action; onClose: () => void; onSaved: () => void }) {
  const [pick, setPick] = useState<PersonPick>(EMPTY_PERSON);
  const holder = pick.name;
  const [dept, setDept] = useState('');
  const [due, setDue] = useState('');
  const [ticket, setTicket] = useState('');
  const [note, setNote] = useState('');
  const { busy, error, save } = useSaver();
  const a = ACTIONS[action];
  const ok = action !== 'issue' || holder.trim();
  return (
    <Dialog open title={`${a.label}: ${t.number}`} onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className={`btn filled${action === 'lost' ? ' danger' : ''}`} disabled={busy || !ok}
          onClick={() => void save(() => api.post(`/api/stock/transponders/${t.id}/action`, { action, holder: holder.trim(), holder_sub: pick.sub ?? undefined, holder_username: pick.sub ? pick.username : '', department: dept.trim(), due_back: due || null, ticket: ticket.trim(), note: note.trim() }), a.label, onSaved,
            action === 'issue' ? { title: 'Transponder ausgegeben', sub: `${t.number} an ${holder.trim()}` } : action === 'return' ? { title: 'Transponder zurück', sub: t.number } : undefined)}>
          <Icon name={a.icon} size={20} /> {a.label}</button></>}>
      <ErrorBanner error={error} />
      {a.hint ? <p className="body-m muted mt-0">{a.hint}</p> : null}
      {action !== 'issue' && t.holder ? <p className="body-m mt-0">Zuletzt bei <strong>{t.holder}</strong>{t.department ? ` (${t.department})` : ''}</p> : null}
      {action === 'issue' ? (
        <>
          <div className="form-grid two">
            <PersonPicker id="ta-holder" label="Person" required autoFocus value={pick} onChange={setPick} />
            <div className="field"><label htmlFor="ta-dept">Abteilung</label>
              <input id="ta-dept" className="input" maxLength={120} value={dept} onChange={(e) => setDept(e.target.value)} placeholder="z. B. Personal" /></div>
          </div>
          <div className="field"><label htmlFor="ta-due">Rückgabe bis (nur bei befristeter Ausgabe)</label>
            <input id="ta-due" className="input" type="date" min={today()} value={due} onChange={(e) => setDue(e.target.value)} /></div>
        </>
      ) : null}
      <div className="form-grid two">
        <div className="field"><label htmlFor="ta-ticket">Ticket</label><input id="ta-ticket" className="input mono" maxLength={60} value={ticket} onChange={(e) => setTicket(e.target.value)} placeholder="INC-…" /></div>
        <div className="field"><label htmlFor="ta-note">Notiz</label><input id="ta-note" className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </div>
    </Dialog>
  );
}

function DetailDialog({ t, onClose, onAction, onChanged }: { t: Transponder; onClose: () => void; onAction: (a: Action) => void; onChanged: () => void }) {
  const sites = useSites('lager');
  const canEdit = sites.canEdit(t.site_id);
  const [siteId, setSiteId] = useState(t.site_id);
  const { me } = useAuth();
  const sitesOn = useSitesOn();
  const ev = useApi(() => api.get<TransponderEvent[]>(`/api/stock/transponders/${t.id}/events`), [t.id, t.updated_at]);
  const [edit, setEdit] = useState(false);
  const [number, setNumber] = useState(t.number);
  const [kind, setKind] = useState(t.kind);
  const [profile, setProfile] = useState(t.profile);
  const [notes, setNotes] = useState(t.notes);
  const { busy, error, save } = useSaver();
  const snack = useSnackbar();
  const st = T_STATUS[t.status];
  const remove = async () => {
    if (!window.confirm(`Transponder ${t.number} löschen? Nur für Fehlerfassungen – sonst ausmustern.`)) return;
    try { await api.del(`/api/stock/transponders/${t.id}`); snack('Gelöscht'); onChanged(); } catch (e) { window.alert((e as Error).message); }
  };
  return (
    <Dialog open wide title={`${KIND[t.kind]} ${t.number}`} onClose={onClose} closeOnBackdrop={!edit}
      actions={edit ? <><button className="btn text" onClick={() => setEdit(false)}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !number.trim()} onClick={() => void save(() => api.put(`/api/stock/transponders/${t.id}`, { number: number.trim(), kind, profile: profile.trim(), notes, site_id: siteId }), 'Gespeichert', () => { setEdit(false); onChanged(); })}>Speichern</button></>
        : <>{canEdit && me.role === 'admin' && (t.status === 'stock' || t.status === 'retired' || t.status === 'blocked') ? <button className="btn text danger-text" onClick={() => void remove()}><Icon name="delete" size={18} /> Löschen</button> : null}
          <span className="grow" />
          {canEdit ? <button className="btn text" onClick={() => setEdit(true)}><Icon name="edit" size={18} /> Bearbeiten</button> : null}
          <button className="btn filled" onClick={onClose}>Schließen</button></>}>
      <ErrorBanner error={error} />
      {edit ? (
        <div className="form-grid two">
          <div className="field"><label htmlFor="td-num">Nummer</label><input id="td-num" className="input mono" maxLength={60} value={number} onChange={(e) => setNumber(e.target.value)} /></div>
          <div className="field"><label htmlFor="td-kind">Art</label><select id="td-kind" className="select" value={kind} onChange={(e) => setKind(e.target.value as Transponder['kind'])}>
            {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <SiteSelect page="lager" id="td-site" value={siteId} onChange={setSiteId} />
          <div className="field span-2"><label htmlFor="td-prof">Schließprofil / Bereiche</label><input id="td-prof" className="input" maxLength={200} value={profile} onChange={(e) => setProfile(e.target.value)} /></div>
          <div className="field span-2"><label htmlFor="td-notes">Notizen</label><textarea id="td-notes" className="textarea" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        </div>
      ) : (
        <>
          <div className="row wrap tp-chips"><span className={`chip status ${st.tone}`}><Icon name={st.icon} size={16} /> {st.label}</span>{t.overdue ? <span className="chip tone-error">Rückgabe überfällig</span> : null}</div>
          <dl className="kv">
            {sitesOn ? <><dt>Dienststelle</dt><dd>{t.site_name}</dd></> : null}
            <dt>Schließprofil</dt><dd>{t.profile || '–'}</dd>
            {t.holder ? <><dt>Person</dt><dd><strong>{t.holder}</strong>{t.department ? ` · ${t.department}` : ''}</dd></> : null}
            {t.issued_at ? <><dt>Ausgegeben</dt><dd>{fmtDate(t.issued_at)} ({fmtRelative(t.issued_at)}){t.ticket ? <span className="mono"> · {t.ticket}</span> : null}</dd></> : null}
            {t.due_back ? <><dt>Rückgabe bis</dt><dd className={t.overdue ? 'err-text' : undefined}>{fmtDate(t.due_back)}</dd></> : null}
            {t.lost_at ? <><dt>Verlust gemeldet</dt><dd className="err-text">{fmtDateTime(t.lost_at)}</dd></> : null}
            {t.notes ? <><dt>Notizen</dt><dd className="pre">{t.notes}</dd></> : null}
          </dl>
          {canEdit ? (
            <div className="row wrap tp-actions">
              {(Object.keys(ACTIONS) as Action[]).filter((a) => ACTIONS[a].from.includes(t.status)).map((a) => (
                <button key={a} className={`btn ${a === 'issue' || a === 'block' ? 'filled' : 'outlined'} ${ACTIONS[a].tone ?? ''}`} onClick={() => onAction(a)}><Icon name={ACTIONS[a].icon} size={20} /> {ACTIONS[a].label}</button>
              ))}
            </div>
          ) : null}
          <h3 className="title-s">Verlauf</h3>
          {ev.data?.length ? (
            <ol className="tp-history">
              {ev.data.map((e) => (
                <li key={e.id}><span className={`chip ${EVENT[e.kind].tone}`}>{EVENT[e.kind].label}</span>
                  <span className="grow">{e.holder ? <strong>{e.holder}</strong> : null}{e.holder && (e.note || e.ticket) ? ' · ' : ''}{e.note}{e.ticket ? <span className="mono"> {e.ticket}</span> : null}</span>
                  <span className="body-s muted nowrap" title={fmtDateTime(e.created_at)}>{fmtDate(e.created_at)} · {e.created_by}</span></li>
              ))}
            </ol>
          ) : <ListSkeleton rows={2} />}
        </>
      )}
    </Dialog>
  );
}

const csvCell = (v: string) => (/[;"\n\r]/.test(v) || /^[=+\-@]/.test(v) ? `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"` : v);

export default function Transponders() {
  const sitesOn = useSitesOn();
  const { site, query, showSite, canEdit: canEditAt, targets, canCreate } = useSites('lager');
  const canEdit = targets.length > 0;
  const { data, error, loading, reload } = useApi(() => api.get<Transponder[]>('/api/stock/transponders', query), [site]);
  const [params] = useSearchParams();
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [filter, setFilter] = useState<'issued' | 'attention' | 'stock' | 'all'>(() => (params.get('q') ? 'all' : 'issued'));
  const [open, setOpen] = useState<Transponder | null>(null);
  const [act, setAct] = useState<{ t: Transponder; a: Action } | null>(null);
  const [create, setCreate] = useState(false);
  const all = data ?? [];
  const count = (f: (t: Transponder) => boolean) => all.filter(f).length;
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return all.filter((t) => (filter === 'all' ? true : filter === 'issued' ? t.status === 'issued' : filter === 'stock' ? t.status === 'stock' : t.status === 'lost' || t.overdue)
      && (!n || [t.number, t.holder, t.department, t.profile, t.ticket].some((v) => v.toLowerCase().includes(n))))
      .sort((a, b) => (filter === 'issued' ? a.holder.localeCompare(b.holder, 'de') : 0) || a.number.localeCompare(b.number, 'de', { numeric: true }));
  }, [all, q, filter]);
  const exportCsv = () => {
    const head = [...(sitesOn ? ['Dienststelle'] : []), 'Nummer', 'Art', 'Status', 'Person', 'Abteilung', 'Schließprofil', 'Ausgegeben', 'Rückgabe bis', 'Ticket'];
    const rows = list.map((t) => [...(sitesOn ? [t.site_name] : []), t.number, KIND[t.kind], T_STATUS[t.status].label.replace(' – sperren!', ''), t.holder, t.department, t.profile, t.issued_at ? fmtDate(t.issued_at) : '', t.due_back ? fmtDate(t.due_back) : '', t.ticket]);
    const csv = [head, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
    saveBlob(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }), `Transponder_${today()}.csv`);
  };
  const refreshOpen = async () => { reload(); if (open) { const fresh = (await api.get<Transponder[]>('/api/stock/transponders')).find((x) => x.id === open.id); setOpen(fresh ?? null); } };
  return (
    <>
      {data ? (
        <div className="kpi-row">
          <div className="kpi tone-primary"><Icon name="user_check" size={28} /><div><div className="value"><CountUp text={count((t) => t.status === 'issued')} /></div><div className="label">Ausgegeben</div></div></div>
          <div className="kpi tone-success"><Icon name="package" size={28} /><div><div className="value"><CountUp text={count((t) => t.status === 'stock')} /></div><div className="label">Im Lager</div></div></div>
          <div className={`kpi ${count((t) => t.status === 'lost') ? 'tone-error' : 'tone-neutral'}`}><Icon name="alert_triangle" size={28} /><div><div className="value"><CountUp text={count((t) => t.status === 'lost')} /></div><div className="label">Verloren, noch nicht gesperrt</div></div></div>
          <div className={`kpi ${count((t) => t.overdue) ? 'tone-warning' : 'tone-neutral'}`}><Icon name="calendar_time" size={28} /><div><div className="value"><CountUp text={count((t) => t.overdue)} /></div><div className="label">Rückgabe überfällig</div></div></div>
        </div>
      ) : null}
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nummer, Person, Abteilung, Bereich …" aria-label="Transponder suchen" /></div>
        <Segmented value={filter} onChange={setFilter} label="Filter" options={[
          { value: 'issued', label: 'Ausgegeben' }, { value: 'attention', label: 'Handlungsbedarf' }, { value: 'stock', label: 'Im Lager' }, { value: 'all', label: 'Alle' }]} />
        <span className="grow" />
        <button className="btn outlined" onClick={exportCsv} disabled={!list.length}><Icon name="download" size={20} /> CSV</button>
        {canCreate ? <button className="btn filled" onClick={() => setCreate(true)}><Icon name="add" size={20} /> Transponder erfassen</button> : null}
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !list.length ? <EmptyState icon="key" title={all.length ? 'Keine Treffer' : 'Noch keine Transponder erfasst'} /> : null}
      {list.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Nummer</th><th>Status</th><th>Person</th><th>Abteilung</th><th>Schließprofil</th><th>Seit</th><th className="nowrap">Rückgabe bis</th>{canEdit ? <th><span className="sr-only">Aktion</span></th> : null}</tr></thead>
            <Flip as="tbody" items=":scope > tr">
              {list.map((t) => {
                const st = T_STATUS[t.status];
                const quick: Action | null = t.status === 'issued' ? 'return' : t.status === 'stock' ? 'issue' : t.status === 'lost' ? 'block' : null;
                return (
                  <tr key={t.id} className="clickable" onClick={() => setOpen(t)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(t); }}>
                    <td className="mono"><strong>{t.number}</strong>{t.kind !== 'transponder' ? <div className="body-s muted">{KIND[t.kind]}</div> : null}{showSite ? <div className="body-s muted">{t.site_name}</div> : null}</td>
                    <td><span className={`chip status ${st.tone}`}>{st.label}</span></td>
                    <td>{t.holder || <span className="muted">–</span>}</td>
                    <td>{t.department || <span className="muted">–</span>}</td>
                    <td className="body-s">{t.profile || <span className="muted">–</span>}</td>
                    <td className="nowrap">{t.status === 'issued' && t.issued_at ? fmtDate(t.issued_at) : t.status === 'lost' && t.lost_at ? <span className="err-text">{fmtRelative(t.lost_at)}</span> : <span className="muted">–</span>}</td>
                    <td className="nowrap">{t.due_back ? <span className={t.overdue ? 'err-text' : undefined}>{fmtDate(t.due_back)}</span> : <span className="muted">unbefristet</span>}</td>
                    {canEdit ? <td className="nowrap tp-quick" onClick={(e) => e.stopPropagation()}>{quick && canEditAt(t.site_id) ? <button className="btn text" onClick={() => setAct({ t, a: quick })}><Icon name={ACTIONS[quick].icon} size={18} /> {ACTIONS[quick].label}</button> : null}</td> : null}
                  </tr>
                );
              })}
            </Flip>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">{list.length} von {all.length} · Verlorene Transponder sofort im Schließsystem sperren; die Glocke erinnert, bis die Sperre bestätigt ist.</p>
      {create ? <NewDialog open onClose={() => setCreate(false)} onSaved={() => { setCreate(false); reload(); }} /> : null}
      {open && !act ? <DetailDialog t={open} onClose={() => setOpen(null)} onAction={(a) => setAct({ t: open, a })} onChanged={() => { setOpen(null); reload(); }} /> : null}
      {act ? <ActionDialog t={act.t} action={act.a} onClose={() => setAct(null)} onSaved={() => { setAct(null); void refreshOpen(); }} /> : null}
    </>
  );
}
