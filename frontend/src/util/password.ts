/** Zufallskennwörter mit crypto.getRandomValues (ohne Modulo-Verzerrung), für „Kennwort erzeugen“ im Vault. */
const SETS = {
  lower: 'abcdefghijkmnopqrstuvwxyz',
  upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  digits: '23456789',
  symbols: '!#$%&*+-=?@_.:,;',
};

function randomIndex(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < limit) return buf[0]! % max;
  }
}

export interface PwOptions { length: number; upper: boolean; digits: boolean; symbols: boolean }

export function generatePassword(o: PwOptions): string {
  const groups = [SETS.lower, o.upper ? SETS.upper : '', o.digits ? SETS.digits : '', o.symbols ? SETS.symbols : ''].filter(Boolean);
  const all = groups.join('');
  // aus jeder gewählten Gruppe mindestens ein Zeichen
  const chars = groups.map((g) => g[randomIndex(g.length)]!);
  while (chars.length < o.length) chars.push(all[randomIndex(all.length)]!);
  for (let i = chars.length - 1; i > 0; i--) { const j = randomIndex(i + 1); [chars[i], chars[j]] = [chars[j]!, chars[i]!]; }
  return chars.join('');
}
