/**
 * Darstellung des SSH-Terminals: Farbschema, Schriftart und Schriftgröße.
 * Gespeichert je Person (Anmeldename) im Browser – gilt für Terminal und Aufzeichnungen.
 */
import type { ITheme } from '@xterm/xterm';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthProvider';

export interface TermScheme { id: string; label: string; dark: boolean; theme: ITheme }

const ansi = (c: string[]) => ({
  black: c[0], red: c[1], green: c[2], yellow: c[3], blue: c[4], magenta: c[5], cyan: c[6], white: c[7],
  brightBlack: c[8], brightRed: c[9], brightGreen: c[10], brightYellow: c[11], brightBlue: c[12], brightMagenta: c[13], brightCyan: c[14], brightWhite: c[15],
});

export const TERM_SCHEMES: TermScheme[] = [
  { id: 'werkbank-dunkel', label: 'Werkbank dunkel', dark: true, theme: { background: '#0c0e18', foreground: '#e6e8f5', cursor: '#7df0ff', cursorAccent: '#0c0e18', selectionBackground: '#3a4180',
    ...ansi(['#363b52', '#ff6b81', '#4ee6a0', '#ffc861', '#7aa2ff', '#cf8dff', '#4fdcf0', '#cdd1e4', '#828aa6', '#ff93a3', '#83f5c2', '#ffdf9a', '#a8c0ff', '#e2b8ff', '#93efff', '#ffffff']) } },
  { id: 'werkbank-hell', label: 'Werkbank hell', dark: false, theme: {
    background: '#fbfbfe', foreground: '#1a1b21', cursor: '#4652b8', selectionBackground: '#cfd5ff',
    ...ansi(['#1a1b21', '#b3261e', '#1e7a3c', '#8a6100', '#3a4bb0', '#8a3ea8', '#0f7385', '#c9cad3', '#5c5e6a', '#d0392f', '#2b9a50', '#a87a00', '#4f62d6', '#a653c7', '#1690a6', '#ffffff']) } },
  { id: 'neon', label: 'Neon', dark: true, theme: { background: '#150b2a', foreground: '#f4ecff', cursor: '#ff5fd2', cursorAccent: '#150b2a', selectionBackground: '#4a2a80',
    ...ansi(['#3a2a5c', '#ff5c8a', '#3dffb0', '#ffd84d', '#5cb8ff', '#ff6be0', '#37f0ff', '#dccff5', '#9684bf', '#ff8aad', '#7dffcb', '#ffe680', '#94d0ff', '#ff9deb', '#85f6ff', '#ffffff']) } },
  { id: 'tokyo-night', label: 'Tokyo Night', dark: true, theme: { background: '#1a1b26', foreground: '#c0caf5', cursor: '#c0caf5', cursorAccent: '#1a1b26', selectionBackground: '#33467c',
    ...ansi(['#15161e', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6', '#565f89', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#c0caf5']) } },
  { id: 'catppuccin', label: 'Catppuccin Mocha', dark: true, theme: { background: '#1e1e2e', foreground: '#cdd6f4', cursor: '#f5e0dc', cursorAccent: '#1e1e2e', selectionBackground: '#45475a',
    ...ansi(['#45475a', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#bac2de', '#585b70', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#a6adc8']) } },
  { id: 'solarized-dunkel', label: 'Solarized dunkel', dark: true, theme: {
    background: '#002b36', foreground: '#839496', cursor: '#93a1a1', selectionBackground: '#073642',
    ...ansi(['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3']) } },
  { id: 'solarized-hell', label: 'Solarized hell', dark: false, theme: {
    background: '#fdf6e3', foreground: '#657b83', cursor: '#586e75', selectionBackground: '#eee8d5',
    ...ansi(['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3']) } },
  { id: 'dracula', label: 'Dracula', dark: true, theme: {
    background: '#282a36', foreground: '#f8f8f2', cursor: '#f8f8f2', selectionBackground: '#44475a',
    ...ansi(['#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2', '#6272a4', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff']) } },
  { id: 'nord', label: 'Nord', dark: true, theme: {
    background: '#2e3440', foreground: '#d8dee9', cursor: '#d8dee9', selectionBackground: '#434c5e',
    ...ansi(['#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0', '#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4']) } },
  { id: 'gruvbox', label: 'Gruvbox dunkel', dark: true, theme: {
    background: '#282828', foreground: '#ebdbb2', cursor: '#ebdbb2', selectionBackground: '#504945',
    ...ansi(['#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984', '#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2']) } },
  { id: 'one-dark', label: 'One Dark', dark: true, theme: {
    background: '#282c34', foreground: '#abb2bf', cursor: '#528bff', selectionBackground: '#3e4451',
    ...ansi(['#282c34', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#abb2bf', '#5c6370', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#ffffff']) } },
  { id: 'one-dark-pro', label: 'One Dark Pro', dark: true, theme: {
    background: '#282c34', foreground: '#abb2bf', cursor: '#528bff', selectionBackground: '#3e4451',
    ...ansi(['#3f4451', '#e05561', '#8cc265', '#d18f52', '#4aa5f0', '#c162de', '#42b3c2', '#d7dae0', '#4f5666', '#ff616e', '#a5e075', '#f0a45d', '#4dc4ff', '#de73ff', '#4cd1e0', '#e6e6e6']) } },
  { id: 'monokai', label: 'Monokai', dark: true, theme: {
    background: '#272822', foreground: '#f8f8f2', cursor: '#f8f8f0', selectionBackground: '#49483e',
    ...ansi(['#272822', '#f92672', '#a6e22e', '#f4bf75', '#66d9ef', '#ae81ff', '#a1efe4', '#f8f8f2', '#75715e', '#f92672', '#a6e22e', '#f4bf75', '#66d9ef', '#ae81ff', '#a1efe4', '#f9f8f5']) } },
  { id: 'klassisch', label: 'Klassisch (Schwarz/Weiß)', dark: true, theme: {
    background: '#000000', foreground: '#d0d0d0', cursor: '#ffffff', selectionBackground: '#444444',
    ...ansi(['#000000', '#cd0000', '#00cd00', '#cdcd00', '#3b78ff', '#cd00cd', '#00cdcd', '#e5e5e5', '#7f7f7f', '#ff0000', '#00ff00', '#ffff00', '#5c5cff', '#ff00ff', '#00ffff', '#ffffff']) } },
  { id: 'gruen', label: 'Grüner Monitor', dark: true, theme: {
    background: '#0a0f0a', foreground: '#33ff66', cursor: '#33ff66', selectionBackground: '#1f4d2a',
    ...ansi(['#0a0f0a', '#2fd75a', '#33ff66', '#7dff9a', '#26b34a', '#5cff85', '#99ffb3', '#33ff66', '#1d6b33', '#2fd75a', '#66ff8c', '#b3ffc6', '#33cc5a', '#80ffa0', '#ccffd9', '#e6ffec']) } },
];

const FALLBACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace';
/** Schriftarten: lokal mitgelieferte (OFL, ohne Nachladen aus dem Internet) und Systemschriften */
export interface TermFont { id: string; label: string; family: string; bundled: boolean }
const bundled = (id: string, name: string): TermFont => ({ id, label: name, family: `"WB ${name}", ${FALLBACK}`, bundled: true });
export const TERM_FONTS: TermFont[] = [
  bundled('jetbrains-mono', 'JetBrains Mono'),
  bundled('cascadia-code', 'Cascadia Code'),
  bundled('fira-code', 'Fira Code'),
  bundled('source-code-pro', 'Source Code Pro'),
  bundled('ibm-plex-mono', 'IBM Plex Mono'),
  bundled('roboto-mono', 'Roboto Mono'),
  bundled('ubuntu-mono', 'Ubuntu Mono'),
  bundled('inconsolata', 'Inconsolata'),
  { id: 'system', label: 'Systemschrift (Consolas, Menlo …)', family: FALLBACK, bundled: false },
  { id: 'courier', label: 'Courier New', family: `"Courier New", Courier, ${FALLBACK}`, bundled: false },
];
export const fontById = (id: string): TermFont => TERM_FONTS.find((f) => f.id === id) ?? TERM_FONTS[0]!;
/** Schrift laden (normal + fett), bevor xterm die Zeichenbreite misst */
export async function loadTermFont(f: TermFont, size: number): Promise<void> {
  if (!f.bundled || !document.fonts?.load) return;
  const fam = f.family.split(',')[0]!;
  try { await Promise.all([document.fonts.load(`400 ${size}px ${fam}`), document.fonts.load(`700 ${size}px ${fam}`)]); } catch { /* Fallback-Schrift */ }
}

export const TERM_FONT_MIN = 10;
export const TERM_FONT_MAX = 24;
export type TermCursor = 'bar' | 'block' | 'underline';
export const TERM_CURSORS: { id: TermCursor; label: string }[] = [{ id: 'bar', label: 'Strich' }, { id: 'block', label: 'Block' }, { id: 'underline', label: 'Unterstrich' }];
/** color: Prompt, Befehle und Ausgabe hervorheben, wo der Server keine Farben schickt */
export interface TermPrefs { scheme: string; fontSize: number; font: string; cursor: TermCursor; color: boolean }
const DEFAULTS: TermPrefs = { scheme: 'werkbank-dunkel', fontSize: 14, font: 'jetbrains-mono', cursor: 'bar', color: true };
const EVENT = 'wb-ssh-term-prefs';

export const schemeById = (id: string): TermScheme => TERM_SCHEMES.find((s) => s.id === id) ?? TERM_SCHEMES[0]!;

function read(key: string): TermPrefs {
  try {
    const raw = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Partial<TermPrefs> | null;
    const fontSize = Number(raw?.fontSize);
    return {
      scheme: TERM_SCHEMES.some((s) => s.id === raw?.scheme) ? raw!.scheme! : DEFAULTS.scheme,
      font: TERM_FONTS.some((f) => f.id === raw?.font) ? raw!.font! : DEFAULTS.font,
      cursor: TERM_CURSORS.some((c) => c.id === raw?.cursor) ? raw!.cursor! : DEFAULTS.cursor,
      color: raw?.color !== false,
      fontSize: Number.isFinite(fontSize) ? Math.min(TERM_FONT_MAX, Math.max(TERM_FONT_MIN, Math.round(fontSize))) : DEFAULTS.fontSize,
    };
  } catch { return DEFAULTS; }
}

/** Darstellung lesen und ändern; alle offenen Terminals (auch der Player) übernehmen Änderungen sofort. */
export function useTermPrefs(): [TermPrefs, (p: Partial<TermPrefs>) => void] {
  const { me } = useAuth();
  const key = `wb-ssh-term:${me.username}`;
  const [prefs, setPrefs] = useState<TermPrefs>(() => read(key));
  useEffect(() => {
    const on = () => setPrefs(read(key));
    window.addEventListener(EVENT, on);
    window.addEventListener('storage', on);
    return () => { window.removeEventListener(EVENT, on); window.removeEventListener('storage', on); };
  }, [key]);
  const update = useCallback((p: Partial<TermPrefs>) => {
    const next = { ...read(key), ...p };
    next.fontSize = Math.min(TERM_FONT_MAX, Math.max(TERM_FONT_MIN, next.fontSize));
    try { window.localStorage.setItem(key, JSON.stringify(next)); } catch { /* privat/voll: nur für diese Sitzung */ }
    setPrefs(next);
    window.dispatchEvent(new Event(EVENT));
  }, [key]);
  return [prefs, update];
}
