import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { reveal } from '../motion/motion';
import prismPalette from './prism-palette.json';

export type ThemeMode = 'system' | 'light' | 'dark';

interface PaletteColors {
  bg: string; lowest: string; low: string; container: string; high: string; highest: string;
  fg: string; fgVariant: string; outline: string; outlineVariant: string; onPrimary: string;
  primary: string; secondary: string; tertiary: string; error: string; success: string; warning: string;
}
interface ThemeState {
  mode: ThemeMode;
  resolved: 'light' | 'dark';
  setMode: (m: ThemeMode) => void;
  /** Durchscheinende, weichgezeichnete Flächen (prism.css, data-blur) */
  blur: boolean;
  setBlur: (on: boolean) => void;
}

const ThemeCtx = createContext<ThemeState | null>(null);
const STORAGE_KEY = 'srp.theme.v1';

function readPrefs(): Partial<Pick<ThemeState, 'mode' | 'blur'>> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Record<string, unknown>;
    return {
      mode: p['mode'] === 'light' || p['mode'] === 'dark' || p['mode'] === 'system' ? p['mode'] : undefined,
      blur: typeof p['blur'] === 'boolean' ? p['blur'] : undefined,
    };
  } catch {
    return {};
  }
}

function writePrefs(p: { mode: ThemeMode; blur?: boolean }) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* Speicher nicht verfügbar – Einstellungen gelten nur für die Sitzung */
  }
}

function mix(a: string, b: string, weightA: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v * weightA + pb[i]! * (1 - weightA)).toString(16).padStart(2, '0')).join('');
}

/** Stil „Prism“ (prism.css, Standard): ruhige Graustufen mit Indigo-Akzent, hell und dunkel. */
const PRISM = prismPalette as { dark: PaletteColors; light: PaletteColors };

/** Setzt die Palette auf die Farb-Tokens (--md-sys-color-*). */
function applyColors(p: PaletteColors, dark: boolean) {
  const root = document.documentElement;
  const role = (name: string, color: string, prefix = 'sys') => {
    root.style.setProperty(`--md-${prefix}-color-${name}`, color);
    root.style.setProperty(`--md-${prefix}-color-on-${name}`, name === 'primary' ? p.onPrimary : dark ? p.bg : '#ffffff');
    root.style.setProperty(`--md-${prefix}-color-${name}-container`, mix(color, p.bg, dark ? 0.24 : 0.18));
    root.style.setProperty(`--md-${prefix}-color-on-${name}-container`, dark ? mix(color, '#ffffff', 0.6) : mix(color, '#000000', 0.6));
  };
  role('primary', p.primary);
  role('secondary', p.secondary);
  role('tertiary', p.tertiary);
  role('error', p.error);
  role('success', p.success, 'ext');
  role('warning', p.warning, 'ext');
  const set = (name: string, v: string) => root.style.setProperty(`--md-sys-color-${name}`, v);
  set('surface', p.bg);
  set('on-surface', p.fg);
  set('surface-variant', p.high);
  set('on-surface-variant', p.fgVariant);
  set('surface-container-lowest', p.lowest);
  set('surface-container-low', p.low);
  set('surface-container', p.container);
  set('surface-container-high', p.high);
  set('surface-container-highest', p.highest);
  set('outline', p.outline);
  set('outline-variant', p.outlineVariant);
  set('inverse-surface', p.fg);
  set('inverse-on-surface', p.bg);
  set('inverse-primary', mix(p.primary, p.bg, 0.55));
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const initial = useMemo(readPrefs, []);
  const [mode, setModeState] = useState<ThemeMode>(initial.mode ?? 'system');
  // Ohne eigene Wahl eingeschaltet, außer das Betriebssystem ist auf weniger Transparenz gestellt
  const [ownBlur, setBlur] = useState(initial.blur);
  const blur = ownBlur ?? !window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolved: 'light' | 'dark' = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;

  // vor dem ersten Zeichnen setzen – kein Aufblitzen der Grundfarben aus tokens.css
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset['theme'] = resolved;
    root.dataset['look'] = 'prism';
    if (blur) root.dataset['blur'] = 'on'; else delete root.dataset['blur'];
    applyColors(resolved === 'dark' ? PRISM.dark : PRISM.light, resolved === 'dark');
    const meta = document.querySelector('meta[name="theme-color"]') ?? document.head.appendChild(document.createElement('meta'));
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-surface').trim());
    writePrefs({ mode, blur: ownBlur });
  }, [resolved, mode, blur, ownBlur]);

  // Wechselt dabei Hell und Dunkel, öffnet sich das neue Bild kreisförmig von der angetippten Stelle aus
  const setMode = useCallback((m: ThemeMode) => {
    if ((m === 'system' ? (systemDark ? 'dark' : 'light') : m) === resolved) setModeState(m);
    else reveal(() => flushSync(() => setModeState(m)));
  }, [resolved, systemDark]);

  const value = useMemo(
    () => ({ mode, resolved, setMode, blur, setBlur }),
    [mode, resolved, setMode, blur],
  );
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeCtx);
  if (!ctx) throw new Error('ThemeProvider fehlt');
  return ctx;
}
