import { useSites } from '../components/sites';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { MonitorDetailData } from '../api/types';
import { DailyBars, LatencyChart } from '../components/charts';
import { Icon } from '../components/Icon';
import { CountUp } from '../motion';
import { Dialog, ErrorBanner, PageLoader, StatusChip, StatusDot, useApi, useSnackbar } from '../components/ui';
import { daysUntil, fmtDate, fmtDateTime, fmtPct, fmtRelative, KIND_LABEL, STATUS_LABEL } from '../util/format';
import { MonitorForm } from './MonitorForm';
import { RelatedTasks } from '../components/RelatedTasks';
import { useDetailTitle } from '../util/pageTitle';

export default function MonitorDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const snack = useSnackbar();
  const { data, error, reload } = useApi(() => api.get<MonitorDetailData>(`/api/monitors/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  useDetailTitle(data?.monitor.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const sites = useSites('uptime');

  if (error) return <ErrorBanner error={error} />;
  if (!data) return <PageLoader />;
  const m = data.monitor;
  const canEdit = sites.canEdit(m.site_id);
  const certDays = daysUntil(m.cert_expires_at);

  const checkNow = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ status: string; message: string }>(`/api/monitors/${id}/check`);
      snack(`${STATUS_LABEL[r.status] ?? r.status}: ${r.message}`, r.status === 'down');
      reload();
    } catch (e) { snack((e as Error).message, true); } finally { setBusy(false); }
  };

  return (
    <>
      <nav className="breadcrumb body-m"><Link to="/uptime">Uptime</Link> / {m.group_name || 'Ohne Gruppe'}</nav>
      <div className="page-head">
        <div className="row">
          <StatusDot status={m.status} />
          <div>
            <h1 className="headline-m mb-0 mt-0">{m.name}</h1>
            <p className="body-m muted mt-0 mono">{KIND_LABEL[m.kind]} · {m.target}{m.port ? `:${m.port}` : ''}</p>
          </div>
        </div>
        <div className="row">
          {canEdit ? <>
          <button className="btn tonal" disabled={busy} onClick={() => void checkNow()}><Icon name="refresh" size={20} /> Jetzt prüfen</button>
          <button className="btn outlined" onClick={() => setEditing(true)}><Icon name="edit" size={20} /> Bearbeiten</button>
          <button className="btn text" onClick={() => setConfirmDelete(true)}><Icon name="delete" size={20} /> Löschen</button>
          </> : null}
        </div>
      </div>

      <div className="kpi-row">
        <div className="kpi tone-primary"><div><div className="label">Status</div><div className="value"><StatusChip status={m.status} /></div><div className="body-s">seit {fmtRelative(m.status_since)}</div></div></div>
        <div className="kpi tone-neutral"><div><div className="label">Verfügbarkeit 24 h</div><div className="value"><CountUp text={fmtPct(data.stats.uptime_24h)} /></div></div></div>
        <div className="kpi tone-neutral"><div><div className="label">7 Tage</div><div className="value"><CountUp text={fmtPct(data.stats.uptime_7d)} /></div></div></div>
        <div className="kpi tone-neutral"><div><div className="label">30 Tage</div><div className="value"><CountUp text={fmtPct(data.stats.uptime_30d)} /></div></div></div>
        <div className="kpi tone-neutral"><div><div className="label">Ø Antwortzeit 24 h</div><div className="value"><CountUp text={data.stats.avg_latency_24h ?? '–'} /> ms</div></div></div>
        {certDays !== null ? (
          <div className={`kpi ${certDays < 0 ? 'tone-error' : certDays < m.cert_warn_days ? 'tone-warning' : 'tone-success'}`}>
            <div><div className="label">Zertifikat gültig bis</div><div className="value"><CountUp text={certDays} /> T.</div><div className="body-s">{fmtDate(m.cert_expires_at)}</div></div>
          </div>
        ) : null}
      </div>

      <div className="split">
        <div className="stack">
          <div className="card stack">
            <h2 className="title-m mt-0 mb-0">Antwortzeit (24 Stunden)</h2>
            <LatencyChart series={data.series} />
          </div>
          <div className="card stack">
            <div className="row between"><h2 className="title-m mt-0 mb-0">Verfügbarkeit je Tag</h2><span className="body-s muted">letzte 30 Tage</span></div>
            <DailyBars days={data.daily} />
          </div>
          <div className="card stack">
            <h2 className="title-m mt-0 mb-0">Letzte Prüfungen</h2>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Zeit</th><th>Status</th><th>Antwortzeit</th><th>Meldung</th></tr></thead>
                <tbody>
                  {data.checks.slice(0, 15).map((c) => (
                    <tr key={c.ts}><td className="mono">{fmtDateTime(c.ts)}</td><td><StatusChip status={c.status} /></td>
                      <td>{c.latency_ms !== null ? `${c.latency_ms} ms` : '–'}</td><td>{c.message}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <aside className="stack">
          <RelatedTasks monitor={id} />
          <div className="card stack">
            <h2 className="title-m mt-0 mb-0">Einstellungen</h2>
            <dl className="kv">
              {sites.sites.length > 1 ? <><dt>Dienststelle</dt><dd>{m.site_name}</dd></> : null}
              <dt>Intervall</dt><dd>{m.interval_s < 60 ? `${m.interval_s} s` : `${m.interval_s / 60} min`}</dd>
              <dt>Timeout</dt><dd>{m.timeout_ms / 1000} s</dd>
              <dt>Ausfall nach</dt><dd>{m.fail_threshold} Fehlschlag/-schlägen</dd>
              {m.kind === 'http' ? <><dt>Statuscodes</dt><dd className="mono">{m.expect_status}</dd></> : null}
              {m.keyword ? <><dt>Stichwort</dt><dd>{m.keyword}</dd></> : null}
              {m.kind === 'http' || m.kind === 'tls' ? <><dt>Kette prüfen</dt><dd>{m.verify_tls ? 'ja' : 'nein'}</dd></> : null}
              <dt>Zuletzt geprüft</dt><dd>{fmtRelative(m.last_checked_at)}</dd>
              <dt>Angelegt von</dt><dd>{m.created_by ?? '–'}</dd>
            </dl>
            {m.notes ? <p className="body-m pre">{m.notes}</p> : null}
          </div>
          <div className="card stack">
            <h2 className="title-m mt-0 mb-0">Statuswechsel</h2>
            {data.events.length === 0 ? <p className="muted body-m">Keine Statuswechsel.</p> : null}
            <div className="list">
              {data.events.slice(0, 10).map((e) => (
                <div key={e.ts} className="list-item">
                  <StatusDot status={e.to_status} />
                  <div><div className="body-m">{STATUS_LABEL[e.from_status] ?? e.from_status} → <strong>{STATUS_LABEL[e.to_status] ?? e.to_status}</strong></div>
                    <div className="meta"><span>{fmtDateTime(e.ts)}</span><span>{e.message}</span></div></div>
                  <span />
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>

      <MonitorForm open={editing} id={id} initial={m} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />
      <Dialog open={confirmDelete} title="Monitor löschen?" onClose={() => setConfirmDelete(false)}
        actions={<>
          <button className="btn text" onClick={() => setConfirmDelete(false)}>Abbrechen</button>
          <button className="btn filled" onClick={async () => { await api.del(`/api/monitors/${id}`); snack('Monitor gelöscht'); nav('/uptime'); }}>Löschen</button>
        </>}>
        <p>„{m.name}“ und der gesamte Verlauf werden gelöscht. Das lässt sich nicht rückgängig machen.</p>
      </Dialog>
    </>
  );
}
