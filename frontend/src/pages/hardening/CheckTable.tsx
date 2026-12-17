/**
 * Härtungsprüfungen nach Abschnitt gruppiert (Einstellungen → Härtung und Sicherheit → Server-Härtung).
 * Jede Prüfung lässt sich aufklappen: Ist-Wert/Detail vom Server, Bezug (BSI/TR/CIS), warum sie wichtig ist und wie man sie behebt.
 */
import { useMemo, useState } from 'react';
import type { HardeningCheck } from '../../api/types';
import { Icon } from '../../components/Icon';
import { useSnackbar } from '../../components/ui';

export const CHECK_TONE: Record<HardeningCheck['status'], string> = { pass: 'tone-success', fail: 'tone-error', warn: 'tone-warning', info: 'tone-neutral', na: 'tone-neutral', skip: 'tone-tertiary' };
export const CHECK_LABEL: Record<HardeningCheck['status'], string> = { pass: 'erfüllt', fail: 'Abweichung', warn: 'Hinweis', info: 'Info', na: 'n. a.', skip: 'nicht umgesetzt' };
export type CheckFilter = 'all' | 'issues' | 'skip';
export const CHECK_FILTERS: { v: CheckFilter; label: string }[] = [
  { v: 'all', label: 'Alle' }, { v: 'issues', label: 'Abweichungen & Hinweise' }, { v: 'skip', label: 'Nicht umgesetzt' },
];

const norm = (s: string) => s.toLocaleLowerCase('de');
const hasDetails = (c: HardeningCheck) => !!(c.detail || c.why || c.fix);

export function CheckTable({ checks, filter, search = true }: { checks: HardeningCheck[]; filter: CheckFilter; search?: boolean }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [allOpen, setAllOpen] = useState(false);
  const snack = useSnackbar();

  const shown = useMemo(() => {
    const byStatus = filter === 'issues' ? checks.filter((c) => c.status === 'fail' || c.status === 'warn')
      : filter === 'skip' ? checks.filter((c) => c.status === 'skip') : checks;
    const n = norm(q.trim());
    return n ? byStatus.filter((c) => [c.section, c.title, c.detail, c.ref ?? '', c.why ?? '', c.fix ?? ''].some((v) => norm(v).includes(n))) : byStatus;
  }, [checks, filter, q]);
  const sections = [...new Set(shown.map((c) => c.section))];
  const key = (c: HardeningCheck, i: number) => `${c.section}|${c.title}|${i}`;
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const copy = async (t: string) => { try { await navigator.clipboard.writeText(t); snack('Behebung kopiert'); } catch { snack('Kopieren nicht möglich', true); } };

  return (
    <>
      {search && checks.length > 8 ? (
        <div className="row wrap gap-sm hard-tools">
          <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Prüfung, Bezug (z. B. SYS.1.3), Befehl …" aria-label="Prüfungen durchsuchen" /></div>
          <button type="button" className="btn text" onClick={() => { setAllOpen((v) => !v); setOpen(new Set()); }}>
            <Icon name="expand_more" size={20} /> {allOpen ? 'Alle zuklappen' : 'Alle aufklappen'}</button>
        </div>
      ) : null}
      {sections.length === 0 ? <p className="muted body-m">{q ? 'Keine Prüfung passt zur Suche.' : filter === 'skip' ? 'Alles umgesetzt.' : 'Keine Abweichungen.'}</p> : null}
      {sections.map((s) => {
        const list = shown.filter((c) => c.section === s);
        const fail = list.filter((c) => c.status === 'fail').length; const warn = list.filter((c) => c.status === 'warn').length;
        const pass = list.filter((c) => c.status === 'pass').length;
        return (
          <div key={s} className="card outlined hard-section">
            <div className="row between wrap hard-head">
              <h3 className="title-s mt-0 mb-0">{s}</h3>
              <span className="row gap-xs body-s muted">
                {pass ? <span className="chip status tone-success">{pass} erfüllt</span> : null}
                {fail ? <span className="chip status tone-error">{fail} Abweichung{fail === 1 ? '' : 'en'}</span> : null}
                {warn ? <span className="chip status tone-warning">{warn} Hinweis{warn === 1 ? '' : 'e'}</span> : null}
              </span>
            </div>
            <ul className="hard-list">
              {list.map((c, i) => {
                const k = key(c, i);
                const isOpen = hasDetails(c) && (allOpen ? !open.has(k) : open.has(k));
                const expandable = !!(c.why || c.fix);
                return (
                  <li key={k} className={`hard-item ${c.status}${isOpen ? ' open' : ''}`}>
                    <span className={`chip status ${CHECK_TONE[c.status]}`}>{CHECK_LABEL[c.status]}</span>
                    <div className="stack gap-xs hard-body">
                      {expandable ? (
                        <button type="button" className="hard-toggle" aria-expanded={isOpen} onClick={() => toggle(k)}>
                          <span className="body-m">{c.title}</span>
                          {c.ref ? <span className="hard-ref mono">{c.ref}</span> : null}
                          <Icon name="expand_more" size={18} />
                        </button>
                      ) : <span className="body-m">{c.title}{c.ref ? <span className="hard-ref mono">{c.ref}</span> : null}</span>}
                      {c.detail && !isOpen ? <span className="body-s muted">{c.detail}</span> : null}
                      {isOpen ? (
                        <dl className="hard-detail body-s">
                          {c.detail ? <><dt>Ist / Befund</dt><dd className="mono">{c.detail}</dd></> : null}
                          {c.ref ? <><dt>Bezug</dt><dd>{c.ref}</dd></> : null}
                          {c.why ? <><dt>Warum</dt><dd>{c.why}</dd></> : null}
                          {c.fix ? <><dt>{c.status === 'pass' ? 'Sollwert / Umsetzung' : 'Behebung'}</dt>
                            <dd className="hard-fix"><span>{c.fix}</span>
                              <button type="button" className="icon-btn" onClick={() => void copy(c.fix ?? '')} aria-label="Behebung kopieren" title="Kopieren"><Icon name="copy" size={18} /></button></dd></> : null}
                        </dl>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </>
  );
}
