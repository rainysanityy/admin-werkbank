/**
 * Unterschriftenfeld: mit Maus, Finger oder Stift unterschreiben (Pointer Events, auch auf dem Tablet).
 * Liefert ein PNG als Data-URL (schwarze Linie auf transparentem Grund), leer = null.
 */
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

export function SignaturePad({ onChange, label = 'Unterschrift' }: { onChange: (png: string | null) => void; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const strokes = useRef(0);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = ref.current!;
    const resize = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
      const ctx = c.getContext('2d')!;
      ctx.scale(dpr, dpr); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 2.4; ctx.strokeStyle = '#111';
      strokes.current = 0; setEmpty(true); onChange(null);
    };
    resize();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const down = (e: React.PointerEvent) => {
    e.preventDefault(); ref.current!.setPointerCapture(e.pointerId); drawing.current = true; last.current = pos(e);
    const ctx = ref.current!.getContext('2d')!; const p = last.current;
    ctx.beginPath(); ctx.arc(p.x, p.y, 1.1, 0, Math.PI * 2); ctx.fillStyle = '#111'; ctx.fill();
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current || !last.current) return;
    const ctx = ref.current!.getContext('2d')!; const p = pos(e);
    ctx.lineWidth = e.pointerType === 'pen' && e.pressure > 0 ? 1.4 + e.pressure * 2.4 : 2.4;
    ctx.beginPath(); ctx.moveTo(last.current.x, last.current.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    last.current = p;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false; last.current = null; strokes.current++;
    setEmpty(false); onChange(ref.current!.toDataURL('image/png'));
  };
  const clear = () => {
    const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    strokes.current = 0; setEmpty(true); onChange(null);
  };

  return (
    <div className="sig">
      <div className="row between"><span className="label-l">{label}</span>
        <button type="button" className="btn text small" onClick={clear} disabled={empty}><Icon name="undo" size={18} /> Neu</button></div>
      <div className="sig-box">
        <canvas ref={ref} className="sig-canvas" role="img" aria-label={`${label}: hier mit Maus, Finger oder Stift unterschreiben`}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} />
        {empty ? <span className="sig-hint" aria-hidden="true">Hier unterschreiben</span> : null}
        <span className="sig-line" aria-hidden="true" />
      </div>
    </div>
  );
}
