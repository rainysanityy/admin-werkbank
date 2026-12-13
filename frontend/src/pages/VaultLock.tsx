import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { api, ApiError, DEMO } from '../api/client';
import type { TotpAccount, VaultLockState } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, ErrorBanner, ListSkeleton, useApi, useSnackbar } from '../components/ui';
import { fmtDateTime } from '../util/format';

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

function CodeInput({ value, onChange, onSubmit, busy, label }: { value: string; onChange: (v: string) => void; onSubmit: () => void; busy: boolean; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <form className="row totp-form" onSubmit={(e) => { e.preventDefault(); if (value.length === 6) onSubmit(); }}>
      <input ref={ref} className="input mono totp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000"
        aria-label="6-stelliger Code" value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} />
      <button className="btn filled" type="submit" disabled={busy || value.length !== 6}><Icon name="lock_open" size={20} /> {label}</button>
    </form>
  );
}

/** Sperrbildschirm: Einrichtung (QR-Code) oder Entsperren mit TOTP-Code. */
export function VaultLockScreen({ state, onUnlocked }: { state: VaultLockState; onUnlocked: () => void }) {
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const startSetup = async () => {
    setBusy(true); setError(null);
    try {
      const s = await api.post<{ secret: string; uri: string }>('/api/vault/totp/setup');
      const svg = await QRCode.toString(s.uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      setSetup({ ...s, qr: `data:image/svg+xml;base64,${btoa(svg)}` });
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      await api.post(state.enrolled ? '/api/vault/unlock' : '/api/vault/totp/confirm', { code });
      onUnlocked();
    } catch (e) { setError(e); setCode(''); } finally { setBusy(false); }
  };

  return (
    <div className="card lock-card stack">
      <span className="avatar tone-primary lock-icon"><Icon name="lock" size={28} /></span>
      <h2 className="headline-s mt-0 mb-0">{state.enrolled ? 'Tresor gesperrt' : 'Tresor-Code einrichten'}</h2>
      {state.lockedUntil ? (
        <div className="banner tone-error" role="alert"><Icon name="warning" /><div>Zu viele Fehlversuche. Entsperren ist bis {fmtTime(state.lockedUntil)} Uhr gesperrt.</div></div>
      ) : null}
      {state.enrolled ? (
        <>
          <p className="body-m muted mt-0">Zum Öffnen den Code „Werkbank-Tresor“ aus der Authenticator-App eingeben. Der Tresor bleibt {state.minutes} Minuten entsperrt.</p>
          <CodeInput value={code} onChange={setCode} onSubmit={() => void submit()} busy={busy || !!state.lockedUntil} label="Entsperren" />
          {DEMO ? <p className="body-s muted mb-0">Demo: Jeder 6-stellige Code entsperrt, z. B. 123456.</p> : null}
        </>
      ) : !setup ? (
        <>
          <p className="body-m muted mt-0">Der Tresor ist zusätzlich mit einem eigenen Einmalcode geschützt, unabhängig von der Anmeldung. Richte dafür einmalig einen Eintrag in deiner Authenticator-App ein.</p>
          <div><button className="btn filled" disabled={busy} onClick={() => void startSetup()}><Icon name="qr" size={20} /> Einrichten</button></div>
        </>
      ) : (
        <>
          <ol className="body-m setup-steps">
            <li>QR-Code mit der Authenticator-App scannen (z. B. FreeOTP, Aegis, Microsoft oder Google Authenticator).</li>
            <li>Den angezeigten 6-stelligen Code eingeben.</li>
          </ol>
          <div className="row totp-setup">
            <img className="totp-qr" src={setup.qr} alt="QR-Code für die Authenticator-App" width={180} height={180} />
            <div className="stack">
              <span className="body-s muted">Kein Scan möglich? Schlüssel manuell eingeben:</span>
              <code className="mono body-s totp-secret">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
            </div>
          </div>
          <CodeInput value={code} onChange={setCode} onSubmit={() => void submit()} busy={busy} label="Bestätigen und entsperren" />
        </>
      )}
      <ErrorBanner error={error} />
    </div>
  );
}

/** Kopfzeile im entsperrten Zustand: Restzeit, sofort sperren, TOTP-Zugänge. */
export function VaultUnlockBar({ until, onLock }: { until: string; onLock: () => void }) {
  const [now, setNow] = useState(Date.now());
  const [accounts, setAccounts] = useState(false);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const left = Math.max(0, new Date(until).getTime() - now);
  useEffect(() => { if (left === 0) onLock(); }, [left, onLock]);
  const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);
  return (
    <>
      <span className="chip tone-success unlock-chip" title={`Entsperrt bis ${fmtTime(until)} Uhr`}><Icon name="lock_open" size={18} /> {mm}:{String(ss).padStart(2, '0')}</span>
      <button className="btn outlined" onClick={() => setAccounts(true)}><Icon name="users_group" size={20} /> TOTP-Zugänge</button>
      <button className="btn tonal" onClick={async () => { try { await api.post('/api/vault/lock'); } finally { onLock(); } }}><Icon name="lock" size={20} /> Sperren</button>
      <TotpAccountsDialog open={accounts} onClose={() => setAccounts(false)} />
    </>
  );
}

function TotpAccountsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const snack = useSnackbar();
  const { data, error, loading, reload } = useApi(() => (open ? api.get<TotpAccount[]>('/api/vault/totp') : Promise.resolve([] as TotpAccount[])), [open]);
  const [confirm, setConfirm] = useState<TotpAccount | null>(null);
  const [err, setErr] = useState<unknown>(null);
  return (
    <Dialog open={open} title="TOTP-Zugänge zum Tresor" onClose={onClose} closeOnBackdrop
      actions={<button className="btn filled" onClick={onClose}>Schließen</button>}>
      <p className="body-m muted mt-0">Wer sein Telefon verliert, wird hier von einer anderen Person zurückgesetzt und richtet den Code beim nächsten Öffnen neu ein. Das eigene Konto kann man nicht zurücksetzen.</p>
      <ErrorBanner error={error ?? err} />
      {loading && !data ? <ListSkeleton rows={2} /> : null}
      <div className="list">
        {(data ?? []).map((a) => (
          <div key={a.sub} className="list-item static">
            <span className="avatar tone-secondary"><Icon name="person" size={20} /></span>
            <div>
              <div className="body-l"><strong>{a.username}</strong>{a.self ? <span className="muted"> (du)</span> : null}</div>
              <div className="meta"><span>{a.confirmed_at ? `eingerichtet ${fmtDateTime(a.confirmed_at)}` : 'Einrichtung nicht abgeschlossen'}</span>
                {a.locked_until && new Date(a.locked_until) > new Date() ? <span className="chip status tone-error">gesperrt bis {fmtTime(a.locked_until)}</span> : null}</div>
            </div>
            {a.self ? null : confirm?.sub === a.sub ? (
              <span className="row">
                <button className="btn text" onClick={() => setConfirm(null)}>Abbrechen</button>
                <button className="btn filled danger" onClick={async () => {
                  setErr(null);
                  try { await api.del(`/api/vault/totp/${encodeURIComponent(a.sub)}`); snack(`TOTP von ${a.username} zurückgesetzt`); setConfirm(null); reload(); } catch (e) { setErr(e); }
                }}>Wirklich zurücksetzen</button>
              </span>
            ) : <button className="btn outlined" onClick={() => setConfirm(a)}>Zurücksetzen</button>}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

export const isVaultLocked = (e: unknown) => e instanceof ApiError && e.code === 'vault_locked';
