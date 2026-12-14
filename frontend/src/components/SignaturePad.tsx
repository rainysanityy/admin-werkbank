/**
 * Unterschriftenfeld: mit Maus, Finger oder Stift unterschreiben (Pointer Events, auch auf dem Tablet).
 * Liefert ein PNG als Data-URL (schwarze Linie auf transparentem Grund), leer = null.
 */
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

type Pt = { x: number; y: number; w: number };

export function SignaturePad({ onChange, label = 'Unterschrift' }: { onChange: (png: string | null) => void; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<number | null>(null);
  // Striche in CSS-Pixeln: beim Ändern der Größe (Dialog öffnet sich, Fenster, Drehen des Tablets) neu zeichnen
  const strokes = useRef<Pt[][]>([]);
  const cb = useRef(onChange);
  cb.current = onChange;
  const [empty, setEmpty] = useState(true);

  const ctx2d = () => {
    const c = ref.current!; const ctx = c.getContext('2d')!;
    const k = c.width / Math.max(1, c.clientWidth);
    ctx.setTransform(k, 0, 0, k, 0, 0); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111'; ctx.fillStyle = '#111';
    return ctx;
  };
  const seg = (ctx: CanvasRenderingContext2D, a: Pt, b: Pt) => {
    ctx.lineWidth = b.w; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  };
  const redraw = () => {
    const c = ref.current; if (!c || c.width === 0) return;
    const ctx = ctx2d(); ctx.clearRect(0, 0, c.clientWidth, c.clientHeight);
    for (const st of strokes.current) {
      if (st[0]) { ctx.beginPath(); ctx.arc(st[0].x, st[0].y, 1.1, 0, Math.PI * 2); ctx.fill(); }
      for (let i = 1; i < st.length; i++) seg(ctx, st[i - 1]!, st[i]!);
    }
  };

  useEffect(() => {
    const c = ref.current!;
    const fit = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(c.clientWidth * dpr); const h = Math.round(c.clientHeight * dpr);
      if (w > 0 && h > 0 && (w !== c.width || h !== c.height)) { c.width = w; c.height = h; redraw(); }
    };
    fit();
    const ro = new ResizeObserver(fit); ro.observe(c);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Position relativ zur Zeichenfläche, auch wenn der Dialog gerade skaliert (Animation) oder gescrollt ist
  const pos = (e: React.PointerEvent): Pt => {
    const c = ref.current!; const r = c.getBoundingClientRect();
    const sx = c.clientWidth / Math.max(1, r.width); const sy = c.clientHeight / Math.max(1, r.height);
    return { x: (e.clientX - r.left) * sx, y: (e.clientY - r.top) * sy,
      w: e.pointerType === 'pen' && e.pressure > 0 ? 1.4 + e.pressure * 2.4 : 2.4 };
  };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const c = ref.current!;
    if (c.width === 0) { c.width = Math.max(1, c.clientWidth); c.height = Math.max(1, c.clientHeight); }
    try { c.setPointerCapture(e.pointerId); } catch { /* ältere Browser */ }
    drawing.current = e.pointerId;
    const p = pos(e); strokes.current.push([p]);
    const ctx = ctx2d(); ctx.beginPath(); ctx.arc(p.x, p.y, 1.1, 0, Math.PI * 2); ctx.fill();
  };
  const move = (e: React.PointerEvent) => {
    if (drawing.current !== e.pointerId) return;
    e.preventDefault();
    const st = strokes.current[strokes.current.length - 1]; if (!st) return;
    const p = pos(e); seg(ctx2d(), st[st.length - 1]!, p); st.push(p);
  };
  const up = (e: React.PointerEvent) => {
    if (drawing.current !== e.pointerId) return;
    drawing.current = null;
    setEmpty(false); cb.current(ref.current!.toDataURL('image/png'));
  };
  const clear = () => {
    strokes.current = []; redraw(); setEmpty(true); cb.current(null);
  };

  return (
    <div className="sig">
      <div className="row between"><span className="label-l">{label}</span>
        <button type="button" className="btn text small" onClick={clear} disabled={empty}><Icon name="undo" size={18} /> Neu</button></div>
      <div className="sig-box">
        <canvas ref={ref} className="sig-canvas" role="img" aria-label={`${label}: hier mit Maus, Finger oder Stift unterschreiben`}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        {empty ? <span className="sig-hint" aria-hidden="true">Hier unterschreiben</span> : null}
        <span className="sig-line" aria-hidden="true" />
      </div>
    </div>
  );
}
