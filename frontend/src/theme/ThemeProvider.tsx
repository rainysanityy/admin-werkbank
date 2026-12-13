import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import palettes from './omarchy-palettes.json';
import prismPalette from './prism-palette.json';

export type ThemeMode = 'system' | 'light' | 'dark';
/** Gesamtstil: Standard (intern „prism“, prism.css) oder Omarchy (Tiling-/Terminal-Look).
 *  Die früheren Stile „Material 3“ und „Nothing“ sind entfallen – gespeicherte Einträge werden zu Standard. */
export type Look = 'prism' | 'omarchy';
const LOOKS: Look[] = ['prism', 'omarchy'];
const PREFS_VERSION = 3;

interface OmarchyColors {
  label: string;
  bg: string; lowest: string; low: string; container: string; high: string; highest: string;
  fg: string; fgVariant: string; outline: string; outlineVariant: string; onPrimary: string;
  primary: string; secondary: string; tertiary: string; error: string; success: string; warning: string;
}
interface OmarchyPalette { id: string; dark: OmarchyColors; light: OmarchyColors }

/**
 * Paletten nach den Omarchy-Themes, je dunkel und hell (Farbwerte der Original-Themes, helle Akzente wo
 * nötig für Kontrast nachgedunkelt). Dieselbe Datei erzeugt das Stylesheet der Anmeldeseite
 * (scripts/gen-login-omarchy-css.py).
 */
export const OMARCHY_PALETTES: OmarchyPalette[] = palettes as OmarchyPalette[];

interface ThemeState {
  mode: ThemeMode;
  resolved: 'light' | 'dark';
  setMode: (m: ThemeMode) => void;
  look: Look;
  palette: string;
  setLook: (l: Look) => void;
  setPalette: (id: string) => void;
}

const ThemeCtx = createContext<ThemeState | null>(null);
const STORAGE_KEY = 'srp.theme.v1';

function readPrefs(): Partial<Pick<ThemeState, 'mode' | 'look' | 'palette'>> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Record<string, unknown>;
    return {
      mode: p['mode'] === 'light' || p['mode'] === 'dark' || p['mode'] === 'system' ? p['mode'] : undefined,
      look: LOOKS.includes(p['look'] as Look) ? (p['look'] as Look) : undefined,
      palette: typeof p['palette'] === 'string' && OMARCHY_PALETTES.some((x) => x.id === p['palette']) ? p['palette'] : undefined,
    };
  } catch {
    return {};
  }
}

function writePrefs(p: { mode: ThemeMode; look: Look; palette: string }) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...p, v: PREFS_VERSION }));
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
const PRISM = prismPalette as { dark: OmarchyColors; light: OmarchyColors };

function applyOmarchy(id: string, dark: boolean) {
  const pal = OMARCHY_PALETTES.find((x) => x.id === id) ?? OMARCHY_PALETTES[0]!;
  applyColors(dark ? pal.dark : pal.light, dark);
}

/** Setzt eine feste Palette (Standard oder Omarchy-Thema) auf die Farb-Tokens (--md-sys-color-*). */
function applyColors(p: OmarchyColors, dark: boolean) {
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
  const [look, setLookState] = useState<Look>(initial.look ?? 'prism');
  const [palette, setPaletteState] = useState<string>(initial.palette ?? OMARCHY_PALETTES[0]!.id);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Hell/Dunkel/System gilt für beide Stile (Omarchy: helle bzw. dunkle Variante des Themes)
  const resolved: 'light' | 'dark' = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;

  // vor dem ersten Zeichnen setzen – kein Aufblitzen der Grundfarben aus tokens.css
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset['theme'] = resolved;
    root.dataset['look'] = look;
    if (look === 'omarchy') {
      applyOmarchy(palette, resolved === 'dark');
    } else {
      applyColors(resolved === 'dark' ? PRISM.dark : PRISM.light, resolved === 'dark');
    }
    const meta = document.querySelector('meta[name="theme-color"]') ?? document.head.appendChild(document.createElement('meta'));
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-surface').trim());
    writePrefs({ mode, look, palette });
  }, [resolved, mode, look, palette]);

  const setMode = useCallback((m: ThemeMode) => setModeState(m), []);
  const setLook = useCallback((l: Look) => setLookState(l), []);
  const setPalette = useCallback((id: string) => setPaletteState(id), []);

  const value = useMemo(
    () => ({ mode, resolved, setMode, look, palette, setLook, setPalette }),
    [mode, resolved, setMode, look, palette, setLook, setPalette],
  );
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeCtx);
  if (!ctx) throw new Error('ThemeProvider fehlt');
  return ctx;
}
