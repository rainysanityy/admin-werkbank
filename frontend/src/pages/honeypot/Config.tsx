/** Honeypot → Einstellungen: Alarm, Erinnerung und Aufbewahrung sowie Ausnahmen für bekannte Zugriffe. Alles wirkt in der Werkbank, ohne Schritt auf den Servern. */
import { useState } from 'react';
import { api } from '../../api/client';
import type { HoneypotException, HoneypotSettings, HoneytokenData, HoneytokenHit } from '../../api/types';
import { Icon } from '../../components/Icon';
import { useSites } from '../../components/sites';
import { Dialog, EmptyState, ErrorBanner, Segmented, useSaver } from '../../components/ui';
import { fmtDate, fmtDateTime, fmtRelative } from '../../util/format';
import { endOfDay, isoDay, KIND } from './shared';

const GROUP: [number, string][] = [[0, 'Jeder Treffer einzeln'], [15, 'Einmal je 15 Minuten'], [60, 'Einmal je Stunde'], [360, 'Einmal je 6 Stunden'], [1440, 'Einmal am Tag']];
const REMIND: [number, string][] = [[0, 'Nicht erinnern'], [4, 'nach 4 Stunden'], [24, 'nach einem Tag'], [72, 'nach 3 Tagen'], [168, 'nach einer Woche']];
const KEEP: [number, string][] = [[90, '90 Tage'], [180, '180 Tage'], [365, '1 Jahr (Standard)'], [730, '2 Jahre'], [1095, '3 Jahre']];
/** Ein Wert außerhalb der Vorschläge bleibt wählbar */
const withCurrent = (o: [number, string][], v: number, unit: string): [number, string][] => (o.some(([n]) => n === v) ? o : [...o, [v, `${v} ${unit}`]]);

export function Config({ data, onChanged, onAdd }: { data: HoneytokenData; onChanged: () => void; onAdd: () => void }) {
  const { showSite, canEdit, canCreate } = useSites('server');
  const [s, setS] = useState<HoneypotSettings>(data.settings);
  const { busy, error, save } = useSaver();
  const del = useSaver();
  const [remove, setRemove] = useState<HoneypotException | null>(null);
  const { updated_at, updated_by, ...body } = s;
  const dirty = (Object.keys(body) as (keyof typeof body)[]).some((k) => body[k] !== data.settings[k]);
  const ro = !data.canConfigure;
  const bell = (k: 'bell_ssh_user' | 'bell_file' | 'bell_vault', label: string, hint: string) => (
    <label className="checkbox hp-switch"><input type="checkbox" className="switch" disabled={ro} checked={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.checked })} />
      <span>{label}<span className="body-s muted">{hint}</span></span></label>);
  const select = (id: string, k: 'group_minutes' | 'remind_hours' | 'retention_days', label: string, options: [number, string][], hint: string) => (
    <div className="field"><label htmlFor={id}>{label}</label>
      <select id={id} className="select" disabled={ro} value={s[k]} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <span className="body-s muted">{hint}</span></div>);
  return (
    <>
      <section className="card outlined stack" aria-label="Alarm und Aufbewahrung">
        <div className="row between wrap"><h2 className="title-m mt-0 mb-0">Alarm und Aufbewahrung</h2>
          {updated_at ? <span className="body-s muted">zuletzt geändert von {updated_by}, {fmtDateTime(updated_at)}</span> : null}</div>
        <ErrorBanner error={error} />
        <div className="hp-config">
          <div className="stack">
            <h3 className="title-s mt-0 mb-0">Alarm in der Glocke</h3>
            {bell('bell_ssh_user', 'Honeypot-Konto', 'Anmeldeversuch an einem Server')}
            {bell('bell_file', 'Honeypot-Datei', 'Zugriff auf die Datei unter /root')}
            {bell('bell_vault', 'Honeypot im Vault', 'Eintrag angezeigt, geladen oder benutzt')}
            <p className="body-s muted mt-0 mb-0">Ausgeschaltet stehen Treffer weiter hier, im Protokoll und im Journal. Eine <strong>erfolgreiche</strong> Anmeldung mit einem Honeypot-Konto meldet die Glocke immer, außer der Honeypot ist pausiert.</p>
          </div>
          <div className="stack">
            <h3 className="title-s mt-0 mb-0">Häufigkeit</h3>
            {select('hp-group', 'group_minutes', 'Gleiche Treffer zusammenfassen', withCurrent(GROUP, s.group_minutes, 'Minuten'), 'Gleich heißt: gleiche Art, gleicher Server, gleiches Konto, gleiche Adresse. In der Liste steht trotzdem jeder.')}
            {select('hp-remind', 'remind_hours', 'An offene Treffer erinnern', withCurrent(REMIND, s.remind_hours, 'Stunden'), 'Danach einmal täglich, bis sie bewertet sind.')}
          </div>
          <div className="stack">
            <h3 className="title-s mt-0 mb-0">Aufbewahrung</h3>
            {select('hp-keep', 'retention_days', 'Treffer aufbewahren', withCurrent(KEEP, s.retention_days, 'Tage'), 'Ältere löscht die Werkbank stündlich, auch offene. Protokoll und Log-Server haben eigene Fristen.')}
            {s.retention_days < data.settings.retention_days ? <div className="banner tone-warning"><Icon name="warning" /><div>Kürzer als bisher: Ältere Treffer werden innerhalb einer Stunde endgültig gelöscht.</div></div> : null}
          </div>
        </div>
        {ro ? <p className="body-s muted mt-0 mb-0">Ändern können das nur Admins des Hauptstandorts.</p> : (
          <div className="row gap-sm hp-end">{dirty ? <button className="btn text" onClick={() => setS(data.settings)}>Verwerfen</button> : null}
            <button className="btn filled" disabled={!dirty || busy} onClick={() => void save(() => api.put('/api/security/decoys/settings', body), 'Einstellungen gespeichert', onChanged)}>Speichern</button></div>)}
      </section>

      <div className="row between wrap">
        <div><h2 className="title-m mt-0 mb-0">Ausnahmen</h2>
          <p className="body-m muted mt-0 mb-0">Für bekannte Zugriffe wie Backup, Virenscanner oder Schwachstellen-Scan. Der Treffer wird weiter gespeichert, löst aber keinen Alarm aus. Für den Vault gibt es keine Ausnahmen.</p></div>
        {canCreate ? <button className="btn filled" onClick={onAdd}><Icon name="add" size={20} /> Ausnahme anlegen</button> : null}
      </div>
      {!data.exceptions.length ? <EmptyState icon="user_check" title="Keine Ausnahmen"><p className="muted">Jeder Treffer löst einen Alarm aus.</p></EmptyState> : (
        <div className="table-wrap"><table className="data">
          <thead><tr><th>Grund</th><th>Gilt für</th><th>Server</th><th>Programm</th><th>Konto</th><th>Quelle</th><th>Gültig bis</th><th>Zutreffend</th><th>Angelegt</th><th><span className="sr-only">Aktion</span></th></tr></thead>
          <tbody>{data.exceptions.map((e) => (
            <tr key={e.id} className={e.expired ? 'muted' : ''}>
              <td><strong>{e.note}</strong>{showSite ? <div className="body-s muted">{e.site_name}</div> : null}</td><td>{KIND[e.kind].label}</td>
              <td className="mono">{e.hostname ?? <span className="muted">alle</span>}</td><td className="mono">{e.program || <span className="muted">{e.kind === 'file' ? 'alle' : '–'}</span>}</td>
              <td className="mono">{e.actor || <span className="muted">alle</span>}</td><td className="mono">{e.src ?? <span className="muted">–</span>}</td>
              <td className="nowrap">{e.expired ? <span className="chip tone-warning">abgelaufen</span> : e.expires_at ? fmtDate(e.expires_at) : 'unbegrenzt'}</td>
              <td className="nowrap">{e.hits ? <>{e.hits} mal<div className="body-s muted">zuletzt {fmtRelative(e.last_hit)}</div></> : <span className="muted">noch nie</span>}</td>
              <td className="nowrap body-s">{fmtDate(e.created_at)}<div className="muted">{e.created_by}</div></td>
              <td className="actions">{canEdit(e.site_id) ? <button className="icon-btn" aria-label={`Ausnahme ${e.note} entfernen`} title="Entfernen" onClick={() => setRemove(e)}><Icon name="delete" size={20} /></button> : null}</td>
            </tr>))}</tbody></table></div>
      )}
      {remove ? <Dialog open title="Ausnahme entfernen?" onClose={() => setRemove(null)} actions={<><button className="btn text" onClick={() => setRemove(null)}>Abbrechen</button>
        <button className="btn danger" disabled={del.busy} onClick={() => void del.save(() => api.del(`/api/security/decoys/exceptions/${remove.id}`), 'Ausnahme entfernt', () => { setRemove(null); onChanged(); })}>Entfernen</button></>}>
        <ErrorBanner error={del.error} />
        <p className="mt-0 mb-0">Zugriffe wie „{remove.note}“ lösen danach wieder einen Alarm aus.</p></Dialog> : null}
    </>
  );
}

/** Programme, mit denen auch ein Angreifer die Datei lesen würde */
const COMMON = /\/(cat|less|more|head|tail|grep|egrep|cp|mv|tar|vi|vim|nano|view|bash|sh|zsh|sed|awk|gawk|find|python3?[\d.]*|perl|rsync|scp|sftp-server)$/;
const IP = /^[0-9a-fA-F.:]+(\/\d{1,3})?$/;

export function ExceptionDialog({ data, from, onClose, onDone }: { data: HoneytokenData; from: { hit: HoneytokenHit; src: string | null } | null; onClose: () => void; onDone: () => void }) {
  const h = from?.hit;
  const [kind, setKind] = useState<'file' | 'ssh_user'>(h?.kind === 'ssh_user' ? 'ssh_user' : 'file');
  const [host, setHost] = useState(h?.host_id ?? '');
  const [program, setProgram] = useState(h?.file?.program ?? '');
  const [actor, setActor] = useState(h?.kind === 'file' ? h.actor.slice(0, 64) : '');
  const [src, setSrc] = useState(from?.src ?? '');
  const [note, setNote] = useState('');
  const [until, setUntil] = useState('');
  const { busy, error, save } = useSaver();
  const file = kind === 'file';
  const valid = note.trim() && (file ? (program.trim() || actor.trim()) && (!program.trim() || /^\/\S+$/.test(program.trim())) : IP.test(src.trim()));
  const body = { kind, host_id: host || null, actor: actor.trim(), note: note.trim(), expires_at: endOfDay(until), ...(file ? { program: program.trim() } : { src: src.trim() }) };
  return (
    <Dialog open title="Ausnahme anlegen" onClose={onClose} actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
      <button className="btn filled" disabled={!valid || busy} onClick={() => void save(() => api.post('/api/security/decoys/exceptions', body), 'Ausnahme angelegt', onDone)}>Anlegen</button></>}>
      <ErrorBanner error={error} />
      <p className="body-s muted mt-0 mb-0">Gilt ab der nächsten Meldung, bisherige Treffer bleiben unverändert. So eng wie möglich fassen: Was hier passt, löst keinen Alarm mehr aus.</p>
      <Segmented<'file' | 'ssh_user'> value={kind} onChange={setKind} label="Gilt für" options={[{ value: 'file', label: 'Honeypot-Datei' }, { value: 'ssh_user', label: 'Honeypot-Konto' }]} />
      <div className="field"><label htmlFor="ex-note">Grund</label><input id="ex-note" className="input" value={note} maxLength={300} placeholder={file ? 'z. B. Nächtliches Backup' : 'z. B. Schwachstellen-Scan'} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="field"><label htmlFor="ex-host">Server</label><select id="ex-host" className="select" value={host} onChange={(e) => setHost(e.target.value)}>
        <option value="">Alle Server</option>{data.servers.filter((s) => s.agent || s.host_id === host).map((s) => <option key={s.host_id} value={s.host_id}>{s.hostname}</option>)}</select></div>
      {file ? <div className="field"><label htmlFor="ex-prog">Programm (vollständiger Pfad)</label><input id="ex-prog" className="input mono" value={program} maxLength={200} placeholder="/usr/bin/borg" onChange={(e) => setProgram(e.target.value)} /></div>
        : <div className="field"><label htmlFor="ex-src">Quell-IP oder Netz</label><input id="ex-src" className="input mono" value={src} placeholder="10.1.2.3 oder 10.1.2.0/24" onChange={(e) => setSrc(e.target.value)} /></div>}
      {file && COMMON.test(program.trim()) ? <div className="banner tone-warning"><Icon name="warning" /><div>Mit diesem Programm würde auch ein Angreifer die Datei lesen. Für einen eigenen Test besser keine Ausnahme anlegen, sondern den Treffer als <em>Eigener Test</em> bewerten.</div></div> : null}
      <div className="field"><label htmlFor="ex-actor">Konto (leer = jedes)</label><input id="ex-actor" className="input mono" value={actor} maxLength={64} onChange={(e) => setActor(e.target.value)} /></div>
      <div className="field"><label htmlFor="ex-until">Gültig bis (leer = unbegrenzt)</label><input id="ex-until" className="input" type="date" min={isoDay(new Date())} value={until} onChange={(e) => setUntil(e.target.value)} /></div>
      {file ? null : <p className="body-s muted mt-0 mb-0">Eine erfolgreiche Anmeldung mit einem Honeypot-Konto löst trotz Ausnahme einen Alarm aus.</p>}
    </Dialog>
  );
}
