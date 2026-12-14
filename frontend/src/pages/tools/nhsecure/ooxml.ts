/**
 * Kleine Helfer, um eine vorhandene .xlsx-Datei im Browser zu befüllen, OHNE sie neu aufzubauen:
 * Die Datei wird entpackt, nur die betroffenen Zellen werden im Arbeitsblatt-XML ersetzt, alles andere
 * (Formate, verbundene Zellen, Auswahllisten, bedingte Formatierung, Bilder, Kopf-/Fußzeilen,
 * SharePoint-Eigenschaften) bleibt Byte für Byte erhalten. Strings werden als Inline-Strings geschrieben,
 * die Shared-Strings-Tabelle bleibt unverändert.
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';

export type CellValue = string | number | null;

const esc = (s: string) =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* ------------------------------------------------------------ Zellbezüge */
export function colToNum(c: string): number { let n = 0; for (const ch of c) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }
export function numToCol(n: number): string { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
export function splitRef(ref: string): { col: string; row: number } {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref);
  if (!m) throw new Error(`Ungültiger Zellbezug: ${ref}`);
  return { col: m[1], row: Number(m[2]) };
}

/** Excel-Seriennummer (1900er-System) für ein Datum JJJJ-MM-TT. */
export function dateSerial(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}
export function serialToIso(n: number): string {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  return d.toISOString().slice(0, 10);
}

/* ------------------------------------------------------------ Paket */
export class XlsxPackage {
  private files: Record<string, Uint8Array>;
  private text = new Map<string, string>();

  constructor(bytes: Uint8Array) {
    this.files = unzipSync(bytes);
    if (!this.files['xl/workbook.xml']) throw new Error('Keine Excel-Arbeitsmappe (.xlsx)');
  }

  has(path: string): boolean { return this.text.has(path) || path in this.files; }
  read(path: string): string {
    const t = this.text.get(path);
    if (t !== undefined) return t;
    const f = this.files[path];
    if (!f) throw new Error(`Datei fehlt in der Arbeitsmappe: ${path}`);
    const s = strFromU8(f);
    this.text.set(path, s);
    return s;
  }
  write(path: string, xml: string): void { this.text.set(path, xml); this.dirty.add(path); }
  private dirty = new Set<string>();

  /** Pfad des Arbeitsblatts zum Blattnamen (über workbook.xml und dessen Beziehungen). */
  sheetPath(name: string): string {
    const wb = this.read('xl/workbook.xml');
    const m = new RegExp(`<sheet [^>]*name="${reEsc(esc(name))}"[^>]*r:id="([^"]+)"`).exec(wb)
      ?? new RegExp(`<sheet [^>]*r:id="([^"]+)"[^>]*name="${reEsc(esc(name))}"`).exec(wb);
    if (!m) throw new Error(`Tabellenblatt „${name}“ nicht gefunden`);
    const rels = this.read('xl/_rels/workbook.xml.rels');
    const t = new RegExp(`<Relationship [^>]*Id="${reEsc(m[1])}"[^>]*Target="([^"]+)"`).exec(rels)
      ?? new RegExp(`<Relationship [^>]*Target="([^"]+)"[^>]*Id="${reEsc(m[1])}"`).exec(rels);
    if (!t) throw new Error(`Beziehung für „${name}“ fehlt`);
    return t[1].startsWith('/') ? t[1].slice(1) : `xl/${t[1].replace(/^\.\//, '')}`;
  }

  /** sheetId aus workbook.xml (wird in calcChain.xml als i= verwendet). */
  sheetId(name: string): number {
    const m = new RegExp(`<sheet [^>]*name="${reEsc(esc(name))}"[^>]*sheetId="(\\d+)"`).exec(this.read('xl/workbook.xml'));
    return m ? Number(m[1]) : -1;
  }

  /** Neue .xlsx: unveränderte Dateien werden mit ihren Originalbytes und in der Originalreihenfolge geschrieben. */
  toBytes(): Uint8Array {
    const out: Zippable = {};
    for (const k of Object.keys(this.files)) out[k] = this.dirty.has(k) ? strToU8(this.text.get(k)!) : this.files[k];
    return zipSync(out, { level: 6 });
  }

  /* ---------------------------------------------- Lesen */
  private shared: string[] | null = null;
  sharedStrings(): string[] {
    if (this.shared) return this.shared;
    const out: string[] = [];
    if (this.has('xl/sharedStrings.xml')) {
      const xml = this.read('xl/sharedStrings.xml');
      for (const si of xml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
        out.push([...si[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t\s*\/>/g)].map((t) => unesc(t[1] ?? '')).join(''));
      }
    }
    this.shared = out;
    return out;
  }

  /** Alle Zellwerte eines Blatts als Map Bezug → Wert (Zahlen als number, Text als string). */
  readCells(sheet: string): Map<string, string | number> {
    const xml = this.read(this.sheetPath(sheet));
    const ss = this.sharedStrings();
    const map = new Map<string, string | number>();
    for (const c of xml.matchAll(/<c r="([A-Z]+\d+)"((?:\s+[\w:]+="[^"]*")*)\s*(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const body = c[3];
      if (!body) continue;
      const t = /\st="([^"]+)"/.exec(c[2])?.[1];
      if (t === 'inlineStr') {
        map.set(c[1], [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((x) => unesc(x[1])).join(''));
        continue;
      }
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      if (v === undefined) continue;
      if (t === 's') map.set(c[1], ss[Number(v)] ?? '');
      else if (t === 'str' || t === 'e') map.set(c[1], unesc(v));
      else if (t === 'b') map.set(c[1], v === '1' ? 'WAHR' : 'FALSCH');
      else map.set(c[1], Number(v));
    }
    return map;
  }
}

/* ------------------------------------------------------------ Schreiben in Blatt-XML */
const rowRe = (r: number) => new RegExp(`<row r="${r}"((?:\\s+[\\w:]+="[^"]*")*)\\s*(?:/>|>([\\s\\S]*?)</row>)`);
const cellRe = (ref: string) => new RegExp(`<c r="${ref}"((?:\\s+[\\w:]+="[^"]*")*)\\s*(?:/>|>[\\s\\S]*?</c>)`);

/**
 * Setzt den Wert einer Zelle und behält ihr Format (s=…). null leert die Zelle.
 * Fehlt Zeile oder Zelle im XML, wird sie an der richtigen Stelle ergänzt.
 */
export function setCell(sheetXml: string, ref: string, value: CellValue): string {
  const { col, row } = splitRef(ref);
  const rm = rowRe(row).exec(sheetXml);
  if (!rm) {
    // Zeile fehlt: vor der ersten Zeile mit größerer Nummer einfügen
    const newRow = `<row r="${row}">${buildCell(ref, '', value)}</row>`;
    const after = [...sheetXml.matchAll(/<row r="(\d+)"/g)].find((m) => Number(m[1]) > row);
    if (after) return sheetXml.slice(0, after.index) + newRow + sheetXml.slice(after.index);
    if (/<sheetData\s*\/>/.test(sheetXml)) return sheetXml.replace(/<sheetData\s*\/>/, `<sheetData>${newRow}</sheetData>`);
    return sheetXml.replace('</sheetData>', `${newRow}</sheetData>`);
  }
  const rowStart = rm.index;
  const rowXml = rm[0];
  let inner = rm[2] ?? '';
  const cm = cellRe(ref).exec(inner);
  if (cm) {
    const attrs = cm[1].replace(/\s+t="[^"]*"/, '').replace(/\s+r="[^"]*"/, '');
    inner = inner.slice(0, cm.index) + buildCell(ref, attrs, value) + inner.slice(cm.index + cm[0].length);
  } else {
    const n = colToNum(col);
    const next = [...inner.matchAll(/<c r="([A-Z]+)\d+"/g)].find((m) => colToNum(m[1]) > n);
    const cell = buildCell(ref, '', value);
    inner = next ? inner.slice(0, next.index) + cell + inner.slice(next.index) : inner + cell;
  }
  const newRow = `<row r="${row}"${rm[1]}>${inner}</row>`;
  return sheetXml.slice(0, rowStart) + newRow + sheetXml.slice(rowStart + rowXml.length);
}

function buildCell(ref: string, attrs: string, value: CellValue): string {
  if (value === null || value === '') return `<c r="${ref}"${attrs}/>`;
  if (typeof value === 'number') return `<c r="${ref}"${attrs}><v>${value}</v></c>`;
  return `<c r="${ref}"${attrs} t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

/* ------------------------------------------------------------ Zeilen einfügen */
/** Verschiebt eine Zeilennummer: alles ab `at` rutscht um `k` nach unten. */
const shiftRow = (r: number, at: number, k: number) => (r >= at ? r + k : r);

/** Bereich „A1:B2“ bzw. „A1“ (auch mit $) verschieben; Bereiche, die `at` überspannen, wachsen mit. */
function shiftRange(range: string, at: number, k: number): string {
  const [a, b] = range.split(':');
  const pa = /^(\$?[A-Z]+\$?)(\d+)$/.exec(a);
  if (!pa) return range;
  if (!b) return `${pa[1]}${shiftRow(Number(pa[2]), at, k)}`;
  const pb = /^(\$?[A-Z]+\$?)(\d+)$/.exec(b);
  if (!pb) return range;
  const r1 = Number(pa[2]), r2 = Number(pb[2]);
  const n1 = r1 >= at ? r1 + k : r1;
  const n2 = r2 >= at ? r2 + k : r2;
  return `${pa[1]}${n1}:${pb[1]}${n2}`;
}
const shiftSqref = (sq: string, at: number, k: number) => sq.split(/\s+/).filter(Boolean).map((r) => shiftRange(r, at, k)).join(' ');

/**
 * Fügt `k` Zeilen VOR Zeile `at` ein, jeweils als Kopie von Zeile `at - 1` (Format, feste Inhalte,
 * einzeilige Verbünde). Verschoben bzw. erweitert werden Zeilen, Verbünde, Auswahllisten, bedingte
 * Formatierungen (auch x14), Seitenumbrüche und der benutzte Bereich. Formeln im Blatt werden NICHT
 * umgeschrieben – die Vorlage enthält unterhalb der Tabellen nur Formeln mit Bezug auf andere Blätter.
 */
export function insertRows(sheetXml: string, at: number, k: number): string {
  if (k <= 0) return sheetXml;
  const src = at - 1;
  let xml = sheetXml;

  // 1. sheetData: Zeilen ab `at` umnummerieren (von unten nach oben ist bei Regex-Ersatz egal)
  const sdStart = xml.indexOf('<sheetData');
  const sdEnd = xml.indexOf('</sheetData>');
  let sd = xml.slice(sdStart, sdEnd);
  sd = sd.replace(/<row r="(\d+)"((?:\s+[\w:]+="[^"]*")*)\s*(\/>|>([\s\S]*?)<\/row>)/g, (all, rs: string, attrs: string, _end: string, inner?: string) => {
    const r = Number(rs);
    if (r < at) return all;
    const nr = r + k;
    const ni = (inner ?? '').replace(/<c r="([A-Z]+)\d+"/g, (_m, c: string) => `<c r="${c}${nr}"`);
    return inner === undefined ? `<row r="${nr}"${attrs}/>` : `<row r="${nr}"${attrs}>${ni}</row>`;
  });
  // Kopien der Vorlagezeile einfügen
  const srcM = rowRe(src).exec(sd);
  if (!srcM) throw new Error(`Zeile ${src} fehlt`);
  let copies = '';
  for (let i = 0; i < k; i++) {
    const nr = at + i;
    copies += srcM[0].replace(`<row r="${src}"`, `<row r="${nr}"`).replace(new RegExp(`<c r="([A-Z]+)${src}"`, 'g'), (_m, c: string) => `<c r="${c}${nr}"`);
  }
  sd = sd.slice(0, srcM.index + srcM[0].length) + copies + sd.slice(srcM.index + srcM[0].length);
  xml = xml.slice(0, sdStart) + sd + xml.slice(sdEnd);

  // 2. Verbundene Zellen
  xml = xml.replace(/<mergeCells count="\d+">([\s\S]*?)<\/mergeCells>/, (_all, inner: string) => {
    const refs = [...inner.matchAll(/<mergeCell ref="([^"]+)"\/>/g)].map((m) => m[1]);
    const out: string[] = [];
    for (const ref of refs) {
      out.push(shiftRange(ref, at, k));
      const [a, b] = ref.split(':');
      if (b && splitRef(a).row === src && splitRef(b).row === src) {
        for (let i = 0; i < k; i++) out.push(`${splitRef(a).col}${at + i}:${splitRef(b).col}${at + i}`);
      }
    }
    return `<mergeCells count="${out.length}">${out.map((r) => `<mergeCell ref="${r}"/>`).join('')}</mergeCells>`;
  });

  // 3. Bereiche, die die Vorlagezeile enthalten, wachsen mit (Auswahllisten, bedingte Formatierung)
  const grow = (sq: string) => sq.split(/\s+/).filter(Boolean).map((r) => {
    const [a, b] = r.split(':');
    const r1 = splitRef(a).row, r2 = splitRef(b ?? a).row;
    if (r1 <= src && r2 === src) return `${a.replace(/\d+$/, String(r1))}:${(b ?? a).replace(/\d+$/, String(src + k))}`;
    return shiftRange(r, at, k);
  }).join(' ');
  xml = xml.replace(/\ssqref="([^"]+)"/g, (_m, sq: string) => ` sqref="${grow(sq)}"`);
  xml = xml.replace(/<xm:sqref>([^<]+)<\/xm:sqref>/g, (_m, sq: string) => `<xm:sqref>${grow(sq)}</xm:sqref>`);

  // 4. Benutzter Bereich, Seitenumbrüche
  xml = xml.replace(/<dimension ref="([^"]+)"\/>/, (_m, r: string) => `<dimension ref="${shiftSqref(r, at, k)}"/>`);
  xml = xml.replace(/<brk id="(\d+)"/g, (_m, id: string) => `<brk id="${shiftRow(Number(id), at, k)}"`);
  return xml;
}

/** Druckbereich/benannte Bereiche eines Blatts in workbook.xml verschieben. */
export function shiftDefinedNames(workbookXml: string, sheet: string, at: number, k: number): string {
  const q = sheet.includes(' ') || sheet.includes('-') ? `'${sheet}'` : sheet;
  return workbookXml.replace(new RegExp(`(${reEsc(esc(q))}!)(\\$?[A-Z]+\\$?\\d+(?::\\$?[A-Z]+\\$?\\d+)?)`, 'g'),
    (_m, p: string, r: string) => p + shiftRange(r, at, k));
}

/** calcChain.xml: Formelzellen des Blatts (i = sheetId) verschieben. */
export function shiftCalcChain(xml: string, sheetId: number, at: number, k: number): string {
  return xml.replace(/<c r="([A-Z]+)(\d+)"([^>]*?)\/>/g, (all, c: string, r: string, rest: string) => {
    const i = /\si="(\d+)"/.exec(rest)?.[1];
    // ohne i gilt das Blatt der vorherigen Zelle – in der Vorlage hat jede Zelle ein i
    if (Number(i) !== sheetId) return all;
    return `<c r="${c}${shiftRow(Number(r), at, k)}"${rest}/>`;
  });
}
