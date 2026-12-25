/**
 * Web-RDP: Verbinden (Zugangsdaten aus dem Vault, Zertifikat gepinnt), Sitzung im Browser (guacamole-common-js über
 * WebSocket zum Gateway), Liste der Sitzungen mit Abspielen der Aufzeichnung.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { vaultUnlockPath } from '../util/vaultReturn';
import { accessToken, api, ApiError, DEMO } from '../api/client';
import type { HostItem, RdpCertInfo, RdpCertState, RdpCredential, RdpSession, RdpStatus } from '../api/types';
import { Icon } from '../components/Icon';
import { RemoteTabs } from '../components/RemoteAccess';
import { SitePicker, useSites } from '../components/sites';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, useApi, useSaver, useSnackbar } from '../components/ui';
import Guacamole from '../vendor/guacamole/guacamole-common.js';
import { fmtDateTime, fmtRelative } from '../util/format';
import { isVaultLocked } from './VaultLock';
import { ArrangeHint, HostGrid, useConnectable, useHostOrder } from './HostOrder';
import { useDetailTitle } from '../util/pageTitle';

interface RdpState { id: string; ticket: string; hostname: string; ip: string; login: string }

const isWin = (h: HostItem) => /windows/i.test(h.os);
const rdpDefaultSort = (a: HostItem, b: HostItem) => Number(isWin(b)) - Number(isWin(a)) || a.hostname.localeCompare(b.hostname);
const shortFp = (fp: string) => fp.toUpperCase();
/** „ZSAN\\admin“ → Domäne + Benutzer; UPN (admin@zsan.de) bleibt Benutzer */
export function splitLogin(s: string): { user: string; domain: string } {
  const m = /^([^\\]+)\\(.+)$/.exec(s.trim());
  return m ? { domain: m[1]!, user: m[2]! } : { domain: '', user: s.trim() };
}
const USER_RE = /^[^"/\\[\]:;|=,+*?<>\s][^"/\\[\]:;|=,+*?<>]{0,103}$/;

/* ---------------------------------------------------------------- Zertifikat */
function CertFacts({ c, title }: { c: RdpCertInfo; title?: string }) {
  const validTo = c.validTo ?? c.valid_to ?? null;
  return (
    <div className="stack-0 rdp-cert">
      {title ? <span className="label-l">{title}</span> : null}
      <span className="body-s"><span className="muted">SHA-256 </span><span className="mono break">{shortFp(c.sha256)}</span></span>
      {c.sha1 ? <span className="body-s"><span className="muted">SHA-1 (Fingerabdruck in Windows) </span><span className="mono break">{shortFp(c.sha1).replace(/:/g, '')}</span></span> : null}
      <span className="body-s muted">{[c.subject && `Inhaber ${c.subject}`, c.issuer && c.issuer !== c.subject ? `Aussteller ${c.issuer}` : c.selfSigned || c.issuer === c.subject ? 'selbst signiert' : '',
        validTo ? `gültig bis ${fmtDateTime(validTo)}` : ''].filter(Boolean).join(' · ')}</span>
      {c.accepted_by ? <span className="body-s muted">{c.mode === 'ca' ? 'automatisch (gültige Kette zur vertrauten CA)' : `bestätigt von ${c.accepted_by}`}{c.accepted_at ? `, ${fmtDateTime(c.accepted_at)}` : ''}</span> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- Verbinden */
export function RdpConnectDialog({ host, open, onClose }: { host: HostItem; open: boolean; onClose: () => void }) {
  const nav = useNavigate();
  const snack = useSnackbar();
  const creds = useApi(() => (open ? api.get<RdpCredential[]>('/api/rdp/credentials') : Promise.resolve([] as RdpCredential[])), [open]);
  const [port, setPort] = useState(3389);
  const cert = useApi(() => (open ? api.get<RdpCertState>(`/api/rdp/cert/${host.id}`, { port }) : Promise.resolve(null)), [open, host.id, port]);
  const [credId, setCredId] = useState('');
  const [login, setLogin] = useState('');
  const [domain, setDomain] = useState('');
  const { busy, error, save, setError } = useSaver();
  const sorted = useMemo(() => [...(creds.data ?? [])].sort((a, b) => Number(b.host_id === host.id) - Number(a.host_id === host.id)), [creds.data, host.id]);
  const pick = useCallback((c: RdpCredential | undefined) => {
    setCredId(c?.id ?? '');
    const l = splitLogin(c?.username || 'Administrator');
    setLogin(l.user); setDomain(l.domain);
  }, []);
  useEffect(() => { if (open) { setError(null); pick(sorted[0]); } }, [open, sorted, setError, pick]);
  const locked = isVaultLocked(creds.error);
  const cs = cert.data;
  const needsConfirm = cs?.state === 'new' || cs?.state === 'changed';

  const confirmCert = () => save(async () => {
    await api.post(`/api/rdp/cert/${host.id}`, { sha256: cs!.current!.sha256, port });
    cert.reload();
  }, 'Zertifikat gespeichert');

  const connect = () => save(async () => {
    const area = document.querySelector('.content');
    const width = Math.max(800, Math.min(3840, Math.round((area?.clientWidth ?? 1280) - 32)));
    const height = Math.max(600, Math.min(2160, Math.round(window.innerHeight - 170)));
    const dpi = Math.round(Math.min(2, Math.max(1, window.devicePixelRatio || 1)) * 96);
    try {
      const r = await api.post<{ id: string; ticket: string }>('/api/rdp/sessions', { host_id: host.id, vault_id: credId, login_user: login.trim(), domain: domain.trim(), port, width, height, dpi });
      onClose();
      nav('/rdp/sitzung', { state: { id: r.id, ticket: r.ticket, hostname: host.hostname, ip: host.ip, login: domain.trim() ? `${domain.trim()}\\${login.trim()}` : login.trim() } satisfies RdpState });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && (e.code === 'rdp_cert_unknown' || e.code === 'rdp_cert_changed')) { cert.reload(); throw new ApiError(409, 'Bitte zuerst das Zertifikat prüfen und bestätigen.'); }
      throw e;
    }
  }, 'Verbindung wird aufgebaut');

  const resetCert = async () => {
    if (!window.confirm(`Gespeichertes RDP-Zertifikat von ${host.hostname} vergessen? Beim nächsten Verbinden muss es neu bestätigt werden.`)) return;
    try { await api.del(`/api/rdp/cert/${host.id}`); snack('Zertifikat zurückgesetzt'); cert.reload(); } catch (e) { setError(e); }
  };

  return (
    <Dialog open={open} title={`Remotedesktop: ${host.hostname}`} onClose={onClose}
      actions={<>
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        {needsConfirm
          ? <button className="btn filled" disabled={busy} onClick={() => void confirmCert()}><Icon name="fingerprint" size={20} /> Fingerabdruck stimmt</button>
          : <button className="btn filled" disabled={busy || locked || !credId || !USER_RE.test(login.trim()) || cs?.state === 'error' || cert.loading} onClick={() => void connect()}>
            <Icon name="desktop" size={20} /> Verbinden</button>}
      </>}>
      {locked ? (
        <div className="banner tone-warning"><Icon name="lock" /><div>Der Vault ist gesperrt. Die Zugangsdaten liegen im Vault – bitte zuerst <Link to={vaultUnlockPath(`/rdp?verbinden=${encodeURIComponent(host.id)}`)}>im Vault mit dem TOTP-Code entsperren</Link> – danach geht es automatisch hierher zurück.</div></div>
      ) : <ErrorBanner error={creds.error ?? error} />}
      <div className="form-grid two">
        <div className="field span-2"><label htmlFor="rdp-cred">Zugangsdaten: deine RDP-Zugänge aus dem Vault</label>
          <select id="rdp-cred" className="select" value={credId} onChange={(e) => pick(sorted.find((x) => x.id === e.target.value))}>
            {!sorted.length ? <option value="">– kein eigener RDP-Zugang im Vault –</option> : null}
            {sorted.map((k) => <option key={k.id} value={k.id}>{k.name}{k.username ? ` – ${k.username}` : ''}{k.host_name ? ` (${k.host_name})` : ''}</option>)}
          </select>
          {sorted.find((x) => x.id === credId && !x.rdp_only)
            ? <span className="supporting">Wird beim Verbinden zu deinem RDP-Zugang: Nur du siehst und nutzt ihn, das Kennwort ist danach im Vault nicht mehr anzeigbar.</span> : null}</div>
        <div className="field"><label htmlFor="rdp-user">Benutzer</label>
          <input id="rdp-user" className="input mono" value={login} onChange={(e) => { const l = splitLogin(e.target.value); setLogin(l.user); if (l.domain) setDomain(l.domain); }} autoCapitalize="off" spellCheck={false} /></div>
        <div className="field"><label htmlFor="rdp-domain">Domäne (optional)</label>
          <input id="rdp-domain" className="input mono" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="z. B. ZSAN" autoCapitalize="off" spellCheck={false} /></div>
        <div className="field"><label htmlFor="rdp-port">Port</label>
          <input id="rdp-port" className="input" type="number" min={1} max={65535} value={port} onChange={(e) => setPort(Number(e.target.value) || 3389)} /></div>
      </div>
      <div className={`card filled stack rdp-facts ${cs?.state === 'changed' ? 'tone-error' : ''}`}>
        <div className="row"><Icon name="certificate" size={20} /><strong className="grow">RDP-Zertifikat</strong>
          {cs?.state === 'ok' || cs?.state === 'auto' ? <span className="chip status tone-success">{cs.state === 'auto' ? 'gültig (CA)' : 'vertraut'}</span> : null}
          {cs?.state === 'new' ? <span className="chip status tone-warning">unbekannt</span> : null}
          {cs?.state === 'changed' ? <span className="chip status tone-error">geändert</span> : null}
        </div>
        {cert.loading && !cs ? <span className="body-s muted">Zertifikat wird vom Server abgerufen …</span> : null}
        {cs?.state === 'error' ? <div className="banner tone-error"><Icon name="warning" /><div>{cs.error}</div></div> : null}
        {cs?.state === 'new' && cs.current ? <>
          <p className="body-s mt-0 mb-0">Die Werkbank kennt das Zertifikat von <strong>{host.hostname}</strong> noch nicht. Bitte mit dem Server vergleichen
            (PowerShell: <code>Get-ChildItem 'Cert:\LocalMachine\Remote Desktop'</code>, Spalte <em>Thumbprint</em> = SHA-1). Nach dem Bestätigen gilt es fest.</p>
          <CertFacts c={cs.current} />
        </> : null}
        {cs?.state === 'changed' && cs.current && cs.pinned ? <>
          <p className="body-s mt-0 mb-0"><strong>Achtung:</strong> {host.hostname} zeigt ein anderes Zertifikat als bisher. Das ist normal, wenn Windows sein
            selbst signiertes Zertifikat erneuert hat (etwa alle 6–12 Monate) – sonst könnte jemand die Verbindung umleiten. Nur bestätigen, wenn der
            Fingerabdruck auf dem Server stimmt. Alle Admins werden benachrichtigt.</p>
          <CertFacts c={cs.current} title="Neu" />
          <CertFacts c={cs.pinned} title="Bisher vertraut" />
        </> : null}
        {(cs?.state === 'ok' || cs?.state === 'auto') && (cs.pinned ?? cs.current) ? <CertFacts c={{ ...(cs.current ?? cs.pinned!), ...(cs.pinned ?? {}) }} /> : null}
        {cs?.pinned && !needsConfirm ? <div><button className="btn text" onClick={() => void resetCert()}><Icon name="refresh" size={18} /> Zurücksetzen</button></div> : null}
      </div>
      <p className="body-s muted mt-0"><Icon name="video" size={16} /> Die Sitzung wird aufgezeichnet (nur Bild, keine Tastatureingaben) und im Protokoll vermerkt.
        Das Kennwort geht nur an das RDP-Gateway, nie an den Browser. Laufwerke, Drucker und Dateiübertragung sind gesperrt.</p>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Sitzung */
type Phase = 'connecting' | 'ready' | 'closed' | 'error';
const ERRORS: Record<number, string> = {
  0x0203: 'Der RDP-Server hat die Verbindung abgelehnt oder ist abgebrochen (z. B. Zertifikat passt nicht, NLA nicht möglich).',
  0x0204: 'Ziel nicht gefunden.',
  0x0207: 'Der RDP-Server ist nicht erreichbar.',
  0x0208: 'Der RDP-Server ist ausgelastet oder nicht verfügbar.',
  0x0209: 'Die Sitzung wurde von einer anderen Anmeldung übernommen.',
  0x020A: 'Die Sitzung auf dem Server ist abgelaufen.',
  0x020B: 'Die Sitzung wurde auf dem Server beendet.',
  0x0202: 'Zeitüberschreitung beim RDP-Server.',
  0x0301: 'Anmeldung fehlgeschlagen – Benutzer, Kennwort oder Domäne prüfen.',
  0x0303: 'Anmeldung verweigert – das Konto darf sich auf diesem Server nicht per Remotedesktop anmelden.',
  0x031D: 'Zu viele gleichzeitige Verbindungen.',
};

export function RdpSessionPage() {
  const loc = useLocation();
  const nav = useNavigate();
  const st = loc.state as RdpState | null;
  useDetailTitle(st ? `RDP ${st.hostname}` : undefined);
  const box = useRef<HTMLDivElement>(null);
  const clientRef = useRef<Guacamole.Client | null>(null);
  const [phase, setPhase] = useState<Phase>('connecting');
  const [msg, setMsg] = useState('Verbindung wird aufgebaut …');
  const [info, setInfo] = useState<{ idle_s: number; max_s: number; recording: boolean; clipboard: string } | null>(null);
  const [since, setSince] = useState<number | null>(null);
  const [clip, setClip] = useState<{ open: boolean; fromServer: string; toServer: string }>({ open: false, fromServer: '', toServer: '' });
  const [, tick] = useState(0);
  const snack = useSnackbar();

  useEffect(() => { const t = window.setInterval(() => tick((x) => x + 1), 1000); return () => window.clearInterval(t); }, []);

  useEffect(() => {
    if (!st || !box.current) return;
    window.history.replaceState({}, '');
    const el = box.current;
    if (DEMO) return runDemo(el, setPhase, setMsg, setSince, setInfo);
    const tunnel = new Guacamole.WebSocketTunnel(`${window.location.origin.replace(/^http/, 'ws')}/rdp/ws`);
    // RDP-Anmeldungen (NLA, Profil laden) können dauern
    tunnel.receiveTimeout = 60_000;
    const client = new Guacamole.Client(tunnel);
    clientRef.current = client;
    const display = client.getDisplay();
    const dEl = display.getElement();
    dEl.classList.add('rdp-display');
    el.appendChild(dEl);
    const phaseRef = { current: 'connecting' as Phase };
    // eigene Anweisungen des Gateways (Verbindungsdaten, Grund des Endes) abfangen
    const orig = tunnel.oninstruction;
    tunnel.oninstruction = (op, args) => {
      if (op === 'wbinfo') { try { setInfo(JSON.parse(args[0] ?? '{}')); } catch { /* egal */ } return; }
      if (op === 'wbend') { setMsg((m) => (m && phaseRef.current === 'error' ? m : args[0] ?? 'Verbindung beendet')); return; }
      orig?.(op, args);
    };
    const set = (p: Phase) => { phaseRef.current = p; setPhase(p); };
    const fit = () => {
      const w = display.getWidth(); const h = display.getHeight();
      if (!w || !h) return;
      display.scale(Math.min(1, el.clientWidth / w, el.clientHeight / h));
    };
    display.onresize = fit;
    client.onstatechange = (s) => {
      if (s === 3) { set('ready'); setSince(Date.now()); setMsg(''); fit(); el.focus(); }
      else if (s === 1 || s === 2) setMsg(`Verbinde mit ${st.hostname} …`);
      else if (s === 5) { if (phaseRef.current !== 'error') set('closed'); setMsg((m) => m || 'Verbindung beendet'); }
    };
    client.onerror = (status) => { set('error'); setMsg(ERRORS[status.code] ?? status.message ?? `Fehler ${status.code}`); };
    client.onclipboard = (stream, mimetype) => {
      if (!/^text\//.test(mimetype)) return;
      const r = new Guacamole.StringReader(stream);
      let text = '';
      r.ontext = (t) => { text += t; };
      r.onend = () => {
        setClip((c) => ({ ...c, fromServer: text }));
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).catch(() => undefined);
      };
    };
    // Maus: Bild ist skaliert, Koordinaten umrechnen; Mauszeiger kommt vom Server
    const mouse = new Guacamole.Mouse(dEl);
    mouse.onEach(['mousedown', 'mouseup', 'mousemove'], (e) => { client.sendMouseState(e.state, true); });
    display.oncursor = (canvas, x, y) => { mouse.setCursor(canvas, x, y); };
    // Tastatur nur, solange das Bild den Fokus hat
    const kb = new Guacamole.Keyboard(el);
    kb.onkeydown = (k) => { client.sendKeyEvent(1, k); return false; };
    kb.onkeyup = (k) => { client.sendKeyEvent(0, k); };
    const onBlur = () => kb.reset();
    el.addEventListener('blur', onBlur);
    el.addEventListener('mousedown', () => el.focus());
    // Fenstergröße: entfernte Auflösung anpassen (display-update), kurz entprellt
    let t = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(() => { if (phaseRef.current === 'ready') client.sendSize(Math.round(el.clientWidth), Math.round(el.clientHeight)); fit(); }, 400);
    });
    ro.observe(el);
    client.connect(`ticket=${encodeURIComponent(st.ticket)}`);
    return () => { ro.disconnect(); el.removeEventListener('blur', onBlur); kb.onkeydown = null; kb.onkeyup = null; client.disconnect(); clientRef.current = null; dEl.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const keys = (syms: number[]) => { const c = clientRef.current; if (!c) return; syms.forEach((k) => c.sendKeyEvent(1, k)); [...syms].reverse().forEach((k) => c.sendKeyEvent(0, k)); box.current?.focus(); };
  const ctrlAltDel = () => keys([0xffe3, 0xffe9, 0xffff]);
  const fullscreen = () => { void document.querySelector('.rdp-page')?.requestFullscreen?.().catch(() => undefined); box.current?.focus(); };
  const sendClip = () => {
    const c = clientRef.current;
    if (c) { const w = new Guacamole.StringWriter(c.createClipboardStream('text/plain')); w.sendText(clip.toServer); w.sendEnd(); }
    snack('In die Zwischenablage des Servers gelegt – dort mit Strg+V einfügen');
    setClip((x) => ({ ...x, open: false, toServer: '' }));
    box.current?.focus();
  };
  const elapsed = since ? Math.floor((Date.now() - since) / 1000) : 0;
  const hhmm = `${String(Math.floor(elapsed / 3600)).padStart(2, '0')}:${String(Math.floor((elapsed % 3600) / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
  const live = phase === 'ready' || phase === 'connecting';
  const clipOk = info?.clipboard !== 'off';

  if (!st) {
    return (
      <EmptyState icon="desktop" title="Keine aktive RDP-Sitzung">
        <p className="muted">Eine Sitzung öffnen Sie über <Link to="/rdp">RDP</Link> oder <Link to="/inventar">Server & IPs</Link> → Server → <em>Remotedesktop</em>. Nach dem Neuladen der Seite muss neu verbunden werden.</p>
      </EmptyState>
    );
  }
  return (
    <div className="rdp-page">
      <div className="ssh-bar">
        <Icon name="brand_windows" />
        <div className="grow">
          <div className="title-m mono">{st.login}@{st.hostname}</div>
          <div className="body-s muted">{st.ip} · {phase === 'ready' ? `verbunden seit ${hhmm}` : msg}
            {info ? ` · Leerlauf-Abbruch nach ${Math.round(info.idle_s / 60)} min` : ''}</div>
        </div>
        {info?.recording !== false ? <span className="chip tone-error ssh-rec" title="Bild wird verschlüsselt aufgezeichnet"><span className="rec-dot" /> Aufzeichnung</span> : null}
        {phase === 'ready' ? <>
          <button className="btn tonal" onClick={ctrlAltDel} title="Strg+Alt+Entf an den Server senden"><Icon name="keyboard" size={18} /> Strg+Alt+Entf</button>
          {clipOk ? <button className="icon-btn" aria-label="Zwischenablage" title="Zwischenablage (Text zum Server / vom Server)" onClick={() => setClip((c) => ({ ...c, open: true }))}><Icon name="clipboard" /></button> : null}
          <button className="icon-btn" aria-label="Vollbild" title="Vollbild" onClick={fullscreen}><Icon name="maximize" /></button>
        </> : null}
        {live
          ? <button className="btn tonal" onClick={() => { clientRef.current?.disconnect(); setPhase('closed'); setMsg('Getrennt'); }}><Icon name="plug_off" size={18} /> Trennen</button>
          : <button className="btn filled" onClick={() => nav(-1)}><Icon name="back" size={18} /> Zurück</button>}
      </div>
      {phase === 'error' || phase === 'closed' ? (
        <div className={`banner ${phase === 'error' ? 'tone-error' : 'tone-neutral'}`}><Icon name={phase === 'error' ? 'warning' : 'info'} /><div>{msg || 'Verbindung beendet.'}</div></div>
      ) : null}
      <div className="rdp-screen" ref={box} tabIndex={0} aria-label={`Bildschirm von ${st.hostname}`}>
        {phase === 'connecting' ? <div className="rdp-wait"><span className="spinner" aria-hidden="true" /><span>{msg}</span></div> : null}
      </div>
      <Dialog open={clip.open} title="Zwischenablage" onClose={() => setClip((c) => ({ ...c, open: false }))}
        actions={<>
          <button className="btn text" onClick={() => setClip((c) => ({ ...c, open: false }))}>Schließen</button>
          {info?.clipboard !== 'from-server' ? <button className="btn filled" disabled={!clip.toServer} onClick={sendClip}><Icon name="send" size={18} /> An den Server</button> : null}
        </>}>
        <p className="body-s muted mt-0">Strg+C/Strg+V funktionieren innerhalb der Sitzung. Text zwischen diesem Rechner und dem Server tauschen Sie hier aus
          {info?.clipboard === 'to-server' ? ' (nur in Richtung Server erlaubt)' : info?.clipboard === 'from-server' ? ' (nur vom Server erlaubt)' : ''}.</p>
        {info?.clipboard !== 'to-server' ? <div className="field"><label htmlFor="clip-from">Zuletzt auf dem Server kopiert</label>
          <textarea id="clip-from" className="textarea mono" readOnly value={clip.fromServer} placeholder="– noch nichts –" />
          <div><button className="btn text" disabled={!clip.fromServer} onClick={() => { void navigator.clipboard?.writeText(clip.fromServer); snack('Kopiert'); }}><Icon name="copy" size={18} /> Kopieren</button></div></div> : null}
        {info?.clipboard !== 'from-server' ? <div className="field"><label htmlFor="clip-to">Text für den Server</label>
          <textarea id="clip-to" className="textarea mono" value={clip.toServer} onChange={(e) => setClip((c) => ({ ...c, toServer: e.target.value }))} /></div> : null}
      </Dialog>
    </div>
  );
}

/* ---------------------------------------------------------------- Aufzeichnung */
async function fetchRecording(id: string): Promise<Blob> {
  if (DEMO) return new Blob([demoRecording()], { type: 'text/plain' });
  const token = await accessToken();
  const res = await fetch(`/api/rdp/sessions/${id}/recording`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', credentials: 'omit' });
  if (!res.ok) {
    const d = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ApiError(res.status, d.message ?? `Fehler ${res.status}`, [], d.error ?? null);
  }
  return res.blob();
}

function Player({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const loc = useLocation();
  const box = useRef<HTMLDivElement>(null);
  const { data: blob, error } = useApi(() => fetchRecording(id), [id]);
  const rec = useRef<Guacamole.SessionRecording | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!blob || !box.current) return;
    const el = box.current;
    const r = new Guacamole.SessionRecording(blob);
    rec.current = r;
    const d = r.getDisplay();
    const dEl = d.getElement();
    dEl.classList.add('rdp-display');
    el.appendChild(dEl);
    const fit = () => { const w = d.getWidth(); const h = d.getHeight(); if (w && h) d.scale(Math.min(1, el.clientWidth / w, el.clientHeight / h)); };
    d.onresize = fit;
    r.onprogress = (duration) => setDur(duration);
    r.onload = () => { setLoaded(true); setDur(r.getDuration()); r.play(); };
    r.onplay = () => setPlaying(true);
    r.onpause = () => setPlaying(false);
    r.onseek = (p) => setPos(p);
    const t = window.setInterval(() => { if (r.isPlaying()) setPos(r.getPosition()); }, 250);
    r.connect();
    return () => { window.clearInterval(t); r.abort(); r.pause(); dEl.remove(); rec.current = null; };
  }, [blob]);

  const fmt = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const seekTo = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = rec.current; if (!r || !dur) return;
    const box2 = e.currentTarget.getBoundingClientRect();
    r.seek(Math.round(((e.clientX - box2.left) / box2.width) * dur));
  };
  return (
    <Dialog open title={title} onClose={onClose} wide actions={<button className="btn text" onClick={onClose}>Schließen</button>}>
      {isVaultLocked(error) ? <div className="banner tone-warning"><Icon name="lock" /><div>Aufzeichnungen sind wie Vault-Inhalte geschützt – bitte <Link to={vaultUnlockPath(loc.pathname + loc.search)}>den Vault entsperren</Link>.</div></div> : <ErrorBanner error={error} />}
      <div className="row">
        <button className="icon-btn" aria-label={playing ? 'Pause' : 'Abspielen'} disabled={!loaded} onClick={() => { const r = rec.current; if (!r) return; if (r.isPlaying()) r.pause(); else { if (pos >= dur) r.seek(0); r.play(); } }}>
          <Icon name={playing ? 'player_pause' : 'player_play'} /></button>
        <button className="icon-btn" aria-label="Von vorn" disabled={!loaded} onClick={() => { rec.current?.seek(0, () => rec.current?.play()); }}><Icon name="refresh" /></button>
        <div className="grow ssh-progress rdp-seek" role="slider" tabIndex={0} aria-label="Position" aria-valuemin={0} aria-valuemax={Math.round(dur / 1000)} aria-valuenow={Math.round(pos / 1000)} onClick={seekTo}>
          <svg viewBox="0 0 100 4" preserveAspectRatio="none" className="ssh-progress-svg"><rect x="0" y="0" width="100" height="4" rx="2" className="track" /><rect x="0" y="0" width={dur ? (100 * pos) / dur : 0} height="4" rx="2" className="fill" /></svg>
        </div>
        <span className="body-s mono">{fmt(pos)} / {fmt(dur)}</span>
      </div>
      <div className="rdp-screen player" ref={box}>{!loaded && !error ? <div className="rdp-wait"><span className="spinner" aria-hidden="true" /><span>Aufzeichnung wird geladen und entschlüsselt …</span></div> : null}</div>
      <p className="body-s muted mt-0">Nur das Bild; Tastatureingaben (z. B. Kennwörter) werden nicht aufgezeichnet. Das Ansehen steht im Protokoll.</p>
    </Dialog>
  );
}

const STATE: Record<RdpSession['status'], { label: string; tone: string }> = {
  pending: { label: 'wartet', tone: 'tone-neutral' }, active: { label: 'aktiv', tone: 'tone-success' }, ended: { label: 'beendet', tone: 'tone-neutral' },
  failed: { label: 'fehlgeschlagen', tone: 'tone-error' }, expired: { label: 'nicht eingelöst', tone: 'tone-neutral' },
};
const dur = (a: string | null, b: string | null) => {
  if (!a) return '–';
  const s = Math.max(0, Math.round(((b ? Date.parse(b) : Date.now()) - Date.parse(a)) / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};
const mb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const OFF_TEXT = <>Web-RDP ist aus: Es fehlt das Gateway-Token (<code>secrets/werkbank_rdpgw_token</code>, siehe Installationsanleitung).</>;

export function RdpSessions() {
  const { query, site, showSite, canEdit } = useSites('server');
  const { data, error, loading, reload } = useApi(() => api.get<RdpSession[]>('/api/rdp/sessions', query), [site]);
  const status = useApi(() => api.get<RdpStatus>('/api/rdp/status'), []);
  const [play, setPlay] = useState<RdpSession | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const snack = useSnackbar();
  const kill = async (s: RdpSession) => {
    if (!window.confirm(`Sitzung von ${s.display_name || s.username} auf ${s.hostname} beenden?`)) return;
    try { await api.post(`/api/rdp/sessions/${s.id}/terminate`); snack('Sitzung wird beendet'); reload(); } catch (e) { setErr(e); }
  };
  return (
    <>
      {status.data && !status.data.enabled ? <div className="banner tone-warning"><Icon name="info" /><div>{OFF_TEXT}</div></div> : null}
      {status.data?.enabled ? <p className="body-m muted mt-0">Sitzung öffnen: <Link to="/rdp">RDP</Link> oder Server anklicken → <em>Remotedesktop</em>. Leerlauf-Abbruch nach {status.data.idleMinutes} min,
        höchstens {status.data.maxHours} h je Sitzung. {status.data.recording ? 'Aufzeichnungen sind verschlüsselt.' : 'Aufzeichnung ist ausgeschaltet.'}</p> : null}
      <ErrorBanner error={error ?? err} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !data.length ? <EmptyState icon="desktop" title="Noch keine RDP-Sitzungen" /> : null}
      {data?.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Beginn</th><th>Person</th><th>Server</th><th>Anmeldung</th><th>Zugangsdaten</th><th>Dauer</th><th>Status</th><th><span className="sr-only">Aktionen</span></th></tr></thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.id}>
                  <td title={fmtDateTime(s.created_at)}>{fmtRelative(s.started_at ?? s.created_at)}</td>
                  <td>{s.display_name || s.username}<div className="body-s muted mono">{s.client_ip}</div></td>
                  <td className="mono"><strong>{s.hostname}</strong><div className="body-s muted">{s.target_ip}:{s.port}</div>{showSite ? <div className="body-s muted">{s.site_name}</div> : null}</td>
                  <td className="mono">{s.login_domain ? `${s.login_domain}\\` : ''}{s.login_user}</td>
                  <td>{s.vault_name}</td>
                  <td>{dur(s.started_at, s.ended_at)}{s.rec_bytes ? <div className="body-s muted">{mb(s.rec_bytes)}</div> : null}</td>
                  <td><span className={`chip status ${STATE[s.status].tone}`}>{STATE[s.status].label}</span>{s.end_reason ? <div className="body-s muted">{s.end_reason}</div> : null}</td>
                  <td><div className="row end nowrap">
                    {s.rec_chunks ? <button className="btn text" onClick={() => setPlay(s)}><Icon name="player_play" size={18} /> Abspielen</button> : null}
                    {s.status === 'active' && canEdit(s.site_id) ? <button className="btn text danger-text" onClick={() => void kill(s)}><Icon name="player_stop" size={18} /> Beenden</button> : null}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {play ? <Player id={play.id} title={`Aufzeichnung: ${play.login_user}@${play.hostname} (${play.display_name || play.username})`} onClose={() => setPlay(null)} /> : null}
    </>
  );
}

/* ---------------------------------------------------------------- Startseite „RDP“ (eigener Menüpunkt für Admins) */
export function RdpStart() {
  const mine = useConnectable();
  const { canEdit } = useSites('server');
  const hosts = useApi(() => api.get<HostItem[]>('/api/hosts'), []);
  const sessions = useApi(() => api.get<RdpSession[]>('/api/rdp/sessions'), []);
  const status = useApi(() => api.get<RdpStatus>('/api/rdp/status'), []);
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [target, setTarget] = useState<HostItem | null>(null);
  // Rücksprung aus dem Vault (?verbinden=<Server>): Verbindungsdialog gleich wieder öffnen
  const [params, setParams] = useSearchParams();
  const reopen = params.get('verbinden');
  useEffect(() => {
    if (!reopen || !hosts.data) return;
    const h = hosts.data.find((x) => x.id === reopen && canEdit(x.site_id));
    if (h) setTarget(h);
    setParams((p) => { p.delete('verbinden'); return p; }, { replace: true });
  }, [reopen, hosts.data, setParams, canEdit]);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { searchRef.current?.focus(); }, []);
  const recent = useMemo(() => {
    const seen = new Set<string>();
    const out: { host: HostItem; when: string; login: string }[] = [];
    for (const s of sessions.data ?? []) {
      const h = hosts.data?.find((x) => x.id === s.host_id);
      if (!h || !mine(h) || seen.has(h.id)) continue;
      seen.add(h.id); out.push({ host: h, when: s.started_at ?? s.created_at, login: s.login_domain ? `${s.login_domain}\\${s.login_user}` : s.login_user });
      if (out.length >= 6) break;
    }
    return out;
  }, [sessions.data, hosts.data, mine]);
  const order = useHostOrder('rdp', hosts.data, rdpDefaultSort);
  const [arrange, setArrange] = useState(false);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return order.sorted
      .filter(mine)
      .filter((h) => all || t || isWin(h) || order.favs.has(h.id))
      .filter((h) => !t || [h.hostname, h.ip, h.os, h.purpose, h.environment, ...h.tags].some((v) => v?.toLowerCase().includes(t)));
  }, [order.sorted, order.favs, q, all, mine]);
  const favList = list.filter((h) => order.favs.has(h.id));
  const rest = list.filter((h) => !order.favs.has(h.id));
  const first = favList[0] ?? rest[0];
  const off = status.data && !status.data.enabled;
  const connectBtn = (h: HostItem) => (
    <button type="button" className="btn filled" disabled={!!off} onClick={() => setTarget(h)}><Icon name="desktop" size={20} /> Verbinden</button>
  );
  return (
    <>
      <PageHead title="RDP" sub="Windows-Server im Browser – Zugangsdaten aus dem Vault, Zertifikat geprüft, jede Sitzung wird verschlüsselt aufgezeichnet.">
        <Link className="btn outlined" to="/sicherheit/rdp-sitzungen"><Icon name="history" size={20} /> Alle Sitzungen</Link>
      </PageHead>
      <RemoteTabs />
      {off ? <div className="banner tone-warning"><Icon name="info" /><div>{OFF_TEXT}</div></div> : null}
      <SitePicker page="server" />
      <ErrorBanner error={hosts.error} />
      {recent.length ? (
        <section className="stack-s ssh-recent">
          <h2 className="title-m mb-0">Zuletzt verbunden</h2>
          <div className="ssh-recent-row">
            {recent.map((r) => (
              <button key={r.host.id} type="button" className="card outlined ssh-quick" disabled={!!off} onClick={() => setTarget(r.host)}>
                <Icon name="brand_windows" size={22} />
                <span className="stack-0"><span className="title-s mono">{r.login}@{r.host.hostname}</span><span className="body-s muted">{fmtRelative(r.when)}</span></span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
      <section className="stack-s">
        <div className="row wrap ssh-search">
          <h2 className="title-m mb-0 grow">{all ? 'Alle Server' : 'Windows-Server'}</h2>
          <label className="row body-m"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> auch andere Systeme</label>
          <div className="search ssh-q"><Icon name="search" />
            <input ref={searchRef} className="input" type="search" placeholder="Name, IP, System, Schlagwort …" aria-label="Server suchen" value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && first && !off) setTarget(first); }} /></div>
          <button type="button" className={`btn ${arrange ? 'filled' : 'outlined'}`} aria-pressed={arrange} onClick={() => setArrange((a) => !a)}>
            <Icon name={arrange ? 'check' : 'arrows_exchange'} size={20} /> {arrange ? 'Fertig' : 'Anordnen'}</button>
        </div>
        {arrange ? <ArrangeHint onReset={order.custom ? order.reset : undefined} /> : null}
        {hosts.loading && !hosts.data ? <ListSkeleton /> : null}
        {hosts.data && !list.length ? <EmptyState icon="server" title={q ? 'Kein Server gefunden' : 'Kein Windows-Server im Inventar'}>
          {!q ? <p className="muted">Als Windows gilt ein Server, wenn unter <em>Betriebssystem</em> „Windows“ steht. Oder „auch andere Systeme“ einschalten.</p> : null}</EmptyState> : null}
        {favList.length ? <h3 className="title-s mb-0 row host-group"><Icon name="star" size={18} /> Favoriten</h3> : null}
        <HostGrid hosts={favList} arrange={arrange} order={order} label="Favoriten" icon={(h) => (isWin(h) ? 'brand_windows' : 'server')}
          iconTone={(h) => (isWin(h) ? 'tone-secondary' : 'tone-primary')}>{connectBtn}</HostGrid>
        {favList.length && rest.length ? <h3 className="title-s mb-0 host-group">{all ? 'Weitere Server' : 'Weitere Windows-Server'}</h3> : null}
        <HostGrid hosts={rest} arrange={arrange} order={order} label="Server" icon={(h) => (isWin(h) ? 'brand_windows' : 'server')}
          iconTone={(h) => (isWin(h) ? 'tone-secondary' : 'tone-primary')}>{connectBtn}</HostGrid>
        <p className="body-s muted">Enter verbindet mit dem ersten Treffer. Fehlt ein Server, unter <Link to="/inventar">Server &amp; IPs</Link> anlegen.</p>
      </section>
      {target ? <RdpConnectDialog host={target} open onClose={() => setTarget(null)} /> : null}
    </>
  );
}

/* ---------------------------------------------------------------- Demo (ohne Gateway) */
/** Schematischer Windows-Desktop für Demo und Screenshots (kein echtes Bildmaterial). */
function paintDemoDesktop(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#0b3d6e'); g.addColorStop(1, '#1a6fb5');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(20,24,32,.92)'; ctx.fillRect(0, h - 44, w, 44);
  ctx.fillStyle = '#e8eef7'; ctx.font = '13px "Segoe UI", system-ui, sans-serif';
  const now = new Date(Date.now() + t);
  ctx.fillText(now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }), w - 64, h - 25);
  ctx.fillText(now.toLocaleDateString('de-DE'), w - 76, h - 9);
  [[18, '#4aa3ff'], [62, '#f3b23a'], [106, '#7bd88f'], [150, '#d0d6e2']].forEach(([x, c]) => { ctx.fillStyle = c as string; ctx.fillRect(x as number, h - 34, 26, 24); });
  // Fenster „Server-Manager“ (schematisch)
  const wx = Math.round(w * 0.12), wy = Math.round(h * 0.09), ww = Math.round(w * 0.72), wh = Math.round(h * 0.7);
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(wx + 6, wy + 8, ww, wh);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(wx, wy, ww, wh);
  ctx.fillStyle = '#f0f2f5'; ctx.fillRect(wx, wy, ww, 34);
  ctx.fillStyle = '#1b1f27'; ctx.font = '600 14px "Segoe UI", system-ui, sans-serif'; ctx.fillText('Server-Manager • Dashboard', wx + 14, wy + 22);
  ctx.fillStyle = '#2b579a'; ctx.fillRect(wx, wy + 34, 180, wh - 34);
  ctx.fillStyle = '#ffffff'; ctx.font = '13px "Segoe UI", system-ui, sans-serif';
  ['Dashboard', 'Lokaler Server', 'Alle Server', 'Datei-/Speicherdienste', 'IIS', 'DNS'].forEach((s, i) => ctx.fillText(s, wx + 16, wy + 64 + i * 30));
  ctx.fillStyle = '#1b1f27'; ctx.font = '600 20px "Segoe UI", system-ui, sans-serif'; ctx.fillText('Willkommen beim Server-Manager', wx + 210, wy + 76);
  const tiles = ['Lokaler Server', 'Alle Server', 'IIS', 'DNS'];
  tiles.forEach((s, i) => {
    const x = wx + 210 + (i % 2) * Math.round((ww - 240) / 2), y = wy + 110 + Math.floor(i / 2) * 130;
    ctx.fillStyle = '#f6f8fb'; ctx.fillRect(x, y, Math.round((ww - 260) / 2), 112);
    ctx.fillStyle = i === 2 && Math.floor(t / 1000) % 2 ? '#c42b1c' : '#2b579a'; ctx.fillRect(x, y, 6, 112);
    ctx.fillStyle = '#1b1f27'; ctx.font = '600 15px "Segoe UI", system-ui, sans-serif'; ctx.fillText(s, x + 18, y + 28);
    ctx.fillStyle = '#5c6370'; ctx.font = '13px "Segoe UI", system-ui, sans-serif';
    ['Verwaltbarkeit', 'Ereignisse', 'Dienste', 'Leistung'].forEach((r, k) => ctx.fillText(r, x + 18, y + 50 + k * 16));
  });
}

function runDemo(el: HTMLDivElement, setPhase: (p: Phase) => void, setMsg: (m: string) => void, setSince: (n: number) => void,
  setInfo: (i: { idle_s: number; max_s: number; recording: boolean; clipboard: string }) => void): () => void {
  setInfo({ idle_s: 900, max_s: 28800, recording: true, clipboard: 'both' });
  const c = document.createElement('canvas');
  c.className = 'rdp-display rdp-demo';
  el.appendChild(c);
  c.width = 1600; c.height = 900;
  const draw = () => paintDemoDesktop(c.getContext('2d')!, 1600, 900, 0);
  const t1 = window.setTimeout(() => { setPhase('ready'); setSince(Date.now() - 754_000); setMsg(''); draw(); }, 400);
  const t2 = window.setInterval(draw, 1000);
  return () => { window.clearTimeout(t1); window.clearInterval(t2); c.remove(); };
}

/** Kleine Guacamole-Aufzeichnung für die Demo (ein Bild, zwei Sekunden). */
function demoRecording(): string {
  const enc = (...a: (string | number)[]) => a.map((x) => { const s = String(x); return `${[...s].length}.${s}`; }).join(',') + ';';
  const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
  paintDemoDesktop(c.getContext('2d')!, 1280, 720, 0);
  const png = c.toDataURL('image/png').split(',')[1]!;
  let out = enc('size', 0, 1280, 720) + enc('img', 1, 14, 0, 'image/png', 0, 0);
  for (let i = 0; i < png.length; i += 6000) out += enc('blob', 1, png.slice(i, i + 6000));
  out += enc('end', 1) + enc('sync', 1000) + enc('sync', 3000);
  return out;
}
