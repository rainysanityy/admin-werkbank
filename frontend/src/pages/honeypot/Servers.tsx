/** Honeypot → Server: Wo ist die Honeypot-Datei aktiv, wo werden Anmeldeversuche gemeldet, was fehlt? */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { HoneytokenData } from '../../api/types';
import { Icon } from '../../components/Icon';
import { useSites } from '../../components/sites';
import { EmptyState, Segmented } from '../../components/ui';
import { fmtDateTime, fmtRelative } from '../../util/format';
import { fileState, loginsWatched } from './shared';

type Filter = 'all' | 'ok' | 'todo' | 'none';
export function Servers({ data }: { data: HoneytokenData }) {
  const { showSite } = useSites('server');
  const [filter, setFilter] = useState<Filter>('all');
  const rank = { todo: 0, ok: 1, off: 2, none: 3 };
  const all = data.servers.map((s) => ({ s, f: fileState(s) })).sort((a, b) => rank[a.f.key] - rank[b.f.key]);
  const n = (k: Filter) => all.filter((x) => k === 'all' || x.f.key === k || (k === 'none' && x.f.key === 'off')).length;
  const list = all.filter((x) => filter === 'all' || x.f.key === filter || (filter === 'none' && x.f.key === 'off'));
  return (
    <>
      <div className="row between wrap">
        <Segmented<Filter> value={filter} onChange={setFilter} label="Stand" options={[{ value: 'all', label: `Alle (${n('all')})` }, { value: 'todo', label: `Handlungsbedarf (${n('todo')})` },
          { value: 'ok', label: `Aktiv (${n('ok')})` }, { value: 'none', label: `Ohne Honeypot (${n('none')})` }]} />
        <p className="body-s muted mt-0 mb-0">Grundlage: letzte Meldung des Patch-Agenten und letzter Härtungsbericht.</p>
      </div>
      {!list.length ? <EmptyState icon="server" title="Keine Server in dieser Auswahl" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Server</th><th>Honeypot-Datei</th><th>Hinweis</th><th>Anmeldeversuche</th><th>Agent</th><th>Letzte Meldung</th><th>Treffer in 30 Tagen</th></tr></thead>
            <tbody>{list.map(({ s, f }) => (
              <tr key={s.host_id}>
                <td><Link to={`/inventar/server/${s.host_id}`} className="mono"><strong>{s.hostname}</strong></Link><div className="body-s muted mono">{s.ip}</div>{showSite ? <div className="body-s muted">{s.site_name}</div> : null}</td>
                <td><span className={`chip ${f.tone}`}><Icon name={f.key === 'ok' ? 'check' : f.key === 'todo' ? 'warning' : 'info'} size={16} /> {f.label}</span></td>
                <td className="body-s">{f.hint}</td>
                <td>{loginsWatched(s) ? <span className="chip tone-success"><Icon name="check" size={16} /> gemeldet</span> : <span className="chip tone-neutral">nicht gemeldet</span>}</td>
                <td className="mono">{s.agent_version || <span className="muted">–</span>}</td>
                <td className="nowrap">{s.last_seen_at ? <span title={fmtDateTime(s.last_seen_at)}>{fmtRelative(s.last_seen_at)}</span> : <span className="muted">–</span>}</td>
                <td className="nowrap">{s.hits30 ? <Link to={`/sicherheit/honeypot?host=${s.host_id}&status=all&tage=30`}>{s.hits30} Treffer</Link> : <span className="muted">keine</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
