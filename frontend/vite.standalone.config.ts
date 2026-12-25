/**
 * Eigenständige Demo als EINE HTML-Datei (ohne Server, ohne Installation):
 *   npm run build:standalone  →  dist-standalone/admin-werkbank-demo.html
 * Beispieldaten statt Backend (VITE_DEMO=1), Routen per # (VITE_HASH_ROUTER=1),
 * Skripte, Styles und Schriften eingebettet (scripts/inline-fonts.mjs).
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Abgeschottete iframes (Dateivorschau) verbieten localStorage/sessionStorage: dann Ersatz im Speicher, bevor die App startet
const storageFallback = `for (const k of ['localStorage', 'sessionStorage']) {
  try { window[k].getItem('x'); } catch {
    const m = new Map();
    Object.defineProperty(window, k, { configurable: true, value: {
      getItem: (n) => m.has(String(n)) ? m.get(String(n)) : null, setItem: (n, v) => { m.set(String(n), String(v)); },
      removeItem: (n) => { m.delete(String(n)); }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; },
    } });
  }
}`;

export default defineConfig({
  plugins: [react(), viteSingleFile(), {
    name: 'storage-fallback',
    transformIndexHtml: () => [{ tag: 'script', children: storageFallback, injectTo: 'head-prepend' }],
  }],
  define: {
    'import.meta.env.VITE_DEMO': JSON.stringify('1'),
    'import.meta.env.VITE_HASH_ROUTER': JSON.stringify('1'),
  },
  publicDir: false,
  build: { target: 'es2022', outDir: 'dist-standalone', sourcemap: false, emptyOutDir: true },
});
