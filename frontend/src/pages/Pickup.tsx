/**
 * Öffentliche Abholseite für bereitgestellte Zertifikate (ohne Anmeldung).
 * Der Schlüssel steht im #-Teil des Links und wird nie an den Server geschickt; entschlüsselt wird hier im Browser.
 */
import { useEffect, useState } from 'react';
import { DEMO } from '../api/client';
import type { PublicShareInfo } from '../api/types';
import { ExpressiveShape, Icon } from '../components/Icon';
import { fmtDateTime } from '../util/format';

const PICKUP_RE = /\/abholen\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:#([A-Za-z0-9_-]{43}))?/i;

export function isPickupUrl(): boolean {
  return PICKUP_RE.test(window.location.pathname + window.location.hash);
}

/** ID und Schlüssel aus der Adresse lesen und den Schlüssel danach aus der Adresszeile entfernen. */
let linkParts: { id: string; key: string | null } | null = null;
function takeLinkParts(): { id: string; key: string | null } {
  if (linkParts) return linkParts; // nur einmal lesen (StrictMode ruft Initialisierer doppelt auf)
  const m = PICKUP_RE.exec(window.location.pathname + window.location.hash)!;
  if (m[2]) {
    const clean = window.location.hash.startsWith('#/') ? `${window.location.pathname}#/abholen/${m[1]}` : window.location.pathname;
    window.history.replaceState(null, '', clean);
  }
  linkParts = { id: m[1]!.toLowerCase(), key: m[2] ?? null };
  return linkParts;
}

class PickupError extends Error { constructor(msg: string, readonly code: string | null) { super(msg); } }

async function publicCall<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  if (DEMO) {
    const { demoRequest } = await import('../api/demo');
    try { return await demoRequest<T>(method, path, body); } catch (e) { throw new PickupError((e as Error).message, (e as { code?: string }).code ?? null); }
  }
  const res = await fetch(path, {
    method, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw new PickupError(data.message ?? `Fehler ${res.status}`, data.error ?? null);
  return data as T;
}

const b64ToBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function decrypt(keyB64url: string, id: string, ivB64: string, dataB64: string): Promise<{ fileName: string; mime: string; dataB64: string; password?: string }> {
  const key = await crypto.subtle.importKey('raw', b64ToBytes(keyB64url), 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(ivB64), additionalData: new TextEncoder().encode(id) }, key, b64ToBytes(dataB64));
  return JSON.parse(new TextDecoder().decode(plain)) as { fileName: string; mime: string; dataB64: string; password?: string };
}

const STATE_TEXT: Record<string, string> = {
  used: 'Diese Datei wurde bereits abgerufen. Bitte bei der IT eine neue Bereitstellung anfordern.',
  expired: 'Dieser Link ist abgelaufen. Bitte bei der IT eine neue Bereitstellung anfordern.',
  revoked: 'Diese Bereitstellung wurde von der IT zurückgezogen.',
  blocked: 'Nach zu vielen falschen PINs ist diese Bereitstellung gesperrt. Bitte bei der IT melden.',
};

export default function Pickup() {
  const [{ id, key }] = useState(takeLinkParts);
  const [info, setInfo] = useState<PublicShareInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ fileName: string; password?: string; remaining: number } | null>(null);

  useEffect(() => {
    document.title = 'Zertifikat abholen';
    publicCall<PublicShareInfo>('GET', `/api/public/shares/${id}`).then(setInfo).catch((e: Error) => setError(e.message));
  }, [id]);

  const open = async () => {
    if (!key) return;
    setBusy(true); setError(null);
    try {
      const r = await publicCall<{ iv: string; data: string; remaining: number }>('POST', `/api/public/shares/${id}/open`, { pin: pin.replace(/\s/g, '') });
      const p = await decrypt(key, id, r.iv, r.data);
      const url = URL.createObjectURL(new Blob([b64ToBytes(p.dataB64)], { type: p.mime }));
      const a = document.createElement('a'); a.href = url; a.download = p.fileName; document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setDone({ fileName: p.fileName, password: p.password, remaining: r.remaining });
      setPin('');
    } catch (e) {
      if (e instanceof PickupError) {
        setError(e.message);
        if (e.code === 'share_blocked' || e.code === 'share_used' || e.code === 'share_expired' || e.code === 'share_revoked') {
          setInfo((i) => (i ? { ...i, state: e.code!.slice(6) as PublicShareInfo['state'] } : i));
        }
      } else setError('Die Datei ließ sich nicht entschlüsseln. Ist der Link vollständig (inklusive Teil nach dem #)?');
    } finally { setBusy(false); }
  };

  return (
    <main className="pickup">
      <div className="pickup-brand"><span className="brand-mark"><ExpressiveShape lobes={6} depth={0.09} /></span><span className="title-l">IT – Zertifikat abholen</span></div>
      <div className="card stack pickup-card">
        {!info && !error ? <p className="muted">Wird geladen …</p> : null}
        {!info && error ? <div className="banner tone-error"><Icon name="warning" size={20} /><span>{error}</span></div> : null}
        {info ? (
          <>
            <div className="row"><span className="tile-icon tone-primary"><Icon name="certificate" size={26} /></span>
              <div className="stack gap-xs"><span className="title-m mono">{info.fileName}</span>
                <span className="body-s muted">{info.state === 'ready' ? `Abholbar bis ${fmtDateTime(info.expiresAt)}` : 'Nicht mehr abholbar'}</span></div></div>
            {info.message ? <div className="card filled body-m pre">{info.message}</div> : null}
            {done ? (
              <div className="stack">
                <div className="banner tone-success"><Icon name="check" size={20} /><span>Die Datei <strong className="mono">{done.fileName}</strong> wurde heruntergeladen.</span></div>
                {done.password !== undefined ? (
                  <div className="field"><label>Kennwort der .p12-Datei</label>
                    <div className="row"><div className="secret grow mono">{done.password || '(leer)'}</div>
                      <button className="icon-btn" onClick={() => void navigator.clipboard.writeText(done.password ?? '')} aria-label="Kennwort kopieren" title="Kopieren"><Icon name="copy" /></button></div></div>
                ) : null}
                <p className="body-s muted mt-0">{done.remaining > 0 ? `Noch ${done.remaining} weitere${done.remaining === 1 ? 'r' : ''} Abruf möglich.` : 'Der Link ist jetzt verbraucht.'} Bitte die Datei sicher ablegen und nicht weiterleiten.</p>
              </div>
            ) : info.state !== 'ready' ? (
              <div className="banner tone-warning"><Icon name="warning" size={20} /><span>{STATE_TEXT[info.state]}</span></div>
            ) : !key ? (
              <div className="banner tone-error"><Icon name="warning" size={20} /><span>Der Link ist unvollständig: Der Teil nach dem # fehlt. Bitte den Link vollständig aus der E-Mail kopieren.</span></div>
            ) : (
              <form className="stack" onSubmit={(e) => { e.preventDefault(); void open(); }}>
                <div className="field"><label htmlFor="pin">PIN (8 Ziffern – haben Sie telefonisch oder per SMS bekommen)</label>
                  <input id="pin" className="input mono pickup-pin" inputMode="numeric" autoComplete="one-time-code" maxLength={9} value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/[^\d ]/g, ''))} autoFocus /></div>
                {error ? <div className="banner tone-error"><Icon name="warning" size={20} /><span>{error}</span></div> : null}
                <button className="btn filled" disabled={busy || pin.replace(/\s/g, '').length !== 8}><Icon name="download" size={20} /> Entschlüsseln und herunterladen</button>
              </form>
            )}
          </>
        ) : null}
      </div>
      <p className="body-s muted pickup-foot">Die Datei ist Ende-zu-Ende verschlüsselt und wird erst in Ihrem Browser entschlüsselt.
        Der Zugriff wird protokolliert.{DEMO ? ' Demo: PIN 1234 5678.' : ''}</p>
    </main>
  );
}
