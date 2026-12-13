import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { api } from '../api/client';
import type { HostItem, NetHost, Subnet, SubnetOverview } from '../api/types';
import { Meter } from '../components/charts';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, StatusDot, useApi, useSaver, useSnackbar } from '../components/ui';
import { ENV_LABEL, HOST_KIND_LABEL } from '../util/format';

type HostInput = Omit<HostItem, 'id' | 'subnet_name' | 'vlan' | 'monitor_status' | 'updated_by' | 'updated_at'>;
const EMPTY_HOST: HostInput = { hostname: '', ip: '', mac: null, kind: 'server', environment: 'prod', os: '', purpose: '', location: '', responsible: '', tags: [], notes: '' };
type SubnetInput = Omit<Subnet, 'id' | 'used' | 'size' | 'updated_by' | 'updated_at'>;
const EMPTY_SUBNET: SubnetInput = { cidr: '', name: '', vlan: null, gateway: null, dns_servers: '', location: '', notes: '' };

export function HostForm({ open, host, presetIp, onClose, onSaved }: { open: boolean; host?: HostItem | null; presetIp?: string; onClose: () => void; onSaved: () => void }) {
  const [h, setH] = useState<HostInput>(EMPTY_HOST);
  const [tags, setTags] = useState('');
  const { busy, error, save, setError } = useSaver();
  const snack = useSnackbar();
  useEffect(() => {
    if (!open) return;
    const base = host ? { ...EMPTY_HOST, ...host } : { ...EMPTY_HOST, ip: presetIp ?? '' };
    setH(base); setTags(base.tags.join(', ')); setError(null);
  }, [open, host, presetIp, setError]);
  const set = <K extends keyof HostInput>(k: K, v: HostInput[K]) => setH((x) => ({ ...x, [k]: v }));
  const submit = () => save(async () => {
    const body = { ...h, mac: h.mac || null, tags: tags.split(',').map((t) => t.trim()).filter(Boolean) };
    if (host) await api.put(`/api/hosts/${host.id}`, body); else await api.post('/api/hosts', body);
    onSaved();
  }, host ? 'Eintrag gespeichert' : 'Server angelegt');
  const remove = async () => {
    if (!host || !window.confirm(`${host.hostname} (${host.ip}) wirklich löschen?`)) return;
    await api.del(`/api/hosts/${host.id}`); snack('Eintrag gelöscht'); onSaved();
  };
  return (
    <Dialog open={open} title={host ? host.hostname : 'Server hinzufügen'} onClose={onClose}
      actions={<>
        {host ? <button className="btn text" onClick={() => void remove()}><Icon name="delete" size={20} /> Löschen</button> : null}
        <span className="grow" />
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !h.hostname || !h.ip} onClick={() => void submit()}>Speichern</button>
      </>}>
      <ErrorBanner error={error} />
      <div className="form-grid two">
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
          <input id="h-os" className="input" value={h.os} onChange={(e) => set('os', e.target.value)} placeholder="Fedora Server 43" /></div>
        <div className="field"><label htmlFor="h-loc">Standort / Rack</label>
          <input id="h-loc" className="input" value={h.location} onChange={(e) => set('location', e.target.value)} placeholder="RZ 1, Rack B4" /></div>
        <div className="field"><label htmlFor="h-resp">Verantwortlich</label>
          <input id="h-resp" className="input" value={h.responsible} onChange={(e) => set('responsible', e.target.value)} /></div>
      </div>
      <div className="field"><label htmlFor="h-purpose">Zweck</label>
        <input id="h-purpose" className="input" value={h.purpose} onChange={(e) => set('purpose', e.target.value)} placeholder="z. B. Datenbank für das Service-Portal" /></div>
      <div className="field"><label htmlFor="h-tags">Schlagwörter (mit Komma getrennt)</label>
        <input id="h-tags" className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="docker, backup" /></div>
      <div className="field"><label htmlFor="h-notes">Notizen</label>
        <textarea id="h-notes" className="textarea" value={h.notes} onChange={(e) => set('notes', e.target.value)} /></div>
    </Dialog>
  );
}

export function SubnetForm({ open, subnet, onClose, onSaved }: { open: boolean; subnet?: Subnet | null; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<SubnetInput>(EMPTY_SUBNET);
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { if (open) { setS(subnet ? { ...EMPTY_SUBNET, ...subnet } : EMPTY_SUBNET); setError(null); } }, [open, subnet, setError]);
  const set = <K extends keyof SubnetInput>(k: K, v: SubnetInput[K]) => setS((x) => ({ ...x, [k]: v }));
  const submit = () => save(async () => {
    const body = { ...s, gateway: s.gateway || null };
    if (subnet) await api.put(`/api/subnets/${subnet.id}`, body); else await api.post('/api/subnets', body);
    onSaved();
  }, 'Netz gespeichert');
  return (
    <Dialog open={open} title={subnet ? `Netz ${subnet.cidr}` : 'Netz hinzufügen'} onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !s.cidr || !s.name} onClick={() => void submit()}>Speichern</button></>}>
      <ErrorBanner error={error} />
      <div className="form-grid two">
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
        <div className="field"><label htmlFor="s-loc">Standort</label>
          <input id="s-loc" className="input" value={s.location} onChange={(e) => set('location', e.target.value)} /></div>
      </div>
      <div className="field"><label htmlFor="s-notes">Notizen</label>
        <textarea id="s-notes" className="textarea" value={s.notes} onChange={(e) => set('notes', e.target.value)} /></div>
    </Dialog>
  );
}

function Hosts() {
  const { data, error, loading, reload } = useApi(() => api.get<HostItem[]>('/api/hosts'), []);
  const [q, setQ] = useState('');
  const [env, setEnv] = useState('');
  const [edit, setEdit] = useState<HostItem | null | undefined>(undefined);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data ?? []).filter((h) => (!env || h.environment === env) && (!needle
      || [h.hostname, h.ip, h.mac ?? '', h.os, h.purpose, h.responsible, h.location, ...h.tags].some((v) => v.toLowerCase().includes(needle))));
  }, [data, q, env]);
  return (
    <>
      <div className="wb-toolbar">
          <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Hostname, IP, MAC, Zweck, Schlagwort …" aria-label="Server suchen" /></div>
          <select className="select" value={env} onChange={(e) => setEnv(e.target.value)} aria-label="Umgebung">
            <option value="">Alle Umgebungen</option>{Object.entries(ENV_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <span className="spacer" />
          <button className="btn outlined" onClick={() => void api.download('/api/hosts/export.csv', undefined, 'server-ip-liste.csv')}><Icon name="download" size={20} /> CSV</button>
          <button className="btn filled" onClick={() => setEdit(null)}><Icon name="add" size={20} /> Server hinzufügen</button>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && list.length === 0 ? <EmptyState icon="dns" title={data.length ? 'Keine Treffer' : 'Noch keine Server erfasst'} /> : null}
      {list.length > 0 ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th aria-label="Status" /><th>Hostname</th><th>IP-Adresse</th><th>Netz / VLAN</th><th>Typ</th><th>Umgebung</th><th>Betriebssystem</th><th>Zweck</th><th>Verantwortlich</th></tr></thead>
            <tbody>
              {list.map((h) => (
                <tr key={h.id} className="clickable" onClick={() => setEdit(h)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setEdit(h); }}>
                  <td>{h.monitor_status ? <StatusDot status={h.monitor_status} /> : null}</td>
                  <td className="mono"><strong>{h.hostname}</strong></td>
                  <td className="mono">{h.ip}</td>
                  <td>{h.subnet_name ?? <span className="muted">–</span>}{h.vlan ? <span className="muted"> · VLAN {h.vlan}</span> : null}</td>
                  <td>{HOST_KIND_LABEL[h.kind] ?? h.kind}</td>
                  <td><span className={`chip ${h.environment === 'prod' ? 'tone-primary' : 'tone-neutral'}`}>{ENV_LABEL[h.environment]}</span></td>
                  <td>{h.os}</td>
                  <td>{h.purpose}{h.tags.length ? <div>{h.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div> : null}</td>
                  <td>{h.responsible}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">{list.length} von {data?.length ?? 0} Einträgen · Eine IP-Adresse kann nur einmal vergeben werden.</p>
      <HostForm open={edit !== undefined} host={edit} onClose={() => setEdit(undefined)} onSaved={() => { setEdit(undefined); reload(); }} />
    </>
  );
}

const NET_HOSTS_SHOWN = 12;

function NetHostList({ hosts, more }: { hosts: NetHost[]; more?: string }) {
  if (hosts.length === 0) return <p className="body-s muted mb-0">Keine Server in diesem Netz.</p>;
  return (
    <ul className="net-hosts">
      {hosts.slice(0, NET_HOSTS_SHOWN).map((h) => (
        <li key={h.id} title={`${HOST_KIND_LABEL[h.kind] ?? h.kind} · ${ENV_LABEL[h.environment] ?? h.environment}`}>
          {h.monitor_status ? <StatusDot status={h.monitor_status} /> : <span className="dot-none" aria-hidden="true" />}
          <span className="net-host-name">{h.hostname}</span>
          {h.environment !== 'prod' ? <span className="tag">{ENV_LABEL[h.environment] ?? h.environment}</span> : null}
          <span className="mono body-s muted net-host-ip">{h.ip}</span>
        </li>
      ))}
      {hosts.length > NET_HOSTS_SHOWN ? (
        <li className="body-s">{more ? <Link to={more}>+ {hosts.length - NET_HOSTS_SHOWN} weitere</Link> : `+ ${hosts.length - NET_HOSTS_SHOWN} weitere`}</li>
      ) : null}
    </ul>
  );
}

function Subnets() {
  const { data, error, loading, reload } = useApi(() => api.get<SubnetOverview>('/api/subnets'), []);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const match = (h: NetHost) => !needle || h.hostname.toLowerCase().includes(needle) || h.ip.includes(needle);
  const nets = (data?.subnets ?? [])
    .map((s) => ({ ...s, shown: s.hosts.filter(match) }))
    .filter((s) => !needle || s.shown.length > 0 || [s.cidr, s.name, String(s.vlan ?? '')].some((v) => v.toLowerCase().includes(needle)));
  const loose = (data?.unassigned ?? []).filter(match);
  return (
    <>
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Netz, VLAN, Server oder IP suchen …" aria-label="Netze durchsuchen" /></div>
        <button className="btn filled" onClick={() => setAdding(true)}><Icon name="add" size={20} /> Netz hinzufügen</button>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && data.subnets.length === 0 ? <EmptyState icon="lan" title="Noch keine Netze erfasst" /> : null}
      {data && data.subnets.length > 0 && nets.length === 0 && loose.length === 0 ? <EmptyState icon="search" title="Keine Treffer" /> : null}
      <div className="grid cols-3 net-grid">
        {nets.map((s) => (
          <section key={s.id} className="card outlined stack net-card" aria-label={`${s.name} ${s.cidr}`}>
            <Link to={`/inventar/netze/${s.id}`} className="net-card-head">
              <div className="row between"><span className="title-m mono">{s.cidr}</span>{s.vlan ? <span className="chip tone-secondary">VLAN {s.vlan}</span> : <span className="chip">ohne VLAN</span>}</div>
              <div className="body-l">{s.name}</div>
            </Link>
            <Meter value={s.used ?? 0} max={s.size ?? 0} label={`Belegung ${s.cidr}`} />
            <div className="row between body-s muted"><span>{s.used} von {s.size ?? '?'} Adressen belegt</span><span>{s.gateway ? `GW ${s.gateway}` : ''}</span></div>
            <NetHostList hosts={s.shown} more={`/inventar/netze/${s.id}`} />
          </section>
        ))}
        {loose.length > 0 ? (
          <section className="card outlined stack net-card" aria-label="Server ohne erfasstes Netz">
            <div className="row between"><span className="title-m">Ohne erfasstes Netz</span><span className="chip tone-warning">{loose.length}</span></div>
            <p className="body-s muted mt-0 mb-0">IP-Adresse liegt in keinem der erfassten Netze.</p>
            <NetHostList hosts={loose} />
          </section>
        ) : null}
      </div>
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
      <div className="stack">{tab === 'hosts' ? <Hosts /> : <Subnets />}</div>
    </>
  );
}
