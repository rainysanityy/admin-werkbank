import { useMemo, useState } from 'react';
import { intToIp, ipToInt, parseCidr } from '../../util/ipv4';

export default function SubnetCalc() {
  const [input, setInput] = useState('10.20.30.40/26');
  const r = useMemo(() => {
    const v = input.trim();
    const [ip, p] = v.includes('/') ? v.split('/') : [v.split(' ')[0], v.split(' ')[1]];
    let prefix = Number(p);
    // Netzmaske statt Präfix erlaubt (z. B. 255.255.255.192)
    if (p && p.includes('.')) { const m = ipToInt(p); if (m === null) return null; prefix = (m >>> 0).toString(2).replace(/0+$/, '').length; }
    if (!ip || ipToInt(ip) === null || !Number.isInteger(prefix)) return null;
    const range = parseCidr(`${ip}/${prefix}`);
    if (!range) return null;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return { range, prefix, ip, mask: intToIp(mask), wildcard: intToIp(~mask >>> 0) };
  }, [input]);
  return (
    <div className="split">
      <div className="card stack">
        <div className="field"><label htmlFor="sn-in">IP-Adresse mit Präfix oder Netzmaske</label>
          <input id="sn-in" className="input mono" value={input} onChange={(e) => setInput(e.target.value)} placeholder="192.168.10.17/24 oder 192.168.10.17 255.255.255.0" /></div>
        {r ? (
          <dl className="kv">
            <dt>Netzadresse</dt><dd className="mono">{intToIp(r.range.network)}/{r.prefix}</dd>
            <dt>Netzmaske</dt><dd className="mono">{r.mask}</dd>
            <dt>Wildcard</dt><dd className="mono">{r.wildcard}</dd>
            <dt>Erste Adresse</dt><dd className="mono">{intToIp(r.range.firstHost)}</dd>
            <dt>Letzte Adresse</dt><dd className="mono">{intToIp(r.range.lastHost)}</dd>
            <dt>Broadcast</dt><dd className="mono">{intToIp(r.range.broadcast)}</dd>
            <dt>Nutzbare Hosts</dt><dd>{r.range.size.toLocaleString('de-DE')}</dd>
            <dt>Typ</dt><dd>{/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(r.ip) ? 'Privat (RFC 1918)' : /^127\./.test(r.ip) ? 'Loopback' : /^169\.254\./.test(r.ip) ? 'Link-Local' : 'Öffentlich'}</dd>
          </dl>
        ) : <p className="text-error">Eingabe nicht erkannt. Beispiel: 10.0.0.5/24</p>}
      </div>
      <div className="card stack">
        <h2 className="title-m mt-0 mb-0">Übersicht Präfixe</h2>
        <div className="table-wrap"><table className="data">
          <thead><tr><th>Präfix</th><th>Maske</th><th>Hosts</th></tr></thead>
          <tbody>{[30, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 16].map((p) => (
            <tr key={p}><td className="mono">/{p}</td><td className="mono">{intToIp((0xffffffff << (32 - p)) >>> 0)}</td><td>{(2 ** (32 - p) - 2).toLocaleString('de-DE')}</td></tr>
          ))}</tbody>
        </table></div>
      </div>
    </div>
  );
}
