/**
 * Formatierter Text der Dokumentation (Editor „wie Word“, TipTap/ProseMirror-JSON).
 *
 * Der Browser schickt ein JSON-Dokument; hier wird es streng gegen eine Positivliste geprüft und
 * normalisiert: nur bekannte Knoten, Auszeichnungen und Attribute, Farben nur aus der festen Palette,
 * Links nur http(s)/mailto, Bilder nur als eingebettete PNG/JPEG/WebP/GIF. Es wird nie HTML gespeichert.
 * Zusätzlich entsteht der reine Text für Suche und Auszüge sowie eine HTML-Datei für Word (.doc).
 */
import { HttpError } from './util.js';

export const TEXT_COLORS = ['red', 'orange', 'green', 'blue', 'purple', 'gray'] as const;
export const HIGHLIGHTS = ['yellow', 'green', 'blue', 'pink', 'orange'] as const;
const ALIGN = ['left', 'center', 'right', 'justify'] as const;
const IMG_SIZE = ['s', 'm', 'l', 'full'] as const;
const MAX_DEPTH = 40;
const MAX_NODES = 60_000;
const IMG_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const HREF_RE = /^(https?:\/\/[^\s<>"']+|mailto:[^\s<>"']+|\/[^\s<>"']*|#[A-Za-z0-9_-]*)$/i;

type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; marks?: Mark[]; text?: string };
type Mark = { type: string; attrs?: Record<string, unknown> };

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null);
const int = (v: unknown, min: number, max: number, def: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : def);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

const BLOCK_ALIGN = (a: Record<string, unknown>) => ({ textAlign: oneOf(ALIGN, a.textAlign) });
/** Knotentyp → normalisierte Attribute (null = keine) */
const NODES: Record<string, ((a: Record<string, unknown>) => Record<string, unknown>) | null> = {
  doc: null, text: null, hardBreak: null, horizontalRule: null, blockquote: null, listItem: null, bulletList: null, tableRow: null,
  paragraph: BLOCK_ALIGN,
  heading: (a) => ({ level: int(a.level, 1, 4, 2), ...BLOCK_ALIGN(a) }),
  orderedList: (a) => ({ start: int(a.start, 1, 100000, 1) }),
  taskList: null,
  taskItem: (a) => ({ checked: a.checked === true }),
  codeBlock: (a) => ({ language: /^[a-z0-9+#-]{1,20}$/i.test(str(a.language, 20)) ? str(a.language, 20) : null }),
  image: (a) => {
    const src = str(a.src, 8 * 1024 * 1024);
    if (!IMG_RE.test(src)) throw new HttpError(400, 'Bilder sind nur als eingebettete PNG, JPEG, WebP oder GIF erlaubt', 'doc_image');
    return { src, alt: str(a.alt, 300) || null, title: str(a.title, 300) || null, size: oneOf(IMG_SIZE, a.size) ?? 'full', sketch: sanitizeSketch(a.sketch) };
  },
  table: null,
  tableHeader: (a) => cellAttrs(a),
  tableCell: (a) => cellAttrs(a),
};
/**
 * Zeichnung (Skizze) zu einem Bild: Elemente wie im Whiteboard, damit sie sich später weiter bearbeiten lässt.
 * Nur bekannte Felder, Zahlen, Farben als #rrggbb; alles andere fällt weg. Ungültig → null (Bild bleibt).
 */
const SKETCH_TYPES = new Set(['pen', 'line', 'arrow', 'rect', 'ellipse', 'text', 'note', 'icon']);
const COLOR_RE = /^(#[0-9a-fA-F]{6}|none)$/;
export function sanitizeSketch(v: unknown): string | null {
  if (typeof v !== 'string' || !v || v.length > 600_000) return null;
  let arr: unknown;
  try { arr = JSON.parse(v); } catch { return null; }
  if (!Array.isArray(arr) || arr.length > 3000) return null;
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e6 ? Math.round(x * 10) / 10 : 0);
  const out = [];
  for (const e of arr) {
    if (!e || typeof e !== 'object') return null;
    const o = e as Record<string, unknown>;
    if (!SKETCH_TYPES.has(String(o.type))) continue;
    const pts = Array.isArray(o.points) ? o.points.slice(0, 20_000).map(num) : undefined;
    out.push({
      id: str(o.id, 40).replace(/[^a-z0-9]/gi, '') || 'x', type: String(o.type), x: num(o.x), y: num(o.y), w: num(o.w), h: num(o.h),
      ...(pts ? { points: pts } : {}),
      stroke: COLOR_RE.test(str(o.stroke, 10)) ? str(o.stroke, 10) : '#1f1f1f', fill: COLOR_RE.test(str(o.fill, 10)) ? str(o.fill, 10) : 'none',
      width: Math.min(40, Math.max(1, num(o.width) || 2)), z: num(o.z),
      ...(typeof o.text === 'string' ? { text: o.text.slice(0, 2000) } : {}),
      ...(typeof o.fontSize === 'number' ? { fontSize: Math.min(200, Math.max(8, num(o.fontSize))) } : {}),
    });
  }
  return out.length ? JSON.stringify(out) : null;
}

function cellAttrs(a: Record<string, unknown>) {
  const colwidth = Array.isArray(a.colwidth) && a.colwidth.length <= 50 && a.colwidth.every((w) => Number.isInteger(w) && w > 0 && w < 5000) ? a.colwidth : null;
  return { colspan: int(a.colspan, 1, 50, 1), rowspan: int(a.rowspan, 1, 500, 1), colwidth, align: oneOf(['left', 'center', 'right'] as const, a.align) };
}
const MARKS: Record<string, ((a: Record<string, unknown>) => Record<string, unknown>) | null> = {
  bold: null, italic: null, underline: null, strike: null, code: null, subscript: null, superscript: null,
  link: (a) => {
    const href = str(a.href, 2000).trim();
    if (!HREF_RE.test(href)) throw new HttpError(400, 'Links nur mit http(s)://, mailto: oder als Pfad in der Werkbank', 'doc_link');
    return { href };
  },
  textColor: (a) => ({ color: oneOf(TEXT_COLORS, a.color) ?? 'red' }),
  highlight: (a) => ({ color: oneOf(HIGHLIGHTS, a.color) ?? 'yellow' }),
};
/** Blockknoten, deren Text in der Suche durch einen Zeilenumbruch getrennt wird */
const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'taskItem', 'codeBlock', 'tableCell', 'tableHeader', 'blockquote']);

export interface RichResult { json: string; text: string }

/** Prüft und normalisiert ein Dokument; wirft HttpError 400 bei unzulässigem Inhalt. */
export function normalizeRich(raw: string): RichResult {
  let input: unknown;
  try { input = JSON.parse(raw); } catch { throw new HttpError(400, 'Inhalt ist kein gültiges Dokument', 'doc_json'); }
  let count = 0;
  const textParts: string[] = [];
  const walk = (n: unknown, depth: number): Json => {
    if (++count > MAX_NODES) throw new HttpError(413, 'Das Dokument ist zu umfangreich', 'doc_too_large');
    if (depth > MAX_DEPTH) throw new HttpError(400, 'Das Dokument ist zu tief verschachtelt', 'doc_depth');
    if (!n || typeof n !== 'object' || Array.isArray(n)) throw new HttpError(400, 'Ungültiger Dokumentknoten', 'doc_node');
    const o = n as Record<string, unknown>;
    const type = typeof o.type === 'string' ? o.type : '';
    if (!(type in NODES)) throw new HttpError(400, `Nicht erlaubtes Element im Dokument: ${type.slice(0, 30) || '?'}`, 'doc_node');
    if (depth === 0 && type !== 'doc') throw new HttpError(400, 'Ungültiges Dokument', 'doc_node');
    const out: Json = { type };
    const attrFn = NODES[type];
    if (attrFn) {
      const a = attrFn(o.attrs && typeof o.attrs === 'object' && !Array.isArray(o.attrs) ? (o.attrs as Record<string, unknown>) : {});
      const clean = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== null && v !== undefined));
      if (Object.keys(clean).length) out.attrs = clean;
    }
    if (type === 'text') {
      if (typeof o.text !== 'string' || !o.text.length) throw new HttpError(400, 'Leerer Textknoten', 'doc_node');
      out.text = o.text;
      textParts.push(o.text);
      if (Array.isArray(o.marks) && o.marks.length) {
        if (o.marks.length > 12) throw new HttpError(400, 'Zu viele Formatierungen', 'doc_mark');
        out.marks = o.marks.map((m) => {
          const mo = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
          const mt = typeof mo.type === 'string' ? mo.type : '';
          if (!(mt in MARKS)) throw new HttpError(400, `Nicht erlaubte Formatierung: ${mt.slice(0, 30) || '?'}`, 'doc_mark');
          const fn = MARKS[mt];
          const mk: Mark = { type: mt };
          if (fn) mk.attrs = fn(mo.attrs && typeof mo.attrs === 'object' ? (mo.attrs as Record<string, unknown>) : {});
          return mk;
        });
      }
      return out;
    }
    if (type === 'image' && out.attrs?.alt) textParts.push(String(out.attrs.alt));
    if (Array.isArray(o.content) && o.content.length) out.content = o.content.map((c) => walk(c, depth + 1));
    if (BLOCKS.has(type)) textParts.push('\n');
    return out;
  };
  const doc = walk(input, 0);
  const text = textParts.join('').replace(/\n{3,}/g, '\n\n').trim();
  return { json: JSON.stringify(doc), text };
}

/* ------------------------------------------------------------ Export als Word-kompatibles HTML (.doc) */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const COLOR_HEX: Record<string, string> = { red: '#c62828', orange: '#e65100', green: '#2e7d32', blue: '#1565c0', purple: '#6a1b9a', gray: '#616161' };
const HL_HEX: Record<string, string> = { yellow: '#fff59d', green: '#c8e6c9', blue: '#bbdefb', pink: '#f8bbd0', orange: '#ffe0b2' };

function marksHtml(text: string, marks: Mark[] | undefined): string {
  let h = esc(text);
  for (const m of marks ?? []) {
    const a = m.attrs ?? {};
    switch (m.type) {
      case 'bold': h = `<b>${h}</b>`; break;
      case 'italic': h = `<i>${h}</i>`; break;
      case 'underline': h = `<u>${h}</u>`; break;
      case 'strike': h = `<s>${h}</s>`; break;
      case 'code': h = `<code>${h}</code>`; break;
      case 'subscript': h = `<sub>${h}</sub>`; break;
      case 'superscript': h = `<sup>${h}</sup>`; break;
      case 'link': h = `<a href="${esc(String(a.href))}">${h}</a>`; break;
      case 'textColor': h = `<span style="color:${COLOR_HEX[String(a.color)] ?? '#000'}">${h}</span>`; break;
      case 'highlight': h = `<span style="background:${HL_HEX[String(a.color)] ?? '#ff0'}">${h}</span>`; break;
    }
  }
  return h;
}
function nodeHtml(n: Json): string {
  const inner = () => (n.content ?? []).map(nodeHtml).join('');
  const align = n.attrs?.textAlign ? ` style="text-align:${String(n.attrs.textAlign)}"` : '';
  switch (n.type) {
    case 'doc': return inner();
    case 'text': return marksHtml(n.text ?? '', n.marks);
    case 'paragraph': return `<p${align}>${inner() || '&nbsp;'}</p>`;
    case 'heading': { const l = Number(n.attrs?.level ?? 2); return `<h${l}${align}>${inner()}</h${l}>`; }
    case 'hardBreak': return '<br>';
    case 'horizontalRule': return '<hr>';
    case 'blockquote': return `<blockquote>${inner()}</blockquote>`;
    case 'bulletList': return `<ul>${inner()}</ul>`;
    case 'orderedList': return `<ol start="${Number(n.attrs?.start ?? 1)}">${inner()}</ol>`;
    case 'listItem': return `<li>${inner()}</li>`;
    case 'taskList': return `<ul class="tasks">${inner()}</ul>`;
    case 'taskItem': return `<li>${n.attrs?.checked ? '&#9745;' : '&#9744;'} ${inner()}</li>`;
    case 'codeBlock': return `<pre>${inner()}</pre>`;
    case 'image': return `<p><img src="${esc(String(n.attrs?.src))}" alt="${esc(String(n.attrs?.alt ?? ''))}"${n.attrs?.size === 'full' ? ' width="600"' : n.attrs?.size === 'l' ? ' width="450"' : n.attrs?.size === 'm' ? ' width="300"' : ' width="150"'}></p>`;
    case 'table': return `<table border="1" cellspacing="0" cellpadding="5">${inner()}</table>`;
    case 'tableRow': return `<tr>${inner()}</tr>`;
    case 'tableHeader': case 'tableCell': {
      const t = n.type === 'tableHeader' ? 'th' : 'td';
      const span = `${Number(n.attrs?.colspan ?? 1) > 1 ? ` colspan="${Number(n.attrs?.colspan)}"` : ''}${Number(n.attrs?.rowspan ?? 1) > 1 ? ` rowspan="${Number(n.attrs?.rowspan)}"` : ''}`;
      const al = n.attrs?.align ? ` style="text-align:${String(n.attrs.align)}"` : '';
      return `<${t}${span}${al}>${inner()}</${t}>`;
    }
    default: return '';
  }
}

/** Erzeugt ein HTML-Dokument, das Word (.doc) und LibreOffice direkt öffnen. Eingabe ist bereits normalisiert. */
export function richToWordHtml(json: string, meta: { title: string; version: number; classification: string; status: string }): string {
  const doc = JSON.parse(json) as Json;
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>${esc(meta.title)}</title>
<style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.4}h1{font-size:20pt}h2{font-size:15pt}h3{font-size:12.5pt}
table{border-collapse:collapse}th{background:#eeeeee}th,td{border:1px solid #999;vertical-align:top}pre,code{font-family:Consolas,monospace;font-size:9.5pt}
pre{background:#f4f4f4;padding:6pt}blockquote{border-left:3pt solid #999;margin-left:0;padding-left:8pt;color:#444}ul.tasks{list-style:none}
.meta{color:#666;font-size:9pt}</style></head>
<body><p class="meta">${esc(meta.title)} · Version ${meta.version} · ${esc(meta.status)} · Einstufung: ${esc(meta.classification)}</p>
${nodeHtml(doc)}
</body></html>`;
}
