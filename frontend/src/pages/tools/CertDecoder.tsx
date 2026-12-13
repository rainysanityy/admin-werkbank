import { useState } from 'react';
import { api } from '../../api/client';
import { Icon } from '../../components/Icon';
import { ErrorBanner, StatusChip } from '../../components/ui';
import { fmtDateTime } from '../../util/format';

interface Info { subject: string; issuer: string; subjectAltName: string | null; serialNumber: string; validFrom: string; validTo: string;
  daysRemaining: number; fingerprint256: string; key: string; selfSigned: boolean; keyUsage: string[] | null; ca: boolean }

export default function CertDecoder() {
  const [pem, setPem] = useState('');
  const [info, setInfo] = useState<Info[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const decode = async () => {
    setError(null); setInfo(null);
    try { setInfo((await api.post<{ certs: Info[] }>('/api/tools/x509', { pem })).certs); } catch (e) { setError(e); }
  };
  return (
    <div className="split">
      <div className="card stack">
        <div className="field"><label htmlFor="cd-pem">Zertifikat(e) im PEM-Format</label>
          <textarea id="cd-pem" className="textarea mono" rows={12} value={pem} onChange={(e) => setPem(e.target.value)} placeholder="-----BEGIN CERTIFICATE-----" /></div>
        <div className="row">
          <input className="input" type="file" accept=".pem,.crt,.cer" aria-label="Datei laden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setPem(await f.text()); }} />
          <button className="btn filled" disabled={!pem.includes('BEGIN CERTIFICATE')} onClick={() => void decode()}><Icon name="search" size={20} /> Auslesen</button>
        </div>
        <p className="body-s muted mt-0">Nur öffentliche Zertifikate einfügen, keine privaten Schlüssel. Tipp: <span className="mono">openssl s_client -connect host:443 -showcerts</span></p>
      </div>
      <div className="stack">
        <ErrorBanner error={error} />
        {(info ?? []).map((c, i) => (
          <div key={c.fingerprint256} className="card stack">
            <div className="row between"><h2 className="title-m mt-0 mb-0">{i === 0 ? 'Zertifikat' : `Kette ${i}`}{c.ca ? ' (CA)' : ''}</h2>
              <StatusChip status={c.daysRemaining < 0 ? 'down' : c.daysRemaining < 30 ? 'warn' : 'up'} /></div>
            <dl className="kv">
              <dt>Betreff</dt><dd className="mono">{c.subject}</dd>
              <dt>Aussteller</dt><dd className="mono">{c.issuer}{c.selfSigned ? ' (selbstsigniert)' : ''}</dd>
              {c.subjectAltName ? <><dt>Alternativnamen</dt><dd className="mono">{c.subjectAltName}</dd></> : null}
              <dt>Gültig ab</dt><dd>{fmtDateTime(c.validFrom)}</dd>
              <dt>Gültig bis</dt><dd>{fmtDateTime(c.validTo)} ({c.daysRemaining} Tage)</dd>
              <dt>Schlüssel</dt><dd>{c.key}</dd>
              {c.keyUsage ? <><dt>Verwendung</dt><dd className="mono body-s">{c.keyUsage.join(', ')}</dd></> : null}
              <dt>Seriennummer</dt><dd className="mono body-s">{c.serialNumber}</dd>
              <dt>SHA-256</dt><dd className="mono body-s">{c.fingerprint256}</dd>
            </dl>
          </div>
        ))}
      </div>
    </div>
  );
}
