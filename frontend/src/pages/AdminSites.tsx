/** Einstellungen → Dienststellen: Liste der Dienststellen und welche Admins ihren Vault sehen. */
import { useState } from 'react';
import { api } from '../api/client';
import type { SiteAdminData, SiteEntry } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, ErrorBanner, ListSkeleton, useApi, useSaver } from '../components/ui';

function SiteDialog({ site, onClose }: { site: SiteEntry | null; onClose: (changed: boolean) => void }) {
  const [name, setName] = useState(site?.name ?? '');
  const [active, setActive] = useState(site?.active ?? true);
  const { busy, error, save } = useSaver();
  const body = { name: name.trim(), active };
  const submit = () => save(() => (site ? api.put(`/api/sites/${site.id}`, body) : api.post('/api/sites', body)), 'Dienststelle gespeichert', () => onClose(true));
  return (
    <Dialog open title={site ? 'Dienststelle bearbeiten' : 'Neue Dienststelle'} onClose={() => onClose(false)}
      actions={<><button className="btn text" onClick={() => onClose(false)}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !name.trim()} onClick={() => void submit()}><Icon name="check" size={20} /> Speichern</button></>}>
      <ErrorBanner error={error} />
      <div className="field"><label htmlFor="site-name">Name <span className="req">*</span></label>
        <input id="site-name" className="input" maxLength={60} value={name} autoFocus onChange={(e) => setName(e.target.value)} /></div>
      <label className="radio-row"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        <span>Aktiv<br /><span className="body-s muted">An einer inaktiven Dienststelle lässt sich nichts Neues ablegen oder übergeben. Vorhandene Einträge bleiben.</span></span></label>
    </Dialog>
  );
}

function SiteCard({ s, data, reload, onEdit }: { s: SiteEntry; data: SiteAdminData; reload: () => void; onEdit: () => void }) {
  const { busy, error, save } = useSaver();
  const [pick, setPick] = useState('');
  const free = data.people.filter((p) => !s.admins.some((a) => a.sub === p.sub));
  // sich selbst eintragen geht nur, solange die Dienststelle niemanden hat
  const allowed = free.filter((p) => p.sub !== data.me || !s.admins.length);
  const remove = (sub: string, name: string) => {
    if (!window.confirm(sub === data.me ? `Sich selbst bei ${s.name} austragen?\n\nSie sehen den Vault dieser Dienststelle dann nicht mehr und können sich nicht selbst wieder eintragen.` : `${name} bei ${s.name} entfernen?`)) return;
    void save(() => api.del(`/api/sites/${s.id}/admins/${encodeURIComponent(sub)}`), 'Entfernt', reload);
  };
  return (
    <div className="card outlined stack">
      <div className="row between wrap">
        <div className="row wrap"><Icon name="map_pin" size={20} /><h2 className="title-m mt-0 mb-0">{s.name}</h2>
          {!s.active ? <span className="chip tone-neutral">inaktiv</span> : null}
          <span className="body-s muted">{s.items} {s.items === 1 ? 'Vault-Eintrag' : 'Vault-Einträge'}</span></div>
        {!data.synced ? <button className="btn text" onClick={onEdit}><Icon name="edit" size={18} /> Bearbeiten</button> : null}
      </div>
      {s.admins.length ? (
        <div className="row wrap">
          {s.admins.map((a) => (
            <span key={a.sub} className="chip tone-secondary site-admin">{a.name}{a.sub === data.me ? ' (Sie)' : ''}
              {s.mine ? <button type="button" disabled={busy} onClick={() => remove(a.sub, a.name)} aria-label={`${a.name} entfernen`} title="Entfernen"><Icon name="close" size={14} /></button> : null}</span>
          ))}
        </div>
      ) : <div className="banner tone-warning"><Icon name="warning" /><div>Noch keine Admins. Solange kann niemand etwas an diese Dienststelle übergeben.</div></div>}
      {allowed.length ? (
        <div className="row wrap">
          <select className="select site-pick" aria-label={`Admin für ${s.name} auswählen`} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Admin auswählen …</option>
            {allowed.map((p) => <option key={p.sub} value={p.sub}>{p.name} ({p.username})</option>)}</select>
          <button className="btn tonal" disabled={busy || !pick} onClick={() => void save(() => api.post(`/api/sites/${s.id}/admins`, { sub: pick }), 'Eingetragen', () => { setPick(''); reload(); })}><Icon name="add" size={20} /> Eintragen</button>
        </div>
      ) : null}
      {s.admins.length && !s.mine ? <span className="body-s muted">Eintragen lassen können Sie sich nur von einer anderen Admin-Person.</span> : null}
      <ErrorBanner error={error} />
    </div>
  );
}

export function SitesAdmin() {
  const { data, error, reload } = useApi(() => api.get<SiteAdminData>('/api/sites'), []);
  const [editing, setEditing] = useState<SiteEntry | 'new' | null>(null);
  return (
    <div className="stack">
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0 grow">Jeder Vault-Eintrag gehört zu einer Dienststelle, und nur deren Admins sehen ihn. Änderungen stehen im Protokoll und in der Glocke aller Admins.</p>
        {data && !data.synced ? <button className="btn filled" onClick={() => setEditing('new')}><Icon name="add" size={20} /> Neue Dienststelle</button> : null}
      </div>
      {data?.synced ? <div className="banner tone-info"><Icon name="info" /><div>Namen und neue Dienststellen kommen aus dem Service-Portal. Hier legen Sie nur fest, wer dazugehört.</div></div> : null}
      <ErrorBanner error={error} />
      {!data && !error ? <ListSkeleton rows={2} /> : null}
      {data?.sites.map((s) => <SiteCard key={s.id} s={s} data={data} reload={reload} onEdit={() => setEditing(s)} />)}
      {editing ? <SiteDialog site={editing === 'new' ? null : editing} onClose={(c) => { setEditing(null); if (c) reload(); }} /> : null}
    </div>
  );
}
