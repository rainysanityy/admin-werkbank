/* Hell/Dunkel schon vor dem ersten Zeichnen, damit beim Laden nichts im falschen Modus aufblitzt.
   Eigene Datei, weil die CSP keine Inline-Skripte erlaubt. Den Rest übernimmt src/theme/ThemeProvider.tsx
   (gleicher Speicherplatz; die beiden Farben sind „bg“ aus prism-palette.json). */
(function () {
  var root = document.documentElement, theme;
  try { theme = (JSON.parse(window.localStorage.getItem('srp.theme.v1') || '{}') || {}).theme; } catch (e) { /* kein Speicher: Betriebssystem */ }
  var dark = theme === 'dark' || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.setAttribute('data-look', 'prism');
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
  root.style.setProperty('--md-sys-color-surface', dark ? '#09090c' : '#fafafb');
})();
