/**
 * Eigenständige Demo als EINE HTML-Datei (ohne Server, ohne Installation):
 *   npm run build:standalone  →  dist-standalone/admin-werkbank-demo.html
 * Beispieldaten statt Backend (VITE_DEMO=1), Routen per # (VITE_HASH_ROUTER=1),
 * Skripte, Styles und Schriften eingebettet (scripts/inline-fonts.mjs).
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  define: {
    'import.meta.env.VITE_DEMO': JSON.stringify('1'),
    'import.meta.env.VITE_HASH_ROUTER': JSON.stringify('1'),
  },
  publicDir: false,
  build: { target: 'es2022', outDir: 'dist-standalone', sourcemap: false, emptyOutDir: true },
});
