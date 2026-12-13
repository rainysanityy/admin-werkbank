import { lazy, Suspense } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { EmptyState, PageHead, PageLoader } from '../components/ui';

const TOOLS = [
  { id: 'csv-ersteller', name: 'CSV-Ersteller (PKI-Karten)', icon: 'certificate', tone: 'tone-primary',
    desc: 'Postfächer auswählen und die CSV für das Card-Management-Tool erzeugen. Ersetzt das PowerShell-Skript.', comp: lazy(() => import('./tools/CsvCreator')) },
  { id: 'subnetz', name: 'Subnetz-Rechner', icon: 'lan', tone: 'tone-secondary',
    desc: 'Netzadresse, Maske, Broadcast und Hostbereich aus IP und Präfix.', comp: lazy(() => import('./tools/SubnetCalc')) },
  { id: 'chmod', name: 'chmod-Rechner', icon: 'key', tone: 'tone-tertiary',
    desc: 'Dateirechte zwischen Häkchen, Oktal- und Symbolschreibweise umrechnen.', comp: lazy(() => import('./tools/ChmodCalc')) },
  { id: 'cron', name: 'Cron-Erklärer', icon: 'schedule', tone: 'tone-secondary',
    desc: 'Cron-Ausdrücke auf Deutsch erklärt, mit den nächsten Ausführungszeiten.', comp: lazy(() => import('./tools/CronHelper')) },
  { id: 'kennwort', name: 'Kennwort-Generator', icon: 'sparkles', tone: 'tone-primary',
    desc: 'Starke Kennwörter und Passphrasen, lokal im Browser erzeugt.', comp: lazy(() => import('./tools/PasswordGen')) },
  { id: 'zertifikat', name: 'Zertifikat auslesen', icon: 'verified', tone: 'tone-tertiary',
    desc: 'PEM-Zertifikat einfügen: Betreff, Aussteller, Laufzeit, Fingerabdruck.', comp: lazy(() => import('./tools/CertDecoder')) },
];

export default function Tools() {
  const { tool } = useParams();
  const t = TOOLS.find((x) => x.id === tool);
  if (tool && !t) return <EmptyState icon="search" title="Werkzeug nicht gefunden"><Link className="btn tonal" to="/werkzeuge">Alle Werkzeuge</Link></EmptyState>;
  if (t) {
    const C = t.comp;
    return (
      <>
        <nav className="breadcrumb body-m"><Link to="/werkzeuge">Werkzeuge</Link> / {t.name}</nav>
        <PageHead title={t.name} />
        <Suspense fallback={<PageLoader />}><C /></Suspense>
      </>
    );
  }
  return (
    <>
      <PageHead title="Werkzeuge" sub="Helfer für den Admin-Alltag" />
      <div className="grid cols-3">
        {TOOLS.map((x) => (
          <Link key={x.id} to={`/werkzeuge/${x.id}`} className="card outlined interactive category-tile tool-tile">
            <span className={`tile-icon ${x.tone}`}><Icon name={x.icon} size={28} /></span>
            <div className="stack gap-xs">
              <span className="title-l">{x.name}</span>
              <p className="body-m muted">{x.desc}</p>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
