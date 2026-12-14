/**
 * Kleiner, sicherer Markdown-Renderer: erzeugt React-Elemente, nie HTML-Strings
 * (kein dangerouslySetInnerHTML, CSP-tauglich). Rohes HTML im Text wird als Text angezeigt.
 * Unterstützt: Überschriften, Absätze, Listen (auch verschachtelt, Aufgaben-Häkchen), Zitate, Codeblöcke,
 * Tabellen, Trennlinien, **fett**, *kursiv*, ~~durchgestrichen~~, `Code`, Links (nur http/https/mailto und relative Pfade).
 */
import { Fragment, type ReactNode } from 'react';

const SAFE_URL = /^(https?:\/\/|mailto:|\/(?!\/)|#)/i;

export function inline(text: string, keyBase = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  // Reihenfolge: Code, Link, fett, kursiv, durchgestrichen
  const re = /(`[^`]+`)|(\[([^\]]+)\]\(([^)\s]+)\))|(\*\*([^*]+)\*\*)|(__([^_]+)__)|(\*([^*\s][^*]*)\*)|(_([^_\s][^_]*)_)|(~~([^~]+)~~)|(<(https?:\/\/[^>\s]+)>)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyBase}-${k++}`;
    if (m[1]) out.push(<code key={key}>{m[1].slice(1, -1)}</code>);
    else if (m[2]) {
      const href = m[4]!;
      out.push(SAFE_URL.test(href)
        ? <a key={key} href={href} {...(/^https?:/i.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{inline(m[3]!, key)}</a>
        : <span key={key}>{m[3]}</span>);
    } else if (m[5]) out.push(<strong key={key}>{inline(m[6]!, key)}</strong>);
    else if (m[7]) out.push(<strong key={key}>{inline(m[8]!, key)}</strong>);
    else if (m[9]) out.push(<em key={key}>{inline(m[10]!, key)}</em>);
    else if (m[11]) out.push(<em key={key}>{inline(m[12]!, key)}</em>);
    else if (m[13]) out.push(<del key={key}>{inline(m[14]!, key)}</del>);
    else if (m[15]) out.push(<a key={key} href={m[16]} target="_blank" rel="noopener noreferrer">{m[16]}</a>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export interface Heading { level: number; text: string; id: string }
export const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'abschnitt';

interface ListItem { text: string; check: boolean | null; children: ListBlock | null }
interface ListBlock { ordered: boolean; start: number; items: ListItem[] }

const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;

function parseList(lines: string[], i: number): [ListBlock, number] {
  const first = LIST_RE.exec(lines[i]!)!;
  const indent = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const block: ListBlock = { ordered, start: ordered ? parseInt(first[2]!, 10) : 1, items: [] };
  while (i < lines.length) {
    const m = LIST_RE.exec(lines[i]!);
    if (!m) {
      // Fortsetzungszeile eines Punkts
      if (lines[i]!.trim() && /^\s+/.test(lines[i]!) && block.items.length) { block.items[block.items.length - 1]!.text += ` ${lines[i]!.trim()}`; i++; continue; }
      break;
    }
    const ind = m[1]!.length;
    if (ind < indent) break;
    if (ind > indent && block.items.length) {
      const [child, ni] = parseList(lines, i);
      block.items[block.items.length - 1]!.children = child;
      i = ni;
      continue;
    }
    let text = m[3]!;
    let check: boolean | null = null;
    const c = /^\[([ xX])\]\s+(.*)$/.exec(text);
    if (c) { check = c[1] !== ' '; text = c[2]!; }
    block.items.push({ text, check, children: null });
    i++;
  }
  return [block, i];
}

function renderList(b: ListBlock, key: string): ReactNode {
  const items = b.items.map((it, n) => (
    <li key={n} className={it.check !== null ? 'md-task' : undefined}>
      {it.check !== null ? <input type="checkbox" checked={it.check} disabled aria-label={it.check ? 'erledigt' : 'offen'} /> : null}
      {inline(it.text, `${key}-${n}`)}
      {it.children ? renderList(it.children, `${key}-${n}c`) : null}
    </li>
  ));
  return b.ordered ? <ol key={key} start={b.start !== 1 ? b.start : undefined}>{items}</ol> : <ul key={key}>{items}</ul>;
}

const splitRow = (l: string) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

export function parseMarkdown(src: string): { nodes: ReactNode[]; headings: Heading[] } {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const nodes: ReactNode[] = [];
  const headings: Heading[] = [];
  const used = new Map<string, number>();
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    const key = `b${k++}`;
    if (!l.trim()) { i++; continue; }
    const fence = /^\s*(```|~~~)\s*([\w+-]*)\s*$/.exec(l);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) body.push(lines[i++]!);
      i++;
      nodes.push(<pre key={key} className="md-code" data-lang={fence[2] || undefined}><code>{body.join('\n')}</code></pre>);
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (h) {
      const level = h[1]!.length;
      let id = slug(h[2]!);
      const n = used.get(id) ?? 0;
      used.set(id, n + 1);
      if (n) id = `${id}-${n}`;
      headings.push({ level, text: h[2]!, id });
      const Tag = `h${Math.min(6, level + 1)}` as 'h2';
      nodes.push(<Tag key={key} id={`md-${id}`}>{inline(h[2]!, key)}</Tag>);
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { nodes.push(<hr key={key} />); i++; continue; }
    if (/^\s*>/.test(l)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) body.push(lines[i++]!.replace(/^\s*>\s?/, ''));
      nodes.push(<blockquote key={key}>{parseMarkdown(body.join('\n')).nodes}</blockquote>);
      continue;
    }
    if (LIST_RE.test(l)) {
      const [b, ni] = parseList(lines, i);
      nodes.push(renderList(b, key));
      i = ni;
      continue;
    }
    if (l.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(lines[i + 1]!)) {
      const head = splitRow(l);
      const align = splitRow(lines[i + 1]!).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : undefined));
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim()) rows.push(splitRow(lines[i++]!));
      nodes.push(
        <div key={key} className="table-wrap"><table className="data md-table">
          <thead><tr>{head.map((c, n) => <th key={n} className={align[n] ? `ta-${align[n]}` : undefined}>{inline(c, `${key}h${n}`)}</th>)}</tr></thead>
          <tbody>{rows.map((r, rn) => <tr key={rn}>{head.map((_, n) => <td key={n} className={align[n] ? `ta-${align[n]}` : undefined}>{inline(r[n] ?? '', `${key}r${rn}c${n}`)}</td>)}</tr>)}</tbody>
        </table></div>);
      continue;
    }
    // Absatz bis Leerzeile oder Blockanfang
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,6}\s|\s*(```|~~~)|\s*>)/.test(lines[i]!) && !LIST_RE.test(lines[i]!)) para.push(lines[i++]!);
    if (!para.length) { para.push(lines[i++]!); }
    nodes.push(<p key={key}>{para.map((p, n) => <Fragment key={n}>{n ? <br /> : null}{inline(p.trim(), `${key}-${n}`)}</Fragment>)}</p>);
  }
  return { nodes, headings };
}

export function Markdown({ source, className = 'md' }: { source: string; className?: string }) {
  return <div className={className}>{parseMarkdown(source).nodes}</div>;
}
