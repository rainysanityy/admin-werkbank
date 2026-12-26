/** Treffer über die Zeit: gestapelte Säulen je Art (Tag, Woche oder Monat je nach Zeitraum) und die häufigsten Quellen, Server und Konten. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { HoneypotTop, HoneytokenHits } from '../../api/types';
import { fmtRelative } from '../../util/format';
import { isoDay, KIND, KINDS } from './shared';

interface Bucket { key: string; label: string; tick: string; n: Record<string, number>; total: number }
const dm = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const wd = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
const my = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });
const ms = new Intl.DateTimeFormat('de-DE', { month: 'short', year: '2-digit' });

/** Zeitraum lückenlos in Tage (bis 31), Wochen (bis 190 Tage) oder Monate teilen; bei „alles“ ab dem ersten Treffer */
export function buckets(daily: HoneytokenHits['daily'], days: number, now = new Date()): Bucket[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let from = new Date(today); from.setDate(from.getDate() - Math.min(days, 3650));
  if (days > 365) from = daily[0] ? new Date(`${daily[0].day}T00:00:00`) : new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const span = Math.round((today.getTime() - from.getTime()) / 86_400_000);
  const unit = span <= 31 ? 'day' : span <= 190 ? 'week' : 'month';
  const start = (d: Date) => { const s = new Date(d); if (unit === 'week') s.setDate(s.getDate() - ((s.getDay() + 6) % 7)); if (unit === 'month') s.setDate(1); return s; };
  const out: Bucket[] = [];
  for (const d = start(from); d <= today; unit === 'month' ? d.setMonth(d.getMonth() + 1) : d.setDate(d.getDate() + (unit === 'week' ? 7 : 1))) {
    const end = new Date(d); end.setDate(end.getDate() + 6);
    out.push({ key: isoDay(d), n: {}, total: 0, tick: unit === 'month' ? ms.format(d) : dm.format(d),
      label: unit === 'day' ? wd.format(d) : unit === 'week' ? `Woche ${dm.format(d)} bis ${dm.format(end)}` : my.format(d) });
  }
  const at = new Map(out.map((b) => [b.key, b]));
  for (const x of daily) { const b = at.get(isoDay(start(new Date(`${x.day}T00:00:00`)))); if (b) { b.n[x.kind] = (b.n[x.kind] ?? 0) + x.n; b.total += x.n; } }
  return out;
}

const H = 190, P = { l: 34, r: 6, t: 10, b: 24 };
/** Säulenabschnitt; nur der oberste ist oben gerundet */
const segment = (x: number, y: number, w: number, h: number, top: boolean) => {
  const r = top ? Math.min(4, h, w / 2) : 0;
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
};

export function HitsChart({ data }: { data: HoneytokenHits }) {
  const list = useMemo(() => buckets(data.daily, data.days), [data]);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(800);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, el.clientWidth)));
    ro.observe(el); setW(Math.max(280, el.clientWidth));
    return () => ro.disconnect();
  }, []);
  const peak = Math.max(1, ...list.map((b) => b.total));
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => peak / s <= 4) ?? 10_000;
  const max = Math.ceil(peak / step) * step;
  const slot = (W - P.l - P.r) / list.length;
  const bw = Math.min(24, Math.max(3, slot * 0.66));
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  const every = Math.max(1, Math.ceil(52 / slot));
  const cur = hover === null ? null : list[hover];
  const used = KINDS.filter((k) => list.some((b) => b.n[k]));
  return (
    <section className="card outlined viz hp-chart" aria-label="Treffer über die Zeit">
      <div className="row between wrap">
        <h2 className="title-s mt-0 mb-0">Treffer über die Zeit</h2>
        <ul className="viz-legend">{KINDS.map((k) => <li key={k}><span className={`viz-key ${KIND[k].color}`} /> {KIND[k].label}</li>)}</ul>
      </div>
      <div className="viz-plot" ref={box}>
        <svg width={W} height={H} role="group" aria-label={`${data.total} Treffer`} onPointerLeave={() => setHover(null)}>
          {Array.from({ length: max / step + 1 }, (_, i) => i * step).map((v) => (
            <g key={v}><line className={v ? 'viz-gridline' : 'viz-base'} x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} /><text className="viz-tick" x={P.l - 8} y={y(v) + 4} textAnchor="end">{v}</text></g>
          ))}
          {list.map((b, i) => {
            const x = P.l + slot * i + (slot - bw) / 2;
            let sum = 0;
            const parts = KINDS.filter((k) => b.n[k]);
            return (
              <g key={b.key} tabIndex={b.total ? 0 : undefined} role={b.total ? 'img' : undefined} aria-label={b.total ? `${b.label}: ${parts.map((k) => `${b.n[k]} ${KIND[k].label}`).join(', ')}` : undefined}
                onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
                <rect className={hover === i ? 'viz-hoverband' : 'hp-hit'} x={P.l + slot * i} y={P.t} width={slot} height={H - P.t - P.b} />
                {parts.map((k, j) => {
                  const bottom = y(sum) - (j ? 2 : 0); sum += b.n[k]!;
                  return <path key={k} className={`viz-fill ${KIND[k].color}`} d={segment(x, y(sum), bw, Math.max(1, bottom - y(sum)), j === parts.length - 1)} />;
                })}
                {(list.length - 1 - i) % every === 0 ? <text className="viz-tick" x={P.l + slot * (i + 0.5)} y={H - 6} textAnchor="middle">{b.tick}</text> : null}
              </g>
            );
          })}
        </svg>
        {cur && hover !== null ? (
          <div className="viz-tip" role="status" style={{ left: Math.min(W - 100, Math.max(100, P.l + slot * (hover + 0.5))), top: Math.max(56, y(cur.total) - 6) }}>
            <strong>{cur.label}</strong>
            {cur.total ? used.filter((k) => cur.n[k]).map((k) => <div key={k}><span className={`viz-key ${KIND[k].color}`} /><strong>{cur.n[k]}</strong> {KIND[k].label}</div>) : <div>keine Treffer</div>}
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function TopList({ title, items, empty, onPick }: { title: string; items: HoneypotTop[]; empty: string; onPick: (v: string) => void }) {
  const max = Math.max(1, ...items.map((i) => i.n));
  return (
    <section className="card outlined viz hp-top" aria-label={title}>
      <h2 className="title-s mt-0 mb-0">{title}</h2>
      {items.length ? (
        <ul className="viz-hbars">{items.map((i) => (
          <li key={i.label} title={`zuletzt ${fmtRelative(i.last)}`}>
            <button className="link-btn mono viz-hlabel" onClick={() => onPick(i.label)} title={`Nach ${i.label} filtern`}>{i.label}</button>
            <svg className="viz-htrack" width="100%" height="16" aria-hidden="true"><rect className="viz-fill c1" width={`${(100 * i.n) / max}%`} height="16" rx="3" /></svg>
            <span className="viz-hval">{i.n}</span>
          </li>
        ))}</ul>
      ) : <p className="body-s muted mt-0 mb-0">{empty}</p>}
    </section>
  );
}
