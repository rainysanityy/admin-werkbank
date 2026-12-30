/**
 * Schnellbefehle im SSH-Terminal.
 *  - Angeheftete Befehle als Knöpfe über dem Terminal, alle übrigen in der Seitenleiste (Suche, Kategorien).
 *  - Ein Befehl besteht aus einem oder mehreren Schritten: verbunden mit && (bei Fehler stoppen) oder ; (immer weiter).
 *  - In der Seitenleiste lassen sich mehrere Befehle auswählen und als Kette ausführen (oder als neuer Befehl speichern).
 *  - Riskante oder markierte Schritte werden vor dem Start einzeln bestätigt.
 *  - Platzhalter {{NAME}} werden vor dem Ausführen gefüllt (Werkbank-Adresse usw. automatisch, der Rest per Abfrage).
 * Ausgeführt wird wie getippt in der laufenden Sitzung; die Ausgabe landet wie immer in der verschlüsselten Aufzeichnung.
 * Verwalten ohne Verbindung: Seite /ssh/schnellbefehle (SshSnippetsPage.tsx), sie nutzt den Dialog SnippetDialog von hier.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { HostItem, SshSnippet, SshSnippetStep } from '../api/types';
import { Icon } from '../components/Icon';
import { Dialog, ErrorBanner, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { isRiskyCommand } from '../util/riskyCommand';
import { AUTO_VARS, autoValues, cleanVar, fillVars, placeholders } from '../util/snippetVars';

type Chain = 'and' | 'seq';
export const compileSteps = (steps: Pick<SshSnippetStep, 'cmd'>[], chain: Chain) => steps.map((s) => s.cmd.trim()).filter(Boolean).join(chain === 'and' ? ' && ' : '; ');
const needsCheck = (st: SshSnippetStep) => st.confirm || isRiskyCommand(st.cmd);
const CHAIN_LABEL: Record<Chain, string> = { and: 'mit && verbunden: bei einem Fehler stoppen', seq: 'mit ; verbunden: immer weiter' };
const PANEL_KEY = 'wb-ssh-snippet-panel';

interface Plan { title: string; steps: SshSnippetStep[]; chain: Chain; run: boolean; fromIds?: string[]; vars?: { auto: Record<string, string>; ask: string[] } }
const fillSteps = (steps: SshSnippetStep[], values: Record<string, string>) => steps.map((s) => ({ ...s, cmd: fillVars(s.cmd, values) }));

/**
 * Zustand und Bausteine der Schnellbefehle für eine Terminal-Seite:
 * bar (über dem Terminal), panel (neben dem Terminal, wenn offen), dialogs.
 */
export function useSnippetUi({ hostId, hostname, ready, onSend }: { hostId: string | undefined; hostname: string; ready: boolean; onSend: (data: string) => void }) {
  const list = useApi(() => api.get<SshSnippet[]>(`/api/ssh/snippets${hostId ? `?host_id=${encodeURIComponent(hostId)}` : ''}`), [hostId]);
  const items = useMemo(() => list.data ?? [], [list.data]);
  const [open, setOpen] = useState(() => localStorage.getItem(PANEL_KEY) === '1');
  const [edit, setEdit] = useState<SshSnippet | { draft: Partial<SshSnippet> } | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const toggle = () => setOpen((x) => { localStorage.setItem(PANEL_KEY, x ? '0' : '1'); return !x; });

  const send = (p: Plan) => { onSend(compileSteps(p.steps, p.chain) + (p.run ? '\r' : '')); };
  /** Ohne Rückfrage nur, wenn kein Schritt riskant/markiert ist und es keine frei zusammengestellte Kette ist */
  const request = async (p: Plan) => {
    if (!ready) return;
    const names = placeholders(p.steps.map((s) => s.cmd));
    if (names.length) {
      const auto = await autoValues(names);
      const ask = names.filter((n) => !auto[n]);
      p = { ...p, steps: fillSteps(p.steps, auto), vars: { auto, ask } };
      // offene Platzhalter: immer abfragen (auch beim „nur einfügen“)
      if (ask.length) { setPlan(p); return; }
    }
    if (p.run && (p.fromIds || p.steps.some(needsCheck))) setPlan(p);
    else send(p);
  };
  const runSnippet = (s: SshSnippet) => void request({ title: s.name, steps: s.steps, chain: s.chain, run: s.run });

  const pinned = items.filter((s) => s.pinned);
  // Mausrad schiebt die Zeile der angehefteten Befehle seitlich (React meldet das Rad passiv an, preventDefault ginge dort nicht)
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current; if (!el) return;
    const on = (e: WheelEvent) => { if (e.deltaX || e.ctrlKey || el.scrollWidth <= el.clientWidth) return; e.preventDefault(); el.scrollLeft += e.deltaY; };
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  }, []);
  const bar = (
    <div className="ssh-snippets" role="toolbar" aria-label="Angeheftete Schnellbefehle">
      <button className={`btn ${open ? 'filled' : 'tonal'}`} aria-expanded={open} onClick={toggle} title="Alle Schnellbefehle: suchen, verketten, verwalten">
        <Icon name="bolt" size={18} /> Schnellbefehle{items.length ? ` (${items.length})` : ''}</button>
      <div className="ssh-snippet-row" ref={row}>
        {pinned.map((s) => (
          <button key={s.id} className="chip filter ssh-snippet" disabled={!ready} onClick={() => runSnippet(s)} title={(s.description ? `${s.description}\n\n` : '') + s.command + (s.run ? '' : '\n(wird nur eingefügt)')}>
            {s.steps.some(needsCheck) && s.run ? <Icon name="warning" size={14} /> : !s.run ? <Icon name="text_tool" size={14} /> : s.steps.length > 1 ? <Icon name="list" size={14} /> : null}
            {s.name}
          </button>
        ))}
        {!pinned.length && items.length ? <span className="body-s muted">Mit ★ in der Liste anheften, dann erscheint der Befehl hier.</span> : null}
      </div>
    </div>
  );
  const panel = open ? (
    <SnippetPanel items={items} loading={list.loading} ready={ready} hostname={hostname} onClose={toggle}
      onRun={runSnippet} onRunChain={(p) => void request(p)} onEdit={(s) => setEdit(s)} onNew={(draft) => setEdit({ draft })} reload={list.reload} />
  ) : null;
  const dialogs = (
    <>
      {edit ? <SnippetDialog item={'id' in edit ? edit : null} draft={'draft' in edit ? edit.draft : undefined} hostId={hostId} hostname={hostname}
        categories={[...new Set(items.map((s) => s.category).filter(Boolean))]} onClose={(changed) => { setEdit(null); if (changed) list.reload(); }} /> : null}
      {plan ? <RunDialog plan={plan} hostname={hostname} onClose={() => setPlan(null)} onRun={(p) => { send(p); setPlan(null); }} /> : null}
    </>
  );
  return { bar, panel, dialogs };
}

/* ---------------------------------------------------------------- Seitenleiste */
function SnippetPanel({ items, loading, ready, hostname, onClose, onRun, onRunChain, onEdit, onNew, reload }: {
  items: SshSnippet[]; loading: boolean; ready: boolean; hostname: string; onClose: () => void;
  onRun: (s: SshSnippet) => void; onRunChain: (p: Plan) => void; onEdit: (s: SshSnippet) => void; onNew: (draft: Partial<SshSnippet>) => void; reload: () => void;
}) {
  const snack = useSnackbar();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [chain, setChain] = useState<Chain>('and');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { search.current?.focus(); }, []);
  useEffect(() => { setSel((x) => x.filter((id) => items.some((s) => s.id === id))); }, [items]);

  const needle = q.trim().toLowerCase();
  const shown = needle ? items.filter((s) => `${s.name} ${s.category} ${s.command}`.toLowerCase().includes(needle)) : items;
  const groups = useMemo(() => {
    const m = new Map<string, SshSnippet[]>();
    for (const s of shown) { const k = s.category || ''; m.set(k, [...(m.get(k) ?? []), s]); }
    return [...m.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'de')));
  }, [shown]);
  const chosen = sel.map((id) => items.find((s) => s.id === id)).filter((s): s is SshSnippet => !!s);
  const chainSteps = chosen.flatMap((s) => s.steps);
  const toggleSel = (id: string) => setSel((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const pin = async (s: SshSnippet) => {
    try { await api.put(`/api/ssh/snippets/${s.id}/pin`, { pinned: !s.pinned }); reload(); } catch (e) { snack((e as Error).message, true); }
  };

  return (
    <aside className="ssh-panel" aria-label="Schnellbefehle">
      <div className="ssh-panel-head">
        <div className="search grow ssh-panel-search">
          <Icon name="search" size={18} />
          <input ref={search} className="input" type="search" value={q} placeholder="Befehl suchen …" aria-label="Schnellbefehle durchsuchen"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && shown[0]) { e.preventDefault(); onRun(shown[0]); } if (e.key === 'Escape') { if (q) setQ(''); else onClose(); } }} />
        </div>
        <button className="icon-btn" onClick={() => onNew({})} aria-label="Neuer Schnellbefehl" title="Neuer Schnellbefehl"><Icon name="add" /></button>
        <Link className="icon-btn" to="/ssh/schnellbefehle" target="_blank" rel="noopener" aria-label="Schnellbefehle verwalten (neuer Tab)" title="Verwalten (neuer Tab, Sitzung bleibt offen)"><Icon name="settings" /></Link>
        <button className="icon-btn" onClick={onClose} aria-label="Seitenleiste schließen" title="Schließen"><Icon name="close" /></button>
      </div>
      <div className="ssh-panel-list">
        {!items.length && !loading ? (
          <div className="ssh-panel-empty body-s muted">
            <p className="mt-0">Noch keine Schnellbefehle. Lege häufige Befehle an – auch mehrere Schritte nacheinander, z. B. <code>dnf -y upgrade</code> und danach <code>needs-restarting -r</code>.</p>
            <button className="btn tonal" onClick={() => onNew({})}><Icon name="add" size={18} /> Ersten Befehl anlegen</button>
          </div>
        ) : null}
        {items.length && !shown.length ? <p className="body-s muted ssh-panel-empty">Nichts gefunden.</p> : null}
        {groups.map(([cat, list]) => {
          const isClosed = !needle && closed.has(cat);
          return (
            <section key={cat || '-'} className="ssh-group">
              <button className="ssh-group-head" aria-expanded={!isClosed}
                onClick={() => setClosed((x) => { const n = new Set(x); if (n.has(cat)) n.delete(cat); else n.add(cat); return n; })}>
                <Icon name={isClosed ? 'chevron' : 'expand_more'} size={18} />
                <span className="label-l">{cat || 'Ohne Kategorie'}</span><span className="body-s muted">{list.length}</span>
              </button>
              {isClosed ? null : list.map((s) => {
                const n = sel.indexOf(s.id);
                const risky = s.steps.some(needsCheck);
                return (
                  <div key={s.id} className={`ssh-item${n >= 0 ? ' selected' : ''}`}>
                    <button className={`ssh-item-sel${n >= 0 ? ' on' : ''}`} onClick={() => toggleSel(s.id)}
                      aria-pressed={n >= 0} aria-label={n >= 0 ? `Aus Kette entfernen (Schritt ${n + 1})` : `${s.name} zur Kette hinzufügen`} title="Für eine Kette auswählen">
                      {n >= 0 ? n + 1 : <Icon name="add" size={14} />}</button>
                    <button className="ssh-item-main" disabled={!ready} onClick={() => onRun(s)} title={(s.description ? `${s.description}\n\n` : '') + (s.run ? 'Klick: ausführen' : 'Klick: einfügen (ohne Enter)')}>
                      <span className="ssh-item-name">{risky && s.run ? <Icon name="warning" size={14} /> : null}{s.name}</span>
                      <span className="ssh-item-sub">
                        {s.steps.length > 1 ? <span className="ssh-badge" title={CHAIN_LABEL[s.chain]}>{s.steps.length}× {s.chain === 'and' ? '&&' : ';'}</span> : null}
                        {!s.run ? <span className="ssh-badge">einfügen</span> : null}
                        {s.host_id ? <span className="ssh-badge" title="Nur für diesen Server">{s.host_name ?? hostname}</span> : null}
                        <span className="ssh-item-cmd mono">{s.command}</span>
                      </span>
                    </button>
                    <button className={`icon-btn small${s.pinned ? ' on' : ''}`} onClick={() => void pin(s)} aria-pressed={s.pinned}
                      aria-label={s.pinned ? 'Nicht mehr anheften' : 'Über dem Terminal anheften'} title={s.pinned ? 'Angeheftet' : 'Anheften'}>
                      <Icon name={s.pinned ? 'star_filled' : 'star'} size={18} /></button>
                    <button className="icon-btn small" onClick={() => onEdit(s)} aria-label={`${s.name} bearbeiten`} title="Bearbeiten"><Icon name="edit" size={18} /></button>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
      {chosen.length ? (
        <div className="ssh-chain">
          <div className="row between">
            <strong className="body-m">Kette · {chainSteps.length} Schritt{chainSteps.length === 1 ? '' : 'e'}</strong>
            <button className="btn text" onClick={() => setSel([])}>Leeren</button>
          </div>
          <div className="ssh-chain-list body-s">{chosen.map((s, i) => <span key={s.id}>{i ? <Icon name="chevron" size={12} /> : null}{s.name}</span>)}</div>
          <Segmented<Chain> label="Verketten" value={chain} onChange={setChain} options={[{ value: 'and', label: '&& stoppen' }, { value: 'seq', label: '; weiter' }]} />
          <span className="body-s muted">{chain === 'and' ? 'Bei einem Fehler laufen die folgenden Schritte nicht.' : 'Alle Schritte laufen, auch nach einem Fehler.'}</span>
          <div className="row end">
            <button className="icon-btn" title="Als neuen Schnellbefehl speichern" aria-label="Als neuen Schnellbefehl speichern"
              onClick={() => onNew({ name: chosen.map((s) => s.name).join(' + ').slice(0, 60), steps: chainSteps, chain, run: true })}><Icon name="save" /></button>
            <button className="btn filled" disabled={!ready} onClick={() => onRunChain({ title: `Kette aus ${chosen.length} Befehlen`, steps: chainSteps, chain, run: true, fromIds: sel })}>
              <Icon name="player_play" size={18} /> Kette ausführen</button>
          </div>
        </div>
      ) : (
        <p className="body-s muted ssh-panel-hint">Klick = ausführen · <Icon name="add" size={12} /> = zur Kette · Enter in der Suche startet den ersten Treffer</p>
      )}
    </aside>
  );
}

/* ---------------------------------------------------------------- Ausführen mit Bestätigung */
function RunDialog({ plan, hostname, onClose, onRun }: { plan: Plan; hostname: string; onClose: () => void; onRun: (p: Plan) => void }) {
  const [ack, setAck] = useState<Set<number>>(new Set());
  const ask = plan.vars?.ask ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const firstVar = useRef<HTMLInputElement>(null);
  // showModal setzt den Fokus selbst (auf den ersten Knopf) – danach ins erste Feld
  useEffect(() => { const t = window.setTimeout(() => firstVar.current?.focus(), 30); return () => window.clearTimeout(t); }, []);
  const steps = ask.length ? fillSteps(plan.steps, Object.fromEntries(ask.map((n) => [n, cleanVar(values[n] ?? '')]))) : plan.steps;
  const check = plan.run ? steps.map(needsCheck) : steps.map(() => false);
  const open = ask.filter((n) => !cleanVar(values[n] ?? ''));
  const missing = open.length > 0 || check.some((c, i) => c && !ack.has(i));
  const autoUsed = Object.entries(plan.vars?.auto ?? {});
  return (
    <Dialog open title={ask.length ? 'Werte für den Befehl' : check.some(Boolean) ? 'Riskante Schritte bestätigen' : 'Kette ausführen?'} onClose={onClose}
      actions={<>
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className={`btn filled${check.some(Boolean) ? ' danger' : ''}`} autoFocus={!check.some(Boolean) && !ask.length} disabled={missing} onClick={() => onRun({ ...plan, steps })}>
          <Icon name={plan.run ? 'player_play' : 'text_tool'} size={18} /> {plan.run ? 'Ausführen' : 'Einfügen'}</button>
      </>}>
      <p className="body-m mt-0">„{plan.title}“ auf <strong>{hostname}</strong>, {steps.length > 1 ? CHAIN_LABEL[plan.chain] : 'ein Schritt'}:</p>
      {ask.length ? (
        <div className="stack-s">
          {ask.map((n, i) => (
            <div className="field" key={n}><label htmlFor={`sv-${i}`}>{AUTO_VARS[n] ?? n}</label>
              <input id={`sv-${i}`} ref={i === 0 ? firstVar : undefined} className="input mono" value={values[n] ?? ''} spellCheck={false} autoCapitalize="off" maxLength={500}
                onChange={(e) => setValues((x) => ({ ...x, [n]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter' && !missing) onRun({ ...plan, steps }); }} /></div>
          ))}
        </div>
      ) : null}
      {autoUsed.length ? <p className="body-s muted">Automatisch eingesetzt: {autoUsed.map(([k]) => AUTO_VARS[k] ?? k).join(', ')}.</p> : null}
      <ol className="ssh-plan">
        {steps.map((st, i) => (
          <li key={i} className={check[i] ? 'risky' : ''}>
            <code className="mono">{st.cmd}</code>
            {check[i] ? (
              <label className="row body-s"><input type="checkbox" checked={ack.has(i)} onChange={(e) => setAck((x) => { const n = new Set(x); if (e.target.checked) n.add(i); else n.delete(i); return n; })} />
                <span><Icon name="warning" size={14} /> {isRiskyCommand(st.cmd) ? 'Kann Dienste unterbrechen oder Daten ändern' : 'Vorher nachfragen'} – bestätigt</span></label>
            ) : null}
          </li>
        ))}
      </ol>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Anlegen / Bearbeiten */
/**
 * Im Terminal (hostId/hostname gesetzt): Schalter „nur für diesen Server“.
 * Auf der Verwaltungsseite (hosts gesetzt): Auswahl „alle Server“ oder ein bestimmter Server.
 */
export function SnippetDialog({ item, draft, hostId, hostname, hosts, categories, onClose }: {
  item: SshSnippet | null; draft?: Partial<SshSnippet>; hostId: string | undefined; hostname: string; hosts?: Pick<HostItem, 'id' | 'hostname'>[];
  categories: string[]; onClose: (changed: boolean) => void;
}) {
  const src = item ?? draft ?? {};
  const [name, setName] = useState(src.name ?? '');
  const [category, setCategory] = useState(src.category ?? '');
  const [description, setDescription] = useState(src.description ?? '');
  const [scope, setScope] = useState(src.host_id ?? '');
  const [steps, setSteps] = useState<SshSnippetStep[]>(src.steps?.length ? src.steps.map((s) => ({ ...s })) : [{ cmd: '', confirm: false }]);
  const [chain, setChain] = useState<Chain>(src.chain ?? 'and');
  const [onlyHere, setOnlyHere] = useState(item ? item.host_id !== null : false);
  const [run, setRun] = useState(src.run ?? true);
  const [pinned, setPinned] = useState(src.pinned ?? false);
  const { busy, error, save } = useSaver();
  const scopeHost = item?.host_id && item.host_id !== hostId ? item.host_id : hostId ?? null;
  const setStep = (i: number, p: Partial<SshSnippetStep>) => setSteps((x) => x.map((s, j) => (j === i ? { ...s, ...p } : s)));
  const move = (i: number, d: -1 | 1) => setSteps((x) => { const n = [...x]; const [a] = n.splice(i, 1); n.splice(i + d, 0, a!); return n; });
  const valid = steps.filter((s) => s.cmd.trim());
  const vars = placeholders(valid.map((s) => s.cmd));
  const builtin = item?.builtin ? (item.builtin_rev == null ? 'angepasst' : 'mitgeliefert') : null;

  const submit = () => save(async () => {
    const body = { name: name.trim(), category: category.trim(), steps: valid.map((s) => ({ cmd: s.cmd.trim(), confirm: s.confirm })), chain,
      host_id: hosts ? scope || null : onlyHere ? scopeHost : null, run, pinned, description: description.trim() };
    if (item) await api.put(`/api/ssh/snippets/${item.id}`, body); else await api.post('/api/ssh/snippets', body);
    onClose(true);
  }, item ? 'Schnellbefehl gespeichert' : 'Schnellbefehl angelegt');
  const remove = () => save(async () => {
    if (!item || !window.confirm(item.builtin ? `Mitgelieferten Befehl „${item.name}“ ausblenden? Unter SSH → Schnellbefehle lässt er sich wiederherstellen.` : `Schnellbefehl „${item.name}“ löschen?`)) return;
    await api.del(`/api/ssh/snippets/${item.id}`);
    onClose(true);
  }, item?.builtin ? 'Schnellbefehl ausgeblendet' : 'Schnellbefehl gelöscht');

  return (
    <Dialog open wide title={item ? 'Schnellbefehl bearbeiten' : 'Neuer Schnellbefehl'} onClose={() => onClose(false)}
      actions={<>
        {item ? <button className="btn text tone-error" disabled={busy} onClick={() => void remove()}>
          <Icon name={item.builtin ? 'visibility_off' : 'delete'} size={18} /> {item.builtin ? 'Ausblenden' : 'Löschen'}</button> : null}
        <span className="grow" />
        <button className="btn text" onClick={() => onClose(false)}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !name.trim() || !valid.length} onClick={() => void submit()}>Speichern</button>
      </>}>
      <ErrorBanner error={error} />
      {builtin ? (
        <div className="banner tone-info"><Icon name="info" /><div>
          {builtin === 'mitgeliefert'
            ? 'Mitgelieferter Befehl. Sobald du Inhalt änderst, gilt deine Fassung und spätere Aktualisierungen der Werkbank überschreiben sie nicht.'
            : 'Mitgelieferter Befehl, von dir angepasst. Das Original lässt sich unter SSH → Schnellbefehle wiederherstellen.'}
        </div></div>
      ) : null}
      <div className="form-grid two">
        <div className="field"><label htmlFor="sn-name">Name</label>
          <input id="sn-name" className="input" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} placeholder="z. B. Updates einspielen" /></div>
        <div className="field"><label htmlFor="sn-cat">Kategorie</label>
          <input id="sn-cat" className="input" list="sn-cats" value={category} maxLength={40} onChange={(e) => setCategory(e.target.value)} placeholder="z. B. Pakete, Dienste, Logs" />
          <datalist id="sn-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist></div>
      </div>
      <div className="field"><label htmlFor="sn-desc">Beschreibung <span className="muted">(optional)</span></label>
        <input id="sn-desc" className="input" value={description} maxLength={400} onChange={(e) => setDescription(e.target.value)} placeholder="Was der Befehl tut – erscheint als Hinweis in der Liste" /></div>
      {hosts ? (
        <div className="field"><label htmlFor="sn-scope">Gilt für</label>
          <select id="sn-scope" className="select" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">Alle Server</option>
            {hosts.map((h) => <option key={h.id} value={h.id}>Nur {h.hostname}</option>)}
          </select></div>
      ) : null}
      <div className="field">
        <label>Schritte</label>
        <ol className="ssh-steps">
          {steps.map((s, i) => {
            const risky = isRiskyCommand(s.cmd);
            return (
              <li key={i} className="ssh-step">
                <span className="ssh-step-no body-s">{i + 1}</span>
                <input className="input mono grow" value={s.cmd} maxLength={1000} spellCheck={false} autoCapitalize="off" aria-label={`Schritt ${i + 1}`}
                  placeholder={i === 0 ? 'systemctl --failed' : 'nächster Befehl'} onChange={(e) => setStep(i, { cmd: e.target.value.replace(/\r?\n/g, ' ') })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setSteps((x) => [...x.slice(0, i + 1), { cmd: '', confirm: false }, ...x.slice(i + 1)]); } }} />
                <button className={`chip filter${s.confirm || risky ? ' warn' : ''}`} aria-pressed={s.confirm || risky} disabled={risky}
                  title={risky ? 'Riskant erkannt: wird immer vorher bestätigt' : 'Vor dem Ausführen nachfragen'} onClick={() => setStep(i, { confirm: !s.confirm })}>
                  <Icon name="warning" size={14} /> {risky ? 'riskant' : s.confirm ? 'nachfragen' : 'ohne Rückfrage'}</button>
                <button className="icon-btn small" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Nach oben"><Icon name="arrow_up" size={18} /></button>
                <button className="icon-btn small" disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label="Nach unten"><Icon name="arrow_down" size={18} /></button>
                <button className="icon-btn small" disabled={steps.length === 1} onClick={() => setSteps((x) => x.filter((_, j) => j !== i))} aria-label={`Schritt ${i + 1} entfernen`}><Icon name="delete" size={18} /></button>
              </li>
            );
          })}
        </ol>
        <div className="row">
          <button className="btn text" disabled={steps.length >= 20} onClick={() => setSteps((x) => [...x, { cmd: '', confirm: false }])}><Icon name="add" size={18} /> Schritt hinzufügen</button>
          <span className="body-s muted">Enter im Feld legt den nächsten Schritt an.</span>
        </div>
      </div>
      {valid.length > 1 ? (
        <Segmented<Chain> label="Schritte verbinden" value={chain} onChange={setChain}
          options={[{ value: 'and', label: '&& – bei Fehler stoppen' }, { value: 'seq', label: '; – immer weiter' }]} />
      ) : null}
      {valid.length ? <div className="code-out mono ssh-snippet-cmd" aria-label="Vorschau">{compileSteps(valid, chain)}</div> : null}
      <p className="body-s muted mt-0">
        Platzhalter: <code>{'{{Name}}'}</code> wird beim Ausführen abgefragt; <code>{'{{WERKBANK_URL}}'}</code>, <code>{'{{WERKBANK_HOST}}'}</code> und <code>{'{{WERKBANK_SHA256}}'}</code> setzt die Werkbank selbst ein.
        {vars.length ? <> Hier: {vars.map((v) => <code key={v} className="ssh-var">{v}</code>)}</> : null}
      </p>
      <div className="stack-s">
        <label className="checkbox"><input type="checkbox" className="switch" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Über dem Terminal anheften</label>
        {hosts ? null : (
          <label className="checkbox"><input type="checkbox" className="switch" checked={onlyHere} disabled={!scopeHost} onChange={(e) => setOnlyHere(e.target.checked)} />
            Nur für {item?.host_id && item.host_id !== hostId ? item.host_name ?? 'den gewählten Server' : hostname} (sonst auf allen Servern)</label>
        )}
        <label className="checkbox"><input type="checkbox" className="switch" checked={run} onChange={(e) => setRun(e.target.checked)} />
          Sofort ausführen (aus: nur einfügen, zum Ergänzen)</label>
      </div>
    </Dialog>
  );
}
