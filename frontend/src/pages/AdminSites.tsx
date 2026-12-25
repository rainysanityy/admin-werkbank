/** Einstellungen → Dienststellen: Liste der Dienststellen und wer dazugehört (Vault, Lager und die ganze Werkbank). */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { SiteAdminData, SiteEntry, SitePerson, SiteView } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, ErrorBanner, ListSkeleton, useApi, useSaver } from '../components/ui';
import { useSites } from '../components/sites';
import { useAuth } from '../auth/AuthProvider';

function SiteDialog({ site, synced, onClose }: { site: SiteEntry | null; synced: boolean; onClose: (changed: boolean) => void }) {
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
      {!site ? <p className="body-m mt-0">Bekommt sofort ein eigenes Lager, einen eigenen Vault und eigene Listen für Server und Uptime.{synced ? ' Sie nutzt nur die Werkbank: Das Service-Portal kennt sie nicht, dort gibt es für sie keine Tickets. Soll sie auch Tickets bekommen, legen Sie sie im Portal an.' : ''}</p> : null}
      <div className="field"><label htmlFor="site-name">Name <span className="req">*</span></label>
        <input id="site-name" className="input" maxLength={60} value={name} autoFocus onChange={(e) => setName(e.target.value)} /></div>
      <label className="radio-row"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        <span>Aktiv<br /><span className="body-s muted">An einer inaktiven Dienststelle lässt sich nichts Neues ablegen, einbuchen oder übergeben. Vorhandenes bleibt.</span></span></label>
    </Dialog>
  );
}

/** Personen einer Dienststelle: Admins oder alle anderen Rollen, mit Auswahl zum Eintragen */
function People({ s, data, kind, editing, reload }: { s: SiteEntry; data: SiteAdminData; kind: 'admins' | 'members'; editing: boolean; reload: () => void }) {
  const { busy, error, save } = useSaver();
  const [pick, setPick] = useState('');
  const list = s[kind];
  const admins = kind === 'admins';
  // Admins können sich nicht selbst eintragen, außer die Dienststelle hat noch niemanden
  const free = (admins ? data.people : data.staff).filter((p) => !list.some((a) => a.sub === p.sub) && (!admins || p.sub !== data.me || !list.length));
  const remove = (p: SitePerson) => {
    if (!window.confirm(p.sub === data.me ? `Sich selbst bei ${s.name} austragen?\n\nSie sehen Vault und Lager dieser Dienststelle dann nicht mehr und können sich nicht selbst wieder eintragen.` : `${p.name} bei ${s.name} entfernen?`)) return;
    void save(() => api.del(`/api/sites/${s.id}/${kind}/${encodeURIComponent(p.sub)}`), 'Entfernt', reload);
  };
  return (
    <div className="stack gap-xs">
      <strong className="body-m">{admins ? 'Admins' : 'User-Help-Desk und andere Rollen'}</strong>
      {list.length ? (
        <div className="row wrap">
          {list.map((a) => (
            <span key={a.sub} className="chip tone-secondary site-admin">{a.name}{a.sub === data.me ? ' (Sie)' : ''}
              {editing ? <button type="button" disabled={busy} onClick={() => remove(a)} aria-label={`${a.name} entfernen`} title="Entfernen"><Icon name="close" size={14} /></button> : null}</span>
          ))}
        </div>
      ) : <span className="body-s muted">{admins ? 'Noch niemand.' : 'Noch niemand. Ohne Zuordnung sieht diese Rolle kein Lager.'}</span>}
      {editing && free.length ? (
        <div className="row wrap">
          <select className="select site-pick" aria-label={`${admins ? 'Admin' : 'Person'} für ${s.name} auswählen`} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{admins ? 'Admin auswählen …' : 'Person auswählen …'}</option>
            {free.map((p) => <option key={p.sub} value={p.sub}>{p.name} ({p.username})</option>)}</select>
          <button className="btn tonal" disabled={busy || !pick} onClick={() => void save(() => api.post(`/api/sites/${s.id}/${kind}`, { sub: pick }), 'Eingetragen', () => { setPick(''); reload(); })}><Icon name="add" size={20} /> Eintragen</button>
        </div>
      ) : null}
      <ErrorBanner error={error} />
    </div>
  );
}

/** Was an einer Dienststelle noch fehlt oder Aufmerksamkeit braucht */
function todos(s: SiteEntry): string[] {
  const t: string[] = [];
  if (!s.active) return t;
  if (!s.admins.length) t.push('Noch kein Admin eingetragen. Solange kann niemand etwas an diese Dienststelle übergeben.');
  if (s.see_all.length) t.push(`${s.see_all.join(', ')} ${s.see_all.length === 1 ? 'gehört' : 'gehören'} auch zur Haupt-Dienststelle und ${s.see_all.length === 1 ? 'sieht' : 'sehen'} deshalb die ganze Werkbank. Wer nur ${s.name} sehen soll, muss aus der Haupt-Dienststelle ausgetragen werden.`);
  if (!s.articles) t.push('Das Lager ist noch leer.');
  return t;
}

function Fact({ value, label, warn }: { value: number; label: string; warn?: boolean }) {
  return <div className={`site-fact${warn && value ? ' warn' : ''}`}><strong>{value}</strong><span>{label}</span></div>;
}

function ViewDialog({ p, data, onClose }: { p: SiteView; data: SiteAdminData; onClose: (changed: boolean) => void }) {
  const others = data.sites.filter((s) => !s.is_main);
  const [all, setAll] = useState(p.own === null);
  const [picked, setPicked] = useState<string[]>(p.own ?? p.sees);
  const { busy, error, save } = useSaver();
  const submit = () => save(() => api.put(`/api/sites/views/${encodeURIComponent(p.sub)}`, { all, sites: all ? [] : picked }), 'Sicht gespeichert', () => onClose(true));
  const names = (ids: string[]) => others.filter((s) => ids.includes(s.id)).map((s) => s.name).join(', ');
  return (
    <Dialog open title={`Was sieht ${p.name}?`} onClose={() => onClose(false)}
      actions={<><button className="btn text" onClick={() => onClose(false)}>Abbrechen</button>
        <button className="btn filled" disabled={busy} onClick={() => void submit()}><Icon name="check" size={20} /> Speichern</button></>}>
      <ErrorBanner error={error} />
      {p.portal ? <div className="banner tone-info"><Icon name="info" /><div>Im Service-Portal eingeschränkt auf: {names(p.portal) || 'keine andere Dienststelle'}. Mehr davon lässt sich nur im Portal freigeben. Dienststellen ohne Ticketsystem kennt das Portal nicht, die haken Sie hier an.</div></div> : null}
      <label className="radio-row"><input type="radio" name="view" checked={all} onChange={() => setAll(true)} />
        <span>{p.portal ? 'Wie im Portal eingestellt' : 'Alle Dienststellen'}<br /><span className="body-s muted">{p.portal ? 'Hier keine eigene Einschränkung.' : 'Auch solche, die später dazukommen.'}</span></span></label>
      <label className="radio-row"><input type="radio" name="view" checked={!all} onChange={() => setAll(false)} />
        <span>Nur ausgewählte<br /><span className="body-s muted">Neue Dienststellen erst, wenn Sie sie hier anhaken.</span></span></label>
      {!all ? (
        <fieldset className="stack gap-xs view-sites"><legend className="sr-only">Dienststellen</legend>
          {others.map((s) => {
            const own = p.assigned.includes(s.id);
            const closed = !own && s.portal && !!p.portal && !p.portal.includes(s.id);
            return (
              <label key={s.id} className="radio-row"><input type="checkbox" disabled={own || closed} checked={own || (!closed && picked.includes(s.id))}
                onChange={(e) => setPicked(e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id))} />
                <span>{s.name}{own ? <span className="body-s muted"> – dort eingetragen</span> : closed ? <span className="body-s muted"> – im Portal gesperrt</span> : null}</span></label>
            );
          })}
        </fieldset>
      ) : null}
      {p.admin && !all ? <p className="body-s muted mb-0">Nutzer, Rollen und Härtung betreffen alle Dienststellen. Mit eingeschränkter Sicht sind diese Seiten für {p.name} gesperrt.</p> : null}
    </Dialog>
  );
}

/** Wer von der Haupt-Dienststelle die anderen sieht */
function Views({ data, main, reload }: { data: SiteAdminData; main: string; reload: () => void }) {
  const [edit, setEdit] = useState<SiteView | null>(null);
  const others = data.sites.filter((s) => !s.is_main);
  if (!data.views.length || !others.length) return null;
  return (
    <section className="card outlined stack" aria-label="Wer sieht die anderen Dienststellen?">
      <div className="row wrap"><Icon name="eye" size={20} /><h2 className="title-m mt-0 mb-0">Wer sieht die anderen Dienststellen?</h2></div>
      <p className="body-m muted mt-0 mb-0">Wer zur Haupt-Dienststelle ({main}) gehört, sieht ohne Einschränkung alles. Ändern können Sie die Sicht der anderen, nicht Ihre eigene.
        {data.portalViews ? <> Was Sie <a href={data.portalViews} target="_blank" rel="noopener noreferrer">im Service-Portal</a> einschränken, gilt auch hier.</> : null}</p>
      <ul className="view-list">
        {data.views.map((p) => {
          const free = p.own === null && p.portal === null;
          const extra = others.filter((s) => p.assigned.includes(s.id) || p.sees.includes(s.id));
          return (
            <li key={p.sub}>
              <span className="grow"><strong>{p.name}</strong>{p.sub === data.me ? ' (Sie)' : ''}<span className="body-s muted"> · {p.admin ? 'Admin' : 'andere Rolle'}</span></span>
              <span className="row wrap">
                {free ? <span className="chip tone-success">alle Dienststellen</span>
                  : extra.length ? extra.map((s) => <span key={s.id} className="chip tone-secondary">{s.name}</span>) : <span className="chip tone-neutral">nur {main}</span>}
                {p.portal ? <span className="chip tone-neutral" title="Im Service-Portal eingeschränkt">Portal</span> : null}
              </span>
              <button className="btn text" disabled={p.sub === data.me} title={p.sub === data.me ? 'Die eigene Sicht ändert eine andere Admin-Person' : undefined}
                aria-label={`Sicht von ${p.name} ändern`} onClick={() => setEdit(p)}><Icon name="edit" size={20} /> Ändern</button>
            </li>
          );
        })}
      </ul>
      {edit ? <ViewDialog p={edit} data={data} onClose={(c) => { setEdit(null); if (c) reload(); }} /> : null}
    </section>
  );
}

function SiteCard({ s, data, reload, onEdit }: { s: SiteEntry; data: SiteAdminData; reload: () => void; onEdit: () => void }) {
  const navigate = useNavigate();
  const { setSite } = useSites('lager');
  const [people, setPeople] = useState(false);
  const may = data.main || (s.mine && !s.is_main);
  const open = todos(s);
  return (
    <section className="card outlined stack" aria-label={s.name}>
      <div className="row wrap"><Icon name="map_pin" size={20} /><h2 className="title-m mt-0 mb-0">{s.name}</h2>
        {s.is_main ? <span className="chip tone-primary" title="Sieht auch die anderen Dienststellen, wenn die Sicht nicht eingeschränkt ist">Haupt-Dienststelle</span> : null}
        {data.synced && !s.portal ? <span className="chip tone-secondary" title="Ohne Ticketsystem, das Service-Portal kennt sie nicht">nur Werkbank</span> : null}
        {!s.active ? <span className="chip tone-neutral">inaktiv</span> : null}</div>
      <div className="site-facts">
        <Fact value={s.hosts} label="Server" />
        <Fact value={s.down} label="Dienste gestört" warn />
        <Fact value={s.articles} label="Lagerartikel" />
        <Fact value={s.low} label="nachbestellen" warn />
        <Fact value={s.lent} label="Geräte ausgegeben" />
        <Fact value={s.items} label="Vault-Einträge" />
        <Fact value={s.expiring} label="Zertifikate laufen ab" warn />
        <Fact value={s.waiting} label="Übergaben warten" warn />
      </div>
      {open.length ? (
        <div className="banner tone-warning"><Icon name="warning" /><div>
          {open.length === 1 ? open[0] : <ul className="site-todos">{open.map((t) => <li key={t}>{t}</li>)}</ul>}</div></div>
      ) : null}
      <People s={s} data={data} kind="admins" editing={people} reload={reload} />
      <People s={s} data={data} kind="members" editing={people} reload={reload} />
      {people && s.admins.length && !s.mine ? <span className="body-s muted">In den Vault dieser Dienststelle sehen Sie nicht. Eintragen kann Sie nur eine andere Admin-Person.</span> : null}
      <div className="row wrap">
        {may ? <button className="btn tonal" aria-pressed={people} onClick={() => setPeople(!people)}><Icon name={people ? 'check' : 'users_group'} size={20} /> {people ? 'Fertig' : 'Personen ändern'}</button> : null}
        <button className="btn text" onClick={() => { setSite(s.id); navigate('/lager'); }}><Icon name="package" size={20} /> Lager öffnen</button>
        <button className="btn text" onClick={() => { setSite(s.id); navigate('/inventar'); }}><Icon name="dns" size={20} /> Server öffnen</button>
        {data.main && !s.portal ? <button className="btn text" onClick={onEdit}><Icon name="edit" size={20} /> Bearbeiten</button> : null}
      </div>
    </section>
  );
}

export function SitesAdmin() {
  const { data, error, reload: load } = useApi(() => api.get<SiteAdminData>('/api/sites'), []);
  const { refresh } = useAuth();
  const reload = () => { load(); refresh(); };
  const [editing, setEditing] = useState<SiteEntry | 'new' | null>(null);
  const main = data?.sites.find((s) => s.is_main)?.name ?? 'Die Haupt-Dienststelle';
  return (
    <div className="stack">
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0 grow">{!data || data.main
          ? <>Jede Dienststelle hat eigene Server, ein eigenes Lager und einen eigenen Vault. Wer zu {main} gehört, sieht die ganze Werkbank, wenn die Sicht unten nicht eingeschränkt ist, ändert Server, Uptime und Lager aber nur dort, wo er oder sie eingetragen ist. Alle anderen sehen nur ihre eigene Dienststelle. In den Vault sehen immer nur die Admins der jeweiligen Dienststelle.</>
          : <>Wer hier eingetragen ist, sieht Server, Uptime, Lager und (nur Admins) Vault Ihrer Dienststelle.</>}</p>
        {data?.main ? <button className="btn filled" onClick={() => setEditing('new')}><Icon name="add" size={20} /> Neue Dienststelle</button> : null}
      </div>
      {data?.synced && data.main ? <div className="banner tone-info"><Icon name="info" /><div>Dienststellen mit Ticketsystem kommen aus dem Service-Portal und werden dort benannt. Hier angelegte nutzen nur die Werkbank.</div></div> : null}
      <ErrorBanner error={error} />
      {!data && !error ? <ListSkeleton rows={2} /> : null}
      {data && !data.sites.length ? <div className="banner tone-warning"><Icon name="warning" /><div>Sie sind noch keiner Dienststelle zugeordnet. Eine Admin-Person der Haupt-Dienststelle trägt Sie ein.</div></div> : null}
      <div className="site-grid">{data?.sites.map((s) => <SiteCard key={s.id} s={s} data={data} reload={reload} onEdit={() => setEditing(s)} />)}</div>
      {data?.main ? <Views data={data} main={main} reload={reload} /> : null}
      {editing ? <SiteDialog site={editing === 'new' ? null : editing} synced={!!data?.synced} onClose={(c) => { setEditing(null); if (c) reload(); }} /> : null}
    </div>
  );
}
