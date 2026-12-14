import { useCanEdit } from '../auth/AuthProvider';
import Transponders from './Transponders';
import { useEffect, useMemo, useState } from 'react';
import { NavLink, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { DeviceStatus, StockArticle, StockCategory, StockDevice, StockMovement } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { daysUntil, fmtDate, fmtDateTime } from '../util/format';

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
};

const low = (a: StockArticle) => a.min_quantity > 0 && a.in_stock < a.min_quantity;
const articleTitle = (a: { manufacturer: string; name: string }) => (a.manufacturer ? `${a.manufacturer} ${a.name}` : a.name);
const deviceTitle = (d: StockDevice) => articleTitle({ manufacturer: d.manufacturer, name: d.article_name });

/* ---------------------------------------------------------------- Artikel anlegen/bearbeiten */
type ArticleInput = Pick<StockArticle, 'category' | 'name' | 'manufacturer' | 'serialized' | 'min_quantity' | 'location' | 'notes'>;
const EMPTY_ARTICLE: ArticleInput = { category: 'laptop', name: '', manufacturer: '', serialized: true, min_quantity: 0, location: '', notes: '' };
const SERIALIZED_DEFAULT = new Set<StockCategory>(['laptop', 'desktop', 'monitor', 'dock', 'phone', 'tablet', 'printer']);

function ArticleDialog({ open, article, onClose, onSaved }: { open: boolean; article: StockArticle | null; onClose: () => void; onSaved: () => void }) {
  const canEdit = useCanEdit('lager');
  const [a, setA] = useState<ArticleInput>(EMPTY_ARTICLE);
  const { busy, error, save, setError } = useSaver();
  const snack = useSnackbar();
  useEffect(() => { if (open) { setA(article ? { ...article } : EMPTY_ARTICLE); setError(null); } }, [open, article, setError]);
  const set = <K extends keyof ArticleInput>(k: K, v: ArticleInput[K]) => setA((x) => ({ ...x, [k]: v }));
  const submit = () => save(async () => {
    if (article) { const { serialized: _s, ...rest } = a; await api.put(`/api/stock/articles/${article.id}`, rest); } else await api.post('/api/stock/articles', a);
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
        <span className="grow" />
        <button className="btn text" onClick={onClose}>{canEdit ? 'Abbrechen' : 'Schließen'}</button>
        {canEdit ? <button className="btn filled" disabled={busy || !a.name} onClick={() => void submit()}>Speichern</button> : null}
      </>}>
      <ErrorBanner error={error} />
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
        <div className="field"><label htmlFor="a-loc">Lagerort</label>
          <input id="a-loc" className="input" value={a.location} onChange={(e) => set('location', e.target.value)} placeholder="z. B. Raum 0.12, Regal 3" /></div>
        <div className="field"><label htmlFor="a-min">Mindestbestand</label>
          <input id="a-min" className="input" type="number" min={0} value={a.min_quantity} onChange={(e) => set('min_quantity', Math.max(0, Number(e.target.value) || 0))} />
          <span className="supporting">Darunter wird der Artikel als „nachbestellen“ markiert.</span></div>
        <div className="field"><label>Erfassung</label>
          <Segmented label="Erfassung" value={a.serialized ? 'ser' : 'qty'} onChange={(v) => !article && set('serialized', v === 'ser')}
            options={[{ value: 'ser', label: 'Mit Seriennummer' }, { value: 'qty', label: 'Nur Menge' }]} />
          <span className="supporting">{article ? 'Lässt sich nach dem Anlegen nicht mehr ändern.' : 'Laptops, Monitore: einzeln mit Seriennummer. Tastaturen, Kabel: als Menge.'}</span></div>
      </div>
      <div className="field"><label htmlFor="a-notes">Notizen</label>
        <textarea id="a-notes" className="textarea" value={a.notes} onChange={(e) => set('notes', e.target.value)} /></div>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Menge buchen */
function BookDialog({ article, onClose, onSaved }: { article: StockArticle | null; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<'in' | 'out' | 'correct'>('out');
  const [qty, setQty] = useState(1);
  const [person, setPerson] = useState('');
  const [ticket, setTicket] = useState('');
  const [note, setNote] = useState('');
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { setKind('out'); setQty(1); setPerson(''); setTicket(''); setNote(''); setError(null); }, [article, setError]);
  if (!article) return null;
  const submit = () => save(async () => {
    await api.post(`/api/stock/articles/${article.id}/book`, { kind, quantity: qty, person, ticket, note });
    onSaved();
  }, kind === 'in' ? 'Eingang gebucht' : kind === 'out' ? 'Ausgabe gebucht' : 'Bestand korrigiert');
  return (
    <Dialog open title={`Buchen: ${articleTitle(article)}`} onClose={onClose}
      actions={<><span className="grow" /><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || qty === 0 || (kind === 'out' && !person)} onClick={() => void submit()}>Buchen</button></>}>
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
      {kind !== 'correct' ? (
        <div className="field"><label htmlFor="b-person">{kind === 'out' ? 'Ausgegeben an' : 'Lieferant / Herkunft'}{kind === 'out' ? <span className="req"> *</span> : null}</label>
          <input id="b-person" className="input" value={person} onChange={(e) => setPerson(e.target.value)} placeholder={kind === 'out' ? 'Name, Abteilung' : 'optional'} /></div>
      ) : null}
      <div className="field"><label htmlFor="b-note">Notiz</label>
        <input id="b-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'correct' ? 'Grund der Korrektur, z. B. Inventur' : ''} /></div>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Gerät einbuchen / Details */
type DeviceInput = Pick<StockDevice, 'serial_no' | 'asset_tag' | 'location' | 'purchase_date' | 'warranty_until' | 'notes'>;
const EMPTY_DEVICE: DeviceInput = { serial_no: '', asset_tag: '', location: '', purchase_date: null, warranty_until: null, notes: '' };

function DeviceForm({ d, set }: { d: DeviceInput; set: <K extends keyof DeviceInput>(k: K, v: DeviceInput[K]) => void }) {
  return (
    <>
      <div className="form-grid two">
        <div className="field"><label htmlFor="d-sn">Seriennummer <span className="req">*</span></label>
          <input id="d-sn" className="input mono" value={d.serial_no} onChange={(e) => set('serial_no', e.target.value)} autoFocus /></div>
        <div className="field"><label htmlFor="d-asset">Inventarnummer</label>
          <input id="d-asset" className="input mono" value={d.asset_tag} onChange={(e) => set('asset_tag', e.target.value)} placeholder="z. B. INV-2026-0042" /></div>
        <div className="field"><label htmlFor="d-buy">Kaufdatum</label>
          <input id="d-buy" className="input" type="date" value={d.purchase_date ?? ''} onChange={(e) => set('purchase_date', e.target.value || null)} /></div>
        <div className="field"><label htmlFor="d-war">Garantie bis</label>
          <input id="d-war" className="input" type="date" value={d.warranty_until ?? ''} onChange={(e) => set('warranty_until', e.target.value || null)} /></div>
      </div>
      <div className="field"><label htmlFor="d-loc">Lagerort (falls abweichend)</label>
        <input id="d-loc" className="input" value={d.location} onChange={(e) => set('location', e.target.value)} /></div>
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
    if (again) setD((x) => ({ ...EMPTY_DEVICE, purchase_date: x.purchase_date, warranty_until: x.warranty_until, location: x.location }));
    onSaved(again);
  }, `Gerät ${d.serial_no} eingebucht`);
  return (
    <Dialog open title={`Gerät einbuchen: ${articleTitle(article)}`} onClose={onClose}
      actions={<><span className="grow" /><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn outlined" disabled={busy || !d.serial_no} onClick={() => void submit(true)}>Speichern + nächstes</button>
        <button className="btn filled" disabled={busy || !d.serial_no} onClick={() => void submit(false)}>Einbuchen</button></>}>
      <ErrorBanner error={error} />
      <DeviceForm d={d} set={(k, v) => setD((x) => ({ ...x, [k]: v }))} />
    </Dialog>
  );
}

function DeviceDialog({ device, onClose, onSaved }: { device: StockDevice | null; onClose: () => void; onSaved: () => void }) {
  const canEdit = useCanEdit('lager');
  const [mode, setMode] = useState<'view' | 'edit' | 'out' | 'return' | 'repair' | 'retire'>('view');
  const [d, setD] = useState<DeviceInput>(EMPTY_DEVICE);
  const [person, setPerson] = useState('');
  const [ticket, setTicket] = useState('');
  const [note, setNote] = useState('');
  const { busy, error, save, setError } = useSaver();
  const history = useApi(() => (device ? api.get<StockMovement[]>('/api/stock/movements', { device: device.id }) : Promise.resolve([])), [device?.id]);
  useEffect(() => { setMode('view'); setPerson(''); setTicket(''); setNote(''); setError(null); if (device) setD({ ...device }); }, [device, setError]);
  if (!device) return null;
  const st = DEVICE_STATUS[device.status];
  const move = (kind: 'out' | 'return' | 'repair' | 'retire') => save(async () => {
    await api.post(`/api/stock/devices/${device.id}/move`, { kind, person, ticket, note });
    onSaved();
  }, { out: 'Ausgabe gebucht', return: 'Rücknahme gebucht', repair: 'In Reparatur gebucht', retire: 'Ausgemustert' }[kind]);
  const saveEdit = () => save(async () => { await api.put(`/api/stock/devices/${device.id}`, d); onSaved(); }, 'Gerät gespeichert');
  const w = daysUntil(device.warranty_until);
  const moveForm = mode === 'out' || mode === 'return' || mode === 'repair' || mode === 'retire';
  return (
    <Dialog open title={`${deviceTitle(device)} · ${device.serial_no}`} onClose={onClose} closeOnBackdrop={mode === 'view'}
      actions={mode === 'view' && !canEdit ? <><span className="grow" /><button className="btn text" onClick={onClose}>Schließen</button></> : mode === 'view' ? <>
        <button className="btn text" onClick={() => setMode('edit')}><Icon name="edit" size={20} /> Bearbeiten</button>
        <span className="grow" />
        {device.status === 'stock' || device.status === 'repair' ? <button className="btn text" onClick={() => setMode('retire')}><Icon name="archive" size={20} /> Ausmustern</button> : null}
        {device.status === 'stock' || device.status === 'issued' ? <button className="btn outlined" onClick={() => setMode('repair')}><Icon name="repair" size={20} /> Reparatur</button> : null}
        {device.status === 'issued' || device.status === 'repair' ? <button className="btn tonal" onClick={() => setMode('return')}><Icon name="return" size={20} /> Zurücknehmen</button> : null}
        {device.status === 'stock' ? <button className="btn filled" onClick={() => setMode('out')}><Icon name="package_out" size={20} /> Ausgeben</button> : null}
      </> : <>
        <span className="grow" />
        <button className="btn text" onClick={() => setMode('view')}>Zurück</button>
        {mode === 'edit' ? <button className="btn filled" disabled={busy || !d.serial_no} onClick={() => void saveEdit()}>Speichern</button> : null}
        {moveForm ? <button className="btn filled" disabled={busy || (mode === 'out' && !person)} onClick={() => void move(mode)}>
          {{ out: 'Ausgeben', return: 'Zurücknehmen', repair: 'In Reparatur geben', retire: 'Ausmustern' }[mode]}</button> : null}
      </>}>
      <div className="row wrap"><span className={`chip status ${st.tone}`}>{st.label}</span>
        <span className="chip tone-secondary"><Icon name={CATEGORY[device.category].icon} size={16} /> {CATEGORY[device.category].label}</span>
        {device.asset_tag ? <span className="tag mono">{device.asset_tag}</span> : null}</div>
      <ErrorBanner error={error} />
      {mode === 'edit' ? <DeviceForm d={d} set={(k, v) => setD((x) => ({ ...x, [k]: v }))} /> : null}
      {mode === 'view' ? (
        <dl className="kv">
          <dt>Seriennummer</dt><dd className="mono">{device.serial_no}</dd>
          {device.status === 'issued' ? <><dt>Ausgegeben an</dt><dd><strong>{device.assigned_to}</strong> seit {fmtDate(device.assigned_at)}</dd></> : null}
          <dt>Kaufdatum</dt><dd>{fmtDate(device.purchase_date)}</dd>
          <dt>Garantie</dt><dd>{device.warranty_until ? <>{fmtDate(device.warranty_until)} {w !== null && w < 0 ? <span className="chip status tone-neutral">abgelaufen</span> : w !== null && w < 90 ? <span className="chip status tone-warning">endet in {w} T.</span> : null}</> : '–'}</dd>
          {device.location ? <><dt>Lagerort</dt><dd>{device.location}</dd></> : null}
          {device.notes ? <><dt>Notizen</dt><dd className="pre">{device.notes}</dd></> : null}
          <dt>Geändert</dt><dd>{fmtDateTime(device.updated_at)} von {device.updated_by}</dd>
        </dl>
      ) : null}
      {moveForm ? (
        <div className="stack">
          {mode === 'out' ? <div className="field"><label htmlFor="m-person">Ausgegeben an <span className="req">*</span></label>
            <input id="m-person" className="input" value={person} onChange={(e) => setPerson(e.target.value)} placeholder="Name, Abteilung" autoFocus /></div> : null}
          {mode === 'return' && device.assigned_to ? <p className="body-m mt-0">Rücknahme von <strong>{device.assigned_to}</strong>. Danach ist das Gerät wieder auf Lager.</p> : null}
          {mode === 'retire' ? <div className="banner tone-warning"><Icon name="warning" size={20} /><span>Ausgemusterte Geräte zählen nicht mehr zum Bestand. Datenträger vorher nach Vorgabe löschen bzw. vernichten.</span></div> : null}
          <div className="form-grid two">
            <div className="field"><label htmlFor="m-ticket">Ticket / Vorgang</label>
              <input id="m-ticket" className="input mono" value={ticket} onChange={(e) => setTicket(e.target.value)} /></div>
            <div className="field"><label htmlFor="m-note">Notiz</label>
              <input id="m-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={mode === 'repair' ? 'Fehlerbild, Dienstleister' : ''} /></div>
          </div>
        </div>
      ) : null}
      {mode === 'view' ? (
        <div className="stack gap-xs">
          <strong>Verlauf</strong>
          {history.data?.length ? history.data.map((m) => (
            <div key={m.id} className="row wrap body-s"><span className={`chip ${MOVE_LABEL[m.kind].tone}`}>{MOVE_LABEL[m.kind].label}</span>
              <span>{fmtDateTime(m.created_at)}</span>{m.person ? <span>· {m.person}</span> : null}{m.ticket ? <span className="mono">· {m.ticket}</span> : null}
              {m.note ? <span className="muted">· {m.note}</span> : null}<span className="muted">· {m.created_by}</span></div>
          )) : <span className="body-s muted">Keine Buchungen.</span>}
        </div>
      ) : null}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Ansichten */
function Articles({ onChanged }: { onChanged: () => void }) {
  const canEdit = useCanEdit('lager');
  const { data, error, loading, reload } = useApi(() => api.get<StockArticle[]>('/api/stock/articles'), []);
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
      && (!n || [a.name, a.manufacturer, a.location, CATEGORY[a.category].label].some((v) => v.toLowerCase().includes(n))));
  }, [data, q, cat, onlyLow]);
  const done = () => { reload(); onChanged(); };
  const lowCount = (data ?? []).filter(low).length;
  const serialized = (data ?? []).filter((a) => a.serialized);
  return (
    <>
      <div className="kpi-row">
        <div className="kpi tone-success"><Icon name="package" size={28} /><div><div className="value">{serialized.reduce((s, a) => s + a.in_stock, 0)}</div><div className="label">Geräte auf Lager</div></div></div>
        <div className="kpi tone-primary"><Icon name="package_out" size={28} /><div><div className="value">{serialized.reduce((s, a) => s + a.issued, 0)}</div><div className="label">Geräte ausgegeben</div></div></div>
        <div className="kpi tone-warning"><Icon name="repair" size={28} /><div><div className="value">{serialized.reduce((s, a) => s + a.repair, 0)}</div><div className="label">In Reparatur</div></div></div>
        <button className={`kpi ${lowCount ? 'tone-error' : 'tone-neutral'} kpi-btn`} onClick={() => setOnlyLow((x) => !x)} aria-pressed={onlyLow}
          title="Nur Artikel unter Mindestbestand zeigen"><Icon name="warning" size={28} /><div><div className="value">{lowCount}</div><div className="label">Nachbestellen</div></div></button>
      </div>
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Modell, Hersteller, Lagerort …" aria-label="Artikel suchen" /></div>
        <select className="select" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Kategorie">
          <option value="">Alle Kategorien</option>{Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        {onlyLow ? <button className="chip filter" aria-pressed onClick={() => setOnlyLow(false)}><Icon name="close" size={16} /> Nur Nachbestellen</button> : null}
        <span className="spacer" />
        {canEdit ? <button className="btn filled" onClick={() => setEdit(null)}><Icon name="add" size={20} /> Artikel anlegen</button> : null}
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && list.length === 0 ? <EmptyState icon="package" title={data.length ? 'Keine Treffer' : 'Noch keine Artikel'} /> : null}
      {list.length ? (
        <div className="table-wrap">
          <table className="data stock-table">
            <thead><tr><th>Kategorie</th><th>Artikel</th><th className="num">Auf Lager</th><th className="num">Ausgegeben</th><th className="num">Mindestbestand</th><th>Lagerort</th><th aria-label="Aktionen" /></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id} className="clickable" onClick={() => setEdit(a)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setEdit(a); }}>
                  <td><span className="row nowrap"><Icon name={CATEGORY[a.category].icon} size={20} /> {CATEGORY[a.category].label}</span></td>
                  <td><strong>{articleTitle(a)}</strong><div className="body-s muted">{a.serialized ? 'mit Seriennummer' : 'Menge'}</div></td>
                  <td className="num"><span className={`stock-count ${low(a) ? 'low' : ''}`}>{a.in_stock}</span>
                    {low(a) ? <span className="chip status tone-error">nachbestellen</span> : null}</td>
                  <td className="num">{a.serialized ? a.issued : <span className="muted">–</span>}</td>
                  <td className="num">{a.min_quantity || <span className="muted">–</span>}</td>
                  <td>{a.location}</td>
                  <td className="actions" onClick={(e) => e.stopPropagation()}>
                    {!canEdit ? null : a.serialized
                      ? <button className="btn tonal small" onClick={() => setAddDev(a)}><Icon name="package_in" size={18} /> Gerät einbuchen</button>
                      : <button className="btn tonal small" onClick={() => setBook(a)}><Icon name="package" size={18} /> Buchen</button>}
                  </td>
                </tr>
              ))}
            </tbody>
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
  const { data, error, loading, reload } = useApi(() => api.get<StockDevice[]>('/api/stock/devices'), []);
  const [params] = useSearchParams();
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [status, setStatus] = useState<string>('active');
  const [open, setOpen] = useState<StockDevice | null>(null);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data ?? []).filter((d) => (status === 'active' ? d.status !== 'retired' : !status || d.status === status)
      && (!n || [d.serial_no, d.asset_tag, d.assigned_to, d.article_name, d.manufacturer, d.location].some((v) => v.toLowerCase().includes(n))));
  }, [data, q, status]);
  return (
    <>
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Seriennummer, Inventarnummer, Person, Modell …" aria-label="Geräte suchen" /></div>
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
            <thead><tr><th>Status</th><th>Gerät</th><th>Seriennummer</th><th>Inventarnr.</th><th>Bei</th><th>Garantie bis</th></tr></thead>
            <tbody>
              {list.map((d) => {
                const w = daysUntil(d.warranty_until);
                return (
                  <tr key={d.id} className="clickable" onClick={() => setOpen(d)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(d); }}>
                    <td><span className={`chip status ${DEVICE_STATUS[d.status].tone}`}>{DEVICE_STATUS[d.status].label}</span></td>
                    <td><span className="row nowrap"><Icon name={CATEGORY[d.category].icon} size={20} /> {deviceTitle(d)}</span></td>
                    <td className="mono">{d.serial_no}</td>
                    <td className="mono">{d.asset_tag || <span className="muted">–</span>}</td>
                    <td>{d.status === 'issued' ? <>{d.assigned_to}<div className="body-s muted">seit {fmtDate(d.assigned_at)}</div></> : d.location || <span className="muted">–</span>}</td>
                    <td>{d.warranty_until ? <span className={w !== null && w < 0 ? 'muted' : ''}>{fmtDate(d.warranty_until)}</span> : <span className="muted">–</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">{list.length} von {data?.length ?? 0} Geräten</p>
      <DeviceDialog device={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />
    </>
  );
}

function Journal() {
  const { data, error, loading } = useApi(() => api.get<StockMovement[]>('/api/stock/movements', { limit: 300 }), []);
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data ?? []).filter((m) => !n || [m.article_name, m.serial_no, m.person, m.ticket, m.note, m.created_by].some((v) => v.toLowerCase().includes(n)));
  }, [data, q]);
  return (
    <>
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Artikel, Seriennummer, Person, Ticket …" aria-label="Journal durchsuchen" /></div>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !list.length ? <EmptyState icon="history" title="Keine Buchungen" /> : null}
      {list.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Zeit</th><th>Buchung</th><th>Artikel</th><th className="num">Menge</th><th>Person</th><th>Ticket</th><th>Notiz</th><th>Gebucht von</th></tr></thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.id}>
                  <td className="nowrap">{fmtDateTime(m.created_at)}</td>
                  <td><span className={`chip ${MOVE_LABEL[m.kind].tone}`}>{MOVE_LABEL[m.kind].label}</span></td>
                  <td>{m.article_name}{m.serial_no ? <div className="mono body-s muted">{m.serial_no}</div> : null}</td>
                  <td className="num mono">{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</td>
                  <td>{m.person}</td><td className="mono">{m.ticket}</td><td>{m.note}</td><td>{m.created_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">Das Journal lässt sich nicht ändern. Korrekturen werden als eigene Buchung erfasst.</p>
    </>
  );
}

export default function Stock({ tab = 'articles' }: { tab?: 'articles' | 'devices' | 'journal' | 'transponder' }) {
  const [, setTick] = useState(0);
  return (
    <>
      <PageHead title="Lager" sub="Laptops, Monitore, Zubehör und Türtransponder – Bestand, Ausgabe, Rücknahme" />
      <nav className="tabs" aria-label="Bereiche">
        <NavLink to="/lager" end className="tab"><Icon name="package" size={20} /> Bestand</NavLink>
        <NavLink to="/lager/geraete" className="tab"><Icon name="laptop" size={20} /> Geräte</NavLink>
        <NavLink to="/lager/transponder" className="tab"><Icon name="key" size={20} /> Transponder</NavLink>
        <NavLink to="/lager/journal" className="tab"><Icon name="history" size={20} /> Journal</NavLink>
      </nav>
      {tab === 'articles' ? <Articles onChanged={() => setTick((t) => t + 1)} /> : tab === 'devices' ? <Devices /> : tab === 'transponder' ? <Transponders /> : <Journal />}
    </>
  );
}
