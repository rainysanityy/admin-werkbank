/**
 * Aufbewahrung der SSH- und RDP-Aufzeichnungen: Belegung, Frist je Art, Speichergrenze (älteste zuerst).
 * Steht über den Listen unter Sicherheit → SSH-Sitzungen bzw. RDP-Sitzungen (nur Admins).
 */
import { useState } from 'react';
import { api } from '../api/client';
import type { RecordingRetention as Ret } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, ErrorBanner, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDate } from '../util/format';

const mb = (v: number) => (v >= 1024 ? `${(v / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB` : `${v.toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`);

export function RecordingRetention({ kind }: { kind: 'ssh' | 'rdp' }) {
  const { data, error, reload, setData } = useApi(() => api.get<Ret>('/api/recordings/retention'), []);
  const [edit, setEdit] = useState(false);
  const [running, setRunning] = useState(false);
  const snack = useSnackbar();
  if (error) return <ErrorBanner error={error} />;
  if (!data) return null;
  const pct = data.max_mb > 0 ? Math.min(100, Math.round((data.usage.total_mb / data.max_mb) * 100)) : 0;
  const days = kind === 'ssh' ? data.ssh_days : data.rdp_days;
  const u = data.usage[kind];

  const runNow = async () => {
    setRunning(true);
    try {
      const r = await api.post<Ret>('/api/recordings/retention/run');
      setData(r);
      const n = (r.result?.ageSsh ?? 0) + (r.result?.ageRdp ?? 0) + (r.result?.capSsh ?? 0) + (r.result?.capRdp ?? 0);
      snack(n ? `${n} alte Sitzungen gelöscht` : 'Nichts zu löschen');
    } catch { snack('Aufräumen fehlgeschlagen'); } finally { setRunning(false); }
  };

  return (
    <div className="card outlined stack ret-card" aria-label="Aufbewahrung der Aufzeichnungen">
      <div className="row wrap gap-sm">
        <Icon name="database" size={20} />
        <strong className="title-s">Aufbewahrung</strong>
        <span className="body-m muted">
          {kind === 'ssh' ? 'SSH' : 'RDP'}-Aufzeichnungen {days} Tage · {u.count} Sitzungen, {mb(u.mb)}{u.oldest ? `, älteste vom ${fmtDate(u.oldest)}` : ''}
        </span>
        <span className="ret-spacer" />
        <button className="btn text" disabled={running} onClick={() => void runNow()}><Icon name="eraser" size={20} /> Jetzt aufräumen</button>
        <button className="btn outlined" onClick={() => setEdit(true)}><Icon name="edit" size={20} /> Ändern</button>
      </div>
      <div className="body-s muted">
        Alle Aufzeichnungen (SSH und RDP): {mb(data.usage.total_mb)}
        {data.max_mb > 0 ? <> von {mb(data.max_mb)} – darüber werden die ältesten beendeten Sitzungen zuerst gelöscht.</> : <> – keine Speichergrenze.</>}
        {' '}Ältere Sitzungen löscht die Werkbank stündlich automatisch, jede Löschung steht im Protokoll.
      </div>
      {data.max_mb > 0 ? <div className={`meter w${Math.max(5, Math.round(pct / 5) * 5)}`} role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Belegung"><span /></div> : null}
      {edit ? <RetentionDialog data={data} onClose={() => setEdit(false)} onSaved={(r) => { setData(r); setEdit(false); reload(); }} /> : null}
    </div>
  );
}

function RetentionDialog({ data, onClose, onSaved }: { data: Ret; onClose: () => void; onSaved: (r: Ret) => void }) {
  const [ssh, setSsh] = useState(String(data.ssh_days));
  const [rdp, setRdp] = useState(String(data.rdp_days));
  const [cap, setCap] = useState(String(Math.round(data.max_mb / 1024 * 10) / 10));
  const { busy, error, save } = useSaver();
  const body = { ssh_days: Number(ssh), rdp_days: Number(rdp), max_mb: Math.round(Number(cap.replace(',', '.')) * 1024) };
  const valid = [body.ssh_days, body.rdp_days].every((d) => Number.isInteger(d) && d >= 1 && d <= 3650) && Number.isFinite(body.max_mb) && body.max_mb >= 0;
  const submit = () => void save(async () => onSaved(await api.put<Ret>('/api/recordings/retention', body)), 'Aufbewahrung gespeichert');
  const reset = () => void save(async () => onSaved(await api.del<Ret>('/api/recordings/retention')), 'Standardwerte gelten wieder');
  return (
    <Dialog open title="Aufbewahrung der Aufzeichnungen" onClose={onClose}
      actions={<>
        {data.custom ? <button className="btn text" disabled={busy} onClick={reset}>Standard aus der Installation</button> : null}
        <span className="ret-spacer" />
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !valid} onClick={submit}>Speichern</button>
      </>}>
      <ErrorBanner error={error} />
      <div className="field"><label htmlFor="ret-ssh">SSH-Sitzungen aufbewahren (Tage)</label>
        <input id="ret-ssh" className="input" type="number" min={1} max={3650} value={ssh} onChange={(e) => setSsh(e.target.value)} /></div>
      <div className="field"><label htmlFor="ret-rdp">RDP-Sitzungen aufbewahren (Tage)</label>
        <input id="ret-rdp" className="input" type="number" min={1} max={3650} value={rdp} onChange={(e) => setRdp(e.target.value)} /></div>
      <div className="field"><label htmlFor="ret-cap">Speichergrenze aller Aufzeichnungen (GB, 0 = keine)</label>
        <input id="ret-cap" className="input" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} /></div>
      <p className="body-s muted mb-0">
        Ältere Sitzungen samt Aufzeichnung werden beim nächsten stündlichen Lauf gelöscht (oder sofort mit <em>Jetzt aufräumen</em>).
        Laufende Sitzungen bleiben immer. Standard der Installation: SSH {data.defaults.ssh_days} Tage, RDP {data.defaults.rdp_days} Tage,
        Grenze {mb(data.defaults.max_mb)} (<code>.env</code>). Der Speicher wird in der Datenbank wieder frei und neu genutzt.
      </p>
    </Dialog>
  );
}
