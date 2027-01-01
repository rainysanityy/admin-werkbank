// Bettet /fonts/*.woff und das Favicon als data:-URL in die Demo-Datei ein und benennt sie um.
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
const dir = new URL('../dist-standalone/', import.meta.url);
const pub = new URL('../public/', import.meta.url);
let html = readFileSync(new URL('index.html', dir), 'utf8');
html = html.replace(/url\((['"]?)\.?\/fonts\/([a-z0-9-]+\.woff)\1\)/g, (_, _q, f) =>
  `url(data:font/woff;base64,${readFileSync(new URL(`fonts/${f}`, pub)).toString('base64')})`);
html = html.replace(/href="\.?\/favicon\.svg"/, `href="data:image/svg+xml;base64,${readFileSync(new URL('favicon.svg', pub)).toString('base64')}"`);
html = html.replace(/<script src="\.?\/theme\.js"><\/script>/, () => `<script>${readFileSync(new URL('theme.js', pub), 'utf8')}</script>`);
writeFileSync(new URL('index.html', dir), html);
renameSync(new URL('index.html', dir), new URL('admin-werkbank-demo.html', dir));
console.log(`✓ dist-standalone/admin-werkbank-demo.html (${(html.length / 1024 / 1024).toFixed(1)} MB)`);
