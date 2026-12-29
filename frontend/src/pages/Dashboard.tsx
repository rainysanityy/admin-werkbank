import { SitePicker, SiteRequired, useSites } from '../components/sites';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { Dashboard as DashboardData, MaintenanceWindow, MonitorListItem } from '../api/types';
import { HeartbeatBar } from '../components/charts';
import { Icon } from '../components/Icon';
import { CountUp, Flip } from '../motion';
import { EmptyState, ErrorBanner, ListSkeleton, PageHead, Segmented, StatusDot, useApi } from '../components/ui';
import { daysUntil, fmtDate, fmtDateTime, fmtPct, fmtRelative, KIND_LABEL, STATUS_LABEL } from '../util/format';
import { MonitorForm } from './MonitorForm';

type Filter = 'all' | 'problems';

function MonitorCard({ m, showSite }: { m: MonitorListItem; showSite: boolean }) {
  return (
    <Link to={`/monitore/${m.id}`} className={`card outlined interactive mon-card ${m.status === 'down' ? 'is-down' : ''}`}>
      <div className="mon-head">
        <StatusDot status={m.status} />
        <div className="grow">
          <div className="mon-name">{m.name}</div>
          <div className="mon-target mono">{m.target}{m.port ? `:${m.port}` : ''}</div>
          {showSite ? <div className="body-s muted">{m.site_name}</div> : null}
        </div>
        <span className="chip tone-neutral">{KIND_LABEL[m.kind]}</span>
      </div>
      <HeartbeatBar items={m.recent} />
      <div className="mon-foot">
        <span>{m.status === 'paused' ? 'Pausiert' : m.status === 'maintenance' ? 'In Wartung' : `${fmtPct(m.uptime_24h)} in 24 h`}</span>
        <span>{m.last_latency_ms !== null ? `${m.last_latency_ms} ms` : m.last_message || '–'}</span>
      </div>
    </Link>
  );
}

export default function Dashboard() {
  const nav = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState(false);
  const { canCreate: canEdit, query, site, showSite, sites, setSite } = useSites('uptime');
  const { data, error, loading, reload } = useApi(() => api.get<DashboardData>('/api/dashboard', query), [site]);
  const mw = useApi(() => api.get<MaintenanceWindow[]>('/api/maintenance', query), [site]);
  // Störungen anderer sichtbarer Dienststellen, solange nur eine gezeigt wird
  const everywhere = useApi(() => (site ? api.get<MonitorListItem[]>('/api/monitors') : Promise.resolve(null)), [site]);
  const elsewhere = useMemo(() => (site ? everywhere.data ?? [] : []).filter((m) => m.site_id !== site && (m.status === 'down' || m.status === 'warn')), [everywhere.data, site]);
  const openWindows = (mw.data ?? []).filter((w) => w.state === 'active' || w.state === 'planned');

  const reloadEverywhere = everywhere.reload;
  // alle 30 s aktualisieren, solange die Seite sichtbar ist
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') { reload(); reloadEverywhere(); } }, 30_000);
    return () => window.clearInterval(t);
  }, [reload, reloadEverywhere]);

  const counts = useMemo(() => {
    const c = { up: 0, warn: 0, down: 0, other: 0 };
    for (const m of data?.monitors ?? []) {
      if (m.status === 'up' || m.status === 'warn' || m.status === 'down') c[m.status]++;
      else c.other++;
    }
    return c;
  }, [data]);

  const groups = useMemo(() => {
    const list = (data?.monitors ?? []).filter((m) => filter === 'all' || m.status === 'down' || m.status === 'warn');
    const map = new Map<string, MonitorListItem[]>();
    for (const m of list) map.set(m.group_name || 'Ohne Gruppe', [...(map.get(m.group_name || 'Ohne Gruppe') ?? []), m]);
    return [...map.entries()];
  }, [data, filter]);

  return (
    <>
      <PageHead title="Uptime" sub="Erreichbarkeit von Servern und Diensten, automatisch geprüft">
        <button className="btn tonal" onClick={() => { reload(); reloadEverywhere(); }}><Icon name="refresh" size={20} /> Aktualisieren</button>
        <Link className="btn tonal" to="/uptime/wartung"><Icon name="tool" size={20} /> Wartungsfenster</Link>
        {canEdit ? <button className="btn filled" onClick={() => setAdding(true)}><Icon name="add" size={20} /> Monitor hinzufügen</button> : null}
      </PageHead>
      <SiteRequired>
      <SitePicker page="uptime" />
      {elsewhere.length ? (
        <div className={`banner ${elsewhere.some((m) => m.status === 'down') ? 'tone-error' : 'tone-warning'}`} role="status"><Icon name="warning" />
          <div className="grow"><strong>{elsewhere.length === 1 ? '1 Störung' : `${elsewhere.length} Störungen`}</strong> an anderen Dienststellen: {sites.filter((s) => elsewhere.some((m) => m.site_id === s.id)).map((s) => s.name).join(', ')}</div>
          <button className="btn text" onClick={() => setSite('')}>Alle anzeigen</button></div>
      ) : null}
      <ErrorBanner error={error} />

      <div className="kpi-row">
        <div className="kpi tone-success"><Icon name="check" size={28} /><div><div className="value"><CountUp text={counts.up} /></div><div className="label">Online</div></div></div>
        <div className="kpi tone-warning"><Icon name="warning" size={28} /><div><div className="value"><CountUp text={counts.warn} /></div><div className="label">Warnung</div></div></div>
        <div className="kpi tone-error"><Icon name="bolt" size={28} /><div><div className="value"><CountUp text={counts.down} /></div><div className="label">Ausfall</div></div></div>
        <div className="kpi tone-neutral"><Icon name="hourglass" size={28} /><div><div className="value"><CountUp text={counts.other} /></div><div className="label">Pausiert / ausstehend</div></div></div>
      </div>

      <div className="split">
        <section aria-label="Monitore">
          <div className="row between">
            <Segmented label="Filter" value={filter} onChange={setFilter}
              options={[{ value: 'all', label: 'Alle' }, { value: 'problems', label: 'Nur Probleme' }]} />
          </div>
          {loading && !data ? <ListSkeleton rows={4} /> : null}
          {data && groups.length === 0 ? (
            <EmptyState icon="activity" title={filter === 'problems' ? 'Keine Probleme' : 'Noch keine Monitore'}>
              {filter === 'problems' ? <p className="muted">Alle Dienste sind erreichbar.</p>
                : canEdit ? <button className="btn filled" onClick={() => setAdding(true)}><Icon name="add" size={20} /> Ersten Monitor anlegen</button> : null}
            </EmptyState>
          ) : null}
          <Flip items=".mon-card, .mon-group" when={groups}>
          {groups.map(([group, items]) => (
            <div key={group}>
              <h2 className="title-m mon-group">{group} <span className="muted body-m">· {items.length}</span></h2>
              <div className="mon-grid">{items.map((m) => <MonitorCard key={m.id} m={m} showSite={showSite} />)}</div>
            </div>
          ))}
          </Flip>
        </section>

        <aside className="stack sticky-side">
          {openWindows.length ? (
            <div className="card stack">
              <h2 className="title-m mt-0 mb-0">Wartung</h2>
              <div className="list">
                {openWindows.slice(0, 4).map((w) => (
                  <Link key={w.id} to="/uptime/wartung" className="list-item">
                    <Icon name="tool" />
                    <div>
                      <div className="body-m"><strong>{w.title}</strong></div>
                      <div className="meta"><span>{fmtDateTime(w.starts_at)} – {fmtDateTime(w.ends_at)}</span><span>{w.all_monitors ? 'alle Monitore' : `${w.monitors.length} Monitor${w.monitors.length === 1 ? '' : 'e'}`}</span></div>
                    </div>
                    <span className={`chip status ${w.state === 'active' ? 'tone-tertiary' : 'tone-neutral'}`}>{w.state === 'active' ? 'läuft' : 'geplant'}</span>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
          <div className="card stack">
            <h2 className="title-m mt-0 mb-0">Letzte Statuswechsel</h2>
            {(data?.events ?? []).length === 0 ? <p className="muted body-m">Keine Ereignisse.</p> : null}
            <div className="list">
              {(data?.events ?? []).slice(0, 8).map((e) => (
                <Link key={e.id} to={`/monitore/${e.monitor_id}`} className="list-item">
                  <StatusDot status={e.to_status} />
                  <div>
                    <div className="body-m"><strong>{e.name}</strong> · {STATUS_LABEL[e.to_status]}</div>
                    <div className="meta"><span>{fmtRelative(e.ts)}</span><span>{e.message}</span></div>
                  </div>
                  <span />
                </Link>
              ))}
            </div>
          </div>
          <div className="card stack">
            <h2 className="title-m mt-0 mb-0">Zertifikate, die bald ablaufen</h2>
            {(data?.expiringCerts ?? []).length === 0 ? <p className="muted body-m">Keine in den nächsten 60 Tagen.</p> : null}
            <div className="list">
              {(data?.expiringCerts ?? []).map((c) => {
                const d = daysUntil(c.not_after) ?? 0;
                return (
                  <button key={`${c.source}${c.id}`} type="button" className="list-item"
                    onClick={() => nav(c.source === 'monitor' ? `/monitore/${c.id}` : `/vault?id=${c.id}`)}>
                    <Icon name={c.source === 'monitor' ? 'activity' : 'certificate'} />
                    <div>
                      <div className="body-m"><strong>{c.name}</strong></div>
                      <div className="meta"><span>{fmtDate(c.not_after)}</span><span>{c.source === 'monitor' ? 'live gemessen' : 'aus dem Vault'}</span></div>
                    </div>
                    <span className={`chip status ${d < 0 ? 'tone-error' : d < 21 ? 'tone-warning' : 'tone-success'}`}>{d < 0 ? 'abgelaufen' : `${d} Tage`}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </div>
      </SiteRequired>
      <MonitorForm open={adding} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); if (id) nav(`/monitore/${id}`); else reload(); }} />
    </>
  );
}
