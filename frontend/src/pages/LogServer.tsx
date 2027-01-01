/**
 * Sicherheit → Log-Server: Zustand des zentralen Log-Servers und Suche in seinen Protokollen, nur lesend.
 * Alles, auch Serverliste und Siegelkette, erscheint erst nach Angabe eines Anlasses. Server anbinden, sperren und Protokolle löschen gibt es hier bewusst nicht (weiter per SSH mit logserver-ctl).
 */
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, saveBlob } from '../api/client';
import type { LogAccess, LogHits, LogLevel, LogLine, LogServerOpen, LogServerState, LogStatus } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { CountUp } from '../motion';
import { daysUntil, fmtDate, fmtDateTime, fmtRelative } from '../util/format';

type View = 'suche' | 'server' | 'siegel';
const LEVEL: Record<LogLevel, { label: string; tone: string }> = {
  emerg: { label: 'Notfall', tone: 'tone-error' }, alert: { label: 'Alarm', tone: 'tone-error' }, crit: { label: 'Kritisch', tone: 'tone-error' }, err: { label: 'Fehler', tone: 'tone-error' },
  warning: { label: 'Warnung', tone: 'tone-warning' }, notice: { label: 'Hinweis', tone: 'tone-neutral' }, info: { label: 'Info', tone: 'tone-neutral' }, debug: { label: 'Debug', tone: 'tone-neutral' },
};
const PRESETS = [
  { key: 'anmeldung', label: 'Fehlgeschlagene Anmeldungen', icon: 'fingerprint' }, { key: 'sudo', label: 'sudo-Befehle', icon: 'terminal' },
  { key: 'dienste', label: 'Ausgefallene Dienste', icon: 'plug_off' }, { key: 'suchen', label: 'Wer hat gesucht?', icon: 'eye' },
];
const REASONS = ['Störung', 'Sicherheitsvorfall', 'Regelmäßige Prüfung'];
const OPEN_MIN = 15, PAGE = 100;
const tf = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dsf = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const hm = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const wd = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
const nf = (n: number) => n.toLocaleString('de-DE');
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.ceil(b / 1000)} KB`);

/** Anlass gilt für 15 Minuten, auch beim Wechsel auf andere Seiten */
let grant: { reason: string; until: number } | null = null;

export default function LogServer() {
  const { data, error, loading, reload } = useApi(() => api.get<LogServerState>('/api/security/logserver'), []);
  if (!data) return <><ErrorBanner error={error} />{loading ? <ListSkeleton rows={4} /> : null}</>;
  if (data.state === 'none') return <Setup data={data} onDone={reload} />;
  if (data.state !== 'ready') return <Connect data={data} loading={loading} onRetry={reload} onDone={reload} />;
  return <Gate onDone={reload} />;
}

/* ================================================================ Verbindung */
function Setup({ data, onDone }: { data: Extract<LogServerState, { state: 'none' }>; onDone: () => void }) {
  const [host, setHost] = useState(() => data.hosts.find((h) => /log/i.test(h.hostname))?.id ?? '');
  const [ip, setIp] = useState(data.own_ip);
  const [port, setPort] = useState('22');
  const { busy, error, save } = useSaver();
  if (!data.enabled) return <EmptyState icon="plug_off" title="SSH-Gateway ist aus"><p className="muted">Die Werkbank liest den Log-Server über das SSH-Gateway. Es fehlt das Geheimnis <span className="mono">secrets/werkbank_sshgw_token</span>.</p></EmptyState>;
  return (
    <form className="card outlined log-gate" onSubmit={(e) => { e.preventDefault(); void save(() => api.post('/api/security/logserver/access', { host_id: host, port: Number(port), from_ips: ip }), 'Schlüssel erzeugt', onDone); }}>
      <Icon name="dns" size={36} />
      <div className="stack grow">
        <div>
          <h2 className="title-l mt-0 mb-0">Log-Server verbinden</h2>
          <p className="body-m muted mb-0">Die Werkbank erzeugt dafür einen eigenen SSH-Schlüssel. Er kann auf dem Log-Server nur lesen und suchen, sonst nichts. Der Log-Server muss unter Server &amp; IPs eingetragen sein.</p>
        </div>
        <ErrorBanner error={error} />
        <div className="log-form">
          <label>Log-Server<select className="select" required value={host} onChange={(e) => setHost(e.target.value)}><option value="">Bitte wählen</option>{data.hosts.map((h) => <option key={h.id} value={h.id}>{h.hostname} ({h.ip})</option>)}</select></label>
          <label>SSH-Port<input className="input" required inputMode="numeric" pattern="[0-9]{1,5}" value={port} onChange={(e) => setPort(e.target.value)} /></label>
          <label>IP-Adresse der Werkbank<input className="input mono" required value={ip} onChange={(e) => setIp(e.target.value)} aria-describedby="log-ip-hint" /></label>
        </div>
        <p className="body-s muted mt-0 mb-0" id="log-ip-hint">Nur von dieser Adresse nimmt der Log-Server den Schlüssel an. Beim Cluster die Adressen beider Knoten mit Komma eintragen.</p>
        <button className="btn filled align-start" disabled={busy}>Weiter</button>
      </div>
    </form>
  );
}

function Command({ text }: { text: string }) {
  const snack = useSnackbar();
  return <div className="log-command"><pre className="log-raw">{text}</pre>
    <button type="button" className="btn tonal small" onClick={() => void navigator.clipboard.writeText(text).then(() => snack('Befehl kopiert'), () => snack('Kopieren nicht möglich', true))}><Icon name="copy" size={18} /> Kopieren</button></div>;
}

/** Schlüssel ist erzeugt: auf dem Log-Server freigeben, Fingerabdruck vergleichen. Auch bei einer Störung der Verbindung. */
function Connect({ data, loading, onRetry, onDone }: { data: Extract<LogServerState, { state: 'hostkey' | 'error' }>; loading: boolean; onRetry: () => void; onDone: () => void }) {
  const { busy, error, save } = useSaver();
  const ask = data.state === 'hostkey', changed = data.state === 'error' && data.code === 'hostkey';
  // Bis zur Freigabe lässt schon die Firewall des Log-Servers die Werkbank nicht durch: erst der Befehl, dann der Fingerabdruck
  const pending = data.state === 'error' && data.pending, command = ask || pending || (data.state === 'error' && ['auth', 'connect', 'timeout'].includes(data.code));
  return (
    <section className="card outlined log-gate">
      <Icon name={ask || pending ? 'dns' : 'plug_off'} size={36} />
      <div className="stack grow">
        <div>
          <h2 className="title-l mt-0 mb-0">{ask || pending ? `${data.access.hostname} freigeben` : data.message}</h2>
          <p className="body-m muted mb-0">{ask ? 'Der Log-Server antwortet. Es fehlt noch der Vergleich.' : pending ? 'Der Log-Server lässt die Werkbank noch nicht durch. Nach dem Befehl hier weiter.' : changed ? 'Nach einer geplanten Neuinstallation den Host-Schlüssel unter Server & IPs zurücksetzen. Sonst ist das ein Hinweis auf einen Angriff.'
            : <>Verbindung zu <span className="mono">{data.access.hostname}</span> ({data.access.ip}, Port {data.access.port}).</>}</p>
        </div>
        <ErrorBanner error={error} />
        {command ? <div className="stack gap-xs"><strong>{ask || pending ? '1. Diesen Befehl auf dem Log-Server ausführen' : 'Fehlt die Freigabe auf dem Log-Server, dort diesen Befehl ausführen'}</strong><Command text={data.access.command} /></div> : null}
        {ask ? <div className="stack gap-xs"><strong>2. Fingerabdruck vergleichen</strong>
          <p className="body-m mt-0 mb-0">Der Befehl zeigt am Ende die Fingerabdrücke des Servers. Dieser muss dabei sein:</p>
          <code className="log-raw">{data.fingerprint}</code></div> : pending ? <p className="body-m mt-0 mb-0"><strong>2. Fingerabdruck vergleichen</strong>, sobald der Log-Server antwortet.</p> : null}
        <div className="row wrap gap-sm">
          {ask ? <button className="btn filled" disabled={busy || loading} onClick={() => void save(() => api.post('/api/security/logserver/hostkey', { key_type: data.key_type, fingerprint: data.fingerprint }), 'Fingerabdruck gespeichert', onDone)}><Icon name="check" size={20} /> Stimmt überein, verbinden</button>
            : <button className="btn filled" disabled={loading} onClick={onRetry}><Icon name="refresh" size={20} /> {loading ? 'Verbindung wird geprüft …' : pending ? 'Befehl ausgeführt, weiter' : 'Erneut versuchen'}</button>}
          <Disconnect access={data.access} onDone={onDone} />
        </div>
      </div>
    </section>
  );
}

function Disconnect({ access, onDone }: { access: LogAccess; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const { busy, error, save } = useSaver();
  return (
    <>
      <button type="button" className="btn text" onClick={() => setOpen(true)}>Verbindung entfernen</button>
      <Dialog open={open} title="Verbindung zum Log-Server entfernen?" onClose={() => setOpen(false)} actions={<><button className="btn text" onClick={() => setOpen(false)}>Abbrechen</button>
        <button className="btn filled danger" disabled={busy} onClick={() => void save(() => api.post('/api/security/logserver/access/delete'), 'Verbindung entfernt', () => { setOpen(false); grant = null; onDone(); })}>Entfernen</button></>}>
        <ErrorBanner error={error} />
        <p>Die Werkbank löscht ihren Schlüssel für <span className="mono">{access.hostname}</span>. Die Protokolle dort bleiben unverändert. Den Zugang auf dem Log-Server schließt <span className="mono">sudo logserver-ctl werkbank-sperren</span>.</p>
      </Dialog>
    </>
  );
}

/* ================================================================ Anlass: einmal für Suche, Server und Siegelkette */
function Gate({ onDone }: { onDone: () => void }) {
  const [, tick] = useState(0);
  const [kind, setKind] = useState(REASONS[0]!);
  const [note, setNote] = useState('');
  const open = !!grant && grant.until > Date.now();
  useEffect(() => { if (!open) return; const t = window.setTimeout(() => tick((n) => n + 1), grant!.until - Date.now() + 200); return () => window.clearTimeout(t); });
  if (open) return <Opened reason={grant!.reason} until={grant!.until} onDone={onDone} onEnd={() => { grant = null; tick((n) => n + 1); }} />;
  const start = (e: FormEvent) => { e.preventDefault(); grant = { reason: note.trim() ? `${kind}, ${note.trim()}` : kind, until: Date.now() + OPEN_MIN * 60_000 }; tick((n) => n + 1); };
  return (
    <form className="card outlined log-gate" onSubmit={start}>
      <Icon name="shield_lock" size={36} />
      <div className="stack grow">
        <div>
          <h2 className="title-l mt-0 mb-0">Warum möchten Sie den Log-Server öffnen?</h2>
          <p className="body-m muted mb-0">Die Meldungen enthalten Konten, IP-Adressen und Befehle von Personen. Der Anlass gilt für Suche, Server und Siegelkette und steht im Protokoll der Werkbank und auf dem Log-Server.</p>
        </div>
        <Segmented value={kind} onChange={setKind} label="Anlass" options={REASONS.map((r) => ({ value: r, label: r }))} />
        <div className="row wrap gap-sm">
          <input className="input log-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder="Ticket oder Stichwort (freiwillig)" aria-label="Ticket oder Stichwort" />
          <button className="btn filled"><Icon name="lock_open" size={20} /> Für {OPEN_MIN} Minuten öffnen</button>
        </div>
      </div>
    </form>
  );
}

/** Jedes Öffnen steht mit Anlass im Protokoll */
function Opened({ reason, until, onEnd, onDone }: { reason: string; until: number; onEnd: () => void; onDone: () => void }) {
  const { data, error, loading, reload } = useApi(() => api.post<LogServerOpen>('/api/security/logserver/open', { reason }), [reason]);
  if (!data) return <><ErrorBanner error={error} />{loading ? <ListSkeleton rows={4} /> : null}</>;
  if (data.state !== 'ready') return <Connect data={data} loading={loading} onRetry={reload} onDone={onDone} />;
  return (
    <>
      <Overview data={data.status} access={data.access} reason={reason} onDone={onDone} />
      <p className="body-s muted">Anlass: {reason}. Geöffnet bis {hm.format(new Date(until))} Uhr. <button className="link-btn" onClick={onEnd}>Jetzt schließen</button></p>
    </>
  );
}

function Overview({ data, access, reason, onDone }: { data: LogStatus; access: LogAccess; reason: string; onDone: () => void }) {
  const [params, setParams] = useSearchParams();
  const view = (params.get('ansicht') as View | null) ?? 'suche';
  const active = data.clients.filter((c) => c.state !== 'blocked');
  const silent = data.clients.filter((c) => c.state === 'silent');
  const expiring = active.filter((c) => c.cert_until && (daysUntil(c.cert_until) ?? 99) <= 30);
  const pct = Math.round((100 * data.disk.used) / Math.max(1, data.disk.total));
  const chainTone = data.chain.ok ? 'tone-success' : data.chain.checked ? 'tone-error' : 'tone-neutral';
  return (
    <>
      <div className="kpi-row">
        <div className={`kpi ${silent.length ? 'tone-warning' : 'tone-success'}`}><Icon name="dns" size={28} /><div><div className="value"><CountUp text={`${active.length - silent.length}/${active.length}`} /></div><div className="label">Server senden</div></div></div>
        <div className={`kpi ${chainTone}`}><Icon name={data.chain.ok || !data.chain.checked ? 'chain' : 'shield_x'} size={28} /><div><div className="value">{data.chain.ok ? 'intakt' : data.chain.checked ? 'gebrochen' : 'ungeprüft'}</div><div className="label">Siegelkette</div></div></div>
        <div className={`kpi ${pct >= data.disk.warnPct ? 'tone-error' : 'tone-success'}`}><Icon name="database" size={28} /><div><div className="value"><CountUp text={`${pct} %`} /></div><div className="label">von {size(data.disk.total)} belegt</div></div></div>
        <div className="kpi tone-neutral"><Icon name="history" size={28} /><div><div className="value"><CountUp text={data.retentionDays} /></div><div className="label">Tage Aufbewahrung</div></div></div>
      </div>
      {silent.length || expiring.length || data.unknown.length ? (
        <div className="banner tone-warning" role="status"><Icon name="warning" /><div>
          {silent.map((c) => <div key={c.name}><strong className="mono">{c.name}</strong> {c.last_at ? <>hat zuletzt am {fmtDateTime(c.last_at)} gesendet.</> : 'hat noch nichts gesendet.'}</div>)}
          {expiring.map((c) => <div key={c.name}>Das Zertifikat von <strong className="mono">{c.name}</strong> läuft am {fmtDate(c.cert_until)} ab.</div>)}
          {data.unknown.map((u) => <div key={u}>Unter <strong className="mono">{u}</strong> kommen Meldungen von einer IP-Adresse an, die keinem Server zugeordnet ist.</div>)}
        </div></div>
      ) : null}
      <div className="row between wrap">
        <Segmented<View> value={view} onChange={(v) => setParams(v === 'suche' ? {} : { ansicht: v })} label="Ansicht"
          options={[{ value: 'suche', label: 'Suche', icon: 'search' }, { value: 'server', label: 'Server', icon: 'dns' }, { value: 'siegel', label: 'Siegelkette', icon: 'chain' }]} />
        <span className="chip tone-neutral"><Icon name="visibility" size={16} /> Nur lesen</span>
      </div>
      {view === 'suche' ? <Search status={data} reason={reason} /> : view === 'server' ? <Clients status={data} access={access} onDone={onDone} /> : <Seal status={data} />}
    </>
  );
}

/* ================================================================ Suche */
function csv(lines: LogLine[]): string {
  const q = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '\ufeff' + [['Empfangen', 'Gesendet', 'Server', 'IP', 'Stufe', 'Programm', 'Meldung', 'Datei'], ...lines.map((l) => [l.received, l.sent, l.host, l.ip, LEVEL[l.level].label, l.program, l.message, l.file])].map((r) => r.map(q).join(';')).join('\r\n') + '\r\n';
}

function Search({ status, reason }: { status: LogStatus; reason: string }) {
  const [params, setParams] = useSearchParams();
  const snack = useSnackbar();
  const get = (k: string) => params.get(k) ?? '';
  const host = get('server'), q = get('q'), level = get('stufe'), preset = get('schnell'), days = Number(get('tage')) || 1, from = get('von'), to = get('bis');
  // neuester Stand auch dann, wenn zwei Änderungen schneller kommen als die Seite neu zeichnet
  const latest = useRef(params);
  useEffect(() => { latest.current = params; }, [params]);
  const set = (o: Record<string, string>) => {
    const p = new URLSearchParams(latest.current);
    if (!('von' in o)) { p.delete('von'); p.delete('bis'); }
    for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); else p.delete(k);
    latest.current = p;
    setParams(p, { replace: true });
  };
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [host, q, level, preset, days, from, to]);
  const filter = { host, q, level, preset, days: [1, 7, 30].includes(days) ? days : 1, from: from || undefined, to: to || undefined, reason };
  const { data, error, loading } = useApi(() => api.post<LogHits>('/api/security/logserver/search', { ...filter, limit }), [host, q, level, preset, days, from, to, limit]);
  const exportCsv = async () => {
    let all: LogHits;
    try { all = await api.post<LogHits>('/api/security/logserver/search', { ...filter, limit: 5000, purpose: 'export' }); } catch (e) { snack(e instanceof Error ? e.message : 'Export nicht möglich', true); return; }
    saveBlob(new Blob([csv(all.lines)], { type: 'text/csv;charset=utf-8' }), 'Log-Server_Treffer.csv');
    snack(all.total > all.lines.length ? `Die neuesten ${nf(all.lines.length)} von ${nf(all.total)} Meldungen exportiert` : `${nf(all.total)} Meldungen exportiert`);
  };
  return (
    <>
      <div className="wb-toolbar">
        <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); set({ q: text.trim() }); }}><Icon name="search" />
          <input className="input" type="search" value={text} placeholder="Konto, IP, Programm oder Text, dann Enter" aria-label="Meldungen durchsuchen"
            onChange={(e) => { setText(e.target.value); if (!e.target.value) set({ q: '' }); }} /></form>
        <select className="select" value={host} onChange={(e) => set({ server: e.target.value })} aria-label="Server">
          <option value="">Alle Server</option>{status.clients.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
        </select>
        <select className="select" value={days} onChange={(e) => set({ tage: e.target.value === '1' ? '' : e.target.value })} aria-label="Zeitraum">
          {[1, 7, 30].map((d) => <option key={d} value={d}>{d === 1 ? 'Letzte 24 h' : `Letzte ${d} Tage`}</option>)}
        </select>
        <Segmented value={level} onChange={(v) => set({ stufe: v })} label="Stufe" options={[{ value: '', label: 'Alle' }, { value: 'warning', label: 'Ab Warnung' }, { value: 'err', label: 'Nur Fehler' }]} />
      </div>
      <div className="row wrap gap-sm" role="group" aria-label="Schnellsuchen">
        {PRESETS.map((p) => <button key={p.key} type="button" className="chip filter" aria-pressed={preset === p.key} onClick={() => set({ schnell: preset === p.key ? '' : p.key })}><Icon name={p.icon} size={18} /> {p.label}</button>)}
      </div>
      <ErrorBanner error={error} />
      {!data ? (loading ? <ListSkeleton rows={5} /> : null) : (
        <>
          {data.complete ? null : <div className="banner tone-warning" role="status"><Icon name="history" /><div>Die Suche hat zu lange gedauert und wurde abgebrochen. {data.complete_from ? `Vollständig durchsucht ist die Zeit ab ${fmtDate(data.complete_from)}.` : 'Die Liste ist unvollständig.'} Einen Server oder einen kürzeren Zeitraum wählen.</div></div>}
          <Volume data={data} active={from} onPick={(a, b) => set(a === from ? { von: '', bis: '' } : { von: a, bis: b })} />
          <div className="row between wrap">
            <div className="row gap-sm wrap"><strong className="body-l">{nf(data.total)} {data.total === 1 ? 'Meldung' : 'Meldungen'}</strong>
              {from ? <button className="btn text small" onClick={() => set({ von: '', bis: '' })}><Icon name="close" size={18} /> {data.unit === 'hour' ? `${hm.format(new Date(from))} bis ${hm.format(new Date(to))} Uhr` : wd.format(new Date(from))}</button> : null}</div>
            <button className="btn outlined small" disabled={!data.total} onClick={() => void exportCsv()}><Icon name="download" size={18} /> CSV</button>
          </div>
          {data.total ? <Lines lines={data.lines} reason={reason} words={q.toLowerCase().split(/\s+/).filter(Boolean)} onHost={(h) => set({ server: h })} />
            : <EmptyState icon="search" title="Keine Meldungen gefunden"><p className="muted">Zeitraum vergrößern oder Filter entfernen.</p></EmptyState>}
          {data.total > data.lines.length ? <button className="btn tonal log-more" onClick={() => setLimit((n) => n + PAGE)}>Weitere {Math.min(PAGE, data.total - data.lines.length)} anzeigen</button> : null}
        </>
      )}
    </>
  );
}

/** Meldungen je Stunde oder Tag; ein Klick auf eine Säule grenzt die Liste ein. */
const VH = 150, P = { l: 40, r: 6, t: 10, b: 24 };
const bar = (x: number, y: number, w: number, h: number, top: boolean) => { const r = top ? Math.min(4, h, w / 2) : 0; return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`; };
function Volume({ data, active, onPick }: { data: LogHits; active: string; onPick: (from: string, to: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(800);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, el.clientWidth))); ro.observe(el); setW(Math.max(280, el.clientWidth));
    return () => ro.disconnect();
  }, []);
  const list = data.buckets, peak = Math.max(1, ...list.map((b) => b.total));
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => peak / s <= 3) ?? 10_000, max = Math.ceil(peak / step) * step;
  const slot = (W - P.l - P.r) / list.length, bw = Math.min(24, Math.max(3, slot * 0.66));
  const y = (v: number) => P.t + (1 - v / max) * (VH - P.t - P.b), every = Math.max(1, Math.ceil(52 / slot));
  const label = (iso: string) => (data.unit === 'hour' ? `${hm.format(new Date(iso))} Uhr` : wd.format(new Date(iso)));
  const cur = hover === null ? null : list[hover];
  return (
    <section className="card outlined viz log-volume" aria-label="Meldungen über die Zeit">
      <div className="row between wrap"><h2 className="title-s mt-0 mb-0">Meldungen je {data.unit === 'hour' ? 'Stunde' : 'Tag'}</h2>
        <ul className="viz-legend"><li><span className="viz-key log-err" /> Fehler</li><li><span className="viz-key c1" /> Übrige</li></ul></div>
      <div className="viz-plot" ref={box}>
        <svg width={W} height={VH} role="group" aria-label="Säulen anklicken, um die Liste einzugrenzen" onPointerLeave={() => setHover(null)}>
          {Array.from({ length: max / step + 1 }, (_, i) => i * step).map((v) => <g key={v}><line className={v ? 'viz-gridline' : 'viz-base'} x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} /><text className="viz-tick" x={P.l - 8} y={y(v) + 4} textAnchor="end">{nf(v)}</text></g>)}
          {list.map((b, i) => {
            const x = P.l + slot * i + (slot - bw) / 2, rest = b.total - b.severe, low = y(b.severe), pick = () => { if (b.total || active === b.from) onPick(b.from, b.to); };
            return (
              <g key={b.from} className={`log-col${active && active !== b.from ? ' dim' : ''}`} tabIndex={b.total ? 0 : undefined} role={b.total ? 'button' : undefined} aria-pressed={b.total ? active === b.from : undefined}
                aria-label={b.total ? `${label(b.from)}: ${b.total} Meldungen, ${b.severe} Fehler` : undefined} onClick={pick} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } }}
                onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
                <rect className={hover === i ? 'viz-hoverband' : 'hp-hit'} x={P.l + slot * i} y={P.t} width={slot} height={VH - P.t - P.b} />
                {b.severe ? <path className="viz-fill log-err" d={bar(x, low, bw, Math.max(1, y(0) - low), !rest)} /> : null}
                {rest ? <path className="viz-fill c1" d={bar(x, y(b.total), bw, Math.max(1, low - (b.severe ? 2 : 0) - y(b.total)), true)} /> : null}
                {(list.length - 1 - i) % every === 0 ? <text className="viz-tick" x={P.l + slot * (i + 0.5)} y={VH - 6} textAnchor="middle">{data.unit === 'hour' ? hm.format(new Date(b.from)) : dsf.format(new Date(b.from))}</text> : null}
              </g>
            );
          })}
        </svg>
        {cur && hover !== null ? <div className="viz-tip" role="status" style={{ left: Math.min(W - 90, Math.max(90, P.l + slot * (hover + 0.5))), top: Math.max(56, y(cur.total) - 6) }}>
          <strong>{label(cur.from)}</strong><div><span className="viz-key log-err" /><strong>{nf(cur.severe)}</strong> Fehler</div><div><span className="viz-key c1" /><strong>{nf(cur.total - cur.severe)}</strong> Übrige</div></div> : null}
      </div>
    </section>
  );
}

function Mark({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return <>{text.split(re).map((s, i) => (i % 2 ? <mark key={i}>{s}</mark> : s))}</>;
}

function Lines({ lines, reason, words, onHost }: { lines: LogLine[]; reason: string; words: string[]; onHost: (h: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  let day = '';
  return (
    <div className="card outlined log-list">
      {lines.map((l) => {
        const d = fmtDate(l.received), head = d !== day; day = d;
        return (
          <div key={l.id}>
            {head ? <div className="log-day">{d}</div> : null}
            <button type="button" className={`log-line lv-${l.level}`} aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}>
              <span className="log-time">{tf.format(new Date(l.received))}</span>
              <span className="log-host"><Mark text={l.host} words={words} /></span>
              <span className={`chip ${LEVEL[l.level].tone}`}>{LEVEL[l.level].label}</span>
              <span className="log-prog"><Mark text={l.program.replace(/\[\d+\]$/, '')} words={words} /></span>
              <span className="log-msg"><Mark text={l.message} words={words} /></span>
            </button>
            {open === l.id ? <Detail line={l} reason={reason} onHost={onHost} /> : null}
          </div>
        );
      })}
    </div>
  );
}

function Detail({ line, reason, onHost }: { line: LogLine; reason: string; onHost: (h: string) => void }) {
  const snack = useSnackbar();
  const { data, error } = useApi(() => api.post<{ lines: LogLine[] }>('/api/security/logserver/context', { id: line.id, reason }), [line.id]);
  const copy = () => navigator.clipboard.writeText(line.raw).then(() => snack('Zeile kopiert'), () => snack('Kopieren nicht möglich', true));
  return (
    <div className="log-detail">
      <dl className="chain-facts">
        <div><dt>Empfangen</dt><dd>{fmtDateTime(line.received)}</dd></div>
        <div><dt>Absender</dt><dd className="mono">{line.host} ({line.ip})</dd></div>
        <div><dt>Programm</dt><dd className="mono">{line.program}</dd></div>
        <div><dt>Datei auf dem Log-Server</dt><dd className="mono">{line.file}</dd></div>
      </dl>
      <div><div className="log-sub">Originalzeile</div><pre className="log-raw">{line.raw}</pre></div>
      <div><div className="log-sub">Davor und danach auf {line.host}</div>
        <ErrorBanner error={error} />
        <ol className="log-context">{(data?.lines ?? []).map((c) => <li key={c.id} aria-current={c.id === line.id ? 'true' : undefined}><span>{tf.format(new Date(c.received))}</span><span>{c.program.replace(/\[\d+\]$/, '')}: {c.message}</span></li>)}</ol></div>
      <div className="row wrap gap-sm">
        <button className="btn tonal small" onClick={() => void copy()}><Icon name="copy" size={18} /> Zeile kopieren</button>
        <button className="btn outlined small" onClick={() => onHost(line.host)}><Icon name="filter" size={18} /> Nur {line.host}</button>
      </div>
    </div>
  );
}

/* ================================================================ Server */
function Clients({ status, access, onDone }: { status: LogStatus; access: LogAccess; onDone: () => void }) {
  const max = Math.max(1, ...status.clients.map((c) => c.bytes_today));
  const list = [...status.clients].sort((a, b) => Number(b.state === 'silent') - Number(a.state === 'silent') || a.name.localeCompare(b.name));
  return (
    <>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Server</th><th>Stand</th><th>Letzte Meldung</th><th>Menge heute</th><th>Zertifikat bis</th></tr></thead>
          <tbody>{list.map((c) => {
            const left = c.cert_until ? daysUntil(c.cert_until) ?? 0 : 99;
            return (
              <tr key={c.name}>
                <td><strong className="mono">{c.name}</strong><div className="body-s muted">{c.self ? 'Log-Server selbst' : <span className="mono">{c.ip}</span>}</div></td>
                <td>{c.state === 'ok' ? <span className="chip tone-success">sendet</span> : c.state === 'silent' ? <span className="chip tone-warning">still</span> : <span className="chip tone-neutral">gesperrt</span>}</td>
                <td className="nowrap" title={c.last_at ? fmtDateTime(c.last_at) : undefined}>{c.last_at ? fmtRelative(c.last_at) : 'noch nie'}</td>
                <td className="nowrap viz-cell"><div className="viz log-amount"><svg className="viz-htrack" width="120" height="10" aria-hidden="true"><rect className="viz-fill c1" width={(120 * c.bytes_today) / max} height="10" rx="3" /></svg><span>{c.bytes_today ? size(c.bytes_today) : 'nichts'}</span></div></td>
                <td className="nowrap">{c.cert_until ? fmtDate(c.cert_until) : '–'}{left <= 30 ? <span className="chip tone-warning chip-inline">noch {left} Tage</span> : null}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <p className="body-s muted">„Still“ heißt: seit mehr als {status.silentHours} Stunden keine Meldung. Server anbinden oder sperren geht nur auf dem Log-Server selbst, mit <span className="mono">logserver-ctl</span>.</p>
      <div className="row between wrap"><p className="body-s muted mb-0">Verbunden mit {access.hostname} ({access.ip}, Port {access.port}), eingerichtet am {fmtDate(access.created_at)} von {access.created_by}.</p><Disconnect access={access} onDone={onDone} /></div>
    </>
  );
}

/* ================================================================ Siegelkette */
function Seal({ status: { chain } }: { status: LogStatus }) {
  return (
    <>
      <section className={`card outlined chain-panel ${chain.ok || !chain.checked ? 'chain-ok' : 'chain-bad'}`}>
        <div className="chain-head"><Icon name={chain.ok || !chain.checked ? 'shield_check' : 'shield_x'} size={28} />
          <div className="stack gap-xs grow"><h2 className="title-m mt-0 mb-0">{chain.ok ? 'Kein Protokoll wurde nachträglich verändert' : chain.checked ? 'Abweichung in der Siegelkette' : 'Noch nicht geprüft'}</h2>
            <p className="body-s muted mt-0 mb-0">{chain.ok || !chain.checked ? 'Jeder abgeschlossene Tag ist versiegelt und mit dem vorigen verkettet. Änderungen oder fehlende Dateien fallen bei der Prüfung auf.' : 'Sicherheitsvorfall: Log-Server nicht neu starten, Befund sichern, ISB informieren.'}</p></div></div>
        <dl className="chain-facts">
          <div><dt>Schnellprüfung, stündlich</dt><dd>{chain.quick_at ? fmtDateTime(chain.quick_at) : 'noch nicht gelaufen'}</dd></div>
          <div><dt>Vollprüfung, sonntags</dt><dd>{chain.full_at ? fmtDateTime(chain.full_at) : 'noch nicht gelaufen'}</dd></div>
          <div><dt>Einträge</dt><dd>{nf(chain.entries)}</dd></div>
          <div><dt>Kopf der Kette</dt><dd className="mono" title={chain.head}>{chain.head ? `${chain.head.slice(0, 16)}…` : '–'}</dd></div>
        </dl>
      </section>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Nr.</th><th>Zeit</th><th>Vorgang</th><th>Datei</th><th>Prüfsumme</th></tr></thead>
          <tbody>{chain.recent.map((s) => (
            <tr key={s.nr}><td>{nf(s.nr)}</td><td className="nowrap">{fmtDateTime(s.at)}</td>
              <td>{s.action === 'versiegelt' ? <span className="chip tone-success">versiegelt</span> : <span className="chip tone-neutral" title="Aufbewahrungsfrist abgelaufen">nach Frist gelöscht</span>}</td>
              <td className="mono">{s.path}</td><td className="mono muted" title={s.sha256}>{s.sha256.slice(0, 12)}…</td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
