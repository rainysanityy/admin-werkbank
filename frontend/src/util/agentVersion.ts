/** Agent-Version vergleichen (1.3.0, 1.3.0-win): mindestens want? */
export function agentAtLeast(v: string | null | undefined, want: [number, number]): boolean {
  const m = /^(\d+)\.(\d+)/.exec(v ?? ''); if (!m) return false;
  return Number(m[1]) > want[0] || (Number(m[1]) === want[0] && Number(m[2]) >= want[1]);
}
