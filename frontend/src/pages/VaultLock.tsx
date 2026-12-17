import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { api, ApiError, DEMO } from '../api/client';
import type { SealRightState, SealState, TotpAccount, VaultLockState } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, ErrorBanner, ListSkeleton, useApi, useSnackbar } from '../components/ui';
import { fmtDateTime } from '../util/format';

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

/**
 * Ein einziges, normales Textfeld für den 6-stelligen Code – damit funktionieren auch
 * KeePass/KeePassXC Auto-Type ({TOTP}{ENTER} bzw. {TIMEOTP}{ENTER}), Einfügen und Passwortmanager.
 * Leerzeichen und andere Zeichen werden beim Tippen ignoriert; bei 6 Ziffern wird automatisch gesendet,
 * ein nachfolgendes Enter löst keinen zweiten Versuch aus.
 */
function CodeInput({ value, onChange, onSubmit, busy, label, focusKey }: { value: string; onChange: (v: string) => void; onSubmit: (code: string) => void; busy: boolean; label: string; focusKey?: unknown }) {
  const ref = useRef<HTMLInputElement>(null);
  const sent = useRef<string | null>(null);
  // Fokus beim Öffnen, nach einem Fehler und wenn das Browserfenster wieder aktiv wird (z. B. nach dem Wechsel aus KeePass)
  useEffect(() => { ref.current?.focus(); }, [focusKey]);
  useEffect(() => {
    const f = () => { if (document.activeElement === document.body || document.activeElement === null) ref.current?.focus(); };
    window.addEventListener('focus', f);
    return () => window.removeEventListener('focus', f);
  }, []);
  useEffect(() => { if (!busy && value.length < 6) sent.current = null; }, [busy, value]);
  const send = (v: string) => {
    if (v.length !== 6 || busy || sent.current === v) return;
    sent.current = v;
    onSubmit(v);
  };
  return (
    <form className="row totp-form" autoComplete="off" onSubmit={(e) => { e.preventDefault(); send(value); }}>
      <input ref={ref} id="totp" name="totp" type="text" className="input mono totp-code" inputMode="numeric" autoComplete="one-time-code" enterKeyHint="go"
        spellCheck={false} placeholder="000000" aria-label="6-stelliger Code" value={value}
        onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); onChange(v); if (v.length === 6) send(v); }} />
      <button className="btn filled" type="submit" disabled={busy || value.length !== 6}><Icon name="lock_open" size={20} /> {label}</button>
    </form>
  );
}

/** Eigener Fenstertitel, solange der Code abgefragt wird – KeePass ordnet Auto-Type über den Fenstertitel zu. */
function useWindowTitle(title: string) {
  useEffect(() => {
    const prefix = () => /^\(\d+\)\s*/.exec(document.title)?.[0] ?? ''; // Zähler der Glocke behalten
    const prev = document.title.replace(/^\(\d+\)\s*/, '');
    document.title = `${prefix()}${title}`;
    return () => { document.title = `${prefix()}${prev}`; };
  }, [title]);
}

/** Sperrbildschirm: Einrichtung (QR-Code) oder Entsperren mit TOTP-Code. */
export function VaultLockScreen({ state, onUnlocked }: { state: VaultLockState; onUnlocked: () => void }) {
  const snack = useSnackbar();
  const copyText = async (t: string, msg: string) => { try { await navigator.clipboard.writeText(t); snack(msg); } catch { snack('Kopieren nicht möglich'); } };
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tries, setTries] = useState(0);
  useWindowTitle(state.enrolled ? 'Vault entsperren – Admin-Werkbank' : 'Vault-Code einrichten – Admin-Werkbank');

  const startSetup = async () => {
    setBusy(true); setError(null);
    try {
      const s = await api.post<{ secret: string; uri: string }>('/api/vault/totp/setup');
      const svg = await QRCode.toString(s.uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      setSetup({ ...s, qr: `data:image/svg+xml;base64,${btoa(svg)}` });
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const submit = async (c: string) => {
    setBusy(true); setError(null);
    try {
      await api.post(state.enrolled ? '/api/vault/unlock' : '/api/vault/totp/confirm', { code: c });
      onUnlocked();
    } catch (e) { setError(e); setCode(''); setTries((t) => t + 1); } finally { setBusy(false); }
  };

  return (
    <div className="card lock-card stack">
      <span className="avatar tone-primary lock-icon"><Icon name="lock" size={28} /></span>
      <h2 className="headline-s mt-0 mb-0">{state.enrolled ? 'Vault gesperrt' : 'Vault-Code einrichten'}</h2>
      {state.lockedUntil ? (
        <div className="banner tone-error" role="alert"><Icon name="warning" /><div>Zu viele Fehlversuche. Entsperren ist bis {fmtTime(state.lockedUntil)} Uhr gesperrt.</div></div>
      ) : null}
      {state.enrolled ? (
        <>
          <p className="body-m muted mt-0">Zum Öffnen den Code „Werkbank-Vault“ aus der Authenticator-App eingeben. Der Vault bleibt {state.minutes} Minuten entsperrt.</p>
          <CodeInput value={code} onChange={setCode} onSubmit={(c) => void submit(c)} busy={busy || !!state.lockedUntil} label="Entsperren" focusKey={tries} />
          <p className="body-s muted mt-0 mb-0">KeePass/KeePassXC: Auto-Type mit Fenstertitel „*Vault entsperren*“ und der Sequenz {'{TOTP}{ENTER}'} (KeePass 2: {'{TIMEOTP}{ENTER}'}).</p>
          {DEMO ? <p className="body-s muted mb-0">Demo: Jeder 6-stellige Code entsperrt, z. B. 123456.</p> : null}
        </>
      ) : !setup ? (
        <>
          <p className="body-m muted mt-0">Der Vault ist zusätzlich mit einem eigenen Einmalcode geschützt, unabhängig von der Anmeldung. Richte dafür einmalig einen Eintrag in deiner Authenticator-App ein.</p>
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
              <span className="row">
                <button type="button" className="btn text" onClick={() => void copyText(setup.secret, 'Schlüssel kopiert')}><Icon name="copy" size={18} /> Schlüssel kopieren</button>
                <button type="button" className="btn text" onClick={() => void copyText(setup.uri, 'otpauth-Link kopiert')}><Icon name="copy" size={18} /> otpauth-Link</button>
              </span>
              <span className="body-s muted">KeePassXC: Eintrag → TOTP → Einrichten, Schlüssel einfügen (Standard: SHA-1, 6 Ziffern, 30 s). KeePass 2: Feld TimeOtp-Secret-Base32.</span>
            </div>
          </div>
          <CodeInput value={code} onChange={setCode} onSubmit={(c) => void submit(c)} busy={busy} label="Bestätigen und entsperren" focusKey={`${tries}-${setup.secret}`} />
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
    <Dialog open={open} title="TOTP-Zugänge zum Vault" onClose={onClose} closeOnBackdrop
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

/**
 * OpenBao nach einem Neustart entsperren: jede Person gibt ihren Schlüsselteil verdeckt ein,
 * der Fortschritt (x von 3) ist für alle sichtbar und wird alle paar Sekunden aktualisiert.
 * Der Teil bleibt nur im Eingabefeld und wird nach dem Senden sofort geleert.
 */
export function VaultUnsealCard({ onUnsealed }: { onUnsealed: () => void }) {
  const snack = useSnackbar();
  const [st, setSt] = useState<SealState | null>(null);
  const [share, setShare] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useWindowTitle('Vault versiegelt – Admin-Werkbank');

  const load = useCallback(async () => {
    try { const s = await api.get<SealState>('/api/vault/seal'); setSt(s); if (!s.sealed) onUnsealed(); } catch (e) { setError(e); }
  }, [onUnsealed]);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 5000);
    return () => window.clearInterval(t);
  }, [load]);

  const submit = async () => {
    const key = share;
    setShare(''); setShow(false); // nicht länger als nötig im Feld halten
    setBusy(true); setError(null);
    try {
      const s = await api.post<SealState>('/api/vault/seal/share', { key, nonce: st?.nonce || undefined });
      setSt(s);
      if (!s.sealed) { snack('Vault entsperrt'); onUnsealed(); } else snack(`Teil angenommen (${s.progress} von ${s.threshold})`);
    } catch (e) { setError(e); void load(); ref.current?.focus(); } finally { setBusy(false); }
  };
  const reset = async () => {
    setBusy(true); setError(null);
    try { setSt(await api.post<SealState>('/api/vault/seal/reset')); setConfirmReset(false); snack('Entsperrvorgang verworfen'); } catch (e) { setError(e); } finally { setBusy(false); }
  };

  if (!st) return <div className="card lock-card stack"><ErrorBanner error={error} />{error ? null : <ListSkeleton rows={2} />}</div>;
  const blocked = st.distinct && st.youContributed;
  return (
    <div className="card lock-card stack">
      <span className="avatar tone-error lock-icon"><Icon name="lock" size={28} /></span>
      <h2 className="headline-s mt-0 mb-0">Vault versiegelt</h2>
      {st.lastSeal ? (
        <div className="banner tone-warning"><Icon name="lock" /><div className="body-m">Von Hand versiegelt von <strong>{st.lastSeal.by}</strong> am {fmtDateTime(st.lastSeal.at)}.
          {st.lastSeal.reason ? <> Grund: „{st.lastSeal.reason}“</> : null}</div></div>
      ) : null}
      <p className="body-m muted mt-0">{st.lastSeal ? 'OpenBao ist versiegelt.' : 'OpenBao wurde neu gestartet oder versiegelt.'} Vault-Inhalte, SSH/RDP mit Vault-Zugangsdaten, Freigaben und Zertifikats-Ausrollen stehen still. Zum Entsperren werden {st.threshold} von {st.shares} Schlüsselteilen gebraucht.
        {st.distinct ? ' Jede Person gibt ihren eigenen Teil ein, das geht auch nacheinander von verschiedenen Rechnern.' : ''}</p>
      <div className="stack unseal-progress" aria-label={`Fortschritt ${st.progress} von ${st.threshold}`}>
        <div className="row between"><strong>Fortschritt</strong><span className="body-m">{st.progress} von {st.threshold}</span></div>
        <div className="unseal-steps">{Array.from({ length: st.threshold }, (_, i) => <span key={i} className={i < st.progress ? 'done' : ''} />)}</div>
        {st.contributors.length ? <span className="body-s muted">Eingegeben von: {st.contributors.join(', ')}</span> : null}
      </div>
      {!st.webUnseal ? (
        <div className="banner tone-info"><Icon name="info" /><div className="body-m">Entsperren über die Oberfläche ist abgeschaltet. Auf dem Server: <code className="mono">./scripts/openbao-unseal.sh</code></div></div>
      ) : blocked ? (
        <div className="banner tone-info"><Icon name="check" /><div className="body-m">Dein Teil ist eingegeben. Die fehlenden {st.threshold - st.progress} {st.threshold - st.progress === 1 ? 'Teil gibt' : 'Teile geben'} andere Admins ein. Diese Seite aktualisiert sich von selbst.</div></div>
      ) : (
        <form className="stack" autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (share.trim()) void submit(); }}>
          <div className="field">
            <label htmlFor="unseal-share">Dein Schlüsselteil</label>
            <div className="row">
              <input ref={ref} id="unseal-share" name="unseal-share" className="input mono grow" type={show ? 'text' : 'password'} autoComplete="off" spellCheck={false}
                autoCapitalize="off" autoCorrect="off" data-lpignore="true" data-1p-ignore="true" value={share} onChange={(e) => setShare(e.target.value)} placeholder="Base64 oder Hex, wie bei der Einrichtung ausgegeben" />
              <button type="button" className="icon-btn" onClick={() => setShow((v) => !v)} aria-label={show ? 'Verbergen' : 'Anzeigen'} title={show ? 'Verbergen' : 'Anzeigen'}><Icon name={show ? 'visibility_off' : 'visibility'} /></button>
            </div>
          </div>
          <div className="row">
            <button className="btn filled" type="submit" disabled={busy || !share.trim()}><Icon name="key" size={20} /> Teil eingeben</button>
            {st.progress > 0 ? (confirmReset ? (
              <>
                <button type="button" className="btn text" onClick={() => setConfirmReset(false)}>Abbrechen</button>
                <button type="button" className="btn filled danger" disabled={busy} onClick={() => void reset()}>Wirklich verwerfen</button>
              </>
            ) : <button type="button" className="btn text" onClick={() => setConfirmReset(true)}>Vorgang verwerfen</button>) : null}
          </div>
          <p className="body-s muted mt-0 mb-0">Der Teil geht verschlüsselt direkt an OpenBao. Er wird weder gespeichert noch protokolliert; im Protokoll steht nur, wer wann einen Teil eingegeben hat.
            {DEMO ? ' Demo: Jede Eingabe zählt als ein Teil.' : ''}</p>
        </form>
      )}
      <ErrorBanner error={error} />
    </div>
  );
}

/**
 * OpenBao sofort versiegeln (z. B. bei Verdacht auf Kompromittierung oder vor Wartungsarbeiten).
 * Zeigt, was danach stillsteht, verlangt eine Bestätigung und den persönlichen Vault-Code (TOTP).
 */
export function VaultSealDialog({ open, onClose, onSealed }: { open: boolean; onClose: () => void; onSealed: () => void }) {
  const snack = useSnackbar();
  const { data: st, error: loadError, reload } = useApi(() => (open ? api.get<SealState>('/api/vault/seal') : Promise.resolve(null)), [open]);
  const [ack, setAck] = useState(false);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { if (open) { setAck(false); setReason(''); setCode(''); setError(null); } }, [open]);
  const blocked = !!st && (!st.webSeal || st.canSeal === false);
  const ready = !!st && !blocked && ack && code.length === 6 && !busy;
  const submit = async () => {
    if (!ready) return;
    setBusy(true); setError(null);
    try {
      await api.post<SealState>('/api/vault/seal/now', { code, reason: reason.trim() || undefined });
      snack('Vault versiegelt');
      onSealed();
    } catch (e) { setError(e); setCode(''); } finally { setBusy(false); }
  };
  const t = st?.threshold || 3, n = st?.shares || 5;
  return (
    <Dialog open={open} title="Vault versiegeln" onClose={onClose}
      actions={<>
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled danger" disabled={!ready} onClick={() => void submit()}><Icon name="lock" size={20} /> Jetzt versiegeln</button>
      </>}>
      <ErrorBanner error={loadError ?? error} />
      {!st && !loadError ? <ListSkeleton rows={2} /> : null}
      {st ? (
        <form className="stack seal-form" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div className="banner tone-error" role="alert"><Icon name="warning" /><div className="body-m">
            <strong>OpenBao wird sofort versiegelt.</strong> Danach steht bis zum Entsperren still:
            <ul className="seal-effects">
              <li>Vault: Anzeigen, Anlegen und Ändern von Einträgen, auch der eigene Vault-Code</li>
              <li>neue SSH- und RDP-Verbindungen mit Zugangsdaten aus dem Vault</li>
              <li>Freigabe-Links (Abholen), Zertifikats-Ausrollen und Vault-Hygiene</li>
            </ul>
            Entsperren geht nur mit <strong>{t} von {n} Schlüsselteilen</strong>, eingegeben von {t} verschiedenen Admins, hier auf der Vault-Seite oder mit <code className="mono">openbao-unseal.sh</code>.
          </div></div>
          {st.canSeal !== false && st.active && (st.active.ssh || st.active.rdp) ? (
            <div className="banner tone-warning"><Icon name="terminal" /><div className="body-m">Gerade laufen <strong>{st.active.ssh}</strong> SSH- und <strong>{st.active.rdp}</strong> RDP-Sitzungen.
              Sie bleiben verbunden, bis sie beendet werden; neue Verbindungen mit Vault-Zugangsdaten gehen erst nach dem Entsperren wieder. Sitzungen beenden: Sicherheit → SSH-/RDP-Sitzungen.</div></div>
          ) : null}
          {!st.webSeal ? (
            <div className="banner tone-info"><Icon name="info" /><div className="body-m">Versiegeln über die Oberfläche ist abgeschaltet (nur mit Pflicht zum zweiten Faktor und <code className="mono">VAULT_WEB_SEAL=1</code>).</div></div>
          ) : st.canSeal === false ? (
            <SealRightSetup threshold={t} onGranted={reload} />
          ) : (
            <>
              <div className="field">
                <label htmlFor="seal-reason">Grund (steht im Protokoll und in der Glocke aller Admins)</label>
                <input id="seal-reason" className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="z. B. Verdacht auf kompromittiertes Konto, Wartung" />
              </div>
              <label className="checkbox"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                <span className="body-m">Ich habe verstanden, dass zum Entsperren {t} Schlüsselverwahrende gebraucht werden.</span></label>
              <div className="field">
                <label htmlFor="seal-code">Dein Vault-Code (6 Ziffern aus der Authenticator-App)</label>
                <input id="seal-code" name="totp" className="input mono totp-code" inputMode="numeric" autoComplete="one-time-code" placeholder="000000"
                  value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
              </div>
              {DEMO ? <p className="body-s muted mt-0 mb-0">Demo: Jeder 6-stellige Code wird angenommen.</p> : null}
            </>
          )}
        </form>
      ) : null}
    </Dialog>
  );
}

/**
 * Einmalig: der Werkbank in OpenBao das Recht zum Versiegeln geben. Drei Admins geben je ihren
 * Schlüsselteil ein; OpenBao erzeugt daraus ein Root-Token, das nur das Backend sieht, die Policy
 * „werkbank-seal“ setzt und sofort widerruft. Ersetzt scripts/openbao-seal-recht.sh.
 */
export function SealRightSetup({ threshold, onGranted, finish = false }: { threshold: number; onGranted: () => void;
  /** OpenBao ist initialisiert, aber der Werkbank fehlen die Zugangsdaten: Einrichtung mit Schlüsselteilen abschließen */
  finish?: boolean }) {
  const snack = useSnackbar();
  const [st, setSt] = useState<SealRightState | null>(null);
  const [share, setShare] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    try { const s = await api.get<SealRightState>('/api/vault/seal/right'); setSt(s); if (s.canSeal) onGranted(); } catch (e) { setError(e); }
  }, [onGranted]);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 5000);
    return () => window.clearInterval(t);
  }, [load]);
  const act = async (path: string, body?: unknown) => {
    setBusy(true); setError(null);
    try {
      const s = await api.post<SealRightState>(path, body);
      setSt(s);
      if (s.granted || s.canSeal) { snack(finish ? 'OpenBao-Einrichtung abgeschlossen' : 'Recht zum Versiegeln eingerichtet'); onGranted(); }
      return s;
    } catch (e) { setError(e); void load(); return null; } finally { setBusy(false); }
  };
  const submit = async () => {
    const key = share;
    setShare(''); setShow(false);
    const s = await act('/api/vault/seal/right/share', { key, nonce: st?.nonce || undefined });
    if (s && !s.granted) snack(`Teil angenommen (${s.progress} von ${s.required})`);
    if (!s) ref.current?.focus();
  };
  const req = st?.required || threshold;
  return (
    <div className="stack seal-right">
      <div className="banner tone-info"><Icon name="info" /><div className="body-m">
        {finish ? (<>
          <strong>OpenBao ist initialisiert, aber der Werkbank fehlen die Zugangsdaten.</strong> Zum Abschließen geben {req} Admins nacheinander ihren Schlüsselteil ein.
          OpenBao erzeugt daraus ein kurzlebiges Root-Token, das nur die Werkbank sieht. Sie richtet damit Transit-Schlüssel, Rechte und ihre Zugangsdaten ein und widerruft das Token sofort.
        </>) : (<>
          <strong>Die Werkbank darf OpenBao noch nicht versiegeln.</strong> Das wird einmalig hier eingerichtet: {req} Admins geben nacheinander ihren Schlüsselteil ein.
          OpenBao erzeugt daraus ein kurzlebiges Root-Token, das nur die Werkbank sieht. Sie gibt sich damit ausschließlich das Recht <em>Versiegeln</em> und widerruft das Token sofort.
        </>)}
      </div></div>
      {!st ? (error ? null : <ListSkeleton rows={1} />) : !st.started ? (
        <div><button type="button" className="btn tonal" disabled={busy} onClick={() => void act('/api/vault/seal/right/start')}><Icon name="key" size={20} /> Einrichten beginnen</button></div>
      ) : !st.ours ? (
        <div className="banner tone-warning"><Icon name="warning" /><div className="body-m">In OpenBao läuft bereits ein anderer Vorgang (z. B. das Skript auf dem Server, oder die Werkbank wurde neu gestartet).
          <div className="row" style={{ marginTop: 8 }}><button type="button" className="btn tonal" disabled={busy} onClick={() => void act('/api/vault/seal/right/cancel').then((s) => s && act('/api/vault/seal/right/start'))}>Verwerfen und neu beginnen</button></div></div></div>
      ) : (
        <>
          <div className="stack unseal-progress" aria-label={`Fortschritt ${st.progress} von ${req}`}>
            <div className="row between"><strong>Fortschritt</strong><span className="body-m">{st.progress} von {req}</span></div>
            <div className="unseal-steps">{Array.from({ length: req }, (_, i) => <span key={i} className={i < st.progress ? 'done' : ''} />)}</div>
            {st.contributors.length ? <span className="body-s muted">Eingegeben von: {st.contributors.join(', ')}</span> : null}
          </div>
          {st.distinct && st.youContributed ? (
            <div className="banner tone-info"><Icon name="check" /><div className="body-m">Dein Teil ist eingegeben. Die fehlenden {req - st.progress} gibt jeweils ein anderer Admin {finish ? 'auf der Vault-Seite' : 'hier im Dialog (Vault → Versiegeln)'} ein. Die Anzeige aktualisiert sich von selbst.</div></div>
          ) : (
            <div className="field">
              <label htmlFor="sealright-share">Dein Schlüsselteil</label>
              <div className="row">
                <input ref={ref} id="sealright-share" className="input mono grow" type={show ? 'text' : 'password'} autoComplete="off" spellCheck={false}
                  autoCapitalize="off" autoCorrect="off" data-lpignore="true" data-1p-ignore="true" value={share} onChange={(e) => setShare(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (share.trim()) void submit(); } }} placeholder="Base64 oder Hex, wie bei der Einrichtung ausgegeben" />
                <button type="button" className="icon-btn" onClick={() => setShow((v) => !v)} aria-label={show ? 'Verbergen' : 'Anzeigen'} title={show ? 'Verbergen' : 'Anzeigen'}><Icon name={show ? 'visibility_off' : 'visibility'} /></button>
              </div>
            </div>
          )}
          <div className="row">
            {st.distinct && st.youContributed ? null : <button type="button" className="btn filled" disabled={busy || !share.trim()} onClick={() => void submit()}><Icon name="key" size={20} /> Teil eingeben</button>}
            {confirmCancel ? (
              <>
                <button type="button" className="btn text" onClick={() => setConfirmCancel(false)}>Nicht verwerfen</button>
                <button type="button" className="btn filled danger" disabled={busy} onClick={() => { setConfirmCancel(false); void act('/api/vault/seal/right/cancel'); }}>Wirklich verwerfen</button>
              </>
            ) : <button type="button" className="btn text" onClick={() => setConfirmCancel(true)}>Vorgang verwerfen</button>}
          </div>
        </>
      )}
      <p className="body-s muted mt-0 mb-0">Die Teile gehen verschlüsselt direkt an OpenBao und werden weder gespeichert noch protokolliert. Alternativ auf dem Server: <code className="mono">sudo werkbank-ctl ./scripts/openbao-seal-recht.sh</code>{finish ? ' (richtet auch die Zugangsdaten ein, wenn sie fehlen)' : ''}
        {DEMO ? ' Demo: Jede Eingabe zählt als ein Teil.' : ''}</p>
      <ErrorBanner error={error} />
    </div>
  );
}
