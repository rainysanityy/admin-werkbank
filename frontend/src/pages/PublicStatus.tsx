/**
 * Öffentliche Statusseite (ohne Anmeldung, ohne Keycloak): nur Dienste mit öffentlichem Namen,
 * Status und Verfügbarkeit der letzten 30 Tage. Keine Ziele, IPs, Ports, Meldungen oder Antwortzeiten.
 */
import { useEffect, useState } from 'react';
import { DEMO } from '../api/client';
import type { PublicService, PublicStatus as Data } from '../api/types';
import { ExpressiveShape, Icon } from '../components/Icon';
import { fmtDate, fmtDateTime } from '../util/format';

export function isStatusUrl(): boolean {
  return window.location.pathname === '/status' || window.location.hash === '#/status';
}

const LABEL: Record<PublicService['status'], string> = { up: 'In Betrieb', degraded: 'Eingeschränkt', down: 'Störung', maintenance: 'Wartung', unknown: 'Unbekannt' };
const TONE: Record<PublicService['status'], string> = { up: 'tone-success', degraded: 'tone-warning', down: 'tone-error', maintenance: 'tone-neutral', unknown: 'tone-neutral' };
const OVERALL: Record<PublicService['status'], { text: string; icon: string }> = {
  up: { text: 'Alle Dienste in Betrieb', icon: 'check' },
  degraded: { text: 'Einzelne Dienste eingeschränkt', icon: 'warning' },
  down: { text: 'Störung bei einzelnen Diensten', icon: 'bolt' },
  maintenance: { text: 'Wartung', icon: 'hourglass' },
  unknown: { text: 'Noch keine Dienste veröffentlicht', icon: 'info' },
};

async function load(): Promise<Data> {
  if (DEMO) {
    const { demoRequest } = await import('../api/demo');
    return demoRequest<Data>('GET', '/api/public/status', undefined);
  }
  const res = await fetch('/api/public/status', { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(res.status === 403 ? 'Die Statusseite ist aus diesem Netz nicht erreichbar.' : `Status nicht abrufbar (Fehler ${res.status}).`);
  return (await res.json()) as Data;
}

/** 30 Balken je Dienst: grün ≥ 99,9 %, gelb ≥ 95 %, rot darunter, grau = keine Daten */
function Bars({ daily }: { daily: PublicService['daily'] }) {
  const byDay = new Map(daily.map((d) => [d.day, d.uptime]));
  const days = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(Date.now() - (29 - i) * 86_400_000);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { key, v: byDay.get(key) };
  });
  return (
    <div className="ps-bars" role="img" aria-label="Verfügbarkeit der letzten 30 Tage">
      {days.map((d) => (
        <span key={d.key} className={`ps-bar ${d.v === undefined ? 'none' : d.v >= 99.9 ? 'ok' : d.v >= 95 ? 'warn' : 'bad'}`}
          title={`${fmtDate(d.key)}: ${d.v === undefined ? 'keine Daten' : `${d.v.toLocaleString('de-DE')} %`}`} />
      ))}
    </div>
  );
}

const NOTICE: Record<NonNullable<Data['noticeLevel']>, { icon: string; tone: string }> = {
  info: { icon: 'info', tone: 'tone-primary' }, maintenance: { icon: 'settings', tone: 'tone-neutral' },
  warning: { icon: 'warning', tone: 'tone-warning' }, error: { icon: 'bolt', tone: 'tone-error' },
};

/** Darstellung der Statusseite – auch für die Vorschau in den Einstellungen. */
export function StatusView({ data, embedded = false }: { data: Data; embedded?: boolean }) {
  const Heading = embedded ? 'h3' : 'h1'; // in der Vorschau hat die Seite schon eine h1
  const groups = new Map<string, PublicService[]>();
  for (const s of data.services) groups.set(s.group, [...(groups.get(s.group) ?? []), s]);
  const o = OVERALL[data.overall];
  const n = data.notice ? NOTICE[data.noticeLevel ?? 'info'] : null;
  return (
    <>
      <div className="pickup-brand"><span className="brand-mark"><ExpressiveShape lobes={6} depth={0.09} /></span><Heading className="title-l mt-0 mb-0">{data.title}</Heading></div>
      {data.intro ? <p className="body-m ps-intro">{data.intro}</p> : null}
      {n ? <div className={`ps-notice ${n.tone}`}><Icon name={n.icon} size={22} /><span className="body-m pre">{data.notice}</span></div> : null}
      <div className={`ps-overall ${TONE[data.overall]}`}><Icon name={o.icon} size={28} /><span className="title-m">{o.text}</span></div>
      {(data.maintenances ?? []).map((m, i) => (
        <div key={i} className={`ps-notice ${m.active ? 'tone-tertiary' : 'tone-neutral'} ps-maint`}>
          <Icon name="calendar_time" size={22} />
          <div>
            <div className="body-l"><strong>{m.active ? 'Laufende Wartung' : 'Geplante Wartung'}: {m.title}</strong></div>
            <div className="body-m">{fmtDateTime(m.startsAt)} bis {fmtDateTime(m.endsAt)} · {m.allServices ? 'alle Dienste' : m.services.join(', ') || 'einzelne interne Dienste'}</div>
            {m.description ? <div className="body-m pre">{m.description}</div> : null}
          </div>
        </div>
      ))}
      {[...groups.entries()].map(([g, items]) => (
        <section key={g || '-'} className="card outlined ps-group" aria-label={g || 'Dienste'}>
          {g ? <h2 className="title-m mt-0">{g}</h2> : null}
          {items.map((s) => (
            <div key={s.key} className="ps-item">
              <div className="row between nowrap">
                <span className="body-l"><strong>{s.name}</strong></span>
                <span className={`chip status ${TONE[s.status]}`}>{LABEL[s.status]}</span>
              </div>
              {data.showBars !== false ? <Bars daily={s.daily} /> : null}
              {data.showBars !== false || (data.showPercent !== false && s.uptime30d !== null) ? (
                <div className="row between body-s muted">
                  <span>{data.showBars !== false ? 'vor 30 Tagen' : ''}</span>
                  <span>{data.showPercent !== false && s.uptime30d !== null ? `${s.uptime30d.toLocaleString('de-DE')} % verfügbar (30 Tage)` : ''}</span>
                  <span>{data.showBars !== false ? 'heute' : ''}</span>
                </div>
              ) : null}
            </div>
          ))}
        </section>
      ))}
      <p className="body-s muted ps-foot">Stand {fmtDateTime(data.updatedAt)} · aktualisiert sich jede Minute.{data.contact ? <><br />{data.contact}</> : ' Bei Störungen hilft der IT-Service weiter.'}</p>
    </>
  );
}

export default function PublicStatus() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const run = () => load().then((d) => { setData(d); setError(null); document.title = d.title; }).catch((e: Error) => setError(e.message));
    run();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') run(); }, 60_000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <main className="ps">
      {error ? <div className="banner tone-error"><Icon name="warning" size={20} /><span>{error}</span></div> : null}
      {!data && !error ? <p className="muted">Wird geladen …</p> : null}
      {data ? <StatusView data={data} /> : null}
    </main>
  );
}
