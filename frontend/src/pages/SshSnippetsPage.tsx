/**
 * SSH → Schnellbefehle: eigene Schnellbefehle ohne offene Verbindung anlegen, bearbeiten, ordnen und kategorisieren
 * (für alle Server oder einen Server). Dazu die mitgelieferten Befehle (Patch-Agent, Härtung prüfen):
 * ausblenden, anpassen, wiederherstellen.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { HostItem, SshSnippet, SshSnippetBuiltin } from '../api/types';
import { Icon } from '../components/Icon';
import { useSites } from '../components/sites';
import { EmptyState, ErrorBanner, ListSkeleton, PageHead, useApi, useSnackbar } from '../components/ui';
import { isRiskyCommand } from '../util/riskyCommand';
import { placeholders } from '../util/snippetVars';
import { SnippetDialog } from './SshSnippets';

const toBody = (s: SshSnippet, patch: Partial<SshSnippet> = {}) => {
  const x = { ...s, ...patch };
  return { name: x.name, category: x.category, description: x.description ?? '', steps: x.steps, chain: x.chain, host_id: x.host_id, run: x.run, pinned: x.pinned };
};
const STATE: Record<SshSnippetBuiltin['state'], { label: string; tone: string }> = {
  active: { label: 'aktiv', tone: 'tone-success' },
  changed: { label: 'angepasst', tone: 'tone-secondary' },
  hidden: { label: 'ausgeblendet', tone: 'tone-neutral' },
};

export default function SshSnippetsPage() {
  const snack = useSnackbar();
  const { canEdit } = useSites('server');
  const list = useApi(() => api.get<SshSnippet[]>('/api/ssh/snippets'), []);
  const hosts = useApi(() => api.get<HostItem[]>('/api/hosts'), []);
  const builtins = useApi(() => api.get<SshSnippetBuiltin[]>('/api/ssh/snippet-builtins'), []);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState('');
  const [edit, setEdit] = useState<SshSnippet | { draft: Partial<SshSnippet> } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [order, setOrder] = useState<string[] | null>(null);

  const items = useMemo(() => {
    const all = list.data ?? [];
    if (!order) return all;
    return [...all].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }, [list.data, order]);
  const hostList = useMemo(() => (hosts.data ?? []).filter((h) => canEdit(h.site_id)).sort((a, b) => a.hostname.localeCompare(b.hostname)), [hosts.data, canEdit]);
  const categories = useMemo(() => [...new Set(items.map((s) => s.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de')), [items]);
  const needle = q.trim().toLowerCase();
  const shown = items.filter((s) => (!needle || `${s.name} ${s.category} ${s.description ?? ''} ${s.command}`.toLowerCase().includes(needle))
    && (scope === '' || (scope === 'global' ? !s.host_id : s.host_id === scope)));
  const groups = useMemo(() => {
    const m = new Map<string, SshSnippet[]>();
    for (const s of shown) m.set(s.category, [...(m.get(s.category) ?? []), s]);
    return [...m.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'de')));
  }, [shown]);
  const reload = () => { setOrder(null); list.reload(); builtins.reload(); };

  /** innerhalb der Kategorie verschieben (gespeichert wird die Reihenfolge aller eigenen Befehle) */
  const move = async (s: SshSnippet, d: -1 | 1) => {
    const same = items.filter((x) => x.category === s.category);
    const i = same.findIndex((x) => x.id === s.id);
    const other = same[i + d];
    if (!other) return;
    const ids = items.map((x) => x.id);
    const a = ids.indexOf(s.id); const b = ids.indexOf(other.id);
    [ids[a], ids[b]] = [ids[b]!, ids[a]!];
    setOrder(ids);
    try { await api.put('/api/ssh/snippets-order', { ids }); list.reload(); } catch (e) { setErr(e); setOrder(null); }
  };
  const pin = async (s: SshSnippet) => {
    try { await api.put(`/api/ssh/snippets/${s.id}/pin`, { pinned: !s.pinned }); list.reload(); } catch (e) { setErr(e); }
  };
  const remove = async (s: SshSnippet) => {
    if (!window.confirm(s.builtin ? `Mitgelieferten Befehl „${s.name}“ ausblenden? Er lässt sich unten wiederherstellen.` : `Schnellbefehl „${s.name}“ löschen?`)) return;
    try { await api.del(`/api/ssh/snippets/${s.id}`); snack(s.builtin ? 'Ausgeblendet' : 'Gelöscht'); reload(); } catch (e) { setErr(e); }
  };
  const renameCategory = async (cat: string) => {
    const name = window.prompt(`Kategorie „${cat || 'Ohne Kategorie'}“ umbenennen in:`, cat)?.trim();
    if (name === undefined || name === cat) return;
    if (name.length > 40) { snack('Höchstens 40 Zeichen', true); return; }
    try {
      for (const s of items.filter((x) => x.category === cat)) await api.put(`/api/ssh/snippets/${s.id}`, toBody(s, { category: name }));
      snack('Kategorie umbenannt'); reload();
    } catch (e) { setErr(e); reload(); }
  };
  const restore = async (key?: string) => {
    try { await api.post('/api/ssh/snippet-builtins/restore', key ? { key } : {}); snack(key ? 'Wiederhergestellt' : 'Alle wiederhergestellt'); reload(); } catch (e) { setErr(e); }
  };
  const hiddenCount = (builtins.data ?? []).filter((b) => b.state === 'hidden').length;

  return (
    <>
      <PageHead title="SSH-Schnellbefehle" sub="Vorab anlegen und ordnen – im Terminal stehen sie in der Seitenleiste, angeheftete (★) als Knöpfe über dem Terminal.">
        <Link className="btn outlined" to="/ssh"><Icon name="terminal" size={20} /> SSH</Link>
        <button className="btn filled" onClick={() => setEdit({ draft: {} })}><Icon name="add" size={20} /> Neuer Schnellbefehl</button>
      </PageHead>
      <ErrorBanner error={list.error ?? err} />
      <div className="row wrap snip-toolbar">
        <div className="search grow"><Icon name="search" />
          <input className="input" type="search" value={q} placeholder="Name, Befehl, Kategorie …" aria-label="Schnellbefehle durchsuchen" onChange={(e) => setQ(e.target.value)} /></div>
        <select className="select snip-scope" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Gilt für">
          <option value="">Alle Befehle</option>
          <option value="global">Nur für alle Server</option>
          {hostList.filter((h) => items.some((s) => s.host_id === h.id)).map((h) => <option key={h.id} value={h.id}>Nur {h.hostname}</option>)}
        </select>
      </div>
      {list.loading && !list.data ? <ListSkeleton /> : null}
      {list.data && !items.length ? (
        <EmptyState icon="bolt" title="Noch keine Schnellbefehle">
          <button className="btn tonal" onClick={() => setEdit({ draft: {} })}><Icon name="add" size={18} /> Ersten Befehl anlegen</button>
        </EmptyState>
      ) : null}
      {items.length && !shown.length ? <p className="body-m muted">Nichts gefunden.</p> : null}
      <div className="snip-groups">
        {groups.map(([cat, group]) => (
          <section key={cat || '-'} className="card outlined snip-group">
            <div className="row between snip-group-head">
              <h2 className="title-m mb-0"><Icon name="folder" size={20} /> {cat || 'Ohne Kategorie'} <span className="body-m muted">{group.length}</span></h2>
              <button className="btn text" onClick={() => void renameCategory(cat)}><Icon name="edit" size={18} /> {cat ? 'Umbenennen' : 'Kategorie geben'}</button>
            </div>
            <ul className="snip-list">
              {group.map((s, i) => {
                const risky = s.steps.some((st) => st.confirm || isRiskyCommand(st.cmd));
                const vars = placeholders(s.steps.map((st) => st.cmd)).filter((v) => !v.startsWith('WERKBANK_'));
                const sorted = !needle && scope === '';
                return (
                  <li key={s.id} className="snip-row">
                    <div className="snip-move">
                      <button className="icon-btn small" disabled={!sorted || i === 0} onClick={() => void move(s, -1)} aria-label={`${s.name} nach oben`} title="Nach oben"><Icon name="arrow_up" size={18} /></button>
                      <button className="icon-btn small" disabled={!sorted || i === group.length - 1} onClick={() => void move(s, 1)} aria-label={`${s.name} nach unten`} title="Nach unten"><Icon name="arrow_down" size={18} /></button>
                    </div>
                    <button className="snip-main" onClick={() => setEdit(s)} title="Bearbeiten">
                      <span className="snip-name">
                        {risky ? <Icon name="warning" size={16} /> : null}<strong>{s.name}</strong>
                        <span className="ssh-badge">{s.host_id ? `nur ${s.host_name ?? 'ein Server'}` : 'alle Server'}</span>
                        {s.steps.length > 1 ? <span className="ssh-badge">{s.steps.length} Schritte {s.chain === 'and' ? '&&' : ';'}</span> : null}
                        {!s.run ? <span className="ssh-badge">einfügen</span> : null}
                        {s.builtin ? <span className="ssh-badge snip-builtin">{s.builtin_rev == null ? 'mitgeliefert, angepasst' : 'mitgeliefert'}</span> : null}
                        {vars.length ? <span className="ssh-badge" title="Wird beim Ausführen abgefragt">fragt: {vars.join(', ')}</span> : null}
                      </span>
                      {s.description ? <span className="body-s snip-desc">{s.description}</span> : null}
                      <span className="mono snip-cmd">{s.command}</span>
                    </button>
                    <div className="snip-actions">
                      <button className={`icon-btn small${s.pinned ? ' on' : ''}`} onClick={() => void pin(s)} aria-pressed={s.pinned}
                        aria-label={s.pinned ? `${s.name} nicht mehr anheften` : `${s.name} über dem Terminal anheften`} title={s.pinned ? 'Angeheftet' : 'Über dem Terminal anheften'}>
                        <Icon name={s.pinned ? 'star_filled' : 'star'} size={20} /></button>
                      <button className="icon-btn small" onClick={() => setEdit(s)} aria-label={`${s.name} bearbeiten`} title="Bearbeiten"><Icon name="edit" size={20} /></button>
                      <button className="icon-btn small" onClick={() => void remove(s)} aria-label={s.builtin ? `${s.name} ausblenden` : `${s.name} löschen`} title={s.builtin ? 'Ausblenden' : 'Löschen'}>
                        <Icon name={s.builtin ? 'visibility_off' : 'delete'} size={20} /></button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {needle || scope ? <p className="body-s muted">Sortieren geht ohne Suche und Filter.</p> : null}

      <section className="card outlined snip-group">
        <div className="row between snip-group-head">
          <h2 className="title-m mb-0"><Icon name="shield_check" size={20} /> Mitgeliefert</h2>
          {hiddenCount ? <button className="btn tonal" onClick={() => void restore()}><Icon name="undo" size={18} /> Alle ausgeblendeten wiederherstellen ({hiddenCount})</button> : null}
        </div>
        <p className="body-s muted mt-0">
          Fertige Befehle für Patch-Agent und Härtungsprüfung. Sie gehören dir wie eigene: anpassen, anheften, ausblenden.
          Platzhalter wie die Werkbank-Adresse setzt die Werkbank beim Ausführen ein; das Agent-Token wird im Terminal unsichtbar abgefragt und nie gespeichert.
        </p>
        <ErrorBanner error={builtins.error} />
        <ul className="snip-list">
          {(builtins.data ?? []).map((b) => (
            <li key={b.key} className="snip-row">
              <div className="snip-main static">
                <span className="snip-name"><strong>{b.name}</strong><span className="ssh-badge">{b.category}</span>
                  <span className={`chip status ${STATE[b.state].tone}`}>{STATE[b.state].label}</span></span>
                <span className="body-s snip-desc">{b.description}</span>
              </div>
              <div className="snip-actions">
                {b.state === 'hidden' ? <button className="btn text" onClick={() => void restore(b.key)}><Icon name="undo" size={18} /> Wiederherstellen</button> : null}
                {b.state === 'changed' ? <button className="btn text" onClick={() => { if (window.confirm(`„${b.name}“ auf das Original zurücksetzen? Deine Änderungen gehen verloren.`)) void restore(b.key); }}>
                  <Icon name="undo" size={18} /> Original</button> : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {edit ? (
        <SnippetDialog item={'id' in edit ? edit : null} draft={'draft' in edit ? edit.draft : undefined} hostId={undefined} hostname=""
          hosts={hostList} categories={categories} onClose={(changed) => { setEdit(null); if (changed) reload(); }} />
      ) : null}
    </>
  );
}
