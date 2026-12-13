import { useState } from 'react';
import { api } from '../api/client';
import type { ShareCreated, ShareItem, ShareState, VaultItem } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, ErrorBanner, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDateTime } from '../util/format';

const STATE: Record<ShareState, { label: string; tone: string }> = {
  ready: { label: 'Offen', tone: 'tone-success' },
  used: { label: 'Abgerufen', tone: 'tone-neutral' },
  expired: { label: 'Abgelaufen', tone: 'tone-neutral' },
  revoked: { label: 'Zurückgezogen', tone: 'tone-warning' },
  blocked: { label: 'Gesperrt (PIN)', tone: 'tone-error' },
};
const FORMAT_LABEL = { p12: '.p12 (Zertifikat + Schlüssel)', pem: 'PEM (Schlüssel + Kette)', cert: 'Nur Zertifikat (.crt)' } as const;
const VALIDITY = [{ h: 24, label: '24 Stunden' }, { h: 72, label: '3 Tage' }, { h: 168, label: '7 Tage' }];

/**
 * Zertifikat an eine Person ohne Konto bereitstellen: Einmal-Link (Schlüssel im #-Teil) + PIN über zweiten Kanal.
 */
export function ShareDialog({ item, onClose }: { item: VaultItem; onClose: () => void }) {
  const snack = useSnackbar();
  const hasP12 = item.secret_fields.includes('p12');
  const hasKey = hasP12 || item.secret_fields.includes('privateKey');
  const [format, setFormat] = useState<'p12' | 'pem' | 'cert'>(hasP12 ? 'p12' : hasKey ? 'pem' : 'cert');
  const [hours, setHours] = useState(72);
  const [downloads, setDownloads] = useState(1);
  const [withPw, setWithPw] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [message, setMessage] = useState('');
  const [created, setCreated] = useState<ShareCreated | null>(null);
  const list = useApi(() => api.get<ShareItem[]>(`/api/vault/${item.id}/shares`), [item.id]);
  const { busy, error, save } = useSaver();

  const create = () => save(async () => {
    const r = await api.post<ShareCreated>(`/api/vault/${item.id}/shares`, {
      format, expiresHours: hours, maxDownloads: downloads, includePassword: format === 'p12' && withPw, recipient, message,
    });
    setCreated(r);
    list.reload();
  }, 'Bereitstellung angelegt');

  const copy = async (v: string, what: string) => { await navigator.clipboard.writeText(v); snack(`${what} kopiert`); };
  const revoke = async (s: ShareItem) => {
    if (!window.confirm(`Bereitstellung „${s.file_name}“${s.recipient ? ` für ${s.recipient}` : ''} zurückziehen? Der Link funktioniert danach nicht mehr.`)) return;
    try { await api.del(`/api/vault/shares/${s.id}`); snack('Zurückgezogen'); list.reload(); } catch (e) { snack((e as Error).message, true); }
  };

  return (
    <Dialog open title={`Bereitstellen: ${item.name}`} onClose={onClose}
      actions={created
        ? <><span className="grow" /><button className="btn filled" onClick={() => setCreated(null)}>Fertig</button></>
        : <><button className="btn text" onClick={onClose}>Abbrechen</button><span className="grow" />
          <button className="btn filled" disabled={busy} onClick={() => void create()}><Icon name="link" size={20} /> Link erzeugen</button></>}>
      {created ? (
        <div className="stack share-result">
          <div className="banner tone-success"><Icon name="check" size={20} />
            <span>Link und PIN werden <strong>nur jetzt</strong> angezeigt. Bitte auf <strong>zwei getrennten Wegen</strong> übermitteln.</span></div>
          <div className="field"><label>1. Link – z. B. per E-Mail</label>
            <div className="row"><div className="secret grow mono body-s share-url">{created.url}</div>
              <button className="icon-btn" onClick={() => void copy(created.url, 'Link')} aria-label="Link kopieren" title="Kopieren"><Icon name="copy" /></button></div></div>
          <div className="field"><label>2. PIN – telefonisch oder per SMS, nie in dieselbe E-Mail</label>
            <div className="row"><div className="secret mono share-pin">{created.pin.replace(/(\d{4})(\d{4})/, '$1 $2')}</div>
              <button className="icon-btn" onClick={() => void copy(created.pin, 'PIN')} aria-label="PIN kopieren" title="Kopieren"><Icon name="copy" /></button></div></div>
          <p className="body-s muted mt-0">Datei: <span className="mono">{created.fileName}</span> · gültig bis {fmtDateTime(created.expiresAt)}.
            Der Schlüssel steht nur im Link hinter dem #. Der Server kann die Datei ohne Link nicht entschlüsseln.</p>
        </div>
      ) : (
        <>
          <p className="body-m muted mt-0">Für Personen ohne Konto: Sie bekommen einen Link und eine PIN. Die Datei wird erst in ihrem Browser entschlüsselt,
            der Link läuft ab und funktioniert nur so oft wie eingestellt.</p>
          <div className="field"><label>Format</label>
            <div className="stack gap-xs">
              {(['p12', 'pem', 'cert'] as const).map((f) => {
                const disabled = (f === 'p12' && !hasP12) || (f === 'pem' && !hasKey);
                return (
                  <label key={f} className={`radio-row ${disabled ? 'disabled' : ''}`}>
                    <input type="radio" name="fmt" value={f} checked={format === f} disabled={disabled} onChange={() => setFormat(f)} />
                    <span>{FORMAT_LABEL[f]}{disabled ? <span className="muted"> – nicht im Tresor</span> : null}</span>
                  </label>
                );
              })}
            </div>
          </div>
          {format === 'p12' ? (
            <label className="radio-row">
              <input type="checkbox" checked={withPw} onChange={(e) => setWithPw(e.target.checked)} />
              <span>Kennwort der .p12-Datei auf der Abholseite anzeigen<br />
                <span className="body-s muted">Sonst das Kennwort separat mitteilen.</span></span>
            </label>
          ) : null}
          {format !== 'cert' ? <div className="banner tone-warning"><Icon name="warning" size={20} /><span>Enthält den <strong>privaten Schlüssel</strong>. Nur an berechtigte Personen geben.</span></div> : null}
          <div className="grid cols-2">
            <div className="field"><label>Gültig für</label>
              <Segmented label="Gültigkeit" value={String(hours)} onChange={(v) => setHours(Number(v))} options={VALIDITY.map((x) => ({ value: String(x.h), label: x.label }))} />
            </div>
            <div className="field"><label htmlFor="sh-dl">Abrufe</label>
              <select id="sh-dl" className="select" value={downloads} onChange={(e) => setDownloads(Number(e.target.value))}>
                {[1, 2, 3, 5].map((n) => <option key={n} value={n}>{n === 1 ? 'Einmal (empfohlen)' : `${n}-mal`}</option>)}
              </select>
            </div>
          </div>
          <div className="field"><label htmlFor="sh-rc">Empfänger (für das Protokoll)</label>
            <input id="sh-rc" className="input" maxLength={200} value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="z. B. Dienstleister Webserver, Frau Muster" /></div>
          <div className="field"><label htmlFor="sh-msg">Hinweis auf der Abholseite (optional)</label>
            <textarea id="sh-msg" className="textarea" rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} /></div>
          <ErrorBanner error={error} />
        </>
      )}
      <div className="stack gap-xs">
        <strong>Bisherige Bereitstellungen</strong>
        {list.error ? <ErrorBanner error={list.error} /> : null}
        {list.data && !list.data.length ? <p className="body-s muted mt-0">Noch keine.</p> : null}
        {list.data?.map((s) => (
          <div key={s.id} className="list-item static share-row">
            <div className="stack gap-xs grow">
              <div className="row wrap"><span className={`chip status ${STATE[s.state].tone}`}>{STATE[s.state].label}</span>
                <span className="mono body-s">{s.file_name}</span>{s.recipient ? <span className="body-s">für {s.recipient}</span> : null}</div>
              <span className="body-s muted">{fmtDateTime(s.created_at)} von {s.created_by} · {s.downloads}/{s.max_downloads} abgerufen
                {s.failed_pins ? ` · ${s.failed_pins} falsche PIN` : ''} · {s.state === 'ready' ? `bis ${fmtDateTime(s.expires_at)}` : s.revoked_by ? `zurückgezogen von ${s.revoked_by}` : ''}</span>
            </div>
            {s.state === 'ready' ? <button className="btn text" onClick={() => void revoke(s)}><Icon name="close" size={18} /> Zurückziehen</button> : null}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

interface DeployInfo { targets: string[]; assignments: { target: string; vault_item_id: string; name: string; assigned_by: string; assigned_at: string; last_fetch_at: string | null; last_fetch_sha256: string | null; cert_sha256: string | null }[] }

/** Automatisches Ausrollen: Zertifikat einem Ziel (z. B. Service-Portal) zuweisen; das Ziel holt es selbst ab. */
export function DeployBox({ item }: { item: VaultItem }) {
  const snack = useSnackbar();
  const info = useApi(() => api.get<DeployInfo>('/api/vault/deploy-targets'), [item.id]);
  if (!info.data || !info.data.targets.length || item.kind !== 'tls') return null;
  const mine = info.data.assignments.find((a) => a.vault_item_id === item.id);
  const set = async (target: string | null) => {
    const taken = target ? info.data!.assignments.find((a) => a.target === target && a.vault_item_id !== item.id) : null;
    if (taken && !window.confirm(`„${target}“ bekommt bisher „${taken.name}“. Stattdessen dieses Zertifikat ausrollen?`)) return;
    try { await api.put(`/api/vault/${item.id}/deploy`, { target }); snack(target ? `Wird an „${target}“ ausgerollt` : 'Ausrollen beendet'); info.reload(); }
    catch (e) { snack((e as Error).message, true); }
  };
  const current = mine && mine.last_fetch_sha256 === mine.cert_sha256;
  return (
    <div className="card filled stack gap-xs">
      <div className="row between"><strong>Automatisch ausrollen</strong>
        <select className="select deploy-select" value={mine?.target ?? ''} onChange={(e) => void set(e.target.value || null)} aria-label="Ziel">
          <option value="">Nicht ausrollen</option>{info.data.targets.map((t) => <option key={t} value={t}>{t === 'portal' ? 'Service-Portal' : t}</option>)}</select></div>
      {mine ? (
        <span className="body-s muted">
          {mine.last_fetch_at
            ? <>Zuletzt abgeholt {fmtDateTime(mine.last_fetch_at)} {current ? <span className="chip status tone-success">aktuell</span> : <span className="chip status tone-warning">neues noch nicht abgeholt</span>}</>
            : 'Noch nicht abgeholt. Das Ziel prüft regelmäßig und übernimmt das Zertifikat selbst.'}
        </span>
      ) : <span className="body-s muted">Das Ziel holt Zertifikat und Schlüssel selbst ab, sobald hier ein neues hinterlegt ist (Kopplung muss eingeschaltet sein).</span>}
    </div>
  );
}
