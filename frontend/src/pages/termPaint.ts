/**
 * Legt die Hervorhebung (util/termHighlight.ts) als Dekoration über die sichtbaren Zeilen von xterm.js.
 * Der Puffer bleibt unverändert: Kopieren, Aufzeichnung und das, was der Server sendet oder empfängt, sind nicht betroffen.
 * Zeichen mit eigener Farbe vom Server behalten sie; in Vollbildprogrammen (vim, htop, less) passiert nichts.
 */
import type { IDecoration, IMarker, Terminal } from '@xterm/xterm';
import { highlightLine, isPrompt, type TokenKind } from '../util/termHighlight';

interface Painted { text: string; marker: IMarker; rows: IMarker[]; decos: IDecoration[] }

export function paintTerminal(t: Terminal, c: Record<TokenKind, string>): { dispose: () => void } {
  let lines: Painted[] = [];
  let busy = false;
  const drop = (p: Painted) => { p.decos.forEach((d) => d.dispose()); p.rows.forEach((m) => m?.dispose()); };
  const clear = () => { lines.forEach(drop); lines = []; };

  const paint = (first: number, count: number, text: string): Painted | null => {
    const b = t.buffer.active;
    const marker = t.registerMarker(first - (b.baseY + b.cursorY));
    if (!marker || marker.line < 0) { marker?.dispose(); return null; }
    const p: Painted = { text, marker, rows: [marker], decos: [] };
    // Zeichen → Zelle (breite Zeichen belegen zwei Zellen) und ob der Server die Zelle selbst gefärbt hat
    const cells: { row: number; x: number; own: boolean }[] = [];
    const cell = b.getNullCell();
    for (let r = 0; r < count; r++) {
      const line = b.getLine(first + r)!;
      for (let x = 0; x < line.length; x++) {
        if (!line.getCell(x, cell) || cell.getWidth() === 0) continue;
        const own = !cell.isFgDefault() || !cell.isBgDefault() || !!cell.isInverse() || !!cell.isDim() || !!cell.isInvisible();
        for (let n = Math.max(1, cell.getChars().length); n > 0; n--) cells.push({ row: r, x, own });
      }
    }
    const at = (r: number) => (p.rows[r] ??= t.registerMarker(first + r - (b.baseY + b.cursorY)));
    const deco = (r: number, x: number, width: number, color: string | undefined) => {
      const d = t.registerDecoration({ marker: at(r), x, width, foregroundColor: color });
      if (d) p.decos.push(d);
      return d;
    };
    if (isPrompt(text)) deco(0, 0, 1, undefined)?.onRender((el) => el.classList.add('term-prompt-mark'));
    for (const k of highlightLine(text)) {
      let run: { row: number; x: number; end: number } | null = null;
      const flush = () => { if (run) deco(run.row, run.x, run.end - run.x, c[k.kind]); run = null; };
      for (let i = k.start; i < k.end; i++) {
        const z = cells[i];
        if (!z || z.own) { flush(); continue; }
        if (run && (run as { row: number }).row !== z.row) flush();
        if (run) (run as { end: number }).end = z.x + 1; else run = { row: z.row, x: z.x, end: z.x + 1 };
      }
      flush();
    }
    return p;
  };

  const scan = () => {
    if (busy) return;
    const b = t.buffer.active;
    if (b.type === 'alternate') return;
    busy = true;
    const known = new Map<number, Painted>();
    for (const p of lines) { if (p.marker.isDisposed || known.has(p.marker.line)) drop(p); else known.set(p.marker.line, p); }
    const next: Painted[] = [];
    let y = b.viewportY;
    while (y > 0 && b.getLine(y)?.isWrapped) y--;
    const end = Math.min(b.length, b.viewportY + t.rows);
    while (y < end) {
      let n = 1;
      let text = b.getLine(y)?.translateToString(false) ?? '';
      while (b.getLine(y + n)?.isWrapped) { text += b.getLine(y + n)!.translateToString(false); n++; }
      text = text.trimEnd();
      const old = known.get(y);
      if (old && old.text === text) { next.push(old); known.delete(y); }
      else if (text) { const p = paint(y, n, text); if (p) next.push(p); }
      y += n;
    }
    // Zeilen außerhalb des Bildes freigeben; beim Zurückblättern werden sie neu erkannt
    known.forEach(drop);
    lines = next;
    busy = false;
  };

  // Läuft viel Text durch, wird nur alle 100 ms gefärbt, damit die Ausgabe flüssig bleibt; beim Tippen sofort
  let last = 0; let cost = 0; let timer = 0;
  const run = () => { window.clearTimeout(timer); timer = 0; const a = performance.now(); scan(); last = performance.now(); cost = last - a; };
  const soon = () => {
    if (busy || timer) return;
    const wait = cost > 2 ? last + 100 - performance.now() : 0;
    if (wait > 0) timer = window.setTimeout(run, wait); else run();
  };
  const subs = [t.onWriteParsed(soon), t.onRender(soon), t.onResize(clear),
    // Vollbildprogramme zählen ihre Zeilen neu ab 0: ohne Aufräumen lägen die Farben dort auf fremdem Text
    t.buffer.onBufferChange(clear)];
  scan();
  return { dispose: () => { window.clearTimeout(timer); subs.forEach((s) => s.dispose()); clear(); } };
}
