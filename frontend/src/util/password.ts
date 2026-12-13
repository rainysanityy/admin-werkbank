/** Zufallskennwörter mit crypto.getRandomValues (ohne Modulo-Verzerrung). */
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

export function entropyBits(o: PwOptions): number {
  const n = SETS.lower.length + (o.upper ? SETS.upper.length : 0) + (o.digits ? SETS.digits.length : 0) + (o.symbols ? SETS.symbols.length : 0);
  return Math.round(o.length * Math.log2(n));
}

// Passphrase: Wörter aus einer kleinen eingebauten deutschen Liste (für Merkbarkeit; Länge gleicht die kleine Liste aus)
const WORDS = ('ahorn anker apfel atlas balkon banane berg birke blitz boot brezel brunnen burg dach dampf delfin donner drache eiche eimer engel ' +
  'erbse falke farn feder fels fenster fichte flamme floss fluss fuchs garten gipfel glocke gras hafen hammer hase hecht heide himmel hirsch honig ' +
  'hummel igel insel jacke kabel kaffee kamel kanne karte kerze kiefer kiste klee knopf koffer komet kompass kran krone kugel lampe laterne ' +
  'leiter linde loewe luchs magnet mantel marder meise mond moos motor muehle nebel nadel nest ofen orgel otter palme panther pfeffer pinsel ' +
  'planet quelle rabe radar regen reiher ring rose sattel schal schiff schnee segel sonne spiegel stern sturm tanne teller tiger turm ufer ' +
  'vogel wagen wal wald welle wiese wind wolke zebra ziegel zimt zitrone zucker zwerg').split(' ');

export function generatePassphrase(words: number, sep = '-'): string {
  const out = Array.from({ length: words }, () => WORDS[randomIndex(WORDS.length)]!);
  out.push(String(randomIndex(90) + 10));
  return out.join(sep);
}
export const passphraseBits = (words: number) => Math.round(words * Math.log2(WORDS.length) + Math.log2(90));
