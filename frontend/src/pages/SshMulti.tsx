/**
 * SSH auf mehreren Servern: einen Befehl (z. B. einen Schnellbefehl) auf bis zu 10 Servern gleichzeitig ausführen
 * und die Ausgaben nebeneinander sehen.
 *
 * Jeder Server bekommt eine normale Web-SSH-Sitzung (eigener Schlüssel aus dem Vault, Host-Schlüssel-Prüfung,
 * verschlüsselte Aufzeichnung, Protokoll). Der Lauf selbst wird vorher als Ganzes protokolliert; riskante Befehle
 * (Neustart, Löschen, Pakete entfernen …) brauchen eine ausdrückliche Bestätigung (Backend prüft).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, DEMO } from '../api/client';
import type { HostItem, SshKey, SshSnippet } from '../api/types';
import { Icon } from '../components/Icon';
import { TermWindow, type TermWindowState } from '../components/TermWindow';
import { SitePicker } from '../components/sites';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, useApi } from '../components/ui';
import { autoValues, fillVars, placeholders } from '../util/snippetVars';
import { vaultUnlockPath } from '../util/vaultReturn';
import { isVaultLocked } from './VaultLock';
import { useConnectable } from './HostOrder';
import { useXterm } from './Ssh';

const MAX = 10;
const LOGIN_RE = /^[a-z_][a-z0-9_.-]{0,31}$/;
const isWin = (h: HostItem) => /windows/i.test(h.os);

interface Run { id: string; command: string; logout: boolean; keyId: string; login: string; hosts: HostItem[] }
type PanePhase = 'starting' | 'connecting' | 'hostkey' | 'running' | 'done' | 'error';
const PHASE: Record<PanePhase, { label: string; tone: string }> = {
  starting: { label: 'startet', tone: 'tone-neutral' }, connecting: { label: 'verbindet', tone: 'tone-neutral' }, hostkey: { label: 'Host-Schlüssel?', tone: 'tone-warning' },
  running: { label: 'läuft', tone: 'tone-primary' }, done: { label: 'fertig', tone: 'tone-success' }, error: { label: 'Fehler', tone: 'tone-error' },
};

const WIN_STATE: Record<PanePhase, TermWindowState> = { starting: 'busy', connecting: 'busy', hostkey: 'busy', running: 'live', done: 'off', error: 'error' };

/** Eingabe für das Terminal: Zeilen als Enter, danach optional abmelden */
const toInput = (cmd: string, logout: boolean) => cmd.replace(/\r?\n/g, '\r') + '\r' + (logout ? 'exit\r' : '');

/* ---------------------------------------------------------------- ein Server */
function Pane({ run, host, onPhase, closeAll }: { run: Run; host: HostItem; onPhase: (id: string, p: PanePhase) => void; closeAll: number }) {
  const box = useRef<HTMLDivElement>(null);
  const term = useXterm(box, { rows: 16 });
  const ws = useRef<WebSocket | null>(null);
  const [phase, setPhaseState] = useState<PanePhase>('starting');
  const [msg, setMsg] = useState('');
  const [hostkey, setHostkey] = useState<{ type: string; fp: string } | null>(null);
  const setPhase = (p: PanePhase) => { setPhaseState(p); onPhase(host.id, p); };

  useEffect(() => {
    if (!term) return;
    const { t, fit } = term;
    let alive = true;
    let sent = false;
    const sendCommand = (sock: WebSocket) => {
      if (sent) return; sent = true;
      window.setTimeout(() => { if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ t: 'in', d: toInput(run.command, run.logout) })); }, 400);
    };
    if (DEMO) { demoPane(t, host, run, (p) => alive && setPhase(p), setHostkey); return () => { alive = false; }; }
    void (async () => {
      try {
        const r = await api.post<{ id: string; ticket: string }>('/api/ssh/sessions', { host_id: host.id, vault_id: run.keyId, login_user: run.login, port: 22, cols: t.cols, rows: t.rows });
        if (!alive) return;
        setPhase('connecting');
        const sock = new WebSocket(`${window.location.origin.replace(/^http/, 'ws')}/ssh/ws`);
        ws.current = sock;
        sock.onopen = () => { try { fit.fit(); } catch { /* unsichtbar */ } sock.send(JSON.stringify({ t: 'auth', ticket: r.ticket, cols: t.cols, rows: t.rows })); };
        sock.onmessage = (ev) => {
          let m: Record<string, unknown>;
          try { m = JSON.parse(String(ev.data)) as Record<string, unknown>; } catch { return; }
          switch (m['t']) {
            case 'out': t.write(String(m['d'])); break;
            case 'status': if (m['s'] === 'ready') { setPhase('running'); sendCommand(sock); } break;
            case 'hostkey': setHostkey({ type: String(m['type']), fp: String(m['fp']) }); setPhase('hostkey'); break;
            case 'hostkey-mismatch': setMsg('Host-Schlüssel hat sich geändert – abgebrochen.'); setPhase('error'); break;
            case 'error': setMsg(String(m['msg'] ?? 'Fehler')); setPhase('error'); break;
            case 'closed': setPhaseState((p) => { const n = p === 'error' ? p : 'done'; onPhase(host.id, n); return n; }); break;
          }
        };
        sock.onclose = () => setPhaseState((p) => { const n = p === 'error' ? p : 'done'; onPhase(host.id, n); return n; });
        const d1 = t.onData((d) => { if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ t: 'in', d })); });
        const d2 = t.onResize(({ cols, rows }) => { if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ t: 'resize', cols, rows })); });
        cleanup.current = () => { d1.dispose(); d2.dispose(); sock.close(); };
      } catch (e) {
        if (!alive) return;
        setMsg((e as Error).message); setPhase('error');
      }
    })();
    return () => { alive = false; cleanup.current?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term]);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => { if (closeAll) ws.current?.close(); }, [closeAll]);

  const answer = (ok: boolean) => {
    setHostkey(null);
    if (DEMO) { demoHostkeyAnswer.get(host.id)?.(ok); return; }
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ t: 'hostkey', accept: ok }));
    if (!ok) { setMsg('Fingerabdruck abgelehnt'); setPhase('error'); } else setPhase('connecting');
  };

  return (
    <TermWindow state={WIN_STATE[phase]} className="ssh-multi-pane" label={`Ausgabe ${host.hostname}`}>
      <header className="term-head">
        <span className="term-badge"><Icon name={isWin(host) ? 'brand_windows' : 'terminal'} size={18} /></span>
        <div className="term-id">
          <div className="term-title mono"><span className="term-user">{run.login}@</span>{host.hostname}</div>
          <div className="term-sub mono">{host.ip}</div>
        </div>
        <span className={`chip status ${PHASE[phase].tone}`}>{PHASE[phase].label}</span>
        {phase === 'running' && !run.logout ? <button className="icon-btn" aria-label={`${host.hostname} trennen`} title="Trennen" onClick={() => ws.current?.close()}><Icon name="plug_off" size={18} /></button> : null}
      </header>
      {msg ? <div className="term-note" role="status"><Icon name="warning" size={20} /><div>{msg}</div></div> : null}
      <div className="ssh-term" ref={box} />
      {hostkey ? (
        <div className="ssh-multi-hostkey stack">
          <div className="body-m"><Icon name="fingerprint" size={18} /> <strong>Unbekannter Host-Schlüssel</strong> – mit dem Server vergleichen:</div>
          <div className="code-out mono">{hostkey.type}<br />{hostkey.fp}</div>
          <div className="row end">
            <button className="btn text" onClick={() => answer(false)}>Ablehnen</button>
            <button className="btn filled" onClick={() => answer(true)}><Icon name="check" size={18} /> Stimmt</button>
          </div>
        </div>
      ) : null}
    </TermWindow>
  );
}

/* ---------------------------------------------------------------- Seite */
export default function SshMulti() {
  const mine = useConnectable();
  const hosts = useApi(() => api.get<HostItem[]>('/api/hosts'), []);
  const keys = useApi(() => api.get<SshKey[]>('/api/ssh/keys'), []);
  const snippets = useApi(() => api.get<SshSnippet[]>('/api/ssh/snippets'), []);
  const status = useApi(() => api.get<{ enabled: boolean }>('/api/ssh/status'), []);
  const [sel, setSel] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [keyId, setKeyId] = useState('');
  const [login, setLogin] = useState('root');
  const [command, setCommand] = useState('');
  const [snippet, setSnippet] = useState<SshSnippet | null>(null);
  const [logout, setLogout] = useState(true);
  const [ask, setAsk] = useState(false);
  const [risky, setRisky] = useState(false);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [phases, setPhases] = useState<Record<string, PanePhase>>({});
  const [closeAll, setCloseAll] = useState(0);

  // Vorauswahl: ein allgemeiner Schlüssel (nicht an einen Server gebunden)
  const keyList = useMemo(() => [...(keys.data ?? [])].sort((a, b) => Number(!!a.host_id) - Number(!!b.host_id)), [keys.data]);
  useEffect(() => { const k = keyList[0]; if (k && !keyId) { setKeyId(k.id); if (k.username) setLogin(k.username); } }, [keyList, keyId]);
  const all = useMemo(() => (hosts.data ?? []).filter(mine).sort((a, b) => Number(isWin(a)) - Number(isWin(b)) || a.hostname.localeCompare(b.hostname)), [hosts.data, mine]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return all.filter((h) => !t || [h.hostname, h.ip, h.os, h.purpose, h.environment, ...h.tags].some((v) => v?.toLowerCase().includes(t)));
  }, [all, q]);
  const globalSnippets = (snippets.data ?? []).filter((s) => !s.host_id);
  const locked = isVaultLocked(keys.error);
  const off = status.data && !status.data.enabled;
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX ? s : [...s, id]));
  const openVars = placeholders([command]);
  const ready = !openVars.length && sel.length >= 2 && sel.length <= MAX && !!keyId && LOGIN_RE.test(login.trim()) && !!command.trim() && !off && !locked;

  const openConfirm = () => { setErr(null); setRisky(!!snippet?.confirm); setAck(false); setAsk(true); };
  const start = async () => {
    setBusy(true); setErr(null);
    try {
      const b = await api.post<{ id: string }>('/api/ssh/batch', { host_ids: sel, command, snippet_name: snippet?.name ?? '', logout, confirmed: risky && ack });
      const chosen = all.filter((h) => sel.includes(h.id));
      setPhases({}); setAsk(false);
      setRun({ id: b.id, command: command.trim(), logout, keyId, login: login.trim(), hosts: chosen });
    } catch (e) {
      if ((e as { code?: string }).code === 'ssh_batch_confirm') { setRisky(true); setAck(false); }
      else setErr(e);
    } finally { setBusy(false); }
  };

  if (run) {
    const vals = run.hosts.map((h) => phases[h.id] ?? 'starting');
    const done = vals.filter((p) => p === 'done').length;
    const failed = vals.filter((p) => p === 'error').length;
    return (
      <>
        <PageHead title="SSH auf mehreren Servern" sub={`${run.hosts.length} Server · ${done} fertig${failed ? ` · ${failed} mit Fehler` : ''}`}>
          <button className="btn outlined" onClick={() => setCloseAll((x) => x + 1)}><Icon name="plug_off" size={20} /> Alle trennen</button>
          <button className="btn filled" onClick={() => { setCloseAll((x) => x + 1); setRun(null); }}><Icon name="refresh" size={20} /> Neuer Lauf</button>
        </PageHead>
        <div className="card filled ssh-multi-cmd"><span className="body-s muted">Befehl{run.logout ? ' (danach abmelden)' : ''}</span><div className="code-out mono">{run.command}</div></div>
        <div className="ssh-multi-grid">
          {run.hosts.map((h) => <Pane key={`${run.id}:${h.id}`} run={run} host={h} closeAll={closeAll} onPhase={(id, p) => setPhases((x) => (x[id] === p ? x : { ...x, [id]: p }))} />)}
        </div>
        <p className="body-s muted">Jede Ausgabe ist eine eigene Sitzung mit Aufzeichnung (<Link to="/sicherheit/ssh-sitzungen">SSH-Sitzungen</Link>). In ein Fenster klicken, um dort weiterzutippen.</p>
      </>
    );
  }

  return (
    <>
      <PageHead title="SSH auf mehreren Servern" sub="Einen Befehl auf bis zu 10 Servern gleichzeitig ausführen und die Ausgaben nebeneinander sehen.">
        <Link className="btn outlined" to="/ssh"><Icon name="terminal" size={20} /> Einzelnes Terminal</Link>
      </PageHead>
      <SitePicker page="server" />
      {off ? <div className="banner tone-warning"><Icon name="info" /><div>Web-SSH ist aus: Es fehlt das Gateway-Token (<code>secrets/werkbank_sshgw_token</code>).</div></div> : null}
      {locked ? <div className="banner tone-warning"><Icon name="lock" /><div>Der Vault ist gesperrt. Die SSH-Schlüssel liegen im Vault – bitte zuerst <Link to={vaultUnlockPath('/ssh/mehrere')}>im Vault entsperren</Link> – danach geht es automatisch hierher zurück.</div></div>
        : <ErrorBanner error={keys.error ?? hosts.error ?? err} />}
      <div className="split">
        <section className="card stack">
          <div className="row between wrap">
            <h2 className="title-m mt-0 mb-0">1. Server wählen <span className="body-m muted">({sel.length} von höchstens {MAX})</span></h2>
            {sel.length ? <button className="btn text" onClick={() => setSel([])}>Auswahl leeren</button> : null}
          </div>
          <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, IP, System, Schlagwort …" aria-label="Server suchen" /></div>
          {hosts.loading && !hosts.data ? <ListSkeleton /> : null}
          {hosts.data && !list.length ? <EmptyState icon="server" title="Kein Server gefunden" /> : null}
          <div className="ssh-multi-hosts" role="group" aria-label="Server">
            {list.map((h) => {
              const on = sel.includes(h.id);
              return (
                <label key={h.id} className={`ssh-multi-host${on ? ' selected' : ''}${!on && sel.length >= MAX ? ' disabled' : ''}`} title={isWin(h) ? 'Nur wenn auf dem Windows-Server OpenSSH läuft' : undefined}>
                  <input type="checkbox" checked={on} disabled={!on && sel.length >= MAX} onChange={() => toggle(h.id)} />
                  <Icon name={isWin(h) ? 'brand_windows' : 'terminal'} size={20} />
                  <span className="stack-0"><span className="title-s mono">{h.hostname}</span><span className="body-s muted">{h.ip}{h.os ? ` · ${h.os}` : ''}</span></span>
                </label>
              );
            })}
          </div>
        </section>
        <section className="card stack">
          <h2 className="title-m mt-0 mb-0">2. Befehl</h2>
          <div className="field"><label htmlFor="mm-snip">Schnellbefehl</label>
            <select id="mm-snip" className="select" value={snippet?.id ?? ''} onChange={(e) => {
              const s = globalSnippets.find((x) => x.id === e.target.value) ?? null; setSnippet(s);
              if (s) { setCommand(s.command); void autoValues(placeholders([s.command])).then((v) => setCommand((c) => (c === s.command ? fillVars(c, v) : c))); }
            }}>
              <option value="">– eigener Befehl –</option>
              {globalSnippets.map((s) => <option key={s.id} value={s.id}>{s.name}{s.confirm ? ' ⚠' : ''}</option>)}
            </select>
            <span className="body-s muted">Nur Schnellbefehle „für alle Server“. Anlegen und ordnen unter <Link to="/ssh/schnellbefehle">SSH → Schnellbefehle</Link>.</span></div>
          <div className="field"><label htmlFor="mm-cmd">Befehl</label>
            <textarea id="mm-cmd" className="textarea mono" rows={4} value={command} maxLength={4000} spellCheck={false} autoCapitalize="off"
              onChange={(e) => { setCommand(e.target.value); if (snippet && e.target.value !== snippet.command) setSnippet(null); }} placeholder="df -h" />
            {openVars.length ? <span className="body-s err-text">Platzhalter ersetzen: {openVars.map((v) => `{{${v}}}`).join(', ')}</span> : null}</div>
          <div className="form-grid two">
            <div className="field"><label htmlFor="mm-key">SSH-Schlüssel aus dem Vault</label>
              <select id="mm-key" className="select" value={keyId} onChange={(e) => { setKeyId(e.target.value); const k = keys.data?.find((x) => x.id === e.target.value); if (k?.username) setLogin(k.username); }}>
                {!keyList.length ? <option value="">– kein eigener SSH-Schlüssel –</option> : null}
                {keyList.map((k) => <option key={k.id} value={k.id}>{k.name}{k.host_name ? ` (${k.host_name})` : ''}</option>)}
              </select></div>
            <div className="field"><label htmlFor="mm-user">Benutzer auf den Servern</label>
              <input id="mm-user" className="input mono" value={login} onChange={(e) => setLogin(e.target.value)} autoCapitalize="off" spellCheck={false} /></div>
          </div>
          <label className="checkbox"><input type="checkbox" className="switch" checked={logout} onChange={(e) => setLogout(e.target.checked)} />
            Nach dem Befehl abmelden (aus: Sitzungen bleiben offen zum Weiterarbeiten)</label>
          <div className="row end">
            <button className="btn filled" disabled={!ready} onClick={openConfirm}><Icon name="player_play" size={20} /> Auf {sel.length || '…'} Servern ausführen</button>
          </div>
          <p className="body-s muted mt-0"><Icon name="video" size={16} /> Jeder Server bekommt eine eigene, aufgezeichnete Sitzung mit deinem Schlüssel. Der Lauf steht mit Befehl und Servern im Protokoll.</p>
        </section>
      </div>
      {ask ? (
        <Dialog open title={risky ? 'Riskanten Befehl ausführen?' : `Auf ${sel.length} Servern ausführen?`} onClose={() => setAsk(false)}
          actions={<>
            <button className="btn text" onClick={() => setAsk(false)}>Abbrechen</button>
            <button className={`btn filled${risky ? ' danger' : ''}`} autoFocus={!risky} disabled={busy || (risky && !ack)} onClick={() => void start()}>
              <Icon name="player_play" size={18} /> {risky ? 'Trotzdem ausführen' : 'Ausführen'}</button>
          </>}>
          <ErrorBanner error={err} />
          {risky ? <div className="banner tone-error"><Icon name="warning" /><div>Dieser Befehl kann Dienste unterbrechen, Daten löschen oder Pakete ändern – und das auf allen gewählten Servern gleichzeitig.</div></div> : null}
          <div className="code-out mono ssh-snippet-cmd">{command.trim()}</div>
          <p className="body-m mb-0">als <strong className="mono">{login.trim()}</strong> auf:</p>
          <div className="row wrap">{all.filter((h) => sel.includes(h.id)).map((h) => <span key={h.id} className="chip mono">{h.hostname}</span>)}</div>
          {risky ? <label className="checkbox"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Ich habe Befehl und Server geprüft.</label> : null}
        </Dialog>
      ) : null}
    </>
  );
}

/* ---------------------------------------------------------------- Demo (ohne Gateway) */
const demoHostkeyAnswer = new Map<string, (ok: boolean) => void>();
type Term = NonNullable<ReturnType<typeof useXterm>>['t'];
function demoPane(t: Term, host: HostItem, run: Run, setPhase: (p: PanePhase) => void, setHostkey: (h: { type: string; fp: string } | null) => void) {
  const n = Number(host.ip.split('.').pop()) || 1;
  const prompt = () => t.write(`\x1b[1;32m${run.login}@${host.hostname}\x1b[0m:\x1b[1;34m~\x1b[0m$ `);
  const out = (cmd: string): string => {
    if (/df\b/.test(cmd)) return `Dateisystem             Größe Benutzt Verf. Verw% Eingehängt auf\r\n/dev/mapper/sys-root      40G     ${8 + (n % 20)}G   ${31 - (n % 20)}G   ${22 + (n % 50)}% /\r\n/dev/mapper/sys-var       80G     ${20 + (n % 40)}G   ${59 - (n % 40)}G   ${26 + (n % 45)}% /var\r\n`;
    if (/check-update|list --upgradable/.test(cmd)) return n % 3 === 0 ? '\x1b[2mKeine Updates verfügbar.\x1b[0m\r\n' : `openssl-libs.x86_64          1:3.5.2-1.fc43        updates\r\nkernel.x86_64                6.17.${n % 9}-300.fc43       updates\r\n\x1b[2m${2 + (n % 4)} Updates verfügbar\x1b[0m\r\n`;
    if (/failed/.test(cmd)) return n % 4 === 1 ? '  UNIT          LOAD   ACTIVE SUB    DESCRIPTION\r\n\x1b[1;31m● borg.service\x1b[0m loaded failed failed Borg Backup\r\n1 loaded units listed.\r\n' : '  UNIT LOAD ACTIVE SUB DESCRIPTION\r\n0 loaded units listed.\r\n';
    if (/uptime/.test(cmd)) return ` 14:52:04 up ${n % 60} days,  3:41,  1 user,  load average: 0.${n % 9}8, 0.11, 0.09\r\n`;
    return '\x1b[2m(Demo: keine Ausgabe)\x1b[0m\r\n';
  };
  const go = () => {
    setPhase('running');
    t.write(`Last login: ${new Date(Date.now() - 86400000).toUTCString()} from 10.20.0.15\r\n`);
    prompt();
    window.setTimeout(() => {
      for (const line of run.command.split('\n')) { t.write(line + '\r\n' + out(line)); prompt(); }
      if (run.logout) { t.write('exit\r\nabgemeldet\r\n\x1b[2mVerbindung beendet\x1b[0m\r\n'); setPhase('done'); }
    }, 250 + (n % 5) * 180);
  };
  setPhase('connecting');
  t.write('\x1b[2mTicket geprüft · Verbinde …\x1b[0m\r\n');
  if (host.hostname === 'srv-test01') {
    setPhase('hostkey'); setHostkey({ type: 'ssh-ed25519', fp: 'SHA256:4YWzxXGw6US1EKl2l3h45koSHummDBifHO8cmwU7G+8' });
    demoHostkeyAnswer.set(host.id, (ok) => { demoHostkeyAnswer.delete(host.id); if (ok) go(); else { t.write('\x1b[31mFingerabdruck abgelehnt\x1b[0m\r\n'); setPhase('error'); } });
  } else window.setTimeout(go, 200 + (n % 4) * 150);
}
