/**
 * Schnellbefehle im SSH-Terminal: eigene Befehle mit einem Klick in die laufende Sitzung schicken.
 * Gelten für alle Server oder nur für einen. Der Befehl geht wie getippt an den Server (Ausgabe in der Aufzeichnung).
 */
import { useState } from 'react';
import { api } from '../api/client';
import type { SshSnippet } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, ErrorBanner, useApi, useSaver } from '../components/ui';

/** Eingabe für das Terminal: Zeilenumbrüche als Enter, bei „ausführen“ zum Schluss Enter */
export const snippetInput = (s: Pick<SshSnippet, 'command' | 'run'>) => s.command.replace(/\r?\n/g, '\r') + (s.run ? '\r' : '');

export function SnippetBar({ hostId, hostname, ready, onSend }: { hostId: string | undefined; hostname: string; ready: boolean; onSend: (data: string) => void }) {
  const list = useApi(() => api.get<SshSnippet[]>(`/api/ssh/snippets${hostId ? `?host_id=${encodeURIComponent(hostId)}` : ''}`), [hostId]);
  const [edit, setEdit] = useState<SshSnippet | 'new' | null>(null);
  const [editing, setEditing] = useState(false);
  const [ask, setAsk] = useState<SshSnippet | null>(null);
  const items = list.data ?? [];

  const click = (s: SshSnippet) => {
    if (editing) { setEdit(s); return; }
    if (!ready) return;
    if (s.confirm && s.run) { setAsk(s); return; }
    onSend(snippetInput(s));
  };

  return (
    <div className="ssh-snippets" role="toolbar" aria-label="Schnellbefehle">
      <span className="body-s muted ssh-snippets-label"><Icon name="bolt" size={16} /> Schnellbefehle</span>
      {items.map((s) => (
        <button key={s.id} className={`chip filter ssh-snippet${editing ? ' editing' : ''}`} disabled={!editing && !ready} onClick={() => click(s)}
          title={`${s.command}${s.run ? '' : '\n(wird nur eingefügt)'}${s.host_id ? `\nnur ${s.host_name ?? hostname}` : ''}`}>
          {editing ? <Icon name="edit" size={14} /> : s.confirm && s.run ? <Icon name="warning" size={14} /> : !s.run ? <Icon name="text_tool" size={14} /> : null}
          {s.name}
        </button>
      ))}
      {!items.length && !list.loading ? <span className="body-s muted">Noch keine – häufige Befehle mit „Neu“ anlegen.</span> : null}
      <span className="grow" />
      <button className="btn text" onClick={() => setEdit('new')}><Icon name="add" size={18} /> Neu</button>
      {items.length ? <button className={`btn ${editing ? 'tonal' : 'text'}`} aria-pressed={editing} onClick={() => setEditing((x) => !x)}><Icon name="edit" size={18} /> {editing ? 'Fertig' : 'Bearbeiten'}</button> : null}
      {edit ? <SnippetDialog item={edit === 'new' ? null : edit} hostId={hostId} hostname={hostname} onClose={(changed) => { setEdit(null); if (changed) list.reload(); }} /> : null}
      {ask ? (
        <Dialog open title="Befehl ausführen?" onClose={() => setAsk(null)}
          actions={<>
            <button className="btn text" onClick={() => setAsk(null)}>Abbrechen</button>
            <button className="btn filled" autoFocus onClick={() => { onSend(snippetInput(ask)); setAsk(null); }}><Icon name="player_play" size={18} /> Ausführen</button>
          </>}>
          <p className="body-m mt-0">„{ask.name}“ auf <strong>{hostname}</strong> ausführen:</p>
          <div className="code-out mono ssh-snippet-cmd">{ask.command}</div>
        </Dialog>
      ) : null}
    </div>
  );
}

function SnippetDialog({ item, hostId, hostname, onClose }: { item: SshSnippet | null; hostId: string | undefined; hostname: string; onClose: (changed: boolean) => void }) {
  const [name, setName] = useState(item?.name ?? '');
  const [command, setCommand] = useState(item?.command ?? '');
  const [onlyHere, setOnlyHere] = useState(item ? item.host_id !== null : false);
  const [run, setRun] = useState(item?.run ?? true);
  const [confirm, setConfirm] = useState(item?.confirm ?? false);
  const { busy, error, save } = useSaver();
  // Befehl eines anderen Servers bleibt dort, wenn er hier bearbeitet wird
  const scopeHost = item?.host_id && item.host_id !== hostId ? item.host_id : hostId ?? null;

  const submit = () => save(async () => {
    const body = { name: name.trim(), command, host_id: onlyHere ? scopeHost : null, run, confirm };
    if (item) await api.put(`/api/ssh/snippets/${item.id}`, body); else await api.post('/api/ssh/snippets', body);
    onClose(true);
  }, item ? 'Schnellbefehl gespeichert' : 'Schnellbefehl angelegt');
  const remove = () => save(async () => {
    if (!item || !window.confirm(`Schnellbefehl „${item.name}“ löschen?`)) return;
    await api.del(`/api/ssh/snippets/${item.id}`);
    onClose(true);
  }, 'Schnellbefehl gelöscht');

  return (
    <Dialog open title={item ? 'Schnellbefehl bearbeiten' : 'Neuer Schnellbefehl'} onClose={() => onClose(false)}
      actions={<>
        {item ? <button className="btn text tone-error" disabled={busy} onClick={() => void remove()}><Icon name="delete" size={18} /> Löschen</button> : null}
        <span className="grow" />
        <button className="btn text" onClick={() => onClose(false)}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !name.trim() || !command.trim()} onClick={() => void submit()}>Speichern</button>
      </>}>
      <ErrorBanner error={error} />
      <div className="form-grid">
        <div className="field"><label htmlFor="sn-name">Name (Beschriftung des Knopfs)</label>
          <input id="sn-name" className="input" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} placeholder="z. B. Dienste prüfen" /></div>
        <div className="field"><label htmlFor="sn-cmd">Befehl</label>
          <textarea id="sn-cmd" className="textarea mono" rows={4} value={command} maxLength={4000} spellCheck={false} autoCapitalize="off"
            onChange={(e) => setCommand(e.target.value)} placeholder="systemctl --failed" />
          <span className="body-s muted">Mehrere Zeilen werden nacheinander ausgeführt.</span></div>
        <label className="checkbox"><input type="checkbox" className="switch" checked={onlyHere} disabled={!scopeHost} onChange={(e) => setOnlyHere(e.target.checked)} />
          Nur für {item?.host_id && item.host_id !== hostId ? item.host_name ?? 'den gewählten Server' : hostname} (sonst auf allen Servern)</label>
        <label className="checkbox"><input type="checkbox" className="switch" checked={run} onChange={(e) => setRun(e.target.checked)} />
          Sofort ausführen (aus: nur einfügen, zum Ergänzen)</label>
        <label className="checkbox"><input type="checkbox" className="switch" checked={confirm} disabled={!run} onChange={(e) => setConfirm(e.target.checked)} />
          Vor dem Ausführen nachfragen (z. B. bei Neustarts)</label>
      </div>
    </Dialog>
  );
}
