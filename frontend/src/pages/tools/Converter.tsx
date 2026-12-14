/**
 * Datei-Konverter – alles läuft lokal im Browser, keine Datei verlässt den Rechner:
 * Bilder (PNG/JPG/WebP, Größe ändern), CSV ↔ JSON, Base64, Zeichensatz/Zeilenenden, Zertifikate PEM ↔ DER.
 * Vorschau über <canvas> (kein blob:/data:-Bild nötig, passt zur CSP).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { saveBlob } from '../../api/client';
import { Icon } from '../../components/Icon';
import { Segmented, useSnackbar } from '../../components/ui';

type Mode = 'bild' | 'csv' | 'base64' | 'text' | 'zert';
const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const baseName = (n: string) => n.replace(/\.[^.]+$/, '') || 'datei';
const MAX_FILE = 50 * 1048576;

function FilePick({ accept, onFile, label = 'Datei wählen', id }: { accept?: string; onFile: (f: File) => void; label?: string; id: string }) {
  const [drag, setDrag] = useState(false);
  return (
    <label htmlFor={id} className={`conv-drop${drag ? ' dragging' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}>
      <Icon name="file_upload" size={28} />
      <span className="body-m"><strong>{label}</strong> oder hierher ziehen</span>
      <input id={id} type="file" accept={accept} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
    </label>
  );
}

/* ---------------------------------------------------------------- Bilder */
function ImageConv() {
  const snack = useSnackbar();
  const [src, setSrc] = useState<{ bmp: ImageBitmap; name: string; size: number; type: string } | null>(null);
  const [fmt, setFmt] = useState<'image/png' | 'image/jpeg' | 'image/webp'>('image/webp');
  const [quality, setQuality] = useState(85);
  const [maxW, setMaxW] = useState(0);
  const [out, setOut] = useState<Blob | null>(null);
  const [err, setErr] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const load = async (f: File) => {
    setErr(''); setOut(null);
    if (f.size > MAX_FILE) { setErr('Datei größer als 50 MB'); return; }
    try { setSrc({ bmp: await createImageBitmap(f), name: f.name, size: f.size, type: f.type || '?' }); } catch { setErr('Das Bild konnte nicht gelesen werden (unterstützt: PNG, JPG, WebP, GIF, BMP).'); }
  };
  const dims = useMemo(() => {
    if (!src) return null;
    const s = maxW > 0 && src.bmp.width > maxW ? maxW / src.bmp.width : 1;
    return { w: Math.max(1, Math.round(src.bmp.width * s)), h: Math.max(1, Math.round(src.bmp.height * s)) };
  }, [src, maxW]);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !src || !dims) return;
    c.width = dims.w; c.height = dims.h;
    const ctx = c.getContext('2d')!;
    if (fmt === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, dims.w, dims.h); } else ctx.clearRect(0, 0, dims.w, dims.h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src.bmp, 0, 0, dims.w, dims.h);
    let live = true;
    c.toBlob((b) => { if (live) setOut(b); }, fmt, quality / 100);
    return () => { live = false; };
  }, [src, dims, fmt, quality]);
  const ext = fmt === 'image/png' ? 'png' : fmt === 'image/jpeg' ? 'jpg' : 'webp';
  return (
    <div className="split">
      <div className="card stack">
        <FilePick id="cv-img" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" onFile={(f) => void load(f)} label="Bild wählen" />
        {err ? <div className="banner tone-error"><Icon name="alert_triangle" /><div>{err}</div></div> : null}
        <div className="form-grid two">
          <div className="field"><label htmlFor="cv-fmt">Zielformat</label>
            <select id="cv-fmt" className="select" value={fmt} onChange={(e) => setFmt(e.target.value as typeof fmt)}>
              <option value="image/webp">WebP (klein, modern)</option><option value="image/jpeg">JPG (Fotos)</option><option value="image/png">PNG (verlustfrei, Transparenz)</option></select></div>
          <div className="field"><label htmlFor="cv-w">Breite höchstens</label>
            <select id="cv-w" className="select" value={maxW} onChange={(e) => setMaxW(Number(e.target.value))}>
              <option value={0}>Originalgröße</option>{[3840, 1920, 1280, 1024, 800, 512, 256, 128].map((w) => <option key={w} value={w}>{w} px</option>)}</select></div>
          {fmt !== 'image/png' ? (
            <div className="field span-2"><label htmlFor="cv-q">Qualität: {quality} %</label>
              <input id="cv-q" type="range" min={30} max={100} step={5} value={quality} onChange={(e) => setQuality(Number(e.target.value))} /></div>
          ) : null}
        </div>
        <p className="body-s muted mb-0">Metadaten (z. B. GPS-Position aus Handyfotos) werden beim Umwandeln entfernt.</p>
      </div>
      <div className="card stack">
        {src && dims ? (
          <>
            <div className="conv-preview"><canvas ref={canvas} className="conv-canvas" aria-label="Vorschau" /></div>
            <dl className="kv body-s">
              <dt>Original</dt><dd>{src.name} · {src.bmp.width} × {src.bmp.height} px · {fmtSize(src.size)}</dd>
              <dt>Ergebnis</dt><dd>{dims.w} × {dims.h} px · {out ? `${fmtSize(out.size)} (${Math.round((out.size / src.size) * 100)} %)` : '…'}</dd>
            </dl>
            <button className="btn filled" disabled={!out} onClick={() => { if (out) { saveBlob(out, `${baseName(src.name)}.${ext}`); snack('Bild gespeichert'); } }}><Icon name="download" size={20} /> {ext.toUpperCase()} herunterladen</button>
          </>
        ) : <div className="conv-empty body-m muted"><Icon name="photo" size={40} />Noch kein Bild gewählt</div>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- CSV ↔ JSON */
export function parseCsv(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (q) {
      if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}
export function toCsv(rows: string[][], delim: string): string {
  const esc = (v: string) => (/["\r\n]/.test(v) || v.includes(delim) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return rows.map((r) => r.map(esc).join(delim)).join('\r\n') + '\r\n';
}
const guessDelim = (t: string) => { const l = t.split(/\r?\n/, 1)[0] ?? ''; const c = { ';': 0, ',': 0, '\t': 0 } as Record<string, number>; for (const ch of l) if (ch in c) c[ch]!++; return Object.entries(c).sort((a, b) => b[1] - a[1])[0]![1] ? Object.entries(c).sort((a, b) => b[1] - a[1])[0]![0] : ';'; };
const cellText = (v: unknown) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function CsvJson() {
  const snack = useSnackbar();
  const [dir, setDir] = useState<'csv2json' | 'json2csv'>('csv2json');
  const [input, setInput] = useState('');
  const [delim, setDelim] = useState('auto');
  const [header, setHeader] = useState(true);
  const [bom, setBom] = useState(true);
  const [name, setName] = useState('daten');
  const result = useMemo((): { out: string; info: string; error?: string } => {
    if (!input.trim()) return { out: '', info: '' };
    try {
      if (dir === 'csv2json') {
        const d = delim === 'auto' ? guessDelim(input) : delim;
        const rows = parseCsv(input, d);
        if (!header) return { out: JSON.stringify(rows, null, 2), info: `${rows.length} Zeilen` };
        const [head, ...body] = rows;
        const keys = (head ?? []).map((k, i) => k.trim() || `spalte${i + 1}`);
        const objs = body.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ''])));
        return { out: JSON.stringify(objs, null, 2), info: `${objs.length} Datensätze · ${keys.length} Spalten · Trennzeichen „${d === '\t' ? 'Tab' : d}“` };
      }
      const data = JSON.parse(input) as unknown;
      const arr = Array.isArray(data) ? data : [data];
      const d = delim === 'auto' ? ';' : delim;
      if (arr.every((x) => Array.isArray(x))) return { out: toCsv((arr as unknown[][]).map((r) => r.map(cellText)), d), info: `${arr.length} Zeilen` };
      const keys = [...new Set(arr.flatMap((o) => (o && typeof o === 'object' ? Object.keys(o) : [])))];
      const rows = arr.map((o) => keys.map((k) => cellText((o as Record<string, unknown>)?.[k])));
      return { out: toCsv(header ? [keys, ...rows] : rows, d), info: `${rows.length} Datensätze · ${keys.length} Spalten` };
    } catch (e) { return { out: '', info: '', error: e instanceof Error ? e.message : 'Ungültige Eingabe' }; }
  }, [input, dir, delim, header]);
  const download = () => {
    const isCsv = dir === 'json2csv';
    saveBlob(new Blob([isCsv && bom ? '﻿' : '', result.out], { type: isCsv ? 'text/csv;charset=utf-8' : 'application/json' }), `${baseName(name)}.${isCsv ? 'csv' : 'json'}`);
    snack('Datei gespeichert');
  };
  return (
    <div className="stack">
      <div className="row wrap">
        <Segmented value={dir} onChange={(v) => { setDir(v); setInput(result.out || ''); }} label="Richtung"
          options={[{ value: 'csv2json', label: 'CSV → JSON' }, { value: 'json2csv', label: 'JSON → CSV' }]} />
        <select className="select conv-small" value={delim} onChange={(e) => setDelim(e.target.value)} aria-label="Trennzeichen">
          <option value="auto">Trennzeichen: {dir === 'csv2json' ? 'automatisch' : 'Semikolon'}</option><option value=";">Semikolon ;</option><option value=",">Komma ,</option><option value={'\t'}>Tabulator</option></select>
        <label className="checkbox"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> Erste Zeile = Spaltennamen</label>
        {dir === 'json2csv' ? <label className="checkbox"><input type="checkbox" checked={bom} onChange={(e) => setBom(e.target.checked)} /> Mit BOM (Excel erkennt Umlaute)</label> : null}
      </div>
      <div className="split">
        <div className="card stack">
          <div className="row between"><span className="title-s">{dir === 'csv2json' ? 'CSV' : 'JSON'}</span>
            <label className="btn text"><Icon name="file_upload" size={18} /> Datei laden
              <input type="file" hidden accept={dir === 'csv2json' ? '.csv,.txt,text/csv' : '.json,application/json'} onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setName(f.name); setInput(await f.text()); } e.target.value = ''; }} /></label></div>
          <textarea className="textarea mono conv-text" value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} aria-label="Eingabe"
            placeholder={dir === 'csv2json' ? 'Name;E-Mail\nMax Beispiel;max@example.org' : '[{"name": "Max", "mail": "max@example.org"}]'} />
        </div>
        <div className="card stack">
          <div className="row between"><span className="title-s">{dir === 'csv2json' ? 'JSON' : 'CSV'}</span><span className="body-s muted">{result.info}</span></div>
          {result.error ? <div className="banner tone-error"><Icon name="alert_triangle" /><div>{result.error}</div></div> : null}
          <textarea className="textarea mono conv-text" readOnly value={result.out} aria-label="Ergebnis" />
          <div className="row">
            <button className="btn outlined" disabled={!result.out} onClick={() => void navigator.clipboard.writeText(result.out).then(() => snack('Kopiert'))}><Icon name="copy" size={20} /> Kopieren</button>
            <button className="btn filled" disabled={!result.out} onClick={download}><Icon name="download" size={20} /> Herunterladen</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Base64 */
const bytesToB64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const b64ToBytes = (s: string) => { const t = s.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'); const p = t + '='.repeat((4 - (t.length % 4)) % 4); const bin = atob(p); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

function Base64Conv() {
  const snack = useSnackbar();
  const [dir, setDir] = useState<'enc' | 'dec'>('enc');
  const [text, setText] = useState('');
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [urlSafe, setUrlSafe] = useState(false);
  const [wrap, setWrap] = useState(false);
  const res = useMemo((): { out: string; bytes?: Uint8Array; error?: string } => {
    try {
      if (dir === 'enc') {
        const bytes = file?.bytes ?? new TextEncoder().encode(text);
        if (!bytes.length) return { out: '' };
        let o = bytesToB64(bytes);
        if (urlSafe) o = o.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        if (wrap) o = o.replace(/(.{76})/g, '$1\n');
        return { out: o };
      }
      if (!text.trim()) return { out: '' };
      const bytes = b64ToBytes(text.replace(/^data:[^,]*,/, ''));
      let out: string;
      try { out = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { out = `(Binärdaten, ${fmtSize(bytes.length)} – bitte herunterladen)`; }
      return { out, bytes };
    } catch { return { out: '', error: 'Kein gültiges Base64' }; }
  }, [dir, text, file, urlSafe, wrap]);
  return (
    <div className="stack">
      <div className="row wrap">
        <Segmented value={dir} onChange={(v) => { setDir(v); setFile(null); setText(''); }} label="Richtung" options={[{ value: 'enc', label: 'Kodieren' }, { value: 'dec', label: 'Dekodieren' }]} />
        {dir === 'enc' ? <>
          <label className="checkbox"><input type="checkbox" checked={urlSafe} onChange={(e) => setUrlSafe(e.target.checked)} /> URL-sicher (base64url)</label>
          <label className="checkbox"><input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} /> Zeilen nach 76 Zeichen umbrechen</label>
        </> : null}
      </div>
      <div className="split">
        <div className="card stack">
          <div className="row between"><span className="title-s">{dir === 'enc' ? 'Text oder Datei' : 'Base64'}</span>
            {dir === 'enc' ? <label className="btn text"><Icon name="file_upload" size={18} /> Datei kodieren
              <input type="file" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f && f.size <= MAX_FILE) setFile({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); e.target.value = ''; }} /></label> : null}</div>
          {file ? (
            <div className="row between card filled"><span><Icon name="file" size={18} /> {file.name} · {fmtSize(file.bytes.length)}</span><button className="btn text" onClick={() => setFile(null)}>Entfernen</button></div>
          ) : <textarea className="textarea mono conv-text" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Eingabe" />}
        </div>
        <div className="card stack">
          <div className="row between"><span className="title-s">Ergebnis</span>{res.bytes ? <span className="body-s muted">{fmtSize(res.bytes.length)}</span> : null}</div>
          {res.error ? <div className="banner tone-error"><Icon name="alert_triangle" /><div>{res.error}</div></div> : null}
          <textarea className="textarea mono conv-text" readOnly value={res.out} aria-label="Ergebnis" />
          <div className="row">
            <button className="btn outlined" disabled={!res.out} onClick={() => void navigator.clipboard.writeText(res.out).then(() => snack('Kopiert'))}><Icon name="copy" size={20} /> Kopieren</button>
            {dir === 'dec' && res.bytes ? <button className="btn filled" onClick={() => saveBlob(new Blob([res.bytes as BlobPart]), 'dekodiert.bin')}><Icon name="download" size={20} /> Als Datei</button> : null}
            {dir === 'enc' && res.out ? <button className="btn filled" onClick={() => saveBlob(new Blob([res.out], { type: 'text/plain' }), `${file ? file.name : 'text'}.b64`)}><Icon name="download" size={20} /> Herunterladen</button> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Zeichensatz & Zeilenenden */
const CP1252_EXTRA: Record<number, number> = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e,
  0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };
export function encode1252(s: string): { bytes: Uint8Array; lost: number } {
  const out = new Uint8Array(s.length);
  let n = 0, lost = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80 || (c >= 0xa0 && c <= 0xff)) out[n++] = c;
    else if (CP1252_EXTRA[c] !== undefined) out[n++] = CP1252_EXTRA[c]!;
    else { out[n++] = 0x3f; lost++; }
  }
  return { bytes: out.subarray(0, n), lost };
}
function detect(bytes: Uint8Array): { enc: string; bom: boolean } {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { enc: 'utf-8', bom: true };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { enc: 'utf-16le', bom: true };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { enc: 'utf-16be', bom: true };
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return { enc: 'utf-8', bom: false }; } catch { return { enc: 'windows-1252', bom: false }; }
}
const ENC_LABEL: Record<string, string> = { 'utf-8': 'UTF-8', 'utf-16le': 'UTF-16 LE', 'utf-16be': 'UTF-16 BE', 'windows-1252': 'Windows-1252 (ANSI)', 'iso-8859-15': 'ISO-8859-15' };

function TextConv() {
  const snack = useSnackbar();
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [srcEnc, setSrcEnc] = useState('auto');
  const [target, setTarget] = useState<'utf-8' | 'utf-8-bom' | 'windows-1252'>('utf-8');
  const [eol, setEol] = useState<'keep' | 'lf' | 'crlf'>('keep');
  const [trimBom, setTrimBom] = useState(true);
  const info = useMemo(() => {
    if (!file) return null;
    const d = detect(file.bytes);
    const enc = srcEnc === 'auto' ? d.enc : srcEnc;
    const text = new TextDecoder(enc).decode(file.bytes).replace(/^﻿/, '');
    const crlf = (text.match(/\r\n/g) ?? []).length, lf = (text.match(/\n/g) ?? []).length - crlf, cr = (text.match(/\r(?!\n)/g) ?? []).length;
    return { d, enc, text, crlf, lf, cr };
  }, [file, srcEnc]);
  const result = useMemo(() => {
    if (!info) return null;
    let t = info.text;
    if (eol === 'lf') t = t.replace(/\r\n?/g, '\n'); else if (eol === 'crlf') t = t.replace(/\r\n?|\n/g, '\r\n');
    if (target === 'windows-1252') { const e = encode1252(t); return { bytes: e.bytes, lost: e.lost, preview: t }; }
    const b = new TextEncoder().encode(t);
    if (target === 'utf-8-bom' || (!trimBom && info.d.bom && target === 'utf-8')) { const o = new Uint8Array(b.length + 3); o.set([0xef, 0xbb, 0xbf]); o.set(b, 3); return { bytes: o, lost: 0, preview: t }; }
    return { bytes: b, lost: 0, preview: t };
  }, [info, target, eol, trimBom]);
  return (
    <div className="split">
      <div className="card stack">
        <FilePick id="cv-txt" accept=".txt,.csv,.log,.conf,.ini,.xml,.json,.ps1,.sh,.md,.html,.sql,text/*" onFile={async (f) => { if (f.size <= MAX_FILE) setFile({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); }} label="Textdatei wählen" />
        {info ? (
          <dl className="kv body-s">
            <dt>Datei</dt><dd>{file!.name} · {fmtSize(file!.bytes.length)}</dd>
            <dt>Erkannt</dt><dd>{ENC_LABEL[info.d.enc]}{info.d.bom ? ' mit BOM' : ''}</dd>
            <dt>Zeilenenden</dt><dd>{[info.crlf ? `${info.crlf}× CRLF (Windows)` : '', info.lf ? `${info.lf}× LF (Linux)` : '', info.cr ? `${info.cr}× CR (alt Mac)` : ''].filter(Boolean).join(', ') || 'keine'}</dd>
          </dl>
        ) : null}
        <div className="form-grid two">
          <div className="field"><label htmlFor="tc-src">Quelle lesen als</label>
            <select id="tc-src" className="select" value={srcEnc} onChange={(e) => setSrcEnc(e.target.value)}>
              <option value="auto">automatisch</option>{Object.entries(ENC_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="field"><label htmlFor="tc-dst">Speichern als</label>
            <select id="tc-dst" className="select" value={target} onChange={(e) => setTarget(e.target.value as typeof target)}>
              <option value="utf-8">UTF-8 ohne BOM (Linux, Skripte)</option><option value="utf-8-bom">UTF-8 mit BOM (Excel, PowerShell 5)</option><option value="windows-1252">Windows-1252 / ANSI</option></select></div>
          <div className="field"><label htmlFor="tc-eol">Zeilenenden</label>
            <select id="tc-eol" className="select" value={eol} onChange={(e) => setEol(e.target.value as typeof eol)}>
              <option value="keep">unverändert</option><option value="lf">LF (Linux)</option><option value="crlf">CRLF (Windows)</option></select></div>
          {target === 'utf-8' ? <label className="checkbox field"><input type="checkbox" checked={trimBom} onChange={(e) => setTrimBom(e.target.checked)} /> BOM entfernen</label> : null}
        </div>
      </div>
      <div className="card stack">
        {result ? (
          <>
            <textarea className="textarea mono conv-text" readOnly value={result.preview.slice(0, 20000)} aria-label="Vorschau" />
            {result.lost ? <div className="banner tone-warning"><Icon name="alert_triangle" /><div>{result.lost} Zeichen gibt es in Windows-1252 nicht – sie werden zu „?“.</div></div> : null}
            <button className="btn filled" onClick={() => { saveBlob(new Blob([result.bytes as BlobPart], { type: 'text/plain' }), file!.name); snack('Datei gespeichert'); }}><Icon name="download" size={20} /> Umgewandelt herunterladen ({fmtSize(result.bytes.length)})</button>
          </>
        ) : <div className="conv-empty body-m muted"><Icon name="file_text" size={40} />Typisch: CSV aus Excel (ANSI) nach UTF-8, Skripte von CRLF nach LF für Linux.</div>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Zertifikate PEM ↔ DER */
function CertConv() {
  const snack = useSnackbar();
  const [pem, setPem] = useState('');
  const [der, setDer] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const blocks = useMemo(() => [...pem.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g)].map((m) => {
    try { return { label: m[1]!, bytes: b64ToBytes(m[2]!) }; } catch { return { label: m[1]!, bytes: null }; }
  }), [pem]);
  const derLabel = (name: string, b: Uint8Array) => (/\.(csr|req)$/i.test(name) ? 'CERTIFICATE REQUEST' : /\.crl$/i.test(name) ? 'X509 CRL' : b.length > 0 && b[0] === 0x30 ? 'CERTIFICATE' : 'CERTIFICATE');
  const derPem = der ? `-----BEGIN ${derLabel(der.name, der.bytes)}-----\n${bytesToB64(der.bytes).replace(/(.{64})/g, '$1\n').replace(/\n$/, '')}\n-----END ${derLabel(der.name, der.bytes)}-----\n` : '';
  const isKey = (l: string) => /PRIVATE KEY/.test(l);
  return (
    <div className="split">
      <div className="card stack">
        <div className="title-s">PEM → DER</div>
        <textarea className="textarea mono conv-text" value={pem} onChange={(e) => setPem(e.target.value)} spellCheck={false} placeholder="-----BEGIN CERTIFICATE-----" aria-label="PEM" />
        <label className="btn text start"><Icon name="file_upload" size={18} /> PEM-Datei laden
          <input type="file" hidden accept=".pem,.crt,.cer,.csr,.key" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setPem(await f.text()); e.target.value = ''; }} /></label>
        {blocks.some((b) => isKey(b.label)) ? <div className="banner tone-warning"><Icon name="key" /><div>Enthält einen privaten Schlüssel. Er bleibt im Browser – trotzdem nur an vertrauenswürdigen Rechnern umwandeln und danach den Tresor nutzen.</div></div> : null}
        {blocks.map((b, i) => (
          <div key={i} className="row between card filled">
            <span className="body-m"><strong>{b.label}</strong> {b.bytes ? `· ${fmtSize(b.bytes.length)}` : '· ungültig'}</span>
            {b.bytes ? <button className="btn tonal" onClick={() => { saveBlob(new Blob([b.bytes as BlobPart], { type: 'application/octet-stream' }), `${b.label.toLowerCase().replace(/\s+/g, '-')}${blocks.length > 1 ? `-${i + 1}` : ''}.${isKey(b.label) ? 'key.der' : b.label.includes('REQUEST') ? 'csr.der' : 'der'}`); snack('DER gespeichert'); }}>
              <Icon name="download" size={18} /> DER</button> : null}
          </div>
        ))}
      </div>
      <div className="card stack">
        <div className="title-s">DER → PEM</div>
        <FilePick id="cv-der" accept=".der,.cer,.crt,.csr,.crl" onFile={async (f) => { if (f.size <= 1048576) setDer({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); }} label="DER-Datei wählen" />
        {der ? (
          <>
            <textarea className="textarea mono conv-text" readOnly value={derPem} aria-label="PEM-Ergebnis" />
            <div className="row">
              <button className="btn outlined" onClick={() => void navigator.clipboard.writeText(derPem).then(() => snack('Kopiert'))}><Icon name="copy" size={20} /> Kopieren</button>
              <button className="btn filled" onClick={() => { saveBlob(new Blob([derPem], { type: 'application/x-pem-file' }), `${baseName(der.name)}.pem`); snack('PEM gespeichert'); }}><Icon name="download" size={20} /> .pem herunterladen</button>
            </div>
          </>
        ) : null}
        <p className="body-s muted mb-0">Inhalt prüfen (Laufzeit, Aussteller): Werkzeug <em>Zertifikat auslesen</em>. PKCS#12 (.p12/.pfx) wird hier bewusst nicht entpackt.</p>
      </div>
    </div>
  );
}

const MODES: { value: Mode; label: string; icon: string }[] = [
  { value: 'bild', label: 'Bilder', icon: 'photo' },
  { value: 'csv', label: 'CSV ↔ JSON', icon: 'table' },
  { value: 'base64', label: 'Base64', icon: 'braces' },
  { value: 'text', label: 'Zeichensatz', icon: 'file_text' },
  { value: 'zert', label: 'PEM ↔ DER', icon: 'certificate' },
];

export default function Converter() {
  const [mode, setMode] = useState<Mode>('bild');
  return (
    <div className="stack conv-root">
      <div className="row wrap between">
        <Segmented value={mode} onChange={setMode} label="Art der Umwandlung" options={MODES} />
        <span className="chip tone-success"><Icon name="lock" size={16} /> Bleibt auf diesem Rechner</span>
      </div>
      {mode === 'bild' ? <ImageConv /> : mode === 'csv' ? <CsvJson /> : mode === 'base64' ? <Base64Conv /> : mode === 'text' ? <TextConv /> : <CertConv />}
    </div>
  );
}
