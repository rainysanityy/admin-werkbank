/**
 * Anwesenheit & Vertretung: wer ist heute da, wer vertritt wen, wer hat Rufbereitschaft – dazu eine Monatsübersicht
 * (Personen × Tage) und eine Liste. Einträge: persönlich abwesend (ohne Grund), dienstlich abwesend, mobiles Arbeiten,
 * Rufbereitschaft (mit Erreichbarkeit) und eine eigene Kategorie („Freitext“), jeweils mit optionaler Bemerkung. Bewusst ohne Grund wie „krank“ (Gesundheitsdaten).
 * Jeder Eintrag ist einmalig oder kehrt wöchentlich wieder (Wochentage, Abstand, optionales Ende); einzelne Termine einer Reihe lassen sich ändern.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { CalEntry, CalKind, CalPerson, CalRepeat } from '../api/types';
import { useCanEdit } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { OneSitePicker, SiteRequired, useOneSite } from '../components/sites';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, ReadOnlyNote, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDate, initials } from '../util/format';
import { isAway, presenceOn, rowKey } from '../util/presence';
import { describeSeries, isoWeekday, normalizeSeries, seriesDays, WEEKDAYS, WEEKDAYS_SHORT } from '../util/presenceSeries';

export const CAL_KIND: Record<CalKind, { label: string; short: string; icon: string }> = {
  persoenlich: { label: 'Persönlich abwesend', short: 'P', icon: 'user_off' },
  dienstlich: { label: 'Dienstlich abwesend', short: 'D', icon: 'briefcase' },
  mobil: { label: 'Mobiles Arbeiten', short: 'M', icon: 'home_share' },
  rufbereitschaft: { label: 'Rufbereitschaft', short: 'R', icon: 'phone_call' },
  freitext: { label: 'Freitext', short: 'F', icon: 'edit' },
};
const KINDS = Object.keys(CAL_KIND) as CalKind[];
/** Angezeigte Art: bei „Freitext“ die eingegebene Bezeichnung, Kürzel ist ihr erster Buchstabe */
const kindLabel = (e: { kind: CalKind; label: string }) => (e.kind === 'freitext' && e.label ? e.label : CAL_KIND[e.kind].label);
const kindShort = (e: { kind: CalKind; label: string }) => (e.kind === 'freitext' && e.label ? [...e.label][0]!.toUpperCase() : CAL_KIND[e.kind].short);
/** Filter in der Legende: jede eigene Bezeichnung für sich, ohne Rücksicht auf Groß- und Kleinschreibung */
const filterKey = (e: { kind: CalKind; label: string }) => (e.kind === 'freitext' ? `freitext:${e.label.toLowerCase()}` : e.kind);

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s: string, n: number) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return iso(d); };
const todayIso = () => iso(new Date());
const covers = (e: CalEntry, day: string) => e.start_date <= day && e.end_date >= day;
const span = (e: CalEntry) => (e.start_date === e.end_date ? fmtDate(e.start_date) : `${fmtDate(e.start_date)} – ${fmtDate(e.end_date)}`);
/** Zusatz bei Terminen einer Reihe, z. B. „, jeden Freitag“ */
const rhythm = (e: CalEntry) => (e.repeat ? `, ${describeSeries(e.repeat)}` : '');
const personKey = (p: { sub: string | null; name: string }) => (p.sub ? `s:${p.sub}` : `n:${p.name.toLowerCase()}`);
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
/** Arbeitstage (Mo–Fr) eines Eintrags */
function workdays(e: CalEntry): number {
  let n = 0;
  for (let d = e.start_date; d <= e.end_date; d = addDays(d, 1)) { const w = new Date(`${d}T12:00:00`).getDay(); if (w !== 0 && w !== 6) n++; }
  return n;
}

const LABEL_MAX = 40;
const NOTE_MAX = 300;
const NOTE_HINT: Record<CalKind, string> = {
  persoenlich: 'z. B. Übergabe liegt in der Doku – bitte keine Gründe oder Gesundheitsangaben',
  dienstlich: 'z. B. Dienstreise, Fortbildung, Außentermin',
  mobil: 'z. B. ab 9 Uhr per Telefon erreichbar',
  rufbereitschaft: 'z. B. Tausch mit einer Kollegin, Besonderheiten',
  freitext: 'z. B. Ort oder Uhrzeit – bitte keine Gesundheitsangaben',
};

type Form = { id: string | null; kind: CalKind; label: string; away: boolean; person_name: string; person_sub: string | null; start_date: string; end_date: string; deputy_name: string; deputy_sub: string | null; contact: string; note: string;
  /** Wiederholung; end_date ist bei einer Reihe das optionale Ende („“ = ohne Ende) */
  repeat: boolean; weekdays: number[]; every: number;
  /** angeklickter Termin einer Reihe */
  at: { series: string; day: string; rule: CalRepeat } | null; scope: Scope };
/** Was eine Änderung an einem Termin einer Reihe betrifft */
type Scope = 'one' | 'from' | 'all';
/** Vorschlag für den Wochentag: der des gewählten Tages, am Wochenende keiner */
const dayGuess = (d: string) => { const w = isoWeekday(d); return w < 6 ? [w] : []; };
const blank = (day: string, person?: CalPerson): Form => ({ id: null, kind: 'persoenlich', label: '', away: true, person_name: person?.name ?? '', person_sub: person?.sub ?? null, start_date: day, end_date: day, deputy_name: '', deputy_sub: null, contact: '', note: '', repeat: false, weekdays: dayGuess(day), every: 1, at: null, scope: 'one' });

function EntryDialog({ form, site, labels, onClose, people, onSaved }: { form: Form | null; site: string; labels: string[]; onClose: () => void; people: CalPerson[]; onSaved: () => void }) {
  const [f, setF] = useState<Form | null>(form);
  const [lastForm, setLastForm] = useState<Form | null>(form);
  if (form !== lastForm) { setLastForm(form); setF(form); }
  const snack = useSnackbar();
  const { busy, error, save, setError } = useSaver();
  const [confirmDel, setConfirmDel] = useState(false);
  if (!f) return null;
  const match = (name: string) => people.find((p) => p.sub && p.name.toLowerCase() === name.trim().toLowerCase())?.sub ?? null;
  const away = isAway(f);
  const own = f.kind === 'freitext';
  const rule = { weekdays: f.weekdays, every: f.every, start_date: f.start_date, end_date: f.end_date || null };
  const first = f.repeat ? normalizeSeries(rule) : null;
  const next = first ? seriesDays(first, first.start_date > todayIso() ? first.start_date : todayIso(), addDays(first.start_date > todayIso() ? first.start_date : todayIso(), 400), 4) : [];
  const datesOk = !!f.start_date && (f.repeat ? !!first && (f.scope !== 'from' || f.start_date >= f.at!.day) : !!f.end_date && f.end_date >= f.start_date);
  const seriesUrl = f.at ? `/api/team-calendar/series/${f.at.series}` : '';
  const setScope = (scope: Scope) => {
    const { day, rule: r } = f.at!;
    setConfirmDel(false);
    setF({ ...f, scope, repeat: scope !== 'one', weekdays: r.weekdays, every: r.every, start_date: scope === 'all' ? r.start_date : day, end_date: scope === 'one' ? day : r.end_date ?? '' });
  };
  const restore = (day: string) => void save(async () => {
    await api.put(`${seriesUrl}/days/${day}`, {});
    setF({ ...f, at: { ...f.at!, rule: { ...f.at!.rule, skipped: f.at!.rule.skipped.filter((d) => d !== day) } } });
  }, 'Termin wieder aufgenommen', onSaved);
  const submit = () => void save(async () => {
    const { id: _id, at: _at, scope: _scope, repeat: _repeat, weekdays, every, ...entry } = f;
    const body = { ...entry, label: own ? f.label : '', away: own && f.away, deputy_name: away ? f.deputy_name : '', deputy_sub: away ? f.deputy_sub : null, contact: f.kind === 'rufbereitschaft' ? f.contact : '' };
    const series = { ...body, weekdays, every, end_date: f.end_date || null };
    const r = f.at
      ? f.scope === 'one' ? await api.post<CalEntry>(`${seriesUrl}/days/${f.at.day}`, body) : await api.put<CalEntry>(`${seriesUrl}${f.scope === 'from' ? `?from=${f.at.day}` : ''}`, series)
      : f.repeat ? await api.post<CalEntry>('/api/team-calendar/series', { ...series, site_id: site })
        : f.id ? await api.put<CalEntry>(`/api/team-calendar/${f.id}`, body) : await api.post<CalEntry>('/api/team-calendar', { ...body, site_id: site });
    for (const w of r.warnings ?? []) snack(w, true);
  }, f.id ? 'Eintrag gespeichert' : f.repeat ? 'Wiederkehrender Eintrag angelegt' : 'Eintrag angelegt', () => { onSaved(); onClose(); });
  const remove = () => void save(() => api.del(!f.at ? `/api/team-calendar/${f.id}` : f.scope === 'one' ? `${seriesUrl}/days/${f.at.day}` : `${seriesUrl}${f.scope === 'from' ? `?from=${f.at.day}` : ''}`),
    !f.at ? 'Eintrag gelöscht' : f.scope === 'one' ? 'Termin fällt aus' : f.scope === 'from' ? 'Reihe beendet' : 'Reihe gelöscht', () => { onSaved(); close(); });
  const close = () => { setError(null); setConfirmDel(false); onClose(); };
  return (
    <Dialog open={!!form} title={f.at ? 'Wiederkehrenden Eintrag bearbeiten' : f.id ? 'Eintrag bearbeiten' : 'Neuer Eintrag'} onClose={close}
      actions={<>
        {f.id ? <button className="btn text danger-text" onClick={() => setConfirmDel(true)}><Icon name="delete" size={20} /> {f.at && f.scope === 'one' ? 'Ausfallen lassen' : 'Löschen'}</button> : null}
        <span className="spacer" />
        <button className="btn text" onClick={close}>Abbrechen</button>
        <button className="btn filled" disabled={busy || (own && !f.label.trim()) || !f.person_name.trim() || !datesOk} onClick={submit}>Speichern</button></>}>
      <ErrorBanner error={error} />
      {confirmDel ? (
        <div className="banner tone-error"><Icon name="warning" /><span>{!f.at ? 'Eintrag wirklich löschen?' : f.scope === 'one' ? `Nur den Termin am ${fmtDate(f.at.day)} ausfallen lassen?`
          : f.scope === 'from' ? `Alle Termine ab ${fmtDate(f.at.day)} löschen? Frühere bleiben stehen.` : 'Ganze Reihe löschen, auch vergangene Termine?'}</span>
          <button className="btn danger small" disabled={busy} onClick={remove}>{f.at && f.scope === 'one' ? 'Ausfallen lassen' : 'Löschen'}</button></div>
      ) : null}
      {f.at ? (
        <div className="tc-scope">
          <p className="body-m mt-0 mb-0"><Icon name="repeat" size={18} /> <strong>{describeSeries(f.at.rule)}</strong> seit {fmtDate(f.at.rule.start_date)}{f.at.rule.end_date ? ` bis ${fmtDate(f.at.rule.end_date)}` : ', ohne Ende'}</p>
          <Segmented<Scope> label="Änderung gilt für" value={f.scope} onChange={setScope} options={[{ value: 'one', label: `Nur ${fmtDate(f.at.day)}` },
            ...(f.at.day > f.at.rule.start_date ? [{ value: 'from' as const, label: 'Ab diesem Termin' }] : []), { value: 'all', label: 'Ganze Reihe' }]} />
        </div>
      ) : null}
      <div className="tc-kinds" role="radiogroup" aria-label="Art">
        {KINDS.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={f.kind === k} className={`tc-kind-card tc-k-${k}`} onClick={() => setF({ ...f, kind: k })}>
            <Icon name={CAL_KIND[k].icon} size={22} /><span>{CAL_KIND[k].label}</span>
          </button>
        ))}
      </div>
      <div className="form-grid two">
        {own ? <>
          <div className="field span-2"><label htmlFor="tc-label">Bezeichnung der Kategorie <span className="req">*</span></label>
            <input id="tc-label" className="input" list="tc-labels" maxLength={LABEL_MAX} value={f.label} placeholder="z. B. Schulung, Messe, Inventur" aria-describedby="tc-label-help" onChange={(e) => setF({ ...f, label: e.target.value })} />
            <datalist id="tc-labels">{labels.map((l) => <option key={l} value={l} />)}</datalist>
            <span id="tc-label-help" className="supporting">Erscheint überall als Art des Eintrags, auch auf der Startseite. Bitte keine Krankheiten oder anderen Gesundheitsangaben.</span></div>
          <div className="field span-2"><span className="tc-field-label" aria-hidden="true">Person zählt als</span>
            <Segmented label="Person zählt als" value={f.away ? 'away' : 'here'} onChange={(v) => setF({ ...f, away: v === 'away' })}
              options={[{ value: 'away', label: 'Abwesend', icon: 'user_off' }, { value: 'here', label: 'Anwesend', icon: 'user_check' }]} /></div>
        </> : null}
        <div className="field span-2"><label htmlFor="tc-person">Person <span className="req">*</span></label>
          <input id="tc-person" className="input" list="tc-people" maxLength={160} value={f.person_name} autoFocus={!f.person_name}
            onChange={(e) => setF({ ...f, person_name: e.target.value, person_sub: match(e.target.value) })} />
          <datalist id="tc-people">{people.map((p) => <option key={personKey(p)} value={p.name} />)}</datalist></div>
        {!f.id ? (
          <div className="field span-2"><span className="tc-field-label" aria-hidden="true">Wiederholung</span>
            <Segmented label="Wiederholung" value={f.repeat ? 'weekly' : 'once'} options={[{ value: 'once', label: 'Einmalig', icon: 'calendar' }, { value: 'weekly', label: 'Wöchentlich', icon: 'repeat' }]}
              onChange={(v) => setF({ ...f, repeat: v === 'weekly', end_date: v === 'weekly' ? '' : f.start_date })} /></div>
        ) : null}
        {f.repeat ? (
          <fieldset className="card outlined rec-rule tc-rule span-2">
            <legend className="title-s">Rhythmus</legend>
            <div className="row wrap rec-rule-row">
              <div className="tc-weekdays" role="group" aria-label="Wochentage">
                {WEEKDAYS_SHORT.map((w, i) => {
                  const on = f.weekdays.includes(i + 1);
                  return <button key={w} type="button" className="chip filter" aria-pressed={on} aria-label={WEEKDAYS[i]} onClick={() => setF({ ...f, weekdays: on ? f.weekdays.filter((d) => d !== i + 1) : [...f.weekdays, i + 1] })}>{w}</button>;
                })}
              </div>
              <label className="row nowrap body-m">alle
                <input className="input rec-num" type="number" min={1} max={12} value={f.every} aria-label="Abstand in Wochen" onChange={(e) => setF({ ...f, every: Math.min(12, Math.max(1, Math.trunc(Number(e.target.value)) || 1)) })} />
                {f.every === 1 ? 'Woche' : 'Wochen'}</label>
            </div>
            <div className="form-grid two">
              <div className="field mb-0"><label htmlFor="tc-from">Beginnt ab <span className="req">*</span></label>
                <input id="tc-from" className="input" type="date" min={f.scope === 'from' && f.at ? f.at.day : undefined} value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></div>
              <div className="field mb-0"><label htmlFor="tc-to">Endet am (optional)</label>
                <input id="tc-to" className="input" type="date" min={f.start_date} value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} />
                <span className="supporting">Leer = ohne Ende.</span></div>
            </div>
            <p className="body-m mb-0 rec-preview" aria-live="polite"><Icon name="calendar_time" size={18} /> <span>{!f.weekdays.length ? 'Bitte mindestens einen Wochentag wählen.' : !first ? 'In diesem Zeitraum liegt kein Termin.'
              : <><strong>{describeSeries(first)}</strong>{next.length ? ` · nächste Termine: ${next.map((d) => fmtDate(d)).join(', ')}` : ' · keine weiteren Termine'}</>}</span></p>
            {f.at?.rule.skipped.length ? (
              <div className="row wrap gap-xs"><span className="body-s muted">Ausgefallen oder einzeln geändert:</span>
                {f.at.rule.skipped.map((d) => <button key={d} type="button" className="chip-btn small" disabled={busy} title={`Termin am ${fmtDate(d)} wieder aufnehmen`} aria-label={`Termin am ${fmtDate(d)} wieder aufnehmen`} onClick={() => restore(d)}><Icon name="refresh" size={14} /> {fmtDate(d)}</button>)}</div>
            ) : null}
            <span className="body-s muted">Einmalige Einträge der Person, z. B. Urlaub, gehen an diesen Tagen vor.</span>
          </fieldset>
        ) : <>
        <div className="field"><label htmlFor="tc-from">Von <span className="req">*</span></label><input id="tc-from" className="input" type="date" value={f.start_date}
          onChange={(e) => setF({ ...f, start_date: e.target.value, end_date: f.end_date < e.target.value ? e.target.value : f.end_date, weekdays: f.id ? f.weekdays : dayGuess(e.target.value || f.start_date) })} /></div>
        <div className="field"><label htmlFor="tc-to">Bis <span className="req">*</span></label><input id="tc-to" className="input" type="date" min={f.start_date} value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></div>
        </>}
        {away ? (
          <div className="field span-2"><label htmlFor="tc-deputy">Vertretung</label>
            <input id="tc-deputy" className="input" list="tc-people" maxLength={160} value={f.deputy_name} onChange={(e) => setF({ ...f, deputy_name: e.target.value, deputy_sub: match(e.target.value) })} />
            <span className="supporting">Wer übernimmt in dieser Zeit? Ist die Vertretung selbst abwesend, erscheint ein Hinweis.</span></div>
        ) : null}
        {f.kind === 'rufbereitschaft' ? (
          <div className="field span-2"><label htmlFor="tc-contact">Erreichbar über</label>
            <input id="tc-contact" className="input" maxLength={80} value={f.contact} placeholder="z. B. Bereitschaftshandy 0170 …" onChange={(e) => setF({ ...f, contact: e.target.value })} /></div>
        ) : null}
        <div className="field span-2"><label htmlFor="tc-note">Bemerkung</label>
          <textarea id="tc-note" className="textarea tc-note-input" rows={3} maxLength={NOTE_MAX} value={f.note} placeholder={NOTE_HINT[f.kind]} aria-describedby="tc-note-help" onChange={(e) => setF({ ...f, note: e.target.value })} />
          <span id="tc-note-help" className="supporting">Freiwillig, {f.note.length} von {NOTE_MAX} Zeichen. Sichtbar für alle, die diese Seite sehen dürfen.</span></div>
      </div>
      {f.kind === 'persoenlich' ? <p className="body-s muted mb-0"><Icon name="info" size={16} /> „Persönlich abwesend“ nennt bewusst keinen Grund (Urlaub, Krankheit …). Gesundheitsangaben gehören nicht in die Werkbank, auch nicht in die Bemerkung.</p> : null}
    </Dialog>
  );
}

function Today({ entries, people, onOpen, onNew }: { entries: CalEntry[]; people: CalPerson[] | null; onOpen: (e: CalEntry) => void; onNew?: (p: CalPerson) => void }) {
  const day = todayIso();
  const now = entries.filter((e) => covers(e, day));
  const oncall = now.filter((e) => e.kind === 'rufbereitschaft');
  const { onsite, mobile, present, away } = presenceOn(day, people ?? [], entries);
  const weekend = [0, 6].includes(new Date(`${day}T12:00:00`).getDay());
  // Reihen nur mit ihrem nächsten Termin
  const seen = new Set<string>();
  const soon = entries.filter((e) => e.start_date > day && e.start_date <= addDays(day, 14) && isAway(e) && !(e.series_id && (seen.has(e.series_id) || !seen.add(e.series_id))));
  const nextOncall = entries.filter((e) => e.kind === 'rufbereitschaft' && e.start_date > day).sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
  const Row = ({ e, extra }: { e: CalEntry; extra?: string }) => (
    <li><button type="button" className="tc-today-row" onClick={() => onOpen(e)}>
      <span className={`tc-dot tc-k-${e.kind}`} aria-hidden="true"><Icon name={CAL_KIND[e.kind].icon} size={16} /></span>
      <span className="tc-today-who"><strong>{e.person_name}</strong><span className="body-s muted">{extra ?? `${kindLabel(e)}${e.repeat ? rhythm(e) : ` · bis ${fmtDate(e.end_date)}`}`}</span>
        {e.note ? <span className="body-s tc-note">{e.note}</span> : null}</span>
      {e.deputy_name ? <span className="chip tone-primary tc-deputy" title="Vertretung"><Icon name="arrows_exchange" size={14} /> {e.deputy_name}</span> : null}
    </button></li>
  );
  return (
    <div className="tc-today">
      <section className="card tc-oncall">
        <h2 className="title-s mt-0"><Icon name="phone_call" size={20} /> Rufbereitschaft jetzt</h2>
        {oncall.length ? oncall.map((e) => (
          <button key={e.id} type="button" className="tc-oncall-who" onClick={() => onOpen(e)}>
            <span className="tc-avatar" aria-hidden="true">{initials(e.person_name)}</span>
            <span><strong className="title-m">{e.person_name}</strong><br /><span className="body-m">{e.contact || 'Erreichbarkeit nicht hinterlegt'}</span><br />
              <span className="body-s muted">bis {fmtDate(e.end_date)}</span>
              {e.note ? <span className="body-s tc-note">{e.note}</span> : null}</span>
          </button>
        )) : <p className="body-m muted mb-0">Niemand eingetragen.</p>}
        {nextOncall ? <p className="body-s muted mb-0">Danach: {nextOncall.person_name} ab {fmtDate(nextOncall.start_date)}</p> : null}
      </section>
      <section className="card outlined">
        <h2 className="title-s mt-0"><Icon name="user_check" size={20} /> Heute anwesend {people ? <span className="chip tone-neutral">{onsite.length + present.length + mobile.length}</span> : null}</h2>
        {!people ? <p className="body-m muted mb-0">Personen werden geladen …</p> : onsite.length ? (
          <ul className="tc-present" aria-label="Vor Ort">{onsite.map((p) => {
            const who = <><span className="tc-avatar small" aria-hidden="true">{initials(p.name)}</span> {p.name}</>;
            return <li key={rowKey(p.name)}>{onNew
              ? <button type="button" className="tc-person" title={`Eintrag für ${p.name} anlegen`} onClick={() => onNew(p)}>{who}</button>
              : <span className="tc-person">{who}</span>}</li>;
          })}</ul>
        ) : present.length ? null : <p className="body-m muted mb-0">Niemand vor Ort.</p>}
        {present.length ? <ul className="tc-today-list tc-present-own" aria-label="Anwesend mit eigener Kategorie">{present.map((e) => <Row key={e.id} e={e} />)}</ul> : null}
        {mobile.length ? <>
          <h3 className="body-m tc-sub"><Icon name="home_share" size={16} /> Mobil erreichbar</h3>
          <ul className="tc-today-list">{mobile.map((e) => <Row key={e.id} e={e} />)}</ul>
        </> : null}
        <p className="body-s muted mb-0 tc-present-hint">{weekend ? 'Heute ist Wochenende. ' : ''}Anwesend ist, wer für heute keine Abwesenheit eingetragen hat.</p>
      </section>
      <section className="card outlined">
        <h2 className="title-s mt-0"><Icon name="user_off" size={20} /> Heute nicht da <span className="chip tone-neutral">{away.length}</span></h2>
        {away.length ? <ul className="tc-today-list">{away.map((e) => <Row key={e.id} e={e} />)}</ul> : <p className="body-m muted mb-0">Alle da.</p>}
      </section>
      <section className="card outlined">
        <h2 className="title-s mt-0"><Icon name="calendar_time" size={20} /> Nächste 14 Tage</h2>
        {soon.length ? <ul className="tc-today-list">{soon.map((e) => <Row key={e.id} e={e} extra={`${kindLabel(e)} · ${span(e)}${rhythm(e)}`} />)}</ul> : <p className="body-m muted mb-0">Keine Abwesenheiten geplant.</p>}
      </section>
    </div>
  );
}

function MonthGrid({ month, entries, people, canEdit, onNew, onOpen }: {
  month: string; entries: CalEntry[]; people: CalPerson[]; canEdit: boolean; onNew: (day: string, p?: CalPerson) => void; onOpen: (e: CalEntry) => void;
}) {
  const first = `${month}-01`;
  const n = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const days = Array.from({ length: n }, (_, i) => addDays(first, i));
  const today = todayIso();
  // Zeilen: Personen mit Einträgen im Monat zuerst, dann alle weiteren Konten
  const rows = useMemo(() => {
    const account = new Map<string, CalPerson>();
    for (const p of people) { const k = rowKey(p.name); if (!account.get(k)?.sub) account.set(k, p); }
    const m = new Map<string, CalPerson>();
    for (const e of entries.filter((x) => x.kind !== 'rufbereitschaft')) {
      const k = rowKey(e.person_name);
      if (!m.has(k)) m.set(k, account.get(k) ?? { sub: e.person_sub, name: e.person_name });
    }
    const withEntries = [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const rest = [...account.entries()].filter(([k]) => !m.has(k)).map(([, p]) => p).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    return [...withEntries, ...rest];
  }, [entries, people]);
  const oncall = entries.filter((e) => e.kind === 'rufbereitschaft');
  const cell = (list: CalEntry[], day: string) => list.find((e) => covers(e, day));
  const cls = (day: string) => { const w = new Date(`${day}T12:00:00`).getDay(); return `${w === 0 || w === 6 ? ' we' : ''}${day === today ? ' today' : ''}`; };
  const renderCell = (e: CalEntry | undefined, day: string, who?: CalPerson) => {
    if (e) {
      const startHere = e.start_date === day || day === first;
      // Bezeichnung und Bemerkung laufen ab dem ersten sichtbaren Tag über die ganze Balkenlänge
      const len = startHere ? days.filter((d) => d >= day && d <= e.end_date).length : 0;
      return (
        <td key={day} className={`tc-cell${cls(day)}`}>
          <button type="button" className={`tc-bar tc-k-${e.kind}${e.start_date === day ? ' s' : ''}${e.end_date === day ? ' e' : ''}${startHere ? ' first' : ''}`}
            title={`${e.person_name}: ${kindLabel(e)}, ${span(e)}${rhythm(e)}${e.deputy_name ? ` · Vertretung ${e.deputy_name}` : ''}${e.contact ? ` · ${e.contact}` : ''}${e.note ? `\n${e.note}` : ''}`}
            aria-label={`${e.person_name}, ${kindLabel(e)}, ${span(e)}${rhythm(e)}${startHere && e.note ? `, ${e.note}` : ''}`} onClick={() => onOpen(e)}>
            {startHere ? <span className="tc-bar-text" style={{ width: `calc(${len * 100}% - ${len > 1 ? 12 : 5}px)` }}>
              {e.kind === 'rufbereitschaft' ? initials(e.person_name) : e.kind === 'freitext' && len > 1 ? <span className="tc-bar-label">{e.label}</span> : kindShort(e)}{e.repeat ? <Icon name="repeat" size={11} /> : null}{e.note ? (len > 1 ? <span className="tc-bar-note">{e.note}</span> : <span className="tc-bar-dot" />) : null}
            </span> : null}
          </button>
        </td>
      );
    }
    return (
      <td key={day} className={`tc-cell${cls(day)}`}>
        {canEdit ? <button type="button" className="tc-empty" aria-label={`Eintrag am ${fmtDate(day)}${who ? ` für ${who.name}` : ''}`} onClick={() => onNew(day, who)} /> : null}
      </td>
    );
  };
  return (
    <div className="tc-grid-wrap">
      <table className="tc-grid">
        <thead><tr>
          <th className="tc-name" scope="col">Person</th>
          {days.map((d) => { const dt = new Date(`${d}T12:00:00`); return <th key={d} scope="col" className={`tc-day${cls(d)}`}><span>{WD[dt.getDay()]}</span><strong>{dt.getDate()}</strong></th>; })}
        </tr></thead>
        <tbody>
          <tr className="tc-oncall-row">
            <th scope="row" className="tc-name"><Icon name="phone_call" size={16} /> Rufbereitschaft</th>
            {days.map((d) => renderCell(cell(oncall, d), d))}
          </tr>
          {rows.map((p) => {
            const mine = entries.filter((e) => e.kind !== 'rufbereitschaft' && rowKey(e.person_name) === rowKey(p.name));
            return (
              <tr key={rowKey(p.name)}>
                <th scope="row" className="tc-name"><span className="tc-avatar small" aria-hidden="true">{initials(p.name)}</span> {p.name}</th>
                {days.map((d) => renderCell(cell(mine, d), d, p))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 ? <p className="body-s muted">Noch keine Personen. Personen mit Werkbank-Konto erscheinen nach ihrer ersten Anmeldung.</p> : null}
    </div>
  );
}

export function TeamCalendar() {
  return <SiteRequired><Calendar /></SiteRequired>;
}

/** Immer eine Dienststelle: Zeilen fassen gleiche Namen zusammen, das ginge über mehrere hinweg schief */
function Calendar() {
  const cur = useOneSite().cur;
  const site = cur?.id ?? '';
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [view, setView] = useState<'month' | 'list'>('month');
  const first = `${month}-01`;
  const last = addDays(addDays(first, 32).slice(0, 7) + '-01', -1);
  // Für „Heute“ und „Nächste 14 Tage“ immer ab heute laden, für den Monat dessen Spanne
  const from = first < todayIso() ? first : todayIso();
  const to = last > addDays(todayIso(), 31) ? last : addDays(todayIso(), 31);
  const data = useApi(() => api.get<CalEntry[]>('/api/team-calendar', { from, to, site }), [from, to, site]);
  const people = useApi(() => api.get<CalPerson[]>('/api/team-calendar/people', { site }), [site]);
  const canEdit = useCanEdit('anwesenheit') && !!cur?.write && cur.active;
  const [form, setForm] = useState<Form | null>(null);
  const [kindFilter, setKindFilter] = useState('');
  const all = data.data ?? [];
  const inMonth = all.filter((e) => e.start_date <= last && e.end_date >= first);
  const shown = kindFilter ? inMonth.filter((e) => filterKey(e) === kindFilter) : inMonth;
  // Legende: feste Arten, dazu jede eigene Bezeichnung des Monats (und die gerade gefilterte)
  const labels = [...new Map(all.filter((e) => e.kind === 'freitext').map((e) => [filterKey(e), e.label])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'de'));
  const legend: { key: string; kind: CalKind; label: string }[] = [
    ...KINDS.filter((k) => k !== 'freitext').map((k) => ({ key: k as string, kind: k, label: '' })),
    ...labels.filter(([k]) => k === kindFilter || inMonth.some((e) => filterKey(e) === k)).map(([key, label]) => ({ key, kind: 'freitext' as const, label })),
  ];
  const open = (e: CalEntry) => {
    if (!canEdit) return;
    setForm({ id: e.id, kind: e.kind, label: e.label, away: e.kind === 'freitext' ? e.away : true, person_name: e.person_name, person_sub: e.person_sub, start_date: e.start_date, end_date: e.end_date, deputy_name: e.deputy_name, deputy_sub: e.deputy_sub, contact: e.contact, note: e.note,
      repeat: false, weekdays: e.repeat?.weekdays ?? [], every: e.repeat?.every ?? 1, at: e.series_id && e.repeat ? { series: e.series_id, day: e.start_date, rule: e.repeat } : null, scope: 'one' });
  };
  const shift = (n: number) => { const d = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1); setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); };
  const monthLabel = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(new Date(`${first}T12:00:00`));
  return (
    <>
      <nav className="breadcrumb body-m"><Link to="/werkzeuge">Werkzeuge</Link> / Anwesenheit &amp; Vertretung</nav>
      <PageHead title="Anwesenheit & Vertretung" sub="Wer ist da, wer vertritt wen, wer hat Rufbereitschaft">
        {canEdit ? <button className="btn filled" onClick={() => setForm(blank(todayIso()))}><Icon name="add" size={20} /> Eintrag</button> : null}
      </PageHead>
      <OneSitePicker />
      {!canEdit && cur?.write ? <ReadOnlyNote /> : null}
      <ErrorBanner error={data.error ?? people.error} />
      {data.loading && !data.data ? <ListSkeleton rows={4} /> : <Today entries={all} people={people.data ?? null} onOpen={open} onNew={canEdit ? (p) => setForm(blank(todayIso(), p)) : undefined} />}

      <div className="wb-toolbar tc-toolbar">
        <div className="row">
          <button className="icon-btn" aria-label="Vorheriger Monat" title="Vorheriger Monat" onClick={() => shift(-1)}><Icon name="back" size={20} /></button>
          <h2 className="title-l mt-0 mb-0 tc-month">{monthLabel}</h2>
          <button className="icon-btn" aria-label="Nächster Monat" title="Nächster Monat" onClick={() => shift(1)}><Icon name="chevron" size={20} /></button>
          {month !== todayIso().slice(0, 7) ? <button className="btn text small" onClick={() => setMonth(todayIso().slice(0, 7))}>Heute</button> : null}
        </div>
        <Segmented label="Ansicht" value={view} onChange={setView} options={[{ value: 'month', label: 'Monat', icon: 'calendar' }, { value: 'list', label: 'Liste', icon: 'list' }]} />
      </div>
      <div className="tc-legend" role="group" aria-label="Arten (Filter)">
        {legend.map((l) => (
          <button key={l.key} type="button" className={`chip filter tc-legend-chip tc-k-${l.kind}`} aria-pressed={kindFilter === l.key} onClick={() => setKindFilter(kindFilter === l.key ? '' : l.key)}>
            <span className={`tc-swatch tc-k-${l.kind}`} aria-hidden="true">{kindShort(l)}</span> {kindLabel(l)}
          </button>
        ))}
      </div>
      {view === 'month' ? (
        <MonthGrid month={month} entries={shown} people={kindFilter ? [] : people.data ?? []} canEdit={canEdit} onNew={(d, p) => setForm(blank(d, p))} onOpen={open} />
      ) : shown.length === 0 ? (
        <EmptyState icon="calendar" title="Keine Einträge in diesem Monat" />
      ) : (
        <div className="table-wrap">
          <table className="data tc-table">
            <thead><tr><th>Person</th><th>Art</th><th>Zeitraum</th><th>Arbeitstage</th><th>Vertretung / Erreichbarkeit</th><th>Bemerkung</th></tr></thead>
            <tbody>
              {[...shown].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.person_name.localeCompare(b.person_name, 'de')).map((e) => (
                <tr key={e.id} className={canEdit ? 'clickable' : ''} onClick={() => open(e)}>
                  <td><strong>{e.person_name}</strong></td>
                  <td><span className={`tc-dot tc-k-${e.kind}`} aria-hidden="true"><Icon name={CAL_KIND[e.kind].icon} size={14} /></span> {kindLabel(e)}</td>
                  <td>{span(e)}{e.repeat ? <span className="body-s muted tc-rhythm"><Icon name="repeat" size={14} /> {describeSeries(e.repeat)}</span> : null}</td>
                  <td>{workdays(e)}</td>
                  <td>{e.deputy_name || e.contact || '–'}</td>
                  <td className="body-s tc-note-cell">{e.note || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <EntryDialog form={form} site={site} labels={labels.map(([, l]) => l)} onClose={() => setForm(null)} people={people.data ?? []} onSaved={data.reload} />
    </>
  );
}
