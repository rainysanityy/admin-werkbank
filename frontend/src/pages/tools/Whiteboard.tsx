/**
 * Whiteboard: gemeinsame Zeichenfläche (Stift, Linie, Pfeil, Rechteck, Ellipse, Text, Notizzettel, Radierer).
 * Zusammenarbeit über kleine Operationen + Long-Polling (siehe backend/src/routes/whiteboard.ts).
 * Alles wird als SVG gezeichnet; Texte nur als Text (kein HTML). Keine style-Attribute (CSP style-src 'self').
 */
import { createElement, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, ApiError, saveBlob } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { Icon } from '../../components/Icon';
import { defaultTarget, SitePicker, SiteRequired, SiteSelect, useSites } from '../../components/sites';
import { TABLER } from '../../components/tabler-icons';
import { OpQueue, type Op, type QueueState } from './opQueue';
import { WB_ICON_GROUPS, iconLabel } from './whiteboardIcons';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, useApi, useSaver, useSnackbar } from '../../components/ui';
import { fmtRelative } from '../../util/format';

export type ElType = 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'note' | 'icon';
export interface El {
  id: string; type: ElType; x: number; y: number; w: number; h: number; points?: number[];
  stroke: string; fill: string; width: number; text?: string; fontSize?: number; z: number;
}
interface BoardInfo { id: string; site_id: string; site_name: string; name: string; seq: string; created_by: string; created_at: string; updated_by: string; updated_at: string; elements: number; online: number }
interface Presence { client: string; name: string; x: number | null; y: number | null; color: string }
type Tool = 'select' | 'hand' | 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'note' | 'icon' | 'eraser';

const COLORS = ['#1f1f1f', '#c62828', '#ef6c00', '#2e7d32', '#1565c0', '#6a1b9a', '#757575'];
const NOTE_COLORS = ['#fff59d', '#ffcc80', '#a5d6a7', '#90caf9', '#f48fb1'];

// Dunkle Darstellung: gespeichert wird immer die helle Farbe, angezeigt wird umgerechnet
// (Striche und Text hell auf dunklem Grund, Notizzettel als gedeckte dunkle Variante).
const hexToHsl = (hex: string): [number, number, number] | null => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, sat, l];
};
const hsl = (h: number, sat: number, l: number) => `hsl(${Math.round(h)} ${Math.round(sat * 100)}% ${Math.round(l * 100)}%)`;
export function ink(c: string, dark: boolean): string {
  if (!dark) return c;
  const v = hexToHsl(c);
  return v ? hsl(v[0], v[1], Math.min(0.92, 0.95 - 0.6 * v[2])) : c;
}
export function paper(c: string, dark: boolean): string {
  if (!dark) return c;
  const v = hexToHsl(c);
  return v ? hsl(v[0], Math.min(0.45, v[1]), 0.18 + 0.2 * v[2]) : c;
}
export const DARK_BG = '#16171b';
const WIDTHS = [2, 4, 8];
const ICON_SIZES = [48, 96, 160];
const CURSOR_COLORS = ['#c62828', '#1565c0', '#2e7d32', '#6a1b9a', '#ef6c00', '#00838f'];
const TOOLS: { id: Tool; label: string; icon: string; key: string }[] = [
  { id: 'select', label: 'Auswählen und verschieben', icon: 'pointer', key: 'v' },
  { id: 'hand', label: 'Fläche verschieben', icon: 'hand', key: 'h' },
  { id: 'pen', label: 'Stift', icon: 'pencil_draw', key: 'p' },
  { id: 'line', label: 'Linie', icon: 'line_tool', key: 'l' },
  { id: 'arrow', label: 'Pfeil', icon: 'arrow_line', key: 'a' },
  { id: 'rect', label: 'Rechteck', icon: 'rect', key: 'r' },
  { id: 'ellipse', label: 'Ellipse', icon: 'circle_shape', key: 'o' },
  { id: 'text', label: 'Text', icon: 'text_tool', key: 't' },
  { id: 'note', label: 'Notizzettel', icon: 'sticky', key: 'n' },
  { id: 'icon', label: 'Icon einfügen', icon: 'icons', key: 'i' },
  { id: 'eraser', label: 'Radierer', icon: 'eraser', key: 'e' },
];

const rid = (n = 16) => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
};
const round = (v: number) => Math.round(v * 10) / 10;

/** Zeilenumbruch für Notizzettel (SVG kennt kein automatisches Umbrechen) */
export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  const perLine = Math.max(4, Math.floor(maxWidth / (fontSize * 0.56)));
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let cur = '';
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      if (!cur) cur = word;
      else if ((cur + ' ' + word).length <= perLine) cur += ' ' + word;
      else { out.push(cur); cur = word; }
      while (cur.length > perLine) { out.push(cur.slice(0, perLine)); cur = cur.slice(perLine); }
    }
    out.push(cur);
  }
  return out;
}

export function bbox(e: El): { x: number; y: number; w: number; h: number } {
  if (e.points && e.points.length >= 2) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < e.points.length; i += 2) {
      const px = e.x + e.points[i]!, py = e.y + e.points[i + 1]!;
      minX = Math.min(minX, px); minY = Math.min(minY, py); maxX = Math.max(maxX, px); maxY = Math.max(maxY, py);
    }
    const pad = e.width / 2 + (e.type === 'arrow' ? 8 : 0);
    return { x: minX - pad, y: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad };
  }
  if (e.type === 'text') {
    const fs = e.fontSize ?? 20;
    const lines = (e.text ?? '').split('\n');
    return { x: e.x, y: e.y, w: Math.max(20, ...lines.map((l) => l.length * fs * 0.56)), h: lines.length * fs * 1.3 };
  }
  return { x: e.x, y: e.y, w: e.w, h: e.h };
}

function penPath(e: El): string {
  const p = e.points ?? [];
  if (p.length < 2) return '';
  let d = `M${e.x + p[0]!} ${e.y + p[1]!}`;
  if (p.length === 2) return `${d} l0.1 0.1`;
  // geglättet: quadratische Kurven über die Mittelpunkte
  for (let i = 2; i < p.length - 2; i += 2) {
    const x1 = e.x + p[i]!, y1 = e.y + p[i + 1]!, x2 = e.x + p[i + 2]!, y2 = e.y + p[i + 3]!;
    d += ` Q${x1} ${y1} ${(x1 + x2) / 2} ${(y1 + y2) / 2}`;
  }
  return `${d} L${e.x + p[p.length - 2]!} ${e.y + p[p.length - 1]!}`;
}

function arrowHead(e: El): string {
  const p = e.points ?? [0, 0, 0, 0];
  const x1 = e.x + p[0]!, y1 = e.y + p[1]!, x2 = e.x + p[p.length - 2]!, y2 = e.y + p[p.length - 1]!;
  const a = Math.atan2(y2 - y1, x2 - x1);
  const len = 10 + e.width * 2.2;
  const l = (s: number) => `${x2 - len * Math.cos(a + s)},${y2 - len * Math.sin(a + s)}`;
  return `${x2},${y2} ${l(0.45)} ${l(-0.45)}`;
}

/** Ein Element als SVG (auch für den Export) */
export function Shape({ e, dark = false }: { e: El; dark?: boolean }): ReactNode {
  const stroke = ink(e.stroke, dark);
  const fill = e.fill === 'none' ? 'transparent' : paper(e.fill, dark);
  const common = { 'data-id': e.id, stroke, strokeWidth: e.width, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (e.type) {
    case 'pen':
      return <path {...common} fill="none" d={penPath(e)} />;
    case 'line':
    case 'arrow': {
      const p = e.points ?? [0, 0, 0, 0];
      return (
        <g data-id={e.id}>
          <line {...common} x1={e.x + p[0]!} y1={e.y + p[1]!} x2={e.x + p[p.length - 2]!} y2={e.y + p[p.length - 1]!} />
          {e.type === 'arrow' ? <polygon data-id={e.id} points={arrowHead(e)} fill={stroke} stroke={stroke} strokeWidth={1} strokeLinejoin="round" /> : null}
        </g>
      );
    }
    case 'rect':
      return <rect {...common} x={e.x} y={e.y} width={e.w} height={e.h} rx={6} fill={fill} />;
    case 'ellipse':
      return <ellipse {...common} cx={e.x + e.w / 2} cy={e.y + e.h / 2} rx={e.w / 2} ry={e.h / 2} fill={fill} />;
    case 'text': {
      const fs = e.fontSize ?? 20;
      return (
        <text data-id={e.id} x={e.x} y={e.y + fs} fill={stroke} fontSize={fs} className="wb-text">
          {(e.text ?? '').split('\n').map((l, i) => <tspan key={i} x={e.x} dy={i === 0 ? 0 : fs * 1.3}>{l || ' '}</tspan>)}
        </text>
      );
    }
    case 'icon': {
      const nodes = TABLER[e.text ?? ''] ?? TABLER['help']!;
      return (
        <g data-id={e.id}>
          <rect data-id={e.id} x={e.x} y={e.y} width={e.w} height={e.h} fill="#000000" fillOpacity={0} />
          <svg data-id={e.id} x={e.x} y={e.y} width={e.w} height={e.h} viewBox="0 0 24 24" fill="none" stroke={stroke}
            strokeWidth={Math.min(3, 1.25 + e.width * 0.2)} strokeLinecap="round" strokeLinejoin="round">
            {nodes.map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs, 'data-id': e.id }))}
          </svg>
        </g>
      );
    }
    case 'note': {
      const fs = e.fontSize ?? 16;
      const lines = wrapText(e.text ?? '', e.w - 24, fs);
      return (
        <g data-id={e.id}>
          <rect data-id={e.id} x={e.x + 3} y={e.y + 4} width={e.w} height={e.h} rx={4} fill="#000000" opacity={dark ? 0.35 : 0.08} />
          <rect data-id={e.id} x={e.x} y={e.y} width={e.w} height={e.h} rx={4} fill={paper(e.fill === 'none' ? NOTE_COLORS[0]! : e.fill, dark)} />
          <text data-id={e.id} x={e.x + 12} y={e.y + 12 + fs} fill={dark ? '#eceef2' : '#1f1f1f'} fontSize={fs} className="wb-text">
            {lines.map((l, i) => <tspan key={i} x={e.x + 12} dy={i === 0 ? 0 : fs * 1.3}>{l || ' '}</tspan>)}
          </text>
        </g>
      );
    }
  }
}

/** Auswahl der eingebauten Icons (gleiche Tabler-Icons wie in der Oberfläche), mit Suche */
function IconPicker({ value, onPick, onClose }: { value: string; onPick: (name: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const groups = useMemo(() => {
    if (!needle) return WB_ICON_GROUPS;
    const all = Object.keys(TABLER).filter((n) => n.includes(needle.replace(/\s+/g, '_')) || iconLabel(n).toLowerCase().includes(needle));
    return [{ name: `Treffer (${all.length})`, icons: all.slice(0, 120) }];
  }, [needle]);
  return (
    <div className="wb-iconpicker card" role="dialog" aria-label="Icon auswählen" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="row between"><span className="title-s">Icon einfügen</span>
        <button className="icon-btn small" aria-label="Schließen" onClick={onClose}><Icon name="close" size={18} /></button></div>
      <input className="input" type="search" autoFocus placeholder="Suchen: server, cloud, user …" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Icon suchen" />
      <div className="wb-icongroups">
        {groups.map((g) => (
          <section key={g.name}>
            <div className="label-m muted">{g.name}</div>
            <div className="wb-icongrid">
              {g.icons.filter((n) => TABLER[n]).map((n) => (
                <button key={n} type="button" className={`icon-btn ${value === n ? 'selected' : ''}`} title={iconLabel(n)} aria-label={iconLabel(n)} onClick={() => onPick(n)}><Icon name={n} /></button>
              ))}
            </div>
          </section>
        ))}
      </div>
      <p className="body-s muted mb-0">Icon wählen, dann auf die Tafel tippen. Farbe und Strichstärke wie beim Zeichnen.</p>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ Übersicht

function BoardList() {
  const [, setParams] = useSearchParams();
  const sites = useSites(null);
  const list = useApi(() => api.get<BoardInfo[]>('/api/whiteboards', sites.query), [sites.site]);
  const [site, setSite] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [del, setDel] = useState<BoardInfo | null>(null);
  const { busy, error, save, setError } = useSaver();
  const create = async () => {
    let id = '';
    const ok = await save(async () => { id = (await api.post<{ id: string }>('/api/whiteboards', { name: name.trim(), ...(site ? { site_id: site } : {}) })).id; }, 'Whiteboard angelegt');
    if (ok) { setCreating(false); setParams({ tafel: id }); }
  };
  return (
    <SiteRequired>
      <SitePicker page={null} />
      <div className="row between wrap">
        <p className="body-m muted mt-0 mb-0">Gemeinsame Tafeln für Skizzen, Netzpläne und Besprechungen. Alle an der Dienststelle mit Zugriff auf das Whiteboard sehen Änderungen sofort.</p>
        {sites.canCreate ? <button className="btn filled" onClick={() => { setName(''); setSite(defaultTarget(sites)); setError(null); setCreating(true); }}><Icon name="add" size={20} /> Neues Whiteboard</button> : null}
      </div>
      <ErrorBanner error={list.error} />
      {list.loading && !list.data ? <ListSkeleton rows={3} /> : null}
      {list.data && list.data.length === 0 ? <EmptyState icon="chalkboard" title="Noch kein Whiteboard"><p className="muted">Legen Sie die erste Tafel an.</p></EmptyState> : null}
      <div className="grid cols-3">
        {(list.data ?? []).map((b) => (
          <div key={b.id} className="card outlined wb-card">
            <button className="wb-card-open" onClick={() => setParams({ tafel: b.id })} aria-label={`${b.name} öffnen`}>
              <span className="tile-icon small tone-secondary"><Icon name="chalkboard" size={22} /></span>
              <span className="stack gap-xs">
                <span className="title-m">{b.name}</span>
                <span className="body-s muted">{b.elements} Elemente · geändert {fmtRelative(b.updated_at)} von {b.updated_by}{sites.showSite ? ` · ${b.site_name}` : ''}</span>
                {b.online ? <span className="chip tone-success chip-inline"><Icon name="users_online" size={14} /> {b.online} gerade dabei</span> : null}
              </span>
            </button>
            {sites.canEdit(b.site_id) ? <button className="icon-btn" title="Löschen" aria-label={`${b.name} löschen`} onClick={() => { setError(null); setDel(b); }}><Icon name="delete" /></button> : null}
          </div>
        ))}
      </div>
      <Dialog open={creating} title="Neues Whiteboard" onClose={() => setCreating(false)}
        actions={<><button className="btn text" onClick={() => setCreating(false)}>Abbrechen</button><button className="btn filled" disabled={busy || !name.trim()} onClick={() => void create()}>Anlegen</button></>}>
        <ErrorBanner error={error} />
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void create(); }}>
          <SiteSelect page={null} id="wb-site" value={site} onChange={setSite} />
          <div className="field"><label htmlFor="wb-name">Name</label><input id="wb-name" className="input" maxLength={120} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Netzplan Außenstelle Nord" /></div>
        </form>
      </Dialog>
      <Dialog open={!!del} title="Whiteboard löschen?" onClose={() => setDel(null)}
        actions={<><button className="btn text" onClick={() => setDel(null)}>Abbrechen</button>
          <button className="btn danger" disabled={busy} onClick={async () => { if (await save(() => api.del(`/api/whiteboards/${del!.id}`), 'Whiteboard gelöscht')) { setDel(null); list.reload(); } }}>Löschen</button></>}>
        <ErrorBanner error={error} />
        <p className="body-m mt-0">„{del?.name}“ wird für alle gelöscht. Das geht nur, wenn Sie die Tafel angelegt haben oder Admin sind.</p>
      </Dialog>
    </SiteRequired>
  );
}

// ------------------------------------------------------------------------------------------------ Tafel

interface View { x: number; y: number; s: number }
type Drag =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'move'; id: string; sx: number; sy: number; ox: number; oy: number; before: El }
  | { kind: 'draw'; el: El; ox: number; oy: number }
  | { kind: 'erase' }
  | { kind: 'place'; x: number; y: number; hit: string | null };

/** Meldet Änderungen, die noch nicht auf dem Server sind (erst wenn ein Versuch fehlgeschlagen ist). */
function SaveBanner({ state, onRetry }: { state: QueueState; onRetry: () => void }) {
  if (!state.retrying && !state.rejected) return null;
  const n = state.retrying ? state.unsaved : state.rejected;
  const reason = state.error instanceof ApiError ? ` (${state.error.message})` : '';
  return (
    <div className={`banner ${state.retrying ? 'tone-warning' : 'tone-error'} wb-save`} role="alert">
      <Icon name="warning" />
      <div className="body-m grow"><strong>{n === 1 ? '1 Änderung ist' : `${n} Änderungen sind`} noch nicht gespeichert.</strong>{' '}
        {state.retrying ? `${n === 1 ? 'Sie wird' : 'Sie werden'} automatisch erneut gesendet. Bitte die Seite so lange offen lassen.`
          : `Der Server hat ${n === 1 ? 'sie' : 'diese'} abgelehnt${reason}. ${n === 1 ? 'Sie ist' : 'Sie sind'} nur in diesem Browser sichtbar.`}</div>
      <button type="button" className="btn text" onClick={onRetry}>Jetzt speichern</button>
    </div>
  );
}

function BoardView({ id }: { id: string }) {
  const { me } = useAuth();
  const snack = useSnackbar();
  const [, setParams] = useSearchParams();
  const client = useMemo(() => rid(12), []);
  const myColor = useMemo(() => CURSOR_COLORS[Math.abs([...me.sub].reduce((a, c) => a * 31 + c.charCodeAt(0), 7)) % CURSOR_COLORS.length]!, [me.sub]);
  const els = useRef(new Map<string, El>());
  const seq = useRef('0');
  const [, setTick] = useState(0);
  const redraw = useCallback(() => setTick((t) => t + 1), []);
  const [name, setName] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [gone, setGone] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [presence, setPresence] = useState<Presence[]>([]);
  const [tool, setTool] = useState<Tool>('pen');
  // Tafel einer anderen Dienststelle: nur ansehen (verschieben, zoomen, exportieren)
  const sites = useSites(null);
  const [siteId, setSiteId] = useState<string>();
  const ro = loaded && !sites.canEdit(siteId);
  const { resolved } = useTheme();
  // Dunkle Tafel: folgt dem Farbschema der Werkbank, lässt sich je Gerät umschalten
  const [darkPref, setDarkPref] = useState<boolean | null>(() => { const v = localStorage.getItem('wb-dark'); return v === null ? null : v === '1'; });
  const dark = darkPref ?? resolved === 'dark';
  const toggleDark = () => { const v = !dark; setDarkPref(v); localStorage.setItem('wb-dark', v ? '1' : '0'); };
  const [color, setColor] = useState(COLORS[0]!);
  const [noteColor, setNoteColor] = useState(NOTE_COLORS[0]!);
  const [width, setWidth] = useState(WIDTHS[1]!);
  const [iconName, setIconName] = useState('server2');
  const [iconPicker, setIconPicker] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditingState] = useState<string | null>(null);
  // Ref spiegelt den Zustand, damit Ereignis-Handler und Long-Polling nie einen veralteten Wert sehen
  const editingRef = useRef<string | null>(null);
  // Textinhalt und Ausgangszustand werden sofort mitgesetzt, nicht erst in einem Effect: sonst zeigt das neue Feld
  // kurz den Text des vorigen Felds, und schnelles Tippen landet hinter diesem alten Text.
  const [editText, setEditTextState] = useState('');
  const editTextRef = useRef('');
  const setEditText = (v: string) => { editTextRef.current = v; setEditTextState(v); };
  const editBefore = useRef<El | null>(null);
  const setEditing = useCallback((v: string | null) => {
    const e = v ? els.current.get(v) : undefined;
    editingRef.current = v;
    editBefore.current = e && e.text ? e : null;
    editTextRef.current = e?.text ?? '';
    setEditTextState(editTextRef.current);
    setEditingState(v);
  }, []);
  const [view, setView] = useState<View>({ x: 0, y: 0, s: 1 });
  const [draft, setDraft] = useState<El | null>(null);
  const drag = useRef<Drag | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const history = useRef<{ undo: { before: El | null; after: El | null }[]; redo: { before: El | null; after: El | null }[] }>({ undo: [], redo: [] });

  // ---- Senden (gebündelt, mit Wiederholung bei Fehlern – siehe opQueue.ts)
  const [save, setSave] = useState<QueueState>({ unsaved: 0, retrying: false, rejected: 0, error: null });
  const queue = useMemo(() => new OpQueue<El>((ops) => api.post(`/api/whiteboards/${id}/ops`, { client, ops }), setSave), [id, client]);
  const send = useCallback((op: Op<El>) => queue.push(op), [queue]);
  // Seite nicht verlassen, solange etwas nur hier im Browser steht
  useEffect(() => {
    if (!save.unsaved) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [save.unsaved]);

  /** Eigene Änderung: lokal anwenden, senden, für Rückgängig merken */
  const commit = useCallback((before: El | null, after: El | null, record = true) => {
    if (ro) return;
    if (after) { els.current.set(after.id, after); send({ op: 'put', el: after }); } else if (before) { els.current.delete(before.id); send({ op: 'del', id: before.id }); }
    if (record) { history.current.undo.push({ before, after }); history.current.undo.splice(0, Math.max(0, history.current.undo.length - 100)); history.current.redo = []; }
    redraw();
  }, [send, redraw, ro]);
  const undo = useCallback(() => {
    const h = history.current.undo.pop(); if (!h) return;
    history.current.redo.push(h);
    commit(h.after, h.before, false);
  }, [commit]);
  const redo = useCallback(() => {
    const h = history.current.redo.pop(); if (!h) return;
    history.current.undo.push(h);
    commit(h.before, h.after, false);
  }, [commit]);

  // ---- Laden + Long-Polling
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const b = await api.get<{ site_id: string; name: string; seq: string; elements: El[]; presence: Presence[] }>(`/api/whiteboards/${id}`);
        if (!alive) return;
        els.current = new Map(b.elements.map((e) => [e.id, e]));
        seq.current = b.seq; setName(b.name); setSiteId(b.site_id); setPresence(b.presence.filter((p) => p.client !== client)); setLoaded(true); redraw();
        // Ansicht auf den Inhalt ausrichten
        if (b.elements.length && svg.current) {
          const bb = b.elements.map(bbox);
          const minX = Math.min(...bb.map((x) => x.x)), minY = Math.min(...bb.map((x) => x.y));
          const maxX = Math.max(...bb.map((x) => x.x + x.w)), maxY = Math.max(...bb.map((x) => x.y + x.h));
          const r = svg.current.getBoundingClientRect();
          const s = Math.min(1.5, Math.max(0.2, Math.min(r.width / (maxX - minX + 120), r.height / (maxY - minY + 120))));
          setView({ s, x: r.width / 2 - ((minX + maxX) / 2) * s, y: r.height / 2 - ((minY + maxY) / 2) * s });
        }
      } catch (e) { if (alive) { if (e instanceof ApiError && e.status === 404) setGone(true); else setError(e); } return; }
      while (alive) {
        try {
          const r = await api.get<{ seq: string; name: string; changes: { id: string; deleted: boolean; data: El }[]; presence: Presence[] }>(
            `/api/whiteboards/${id}/changes`, { after: seq.current, client });
          if (!alive) return;
          const pending = queue.unsavedIds();
          const dragging = drag.current?.kind === 'move' ? drag.current.id : null;
          for (const c of r.changes) {
            if (pending.has(c.id) || c.id === dragging || c.id === editingRef.current) continue; // eigene, noch nicht gesendete Änderung gewinnt lokal
            if (c.deleted) els.current.delete(c.id); else els.current.set(c.id, c.data);
          }
          seq.current = r.seq; setName((n) => (n === r.name ? n : r.name)); setPresence(r.presence);
          if (r.changes.length) redraw();
          setError(null);
        } catch (e) {
          if (!alive) return;
          if (e instanceof ApiError && e.status === 404) { setGone(true); return; }
          setError(e);
          await new Promise((res) => setTimeout(res, 3000));
        }
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, client]);

  // ---- Cursor senden (höchstens 1× pro Sekunde)
  const lastPresence = useRef(0);
  const sendPresence = useCallback((x: number | null, y: number | null) => {
    if (!loaded || ro) return;
    const now = Date.now();
    if (x !== null && now - lastPresence.current < 1000) return;
    lastPresence.current = now;
    api.post(`/api/whiteboards/${id}/presence`, { client, x: x === null ? null : round(x), y: y === null ? null : round(y), color: myColor }).catch(() => undefined);
  }, [id, client, myColor, loaded, ro]);
  useEffect(() => { sendPresence(null, null); }, [sendPresence]);

  // ---- Koordinaten
  const world = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left - view.x) / view.s, y: (e.clientY - r.top - view.y) / view.s };
  };
  const topZ = () => Math.max(0, ...[...els.current.values()].map((e) => e.z)) + 1;
  const hitId = (target: EventTarget | null): string | null => {
    const el = (target as Element | null)?.closest?.('[data-id]');
    const v = el?.getAttribute('data-id') ?? null;
    return v && els.current.has(v) ? v : null;
  };

  // ---- Touch (Tablet/Handy): zwei Finger verschieben und zoomen, Doppeltipp bearbeitet Text
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d0: number; cx0: number; cy0: number; s0: number; vx0: number; vy0: number } | null>(null);
  const lastTap = useRef<{ id: string; t: number } | null>(null);
  const pinchStart = () => {
    const [a, b] = [...pointers.current.values()];
    if (!a || !b) return;
    // laufende Aktion abbrechen: der erste Finger war Teil der Geste, nicht des Zeichnens
    const d = drag.current;
    if (d?.kind === 'move') { els.current.set(d.id, d.before); redraw(); }
    if (d?.kind === 'draw') setDraft(null);
    drag.current = null;
    pinch.current = { d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), cx0: (a.x + b.x) / 2, cy0: (a.y + b.y) / 2, s0: view.s, vx0: view.x, vy0: view.y };
  };
  const pinchMove = () => {
    const pc = pinch.current; const [a, b] = [...pointers.current.values()];
    if (!pc || !a || !b || !svg.current) return;
    const r = svg.current.getBoundingClientRect();
    const s = Math.min(4, Math.max(0.15, pc.s0 * Math.hypot(a.x - b.x, a.y - b.y) / pc.d0));
    const wx = (pc.cx0 - r.left - pc.vx0) / pc.s0, wy = (pc.cy0 - r.top - pc.vy0) / pc.s0;
    const cx = (a.x + b.x) / 2 - r.left, cy = (a.y + b.y) / 2 - r.top;
    setView({ s, x: cx - wx * s, y: cy - wy * s });
  };

  const onDown = (ev: RPointerEvent<SVGSVGElement>) => {
    pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.current.size === 2) { pinchStart(); return; }
    if (pointers.current.size > 2 || pinch.current) return;
    // Klick neben das Textfeld beendet die Bearbeitung und übernimmt den Text (vorher ging er verloren)
    if (editingRef.current) { finishEdit(); return; }
    (ev.target as Element).setPointerCapture?.(ev.pointerId);
    const p = world(ev);
    const hit = hitId(ev.target);
    if (ro || tool === 'hand' || ev.button === 1 || (tool === 'select' && !hit)) {
      if (tool === 'select') setSelected(null);
      drag.current = { kind: 'pan', sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y };
      return;
    }
    if (tool === 'select' && hit) {
      const e = els.current.get(hit)!;
      setSelected(hit);
      drag.current = { kind: 'move', id: hit, sx: p.x, sy: p.y, ox: e.x, oy: e.y, before: e };
      return;
    }
    if (tool === 'eraser') {
      drag.current = { kind: 'erase' };
      if (hit) commit(els.current.get(hit)!, null);
      return;
    }
    if (tool === 'icon') {
      const size = ICON_SIZES[1]!;
      const el: El = { id: rid(), type: 'icon', x: round(p.x - size / 2), y: round(p.y - size / 2), w: size, h: size, stroke: color, fill: 'none', width, text: iconName, z: topZ() };
      commit(null, el);
      setSelected(el.id);
      setTool('select');
      return;
    }
    if (tool === 'text' || tool === 'note') {
      // Erst beim Loslassen anlegen: sonst nimmt der Browser dem neuen Textfeld beim mousedown gleich wieder den Fokus
      drag.current = { kind: 'place', x: p.x, y: p.y, hit };
      return;
    }
    const el: El = { id: rid(), type: tool as ElType, x: round(p.x), y: round(p.y), w: 0, h: 0, stroke: color, fill: 'none', width, z: topZ(),
      ...(tool === 'pen' || tool === 'line' || tool === 'arrow' ? { points: [0, 0] } : {}) };
    drag.current = { kind: 'draw', el, ox: el.x, oy: el.y };
    setDraft(el);
  };

  const onMove = (ev: RPointerEvent<SVGSVGElement>) => {
    if (pointers.current.has(ev.pointerId)) pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinch.current) { pinchMove(); return; }
    const p = world(ev);
    sendPresence(p.x, p.y);
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'pan') { setView((v) => ({ ...v, x: d.vx + ev.clientX - d.sx, y: d.vy + ev.clientY - d.sy })); return; }
    if (d.kind === 'erase') { const hit = hitId(document.elementFromPoint(ev.clientX, ev.clientY)); if (hit) commit(els.current.get(hit)!, null); return; }
    if (d.kind === 'move') {
      const e = els.current.get(d.id); if (!e) return;
      els.current.set(d.id, { ...e, x: round(d.ox + p.x - d.sx), y: round(d.oy + p.y - d.sy) }); redraw();
      return;
    }
    if (d.kind === 'place') return;
    const el = d.el;
    let next: El;
    if (el.type === 'pen') {
      const pts = el.points!;
      const lx = pts[pts.length - 2]!, ly = pts[pts.length - 1]!;
      const nx = round(p.x - el.x), ny = round(p.y - el.y);
      if (Math.hypot(nx - lx, ny - ly) < 1.5 / view.s || pts.length >= 3998) return;
      next = { ...el, points: [...pts, nx, ny] };
    } else if (el.type === 'line' || el.type === 'arrow') {
      next = { ...el, points: [0, 0, round(p.x - el.x), round(p.y - el.y)] };
    } else {
      next = { ...el, x: round(Math.min(d.ox, p.x)), y: round(Math.min(d.oy, p.y)), w: round(Math.abs(p.x - d.ox)), h: round(Math.abs(p.y - d.oy)) };
    }
    drag.current = { ...d, el: next };
    setDraft(next);
  };

  const onUp = (ev: RPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(ev.pointerId);
    if (pinch.current) { if (pointers.current.size < 2) pinch.current = null; drag.current = null; return; }
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'move') {
      const e = els.current.get(d.id);
      if (e && (e.x !== d.before.x || e.y !== d.before.y)) { commit(d.before, e); return; }
      // Doppeltipp (Touch) auf Text oder Notiz öffnet die Bearbeitung
      const now = Date.now();
      if (e && (e.type === 'text' || e.type === 'note') && lastTap.current?.id === e.id && now - lastTap.current.t < 400) { setEditing(e.id); lastTap.current = null; return; }
      lastTap.current = e ? { id: e.id, t: now } : null;
      return;
    }
    if (d.kind === 'place') {
      if (d.hit && els.current.get(d.hit)!.type === tool) { setEditing(d.hit); setSelected(d.hit); return; }
      const p = d;
      const el: El = tool === 'note'
        ? { id: rid(), type: 'note', x: round(p.x - 90), y: round(p.y - 20), w: 200, h: 160, stroke: '#1f1f1f', fill: noteColor, width: 1, text: '', fontSize: 16, z: topZ() }
        : { id: rid(), type: 'text', x: round(p.x), y: round(p.y - 12), w: 0, h: 0, stroke: color, fill: 'none', width: 1, text: '', fontSize: 14 + width * 2, z: topZ() };
      els.current.set(el.id, el);
      setSelected(el.id); setEditing(el.id); redraw();
      return;
    }
    if (d.kind !== 'draw') return;
    setDraft(null);
    const el = d.el;
    const b = bbox(el);
    if ((el.type === 'rect' || el.type === 'ellipse') && (el.w < 4 || el.h < 4)) return;
    if ((el.type === 'line' || el.type === 'arrow') && b.w < 6 && b.h < 6) return;
    commit(null, el);
  };

  // Mausrad zoomt um den Mauszeiger (eigener Listener, damit die Seite nicht mitscrollt)
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = ev.clientX - r.left, my = ev.clientY - r.top;
      setView((v) => {
        const s = Math.min(4, Math.max(0.15, v.s * (ev.deltaY < 0 ? 1.1 : 1 / 1.1)));
        return { s, x: mx - ((mx - v.x) / v.s) * s, y: my - ((my - v.y) / v.s) * s };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [loaded]);
  const zoom = (f: number) => {
    const r = svg.current!.getBoundingClientRect();
    setView((v) => { const s = Math.min(4, Math.max(0.15, v.s * f)); return { s, x: r.width / 2 - ((r.width / 2 - v.x) / v.s) * s, y: r.height / 2 - ((r.height / 2 - v.y) / v.s) * s }; });
  };

  // ---- Tastatur
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing || (e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected && els.current.has(selected)) { commit(els.current.get(selected)!, null); setSelected(null); return; }
      if (e.key === 'Escape') { setSelected(null); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
      if (t) setTool(t.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, selected, undo, redo, commit]);

  // ---- Text bearbeiten (Textfeld über dem Element, im SVG per foreignObject – Position über Attribute, ohne style)
  const editEl = editing ? els.current.get(editing) : undefined;
  /** Übernimmt den Text genau einmal – egal ob über Blur, Klick daneben, Esc oder Werkzeugwechsel ausgelöst */
  const finishEdit = useCallback(() => {
    const id = editingRef.current;
    if (!id) return;
    const e = els.current.get(id);
    const before = editBefore.current;
    const text = editTextRef.current.replace(/\r/g, '').slice(0, 2000);
    setEditing(null);
    if (!e) return;
    if (!text.trim()) { els.current.delete(e.id); if (before) commit(before, null); redraw(); return; }
    if (text === before?.text) { redraw(); return; }
    commit(before, { ...e, text });
  }, [setEditing, commit, redraw]);

  // ---- Export
  const exportSvg = (): { svg: string; w: number; h: number } | null => {
    const list = [...els.current.values()];
    if (!list.length || !svg.current) return null;
    const bb = list.map(bbox);
    const minX = Math.min(...bb.map((x) => x.x)) - 40, minY = Math.min(...bb.map((x) => x.y)) - 40;
    const w = Math.max(...bb.map((x) => x.x + x.w)) - minX + 40, h = Math.max(...bb.map((x) => x.y + x.h)) - minY + 40;
    const layer = svg.current.querySelector('.wb-layer');
    if (!layer) return null;
    const inner = layer.innerHTML;
    return { w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(w)}" height="${Math.ceil(h)}" viewBox="${minX} ${minY} ${w} ${h}" font-family="Inter, Arial, sans-serif"><rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="${dark ? DARK_BG : '#ffffff'}"/>${inner}</svg>` };
  };
  const fileBase = `whiteboard-${name.replace(/[^A-Za-z0-9äöüÄÖÜß_-]+/g, '-').slice(0, 60) || 'tafel'}`;
  const downloadSvg = () => { const x = exportSvg(); if (!x) { snack('Die Tafel ist leer'); return; } saveBlob(new Blob([x.svg], { type: 'image/svg+xml' }), `${fileBase}.svg`); };
  const downloadPng = () => {
    const x = exportSvg(); if (!x) { snack('Die Tafel ist leer'); return; }
    const img = new Image();
    const url = URL.createObjectURL(new Blob([x.svg], { type: 'image/svg+xml' }));
    img.onload = () => {
      const scale = Math.min(2, 8000 / Math.max(x.w, x.h));
      const c = document.createElement('canvas'); c.width = Math.ceil(x.w * scale); c.height = Math.ceil(x.h * scale);
      const ctx = c.getContext('2d')!; ctx.scale(scale, scale); ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      c.toBlob((b) => { if (b) saveBlob(b, `${fileBase}.png`); });
    };
    img.src = url;
  };

  const rename = async (n: string) => {
    const v = n.trim();
    if (!v || v === name) return;
    try { await api.put(`/api/whiteboards/${id}`, { name: v }); setName(v); snack('Umbenannt'); } catch (e) { setError(e); }
  };

  if (gone) return <EmptyState icon="chalkboard" title="Dieses Whiteboard gibt es nicht (mehr)"><button className="btn tonal" onClick={() => setParams({})}>Zur Übersicht</button></EmptyState>;

  const list = [...els.current.values()].sort((a, b) => a.z - b.z);
  const sel = selected ? els.current.get(selected) : undefined;
  const selBox = sel ? bbox(sel) : null;
  const gridSize = 24 * view.s;
  const toolClass = `wb-canvas tool-${ro ? 'hand' : tool}${dark ? ' dark' : ''}`;

  return (
    <div className="wb-shell">
      <div className="wb-topbar">
        <button className="icon-btn" title="Zur Übersicht" aria-label="Zur Übersicht" onClick={() => setParams({})}><Icon name="back" /></button>
        <input className="input wb-title" aria-label="Name des Whiteboards" defaultValue={name} key={name} maxLength={120} readOnly={ro} onBlur={(e) => { if (!ro) void rename(e.target.value); }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <div className="wb-people" aria-label="Gerade dabei">
          <span className="wb-avatar me" title={`${me.name} (Sie)`}>{me.name.split(' ').map((x) => x[0]).join('').slice(0, 2)}</span>
          {presence.map((p) => <span key={p.client} className="wb-avatar" title={p.name}><svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill={p.color} /></svg>{p.name.split(' ').map((x) => x[0]).join('').slice(0, 2)}</span>)}
        </div>
        <div className="row wb-actions">
          {ro ? <span className="chip tone-neutral"><Icon name="eye" size={16} /> nur ansehen</span> : <>
            <button className="icon-btn" title="Rückgängig (Strg+Z)" aria-label="Rückgängig" onClick={undo}><Icon name="undo" /></button>
            <button className="icon-btn" title="Wiederholen (Strg+Y)" aria-label="Wiederholen" onClick={redo}><Icon name="redo" /></button>
          </>}
          <button className="icon-btn" title="Verkleinern" aria-label="Verkleinern" onClick={() => zoom(1 / 1.2)}><Icon name="zoom_out" /></button>
          <span className="body-s muted wb-zoom">{Math.round(view.s * 100)} %</span>
          <button className="icon-btn" title="Vergrößern" aria-label="Vergrößern" onClick={() => zoom(1.2)}><Icon name="zoom_in" /></button>
          <button className={`icon-btn ${dark ? 'selected' : ''}`} aria-pressed={dark} title={dark ? 'Helle Tafel' : 'Dunkle Tafel'} aria-label="Dunkle Tafel" onClick={toggleDark}><Icon name={dark ? 'light' : 'dark'} /></button>
          <button className="btn text" onClick={downloadPng}><Icon name="photo" size={20} /> PNG</button>
          <button className="btn text" onClick={downloadSvg}><Icon name="download" size={20} /> SVG</button>
        </div>
      </div>
      <ErrorBanner error={error} />
      <SaveBanner state={save} onRetry={() => queue.retryNow()} />
      <div className="wb-stage">
        {ro ? null : <div className="wb-tools" role="toolbar" aria-label="Werkzeuge">
          {TOOLS.map((t) => (
            <button key={t.id} className={`icon-btn ${tool === t.id ? 'selected' : ''}`} aria-pressed={tool === t.id} title={`${t.label} (${t.key.toUpperCase()})`} aria-label={t.label}
              onClick={() => { if (t.id === 'icon') { setIconPicker((o) => !o); setTool('icon'); return; } setIconPicker(false); setTool(t.id); if (t.id !== 'select') setSelected(null); }}><Icon name={t.icon} /></button>
          ))}
          {sel?.type === 'icon' ? (
            <>
              <span className="wb-sep" />
              {ICON_SIZES.map((sz, i) => (
                <button key={sz} className={`wb-swatch ${Math.round(sel.w) === sz ? 'selected' : ''}`} aria-label={`Icon-Größe ${['klein', 'mittel', 'groß'][i]}`} title={`Größe ${['S', 'M', 'L'][i]}`}
                  onClick={() => commit(sel, { ...sel, x: round(sel.x + (sel.w - sz) / 2), y: round(sel.y + (sel.h - sz) / 2), w: sz, h: sz })}>
                  <span className="label-m">{['S', 'M', 'L'][i]}</span>
                </button>
              ))}
            </>
          ) : null}
          <span className="wb-sep" />
          {(tool === 'note' ? NOTE_COLORS : COLORS).map((c) => (
            <button key={c} className={`wb-swatch ${(tool === 'note' ? noteColor : color) === c ? 'selected' : ''}`} aria-label={`Farbe ${c}`} title={c}
              onClick={() => {
                if (tool === 'note') setNoteColor(c); else setColor(c);
                if (sel && sel.type !== 'note' && tool !== 'note') commit(sel, { ...sel, stroke: c });
                if (sel && sel.type === 'note' && tool === 'note') commit(sel, { ...sel, fill: c });
              }}>
              <svg width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill={tool === 'note' ? paper(c, dark) : ink(c, dark)} stroke="#00000033" /></svg>
            </button>
          ))}
          <span className="wb-sep" />
          {WIDTHS.map((w) => (
            <button key={w} className={`wb-swatch ${width === w ? 'selected' : ''}`} aria-label={`Strichstärke ${w}`} title={`Strichstärke ${w}`}
              onClick={() => { setWidth(w); if (sel && sel.type !== 'note' && sel.type !== 'text') commit(sel, { ...sel, width: w }); }}>
              <svg width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r={1 + w} fill="currentColor" /></svg>
            </button>
          ))}
        </div>}
        {iconPicker ? (
          <IconPicker value={iconName} onClose={() => setIconPicker(false)}
            onPick={(n) => { setIconName(n); setIconPicker(false); if (sel?.type === 'icon') commit(sel, { ...sel, text: n }); else { setTool('icon'); setSelected(null); } }} />
        ) : null}
        <svg ref={svg} className={toolClass} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => sendPresence(null, null)}
          onDoubleClick={(ev) => { if (ro) return; const hit = hitId(ev.target); const e = hit ? els.current.get(hit) : undefined; if (e && (e.type === 'text' || e.type === 'note')) { setSelected(hit); setEditing(hit); } }}
          role="img" aria-label={`Whiteboard ${name}`}>
          <defs>
            <pattern id="wb-grid" width={gridSize} height={gridSize} patternUnits="userSpaceOnUse" x={view.x % gridSize} y={view.y % gridSize}>
              <circle cx={1} cy={1} r={1} fill={dark ? '#3a3d46' : '#c8c8d0'} />
            </pattern>
          </defs>
          <rect x={0} y={0} width="100%" height="100%" fill="url(#wb-grid)" />
          <g transform={`translate(${view.x} ${view.y}) scale(${view.s})`}>
            <g className="wb-layer">
              {list.map((e) => (e.id === editing && e.type === 'text' ? null : <Shape key={e.id} e={e} dark={dark} />))}
            </g>
            {draft ? <g className="wb-draft"><Shape e={draft} dark={dark} /></g> : null}
            {selBox && tool === 'select' ? <rect className="wb-selection" x={selBox.x - 6} y={selBox.y - 6} width={selBox.w + 12} height={selBox.h + 12} rx={6} /> : null}
            {editEl ? (
              <foreignObject x={editEl.type === 'note' ? editEl.x : editEl.x - 4} y={editEl.type === 'note' ? editEl.y : editEl.y - 4}
                width={editEl.type === 'note' ? editEl.w : Math.max(260, bbox({ ...editEl, text: editText }).w + 40)} height={editEl.type === 'note' ? editEl.h : Math.max(48, bbox({ ...editEl, text: editText }).h + 24)}>
                <textarea className={`wb-editor ${editEl.type}`} autoFocus value={editText} maxLength={2000} aria-label="Text"
                  onChange={(e) => setEditText(e.target.value)} onBlur={finishEdit}
                  onKeyDown={(e) => { if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }}
                  onPointerDown={(e) => e.stopPropagation()} />
              </foreignObject>
            ) : null}
            {presence.filter((p) => p.x !== null && p.y !== null).map((p) => (
              <g key={p.client} transform={`translate(${p.x} ${p.y}) scale(${1 / view.s})`} className="wb-cursor" aria-hidden="true">
                <path d="M0 0 L0 16 L4.5 12 L7.5 19 L10 18 L7 11 L13 11 Z" fill={p.color} stroke="#ffffff" strokeWidth={1.2} />
                <rect x={12} y={16} width={p.name.length * 7 + 12} height={20} rx={10} fill={p.color} />
                <text x={18} y={30} fontSize={12} fill="#ffffff" className="wb-cursor-name">{p.name}</text>
              </g>
            ))}
          </g>
        </svg>
        {!loaded && !error ? <div className="wb-loading"><ListSkeleton rows={2} /></div> : null}
      </div>
      {ro ? <p className="body-s muted wb-hint">Tafel einer anderen Dienststelle: nur ansehen. Ziehen verschiebt, Mausrad oder zwei Finger zoomen.</p> : <>
      <p className="body-s muted wb-hint wb-hint-touch">Tipp: Mit zwei Fingern verschieben und zoomen. Doppeltipp auf Text oder Notiz bearbeitet sie (Auswahlwerkzeug).</p>
      <p className="body-s muted wb-hint wb-hint-mouse">Tipp: Mausrad zoomt. Verschieben mit der Hand (H) oder durch Ziehen auf leerer Fläche im Auswahlmodus (V). Doppelklick bearbeitet Text, Entf löscht die Auswahl, Strg+Z macht rückgängig.</p>
      </>}
    </div>
  );
}

export default function Whiteboard() {
  const [params] = useSearchParams();
  const id = params.get('tafel');
  if (id && /^[0-9a-f-]{36}$/i.test(id)) return <BoardView key={id} id={id} />;
  return <BoardList />;
}

