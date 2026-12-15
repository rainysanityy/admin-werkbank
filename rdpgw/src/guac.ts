/**
 * Guacamole-Protokoll (Textform): Anweisungen wie `4.size,1.0,4.1024,3.768;`.
 * Jedes Element ist `<Länge>.<Wert>`, die Länge zählt Unicode-Zeichen (Codepoints), nicht Bytes.
 */

const HIGH_SURROGATE = /[\uD800-\uDBFF]/g;

/** Anzahl der Codepoints (Ersatzpaare zählen als ein Zeichen). */
export function cpLength(s: string): number {
  const m = s.match(HIGH_SURROGATE);
  return s.length - (m ? m.length : 0);
}

/** Eine Anweisung kodieren. */
export function encode(opcode: string, ...args: (string | number)[]): string {
  return [opcode, ...args].map((a) => { const v = String(a); return `${cpLength(v)}.${v}`; }).join(',') + ';';
}

export type Instruction = { opcode: string; args: string[]; raw: string };

/**
 * Streaming-Parser: nimmt beliebig geschnittene Textstücke an und liefert vollständige Anweisungen
 * (mit ihrem Originaltext, damit sie unverändert weitergereicht werden können).
 */
export class GuacParser {
  private buf = '';
  /** Höchstlänge eines Elements – schützt vor Speicherverbrauch durch kaputte Längenangaben */
  constructor(private readonly maxElement = 1024 * 1024) {}

  push(chunk: string): Instruction[] {
    this.buf += chunk;
    const out: Instruction[] = [];
    let start = 0;
    for (;;) {
      const r = this.parseOne(start);
      if (!r) break;
      out.push(r.ins);
      start = r.end;
    }
    if (start) this.buf = this.buf.slice(start);
    if (this.buf.length > this.maxElement + 64) throw new Error('Guacamole: Anweisung zu lang');
    return out;
  }

  /** Noch nicht verarbeiteter Rest (für Tests). */
  get pending(): number { return this.buf.length; }

  private parseOne(from: number): { ins: Instruction; end: number } | null {
    const b = this.buf;
    const elems: string[] = [];
    let i = from;
    for (;;) {
      const dot = b.indexOf('.', i);
      if (dot < 0) {
        if (b.length - i > 12) throw new Error('Guacamole: ungültige Längenangabe');
        return null;
      }
      const lenStr = b.slice(i, dot);
      if (!/^\d{1,10}$/.test(lenStr)) throw new Error('Guacamole: ungültige Längenangabe');
      const len = Number(lenStr);
      if (len > this.maxElement) throw new Error('Guacamole: Element zu lang');
      // len Codepoints ab dot+1 – zuerst als UTF-16-Einheiten annehmen, bei Ersatzpaaren verlängern
      let endVal = dot + 1 + len;
      if (endVal > b.length) return null;
      let extra = (b.slice(dot + 1, endVal).match(HIGH_SURROGATE) ?? []).length;
      while (extra > 0) {
        const more = b.slice(endVal, endVal + extra);
        if (more.length < extra) return null;
        endVal += extra;
        extra = (more.match(HIGH_SURROGATE) ?? []).length;
      }
      if (endVal >= b.length) return null;
      elems.push(b.slice(dot + 1, endVal));
      const term = b[endVal];
      if (term === ';') {
        const [opcode, ...args] = elems;
        return { ins: { opcode: opcode!, args, raw: b.slice(from, endVal + 1) }, end: endVal + 1 };
      }
      if (term !== ',') throw new Error('Guacamole: ungültiges Trennzeichen');
      i = endVal + 1;
    }
  }
}
