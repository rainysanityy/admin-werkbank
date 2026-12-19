/**
 * Heap-Härtung (GrapheneOS hardened_malloc) eines Servers: Kurzanzeige in der Server-Liste (HeapChip)
 * und Kasten über den Prüfungen (HeapPanel) – Einstellungen → Härtung und Sicherheit → Server-Härtung.
 */
import type { HardeningCheck } from '../../api/types';
import { heapSummary, type HeapState, type HeapSummary } from '../../api/heapHardening';
import { Icon } from '../../components/Icon';
import { CHECK_TONE, CHECK_LABEL } from './CheckTable';

const TONE: Record<HeapState, string> = { aktiv: 'tone-success', teilweise: 'tone-warning', fehlt: 'tone-error', aus: 'tone-tertiary' };
const LABEL: Record<HeapState, string> = { aktiv: 'aktiv', teilweise: 'teilweise', fehlt: 'fehlt', aus: 'bewusst aus' };

/** Text für PDF/Export, z. B. „aktiv 5/5“ */
export function heapText(heap: HeapSummary | null | undefined): string {
  if (!heap) return '–';
  return `${LABEL[heap.state]}${heap.state !== 'aus' && heap.total ? ` ${heap.ok}/${heap.total}` : ''}`;
}

export function HeapChip({ heap }: { heap: HeapSummary | null | undefined }) {
  if (!heap) return <span className="muted" title="Bericht enthält diese Prüfung noch nicht (Härtung bzw. Prüfskript aktualisieren)">–</span>;
  const n = heap.total ? ` ${heap.ok}/${heap.total}` : '';
  return <span className={`chip ${TONE[heap.state]}`} title={heap.parts.map((p) => `${p.name}: ${CHECK_LABEL[p.status]}`).join('\n') || undefined}>{LABEL[heap.state]}{heap.state === 'aus' ? '' : n}</span>;
}

export function HeapPanel({ checks }: { checks: HardeningCheck[] }) {
  const heap = heapSummary(checks);
  if (!heap) return null;
  return (
    <div className="card outlined stack heap-panel">
      <div className="row between wrap">
        <h3 className="title-m mt-0 mb-0 row gap-xs"><Icon name="shield" size={20} /> Heap-Härtung (GrapheneOS hardened_malloc)</h3>
        <span className={`chip ${TONE[heap.state]}`}>{LABEL[heap.state]}{heap.total ? ` · ${heap.ok} von ${heap.total}` : ''}{heap.version ? ` · ${heap.version}` : ''}</span>
      </div>
      <p className="body-s muted mt-0 mb-0">
        {heap.state === 'aus' ? 'Auf diesem Server bewusst abgeschaltet (HARDENED_MALLOC=no). Es gilt der Heap-Schutz von glibc.'
          : 'Ersetzt den Speicher-Allokator der Dienste: Use-after-free, Double-free und Heap-Überläufe führen zum sofortigen Abbruch statt zu ausnutzbarem Code.'}
      </p>
      {heap.parts.length ? (
        <div className="row gap-xs wrap">
          {heap.parts.map((p) => (
            <span key={p.name} className={`chip ${CHECK_TONE[p.status]}`} title={p.detail || CHECK_LABEL[p.status]}>
              {p.status === 'pass' ? '✓ ' : p.status === 'skip' ? '– ' : '✗ '}{p.name}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
