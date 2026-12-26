/**
 * Wiederkehrende Aufgaben (Reiter unter Aufgaben): Regeln wie „monatlich am 1.: Zertifikate prüfen“.
 * Die Werkbank legt daraus selbst Karten in der ersten Spalte „Offen“ an – so viele Tage vor der Fälligkeit wie eingestellt.
 */
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { RecurrenceFreq, RecurrenceInput, TaskPriority, TaskRecurrence } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { PeoplePicker } from '../components/MultiPick';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, useApi, useSaver, useSnackbar } from '../components/ui';
import { defaultTarget, SiteSelect, useSites } from '../components/sites';
import { fmtDate, fmtRelative } from '../util/format';
import { addDays, describe, firstDue, upcoming, type Rule } from '../util/recurrence';
import { HostsPicker, LabelInput, metaAt, MonitorsPicker, ProjectSelect, TASK_PRIORITY, TASK_STATUS, type Meta } from './Tasks';

const FREQ_LABEL: Record<RecurrenceFreq, string> = { daily: 'Täglich', weekly: 'Wöchentlich', monthly: 'Monatlich', quarterly: 'Vierteljährlich', yearly: 'Jährlich' };
const EVERY_UNIT: Record<RecurrenceFreq, [string, string]> = { daily: ['Tag', 'Tage'], weekly: ['Woche', 'Wochen'], monthly: ['Monat', 'Monate'], quarterly: ['Quartal', 'Quartale'], yearly: ['Jahr', 'Jahre'] };
const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const NTH = ['ersten', 'zweiten', 'dritten', 'vierten', 'letzten'];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const EMPTY: RecurrenceInput = {
  title: '', description: '', priority: 'normal', assignee_subs: [], host_ids: [], monitor_ids: [], project_id: null, labels: [], checklist: [],
  freq: 'monthly', every: 1, weekday: null, month_day: 1, month_week: null, month: null, lead_days: 3, skip_if_open: true, active: true, start_from: null,
};

/** Vorschläge für den Betrieb – füllen nur das Formular, gespeichert wird erst mit „Anlegen“ */
export const RECURRENCE_PRESETS: { id: string; name: string; icon: string; v: Partial<RecurrenceInput> }[] = [
  { id: 'certs', name: 'Zertifikatsprüfung', icon: 'certificate', v: { title: 'Zertifikate prüfen (Ablauf in den nächsten 60 Tagen)', freq: 'monthly', month_day: 1, lead_days: 3, priority: 'high', labels: ['Zertifikate'],
    description: 'Werkzeuge → Zertifikats-Ablauf und Vault → Hygiene durchsehen. Alles mit weniger als 60 Tagen Restlaufzeit verlängern oder als Aufgabe anlegen.',
    checklist: ['Zertifikats-Ablauf ansehen (Werkzeuge)', 'Vault-Hygiene prüfen', 'Verlängerungen beantragen', 'Neue Zertifikate im Vault ablegen und ausrollen'] } },
  { id: 'backup', name: 'Backup-Restore-Test', icon: 'backup', v: { title: 'Backup-Restore-Test durchführen und dokumentieren', freq: 'monthly', month_day: 15, lead_days: 5, priority: 'high', labels: ['Backup'],
    description: 'Eine zufällige Sicherung auf einem Testsystem zurückspielen, Dauer messen, Ergebnis in der Doku festhalten (BSI CON.3).',
    checklist: ['System für den Test auswählen', 'Wiederherstellung auf Testsystem', 'Dauer und Vollständigkeit prüfen', 'Ergebnis in der Dokumentation festhalten'] } },
  { id: 'patch', name: 'Patchday', icon: 'refresh', v: { title: 'Patchday vorbereiten und durchführen', freq: 'monthly', month_day: null, month_week: 2, weekday: 2, lead_days: 2, priority: 'high', labels: ['Patchday'],
    checklist: ['Patch-Stand ansehen (Sicherheit)', 'Wartungsfenster eintragen', 'Testsysteme patchen', 'Produktion patchen', 'Neustarts und Monitore prüfen'] } },
  { id: 'access', name: 'Zugriffsprüfung', icon: 'user_check', v: { title: 'Zugriffsprüfung (Rezertifizierung der Konten und Rollen)', freq: 'quarterly', month_day: 1, lead_days: 7, labels: ['Sicherheit'],
    checklist: ['Zugriffsprüfung unter Sicherheit starten', 'Abteilungsleitung bestätigen lassen', 'Überzählige Rechte entziehen'] } },
  { id: 'hardening', name: 'Härtungsbericht', icon: 'shield_check', v: { title: 'Härtungsbericht aller Server durchsehen', freq: 'weekly', weekday: 1, month_day: null, lead_days: 0, labels: ['Sicherheit'] } },
  { id: 'notfall', name: 'Notfallhandbuch prüfen', icon: 'lifebuoy', v: { title: 'Notfallhandbuch und Alarmierungsliste prüfen', freq: 'yearly', month: 1, month_day: 15, lead_days: 14, labels: ['Doku'],
    checklist: ['Telefonnummern und Vertretungen prüfen', 'Wiederanlaufpläne mit dem aktuellen Stand abgleichen', 'Überprüfung in der Doku bestätigen'] } },
];

const ruleOf = (r: RecurrenceInput): Rule => ({ freq: r.freq, every: r.every, weekday: r.weekday, month_day: r.month_day, month_week: r.month_week, month: r.month });

function RecurrenceDialog({ edit, preset, meta, onClose, onSaved }: { edit: TaskRecurrence | null; preset: Partial<RecurrenceInput> | null; meta: Meta | null; onClose: () => void; onSaved: () => void }) {
  const { me } = useAuth();
  const ctx = useSites('aufgaben');
  const first = defaultTarget(ctx);
  const open = !!edit || !!preset;
  const [r, setR] = useState<RecurrenceInput>(EMPTY);
  const [checklist, setChecklist] = useState('');
  const { busy, error, save, setError } = useSaver();
  useEffect(() => {
    if (!open) return;
    const base = edit ? { ...EMPTY, ...edit, start_from: null } : { ...EMPTY, site_id: first, assignee_subs: [me.sub], ...preset };
    setR(base); setChecklist(base.checklist.join('\n')); setError(null);
  }, [open, edit, preset, me.sub, first, setError]);
  const set = <K extends keyof RecurrenceInput>(k: K, v: RecurrenceInput[K]) => setR((x) => ({ ...x, [k]: v }));
  const local = metaAt(meta, r.site_id);
  // Andere Dienststelle: Bezüge der bisherigen passen dort nicht
  const setSite = (id: string) => setR((x) => ({ ...x, site_id: id, host_ids: [], monitor_ids: [], project_id: null,
    assignee_subs: x.assignee_subs.filter((s) => meta?.people.some((p) => p.sub === s && p.sites.includes(id))) }));
  const monthly = r.freq === 'monthly' || r.freq === 'quarterly' || r.freq === 'yearly';
  const valid = !!r.title.trim() && (r.freq !== 'weekly' || !!r.weekday) && (!monthly || !!r.month_day || (!!r.month_week && !!r.weekday));
  // Vorschau: bei unverändertem Rhythmus die gespeicherte nächste Fälligkeit, sonst neu berechnet ab „Beginnt ab“ oder heute
  const preview = useMemo(() => {
    if (!valid) return [];
    const rule = ruleOf(r);
    const same = edit && JSON.stringify(rule) === JSON.stringify(ruleOf({ ...EMPTY, ...edit })) && !r.start_from && edit.active;
    try { return upcoming(rule, same ? edit.next_due : firstDue(rule, r.start_from ?? today()), 4); } catch { return []; }
  }, [r, edit, valid]);
  if (!open) return null;
  const submit = () => save(async () => {
    const body = { ...r, checklist: checklist.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 30) };
    const clean = { ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, body[k as keyof RecurrenceInput]])), site_id: r.site_id };
    if (edit) await api.put(`/api/tasks/recurrences/${edit.id}`, { ...clean, version: edit.version });
    else await api.post('/api/tasks/recurrences', clean);
    onSaved();
  }, edit ? 'Gespeichert' : 'Wiederkehrende Aufgabe angelegt');

  return (
    <Dialog open wide title={edit ? 'Wiederkehrende Aufgabe bearbeiten' : 'Neue wiederkehrende Aufgabe'} onClose={onClose}
      actions={<><span className="grow" /><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !valid} onClick={() => void submit()}>{edit ? 'Speichern' : 'Anlegen'}</button></>}>
      <ErrorBanner error={error} />
      {!edit ? (
        <div className="row wrap gap-xs rec-presets" role="group" aria-label="Vorschläge">
          <span className="label-m muted">Vorschlag:</span>
          {RECURRENCE_PRESETS.map((p) => (
            <button key={p.id} type="button" className="chip-btn small" onClick={() => { const v = { ...EMPTY, site_id: r.site_id, assignee_subs: r.assignee_subs, ...p.v }; setR(v); setChecklist((v.checklist ?? []).join('\n')); }}>
              <Icon name={p.icon} size={14} /> {p.name}</button>
          ))}
        </div>
      ) : null}
      <div className="field"><label htmlFor="rc-title">Was ist regelmäßig zu tun? <span className="req">*</span></label>
        <input id="rc-title" className="input" value={r.title} maxLength={200} autoFocus onChange={(e) => set('title', e.target.value)} placeholder="z. B. Zertifikate prüfen" /></div>

      <SiteSelect page="aufgaben" id="rc-site" value={r.site_id ?? ''} onChange={setSite} />

      <fieldset className="card outlined rec-rule">
        <legend className="title-s">Rhythmus</legend>
        <div className="row wrap rec-rule-row">
          <select className="select" aria-label="Rhythmus" value={r.freq} onChange={(e) => {
            const f = e.target.value as RecurrenceFreq;
            setR((x) => ({ ...x, freq: f, weekday: f === 'weekly' ? (x.weekday ?? 1) : x.month_week ? x.weekday : null,
              month_day: f === 'daily' || f === 'weekly' ? null : (x.month_day ?? (x.month_week ? null : 1)), month_week: f === 'daily' || f === 'weekly' ? null : x.month_week,
              month: f === 'yearly' ? (x.month ?? 1) : null, lead_days: Math.min(x.lead_days, f === 'daily' ? 0 : f === 'weekly' ? 6 : x.lead_days) }));
          }}>{(Object.keys(FREQ_LABEL) as RecurrenceFreq[]).map((f) => <option key={f} value={f}>{FREQ_LABEL[f]}</option>)}</select>
          <label className="row nowrap body-m">alle
            <input className="input rec-num" type="number" min={1} max={12} value={r.every} aria-label="Abstand"
              onChange={(e) => set('every', Math.min(12, Math.max(1, Number(e.target.value) || 1)))} />
            {EVERY_UNIT[r.freq][r.every === 1 ? 0 : 1]}</label>
          {r.freq === 'weekly' ? (
            <label className="row nowrap body-m">am
              <select className="select" aria-label="Wochentag" value={r.weekday ?? 1} onChange={(e) => set('weekday', Number(e.target.value))}>
                {WEEKDAYS.map((w, i) => <option key={w} value={i + 1}>{w}</option>)}</select></label>
          ) : null}
          {r.freq === 'yearly' ? (
            <label className="row nowrap body-m">im
              <select className="select" aria-label="Monat" value={r.month ?? 1} onChange={(e) => set('month', Number(e.target.value))}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
          ) : null}
        </div>
        {monthly ? (
          <div className="stack-s rec-day" role="radiogroup" aria-label="Tag im Monat">
            <label className="row wrap body-m"><input type="radio" name="rc-mode" checked={!r.month_week} onChange={() => setR((x) => ({ ...x, month_week: null, weekday: null, month_day: x.month_day ?? 1 }))} />
              am <select className="select" aria-label="Tag" disabled={!!r.month_week} value={r.month_day ?? 1} onChange={(e) => set('month_day', Number(e.target.value))}>
                {Array.from({ length: 30 }, (_, i) => <option key={i} value={i + 1}>{i + 1}.</option>)}<option value={31}>letzten Tag</option></select>
              {r.freq === 'yearly' ? '' : 'des Monats'}</label>
            <label className="row wrap body-m"><input type="radio" name="rc-mode" checked={!!r.month_week} onChange={() => setR((x) => ({ ...x, month_week: 2, weekday: 2, month_day: null }))} />
              am <select className="select" aria-label="Woche im Monat" disabled={!r.month_week} value={r.month_week ?? 2} onChange={(e) => set('month_week', Number(e.target.value))}>
                {NTH.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}</select>
              <select className="select" aria-label="Wochentag im Monat" disabled={!r.month_week} value={r.weekday ?? 2} onChange={(e) => set('weekday', Number(e.target.value))}>
                {WEEKDAYS.map((w, i) => <option key={w} value={i + 1}>{w}</option>)}</select>
              <span className="body-s muted">(z. B. Patchday: zweiter Dienstag)</span></label>
          </div>
        ) : null}
        <div className="form-grid two">
          <div className="field mb-0"><label htmlFor="rc-lead">Anlegen … Tage vor der Fälligkeit</label>
            <input id="rc-lead" className="input" type="number" min={0} max={60} value={r.lead_days} onChange={(e) => set('lead_days', Math.min(60, Math.max(0, Number(e.target.value) || 0)))} />
            <span className="supporting">0 = am Tag der Fälligkeit. Die Karte erscheint dann in „Offen“ und in der Glocke der Zuständigen.</span></div>
          <div className="field mb-0"><label htmlFor="rc-start">{edit ? 'Neu beginnen ab (optional)' : 'Beginnt ab'}</label>
            <input id="rc-start" className="input" type="date" value={r.start_from ?? ''} onChange={(e) => set('start_from', e.target.value || null)} />
            <span className="supporting">{edit ? 'Leer lassen, um den Rhythmus fortzusetzen.' : 'Leer = ab heute.'}</span></div>
        </div>
        {preview.length ? (
          <p className="body-m mb-0 rec-preview"><Icon name="calendar_time" size={18} /> <strong>{describe(ruleOf(r))}</strong> · nächste Termine: {preview.map((d) => fmtDate(d)).join(', ')}
            {r.lead_days ? <span className="muted"> · erste Karte am {fmtDate(addDays(preview[0]!, -r.lead_days))}</span> : null}</p>
        ) : null}
        <label className="checkbox"><input type="checkbox" checked={r.skip_if_open} onChange={(e) => set('skip_if_open', e.target.checked)} /> Nicht doppelt anlegen, solange die letzte Aufgabe noch offen ist</label>
      </fieldset>

      <div className="form-grid two">
        <div className="field"><label htmlFor="rc-assignee">Zuständig</label>
          <PeoplePicker id="rc-assignee" value={r.assignee_subs} people={local.people} me={me.sub} known={edit?.assignees} onChange={(v) => set('assignee_subs', v)} /></div>
        <div className="field"><label htmlFor="rc-prio">Priorität</label>
          <select id="rc-prio" className="select" value={r.priority} onChange={(e) => set('priority', e.target.value as TaskPriority)}>
            {(['urgent', 'high', 'normal', 'low'] as TaskPriority[]).map((p) => <option key={p} value={p}>{TASK_PRIORITY[p].label}</option>)}</select></div>
      </div>
      <div className="field"><label htmlFor="rc-desc">Beschreibung</label>
        <textarea id="rc-desc" className="textarea" rows={3} value={r.description} onChange={(e) => set('description', e.target.value)} placeholder="Was ist zu prüfen, wo steht die Anleitung …" /></div>
      <div className="field"><label htmlFor="rc-check">Checkliste</label>
        <textarea id="rc-check" className="textarea" rows={3} value={checklist} onChange={(e) => setChecklist(e.target.value)} placeholder={'Ein Schritt pro Zeile'} /></div>
      <details className="task-more" open={!!(r.host_ids.length || r.monitor_ids.length || r.project_id || r.labels.length)}>
        <summary>Projekt, Server, Monitore, Schlagworte</summary>
        <div className="form-grid two">
          <div className="field"><label htmlFor="rc-project">Projekt</label><ProjectSelect id="rc-project" value={r.project_id} projects={local.projects} onChange={(v) => set('project_id', v)} /></div>
          <div className="field"><label htmlFor="rc-host">Server</label><HostsPicker id="rc-host" value={r.host_ids} hosts={local.hosts} onChange={(v) => set('host_ids', v)} /></div>
          <div className="field"><label htmlFor="rc-mon">Monitore</label><MonitorsPicker id="rc-mon" value={r.monitor_ids} monitors={local.monitors} onChange={(v) => set('monitor_ids', v)} /></div>
        </div>
        <div className="field"><label>Schlagworte</label><LabelInput value={r.labels} onChange={(v) => set('labels', v)} suggestions={meta?.labels ?? []} /></div>
      </details>
    </Dialog>
  );
}

export function Recurrences({ meta, onOpenTask, onCreated }: { meta: Meta | null; onOpenTask: (id: string) => void; onCreated: () => void }) {
  const { me } = useAuth();
  const snack = useSnackbar();
  const { site, query, showSite, canCreate, canEdit } = useSites('aufgaben');
  const { data, error, loading, reload } = useApi(() => api.get<TaskRecurrence[]>('/api/tasks/recurrences', query), [site]);
  const [edit, setEdit] = useState<TaskRecurrence | null>(null);
  const [preset, setPreset] = useState<Partial<RecurrenceInput> | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>, msg: string) => { setErr(null); try { await fn(); snack(msg); reload(); } catch (e) { setErr(e); } };
  const toggle = (r: TaskRecurrence) => act(() => api.put(`/api/tasks/recurrences/${r.id}`, {
    ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, (r as unknown as Record<string, unknown>)[k] ?? null])), start_from: null, active: !r.active, version: r.version,
  }), r.active ? 'Pausiert' : 'Wieder aktiv');
  const runNow = (r: TaskRecurrence) => act(async () => {
    const t = await api.post<{ task_id: string; number: number }>(`/api/tasks/recurrences/${r.id}/run`, {});
    onCreated(); onOpenTask(t.task_id);
  }, 'Aufgabe angelegt');
  const remove = (r: TaskRecurrence) => { if (window.confirm(`„${r.title}“ löschen? Bereits angelegte Aufgaben bleiben erhalten.`)) void act(() => api.del(`/api/tasks/recurrences/${r.id}`), 'Gelöscht'); };
  const list = data ?? [];

  return (
    <section className="stack" aria-label="Wiederkehrende Aufgaben">
      <div className="row wrap between">
        <p className="body-m muted mt-0 mb-0">Die Werkbank legt diese Aufgaben selbst im Kanban an (Spalte „Offen“), zum eingestellten Termin und so viele Tage vorher wie angegeben.</p>
        {canCreate ? <button className="btn filled" onClick={() => setPreset({})}><Icon name="repeat" size={20} /> Neue wiederkehrende Aufgabe</button> : null}
      </div>
      <ErrorBanner error={error ?? err} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !list.length ? (
        <EmptyState icon="repeat" title="Noch keine wiederkehrenden Aufgaben">
          <p className="body-m muted">Zum Beispiel die monatliche Zertifikatsprüfung oder der Backup-Restore-Test.</p>
          {canCreate ? <div className="row wrap gap-xs">{RECURRENCE_PRESETS.slice(0, 3).map((p) => <button key={p.id} className="btn tonal" onClick={() => setPreset(p.v)}><Icon name={p.icon} size={18} /> {p.name}</button>)}</div> : null}
        </EmptyState>
      ) : null}
      <ul className="rec-list">
        {list.map((r) => (
          <li key={r.id} className={`card outlined rec-row${r.active ? '' : ' paused'}`}>
            <span className={`rec-ico ${r.active ? 'tone-primary' : 'tone-neutral'}`}><Icon name="repeat" size={22} /></span>
            <div className="rec-main">
              <div className="row wrap gap-xs"><strong className="title-s">{r.title}</strong>
                {!r.active ? <span className="chip tone-neutral"><Icon name="player_pause" size={14} /> pausiert</span> : null}
                {r.priority === 'high' || r.priority === 'urgent' ? <span className={`chip ${TASK_PRIORITY[r.priority].tone}`}>{TASK_PRIORITY[r.priority].label}</span> : null}
                {r.labels.map((l) => <span key={l} className="tag task-label">{l}</span>)}</div>
              <div className="body-s muted rec-meta">
                {showSite ? <span><Icon name="map_pin" size={14} /> {r.site_name}</span> : null}
                <span><Icon name="calendar_time" size={14} /> {r.rule_text}</span>
                {r.active ? <span><Icon name="alarm" size={14} /> nächste: <strong>{fmtDate(r.next_due)}</strong>{r.lead_days ? ` (Karte ab ${fmtDate(r.next_create)})` : ''}</span> : null}
                <span><Icon name="person" size={14} /> {r.assignees.map((p) => p.name).join(', ') || 'ohne Zuständige'}</span>
                {r.project_name ? <span><Icon name="category" size={14} /> {r.project_name}</span> : null}
                {r.hosts.length ? <span><Icon name="server" size={14} /> {r.hosts.map((h) => h.name).join(', ')}</span> : null}
                {r.monitors.length ? <span><Icon name="activity" size={14} /> {r.monitors.map((m) => m.name).join(', ')}</span> : null}
                {r.checklist.length ? <span><Icon name="list_check" size={14} /> {r.checklist.length} Schritte</span> : null}
              </div>
              <div className="body-s rec-meta">
                {r.last_task_id && r.last_task_number ? (
                  <button type="button" className="link-btn" onClick={() => onOpenTask(r.last_task_id!)}>
                    zuletzt #{r.last_task_number} · {TASK_STATUS[r.last_task_status ?? 'open'].label}</button>
                ) : <span className="muted">noch keine Aufgabe angelegt</span>}
                {r.created_count ? <span className="muted">{r.created_count}× angelegt{r.last_run_at ? `, zuletzt ${fmtRelative(r.last_run_at)}` : ''}</span> : null}
                {r.skipped_count ? <span className="muted" title="Die letzte Aufgabe war noch offen oder die Werkbank lief nicht">{r.skipped_count}× übersprungen{r.last_skipped_due ? ` (zuletzt ${fmtDate(r.last_skipped_due)})` : ''}</span> : null}
              </div>
            </div>
            {canEdit(r.site_id) ? (
              <div className="row nowrap rec-acts">
                <button className="btn text small" onClick={() => void runNow(r)} title="Jetzt eine Aufgabe für die nächste Fälligkeit anlegen"><Icon name="add" size={18} /> Jetzt anlegen</button>
                <button className="icon-btn small" onClick={() => void toggle(r)} title={r.active ? 'Pausieren' : 'Fortsetzen'} aria-label={r.active ? `${r.title} pausieren` : `${r.title} fortsetzen`}>
                  <Icon name={r.active ? 'player_pause' : 'player_play'} size={18} /></button>
                <button className="icon-btn small" onClick={() => setEdit(r)} title="Bearbeiten" aria-label={`${r.title} bearbeiten`}><Icon name="edit" size={18} /></button>
                {me.role === 'admin' || r.created_by_sub === me.sub
                  ? <button className="icon-btn small" onClick={() => remove(r)} title="Löschen" aria-label={`${r.title} löschen`}><Icon name="delete" size={18} /></button> : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <RecurrenceDialog edit={edit} preset={edit ? null : preset} meta={meta} onClose={() => { setEdit(null); setPreset(null); }}
        onSaved={() => { setEdit(null); setPreset(null); reload(); }} />
    </section>
  );
}
