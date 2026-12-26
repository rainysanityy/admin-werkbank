/** Ein Treffer im Detail: was, wer, woher, Bewertung und das Umfeld (Anmeldungen, weitere Treffer). */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import type { HitResult, HoneytokenHit, HoneytokenHitDetail, LoginKind } from '../../api/types';
import { Icon } from '../../components/Icon';
import { useSites } from '../../components/sites';
import { Dialog, ErrorBanner, ListSkeleton, useApi, useSaver } from '../../components/ui';
import { fmtDateTime, fmtRelative } from '../../util/format';
import { RateFields } from './Hits';
import { HitState, KIND, syscallText } from './shared';

const LOGIN: Record<LoginKind, { label: string; tone: string }> = {
  ssh_ok: { label: 'SSH angemeldet', tone: 'tone-success' }, ssh_fail: { label: 'SSH fehlgeschlagen', tone: 'tone-error' }, sudo_fail: { label: 'sudo fehlgeschlagen', tone: 'tone-warning' },
};

export function HitDialog({ id, onOpen, onClose, onChanged, onException }: { id: string; onOpen: (id: string) => void; onClose: () => void; onChanged: () => void; onException: (h: HoneytokenHit, src: string | null) => void }) {
  const { canEdit } = useSites('server');
  const { data, error, loading, reload } = useApi(() => api.get<HoneytokenHitDetail>(`/api/security/decoys/hits/${id}`), [id]);
  const [result, setResult] = useState<HitResult | ''>('');
  const [note, setNote] = useState('');
  const saver = useSaver();
  const h = data?.hit.id === id ? data.hit : null;
  useEffect(() => { setResult(h?.ack_result ?? ''); setNote(h?.ack_note ?? ''); }, [h]);
  const edit = !!h && canEdit(h.site_id) && !h.suppressed_by;
  const done = () => { reload(); onChanged(); };
  const rate = () => void saver.save(() => api.post('/api/security/decoys/hits/ack', { ids: [id], result, note: note.trim().replace(/\s+/g, ' ') }), 'Bewertung gespeichert', () => { onChanged(); onClose(); });
  const reopen = () => void saver.save(() => api.post('/api/security/decoys/hits/reopen', { ids: [id] }), 'Treffer wieder geöffnet', done);
  return (
    <Dialog open wide title="Honeypot-Treffer" onClose={onClose} actions={<>
      {h && h.kind !== 'vault' && !h.suppressed_by && canEdit(h.site_id) ? <button className="btn text" onClick={() => onException(h, h.src_ip)}><Icon name="user_check" size={20} /> Ausnahme anlegen</button> : null}
      {edit && h.acknowledged_at ? <button className="btn text" disabled={saver.busy} onClick={reopen}><Icon name="undo" size={20} /> Wieder öffnen</button> : null}
      <span className="ret-spacer" />
      <button className="btn text" onClick={onClose}>Schließen</button>
      {edit ? <button className="btn filled" disabled={!result || saver.busy} onClick={rate}>Bewertung speichern</button> : null}
    </>}>
      <ErrorBanner error={error ?? saver.error} />
      {!h || !data ? (loading ? <ListSkeleton rows={4} /> : null) : (
        <>
          <div className="row gap-sm wrap"><HitState h={h} /><span className="chip tone-neutral"><Icon name={KIND[h.kind].icon} size={16} /> {KIND[h.kind].label}</span>
            {h.acknowledged_by ? <span className="body-s muted">bewertet von {h.acknowledged_by}, {fmtDateTime(h.acknowledged_at)}</span> : null}</div>
          <div className="hp-detail">
            <dl className="kv">
              <dt>Zeitpunkt</dt><dd>{fmtDateTime(h.at)} <span className="muted">({fmtRelative(h.at)})</span></dd>
              <dt>In der Werkbank seit</dt><dd>{h.received_at ? fmtDateTime(h.received_at) : '–'}</dd>
              <dt>Server</dt><dd className="mono">{h.host_id ? <Link to={`/inventar/server/${h.host_id}`}>{h.hostname}</Link> : h.hostname || 'Werkbank'}</dd>
              <dt>{h.kind === 'ssh_user' ? 'Versuchtes Konto' : h.kind === 'vault' ? 'Person' : 'Angemeldetes Konto'}</dt><dd className="mono">{h.actor || '–'}</dd>
              <dt>Quell-IP</dt><dd>{h.src_ip ? <span className="mono">{h.src_ip}</span>
                : data.session?.src_ip ? <><span className="mono">{data.session.src_ip}</span> <span className="muted">vermutlich: letzte SSH-Anmeldung von {data.session.username} davor, {fmtDateTime(data.session.at)}</span></>
                  : <span className="muted">nicht bekannt, keine passende SSH-Anmeldung in den 24 Stunden davor</span>}</dd>
            </dl>
            <dl className="kv">
              {h.file ? <>
                <dt>Datei</dt><dd className="mono">{h.file.path}</dd>
                <dt>Programm</dt><dd className="mono">{h.file.program || 'unbekannt'}</dd>
                <dt>Ausgeführt als</dt><dd className="mono">{h.file.run_as}</dd>
                <dt>Systemaufruf</dt><dd className="mono">{syscallText(h.file.syscall)}</dd>
              </> : <>
                <dt>Vorgang</dt><dd>{h.detail}</dd>
                <dt>Honeypot</dt><dd>{h.token_label ?? <span className="muted">inzwischen entfernt</span>}</dd>
              </>}
              {h.suppressed_by ? <><dt>Ausnahme</dt><dd>{h.suppressed_by}</dd></> : null}
            </dl>
          </div>
          {edit ? <section className="stack hp-section" aria-label="Bewertung"><h3 className="title-s mt-0 mb-0">Bewertung</h3><RateFields {...{ result, setResult, note, setNote }} /></section>
            : h.ack_note ? <p className="mt-0 mb-0">{h.ack_note}</p> : null}
          <section className="stack hp-section"><h3 className="title-s mt-0 mb-0">Anmeldungen im Umfeld</h3>
            <p className="body-s muted mt-0 mb-0">Eine Stunde davor und danach auf diesem Server{h.src_ip ? ', dazu 24 Stunden davor und danach von derselben Adresse auf allen Servern' : ''}.</p>
            {data.logins.length ? <div className="table-wrap"><table className="data"><thead><tr><th>Zeitpunkt</th><th>Server</th><th>Art</th><th>Konto</th><th>Quelle</th></tr></thead>
              <tbody>{data.logins.map((l) => <tr key={l.id}><td className="nowrap">{fmtDateTime(l.at)}</td><td className="mono">{l.hostname}</td><td><span className={`chip ${LOGIN[l.kind].tone}`}>{LOGIN[l.kind].label}</span></td>
                <td className="mono">{l.username || '–'}</td><td className="mono">{l.src_ip ?? 'lokal'}</td></tr>)}</tbody></table></div> : <p className="muted mt-0 mb-0">Keine gemeldet.</p>}
          </section>
          <section className="stack hp-section"><h3 className="title-s mt-0 mb-0">Verwandte Treffer</h3>
            <p className="body-s muted mt-0 mb-0">30 Tage davor und danach: gleicher Server, gleiche Adresse oder gleiches Konto.</p>
            {data.related.length ? <div className="table-wrap"><table className="data"><thead><tr><th>Zeitpunkt</th><th>Honeypot</th><th>Server</th><th>Konto</th><th>Quelle</th><th>Stand</th></tr></thead>
              <tbody>{data.related.map((x) => <tr key={x.id}><td className="nowrap"><button className="link-btn" onClick={() => onOpen(x.id)}>{fmtDateTime(x.at)}</button></td><td>{KIND[x.kind].label}</td><td className="mono">{x.hostname || 'Werkbank'}</td>
                <td className="mono">{x.actor || '–'}</td><td className="mono">{x.src_ip ?? '–'}</td><td><HitState h={x} /></td></tr>)}</tbody></table></div> : <p className="muted mt-0 mb-0">Keine.</p>}
          </section>
        </>
      )}
    </Dialog>
  );
}
