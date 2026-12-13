import { useState } from 'react';

const WHO = ['Besitzer', 'Gruppe', 'Andere'];
const WHAT = [{ bit: 4, label: 'Lesen' }, { bit: 2, label: 'Schreiben' }, { bit: 1, label: 'Ausführen' }];

export default function ChmodCalc() {
  const [mode, setMode] = useState([7, 5, 0]);
  const [special, setSpecial] = useState(0);
  const [file, setFile] = useState('/opt/werkbank/skript.sh');
  const octal = `${special ? special : ''}${mode.join('')}`;
  const sym = mode.map((m, i) => {
    const r = m & 4 ? 'r' : '-', w = m & 2 ? 'w' : '-';
    let x = m & 1 ? 'x' : '-';
    if (i === 0 && special & 4) x = m & 1 ? 's' : 'S';
    if (i === 1 && special & 2) x = m & 1 ? 's' : 'S';
    if (i === 2 && special & 1) x = m & 1 ? 't' : 'T';
    return r + w + x;
  }).join('');
  const setOctal = (v: string) => {
    if (!/^[0-7]{3,4}$/.test(v)) return;
    const d = v.split('').map(Number);
    if (d.length === 4) { setSpecial(d[0]!); setMode(d.slice(1)); } else { setSpecial(0); setMode(d); }
  };
  return (
    <div className="split">
      <div className="card stack">
        <div className="perm-grid" role="group" aria-label="Rechte">
          <span />{WHAT.map((w) => <strong key={w.bit} className="body-s">{w.label}</strong>)}
          {WHO.map((who, i) => (
            <div key={who} className="kv-row">
              <span className="rowlabel">{who}</span>
              {WHAT.map((w) => (
                <input key={w.bit} type="checkbox" aria-label={`${who}: ${w.label}`} checked={(mode[i]! & w.bit) !== 0}
                  onChange={() => setMode((m) => m.map((v, j) => (j === i ? v ^ w.bit : v)))} />
              ))}
            </div>
          ))}
        </div>
        <div className="row">
          {[{ b: 4, l: 'SetUID' }, { b: 2, l: 'SetGID' }, { b: 1, l: 'Sticky' }].map((s) => (
            <label key={s.b} className="checkbox"><input type="checkbox" checked={(special & s.b) !== 0} onChange={() => setSpecial((x) => x ^ s.b)} /> {s.l}</label>
          ))}
        </div>
      </div>
      <div className="card stack">
        <div className="field"><label htmlFor="ch-oct">Oktal</label>
          <input id="ch-oct" className="input mono" value={octal} onChange={(e) => setOctal(e.target.value)} /></div>
        <div className="field"><label>Symbolisch</label><div className="secret">-{sym}</div></div>
        <div className="field"><label htmlFor="ch-file">Datei</label>
          <input id="ch-file" className="input mono" value={file} onChange={(e) => setFile(e.target.value)} /></div>
        <div className="field"><label>Befehl</label><pre className="code-out">chmod {octal} {file}</pre></div>
        {mode[2]! & 2 ? <p className="text-warning body-m">Achtung: „Andere“ dürfen schreiben (world-writable).</p> : null}
      </div>
    </div>
  );
}
