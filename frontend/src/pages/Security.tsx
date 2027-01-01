/**
 * Sicherheit über alle Server (nur Admins, unter Einstellungen → Rollen nicht freigebbar):
 *  - Server-Härtung: Bericht der BSI-Härtung je Server (meldet der Patch-Agent ab 1.1), Übersicht und PDF.
 *  - Anmeldungen: fehlgeschlagene SSH-/sudo-Anmeldungen und SSH-Anmeldungen, Glocke bei Häufungen und außerhalb der Arbeitszeit.
 *  - Zugriffsprüfung: einmal im Quartal je Person „bleibt“ oder „entziehen“ für Werkbank, Service-Portal und Keycloak, PDF mit Unterschrift.
 *  - Patch-Stand (vorher unter Server & IPs) sowie SSH- und RDP-Sitzungen mit Aufzeichnungen.
 *  - Honeypot (Honeytokens): Honeypot-Konten, Honeypot im Vault, Honeypot-Datei der Server – jede Benutzung ist ein Alarm.
 */
import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, NavLink, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type {
  AccessReview, AccessReviewList, HardeningData, HostHardening, LoginKind, LoginList, ReviewItem, ReviewSystem, SecurityHost, SecurityHosts,
} from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { CountUp } from '../motion';
import { SitePicker, useSites } from '../components/sites';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, Segmented, useApi, useSnackbar } from '../components/ui';
import { fmtDate, fmtDateTime, fmtRelative } from '../util/format';
import { CHECK_FILTERS, CheckTable, type CheckFilter } from './hardening/CheckTable';
import { HeapChip, HeapPanel, heapText } from './hardening/HeapHardening';
import { RecordingRetention } from './RecordingRetention';
import { SecurityDecoys } from './SecurityDecoys';
import { HardeningExport, PrintSheet, STATUS_LABEL, usePrintView } from './hardening/HardeningExport';

const SshSessions = lazy(() => import('./Ssh').then((m) => ({ default: m.SshSessions })));
const RdpSessions = lazy(() => import('./Rdp').then((m) => ({ default: m.RdpSessions })));
const Patches = lazy(() => import('./Patches'));
const LogServer = lazy(() => import('./LogServer'));

type Tab = 'hardening' | 'logins' | 'access' | 'decoys' | 'patches' | 'ssh' | 'rdp' | 'logserver';

export default function Security({ tab = 'hardening' }: { tab?: Tab }) {
  const { me } = useAuth();
  const body = tab === 'hardening' ? <HardeningAll /> : tab === 'logins' ? <Logins /> : tab === 'access' ? <AccessReviews /> : tab === 'decoys' ? <SecurityDecoys />
    : <Suspense fallback={<ListSkeleton />}>{tab === 'logserver' ? <LogServer /> : tab === 'patches' ? <Patches /> : tab === 'ssh' ? <>{me.main ? <RecordingRetention kind="ssh" /> : null}<SshSessions /></> : <>{me.main ? <RecordingRetention kind="rdp" /> : null}<RdpSessions /></>}</Suspense>;
  return (
    <>
      <PageHead title="Sicherheit" sub={`Härtung aller Server, Patch-Stand, auffällige Anmeldungen, ${me.main ? 'die Zugriffsüberprüfung je Quartal, ' : ''}Honeypot mit Alarm und aufgezeichnete Sitzungen`}>
        <Link className="btn outlined" to="/zertifikate"><Icon name="certificate" size={20} /> Zertifikats-Ablauf</Link>
      </PageHead>
      <nav className="tabs" aria-label="Bereiche">
        <NavLink to="/sicherheit" end className="tab"><Icon name="shield_check" size={20} /> Server-Härtung</NavLink>
        <NavLink to="/sicherheit/patches" className="tab"><Icon name="shield" size={20} /> Patch-Stand</NavLink>
        <NavLink to="/sicherheit/anmeldungen" className="tab"><Icon name="fingerprint" size={20} /> Anmeldungen</NavLink>
        {me.main ? <NavLink to="/sicherheit/zugriffe" className="tab"><Icon name="user_check" size={20} /> Zugriffsprüfung</NavLink> : null}
        <NavLink to="/sicherheit/honeypot" className="tab"><Icon name="bug" size={20} /> Honeypot</NavLink>
        {me.main ? <NavLink to="/sicherheit/log-server" className="tab"><Icon name="list" size={20} /> Log-Server</NavLink> : null}
        <NavLink to="/sicherheit/ssh-sitzungen" className="tab"><Icon name="terminal" size={20} /> SSH-Sitzungen</NavLink>
        <NavLink to="/sicherheit/rdp-sitzungen" className="tab"><Icon name="desktop" size={20} /> RDP-Sitzungen</NavLink>
      </nav>
      {tab === 'access' || tab === 'logserver' ? null : <SitePicker page="server" />}
      <div className="stack">{body}</div>
    </>
  );
}

const exporter = (me: { name?: string; username: string }) => (me.name ? `${me.name} (${me.username})` : me.username);
const scoreTone = (h: Pick<SecurityHost, 'fail' | 'warn' | 'received_at'>) => !h.received_at ? 'tone-neutral' : h.fail ? 'tone-error' : h.warn ? 'tone-warning' : 'tone-success';
const STALE_H = 3;
const isStale = (iso: string | null) => !!iso && Date.now() - Date.parse(iso) > STALE_H * 3_600_000;

/* ================================================================ Server-Härtung */
function HardeningAll() {
  const [params, setParams] = useSearchParams();
  const hostId = params.get('host');
  const { query, site, showSite } = useSites('server');
  const { data, error, loading, reload } = useApi(() => api.get<SecurityHosts>('/api/security/hosts', query), [site]);
  if (hostId) return <HostDetail id={hostId} onBack={() => setParams({})} />;
  if (!data) return <><ErrorBanner error={error} />{loading ? <ListSkeleton rows={5} /> : null}</>;
  const hosts = data.hosts;
  const withReport = hosts.filter((h) => h.received_at);
  const scores = withReport.map((h) => h.score).filter((s): s is number => s !== null);
  const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  return (
    <>
      <div className="kpi-row">
        <div className={`kpi ${withReport.some((h) => h.fail) ? 'tone-error' : 'tone-success'}`}><Icon name="shield_check" size={28} />
          <div><div className="value"><CountUp text={avg === null ? '–' : `${avg} %`} /></div><div className="label">im Mittel erfüllt</div></div></div>
        <div className="kpi tone-success"><Icon name="check" size={28} /><div><div className="value"><CountUp text={withReport.filter((h) => !h.fail && !h.warn).length} /></div><div className="label">ohne Befund</div></div></div>
        <div className="kpi tone-error"><Icon name="shield_x" size={28} /><div><div className="value"><CountUp text={withReport.filter((h) => h.fail).length} /></div><div className="label">mit Abweichungen</div></div></div>
        <div className="kpi tone-neutral"><Icon name="question" size={28} /><div><div className="value"><CountUp text={hosts.length - withReport.length} /></div><div className="label">ohne Bericht</div></div></div>
      </div>
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0">Der Patch-Agent (ab Version 1.1) schickt stündlich den Bericht von <span className="mono">security-report.sh</span> mit. Server ohne Härtungsskript erscheinen „ohne Bericht“.</p>
        <div className="row gap-sm wrap">
          <AllHostsPdf hosts={hosts} />
          <button className="btn tonal" onClick={reload}><Icon name="refresh" size={20} /> Neu laden</button>
        </div>
      </div>
      {!hosts.length ? (
        <EmptyState icon="shield" title="Noch keine Server mit Agent">
          <p className="muted">Den Patch-Agenten einrichten unter <Link to="/sicherheit/patches">Sicherheit → Patch-Stand</Link>. Ab Version 1.1 meldet er auch Härtung und Anmeldungen.</p>
        </EmptyState>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Server</th><th>Ergebnis</th><th>Abweichungen</th><th>Hinweise</th><th>nicht umgesetzt</th><th title="GrapheneOS hardened_malloc in Netzdiensten und Containern">Heap-Härtung</th><th>Bericht vom</th><th>Anmeldungen 24 h</th></tr></thead>
            <tbody>
              {hosts.map((h) => (
                <tr key={h.host_id}>
                  <td><button className="link-btn" onClick={() => setParams({ host: h.host_id })}><strong className="mono">{h.hostname}</strong></button>
                    <div className="body-s muted mono">{h.ip}</div>{showSite ? <div className="body-s muted">{h.site_name}</div> : null}</td>
                  <td><span className={`chip ${scoreTone(h)}`}>{h.received_at ? (h.score === null ? '–' : `${h.score} %`) : 'kein Bericht'}</span></td>
                  <td>{h.fail ?? '–'}</td><td>{h.warn ?? '–'}</td><td>{h.skip ?? '–'}</td>
                  <td className="nowrap">{h.received_at ? <HeapChip heap={h.heap} /> : <span className="muted">–</span>}</td>
                  <td className="nowrap">{h.generated_at ? <>{fmtDateTime(h.generated_at)}{isStale(h.received_at) ? <span className="chip tone-warning chip-inline">veraltet</span> : null}</> : <span className="muted">–</span>}</td>
                  <td className="nowrap"><Link to={`/sicherheit/anmeldungen?host=${h.host_id}`} className="row gap-xs">
                    {h.ssh_fail_24h + h.sudo_fail_24h ? <span className={`chip ${h.ssh_fail_24h + h.sudo_fail_24h >= data.policy.failBurst ? 'tone-error' : 'tone-warning'}`}>{h.ssh_fail_24h + h.sudo_fail_24h} fehlgeschl.</span> : null}
                    <span className="chip tone-neutral">{h.ssh_ok_24h} SSH</span></Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function asHardeningData(d: HostHardening): HardeningData {
  return { host: d.generated_at ? { generatedAt: d.generated_at, hostname: d.reported_hostname || d.hostname, stale: isStale(d.received_at) } : null,
    checks: d.checks, app: [], summary: d.summary };
}

function HostDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const { me } = useAuth();
  const { data, error, loading } = useApi(() => api.get<HostHardening>(`/api/security/hosts/${id}/hardening`), [id]);
  const [filter, setFilter] = useState<CheckFilter>('issues');
  if (!data) return <><ErrorBanner error={error} />{loading ? <ListSkeleton rows={5} /> : null}</>;
  const s = data.summary;
  return (
    <>
      <div className="row between wrap">
        <button className="btn text" onClick={onBack}><Icon name="back" size={20} /> Alle Server</button>
        <div className="row gap-sm wrap">
          {data.checks.length ? <HardeningExport data={asHardeningData(data)} exportedBy={exporter(me)} /> : null}
          <Link className="btn outlined" to={`/inventar/server/${data.host_id}`}><Icon name="dns" size={20} /> Steckbrief</Link>
        </div>
      </div>
      <h2 className="title-l mt-0 mb-0">Härtung <span className="mono">{data.hostname}</span></h2>
      {!data.checks.length ? (
        <EmptyState icon="shield" title="Noch kein Härtungsbericht">
          <p className="muted">Der Agent meldet den Bericht, sobald auf dem Server <span className="mono">security-report.sh</span> läuft (harden.sh richtet es ein) und der Agent Version 1.1 hat.</p>
        </EmptyState>
      ) : (
        <>
          <div className="kpi-row">
            <div className={`kpi ${s.fail ? 'tone-error' : s.warn ? 'tone-warning' : 'tone-success'}`}><Icon name={s.fail ? 'shield_x' : 'shield_check'} size={28} />
              <div><div className="value"><CountUp text={s.score === null ? '–' : `${s.score} %`} /></div><div className="label">Prüfungen erfüllt</div></div></div>
            <div className="kpi tone-success"><Icon name="check" size={28} /><div><div className="value"><CountUp text={s.pass} /></div><div className="label">erfüllt</div></div></div>
            <div className="kpi tone-error"><Icon name="close" size={28} /><div><div className="value"><CountUp text={s.fail} /></div><div className="label">Abweichungen</div></div></div>
            <div className="kpi tone-warning"><Icon name="warning" size={28} /><div><div className="value"><CountUp text={s.warn} /></div><div className="label">Hinweise</div></div></div>
            <div className="kpi tone-tertiary"><Icon name="info" size={28} /><div><div className="value"><CountUp text={s.skip} /></div><div className="label">nicht umgesetzt</div></div></div>
          </div>
          <p className="body-m muted mt-0">Bericht vom {fmtDateTime(data.generated_at)} ({fmtRelative(data.generated_at)}), empfangen {fmtRelative(data.received_at)}
            {isStale(data.received_at) ? <span className="chip tone-warning chip-inline">veraltet</span> : null}</p>
          <div className="row wrap hard-filter">
            <div className="segmented small" role="group" aria-label="Prüfungen filtern">
              {CHECK_FILTERS.map((f) => <button key={f.v} type="button" aria-pressed={filter === f.v} onClick={() => setFilter(f.v)}>{f.label}</button>)}
            </div>
          </div>
          <HeapPanel checks={data.checks} />
          <CheckTable checks={data.checks} filter={filter} />
        </>
      )}
    </>
  );
}

/** PDF über alle Server: Übersicht plus Abweichungen/Hinweise je Server (Details je Server einzeln im Server-PDF). */
function AllHostsPdf({ hosts }: { hosts: SecurityHost[] }) {
  const { me } = useAuth();
  const [printing, print] = usePrintView();
  const [details, setDetails] = useState<HostHardening[]>([]);
  const [busy, setBusy] = useState(false);
  const snack = useSnackbar();
  const start = async () => {
    setBusy(true);
    try {
      setDetails(await Promise.all(hosts.filter((h) => h.received_at).map((h) => api.get<HostHardening>(`/api/security/hosts/${h.host_id}/hardening`))));
      print();
    } catch (e) { snack(e instanceof Error ? e.message : 'Fehler beim Laden', true); } finally { setBusy(false); }
  };
  return (
    <>
      <button className="btn tonal" disabled={busy || !hosts.length} onClick={() => void start()}><Icon name="print" size={20} /> PDF alle Server</button>
      {printing ? (
        <PrintSheet>
          <h1>Härtung aller Server</h1>
          <p className="hp-meta">Exportiert am {fmtDateTime(new Date().toISOString())} von {exporter(me)} · Admin-Werkbank · Grundlage: BSI IT-Grundschutz SYS.1.1/SYS.1.3, CIS</p>
          <table className="hp-grid">
            <thead><tr><th>Server</th><th>IP</th><th>Ergebnis</th><th>erfüllt</th><th>Abweichungen</th><th>Hinweise</th><th>nicht umgesetzt</th><th>Heap-Härtung</th><th>Bericht vom</th></tr></thead>
            <tbody>{hosts.map((h) => (
              <tr key={h.host_id}><td>{h.hostname}</td><td>{h.ip}</td><td>{h.received_at ? (h.score === null ? '–' : `${h.score} %`) : 'kein Bericht'}</td>
                <td>{h.pass ?? '–'}</td><td>{h.fail ?? '–'}</td><td>{h.warn ?? '–'}</td><td>{h.skip ?? '–'}</td><td>{heapText(h.heap)}</td><td>{h.generated_at ? fmtDateTime(h.generated_at) : '–'}</td></tr>
            ))}</tbody>
          </table>
          {details.map((d) => {
            const issues = d.checks.filter((c) => c.status === 'fail' || c.status === 'warn');
            const skips = d.checks.filter((c) => c.status === 'skip');
            return (
              <div key={d.host_id}>
                <h2>{d.hostname} – {d.summary.score === null ? '–' : `${d.summary.score} %`} erfüllt</h2>
                {issues.length || skips.length ? (
                  <table className="hp-table">
                    <thead><tr><th>Abschnitt</th><th>Prüfung</th><th>Status</th><th>Details / Begründung</th></tr></thead>
                    <tbody>{[...issues, ...skips].map((c, i) => (
                      <tr key={i} className={`hp-${c.status}`}><td>{c.section}</td><td>{c.title}</td><td className="hp-st">{STATUS_LABEL[c.status]}</td><td>{c.detail}</td></tr>
                    ))}</tbody>
                  </table>
                ) : <p>Keine Abweichungen, keine Hinweise.</p>}
              </div>
            );
          })}
          <p className="hp-sign">Geprüft: ______________________ &nbsp; Datum: ____________ &nbsp; Unterschrift: ______________________</p>
        </PrintSheet>
      ) : null}
    </>
  );
}

/* ================================================================ Anmeldungen */
const KIND_LABEL: Record<LoginKind, string> = { ssh_fail: 'SSH fehlgeschlagen', sudo_fail: 'sudo fehlgeschlagen', ssh_ok: 'SSH angemeldet' };
const KIND_TONE: Record<LoginKind, string> = { ssh_fail: 'tone-error', sudo_fail: 'tone-warning', ssh_ok: 'tone-success' };
type KindFilter = 'fail' | 'ssh_ok' | 'sudo_fail' | 'all';
const WD = ['', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

function Logins() {
  const [params, setParams] = useSearchParams();
  const host = params.get('host') ?? '';
  const kind = (params.get('kind') as KindFilter | null) ?? 'all';
  const days = Number(params.get('days') ?? 7);
  const user = params.get('user') ?? '';
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  const { query, site, showSite } = useSites('server');
  const hosts = useApi(() => api.get<SecurityHosts>('/api/security/hosts', query), [site]);
  const { data, error, loading, reload } = useApi(() => api.get<LoginList>('/api/security/logins', { ...query, host: host || undefined, kind, days, user: user || undefined }), [host, kind, days, user, site]);
  const policy = hosts.data?.policy;
  const ev = data?.events ?? [];
  const fails = ev.filter((e) => e.kind !== 'ssh_ok').length;
  return (
    <>
      <div className="kpi-row">
        <div className={`kpi ${fails ? 'tone-error' : 'tone-success'}`}><Icon name="shield_x" size={28} /><div><div className="value"><CountUp text={fails} /></div><div className="label">Fehlversuche</div></div></div>
        <div className="kpi tone-success"><Icon name="enter" size={28} /><div><div className="value"><CountUp text={ev.filter((e) => e.kind === 'ssh_ok').length} /></div><div className="label">SSH-Anmeldungen</div></div></div>
        <div className={`kpi ${ev.some((e) => e.offHours) ? 'tone-warning' : 'tone-neutral'}`}><Icon name="clock_check" size={28} /><div><div className="value"><CountUp text={ev.filter((e) => e.offHours).length} /></div><div className="label">außerhalb der Arbeitszeit</div></div></div>
      </div>
      <div className="wb-toolbar">
        <select className="select" value={host} onChange={(e) => set('host', e.target.value)} aria-label="Server">
          <option value="">Alle Server</option>
          {host && hosts.data && !hosts.data.hosts.some((h) => h.host_id === host) ? <option value={host}>Server einer anderen Dienststelle</option> : null}
          {(hosts.data?.hosts ?? []).map((h) => <option key={h.host_id} value={h.host_id}>{h.hostname}</option>)}
        </select>
        <Segmented<KindFilter> value={kind} onChange={(v) => set('kind', v === 'all' ? '' : v)} label="Art"
          options={[{ value: 'all', label: 'Alle' }, { value: 'fail', label: 'Fehlversuche' }, { value: 'sudo_fail', label: 'sudo' }, { value: 'ssh_ok', label: 'Erfolgreich' }]} />
        <select className="select" value={days} onChange={(e) => set('days', e.target.value === '7' ? '' : e.target.value)} aria-label="Zeitraum">
          {[1, 7, 30, 90].map((d) => <option key={d} value={d}>{d === 1 ? 'Letzte 24 h' : `Letzte ${d} Tage`}</option>)}
        </select>
        <div className="search"><Icon name="person" /><input className="input" type="search" defaultValue={user} placeholder="Benutzername"
          aria-label="Benutzername" onKeyDown={(e) => { if (e.key === 'Enter') set('user', (e.target as HTMLInputElement).value.trim()); }}
          onBlur={(e) => set('user', e.target.value.trim())} /></div>
        <button className="btn tonal" onClick={reload}><Icon name="refresh" size={20} /> Neu laden</button>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data?.top.length ? (
        <div className="card outlined stack">
          <h2 className="title-s mt-0 mb-0">Häufigste Quellen von Fehlversuchen</h2>
          <ul className="plain-list">{data.top.map((t, i) => (
            <li key={i} className="row gap-sm wrap body-m">
              <span className={`chip ${policy && t.n >= policy.failBurst ? 'tone-error' : 'tone-neutral'}`}>{t.n}×</span>
              <span className="mono">{t.src_ip ?? 'lokal (sudo)'}</span>
              <span className="muted body-s">Konten: {(t.users ?? []).join(', ') || '–'} · zuletzt {fmtRelative(t.last)}</span>
            </li>
          ))}</ul>
        </div>
      ) : null}
      {data && !ev.length ? <EmptyState icon="fingerprint" title="Keine Anmeldeereignisse in diesem Zeitraum">
        <p className="muted">Der Patch-Agent ab Version 1.1 liest stündlich das Journal (sshd, sudo) und meldet Zeitpunkt, Art, Konto und Quell-IP.</p></EmptyState> : null}
      {ev.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Zeitpunkt</th><th>Server</th><th>Art</th><th>Konto</th><th>Quelle</th></tr></thead>
            <tbody>{ev.map((e) => (
              <tr key={e.id}>
                <td className="nowrap">{fmtDateTime(e.at)}{e.offHours ? <span className="chip tone-warning chip-inline">außerhalb der Arbeitszeit</span> : null}</td>
                <td><button className="link-btn mono" onClick={() => set('host', e.host_id)}>{e.hostname}</button>{showSite ? <div className="body-s muted">{e.site_name}</div> : null}</td>
                <td><span className={`chip ${KIND_TONE[e.kind]}`}>{KIND_LABEL[e.kind]}</span></td>
                <td><button className="link-btn mono" onClick={() => set('user', e.username)}>{e.username || '–'}</button></td>
                <td className="mono">{e.src_ip ?? <span className="muted">lokal</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : null}
      {policy ? <p className="body-s muted">Glocke bei {policy.failBurst} Fehlversuchen in {policy.failWindowMin} Minuten je Server, bei jedem fehlgeschlagenen sudo und bei SSH-Anmeldungen außerhalb der Arbeitszeit
        ({policy.days.map((d) => WD[d]).join(', ')} {String(policy.hours[0]).padStart(2, '0')}–{String(policy.hours[1]).padStart(2, '0')} Uhr, {policy.tz}). Aufbewahrung {policy.retentionDays} Tage. Kennwörter und Befehle werden nie übertragen.</p> : null}
    </>
  );
}

/* ================================================================ Zugriffsprüfung */
const SYS_TONE: Record<ReviewSystem, string> = { Werkbank: 'tone-primary', Bastion: 'tone-warning', Portal: 'tone-tertiary', Keycloak: 'tone-error' };
type ItemFilter = 'all' | 'open' | 'remove';

function AccessReviews() {
  const [params, setParams] = useSearchParams();
  const list = useApi(() => api.get<AccessReviewList>('/api/access-reviews'), []);
  const snack = useSnackbar();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const l = list.data;
  const openReview = l?.reviews.find((r) => !r.completed_at);
  const selected = params.get('id') ?? openReview?.id ?? null;
  const create = async () => {
    setBusy(true); setErr(null);
    try { const r = await api.post<{ id: string }>('/api/access-reviews'); snack('Überprüfung angelegt'); list.reload(); setParams({ id: r.id }); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  if (!l) return <><ErrorBanner error={list.error} />{list.loading ? <ListSkeleton rows={5} /> : null}</>;
  return (
    <>
      {!l.enabled ? (
        <div className="banner tone-warning" role="status"><Icon name="warning" />Die Nutzerverwaltung ist nicht eingerichtet (Client werkbank-admin-api). Ohne sie kann die Werkbank die Rollen nicht aus Keycloak lesen –
          einrichten auf dem Server mit <span className="mono">sudo /srv/werkbank/app/install/keycloak-setup.sh</span> und die Frage zur Nutzerverwaltung mit J bestätigen.</div>
      ) : null}
      <div className="row between wrap">
        <p className="body-m mt-0 mb-0">
          {l.due ? <><span className="chip tone-warning chip-inline">fällig</span> Für {l.current} gibt es noch keine Überprüfung.</> : <>Quartal {l.current}: Überprüfung angelegt.</>}
          {l.lastCompleted ? <span className="muted"> Zuletzt abgeschlossen am {fmtDate(l.lastCompleted)}.</span> : null}
        </p>
        {!openReview ? <button className="btn filled" disabled={busy || !l.enabled} onClick={() => void create()}><Icon name="add" size={20} /> Überprüfung {l.current} starten</button> : null}
      </div>
      <ErrorBanner error={err} />
      {selected ? <ReviewDetail id={selected} onChanged={list.reload} /> : (
        <EmptyState icon="user_check" title="Noch keine Zugriffsüberprüfung">
          <p className="muted">Einmal im Quartal: Die Werkbank liest aus Keycloak, wer in Werkbank, Service-Portal und Keycloak welche Gruppe oder Rolle hat. Je Person „bleibt“ oder „entziehen“ ankreuzen, abschließen, als PDF ablegen.</p>
        </EmptyState>
      )}
      {l.reviews.length ? (
        <>
          <h2 className="title-l">Bisherige Überprüfungen</h2>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Quartal</th><th>Angelegt</th><th>Personen</th><th>Entschieden</th><th>Entzüge</th><th>Abgeschlossen</th></tr></thead>
              <tbody>{l.reviews.map((r) => (
                <tr key={r.id} aria-current={r.id === selected ? 'true' : undefined}>
                  <td><button className="link-btn" onClick={() => setParams({ id: r.id })}><strong>{r.period}</strong></button></td>
                  <td>{fmtDate(r.created_at)} · {r.created_by}</td><td>{r.people}</td><td>{r.decided} / {r.people}</td>
                  <td>{r.removals ? <span className="chip tone-error">{r.removals}</span> : '0'}</td>
                  <td>{r.completed_at ? <>{fmtDate(r.completed_at)} · {r.completed_by}</> : <span className="chip tone-warning">offen</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      ) : null}
    </>
  );
}

function ReviewDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { me } = useAuth();
  const snack = useSnackbar();
  const { data, error, loading, setData, reload } = useApi(() => api.get<AccessReview>(`/api/access-reviews/${id}`), [id]);
  const [filter, setFilter] = useState<ItemFilter>('all');
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [printing, print] = usePrintView();
  const items = data?.items ?? [];
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return items.filter((i) => (filter === 'all' || (filter === 'open' ? !i.decision : i.decision === 'remove'))
      && (!t || [i.name, i.username, i.email, ...i.entries.map((e) => e.access)].some((v) => v.toLowerCase().includes(t))));
  }, [items, filter, q]);
  if (!data) return <><ErrorBanner error={error} />{loading ? <ListSkeleton rows={5} /> : null}</>;
  const done = !!data.completed_at;
  const decided = items.filter((i) => i.decision).length;
  const removals = items.filter((i) => i.decision === 'remove');
  const decide = async (it: ReviewItem, decision: ReviewItem['decision'], comment = it.comment) => {
    setErr(null);
    const patch = (next: ReviewItem) => setData((d) => (d ? { ...d, items: d.items.map((x) => (x.key === it.key ? next : x)) } : d));
    patch({ ...it, decision, comment });   // sofort anzeigen, bei Fehler zurück
    try {
      const r = await api.put<{ item: ReviewItem }>(`/api/access-reviews/${id}/items/${it.key}`, { decision, comment });
      patch(r.item);
      onChanged();
    } catch (e) { patch(it); setErr(e); }
  };
  const complete = async () => {
    setErr(null);
    try { await api.post(`/api/access-reviews/${id}/complete`); setConfirm(false); snack('Überprüfung abgeschlossen', { title: 'Überprüfung abgeschlossen', big: true }); reload(); onChanged(); }
    catch (e) { setConfirm(false); setErr(e); }
  };
  return (
    <div className="card outlined stack">
      <div className="row between wrap">
        <div>
          <h2 className="title-l mt-0 mb-0">Zugriffsüberprüfung {data.period}</h2>
          <p className="body-s muted mt-0 mb-0">Stand der Rollen: {fmtDateTime(data.created_at)} (angelegt von {data.created_by})
            {done ? <> · abgeschlossen {fmtDateTime(data.completed_at)} von {data.completed_by}</> : null}</p>
        </div>
        <div className="row gap-sm wrap">
          <button className="btn tonal" onClick={print}><Icon name="print" size={20} /> PDF / Drucken</button>
          {!done ? <button className="btn filled" disabled={decided < items.length} onClick={() => setConfirm(true)}
            title={decided < items.length ? 'Erst für alle Personen entscheiden' : undefined}><Icon name="done_all" size={20} /> Abschließen</button> : null}
        </div>
      </div>
      {data.sources.missing.length ? <div className="banner tone-warning" role="status"><Icon name="warning" />Nicht vollständig lesbar: {data.sources.missing.join(', ')} – dem Client werkbank-admin-api fehlen Rechte (z. B. view-realm).</div> : null}
      <ErrorBanner error={err} />
      <div className="row between wrap">
        <div className="row gap-sm wrap">
          <Segmented<ItemFilter> value={filter} onChange={setFilter} label="Personen filtern"
            options={[{ value: 'all', label: `Alle (${items.length})` }, { value: 'open', label: `Offen (${items.length - decided})` }, { value: 'remove', label: `Entziehen (${removals.length})` }]} />
          <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, Konto, Gruppe …" aria-label="Personen suchen" /></div>
        </div>
        <div className="row gap-sm review-progress"><progress max={items.length || 1} value={decided} aria-label="Fortschritt" /> <span className="body-s">{decided} von {items.length} entschieden</span></div>
      </div>
      <div className="table-wrap">
        <table className="data review-table">
          <thead><tr><th>Person</th><th>Zugänge</th><th>bleibt</th><th>entziehen</th><th>Bemerkung</th></tr></thead>
          <tbody>{shown.map((it) => (
            <tr key={it.key} className={it.decision === 'remove' ? 'review-remove' : undefined}>
              <td><strong>{it.name || it.username}</strong><div className="body-s muted mono">{it.username}{!it.enabled ? ' · deaktiviert' : ''}</div></td>
              <td><div className="stack gap-xs">{it.entries.map((e, i) => (
                <span key={i} className="row gap-xs body-s"><span className={`chip ${SYS_TONE[e.system]}`}>{e.system}</span><span className="mono" title={e.via}>{e.access}</span></span>
              ))}</div></td>
              <td><input type="checkbox" checked={it.decision === 'keep'} disabled={done} aria-label={`${it.name || it.username}: bleibt`}
                onChange={(e) => void decide(it, e.target.checked ? 'keep' : null)} /></td>
              <td><input type="checkbox" checked={it.decision === 'remove'} disabled={done} aria-label={`${it.name || it.username}: entziehen`}
                onChange={(e) => void decide(it, e.target.checked ? 'remove' : null)} /></td>
              <td>{done ? <span className="body-s">{it.comment || '–'}</span> : (
                <input className="input small" defaultValue={it.comment} maxLength={500} placeholder={it.decision === 'remove' ? 'Grund, z. B. Wechsel der Abteilung' : 'optional'}
                  aria-label={`Bemerkung zu ${it.name || it.username}`} onBlur={(e) => { if (e.target.value !== it.comment) void decide(it, it.decision, e.target.value); }} />
              )}{it.decided_by ? <div className="body-s muted">{it.decided_by}, {fmtDate(it.decided_at)}</div> : null}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {done && removals.length ? (
        <div className="banner tone-error" role="status"><Icon name="user_x" />
          <span>Zu entziehen: {removals.map((r) => r.name || r.username).join(', ')}. Die Werkbank ändert nichts selbst – Werkbank-Zugänge unter <Link to="/einstellungen">Einstellungen → Nutzer</Link>, Portal-Rollen im Portal bzw. in Keycloak entziehen.</span></div>
      ) : null}
      <p className="body-s muted mb-0">Die Liste ist eine Momentaufnahme beim Anlegen. Werkbank-Rechte je Rolle (Seiten und Werkzeuge) stehen im PDF.</p>
      <Dialog open={confirm} title={`Überprüfung ${data.period} abschließen`} onClose={() => setConfirm(false)}
        actions={<><button className="btn text" onClick={() => setConfirm(false)}>Abbrechen</button><button className="btn filled" onClick={() => void complete()}>Abschließen</button></>}>
        <p className="body-m mt-0">{items.length} Personen geprüft, {removals.length} Zugänge zu entziehen. Danach ist die Liste nicht mehr änderbar (Nachweis).</p>
      </Dialog>
      {printing ? <ReviewPrint data={data} exportedBy={exporter(me)} /> : null}
    </div>
  );
}

function ReviewPrint({ data, exportedBy }: { data: AccessReview; exportedBy: string }) {
  const box = (on: boolean) => (on ? '☒' : '☐');
  const roles = [...new Set([...data.sources.pageGrants.map((g) => g.role), ...data.sources.toolGrants.map((g) => g.role), ...(data.sources.infraGrants ?? []).map((g) => g.role)])];
  return (
    <PrintSheet>
      <h1>Zugriffsüberprüfung {data.period}</h1>
      <p className="hp-meta">Werkbank, Service-Portal und Keycloak (Realm gemeinsam) · Stand der Rollen {fmtDateTime(data.created_at)}, angelegt von {data.created_by}<br />
        {data.completed_at ? <>Abgeschlossen am {fmtDateTime(data.completed_at)} von {data.completed_by}</> : <>NOCH NICHT ABGESCHLOSSEN</>} · Exportiert am {fmtDateTime(new Date().toISOString())} von {exportedBy}</p>
      <table className="hp-grid">
        <thead><tr><th>Person</th><th>Zugänge</th><th>bleibt</th><th>entziehen</th><th>Bemerkung</th><th>entschieden</th></tr></thead>
        <tbody>{data.items.map((it) => (
          <tr key={it.key}>
            <td>{it.name || it.username}<br />{it.username}{!it.enabled ? ' (deaktiviert)' : ''}</td>
            <td>{it.entries.map((e, i) => <div key={i}>{e.system}: {e.access}</div>)}</td>
            <td className="hp-box">{box(it.decision === 'keep')}</td><td className="hp-box">{box(it.decision === 'remove')}</td>
            <td>{it.comment}</td><td>{it.decided_by ? `${it.decided_by}, ${fmtDate(it.decided_at)}` : ''}</td>
          </tr>
        ))}</tbody>
      </table>
      {roles.length ? (
        <>
          <h2>Rechte der Werkbank-Rollen (Freigaben)</h2>
          <table className="hp-grid">
            <thead><tr><th>Rolle</th><th>Seiten</th><th>Werkzeuge</th><th>Bastion</th></tr></thead>
            <tbody>{roles.map((r) => (
              <tr key={r}><td>{r}</td>
                <td>{data.sources.pageGrants.filter((g) => g.role === r).map((g) => `${g.page} (${g.level === 'write' ? 'schreiben' : 'lesen'})`).join(', ') || '–'}</td>
                <td>{data.sources.toolGrants.filter((g) => g.role === r).map((g) => g.tool).join(', ') || '–'}</td>
                <td>{(data.sources.infraGrants ?? []).filter((g) => g.role === r).map((g) => g.app).join(', ') || '–'}</td></tr>
            ))}</tbody>
          </table>
        </>
      ) : null}
      {data.sources.missing.length ? <p>Nicht vollständig lesbar: {data.sources.missing.join(', ')}</p> : null}
      <p className="hp-sign">Geprüft: ______________________ &nbsp; Datum: ____________ &nbsp; Unterschrift: ______________________</p>
      <p className="hp-sign">Kenntnis genommen (Leitung): ______________________ &nbsp; Datum: ____________</p>
    </PrintSheet>
  );
}
