/** Honeypot → Honeypots: ausgelegte Konten und Vault-Einträge (auslegen, Notiz, pausieren, entfernen), Honeypot-Datei der Server. */
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import type { Honeytoken, HoneytokenData, VaultItem } from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { Icon } from '../../components/Icon';
import { defaultTarget, SiteSelect, useSites } from '../../components/sites';
import { Dialog, ErrorBanner, Segmented, useApi, useSaver } from '../../components/ui';
import { fmtDate, fmtDateTime, fmtRelative } from '../../util/format';
import { endOfDay, isoDay } from './shared';

const nameOf = (t: Honeytoken) => (t.kind === 'vault' ? t.vault_name ?? '(gelöscht)' : t.username ?? '');

export function Decoys({ data, onChanged }: { data: HoneytokenData; onChanged: () => void }) {
  const { showSite, canEdit, canCreate } = useSites('server');
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<Honeytoken | null>(null);
  const [remove, setRemove] = useState<Honeytoken | null>(null);
  const hitsOf = (t: Honeytoken) => { const p = new URLSearchParams(params); p.delete('bereich'); p.set('koeder', t.id); p.set('status', 'all'); p.set('tage', '3650'); setParams(p); };
  return (
    <>
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0">Zugangsdaten, die niemand braucht. Wer sie benutzt, sucht nach Zugangsdaten.</p>
        {canCreate ? <button className="btn filled" onClick={() => setAdding(true)}><Icon name="add" size={20} /> Honeypot auslegen</button> : null}
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Honeypot</th><th>Art</th><th>Stand</th><th>Treffer</th><th>Notiz</th><th>Ausgelegt</th><th><span className="sr-only">Aktionen</span></th></tr></thead>
          <tbody>
            {data.tokens.map((t) => (
              <tr key={t.id}>
                <td><strong className={t.kind === 'ssh_user' ? 'mono' : ''}>{nameOf(t)}</strong>{showSite ? <div className="body-s muted">{t.site_name}</div> : null}</td>
                <td><span className="chip tone-neutral"><Icon name={t.kind === 'vault' ? 'key' : 'person'} size={16} /> {t.kind === 'vault' ? 'Vault-Eintrag' : 'Konto'}</span></td>
                <td>{t.paused ? <><span className="chip tone-warning"><Icon name="player_pause" size={16} /> pausiert</span>
                  <div className="body-s muted">{t.paused_until ? `bis ${fmtDateTime(t.paused_until)}` : 'ohne Ende'}{t.paused_by ? `, von ${t.paused_by}` : ''}</div></>
                  : <span className="chip tone-success"><Icon name="check" size={16} /> aktiv</span>}</td>
                <td className="nowrap">{t.hits ? <><button className="link-btn" onClick={() => hitsOf(t)}>{t.hits} Treffer</button><div className="body-s muted">zuletzt {fmtRelative(t.last_hit)}</div></> : <span className="muted">keine</span>}</td>
                <td className="body-s">{t.note}</td>
                <td className="nowrap body-s">{fmtDate(t.created_at)}<div className="muted">{t.created_by === 'system' ? 'mitgeliefert' : t.created_by}</div></td>
                <td className="actions">{canEdit(t.site_id) && (t.kind !== 'vault' || t.vault_item_id) ? <>
                  <button className="btn text small" onClick={() => setEdit(t)}><Icon name="edit" size={18} /> Bearbeiten</button>
                  <button className="icon-btn" aria-label={`${nameOf(t)} entfernen`} title="Entfernen" onClick={() => setRemove(t)}><Icon name="delete" size={20} /></button></> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="card outlined stack">
        <h2 className="title-s mt-0 mb-0"><Icon name="file_text" size={20} /> Honeypot-Datei auf den Servern</h2>
        <p className="mt-0 mb-0">Jeder gehärtete Linux-Server hat unter <span className="mono">/root/zugang-sicherung-alt.txt</span> eine Datei mit einem erfundenen Zugang. Jeder Zugriff darauf ist ein Treffer. Wo sie aktiv ist, steht unter <em>Server</em>.</p>
        <p className="mt-0 mb-0">Konto und Pfad legt jeder Server selbst fest, die Werkbank kann sie nicht aus der Ferne ändern. Auf dem Server im Ordner <span className="mono">fedora-hardening/scripts</span>, danach neu starten:</p>
        <pre className="code mono hp-cmd">{'sudo ./koeder.sh --entfernen\nsudo env KOEDER_KONTO=svc-archiv KOEDER_DATEI=/root/archiv-zugang.txt ./koeder.sh --einrichten'}</pre>
        <p className="body-s muted mt-0 mb-0">Das neue Konto zusätzlich hier als Honeypot auslegen, sonst zählen Anmeldeversuche damit nicht. Ganz abschalten: <span className="mono">sudo ./koeder.sh --entfernen</span>.</p>
      </section>
      <AddDecoy open={adding} onClose={() => setAdding(false)} onDone={() => { setAdding(false); onChanged(); }} />
      {edit ? <EditDecoy t={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); onChanged(); }} /> : null}
      {remove ? <RemoveDecoy t={remove} onClose={() => setRemove(null)} onDone={() => { setRemove(null); onChanged(); }} /> : null}
    </>
  );
}

function RemoveDecoy({ t, onClose, onDone }: { t: Honeytoken; onClose: () => void; onDone: () => void }) {
  const { busy, error, save } = useSaver();
  return (
    <Dialog open title="Honeypot entfernen?" onClose={onClose} actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
      <button className="btn danger" disabled={busy} onClick={() => void save(() => api.del(`/api/security/decoys/${t.id}`), 'Honeypot entfernt', onDone)}>Entfernen</button></>}>
      <ErrorBanner error={error} />
      <p className="mt-0 mb-0"><strong>{nameOf(t)}</strong> löst danach keinen Alarm mehr aus. Bisherige Treffer bleiben.{t.kind === 'vault' ? ' Der Eintrag im Vault bleibt ebenfalls.' : ''} Nur vorübergehend? Dann unter <em>Bearbeiten</em> pausieren.</p>
    </Dialog>
  );
}

function EditDecoy({ t, onClose, onDone }: { t: Honeytoken; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState(t.note);
  const [paused, setPaused] = useState(t.paused);
  const [until, setUntil] = useState(t.paused && t.paused_until ? isoDay(new Date(t.paused_until)) : isoDay(new Date()));
  const { busy, error, save } = useSaver();
  return (
    <Dialog open title={nameOf(t)} onClose={onClose} actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
      <button className="btn filled" disabled={busy} onClick={() => void save(() => api.put(`/api/security/decoys/${t.id}`, { note: note.trim(), paused, paused_until: paused ? endOfDay(until) : null }), 'Honeypot gespeichert', onDone)}>Speichern</button></>}>
      <ErrorBanner error={error} />
      <div className="field"><label htmlFor="dk-enote">Notiz (wo ausgelegt, wofür)</label><input id="dk-enote" className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></div>
      <label className="checkbox"><input type="checkbox" className="switch" checked={paused} onChange={(e) => setPaused(e.target.checked)} /> Pausieren, z. B. für einen Test</label>
      {paused ? <>
        <div className="field"><label htmlFor="dk-until">Pause endet am (Tagesende, leer = von Hand)</label><input id="dk-until" className="input" type="date" min={isoDay(new Date())} value={until} onChange={(e) => setUntil(e.target.value)} /></div>
        <p className="body-s muted mt-0 mb-0">Während der Pause wird eine Benutzung weder gemeldet noch als Treffer gespeichert. Anmeldeversuche stehen weiter unter <em>Anmeldungen</em>.</p></> : null}
    </Dialog>
  );
}

function AddDecoy({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<'ssh_user' | 'vault'>('ssh_user');
  const [username, setUsername] = useState('');
  const [vaultId, setVaultId] = useState('');
  const [note, setNote] = useState('');
  const sites = useSites('server');
  const { me } = useAuth();
  const [siteId, setSiteId] = useState('');
  useEffect(() => { if (open) setSiteId(defaultTarget(sites) ?? ''); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const { busy, error, save: run } = useSaver();
  // Vault-Einträge nur bei entsperrtem Vault (TOTP) – sonst Hinweis
  const vault = useApi(() => (open && kind === 'vault' ? api.get<VaultItem[]>('/api/vault') : Promise.resolve(null)), [open, kind]);
  const save = () => run(() => api.post('/api/security/decoys', kind === 'vault' ? { kind, vault_item_id: vaultId, note } : { kind, username: username.trim(), note, site_id: siteId || undefined }),
    'Honeypot ausgelegt', () => { setUsername(''); setVaultId(''); setNote(''); onDone(); },
    { title: 'Honeypot ausgelegt' });
  const can = kind === 'vault' ? !!vaultId : /^[A-Za-z0-9._@$-]{1,64}$/.test(username.trim());
  return (
    <Dialog open={open} title="Honeypot auslegen" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button><button className="btn filled" disabled={!can || busy} onClick={() => void save()}>Auslegen</button></>}>
      <div className="stack">
        <ErrorBanner error={error} />
        <Segmented<'ssh_user' | 'vault'> value={kind} onChange={setKind} label="Art"
          options={[{ value: 'ssh_user', label: 'Honeypot-Konto' }, { value: 'vault', label: 'Honeypot im Vault' }]} />
        {kind === 'ssh_user' ? (
          <>
            <p className="body-s muted mt-0">Ein Kontoname, den es auf keinem Server gibt. Jeder Anmeldeversuch damit (SSH, sudo) an einem Server mit Patch-Agent ist ein Treffer.
              Tipp: Namen und ein erfundenes Kennwort dort ablegen, wo ein Angreifer sucht (z. B. eine alte Doku-Seite).</p>
            <SiteSelect page="server" id="dk-site" value={siteId} onChange={setSiteId} />
            {me.main && sites.sites.length > 1 ? <p className="body-s muted mt-0 mb-0">Ein Honeypot-Konto der Haupt-Dienststelle gilt auf den Servern aller Dienststellen, jedes andere nur auf den eigenen.</p> : null}
            <div className="field"><label htmlFor="dk-user">Kontoname</label>
              <input id="dk-user" className="input mono" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="z. B. adm-notfall" autoComplete="off" /></div>
          </>
        ) : (
          <>
            <p className="body-s muted mt-0">Ein Vault-Eintrag, den niemand öffnen soll, z. B. „Domänen-Admin (alt)“ mit erfundenem Kennwort. Anzeigen, Zertifikat laden,
              Bereitstellen und SSH/RDP damit sind Treffer – die Aktion selbst läuft normal weiter, damit ein Angreifer nichts merkt. Erst im Vault anlegen, dann hier auswählen.</p>
            {vault.error ? <p className="body-m">Der Vault ist gesperrt. <Link to="/vault">Vault entsperren</Link> und hier erneut öffnen.</p> : (
              <div className="field"><label htmlFor="dk-vault">Vault-Eintrag</label>
                <select id="dk-vault" className="select" value={vaultId} onChange={(e) => setVaultId(e.target.value)}>
                  <option value="">Bitte wählen</option>
                  {(vault.data ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}{v.username ? ` (${v.username})` : ''}</option>)}
                </select></div>
            )}
          </>
        )}
        <div className="field"><label htmlFor="dk-note">Notiz (wo ausgelegt, wofür)</label>
          <input id="dk-note" className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></div>
      </div>
    </Dialog>
  );
}
