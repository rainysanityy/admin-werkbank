/**
 * Patch-Stand je Server: Übersicht der Agent-Meldungen, Detail mit offenen Paketen,
 * Agent-Token anlegen/erneuern (einmal angezeigt) und widerrufen (nur Admins).
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { setPendingAgentToken } from '../util/agentSetup';
import { api, saveBlob } from '../api/client';
import type { PatchDetail, PatchHost, PatchList, PatchPackage, PatchSeverity } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { useSites } from '../components/sites';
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
  const { me } = useAuth();
  // Vorläufiges Zertifikat erkennen: curl/Invoke-WebRequest auf dem Zielserver würden es ablehnen
  const tls = useApi(() => api.get<{ active: { selfSigned: boolean } | null; caChain?: TlsChain | null }>('/api/patches/tls'), []);
  const selfSigned = Boolean(tls.data?.active?.selfSigned);
  const chain = tls.data?.caChain ?? null;
  const certWarning = selfSigned ? (
    <div className="banner tone-warning"><Icon name="alert_triangle" /><div>
      Die Werkbank nutzt noch das <strong>vorläufige selbstsignierte Zertifikat</strong>. curl bzw. PowerShell auf dem Zielserver lehnen es ab
      („self-signed certificate“). {me.main ? <>Zuerst unter <Link to="/einstellungen/zertifikat">Einstellungen → Zertifikat</Link> das
      PKI-Zertifikat (.p12) hochladen, dann diese Befehle ausführen.</> : 'Bitte die Haupt-Dienststelle, zuerst das PKI-Zertifikat der Werkbank hochzuladen.'}
    </div></div>
  ) : null;
  if (isWindows(host)) {
    return (
      <div className="stack">
        {certWarning}
        {chain ? <WinCaTrust chain={chain} origin={origin} /> : null}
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
      {chain ? <LinuxCaTrust chain={chain} origin={origin} /> : null}
      <p className="body-m mt-0">Auf <strong>{host.hostname}</strong> mit einem sudo-berechtigten Konto – alles auf einmal einfügen (läuft komplett als root):</p>
      <pre className="code-block">{`sudo bash -s <<'WERKBANK_AGENT'
set -e
curl --connect-timeout 10 --max-time 120 -fsSLo /usr/local/sbin/werkbank-patch-agent ${origin}/agent/werkbank-patch-agent.sh
chmod 0755 /usr/local/sbin/werkbank-patch-agent
install -d -m 0700 /etc/werkbank-agent
umask 077; printf '%s\\n' '${token}' > /etc/werkbank-agent/token
printf 'WERKBANK_URL=%s\\n' '${origin}' > /etc/werkbank-agent/agent.conf
/usr/local/sbin/werkbank-patch-agent --install-timer
WERKBANK_AGENT`}</pre>
      <p className="body-s muted mb-0">
        Der Timer meldet stündlich. Benötigt curl; jq wird genutzt, wenn vorhanden. Die Werkbank nimmt Download und Meldung nur
        aus dem Netz <code>AGENT_ALLOW_CIDR</code> an (Installationskonfiguration, sonst HTTP 403). Bequemer per SSH: Schnellbefehle
        <em>Werkbank-Zertifikat vertrauen</em> und <em>Patch-Agent installieren</em> (bzw. <em>Per SSH einrichten</em>).
      </p>
    </div>
  );
}

interface TlsChain { sha256: string; trusted: boolean; certs: { subject: string; fingerprint256: string; root: boolean }[] }
const cnOf = (dn: string) => /CN=([^,]+)/.exec(dn)?.[1] ?? dn;

/** CA-Kette der Werkbank auf dem Zielserver vertrauen (Linux); Prüfsumme aus der Werkbank, altes selbstsigniertes Zertifikat raus */
function LinuxCaTrust({ chain, origin }: { chain: TlsChain; origin: string }) {
  return (
    <details className="ca-trust">
      <summary className="body-m">Zertifikatsfehler (curl 60)? Zuerst der CA-Kette der Werkbank vertrauen ({chain.certs.map((c) => cnOf(c.subject)).join(' → ')})</summary>
      <pre className="code-block">{`curl --noproxy '*' --connect-timeout 10 --max-time 120 -fsSk -o /tmp/werkbank-ca.pem ${origin}/api/agent/ca.pem
[ "$(sha256sum /tmp/werkbank-ca.pem | cut -d' ' -f1)" = '${chain.sha256}' ] || { echo 'ABWEICHUNG'; rm -f /tmp/werkbank-ca.pem; false; } && \\
sudo rm -f /etc/pki/ca-trust/source/anchors/werkbank.crt /usr/local/share/ca-certificates/werkbank.crt && \\
if command -v update-ca-trust >/dev/null; then sudo install -m 0644 /tmp/werkbank-ca.pem /etc/pki/ca-trust/source/anchors/werkbank-ca.pem && sudo update-ca-trust; \\
else awk '/BEGIN CERT/{n++} {print > ("/tmp/werkbank-ca-" n ".crt")}' /tmp/werkbank-ca.pem && sudo install -m 0644 /tmp/werkbank-ca-*.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates; fi
rm -f /tmp/werkbank-ca*.pem /tmp/werkbank-ca-*.crt`}</pre>
      <p className="body-s muted mb-0">Die Prüfsumme stammt aus dieser Seite; weicht die geladene Datei ab, wird nichts übernommen.</p>
    </details>
  );
}

/** Dasselbe für Windows (PowerShell 5.1 und 7): Wurzel nach „Vertrauenswürdige Stammzertifizierungsstellen“, Zwischen-CAs nach „Zwischenzertifizierungsstellen“ */
function WinCaTrust({ chain, origin }: { chain: TlsChain; origin: string }) {
  const host = new URL(origin).hostname;
  return (
    <details className="ca-trust">
      <summary className="body-m">Zertifikatsfehler? Zuerst der CA-Kette der Werkbank vertrauen ({chain.certs.map((c) => cnOf(c.subject)).join(' → ')}) – auf Domänen-Servern meist schon per GPO vorhanden</summary>
      <pre className="code-block">{`$f = "$env:TEMP\\werkbank-ca.pem"; $k = @{}; [Net.WebRequest]::DefaultWebProxy = [Net.WebProxy]::new()
if ($PSVersionTable.PSVersion.Major -ge 6) { $k.SkipCertificateCheck = $true; $k.NoProxy = $true } else { [Net.ServicePointManager]::ServerCertificateValidationCallback = { $true } }
try { Invoke-WebRequest -UseBasicParsing ${origin}/api/agent/ca.pem -OutFile $f @k } finally { [Net.ServicePointManager]::ServerCertificateValidationCallback = $null }
if ((Get-FileHash $f -Algorithm SHA256).Hash -ne '${chain.sha256}') { Remove-Item $f; throw 'ABWEICHUNG - CA-Kette wird nicht übernommen' }
foreach ($m in [regex]::Matches((Get-Content -Raw $f), '-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----')) {
  $c = [Security.Cryptography.X509Certificates.X509Certificate2]::new([Convert]::FromBase64String(($m.Value -replace '-----[A-Z ]+-----', '' -replace '\\s', '')))
  $n = if ($c.Subject -eq $c.Issuer) { 'Root' } else { 'CA' }
  $s = [Security.Cryptography.X509Certificates.X509Store]::new($n, 'LocalMachine'); $s.Open('ReadWrite'); $s.Add($c); $s.Close(); "$n : $($c.Subject)"
}
Get-ChildItem Cert:\\LocalMachine\\Root | Where-Object { $_.Subject -eq $_.Issuer -and $_.Subject -match ('CN=' + [regex]::Escape('${host}')) } | Remove-Item -Verbose
Remove-Item $f`}</pre>
      <p className="body-s muted mb-0">Die Prüfsumme stammt aus dieser Seite. Die letzte Zeile entfernt ein früher importiertes selbstsigniertes Werkbank-Zertifikat. Bei schon eingerichtetem Agent danach <code>Start-ScheduledTask 'Werkbank Patch-Agent'</code>.</p>
    </details>
  );
}

const SEVERITY: Record<Exclude<PatchSeverity, ''>, { label: string; tone: string; rank: number }> = {
  critical: { label: 'Kritisch', tone: 'tone-error', rank: 0 }, important: { label: 'Wichtig', tone: 'tone-error', rank: 1 },
  moderate: { label: 'Mittel', tone: 'tone-warning', rank: 2 }, low: { label: 'Niedrig', tone: 'tone-neutral', rank: 3 },
};
const pkgRank = (p: PatchPackage) => (p.severity ? SEVERITY[p.severity].rank : p.security ? 4 : 5);
/** Agent-Version vergleichen (1.3.0, 1.3.0-win) – Details gibt es ab 1.3. */
export function agentAtLeast(v: string | null | undefined, want: [number, number]): boolean {
  const m = /^(\d+)\.(\d+)/.exec(v ?? ''); if (!m) return false;
  return Number(m[1]) > want[0] || (Number(m[1]) === want[0] && Number(m[2]) >= want[1]);
}
/** CSV der offenen Pakete (Semikolon, UTF-8 mit BOM) – z. B. für das Change-Ticket. */
function packagesCsv(d: PatchDetail): string {
  const q = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['Server', 'Paket', 'Titel', 'Installiert', 'Verfügbar', 'Quelle', 'Art', 'Schweregrad', 'Hinweis', 'CVEs'];
  const rows = d.packages.map((p) => [d.hostname, p.name, p.title ?? '', p.from, p.to, p.repo ?? '', p.security ? 'Sicherheit' : 'Update',
    p.severity ? SEVERITY[p.severity].label : '', p.advisory ?? '', (p.cves ?? []).join(' ')]);
  return '\ufeff' + [head, ...rows].map((r) => r.map(q).join(';')).join('\r\n') + '\r\n';
}
function Cves({ list }: { list: string[] }) {
  const shown = list.slice(0, 2);
  return <span className="mono body-s patch-cves" title={list.join(', ')}>{shown.join(', ')}{list.length > shown.length ? <span className="muted"> +{list.length - shown.length}</span> : null}</span>;
}

function PatchDialog({ hostId, onClose, onChanged }: { hostId: string; onClose: () => void; onChanged: () => void }) {
  const sites = useSites('server');
  const snack = useSnackbar();
  const { data, error, reload } = useApi(() => api.get<PatchDetail>(`/api/patches/${hostId}`), [hostId]);
  const [token, setToken] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [onlySec, setOnlySec] = useState(false);
  // Token und Einrichtung nur für die eigene Dienststelle
  const canEdit = !!data && sites.canEdit(data.site_id);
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
  const [pq, setPq] = useState('');
  const pkgs = useMemo(() => {
    const n = pq.trim().toLowerCase();
    return (data?.packages ?? []).filter((p) => (!onlySec || p.security)
      && (!n || [p.name, p.title ?? '', p.repo ?? '', p.advisory ?? '', ...(p.cves ?? [])].some((v) => v.toLowerCase().includes(n))))
      .slice().sort((a, b) => pkgRank(a) - pkgRank(b) || a.name.localeCompare(b.name));
  }, [data, onlySec, pq]);
  const det = data?.details ?? {};
  const allCves = new Set((data?.packages ?? []).flatMap((p) => p.cves ?? []));
  const sevCount = (s: PatchSeverity) => (data?.packages ?? []).filter((p) => p.severity === s).length;
  const hasExtra = (data?.packages ?? []).some((p) => p.repo || p.advisory || p.severity || p.cves?.length || p.title);
  const st = data ? patchState(data, data.staleHours) : null;
  return (
    <Dialog open wide title={data ? `Patch-Stand ${data.hostname}` : 'Patch-Stand'} onClose={onClose}
      actions={<>
        {canEdit && data.token_hint ? <button className="btn text danger-text" onClick={() => void revoke()}><Icon name="plug_off" size={20} /> Token widerrufen</button> : null}
        <span className="grow" />
        {canEdit ? <button className="btn tonal" onClick={() => void issue()}><Icon name="key" size={20} /> {data?.token_hint ? 'Token erneuern' : 'Agent einrichten'}</button> : null}
        {/* nur solange kein Token existiert (nach dem Widerrufen wieder); ein gerade erzeugtes Token hat den Knopf im Token-Kasten */}
        {canEdit && !isWindows(data) && !data.token_hint ? (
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
            {sevCount('critical') ? <span className="chip status tone-error">{sevCount('critical')} kritisch</span> : null}
            {sevCount('important') ? <span className="chip status tone-error">{sevCount('important')} wichtig</span> : null}
            {allCves.size ? <span className="chip status tone-warning" title="Verschiedene CVE-Nummern, die die offenen Updates beheben">{allCves.size} CVE{allCves.size === 1 ? '' : 's'}</span> : null}
          </div>
          {data.reported_at && !agentAtLeast(data.agent_version, [1, 3]) ? (
            <div className="banner tone-info"><Icon name="info" /><div>Agent {data.agent_version || 'alt'} meldet nur die Grundangaben. Ab Agent 1.3 kommen je Paket Quelle, Hinweis, Schweregrad und CVEs dazu, je Server der Grund für den Neustart, neu zu startende Dienste, installierte Kernel, Paketquellen und der Update-Verlauf. Aktualisieren: Schnellbefehl „Patch-Agent neu laden“ unter SSH (Linux) bzw. Skript neu laden (Windows).</div></div>
          ) : null}
          <dl className="kv">
            <dt>Letzte Meldung</dt><dd>{data.reported_at ? `${fmtDateTime(data.reported_at)} (${fmtRelative(data.reported_at)})` : 'noch keine'}{data.last_ip ? ` von ${data.last_ip}` : ''}</dd>
            <dt>Betriebssystem</dt><dd>{[data.os_name, data.os_version].filter(Boolean).join(' ') || data.os || '–'}</dd>
            <dt>Kernel</dt><dd className="mono">{data.kernel_running ?? '–'}{data.kernel_latest && data.kernel_latest !== data.kernel_running ? <span className="muted"> → installiert {data.kernel_latest}</span> : null}</dd>
            <dt>Offene Updates</dt><dd>{data.updates_total ?? '–'}{data.updates_security ? <strong className="err-text"> · davon {data.updates_security} Sicherheit</strong> : null}</dd>
            {data.security_since ? <><dt>Sicherheitsupdates offen seit</dt><dd>{fmtDateTime(data.security_since)} (Frist {data.securityDays} Tage)</dd></> : null}
            <dt>Neustart nötig</dt><dd>{data.reboot_required == null ? '–' : data.reboot_required ? 'ja' : 'nein'}
              {data.reboot_required && det.reboot_reasons?.length ? <ul className="patch-reasons">{det.reboot_reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}</dd>
            {det.services_restart?.length ? <><dt>Dienste neu starten</dt><dd><span className="row wrap gap-xs">{det.services_restart.map((x) => <span key={x} className="chip mono">{x}</span>)}</span>
              <span className="body-s muted">Laufen noch mit alten Bibliotheken – Neustart des Dienstes genügt (sudo systemctl restart …).</span></dd></> : null}
            <dt>Zuletzt aktualisiert</dt><dd>{fmtDateTime(data.last_update_at)}</dd>
            {det.auto_updates !== undefined ? <><dt>Automatische Updates</dt><dd>{det.auto_updates || <span className="muted">nicht eingerichtet</span>}</dd></> : null}
            <dt>Laufzeit</dt><dd>{fmtUptime(data.uptime_s)}</dd>
            {det.kernels?.length ? <><dt>Installierte Kernel</dt><dd className="mono body-s">{det.kernels.map((k) => <div key={k}>{k}{k === data.kernel_running ? <span className="chip chip-inline">läuft</span> : null}</div>)}</dd></> : null}
            {det.repos?.length ? <><dt>Paketquellen</dt><dd className="body-s"><details><summary>{det.repos.length} aktiv</summary><div className="mono">{det.repos.map((r) => <div key={r}>{r}</div>)}</div></details></dd></> : null}
          </dl>
          {det.history?.length ? (
            <div>
              <h3 className="title-s mb-0">Update-Verlauf</h3>
              <p className="body-s muted mt-0">Installierte oder aktualisierte Pakete je Tag (letzte {det.history.length} Tage mit Änderungen)</p>
              <div className="patch-history">{(() => { const max = Math.max(...det.history.map((h) => h.count), 1); return det.history.map((h) => (
                <div key={h.date} className="ph-row"><span className="mono body-s">{h.date.split("-").reverse().join(".")}</span>
                  <span className="ph-bar"><span style={{ width: `${Math.max(3, (100 * h.count) / max)}%` }} /></span><span className="body-s">{h.count}</span></div>)); })()}</div>
            </div>
          ) : null}
          {data.packages.length ? (
            <>
              <div className="row between wrap">
                <h3 className="title-m mb-0">Offene Pakete ({data.packages.length}{data.updates_total && data.updates_total > data.packages.length ? ` von ${data.updates_total}` : ''})</h3>
                <div className="row wrap gap-sm">
                  <Segmented value={onlySec ? 'sec' : 'all'} onChange={(v) => setOnlySec(v === 'sec')} label="Filter"
                    options={[{ value: 'all', label: 'Alle' }, { value: 'sec', label: 'Nur Sicherheit' }]} />
                  <button className="btn outlined" onClick={() => saveBlob(new Blob([packagesCsv(data)], { type: 'text/csv;charset=utf-8' }), `Patch-Stand_${data.hostname.replace(/[^A-Za-z0-9.-]+/g, '_')}.csv`)}>
                    <Icon name="download" size={20} /> CSV</button>
                </div>
              </div>
              {data.packages.length > 12 ? <div className="search"><Icon name="search" /><input className="input" type="search" value={pq} onChange={(e) => setPq(e.target.value)}
                placeholder="Paket, Quelle, Hinweis oder CVE …" aria-label="Pakete durchsuchen" /></div> : null}
              <div className="table-wrap">
                <table className="data patch-pkgs">
                  <thead><tr><th>Paket</th><th>Installiert</th><th>Verfügbar</th>{hasExtra ? <><th>Quelle</th><th>Hinweis / CVEs</th></> : null}<th>Art</th></tr></thead>
                  <tbody>{pkgs.map((p) => (
                    <tr key={p.name}><td><span className="mono">{p.name}</span>{p.title ? <div className="body-s muted">{p.title}</div> : null}</td>
                      <td className="mono">{p.from || '–'}</td><td className="mono">{p.to || '–'}</td>
                      {hasExtra ? <>
                        <td className="body-s">{p.repo || '–'}</td>
                        <td className="body-s">{p.advisory ? <div className="mono">{p.advisory}</div> : null}{p.cves?.length ? <Cves list={p.cves} /> : p.advisory ? null : <span className="muted">–</span>}</td>
                      </> : null}
                      <td>{p.severity ? <span className={`chip status ${SEVERITY[p.severity].tone}`}>{SEVERITY[p.severity].label}</span>
                        : p.security ? <span className="chip tone-error">Sicherheit</span> : <span className="chip">Update</span>}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </>
          ) : null}
          {!data.token_hint && !data.reported_at ? (
            <EmptyState icon="plug" title="Für diesen Server ist noch kein Agent eingerichtet">
              {canEdit ? <p className="body-m muted">„Agent einrichten“ erzeugt ein Token und zeigt die Befehle für Linux bzw. Windows.</p> : null}
            </EmptyState>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}

export default function Patches() {
  const { query, site, showSite } = useSites('server');
  const { data, error, loading, reload } = useApi(() => api.get<PatchList>('/api/patches', query), [site]);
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
                  <td className="mono"><strong>{h.hostname}</strong><div className="body-s muted">{h.ip}</div>{showSite ? <div className="body-s muted">{h.site_name}</div> : null}</td>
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
