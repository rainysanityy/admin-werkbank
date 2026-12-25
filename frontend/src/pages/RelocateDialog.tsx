import { useState } from 'react';
import { api } from '../api/client';
import { useSites } from '../components/sites';
import { Dialog, ErrorBanner, useSaver } from '../components/ui';

/** Gerät oder Menge an eine andere eigene Dienststelle umlagern */
export function RelocateDialog({ what, url, from, max, onClose, onSaved }: {
  what: string; url: string; from: { id: string; name: string }; max?: number; onClose: () => void; onSaved: () => void;
}) {
  const { targets } = useSites('lager');
  const to = targets.filter((s) => s.id !== from.id);
  const [pick, setPick] = useState(to[0]?.id ?? '');
  const [qty, setQty] = useState(1);
  const { busy, error, save } = useSaver();
  return (
    <Dialog open title={`Umlagern: ${what}`} onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !pick || (max !== undefined && (qty < 1 || qty > max))}
          onClick={() => void save(() => api.post(url, { site_id: pick, ...(max === undefined ? {} : { quantity: qty }) }), 'Umgelagert', onSaved)}>Umlagern</button></>}>
      <ErrorBanner error={error} />
      <p className="body-m mt-0">Liegt jetzt an der Dienststelle <strong>{from.name}</strong>{max !== undefined ? ` (Bestand ${max})` : ''}. Im Journal beider Dienststellen steht eine Buchung.</p>
      <div className="form-grid two">
        <div className="field"><label htmlFor="rl-site">Neue Dienststelle</label>
          <select id="rl-site" className="select" value={pick} onChange={(e) => setPick(e.target.value)}>{to.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        {max !== undefined ? <div className="field"><label htmlFor="rl-qty">Menge</label>
          <input id="rl-qty" className="input" type="number" min={1} max={max} value={qty} onChange={(e) => setQty(Math.trunc(Number(e.target.value) || 0))} /></div> : null}
      </div>
    </Dialog>
  );
}
