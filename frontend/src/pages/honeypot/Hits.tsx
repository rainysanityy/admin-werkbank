/** Honeypot → Treffer: Filter, Verlauf, Häufungen, Liste mit Sammelbewertung und CSV. Ein Treffer öffnet sich mit seinem Umfeld (HitDialog). */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, saveBlob } from '../../api/client';
import type { HitResult, HoneypotKind, HoneytokenData, HoneytokenHit, HoneytokenHits } from '../../api/types';
import { Icon } from '../../components/Icon';
import { useSites } from '../../components/sites';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, Pagination, Segmented, useApi, useSaver, useSnackbar } from '../../components/ui';
import { fmtDateTime, fmtRelative } from '../../util/format';
import { HitsChart, TopList } from './HitsChart';
import { HitState, isoDay, KIND, KINDS, RESULT } from './shared';

type Status = 'open' | 'done' | 'incident' | 'excepted' | 'all';
const DAYS = 90;

function csv(hits: HoneytokenHit[]): string {
  const q = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['Zeitpunkt', 'Gemeldet', 'Art', 'Honeypot', 'Server', 'Konto', 'Quell-IP', 'Vorgang', 'Programm', 'Stand', 'Notiz', 'Bewertet von', 'Bewertet am'];
  const rows = hits.map((h) => [fmtDateTime(h.at), h.received_at ? fmtDateTime(h.received_at) : '', KIND[h.kind].label, h.token_label ?? h.file?.path ?? '', h.hostname || 'Werkbank', h.actor, h.src_ip ?? '', h.detail, h.file?.program ?? '',
    h.suppressed_by ? 'Ausnahme' : !h.acknowledged_at ? 'offen' : h.ack_result ? RESULT[h.ack_result].label : 'Erledigt', h.suppressed_by ?? h.ack_note, h.acknowledged_by ?? '', h.acknowledged_at ? fmtDateTime(h.acknowledged_at) : '']);
  return '\ufeff' + [head, ...rows].map((r) => r.map(q).join(';')).join('\r\n') + '\r\n';
}

export function Hits({ data, onOpen, version, onChanged }: { data: HoneytokenData; onOpen: (id: string) => void; version: number; onChanged: () => void }) {
  const [params, setParams] = useSearchParams();
  const { query, site, showSite, canEdit } = useSites('server');
  const snack = useSnackbar();
  const get = (k: string) => params.get(k) ?? '';
  const status = (get('status') || 'open') as Status;
  const kind = get('art') as HoneypotKind | '';
  const host = get('host'), token = get('koeder'), q = get('q');
  const days = Number(get('tage')) || DAYS;
  const page = Number(get('seite')) || 1;
  const set = (o: Record<string, string>) => {
    const p = new URLSearchParams(params);
    if (!('seite' in o)) p.delete('seite');
    for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); else p.delete(k);
    setParams(p, { replace: true });
  };
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  const filter = { ...query, status, kind: kind || undefined, host: host || undefined, token: token || undefined, q: q || undefined, days };
  const list = useApi(() => api.get<HoneytokenHits>('/api/security/decoys/hits', { ...filter, page }), [status, kind, host, token, q, days, page, site, version]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [rating, setRating] = useState(false);
  useEffect(() => setPicked(new Set()), [status, kind, host, token, q, days, page, version]);
  const d = list.data;
  const pickable = (d?.hits ?? []).filter((h) => !h.suppressed_by && canEdit(h.site_id));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const exportCsv = async () => {
    try {
      const all = await api.get<HoneytokenHits>('/api/security/decoys/hits', { ...filter, page: 1, page_size: 5000 });
      saveBlob(new Blob([csv(all.hits)], { type: 'text/csv;charset=utf-8' }), `Honeypot-Treffer_${isoDay(new Date())}.csv`);
      if (all.total > all.hits.length) snack(`Nur die neuesten ${all.hits.length} von ${all.total} Treffern exportiert. Zeitraum verkleinern.`, true);
    } catch (e) { snack(e instanceof Error ? e.message : 'Fehler', true); }
  };
  const hostsWithHits = data.servers.filter((s) => s.hits30 || s.last_hit || s.host_id === host);
  const tokenOf = data.tokens.find((t) => t.id === token);
  const older = status === 'open' && !kind && !host && !token && !q && d ? data.open - d.total : 0;
  const filtered = !!(kind || host || token || q);
  return (
    <>
      <div className="wb-toolbar">
        <select className="select" value={days} onChange={(e) => set({ tage: e.target.value === String(DAYS) ? '' : e.target.value })} aria-label="Zeitraum">
          {[1, 7, 30, 90, 365].map((n) => <option key={n} value={n}>{n === 1 ? 'Letzte 24 h' : `Letzte ${n} Tage`}</option>)}
          <option value={3650}>Alles</option>
        </select>
        <Segmented<Status> value={status} onChange={(v) => set({ status: v === 'open' ? '' : v })} label="Stand" options={[{ value: 'open', label: 'Offen' }, { value: 'done', label: 'Bewertet' },
          { value: 'incident', label: 'Vorfälle' }, { value: 'excepted', label: 'Ausnahmen' }, { value: 'all', label: 'Alle' }]} />
        <select className="select" value={kind} onChange={(e) => set({ art: e.target.value })} aria-label="Art">
          <option value="">Alle Arten</option>{KINDS.map((k) => <option key={k} value={k}>{KIND[k].label}</option>)}
        </select>
        <select className="select" value={host} onChange={(e) => set({ host: e.target.value })} aria-label="Server">
          <option value="">Alle Server</option>{hostsWithHits.map((s) => <option key={s.host_id} value={s.host_id}>{s.hostname}</option>)}
        </select>
        <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); set({ q: text.trim() }); }}><Icon name="search" />
          <input className="input" type="search" value={text} placeholder="Server, Konto, IP, Programm, Notiz" aria-label="Treffer durchsuchen"
            onChange={(e) => { setText(e.target.value); if (!e.target.value) set({ q: '' }); }} onBlur={() => { if (text.trim() !== q) set({ q: text.trim() }); }} /></form>
        <button className="btn outlined" disabled={!d?.total} onClick={() => void exportCsv()}><Icon name="download" size={20} /> CSV</button>
      </div>
      {tokenOf ? <div className="row gap-sm"><span className="chip tone-primary">Honeypot: {tokenOf.username ?? tokenOf.vault_name}</span><button className="btn text small" onClick={() => set({ koeder: '' })}><Icon name="close" size={18} /> Filter aufheben</button></div> : null}
      <ErrorBanner error={list.error} />
      {!d ? (list.loading ? <ListSkeleton rows={5} /> : null) : (
        <>
          {older > 0 ? <div className="banner tone-warning"><Icon name="warning" /><div>{older === 1 ? 'Ein offener Treffer ist' : `${older} offene Treffer sind`} älter als der gewählte Zeitraum. <button className="link-btn" onClick={() => set({ tage: '3650' })}>Alle zeigen</button></div></div> : null}
          {d.total ? (
            <div className="hp-overview">
              <HitsChart data={d} />
              <TopList title="Häufigste Quellen" items={d.top.ips} empty="Keine Quell-IP. Zugriffe auf die Honeypot-Datei haben keine." onPick={(v) => set({ q: v })} />
              <TopList title="Betroffene Server" items={d.top.hosts} empty="Nur in der Werkbank selbst." onPick={(v) => set({ q: v })} />
              <TopList title="Verwendete Konten" items={d.top.actors} empty="Kein Konto gemeldet." onPick={(v) => set({ q: v })} />
            </div>
          ) : null}
          {picked.size ? (
            <div className="banner tone-primary hp-bulk" role="status"><strong>{picked.size} ausgewählt</strong>
              <button className="btn filled small" onClick={() => setRating(true)}><Icon name="check" size={18} /> Bewerten</button>
              <button className="btn text small" onClick={() => setPicked(new Set())}>Auswahl aufheben</button></div>
          ) : null}
          {!d.hits.length ? (
            <EmptyState icon="shield_check" title={filtered ? 'Keine Treffer für diese Auswahl' : status === 'open' ? 'Keine offenen Alarme' : 'Keine Treffer in diesem Zeitraum'}>
              <p className="muted">{status === 'excepted' ? 'Hier stehen Zugriffe, für die eine Ausnahme gilt. Sie lösen keinen Alarm aus.' : 'Hier erscheint jede Benutzung eines Honeypots. Zum Testen auf einem Server die Honeypot-Datei mit sudo cat lesen, der Treffer kommt mit dem nächsten Lauf des Agenten.'}</p></EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="data hp-table">
                <thead><tr>
                  <th><input type="checkbox" aria-label="Alle auf dieser Seite auswählen" disabled={!pickable.length} checked={!!pickable.length && pickable.every((h) => picked.has(h.id))}
                    onChange={(e) => setPicked(e.target.checked ? new Set(pickable.map((h) => h.id)) : new Set())} /></th>
                  <th>Zeitpunkt</th><th>Honeypot</th><th>Server</th><th>Konto</th><th>Vorgang</th><th>Quelle</th><th>Stand</th><th>Notiz</th><th><span className="sr-only">Details</span></th></tr></thead>
                <tbody>{d.hits.map((h) => (
                  <tr key={h.id} className="clickable" onClick={(e) => { if (!(e.target as HTMLElement).closest('input,button,a,label')) onOpen(h.id); }}>
                    <td>{pickable.includes(h) ? <input type="checkbox" aria-label={`Treffer vom ${fmtDateTime(h.at)} auswählen`} checked={picked.has(h.id)} onChange={() => toggle(h.id)} /> : null}</td>
                    <td className="nowrap">{fmtDateTime(h.at)}<div className="body-s muted">{fmtRelative(h.at)}</div></td>
                    <td><span className="chip tone-neutral"><Icon name={KIND[h.kind].icon} size={16} /> {KIND[h.kind].label}</span>
                      {h.kind === 'vault' && h.token_label ? <div className="body-s">{h.token_label}</div> : null}</td>
                    <td className="mono">{h.hostname || <span className="muted">Werkbank</span>}{showSite ? <div className="body-s muted">{h.site_name}</div> : null}</td>
                    <td className="mono">{h.actor || '–'}</td>
                    <td className="body-s">{h.file ? <><span className="mono">{h.file.program || 'unbekanntes Programm'}</span><div className="muted">{h.file.path}, als {h.file.run_as}</div></> : h.detail}</td>
                    <td className="mono">{h.src_ip ?? <span className="muted">–</span>}</td>
                    <td className="nowrap"><HitState h={h} />{h.acknowledged_by ? <div className="body-s muted">{h.acknowledged_by}, {fmtRelative(h.acknowledged_at)}</div> : null}</td>
                    <td className="body-s hp-note">{h.suppressed_by ?? h.ack_note}</td>
                    <td className="actions"><button className="btn text small" onClick={() => onOpen(h.id)}>Details</button></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <Pagination page={d.page} pageSize={d.page_size} total={d.total} onPage={(p) => set({ seite: p > 1 ? String(p) : '' })} />
        </>
      )}
      {rating ? <RateDialog ids={[...picked]} onClose={() => setRating(false)} onDone={() => { setRating(false); onChanged(); }} /> : null}
    </>
  );
}

export function RateFields({ result, setResult, note, setNote }: { result: HitResult | ''; setResult: (r: HitResult) => void; note: string; setNote: (s: string) => void }) {
  return (
    <>
      <fieldset className="hp-results"><legend className="sr-only">Ergebnis</legend>{(Object.keys(RESULT) as HitResult[]).map((r) => (
        <label key={r} className={result === r ? 'is-on' : ''}><input type="radio" name="hp-result" checked={result === r} onChange={() => setResult(r)} />
          <span><strong>{RESULT[r].label}</strong><span className="body-s muted">{RESULT[r].hint}</span></span></label>
      ))}</fieldset>
      <div className="field"><label htmlFor="hp-note">Notiz (was war es, was wurde getan)</label>
        <textarea id="hp-note" className="textarea" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></div>
    </>
  );
}

function RateDialog({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const [result, setResult] = useState<HitResult | ''>('');
  const [note, setNote] = useState('');
  const { busy, error, save } = useSaver();
  return (
    <Dialog open title={ids.length === 1 ? 'Treffer bewerten' : `${ids.length} Treffer bewerten`} onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={!result || busy} onClick={() => void save(() => api.post('/api/security/decoys/hits/ack', { ids, result, note: note.trim().replace(/\s+/g, ' ') }), 'Bewertung gespeichert', onDone)}>Speichern</button></>}>
      <ErrorBanner error={error} />
      <RateFields {...{ result, setResult, note, setNote }} />
    </Dialog>
  );
}
