import { useEffect, useState } from 'react';
import { api, DEMO } from '../api/client';
import type { OpenBaoInitResult, OpenBaoSetupState } from '../api/types';
import { Icon } from '../components/Icon';
import { ErrorBanner, useApi, useSnackbar } from '../components/ui';
import { SealRightSetup } from './VaultLock';

/**
 * OpenBao über die Oberfläche einrichten (statt scripts/openbao-init.sh), nur für Admins.
 *  - noch nicht initialisiert: Teile/Schwelle wählen, mit Vault-Code bestätigen, einrichten
 *  - danach: Schlüsselteile GENAU EINMAL anzeigen, jeder Teil wird abgehakt, erst dann schließen
 *  - initialisiert, aber ohne Zugangsdaten: mit Schlüsselteilen abschließen
 */
export function OpenBaoSetupCard({ onDone }: { onDone: () => void }) {
  const { data: st, error: loadError, reload } = useApi(() => api.get<OpenBaoSetupState>('/api/vault/openbao'), []);
  const [result, setResult] = useState<OpenBaoInitResult | null>(null);
  if (result) return <SharesOnce result={result} onClosed={() => { setResult(null); reload(); onDone(); }} />;
  if (loadError) return <ErrorBanner error={loadError} />;
  if (!st || !st.available || (st.initialized && st.credentials)) return null;
  if (!st.reachable) {
    return <div className="banner tone-warning"><Icon name="warning" /><div className="body-m"><strong>OpenBao ist nicht erreichbar.</strong> Auf dem Server prüfen: <code className="mono">sudo werkbank-ctl status</code> (Dienst <code className="mono">openbao</code> muss laufen).</div></div>;
  }
  if (st.initialized) {
    return (
      <div className="card stack bao-setup">
        <div className="row"><span className="avatar tone-warning"><Icon name="key" size={20} /></span><h2 className="title-l mt-0 mb-0">OpenBao-Einrichtung abschließen</h2></div>
        {st.sealed ? <p className="body-m mt-0">OpenBao ist versiegelt. Bitte zuerst entsperren (3 Schlüsselteile, auf dem Server <code className="mono">openbao-unseal.sh</code>), danach hier abschließen.</p>
          : <SealRightSetup threshold={3} finish onGranted={() => { reload(); onDone(); }} />}
      </div>
    );
  }
  return <InitForm st={st} onResult={setResult} />;
}

function InitForm({ st, onResult }: { st: OpenBaoSetupState; onResult: (r: OpenBaoInitResult) => void }) {
  const [shares, setShares] = useState(st.defaults?.shares ?? 5);
  const [threshold, setThreshold] = useState(st.defaults?.threshold ?? 3);
  const [code, setCode] = useState('');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const valid = shares >= 1 && shares <= 10 && threshold >= 1 && threshold <= shares && (shares === 1 || threshold >= 2) && (!st.needsCode || code.length === 6);
  const submit = async () => {
    if (!valid || !ready || busy) return;
    setBusy(true); setError(null);
    try { onResult(await api.post<OpenBaoInitResult>('/api/vault/openbao/init', { shares, threshold, code: st.needsCode ? code : undefined })); }
    catch (e) { setError(e); setCode(''); } finally { setBusy(false); }
  };
  return (
    <div className="card stack bao-setup">
      <div className="row"><span className="avatar tone-primary"><Icon name="shield_lock" size={20} /></span><h2 className="title-l mt-0 mb-0">OpenBao einrichten</h2></div>
      <p className="body-m mt-0 mb-0">Der Vault verschlüsselt bisher mit einer lokalen Schlüsseldatei. Mit OpenBao verlässt der Schlüssel nie den Schlüsseldienst, jede Entschlüsselung wird dort protokolliert,
        und der Vault lässt sich <strong>versiegeln</strong>: nach jedem Neustart oder von Hand ist er gesperrt, bis mehrere Personen ihre Schlüsselteile eingeben.</p>
      <ul className="body-m bao-steps">
        <li>OpenBao erzeugt <strong>{shares} Schlüsselteile</strong>; zum Entsperren werden <strong>{threshold}</strong> davon gebraucht. Die Teile erscheinen <strong>einmal</strong> hier auf dem Bildschirm und werden nirgends gespeichert.</li>
        <li>Die Werkbank richtet Transit-Schlüssel, Rechte (auch zum Versiegeln) und ihre Zugangsdaten ein und widerruft das Root-Token sofort.</li>
        <li>Bestehende Vault-Einträge bleiben mit der lokalen Schlüsseldatei lesbar, neue werden über OpenBao verschlüsselt. Kein Neustart nötig.</li>
      </ul>
      {!st.allowed ? (
        <div className="banner tone-info"><Icon name="info" /><div className="body-m">Über die Oberfläche nur mit Pflicht zum zweiten Faktor (<code className="mono">REQUIRE_MFA=1</code>) und <code className="mono">VAULT_WEB_SEAL=1</code>. Sonst auf dem Server: <code className="mono">sudo werkbank-ctl ./scripts/openbao-init.sh</code></div></div>
      ) : (
        <form className="stack" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div className="row wrap bao-numbers">
            <div className="field"><label htmlFor="bao-shares">Schlüsselteile</label>
              <input id="bao-shares" className="input" type="number" min={1} max={10} value={shares} onChange={(e) => setShares(Number(e.target.value))} /></div>
            <div className="field"><label htmlFor="bao-threshold">davon zum Entsperren nötig</label>
              <input id="bao-threshold" className="input" type="number" min={1} max={10} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} /></div>
            {st.needsCode ? (
              <div className="field"><label htmlFor="bao-code">Dein Vault-Code</label>
                <input id="bao-code" className="input mono totp-code" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} /></div>
            ) : null}
          </div>
          {threshold > shares ? <span className="body-s" style={{ color: 'var(--md-sys-color-error)' }}>Es können nicht mehr Teile nötig sein, als es gibt.</span> : null}
          <label className="checkbox"><input type="checkbox" checked={ready} onChange={(e) => setReady(e.target.checked)} />
            <span className="body-m">Ich kann die {shares} Teile jetzt sicher an {shares === 1 ? 'die verwahrende Person' : `${shares} verschiedene Personen`} weitergeben (z. B. versiegelter Umschlag). Gehen mehr als {shares - threshold} verloren, ist der Vault nicht wiederherstellbar.</span></label>
          <div><button className="btn filled" type="submit" disabled={!valid || !ready || busy}><Icon name="shield_lock" size={20} /> {busy ? 'Richte ein …' : 'OpenBao jetzt einrichten'}</button></div>
          {DEMO ? <p className="body-s muted mt-0 mb-0">Demo: Es werden Beispiel-Teile angezeigt.</p> : null}
        </form>
      )}
      <ErrorBanner error={error} />
    </div>
  );
}

/** Einmalige Anzeige der Schlüsselteile. Schließen erst, wenn jeder Teil als übergeben abgehakt ist. */
function SharesOnce({ result, onClosed }: { result: OpenBaoInitResult; onClosed: () => void }) {
  const snack = useSnackbar();
  const [done, setDone] = useState<boolean[]>(() => result.keys.map(() => false));
  const [shown, setShown] = useState<number | null>(null);
  // Versehentliches Schließen/Neuladen verhindern, solange die Teile angezeigt werden
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);
  const copy = async (i: number) => {
    try { await navigator.clipboard.writeText(result.keys[i]!); snack(`Teil ${i + 1} kopiert – Zwischenablage danach leeren`); } catch { snack('Kopieren nicht möglich'); }
  };
  const all = done.every(Boolean);
  return (
    <div className="card stack bao-setup bao-shares">
      <div className="row"><span className="avatar tone-error"><Icon name="key" size={20} /></span><h2 className="title-l mt-0 mb-0">Schlüsselteile – nur jetzt sichtbar</h2></div>
      {result.error ? (
        <div className="banner tone-warning" role="alert"><Icon name="warning" /><div className="body-m"><strong>OpenBao ist initialisiert, die Einrichtung aber unvollständig:</strong> {result.error}.
          Die Teile unten trotzdem jetzt verteilen! Danach auf dieser Seite mit {result.threshold} Teilen <em>Einrichtung abschließen</em>.</div></div>
      ) : (
        <div className="banner tone-success"><Icon name="check" /><div className="body-m"><strong>OpenBao ist eingerichtet und entsperrt.</strong> Neue Vault-Einträge werden ab sofort über OpenBao verschlüsselt, Versiegeln ist erlaubt.
          {!result.credentialsSaved ? ' Achtung: Die Zugangsdaten konnten nicht dauerhaft gespeichert werden – nach einem Neustart des Backends „Einrichtung abschließen“.' : ''}</div></div>
      )}
      <p className="body-m mt-0 mb-0">Gib <strong>jeden Teil einer anderen Person</strong> (versiegelter Umschlag, eigener Passwort-Safe). Zum Entsperren nach jedem Neustart werden <strong>{result.threshold} von {result.shares}</strong> Teilen gebraucht.
        Die Werkbank speichert die Teile nicht; nach dem Schließen sind sie hier nicht mehr abrufbar. Kein Bildschirmfoto machen.</p>
      <div className="bao-share-list">
        {result.keys.map((k, i) => (
          <div key={i} className="bao-share">
            <span className={`avatar ${done[i] ? 'tone-success' : 'tone-secondary'}`}><Icon name={done[i] ? 'check' : 'key'} size={20} /></span>
            <div className="grow">
              <div className="body-l"><strong>Teil {i + 1}</strong></div>
              <code className="mono body-s bao-share-key">{shown === i ? k : '•'.repeat(Math.min(44, k.length))}</code>
            </div>
            <button type="button" className="icon-btn" onClick={() => setShown(shown === i ? null : i)} aria-label={shown === i ? 'Verbergen' : 'Anzeigen'} title={shown === i ? 'Verbergen' : 'Anzeigen'}><Icon name={shown === i ? 'visibility_off' : 'visibility'} /></button>
            <button type="button" className="btn text" onClick={() => void copy(i)}><Icon name="copy" size={18} /> Kopieren</button>
            <label className="checkbox"><input type="checkbox" checked={done[i]} onChange={(e) => setDone((d) => d.map((x, j) => (j === i ? e.target.checked : x)))} /> übergeben</label>
          </div>
        ))}
      </div>
      <div className="row">
        <button className="btn filled" disabled={!all} onClick={async () => {
          await api.post('/api/vault/openbao/verteilt').catch(() => undefined);
          try { await navigator.clipboard.writeText(''); } catch { /* egal */ }
          onClosed();
        }}><Icon name="check" size={20} /> Alle Teile übergeben – Anzeige schließen</button>
        {!all ? <span className="body-s muted">Erst jeden Teil als übergeben abhaken.</span> : null}
      </div>
    </div>
  );
}
