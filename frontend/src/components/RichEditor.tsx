/**
 * Texteditor „wie Word“ für die Dokumentation (TipTap/ProseMirror).
 *
 * CSP-tauglich (style-src 'self'): kein injiziertes <style>, keine style-Attribute im Dokument –
 * Ausrichtung, Schriftfarbe, Hervorhebung, Tabellen und Bildgrößen laufen über Klassen aus werkbank.css.
 * Gespeichert wird das JSON des Editors; der Server prüft es gegen eine Positivliste (backend/src/richtext.ts).
 * Ältere Markdown-Seiten werden beim Öffnen in formatierten Text übernommen.
 */
import { Extension, Mark, generateJSON, mergeAttributes, type JSONContent } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { CharacterCount, Placeholder } from '@tiptap/extensions';
import { useEffect, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Icon } from './Icon';
import { SketchDialog } from './SketchDialog';
import type { El } from '../pages/tools/Whiteboard';
import { Markdown } from '../util/markdown';

export const TEXT_COLORS = [
  { id: 'red', label: 'Rot' }, { id: 'orange', label: 'Orange' }, { id: 'green', label: 'Grün' },
  { id: 'blue', label: 'Blau' }, { id: 'purple', label: 'Lila' }, { id: 'gray', label: 'Grau' },
] as const;
export const HIGHLIGHTS = [
  { id: 'yellow', label: 'Gelb' }, { id: 'green', label: 'Grün' }, { id: 'blue', label: 'Blau' }, { id: 'pink', label: 'Rosa' }, { id: 'orange', label: 'Orange' },
] as const;
const ALIGNS = ['left', 'center', 'right', 'justify'] as const;
type Align = (typeof ALIGNS)[number];

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    werkbankAlign: { setAlign: (a: Align) => ReturnType };
  }
}

/** Ausrichtung als Klasse (ta-center …) statt style="text-align" */
const TextAlignClass = Extension.create({
  name: 'werkbankAlign',
  addGlobalAttributes() {
    return [{
      types: ['heading', 'paragraph'],
      attributes: {
        textAlign: {
          default: null,
          parseHTML: (el: HTMLElement) => {
            const c = ALIGNS.find((a) => el.classList.contains(`ta-${a}`)) ?? (el.style?.textAlign || null);
            return c && (ALIGNS as readonly string[]).includes(c) && c !== 'left' ? c : null;
          },
          renderHTML: (attrs: { textAlign?: string | null }) => (attrs.textAlign ? { class: `ta-${attrs.textAlign}` } : {}),
        },
      },
    }];
  },
  addCommands() {
    return {
      setAlign: (a: Align) => ({ commands }) => {
        const v = a === 'left' ? null : a;
        return ['paragraph', 'heading'].map((t) => commands.updateAttributes(t, { textAlign: v })).some(Boolean);
      },
    };
  },
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-l': () => this.editor.commands.setAlign('left'),
      'Mod-Shift-e': () => this.editor.commands.setAlign('center'),
      'Mod-Shift-r': () => this.editor.commands.setAlign('right'),
      'Mod-Shift-j': () => this.editor.commands.setAlign('justify'),
    };
  },
});

function colorMark(name: string, tag: string, prefix: string, palette: readonly { id: string }[], def: string) {
  return Mark.create({
    name,
    addAttributes() {
      return {
        color: {
          default: def,
          parseHTML: (el: HTMLElement) => el.getAttribute(`data-${prefix}`) ?? def,
          renderHTML: (attrs: { color?: string }) => {
            const c = palette.some((p) => p.id === attrs.color) ? attrs.color! : def;
            return { class: `${prefix}-${c}`, [`data-${prefix}`]: c };
          },
        },
      };
    },
    parseHTML() { return [{ tag: `${tag}[data-${prefix}]` }]; },
    renderHTML({ HTMLAttributes }) { return [tag, HTMLAttributes, 0]; },
  });
}
const TextColor = colorMark('textColor', 'span', 'tc', TEXT_COLORS, 'red');
const Highlight = colorMark('highlight', 'mark', 'hl', HIGHLIGHTS, 'yellow');

/** Tabelle ohne style-Attribute (Breiten regelt das CSS) */
const PlainTable = Table.extend({
  renderHTML({ HTMLAttributes }) {
    const { style: _s, ...rest } = HTMLAttributes as Record<string, unknown>;
    return ['div', { class: 'tableWrapper' }, ['table', mergeAttributes(this.options.HTMLAttributes, rest), ['tbody', 0]]];
  },
});
const cellAlign = {
  align: {
    default: null,
    parseHTML: (el: HTMLElement) => (['left', 'center', 'right'] as const).find((a) => el.classList.contains(`ta-${a}`)) ?? null,
    renderHTML: (a: { align?: string | null }) => (a.align ? { class: `ta-${a.align}` } : {}),
  },
  colwidth: { default: null, parseHTML: () => null, renderHTML: () => ({}) },
};
const Cell = TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...cellAlign }; } });
const Header = TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...cellAlign }; } });

const IMG_SIZES = [{ id: 's', label: 'Klein' }, { id: 'm', label: 'Mittel' }, { id: 'l', label: 'Groß' }, { id: 'full', label: 'Volle Breite' }] as const;
const SizedImage = Image.extend({
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      title: { default: null },
      size: {
        default: 'full',
        parseHTML: (el: HTMLElement) => IMG_SIZES.find((s) => el.classList.contains(`img-${s.id}`))?.id ?? 'full',
        renderHTML: (a: { size?: string }) => ({ class: `img-${a.size ?? 'full'}` }),
      },
      // Zeichnung: Elemente (JSON), damit sie sich erneut bearbeiten lässt
      sketch: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-sketch'),
        renderHTML: (a: { sketch?: string | null }) => (a.sketch ? { 'data-sketch': '1' } : {}),
      },
    };
  },
});

export function richExtensions(placeholder = 'Text eingeben …') {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      link: { openOnClick: false, autolink: true, protocols: ['mailto'], HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
        isAllowedUri: (url) => /^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(url) },
      undoRedo: { depth: 200 },
    }),
    TextAlignClass, TextColor, Highlight,
    PlainTable.configure({ resizable: false }), TableRow, Header, Cell,
    SizedImage.configure({ allowBase64: true, inline: false }),
    TaskList, TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder }),
    CharacterCount,
  ];
}

/** Markdown (ältere Seiten, Vorlagen) → HTML, das der Editor gegen sein Schema einliest */
export function markdownToHtml(md: string): string {
  // sicherer Markdown-Renderer (React-Elemente, Text wird immer maskiert) als statisches HTML
  const html = renderToStaticMarkup(<Markdown source={md} className="md" />);
  // Checklisten in die Form bringen, die der Editor als Aufgabenliste erkennt
  const dom = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  // Der Markdown-Renderer setzt # als <h2> (Seitentitel steht darüber) – für den Editor wieder eine Ebene höher
  dom.querySelectorAll('h2, h3, h4, h5, h6').forEach((h) => {
    const level = Math.max(1, Math.min(4, Number(h.tagName.slice(1)) - 1));
    const n = dom.createElement(`h${level}`);
    n.innerHTML = h.innerHTML;
    if (h.className) n.className = h.className;
    h.replaceWith(n);
  });
  dom.querySelectorAll('li.md-task').forEach((li) => {
    const box = li.querySelector(':scope > input[type=checkbox]') as HTMLInputElement | null;
    li.setAttribute('data-type', 'taskItem');
    li.setAttribute('data-checked', box?.checked ? 'true' : 'false');
    box?.remove();
    li.parentElement?.setAttribute('data-type', 'taskList');
  });
  return dom.body.innerHTML;
}
/** Inhalt einer Version für den Editor: JSON (formatiert) oder HTML aus Markdown */
export function toEditorContent(content: string | null, format: 'markdown' | 'richtext' | undefined): JSONContent | string {
  if (!content) return '';
  if (format === 'richtext') { try { return JSON.parse(content) as JSONContent; } catch { return ''; } }
  return markdownToHtml(content);
}

export interface RichHeading { level: number; text: string; index: number }
export function headingsOf(editor: Editor | null): RichHeading[] {
  const out: RichHeading[] = [];
  editor?.state.doc.descendants((n) => {
    if (n.type.name === 'heading') out.push({ level: n.attrs.level as number, text: n.textContent, index: out.length });
    return n.type.name !== 'heading';
  });
  return out;
}

/* ------------------------------------------------------------------ Bilder */
const MAX_IMG_EDGE = 1600;
/** Bild im Browser verkleinern und als JPEG/PNG einbetten (keine externen Quellen) */
async function fileToDataUrl(f: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) throw new Error('Nur PNG, JPEG, WebP oder GIF');
  if (f.size > 20 * 1024 * 1024) throw new Error('Bild größer als 20 MB');
  const bmp = await createImageBitmap(f);
  const scale = Math.min(1, MAX_IMG_EDGE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const png = f.type === 'image/png' || f.type === 'image/gif';
  const url = c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.85);
  // große PNG (Fotos) lieber als JPEG
  return png && url.length > 1_500_000 ? c.toDataURL('image/jpeg', 0.85) : url;
}

/* ------------------------------------------------------------------ Symbolleiste */
function Btn({ icon, label, active, disabled, onClick }: { icon: string; label: string; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`icon-btn small rte-btn${active ? ' active' : ''}`} title={label} aria-label={label} aria-pressed={active}
      disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick}><Icon name={icon} size={18} /></button>
  );
}
function Menu({ icon, label, children, swatch }: { icon: string; label: string; children: (close: () => void) => React.ReactNode; swatch?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  return (
    <div className="rte-menu" ref={ref}>
      <button type="button" className={`icon-btn small rte-btn${open ? ' active' : ''}`} title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)}>
        <Icon name={icon} size={18} />{swatch ? <span className={`rte-swatch ${swatch}`} /> : null}
      </button>
      {open ? <div className="rte-pop card elevated" role="menu">{children(() => setOpen(false))}</div> : null}
    </div>
  );
}

const STYLES = [
  { id: 'p', label: 'Standard' }, { id: 'h1', label: 'Überschrift 1' }, { id: 'h2', label: 'Überschrift 2' },
  { id: 'h3', label: 'Überschrift 3' }, { id: 'h4', label: 'Überschrift 4' }, { id: 'quote', label: 'Hinweis / Zitat' }, { id: 'code', label: 'Befehl / Code' },
] as const;

function Toolbar({ editor, onImageError }: { editor: Editor; onImageError: (m: string) => void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      style: e.isActive('heading', { level: 1 }) ? 'h1' : e.isActive('heading', { level: 2 }) ? 'h2' : e.isActive('heading', { level: 3 }) ? 'h3'
        : e.isActive('heading', { level: 4 }) ? 'h4' : e.isActive('codeBlock') ? 'code' : e.isActive('blockquote') ? 'quote' : 'p',
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), strike: e.isActive('strike'),
      code: e.isActive('code'), link: e.isActive('link'),
      color: (e.getAttributes('textColor').color as string | undefined) ?? null,
      hl: (e.getAttributes('highlight').color as string | undefined) ?? null,
      align: ((e.getAttributes('paragraph').textAlign ?? e.getAttributes('heading').textAlign) as Align | null) ?? 'left',
      bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), task: e.isActive('taskList'),
      table: e.isActive('table'), image: e.isActive('image'), imgSize: (e.getAttributes('image').size as string | undefined) ?? 'full',
      sketch: e.isActive('image') && !!e.getAttributes('image').sketch,
      canUndo: e.can().undo(), canRedo: e.can().redo(),
      canSink: e.can().sinkListItem('listItem') || e.can().sinkListItem('taskItem'),
      canLift: e.can().liftListItem('listItem') || e.can().liftListItem('taskItem'),
    }),
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const [sketch, setSketch] = useState<{ initial: El[] | null } | null>(null);
  const c = () => editor.chain().focus();
  const openSketch = () => {
    const raw = s.image ? (editor.getAttributes('image').sketch as string | null) : null;
    let initial: El[] | null = null;
    if (raw) { try { initial = JSON.parse(raw) as El[]; } catch { initial = null; } }
    setSketch({ initial });
  };
  const doneSketch = (png: string, els: El[]) => {
    const json = JSON.stringify(els);
    if (sketch?.initial && s.image) c().updateAttributes('image', { src: png, sketch: json }).run();
    else c().setImage({ src: png, alt: 'Zeichnung' }).updateAttributes('image', { sketch: json, size: 'l' }).run();
    setSketch(null);
  };
  const setStyle = (v: string) => {
    if (v === 'p') c().setParagraph().run();
    else if (v === 'quote') c().toggleBlockquote().run();
    else if (v === 'code') c().toggleCodeBlock().run();
    else c().setHeading({ level: Number(v.slice(1)) as 1 | 2 | 3 | 4 }).run();
  };
  const link = () => {
    const prev = (editor.getAttributes('link').href as string | undefined) ?? 'https://';
    const url = window.prompt('Link-Adresse (https://…, mailto:… oder /pfad in der Werkbank). Leer = Link entfernen', prev);
    if (url === null) return;
    if (!url.trim()) { c().extendMarkRange('link').unsetLink().run(); return; }
    if (!/^(https?:\/\/|mailto:|\/(?!\/)|#)/i.test(url.trim())) { onImageError('Links nur mit https://, http://, mailto: oder als Pfad'); return; }
    if (editor.state.selection.empty && !s.link) c().insertContent({ type: 'text', text: url.trim(), marks: [{ type: 'link', attrs: { href: url.trim() } }] }).run();
    else c().extendMarkRange('link').setLink({ href: url.trim() }).run();
  };
  const addImages = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) {
      try { const src = await fileToDataUrl(f); c().setImage({ src, alt: f.name.replace(/\.[^.]+$/, '') }).run(); } catch (e) { onImageError(`${f.name}: ${(e as Error).message}`); }
    }
  };
  return (
    <div className="rte-toolbar" role="toolbar" aria-label="Formatierung">
      <div className="rte-group">
        <Btn icon="undo" label="Rückgängig (Strg+Z)" disabled={!s.canUndo} onClick={() => c().undo().run()} />
        <Btn icon="redo" label="Wiederholen (Strg+Y)" disabled={!s.canRedo} onClick={() => c().redo().run()} />
      </div>
      <div className="rte-group">
        <label className="sr-only" htmlFor="rte-style">Formatvorlage</label>
        <select id="rte-style" className="select rte-style" value={s.style} onChange={(e) => setStyle(e.target.value)}>
          {STYLES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
      </div>
      <div className="rte-group">
        <Btn icon="bold" label="Fett (Strg+B)" active={s.bold} onClick={() => c().toggleBold().run()} />
        <Btn icon="italic" label="Kursiv (Strg+I)" active={s.italic} onClick={() => c().toggleItalic().run()} />
        <Btn icon="underline" label="Unterstrichen (Strg+U)" active={s.underline} onClick={() => c().toggleUnderline().run()} />
        <Btn icon="strikethrough" label="Durchgestrichen" active={s.strike} onClick={() => c().toggleStrike().run()} />
        <Btn icon="code" label="Code im Text" active={s.code} onClick={() => c().toggleCode().run()} />
        <Menu icon="text_color" label="Schriftfarbe" swatch={s.color ? `tc-bg-${s.color}` : 'tc-bg-none'}>{(close) => (
          <div className="rte-swatches">
            <button type="button" className="rte-sw tc-bg-none" title="Automatisch" aria-label="Automatisch" onClick={() => { c().unsetMark('textColor').run(); close(); }} />
            {TEXT_COLORS.map((x) => <button key={x.id} type="button" className={`rte-sw tc-bg-${x.id}${s.color === x.id ? ' sel' : ''}`} title={x.label} aria-label={`Schriftfarbe ${x.label}`}
              onClick={() => { c().setMark('textColor', { color: x.id }).run(); close(); }} />)}
          </div>)}</Menu>
        <Menu icon="highlight" label="Texthervorhebung" swatch={s.hl ? `hl-bg-${s.hl}` : 'tc-bg-none'}>{(close) => (
          <div className="rte-swatches">
            <button type="button" className="rte-sw tc-bg-none" title="Keine" aria-label="Keine Hervorhebung" onClick={() => { c().unsetMark('highlight').run(); close(); }} />
            {HIGHLIGHTS.map((x) => <button key={x.id} type="button" className={`rte-sw hl-bg-${x.id}${s.hl === x.id ? ' sel' : ''}`} title={x.label} aria-label={`Hervorhebung ${x.label}`}
              onClick={() => { c().setMark('highlight', { color: x.id }).run(); close(); }} />)}
          </div>)}</Menu>
        <Btn icon="clear_formatting" label="Formatierung entfernen" onClick={() => c().unsetAllMarks().clearNodes().run()} />
      </div>
      <div className="rte-group">
        <Btn icon="align_left" label="Linksbündig (Strg+Umschalt+L)" active={s.align === 'left'} onClick={() => c().setAlign('left').run()} />
        <Btn icon="align_center" label="Zentriert (Strg+Umschalt+E)" active={s.align === 'center'} onClick={() => c().setAlign('center').run()} />
        <Btn icon="align_right" label="Rechtsbündig (Strg+Umschalt+R)" active={s.align === 'right'} onClick={() => c().setAlign('right').run()} />
        <Btn icon="align_justified" label="Blocksatz (Strg+Umschalt+J)" active={s.align === 'justify'} onClick={() => c().setAlign('justify').run()} />
      </div>
      <div className="rte-group">
        <Btn icon="list_bullets" label="Aufzählung" active={s.bullet} onClick={() => c().toggleBulletList().run()} />
        <Btn icon="list_numbers" label="Nummerierung" active={s.ordered} onClick={() => c().toggleOrderedList().run()} />
        <Btn icon="list_check" label="Checkliste" active={s.task} onClick={() => c().toggleTaskList().run()} />
        <Btn icon="indent_decrease" label="Einzug verkleinern (Umschalt+Tab)" disabled={!s.canLift} onClick={() => { if (!c().liftListItem('listItem').run()) c().liftListItem('taskItem').run(); }} />
        <Btn icon="indent_increase" label="Einzug vergrößern (Tab)" disabled={!s.canSink} onClick={() => { if (!c().sinkListItem('listItem').run()) c().sinkListItem('taskItem').run(); }} />
      </div>
      <div className="rte-group">
        <Btn icon="link" label="Link (Strg+K)" active={s.link} onClick={link} />
        <Btn icon="photo" label="Bild einfügen" onClick={() => fileRef.current?.click()} />
        <Btn icon="pencil_draw" label={s.image && s.sketch ? 'Zeichnung bearbeiten' : 'Zeichnen oder Whiteboard einfügen'} active={!!sketch} onClick={openSketch} />
        {sketch ? <SketchDialog initial={sketch.initial} onClose={() => setSketch(null)} onInsert={doneSketch} /> : null}
        <input ref={fileRef} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { void addImages(e.target.files); e.target.value = ''; }} />
        <Menu icon="table" label="Tabelle">{(close) => s.table ? (
          <div className="rte-list">
            <button type="button" onClick={() => { c().addRowBefore().run(); close(); }}><Icon name="row_insert_top" size={18} /> Zeile darüber</button>
            <button type="button" onClick={() => { c().addRowAfter().run(); close(); }}><Icon name="row_insert_bottom" size={18} /> Zeile darunter</button>
            <button type="button" onClick={() => { c().addColumnBefore().run(); close(); }}><Icon name="column_insert_left" size={18} /> Spalte links</button>
            <button type="button" onClick={() => { c().addColumnAfter().run(); close(); }}><Icon name="column_insert_right" size={18} /> Spalte rechts</button>
            <button type="button" onClick={() => { c().toggleHeaderRow().run(); close(); }}><Icon name="heading" size={18} /> Kopfzeile ein/aus</button>
            <button type="button" onClick={() => { c().mergeOrSplit().run(); close(); }}><Icon name="columns" size={18} /> Zellen verbinden/teilen</button>
            <button type="button" onClick={() => { c().deleteRow().run(); close(); }}><Icon name="row_remove" size={18} /> Zeile löschen</button>
            <button type="button" onClick={() => { c().deleteColumn().run(); close(); }}><Icon name="column_remove" size={18} /> Spalte löschen</button>
            <button type="button" className="danger-text" onClick={() => { c().deleteTable().run(); close(); }}><Icon name="table_off" size={18} /> Tabelle löschen</button>
          </div>
        ) : <TablePicker onPick={(r, k) => { c().insertTable({ rows: r, cols: k, withHeaderRow: true }).run(); close(); }} />}</Menu>
        <Btn icon="separator" label="Trennlinie" onClick={() => c().setHorizontalRule().run()} />
        {s.image ? (
          <label className="rte-imgsize"><span className="sr-only">Bildgröße</span>
            <select className="select" value={s.imgSize} onChange={(e) => c().updateAttributes('image', { size: e.target.value }).run()} aria-label="Bildgröße">
              {IMG_SIZES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select></label>
        ) : null}
      </div>
    </div>
  );
}

function TablePicker({ onPick }: { onPick: (rows: number, cols: number) => void }) {
  const [h, setH] = useState<[number, number]>([3, 3]);
  return (
    <div className="rte-tpick">
      <div className="rte-tgrid" onMouseLeave={() => setH([3, 3])}>
        {Array.from({ length: 8 }, (_, r) => Array.from({ length: 8 }, (_, k) => (
          <button key={`${r}-${k}`} type="button" aria-label={`${r + 1} × ${k + 1}`} className={r < h[0] && k < h[1] ? 'on' : ''}
            onMouseEnter={() => setH([r + 1, k + 1])} onFocus={() => setH([r + 1, k + 1])} onClick={() => onPick(r + 1, k + 1)} />
        )))}
      </div>
      <div className="body-s muted">{h[0]} Zeilen × {h[1]} Spalten (mit Kopfzeile)</div>
    </div>
  );
}

/* ------------------------------------------------------------------ Editor und Ansicht */
export function RichEditor({ initial, onChange, onSave, onError, autoFocus }: {
  initial: JSONContent | string; onChange: (json: JSONContent) => void; onSave?: () => void; onError: (m: string) => void; autoFocus?: boolean;
}) {
  const saveRef = useRef(onSave); saveRef.current = onSave;
  const changeRef = useRef(onChange); changeRef.current = onChange;
  const editor = useEditor({
    extensions: richExtensions('Schreiben Sie hier … Formatvorlagen, Tabellen und Bilder über die Leiste oben.'),
    content: initial,
    injectCSS: false,
    autofocus: autoFocus ? 'start' : false,
    editorProps: {
      attributes: { class: 'rte-doc doc-rich', spellcheck: 'true', lang: 'de', 'aria-label': 'Dokumentinhalt' },
      handleKeyDown: (_v, e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveRef.current?.(); return true; }
        return false;
      },
      handleDrop: (_v, e) => {
        const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'));
        if (!files.length) return false;
        e.preventDefault();
        void (async () => { for (const f of files) { try { const src = await fileToDataUrl(f); editor?.chain().focus().setImage({ src, alt: f.name }).run(); } catch (er) { onError((er as Error).message); } } })();
        return true;
      },
      handlePaste: (_v, e) => {
        const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
        if (!files.length) return false;
        e.preventDefault();
        void (async () => { for (const f of files) { try { const src = await fileToDataUrl(f); editor?.chain().focus().setImage({ src, alt: 'Bild' }).run(); } catch (er) { onError((er as Error).message); } } })();
        return true;
      },
    },
    onUpdate: ({ editor: e }) => changeRef.current(e.getJSON()),
  });
  const count = useEditorState({ editor, selector: ({ editor: e }) => ({ words: e?.storage.characterCount.words() ?? 0, chars: e?.storage.characterCount.characters() ?? 0 }) });
  useEffect(() => {
    if (!editor) return;
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && editor.isFocused) { e.preventDefault(); e.stopPropagation(); (document.querySelector('.rte-btn[aria-label^="Link"]') as HTMLButtonElement | null)?.click(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [editor]);
  if (!editor) return null;
  return (
    <div className="rte card outlined">
      <Toolbar editor={editor} onImageError={onError} />
      <div className="rte-canvas"><div className="rte-page"><EditorContent editor={editor} /></div></div>
      <div className="rte-status body-s muted">
        <span>{count?.words.toLocaleString('de-DE')} Wörter · {count?.chars.toLocaleString('de-DE')} Zeichen</span>
        <span className="grow" />
        <span>Strg+S speichert · Bilder per Einfügen oder Ziehen · Text aus Word wird mit Formatierung übernommen</span>
      </div>
    </div>
  );
}

/** Nur-Lese-Ansicht mit derselben Darstellung wie im Editor */
export function RichView({ content, format, onHeadings, className = '' }: {
  content: string | null; format: 'markdown' | 'richtext' | undefined; onHeadings?: (h: RichHeading[]) => void; className?: string;
}) {
  const editor = useEditor({
    extensions: richExtensions(''),
    content: toEditorContent(content, format),
    editable: false,
    injectCSS: false,
    editorProps: { attributes: { class: `doc-rich ${className}` } },
  }, [content, format]);
  const hRef = useRef(onHeadings); hRef.current = onHeadings;
  useEffect(() => { if (editor) hRef.current?.(headingsOf(editor)); }, [editor]);
  return <EditorContent editor={editor} />;
}

/** Scrollt in einer RichView zur n-ten Überschrift */
export function scrollToHeading(root: HTMLElement | null, index: number) {
  const hs = root?.querySelectorAll('.doc-rich h1, .doc-rich h2, .doc-rich h3, .doc-rich h4');
  (hs?.[index] as HTMLElement | undefined)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Neues Dokument aus Markdown-Vorlage (für „Neue Seite“) */
export function templateToJson(md: string): JSONContent {
  return generateJSON(markdownToHtml(md), richExtensions());
}
