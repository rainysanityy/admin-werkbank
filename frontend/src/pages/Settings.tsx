import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { api, DEMO } from '../api/client';
import type { Access, AdminUser, AdminUserList, HardeningCheck, HardeningData, MonitorListItem } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, StatusDot, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDateTime, fmtRelative, STATUS_LABEL } from '../util/format';

const ACCESS_LABEL: Record<Access, string> = { admin: 'Admin', uhd: 'User-Help-Desk', none: 'Kein Zugang' };

type Pending = { user: AdminUser; action: 'password' | 'otp' | 'disable' | 'enable' | 'logout' | 'access'; access?: Access };

const CONFIRM: Record<Pending['action'], (p: Pending) => { title: string; text: string; button: string }> = {
  password: (p) => ({ title: 'Kennwort zurücksetzen?', text: `${p.user.name} erhält ein temporäres Kennwort und muss bei der nächsten Anmeldung ein eigenes vergeben. Alle Sitzungen werden beendet.`, button: 'Zurücksetzen' }),
  otp: (p) => ({ title: 'Zweiten Faktor zurücksetzen?', text: `Die Authenticator-App von ${p.user.name} wird entfernt (z. B. Handy verloren). Bei der nächsten Anmeldung richtet ${p.user.name.split(' ')[0]} sie neu ein. Alle Sitzungen werden beendet.`, button: '2FA zurücksetzen' }),
  disable: (p) => ({ title: 'Konto sperren?', text: `${p.user.name} kann sich danach nirgends mehr anmelden (auch nicht im Service-Portal), bis das Konto wieder entsperrt wird. Laufende Sitzungen werden beendet.`, button: 'Sperren' }),
  enable: (p) => ({ title: 'Konto entsperren?', text: `${p.user.name} kann sich wieder anmelden.`, button: 'Entsperren' }),
  logout: (p) => ({ title: 'Alle Sitzungen beenden?', text: `${p.user.name} wird überall abgemeldet.`, button: 'Abmelden' }),
  access: (p) => ({ title: p.access === 'none' ? 'Werkbank-Zugang entziehen?' : `Zugang „${ACCESS_LABEL[p.access!]}“ vergeben?`,
    text: p.access === 'none' ? `${p.user.name} verliert den Zugang zur Werkbank sofort (Sitzungen werden beendet). Das Konto selbst bleibt bestehen.`
      : `${p.user.name} erhält den Zugang „${ACCESS_LABEL[p.access!]}“. Ohne eingerichteten zweiten Faktor wird die Einrichtung bei der nächsten Anmeldung verlangt.`,
    button: p.access === 'none' ? 'Entziehen' : 'Vergeben' }),
};

function UserRow({ u, self, onAction }: { u: AdminUser; self: boolean; onAction: (p: Pending) => void }) {
  const member = u.access !== 'none';
  return (
    <tr className={u.enabled ? '' : 'row-muted'}>
      <td>
        <div className="body-m"><strong>{u.name}</strong>{self ? <span className="chip tone-neutral chip-inline">Sie</span> : null}</div>
        <div className="body-s muted">{u.username}{u.email ? ` · ${u.email}` : ''}</div>
      </td>
      <td>
        <select className="select select-compact" aria-label={`Zugang für ${u.name}`} value={u.access} disabled={self}
          onChange={(e) => onAction({ user: u, action: 'access', access: e.target.value as Access })}>
          {(['admin', 'uhd', 'none'] as Access[]).map((a) => <option key={a} value={a}>{ACCESS_LABEL[a]}</option>)}
        </select>
      </td>
      <td>{!member ? <span className="muted">–</span> : u.otp ? <span className="chip status tone-success">eingerichtet</span>
        : u.otpPending ? <span className="chip status tone-warning">bei nächster Anmeldung</span> : <span className="chip status tone-error">fehlt</span>}</td>
      <td>{u.enabled ? <span className="chip status tone-success">aktiv</span> : <span className="chip status tone-error">gesperrt</span>}</td>
      <td className="actions">
        {member && !self ? (
          <>
            <button className="icon-btn" title="Kennwort zurücksetzen" aria-label={`Kennwort zurücksetzen: ${u.name}`} onClick={() => onAction({ user: u, action: 'password' })}><Icon name="key" /></button>
            <button className="icon-btn" title="Zweiten Faktor zurücksetzen" aria-label={`2FA zurücksetzen: ${u.name}`} disabled={!u.otp} onClick={() => onAction({ user: u, action: 'otp' })}><Icon name="device_mobile_off" /></button>
            <button className="icon-btn" title="Alle Sitzungen beenden" aria-label={`Abmelden: ${u.name}`} onClick={() => onAction({ user: u, action: 'logout' })}><Icon name="logout" /></button>
            {u.enabled
              ? <button className="icon-btn danger-text" title="Konto sperren" aria-label={`Sperren: ${u.name}`} onClick={() => onAction({ user: u, action: 'disable' })}><Icon name="user_off" /></button>
              : <button className="icon-btn" title="Konto entsperren" aria-label={`Entsperren: ${u.name}`} onClick={() => onAction({ user: u, action: 'enable' })}><Icon name="user_check" /></button>}
          </>
        ) : null}
      </td>
    </tr>
  );
}

function Users() {
  const { me } = useAuth();
  const snack = useSnackbar();
  const status = useApi(() => api.get<{ enabled: boolean }>('/api/admin/users/status'), []);
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const list = useApi(() => (status.data?.enabled ? api.get<AdminUserList>('/api/admin/users', { q: term }) : Promise.resolve(null)), [status.data?.enabled, term]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [tempPw, setTempPw] = useState<{ name: string; pw: string } | null>(null);
  const { busy, error, save, setError } = useSaver();

  if (status.data && !status.data.enabled) {
    return (
      <EmptyState icon="users_group" title="Nutzerverwaltung ist noch nicht eingerichtet">
        <p className="muted">Dafür braucht die Werkbank einen eigenen Keycloak-Client mit minimalen Rechten. Einrichten mit <code>WERKBANK_USER_ADMIN=1 node scripts/keycloak-client.mjs</code> – siehe Installationsanleitung, Abschnitt „Nutzerverwaltung“.</p>
      </EmptyState>
    );
  }

  const run = async () => {
    if (!pending) return;
    const { user: u, action } = pending;
    const base = `/api/admin/users/${u.id}`;
    const ok = await save(async () => {
      if (action === 'password') {
        const r = await api.post<{ temporaryPassword: string }>(`${base}/password-reset`);
        setTempPw({ name: u.name, pw: r.temporaryPassword });
      } else if (action === 'otp') await api.post(`${base}/otp-reset`);
      else if (action === 'logout') await api.post(`${base}/logout`);
      else if (action === 'disable' || action === 'enable') await api.put(`${base}/enabled`, { enabled: action === 'enable' });
      else await api.put(`${base}/access`, { access: pending.access });
    }, { password: 'Kennwort zurückgesetzt', otp: 'Zweiter Faktor zurückgesetzt', logout: 'Sitzungen beendet', disable: 'Konto gesperrt', enable: 'Konto entsperrt', access: 'Zugang geändert' }[action]);
    if (ok) { setPending(null); list.reload(); }
  };
  const c = pending ? CONFIRM[pending.action](pending) : null;
  const users = list.data?.users ?? [];

  return (
    <>
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0">Konten kommen aus dem Keycloak des Service-Portals. Hier vergeben Sie den Werkbank-Zugang und helfen bei Kennwort und zweitem Faktor.
          {list.data ? ` ${list.data.adminCount} Admin${list.data.adminCount === 1 ? '' : 's'}, ${list.data.uhdCount} UHD.` : ''}</p>
        <form className="row nowrap" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()); }}>
          <input className="input search-input" type="search" placeholder="Konto suchen (Name, Anmeldename, E-Mail)" aria-label="Konto suchen" value={q}
            onChange={(e) => { setQ(e.target.value); if (!e.target.value) setTerm(''); }} />
          <button className="btn tonal" type="submit"><Icon name="search" size={20} /> Suchen</button>
        </form>
      </div>
      <ErrorBanner error={list.error ?? status.error} />
      {term ? <p className="body-s muted">Suchergebnis für „{term}“ – auch Konten ohne Werkbank-Zugang. <button className="btn text small" onClick={() => { setQ(''); setTerm(''); }}>Zurück zu den Mitgliedern</button></p> : null}
      {list.loading && !list.data ? <ListSkeleton rows={4} /> : null}
      {list.data && users.length === 0 ? <EmptyState icon="search" title="Keine Konten gefunden" /> : null}
      {users.length ? (
        <div className="table-wrap">
          <table className="data users-table">
            <thead><tr><th>Konto</th><th>Werkbank-Zugang</th><th>Zweiter Faktor</th><th>Status</th><th><span className="sr-only">Aktionen</span></th></tr></thead>
            <tbody>{users.map((u) => <UserRow key={u.id} u={u} self={u.id === me.sub} onAction={(p) => { setError(null); setPending(p); }} />)}</tbody>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">Kennwort, 2FA und Sperre nur für Konten mit Werkbank-Zugang; alle anderen verwaltet das Service-Portal. Das eigene Konto und der letzte Admin sind geschützt. Jede Änderung steht im Protokoll.</p>

      <Dialog open={!!pending} title={c?.title ?? ''} onClose={() => setPending(null)}
        actions={<>
          <button className="btn text" onClick={() => setPending(null)}>Abbrechen</button>
          <button className={`btn ${pending?.action === 'disable' || pending?.access === 'none' ? 'danger' : 'filled'}`} disabled={busy} onClick={() => void run()}>{c?.button}</button>
        </>}>
        <ErrorBanner error={error} />
        <p className="body-m mt-0">{c?.text}</p>
      </Dialog>
      <Dialog open={!!tempPw} title="Temporäres Kennwort" onClose={() => setTempPw(null)}
        actions={<button className="btn filled" onClick={() => setTempPw(null)}>Fertig</button>}>
        <p className="body-m mt-0">Für <strong>{tempPw?.name}</strong>. Es wird nur jetzt angezeigt – bitte persönlich oder telefonisch weitergeben, nicht per E-Mail.</p>
        <div className="row secret-row">
          <code className="secret mono">{tempPw?.pw}</code>
          <button className="icon-btn" aria-label="Kennwort kopieren" title="Kopieren" onClick={async () => { await navigator.clipboard.writeText(tempPw!.pw); snack('Kennwort kopiert'); }}><Icon name="copy" /></button>
        </div>
      </Dialog>
    </>
  );
}

const CHECK_TONE: Record<HardeningCheck['status'], string> = { pass: 'tone-success', fail: 'tone-error', warn: 'tone-warning', info: 'tone-neutral', na: 'tone-neutral' };
const CHECK_LABEL: Record<HardeningCheck['status'], string> = { pass: 'erfüllt', fail: 'Abweichung', warn: 'Hinweis', info: 'Info', na: 'n. a.' };

function CheckTable({ checks }: { checks: HardeningCheck[] }) {
  const [onlyIssues, setOnlyIssues] = useState(false);
  const shown = onlyIssues ? checks.filter((c) => c.status === 'fail' || c.status === 'warn') : checks;
  const sections = [...new Set(shown.map((c) => c.section))];
  return (
    <>
      <label className="checkbox"><input type="checkbox" className="switch" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> Nur Abweichungen und Hinweise</label>
      {sections.length === 0 ? <p className="muted body-m">Keine Abweichungen.</p> : null}
      {sections.map((s) => (
        <div key={s} className="card outlined hard-section">
          <h3 className="title-s mt-0">{s}</h3>
          <ul className="hard-list">
            {shown.filter((c) => c.section === s).map((c, i) => (
              <li key={`${c.title}-${i}`} className={`hard-item ${c.status}`}>
                <span className={`chip status ${CHECK_TONE[c.status]}`}>{CHECK_LABEL[c.status]}</span>
                <span className="stack gap-xs"><span className="body-m">{c.title}</span>{c.detail ? <span className="body-s muted">{c.detail}</span> : null}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

function Hardening() {
  const { data, error, loading, reload } = useApi(() => api.get<HardeningData>('/api/admin/hardening'), []);
  if (!data) return <><ErrorBanner error={error} />{loading ? <ListSkeleton rows={5} /> : null}</>;
  const s = data.summary;
  return (
    <>
      <div className="kpi-row">
        <div className={`kpi ${s.fail ? 'tone-error' : s.warn ? 'tone-warning' : 'tone-success'}`}><Icon name={s.fail ? 'shield_x' : 'shield_check'} size={28} />
          <div><div className="value">{s.score === null ? '–' : `${s.score} %`}</div><div className="label">Prüfungen erfüllt</div></div></div>
        <div className="kpi tone-success"><Icon name="check" size={28} /><div><div className="value">{s.pass}</div><div className="label">erfüllt</div></div></div>
        <div className="kpi tone-error"><Icon name="close" size={28} /><div><div className="value">{s.fail}</div><div className="label">Abweichungen</div></div></div>
        <div className="kpi tone-warning"><Icon name="warning" size={28} /><div><div className="value">{s.warn}</div><div className="label">Hinweise</div></div></div>
      </div>
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0">
          {data.host ? <>Server <strong className="mono">{data.host.hostname}</strong> · Bericht vom {fmtDateTime(data.host.generatedAt)} ({fmtRelative(data.host.generatedAt)})</> : 'Noch kein Bericht vom Server.'}
          {data.host?.stale ? <span className="chip tone-warning chip-inline">veraltet</span> : null}
        </p>
        <button className="btn tonal" onClick={reload}><Icon name="refresh" size={20} /> Neu laden</button>
      </div>
      {!data.host ? (
        <div className="card outlined stack">
          <p className="body-m mt-0">Der Bericht entsteht stündlich auf dem Server (root-Timer, nur lesend eingebunden). Einrichten mit:</p>
          <pre className="code-out">sudo fedora-hardening/scripts/install-security-report.sh</pre>
          <p className="body-s muted mb-0">harden.sh richtet ihn automatisch ein. In der .env muss SECURITY_REPORT_DIR auf /var/lib/werkbank-security zeigen.</p>
        </div>
      ) : null}
      <h2 className="title-l">Server (BSI IT-Grundschutz SYS.1.1/SYS.1.3, CIS)</h2>
      {data.checks.length ? <CheckTable checks={data.checks} /> : <p className="muted body-m">–</p>}
      <h2 className="title-l">Anwendung</h2>
      <CheckTable checks={data.app} />
    </>
  );
}

function PublicStatusInfo() {
  const { data, error, loading } = useApi(() => api.get<(MonitorListItem & { public_name: string | null; public_group: string })[]>('/api/monitors'), []);
  const pub = (data ?? []).filter((m) => m.public_name);
  const href = DEMO && import.meta.env.VITE_HASH_ROUTER === '1' ? '#/status' : '/status';
  return (
    <>
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0">Die Statusseite zeigt Nutzerinnen und Nutzern ohne Anmeldung, ob die wichtigsten Dienste laufen – nur mit öffentlichem Namen, Status und Verfügbarkeit. Welche Netze sie erreichen, legt der Proxy fest (STATUS_ALLOW_CIDR).</p>
        <a className="btn tonal" href={href} target="_blank" rel="noopener noreferrer"><Icon name="external" size={20} /> Statusseite öffnen</a>
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton rows={3} /> : null}
      {data && pub.length === 0 ? <EmptyState icon="world" title="Noch nichts öffentlich"><p className="muted">Beim Bearbeiten eines Monitors „Auf der öffentlichen Statusseite zeigen“ einschalten.</p></EmptyState> : null}
      {pub.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Öffentlicher Name</th><th>Öffentliche Gruppe</th><th>Interner Monitor</th><th>Status</th></tr></thead>
            <tbody>{pub.map((m) => (
              <tr key={m.id}><td><strong>{m.public_name}</strong></td><td>{m.public_group || '–'}</td>
                <td><Link to={`/monitore/${m.id}`}>{m.name}</Link></td><td><span className="row nowrap"><StatusDot status={m.status} /> {STATUS_LABEL[m.status]}</span></td></tr>
            ))}</tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

export default function Settings({ tab = 'users' }: { tab?: 'users' | 'hardening' | 'status' }) {
  return (
    <>
      <PageHead title="Einstellungen" sub="Nutzer, Server-Härtung und öffentliche Statusseite" />
      <nav className="tabs" aria-label="Bereiche">
        <NavLink to="/einstellungen" end className="tab"><Icon name="users_group" size={20} /> Nutzer</NavLink>
        <NavLink to="/einstellungen/haertung" className="tab"><Icon name="shield_check" size={20} /> Härtung</NavLink>
        <NavLink to="/einstellungen/statusseite" className="tab"><Icon name="world" size={20} /> Statusseite</NavLink>
      </nav>
      {tab === 'users' ? <Users /> : tab === 'hardening' ? <Hardening /> : <PublicStatusInfo />}
    </>
  );
}
