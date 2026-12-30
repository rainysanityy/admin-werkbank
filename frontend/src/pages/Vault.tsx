import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { HostItem, HygieneReport, VaultItem, VaultSites, VaultStatus, VaultTransfer } from '../api/types';
import { Icon } from '../components/Icon';
import { Flip } from '../motion';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { daysUntil, fmtDate, fmtDateTime, VAULT_KIND_ICON, VAULT_KIND_LABEL } from '../util/format';
import { generatePassword } from '../util/password';
import type { VaultLockState } from '../api/types';
import { isVaultLocked, VaultLockScreen, VaultSealDialog, VaultUnsealCard, VaultUnlockBar } from './VaultLock';
import { useAuth } from '../auth/AuthProvider';
import { useSites, useSitesOn } from '../components/sites';
import { ALL_SITES } from '../util/ownSite';
import { backLabel, safeBackPath, VAULT_BACK_PARAM } from '../util/vaultReturn';
import { DeployBox, ShareDialog } from './VaultShare';
import { canTransfer, ExchangeView, TransferDialog } from './VaultExchange';
import { OpenBaoSetupCard } from './OpenBaoSetup';

type Kind = VaultItem['kind'];
type Filter = 'all' | Kind;

function readFileB64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Datei konnte nicht gelesen werden'));
    r.readAsDataURL(f);
  });
}

function expiryChip(iso: string | null) {
  const d = daysUntil(iso);
  if (d === null) return null;
  return d < 0 ? <span className="chip status tone-error">Abgelaufen</span>
    : d < 30 ? <span className="chip status tone-warning">Läuft in {d} T. ab</span>
    : <span className="chip status tone-success">Gültig</span>;
}

interface NewItem {
  kind: Kind; name: string; username: string; url: string; description: string; tags: string; host_id: string;
  password: string; p12File: File | null; p12Password: string; certPem: string; keyPem: string; text: string; rdpOnly: boolean; siteId: string;
}
const EMPTY: NewItem = { kind: 'password', name: '', username: '', url: '', description: '', tags: '', host_id: '', password: '', p12File: null, p12Password: '', certPem: '', keyPem: '', text: '', rdpOnly: false, siteId: '' };

function NewItemDialog({ open, sites, site, onClose, onSaved }: { open: boolean; sites: VaultSites['mine']; site: string; onClose: () => void; onSaved: () => void }) {
  const [n, setN] = useState<NewItem>(EMPTY);
  const [certMode, setCertMode] = useState<'p12' | 'pem'>('p12');
  const { busy, error, save, setError } = useSaver();
  const hosts = useApi(() => (open ? api.get<HostItem[]>('/api/hosts') : Promise.resolve([] as HostItem[])), [open]);
  useEffect(() => { if (open) { setN(EMPTY); setError(null); } }, [open, setError]);
  const set = <K extends keyof NewItem>(k: K, v: NewItem[K]) => setN((x) => ({ ...x, [k]: v }));
  const isCert = n.kind === 'tls' || n.kind === 'smime';
  const siteId = n.siteId || (sites.find((s) => s.id === site) ?? sites[0])?.id || '';

  const snack = useSnackbar();
  const LABEL: Record<string, string> = { werkbank: 'Admin-Werkbank', portal: 'Service-Portal' };
  const submit = async () => {
    let rolled: string[] = [];
    const ok = await save(async () => {
    const secret: Record<string, string> = {};
    if (n.kind === 'password') secret['password'] = n.password;
    if (n.kind === 'ssh') secret['privateKey'] = n.keyPem;
    if (n.kind === 'note') secret['text'] = n.text;
    if (isCert && certMode === 'p12' && n.p12File) { secret['p12'] = await readFileB64(n.p12File); secret['p12Password'] = n.p12Password; }
    if (isCert && certMode === 'pem') { if (n.keyPem.trim()) secret['privateKey'] = n.keyPem; }
    const r = await api.post<{ id: string; rollout?: string[] }>('/api/vault', {
      kind: n.kind, name: n.name, username: n.username, url: n.url, description: n.description, host_id: n.host_id || null,
      tags: n.tags.split(',').map((t) => t.trim()).filter(Boolean), rdp_only: n.kind === 'password' && n.rdpOnly, certPem: isCert && certMode === 'pem' ? n.certPem : undefined, secret,
      site_id: siteId || undefined,
    });
    rolled = r.rollout ?? [];
    onSaved();
    }, 'Im Vault gespeichert');
    // Neues TLS-Zertifikat passt zu einem Ziel → die Werkbank rollt es selbst aus
    if (ok && rolled.length) snack(`Gespeichert – wird automatisch ausgerollt auf ${rolled.map((t) => LABEL[t] ?? t).join(' und ')}. Ergebnis kommt in die Glocke.`);
  };

  return (
    <Dialog open={open} title="Neuer Vault-Eintrag" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !n.name} onClick={() => void submit()}><Icon name="lock" size={20} /> Verschlüsselt speichern</button></>}>
      <ErrorBanner error={error} />
      <Segmented<Kind> label="Art" value={n.kind} onChange={(v) => set('kind', v)} options={[
        { value: 'password', label: 'Kennwort' }, { value: 'tls', label: 'TLS' }, { value: 'smime', label: 'S/MIME' }, { value: 'ssh', label: 'SSH' }, { value: 'note', label: 'Notiz' }]} />
      <div className="form-grid two">
        <div className="field"><label htmlFor="v-name">Bezeichnung <span className="req">*</span></label>
          <input id="v-name" className="input" value={n.name} onChange={(e) => set('name', e.target.value)}
            placeholder={n.kind === 'smime' ? 'z. B. Funktionspostfach IT' : n.kind === 'tls' ? 'z. B. intranet.example.local' : 'z. B. iDRAC srv-db01'} /></div>
        {sites.length > 1 ? (
          <div className="field"><label htmlFor="v-site">Dienststelle</label>
            <select id="v-site" className="select" value={siteId} onChange={(e) => set('siteId', e.target.value)}>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        ) : null}
        {n.kind === 'password' || n.kind === 'ssh' ? (
          <div className="field"><label htmlFor="v-user">Benutzername</label>
            <input id="v-user" className="input mono" value={n.username} onChange={(e) => set('username', e.target.value)} /></div>
        ) : null}
        <div className="field"><label htmlFor="v-url">URL / Host</label>
          <input id="v-url" className="input mono" value={n.url} onChange={(e) => set('url', e.target.value)} /></div>
        <div className="field"><label htmlFor="v-host">Zugehöriger Server</label>
          <select id="v-host" className="select" value={n.host_id} onChange={(e) => set('host_id', e.target.value)}>
            <option value="">– keiner –</option>{(hosts.data ?? []).filter((h) => h.site_id === siteId).map((h) => <option key={h.id} value={h.id}>{h.hostname} ({h.ip})</option>)}</select></div>
      </div>
      {n.kind === 'password' ? (
        <div className="field"><label htmlFor="v-pw">Kennwort</label>
          <div className="row">
            <input id="v-pw" className="input mono grow" value={n.password} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" />
            <button type="button" className="btn tonal" onClick={() => set('password', generatePassword({ length: 24, upper: true, digits: true, symbols: true }))}>
              <Icon name="sparkles" size={20} /> Erzeugen</button>
          </div></div>
      ) : null}
      {n.kind === 'password' ? (
        <label className="row body-m"><input type="checkbox" checked={n.rdpOnly} onChange={(e) => set('rdpOnly', e.target.checked)} />
          <span>Mein RDP-Zugang – nur ich sehe und nutze ihn, das Kennwort ist danach nie mehr anzeigbar</span></label>
      ) : null}
      {isCert ? (
        <>
          <Segmented<'p12' | 'pem'> label="Format" value={certMode} onChange={setCertMode}
            options={[{ value: 'p12', label: 'PKCS#12 (.p12/.pfx)' }, { value: 'pem', label: 'PEM (Zertifikat + Schlüssel)' }]} />
          {certMode === 'p12' ? (
            <div className="form-grid two">
              <div className="field"><label htmlFor="v-p12">Datei</label>
                <input id="v-p12" className="input" type="file" accept=".p12,.pfx" onChange={(e) => set('p12File', e.target.files?.[0] ?? null)} /></div>
              <div className="field"><label htmlFor="v-p12pw">Kennwort der Datei</label>
                <input id="v-p12pw" className="input" type="password" value={n.p12Password} onChange={(e) => set('p12Password', e.target.value)} autoComplete="off" />
                <span className="supporting">Wird mit verschlüsselt gespeichert. Betreff und Ablaufdatum werden automatisch ausgelesen.</span></div>
            </div>
          ) : (
            <>
              <div className="field"><label htmlFor="v-cert">Zertifikat (PEM)</label>
                <textarea id="v-cert" className="textarea mono" value={n.certPem} onChange={(e) => set('certPem', e.target.value)} placeholder="-----BEGIN CERTIFICATE-----" /></div>
              <div className="field"><label htmlFor="v-key">Privater Schlüssel (PEM, optional)</label>
                <textarea id="v-key" className="textarea mono" value={n.keyPem} onChange={(e) => set('keyPem', e.target.value)} placeholder="-----BEGIN PRIVATE KEY-----" /></div>
            </>
          )}
        </>
      ) : null}
      {n.kind === 'ssh' ? (
        <div className="field"><label htmlFor="v-ssh">Privater Schlüssel</label>
          <textarea id="v-ssh" className="textarea mono" value={n.keyPem} onChange={(e) => set('keyPem', e.target.value)} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />
          <span className="body-s muted">Nach dem Speichern ist der private Schlüssel nicht mehr abrufbar, auch nicht für Admins. Nutzen kannst nur du ihn, im SSH-Terminal; andere sehen nur den Eintrag, den öffentlichen Schlüssel und den Fingerabdruck.</span></div>
      ) : null}
      {n.kind === 'note' ? (
        <div className="field"><label htmlFor="v-text">Geheimer Inhalt</label>
          <textarea id="v-text" className="textarea" value={n.text} onChange={(e) => set('text', e.target.value)} /></div>
      ) : null}
      <div className="field"><label htmlFor="v-desc">Beschreibung (unverschlüsselt, durchsuchbar)</label>
        <input id="v-desc" className="input" value={n.description} onChange={(e) => set('description', e.target.value)} /></div>
      <div className="field"><label htmlFor="v-tags">Schlagwörter</label>
        <input id="v-tags" className="input" value={n.tags} onChange={(e) => set('tags', e.target.value)} placeholder="z. B. notfall, bios" /></div>
    </Dialog>
  );
}

const FIELD_LABEL: Record<string, string> = { publicKey: 'Öffentlicher Schlüssel', fingerprint: 'Fingerabdruck (SHA-256)', password: 'Kennwort', privateKey: 'Privater Schlüssel', p12: 'PKCS#12-Datei', p12Password: 'Kennwort der .p12-Datei', text: 'Inhalt' };

/** Eintrag nachträglich ändern: Metadaten; Kennwort bzw. Notiz-Inhalt nur ersetzen (das alte wird nie angezeigt) */
function EditItemDialog({ item, onClose }: { item: VaultItem; onClose: (changed: boolean) => void }) {
  const [f, setF] = useState({ name: item.name, username: item.username, url: item.url, host_id: item.host_id ?? '', tags: item.tags.join(', '), description: item.description });
  const [replace, setReplace] = useState(false);
  const [newSecret, setNewSecret] = useState('');
  const { busy, error, save } = useSaver();
  const hosts = useApi(() => api.get<HostItem[]>('/api/hosts', { site: item.site_id }), []);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const secretKind = item.kind === 'password' ? 'password' : item.kind === 'note' ? 'text' : null;

  const submit = () => save(async () => {
    await api.put(`/api/vault/${item.id}`, {
      name: f.name.trim(), username: f.username, url: f.url, description: f.description, host_id: f.host_id || null,
      tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean),
      ...(replace && secretKind ? { [secretKind]: newSecret } : {}),
    });
    onClose(true);
  }, 'Eintrag gespeichert');

  return (
    <Dialog open title={`Bearbeiten: ${item.name}`} onClose={() => onClose(false)}
      actions={<><button className="btn text" onClick={() => onClose(false)}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !f.name.trim() || (replace && item.kind === 'password' && !newSecret)} onClick={() => void submit()}><Icon name="lock" size={20} /> Speichern</button></>}>
      <ErrorBanner error={error} />
      <div className="form-grid two">
        <div className="field"><label htmlFor="ve-name">Bezeichnung <span className="req">*</span></label>
          <input id="ve-name" className="input" value={f.name} maxLength={120} autoFocus onChange={(e) => set('name', e.target.value)} /></div>
        {item.kind === 'password' || item.kind === 'ssh' ? (
          <div className="field"><label htmlFor="ve-user">Benutzername</label>
            <input id="ve-user" className="input mono" value={f.username} onChange={(e) => set('username', e.target.value)} /></div>
        ) : null}
        <div className="field"><label htmlFor="ve-url">URL / Host</label>
          <input id="ve-url" className="input mono" value={f.url} onChange={(e) => set('url', e.target.value)} /></div>
        <div className="field"><label htmlFor="ve-host">Zugehöriger Server</label>
          <select id="ve-host" className="select" value={f.host_id} onChange={(e) => set('host_id', e.target.value)}>
            <option value="">– keiner –</option>
            {f.host_id && !(hosts.data ?? []).some((h) => h.id === f.host_id) ? <option value={f.host_id}>{item.host_name ?? 'bisheriger Server'}</option> : null}
            {(hosts.data ?? []).map((h) => <option key={h.id} value={h.id}>{h.hostname} ({h.ip})</option>)}</select></div>
      </div>
      <div className="field"><label htmlFor="ve-desc">Beschreibung (unverschlüsselt, durchsuchbar)</label>
        <input id="ve-desc" className="input" value={f.description} onChange={(e) => set('description', e.target.value)} /></div>
      <div className="field"><label htmlFor="ve-tags">Schlagwörter</label>
        <input id="ve-tags" className="input" value={f.tags} onChange={(e) => set('tags', e.target.value)} placeholder="z. B. notfall, bios" /></div>
      {secretKind ? (
        <div className="card filled stack">
          <label className="row body-m"><input type="checkbox" checked={replace} onChange={(e) => { setReplace(e.target.checked); setNewSecret(''); }} />
            <span>{item.kind === 'password' ? 'Neues Kennwort setzen' : 'Inhalt ersetzen'} (das bisherige wird nicht angezeigt)</span></label>
          {replace && item.kind === 'password' ? (
            <div className="row">
              <input id="ve-pw" className="input mono grow" aria-label="Neues Kennwort" value={newSecret} onChange={(e) => setNewSecret(e.target.value)} autoComplete="new-password" />
              <button type="button" className="btn tonal" onClick={() => setNewSecret(generatePassword({ length: 24, upper: true, digits: true, symbols: true }))}>
                <Icon name="sparkles" size={20} /> Erzeugen</button>
            </div>
          ) : null}
          {replace && item.kind === 'note' ? (
            <textarea className="textarea" aria-label="Neuer geheimer Inhalt" value={newSecret} onChange={(e) => setNewSecret(e.target.value)} />
          ) : null}
          {item.rdp_only ? <span className="body-s muted">Bleibt für Remotedesktop gesperrt: Auch das neue Kennwort ist danach nicht mehr anzeigbar.</span> : null}
        </div>
      ) : null}
      {item.kind === 'ssh' ? <p className="body-s muted mt-0">Den privaten Schlüssel selbst kann man nicht ändern. Für einen neuen Schlüssel einen neuen Eintrag anlegen.</p> : null}
      {item.kind === 'tls' || item.kind === 'smime' ? <p className="body-s muted mt-0">Zertifikat und Schlüssel bleiben unverändert. Ein erneuertes Zertifikat als neuen Eintrag hochladen.</p> : null}
      <p className="body-s muted mt-0">Jede Änderung steht im Protokoll.</p>
    </Dialog>
  );
}

function ItemDialog({ item, sites, onClose, onDeleted, onChanged, onTransferred }: {
  item: VaultItem | null; sites: VaultSites | null; onClose: () => void; onDeleted: () => void; onChanged: () => void; onTransferred: () => void }) {
  const sitesOn = useSitesOn();
  const snack = useSnackbar();
  const [secret, setSecret] = useState<Record<string, string> | null>(null);
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [handing, setHanding] = useState(false);
  useEffect(() => { setSecret(null); setSharing(false); setEditing(false); setHanding(false); }, [item]);
  // angezeigte Geheimnisse nach 30 s wieder ausblenden
  useEffect(() => { if (!secret) return; const t = window.setTimeout(() => setSecret(null), 30_000); return () => window.clearTimeout(t); }, [secret]);
  if (!item) return null;
  const reveal = async () => {
    try { setSecret((await api.post<{ secret: Record<string, string> }>(`/api/vault/${item.id}/reveal`)).secret); }
    catch (e) { snack((e as Error).message, true); }
  };
  const rdpLock = async () => {
    if (!window.confirm(`„${item.name}“ zu deinem RDP-Zugang machen?\n\nDanach siehst und nutzt nur du den Eintrag, und das Kennwort ist nie mehr anzeigbar, auch nicht für Admins. Das lässt sich nicht rückgängig machen.`)) return;
    try { await api.post(`/api/vault/${item.id}/rdp-lock`); setSecret(null); snack('Ist jetzt dein RDP-Zugang'); onChanged(); }
    catch (e) { snack((e as Error).message, true); }
  };
  const copy = async (v: string) => { await navigator.clipboard.writeText(v); snack('In die Zwischenablage kopiert (wird nicht automatisch geleert)'); };
  const isCert = item.kind === 'tls' || item.kind === 'smime';
  if (sharing) return <ShareDialog item={item} onClose={() => setSharing(false)} />;
  if (handing && sites) return <TransferDialog item={item} sites={sites} onClose={(done) => { setHanding(false); if (done) onTransferred(); }} />;
  if (editing) return <EditItemDialog item={item} onClose={(changed) => { setEditing(false); if (changed) onChanged(); }} />;
  return (
    <Dialog open title={item.name} onClose={onClose} closeOnBackdrop
      actions={<>
        <button className="btn text" onClick={async () => {
          if (!window.confirm(`„${item.name}“ endgültig aus dem Vault löschen?`)) return;
          await api.del(`/api/vault/${item.id}`); snack('Eintrag gelöscht'); onDeleted();
        }}><Icon name="delete" size={20} /> Löschen</button>
        <span className="grow" />
        <button className="btn outlined" onClick={() => setEditing(true)}><Icon name="edit" size={20} /> Bearbeiten</button>
        {canTransfer(item) && sites?.targets.some((s) => s.id !== item.site_id) ? <button className="btn tonal" onClick={() => setHanding(true)}><Icon name="arrows_exchange" size={20} /> An Dienststelle übergeben</button> : null}
        {isCert ? <button className="btn tonal" onClick={() => setSharing(true)} title="Per Einmal-Link und PIN an Personen ohne Konto geben"><Icon name="share" size={20} /> Bereitstellen</button> : null}
        {isCert ? <button className="btn outlined" onClick={() => void api.download(`/api/vault/${item.id}/cert.pem`, undefined, `${item.name}.pem`)}><Icon name="download" size={20} /> Zertifikat (.pem)</button> : null}
        <button className="btn filled" onClick={onClose}>Schließen</button>
      </>}>
      <div className="row"><span className="chip tone-secondary"><Icon name={VAULT_KIND_ICON[item.kind] ?? 'lock'} size={16} /> {VAULT_KIND_LABEL[item.kind]}</span>
        {item.rdp_only ? <span className="chip tone-tertiary"><Icon name="desktop" size={16} /> RDP-Zugang</span> : null}
        {item.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div>
      <dl className="kv">
        {sitesOn ? <><dt>Dienststelle</dt><dd>{item.site_name}</dd></> : null}
        {item.username ? <><dt>Benutzer</dt><dd className="mono">{item.username}</dd></> : null}
        {item.url ? <><dt>URL / Host</dt><dd className="mono">{item.url}</dd></> : null}
        {item.host_name ? <><dt>Server</dt><dd className="mono">{item.host_name}</dd></> : null}
        {item.kind === 'ssh' || item.rdp_only ? <><dt>Gehört</dt><dd>{item.owner_name ?? 'unbekannt'}{item.mine ? ' (du)' : ''}</dd></> : null}
        {item.description ? <><dt>Beschreibung</dt><dd>{item.description}</dd></> : null}
        {isCert ? <>
          <dt>Betreff</dt><dd className="mono">{item.cert_subject}</dd>
          <dt>Aussteller</dt><dd className="mono">{item.cert_issuer}</dd>
          {item.cert_san ? <><dt>Alternativnamen</dt><dd className="mono">{item.cert_san}</dd></> : null}
          <dt>Gültig</dt><dd>{fmtDate(item.cert_not_before)} bis {fmtDate(item.cert_not_after)} {expiryChip(item.cert_not_after)}</dd>
          <dt>SHA-256</dt><dd className="mono body-s">{item.cert_sha256}</dd>
        </> : null}
        {item.kind === 'password' && item.secret_changed_at ? <><dt>Kennwort gesetzt</dt><dd>{fmtDate(item.secret_changed_at)} <span className="muted">(vor {Math.max(0, Math.floor((Date.now() - Date.parse(item.secret_changed_at)) / 86_400_000))} Tagen)</span></dd></> : null}
        <dt>Geändert</dt><dd>{fmtDateTime(item.updated_at)} von {item.updated_by ?? '–'}</dd>
      </dl>
      <DeployBox item={item} />
      <div className="card filled stack">
        <div className="row between"><strong>Geheime Daten</strong><span className="body-s muted">{item.secret_fields.map((f) => FIELD_LABEL[f] ?? f).join(', ') || 'keine'}</span></div>
        {item.kind === 'ssh' ? <div className="banner tone-info"><Icon name="lock" /><div className="body-s">Privater Schlüssel und Passphrase sind nicht abrufbar. Nutzen kann den Schlüssel nur {item.mine ? 'du (hochgeladen von dir)' : item.owner_name ? `${item.owner_name}, die Person, die ihn hochgeladen hat` : 'niemand mehr (hochladende Person unbekannt, bitte neu hochladen)'}, und nur im SSH-Terminal. Anzeigen liefert den öffentlichen Schlüssel (z. B. für authorized_keys).</div></div> : null}
        {item.rdp_only ? <div className="banner tone-info"><Icon name="lock" /><div className="body-s">RDP-Zugang: Das Kennwort wird nicht mehr angezeigt, auch nicht für Admins; nur das RDP-Gateway bekommt es beim Verbinden. Sehen und nutzen kann den Eintrag nur {item.mine ? 'du' : item.owner_name ?? 'die Person, die ihn angelegt hat (übernimmt ihn bei der nächsten Anmeldung)'}. Ein neues Kennwort lässt sich über „Bearbeiten“ setzen.</div></div> : null}
        {secret ? (
          <div className="stack">
            {Object.entries(secret).filter(([k]) => k !== 'p12').map(([k, v]) => (
              <div key={k} className="field"><label>{FIELD_LABEL[k] ?? k}</label>
                <div className="row"><div className="secret grow pre">{v}</div>
                  <button className="icon-btn" onClick={() => void copy(v)} aria-label="Kopieren" title="Kopieren"><Icon name="copy" /></button></div></div>
            ))}
            {secret['p12'] ? <button className="btn tonal" onClick={() => {
              const bin = Uint8Array.from(atob(secret['p12']!), (c) => c.charCodeAt(0));
              const url = URL.createObjectURL(new Blob([bin], { type: 'application/x-pkcs12' }));
              const a = document.createElement('a'); a.href = url; a.download = `${item.name}.p12`; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 5000);
            }}><Icon name="download" size={20} /> .p12-Datei herunterladen</button> : null}
            <p className="body-s muted mt-0">Wird nach 30 Sekunden wieder ausgeblendet. Der Zugriff ist im Protokoll vermerkt.</p>
          </div>
        ) : (
          item.rdp_only ? null : (
            <div className="row wrap">
              <button className="btn tonal" disabled={item.secret_fields.length === 0} onClick={() => void reveal()}><Icon name="visibility" size={20} /> {item.kind === 'ssh' ? 'Öffentlichen Schlüssel anzeigen' : 'Anzeigen (wird protokolliert)'}</button>
              {item.kind === 'password' ? <button className="btn outlined" onClick={() => void rdpLock()} title="Wird dein eigener RDP-Zugang: nur du siehst und nutzt ihn, Kennwort nie mehr anzeigbar (nur für selbst angelegte Einträge)"><Icon name="desktop" size={20} /> Als meinen RDP-Zugang sperren</button> : null}
            </div>
          )
        )}
      </div>
    </Dialog>
  );
}

function VaultStatusBanner({ status }: { status: VaultStatus | null | undefined }) {
  if (!status) return null;
  if (!status.ready) {
    return (
      <div className="banner tone-error" role="alert">
        <Icon name={status.sealed ? 'lock' : 'warning'} />
        <div className="body-m"><strong>{status.sealed ? 'Vault versiegelt.' : 'Vault nicht verfügbar.'}</strong> {status.message}
          {status.sealed ? ' Anzeigen und Anlegen sind gesperrt, die Liste bleibt sichtbar.' : ''}</div>
      </div>
    );
  }
  return (
    <div className="banner tone-info">
      <Icon name="lock" />
      <div className="body-m">{status.backend === 'openbao'
        ? 'Geheime Daten werden über OpenBao verschlüsselt (Transit, ein Schlüssel je Eintrag abgeleitet). Der Schlüssel verlässt OpenBao nie, nach einem Neustart muss der Vault von mehreren Admins entsperrt werden.'
        : 'Geheime Daten werden mit AES-256-GCM verschlüsselt, der Schlüssel liegt außerhalb der Datenbank. Empfohlen: OpenBao einrichten.'}
        {' '}Jedes Anzeigen, Herunterladen und Ändern steht im Protokoll.</div>
    </div>
  );
}

export default function Vault() {
  const lock = useApi(() => api.get<VaultLockState>('/api/vault/lock'), []);
  const status = useApi(() => api.get<VaultStatus>('/api/vault/status'), []);
  const relock = useCallback(() => lock.reload(), [lock.reload]);
  const unsealed = useCallback(() => { status.reload(); lock.reload(); }, [status.reload, lock.reload]);
  const { me } = useAuth();
  const st = lock.data;
  const unlocked = !!st && (!st.required || !!st.unlockedUntil);
  // Von SSH/RDP hergeschickt: nach dem Entsperren (oder wenn schon offen) dorthin zurück
  const [params] = useSearchParams();
  const nav = useNavigate();
  const back = safeBackPath(params.get(VAULT_BACK_PARAM));
  useEffect(() => { if (back && unlocked) nav(back, { replace: true }); }, [back, unlocked, nav]);
  // Versiegelt: erst OpenBao entsperren (der persönliche TOTP-Code ist selbst über OpenBao verschlüsselt)
  if (status.data?.sealed) {
    return (
      <>
        <PageHead title="Vault" sub="Kennwörter, TLS- und E-Mail-Zertifikate, SSH-Schlüssel" />
        {me.main ? <VaultUnsealCard onUnsealed={unsealed} /> : <div className="banner tone-warning"><Icon name="lock" /><div className="body-m"><strong>Vault versiegelt.</strong> Entsperren können ihn nur Admins der Haupt-Dienststelle.</div></div>}
      </>
    );
  }
  return (
    <>
      {!unlocked ? (
        <>
          <PageHead title="Vault" sub="Kennwörter, TLS- und E-Mail-Zertifikate, SSH-Schlüssel">
            <SealButton status={status.data} onSealed={unsealed} />
          </PageHead>
          <VaultStatusBanner status={status.data} />
          <BaoSetup status={status.data} onDone={unsealed} />
          <ErrorBanner error={lock.error} />
          {back ? <div className="banner tone-info"><Icon name="info" /><div>Nach dem Entsperren geht es automatisch zurück zu {backLabel(back)}.</div></div> : null}
          {st ? <VaultLockScreen state={st} onUnlocked={relock} /> : <ListSkeleton rows={2} />}
        </>
      ) : <VaultContent status={status.data} unlockedUntil={st.unlockedUntil} onLocked={relock} onSealed={unsealed} />}
    </>
  );
}

/** Karte „OpenBao einrichten“ für Admins, solange OpenBao für die Werkbank nicht eingerichtet ist */
function BaoSetup({ status, onDone }: { status: VaultStatus | null | undefined; onDone: () => void }) {
  const { me } = useAuth();
  if (me.role !== 'admin' || !me.main || !status?.setup) return null;
  return <OpenBaoSetupCard onDone={onDone} />;
}

/** Knopf „Versiegeln“ (nur Admins, nur mit OpenBao) – auch vor dem Entsperren mit dem Vault-Code sichtbar */
function SealButton({ status, onSealed }: { status: VaultStatus | null | undefined; onSealed: () => void }) {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  if (me.role !== 'admin' || !me.main || !status || status.sealed) return null;
  if (status.backend !== 'openbao') {
    // sichtbar lassen, damit klar ist, warum es nicht geht
    return <button className="btn outlined" disabled title="Versiegeln gibt es nur mit OpenBao. Zuerst unten „OpenBao einrichten“."><Icon name="shield_lock" size={20} /> Versiegeln</button>;
  }
  return (
    <>
      <button className="btn outlined danger-outline" onClick={() => setOpen(true)} title="OpenBao sofort versiegeln – Entsperren nur mit mehreren Schlüsselteilen">
        <Icon name="shield_lock" size={20} /> Versiegeln</button>
      <VaultSealDialog open={open} onClose={() => setOpen(false)} onSealed={() => { setOpen(false); onSealed(); }} />
    </>
  );
}

function VaultContent({ status, unlockedUntil, onLocked, onSealed }: { status: VaultStatus | null; unlockedUntil: string | null; onLocked: () => void; onSealed: () => void }) {
  const sitesOn = useSitesOn();
  const [params, setParams] = useSearchParams();
  const { data, error, loading, reload } = useApi(() => api.get<VaultItem[]>('/api/vault'), []);
  useEffect(() => { if (isVaultLocked(error)) onLocked(); }, [error, onLocked]);
  const sites = useApi(() => api.get<VaultSites>('/api/vault/sites'), []);
  const transfers = useApi(() => (sitesOn ? api.get<VaultTransfer[]>('/api/vault/transfers') : Promise.resolve([] as VaultTransfer[])), [sitesOn]);
  const exchange = sitesOn && params.get('bereich') === 'austausch';
  const mySites = (sites.data?.mine ?? []);
  const waiting = (transfers.data ?? []).filter((t) => t.status === 'pending' && t.incoming).length;
  const picked = useSites(null);
  // Auswahl wie auf den anderen Seiten, aber nur Dienststellen, deren Vault die Person öffnen darf
  const site = mySites.length > 1 && mySites.some((s) => s.id === picked.site) ? picked.site : '';
  const setSite = picked.setSite;
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const openId = params.get('id');
  const open = (data ?? []).find((i) => i.id === openId) ?? null;
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data ?? []).filter((i) => (filter === 'all' || i.kind === filter) && (!site || i.site_id === site) && (!needle
      || [i.name, i.username, i.url, i.description, i.cert_subject ?? '', ...i.tags].some((v) => v.toLowerCase().includes(needle))));
  }, [data, filter, q, site]);
  const expiring = (data ?? []).filter((i) => { const d = daysUntil(i.cert_not_after); return d !== null && d < 30; }).length;
  // Hygiene: alte und mehrfach verwendete Kennwörter (Backend vergleicht HMACs, Werte verlassen den Server nicht)
  const hyg = useApi(() => (data ? api.get<HygieneReport>('/api/vault/hygiene') : Promise.resolve(null)), [data]);
  const [hygOnly, setHygOnly] = useState(false);
  const flags = useMemo(() => {
    const m = new Map<string, { old?: number; dup?: number }>();
    for (const o of hyg.data?.old ?? []) m.set(o.id, { ...m.get(o.id), old: o.days });
    for (const g of hyg.data?.duplicates ?? []) for (const x of g) m.set(x.id, { ...m.get(x.id), dup: g.length });
    return m;
  }, [hyg.data]);
  const shown = hygOnly ? list.filter((i) => flags.has(i.id)) : list;

  return (
    <>
      <PageHead title="Vault" sub="Kennwörter, TLS- und E-Mail-Zertifikate, SSH-Schlüssel">
        {unlockedUntil ? <VaultUnlockBar until={unlockedUntil} onLock={onLocked} /> : null}
        <Link className="btn outlined" to="/zertifikate"><Icon name="certificate" size={20} /> Zertifikats-Ablauf</Link>
        <SealButton status={status} onSealed={onSealed} />
        <button className="btn filled" disabled={!!sites.data && !mySites.some((s) => s.active)} onClick={() => setAdding(true)}><Icon name="add" size={20} /> Neuer Eintrag</button>
      </PageHead>

      {sitesOn ? <nav className="tabs" aria-label="Bereiche">
        <Link to="/vault" className="tab" aria-current={exchange ? undefined : 'page'}><Icon name="lock" size={20} /> Einträge</Link>
        <Link to="/vault?bereich=austausch" className="tab" aria-current={exchange ? 'page' : undefined}><Icon name="arrows_exchange" size={20} /> Austausch
          {waiting ? <span className="chip tone-primary" title="Übergaben, die auf deine Dienststelle warten">{waiting}</span> : null}</Link>
      </nav> : null}
      {sites.data && !mySites.length ? <div className="banner tone-warning"><Icon name="warning" /><div>Du bist noch keiner Dienststelle zugeordnet und siehst deshalb nur deine eigenen SSH-Schlüssel und RDP-Zugänge.
        {' '}Eine andere Admin-Person trägt dich unter <Link to="/einstellungen/standorte">Einstellungen, Dienststellen</Link> ein.</div></div> : null}
      {exchange ? <ExchangeView list={transfers} onChanged={reload} onOpenItem={(id) => setParams({ id })} /> : <>
      <VaultStatusBanner status={status} />
      <BaoSetup status={status} onDone={onSealed} />
      {expiring > 0 ? <div className="banner tone-warning"><Icon name="warning" /><div><strong>{expiring}</strong> {expiring === 1 ? 'Zertifikat läuft in weniger als 30 Tagen ab oder ist abgelaufen.' : 'Zertifikate laufen in weniger als 30 Tagen ab oder sind abgelaufen.'}
        {' '}<Link to="/zertifikate" state={ALL_SITES}>Ablaufübersicht</Link></div></div> : null}
      {hyg.data && (hyg.data.old.length || hyg.data.duplicates.length) ? (
        <div className="card filled vault-hygiene row wrap">
          <Icon name="shield_lock" />
          <div className="grow">
            <div className="title-s">Vault-Hygiene</div>
            <div className="body-m">
              {hyg.data.old.length ? <span><strong>{hyg.data.old.length}</strong> {hyg.data.old.length === 1 ? 'Kennwort ist' : 'Kennwörter sind'} älter als {hyg.data.maxDays} Tage</span> : null}
              {hyg.data.old.length && hyg.data.duplicates.length ? ' · ' : null}
              {hyg.data.duplicates.length ? <span><strong>{hyg.data.duplicates.reduce((n, g) => n + g.length, 0)}</strong> Einträge nutzen dasselbe Kennwort ({hyg.data.duplicates.length} {hyg.data.duplicates.length === 1 ? 'Gruppe' : 'Gruppen'})</span> : null}
            </div>
            <div className="body-s muted">Verglichen wird über einen geheimen Fingerabdruck auf dem Server – kein Kennwort wird dafür angezeigt. Fremde RDP-Zugänge zählen nicht mit.</div>
          </div>
          <button className={`btn ${hygOnly ? 'filled' : 'tonal'}`} aria-pressed={hygOnly} onClick={() => { if (!hygOnly) setSite(''); setHygOnly((x) => !x); }}>
            <Icon name={hygOnly ? 'close' : 'filter'} size={18} /> {hygOnly ? 'Alle zeigen' : 'Nur diese zeigen'}</button>
        </div>
      ) : hyg.data?.checked ? <p className="body-s muted mt-0"><Icon name="shield_check" size={16} /> Vault-Hygiene: {hyg.data.checked} Kennwörter geprüft – keins älter als {hyg.data.maxDays} Tage, keins doppelt.</p> : null}
      <ErrorBanner error={error} />
      <div className="wb-toolbar">
        <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen …" aria-label="Vault durchsuchen" /></div>
        <Segmented<Filter> label="Art" value={filter} onChange={setFilter} options={[
          { value: 'all', label: 'Alle' }, { value: 'password', label: 'Kennwörter' }, { value: 'tls', label: 'TLS' }, { value: 'smime', label: 'S/MIME' }, { value: 'ssh', label: 'SSH' }, { value: 'note', label: 'Notizen' }]} />
        {mySites.length > 1 ? (
          <select className="select site-filter" aria-label="Dienststelle" value={site} onChange={(e) => setSite(e.target.value)}>
            <option value="">Alle Dienststellen</option>{mySites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        ) : null}
      </div>
      {loading && !data ? <ListSkeleton /> : null}
      {data && shown.length === 0 ? <EmptyState icon="lock" title={data.length ? 'Keine Treffer' : 'Der Vault ist leer'} /> : null}
      <Flip className="list list-cols" items=":scope > *">
        {shown.map((i) => (
          <button key={i.id} type="button" className="list-item" onClick={() => setParams({ id: i.id })}>
            <span className={`avatar ${i.kind === 'password' ? 'tone-primary' : i.kind === 'note' ? 'tone-neutral' : 'tone-tertiary'}`}><Icon name={VAULT_KIND_ICON[i.kind] ?? 'lock'} size={20} /></span>
            <div>
              <div className="body-l"><strong>{i.name}</strong></div>
              <div className="meta">
                <span>{VAULT_KIND_LABEL[i.kind]}</span>
                {mySites.length > 1 ? <span>{i.site_name}</span> : null}
                {i.username ? <span className="mono">{i.username}</span> : null}
                {i.cert_subject ? <span className="mono">{i.cert_subject}</span> : null}
                {i.host_name ? <span className="mono">{i.host_name}</span> : null}
                {i.rdp_only ? <span>{i.mine ? 'dein RDP-Zugang' : `RDP-Zugang ohne Besitz`}</span> : null}
                {i.kind === 'ssh' ? <span>{i.mine ? 'dein Schlüssel' : `gehört ${i.owner_name ?? 'niemandem'}`}</span> : null}
                {i.tags.map((t) => <span key={t} className="tag">{t}</span>)}
              </div>
            </div>
            <span className="row">{i.cert_not_after ? <span className="body-s muted">bis {fmtDate(i.cert_not_after)}</span> : null}{expiryChip(i.cert_not_after)}
              {flags.get(i.id)?.dup ? <span className="chip status tone-error" title="Dasselbe Kennwort steht in weiteren Einträgen">mehrfach ({flags.get(i.id)!.dup}×)</span> : null}
              {flags.get(i.id)?.old !== undefined ? <span className="chip status tone-warning" title="Seit so vielen Tagen nicht geändert">{flags.get(i.id)!.old} T. alt</span> : null}</span>
          </button>
        ))}
      </Flip>
      </>}
      <NewItemDialog open={adding} sites={mySites.filter((s) => s.active)} site={site} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />
      <ItemDialog item={open} sites={sites.data} onTransferred={() => { transfers.reload(); setParams({ bereich: 'austausch' }); }} onClose={() => setParams({})} onDeleted={() => { setParams({}); reload(); }} onChanged={reload} />
    </>
  );
}
