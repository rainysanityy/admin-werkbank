import { fmtDate, fmtTime } from '../util/format';

/** Heartbeat-Leiste: ein Balken je Prüfung (älteste links), Farbe nach Status. */
export function HeartbeatBar({ items, slots = 40 }: { items: [string, number | null][]; slots?: number }) {
  const pad = Math.max(0, slots - items.length);
  return (
    <div className="hb-bar" role="img" aria-label={`Letzte ${items.length} Prüfungen: ${items.filter(([s]) => s === 'down').length} Ausfälle`}>
      {Array.from({ length: pad }, (_, i) => <span key={`p${i}`} className="hb s-empty" />)}
      {items.slice(-slots).map(([s, ms], i) => <span key={i} className={`hb s-${s}`} title={ms !== null ? `${ms} ms` : 'keine Antwort'} />)}
    </div>
  );
}

/** Antwortzeit der letzten 24 h als Linie mit Fläche (SVG, CSP-konform ohne Inline-Styles). */
export function LatencyChart({ series }: { series: { t: string; latency: number | null; ok: boolean }[] }) {
  const W = 720, H = 180, P = { l: 44, r: 8, t: 12, b: 24 };
  const pts = series.filter((s) => s.latency !== null) as { t: string; latency: number; ok: boolean }[];
  if (pts.length < 2) return <p className="muted body-m">Noch zu wenige Messwerte für einen Verlauf.</p>;
  const t0 = new Date(series[0]!.t).getTime();
  const t1 = new Date(series[series.length - 1]!.t).getTime() || t0 + 1;
  const max = Math.max(10, ...pts.map((p) => p.latency)) * 1.15;
  const x = (t: string) => P.l + ((new Date(t).getTime() - t0) / Math.max(1, t1 - t0)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.latency).toFixed(1)}`).join(' ');
  const area = `${line} L${x(pts[pts.length - 1]!.t).toFixed(1)},${H - P.b} L${x(pts[0]!.t).toFixed(1)},${H - P.b} Z`;
  const ticks = [0, 0.5, 1].map((f) => Math.round(max * f / 1.15));
  const down = series.filter((s) => !s.ok);
  return (
    <svg className="viz-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Antwortzeit der letzten 24 Stunden">
      {ticks.map((v) => (
        <g key={v}>
          <line className="viz-grid" x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} />
          <text className="viz-tick" x={P.l - 6} y={y(v) + 4} textAnchor="end">{v} ms</text>
        </g>
      ))}
      {down.map((d) => <rect key={d.t} className="viz-down" x={x(d.t) - 3} y={P.t} width={6} height={H - P.t - P.b} />)}
      <path className="viz-fill" d={area} />
      <path className="viz-line" d={line} pathLength={1} />
      {([[series[0]!, 'start'], [series[Math.floor(series.length / 2)]!, 'middle'], [series[series.length - 1]!, 'end']] as const).map(([s, anchor]) => (
        <text key={s.t} className="viz-tick" x={x(s.t)} y={H - 6} textAnchor={anchor}>{fmtTime(s.t)}</text>
      ))}
    </svg>
  );
}

/** Verfügbarkeit je Tag (30 Tage) */
export function DailyBars({ days }: { days: { day: string; total: number; ok: number }[] }) {
  const map = new Map(days.map((d) => [d.day, d]));
  const list = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(Date.now() - (29 - i) * 86_400_000);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { key, v: map.get(key) };
  });
  return (
    <div className="day-bars" role="img" aria-label="Verfügbarkeit der letzten 30 Tage">
      {list.map(({ key, v }) => {
        const pct = v && v.total ? (100 * v.ok) / v.total : null;
        const cls = pct === null ? 's-empty' : pct >= 99.9 ? 's-up' : pct >= 98 ? 's-warn' : 's-down';
        return <span key={key} className={`day ${cls}`} title={`${fmtDate(key)}: ${pct === null ? 'keine Daten' : `${pct.toFixed(2)} %`}`} />;
      })}
    </div>
  );
}

/** Belegung eines Netzes */
export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.min(100, (100 * value) / max) : 0;
  const steps = Math.round(pct / 5) * 5;
  return <div className={`meter w${steps}`} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}><span /></div>;
}
