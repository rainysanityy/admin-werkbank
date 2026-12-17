/** Härtungsprüfungen nach Abschnitt gruppiert (Einstellungen → Härtung und Sicherheit → Server-Härtung). */
import type { HardeningCheck } from '../../api/types';

export const CHECK_TONE: Record<HardeningCheck['status'], string> = { pass: 'tone-success', fail: 'tone-error', warn: 'tone-warning', info: 'tone-neutral', na: 'tone-neutral', skip: 'tone-tertiary' };
export const CHECK_LABEL: Record<HardeningCheck['status'], string> = { pass: 'erfüllt', fail: 'Abweichung', warn: 'Hinweis', info: 'Info', na: 'n. a.', skip: 'nicht umgesetzt' };
export type CheckFilter = 'all' | 'issues' | 'skip';
export const CHECK_FILTERS: { v: CheckFilter; label: string }[] = [
  { v: 'all', label: 'Alle' }, { v: 'issues', label: 'Abweichungen & Hinweise' }, { v: 'skip', label: 'Nicht umgesetzt' },
];

export function CheckTable({ checks, filter }: { checks: HardeningCheck[]; filter: CheckFilter }) {
  const shown = filter === 'issues' ? checks.filter((c) => c.status === 'fail' || c.status === 'warn')
    : filter === 'skip' ? checks.filter((c) => c.status === 'skip') : checks;
  const sections = [...new Set(shown.map((c) => c.section))];
  return (
    <>
      {sections.length === 0 ? <p className="muted body-m">{filter === 'skip' ? 'Alles umgesetzt.' : 'Keine Abweichungen.'}</p> : null}
      {sections.map((s) => (
        <div key={s} className="card outlined hard-section">
          <h3 className="title-s mt-0">{s}</h3>
          <ul className="hard-list">
            {shown.filter((c) => c.section === s).map((c, i) => (
              <li key={`${c.title}-${i}`} className={`hard-item ${c.status}`}>
                <span className={`chip status ${CHECK_TONE[c.status]}`}>{CHECK_LABEL[c.status]}</span>
                <span className="stack gap-xs"><span className="body-m">{c.title}</span>{c.detail ? <span className="body-s muted">{c.detail}</span> : null}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}
