import { describe, expect, it } from 'vitest';
import { TERM_SCHEMES } from '../src/pages/sshThemes';
import { contrast, termChrome, tokenColors } from '../src/pages/termChrome';

describe('Fensterfarben der SSH-Terminals', () => {
  it.each(TERM_SCHEMES.map((s) => [s.label, s] as const))('%s: Schrift, Knöpfe und Status sind lesbar', (_n, s) => {
    const c = termChrome(s);
    const on = (fg: string, bg: string) => contrast(c[`--${fg}`]!, c[`--${bg}`]!);
    for (const bg of ['t-bg', 't-bar', 'md-sys-color-surface-container-high']) {
      expect(on('md-sys-color-on-surface', bg)).toBeGreaterThanOrEqual(7);
      expect(on('md-sys-color-on-surface-variant', bg)).toBeGreaterThanOrEqual(4.5);
      expect(on('t-accent', bg)).toBeGreaterThanOrEqual(4.5);
    }
    expect(on('t-on-accent', 't-accent')).toBeGreaterThanOrEqual(4.5);
    for (const t of ['md-sys-color-on-error', 'md-ext-color-on-success', 'md-ext-color-on-warning']) {
      expect(on(`${t}-container`, `${t.replace('-on-', '-')}-container`)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it.each(TERM_SCHEMES.map((s) => [s.label, s] as const))('%s: Hervorhebung ist lesbar', (_n, s) => {
    for (const c of Object.values(tokenColors(s))) expect(contrast(c, s.theme.background!)).toBeGreaterThanOrEqual(4.5);
  });
  it('Werkbank-Schemata: Farben der Ausgabe sind auf dem Hintergrund lesbar', () => {
    for (const s of TERM_SCHEMES.filter((x) => x.id.startsWith('werkbank'))) {
      const { background, red, green, yellow, blue, magenta, cyan, foreground, brightBlack } = s.theme;
      for (const c of [red, green, yellow, blue, magenta, cyan, foreground, brightBlack]) expect(contrast(c!, background!)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
