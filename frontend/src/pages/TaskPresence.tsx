/**
 * Anwesenheit über den Aufgaben (Knopf „Anwesenheit einblenden“): Leiste über Board und Liste, Zeilen je Person im Zeitstrahl.
 * Nur mit der Seitenfreigabe „Anwesenheit“; dieselben Daten wie dort (/api/team-calendar), hier nur zum Ansehen.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { CalEntry, CalKind, TaskItem } from '../api/types';
import { pageLevel, useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { fmtDate, initials } from '../util/format';
import { isAway, rowKey } from '../util/presence';
import { addDays } from '../util/recurrence';
import { absenceText, LOOKAHEAD, taskAbsences, type Absence } from '../util/taskPresence';
import { TEAM_KIND } from './homeLabels';

const KEY = 'wb.tasks.presence';
export const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Schalter, gemerkt im Browser; allowed = Seite „Anwesenheit“ ist für die Person freigegeben */
export function usePresenceSwitch() {
  const allowed = !!pageLevel(useAuth().me, 'anwesenheit');
  const [on, setOn] = useState(() => localStorage.getItem(KEY) === '1');
  const toggle = () => setOn((x) => { localStorage.setItem(KEY, x ? '0' : '1'); return !x; });
  return { allowed, on: allowed && on, toggle };
}

/** Die Schnittstelle liefert höchstens 400 Tage auf einmal; ältere Einträge gibt es nicht, weiter als zwei Jahre voraus wird nicht geladen */
const STEP = 400;
export async function loadPresence(from: string, to: string, query: Record<string, string>): Promise<CalEntry[]> {
  const today = todayIso();
  const lo = from < addDays(today, -STEP) ? addDays(today, -STEP) : from;
  const hi = to > addDays(today, 2 * STEP) ? addDays(today, 2 * STEP) : to;
  const parts: Promise<CalEntry[]>[] = [];
  for (let d = lo; d <= hi; d = addDays(d, STEP + 1)) parts.push(api.get<CalEntry[]>('/api/team-calendar', { ...query, from: d, to: [addDays(d, STEP), hi].sort()[0]! }));
  return [...new Map((await Promise.all(parts)).flat().map((e) => [e.id, e])).values()];
}

export const calLabel = (e: { kind: CalKind; label: string }) => (e.kind === 'freitext' && e.label ? e.label : TEAM_KIND[e.kind].label);
const span = (e: CalEntry) => (e.start_date === e.end_date ? fmtDate(e.start_date) : `${fmtDate(e.start_date)} – ${fmtDate(e.end_date)}`);
/** „Lara Muster: Persönlich abwesend, 26.12.2026 – 28.12.2026, Vertretung: Max Beispiel“ */
export const calTitle = (e: CalEntry) => `${e.person_name}: ${calLabel(e)}, ${span(e)}${e.deputy_name ? `, Vertretung: ${e.deputy_name}` : ''}${e.contact ? `, ${e.contact}` : ''}${e.note ? `\n${e.note}` : ''}`;

/** Hinweise an einer Karte oder Zeile: welche Zuständigen fehlen, solange die Aufgabe läuft */
export function AbsenceHints({ list }: { list: Absence[] }) {
  if (!list.length) return null;
  const today = todayIso();
  return <div className="task-absences">{list.map(({ person, entry }) => (
    <span key={person.sub} className="task-absence" title={calTitle(entry)}><Icon name="user_off" size={14} /> {person.name} {absenceText(entry, today)}</span>))}</div>;
}
export const cardAbsences = (t: TaskItem, entries: CalEntry[] | null) => (entries ? taskAbsences(t, entries, todayIso()) : []);

/** Leiste über Board und Liste: wer heute und in den nächsten Tagen fehlt, dazu mobil und Rufbereitschaft von heute */
export function PresenceStrip({ entries }: { entries: CalEntry[] }) {
  const today = todayIso();
  const to = addDays(today, LOOKAHEAD);
  const now = (e: CalEntry) => e.start_date <= today && e.end_date >= today;
  const away = entries.filter((e) => isAway(e) && e.start_date <= to && e.end_date >= today)
    .sort((a, b) => Number(now(b)) - Number(now(a)) || a.start_date.localeCompare(b.start_date) || a.person_name.localeCompare(b.person_name, 'de'));
  // wiederkehrende Abwesenheiten nur einmal, mit dem nächsten Termin
  const seen = new Set<string>();
  const shown = [...away.filter((e) => !e.series_id || (!seen.has(e.series_id) && seen.add(e.series_id))), ...entries.filter((e) => !isAway(e) && now(e))];
  return (
    <section className="task-presence" aria-label="Anwesenheit">
      <Link className="task-presence-title" to="/werkzeuge/anwesenheit" title="Anwesenheit & Vertretung öffnen"><Icon name="calendar_user" size={18} /> Anwesenheit</Link>
      {shown.length ? <ul>{shown.map((e) => (
        <li key={e.id} className={`tc-k-${e.kind} ${now(e) ? 'now' : ''}`} title={calTitle(e)}>
          <span className="tc-swatch"><Icon name={TEAM_KIND[e.kind].icon} size={13} /></span>
          <strong>{e.person_name}</strong> {isAway(e) ? `${absenceText(e, today)}${e.kind === 'freitext' ? ` (${calLabel(e)})` : ''}` : `${calLabel(e)} heute`}
        </li>))}</ul>
        : <span className="body-s muted">Heute und in den nächsten {LOOKAHEAD} Tagen ist niemand abwesend eingetragen.</span>}
    </section>
  );
}

/** Zeitstrahl: Gruppe „Anwesenheit“ mit einer Zeile je Person; day = Datum als Tageszahl */
export function PresenceRows({ entries, first, range, px, width, day }: {
  entries: CalEntry[]; /** Namen, die oben stehen (Zuständige der gezeigten Aufgaben) */ first: string[];
  range: { lo: number; hi: number }; px: number; width: number; day: (iso: string) => number;
}) {
  const [folded, setFolded] = useState(false);
  const rows = new Map<string, { name: string; list: CalEntry[] }>();
  for (const e of entries) {
    if (day(e.end_date) < range.lo || day(e.start_date) > range.hi) continue;
    const k = rowKey(e.person_name);
    const r = rows.get(k) ?? { name: e.person_name, list: [] };
    r.list.push(e); rows.set(k, r);
  }
  const top = new Set(first.map(rowKey));
  const people = [...rows.entries()].sort(([a, x], [b, y]) => Number(top.has(b)) - Number(top.has(a)) || x.name.localeCompare(y.name, 'de'));
  return (
    <>
      <div className="tl-row tl-project tl-pres-head pc-slate">
        <div className="tl-label">
          <button type="button" className="icon-btn small" aria-expanded={!folded} aria-label={`Anwesenheit ${folded ? 'aufklappen' : 'zuklappen'}`} onClick={() => setFolded(!folded)}><Icon name="expand_more" size={18} /></button>
          <Icon name="calendar_user" size={18} />
          <Link className="tl-name" to="/werkzeuge/anwesenheit" title="Anwesenheit & Vertretung öffnen">Anwesenheit</Link>
          <span className="count" title="Personen mit Einträgen">{people.length}</span>
        </div>
        <div className="tl-track" style={{ width }} />
      </div>
      {folded ? null : people.map(([k, p]) => (
        <div key={k} className="tl-row tl-task tl-person">
          <div className="tl-label"><span className="tl-who">{initials(p.name)}</span><span className="tl-name static">{p.name}</span></div>
          <div className="tl-track" style={{ width }}>
            {p.list.map((e) => {
              const from = Math.max(day(e.start_date), range.lo); const w = (Math.min(day(e.end_date), range.hi) - from + 1) * px;
              return (
                <span key={e.id} className={`tl-pres tc-k-${e.kind} ${isAway(e) ? 'away' : ''}`} style={{ left: (from - range.lo) * px, width: w }} title={calTitle(e)} role="img" aria-label={calTitle(e)}>
                  {e.kind === 'rufbereitschaft' ? null : w >= 90 ? <span>{calLabel(e)}</span> : w >= 14 ? <Icon name={TEAM_KIND[e.kind].icon} size={12} /> : null}
                </span>
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}

export function PresenceLegend({ entries }: { entries: CalEntry[] }) {
  const kinds = (Object.keys(TEAM_KIND) as CalKind[]).filter((k) => entries.some((e) => e.kind === k));
  return (
    <div className="tl-legend body-s" aria-label="Legende Anwesenheit">
      {kinds.map((k) => <span key={k}><span className={`tc-swatch tc-k-${k}`}><Icon name={TEAM_KIND[k].icon} size={13} /></span> {k === 'freitext' ? 'Eigene Kategorie' : TEAM_KIND[k].label}</span>)}
      <span><i className="tl-away some" /> ein Teil der Zuständigen fehlt</span>
      <span><i className="tl-away all" /> alle Zuständigen fehlen</span>
    </div>
  );
}
