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
  /** Acryl: mattes Glas mit feinem Rauschen (data-acrylic), wirkt nur zusammen mit Blur */
  acrylic: boolean;
  setAcrylic: (on: boolean) => void;
  /** Sichtbare Körnung auf Hintergrund und Flächen (data-grain) */
  grain: boolean;
  setGrain: (on: boolean) => void;
}

const ThemeCtx = createContext<ThemeState | null>(null);
const STORAGE_KEY = 'srp.theme.v1';

type Prefs = Partial<Pick<ThemeState, 'mode' | 'blur' | 'acrylic' | 'grain'>>;
type Stored = Omit<Prefs, 'mode'> & { theme: ThemeMode };

function readPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Record<string, unknown>;
    const flag = (k: string) => (typeof p[k] === 'boolean' ? p[k] : undefined);
    return {
      // Bis Januar 2027 hieß das Feld „mode“. Alte Einträge bleiben außen vor, damit alle wieder mit „Automatisch“ beginnen.
      mode: p['theme'] === 'light' || p['theme'] === 'dark' ? p['theme'] : undefined,
      blur: flag('blur'),
      acrylic: flag('acrylic'),
      grain: flag('grain'),
    };
  } catch {
    return {};
  }
}

function writePrefs(p: Stored) {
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
  // Ohne eigene Wahl folgen beide dem Blur-Effekt: Wer ihn ausgeschaltet hat, bekommt keine neuen Effekte
  const [ownAcrylic, setAcrylic] = useState(initial.acrylic);
  const [ownGrain, setGrain] = useState(initial.grain);
  const acrylic = blur && (ownAcrylic ?? true);
  const grain = ownGrain ?? blur;
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolved: 'light' | 'dark' = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;

  // vor dem ersten Zeichnen setzen; bis das Skript geladen ist, hält public/theme.js den Hintergrund im richtigen Modus
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset['theme'] = resolved;
    root.dataset['look'] = 'prism';
    for (const [name, on] of Object.entries({ blur, acrylic, grain })) if (on) root.dataset[name] = 'on'; else delete root.dataset[name];
    applyColors(resolved === 'dark' ? PRISM.dark : PRISM.light, resolved === 'dark');
    const meta = document.querySelector('meta[name="theme-color"]') ?? document.head.appendChild(document.createElement('meta'));
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-surface').trim());
    writePrefs({ theme: mode, blur: ownBlur, acrylic: ownAcrylic, grain: ownGrain });
  }, [resolved, mode, blur, ownBlur, acrylic, ownAcrylic, grain, ownGrain]);

  // Wechselt dabei Hell und Dunkel, öffnet sich das neue Bild kreisförmig von der angetippten Stelle aus
  const setMode = useCallback((m: ThemeMode) => {
    if ((m === 'system' ? (systemDark ? 'dark' : 'light') : m) === resolved) setModeState(m);
    else reveal(() => flushSync(() => setModeState(m)));
  }, [resolved, systemDark]);

  const value = useMemo(
    () => ({ mode, resolved, setMode, blur, setBlur, acrylic, setAcrylic, grain, setGrain }),
    [mode, resolved, setMode, blur, acrylic, grain],
  );
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeCtx);
  if (!ctx) throw new Error('ThemeProvider fehlt');
  return ctx;
}
