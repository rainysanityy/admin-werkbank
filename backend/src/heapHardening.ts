/**
 * Heap-Härtung (GrapheneOS hardened_malloc) aus den Härtungsprüfungen eines Servers zusammenfassen:
 * verify.sh („hardened_malloc installiert“, „hardened_malloc: <dienst>“, „hardened_malloc: Container“),
 * werkbank-security-check („Heap-Härtung (hardened_malloc)“) und die Anwendungsprüfung des Backends.
 * Kopie: frontend/src/api/heapHardening.ts (Demo und Anzeige) – beide gleich halten (Test prüft das).
 */
type Status = 'pass' | 'fail' | 'warn' | 'info' | 'na' | 'skip';
interface Check { title: string; status: Status; detail: string }

export type HeapState = 'aktiv' | 'teilweise' | 'fehlt' | 'aus';
export interface HeapPart { name: string; status: Status; detail: string }
export interface HeapSummary { state: HeapState; ok: number; total: number; parts: HeapPart[]; version: string | null }

const PART = /^hardened_malloc: (.+)$/;

export function heapSummary(checks: Check[]): HeapSummary | null {
  const off = checks.find((c) => c.title === 'hardened_malloc für Netz- und Systemdienste' && c.status === 'skip');
  if (off) return { state: 'aus', ok: 0, total: 0, parts: [], version: null };
  const lib = checks.find((c) => c.title === 'hardened_malloc installiert');
  const agent = checks.find((c) => c.title === 'Heap-Härtung (hardened_malloc)');
  const parts: HeapPart[] = checks.filter((c) => PART.test(c.title)).map((c) => ({ name: PART.exec(c.title)![1]!, status: c.status, detail: c.detail }));
  if (!lib && !agent && !parts.length) return null;
  if (agent && !lib && !parts.length) {
    // Server ohne Werkbank-Härtung: eine Sammelprüfung „aktiv in: sshd rsyslog; ohne: nginx“
    const list = (key: string) => (new RegExp(`${key}:\\s*([^;–]+)`).exec(agent.detail)?.[1] ?? '').trim().split(/\s+/).filter(Boolean);
    const withHm = agent.status === 'pass' || /aktiv in:/.test(agent.detail) ? list('aktiv in') : [];
    const without = agent.status === 'pass' ? [] : list('ohne').length ? list('ohne') : (/\(([^)]+)\)/.exec(agent.detail)?.[1] ?? '').split(/\s+/).filter(Boolean);
    const p: HeapPart[] = [...withHm.map((name) => ({ name, status: 'pass' as Status, detail: '' })), ...without.map((name) => ({ name, status: 'warn' as Status, detail: '' }))];
    const ok = withHm.length;
    return { state: agent.status === 'pass' ? 'aktiv' : ok ? 'teilweise' : 'fehlt', ok, total: p.length, parts: p, version: null };
  }
  const counted = parts.filter((p) => p.status !== 'skip' && p.status !== 'na');
  const ok = counted.filter((p) => p.status === 'pass').length;
  const version = lib?.status === 'pass' ? (/Version (\S+?),/.exec(lib.detail)?.[1] ?? null) : null;
  const state: HeapState = lib && lib.status !== 'pass' ? 'fehlt' : ok === counted.length ? 'aktiv' : ok ? 'teilweise' : 'fehlt';
  return { state, ok, total: counted.length, parts, version };
}
