/**
 * Patch-Stand je Server: Übersicht der Agent-Meldungen, Detail mit offenen Paketen,
 * Agent-Token anlegen/erneuern (einmal angezeigt) und widerrufen (nur Admins).
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { setPendingAgentToken } from '../util/agentSetup';
import { api } from '../api/client';
import type { PatchDetail, PatchHost, PatchList } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, Segmented, useApi, useSnackbar } from '../components/ui';
import { fmtDateTime, fmtRelative } from '../util/format';

type State = 'none' | 'stale' | 'security' | 'reboot' | 'updates' | 'ok';
const STATE: Record<State, { label: string; tone: string; icon: string }> = {
  none: { label: 'Kein Agent', tone: 'tone-neutral', icon: 'plug_off' },
  stale: { label: 'Meldet nicht', tone: 'tone-warning', icon: 'alert_triangle' },
  security: { label: 'Sicherheitsupdates', tone: 'tone-error', icon: 'shield' },
  reboot: { label: 'Neustart nötig', tone: 'tone-warning', icon: 'refresh' },
  updates: { label: 'Updates offen', tone: 'tone-secondary', icon: 'download' },
  ok: { label: 'Aktuell', tone: 'tone-success', icon: 'circle_check' },
};

export function patchState(h: PatchHost, staleHours: number): State {
  if (!h.token_hint && !h.reported_at) return 'none';
  if (!h.reported_at || Date.now() - Date.parse(h.reported_at) > staleHours * 3600_000) return 'stale';
  if ((h.updates_security ?? 0) > 0) return 'security';
  if (h.reboot_required) return 'reboot';
  if ((h.updates_total ?? 0) > 0) return 'updates';
  return 'ok';
}

const fmtUptime = (s: number | null) => (s == null ? '–' : s >= 86400 ? `${Math.floor(s / 86400)} T` : `${Math.floor(s / 3600)} h`);
const isWindows = (h: PatchHost) => h.pkg_manager === 'windows' || /windows/i.test(h.os);

function InstallHelp({ token, host }: { token: string; host: PatchHost }) {
  const origin = window.location.origin;
  // Vorläufiges Zertifikat erkennen: curl/Invoke-WebRequest auf dem Zielserver würden es ablehnen
  const tls = useApi(() => api.get<{ active: { selfSigned: boolean } | null }>('/api/admin/tls'), []);
  const selfSigned = Boolean(tls.data?.active?.selfSigned);
  const certWarning = selfSigned ? (
    <div className="banner tone-warning"><Icon name="alert_triangle" /><div>
      Die Werkbank nutzt noch das <strong>vorläufige selbstsignierte Zertifikat</strong>. curl bzw. PowerShell auf dem Zielserver lehnen es ab
      („self-signed certificate“). Zuerst unter <Link to="/einstellungen/zertifikat">Einstellungen → Zertifikat</Link> das
      PKI-Zertifikat (.p12) hochladen, dann diese Befehle ausführen.
    </div></div>
  ) : null;
  if (isWindows(host)) {
    return (
      <div className="stack">
        {certWarning}
        <p className="body-m mt-0">Auf <strong>{host.hostname}</strong> in einer PowerShell als Administrator:</p>
        <pre className="code-block">{`New-Item -ItemType Directory -Force C:\\ProgramData\\WerkbankAgent | Out-Null
Invoke-WebRequest ${origin}/agent/werkbank-patch-agent.ps1 -OutFile C:\\ProgramData\\WerkbankAgent\\werkbank-patch-agent.ps1
Set-Content -NoNewline -Path C:\\ProgramData\\WerkbankAgent\\token -Value '${token}'
C:\\ProgramData\\WerkbankAgent\\werkbank-patch-agent.ps1 -Install -Url ${origin}`}</pre>
        <p className="body-s muted mb-0">-Install setzt die Rechte der Token-Datei auf SYSTEM/Administratoren und legt eine stündliche Aufgabe an.</p>
      </div>
    );
  }
  return (
    <div className="stack">
      {certWarning}
      <p className="body-m mt-0">Auf <strong>{host.hostname}</strong> mit einem sudo-berechtigten Konto – alles auf einmal einfügen (läuft komplett als root):</p>
      <pre className="code-block">{`sudo bash -s <<'WERKBANK_AGENT'
set -e
curl -fsSLo /usr/local/sbin/werkbank-patch-agent ${origin}/agent/werkbank-patch-agent.sh
chmod 0755 /usr/local/sbin/werkbank-patch-agent
install -d -m 0700 /etc/werkbank-agent
umask 077; printf '%s\\n' '${token}' > /etc/werkbank-agent/token
printf 'WERKBANK_URL=%s\\n' '${origin}' > /etc/werkbank-agent/agent.conf
/usr/local/sbin/werkbank-patch-agent --install-timer
WERKBANK_AGENT`}</pre>
      <p className="body-s muted mb-0">
        Der Timer meldet stündlich. Benötigt curl; jq wird genutzt, wenn vorhanden. Die Werkbank nimmt Download und Meldung nur
        aus dem Netz <code>AGENT_ALLOW_CIDR</code> an (Installationskonfiguration, sonst HTTP 403). Kennt der Zielserver die CA des
        Werkbank-Zertifikats nicht (z. B. Bw-PKI), die CA-Kette dort nach <code>/etc/pki/ca-trust/source/anchors/</code> (Debian:
        <code>/usr/local/share/ca-certificates/*.crt</code>) legen und <code>update-ca-trust</code> bzw. <code>update-ca-certificates</code> ausführen –
        oder <code>WERKBANK_CA=/pfad/ca.pem</code> in <code>/etc/werkbank-agent/agent.conf</code> eintragen.
      </p>
    </div>
  );
}

function PatchDialog({ hostId, onClose, onChanged }: { hostId: string; onClose: () => void; onChanged: () => void }) {
  const { me } = useAuth();
  const snack = useSnackbar();
  const { data, error, reload } = useApi(() => api.get<PatchDetail>(`/api/patches/${hostId}`), [hostId]);
  const [token, setToken] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [onlySec, setOnlySec] = useState(false);
  const nav = useNavigate();
  // Per SSH einrichten: Token (neu) erzeugen, nur im Speicher des Tabs merken, Verbindungsdialog öffnen; das Terminal erledigt den Rest
  const viaSsh = async () => {
    let tk = token;
    if (!tk) {
      if (data?.token_hint && !window.confirm('Neues Token erzeugen? Das bisherige Token wird sofort ungültig.')) return;
      try { tk = (await api.post<{ token: string }>(`/api/patches/${hostId}/token`)).token; onChanged(); } catch (e) { setErr(e); return; }
    }
    setPendingAgentToken(hostId, tk);
    nav(`/ssh?verbinden=${encodeURIComponent(hostId)}&agent=1`);
  };
  const issue = async () => {
    if (data?.token_hint && !window.confirm('Neues Token erzeugen? Das bisherige Token wird sofort ungültig.')) return;
    try { const r = await api.post<{ token: string }>(`/api/patches/${hostId}/token`); setToken(r.token); reload(); onChanged(); } catch (e) { setErr(e); }
  };
  const revoke = async () => {
    if (!window.confirm('Token widerrufen? Der Agent kann danach nicht mehr melden.')) return;
    try { await api.del(`/api/patches/${hostId}/token`); snack('Token widerrufen'); setToken(null); reload(); onChanged(); } catch (e) { setErr(e); }
  };
  const pkgs = (data?.packages ?? []).filter((p) => !onlySec || p.security);
  const st = data ? patchState(data, data.staleHours) : null;
  return (
    <Dialog open wide title={data ? `Patch-Stand ${data.hostname}` : 'Patch-Stand'} onClose={onClose}
      actions={<>
        {me.role === 'admin' && data?.token_hint ? <button className="btn text danger-text" onClick={() => void revoke()}><Icon name="plug_off" size={20} /> Token widerrufen</button> : null}
        <span className="grow" />
        {me.role === 'admin' ? <button className="btn tonal" onClick={() => void issue()}><Icon name="key" size={20} /> {data?.token_hint ? 'Token erneuern' : 'Agent einrichten'}</button> : null}
        {/* nur solange kein Token existiert (nach dem Widerrufen wieder); ein gerade erzeugtes Token hat den Knopf im Token-Kasten */}
        {me.role === 'admin' && data && !isWindows(data) && !data.token_hint ? (
          <button className="btn filled" onClick={() => void viaSsh()} title="Token erzeugen, per SSH verbinden, Zertifikat vertrauen und Agent installieren – das Token wird automatisch eingegeben">
            <Icon name="terminal" size={20} /> Per SSH einrichten</button>
        ) : null}
        <button className="btn text" onClick={onClose}>Schließen</button>
      </>}>
      <ErrorBanner error={error ?? err} />
      {!data ? <ListSkeleton rows={3} /> : (
        <div className="stack">
          {token ? (
            <div className="card outlined stack">
              <div className="banner tone-warning"><Icon name="key" /><div>Token wird <strong>nur jetzt</strong> angezeigt. In der Werkbank liegt nur ein Hash.</div></div>
              <div className="field"><label htmlFor="pt">Agent-Token</label><input id="pt" className="input mono" readOnly value={token} onFocus={(e) => e.target.select()} /></div>
              {!isWindows(data) ? <p className="body-s mb-0">Oder ohne Abtippen: <button className="btn text" onClick={() => void viaSsh()}><Icon name="terminal" size={18} /> Per SSH einrichten</button> – verbindet sich, vertraut dem Werkbank-Zertifikat und installiert den Agent mit diesem Token.</p> : null}
              <InstallHelp token={token} host={data} />
            </div>
          ) : null}
          <div className="row wrap">
            {st ? <span className={`chip status ${STATE[st].tone}`}><Icon name={STATE[st].icon} size={16} /> {STATE[st].label}</span> : null}
            {data.token_hint ? <span className="chip">Token …{data.token_hint}</span> : null}
            {data.agent_version ? <span className="chip">Agent {data.agent_version}</span> : null}
          </div>
          <dl className="kv">
            <dt>Letzte Meldung</dt><dd>{data.reported_at ? `${fmtDateTime(data.reported_at)} (${fmtRelative(data.reported_at)})` : 'noch keine'}{data.last_ip ? ` von ${data.last_ip}` : ''}</dd>
            <dt>Betriebssystem</dt><dd>{[data.os_name, data.os_version].filter(Boolean).join(' ') || data.os || '–'}</dd>
            <dt>Kernel</dt><dd className="mono">{data.kernel_running ?? '–'}{data.kernel_latest && data.kernel_latest !== data.kernel_running ? <span className="muted"> → installiert {data.kernel_latest}</span> : null}</dd>
            <dt>Offene Updates</dt><dd>{data.updates_total ?? '–'}{data.updates_security ? <strong className="err-text"> · davon {data.updates_security} Sicherheit</strong> : null}</dd>
            {data.security_since ? <><dt>Sicherheitsupdates offen seit</dt><dd>{fmtDateTime(data.security_since)} (Frist {data.securityDays} Tage)</dd></> : null}
            <dt>Neustart nötig</dt><dd>{data.reboot_required == null ? '–' : data.reboot_required ? 'ja' : 'nein'}</dd>
            <dt>Zuletzt aktualisiert</dt><dd>{fmtDateTime(data.last_update_at)}</dd>
            <dt>Laufzeit</dt><dd>{fmtUptime(data.uptime_s)}</dd>
          </dl>
          {data.packages.length ? (
            <>
              <div className="row between wrap">
                <h3 className="title-m mb-0">Offene Pakete ({data.packages.length})</h3>
                <Segmented value={onlySec ? 'sec' : 'all'} onChange={(v) => setOnlySec(v === 'sec')} label="Filter"
                  options={[{ value: 'all', label: 'Alle' }, { value: 'sec', label: 'Nur Sicherheit' }]} />
              </div>
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>Paket</th><th>Installiert</th><th>Verfügbar</th><th>Art</th></tr></thead>
                  <tbody>{pkgs.map((p) => (
                    <tr key={p.name}><td className="mono">{p.name}</td><td className="mono">{p.from || '–'}</td><td className="mono">{p.to || '–'}</td>
                      <td>{p.security ? <span className="chip tone-error">Sicherheit</span> : <span className="chip">Update</span>}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </>
          ) : null}
          {!data.token_hint && !data.reported_at ? (
            <EmptyState icon="plug" title="Für diesen Server ist noch kein Agent eingerichtet">
              {me.role === 'admin' ? <p className="body-m muted">„Agent einrichten“ erzeugt ein Token und zeigt die Befehle für Linux bzw. Windows.</p> : null}
            </EmptyState>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}

export default function Patches() {
  const { data, error, loading, reload } = useApi(() => api.get<PatchList>('/api/patches'), []);
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'attention' | 'none'>('all');
  const wanted = params.get('host');
  useEffect(() => { if (wanted) { setOpen(wanted); setParams({}, { replace: true }); } }, [wanted, setParams]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const order: State[] = ['security', 'stale', 'reboot', 'updates', 'ok', 'none'];
    return (data?.hosts ?? [])
      .map((h) => ({ h, s: patchState(h, data!.staleHours) }))
      .filter(({ h, s }) => (filter === 'all' || (filter === 'none' ? s === 'none' : ['security', 'stale', 'reboot'].includes(s)))
        && (!needle || [h.hostname, h.ip, h.os, h.os_name ?? ''].some((v) => v.toLowerCase().includes(needle))))
      .sort((a, b) => order.indexOf(a.s) - order.indexOf(b.s) || a.h.hostname.localeCompare(b.h.hostname));
  }, [data, q, filter]);
  const count = (s: State) => (data?.hosts ?? []).filter((h) => patchState(h, data!.staleHours) === s).length;

  return (
    <>
      {data ? (
        <div className="kpi-row">
          {(['security', 'reboot', 'stale', 'ok'] as State[]).map((s) => (
            <div key={s} className={`kpi ${STATE[s].tone}`}><Icon name={STATE[s].icon} size={28} />
              <div><div className="value">{count(s)}</div><div className="label">{STATE[s].label}</div></div></div>
          ))}
        </div>
      ) : null}
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hostname, IP, Betriebssystem …" aria-label="Server suchen" /></div>
        <Segmented value={filter} onChange={setFilter} label="Filter"
          options={[{ value: 'all', label: 'Alle' }, { value: 'attention', label: 'Handlungsbedarf' }, { value: 'none', label: 'Ohne Agent' }]} />
      </div>
      <ErrorBanner error={error} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !rows.length ? <EmptyState icon="shield" title={data.hosts.length ? 'Keine Treffer' : 'Noch keine Server erfasst'} /> : null}
      {rows.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Stand</th><th>Hostname</th><th>Betriebssystem</th><th>Updates</th><th>Sicherheit</th><th>Neustart</th><th>Kernel</th><th>Letzte Meldung</th></tr></thead>
            <tbody>
              {rows.map(({ h, s }) => (
                <tr key={h.host_id} className="clickable" tabIndex={0} onClick={() => setOpen(h.host_id)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(h.host_id); }}>
                  <td><span className={`chip status ${STATE[s].tone}`}><Icon name={STATE[s].icon} size={16} /> {STATE[s].label}</span></td>
                  <td className="mono"><strong>{h.hostname}</strong><div className="body-s muted">{h.ip}</div></td>
                  <td>{[h.os_name, h.os_version].filter(Boolean).join(' ') || h.os || <span className="muted">–</span>}</td>
                  <td>{h.updates_total ?? '–'}</td>
                  <td>{h.updates_security ? <strong className="err-text">{h.updates_security}</strong> : h.updates_security ?? '–'}
                    {h.security_since ? <div className="body-s muted">seit {fmtRelative(h.security_since)}</div> : null}</td>
                  <td>{h.reboot_required == null ? '–' : h.reboot_required ? <span className="chip tone-warning">ja</span> : 'nein'}</td>
                  <td className="mono body-s">{h.kernel_running ?? '–'}</td>
                  <td title={fmtDateTime(h.reported_at)}>{h.reported_at ? fmtRelative(h.reported_at) : <span className="muted">nie</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="body-s muted">
        Der Agent meldet stündlich per Token{data?.strictIp ? ', nur von der im Inventar hinterlegten IP-Adresse' : ''}. „Meldet nicht“ nach {data?.staleHours ?? 48} h ohne Meldung; Sicherheitsupdates sollen innerhalb von {data?.securityDays ?? 7} Tagen eingespielt sein.
      </p>
      {open ? <PatchDialog hostId={open} onClose={() => setOpen(null)} onChanged={reload} /> : null}
    </>
  );
}
