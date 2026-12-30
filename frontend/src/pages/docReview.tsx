/** Dokumentation: Verantwortliche Person, Prüfintervall und Überprüfung bestätigen (Nachweis je Version) */
import { useState } from 'react';
import { api } from '../api/client';
import type { DocDetail } from '../api/types';
import { Dialog, ErrorBanner, useApi, useSaver } from '../components/ui';
import { fmtDate } from '../util/format';

export const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** Kalendermonate addieren (31.01. + 1 Monat = 28./29.02., wie in PostgreSQL) */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const total = (m! - 1) + months;
  const ty = y! + Math.floor(total / 12); const tm = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${String(tm + 1).padStart(2, '0')}-${String(Math.min(d!, last)).padStart(2, '0')}`;
}
export const REVIEW_OPTIONS: { v: number | null; label: string }[] = [
  { v: null, label: 'Keine Wiedervorlage' }, { v: 1, label: 'Jeden Monat' }, { v: 3, label: 'Alle 3 Monate' }, { v: 6, label: 'Alle 6 Monate' },
  { v: 12, label: 'Jährlich' }, { v: 24, label: 'Alle 2 Jahre' }, { v: 36, label: 'Alle 3 Jahre' },
];
export const reviewText = (m: number) => (m === 1 ? 'jeden Monat' : m === 12 ? 'jährlich' : m % 12 === 0 ? `alle ${m / 12} Jahre` : `alle ${m} Monate`);

export interface DocPerson { sub: string; name: string; sites?: string[] }
/** Konten der Dienststelle für die Auswahl „Verantwortlich“ (Freitext bleibt möglich, z. B. „Fachbereich Netze“) */
export function useDocPeople(site: string): DocPerson[] {
  const all = useApi(() => api.get<DocPerson[]>('/api/docs/people').catch(() => [] as DocPerson[]), []).data;
  return (all ?? []).filter((p) => !p.sites || p.sites.includes(site));
}

export function OwnerField({ id, value, onChange, people }: { id: string; value: string; onChange: (v: string) => void; people: DocPerson[] }) {
  const known = people.some((p) => p.name.toLowerCase() === value.trim().toLowerCase());
  return (
    <div className="field"><label htmlFor={id}>Verantwortlich</label>
      <input id={id} className="input" maxLength={120} list={`${id}-list`} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Person aus der Liste oder Freitext" />
      <datalist id={`${id}-list`}>{people.map((p) => <option key={p.sub} value={p.name} />)}</datalist>
      <span className="supporting">{value.trim() ? (known ? 'Wird vor der Überprüfung in der Glocke erinnert.' : 'Kein passendes Konto: die Erinnerung geht an die Admins.') : 'Ohne Person gehen Erinnerungen an die Admins.'}</span></div>
  );
}

export function ReviewDialog({ doc, onClose, onSaved }: { doc: DocDetail; onClose: () => void; onSaved: () => void }) {
  const [note, setNote] = useState('');
  const [next, setNext] = useState(doc.review_months ? addMonths(isoToday(), doc.review_months) : '');
  const { busy, error, save } = useSaver();
  const submit = () => save(async () => { await api.post(`/api/docs/${doc.id}/reviewed`, { note: note.trim(), next_due: next || null }); }, 'Überprüfung bestätigt', onSaved, { title: 'Überprüfung bestätigt', sub: doc.title });
  return (
    <Dialog open title={`Überprüfung bestätigen: ${doc.title}`} onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button><button className="btn filled" disabled={busy} onClick={() => void submit()}>Geprüft</button></>}>
      <ErrorBanner error={error} />
      <p className="body-m mt-0">Sie bestätigen, dass <strong>Version {doc.version}</strong> inhaltlich aktuell ist. Das wird mit Ihrem Namen und der Uhrzeit als Nachweis gespeichert und lässt sich nicht ändern.</p>
      {doc.status !== 'freigegeben' ? <p className="body-s muted">Hinweis: Diese Version ist noch nicht freigegeben ({doc.status === 'entwurf' ? 'Entwurf' : 'veraltet'}).</p> : null}
      <div className="field"><label htmlFor="rv-note">Notiz (optional)</label>
        <input id="rv-note" className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Telefonnummern geprüft, keine Änderungen nötig" /></div>
      <div className="field"><label htmlFor="rv-next">Nächste Überprüfung</label>
        <input id="rv-next" className="input" type="date" min={isoToday()} value={next} onChange={(e) => setNext(e.target.value)} />
        <span className="supporting">{doc.review_months ? `Aus dem Prüfintervall (${reviewText(doc.review_months)}), am ${fmtDate(next || null)}.` : 'Leer = keine weitere Wiedervorlage.'}</span></div>
    </Dialog>
  );
}
