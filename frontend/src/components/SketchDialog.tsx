/**
 * Zeichnen direkt in der Doku: kleine Zeichenfläche mit den Formen des Whiteboards
 * (Stift, Linie, Pfeil, Rechteck, Ellipse, Text, Radierer). Auf Wunsch lässt sich eine
 * Whiteboard-Tafel übernehmen und weiter bearbeiten. Ergebnis: PNG fürs Dokument + die
 * Elemente (damit die Zeichnung später erneut bearbeitet werden kann).
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { api } from '../api/client';
import { bbox, Shape, type El, type ElType } from '../pages/tools/Whiteboard';
import { Icon } from './Icon';
import { Dialog, ErrorBanner } from './ui';

type Tool = 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'eraser';
const TOOLS: { id: Tool; label: string; icon: string }[] = [
  { id: 'pen', label: 'Stift', icon: 'pencil_draw' }, { id: 'line', label: 'Linie', icon: 'line_tool' },
  { id: 'arrow', label: 'Pfeil', icon: 'arrow_line' }, { id: 'rect', label: 'Rechteck', icon: 'rect' },
  { id: 'ellipse', label: 'Ellipse', icon: 'circle_shape' }, { id: 'text', label: 'Text', icon: 'text_tool' },
  { id: 'eraser', label: 'Radierer (Element antippen)', icon: 'eraser' },
];
const COLORS = ['#1f1f1f', '#c62828', '#ef6c00', '#2e7d32', '#1565c0', '#6a1b9a', '#757575'];
const WIDTHS = [2, 4, 8];
const W = 1200, H = 720;
const rid = () => Math.random().toString(36).slice(2, 12);

interface BoardInfo { id: string; name: string; elements: number }

/** Elemente als PNG (weißer Hintergrund, auf den Inhalt zugeschnitten, max. 1600 px breit) */
export async function sketchToPng(layer: SVGGElement, els: El[]): Promise<string> {
  const bb = els.map(bbox);
  const minX = Math.min(...bb.map((b) => b.x)) - 24, minY = Math.min(...bb.map((b) => b.y)) - 24;
  const w = Math.max(...bb.map((b) => b.x + b.w)) - minX + 24, h = Math.max(...bb.map((b) => b.y + b.h)) - minY + 24;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(w)}" height="${Math.ceil(h)}" viewBox="${minX} ${minY} ${w} ${h}" font-family="Inter, Arial, sans-serif"><rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="#ffffff"/>${layer.innerHTML}</svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, fail) => { img.onload = () => ok(); img.onerror = () => fail(new Error('Zeichnung konnte nicht umgewandelt werden')); img.src = url; });
    const scale = Math.min(2, 1600 / w, 4000 / h);
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w * scale)); c.height = Math.max(1, Math.ceil(h * scale));
    const ctx = c.getContext('2d')!; ctx.scale(scale, scale); ctx.drawImage(img, 0, 0);
    return c.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}

/** Whiteboard-Elemente in die Zeichenfläche einpassen */
function fitInto(els: El[]): El[] {
  if (!els.length) return [];
  const bb = els.map(bbox);
  const minX = Math.min(...bb.map((b) => b.x)), minY = Math.min(...bb.map((b) => b.y));
  const w = Math.max(...bb.map((b) => b.x + b.w)) - minX, h = Math.max(...bb.map((b) => b.y + b.h)) - minY;
  const s = Math.min(1, (W - 80) / Math.max(1, w), (H - 80) / Math.max(1, h));
  const ox = (W - w * s) / 2, oy = (H - h * s) / 2;
  return els.map((e) => ({
    ...e, id: rid(), x: ox + (e.x - minX) * s, y: oy + (e.y - minY) * s, w: e.w * s, h: e.h * s, width: Math.max(1, e.width * s),
    ...(e.points ? { points: e.points.map((p) => p * s) } : {}), ...(e.fontSize ? { fontSize: Math.max(8, e.fontSize * s) } : {}),
  }));
}

export function SketchDialog({ initial, onClose, onInsert }: { initial: El[] | null; onClose: () => void; onInsert: (png: string, els: El[]) => void }) {
  const [els, setEls] = useState<El[]>(() => initial ?? []);
  const [past, setPast] = useState<El[][]>([]);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(COLORS[0]!);
  const [width, setWidth] = useState(4);
  const [draft, setDraft] = useState<El | null>(null);
  const [textAt, setTextAt] = useState<{ x: number; y: number; value: string } | null>(null);
  const [boards, setBoards] = useState<BoardInfo[] | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const layer = useRef<SVGGElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const textRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (textAt) textRef.current?.focus(); }, [textAt]);

  const commit = (next: El[]) => { setPast((p) => [...p.slice(-60), els]); setEls(next); };
  const undo = () => { const prev = past[past.length - 1]; if (!prev) return; setPast((p) => p.slice(0, -1)); setEls(prev); };
  const pt = (ev: { clientX: number; clientY: number }) => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m);
    return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
  };
  const z = () => Math.max(0, ...els.map((e) => e.z)) + 1;

  const onDown = (ev: RPointerEvent<SVGSVGElement>) => {
    if (textAt) { finishText(); return; }
    const p = pt(ev);
    if (tool === 'eraser') {
      const id = (ev.target as Element).closest('[data-id]')?.getAttribute('data-id');
      if (id) commit(els.filter((e) => e.id !== id));
      return;
    }
    if (tool === 'text') { ev.preventDefault(); setTextAt({ ...p, value: '' }); return; }
    (ev.target as Element).setPointerCapture?.(ev.pointerId);
    start.current = p;
    const base = { id: rid(), stroke: color, fill: 'none', width, z: z() };
    if (tool === 'pen') setDraft({ ...base, type: 'pen', x: p.x, y: p.y, w: 0, h: 0, points: [0, 0] });
    else if (tool === 'line' || tool === 'arrow') setDraft({ ...base, type: tool as ElType, x: p.x, y: p.y, w: 0, h: 0, points: [0, 0, 0, 0] });
    else setDraft({ ...base, type: tool as ElType, x: p.x, y: p.y, w: 1, h: 1 });
  };
  const onMove = (ev: RPointerEvent<SVGSVGElement>) => {
    if (!draft || !start.current) return;
    const p = pt(ev); const s = start.current;
    if (draft.type === 'pen') setDraft({ ...draft, points: [...(draft.points ?? []), p.x - draft.x, p.y - draft.y] });
    else if (draft.type === 'line' || draft.type === 'arrow') setDraft({ ...draft, points: [0, 0, p.x - s.x, p.y - s.y] });
    else setDraft({ ...draft, x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
  };
  const onUp = () => {
    if (!draft) return;
    const tiny = (draft.type === 'rect' || draft.type === 'ellipse') && draft.w < 4 && draft.h < 4;
    if (!tiny) commit([...els, draft]);
    setDraft(null); start.current = null;
  };
  const finishText = () => {
    if (!textAt) return;
    if (textAt.value.trim()) {
      commit([...els, { id: rid(), type: 'text', x: textAt.x, y: textAt.y - 14, w: 0, h: 0, stroke: color, fill: 'none', width: 2, z: z(),
        text: textAt.value.slice(0, 500), fontSize: 16 + width * 2 }]);
    }
    setTextAt(null);
  };

  const loadBoards = () => { setErr(null); api.get<BoardInfo[]>('/api/whiteboards').then(setBoards).catch((e) => setErr(e)); };
  const takeBoard = async (b: BoardInfo) => {
    try {
      const d = await api.get<{ elements: El[] }>(`/api/whiteboards/${b.id}`);
      commit([...els, ...fitInto(d.elements)]); setBoards(null);
    } catch (e) { setErr(e); }
  };
  const insert = async () => {
    if (!els.length || !layer.current) return;
    setBusy(true);
    try { onInsert(await sketchToPng(layer.current, els), els); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const textPos = useMemo(() => {
    if (!textAt || !svg.current) return null;
    const r = svg.current.getBoundingClientRect();
    return { left: (textAt.x / W) * r.width, top: (textAt.y / H) * r.height - 16 };
  }, [textAt]);

  return (
    <Dialog open wide title={initial ? 'Zeichnung bearbeiten' : 'Zeichnung einfügen'} onClose={onClose}
      actions={<>
        <button className="btn text" onClick={loadBoards}><Icon name="chalkboard" size={20} /> Vom Whiteboard übernehmen</button>
        <span className="grow" />
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={!els.length || busy} onClick={() => void insert()}><Icon name="check" size={20} /> {initial ? 'Übernehmen' : 'Einfügen'}</button>
      </>}>
      <ErrorBanner error={err} />
      {boards ? (
        <div className="sk-boards card outlined">
          <div className="row between"><strong>Tafel auswählen</strong><button className="icon-btn small" onClick={() => setBoards(null)} aria-label="Schließen"><Icon name="close" size={18} /></button></div>
          {boards.length === 0 ? <p className="muted body-m">Noch keine Whiteboard-Tafeln.</p> : null}
          <div className="list">
            {boards.map((b) => (
              <button key={b.id} type="button" className="list-item" onClick={() => void takeBoard(b)}>
                <Icon name="chalkboard" /><div><div className="body-m"><strong>{b.name}</strong></div><div className="meta"><span>{b.elements} Elemente</span></div></div><span />
              </button>
            ))}
          </div>
          <p className="body-s muted mt-0 mb-0">Die Tafel wird als Kopie eingefügt und kann hier weiter bearbeitet werden. Das Whiteboard selbst bleibt unverändert.</p>
        </div>
      ) : null}
      <div className="sk-toolbar" role="toolbar" aria-label="Zeichenwerkzeuge">
        <div className="sk-group">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" className={`icon-btn small${tool === t.id ? ' active' : ''}`} aria-pressed={tool === t.id} title={t.label} aria-label={t.label} onClick={() => setTool(t.id)}>
              <Icon name={t.icon} size={20} /></button>
          ))}
        </div>
        <div className="sk-group">
          {COLORS.map((c) => (
            <button key={c} type="button" className={`sk-color${color === c ? ' sel' : ''}`} aria-pressed={color === c} aria-label={`Farbe ${c}`} onClick={() => setColor(c)}>
              <svg width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r="8" fill={c} /></svg></button>
          ))}
        </div>
        <div className="sk-group">
          {WIDTHS.map((w) => (
            <button key={w} type="button" className={`icon-btn small${width === w ? ' active' : ''}`} aria-pressed={width === w} aria-label={`Strichstärke ${w}`} onClick={() => setWidth(w)}>
              <svg width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r={1 + w} fill="currentColor" /></svg></button>
          ))}
        </div>
        <div className="sk-group">
          <button type="button" className="icon-btn small" disabled={!past.length} onClick={undo} title="Rückgängig" aria-label="Rückgängig"><Icon name="undo" size={20} /></button>
          <button type="button" className="icon-btn small" disabled={!els.length} onClick={() => commit([])} title="Alles löschen" aria-label="Alles löschen"><Icon name="delete" size={20} /></button>
        </div>
      </div>
      <div className="sk-stage">
        <svg ref={svg} className={`sk-canvas tool-${tool}`} viewBox={`0 0 ${W} ${H}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          role="img" aria-label="Zeichenfläche">
          <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
          <g ref={layer}>{[...els].sort((a, b) => a.z - b.z).map((e) => <Shape key={e.id} e={e} />)}</g>
          {draft ? <Shape e={draft} /> : null}
        </svg>
        {textAt && textPos ? (
          <input ref={textRef} className="input sk-text" value={textAt.value} placeholder="Text, Enter = fertig" maxLength={500}
            style={{ left: textPos.left, top: textPos.top }}
            onChange={(e) => setTextAt({ ...textAt, value: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') finishText(); if (e.key === 'Escape') setTextAt(null); }} onBlur={finishText} />
        ) : null}
        {!els.length && !draft ? <p className="sk-hint body-m muted" aria-hidden="true">Mit Maus, Stift oder Finger zeichnen</p> : null}
      </div>
    </Dialog>
  );
}
