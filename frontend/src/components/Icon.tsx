import { createElement } from 'react';
import { TABLER } from './tabler-icons';

export type IconName = keyof typeof TABLER | string;

/** Linien-Icon (Tabler, Outline). Unbekannte Namen zeigen ein Fragezeichen. */
export function Icon({ name, size = 24, title, stroke = 1.75 }: { name: IconName; size?: number; title?: string; stroke?: number }) {
  const nodes = TABLER[name] ?? TABLER['help']!;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} focusable="false">
      {title ? <title>{title}</title> : null}
      {nodes.map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
}

/**
 * Expressive-Form ("Cookie"/"Sunny"-Shape) – parametrische Wellenform für dekorative Akzente.
 */
export function ExpressiveShape({ lobes = 9, depth = 0.08, className }: { lobes?: number; depth?: number; className?: string }) {
  const pts: string[] = [];
  const steps = 360;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const r = 0.5 - depth + depth * Math.cos(lobes * t);
    pts.push(`${(0.5 + r * Math.cos(t)).toFixed(4)},${(0.5 + r * Math.sin(t)).toFixed(4)}`);
  }
  return (
    <svg className={className} viewBox="0 0 1 1" aria-hidden="true" focusable="false">
      <polygon points={pts.join(' ')} fill="currentColor" />
    </svg>
  );
}
