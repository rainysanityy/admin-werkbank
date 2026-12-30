import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { HostItem, MonitorInput, MonitorKind } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { defaultTarget, SiteSelect, useSites } from '../components/sites';
import { Icon } from '../components/Icon';
import { Dialog, ErrorBanner, Segmented, useApi, useSaver } from '../components/ui';

export const EMPTY_MONITOR: MonitorInput = {
  name: '', group_name: '', kind: 'http', target: '', port: null, interval_s: 60, timeout_ms: 5000, fail_threshold: 2,
  expect_status: '200-399', keyword: '', verify_tls: true, cert_warn_days: 21, enabled: true, notes: '', host_id: null,
  public_name: null, public_group: '',
};

const KIND_HINT: Record<MonitorKind, string> = {
  http: 'Ruft eine Webseite oder API auf und prüft den Statuscode, optional ein Stichwort und das TLS-Zertifikat.',
  tcp: 'Prüft, ob ein Port Verbindungen annimmt (z. B. SSH 22, LDAPS 636, PostgreSQL 5432).',
  ping: 'ICMP-Echo. Achtung: viele Firewalls blockieren Ping, dann besser TCP verwenden.',
  tls: 'Baut eine TLS-Verbindung auf und warnt vor ablaufenden Zertifikaten (auch für LDAPS, SMTPS, IMAPS).',
};

export function MonitorForm({ open, initial, id, onClose, onSaved }: {
  open: boolean; initial?: MonitorInput; id?: string; onClose: () => void; onSaved: (id?: string) => void;
}) {
  const sites = useSites('uptime');
  const { me } = useAuth();
  const [m, setM] = useState<MonitorInput>(initial ?? EMPTY_MONITOR);
  const { busy, error, save, setError } = useSaver();
  const hosts = useApi(() => (open ? api.get<HostItem[]>('/api/hosts') : Promise.resolve([] as HostItem[])), [open]);
  useEffect(() => {
    if (open) { setM(initial ? { ...initial, public_name: initial.public_name ?? null, public_group: initial.public_group ?? '' } : { ...EMPTY_MONITOR, site_id: defaultTarget(sites) }); setError(null); }
  }, [open, initial, setError]); // eslint-disable-line react-hooks/exhaustive-deps
  // Ein Monitor gehört zur Dienststelle seines Servers, deshalb stehen nur deren Server zur Wahl
  const hostChoices = (hosts.data ?? []).filter((h) => !m.site_id || h.site_id === m.site_id);
  const set = <K extends keyof MonitorInput>(k: K, v: MonitorInput[K]) => setM((x) => ({ ...x, [k]: v }));
  const needsPort = m.kind === 'tcp' || m.kind === 'tls';

  const submit = () => save(async () => {
    const body = { ...m, port: needsPort ? m.port : null };
    if (id) await api.put(`/api/monitors/${id}`, body);
    else { const r = await api.post<{ id: string }>('/api/monitors', body); onSaved(r.id); return; }
    onSaved(id);
  }, id ? 'Monitor gespeichert' : 'Monitor angelegt', undefined, id ? undefined : { title: 'Monitor angelegt', sub: m.name });

  return (
    <Dialog open={open} title={id ? 'Monitor bearbeiten' : 'Monitor hinzufügen'} onClose={onClose}
      actions={<>
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !m.name || !m.target || m.public_name === ''} onClick={() => void submit()}>Speichern</button>
      </>}>
      <ErrorBanner error={error} />
      <Segmented label="Art der Prüfung" value={m.kind} onChange={(v) => set('kind', v)}
        options={[{ value: 'http', label: 'HTTP(S)' }, { value: 'tcp', label: 'TCP-Port' }, { value: 'ping', label: 'Ping' }, { value: 'tls', label: 'Zertifikat' }]} />
      <p className="body-s muted mt-0">{KIND_HINT[m.kind]}</p>
      <div className="form-grid two">
        <SiteSelect page="uptime" id="m-site" value={m.site_id ?? ''} onChange={(v) => setM((x) => ({ ...x, site_id: v, host_id: null }))} />
        <div className="field"><label htmlFor="m-name">Name <span className="req">*</span></label>
          <input id="m-name" className="input" value={m.name} onChange={(e) => set('name', e.target.value)} placeholder="z. B. Mailserver SMTP" /></div>
        <div className="field"><label htmlFor="m-group">Gruppe</label>
          <input id="m-group" className="input" value={m.group_name} onChange={(e) => set('group_name', e.target.value)} placeholder="z. B. Infrastruktur" /></div>
        <div className="field"><label htmlFor="m-target">{m.kind === 'http' ? 'URL' : 'Host oder IP'} <span className="req">*</span></label>
          <input id="m-target" className="input mono" value={m.target} onChange={(e) => set('target', e.target.value)}
            placeholder={m.kind === 'http' ? 'https://intranet.example.local/health' : 'srv-db01.example.local'} /></div>
        {needsPort ? (
          <div className="field"><label htmlFor="m-port">Port <span className="req">*</span></label>
            <input id="m-port" className="input" type="number" min={1} max={65535} value={m.port ?? ''}
              onChange={(e) => set('port', e.target.value ? Number(e.target.value) : null)} placeholder={m.kind === 'tls' ? '443' : '22'} /></div>
        ) : null}
        <div className="field"><label htmlFor="m-int">Intervall</label>
          <select id="m-int" className="select" value={m.interval_s} onChange={(e) => set('interval_s', Number(e.target.value))}>
            {[30, 60, 120, 300, 900, 3600].map((s) => <option key={s} value={s}>{s < 60 ? `${s} Sekunden` : s < 3600 ? `${s / 60} Minute${s === 60 ? '' : 'n'}` : '1 Stunde'}</option>)}
          </select></div>
        <div className="field"><label htmlFor="m-fail">Ausfall nach</label>
          <select id="m-fail" className="select" value={m.fail_threshold} onChange={(e) => set('fail_threshold', Number(e.target.value))}>
            {[1, 2, 3, 5].map((n) => <option key={n} value={n}>{n} Fehlschlag{n === 1 ? '' : '/-schlägen'} in Folge</option>)}
          </select></div>
        {m.kind === 'http' ? (
          <>
            <div className="field"><label htmlFor="m-exp">Erwartete Statuscodes</label>
              <input id="m-exp" className="input mono" value={m.expect_status} onChange={(e) => set('expect_status', e.target.value)} /></div>
            <div className="field"><label htmlFor="m-kw">Stichwort in der Antwort (optional)</label>
              <input id="m-kw" className="input" value={m.keyword} onChange={(e) => set('keyword', e.target.value)} /></div>
          </>
        ) : null}
        {m.kind === 'http' || m.kind === 'tls' ? (
          <div className="field"><label htmlFor="m-warn">Zertifikatswarnung ab</label>
            <select id="m-warn" className="select" value={m.cert_warn_days} onChange={(e) => set('cert_warn_days', Number(e.target.value))}>
              {[7, 14, 21, 30, 45, 60].map((d) => <option key={d} value={d}>{d} Tage vor Ablauf</option>)}
            </select></div>
        ) : null}
        <div className="field"><label htmlFor="m-host">Zugehöriger Server</label>
          <select id="m-host" className="select" value={m.host_id ?? ''} onChange={(e) => set('host_id', e.target.value || null)}>
            <option value="">– keiner –</option>
            {hostChoices.map((h) => <option key={h.id} value={h.id}>{h.hostname} ({h.ip})</option>)}
          </select></div>
      </div>
      {m.kind === 'http' || m.kind === 'tls' ? (
        <label className="checkbox"><input type="checkbox" className="switch" checked={m.verify_tls} onChange={(e) => set('verify_tls', e.target.checked)} />
          Zertifikatskette prüfen (aus nur für Testsysteme mit selbstsigniertem Zertifikat)</label>
      ) : null}
      <label className="checkbox"><input type="checkbox" className="switch" checked={m.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Prüfung aktiv</label>
      {/* Die Statusseite gehört der Haupt-Dienststelle: nur deren Admins veröffentlichen Dienste */}
      {me.role === 'admin' && me.main ? <fieldset className="public-box">
        <legend className="label-l"><Icon name="world" size={18} /> Öffentliche Statusseite</legend>
        <label className="checkbox"><input type="checkbox" className="switch" checked={m.public_name !== null}
          onChange={(e) => setM((x) => ({ ...x, public_name: e.target.checked ? (x.public_name ?? x.name) : null }))} />
          Auf der öffentlichen Statusseite zeigen</label>
        {m.public_name !== null ? (
          <div className="form-grid two">
            <div className="field"><label htmlFor="m-pub">Öffentlicher Name <span className="req">*</span></label>
              <input id="m-pub" className="input" maxLength={80} value={m.public_name} onChange={(e) => set('public_name', e.target.value)} placeholder="z. B. E-Mail" /></div>
            <div className="field"><label htmlFor="m-pubg">Öffentliche Gruppe</label>
              <input id="m-pubg" className="input" maxLength={60} value={m.public_group} onChange={(e) => set('public_group', e.target.value)} placeholder="z. B. Kommunikation" /></div>
          </div>
        ) : null}
        <p className="body-s muted mt-0">Dort erscheinen nur dieser Name, die Gruppe, der Status (in Betrieb, gestört, Ausfall, Wartung) und die Verfügbarkeit der letzten 30 Tage. Ziel, Port, Meldungen und Antwortzeiten bleiben intern.</p>
      </fieldset> : null}
      <div className="field"><label htmlFor="m-notes">Notizen (z. B. Ansprechpartner, Wiederanlauf)</label>
        <textarea id="m-notes" className="textarea" value={m.notes} onChange={(e) => set('notes', e.target.value)} /></div>
    </Dialog>
  );
}
