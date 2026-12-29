import { useAuth } from '../auth/AuthProvider';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { HostItem, Subnet } from '../api/types';
import { Meter } from '../components/charts';
import { Icon } from '../components/Icon';
import { Flip } from '../motion';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, StatusDot, useApi, useSaver, useSnackbar, ReadOnlyNote } from '../components/ui';
import { ENV_LABEL, HOST_KIND_LABEL } from '../util/format';
import { RelatedTasks } from '../components/RelatedTasks';
import { defaultTarget, SitePicker, SiteRequired, SiteSelect, useSites, useSitesOn } from '../components/sites';

// xterm.js nur laden, wenn das SSH-Terminal wirklich gebraucht wird
const SshConnectDialog = lazy(() => import('./Ssh').then((m) => ({ default: m.SshConnectDialog })));
// guacamole-common-js nur laden, wenn RDP gebraucht wird
const RdpConnectDialog = lazy(() => import('./Rdp').then((m) => ({ default: m.RdpConnectDialog })));

type HostInput = Omit<HostItem, 'id' | 'site_name' | 'subnet_name' | 'vlan' | 'monitor_status' | 'updated_by' | 'updated_at'>;
const EMPTY_HOST: HostInput = { hostname: '', ip: '', mac: null, kind: 'server', environment: 'prod', os: '', purpose: '', location: '', responsible: '', tags: [], notes: '' };
type SubnetInput = Omit<Subnet, 'id' | 'site_name' | 'used' | 'size' | 'updated_by' | 'updated_at'>;
const EMPTY_SUBNET: SubnetInput = { cidr: '', name: '', vlan: null, gateway: null, dns_servers: '', location: '', notes: '' };

export function HostForm({ open, host, presetIp, presetSite, onClose, onSaved, onDeleted }: { open: boolean; host?: HostItem | null; presetIp?: string; presetSite?: string; onClose: () => void; onSaved: () => void; onDeleted?: () => void }) {
  const onProfile = useLocation().pathname.startsWith('/inventar/server/');
  const sites = useSites('server');
  const canEdit = host ? sites.canEdit(host.site_id) : sites.canCreate || !!presetSite;
  const { me } = useAuth();
  const admin = me.role === 'admin';
  const [ssh, setSsh] = useState(false);
  const [rdp, setRdp] = useState(false);
  const [h, setH] = useState<HostInput>(EMPTY_HOST);
  const [tags, setTags] = useState('');
  const { busy, error, save, setError } = useSaver();
  const snack = useSnackbar();
  useEffect(() => {
    if (!open) return;
    const base = host ? { ...EMPTY_HOST, ...host } : { ...EMPTY_HOST, ip: presetIp ?? '', site_id: presetSite ?? defaultTarget(sites) };
    setH(base); setTags(base.tags.join(', ')); setError(null);
  }, [open, host, presetIp, setError]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof HostInput>(k: K, v: HostInput[K]) => setH((x) => ({ ...x, [k]: v }));
  const submit = () => save(async () => {
    const body = { ...h, mac: h.mac || null, tags: tags.split(',').map((t) => t.trim()).filter(Boolean) };
    if (host) await api.put(`/api/hosts/${host.id}`, body); else await api.post('/api/hosts', body);
    onSaved();
  }, host ? 'Eintrag gespeichert' : 'Server angelegt');
  const remove = async () => {
    if (!host || !window.confirm(`${host.hostname} (${host.ip}) wirklich löschen?`)) return;
    await api.del(`/api/hosts/${host.id}`); snack('Eintrag gelöscht'); (onDeleted ?? onSaved)();
  };
  return (
    <Dialog open={open} title={host ? host.hostname : 'Server hinzufügen'} onClose={onClose}
      actions={<>
        {host && canEdit ? <button className="btn text" onClick={() => void remove()}><Icon name="delete" size={20} /> Löschen</button> : null}
        <span className="grow" />
        <button className="btn text" onClick={onClose}>{canEdit ? 'Abbrechen' : 'Schließen'}</button>
        {canEdit ? <button className="btn filled" disabled={busy || !h.hostname || !h.ip} onClick={() => void submit()}>Speichern</button> : null}
      </>}>
      {canEdit ? null : <ReadOnlyNote />}
      <ErrorBanner error={error} />
      {host ? (
        <div className="row wrap">
          {admin && /windows/i.test(host.os) ? <button type="button" className="btn filled" onClick={() => setRdp(true)}><Icon name="desktop" size={20} /> Remotedesktop</button> : null}
          {admin ? <button type="button" className={`btn ${/windows/i.test(host.os) ? 'outlined' : 'filled'}`} onClick={() => setSsh(true)}><Icon name="terminal" size={20} /> SSH-Terminal</button> : null}
          {admin && !/windows/i.test(host.os) ? <button type="button" className="btn outlined" onClick={() => setRdp(true)}><Icon name="desktop" size={20} /> RDP</button> : null}
          {onProfile ? null : <Link className="btn outlined" to={`/inventar/server/${host.id}`}><Icon name="file_text" size={20} /> Steckbrief</Link>}
          {admin ? <Link className="btn outlined" to={`/sicherheit/patches?host=${host.id}`}><Icon name="shield" size={20} /> Patch-Stand</Link> : null}
        </div>
      ) : null}
      <div className="form-grid two">
        {canEdit && (!host || h.site_id) && !presetSite ? <SiteSelect page="server" id="h-site" value={h.site_id ?? ''} onChange={(v) => set('site_id', v)} /> : null}
        <div className="field"><label htmlFor="h-name">Hostname <span className="req">*</span></label>
          <input id="h-name" className="input mono" value={h.hostname} onChange={(e) => set('hostname', e.target.value)} placeholder="srv-app01" /></div>
        <div className="field"><label htmlFor="h-ip">Statische IP <span className="req">*</span></label>
          <input id="h-ip" className="input mono" value={h.ip} onChange={(e) => set('ip', e.target.value)} placeholder="10.20.30.11" /></div>
        <div className="field"><label htmlFor="h-mac">MAC-Adresse</label>
          <input id="h-mac" className="input mono" value={h.mac ?? ''} onChange={(e) => set('mac', e.target.value)} placeholder="aa:bb:cc:dd:ee:ff" /></div>
        <div className="field"><label htmlFor="h-kind">Typ</label>
          <select id="h-kind" className="select" value={h.kind} onChange={(e) => set('kind', e.target.value)}>
            {Object.entries(HOST_KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label htmlFor="h-env">Umgebung</label>
          <select id="h-env" className="select" value={h.environment} onChange={(e) => set('environment', e.target.value)}>
            {Object.entries(ENV_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label htmlFor="h-os">Betriebssystem</label>
          <input id="h-os" className="input" value={h.os} onChange={(e) => set('os', e.target.value)} placeholder="AlmaLinux 10" /></div>
        <div className="field"><label htmlFor="h-loc">Ort / Rack</label>
          <input id="h-loc" className="input" value={h.location} onChange={(e) => set('location', e.target.value)} placeholder="RZ 1, Rack B4" /></div>
        <div className="field"><label htmlFor="h-resp">Verantwortlich</label>
          <input id="h-resp" className="input" value={h.responsible} onChange={(e) => set('responsible', e.target.value)} /></div>
      </div>
      {host && h.site_id !== host.site_id ? <p className="body-s muted mt-0 mb-0">Beim Speichern wechselt der Server samt seinen Monitoren die Dienststelle. Vault-Einträge bleiben, wo sie sind.</p> : null}
      <div className="field"><label htmlFor="h-purpose">Zweck</label>
        <input id="h-purpose" className="input" value={h.purpose} onChange={(e) => set('purpose', e.target.value)} placeholder="z. B. Datenbank für das Service-Portal" /></div>
      <div className="field"><label htmlFor="h-tags">Schlagwörter (mit Komma getrennt)</label>
        <input id="h-tags" className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="docker, backup" /></div>
      <div className="field"><label htmlFor="h-notes">Notizen</label>
        <textarea id="h-notes" className="textarea" value={h.notes} onChange={(e) => set('notes', e.target.value)} /></div>
      {host ? <RelatedTasks host={host.id} compact /> : null}
      {host && ssh ? <Suspense fallback={null}><SshConnectDialog host={host} open={ssh} onClose={() => setSsh(false)} /></Suspense> : null}
      {host && rdp ? <Suspense fallback={null}><RdpConnectDialog host={host} open={rdp} onClose={() => setRdp(false)} /></Suspense> : null}
    </Dialog>
  );
}

export function SubnetForm({ open, subnet, onClose, onSaved }: { open: boolean; subnet?: Subnet | null; onClose: () => void; onSaved: () => void }) {
  const sites = useSites('server');
  const canEdit = subnet ? sites.canEdit(subnet.site_id) : sites.canCreate;
  const [s, setS] = useState<SubnetInput>(EMPTY_SUBNET);
  const [moveHosts, setMoveHosts] = useState(true);
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { if (open) { setS(subnet ? { ...EMPTY_SUBNET, ...subnet } : { ...EMPTY_SUBNET, site_id: defaultTarget(sites) }); setMoveHosts(true); setError(null); } }, [open, subnet, setError]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof SubnetInput>(k: K, v: SubnetInput[K]) => setS((x) => ({ ...x, [k]: v }));
  const submit = () => save(async () => {
    const body = { ...s, gateway: s.gateway || null, move_hosts: moveHosts };
    if (subnet) await api.put(`/api/subnets/${subnet.id}`, body); else await api.post('/api/subnets', body);
    onSaved();
  }, 'Netz gespeichert');
  return (
    <Dialog open={open} title={subnet ? `Netz ${subnet.cidr}` : 'Netz hinzufügen'} onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>{canEdit ? 'Abbrechen' : 'Schließen'}</button>
        {canEdit ? <button className="btn filled" disabled={busy || !s.cidr || !s.name} onClick={() => void submit()}>Speichern</button> : null}</>}>
      <ErrorBanner error={error} />
      <div className="form-grid two">
        {canEdit ? <SiteSelect page="server" id="s-site" value={s.site_id ?? ''} onChange={(v) => set('site_id', v)} /> : null}
        <div className="field"><label htmlFor="s-cidr">Netz (CIDR) <span className="req">*</span></label>
          <input id="s-cidr" className="input mono" value={s.cidr} onChange={(e) => set('cidr', e.target.value)} placeholder="10.20.30.0/24" /></div>
        <div className="field"><label htmlFor="s-name">Bezeichnung <span className="req">*</span></label>
          <input id="s-name" className="input" value={s.name} onChange={(e) => set('name', e.target.value)} placeholder="Servernetz RZ 1" /></div>
        <div className="field"><label htmlFor="s-vlan">VLAN</label>
          <input id="s-vlan" className="input" type="number" min={1} max={4094} value={s.vlan ?? ''} onChange={(e) => set('vlan', e.target.value ? Number(e.target.value) : null)} /></div>
        <div className="field"><label htmlFor="s-gw">Gateway</label>
          <input id="s-gw" className="input mono" value={s.gateway ?? ''} onChange={(e) => set('gateway', e.target.value)} placeholder="10.20.30.1" /></div>
        <div className="field"><label htmlFor="s-dns">DNS-Server</label>
          <input id="s-dns" className="input mono" value={s.dns_servers} onChange={(e) => set('dns_servers', e.target.value)} /></div>
        <div className="field"><label htmlFor="s-loc">Ort</label>
          <input id="s-loc" className="input" value={s.location} onChange={(e) => set('location', e.target.value)} /></div>
      </div>
      {subnet && s.site_id !== subnet.site_id ? <label className="checkbox"><input type="checkbox" className="switch" checked={moveHosts} onChange={(e) => setMoveHosts(e.target.checked)} /> Server dieses Netzes samt Monitoren mitnehmen</label> : null}
      <div className="field"><label htmlFor="s-notes">Notizen</label>
        <textarea id="s-notes" className="textarea" value={s.notes} onChange={(e) => set('notes', e.target.value)} /></div>
    </Dialog>
  );
}

/** Servertabelle – gleiche Spalten in der Serverliste und in der Netz-Übersicht. */
function HostTable({ hosts, onEdit, showNet = true }: { hosts: HostItem[]; onEdit: (h: HostItem) => void; showNet?: boolean }) {
  const { showSite } = useSites('server');
  const site = showSite && showNet;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th><span className="sr-only">Status</span></th><th>Hostname</th>{site ? <th>Dienststelle</th> : null}<th>IP-Adresse</th>{showNet ? <th>Netz / VLAN</th> : null}<th>Typ</th><th>Umgebung</th><th>Betriebssystem</th><th>Zweck</th><th>Verantwortlich</th></tr></thead>
        <Flip as="tbody" items=":scope > tr">
          {hosts.map((h) => (
            <tr key={h.id} className="clickable" onClick={() => onEdit(h)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onEdit(h); }}>
              <td>{h.monitor_status ? <StatusDot status={h.monitor_status} /> : null}</td>
              <td className="mono"><strong>{h.hostname}</strong></td>
              {site ? <td>{h.site_name}</td> : null}
              <td className="mono">{h.ip}</td>
              {showNet ? <td>{h.subnet_name ?? <span className="muted">–</span>}{h.vlan ? <span className="muted"> · VLAN {h.vlan}</span> : null}</td> : null}
              <td>{HOST_KIND_LABEL[h.kind] ?? h.kind}</td>
              <td><span className={`chip ${h.environment === 'prod' ? 'tone-primary' : 'tone-neutral'}`}>{ENV_LABEL[h.environment]}</span></td>
              <td>{h.os}</td>
              <td>{h.purpose}{h.tags.length ? <div>{h.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div> : null}</td>
              <td>{h.responsible}</td>
            </tr>
          ))}
        </Flip>
      </table>
    </div>
  );
}

const hostMatches = (h: HostItem, needle: string) => !needle
  || [h.hostname, h.ip, h.mac ?? '', h.os, h.purpose, h.responsible, h.location, ...h.tags].some((v) => v.toLowerCase().includes(needle));

function Hosts() {
  const sitesOn = useSitesOn();
  const { canCreate, query, site } = useSites('server');
  const { data, error, loading, reload } = useApi(() => api.get<HostItem[]>('/api/hosts', query), [site]);
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [env, setEnv] = useState('');
  const [edit, setEdit] = useState<HostItem | null | undefined>(undefined);
  const nav = useNavigate();
  // ?host=<id> (aus der globalen Suche) öffnet den Steckbrief
  const wanted = params.get('host');
  useEffect(() => {
    if (!wanted) return;
    if (/^[0-9a-f-]{36}$/i.test(wanted) || wanted.startsWith('h')) nav(`/inventar/server/${encodeURIComponent(wanted)}`, { replace: true });
    else setParams({}, { replace: true });
  }, [wanted, nav, setParams]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data ?? []).filter((h) => (!env || h.environment === env) && hostMatches(h, needle));
  }, [data, q, env]);
  return (
    <>
      <div className="wb-toolbar">
          <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Hostname, IP, MAC, Zweck, Schlagwort …" aria-label="Server suchen" /></div>
          <select className="select" value={env} onChange={(e) => setEnv(e.target.value)} aria-label="Umgebung">
            <option value="">Alle Umgebungen</option>{Object.entries(ENV_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <span className="spacer" />
          <button className="btn outlined" onClick={() => void api.download('/api/hosts/export.csv', query, 'server-ip-liste.csv')}><Icon name="download" size={20} /> CSV</button>
          {canCreate ? <button className="btn filled" onClick={() => setEdit(null)}><Icon name="add" size={20} /> Server hinzufügen</button> : null}
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && list.length === 0 ? <EmptyState icon="dns" title={data.length ? 'Keine Treffer' : 'Noch keine Server erfasst'} /> : null}
      {list.length > 0 ? <HostTable hosts={list} onEdit={(h) => nav(`/inventar/server/${h.id}`)} /> : null}
      <p className="body-s muted">{list.length} von {data?.length ?? 0} Einträgen · Eine IP-Adresse gibt es{sitesOn ? ' an jeder Dienststelle' : ''} nur einmal.</p>
      <HostForm open={edit !== undefined} host={edit} onClose={() => setEdit(undefined)} onSaved={() => { setEdit(undefined); reload(); }} />
    </>
  );
}

function Subnets() {
  const { canCreate, query, site, showSite } = useSites('server');
  const nets = useApi(() => api.get<Subnet[]>('/api/subnets', query), [site]);
  const hosts = useApi(() => api.get<HostItem[]>('/api/hosts', query), [site]);
  const reload = () => { nets.reload(); hosts.reload(); };
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<HostItem | null | undefined>(undefined);
  const [q, setQ] = useState('');
  const [env, setEnv] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = (hosts.data ?? []).filter((h) => (!env || h.environment === env) && hostMatches(h, needle));
  const netMatches = (s: Subnet) => !!needle && [s.cidr, s.name, String(s.vlan ?? ''), `vlan ${s.vlan ?? ''}`].some((v) => v.toLowerCase().includes(needle));
  const groups = (nets.data ?? []).map((s) => ({ s, list: netMatches(s) && !env ? (hosts.data ?? []).filter((h) => h.subnet_id === s.id) : shown.filter((h) => h.subnet_id === s.id) }))
    .filter((g) => !needle && !env ? true : g.list.length > 0 || netMatches(g.s));
  const loose = shown.filter((h) => !h.subnet_id);
  const data = nets.data;
  return (
    <>
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Netz, VLAN, Hostname, IP, Zweck …" aria-label="Netze und Server suchen" /></div>
        <select className="select" value={env} onChange={(e) => setEnv(e.target.value)} aria-label="Umgebung">
          <option value="">Alle Umgebungen</option>{Object.entries(ENV_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <span className="spacer" />
        {canCreate ? <button className="btn filled" onClick={() => setAdding(true)}><Icon name="add" size={20} /> Netz hinzufügen</button> : null}
      </div>
      <ErrorBanner error={nets.error ?? hosts.error} />
      {(nets.loading && !data) || (hosts.loading && !hosts.data) ? <ListSkeleton /> : null}
      {data && data.length === 0 ? <EmptyState icon="lan" title="Noch keine Netze erfasst" /> : null}
      {data && data.length > 0 && groups.length === 0 && loose.length === 0 ? <EmptyState icon="search" title="Keine Treffer" /> : null}
      {groups.map(({ s, list }) => (
        <section key={s.id} className="card outlined stack net-section" aria-label={`${s.name} ${s.cidr}`}>
          <div className="net-section-head">
            <Link to={`/inventar/netze/${s.id}`} className="net-card-head">
              <div className="row wrap">
                {s.vlan ? <span className="chip tone-secondary">VLAN {s.vlan}</span> : <span className="chip">ohne VLAN</span>}
                <span className="title-m mono">{s.cidr}</span>
                <span className="body-l">{s.name}</span>
                {showSite ? <span className="chip tone-neutral"><Icon name="map_pin" size={16} /> {s.site_name}</span> : null}
              </div>
            </Link>
            <div className="net-meter">
              <Meter value={s.used ?? 0} max={s.size ?? 0} label={`Belegung ${s.cidr}`} />
              <div className="row between body-s muted"><span>{s.used} von {s.size ?? '?'} belegt</span><span>{s.gateway ? `GW ${s.gateway}` : ''}</span></div>
            </div>
          </div>
          {list.length ? <HostTable hosts={list} onEdit={setEdit} showNet={false} /> : <p className="body-s muted mt-0 mb-0">Keine Server in diesem Netz.</p>}
        </section>
      ))}
      {loose.length > 0 ? (
        <section className="card outlined stack net-section" aria-label="Server ohne erfasstes Netz">
          <div className="row wrap"><span className="chip tone-warning">{loose.length}</span><span className="title-m">Ohne erfasstes Netz</span>
            <span className="body-s muted">IP-Adresse liegt in keinem der erfassten Netze.</span></div>
          <HostTable hosts={loose} onEdit={setEdit} showNet={false} />
        </section>
      ) : null}
      <HostForm open={edit !== undefined} host={edit} onClose={() => setEdit(undefined)} onSaved={() => { setEdit(undefined); reload(); }} />
      <SubnetForm open={adding} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />
    </>
  );
}

export default function Inventory({ tab = 'hosts' }: { tab?: 'hosts' | 'subnets' }) {
  return (
    <>
      <PageHead title="Server & IP-Adressen" sub="Dokumentation statischer IP-Adressen, Server und Netze" />
      <nav className="tabs" aria-label="Bereiche">
        <NavLink to="/inventar" end className="tab"><Icon name="dns" size={20} /> Server</NavLink>
        <NavLink to="/inventar/netze" className="tab"><Icon name="lan" size={20} /> Netze</NavLink>
      </nav>
      <SiteRequired>
        <SitePicker page="server" />
        <div className="stack">
          {tab === 'hosts' ? <Hosts /> : <Subnets />}
        </div>
      </SiteRequired>
    </>
  );
}
