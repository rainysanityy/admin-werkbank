/**
 * Zertifikats-Ablauf: alle bekannten Zertifikate (Vault, TLS-Prüfungen, RDP) nach Ablaufdatum.
 * Nur öffentliche Daten – deshalb ohne Vault-Entsperrung. Die Glocke warnt 30, 14 und 7 Tage vorher.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { CertEntry, CertList, CertSource } from '../api/types';
import { pageLevel, useAuth } from '../auth/AuthProvider';
import { SitePicker, SiteRequired, useSites } from '../components/sites';
import { Icon } from '../components/Icon';
import { CountUp, Flip } from '../motion';
import { EmptyState, ErrorBanner, ListSkeleton, PageHead, Segmented, useApi } from '../components/ui';
import { fmtDate } from '../util/format';
import { certDaysLabel, certTone } from './HostProfile';

const SOURCE: Record<CertSource, { label: string; icon: string }> = {
  vault: { label: 'Vault', icon: 'lock' }, monitor: { label: 'TLS-Prüfung', icon: 'activity' }, rdp: { label: 'RDP', icon: 'desktop' },
};
type Range = 'soon' | '90' | 'all';

export default function Certificates() {
  const { query, site } = useSites('zertifikate');
  const { data, error, loading } = useApi(() => api.get<CertList>('/api/certs', query), [site]);
  const { me } = useAuth();
  // Verweise nur auf Seiten, die die Rolle öffnen darf (Vault nur Admins)
  const canOpen = (c: CertEntry) => (c.source === 'vault' ? me.role === 'admin' : c.source === 'monitor' ? !!pageLevel(me, 'uptime') : !!pageLevel(me, 'server'));
  const [range, setRange] = useState<Range>('90');
  const [src, setSrc] = useState<CertSource | ''>('');
  const [q, setQ] = useState('');
  const items = data?.items ?? [];
  const count = (f: (c: CertEntry) => boolean) => items.filter(f).length;
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return items.filter((c) => (range === 'all' || c.days <= (range === 'soon' ? 30 : 90)) && (!src || c.source === src)
      && (!t || [c.name, c.subject, c.issuer, c.host_name ?? '', c.detail].some((v) => v.toLowerCase().includes(t))));
  }, [items, range, src, q]);

  return (
    <>
      <PageHead title="Zertifikats-Ablauf" sub="Alle Zertifikate aus Vault, TLS-Prüfungen und Remotedesktop – die Glocke warnt 30, 14 und 7 Tage vorher." />
      <SiteRequired>
      <SitePicker page="zertifikate" />
      <div className="kpi-row">
        <div className={`kpi ${count((c) => c.days < 0) ? 'tone-error' : 'tone-neutral'}`}><div><div className="label">Abgelaufen</div><div className="value"><CountUp text={count((c) => c.days < 0)} /></div></div></div>
        <div className={`kpi ${count((c) => c.days >= 0 && c.days <= 7) ? 'tone-error' : 'tone-neutral'}`}><div><div className="label">≤ 7 Tage</div><div className="value"><CountUp text={count((c) => c.days >= 0 && c.days <= 7)} /></div></div></div>
        <div className={`kpi ${count((c) => c.days > 7 && c.days <= 14) ? 'tone-warning' : 'tone-neutral'}`}><div><div className="label">8–14 Tage</div><div className="value"><CountUp text={count((c) => c.days > 7 && c.days <= 14)} /></div></div></div>
        <div className={`kpi ${count((c) => c.days > 14 && c.days <= 30) ? 'tone-tertiary' : 'tone-neutral'}`}><div><div className="label">15–30 Tage</div><div className="value"><CountUp text={count((c) => c.days > 14 && c.days <= 30)} /></div></div></div>
        <div className="kpi tone-success"><div><div className="label">Länger gültig</div><div className="value"><CountUp text={count((c) => c.days > 30)} /></div></div></div>
      </div>
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Name, Server, Aussteller …" aria-label="Zertifikate suchen" /></div>
        <Segmented<Range> value={range} onChange={setRange} label="Zeitraum"
          options={[{ value: 'soon', label: '30 Tage' }, { value: '90', label: '90 Tage' }, { value: 'all', label: 'Alle' }]} />
        <select className="select" value={src} onChange={(e) => setSrc(e.target.value as CertSource | '')} aria-label="Quelle">
          <option value="">Alle Quellen</option>{(Object.keys(SOURCE) as CertSource[]).map((k) => <option key={k} value={k}>{SOURCE[k].label}</option>)}</select>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !list.length ? <EmptyState icon="certificate" title={items.length ? 'Nichts in diesem Zeitraum' : 'Noch keine Zertifikate'}>
        {items.length ? <button className="btn tonal" onClick={() => setRange('all')}>Alle anzeigen</button>
          : <p className="muted">Zertifikate erscheinen hier, sobald sie im Vault liegen, ein TLS-Monitor sie prüft oder ein RDP-Zertifikat bestätigt wurde.</p>}
      </EmptyState> : null}
      {list.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Läuft ab</th><th>Name</th><th>Quelle</th><th>Server</th><th>Aussteller</th><th><span className="sr-only">Restlaufzeit</span></th></tr></thead>
            <Flip as="tbody" items=":scope > tr">
              {list.map((c) => (
                <tr key={`${c.source}:${c.id}`}>
                  <td>{fmtDate(c.not_after)}</td>
                  <td>{canOpen(c) ? <Link to={c.link}><strong>{c.name}</strong></Link> : <strong>{c.name}</strong>}{c.subject ? <div className="body-s muted">{c.subject}</div> : c.source === 'monitor' ? <div className="body-s muted mono">{c.detail}</div> : null}</td>
                  <td className="nowrap"><span className="row gap-xs cert-src"><Icon name={SOURCE[c.source].icon} size={18} /> {SOURCE[c.source].label}</span></td>
                  <td>{!c.host_id ? <span className="muted">–</span> : pageLevel(me, 'server') ? <Link className="mono" to={`/inventar/server/${c.host_id}`}>{c.host_name}</Link> : <span className="mono">{c.host_name}</span>}</td>
                  <td className="body-s">{c.issuer || <span className="muted">–</span>}</td>
                  <td><span className={`chip ${certTone(c.days)}`}>{certDaysLabel(c.days)}</span></td>
                </tr>
              ))}
            </Flip>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">{list.length} von {items.length} Zertifikaten. Ein Zertifikat ersetzen: neuen Vault-Eintrag hochladen bzw. Zertifikat auf dem Server tauschen – die TLS-Prüfung sieht das neue beim nächsten Lauf.</p>
      </SiteRequired>
    </>
  );
}
