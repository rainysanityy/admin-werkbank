/**
 * Lager: Geräte je Person und je Ticket.
 *  - PersonPicker: Person für eine Ausgabe wählen (Keycloak-Konto oder bekannter Name, sonst freier Name)
 *  - TicketLink/TicketDialog: alles zu einem Ticket, mit Link ins Service-Portal
 *  - People (Reiter „Personen“): wer hat was, Konto gesperrt/gelöscht, Altbestand mit Konto verknüpfen, Sammelrücknahme
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { AccountState, PersonPick, PersonSearch, StockDevice, StockHistoryItem, StockMeta, StockPerson, StockPersonDetail, StockTicket } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { CountUp, Flip } from '../motion';
import { SignaturePad } from '../components/SignaturePad';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, Segmented, useApi, useSaver } from '../components/ui';
import { fmtDate, fmtDateTime } from '../util/format';
import { CATEGORY, HandoverDialog } from './Stock';
import { useSites } from '../components/sites';

export const EMPTY_PERSON: PersonPick = { name: '', sub: null, username: '' };
/** Felder für die API (Ausgabe): Name + optional Konto */
export const personPayload = (p: PersonPick) => ({ person: p.name.trim(), person_sub: p.sub ?? undefined, person_username: p.sub ? p.username : '' });
export const personKeyOf = (sub: string | null | undefined, name: string) => (sub ? `sub:${sub}` : `name:${name.trim().toLowerCase()}`);

let metaPromise: Promise<StockMeta> | null = null;
let metaSub = '';
export function useStockMeta(): StockMeta | null {
  const [m, setM] = useState<StockMeta | null>(null);
  const { sub } = useAuth().me;
  useEffect(() => {
    if (metaSub !== sub) { metaSub = sub; metaPromise = null; }
    metaPromise ??= api.get<StockMeta>('/api/stock/meta').catch(() => { metaPromise = null; return { portalUrl: null, accounts: false, sites: [] }; });
    void metaPromise.then(setM);
  }, [sub]);
  return m;
}
export const portalTicketUrl = (portal: string, ticket: string) => `${portal.replace(/\/$/, '')}/support?view=all&q=${encodeURIComponent(ticket)}`;

const ACCOUNT: Record<AccountState, { label: string; tone: string; icon: string } | null> = {
  active: { label: 'Konto aktiv', tone: 'tone-success', icon: 'user_check' },
  disabled: { label: 'Konto gesperrt', tone: 'tone-error', icon: 'user_off' },
  deleted: { label: 'Konto gelöscht', tone: 'tone-error', icon: 'user_x' },
  unknown: { label: 'Konto (Status unbekannt)', tone: 'tone-neutral', icon: 'user' },
  none: { label: 'ohne Konto', tone: 'tone-warning', icon: 'user' },
};
export function AccountChip({ state }: { state: AccountState }) {
  const a = ACCOUNT[state];
  return a ? <span className={`chip status ${a.tone}`} title={state === 'none' ? 'Nur Name erfasst – nicht mit einem Keycloak-Konto verknüpft' : undefined}>{a.label}</span> : null;
}

/* ---------------------------------------------------------------- Person wählen */
export function PersonPicker({ id, label, value, onChange, required, autoFocus }: {
  id: string; label: string; value: PersonPick; onChange: (p: PersonPick) => void; required?: boolean; autoFocus?: boolean;
}) {
  const meta = useStockMeta();
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<PersonSearch | null>(null);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const q = value.name.trim();
  useEffect(() => {
    if (!open || q.length < 2 || value.sub) { setRes(null); return; }
    let alive = true;
    const t = window.setTimeout(() => {
      api.get<PersonSearch>('/api/stock/people/search', { q }).then((r) => { if (alive) { setRes(r); setActive(0); } }).catch(() => alive && setRes(null));
    }, 250);
    return () => { alive = false; window.clearTimeout(t); };
  }, [q, open, value.sub]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const options = [
    ...(res?.accounts ?? []).map((a) => ({ k: `a:${a.sub}`, pick: { name: a.name, sub: a.sub, username: a.username }, main: a.name, sub: `${a.username}${a.email ? ` · ${a.email}` : ''}${a.enabled ? '' : ' · gesperrt'}`, icon: 'user_check', group: 'Konten' })),
    ...(res?.known ?? []).map((k) => ({ k: `k:${k.key}`, pick: { name: k.name, sub: k.sub, username: k.username }, main: k.name, sub: k.sub ? `Konto ${k.username || 'verknüpft'}` : 'schon im Lager, ohne Konto', icon: 'history', group: 'Bekannt aus dem Lager' })),
  ];
  const choose = (p: PersonPick) => { onChange(p); setOpen(false); };
  return (
    <div className="field person-picker" ref={box}>
      <label htmlFor={id}>{label}{required ? <span className="req"> *</span> : null}</label>
      <div className="person-input">
        <input id={id} className="input" value={value.name} autoComplete="off" autoFocus={autoFocus} maxLength={160}
          role="combobox" aria-expanded={open && options.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list"
          placeholder={meta?.accounts ? 'Name oder Anmeldename suchen …' : 'Vor- und Nachname'}
          onFocus={() => setOpen(true)}
          onChange={(e) => { onChange({ name: e.target.value, sub: null, username: '' }); setOpen(true); }}
          onKeyDown={(e) => {
            if (!open || !options.length) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(options.length - 1, i + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
            if (e.key === 'Enter') { e.preventDefault(); choose(options[active]!.pick); }
            if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
          }} />
        {open && options.length ? (
          <ul id={`${id}-list`} className="person-list" role="listbox">
            {options.map((o, i) => (
              <li key={o.k} role="option" aria-selected={i === active} className={i === active ? 'active' : ''}
                onMouseDown={(e) => { e.preventDefault(); choose(o.pick); }} onMouseEnter={() => setActive(i)}>
                {i === 0 || options[i - 1]!.group !== o.group ? <span className="person-group label-s">{o.group}</span> : null}
                <span className="row nowrap"><Icon name={o.icon} size={18} /><span className="grow"><strong>{o.main}</strong><span className="body-s muted"> {o.sub}</span></span></span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {value.sub ? (
        <span className="supporting row nowrap"><Icon name="user_check" size={16} /> Mit Konto <strong className="mono">{value.username || 'verknüpft'}</strong> verknüpft
          <button type="button" className="btn text small" onClick={() => onChange({ ...value, sub: null, username: '' })}>lösen</button></span>
      ) : q.length >= 2 ? (
        <span className="supporting">{meta?.accounts ? 'Ohne Konto (z. B. externe Person). Für die Personenansicht besser ein Konto aus der Liste wählen.' : 'Name wie im Lager üblich, z. B. Vor- und Nachname.'}{res?.error ? ` Keycloak: ${res.error}` : ''}</span>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------- Ticket */
export function TicketLink({ ticket, onOpen }: { ticket: string; onOpen: (t: string) => void }) {
  if (!ticket) return null;
  return <button type="button" className="ticket-link mono" title="Alles zu diesem Ticket" onClick={(e) => { e.stopPropagation(); onOpen(ticket); }}>
    <Icon name="ticket" size={14} /> {ticket}</button>;
}

const KIND_LABEL: Record<string, { label: string; tone: string }> = {
  out: { label: 'Ausgabe', tone: 'tone-primary' }, issue: { label: 'Ausgabe', tone: 'tone-primary' },
  return: { label: 'Rücknahme', tone: 'tone-secondary' }, repair: { label: 'Reparatur', tone: 'tone-warning' },
  retire: { label: 'Ausgemustert', tone: 'tone-neutral' }, correct: { label: 'Korrektur', tone: 'tone-neutral' },
  lost: { label: 'Verlust', tone: 'tone-error' }, block: { label: 'Gesperrt', tone: 'tone-error' }, link: { label: 'Verknüpft', tone: 'tone-neutral' },
  in: { label: 'Eingang', tone: 'tone-success' }, delete: { label: 'Gelöscht', tone: 'tone-error' },
};
const historyWhat = (h: StockHistoryItem) => (h.source === 'transponder' ? `Transponder ${h.number}` : `${h.quantity && Math.abs(h.quantity) > 1 ? `${Math.abs(h.quantity)} × ` : ''}${h.article_name ?? ''}`);

function History({ items, showPerson, onTicket, onPerson }: { items: StockHistoryItem[]; showPerson?: boolean; onTicket?: (t: string) => void; onPerson?: (key: string) => void }) {
  const [ho, setHo] = useState<string | null>(null);
  if (!items.length) return <span className="body-s muted">Keine Buchungen.</span>;
  return (
    <>
      <ul className="stock-history">
        {items.map((h) => {
          const k = KIND_LABEL[h.kind] ?? { label: h.kind, tone: 'tone-neutral' };
          return (
            <li key={`${h.source}-${h.id}`} className="row wrap body-s">
              <span className={`chip ${k.tone}`}>{k.label}</span>
              <span className="nowrap">{fmtDateTime(h.created_at)}</span>
              <strong>{historyWhat(h)}</strong>{h.serial_no ? <span className="mono muted">{h.serial_no}</span> : null}
              {h.accessory ? <span className="muted">(Zubehör)</span> : null}
              {showPerson && h.person ? (onPerson ? <button type="button" className="btn text small" onClick={() => onPerson(personKeyOf(h.person_sub, h.person))}><Icon name="user" size={14} /> {h.person}</button> : <span>· {h.person}</span>) : null}
              {h.ticket && onTicket ? <TicketLink ticket={h.ticket} onOpen={onTicket} /> : h.ticket ? <span className="mono">{h.ticket}</span> : null}
              {h.note ? <span className="muted">· {h.note}</span> : null}
              <span className="muted">· {h.created_by}</span>
              {h.handover_id ? <button type="button" className="btn text small" onClick={() => setHo(h.handover_id!)}><Icon name="edit" size={16} /> Protokoll</button> : null}
            </li>
          );
        })}
      </ul>
      <HandoverDialog id={ho} onClose={() => setHo(null)} />
    </>
  );
}

function deviceLine(d: StockDevice) {
  return <span className="row nowrap"><Icon name={CATEGORY[d.category].icon} size={18} /> <strong>{d.manufacturer ? `${d.manufacturer} ${d.article_name}` : d.article_name}</strong>
    <span className="mono muted">{d.serial_no}</span></span>;
}

export function TicketDialog({ ticket, onClose, onPerson }: { ticket: string | null; onClose: () => void; onPerson?: (key: string) => void }) {
  const meta = useStockMeta();
  const { data, error } = useApi(() => (ticket ? api.get<StockTicket>(`/api/stock/tickets/${encodeURIComponent(ticket)}`) : Promise.resolve(null)), [ticket]);
  if (!ticket) return null;
  return (
    <Dialog open wide title={`Ticket ${ticket}`} onClose={onClose} closeOnBackdrop
      actions={<>{meta?.portalUrl ? <a className="btn text" href={portalTicketUrl(meta.portalUrl, ticket)} target="_blank" rel="noreferrer noopener"><Icon name="external" size={18} /> Im Service-Portal öffnen</a> : null}
        <span className="grow" /><button className="btn text" onClick={onClose}>Schließen</button></>}>
      <ErrorBanner error={error} />
      {!data ? <ListSkeleton rows={3} /> : (
        <>
          <div className="kpi-row">
            <div className="kpi tone-primary"><Icon name="package_out" size={24} /><div><div className="value"><CountUp text={data.devices.length + data.transponders.length} /></div><div className="label">noch ausgegeben</div></div></div>
            <div className="kpi tone-neutral"><Icon name="history" size={24} /><div><div className="value"><CountUp text={data.history.length} /></div><div className="label">Buchungen</div></div></div>
            <div className="kpi tone-neutral"><Icon name="group" size={24} /><div><div className="value"><CountUp text={data.people.length} /></div><div className="label">Personen</div></div></div>
          </div>
          {data.devices.length || data.transponders.length ? (
            <div className="stack gap-xs">
              <strong>Noch ausgegeben</strong>
              {data.devices.map((d) => <div key={d.id} className="row wrap">{deviceLine(d)}<span className="body-s">bei {onPerson
                ? <button type="button" className="btn text small" onClick={() => onPerson(personKeyOf(d.assigned_sub, d.assigned_to))}>{d.assigned_to}</button> : <strong>{d.assigned_to}</strong>} seit {fmtDate(d.assigned_at)}</span></div>)}
              {data.transponders.map((t) => <div key={t.id} className="row wrap"><span className="row nowrap"><Icon name="key" size={18} /> <strong>Transponder {t.number}</strong></span>
                <span className="body-s">bei {t.holder}{t.status === 'lost' ? ' · verloren' : ''}</span></div>)}
            </div>
          ) : null}
          <div className="stack gap-xs"><strong>Verlauf</strong><History items={data.history} showPerson onPerson={onPerson} /></div>
          {!meta?.portalUrl ? <p className="body-s muted mt-0">Link ins Service-Portal: PORTAL_URL in der .env setzen (oder Kopplung einschalten).</p> : null}
        </>
      )}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Person: Details, Verknüpfen, Rücknahme */
export function PersonDialog({ personKey, onClose, onChanged, onTicket, onKey }: {
  personKey: string | null; onClose: () => void; onChanged: () => void; onTicket: (t: string) => void; onKey: (key: string) => void;
}) {
  // Die Person kann auch Geräte anderer Dienststellen haben: zurücknehmen nur, was an den eigenen geführt wird
  const { canEdit: canEditAt, targets, query, site, showSite } = useSites('lager');
  const canEdit = targets.length > 0;
  const { data, error, reload } = useApi(() => (personKey ? api.get<StockPersonDetail>('/api/stock/people/detail', { key: personKey, ...query }) : Promise.resolve(null)), [personKey, site]);
  const [mode, setMode] = useState<'view' | 'return' | 'link'>('view');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [ticket, setTicket] = useState('');
  const [note, setNote] = useState('');
  const [sign, setSign] = useState(true);
  const [signer, setSigner] = useState('');
  const [sig, setSig] = useState<string | null>(null);
  const [link, setLink] = useState<PersonPick>(EMPTY_PERSON);
  const { busy, error: saveErr, save, setError } = useSaver();
  useEffect(() => { setMode('view'); setSel(new Set()); setTicket(''); setNote(''); setSign(true); setSigner(''); setSig(null); setLink(EMPTY_PERSON); setError(null); }, [personKey, setError]);
  if (!personKey) return null;
  const all = data ? [...data.devices.filter((d) => canEditAt(d.site_id)).map((d) => `d:${d.id}`), ...data.transponders.filter((t) => canEditAt(t.site_id)).filter((t) => t.status === 'issued' || t.status === 'lost').map((t) => `t:${t.id}`)] : [];
  const toggle = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const devSel = [...sel].filter((k) => k.startsWith('d:')).map((k) => k.slice(2));
  const trSel = [...sel].filter((k) => k.startsWith('t:')).map((k) => k.slice(2));
  const signerName = (signer || data?.name || '').trim();
  const signMissing = sign && devSel.length > 0 && (!sig || signerName.length < 2);
  const doReturn = () => save(async () => {
    await api.post('/api/stock/people/return', { device_ids: devSel, transponder_ids: trSel, ticket: ticket.trim(), note: note.trim(),
      handover: sign && devSel.length && sig ? { signer_name: signerName, signature: sig } : undefined });
    setMode('view'); setSel(new Set()); reload(); onChanged();
  }, `${sel.size} ${sel.size === 1 ? 'Rücknahme' : 'Rücknahmen'} gebucht`, undefined, { title: 'Zurückgenommen', sub: `${sel.size} von ${data?.name ?? 'Person'}` });
  const doLink = (p: PersonPick) => save(async () => {
    const r = await api.post<{ key: string }>('/api/stock/people/link', { key: personKey, person: p.name, person_sub: p.sub, person_username: p.username });
    onChanged(); onKey(r.key);
  }, 'Mit Konto verknüpft');
  const st = data?.account.state ?? 'none';
  const gone = st === 'disabled' || st === 'deleted';
  return (
    <Dialog open wide title={data?.name || 'Person'} onClose={onClose} closeOnBackdrop={mode === 'view'}
      actions={mode === 'view' ? <>
        {canEdit && data && !data.sub && all.length ? <button className="btn text" onClick={() => setMode('link')}><Icon name="link" size={18} /> Mit Konto verknüpfen</button> : null}
        <span className="grow" />
        <button className="btn text" onClick={onClose}>Schließen</button>
        {canEdit && all.length ? <button className="btn filled" onClick={() => { setSel(new Set(all)); setMode('return'); }}><Icon name="return" size={20} /> Zurücknehmen …</button> : null}
      </> : <>
        <span className="grow" />
        <button className="btn text" onClick={() => setMode('view')}>Zurück</button>
        {mode === 'return' ? <button className="btn filled" disabled={busy || !sel.size || signMissing} onClick={() => void doReturn()}><Icon name="return" size={20} /> {sel.size} zurücknehmen</button> : null}
        {mode === 'link' ? <button className="btn filled" disabled={busy || !link.sub} onClick={() => void doLink(link)}><Icon name="link" size={18} /> Verknüpfen</button> : null}
      </>}>
      <ErrorBanner error={error ?? saveErr} />
      {!data ? <ListSkeleton rows={4} /> : (
        <>
          <div className="row wrap">
            <AccountChip state={st} />
            {data.account.username ? <span className="chip tone-secondary mono"><Icon name="user" size={14} /> {data.account.username}</span> : null}
            {data.account.email ? <span className="body-s muted">{data.account.email}</span> : null}
          </div>
          {gone && (data.devices.length || data.transponders.length) ? (
            <div className="banner tone-error"><Icon name="warning" size={20} /><span>{st === 'deleted' ? 'Das Konto gibt es nicht mehr' : 'Das Konto ist gesperrt'}, die Person hat aber noch {data.devices.length} {data.devices.length === 1 ? 'Gerät' : 'Geräte'}{data.transponders.length ? ` und ${data.transponders.length} Transponder` : ''}. Rücknahme klären.</span></div>
          ) : null}

          {mode === 'link' ? (
            <div className="stack">
              <p className="body-m mt-0">Alles, was unter dem Namen <strong>{data.name}</strong> ausgegeben ist, wird mit dem gewählten Konto verknüpft. Im Journal steht eine Korrekturbuchung, Status und Ticket bleiben gleich.</p>
              {data.suggestions.length ? (
                <div className="stack gap-xs"><span className="label-l">Vorschläge aus Keycloak</span>
                  {data.suggestions.map((s) => (
                    <label key={s.sub} className="checkbox"><input type="radio" name="link-sug" checked={link.sub === s.sub} onChange={() => setLink({ name: s.name, sub: s.sub, username: s.username })} />
                      <strong>{s.name}</strong> <span className="mono body-s">{s.username}</span>{s.email ? <span className="body-s muted">{s.email}</span> : null}{s.enabled ? null : <span className="chip status tone-error">gesperrt</span>}</label>
                  ))}
                </div>
              ) : null}
              <PersonPicker id="link-person" label="Anderes Konto suchen" value={link} onChange={setLink} />
              {link.name && !link.sub ? <p className="body-s muted mt-0">Bitte ein Konto aus der Liste wählen.</p> : null}
            </div>
          ) : null}

          {mode === 'return' ? (
            <div className="stack">
              <p className="body-m mt-0">Was kommt zurück? Danach ist alles wieder im Lager (Transponder: im Bestand).</p>
              <div className="stack gap-xs">
                {data.devices.filter((d) => all.includes(`d:${d.id}`)).map((d) => <label key={d.id} className="checkbox"><input type="checkbox" checked={sel.has(`d:${d.id}`)} onChange={() => toggle(`d:${d.id}`)} /> {deviceLine(d)}</label>)}
                {data.transponders.filter((t) => all.includes(`t:${t.id}`)).map((t) => <label key={t.id} className="checkbox"><input type="checkbox" checked={sel.has(`t:${t.id}`)} onChange={() => toggle(`t:${t.id}`)} />
                  <span className="row nowrap"><Icon name="key" size={18} /> <strong>Transponder {t.number}</strong>{t.status === 'lost' ? <span className="chip status tone-error">verloren – wiedergefunden?</span> : null}</span></label>)}
              </div>
              <div className="form-grid two">
                <div className="field"><label htmlFor="pr-ticket">Ticket / Vorgang</label>
                  <input id="pr-ticket" className="input mono" maxLength={60} value={ticket} onChange={(e) => setTicket(e.target.value)} placeholder="leer = Ticket der Ausgabe" /></div>
                <div className="field"><label htmlFor="pr-note">Notiz</label>
                  <input id="pr-note" className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Austritt, Wechsel der Abteilung" /></div>
              </div>
              {devSel.length ? (
                <fieldset className="handover-box">
                  <legend className="label-l"><Icon name="edit" size={18} /> Rückgabe bestätigen</legend>
                  <label className="checkbox"><input type="checkbox" className="switch" checked={sign} onChange={(e) => setSign(e.target.checked)} /> Digital unterschreiben lassen (ein Rückgabeprotokoll je Gerät, eine Unterschrift)</label>
                  {sign ? <>
                    <div className="field"><label htmlFor="pr-signer">Name der unterschreibenden Person</label>
                      <input id="pr-signer" className="input" value={signer} placeholder={data.name} onChange={(e) => setSigner(e.target.value)} /></div>
                    <p className="body-s handover-text">Ich, <strong>{signerName || '…'}</strong>, bestätige die Rückgabe von {devSel.length === 1 ? 'einem Gerät' : `${devSel.length} Geräten`}: {data.devices.filter((d) => devSel.includes(d.id)).map((d) => `${d.article_name} (SN ${d.serial_no})`).join(', ')}.</p>
                    <SignaturePad onChange={setSig} />
                  </> : null}
                </fieldset>
              ) : null}
            </div>
          ) : null}

          {mode === 'view' ? (
            <>
              <div className="stack gap-xs">
                <strong>Hat gerade ({data.devices.length + data.transponders.length})</strong>
                {!data.devices.length && !data.transponders.length ? <span className="body-s muted">Nichts ausgegeben.</span> : null}
                {data.devices.length ? (
                  <div className="table-wrap">
                    <table className="data">
                      <thead><tr><th>Gerät</th><th>Seit</th><th>Ticket</th></tr></thead>
                      <tbody>{data.devices.map((d) => (
                        <tr key={d.id}><td>{deviceLine(d)}{showSite ? <div className="body-s muted">{d.site_name}</div> : null}</td><td className="nowrap">{fmtDate(d.assigned_at)}</td>
                          <td>{d.assigned_ticket ? <TicketLink ticket={d.assigned_ticket} onOpen={onTicket} /> : <span className="muted">–</span>}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                ) : null}
                {data.transponders.map((t) => (
                  <div key={t.id} className="row wrap"><span className="row nowrap"><Icon name="key" size={18} /> <strong>Transponder {t.number}</strong></span>
                    {t.status === 'lost' ? <span className="chip status tone-error">verloren</span> : t.overdue ? <span className="chip status tone-warning">Rückgabe überfällig</span> : null}
                    {t.profile ? <span className="body-s muted">{t.profile}</span> : null}{t.issued_at ? <span className="body-s">seit {fmtDate(t.issued_at)}</span> : null}
                    {t.ticket ? <TicketLink ticket={t.ticket} onOpen={onTicket} /> : null}</div>
                ))}
              </div>
              <div className="stack gap-xs"><strong>Verlauf</strong><History items={data.history} onTicket={onTicket} /></div>
              {!data.sub && data.suggestions.length && canEdit ? (
                <div className="banner tone-neutral"><Icon name="link" size={20} /><span>Nur als Name erfasst. Passendes Konto gefunden: <strong>{data.suggestions[0]!.name}</strong> ({data.suggestions[0]!.username}).
                  <button type="button" className="btn text small" onClick={() => { setLink({ name: data.suggestions[0]!.name, sub: data.suggestions[0]!.sub, username: data.suggestions[0]!.username }); setMode('link'); }}>Verknüpfen …</button></span></div>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Reiter „Personen“ */
export default function People() {
  const { site, query } = useSites('lager');
  const { data, error, loading, reload } = useApi(() => api.get<StockPerson[]>('/api/stock/people', query), [site]);
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [filter, setFilter] = useState<'all' | 'attention' | 'nolink'>('all');
  const [ticket, setTicket] = useState<string | null>(null);
  const openKey = params.get('person');
  const setOpenKey = (k: string | null) => { const n = new URLSearchParams(params); if (k) n.set('person', k); else n.delete('person'); setParams(n, { replace: true }); };
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data ?? []).filter((p) => (filter === 'all' || (filter === 'attention' ? p.account === 'disabled' || p.account === 'deleted' || p.lost > 0 : p.account === 'none'))
      && (!n || [p.name, p.username, ...p.tickets].some((v) => v.toLowerCase().includes(n))));
  }, [data, q, filter]);
  const count = (f: (p: StockPerson) => boolean) => (data ?? []).filter(f).length;
  const attention = count((p) => p.account === 'disabled' || p.account === 'deleted' || p.lost > 0);
  const csv = () => {
    const rows = [['Person', 'Anmeldename', 'Konto', 'Geräte', 'Transponder', 'Seit', 'Tickets'], ...list.map((p) => [p.name, p.username, ACCOUNT[p.account]?.label ?? '', String(p.devices), String(p.transponders + p.lost), p.since ? fmtDate(p.since) : '', p.tickets.join(' ')])];
    const blob = new Blob([`\uFEFF${rows.map((r) => r.map((v) => `"${v.replace(/"/g, '""')}"`).join(';')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'lager-personen.csv'; a.click(); URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <div className="kpi-row">
        <div className="kpi tone-primary"><Icon name="group" size={28} /><div><div className="value"><CountUp text={data?.length ?? '–'} /></div><div className="label">Personen mit Geräten</div></div></div>
        <button className={`kpi kpi-btn ${attention ? 'tone-error' : 'tone-success'}`} aria-pressed={filter === 'attention'} onClick={() => setFilter((f) => (f === 'attention' ? 'all' : 'attention'))}
          title="Konto gesperrt oder gelöscht, Transponder verloren"><Icon name="user_x" size={28} /><div><div className="value"><CountUp text={attention} /></div><div className="label">Rücknahme klären</div></div></button>
        <button className={`kpi kpi-btn ${count((p) => p.account === 'none') ? 'tone-warning' : 'tone-neutral'}`} aria-pressed={filter === 'nolink'} onClick={() => setFilter((f) => (f === 'nolink' ? 'all' : 'nolink'))}
          title="Nur als Name erfasst"><Icon name="link" size={28} /><div><div className="value"><CountUp text={count((p) => p.account === 'none')} /></div><div className="label">ohne Konto</div></div></button>
      </div>
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, Anmeldename, Ticket …" aria-label="Personen suchen" /></div>
        <Segmented label="Filter" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Alle' }, { value: 'attention', label: 'Rücknahme klären' }, { value: 'nolink', label: 'Ohne Konto' }]} />
        <span className="spacer" />
        <button className="btn outlined" disabled={!list.length} onClick={csv}><Icon name="download" size={18} /> CSV</button>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !list.length ? <EmptyState icon="group" title={data.length ? 'Keine Treffer' : 'Niemand hat gerade Geräte aus dem Lager'} /> : null}
      {list.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Person</th><th>Konto</th><th className="num">Geräte</th><th className="num">Transponder</th><th>Seit</th><th>Tickets</th></tr></thead>
            <Flip as="tbody" items=":scope > tr">
              {list.map((p) => (
                <tr key={p.key} className="clickable" tabIndex={0} onClick={() => setOpenKey(p.key)} onKeyDown={(e) => { if (e.key === 'Enter') setOpenKey(p.key); }}>
                  <td><strong>{p.name}</strong>{p.username ? <div className="body-s muted mono">{p.username}</div> : null}</td>
                  <td><AccountChip state={p.account} /></td>
                  <td className="num">{p.devices || <span className="muted">–</span>}</td>
                  <td className="num">{p.transponders + p.lost || <span className="muted">–</span>}{p.lost ? <span className="chip status tone-error">{p.lost} verloren</span> : null}</td>
                  <td className="nowrap">{p.since ? fmtDate(p.since) : '–'}</td>
                  <td><span className="row wrap">{p.tickets.slice(0, 3).map((t) => <TicketLink key={t} ticket={t} onOpen={setTicket} />)}{p.tickets.length > 3 ? <span className="body-s muted">+{p.tickets.length - 3}</span> : null}</span></td>
                </tr>
              ))}
            </Flip>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">Gruppiert nach Keycloak-Konto, ohne Konto nach Namen. Geräte, die nur unter einem Namen erfasst sind, lassen sich in der Person mit einem Konto verknüpfen. Zubehör (Mengenartikel) steht im Verlauf der Person.</p>
      <PersonDialog personKey={openKey} onClose={() => setOpenKey(null)} onChanged={reload} onTicket={setTicket} onKey={setOpenKey} />
      <TicketDialog ticket={ticket} onClose={() => setTicket(null)} onPerson={(k) => { setTicket(null); setOpenKey(k); }} />
    </>
  );
}
