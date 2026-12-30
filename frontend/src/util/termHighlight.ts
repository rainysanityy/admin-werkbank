/**
 * Hervorhebung im SSH-Terminal: erkennt Prompt, Befehle und typische Ausgaben (Fehler, IP-Adressen, Pfade, Zahlen …) in einer Zeile.
 * Reine Textanalyse ohne Rückwirkung auf die Sitzung; gefärbt werden nur Zeichen, denen der Server selbst keine Farbe gibt.
 */
export type TokenKind = 'user' | 'root' | 'host' | 'dir' | 'mark' | 'cmd' | 'sudo' | 'opt' | 'str' | 'op' | 'err' | 'warn' | 'ok'
  | 'num' | 'ip' | 'url' | 'date' | 'head' | 'ver' | 'key' | 'path' | 'unit' | 'dim';
export interface Token { start: number; end: number; kind: TokenKind }

// [user@host dir]$  (RHEL, AlmaLinux, Fedora)  und  user@host:dir$  (Debian, Ubuntu)
const PROMPT_RH = /^((?:\([\w .-]+\) )?\[)([\w.-]+)(@)([\w.-]+)( )([^\]]*)(\])([$#])(?= |$)/;
const PROMPT_DEB = /^((?:\([\w .-]+\) )?)([\w.-]+)(@)([\w.-]+)(:)([^$#]*?)()([$#%])(?= |$)/;

/** Zeile beginnt mit einem Shell-Prompt? */
export const isPrompt = (line: string) => PROMPT_RH.test(line) || PROMPT_DEB.test(line);

const L = '(?<![\\p{L}\\p{N}_./@-])';
const R = '(?![\\p{L}\\p{N}_/@=-]|\\.[\\p{L}\\p{N}])';
const NONE = '(?<!(?<![\\p{L}\\p{N}])(?:0|no|kein|keine|ohne|without) )';
const words = (list: string, flags = 'giu', pre = '') => new RegExp(`${pre}${L}(?:${list})${R}`, flags);

const RULES: [TokenKind | ((m: string) => TokenKind), RegExp][] = [
  ['url', /\b(?:https?|ssh|ftp):\/\/[^\s"'<>)\]]+/g],
  ['date', /\b\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d)?(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?)?/g],
  ['date', /(?<![\p{L}])(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Mo|Di|Mi|Do|Fr|Sa|So),? )?(?:\d{1,2}\.? )?(?:Jan|Feb|Mar|Mär|Apr|May|Mai|Jun|Jul|Aug|Sep|Oct|Okt|Nov|Dec|Dez)(?: [ \d]?\d)?(?: \d{4})? \d\d:\d\d(?::\d\d)?(?: (?:[A-Z]{3,4} )?\d{4})?(?: (?:GMT|UTC|CET|CEST))?/gu],
  ['date', /(?<![\w:.])\d{1,2}:\d\d(?::\d\d)?(?![\w:])/g],
  ['str', /(?<![\p{L}\p{N}])(?:"[^"]{1,200}"|'[^']{1,200}'|„[^“]{1,200}“)/gu],
  ['dim', /^[-dlcbps](?:[r-][w-][xsStT-]){3}[.+@]?(?= )/g],
  ['ip', /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2}|:\d{1,5})?(?![\d.]*\d)/g],
  ['ip', /(?<![\w:])(?=[0-9a-f:]*::|(?:[0-9a-f]{1,4}:){5})[0-9a-f:]{3,}(?:\/\d+)?(?![\w:])/gi],
  // Füllstand vor einem Einhängepunkt (df): ab 75 % gelb, ab 90 % rot
  [(m) => (parseInt(m, 10) >= 90 ? 'err' : parseInt(m, 10) >= 75 ? 'warn' : 'ok'), /\b\d{1,3}%(?=\s+\/)/g],
  ['err', words('err|errors?|fail(?:ed|ures?|s)?|fatal|panic|crit(?:ical)?|emerg|denied|refused|unreachable|invalid|abort(?:ed)?|segfault|killed|unauthorized|not found|no such file or directory|fehler|fehlerhaft|fehlgeschlagen|verweigert|abgelehnt|abgebrochen|ungültig(?:e[rsn]?)?|nicht gefunden', 'giu', NONE)],
  ['warn', words('warn|warnings?|warnung(?:en)?|deprecated|veraltet|degraded|time(?:d )?out|zeitüberschreitung|inactive|inaktiv|dead|disabled|deaktiviert|masked|skipped|übersprungen|pending|restarting|activating', 'giu', NONE)],
  ['ok', words('ok|success(?:ful(?:ly)?)?|succeeded|passed|active|running|enabled|done|completed?|started|listening|listen|estab|accepted|aktiv|aktiviert|läuft|erfolgreich|fertig|gestartet|erledigt|installiert')],
  ['ok', new RegExp(`${L}(?:UP|up(?= +\\d))${R}`, 'gu')],
  ['ok', /[✓✔]/g], ['err', /●(?=.*\bfailed\b)/g], ['ok', /●/g], ['err', /[✗✘×]/g],
  ['unit', /(?<![\w./-])[\w@.:-]+\.(?:service|timer|socket|mount|target|conf|rpm|deb)\b/g],
  ['path', /(?<![\p{L}\p{N}_.:~/-])~?(?:\/[\p{L}\p{N}_.@%+~-]+)+\/?/gu],
  ['key', /(?<![\w-])[A-Za-z_][\w.-]*(?==[^\s=])/g],
  ['ver', /(?<![\w.])(?:\d+:)?\d+(?:\.\d+)+-[\w.+~]+|(?<![\w.])\d+(?:\.\d+){2,}(?![\w.])/g],
  ['num', /(?<![\p{L}\p{N}_.-])\d+(?:[.,]\d+)*(?:\s?(?:[KMGTP]i?B?|[kKMGT]?B|ms|s|min|h)(?![\p{L}\p{N}])|%)?(?![\p{L}\p{N}_])/gu],
];
const HEAD_DF = /^(?:Filesystem|Dateisystem)\s.*$/;
const isHeader = (s: string) => HEAD_DF.test(s) || (/^[\sA-ZÄÖÜ0-9_%()./:#-]+$/.test(s) && (s.match(/[A-ZÄÖÜ][A-ZÄÖÜ_-]+/g)?.length ?? 0) >= 3 && !/\d{2}/.test(s));

function output(text: string, from: number, out: Token[]) {
  if (isHeader(text)) { const a = text.search(/\S/); out.push({ start: from + a, end: from + text.trimEnd().length, kind: 'head' }); return; }
  const used = new Uint8Array(text.length);
  for (const [kind, re] of RULES) {
    for (const m of text.matchAll(re)) {
      const a = m.index; const b = a + m[0].length;
      if (b === a || used[a] || used[b - 1]) continue;
      used.fill(1, a, b);
      out.push({ start: from + a, end: from + b, kind: typeof kind === 'string' ? kind : kind(m[0]) });
    }
  }
}

function command(text: string, from: number, out: Token[]) {
  let expect = true; // nächstes Wort ist ein Befehl
  for (const m of text.matchAll(/"[^"]*"?|'[^']*'?|&&|\|\||[|;&]|\d?>{1,2}(?:&\d)?|<{1,3}|[^\s"'|;&<>]+/g)) {
    const w = m[0]; const start = from + m.index; const end = start + w.length;
    const add = (kind: TokenKind) => out.push({ start, end, kind });
    if (/^["']/.test(w)) { add('str'); expect = false; }
    else if (/^(?:&&|\|\||[|;&])$/.test(w)) { add('op'); expect = true; }
    else if (/^\d?>|^</.test(w)) add('op');
    else if (w.startsWith('#')) { out.push({ start, end: from + text.trimEnd().length, kind: 'dim' }); return; }
    else if (expect && /^\w+=/.test(w)) add('key');
    else if (expect && /^(?:sudo|doas)$/.test(w)) add('sudo');
    else if (w.startsWith('-')) add('opt');
    else if (expect) { add('cmd'); expect = false; }
    else if (w.startsWith('$')) add('key');
    else if (/^(?:https?|ssh):\/\//.test(w)) add('url');
    else if (/^[~.]{0,2}\//.test(w)) add('path');
    else if (/^(?:\d{1,3}\.){3}\d{1,3}/.test(w)) add('ip');
    else if (/^\d+$/.test(w)) add('num');
  }
}

export function highlightLine(line: string): Token[] {
  const out: Token[] = [];
  if (!line.trim() || line.length > 2000) return out;
  const m = PROMPT_RH.exec(line) ?? PROMPT_DEB.exec(line);
  if (!m) { output(line, 0, out); return out; }
  const root = m[8] === '#';
  const kinds: (TokenKind | null)[] = ['dim', root ? 'root' : 'user', 'dim', 'host', 'dim', 'dir', 'dim', root ? 'root' : 'mark'];
  let pos = 0;
  kinds.forEach((kind, i) => { const len = m[i + 1]!.length; if (len && kind) out.push({ start: pos, end: pos + len, kind }); pos += len; });
  command(line.slice(pos), pos, out);
  return out;
}
