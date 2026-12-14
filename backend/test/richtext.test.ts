import { describe, expect, it } from 'vitest';
import { normalizeRich, richToWordHtml } from '../src/richtext.js';

const doc = (content: unknown[]) => JSON.stringify({ type: 'doc', content });

describe('Formatierter Text der Dokumentation', () => {
  it('normalisiert, entfernt unbekannte Attribute und liefert Suchtext', () => {
    const r = normalizeRich(doc([
      { type: 'heading', attrs: { level: 9, textAlign: 'center', onclick: 'x' }, content: [{ type: 'text', text: 'Titel' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Hallo', marks: [{ type: 'highlight', attrs: { color: 'url(evil)' } }] }] },
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 1, style: 'x' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] }] }] },
    ]));
    const j = JSON.parse(r.json);
    expect(j.content[0].attrs).toEqual({ level: 2, textAlign: 'center' });
    expect(j.content[1].content[0].marks[0].attrs.color).toBe('yellow');
    expect(j.content[2].content[0].content[0].attrs).toEqual({ colspan: 1, rowspan: 1 });
    expect(r.text).toContain('Titel');
    expect(r.text).toContain('Hallo');
  });

  it('nimmt alle Elemente des Editors mit dessen Standard-Attributen an', () => {
    const img = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const p = (t: string, marks?: unknown[]) => ({ type: 'paragraph', attrs: { textAlign: null }, content: [{ type: 'text', text: t, ...(marks ? { marks } : {}) }] });
    const r = normalizeRich(doc([
      { type: 'heading', attrs: { level: 1, textAlign: 'center' }, content: [{ type: 'text', text: 'Titel' }] },
      p('Link', [{ type: 'link', attrs: { href: 'https://example.org', target: '_blank', rel: 'noopener noreferrer nofollow', class: null } }, { type: 'bold' }, { type: 'italic' }, { type: 'underline' }, { type: 'strike' }, { type: 'textColor', attrs: { color: 'blue' } }, { type: 'highlight', attrs: { color: 'green' } }]),
      { type: 'bulletList', content: [{ type: 'listItem', content: [p('a')] }] },
      { type: 'orderedList', attrs: { start: 1, type: null }, content: [{ type: 'listItem', content: [p('b'), { type: 'bulletList', content: [{ type: 'listItem', content: [p('c')] }] }] }] },
      { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p('d')] }] },
      { type: 'blockquote', content: [p('e')] },
      { type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'dnf upgrade' }] },
      { type: 'horizontalRule' },
      { type: 'paragraph', content: [{ type: 'text', text: 'x' }, { type: 'hardBreak' }, { type: 'text', text: 'y', marks: [{ type: 'code' }] }] },
      { type: 'image', attrs: { src: img, alt: 'Plan', title: null, width: null, height: null, size: 'm' } },
      { type: 'table', content: [
        { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null }, content: [p('H')] }] },
        { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 2, rowspan: 1, colwidth: [120, 80], align: 'right' }, content: [p('Z')] }] },
      ] },
      { type: 'paragraph', attrs: { textAlign: null } },
    ]));
    expect(r.text).toContain('dnf upgrade');
    const j = JSON.parse(r.json);
    expect(j.content[1].content[0].marks[0]).toEqual({ type: 'link', attrs: { href: 'https://example.org' } });
    expect(j.content[9].attrs.size).toBe('m');
    const html = richToWordHtml(r.json, { title: 'T', version: 1, classification: 'intern', status: 'entwurf' });
    expect(html).toContain('<table');
    expect(html).toContain('&#9745;');
  });

  it('lehnt unbekannte Knoten, Skript-Links und fremde Bilder ab', () => {
    expect(() => normalizeRich(doc([{ type: 'iframe' }]))).toThrow(/Nicht erlaubtes Element/);
    expect(() => normalizeRich(doc([{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }]))).toThrow(/Links/);
    expect(() => normalizeRich(doc([{ type: 'image', attrs: { src: 'https://evil.example/x.png' } }]))).toThrow(/Bilder/);
    expect(() => normalizeRich(doc([{ type: 'image', attrs: { src: 'data:image/svg+xml;base64,PHN2Zz4=' } }]))).toThrow(/Bilder/);
    expect(() => normalizeRich('{"type":"paragraph"}')).toThrow();
    expect(() => normalizeRich('kein json')).toThrow();
    let deep: unknown = { type: 'paragraph' };
    for (let i = 0; i < 50; i++) deep = { type: 'blockquote', content: [deep] };
    expect(() => normalizeRich(doc([deep]))).toThrow(/verschachtelt/);
  });

  it('Word-Export maskiert Text', () => {
    const r = normalizeRich(doc([{ type: 'paragraph', content: [{ type: 'text', text: '<script>alert(1)</script>' }] }]));
    const html = richToWordHtml(r.json, { title: 'T <b>', version: 2, classification: 'intern', status: 'entwurf' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('T &lt;b&gt;');
  });
});
