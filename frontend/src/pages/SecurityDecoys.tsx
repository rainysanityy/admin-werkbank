/**
 * Sicherheit → Honeypot (Honeytokens, nur Admins): Zugangsdaten, die niemand braucht. Jede Benutzung ist ein Alarm.
 *  - Honeypot-Konten: Anmeldeversuch mit diesem Kontonamen an einem Server (Patch-Agent meldet das Journal)
 *  - Honeypot im Vault: Eintrag anzeigen, Zertifikat laden, bereitstellen, SSH/RDP damit
 *  - Honeypot-Datei der Server (koeder.sh der Härtung): jeder Lesezugriff (auditd, Patch-Agent ab 1.4)
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import type { HoneytokenData, HoneytokenHit, VaultItem } from '../api/types';
import { Icon } from '../components/Icon';
import { defaultTarget, SiteSelect, useSites } from '../components/sites';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, Segmented, useApi, useSnackbar } from '../components/ui';
import { fmtDateTime, fmtRelative } from '../util/format';

const HIT_LABEL: Record<HoneytokenHit['kind'], string> = { ssh_user: 'Honeypot-Konto', vault: 'Honeypot im Vault', file: 'Honeypot-Datei' };
const HIT_ICON: Record<HoneytokenHit['kind'], string> = { ssh_user: 'person', vault: 'key', file: 'file_text' };

export function SecurityDecoys() {
  const snack = useSnackbar();
  const { query, site, showSite, canEdit, canCreate } = useSites('server');
  const { data, error, loading, reload } = useApi(() => api.get<HoneytokenData>('/api/security/decoys', query), [site]);
  const [adding, setAdding] = useState(false);
  const [show, setShow] = useState<'open' | 'all'>('open');
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try { await fn(); snack(msg); reload(); } catch (e) { snack(e instanceof Error ? e.message : 'Fehler', true); }
  };
  if (!data) return <><ErrorBanner error={error} />{loading ? <ListSkeleton rows={4} /> : null}</>;
  const hits = show === 'open' ? data.hits.filter((h) => !h.acknowledged_at) : data.hits;
  const last30 = data.hits.filter((h) => Date.parse(h.at) > Date.now() - 30 * 86400_000).length;
  return (
    <>
      <div className="kpi-row">
        <div className={`kpi ${data.open ? 'tone-error' : 'tone-success'}`}><Icon name="alarm" size={28} />
          <div><div className="value">{data.open}</div><div className="label">offene Alarme</div></div></div>
        <div className="kpi tone-neutral"><Icon name="flag" size={28} /><div><div className="value">{last30}</div><div className="label">Treffer in 30 Tagen</div></div></div>
        <div className="kpi tone-primary"><Icon name="bug" size={28} /><div><div className="value">{data.tokens.length}</div><div className="label">ausgelegte Honeypots</div></div></div>
      </div>
      <p className="body-m muted mt-0">Honeypots sind Zugangsdaten, die niemand braucht. Wer sie benutzt, sucht nach Zugangsdaten: Jede Benutzung löst sofort
        einen roten Alarm in der Glocke aus und steht im Protokoll. Dazu kommt auf jedem gehärteten Server eine Honeypot-Datei unter <span className="mono">/root</span> (Lockzugang <span className="mono">svc-sicherung</span>);
        den Lesezugriff meldet der Patch-Agent ab Version 1.4 mit dem nächsten Lauf.</p>

      <div className="row between wrap">
        <h2 className="title-m mt-0 mb-0">Treffer</h2>
        <div className="row gap-sm wrap">
          <Segmented<'open' | 'all'> value={show} onChange={setShow} label="Anzeige" options={[{ value: 'open', label: 'Offen' }, { value: 'all', label: 'Alle' }]} />
          <button className="btn tonal" onClick={reload}><Icon name="refresh" size={20} /> Neu laden</button>
        </div>
      </div>
      {!hits.length ? <EmptyState icon="shield_check" title={show === 'open' ? 'Keine offenen Alarme' : 'Noch keine Treffer'}>
        <p className="muted">Hier erscheint jede Benutzung eines Honeypots. Zum Testen z. B. auf einem Server <span className="mono">sudo cat</span> auf die Honeypot-Datei.</p></EmptyState> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Zeitpunkt</th><th>Honeypot</th><th>Server</th><th>Wer</th><th>Was</th><th>Quelle</th><th><span className="sr-only">Aktion</span></th></tr></thead>
            <tbody>{hits.map((h) => (
              <tr key={h.id} className={h.acknowledged_at ? 'muted' : ''}>
                <td className="nowrap">{fmtDateTime(h.at)}</td>
                <td><span className={`chip ${h.acknowledged_at ? 'tone-neutral' : 'tone-error'}`}><Icon name={HIT_ICON[h.kind]} size={16} /> {HIT_LABEL[h.kind]}</span>
                  {h.token_label ? <div className="body-s mono">{h.token_label}</div> : null}</td>
                <td className="mono">{h.host_id ? <Link to={`/sicherheit?host=${h.host_id}`}>{h.hostname}</Link> : (h.hostname || <span className="muted">Werkbank</span>)}{showSite ? <div className="body-s muted">{h.site_name}</div> : null}</td>
                <td className="mono">{h.actor || '–'}</td>
                <td className="body-s">{h.detail}</td>
                <td className="mono">{h.src_ip ?? <span className="muted">–</span>}</td>
                <td className="nowrap">{h.acknowledged_at
                  ? <span className="body-s muted">erledigt von {h.acknowledged_by}, {fmtRelative(h.acknowledged_at)}</span>
                  : !canEdit(h.site_id) ? <span className="body-s muted">offen</span>
                  : <button className="btn text" onClick={() => void act(() => api.post(`/api/security/decoys/hits/${h.id}/ack`), 'Als erledigt markiert')}><Icon name="check" size={18} /> Erledigt</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <div className="row between wrap">
        <h2 className="title-m mt-0 mb-0">Ausgelegte Honeypots</h2>
        {canCreate ? <button className="btn filled" onClick={() => setAdding(true)}><Icon name="add" size={20} /> Honeypot auslegen</button> : null}
      </div>
      <div className="card outlined">
        <ul className="plain-list">
          {data.tokens.map((t) => (
            <li key={t.id} className="row between wrap gap-sm">
              <div className="row gap-sm wrap">
                <span className="chip tone-primary"><Icon name={t.kind === 'vault' ? 'key' : 'person'} size={16} /> {t.kind === 'vault' ? 'Vault' : 'Konto'}</span>
                <span className="mono">{t.kind === 'vault' ? (t.vault_name ?? '(gelöscht)') : t.username}</span>
                {showSite ? <span className="chip tone-neutral">{t.site_name}</span> : null}
                {t.note ? <span className="body-s muted">{t.note}</span> : null}
              </div>
              <div className="row gap-sm">
                <span className={`chip ${t.hits ? 'tone-error' : 'tone-neutral'}`}>{t.hits ? `${t.hits} Treffer, zuletzt ${fmtRelative(t.last_hit!)}` : 'kein Treffer'}</span>
                {canEdit(t.site_id) ? <button className="btn text" aria-label="Honeypot entfernen" title="Entfernen"
                  onClick={() => void act(() => api.del(`/api/security/decoys/${t.id}`), 'Honeypot entfernt')}><Icon name="delete" size={18} /></button> : null}
              </div>
            </li>
          ))}
          <li className="row gap-sm wrap">
            <span className="chip tone-primary"><Icon name="file_text" size={16} /> Datei</span>
            <span className="mono">/root/zugang-sicherung-alt.txt</span>
            <span className="body-s muted">auf jedem Server mit der Härtung (koeder.sh), Prüfung „Honeypot-Datei mit Alarm“ unter Server-Härtung</span>
          </li>
        </ul>
      </div>
      <p className="body-s muted">Treffer bleiben {data.retentionDays} Tage gespeichert und lassen sich nur als erledigt markieren, nicht löschen. Jeder Treffer steht zusätzlich im Protokoll und im Journal (Log-Server).</p>
      <AddDecoy open={adding} onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />
    </>
  );
}

function AddDecoy({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const snack = useSnackbar();
  const [kind, setKind] = useState<'ssh_user' | 'vault'>('ssh_user');
  const [username, setUsername] = useState('');
  const [vaultId, setVaultId] = useState('');
  const [note, setNote] = useState('');
  const sites = useSites('server');
  const { me } = useAuth();
  const [siteId, setSiteId] = useState('');
  useEffect(() => { if (open) setSiteId(defaultTarget(sites) ?? ''); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  // Vault-Einträge nur bei entsperrtem Vault (TOTP) – sonst Hinweis
  const vault = useApi(() => (open && kind === 'vault' ? api.get<VaultItem[]>('/api/vault') : Promise.resolve(null)), [open, kind]);
  const save = async () => {
    setBusy(true);
    try {
      await api.post('/api/security/decoys', kind === 'vault' ? { kind, vault_item_id: vaultId, note } : { kind, username: username.trim(), note, site_id: siteId || undefined });
      snack('Honeypot ausgelegt'); setUsername(''); setVaultId(''); setNote(''); onDone();
    } catch (e) { snack(e instanceof Error ? e.message : 'Fehler', true); } finally { setBusy(false); }
  };
  const can = kind === 'vault' ? !!vaultId : /^[A-Za-z0-9._@$-]{1,64}$/.test(username.trim());
  return (
    <Dialog open={open} title="Honeypot auslegen" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button><button className="btn filled" disabled={!can || busy} onClick={() => void save()}>Auslegen</button></>}>
      <div className="stack">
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
