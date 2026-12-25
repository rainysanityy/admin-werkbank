import { useSites } from '../components/sites';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { HostItem, Subnet } from '../api/types';
import { Meter } from '../components/charts';
import { Icon } from '../components/Icon';
import { ErrorBanner, PageLoader, useApi, useSnackbar } from '../components/ui';
import { ENV_LABEL, HOST_KIND_LABEL } from '../util/format';
import { HostForm, SubnetForm } from './Inventory';
import { useDetailTitle } from '../util/pageTitle';

export default function SubnetDetail() {
  const sites = useSites('server');
  const { id = '' } = useParams();
  const nav = useNavigate();
  const snack = useSnackbar();
  const { data, error, reload } = useApi(() => api.get<{ subnet: Subnet; hosts: HostItem[]; free: string[] }>(`/api/subnets/${id}`), [id]);
  const [editNet, setEditNet] = useState(false);
  useDetailTitle(data?.subnet.cidr);
  const [newIp, setNewIp] = useState<string | undefined>(undefined);
  if (error) return <ErrorBanner error={error} />;
  if (!data) return <PageLoader />;
  const s = data.subnet;
  const canEdit = sites.canEdit(s.site_id);
  return (
    <>
      <nav className="breadcrumb body-m"><Link to="/inventar/netze">Netze</Link> / {s.cidr}</nav>
      <div className="page-head">
        <div><h1 className="headline-m mb-0 mt-0">{s.cidr}</h1><p className="body-m muted mt-0">{s.name}{s.vlan ? ` · VLAN ${s.vlan}` : ''}{s.location ? ` · ${s.location}` : ''}{sites.sites.length > 1 && s.site_name ? ` · Dienststelle ${s.site_name}` : ''}</p></div>
        <div className="row">
          {canEdit ? <><button className="btn outlined" onClick={() => setEditNet(true)}><Icon name="edit" size={20} /> Bearbeiten</button>
          <button className="btn text" onClick={async () => {
            if (!window.confirm(`Netz ${s.cidr} löschen? Die Server-Einträge bleiben erhalten.`)) return;
            await api.del(`/api/subnets/${id}`); snack('Netz gelöscht'); nav('/inventar/netze');
          }}><Icon name="delete" size={20} /> Löschen</button></> : null}
        </div>
      </div>
      <div className="split">
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>IP-Adresse</th><th>Hostname</th><th>Typ</th><th>Umgebung</th><th>Zweck</th></tr></thead>
            <tbody>
              {s.gateway ? <tr><td className="mono">{s.gateway}</td><td colSpan={4} className="muted">Gateway</td></tr> : null}
              {data.hosts.map((h) => (
                <tr key={h.id}><td className="mono">{h.ip}</td><td className="mono"><strong>{h.hostname}</strong></td><td>{HOST_KIND_LABEL[h.kind]}</td>
                  <td>{ENV_LABEL[h.environment]}</td><td>{h.purpose}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <aside className="stack">
          <div className="card stack">
            <h2 className="title-m mt-0 mb-0">Belegung</h2>
            <Meter value={data.hosts.length + (s.gateway ? 1 : 0)} max={s.size ?? 0} label="Belegung" />
            <p className="body-m mt-0">{data.hosts.length + (s.gateway ? 1 : 0)} von {s.size} nutzbaren Adressen vergeben</p>
            <dl className="kv">
              <dt>Gateway</dt><dd className="mono">{s.gateway ?? '–'}</dd>
              <dt>DNS</dt><dd className="mono">{s.dns_servers || '–'}</dd>
            </dl>
            {s.notes ? <p className="body-m pre">{s.notes}</p> : null}
          </div>
          <div className="card stack">
            <h2 className="title-m mt-0 mb-0">Nächste freie Adressen</h2>
            <div className="row">
              {data.free.map((ip) => !canEdit ? <span key={ip} className="chip mono">{ip}</span> : <button key={ip} className="chip filter mono" onClick={() => setNewIp(ip)} title="Server mit dieser IP anlegen">{ip}</button>)}
            </div>
            {canEdit ? <p className="body-s muted mt-0">Klick auf eine Adresse legt einen Server damit an.</p> : null}
          </div>
        </aside>
      </div>
      <SubnetForm open={editNet} subnet={s} onClose={() => setEditNet(false)} onSaved={() => { setEditNet(false); reload(); }} />
      <HostForm open={newIp !== undefined} presetIp={newIp} presetSite={s.site_id} onClose={() => setNewIp(undefined)} onSaved={() => { setNewIp(undefined); reload(); }} />
    </>
  );
}
