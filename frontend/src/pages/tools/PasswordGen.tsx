import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icon';
import { Segmented, useSnackbar } from '../../components/ui';
import { entropyBits, generatePassphrase, generatePassword, passphraseBits } from '../../util/password';

export default function PasswordGen() {
  const snack = useSnackbar();
  const [kind, setKind] = useState<'pw' | 'phrase'>('pw');
  const [length, setLength] = useState(20);
  const [words, setWords] = useState(6);
  const [opts, setOpts] = useState({ upper: true, digits: true, symbols: true });
  const [list, setList] = useState<string[]>([]);
  const gen = () => setList(Array.from({ length: 5 }, () => (kind === 'pw' ? generatePassword({ length, ...opts }) : generatePassphrase(words))));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(gen, [kind, length, words, opts]);
  const bits = kind === 'pw' ? entropyBits({ length, ...opts }) : passphraseBits(words);
  return (
    <div className="split">
      <div className="card stack">
        <Segmented label="Art" value={kind} onChange={setKind} options={[{ value: 'pw', label: 'Kennwort' }, { value: 'phrase', label: 'Passphrase' }]} />
        {kind === 'pw' ? (
          <>
            <div className="field"><label htmlFor="pw-len">Länge: {length} Zeichen</label>
              <input id="pw-len" type="range" min={12} max={64} value={length} onChange={(e) => setLength(Number(e.target.value))} /></div>
            <div className="row">
              <label className="checkbox"><input type="checkbox" checked={opts.upper} onChange={(e) => setOpts({ ...opts, upper: e.target.checked })} /> Großbuchstaben</label>
              <label className="checkbox"><input type="checkbox" checked={opts.digits} onChange={(e) => setOpts({ ...opts, digits: e.target.checked })} /> Ziffern</label>
              <label className="checkbox"><input type="checkbox" checked={opts.symbols} onChange={(e) => setOpts({ ...opts, symbols: e.target.checked })} /> Sonderzeichen</label>
            </div>
          </>
        ) : (
          <div className="field"><label htmlFor="pw-w">Wörter: {words}</label>
            <input id="pw-w" type="range" min={4} max={10} value={words} onChange={(e) => setWords(Number(e.target.value))} /></div>
        )}
        <p className={`body-m ${bits < 80 ? 'text-warning' : ''}`}>Stärke: etwa {bits} Bit{bits < 80 ? ' – für Admin-Konten mindestens 80 Bit wählen' : ''}</p>
        <p className="body-s muted mt-0">Erzeugt lokal im Browser (Web Crypto). Nichts wird an den Server gesendet.</p>
      </div>
      <div className="card stack">
        <div className="row between"><h2 className="title-m mt-0 mb-0">Vorschläge</h2><button className="btn tonal" onClick={gen}><Icon name="refresh" size={20} /> Neu</button></div>
        {list.map((p) => (
          <div key={p} className="row"><div className="secret grow">{p}</div>
            <button className="icon-btn" aria-label="Kopieren" title="Kopieren" onClick={() => { void navigator.clipboard.writeText(p); snack('Kopiert'); }}><Icon name="copy" /></button></div>
        ))}
      </div>
    </div>
  );
}
