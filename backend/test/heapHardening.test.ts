import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { heapSummary } from '../src/heapHardening.js';

const c = (title: string, status: 'pass' | 'fail' | 'warn' | 'skip', detail = '') => ({ section: 'Speicherhärtung', title, status, detail });

describe('Heap-Härtung (hardened_malloc) zusammenfassen', () => {
  it('ohne Prüfungen: null', () => expect(heapSummary([c('PermitRootLogin no', 'pass')])).toBeNull());

  it('verify.sh: alle Dienste aktiv, ausgenommene zählen nicht', () => {
    const h = heapSummary([c('hardened_malloc installiert', 'pass', 'Version 2026121600-d84693b, /usr/local/lib64/libhardened_malloc.so'),
      c('hardened_malloc: sshd', 'pass'), c('hardened_malloc: rsyslog', 'pass'), c('hardened_malloc: nginx', 'skip', 'ausgenommen'), c('hardened_malloc: Container', 'pass')])!;
    expect(h).toMatchObject({ state: 'aktiv', ok: 3, total: 3, version: '2026121600-d84693b' });
    expect(h.parts.map((p) => p.name)).toEqual(['sshd', 'rsyslog', 'nginx', 'Container']);
  });

  it('teilweise und fehlend', () => {
    expect(heapSummary([c('hardened_malloc installiert', 'pass', 'Version x, y'), c('hardened_malloc: sshd', 'pass'), c('hardened_malloc: Container', 'fail')])!.state).toBe('teilweise');
    expect(heapSummary([c('hardened_malloc installiert', 'fail', 'fehlt'), c('hardened_malloc: sshd', 'fail')])!.state).toBe('fehlt');
  });

  it('bewusst aus', () => expect(heapSummary([c('hardened_malloc für Netz- und Systemdienste', 'skip', 'bewusst aus')])!.state).toBe('aus'));

  it('Prüfskript für fremde Server (Sammelprüfung)', () => {
    expect(heapSummary([c('Heap-Härtung (hardened_malloc)', 'pass', 'aktiv in: sshd chronyd')])).toMatchObject({ state: 'aktiv', ok: 2, total: 2 });
    expect(heapSummary([c('Heap-Härtung (hardened_malloc)', 'warn', 'aktiv in: sshd; ohne: rsyslog')])).toMatchObject({ state: 'teilweise', ok: 1, total: 2 });
    expect(heapSummary([c('Heap-Härtung (hardened_malloc)', 'warn', 'nicht eingerichtet (sshd chronyd) – SSH-Schnellbefehl hardened_malloc einrichten')])).toMatchObject({ state: 'fehlt', ok: 0, total: 2 });
  });

  it('Frontend-Kopie ist identisch', () => {
    const front = fileURLToPath(new URL('../../frontend/src/api/heapHardening.ts', import.meta.url));
    if (!existsSync(front)) return;
    expect(readFileSync(front, 'utf8')).toBe(readFileSync(fileURLToPath(new URL('../src/heapHardening.ts', import.meta.url)), 'utf8'));
  });

  it('hardened-malloc.sh für fremde Server (frontend/public/agent) ist identisch mit der Härtung', () => {
    const a = fileURLToPath(new URL('../../frontend/public/agent/hardened-malloc.sh', import.meta.url));
    const b = fileURLToPath(new URL('../../fedora-hardening/scripts/hardened-malloc.sh', import.meta.url));
    if (!existsSync(a) || !existsSync(b)) return;
    expect(readFileSync(a, 'utf8')).toBe(readFileSync(b, 'utf8'));
  });
});
