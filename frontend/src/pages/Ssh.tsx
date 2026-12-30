/**
 * Web-SSH: Verbinden (Schlüssel aus dem Vault), Terminal (xterm.js über WebSocket zum Gateway),
 * Liste der Sitzungen mit Abspielen der Aufzeichnung.
 */
import '@xterm/xterm/css/xterm.css';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, DEMO } from '../api/client';
import type { HostItem, SshHostKey, SshKey, SshRecording, SshSession } from '../api/types';
import { Icon } from '../components/Icon';
import { RemoteTabs } from '../components/RemoteAccess';
import { TermWindow, type TermWindowState } from '../components/TermWindow';
import { SitePicker, useSites } from '../components/sites';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDateTime, fmtRelative } from '../util/format';
import { isVaultLocked } from './VaultLock';
import { vaultUnlockPath } from '../util/vaultReturn';
import { ArrangeHint, HostGrid, useConnectable, useHostOrder } from './HostOrder';
import { compileSteps, useSnippetUi } from './SshSnippets';
import { agentSetupSteps, clearAgentToken, peekAgentToken, TOKEN_PROMPT } from '../util/agentSetup';
import { autoValues, fillVars, placeholders } from '../util/snippetVars';
import { fontById, loadTermFont, schemeById, TERM_FONT_MAX, TERM_CURSORS, TERM_FONT_MIN, TERM_FONTS, TERM_SCHEMES, useTermPrefs, type TermCursor } from './sshThemes';
import { paintTerminal } from './termPaint';
import { termTheme, tokenColors } from './termChrome';
import { useDetailTitle } from '../util/pageTitle';

interface TermState { id: string; ticket: string; hostname: string; ip: string; login: string; hostId?: string; setup?: 'agent' }

/* ---------------------------------------------------------------- Verbinden */
/** agent: danach Patch-Agent einrichten (aus Patch-Stand → „Per SSH einrichten“) */
export function SshConnectDialog({ host, open, onClose, agent = false }: { host: HostItem; open: boolean; onClose: () => void; agent?: boolean }) {
  const nav = useNavigate();
  const snack = useSnackbar();
  const keys = useApi(() => (open ? api.get<SshKey[]>('/api/ssh/keys') : Promise.resolve([] as SshKey[])), [open]);
  const hostKeys = useApi(() => (open ? api.get<SshHostKey[]>(`/api/ssh/hostkeys/${host.id}`) : Promise.resolve([] as SshHostKey[])), [open, host.id]);
  const [keyId, setKeyId] = useState('');
  const [login, setLogin] = useState('');
  const [port, setPort] = useState(22);
  const { busy, error, save, setError } = useSaver();
  const sorted = useMemo(() => [...(keys.data ?? [])].sort((a, b) => Number(b.host_id === host.id) - Number(a.host_id === host.id)), [keys.data, host.id]);
  useEffect(() => {
    if (!open) return;
    setError(null); setPort(22);
    const k = sorted[0];
    setKeyId(k?.id ?? ''); setLogin(k?.username || 'root');
  }, [open, sorted, setError]);
  const locked = isVaultLocked(keys.error);

  const connect = () => save(async () => {
    const t = document.querySelector('.content');
    const cols = Math.max(80, Math.min(240, Math.floor(((t?.clientWidth ?? 1100) - 40) / 8.4)));
    const r = await api.post<{ id: string; ticket: string }>('/api/ssh/sessions', { host_id: host.id, vault_id: keyId, login_user: login.trim(), port, cols, rows: 34 });
    onClose();
    nav('/ssh/terminal', { state: { id: r.id, ticket: r.ticket, hostname: host.hostname, ip: host.ip, login: login.trim(), hostId: host.id, ...(agent ? { setup: 'agent' as const } : {}) } satisfies TermState });
  }, 'Verbindung wird aufgebaut');

  const resetKeys = async () => {
    if (!window.confirm(`Gespeicherte Host-Schlüssel von ${host.hostname} vergessen? Nur nach einer Neuinstallation – sonst könnte ein Angriff vorliegen.`)) return;
    try { await api.del(`/api/ssh/hostkeys/${host.id}`); snack('Host-Schlüssel zurückgesetzt'); hostKeys.reload(); } catch (e) { setError(e); }
  };

  return (
    <Dialog open={open} title={agent ? `Patch-Agent per SSH einrichten: ${host.hostname}` : `SSH-Terminal: ${host.hostname}`} onClose={onClose}
      actions={<>
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || locked || !keyId || !/^[a-z_][a-z0-9_.-]{0,31}$/.test(login.trim())} onClick={() => void connect()}>
          <Icon name="terminal" size={20} /> Verbinden</button>
      </>}>
      {locked ? (
        <div className="banner tone-warning"><Icon name="lock" /><div>Der Vault ist gesperrt. Die SSH-Schlüssel liegen im Vault – bitte zuerst <Link to={vaultUnlockPath(`/ssh?verbinden=${encodeURIComponent(host.id)}${agent ? '&agent=1' : ''}`)}>im Vault mit dem TOTP-Code entsperren</Link> – danach geht es automatisch hierher zurück.</div></div>
      ) : <ErrorBanner error={keys.error ?? error} />}
      {agent ? (
        <div className="banner tone-info"><Icon name="download" /><div>Nach dem Verbinden richtet die Werkbank den <strong>Patch-Agent</strong> ein: Befehle werden vorbereitet,
          das Token tippt sie unsichtbar ein. Das Konto braucht <code>sudo</code>.</div></div>
      ) : null}
      <div className="form-grid two">
        <div className="field span-2"><label htmlFor="ssh-key">SSH-Schlüssel aus dem Vault</label>
          <select id="ssh-key" className="select" value={keyId} onChange={(e) => { setKeyId(e.target.value); const k = sorted.find((x) => x.id === e.target.value); if (k?.username) setLogin(k.username); }}>
            {!sorted.length ? <option value="">– kein eigener SSH-Schlüssel im Vault –</option> : null}
            {sorted.map((k) => <option key={k.id} value={k.id}>{k.name}{k.host_name ? ` (${k.host_name})` : ''}</option>)}
          </select></div>
        <div className="field"><label htmlFor="ssh-user">Benutzer auf dem Server</label>
          <input id="ssh-user" className="input mono" value={login} onChange={(e) => setLogin(e.target.value)} autoCapitalize="off" spellCheck={false} /></div>
        <div className="field"><label htmlFor="ssh-port">Port</label>
          <input id="ssh-port" className="input" type="number" min={1} max={65535} value={port} onChange={(e) => setPort(Number(e.target.value) || 22)} /></div>
      </div>
      <div className="card filled stack ssh-facts">
        <div className="row"><Icon name="fingerprint" size={20} /><strong>Host-Schlüssel</strong></div>
        {(hostKeys.data ?? []).length === 0
          ? <span className="body-s muted">Noch keiner gespeichert – beim ersten Verbinden zeigt die Werkbank den Fingerabdruck zur Bestätigung (vorher z. B. mit <code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code> auf dem Server vergleichen).</span>
          : (hostKeys.data ?? []).map((k) => <div key={k.key_type} className="body-s"><span className="mono">{k.key_type} {k.fingerprint}</span><span className="muted"> · bestätigt von {k.accepted_by}, {fmtDateTime(k.accepted_at)}</span></div>)}
        {(hostKeys.data ?? []).length ? <div><button className="btn text" onClick={() => void resetKeys()}><Icon name="refresh" size={18} /> Zurücksetzen (nach Neuinstallation)</button></div> : null}
      </div>
      <p className="body-s muted mt-0"><Icon name="video" size={16} /> Die Sitzung wird aufgezeichnet (nur Bildschirmausgabe, keine Tastatureingaben) und im Protokoll vermerkt. Der private Schlüssel verlässt den Server nicht. Zur Auswahl stehen nur Schlüssel, die du selbst hochgeladen hast.</p>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Terminal */
/**
 * CSP ohne 'unsafe-inline': xterm.js legt eigene <style>-Elemente an (Farben, Zeichenmaße), die der Browser
 * bei style-src 'self' verwirft. Wir spiegeln deren Inhalt in ein Constructable Stylesheet
 * (CSSOM, von style-src nicht betroffen) – so bleibt die strenge CSP für die ganze Werkbank bestehen.
 */
function mirrorXtermStyles(root: HTMLElement): () => void {
  if (!('adoptedStyleSheets' in document) || typeof CSSStyleSheet === 'undefined') return () => undefined;
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  let applied = '';
  const sync = () => {
    const css = [...root.querySelectorAll('style')].map((el) => el.textContent ?? '').join('\n');
    // Der Beobachter meldet jede neue Ausgabezeile: nur bei geänderten Regeln setzen, sonst rechnet der Browser jedes Mal alle Stile neu
    if (css === applied) return;
    applied = css;
    try { sheet.replaceSync(css); } catch { /* ungültiges CSS ignorieren */ }
  };
  const mo = new MutationObserver(sync);
  mo.observe(root, { subtree: true, childList: true, characterData: true });
  sync();
  return () => { mo.disconnect(); document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== sheet); };
}

export function useXterm(ref: React.RefObject<HTMLDivElement | null>, opts: { readOnly?: boolean; cols?: number; rows?: number }) {
  const [prefs] = useTermPrefs();
  const [term, setTerm] = useState<{ t: Terminal; fit: FitAddon } | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const t = new Terminal({
      cursorBlink: !opts.readOnly, drawBoldTextInBrightColors: false, disableStdin: !!opts.readOnly, fontFamily: fontById(prefs.font).family,
      fontSize: prefs.fontSize, lineHeight: 1.25, scrollback: 5000, theme: termTheme(schemeById(prefs.scheme)), cursorStyle: prefs.cursor, cursorWidth: 2, cols: opts.cols ?? 120, rows: opts.rows ?? 32,
      allowProposedApi: true /* registerDecoration, siehe termPaint.ts */, convertEol: false,
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    const unmirror = mirrorXtermStyles(ref.current);
    t.open(ref.current);
    if (!opts.readOnly) { try { fit.fit(); } catch { /* unsichtbar */ } }
    // Größe des Kastens ändert sich auch ohne Fenster-Resize (Darstellung, Schnellbefehle) → neu einpassen
    let raf = 0;
    const ro = opts.readOnly || typeof ResizeObserver === 'undefined' ? null
      : new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { try { fit.fit(); } catch { /* unsichtbar */ } }); });
    ro?.observe(ref.current);
    setTerm({ t, fit });
    return () => { ro?.disconnect(); cancelAnimationFrame(raf); t.dispose(); unmirror(); setTerm(null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Farbschema und Schriftgröße live übernehmen; Terminal neu einpassen (Server erhält die neue Größe über onResize)
  useEffect(() => {
    if (!term) return;
    term.t.options.theme = termTheme(schemeById(prefs.scheme));
    term.t.options.cursorStyle = prefs.cursor;
    // Schrift erst laden, dann setzen: xterm misst die Zeichenbreite beim Setzen (kurz umschalten erzwingt neues Messen)
    let alive = true;
    const font = fontById(prefs.font);
    void loadTermFont(font, prefs.fontSize).then(() => {
      if (!alive) return;
      term.t.options.fontFamily = 'monospace';
      term.t.options.fontFamily = font.family;
      term.t.options.fontSize = prefs.fontSize;
      if (!opts.readOnly) { try { term.fit.fit(); } catch { /* unsichtbar */ } }
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.scheme, prefs.fontSize, prefs.font, prefs.cursor, term]);
  useEffect(() => {
    if (!term || !prefs.color) return;
    const colors = tokenColors(schemeById(prefs.scheme));
    const p = paintTerminal(term.t, colors);
    return () => p.dispose();
  }, [term, prefs.color, prefs.scheme]);
  return term;
}

/** Darstellung: Farbschema und Schriftgröße (je Person gespeichert) */
function TermAppearance({ onClose }: { onClose: () => void }) {
  const [prefs, set] = useTermPrefs();
  return (
    <div className="ssh-appearance" role="group" aria-label="Darstellung des Terminals">
      <div className="row between">
        <div className="title-s">Darstellung</div>
        <div className="row ssh-font">
          <label className="body-s muted" htmlFor="ssh-font">Schriftart</label>
          <select id="ssh-font" className="select ssh-font-select" value={prefs.font} onChange={(e) => set({ font: e.target.value })}>
            {TERM_FONTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <span className="body-s muted">Größe</span>
          <button className="btn tonal" disabled={prefs.fontSize <= TERM_FONT_MIN} onClick={() => set({ fontSize: prefs.fontSize - 1 })} aria-label="Schrift kleiner">A−</button>
          <span className="mono body-m" aria-live="polite">{prefs.fontSize} px</span>
          <button className="btn tonal" disabled={prefs.fontSize >= TERM_FONT_MAX} onClick={() => set({ fontSize: prefs.fontSize + 1 })} aria-label="Schrift größer">A+</button>
          <label className="body-s muted" htmlFor="ssh-cursor">Cursor</label>
          <select id="ssh-cursor" className="select ssh-cursor-select" value={prefs.cursor} onChange={(e) => set({ cursor: e.target.value as TermCursor })}>
            {TERM_CURSORS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <label className="checkbox body-s" title="Prompt, Befehle, Fehler, IP-Adressen und mehr einfärben, wo der Server selbst keine Farben schickt">
            <input type="checkbox" className="switch" checked={prefs.color} onChange={(e) => set({ color: e.target.checked })} /> Ausgabe einfärben</label>
          <button className="btn text" onClick={onClose}>Fertig</button>
        </div>
      </div>
      <div className="ssh-schemes" role="radiogroup" aria-label="Farbschema">
        {TERM_SCHEMES.map((sc) => (
          <button key={sc.id} role="radio" aria-checked={prefs.scheme === sc.id} className={`ssh-scheme${prefs.scheme === sc.id ? ' selected' : ''}`}
            onClick={() => set({ scheme: sc.id })} title={sc.label}>
            <SchemePreview id={sc.id} />
            <span className="body-s">{sc.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Kleine Vorschau: Hintergrund, Prompt und Farben (per CSSOM gesetzt, CSP-konform) */
function SchemePreview({ id }: { id: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const th = schemeById(id).theme;
    el.style.background = th.background ?? '';
    el.style.color = th.foreground ?? '';
    const dots = el.querySelectorAll<HTMLElement>('i');
    [th.red, th.green, th.yellow, th.blue, th.magenta, th.cyan].forEach((c, i) => { if (dots[i]) dots[i]!.style.background = c ?? th.foreground ?? ''; });
    const pr = el.querySelector<HTMLElement>('b'); if (pr) pr.style.color = th.green ?? th.foreground ?? '';
  }, [id]);
  return <span ref={ref} className="ssh-scheme-preview mono" aria-hidden="true"><span><b>root@srv</b>:~$ ls</span><span className="dots"><i /><i /><i /><i /><i /><i /></span></span>;
}

type Phase = 'connecting' | 'hostkey' | 'ready' | 'closed' | 'error';
const WIN_STATE: Record<Phase, TermWindowState> = { connecting: 'busy', hostkey: 'busy', ready: 'live', closed: 'off', error: 'error' };
const mmss = (s: number) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
};

export function SshTerminalPage() {
  const loc = useLocation();
  const nav = useNavigate();
  const st = loc.state as TermState | null;
  useDetailTitle(st ? `SSH ${st.hostname}` : undefined);
  const box = useRef<HTMLDivElement>(null);
  const term = useXterm(box, {});
  const ws = useRef<WebSocket | null>(null);
  const [phase, setPhase] = useState<Phase>('connecting');
  const [msg, setMsg] = useState('Verbindung wird aufgebaut …');
  const [hostkey, setHostkey] = useState<{ type: string; fp: string } | null>(null);
  const [info, setInfo] = useState<{ idle_s: number; max_s: number } | null>(null);
  const [since, setSince] = useState<number | null>(null);
  const [, tick] = useState(0);
  const [look, setLook] = useState(false);
  const snippets = useSnippetUi({ hostId: st?.hostId, hostname: st?.hostname ?? '', ready: phase === 'ready', onSend: (d) => { term?.t.input(d, true); term?.t.focus(); } });

  // Patch-Agent per SSH einrichten: nach dem Verbinden fragen, dann Befehle senden und das Token erst bei der unsichtbaren Frage eintippen
  const [agentAsk, setAgentAsk] = useState<{ selfSigned: boolean; chain: boolean } | null>(null);
  const agentStarted = useRef(false);
  const tokenWatch = useRef<{ dispose: () => void } | null>(null);
  useEffect(() => () => tokenWatch.current?.dispose(), []);
  useEffect(() => {
    if (phase !== 'ready' || st?.setup !== 'agent' || agentStarted.current) return;
    agentStarted.current = true;
    void api.get<{ active: { selfSigned?: boolean } | null; caChain?: { sha256: string } | null }>('/api/patches/tls')
      .then((x) => setAgentAsk({ selfSigned: !!x.active?.selfSigned, chain: !!x.caChain }), () => setAgentAsk({ selfSigned: false, chain: false }));
  }, [phase, st?.setup]);
  const runAgentSetup = async (trust: boolean, selfSigned: boolean) => {
    if (!term) return;
    setAgentAsk(null);
    const steps = agentSetupSteps(trust, selfSigned);
    const vals = await autoValues(placeholders(steps.map((s) => s.cmd)));
    const line = compileSteps(steps.map((s) => ({ ...s, cmd: fillVars(s.cmd, vals) })), 'and');
    const token = peekAgentToken(st?.hostId);
    const { t } = term;
    if (token) {
      tokenWatch.current?.dispose();
      const timer = window.setTimeout(() => tokenWatch.current?.dispose(), 15 * 60_000);
      const w = t.onWriteParsed(() => {
        const b = t.buffer.active;
        if (!(b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? '').includes(TOKEN_PROMPT)) return;
        tokenWatch.current?.dispose();
        t.input(token + '\r', true);
        clearAgentToken();
      });
      tokenWatch.current = { dispose: () => { w.dispose(); window.clearTimeout(timer); tokenWatch.current = null; } };
    }
    t.input(line + '\r', true);
    t.focus();
  };

  useEffect(() => { const t = window.setInterval(() => tick((x) => x + 1), 1000); return () => window.clearInterval(t); }, []);

  const sendJson = useCallback((m: unknown) => { if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m)); }, []);

  useEffect(() => {
    if (!term || !st) return;
    const { t, fit } = term;
    // Nach Neuladen/Zurück: Ticket nicht erneut verwenden
    window.history.replaceState({}, '');
    if (DEMO) { runDemo(t, setPhase, setMsg, setHostkey, setSince, setInfo, st); return; }
    const sock = new WebSocket(`${window.location.origin.replace(/^http/, 'ws')}/ssh/ws`);
    ws.current = sock;
    sock.onopen = () => { fit.fit(); sock.send(JSON.stringify({ t: 'auth', ticket: st.ticket, cols: t.cols, rows: t.rows })); };
    sock.onmessage = (ev) => {
      let m: Record<string, unknown>;
      try { m = JSON.parse(String(ev.data)) as Record<string, unknown>; } catch { return; }
      switch (m['t']) {
        case 'out': t.write(String(m['d'])); break;
        case 'info': setInfo({ idle_s: Number(m['idle_s']), max_s: Number(m['max_s']) }); break;
        case 'status':
          if (m['s'] === 'ready') { setPhase('ready'); setSince(Date.now()); setMsg(''); fit.fit(); sock.send(JSON.stringify({ t: 'resize', cols: t.cols, rows: t.rows })); t.focus(); }
          else setMsg(m['s'] === 'connecting' ? `Verbinde mit ${st.hostname} …` : 'Ticket wird geprüft …');
          break;
        case 'hostkey': setHostkey({ type: String(m['type']), fp: String(m['fp']) }); setPhase('hostkey'); break;
        case 'hostkey-mismatch':
          setPhase('error');
          setMsg(`Achtung: Der Host-Schlüssel von ${st.hostname} hat sich geändert (${String(m['type'])} ${String(m['fp'])}, erwartet ${String(m['expected'])}). Verbindung abgebrochen – Admins wurden benachrichtigt.`);
          break;
        case 'error': setPhase('error'); setMsg(String(m['msg'] ?? 'Fehler')); break;
        case 'closed': setPhase((p) => (p === 'error' ? p : 'closed')); setMsg((x) => x || String(m['reason'] ?? 'Verbindung beendet')); break;
      }
    };
    sock.onclose = () => { setPhase((p) => (p === 'error' ? p : 'closed')); setMsg((x) => x || 'Verbindung beendet'); };
    const d1 = t.onData((d) => { if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ t: 'in', d })); });
    const onResize = () => { try { fit.fit(); } catch { /* egal */ } };
    const d2 = t.onResize(({ cols, rows }) => { if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ t: 'resize', cols, rows })); });
    window.addEventListener('resize', onResize);
    return () => { d1.dispose(); d2.dispose(); window.removeEventListener('resize', onResize); sock.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term]);

  const answer = (ok: boolean) => { setHostkey(null); setPhase(ok ? 'connecting' : 'closed'); if (DEMO) { demoAnswer?.(ok); return; } sendJson({ t: 'hostkey', accept: ok }); };
  const elapsed = since ? Math.floor((Date.now() - since) / 1000) : 0;

  if (!st) {
    return (
      <EmptyState icon="terminal" title="Keine aktive SSH-Sitzung">
        <p className="muted">Ein Terminal öffnen Sie über <Link to="/inventar">Server & IPs</Link> → Server → <em>SSH-Terminal</em>. Nach dem Neuladen der Seite muss neu verbunden werden.</p>
      </EmptyState>
    );
  }
  return (
    <div className="ssh-page">
      <TermWindow state={WIN_STATE[phase]} label={`SSH-Terminal ${st.login}@${st.hostname}`}>
        <header className="term-head">
          <span className="term-badge"><Icon name="terminal" size={22} /></span>
          <div className="term-id">
            <div className="term-title mono"><span className="term-user">{st.login}@</span>{st.hostname}</div>
            <div className="term-sub mono">{st.ip}</div>
          </div>
          <span className="term-state" title={phase === 'ready' ? 'Verbunden seit' : undefined}><span className="term-dot" />
            {phase === 'ready' ? <>Verbunden <span className="term-time">{mmss(elapsed)}</span></> : phase === 'hostkey' ? 'Fingerabdruck prüfen' : phase === 'connecting' ? 'Verbinde …' : phase === 'error' ? 'Fehler' : 'Getrennt'}</span>
          {phase === 'closed' || phase === 'error' ? null : <span className="term-rec" title="Bildschirmausgabe wird verschlüsselt aufgezeichnet"><span className="rec-dot" /> Aufzeichnung</span>}
          <div className="term-actions">
            <button className={`btn tonal${look ? ' on' : ''}`} aria-expanded={look} onClick={() => setLook((x) => !x)} title="Farbschema und Schriftgröße"><Icon name="palette" size={18} /> Darstellung</button>
            {phase === 'ready' || phase === 'connecting' || phase === 'hostkey'
              ? <button className="btn tonal term-end" onClick={() => { ws.current?.close(); setPhase('closed'); setMsg('Von dir getrennt. Die Ausgabe bleibt bis zum Verlassen der Seite sichtbar.'); }}><Icon name="plug_off" size={18} /> Trennen</button>
              : <button className="btn filled" onClick={() => nav(-1)}><Icon name="back" size={18} /> Zurück</button>}
          </div>
        </header>
        {snippets.bar}
        {look ? <TermAppearance onClose={() => { setLook(false); term?.t.focus(); }} /> : null}
        {phase === 'error' || phase === 'closed' ? (
          <div className="term-note" role="status"><Icon name={phase === 'error' ? 'warning' : 'plug_off'} size={20} /><div>{msg || 'Verbindung beendet.'}</div></div>
        ) : null}
        <div className="ssh-main">
          <div className="ssh-term" ref={box} />
          {snippets.panel}
          {hostkey ? (
            <div className="ssh-overlay" role="dialog" aria-modal="true" aria-labelledby="hk-title">
              <div className="card stack">
                <h2 id="hk-title" className="title-l mt-0 mb-0 term-key-title"><span className="term-badge"><Icon name="fingerprint" size={22} /></span> Unbekannter Server-Schlüssel</h2>
                <p className="body-m mt-0">Die Werkbank kennt den Host-Schlüssel von <strong>{st.hostname}</strong> noch nicht. Bitte den Fingerabdruck mit dem Server vergleichen
                  (<code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code>). Nach dem Bestätigen gilt er fest; spätere Abweichungen brechen ab.</p>
                <div className="code-out mono">{hostkey.type}<br />{hostkey.fp}</div>
                <div className="row end">
                  <button className="btn text" onClick={() => answer(false)}>Ablehnen</button>
                  <button className="btn filled" onClick={() => answer(true)}><Icon name="check" size={18} /> Fingerabdruck stimmt</button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
        <footer className="term-foot">
          {phase === 'connecting' ? <span>{msg}</span> : null}
          {info ? <span><Icon name="hourglass" size={14} /> Leerlauf-Abbruch nach {Math.round(info.idle_s / 60)} min</span> : null}
          {info ? <span className="wide">höchstens {Math.round(info.max_s / 3600)} h je Sitzung</span> : null}
          {term ? <span className="mono wide term-size" title="Spalten × Zeilen">{term.t.cols} × {term.t.rows}</span> : null}
        </footer>
      </TermWindow>
      {snippets.dialogs}
      {agentAsk && st ? <AgentSetupDialog hostname={st.hostname} selfSigned={agentAsk.selfSigned} chain={agentAsk.chain} hasToken={!!peekAgentToken(st.hostId)}
        onClose={() => setAgentAsk(null)} onRun={(trust) => void runAgentSetup(trust, agentAsk.selfSigned)} /> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- Sitzungen + Aufzeichnung */
function Player({ id, onClose }: { id: string; onClose: () => void }) {
  const loc = useLocation();
  const box = useRef<HTMLDivElement>(null);
  const { data, error } = useApi(() => api.get<SshRecording>(`/api/ssh/sessions/${id}/recording`), [id]);
  const term = useXterm(box, { readOnly: true, cols: data?.cols ?? 120, rows: data?.rows ?? 32 });
  const [speed, setSpeed] = useState(2);
  const [playing, setPlaying] = useState(true);
  const [pos, setPos] = useState(0);
  const state = useRef({ i: 0, t: 0 });
  const duration = data?.events.length ? data.events[data.events.length - 1]![0] : 0;

  useEffect(() => {
    if (!term || !data || !playing) return;
    let alive = true;
    let last = performance.now();
    const step = () => {
      if (!alive) return;
      const now = performance.now();
      // lange Pausen (> 2 s) abkürzen
      const next = data.events[state.current.i];
      const dt = ((now - last) / 1000) * speed;
      last = now;
      state.current.t += next && next[0] - state.current.t > 2 ? next[0] - state.current.t : dt;
      while (state.current.i < data.events.length && data.events[state.current.i]![0] <= state.current.t) {
        const [, type, d] = data.events[state.current.i]!;
        if (type === 'o') term.t.write(d);
        else if (type === 'r') { const [c, r] = d.split('x').map(Number); if (c && r) term.t.resize(c, r); }
        state.current.i++;
      }
      setPos(Math.min(state.current.t, duration));
      if (state.current.i >= data.events.length) { setPlaying(false); return; }
      window.setTimeout(step, 30);
    };
    step();
    return () => { alive = false; };
  }, [term, data, playing, speed, duration]);

  const restart = () => { term?.t.reset(); state.current = { i: 0, t: 0 }; setPos(0); setPlaying(true); };
  return (
    <Dialog open title={data ? `Aufzeichnung: ${data.login_user}@${data.hostname} (${data.username})` : 'Aufzeichnung'} onClose={onClose} wide
      actions={<button className="btn text" onClick={onClose}>Schließen</button>}>
      {isVaultLocked(error) ? <div className="banner tone-warning"><Icon name="lock" /><div>Aufzeichnungen sind wie Vault-Inhalte geschützt – bitte <Link to={vaultUnlockPath(loc.pathname + loc.search)}>den Vault entsperren</Link>.</div></div> : <ErrorBanner error={error} />}
      <TermWindow state={playing ? 'live' : 'off'} className="player" label="Aufzeichnung">
        <div className="ssh-term player" ref={box} />
        <div className="term-player">
          <button className="icon-btn" aria-label={playing ? 'Pause' : 'Abspielen'} onClick={() => (state.current.i >= (data?.events.length ?? 0) ? restart() : setPlaying((p) => !p))}><Icon name={playing ? 'player_pause' : 'player_play'} /></button>
          <button className="icon-btn" aria-label="Von vorn" onClick={restart}><Icon name="refresh" /></button>
          <div className="grow ssh-progress" role="progressbar" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(pos)}>
            <svg viewBox="0 0 100 4" preserveAspectRatio="none" className="ssh-progress-svg"><rect x="0" y="0" width="100" height="4" rx="2" className="track" /><rect x="0" y="0" width={duration ? (100 * pos) / duration : 0} height="4" rx="2" className="fill" /></svg>
          </div>
          <span className="body-s mono">{Math.floor(pos / 60)}:{String(Math.floor(pos % 60)).padStart(2, '0')} / {Math.floor(duration / 60)}:{String(Math.floor(duration % 60)).padStart(2, '0')}</span>
          <select className="select ssh-speed" aria-label="Geschwindigkeit" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
            {[1, 2, 4, 8].map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
        </div>
      </TermWindow>
      <p className="body-s muted mt-0">Nur Bildschirmausgabe; Tastatureingaben (z. B. Kennwörter) werden nicht aufgezeichnet. Das Ansehen steht im Protokoll.</p>
    </Dialog>
  );
}

const SSH_STATE: Record<SshSession['status'], { label: string; tone: string }> = {
  pending: { label: 'wartet', tone: 'tone-neutral' }, active: { label: 'aktiv', tone: 'tone-success' }, ended: { label: 'beendet', tone: 'tone-neutral' },
  failed: { label: 'fehlgeschlagen', tone: 'tone-error' }, expired: { label: 'nicht eingelöst', tone: 'tone-neutral' },
};
const dur = (a: string | null, b: string | null) => {
  if (!a) return '–';
  const s = Math.max(0, Math.round(((b ? Date.parse(b) : Date.now()) - Date.parse(a)) / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};

export function SshSessions() {
  const { query, site, showSite, canEdit } = useSites('server');
  const { data, error, loading, reload } = useApi(() => api.get<SshSession[]>('/api/ssh/sessions', query), [site]);
  const status = useApi(() => api.get<{ enabled: boolean; idleMinutes: number; maxHours: number }>('/api/ssh/status'), []);
  const [play, setPlay] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const snack = useSnackbar();
  const kill = async (s: SshSession) => {
    if (!window.confirm(`Sitzung von ${s.display_name || s.username} auf ${s.hostname} beenden?`)) return;
    try { await api.post(`/api/ssh/sessions/${s.id}/terminate`); snack('Sitzung wird beendet'); reload(); } catch (e) { setErr(e); }
  };
  return (
    <>
      {status.data && !status.data.enabled ? <div className="banner tone-warning"><Icon name="info" /><div>Web-SSH ist aus: Es fehlt das Gateway-Token (<code>secrets/werkbank_sshgw_token</code>, siehe Installationsanleitung).</div></div> : null}
      {status.data?.enabled ? <p className="body-m muted mt-0">Terminal öffnen: Server anklicken → <em>SSH-Terminal</em>. Leerlauf-Abbruch nach {status.data.idleMinutes} min, höchstens {status.data.maxHours} h je Sitzung. Aufzeichnungen sind verschlüsselt.</p> : null}
      <ErrorBanner error={error ?? err} />
      {loading && !data ? <ListSkeleton /> : null}
      {data && !data.length ? <EmptyState icon="terminal" title="Noch keine SSH-Sitzungen" /> : null}
      {data?.length ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Beginn</th><th>Person</th><th>Server</th><th>Benutzer</th><th>Schlüssel</th><th>Dauer</th><th>Status</th><th><span className="sr-only">Aktionen</span></th></tr></thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.id}>
                  <td title={fmtDateTime(s.created_at)}>{fmtRelative(s.started_at ?? s.created_at)}</td>
                  <td>{s.display_name || s.username}<div className="body-s muted mono">{s.client_ip}</div></td>
                  <td className="mono"><strong>{s.hostname}</strong><div className="body-s muted">{s.target_ip}:{s.port}</div>{showSite ? <div className="body-s muted">{s.site_name}</div> : null}</td>
                  <td className="mono">{s.login_user}</td>
                  <td>{s.vault_name}</td>
                  <td>{dur(s.started_at, s.ended_at)}</td>
                  <td><span className={`chip status ${SSH_STATE[s.status].tone}`}>{SSH_STATE[s.status].label}</span>{s.end_reason ? <div className="body-s muted">{s.end_reason}</div> : null}</td>
                  <td className="row end">
                    {s.rec_chunks ? <button className="btn text" onClick={() => setPlay(s.id)}><Icon name="player_play" size={18} /> Abspielen</button> : null}
                    {s.status === 'active' && canEdit(s.site_id) ? <button className="btn text danger-text" onClick={() => void kill(s)}><Icon name="player_stop" size={18} /> Beenden</button> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {play ? <Player id={play} onClose={() => setPlay(null)} /> : null}
    </>
  );
}

/* ---------------------------------------------------------------- Patch-Agent per SSH einrichten */
function AgentSetupDialog({ hostname, selfSigned, chain, hasToken, onClose, onRun }: {
  hostname: string; selfSigned: boolean; chain: boolean; hasToken: boolean; onClose: () => void; onRun: (trust: boolean) => void;
}) {
  // CA-Kette: standardmäßig mit vertrauen (schadet nicht, falls der Server ihr schon vertraut; entfernt das alte selbstsignierte)
  const [trust, setTrust] = useState(selfSigned || chain);
  const loc = window.location;
  // Anzeige: Werkbank-Adresse gleich eingesetzt (der Fingerabdruck kommt beim Senden dazu)
  const shown = { WERKBANK_URL: loc.origin, WERKBANK_NAME: loc.hostname, WERKBANK_HOST: `${loc.hostname}:${loc.port || '443'}` };
  const steps = agentSetupSteps(trust, selfSigned).map((s) => ({ ...s, cmd: fillVars(s.cmd, shown) }));
  return (
    <Dialog open wide title={`Patch-Agent auf ${hostname} einrichten`} onClose={onClose}
      actions={<>
        <button className="btn text" onClick={onClose}>Nicht jetzt</button>
        <button className="btn filled" onClick={() => onRun(trust)}><Icon name="player_play" size={18} /> Einrichten</button>
      </>}>
      <p className="body-m mt-0">Die Werkbank schickt diese Befehle in die Sitzung (mit <code>&&</code> verbunden, beim ersten Fehler ist Schluss). Fragt <code>sudo</code> nach dem Kennwort, bitte im Terminal eingeben.</p>
      {hasToken
        ? <div className="banner tone-success"><Icon name="key" /><div>Das neue <strong>Agent-Token</strong> tippt die Werkbank ein, sobald der Server unsichtbar danach fragt. Es steht nicht im Befehl, nicht in der Shell-History und nicht in der Aufzeichnung.</div></div>
        : <div className="banner tone-warning"><Icon name="key" /><div>Kein Token mehr im Speicher (Seite neu geladen oder älter als 15 Minuten). Wenn der Server fragt, das Token aus <em>Patch-Stand → Token erneuern</em> einfügen.</div></div>}
      <label className="checkbox"><input type="checkbox" className="switch" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
        Zuerst dem Werkbank-Zertifikat vertrauen {selfSigned ? '(nötig: vorläufiges selbstsigniertes Zertifikat)'
          : chain ? '(CA-Kette der Werkbank aufnehmen, altes selbstsigniertes Zertifikat entfernen)' : '(keine CA-Kette ermittelbar)'}</label>
      <ol className="ssh-plan">{steps.map((s, i) => <li key={i}><code className="mono">{s.cmd}</code></li>)}</ol>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Startseite „SSH“ (eigener Menüpunkt für Admins) */
const isWin = (h: HostItem) => /windows/i.test(h.os);
const sshDefaultSort = (a: HostItem, b: HostItem) => Number(isWin(a)) - Number(isWin(b)) || a.hostname.localeCompare(b.hostname);
export function SshStart() {
  const mine = useConnectable();
  const { canEdit } = useSites('server');
  const hosts = useApi(() => api.get<HostItem[]>('/api/hosts'), []);
  const sessions = useApi(() => api.get<SshSession[]>('/api/ssh/sessions'), []);
  const status = useApi(() => api.get<{ enabled: boolean; idleMinutes: number; maxHours: number }>('/api/ssh/status'), []);
  const [q, setQ] = useState('');
  const [target, setTarget] = useState<HostItem | null>(null);
  // Rücksprung aus dem Vault (?verbinden=<Server>): Verbindungsdialog gleich wieder öffnen
  const [params, setParams] = useSearchParams();
  const reopen = params.get('verbinden');
  const [agentFor, setAgentFor] = useState<string | null>(null);
  useEffect(() => {
    if (!reopen || !hosts.data) return;
    const h = hosts.data.find((x) => x.id === reopen && canEdit(x.site_id));
    if (h) { setTarget(h); setAgentFor(params.get('agent') === '1' ? h.id : null); }
    setParams((p) => { p.delete('verbinden'); p.delete('agent'); return p; }, { replace: true });
  }, [reopen, hosts.data, setParams, params, canEdit]);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { searchRef.current?.focus(); }, []);
  const recent = useMemo(() => {
    const seen = new Set<string>();
    const out: { host: HostItem; when: string; login: string }[] = [];
    for (const s of sessions.data ?? []) {
      const h = hosts.data?.find((x) => x.id === s.host_id);
      if (!h || !mine(h) || seen.has(h.id)) continue;
      seen.add(h.id); out.push({ host: h, when: s.started_at ?? s.created_at, login: s.login_user });
      if (out.length >= 6) break;
    }
    return out;
  }, [sessions.data, hosts.data, mine]);
  const order = useHostOrder('ssh', hosts.data, sshDefaultSort);
  const [arrange, setArrange] = useState(false);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return order.sorted.filter((h) => mine(h) && (!t || [h.hostname, h.ip, h.os, h.purpose, h.environment, ...h.tags].some((v) => v?.toLowerCase().includes(t))));
  }, [order.sorted, q, mine]);
  const favList = list.filter((h) => order.favs.has(h.id));
  const rest = list.filter((h) => !order.favs.has(h.id));
  const first = favList[0] ?? rest[0];
  const off = status.data && !status.data.enabled;
  const connectBtn = (h: HostItem) => (
    <button type="button" className="btn filled" disabled={!!off} onClick={() => setTarget(h)}
      title={isWin(h) ? 'Nur wenn auf dem Windows-Server OpenSSH läuft' : undefined}><Icon name="terminal" size={20} /> Verbinden</button>
  );
  return (
    <>
      <PageHead title="SSH" sub="Terminal im Browser – Schlüssel aus dem Vault, jede Sitzung wird verschlüsselt aufgezeichnet." >
        <Link className="btn outlined" to="/ssh/schnellbefehle"><Icon name="bolt" size={20} /> Schnellbefehle</Link>
        <Link className="btn outlined" to="/ssh/mehrere"><Icon name="columns" size={20} /> Mehrere Server</Link>
        <Link className="btn outlined" to="/sicherheit/ssh-sitzungen"><Icon name="history" size={20} /> Alle Sitzungen</Link>
      </PageHead>
      <RemoteTabs />
      {off ? <div className="banner tone-warning"><Icon name="info" /><div>Web-SSH ist aus: Es fehlt das Gateway-Token (<code>secrets/werkbank_sshgw_token</code>, siehe Installationsanleitung).</div></div> : null}
      <SitePicker page="server" />
      <ErrorBanner error={hosts.error} />
      {recent.length ? (
        <section className="stack-s ssh-recent">
          <h2 className="title-m mb-0">Zuletzt verbunden</h2>
          <div className="ssh-recent-row">
            {recent.map((r) => (
              <button key={r.host.id} type="button" className="card outlined ssh-quick" disabled={!!off} onClick={() => setTarget(r.host)}>
                <Icon name="terminal" size={22} />
                <span className="stack-0"><span className="title-s mono">{r.login}@{r.host.hostname}</span><span className="body-s muted">{fmtRelative(r.when)}</span></span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
      <section className="stack-s">
        <div className="row wrap ssh-search">
          <h2 className="title-m mb-0 grow">Server</h2>
          <div className="search ssh-q"><Icon name="search" />
            <input ref={searchRef} className="input" type="search" placeholder="Name, IP, System, Schlagwort …" aria-label="Server suchen" value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && first && !off) setTarget(first); }} /></div>
          <button type="button" className={`btn ${arrange ? 'filled' : 'outlined'}`} aria-pressed={arrange} onClick={() => setArrange((a) => !a)}>
            <Icon name={arrange ? 'check' : 'arrows_exchange'} size={20} /> {arrange ? 'Fertig' : 'Anordnen'}</button>
        </div>
        {arrange ? <ArrangeHint onReset={order.custom ? order.reset : undefined} /> : null}
        {hosts.loading && !hosts.data ? <ListSkeleton /> : null}
        {hosts.data && !list.length ? <EmptyState icon="server" title="Kein Server gefunden" /> : null}
        {favList.length ? <h3 className="title-s mb-0 row host-group"><Icon name="star" size={18} /> Favoriten</h3> : null}
        <HostGrid hosts={favList} arrange={arrange} order={order} label="Favoriten" icon={(h) => (isWin(h) ? 'brand_windows' : 'terminal')}
          iconTone={(h) => (isWin(h) ? 'tone-secondary' : 'tone-primary')}>{connectBtn}</HostGrid>
        {favList.length && rest.length ? <h3 className="title-s mb-0 host-group">Weitere Server</h3> : null}
        <HostGrid hosts={rest} arrange={arrange} order={order} label="Server" icon={(h) => (isWin(h) ? 'brand_windows' : 'terminal')}
          iconTone={(h) => (isWin(h) ? 'tone-secondary' : 'tone-primary')}>{connectBtn}</HostGrid>
        <p className="body-s muted">Enter verbindet mit dem ersten Treffer. Fehlt ein Server, unter <Link to="/inventar">Server &amp; IPs</Link> anlegen.</p>
      </section>
      {target ? <SshConnectDialog host={target} open agent={agentFor === target.id} onClose={() => { setTarget(null); setAgentFor(null); }} /> : null}
    </>
  );
}

/* ---------------------------------------------------------------- Demo (ohne Gateway) */
let demoAnswer: ((ok: boolean) => void) | null = null;
/** Beispielausgaben ohne Farbcodes, wie sie ein Server ohne eigene Farbeinstellungen schickt */
function demoOutput(line: string, host: string): string {
  const cmd = line.replace(/^\s*sudo\s+/, '').trim();
  const h = host.split('.')[0];
  const out: [RegExp, string][] = [
    [/^uptime/, ' 11:52:04 up 12 days,  3:41,  1 user,  load average: 0.08, 0.11, 0.09'],
    [/^systemctl --failed/, '  UNIT          LOAD   ACTIVE SUB    DESCRIPTION\n● borg.service  loaded failed failed Borg Backup\n\n1 loaded units listed.'],
    [/^systemctl status/, '● nginx.service - The nginx HTTP and reverse proxy server\n     Loaded: loaded (/usr/lib/systemd/system/nginx.service; enabled; preset: disabled)\n     Active: active (running) since 2026-12-18 08:11:23 CET; 12 days ago\n   Main PID: 1187 (nginx)\n      Tasks: 5 (limit: 23012)\n     Memory: 14.2M\n'],
    [/^df/, 'Dateisystem                Größe Benutzt Verf. Verw% Eingehängt auf\n/dev/mapper/almalinux-root   40G     11G   29G   28% /\n/dev/mapper/almalinux-var    80G     63G   17G   79% /var\n/dev/mapper/almalinux-log    20G     19G  1,2G   95% /var/log'],
    [/^dnf/, 'openssl-libs.x86_64          1:3.5.2-1.el10       baseos\nkernel.x86_64                6.12.0-124.el10      baseos\nkernel-core.x86_64           6.12.0-124.el10      baseos\n3 Sicherheitsupdates verfügbar'],
    [/^journalctl/, `Dec 30 11:47:12 ${h} sshd[20418]: Failed password for invalid user admin from 10.20.50.7 port 51514 ssh2\nDec 30 11:48:03 ${h} borg[20533]: Connection refused: srv-backup01:22\nDec 30 11:48:03 ${h} systemd[1]: borg.service: Failed with result 'exit-code'.\nDec 30 11:50:41 ${h} kernel: warning: /var/log is 95% full`],
    [/^ls/, 'drwxr-xr-x. 2 root root  4096 Dec 18 08:11 conf.d\n-rw-r--r--. 1 root root  2656 Nov 04 14:20 nginx.conf\n-rw-r--r--. 1 root root  5349 Nov 04 14:20 mime.types'],
    [/^(ip|ifconfig)\b/, '2: ens192: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 state UP\n    link/ether 00:50:56:a1:3c:7e brd ff:ff:ff:ff:ff:ff\n    inet 10.20.30.30/24 brd 10.20.30.255 scope global ens192\n    inet6 fe80::250:56ff:fea1:3c7e/64 scope link'],
    [/^ping/, '64 bytes from 10.20.30.1: icmp_seq=1 ttl=64 time=0.412 ms\n64 bytes from 10.20.30.1: icmp_seq=2 ttl=64 time=0.388 ms'],
  ];
  const hit = out.find(([re]) => re.test(cmd));
  return !cmd ? '' : (hit ? hit[1] : `Demo: Für „${cmd.slice(0, 60)}“ gibt es keine Beispielausgabe.`).replace(/\n/g, '\r\n') + '\r\n';
}
function runDemo(t: Terminal, setPhase: (p: Phase) => void, setMsg: (m: string) => void, setHostkey: (h: { type: string; fp: string } | null) => void,
  setSince: (n: number) => void, setInfo: (i: { idle_s: number; max_s: number }) => void, st: TermState) {
  setInfo({ idle_s: 900, max_s: 28800 });
  // Wie ein frisches AlmaLinux: der Prompt kommt ohne Farben, sie stammen aus der Hervorhebung (termPaint.ts)
  const prompt = () => t.write(`[${st.login}@${st.hostname} ~]${st.login === 'root' ? '#' : '$'} `);
  const start = () => {
    setPhase('ready'); setSince(Date.now() - 83_000); setMsg('');
    t.write(`Last login: ${new Date(Date.now() - 86400000).toUTCString()} from 10.20.0.15\r\n`);
    t.write('Autorisierte Nutzung. Zugriffe werden protokolliert (BSI SYS.1.1).\r\n\r\n');
    prompt();
    const cmds = ['uptime', 'systemctl --failed', 'df -h', 'sudo dnf check-update --security | tail -4', 'journalctl -p warning -n 4 --no-pager'].map((c): [string, string] => [c, demoOutput(c, st.hostname)]);
    let i = 0;
    const next = () => {
      if (i >= cmds.length) return;
      const [c, out] = cmds[i++]!;
      let k = 0;
      const typeCh = () => { if (k < c.length) { t.write(c[k++]!); window.setTimeout(typeCh, 18); } else { t.write('\r\n' + out); prompt(); window.setTimeout(next, 250); } };
      typeCh();
    };
    window.setTimeout(next, 200);
    // Demo-Shell: Zeile merken; „read -rsp“ (Patch-Agent installieren) fragt unsichtbar nach dem Token
    let line = ''; let hidden = false;
    t.onData((d) => {
      for (const part of d.split(/(\r)/)) {
        if (part !== '\r') { if (part) { line += part; if (!hidden) t.write(part); } continue; }
        if (hidden) {
          hidden = false;
          t.write('\r\nwerkbank-patch-agent: Timer eingerichtet (stündlich)\r\nPatch-Agent eingerichtet, erste Meldung gesendet.\r\n'); prompt();
        } else if (line.includes('read -rsp')) {
          hidden = true;
          t.write(`\r\n${line.includes('openssl s_client') ? 'SHA-256 vom Server: A1:7C:3E:90:…:B7:E5:2C\r\nStimmt mit der Werkbank überein.\r\nDie Werkbank ist jetzt vertrauenswürdig.\r\n' : ''}[sudo] Passwort für ${st.login}: \r\nAgent-Token aus Patch-Stand (Eingabe unsichtbar): `);
        } else { t.write('\r\n' + demoOutput(line, st.hostname)); prompt(); }
        line = '';
      }
    });
  };
  t.write('\x1b[2mTicket geprüft · Verbinde …\x1b[0m\r\n');
  if (new URLSearchParams(window.location.search).has('hostkey') || sessionStorage.getItem('wb-demo-hostkey')) {
    setPhase('hostkey'); setHostkey({ type: 'ssh-ed25519', fp: 'SHA256:4YWzxXGw6US1EKl2l3h45koSHummDBifHO8cmwU7G+8' });
    demoAnswer = (ok) => { demoAnswer = null; if (ok) start(); else { setPhase('closed'); setMsg('Fingerabdruck abgelehnt'); } };
  } else window.setTimeout(start, 300);
}
