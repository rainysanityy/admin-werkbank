/**
 * Server-Steckbrief: alles zu einem Server auf einer Seite – Stammdaten, Uptime, Patch-Stand, Wartung, Zertifikate,
 * Doku-Seiten, offene Aufgaben, letzte SSH- und RDP-Sitzungen. Abschnitte ohne Freigabe fehlen (Backend liefert null).
 */
import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import type { CertEntry, HostProfile as Profile, ProfileSession } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { useSites } from '../components/sites';
import { Icon } from '../components/Icon';
import { ErrorBanner, PageLoader, StatusChip, StatusDot, useApi } from '../components/ui';
import { ENV_LABEL, fmtDate, fmtDateTime, fmtPct, fmtRelative, HOST_KIND_LABEL, KIND_LABEL } from '../util/format';
import { DueChip, TASK_STATUS } from './Tasks';
import { HostForm } from './Inventory';
import { docClass } from '../util/docClass';
import { useDetailTitle } from '../util/pageTitle';

const SshConnectDialog = lazy(() => import('./Ssh').then((m) => ({ default: m.SshConnectDialog })));
const RdpConnectDialog = lazy(() => import('./Rdp').then((m) => ({ default: m.RdpConnectDialog })));

const SESSION_STATE: Record<string, { label: string; tone: string }> = {
  pending: { label: 'wartet', tone: 'tone-neutral' }, active: { label: 'aktiv', tone: 'tone-success' }, ended: { label: 'beendet', tone: 'tone-neutral' },
  failed: { label: 'fehlgeschlagen', tone: 'tone-error' }, expired: { label: 'nicht eingelöst', tone: 'tone-neutral' },
};
const DOC_STATUS: Record<string, string> = { entwurf: 'Entwurf', freigegeben: 'freigegeben', veraltet: 'veraltet' };
const SOURCE_LABEL: Record<CertEntry['source'], string> = { vault: 'Vault', monitor: 'TLS-Prüfung', rdp: 'RDP' };

export const certTone = (days: number) => (days < 0 ? 'tone-error' : days <= 7 ? 'tone-error' : days <= 14 ? 'tone-warning' : days <= 30 ? 'tone-tertiary' : 'tone-success');
export const certDaysLabel = (days: number) => (days < 0 ? `seit ${-days} T. abgelaufen` : days === 0 ? 'läuft heute ab' : `noch ${days} T.`);

function Section({ icon, title, link, children }: { icon: string; title: string; link?: { to: string; label: string; state?: unknown }; children: React.ReactNode }) {
  return (
    <section className="card stack profile-card">
      <div className="row between">
        <h2 className="title-m mt-0 mb-0 row"><Icon name={icon} size={22} /> {title}</h2>
        {link ? <Link to={link.to} state={link.state} className="btn text small">{link.label}</Link> : null}
      </div>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="profile-fact"><dt className="body-s muted">{label}</dt><dd className="body-m">{children || <span className="muted">–</span>}</dd></div>;
}

function Sessions({ list, kind }: { list: ProfileSession[]; kind: 'ssh' | 'rdp' }) {
  if (!list.length) return <p className="body-m muted mt-0 mb-0">Noch keine {kind === 'ssh' ? 'SSH' : 'RDP'}-Sitzungen.</p>;
  return (
    <div className="list compact">
      {list.map((s) => (
        <div key={s.id} className="list-item">
          <Icon name={kind === 'ssh' ? 'terminal' : 'desktop'} />
          <div><div className="body-m"><span className="mono">{s.login_user}</span> · {s.display_name || s.username}</div>
            <div className="meta"><span title={fmtDateTime(s.created_at)}>{fmtRelative(s.started_at ?? s.created_at)}</span>{s.vault_name ? <span>{s.vault_name}</span> : null}{s.end_reason ? <span>{s.end_reason}</span> : null}</div></div>
          <span className={`chip status ${SESSION_STATE[s.status]?.tone ?? 'tone-neutral'}`}>{SESSION_STATE[s.status]?.label ?? s.status}</span>
        </div>
      ))}
    </div>
  );
}

export default function HostProfile() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { me } = useAuth();
  const admin = me.role === 'admin';
  const sites = useSites('server');
  const { data, error, reload } = useApi(() => api.get<Profile>(`/api/hosts/${id}/profile`), [id]);
  const [edit, setEdit] = useState(false);
  useDetailTitle(data?.host.hostname);
  const [ssh, setSsh] = useState(false);
  const [rdp, setRdp] = useState(false);

  if (error) return <><nav className="breadcrumb body-m"><Link to="/inventar">Server &amp; IPs</Link></nav><ErrorBanner error={error} /></>;
  if (!data) return <PageLoader />;
  const { host: h, patch: p } = data;
  const win = /windows/i.test(h.os);
  const worst = data.monitors?.find((m) => m.enabled)?.status ?? h.monitor_status ?? null;
  const openTasks = data.tasks?.length ?? 0;
  const soonCert = data.certs?.find((c) => c.days <= 30);

  return (
    <>
      <nav className="breadcrumb body-m"><Link to="/inventar">Server &amp; IPs</Link> / Steckbrief</nav>
      <div className="page-head">
        <div className="row">
          {worst ? <StatusDot status={worst} /> : <Icon name={win ? 'brand_windows' : 'server'} />}
          <div>
            <h1 className="headline-m mb-0 mt-0">{h.hostname}</h1>
            <p className="body-m muted mt-0"><span className="mono">{h.ip}</span> · {HOST_KIND_LABEL[h.kind] ?? h.kind} · {h.os || 'Betriebssystem unbekannt'}
              {' '}<span className={`chip ${h.environment === 'prod' ? 'tone-primary' : 'tone-neutral'}`}>{ENV_LABEL[h.environment] ?? h.environment}</span></p>
          </div>
        </div>
        <div className="row wrap">
          {admin && win && sites.canEdit(h.site_id) ? <button className="btn filled" onClick={() => setRdp(true)}><Icon name="desktop" size={20} /> Remotedesktop</button> : null}
          {admin && sites.canEdit(h.site_id) ? <button className={`btn ${win ? 'outlined' : 'filled'}`} onClick={() => setSsh(true)}><Icon name="terminal" size={20} /> SSH-Terminal</button> : null}
          <button className="btn outlined" onClick={() => setEdit(true)}><Icon name="edit" size={20} /> Stammdaten</button>
        </div>
      </div>

      <div className="kpi-row">
        {data.monitors ? (
          <div className={`kpi ${worst === 'down' ? 'tone-error' : worst === 'warn' ? 'tone-warning' : worst === 'up' ? 'tone-success' : 'tone-neutral'}`}>
            <div><div className="label">Uptime</div><div className="value">{worst ? <StatusChip status={worst} /> : '–'}</div>
              <div className="body-s">{data.monitors.length ? `${data.monitors.length} Monitor${data.monitors.length === 1 ? '' : 'e'}` : 'kein Monitor'}</div></div>
          </div>
        ) : null}
        <div className={`kpi ${!p?.agent ? 'tone-neutral' : p.overdue ? 'tone-error' : (p.updates_security ?? 0) > 0 || p.reboot_required || p.stale ? 'tone-warning' : 'tone-success'}`}>
          <div><div className="label">Patch-Stand</div>
            <div className="value">{!p?.agent ? '–' : p.reported_at ? `${p.updates_total ?? 0} offen` : 'wartet'}</div>
            <div className="body-s">{!p?.agent ? 'kein Agent' : p.stale ? 'Agent meldet sich nicht' : p.reported_at ? `${p.updates_security ?? 0} Sicherheit${p.reboot_required ? ' · Neustart nötig' : ''}` : 'noch keine Meldung'}</div></div>
        </div>
        {data.tasks ? <div className={`kpi ${openTasks ? 'tone-tertiary' : 'tone-neutral'}`}><div><div className="label">Offene Aufgaben</div><div className="value">{openTasks}</div></div></div> : null}
        {data.certs ? (
          <div className={`kpi ${soonCert ? certTone(soonCert.days) : data.certs.length ? 'tone-success' : 'tone-neutral'}`}>
            <div><div className="label">Zertifikate</div><div className="value">{data.certs.length}</div>
              <div className="body-s">{soonCert ? `${soonCert.name}: ${certDaysLabel(soonCert.days)}` : data.certs.length ? 'alle länger als 30 Tage gültig' : 'keine bekannt'}</div></div>
          </div>
        ) : null}
      </div>

      <div className="split">
        <div className="stack">
          {data.monitors ? (
            <Section icon="activity" title="Uptime" link={{ to: '/uptime', label: 'Alle Monitore' }}>
              {data.monitors.length ? (
                <div className="list compact">
                  {data.monitors.map((m) => (
                    <Link key={m.id} to={`/monitore/${m.id}`} className="list-item">
                      <StatusDot status={m.enabled ? m.status : 'paused'} />
                      <div><div className="body-m"><strong>{m.name}</strong></div>
                        <div className="meta"><span>{KIND_LABEL[m.kind]} · <span className="mono">{m.target}{m.port ? `:${m.port}` : ''}</span></span>
                          <span>7 T. {fmtPct(m.uptime_7d)}</span><span>30 T. {fmtPct(m.uptime_30d)}</span>{m.last_latency_ms !== null ? <span>{m.last_latency_ms} ms</span> : null}</div></div>
                      <StatusChip status={m.enabled ? m.status : 'paused'} />
                    </Link>
                  ))}
                </div>
              ) : <p className="body-m muted mt-0 mb-0">Kein Monitor ist diesem Server zugeordnet. Beim Anlegen eines Monitors den Server auswählen.</p>}
            </Section>
          ) : null}

          <Section icon="shield" title="Patch-Stand" link={admin ? { to: `/sicherheit/patches?host=${h.id}`, label: 'Details', state: sites.linkState(h.site_id) } : undefined}>
            {!p?.agent ? <p className="body-m muted mt-0 mb-0">Kein Patch-Agent eingerichtet.{admin ? ' Unter Patch-Stand → Server → Agent einrichten.' : ''}</p> : !p.reported_at ? (
              <p className="body-m muted mt-0 mb-0">Der Agent ist eingerichtet, hat sich aber noch nicht gemeldet.</p>
            ) : (
              <>
                {p.overdue ? <div className="banner tone-error"><Icon name="warning" /><div>Sicherheitsupdates sind seit über {data.securityDays} Tagen offen (seit {fmtDate(p.security_since)}).</div></div> : null}
                {p.stale ? <div className="banner tone-warning"><Icon name="schedule" /><div>Der Agent hat sich seit über {data.staleHours} Stunden nicht gemeldet (zuletzt {fmtRelative(p.last_seen_at)}).</div></div> : null}
                <dl className="profile-facts">
                  <Fact label="Updates offen">{`${p.updates_total ?? 0}, davon ${p.updates_security ?? 0} Sicherheit`}</Fact>
                  <Fact label="Neustart">{p.reboot_required ? <span className="chip tone-warning">nötig</span> : 'nicht nötig'}</Fact>
                  <Fact label="System">{[p.os_name, p.os_version].filter(Boolean).join(' ')}</Fact>
                  <Fact label="Kernel"><span className="mono">{p.kernel_running}</span>{p.kernel_latest && p.kernel_latest !== p.kernel_running ? <span className="muted"> → {p.kernel_latest}</span> : null}</Fact>
                  <Fact label="Zuletzt aktualisiert">{fmtDate(p.last_update_at)}</Fact>
                  <Fact label="Letzte Meldung">{fmtRelative(p.reported_at)}</Fact>
                </dl>
              </>
            )}
          </Section>

          {data.docs ? (
            <Section icon="book" title="Dokumentation" link={{ to: '/werkzeuge/doku', label: 'Zur Doku' }}>
              {data.docs.length ? (
                <div className="list compact">
                  {data.docs.map((d) => (
                    <Link key={d.id} to={`/werkzeuge/doku/${d.id}`} className="list-item">
                      <Icon name={d.kind === 'file' ? 'file' : 'book'} />
                      <div><div className="body-m">{d.title}</div><div className="meta">{d.folder ? <span>{d.folder}</span> : null}<span>{DOC_STATUS[d.status]}</span><span>geändert {fmtRelative(d.updated_at)}</span></div></div>
                      <span className={`chip ${docClass(d.classification).tone}`}>{docClass(d.classification).label}</span>
                    </Link>
                  ))}
                </div>
              ) : <p className="body-m muted mt-0 mb-0">Keine Seite gefunden. Seiten erscheinen hier, wenn der Hostname (<span className="mono">{h.hostname}</span>) oder die IP als Schlagwort gesetzt ist oder im Titel steht.</p>}
            </Section>
          ) : null}

          {data.sessions ? (
            <Section icon="history" title="Letzte Sitzungen" link={{ to: '/sicherheit/ssh-sitzungen', label: 'Alle Sitzungen' }}>
              <div className="title-s">SSH</div>
              <Sessions list={data.sessions.ssh} kind="ssh" />
              <div className="title-s">RDP</div>
              <Sessions list={data.sessions.rdp} kind="rdp" />
            </Section>
          ) : null}
        </div>

        <div className="stack">
          <Section icon="dns" title="Stammdaten">
            <dl className="profile-facts one">
              <Fact label="Zweck">{h.purpose}</Fact>
              {sites.sites.length > 1 ? <Fact label="Dienststelle">{h.site_name}</Fact> : null}
              <Fact label="Netz">{h.subnet_id ? <Link to={`/inventar/netze/${h.subnet_id}`}>{h.subnet_name}</Link> : null}{h.vlan ? <span className="muted"> · VLAN {h.vlan}</span> : null}</Fact>
              <Fact label="MAC-Adresse"><span className="mono">{h.mac}</span></Fact>
              <Fact label="Ort">{h.location}</Fact>
              <Fact label="Verantwortlich">{h.responsible}</Fact>
              {h.tags.length ? <Fact label="Schlagwörter">{h.tags.map((t) => <span key={t} className="tag">{t}</span>)}</Fact> : null}
              {h.notes ? <Fact label="Notizen"><span className="pre-wrap">{h.notes}</span></Fact> : null}
              <Fact label="Zuletzt geändert">{h.updated_at ? `${fmtRelative(h.updated_at)}${h.updated_by ? ` von ${h.updated_by}` : ''}` : null}</Fact>
            </dl>
          </Section>

          {data.maintenance ? (
            <Section icon="calendar" title="Wartungsfenster" link={{ to: '/uptime/wartung', label: 'Planen' }}>
              {data.maintenance.length ? (
                <div className="list compact">
                  {data.maintenance.map((w) => (
                    <Link key={w.id} to="/uptime/wartung" className="list-item">
                      <Icon name="tool" />
                      <div><div className="body-m">{w.title}</div><div className="meta"><span>{fmtDateTime(w.starts_at)} – {fmtDateTime(w.ends_at)}</span>{w.all_monitors ? <span>alle Monitore</span> : null}</div></div>
                      <span className={`chip ${w.state === 'active' ? 'tone-warning' : 'tone-neutral'}`}>{w.state === 'active' ? 'läuft' : 'geplant'}</span>
                    </Link>
                  ))}
                </div>
              ) : <p className="body-m muted mt-0 mb-0">Keine Wartung geplant.</p>}
            </Section>
          ) : null}

          {data.certs ? (
            <Section icon="certificate" title="Zertifikate" link={{ to: '/zertifikate', label: 'Alle' }}>
              {data.certs.length ? (
                <div className="list compact">
                  {data.certs.map((c) => (
                    <Link key={`${c.source}:${c.id}`} to={c.link} className="list-item">
                      <Icon name="certificate" />
                      <div><div className="body-m">{c.name}</div><div className="meta"><span>{SOURCE_LABEL[c.source]}</span><span>bis {fmtDate(c.not_after)}</span></div></div>
                      <span className={`chip ${certTone(c.days)}`}>{certDaysLabel(c.days)}</span>
                    </Link>
                  ))}
                </div>
              ) : <p className="body-m muted mt-0 mb-0">Kein Zertifikat mit diesem Server verknüpft.</p>}
            </Section>
          ) : null}

          {data.tasks ? (
            <Section icon="list_check" title="Offene Aufgaben" link={{ to: `/aufgaben?neu=1&host=${h.id}`, label: '+ Aufgabe', state: sites.linkState(h.site_id) }}>
              {data.tasks.length ? (
                <div className="list compact">
                  {data.tasks.map((t) => (
                    <Link key={t.id} to={`/aufgaben?id=${t.id}`} className="list-item">
                      <Icon name={TASK_STATUS[t.status].icon} />
                      <div><div className="body-m"><strong>#{t.number}</strong> {t.title}</div>
                        <div className="meta"><span>{TASK_STATUS[t.status].label}</span><span>{t.assignee_name || 'niemand zuständig'}</span></div></div>
                      <DueChip due={t.due_date} status={t.status} />
                    </Link>
                  ))}
                </div>
              ) : <p className="body-m muted mt-0 mb-0">Keine offenen Aufgaben.</p>}
            </Section>
          ) : null}
        </div>
      </div>

      <HostForm open={edit} host={h} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} onDeleted={() => nav('/inventar')} />
      {ssh ? <Suspense fallback={null}><SshConnectDialog host={h} open onClose={() => setSsh(false)} /></Suspense> : null}
      {rdp ? <Suspense fallback={null}><RdpConnectDialog host={h} open onClose={() => setRdp(false)} /></Suspense> : null}
    </>
  );
}

