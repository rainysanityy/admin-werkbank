import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkInfo, enrichChecks } from '../src/hardeningCatalog.js';

const repo = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

/** Titel aus den Prüfskripten (nur feste Titel; Titel mit Variablen werden einzeln getestet). */
function scriptTitles(file: string): { section: string; title: string }[] {
  const out: { section: string; title: string }[] = [];
  let section = 'Allgemein';
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const s = /\bsec "([^"]+)"/.exec(line); if (s) section = s[1]!;
    if (!/\badd\s+"/.test(line)) for (const m of line.matchAll(/\b(?:chk_k|chk|opt|pass|fail|skip|na|warn)\s+"([^"$]+)"/g)) out.push({ section, title: m[1]! });
    for (const m of line.matchAll(/\badd\s+"([^"$]+)"\s+"([^"$]+)"\s+(?:pass|fail|warn|info|na|skip)\b/g)) out.push({ section: m[1]!, title: m[2]! });
  }
  return out;
}

describe('Erläuterungen zu Härtungsprüfungen', () => {
  it('jede Prüfung aus verify.sh, security-report.sh und werkbank-security-check hat Bezug, Warum und Behebung', () => {
    const files = ['fedora-hardening/scripts/verify.sh', 'fedora-hardening/scripts/security-report.sh', 'frontend/public/agent/werkbank-security-check.sh'].map(repo);
    if (!files.every(existsSync)) return; // im Docker-Build des Backends nicht vorhanden
    const titles = files.flatMap(scriptTitles);
    expect(titles.length).toBeGreaterThan(100);
    const missing = titles.filter((t) => !checkInfo(t));
    expect(missing).toEqual([]);
    for (const t of titles) { const i = checkInfo(t)!; expect(i.ref && i.why && i.fix, t.title).toBeTruthy(); }
  });

  it('sysctl-Prüfungen bekommen den konkreten Befehl', () => {
    const i = checkInfo({ section: 'Netz', title: 'net.ipv4.tcp_syncookies = 1' })!;
    expect(i.fix).toContain('sudo sysctl -w net.ipv4.tcp_syncookies=1');
    expect(i.fix).not.toContain('$1');
  });

  it('enrichChecks ergänzt Felder und lässt Unbekanntes leer', () => {
    const [a, b] = enrichChecks([
      { section: 'SSH', title: 'PermitRootLogin no', status: 'fail', detail: 'Ist: permitrootlogin=yes' },
      { section: 'Irgendwas', title: 'Unbekannte Prüfung', status: 'info', detail: '' },
    ]);
    expect(a).toMatchObject({ detail: 'Ist: permitrootlogin=yes', ref: expect.stringContaining('SYS.1.3.A8'), fix: expect.stringContaining('PermitRootLogin no') });
    expect(b).toMatchObject({ ref: '', why: '', fix: '' });
  });

  it('Frontend-Kopie (Demo) ist identisch', () => {
    const front = repo('frontend/src/api/hardeningCatalog.ts');
    if (!existsSync(front)) return;
    const norm = (s: string) => s.replace(/^import type .*$/m, '');
    expect(norm(readFileSync(front, 'utf8'))).toBe(norm(readFileSync(fileURLToPath(new URL('../src/hardeningCatalog.ts', import.meta.url)), 'utf8')));
  });
});
