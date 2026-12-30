/**
 * Farben für das Fenster rund um ein SSH-Terminal (Kopfzeile, Leisten, Knöpfe), abgeleitet aus dem gewählten Farbschema.
 * So passen Rahmen und Terminal immer zusammen, unabhängig vom hellen oder dunklen Modus der Werkbank. Schrift und
 * Akzente werden so weit aufgehellt bzw. abgedunkelt, bis sie auf der Fläche gut lesbar sind (auch bei blassen Schemata).
 */
import type { ITheme } from '@xterm/xterm';
import type { TokenKind } from '../util/termHighlight';
import type { TermScheme } from './sshThemes';

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const hex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
/** Anteil t von b in a mischen */
export const mix = (a: string, b: string, t: number) => { const x = rgb(a); const y = rgb(b); return hex(x.map((v, i) => v + (y[i]! - v) * t) as Rgb); };
const lum = (c: string) => {
  const [r, g, b] = rgb(c).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Farbe schrittweise Richtung Weiß/Schwarz schieben, bis der Kontrast auf der Fläche reicht */
function readable(c: string, on: string, to: string, min: number): string {
  for (let t = 0; t < 1; t += 0.05) { const m = mix(c, to, t); if (contrast(m, on) >= min) return m; }
  return to;
}

/** Farben des Schemas samt Markierung im Akzentton */
export function termTheme(s: TermScheme): ITheme {
  const sel = mix(s.theme.background!, s.theme.blue!, s.dark ? 0.38 : 0.24);
  return { ...s.theme, selectionBackground: sel, selectionInactiveBackground: mix(s.theme.background!, sel, 0.6) };
}

/** Farben der Hervorhebung, je Schema auf gute Lesbarkeit gebracht */
export function tokenColors(s: TermScheme): Record<TokenKind, string> {
  const t = s.theme;
  const bg = t.background!;
  const strong = s.dark ? '#ffffff' : '#000000';
  const on = mix(bg, t.blue!, 0.16); // hellste Stelle des Farbscheins
  const c = (x: string, min = 4.5) => readable(x, on, strong, min);
  const fg = t.foreground!;
  return {
    user: c(t.green!), root: c(t.red!), host: c(t.cyan!), dir: c(t.blue!), mark: c(t.magenta!), cmd: c(mix(t.cyan!, strong, 0.25)), sudo: c(mix(t.red!, t.yellow!, 0.5)),
    opt: c(t.yellow!), str: c(t.green!), op: c(t.magenta!), err: c(t.red!), warn: c(t.yellow!), ok: c(t.green!),
    num: c(mix(t.cyan!, fg, 0.35)), ip: c(t.cyan!), url: c(t.blue!), date: c(mix(t.magenta!, fg, 0.35)), head: c(t.blue!), ver: c(t.magenta!), key: c(t.blue!),
    path: c(mix(t.blue!, fg, 0.2)), unit: c(mix(t.yellow!, fg, 0.3)), dim: c(mix(fg, bg, 0.4)),
  };
}

export function termChrome(s: TermScheme): Record<`--${string}`, string> {
  const bg = s.theme.background!;
  const strong = s.dark ? '#ffffff' : '#000000';
  // Dunkle Schemata: Leisten etwas heller als das Terminal; helle: etwas dunkler
  const up = (t: number) => mix(bg, s.dark ? mix(s.theme.foreground!, '#ffffff', 0.4) : s.theme.foreground!, t);
  const bar = up(s.dark ? 0.045 : 0.035);
  const high = up(0.1);
  const highest = up(0.15);
  const fg = readable(s.theme.foreground!, highest, strong, 7);
  const muted = readable(mix(fg, bg, 0.4), high, strong, 4.5);
  const tone = (c: string) => {
    const text = readable(c, mix(bar, c, 0.16), strong, 4.5);
    return { text, box: mix(bar, c, 0.16) };
  };
  const accent = readable(s.theme.blue!, high, strong, 4.5);
  const accent2 = s.theme.magenta!;
  const [ok, warn, err] = [tone(s.theme.green!), tone(s.theme.yellow!), tone(s.theme.red!)];
  const onAccent = contrast(bg, accent) >= contrast(strong === '#000000' ? '#ffffff' : '#000000', accent) ? bg : s.dark ? '#000000' : '#ffffff';
  const line = up(0.14);
  return {
    '--t-bg': bg, '--t-bar': bar, '--t-line': line, '--t-accent': accent, '--t-accent2': accent2, '--t-on-accent': onAccent, '--t-accent3': s.theme.cyan!, '--t-cursor': s.theme.cursor!,
    '--t-ok': ok.text, '--t-warn': warn.text, '--t-err': err.text,
    // Bausteine der Werkbank (Knöpfe, Chips, Felder) übernehmen im Fenster diese Farben
    '--md-sys-color-surface': bg, '--md-sys-color-surface-container-lowest': bg, '--md-sys-color-surface-container-low': bar, '--md-sys-color-surface-container': bar,
    '--md-sys-color-surface-container-high': high, '--md-sys-color-surface-container-highest': highest,
    '--md-sys-color-on-surface': fg, '--md-sys-color-on-surface-variant': muted, '--md-sys-color-outline': mix(muted, bg, 0.35), '--md-sys-color-outline-variant': line,
    '--md-sys-color-primary': accent, '--md-sys-color-on-primary': onAccent, '--md-sys-color-secondary-container': mix(bar, accent, 0.2), '--md-sys-color-on-secondary-container': fg,
    '--md-sys-color-primary-container': mix(bar, accent, 0.2), '--md-sys-color-on-primary-container': fg,
    '--md-sys-color-error': err.text, '--md-sys-color-error-container': err.box, '--md-sys-color-on-error-container': err.text,
    '--md-ext-color-success': ok.text, '--md-ext-color-success-container': ok.box, '--md-ext-color-on-success-container': ok.text,
    '--md-ext-color-warning': warn.text, '--md-ext-color-warning-container': warn.box, '--md-ext-color-on-warning-container': warn.text,
    '--prism-card': bar, '--prism-line': line, '--blur-card': bar, '--blur-pane': bar, '--blur-strip': bar,
  };
}
