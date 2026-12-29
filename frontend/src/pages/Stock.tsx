import Transponders from './Transponders';
import { useEffect, useMemo, useState } from 'react';
import { NavLink, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { DeviceStatus, HandoverInput, PersonPick, StockArticle, StockCategory, StockDevice, StockForecast, StockHandover, StockMovement } from '../api/types';
import { Icon } from '../components/Icon';
import { CountUp, Flip } from '../motion';
import { SignaturePad } from '../components/SignaturePad';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDate, fmtDateTime } from '../util/format';
import { defaultTarget, SitePicker, SiteRequired, SiteSelect, useSites, useSitesOn } from '../components/sites';
import { RelocateDialog } from './RelocateDialog';
import People, { AccountChip, EMPTY_PERSON, PersonPicker, personKeyOf, personPayload, TicketDialog, TicketLink } from './StockPeople';

export const CATEGORY: Record<StockCategory, { label: string; icon: string }> = {
  laptop: { label: 'Laptop', icon: 'laptop' },
  desktop: { label: 'PC / All-in-One', icon: 'desktop' },
  monitor: { label: 'Monitor', icon: 'monitor' },
  dock: { label: 'Dockingstation', icon: 'dock' },
  keyboard: { label: 'Tastatur', icon: 'keyboard' },
  mouse: { label: 'Maus', icon: 'mouse' },
  headset: { label: 'Headset', icon: 'headset' },
  phone: { label: 'Smartphone', icon: 'phone' },
  tablet: { label: 'Tablet', icon: 'tablet' },
  cable: { label: 'Kabel / Adapter', icon: 'cable' },
  printer: { label: 'Drucker / Scanner', icon: 'printer2' },
  other: { label: 'Sonstiges', icon: 'package' },
};
const DEVICE_STATUS: Record<DeviceStatus, { label: string; tone: string }> = {
  stock: { label: 'Auf Lager', tone: 'tone-success' },
  issued: { label: 'Ausgegeben', tone: 'tone-primary' },
  repair: { label: 'Reparatur', tone: 'tone-warning' },
  retired: { label: 'Ausgemustert', tone: 'tone-neutral' },
};
const MOVE_LABEL: Record<StockMovement['kind'], { label: string; tone: string }> = {
  in: { label: 'Eingang', tone: 'tone-success' },
  out: { label: 'Ausgabe', tone: 'tone-primary' },
  return: { label: 'Rücknahme', tone: 'tone-secondary' },
  repair: { label: 'Reparatur', tone: 'tone-warning' },
  retire: { label: 'Ausgemustert', tone: 'tone-neutral' },
  correct: { label: 'Korrektur', tone: 'tone-neutral' },
  delete: { label: 'Gelöscht', tone: 'tone-error' },
};

/* ---------------------------------------------------------------- Übernahme mit Unterschrift */
/** Unterschrift der übernehmenden (bzw. zurückgebenden) Person direkt am Gerät oder Tablet. */
function HandoverFields({ direction, person, item, value, onChange }: {
  direction: 'out' | 'return'; person: string; item: string;
  value: { on: boolean; name: string; sig: string | null }; onChange: (v: { on: boolean; name: string; sig: string | null }) => void;
}) {
  return (
    <fieldset className="handover-box">
      <legend className="label-l"><Icon name="edit" size={18} /> {direction === 'out' ? 'Übernahme bestätigen' : 'Rückgabe bestätigen'}</legend>
      <label className="checkbox"><input type="checkbox" className="switch" checked={value.on} onChange={(e) => onChange({ ...value, on: e.target.checked })} />
        Digital unterschreiben lassen (Übernahmeprotokoll)</label>
      {value.on ? (
        <>
          <div className="field"><label htmlFor="ho-name">Name der unterschreibenden Person <span className="req">*</span></label>
            <input id="ho-name" className="input" value={value.name} placeholder={person || 'Vor- und Nachname'} onChange={(e) => onChange({ ...value, name: e.target.value })} /></div>
          <p className="body-s handover-text">
            {direction === 'out'
              ? <>Ich, <strong>{value.name || person || '…'}</strong>, bestätige, <strong>{item}</strong> erhalten zu haben. Ich behandle es sorgfältig, nutze es nur dienstlich und melde Verlust oder Defekt sofort der IT.</>
              : <>Ich, <strong>{value.name || person || '…'}</strong>, bestätige die Rückgabe von <strong>{item}</strong>.</>}
          </p>
          <SignaturePad onChange={(sig) => onChange({ ...value, sig })} />
          {!value.sig || (value.name || person).trim().length < 2
            ? <p className="body-s mt-0 handover-missing"><Icon name="info" size={16} /> Noch offen: {[(value.name || person).trim().length < 2 ? 'Name' : null, !value.sig ? 'Unterschrift' : null].filter(Boolean).join(' und ')}</p>
            : null}
          <p className="body-s muted mt-0">Gespeichert werden Name, Erklärung, Unterschrift und Zeitpunkt – unveränderlich, mit Prüfsumme. Das Protokoll lässt sich im Journal ansehen und drucken.</p>
        </>
      ) : null}
    </fieldset>
  );
}
const handoverPayload = (h: { on: boolean; name: string; sig: string | null }, person: string): HandoverInput | undefined =>
  h.on && h.sig ? { signer_name: (h.name || person).trim(), signature: h.sig } : undefined;
const handoverMissing = (h: { on: boolean; name: string; sig: string | null }, person: string) => h.on && (!h.sig || (h.name || person).trim().length < 2);

/** Übernahmeprotokoll ansehen und drucken */
export function HandoverDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data, error } = useApi(() => (id ? api.get<StockHandover>(`/api/stock/handovers/${id}`) : Promise.resolve(null)), [id]);
  if (!id) return null;
  return (
    <Dialog open title={data?.direction === 'return' ? 'Rückgabeprotokoll' : 'Übernahmeprotokoll'} onClose={onClose} closeOnBackdrop
      actions={<><span className="grow" /><button className="btn text" onClick={onClose}>Schließen</button>
        <button className="btn filled" disabled={!data} onClick={() => window.print()}><Icon name="print" size={20} /> Drucken / PDF</button></>}>
      <ErrorBanner error={error} />
      {!data ? <ListSkeleton rows={3} /> : (
        <div className="handover-doc print-area">
          <h2 className="title-m mt-0">{data.direction === 'return' ? 'Rückgabe von Betriebsmitteln' : 'Übernahme von Betriebsmitteln'}</h2>
          <dl className="kv">
            <dt>Betriebsmittel</dt><dd><strong>{data.quantity && Math.abs(data.quantity) > 1 ? `${Math.abs(data.quantity)} × ` : ''}{data.article_name}</strong></dd>
            {data.serial_no ? <><dt>Seriennummer</dt><dd className="mono">{data.serial_no}</dd></> : null}
            {data.ticket ? <><dt>Vorgang</dt><dd className="mono">{data.ticket}</dd></> : null}
            <dt>Unterschrieben</dt><dd>{fmtDateTime(data.signed_at)} von <strong>{data.signer_name}</strong></dd>
            <dt>Ausgehändigt von</dt><dd>{data.witnessed_by}</dd>
          </dl>
          <p className="body-m handover-text">{data.statement}</p>
          <div className="handover-sig"><img src={data.signature} alt={`Unterschrift von ${data.signer_name}`} /><span>{data.signer_name}</span></div>
          <p className={`body-s ${data.intact ? 'muted' : 'error-text'}`}>
            <Icon name={data.intact ? 'shield_check' : 'shield_x'} size={16} /> {data.intact ? 'Prüfsumme stimmt – Erklärung und Unterschrift sind unverändert.' : 'Prüfsumme stimmt NICHT – bitte Admin informieren.'}
            <span className="mono"> SHA-256 {data.sha256.slice(0, 16)}…</span></p>
        </div>
      )}
    </Dialog>
  );
}

const low = (a: StockArticle) => a.min_quantity > 0 && a.in_stock < a.min_quantity;
const articleTitle = (a: { manufacturer: string; name: string }) => (a.manufacturer ? `${a.manufacturer} ${a.name}` : a.name);
const deviceTitle = (d: StockDevice) => articleTitle({ manufacturer: d.manufacturer, name: d.article_name });

/* ---------------------------------------------------------------- Lagerort (Lagerort, Raum, Regal, Fach) */
type Place = { location: string; room: string; shelf: string; bin: string };
const EMPTY_PLACE: Place = { location: '', room: '', shelf: '', bin: '' };
const hasPlace = (p: Place) => Boolean(p.location || p.room || p.shelf || p.bin);
/** z. B. „Lager Keller · Raum 0.12 · Regal 3 · Fach B“ */
export function fmtPlace(p: Place): string {
  return [p.location, p.room && `Raum ${p.room}`, p.shelf && `Regal ${p.shelf}`, p.bin && `Fach ${p.bin}`].filter(Boolean).join(' · ');
}
/** Gerät: eigener Lagerort, sonst der des Artikels */
const devicePlace = (d: StockDevice): Place => (hasPlace(d) ? d : { location: d.a_location, room: d.a_room, shelf: d.a_shelf, bin: d.a_bin });
const placeText = (p: Place) => `${p.location} ${p.room} ${p.shelf} ${p.bin}`;

function PlaceFields({ id, value, set, inherited }: { id: string; value: Place; set: <K extends keyof Place>(k: K, v: string) => void; inherited?: Place }) {
  const ph = (k: keyof Place, fallback: string) => (inherited?.[k] ? `wie Artikel: ${inherited[k]}` : fallback);
  return (
    <fieldset className="field">
      <legend>Lagerort{inherited ? ' (nur ausfüllen, wenn abweichend vom Artikel)' : ''}</legend>
      <div className="form-grid two">
        <div className="field"><label htmlFor={`${id}-loc`}>Lagerort / Gebäude</label>
          <input id={`${id}-loc`} className="input" maxLength={120} value={value.location} onChange={(e) => set('location', e.target.value)} placeholder={ph('location', 'z. B. IT-Lager Keller, Haus B')} /></div>
        <div className="field"><label htmlFor={`${id}-room`}>Raum</label>
          <input id={`${id}-room`} className="input" maxLength={60} value={value.room} onChange={(e) => set('room', e.target.value)} placeholder={ph('room', 'z. B. 0.12')} /></div>
        <div className="field"><label htmlFor={`${id}-shelf`}>Regal / Schrank</label>
          <input id={`${id}-shelf`} className="input" maxLength={60} value={value.shelf} onChange={(e) => set('shelf', e.target.value)} placeholder={ph('shelf', 'z. B. R3 oder Schrank 2')} /></div>
        <div className="field"><label htmlFor={`${id}-bin`}>Fach / Ebene / Kiste</label>
          <input id={`${id}-bin`} className="input" maxLength={60} value={value.bin} onChange={(e) => set('bin', e.target.value)} placeholder={ph('bin', 'z. B. Ebene 2, Kiste B')} /></div>
      </div>
    </fieldset>
  );
}

/* ---------------------------------------------------------------- Artikel anlegen/bearbeiten */
type ArticleInput = Pick<StockArticle, 'category' | 'name' | 'manufacturer' | 'serialized' | 'min_quantity' | 'notes'> & Place;
const EMPTY_ARTICLE: ArticleInput = { category: 'laptop', name: '', manufacturer: '', serialized: true, min_quantity: 0, ...EMPTY_PLACE, notes: '' };
const SERIALIZED_DEFAULT = new Set<StockCategory>(['laptop', 'desktop', 'monitor', 'dock', 'phone', 'tablet', 'printer']);

function ArticleDialog({ open, article, onClose, onSaved }: { open: boolean; article: StockArticle | null; onClose: () => void; onSaved: () => void }) {
  const sitesOn = useSitesOn();
  const sites = useSites('lager');
  const canEdit = article ? sites.canEdit(article.site_id) : sites.targets.length > 0;
  const [siteId, setSiteId] = useState('');
  const [moving, setMoving] = useState(false);
  const [a, setA] = useState<ArticleInput>(EMPTY_ARTICLE);
  const { busy, error, save, setError } = useSaver();
  const snack = useSnackbar();
  useEffect(() => { if (open) { setA(article ? { category: article.category, name: article.name, manufacturer: article.manufacturer, serialized: article.serialized, min_quantity: article.min_quantity,
    location: article.location, room: article.room, shelf: article.shelf, bin: article.bin, notes: article.notes } : EMPTY_ARTICLE); setSiteId(defaultTarget(sites)); setMoving(false); setError(null); } }, [open, article, setError]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof ArticleInput>(k: K, v: ArticleInput[K]) => setA((x) => ({ ...x, [k]: v }));
  const submit = () => save(async () => {
    if (article) { const { serialized: _s, ...rest } = a; await api.put(`/api/stock/articles/${article.id}`, rest); } else await api.post('/api/stock/articles', { ...a, site_id: siteId });
    onSaved();
  }, article ? 'Artikel gespeichert' : 'Artikel angelegt');
  const remove = async () => {
    if (!article || !window.confirm(`Artikel „${articleTitle(article)}“ löschen? Das Journal bleibt erhalten.`)) return;
    try { await api.del(`/api/stock/articles/${article.id}`); snack('Artikel gelöscht'); onSaved(); } catch (e) { setError(e); }
  };
  return (
    <Dialog open={open} title={article ? articleTitle(article) : 'Artikel anlegen'} onClose={onClose}
      actions={<>
        {article && canEdit ? <button className="btn text" onClick={() => void remove()}><Icon name="delete" size={20} /> Löschen</button> : null}
        {article && canEdit && !article.serialized && article.quantity > 0 && sites.targets.some((s) => s.id !== article.site_id) ? <button className="btn text" onClick={() => setMoving(true)}><Icon name="map_pin" size={20} /> Umlagern</button> : null}
        <span className="grow" />
        <button className="btn text" onClick={onClose}>{canEdit ? 'Abbrechen' : 'Schließen'}</button>
        {canEdit ? <button className="btn filled" disabled={busy || !a.name} onClick={() => void submit()}>Speichern</button> : null}
      </>}>
      <ErrorBanner error={error} />
      {article ? sitesOn && <p className="body-m mt-0"><Icon name="map_pin" size={18} /> Dienststelle <strong>{article.site_name}</strong>{canEdit ? '' : ' · nur ansehen'}</p> : <SiteSelect page="lager" id="a-site" value={siteId} onChange={setSiteId} />}
      {article && moving ? <RelocateDialog what={articleTitle(article)} url={`/api/stock/articles/${article.id}/relocate`} from={{ id: article.site_id, name: article.site_name }} max={article.quantity}
        onClose={() => setMoving(false)} onSaved={() => { setMoving(false); onSaved(); }} /> : null}
      <div className="form-grid two">
        <div className="field"><label htmlFor="a-cat">Kategorie</label>
          <select id="a-cat" className="select" value={a.category} onChange={(e) => {
            const c = e.target.value as StockCategory;
            setA((x) => ({ ...x, category: c, serialized: article ? x.serialized : SERIALIZED_DEFAULT.has(c) }));
          }}>{Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>
        <div className="field"><label htmlFor="a-man">Hersteller</label>
          <input id="a-man" className="input" value={a.manufacturer} onChange={(e) => set('manufacturer', e.target.value)} placeholder="z. B. Lenovo" /></div>
        <div className="field"><label htmlFor="a-name">Modell / Bezeichnung <span className="req">*</span></label>
          <input id="a-name" className="input" value={a.name} onChange={(e) => set('name', e.target.value)} placeholder="z. B. ThinkPad T14 Gen 5" /></div>
        <div className="field"><label htmlFor="a-min">Mindestbestand</label>
          <input id="a-min" className="input" type="number" min={0} value={a.min_quantity} onChange={(e) => set('min_quantity', Math.max(0, Number(e.target.value) || 0))} />
          <span className="supporting">Darunter wird der Artikel als „nachbestellen“ markiert.</span></div>
        <div className="field"><label>Erfassung</label>
          <Segmented label="Erfassung" value={a.serialized ? 'ser' : 'qty'} onChange={(v) => !article && set('serialized', v === 'ser')}
            options={[{ value: 'ser', label: 'Mit Seriennummer' }, { value: 'qty', label: 'Nur Menge' }]} />
          <span className="supporting">{article ? 'Lässt sich nach dem Anlegen nicht mehr ändern.' : 'Laptops, Monitore: einzeln mit Seriennummer. Tastaturen, Kabel: als Menge.'}</span></div>
      </div>
      <PlaceFields id="a" value={a} set={(k, v) => set(k, v)} />
      <div className="field"><label htmlFor="a-notes">Notizen</label>
        <textarea id="a-notes" className="textarea" value={a.notes} onChange={(e) => set('notes', e.target.value)} /></div>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Menge buchen */
function BookDialog({ article, onClose, onSaved }: { article: StockArticle | null; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<'in' | 'out' | 'correct'>('out');
  const [qty, setQty] = useState(1);
  const [pick, setPick] = useState<PersonPick>(EMPTY_PERSON);
  const [ticket, setTicket] = useState('');
  const [note, setNote] = useState('');
  const [ho, setHo] = useState({ on: true, name: '', sig: null as string | null });
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { setKind('out'); setQty(1); setPick(EMPTY_PERSON); setTicket(''); setNote(''); setHo({ on: true, name: '', sig: null }); setError(null); }, [article, setError]);
  if (!article) return null;
  const person = pick.name.trim();
  const submit = () => save(async () => {
    await api.post(`/api/stock/articles/${article.id}/book`, { kind, quantity: qty, ...(kind === 'out' ? personPayload(pick) : { person }), ticket, note, handover: kind === 'out' ? handoverPayload(ho, person) : undefined });
    onSaved();
  }, kind === 'in' ? 'Eingang gebucht' : kind === 'out' ? 'Ausgabe gebucht' : 'Bestand korrigiert', undefined,
  kind === 'out' ? { title: 'Ausgegeben', sub: `${qty} × ${articleTitle(article)} an ${person}` } : undefined);
  return (
    <Dialog open title={`Buchen: ${articleTitle(article)}`} onClose={onClose}
      actions={<><span className="grow" /><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || qty === 0 || (kind === 'out' && (!person || handoverMissing(ho, person)))} onClick={() => void submit()}>Buchen</button></>}>
      <p className="body-m mt-0">Aktueller Bestand: <strong>{article.in_stock}</strong>{article.min_quantity ? <span className="muted"> · Mindestbestand {article.min_quantity}</span> : null}</p>
      <Segmented label="Buchungsart" value={kind} onChange={setKind}
        options={[{ value: 'out', label: 'Ausgabe', icon: 'package_out' }, { value: 'in', label: 'Eingang', icon: 'package_in' }, { value: 'correct', label: 'Korrektur', icon: 'edit' }]} />
      <ErrorBanner error={error} />
      <div className="form-grid two">
        <div className="field"><label htmlFor="b-qty">{kind === 'correct' ? 'Änderung (+/−)' : 'Menge'}</label>
          <input id="b-qty" className="input" type="number" min={kind === 'correct' ? undefined : 1} value={qty} onChange={(e) => setQty(Math.trunc(Number(e.target.value) || 0))} /></div>
        <div className="field"><label htmlFor="b-ticket">Ticket / Vorgang</label>
          <input id="b-ticket" className="input mono" value={ticket} onChange={(e) => setTicket(e.target.value)} placeholder="z. B. SR-2026-0142" /></div>
      </div>
      {kind === 'out' ? <PersonPicker id="b-person" label="Ausgegeben an" required value={pick} onChange={setPick} /> : kind === 'in' ? (
        <div className="field"><label htmlFor="b-person">Lieferant / Herkunft</label>
          <input id="b-person" className="input" value={pick.name} onChange={(e) => setPick({ ...EMPTY_PERSON, name: e.target.value })} placeholder="optional" /></div>
      ) : null}
      <div className="field"><label htmlFor="b-note">Notiz</label>
        <input id="b-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'correct' ? 'Grund der Korrektur, z. B. Inventur' : ''} /></div>
      {kind === 'out' ? <HandoverFields direction="out" person={person} item={`${qty > 1 ? `${qty} × ` : ''}${articleTitle(article)}`} value={ho} onChange={setHo} /> : null}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Gerät einbuchen / Details */
type DeviceInput = Pick<StockDevice, 'serial_no' | 'notes'> & Place;
const EMPTY_DEVICE: DeviceInput = { serial_no: '', ...EMPTY_PLACE, notes: '' };
const deviceInput = (d: StockDevice): DeviceInput => ({ serial_no: d.serial_no, location: d.location, room: d.room, shelf: d.shelf, bin: d.bin, notes: d.notes });

function DeviceForm({ d, set, inherited }: { d: DeviceInput; set: <K extends keyof DeviceInput>(k: K, v: DeviceInput[K]) => void; inherited: Place }) {
  return (
    <>
      <div className="field"><label htmlFor="d-sn">Seriennummer <span className="req">*</span></label>
        <input id="d-sn" className="input mono" value={d.serial_no} onChange={(e) => set('serial_no', e.target.value)} autoFocus /></div>
      <PlaceFields id="d" value={d} set={(k, v) => set(k, v)} inherited={inherited} />
      <div className="field"><label htmlFor="d-notes">Notizen</label>
        <textarea id="d-notes" className="textarea" rows={2} value={d.notes} onChange={(e) => set('notes', e.target.value)} placeholder="z. B. Zustand, Zubehör, Akku getauscht" /></div>
    </>
  );
}

function NewDeviceDialog({ article, onClose, onSaved }: { article: StockArticle | null; onClose: () => void; onSaved: (again: boolean) => void }) {
  const [d, setD] = useState<DeviceInput>(EMPTY_DEVICE);
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { setD(EMPTY_DEVICE); setError(null); }, [article, setError]);
  if (!article) return null;
  const submit = (again: boolean) => save(async () => {
    await api.post(`/api/stock/articles/${article.id}/devices`, d);
    if (again) setD((x) => ({ ...EMPTY_DEVICE, location: x.location, room: x.room, shelf: x.shelf, bin: x.bin }));
    onSaved(again);
  }, `Gerät ${d.serial_no} eingebucht`);
  return (
    <Dialog open title={`Gerät einbuchen: ${articleTitle(article)}`} onClose={onClose}
      actions={<><span className="grow" /><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn outlined" disabled={busy || !d.serial_no} onClick={() => void submit(true)}>Speichern + nächstes</button>
        <button className="btn filled" disabled={busy || !d.serial_no} onClick={() => void submit(false)}>Einbuchen</button></>}>
      <ErrorBanner error={error} />
      <DeviceForm d={d} set={(k, v) => setD((x) => ({ ...x, [k]: v }))} inherited={article} />
    </Dialog>
  );
}

function DeviceDialog({ device, onClose, onSaved }: { device: StockDevice | null; onClose: () => void; onSaved: () => void }) {
  const sites = useSites('lager');
  const sitesOn = useSitesOn();
  const canEdit = !!device && sites.canEdit(device.site_id);
  const [moving, setMoving] = useState(false);
  const navigate = useNavigate();
  const [mode, setMode] = useState<'view' | 'edit' | 'holder' | 'out' | 'return' | 'repair' | 'retire' | 'delete'>('view');
  const [pick, setPick] = useState<PersonPick>(EMPTY_PERSON);
  const [ticketOpen, setTicketOpen] = useState<string | null>(null);
  const [ho, setHo] = useState({ on: true, name: '', sig: null as string | null });
  const [showHo, setShowHo] = useState<string | null>(null);
  const [d, setD] = useState<DeviceInput>(EMPTY_DEVICE);
  const [person, setPerson] = useState('');
  const [ticket, setTicket] = useState('');
  const [note, setNote] = useState('');
  const { busy, error, save, setError } = useSaver();
  const history = useApi(() => (device ? api.get<StockMovement[]>('/api/stock/movements', { device: device.id }) : Promise.resolve([])), [device?.id]);
  useEffect(() => { setMode('view'); setMoving(false); setPerson(''); setPick(EMPTY_PERSON); setTicket(''); setNote(''); setHo({ on: true, name: '', sig: null }); setError(null); if (device) setD(deviceInput(device)); }, [device, setError]);
  useEffect(() => {
    setHo({ on: mode === 'out', name: '', sig: null });
    if (mode === 'holder' && device) { setPick({ name: device.assigned_to, sub: device.assigned_sub, username: device.assigned_username }); setTicket(device.assigned_ticket); setNote(''); }
    if (mode === 'out') { setPick(EMPTY_PERSON); setTicket(''); }
  }, [mode, device]);
  useEffect(() => { setPerson(pick.name.trim()); }, [pick]);
  if (!device) return null;
  const st = DEVICE_STATUS[device.status];
  const move = (kind: 'out' | 'return' | 'repair' | 'retire') => save(async () => {
    const who = kind === 'out' ? person : device.assigned_to;
    await api.post(`/api/stock/devices/${device.id}/move`, { kind, ...(kind === 'out' ? personPayload(pick) : { person: '' }), ticket, note,
      handover: kind === 'out' || kind === 'return' ? handoverPayload(ho, who) : undefined });
    onSaved();
  }, { out: 'Ausgabe gebucht', return: 'Rücknahme gebucht', repair: 'In Reparatur gebucht', retire: 'Ausgemustert' }[kind], undefined,
  kind === 'out' ? { title: 'Gerät ausgegeben', sub: `${device.serial_no} an ${person}` } : kind === 'return' ? { title: 'Gerät zurück im Lager', sub: device.serial_no } : undefined);
  const remove = () => save(async () => { await api.del(`/api/stock/devices/${device.id}`, { reason: note }); onSaved(); }, 'Gerät gelöscht');
  const saveEdit = () => save(async () => { await api.put(`/api/stock/devices/${device.id}`, d); onSaved(); }, 'Gerät gespeichert');
  const saveHolder = () => save(async () => { await api.put(`/api/stock/devices/${device.id}/holder`, { ...personPayload(pick), ticket: ticket.trim(), note: note.trim() }); onSaved(); }, 'Zuordnung gespeichert');
  const openPerson = () => { onClose(); navigate(`/lager/personen?person=${encodeURIComponent(personKeyOf(device.assigned_sub, device.assigned_to))}`); };
  const place = devicePlace(device);
  const moveForm = mode === 'out' || mode === 'return' || mode === 'repair' || mode === 'retire';
  return (
    <Dialog open title={`${deviceTitle(device)} · ${device.serial_no}`} onClose={onClose} closeOnBackdrop={mode === 'view'}
      actions={mode === 'view' && !canEdit ? <><span className="grow" /><button className="btn text" onClick={onClose}>Schließen</button></> : mode === 'view' ? <>
        <button className="btn text" onClick={() => setMode('edit')}><Icon name="edit" size={20} /> Bearbeiten</button>
        {device.status === 'issued' ? <button className="btn text" onClick={() => setMode('holder')}><Icon name="user" size={20} /> Zuordnung</button> : null}
        {device.status !== 'issued' ? <button className="btn text danger-text" onClick={() => setMode('delete')}><Icon name="delete" size={20} /> Löschen</button> : null}
        {sites.targets.some((s) => s.id !== device.site_id) ? <button className="btn text" onClick={() => setMoving(true)}><Icon name="map_pin" size={20} /> Umlagern</button> : null}
        <span className="grow" />
        {device.status === 'stock' || device.status === 'repair' ? <button className="btn text" onClick={() => setMode('retire')}><Icon name="archive" size={20} /> Ausmustern</button> : null}
        {device.status === 'stock' || device.status === 'issued' ? <button className="btn outlined" onClick={() => setMode('repair')}><Icon name="repair" size={20} /> Reparatur</button> : null}
        {device.status === 'issued' || device.status === 'repair' ? <button className="btn tonal" onClick={() => setMode('return')}><Icon name="return" size={20} /> Zurücknehmen</button> : null}
        {device.status === 'stock' ? <button className="btn filled" onClick={() => setMode('out')}><Icon name="package_out" size={20} /> Ausgeben</button> : null}
      </> : <>
        <span className="grow" />
        <button className="btn text" onClick={() => setMode('view')}>Zurück</button>
        {mode === 'edit' ? <button className="btn filled" disabled={busy || !d.serial_no} onClick={() => void saveEdit()}>Speichern</button> : null}
        {mode === 'holder' ? <button className="btn filled" disabled={busy || pick.name.trim().length < 2} onClick={() => void saveHolder()}>Speichern</button> : null}
        {mode === 'delete' ? <button className="btn filled danger" disabled={busy || note.trim().length < 3} onClick={() => void remove()}><Icon name="delete" size={20} /> Endgültig löschen</button> : null}
        {moveForm ? <button className="btn filled" disabled={busy || (mode === 'out' && !person) || ((mode === 'out' || mode === 'return') && handoverMissing(ho, mode === 'out' ? person : device.assigned_to))} onClick={() => void move(mode)}>
          {{ out: 'Ausgeben', return: 'Zurücknehmen', repair: 'In Reparatur geben', retire: 'Ausmustern' }[mode]}</button> : null}
      </>}>
      <div className="row wrap"><span className={`chip status ${st.tone}`}>{st.label}</span>
        <span className="chip tone-secondary"><Icon name={CATEGORY[device.category].icon} size={16} /> {CATEGORY[device.category].label}</span>
        {sitesOn ? <span className="chip tone-neutral"><Icon name="map_pin" size={16} /> {device.site_name}</span> : null}</div>
      {moving ? <RelocateDialog what={`${deviceTitle(device)} · ${device.serial_no}`} url={`/api/stock/devices/${device.id}/relocate`} from={{ id: device.site_id, name: device.site_name }}
        onClose={() => setMoving(false)} onSaved={() => { setMoving(false); onSaved(); }} /> : null}
      <ErrorBanner error={error} />
      {mode === 'holder' ? (
        <div className="stack">
          <p className="body-m mt-0">Ändert nur, bei wem und zu welchem Ticket das Gerät geführt wird (z. B. Konto nachtragen, Tippfehler, Weitergabe ohne Rücknahme). Im Journal steht eine Korrekturbuchung.</p>
          <PersonPicker id="h-person" label="Person" required value={pick} onChange={setPick} />
          <div className="form-grid two">
            <div className="field"><label htmlFor="h-ticket">Ticket / Vorgang</label>
              <input id="h-ticket" className="input mono" maxLength={60} value={ticket} onChange={(e) => setTicket(e.target.value)} /></div>
            <div className="field"><label htmlFor="h-note">Grund</label>
              <input id="h-note" className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Konto nachgetragen" /></div>
          </div>
        </div>
      ) : null}
      {mode === 'edit' ? <DeviceForm d={d} set={(k, v) => setD((x) => ({ ...x, [k]: v }))} inherited={{ location: device.a_location, room: device.a_room, shelf: device.a_shelf, bin: device.a_bin }} /> : null}
      {mode === 'delete' ? (
        <div className="stack">
          <div className="banner tone-error"><Icon name="warning" size={20} /><span>Das Gerät verschwindet aus Bestand und Geräteliste. Journal, Protokoll und Übernahmeprotokolle bleiben erhalten. Für reguläre Abgänge lieber „Ausmustern“ nutzen.</span></div>
          <div className="field"><label htmlFor="m-reason">Grund <span className="req">*</span></label>
            <input id="m-reason" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. doppelt erfasst, falsche Seriennummer" autoFocus /></div>
        </div>
      ) : null}
      {mode === 'view' ? (
        <dl className="kv">
          <dt>Seriennummer</dt><dd className="mono">{device.serial_no}</dd>
          {device.status === 'issued' ? <><dt>Ausgegeben an</dt><dd className="row wrap"><button type="button" className="btn text small" onClick={openPerson} title="Alle Geräte dieser Person">
            <Icon name="user" size={16} /> <strong>{device.assigned_to}</strong></button>
            {device.assigned_username ? <span className="mono body-s">{device.assigned_username}</span> : <AccountChip state="none" />}<span>seit {fmtDate(device.assigned_at)}</span></dd>
            <dt>Ticket</dt><dd>{device.assigned_ticket ? <TicketLink ticket={device.assigned_ticket} onOpen={setTicketOpen} /> : <span className="muted">–</span>}</dd></> : null}
          <dt>Lagerort</dt><dd>{hasPlace(place) ? <>{fmtPlace(place)}{!hasPlace(device) ? <span className="body-s muted"> (vom Artikel)</span> : null}</> : '–'}</dd>
          {device.notes ? <><dt>Notizen</dt><dd className="pre">{device.notes}</dd></> : null}
          <dt>Geändert</dt><dd>{fmtDateTime(device.updated_at)} von {device.updated_by}</dd>
        </dl>
      ) : null}
      {moveForm ? (
        <div className="stack">
          {mode === 'out' ? <PersonPicker id="m-person" label="Ausgegeben an" required autoFocus value={pick} onChange={setPick} /> : null}
          {mode === 'return' && device.assigned_to ? <p className="body-m mt-0">Rücknahme von <strong>{device.assigned_to}</strong>. Danach ist das Gerät wieder auf Lager.</p> : null}
          {mode === 'retire' ? <div className="banner tone-warning"><Icon name="warning" size={20} /><span>Ausgemusterte Geräte zählen nicht mehr zum Bestand. Datenträger vorher nach Vorgabe löschen bzw. vernichten.</span></div> : null}
          <div className="form-grid two">
            <div className="field"><label htmlFor="m-ticket">Ticket / Vorgang</label>
              <input id="m-ticket" className="input mono" value={ticket} onChange={(e) => setTicket(e.target.value)} /></div>
            <div className="field"><label htmlFor="m-note">Notiz</label>
              <input id="m-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === 'repair' ? 'Fehlerbild, Dienstleister' : ''} /></div>
          </div>
          {mode === 'out' || (mode === 'return' && device.status === 'issued') ? (
            <HandoverFields direction={mode} person={mode === 'out' ? person : device.assigned_to}
              item={`${deviceTitle(device)}, SN ${device.serial_no}`} value={ho} onChange={setHo} />
          ) : null}
        </div>
      ) : null}
      {mode === 'view' ? (
        <div className="stack gap-xs">
          <strong>Verlauf</strong>
          {history.data?.length ? history.data.map((m) => (
            <div key={m.id} className="row wrap body-s"><span className={`chip ${MOVE_LABEL[m.kind].tone}`}>{MOVE_LABEL[m.kind].label}</span>
              <span>{fmtDateTime(m.created_at)}</span>{m.person ? <span>· {m.person}</span> : null}{m.ticket ? <TicketLink ticket={m.ticket} onOpen={setTicketOpen} /> : null}
              {m.note ? <span className="muted">· {m.note}</span> : null}<span className="muted">· {m.created_by}</span>
              {m.handover_id ? <button type="button" className="btn text small" onClick={() => setShowHo(m.handover_id!)}><Icon name="edit" size={16} /> Protokoll</button> : null}</div>
          )) : <span className="body-s muted">Keine Buchungen.</span>}
        </div>
      ) : null}
      <HandoverDialog id={showHo} onClose={() => setShowHo(null)} />
      <TicketDialog ticket={ticketOpen} onClose={() => setTicketOpen(null)} onPerson={(k) => { setTicketOpen(null); onClose(); navigate(`/lager/personen?person=${encodeURIComponent(k)}`); }} />
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Prognose */
const CONF: Record<StockForecast['confidence'], string> = { none: 'zu wenig Daten', low: 'grob', medium: 'mittel', high: 'gut' };
function reachTone(f: StockForecast): string {
  if (f.daysLeft === null) return 'tone-neutral';
  return f.daysLeft <= 14 ? 'tone-error' : f.daysLeft <= 30 ? 'tone-warning' : 'tone-success';
}
function ReachChip({ f }: { f?: StockForecast }) {
  if (!f || f.daysLeft === null) return <span className="muted body-s">–</span>;
  return <span className={`chip status ${reachTone(f)}`} title={`Leer voraussichtlich am ${fmtDate(f.emptyOn)} · Verbrauch ≈ ${f.perWeek.toLocaleString('de-DE')}/Woche`}>
    {f.daysLeft === 0 ? 'leer' : f.daysLeft > 365 ? '> 1 Jahr' : `≈ ${f.daysLeft} Tage`}</span>;
}

function Forecast() {
  const { site, query, showSite, sites } = useSites('lager');
  const siteName = (id: string) => sites.find((s) => s.id === id)?.name ?? '';
  const { data, error, loading } = useApi(() => api.get<StockForecast[]>('/api/stock/forecast', query), [site]);
  const [all, setAll] = useState(false);
  const list = useMemo(() => (data ?? [])
    .filter((f) => all || f.daysLeft !== null)
    .sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.name.localeCompare(b.name)), [data, all]);
  const soon = (data ?? []).filter((f) => f.daysLeft !== null && f.daysLeft <= 14).length;
  const month = (data ?? []).filter((f) => f.daysLeft !== null && f.daysLeft > 14 && f.daysLeft <= 30).length;
  const max = Math.max(60, ...list.map((f) => Math.min(f.daysLeft ?? 0, 120)));
  return (
    <>
      <div className="kpi-row">
        <div className={`kpi ${soon ? 'tone-error' : 'tone-success'}`}><Icon name="hourglass" size={28} /><div><div className="value"><CountUp text={soon} /></div><div className="label">leer in ≤ 14 Tagen</div></div></div>
        <div className={`kpi ${month ? 'tone-warning' : 'tone-success'}`}><Icon name="calendar" size={28} /><div><div className="value"><CountUp text={month} /></div><div className="label">leer in 15–30 Tagen</div></div></div>
        <div className="kpi tone-neutral"><Icon name="trending" size={28} /><div><div className="value"><CountUp text={(data ?? []).filter((f) => f.daysLeft !== null).length} /></div><div className="label">Artikel mit Prognose</div></div></div>
      </div>
      <div className="wb-toolbar">
        <p className="body-s muted mt-0 mb-0 grow">Grundlage: Ausgaben minus Rücknahmen der letzten 120 Tage, die letzten 30 Tage zählen doppelt. Ohne mindestens zwei Ausgaben gibt es keine Prognose. Wird ein Artikel voraussichtlich in 14 Tagen leer, meldet sich die Glocke.</p>
        <label className="checkbox body-s"><input type="checkbox" className="switch" checked={all} onChange={(e) => setAll(e.target.checked)} /> Auch ohne Prognose</label>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !list.length ? <EmptyState icon="trending" title="Noch keine Prognose"><p className="muted">Sobald Artikel ausgegeben werden, rechnet die Werkbank hoch, wann sie leer sind.</p></EmptyState> : null}
      {list.length ? (
        <div className="table-wrap">
          <table className="data fc-table">
            <thead><tr><th>Artikel</th><th className="num">Bestand</th><th className="num">Verbrauch/Woche</th><th>Reicht noch</th><th>Leer am</th><th>Unter Mindestbestand am</th><th>Sicherheit</th></tr></thead>
            <tbody>
              {list.map((f) => (
                <tr key={f.article_id}>
                  <td><span className="row nowrap"><Icon name={CATEGORY[f.category].icon} size={20} /> <strong>{articleTitle(f)}</strong></span>{showSite ? <div className="body-s muted">{siteName(f.site_id)}</div> : null}</td>
                  <td className="num">{f.available}{f.min_quantity ? <span className="muted body-s"> / min. {f.min_quantity}</span> : null}</td>
                  <td className="num">{f.daysLeft === null ? <span className="muted">–</span> : f.perWeek.toLocaleString('de-DE')}</td>
                  <td className="fc-reach">
                    {f.daysLeft === null ? <span className="muted body-s">–</span> : (
                      <div className="fc-bar" title={`≈ ${f.daysLeft} Tage`}>
                        <span className={`fc-fill ${reachTone(f)}`} style={{ width: `${Math.max(3, Math.min(100, (Math.min(f.daysLeft, 120) / max) * 100))}%` }} />
                        <span className="fc-label">{f.daysLeft === 0 ? 'leer' : f.daysLeft > 365 ? '> 1 Jahr' : `${f.daysLeft} Tage`}</span>
                      </div>
                    )}
                  </td>
                  <td>{f.emptyOn && (f.daysLeft ?? 999) <= 365 ? fmtDate(f.emptyOn) : <span className="muted">–</span>}</td>
                  <td>{f.belowMinOn && (f.daysLeft ?? 999) <= 365 ? fmtDate(f.belowMinOn) : <span className="muted">–</span>}</td>
                  <td><span className="body-s muted">{CONF[f.confidence]}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

/* ---------------------------------------------------------------- Ansichten */
function Articles({ onChanged }: { onChanged: () => void }) {
  const { site, query, showSite, canEdit, canCreate } = useSites('lager');
  const { data, error, loading, reload } = useApi(() => api.get<StockArticle[]>('/api/stock/articles', query), [site]);
  const fc = useApi(() => api.get<StockForecast[]>('/api/stock/forecast', query), [data]);
  const fcBy = useMemo(() => new Map((fc.data ?? []).map((f) => [f.article_id, f])), [fc.data]);
  const [params] = useSearchParams();
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [cat, setCat] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [edit, setEdit] = useState<StockArticle | null | undefined>(undefined);
  const [book, setBook] = useState<StockArticle | null>(null);
  const [addDev, setAddDev] = useState<StockArticle | null>(null);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data ?? []).filter((a) => (!cat || a.category === cat) && (!onlyLow || low(a))
      && (!n || [a.name, a.manufacturer, placeText(a), CATEGORY[a.category].label].some((v) => v.toLowerCase().includes(n))));
  }, [data, q, cat, onlyLow]);
  const done = () => { reload(); onChanged(); };
  const lowCount = (data ?? []).filter(low).length;
  const serialized = (data ?? []).filter((a) => a.serialized);
  return (
    <>
      <div className="kpi-row">
        <div className="kpi tone-success"><Icon name="package" size={28} /><div><div className="value"><CountUp text={serialized.reduce((s, a) => s + a.in_stock, 0)} /></div><div className="label">Geräte auf Lager</div></div></div>
        <div className="kpi tone-primary"><Icon name="package_out" size={28} /><div><div className="value"><CountUp text={serialized.reduce((s, a) => s + a.issued, 0)} /></div><div className="label">Geräte ausgegeben</div></div></div>
        <div className="kpi tone-warning"><Icon name="repair" size={28} /><div><div className="value"><CountUp text={serialized.reduce((s, a) => s + a.repair, 0)} /></div><div className="label">In Reparatur</div></div></div>
        <button className={`kpi ${lowCount ? 'tone-error' : 'tone-neutral'} kpi-btn`} onClick={() => setOnlyLow((x) => !x)} aria-pressed={onlyLow}
          title="Nur Artikel unter Mindestbestand zeigen"><Icon name="warning" size={28} /><div><div className="value"><CountUp text={lowCount} /></div><div className="label">Nachbestellen</div></div></button>
      </div>
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Modell, Hersteller, Lagerort …" aria-label="Artikel suchen" /></div>
        <select className="select" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Kategorie">
          <option value="">Alle Kategorien</option>{Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        {onlyLow ? <button className="chip filter" aria-pressed onClick={() => setOnlyLow(false)}><Icon name="close" size={16} /> Nur Nachbestellen</button> : null}
        <span className="spacer" />
        {canCreate ? <button className="btn filled" onClick={() => setEdit(null)}><Icon name="add" size={20} /> Artikel anlegen</button> : null}
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && list.length === 0 ? <EmptyState icon="package" title={data.length ? 'Keine Treffer' : 'Noch keine Artikel'} /> : null}
      {list.length ? (
        <div className="table-wrap">
          <table className="data stock-table">
            <thead><tr><th>Kategorie</th><th>Artikel</th><th className="num">Auf Lager</th><th className="num">Ausgegeben</th><th className="num">Mindestbestand</th><th>Reicht noch</th><th>Lagerort</th><th><span className="sr-only">Aktionen</span></th></tr></thead>
            <Flip as="tbody" items=":scope > tr">
              {list.map((a) => (
                <tr key={a.id} className="clickable" onClick={() => setEdit(a)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setEdit(a); }}>
                  <td><span className="row nowrap"><Icon name={CATEGORY[a.category].icon} size={20} /> {CATEGORY[a.category].label}</span></td>
                  <td><strong>{articleTitle(a)}</strong><div className="body-s muted">{a.serialized ? 'mit Seriennummer' : 'Menge'}</div>{showSite ? <div className="body-s muted">{a.site_name}</div> : null}</td>
                  <td className="num"><span className={`stock-count ${low(a) ? 'low' : ''}`}>{a.in_stock}</span>
                    {low(a) ? <span className="chip status tone-error">nachbestellen</span> : null}</td>
                  <td className="num">{a.serialized ? a.issued : <span className="muted">–</span>}</td>
                  <td className="num">{a.min_quantity || <span className="muted">–</span>}</td>
                  <td><ReachChip f={fcBy.get(a.id)} /></td>
                  <td>{fmtPlace(a)}</td>
                  <td className="actions" onClick={(e) => e.stopPropagation()}>
                    {!canEdit(a.site_id) ? null : a.serialized
                      ? <button className="btn tonal small" onClick={() => setAddDev(a)}><Icon name="package_in" size={18} /> Gerät einbuchen</button>
                      : <button className="btn tonal small" onClick={() => setBook(a)}><Icon name="package" size={18} /> Buchen</button>}
                  </td>
                </tr>
              ))}
            </Flip>
          </table>
        </div>
      ) : null}
      <ArticleDialog open={edit !== undefined} article={edit ?? null} onClose={() => setEdit(undefined)} onSaved={() => { setEdit(undefined); done(); }} />
      <BookDialog article={book} onClose={() => setBook(null)} onSaved={() => { setBook(null); done(); }} />
      <NewDeviceDialog article={addDev} onClose={() => setAddDev(null)} onSaved={(again) => { if (!again) setAddDev(null); done(); }} />
    </>
  );
}

function Devices() {
  const { site, query, showSite } = useSites('lager');
  const { data, error, loading, reload } = useApi(() => api.get<StockDevice[]>('/api/stock/devices', query), [site]);
  const [params] = useSearchParams();
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [status, setStatus] = useState<string>('active');
  const [open, setOpen] = useState<StockDevice | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const navigate = useNavigate();
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data ?? []).filter((d) => (status === 'active' ? d.status !== 'retired' : !status || d.status === status)
      && (!n || [d.serial_no, d.assigned_to, d.assigned_username, d.assigned_ticket, d.article_name, d.manufacturer, placeText(devicePlace(d))].some((v) => v.toLowerCase().includes(n))));
  }, [data, q, status]);
  return (
    <>
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Seriennummer, Person, Ticket, Modell, Lagerort …" aria-label="Geräte suchen" /></div>
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="active">Alle außer ausgemustert</option><option value="">Alle</option>
          {Object.entries(DEVICE_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && list.length === 0 ? <EmptyState icon="laptop" title={data.length ? 'Keine Treffer' : 'Noch keine Geräte eingebucht'} /> : null}
      {list.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Status</th><th>Gerät</th><th>Seriennummer</th><th>Bei / Lagerort</th></tr></thead>
            <Flip as="tbody" items=":scope > tr">
              {list.map((d) => {
                const p = devicePlace(d);
                return (
                  <tr key={d.id} className="clickable" onClick={() => setOpen(d)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(d); }}>
                    <td><span className={`chip status ${DEVICE_STATUS[d.status].tone}`}>{DEVICE_STATUS[d.status].label}</span></td>
                    <td><span className="row nowrap"><Icon name={CATEGORY[d.category].icon} size={20} /> {deviceTitle(d)}</span>{showSite ? <div className="body-s muted">{d.site_name}</div> : null}</td>
                    <td className="mono">{d.serial_no}</td>
                    <td>{d.status === 'issued' ? <>{d.assigned_to}<div className="body-s muted row nowrap">seit {fmtDate(d.assigned_at)}{d.assigned_ticket ? <TicketLink ticket={d.assigned_ticket} onOpen={setTicket} /> : null}</div></> : hasPlace(p) ? fmtPlace(p) : <span className="muted">–</span>}</td>
                  </tr>
                );
              })}
            </Flip>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">{list.length} von {data?.length ?? 0} Geräten</p>
      <DeviceDialog device={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />
      <TicketDialog ticket={ticket} onClose={() => setTicket(null)} onPerson={(k) => navigate(`/lager/personen?person=${encodeURIComponent(k)}`)} />
    </>
  );
}

function Journal() {
  const { site, query, showSite } = useSites('lager');
  const { data, error, loading } = useApi(() => api.get<StockMovement[]>('/api/stock/movements', { limit: 300, ...query }), [site]);
  const [q, setQ] = useState('');
  const [onlySigned, setOnlySigned] = useState(false);
  const [showHo, setShowHo] = useState<string | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const navigate = useNavigate();
  const toPerson = (k: string) => navigate(`/lager/personen?person=${encodeURIComponent(k)}`);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data ?? []).filter((m) => (!onlySigned || m.handover_id) && (!n || [m.article_name, m.serial_no, m.person, m.ticket, m.note, m.created_by].some((v) => v.toLowerCase().includes(n))));
  }, [data, q, onlySigned]);
  return (
    <>
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Artikel, Seriennummer, Person, Ticket …" aria-label="Journal durchsuchen" /></div>
        <button className="chip filter" aria-pressed={onlySigned} onClick={() => setOnlySigned((x) => !x)}><Icon name="edit" size={16} /> Nur mit Unterschrift</button>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !list.length ? <EmptyState icon="history" title="Keine Buchungen" /> : null}
      {list.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Zeit</th><th>Buchung</th><th>Artikel</th><th className="num">Menge</th><th>Person</th><th>Ticket</th><th>Notiz</th><th>Gebucht von</th><th>Nachweis</th></tr></thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.id}>
                  <td className="nowrap">{fmtDateTime(m.created_at)}</td>
                  <td><span className={`chip ${MOVE_LABEL[m.kind].tone}`}>{MOVE_LABEL[m.kind].label}</span></td>
                  <td>{m.article_name}{m.serial_no ? <div className="mono body-s muted">{m.serial_no}</div> : null}{showSite && m.site_name ? <div className="body-s muted">{m.site_name}</div> : null}</td>
                  <td className="num mono">{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</td>
                  <td>{m.person && (m.kind === 'out' || m.kind === 'return' || m.kind === 'correct' || m.kind === 'repair')
                    ? <button type="button" className="btn text small" onClick={() => toPerson(personKeyOf(m.person_sub, m.person))}>{m.person}</button> : m.person}</td>
                  <td>{m.ticket ? <TicketLink ticket={m.ticket} onOpen={setTicket} /> : null}</td><td>{m.note}</td><td>{m.created_by}</td>
                  <td>{m.handover_id ? <button className="btn text small" onClick={() => setShowHo(m.handover_id!)}><Icon name="edit" size={16} /> Unterschrieben</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">Das Journal lässt sich nicht ändern. Korrekturen werden als eigene Buchung erfasst.</p>
      <HandoverDialog id={showHo} onClose={() => setShowHo(null)} />
      <TicketDialog ticket={ticket} onClose={() => setTicket(null)} onPerson={(k) => { setTicket(null); toPerson(k); }} />
    </>
  );
}

export default function Stock({ tab = 'articles' }: { tab?: 'articles' | 'devices' | 'people' | 'journal' | 'transponder' | 'forecast' }) {
  const [, setTick] = useState(0);
  return (
    <>
      <PageHead title="Lager" sub="Laptops, Monitore, Zubehör und Türtransponder – Bestand, Ausgabe, Rücknahme" />
      <SiteRequired>
      <SitePicker page="lager" />
      <nav className="tabs" aria-label="Bereiche">
        <NavLink to="/lager" end className="tab"><Icon name="package" size={20} /> Bestand</NavLink>
        <NavLink to="/lager/geraete" className="tab"><Icon name="laptop" size={20} /> Geräte</NavLink>
        <NavLink to="/lager/personen" className="tab"><Icon name="group" size={20} /> Personen</NavLink>
        <NavLink to="/lager/prognose" className="tab"><Icon name="trending" size={20} /> Prognose</NavLink>
        <NavLink to="/lager/transponder" className="tab"><Icon name="key" size={20} /> Transponder</NavLink>
        <NavLink to="/lager/journal" className="tab"><Icon name="history" size={20} /> Journal</NavLink>
      </nav>
      {tab === 'articles' ? <Articles onChanged={() => setTick((t) => t + 1)} /> : tab === 'devices' ? <Devices /> : tab === 'people' ? <People /> : tab === 'transponder' ? <Transponders /> : tab === 'forecast' ? <Forecast /> : <Journal />}
      </SiteRequired>
    </>
  );
}
