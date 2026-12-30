/**
 * Sicherheit → Honeypot (Honeytokens, nur Admins): Zugangsdaten, die niemand braucht. Jede Benutzung ist ein Alarm.
 *  - Treffer: Verlauf, Filter, Details mit Umfeld, Bewertung, CSV
 *  - Honeypots: Konten und Vault-Einträge auslegen, pausieren, entfernen
 *  - Server: wo die Honeypot-Datei (koeder.sh der Härtung) aktiv ist und was fehlt
 *  - Einstellungen: Alarm, Erinnerung, Aufbewahrung, Ausnahmen
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { HoneytokenData, HoneytokenHit } from '../api/types';
import { Icon } from '../components/Icon';
import { CountUp } from '../motion';
import { useSites } from '../components/sites';
import { ErrorBanner, ListSkeleton, Segmented, useApi } from '../components/ui';
import { Config, ExceptionDialog } from './honeypot/Config';
import { Decoys } from './honeypot/Decoys';
import { HitDialog } from './honeypot/HitDialog';
import { Hits } from './honeypot/Hits';
import { Servers } from './honeypot/Servers';
import { fileState } from './honeypot/shared';

type Area = 'treffer' | 'honeypots' | 'server' | 'einstellungen';

export function SecurityDecoys() {
  const { query, site } = useSites('server');
  const [params, setParams] = useSearchParams();
  const [version, setVersion] = useState(0);
  const { data, error, loading } = useApi(() => api.get<HoneytokenData>('/api/security/decoys', query), [site, version]);
  const [except, setExcept] = useState<{ hit: HoneytokenHit; src: string | null } | 'new' | null>(null);
  const changed = () => setVersion((v) => v + 1);
  if (!data) return <><ErrorBanner error={error} />{loading ? <ListSkeleton rows={4} /> : null}</>;
  const area = (params.get('bereich') ?? 'treffer') as Area;
  const go = (o: Record<string, string>) => setParams(new URLSearchParams(Object.entries(o).filter(([, v]) => v)));
  const openHit = params.get('treffer');
  const setHit = (id: string | null) => { const p = new URLSearchParams(params); if (id) p.set('treffer', id); else p.delete('treffer'); setParams(p, { replace: true }); };
  const states = data.servers.map((s) => fileState(s).key);
  const active = states.filter((k) => k === 'ok').length, todo = states.filter((k) => k === 'todo').length;
  const paused = data.tokens.filter((t) => t.paused).length;
  return (
    <>
      <div className="kpi-row mb-0">
        <button className={`kpi kpi-btn ${data.open ? 'tone-error' : 'tone-success'}`} onClick={() => go({ tage: '3650' })}><Icon name="alarm" size={28} />
          <span><span className="value"><CountUp text={data.open} /></span><span className="label">offene Alarme</span></span></button>
        <button className="kpi kpi-btn tone-neutral" onClick={() => go({ status: 'all', tage: '30' })}><Icon name="flag" size={28} />
          <span><span className="value"><CountUp text={data.last30} /></span><span className="label">Treffer in 30 Tagen{data.excepted30 ? `, dazu ${data.excepted30} mit Ausnahme` : ''}</span></span></button>
        <button className="kpi kpi-btn tone-primary" onClick={() => go({ bereich: 'honeypots' })}><Icon name="bug" size={28} />
          <span><span className="value"><CountUp text={data.tokens.length} /></span><span className="label">Konten und Vault-Einträge{paused ? `, ${paused} pausiert` : ''}</span></span></button>
        <button className={`kpi kpi-btn ${todo ? 'tone-warning' : 'tone-success'}`} onClick={() => go({ bereich: 'server' })}><Icon name="server" size={28} />
          <span><span className="value"><CountUp text={active} /></span><span className="label">Server mit aktiver Datei{todo ? `, ${todo} mit Handlungsbedarf` : ''}</span></span></button>
      </div>
      <div className="row between wrap">
        <Segmented<Area> value={area} onChange={(a) => go({ bereich: a === 'treffer' ? '' : a })} label="Bereich" options={[{ value: 'treffer', label: 'Treffer' }, { value: 'honeypots', label: 'Honeypots' },
          { value: 'server', label: 'Server' }, { value: 'einstellungen', label: 'Einstellungen' }]} />
        <button className="btn tonal" onClick={changed}><Icon name="refresh" size={20} /> Neu laden</button>
      </div>
      <ErrorBanner error={error} />
      {area === 'honeypots' ? <Decoys data={data} onChanged={changed} /> : area === 'server' ? <Servers data={data} />
        : area === 'einstellungen' ? <Config key={data.settings.updated_at ?? ''} data={data} onChanged={changed} onAdd={() => setExcept('new')} />
          : <Hits data={data} version={version} onOpen={setHit} onChanged={changed} />}
      {openHit && !except ? <HitDialog id={openHit} onOpen={setHit} onClose={() => setHit(null)} onChanged={changed} onException={(hit, src) => setExcept({ hit, src })} /> : null}
      {except ? <ExceptionDialog data={data} from={except === 'new' ? null : except} onClose={() => setExcept(null)} onDone={() => { setExcept(null); changed(); }} /> : null}
    </>
  );
}
