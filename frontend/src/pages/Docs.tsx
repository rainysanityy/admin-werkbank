/**
 * Dokumentation: Ordner, Seiten in Markdown (im Browser geschrieben, mit Vorschau und Vorlagen)
 * und abgelegte Dateien (PDF, Office, Bilder …). Jede Änderung ist eine neue Version;
 * Freigabe gilt für genau eine Version. Sichtbarkeit über Einstellungen → Rollen („Dokumentation“).
 */
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../api/client';
import type { DocClass, DocDetail, DocFolder, DocItem, DocStatus, DocTree } from '../api/types';
import { useAuth, useCanEdit } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, ReadOnlyNote, Segmented, useApi, useSaver, useSnackbar } from '../components/ui';
import { fmtDate, fmtDateTime, fmtRelative } from '../util/format';
import { parseMarkdown } from '../util/markdown';
import { DOC_TEMPLATES } from './docTemplates';

const CLASS: Record<DocClass, { label: string; tone: string }> = {
  offen: { label: 'Offen', tone: 'tone-neutral' }, intern: { label: 'Intern', tone: 'tone-secondary' }, vertraulich: { label: 'Vertraulich', tone: 'tone-error' },
};
const STATUS: Record<DocStatus, { label: string; tone: string; icon: string }> = {
  entwurf: { label: 'Entwurf', tone: 'tone-warning', icon: 'edit' },
  freigegeben: { label: 'Freigegeben', tone: 'tone-success', icon: 'circle_check' },
  veraltet: { label: 'Veraltet', tone: 'tone-neutral', icon: 'history' },
};
const ACCEPT = '.pdf,.docx,.xlsx,.pptx,.odt,.ods,.odp,.vsdx,.txt,.md,.csv,.png,.jpg,.jpeg';
const fmtSize = (n: number | null) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fileIcon = (d: DocItem) => (d.kind === 'page' ? 'file_text' : /\.(png|jpe?g)$/i.test(d.file_name ?? '') ? 'photo' : 'file');

/** Ordnerpfad als Text, z. B. „Konzepte / Informationssicherheit“ */
function folderPath(folders: DocFolder[], id: string | null): string {
  const parts: string[] = [];
  let cur = folders.find((f) => f.id === id);
  for (let n = 0; cur && n < 10; n++) { parts.unshift(cur.name); cur = folders.find((f) => f.id === cur!.parent_id); }
  return parts.join(' / ');
}
function folderOptions(folders: DocFolder[]): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const f of folders.filter((x) => x.parent_id === parent)) { out.push({ id: f.id, label: `${'  '.repeat(depth)}${f.name}` }); if (depth < 8) walk(f.id, depth + 1); }
  };
  walk(null, 0);
  return out;
}

function Chips({ d }: { d: DocItem }) {
  return (
    <>
      <span className={`chip ${STATUS[d.status].tone}`}><Icon name={STATUS[d.status].icon} size={14} /> {STATUS[d.status].label}</span>
      <span className={`chip ${CLASS[d.classification].tone}`}>{CLASS[d.classification].label}</span>
      {d.review_overdue ? <span className="chip tone-error"><Icon name="alert_triangle" size={14} /> Überprüfung fällig</span> : null}
    </>
  );
}

/* ---------------------------------------------------------------- Ordnerbaum */
function FolderTree({ tree, current, onSelect, canEdit, onChanged }: {
  tree: DocTree; current: string | null | 'all'; onSelect: (id: string | null | 'all') => void; canEdit: boolean; onChanged: () => void;
}) {
  const [dlg, setDlg] = useState<{ parent: string | null; edit?: DocFolder } | null>(null);
  const [name, setName] = useState('');
  const { busy, error, save, setError } = useSaver();
  const count = (id: string | null) => tree.docs.filter((d) => d.folder_id === id).length;
  useEffect(() => { setName(dlg?.edit?.name ?? ''); setError(null); }, [dlg, setError]);
  const submit = async () => {
    const ok = await save(() => (dlg!.edit ? api.put(`/api/docs/folders/${dlg!.edit.id}`, { name, parent_id: dlg!.edit.parent_id }) : api.post('/api/docs/folders', { name, parent_id: dlg!.parent })), 'Ordner gespeichert');
    if (ok) { setDlg(null); onChanged(); }
  };
  const remove = async (f: DocFolder) => {
    if (!window.confirm(`Ordner „${f.name}“ löschen? Er muss leer sein.`)) return;
    try { await api.del(`/api/docs/folders/${f.id}`); if (current === f.id) onSelect('all'); onChanged(); } catch (e) { window.alert(e instanceof ApiError ? e.message : 'Fehler'); }
  };
  const node = (f: DocFolder, depth: number): React.ReactNode => (
    <li key={f.id}>
      <div className={`doc-folder${current === f.id ? ' active' : ''}`}>
        <button type="button" className="doc-folder-btn" onClick={() => onSelect(f.id)} aria-current={current === f.id ? 'true' : undefined}>
          <Icon name={current === f.id ? 'folder_open' : 'folder'} size={18} /><span className="grow">{f.name}</span><span className="body-s muted">{count(f.id) || ''}</span>
        </button>
        {canEdit && current === f.id ? (
          <span className="doc-folder-acts">
            {depth < 4 ? <button type="button" className="icon-btn small" title="Unterordner" aria-label={`Unterordner in ${f.name}`} onClick={() => setDlg({ parent: f.id })}><Icon name="folder_plus" size={16} /></button> : null}
            <button type="button" className="icon-btn small" title="Umbenennen" aria-label={`${f.name} umbenennen`} onClick={() => setDlg({ parent: f.parent_id, edit: f })}><Icon name="edit" size={16} /></button>
            <button type="button" className="icon-btn small" title="Löschen" aria-label={`${f.name} löschen`} onClick={() => void remove(f)}><Icon name="delete" size={16} /></button>
          </span>
        ) : null}
      </div>
      {tree.folders.some((x) => x.parent_id === f.id) ? <ul>{tree.folders.filter((x) => x.parent_id === f.id).map((x) => node(x, depth + 1))}</ul> : null}
    </li>
  );
  return (
    <nav className="doc-tree card outlined" aria-label="Ordner">
      <ul>
        <li><div className={`doc-folder${current === 'all' ? ' active' : ''}`}><button type="button" className="doc-folder-btn" onClick={() => onSelect('all')}>
          <Icon name="book" size={18} /><span className="grow">Alle Dokumente</span><span className="body-s muted">{tree.docs.length}</span></button></div></li>
        {tree.folders.filter((f) => !f.parent_id).map((f) => node(f, 0))}
        {count(null) ? <li><div className={`doc-folder${current === null ? ' active' : ''}`}><button type="button" className="doc-folder-btn" onClick={() => onSelect(null)}>
          <Icon name="inbox" size={18} /><span className="grow">Ohne Ordner</span><span className="body-s muted">{count(null)}</span></button></div></li> : null}
      </ul>
      {canEdit ? <button type="button" className="btn text" onClick={() => setDlg({ parent: null })}><Icon name="folder_plus" size={18} /> Ordner anlegen</button> : null}
      <Dialog open={!!dlg} title={dlg?.edit ? 'Ordner umbenennen' : dlg?.parent ? `Unterordner in „${tree.folders.find((f) => f.id === dlg.parent)?.name}“` : 'Ordner anlegen'} onClose={() => setDlg(null)}
        actions={<><button className="btn text" onClick={() => setDlg(null)}>Abbrechen</button><button className="btn filled" disabled={busy || !name.trim()} onClick={() => void submit()}>Speichern</button></>}>
        <ErrorBanner error={error} />
        <div className="field"><label htmlFor="fd-name">Name</label><input id="fd-name" className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void submit(); }} autoFocus /></div>
      </Dialog>
    </nav>
  );
}

/* ---------------------------------------------------------------- Neu */
function NewPageDialog({ open, folders, folder, onClose }: { open: boolean; folders: DocFolder[]; folder: string | null; onClose: () => void }) {
  const nav = useNavigate();
  const [title, setTitle] = useState('');
  const [tpl, setTpl] = useState('leer');
  const [fid, setFid] = useState<string>('');
  const [cls, setCls] = useState<DocClass>('intern');
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { if (open) { setTitle(''); setTpl('leer'); setFid(folder ?? ''); setCls('intern'); setError(null); } }, [open, folder, setError]);
  const submit = async () => {
    let id = '';
    const ok = await save(async () => {
      const t = DOC_TEMPLATES.find((x) => x.id === tpl)!;
      id = (await api.post<{ id: string }>('/api/docs', { title: title.trim(), folder_id: fid || null, classification: cls, content: t.content(title.trim()), comment: `Angelegt (${t.name})` })).id;
    }, 'Seite angelegt');
    if (ok) { onClose(); nav(`/doku/${id}`, { state: { edit: true } }); }
  };
  return (
    <Dialog open={open} title="Neue Seite" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button><button className="btn filled" disabled={busy || !title.trim()} onClick={() => void submit()}>Anlegen und schreiben</button></>}>
      <ErrorBanner error={error} />
      <div className="field"><label htmlFor="np-title">Titel <span className="req">*</span></label>
        <input id="np-title" className="input" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="z. B. Informationssicherheitskonzept Werkbank" autoFocus /></div>
      <div className="form-grid two">
        <div className="field"><label htmlFor="np-folder">Ordner</label>
          <select id="np-folder" className="select" value={fid} onChange={(e) => setFid(e.target.value)}>
            <option value="">Ohne Ordner</option>{folderOptions(folders).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></div>
        <div className="field"><label htmlFor="np-cls">Einstufung</label>
          <select id="np-cls" className="select" value={cls} onChange={(e) => setCls(e.target.value as DocClass)}>
            {Object.entries(CLASS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>
      </div>
      <fieldset className="field">
        <legend>Vorlage</legend>
        <div className="tpl-grid">
          {DOC_TEMPLATES.map((t) => (
            <label key={t.id} className={`tpl-card card outlined${tpl === t.id ? ' selected' : ''}`}>
              <input type="radio" name="tpl" value={t.id} checked={tpl === t.id} onChange={() => setTpl(t.id)} />
              <span className="title-s">{t.name}</span><span className="body-s muted">{t.desc}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </Dialog>
  );
}

function UploadDialog({ files, folders, folder, onClose, onDone }: { files: File[]; folders: DocFolder[]; folder: string | null; onClose: () => void; onDone: () => void }) {
  const [fid, setFid] = useState<string>(folder ?? '');
  const [cls, setCls] = useState<DocClass>('intern');
  const [done, setDone] = useState(0);
  const { busy, error, save } = useSaver();
  const submit = async () => {
    const ok = await save(async () => {
      for (const f of files) {
        await api.upload('/api/docs/upload', f, { folder_id: fid || undefined, classification: cls });
        setDone((n) => n + 1);
      }
    }, files.length > 1 ? `${files.length} Dateien abgelegt` : 'Datei abgelegt');
    if (ok) onDone();
  };
  const big = files.filter((f) => f.size > 25 * 1048576);
  return (
    <Dialog open title={files.length > 1 ? `${files.length} Dateien ablegen` : 'Datei ablegen'} onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button><button className="btn filled" disabled={busy || big.length > 0} onClick={() => void submit()}>{busy ? `${done} von ${files.length} …` : 'Ablegen'}</button></>}>
      <ErrorBanner error={error} />
      {big.length ? <div className="banner tone-error"><Icon name="alert_triangle" /><div>Größer als 25 MB: {big.map((f) => f.name).join(', ')}</div></div> : null}
      <ul className="doc-upload-list">{files.map((f) => <li key={f.name}><Icon name="file" size={18} /> <span className="grow">{f.name}</span> <span className="body-s muted">{fmtSize(f.size)}</span></li>)}</ul>
      <div className="form-grid two">
        <div className="field"><label htmlFor="up-folder">Ordner</label>
          <select id="up-folder" className="select" value={fid} onChange={(e) => setFid(e.target.value)}>
            <option value="">Ohne Ordner</option>{folderOptions(folders).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></div>
        <div className="field"><label htmlFor="up-cls">Einstufung</label>
          <select id="up-cls" className="select" value={cls} onChange={(e) => setCls(e.target.value as DocClass)}>
            {Object.entries(CLASS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>
      </div>
      <p className="body-s muted mb-0">Erlaubt: PDF, Word/Excel/PowerPoint, OpenDocument, Visio, Text, Markdown, CSV, PNG, JPG. Der Inhalt wird geprüft (Dateisignatur), die Datei nie im Browser ausgeführt.</p>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Liste */
function DocList() {
  const canEdit = useCanEdit('doku');
  const nav = useNavigate();
  const { data, error, loading, reload } = useApi(() => api.get<DocTree>('/api/docs'), []);
  const [folder, setFolder] = useState<string | null | 'all'>('all');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<DocItem[] | null>(null);
  const [newPage, setNewPage] = useState(false);
  const [files, setFiles] = useState<File[] | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits(null); return; }
    let live = true;
    const t = window.setTimeout(() => { api.get<DocItem[]>('/api/docs/search', { q: term }).then((r) => { if (live) setHits(r); }).catch(() => undefined); }, 200);
    return () => { live = false; window.clearTimeout(t); };
  }, [q]);

  const list = useMemo(() => {
    if (hits) return hits;
    return (data?.docs ?? []).filter((d) => folder === 'all' || d.folder_id === folder);
  }, [data, folder, hits]);
  const due = (data?.docs ?? []).filter((d) => d.review_overdue).length;
  const curFolder = folder === 'all' ? null : folder;
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); if (canEdit && e.dataTransfer.files.length) setFiles([...e.dataTransfer.files]); };

  return (
    <>
      <PageHead title="Dokumentation" sub="Konzepte, Handbücher und Nachweise – mit Versionen und Freigabe">
        {canEdit ? <>
          <button className="btn outlined" onClick={() => fileRef.current?.click()}><Icon name="file_upload" size={20} /> Datei ablegen</button>
          <button className="btn filled" onClick={() => setNewPage(true)}><Icon name="add" size={20} /> Neue Seite</button>
          <input ref={fileRef} type="file" multiple hidden accept={ACCEPT} onChange={(e) => { if (e.target.files?.length) setFiles([...e.target.files]); e.target.value = ''; }} />
        </> : null}
      </PageHead>
      {canEdit ? null : <ReadOnlyNote />}
      <ErrorBanner error={error} />
      {due ? <div className="banner tone-warning"><Icon name="calendar_time" /><div>{due === 1 ? 'Ein Dokument ist' : `${due} Dokumente sind`} zur Überprüfung fällig.</div></div> : null}
      {loading && !data ? <ListSkeleton /> : null}
      {data ? (
        <div className="docs-layout">
          <FolderTree tree={data} current={folder} onSelect={(f) => { setFolder(f); setQ(''); }} canEdit={canEdit} onChanged={reload} />
          <section className={`docs-main stack${drag ? ' dragging' : ''}`} aria-label="Dokumente"
            onDragOver={(e) => { if (canEdit) { e.preventDefault(); setDrag(true); } }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
            <div className="wb-toolbar">
              <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Titel, Inhalt, Schlagwort, Dateiname …" aria-label="Dokumente durchsuchen" /></div>
              {!hits && folder !== 'all' ? <span className="body-m muted">{folder ? folderPath(data.folders, folder) : 'Ohne Ordner'}</span> : null}
            </div>
            {!list.length ? (
              <EmptyState icon="book" title={hits ? 'Keine Treffer' : data.docs.length ? 'In diesem Ordner liegt nichts' : 'Noch keine Dokumentation'}>
                {canEdit && !hits ? <p className="body-m muted">„Neue Seite“ mit Vorlage (z. B. Informationssicherheitskonzept) oder Dateien hierher ziehen.</p> : null}
              </EmptyState>
            ) : (
              <ul className="doc-list">
                {list.map((d) => (
                  <li key={d.id}>
                    <Link to={`/doku/${d.id}`} className="doc-row card outlined">
                      <span className={`doc-ico ${d.kind === 'page' ? 'tone-primary' : 'tone-tertiary'}`}><Icon name={fileIcon(d)} size={22} /></span>
                      <span className="doc-row-main">
                        <span className="title-s">{d.title}</span>
                        <span className="body-s muted">
                          {d.kind === 'file' ? `${d.file_name} · ${fmtSize(d.file_size)} · ` : ''}Version {d.version} · {fmtRelative(d.updated_at)} von {d.updated_by}
                          {folder === 'all' || hits ? (d.folder_id ? ` · ${folderPath(data.folders, d.folder_id)}` : '') : ''}
                        </span>
                        {d.excerpt ? <span className="body-s doc-excerpt">… {d.excerpt.replace(/\s+/g, ' ')} …</span> : null}
                        {d.tags.length ? <span>{d.tags.map((t) => <span key={t} className="tag">{t}</span>)}</span> : null}
                      </span>
                      <span className="doc-row-chips"><Chips d={d} /></span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {canEdit ? <p className="body-s muted drop-hint"><Icon name="file_upload" size={16} /> Dateien zum Ablegen hierher ziehen</p> : null}
          </section>
        </div>
      ) : null}
      <NewPageDialog open={newPage} folders={data?.folders ?? []} folder={curFolder} onClose={() => setNewPage(false)} />
      {files ? <UploadDialog files={files} folders={data?.folders ?? []} folder={curFolder} onClose={() => setFiles(null)}
        onDone={() => { const one = files.length === 1; setFiles(null); reload(); if (one) nav('/doku'); }} /> : null}
    </>
  );
}

/* ---------------------------------------------------------------- Editor */
type Wrap = { before: string; after?: string; line?: boolean; placeholder?: string };
const TOOLBAR: { icon: string; label: string; w: Wrap }[] = [
  { icon: 'heading', label: 'Überschrift', w: { before: '## ', line: true, placeholder: 'Überschrift' } },
  { icon: 'bold', label: 'Fett (Strg+B)', w: { before: '**', after: '**', placeholder: 'fett' } },
  { icon: 'italic', label: 'Kursiv (Strg+I)', w: { before: '*', after: '*', placeholder: 'kursiv' } },
  { icon: 'list_bullets', label: 'Aufzählung', w: { before: '- ', line: true } },
  { icon: 'list_numbers', label: 'Nummerierte Liste', w: { before: '1. ', line: true } },
  { icon: 'list_check', label: 'Checkliste', w: { before: '- [ ] ', line: true } },
  { icon: 'quote', label: 'Zitat / Hinweis', w: { before: '> ', line: true } },
  { icon: 'code', label: 'Code', w: { before: '```\n', after: '\n```', placeholder: 'befehl --option' } },
  { icon: 'table', label: 'Tabelle', w: { before: '\n| Spalte 1 | Spalte 2 |\n|---|---|\n| ', after: ' | |\n', placeholder: 'Wert' } },
  { icon: 'link', label: 'Link', w: { before: '[', after: '](https://)', placeholder: 'Linktext' } },
  { icon: 'separator', label: 'Trennlinie', w: { before: '\n---\n', line: true } },
];

function applyWrap(ta: HTMLTextAreaElement, w: Wrap, set: (v: string) => void) {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  let sel = value.slice(s, e);
  let next: string; let cs: number; let ce: number;
  if (w.line) {
    const ls = value.lastIndexOf('\n', s - 1) + 1;
    const block = value.slice(ls, e) || (w.placeholder ?? '');
    const pre = block.split('\n').map((l, i) => (w.before.startsWith('1. ') ? `${i + 1}. ` : w.before) + l).join('\n');
    next = value.slice(0, ls) + pre + value.slice(e);
    cs = ls; ce = ls + pre.length;
  } else {
    if (!sel) sel = w.placeholder ?? '';
    next = value.slice(0, s) + w.before + sel + (w.after ?? '') + value.slice(e);
    cs = s + w.before.length; ce = cs + sel.length;
  }
  set(next);
  requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(cs, ce); });
}

function Editor({ doc, folders, onSaved, onCancel }: { doc: DocDetail; folders: DocFolder[]; onSaved: () => void; onCancel: () => void }) {
  const [text, setText] = useState(doc.content ?? '');
  const [title, setTitle] = useState(doc.title);
  const [fid, setFid] = useState(doc.folder_id ?? '');
  const [cls, setCls] = useState<DocClass>(doc.classification);
  const [owner, setOwner] = useState(doc.owner);
  const [review, setReview] = useState(doc.review_due ?? '');
  const [tags, setTags] = useState(doc.tags.join(', '));
  const [comment, setComment] = useState('');
  const [view, setView] = useState<'split' | 'edit' | 'preview'>(() => (window.innerWidth < 1000 ? 'edit' : 'split'));
  const ta = useRef<HTMLTextAreaElement>(null);
  const { busy, error, save } = useSaver();
  const dirty = text !== (doc.content ?? '') || title !== doc.title || fid !== (doc.folder_id ?? '') || cls !== doc.classification
    || owner !== doc.owner || review !== (doc.review_due ?? '') || tags !== doc.tags.join(', ');
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  const submit = async () => {
    const ok = await save(() => api.put(`/api/docs/${doc.id}`, {
      title: title.trim(), folder_id: fid || null, classification: cls, owner: owner.trim(), review_due: review || null,
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean), base_version: doc.version, comment: comment.trim(),
      ...(doc.kind === 'page' ? { content: text } : {}),
    }), doc.status === 'freigegeben' && text !== (doc.content ?? '') ? 'Gespeichert – neue Version ist wieder Entwurf' : 'Gespeichert');
    if (ok) onSaved();
  };
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); if (dirty && !busy) void submit(); }
    else if (k === 'b') { e.preventDefault(); applyWrap(e.currentTarget, TOOLBAR[1]!.w, setText); }
    else if (k === 'i') { e.preventDefault(); applyWrap(e.currentTarget, TOOLBAR[2]!.w, setText); }
  };
  const preview = useMemo(() => parseMarkdown(text).nodes, [text]);
  return (
    <div className="stack">
      <ErrorBanner error={error} />
      <details className="card outlined doc-meta-edit" open={doc.kind === 'file'}>
        <summary className="title-s">Eigenschaften</summary>
        <div className="form-grid two">
          <div className="field span-2"><label htmlFor="de-title">Titel</label><input id="de-title" className="input" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          <div className="field"><label htmlFor="de-folder">Ordner</label>
            <select id="de-folder" className="select" value={fid} onChange={(e) => setFid(e.target.value)}>
              <option value="">Ohne Ordner</option>{folderOptions(folders).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></div>
          <div className="field"><label htmlFor="de-cls">Einstufung</label>
            <select id="de-cls" className="select" value={cls} onChange={(e) => setCls(e.target.value as DocClass)}>
              {Object.entries(CLASS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>
          <div className="field"><label htmlFor="de-owner">Verantwortlich</label><input id="de-owner" className="input" maxLength={120} value={owner} onChange={(e) => setOwner(e.target.value)} /></div>
          <div className="field"><label htmlFor="de-review">Nächste Überprüfung</label><input id="de-review" className="input" type="date" value={review} onChange={(e) => setReview(e.target.value)} /></div>
          <div className="field span-2"><label htmlFor="de-tags">Schlagwörter (mit Komma getrennt)</label><input id="de-tags" className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="BSI, ISMS, Werkbank" /></div>
        </div>
      </details>
      {doc.kind === 'page' ? (
        <div className="card outlined md-editor">
          <div className="md-toolbar" role="toolbar" aria-label="Formatierung">
            {TOOLBAR.map((t) => (
              <button key={t.icon} type="button" className="icon-btn small" title={t.label} aria-label={t.label} disabled={view === 'preview'}
                onClick={() => ta.current && applyWrap(ta.current, t.w, setText)}><Icon name={t.icon} size={18} /></button>
            ))}
            <span className="grow" />
            <Segmented value={view} onChange={setView} label="Ansicht" options={[
              { value: 'edit', label: 'Schreiben', icon: 'edit' }, { value: 'split', label: 'Geteilt', icon: 'columns' }, { value: 'preview', label: 'Vorschau', icon: 'eye' }]} />
          </div>
          <div className={`md-panes ${view}`}>
            {view !== 'preview' ? <textarea ref={ta} className="md-input mono" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey}
              aria-label="Inhalt (Markdown)" spellCheck lang="de" /> : null}
            {view !== 'edit' ? <div className="md md-preview" aria-label="Vorschau">{preview}</div> : null}
          </div>
          <div className="body-s muted md-foot">{text.length.toLocaleString('de-DE')} Zeichen · Markdown: **fett**, *kursiv*, # Überschrift, - Liste, | Tabelle | · Strg+S speichert</div>
        </div>
      ) : null}
      <div className="row wrap doc-save">
        <div className="field grow mb-0"><label htmlFor="de-comment" className="sr-only">Änderungsnotiz</label>
          <input id="de-comment" className="input" maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Was wurde geändert? (optional, erscheint in den Versionen)" /></div>
        <button className="btn text" onClick={() => { if (!dirty || window.confirm('Änderungen verwerfen?')) onCancel(); }}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !dirty || !title.trim()} onClick={() => void submit()}><Icon name="check" size={20} /> Speichern</button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Ansicht */
function VersionsDialog({ doc, onClose }: { doc: DocDetail; onClose: () => void }) {
  const [show, setShow] = useState<{ version: number; content: string | null } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const open = async (v: number) => {
    if (doc.kind === 'file') { void api.download(`/api/docs/${doc.id}/file`, { v }, `${doc.title}-v${v}`); return; }
    try { setShow(await api.get(`/api/docs/${doc.id}/versions/${v}`)); } catch (e) { setErr(e); }
  };
  return (
    <Dialog open wide title={show ? `${doc.title} – Version ${show.version}` : `Versionen: ${doc.title}`} onClose={onClose} closeOnBackdrop
      actions={<>{show ? <button className="btn text" onClick={() => setShow(null)}><Icon name="back" size={20} /> Alle Versionen</button> : null}<span className="grow" /><button className="btn filled" onClick={onClose}>Schließen</button></>}>
      <ErrorBanner error={err} />
      {show ? <div className="md doc-old">{parseMarkdown(show.content ?? '').nodes}</div> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Version</th><th>Datum</th><th>Von</th><th>Notiz</th><th>{doc.kind === 'file' ? 'Datei' : 'Größe'}</th><th aria-label="Aktion" /></tr></thead>
            <tbody>{doc.versions.map((v) => (
              <tr key={v.version}>
                <td><strong>{v.version}</strong>{v.version === doc.version ? <span className="chip tone-primary ml-8">aktuell</span> : null}</td>
                <td>{fmtDateTime(v.created_at)}</td><td>{v.created_by}</td><td>{v.comment}</td>
                <td className="body-s">{doc.kind === 'file' ? <>{v.file_name} · {fmtSize(v.file_size)}<div className="mono muted" title="SHA-256">{v.file_sha256?.slice(0, 16)}…</div></> : fmtSize(v.content_size)}</td>
                <td><button className="btn text" onClick={() => void open(v.version)}><Icon name={doc.kind === 'file' ? 'download' : 'eye'} size={18} /> {doc.kind === 'file' ? 'Laden' : 'Ansehen'}</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}

function DocView({ id }: { id: string }) {
  const { me } = useAuth();
  const canEdit = useCanEdit('doku');
  const nav = useNavigate();
  const snack = useSnackbar();
  const doc = useApi(() => api.get<DocDetail>(`/api/docs/${id}`), [id]);
  const tree = useApi(() => api.get<DocTree>('/api/docs'), []);
  const startEdit = (window.history.state as { usr?: { edit?: boolean } } | null)?.usr?.edit === true;
  const [edit, setEdit] = useState(startEdit);
  const [versions, setVersions] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const d = doc.data;
  const parsed = useMemo(() => (d?.content != null ? parseMarkdown(d.content) : null), [d?.content]);

  const setStatus = async (status: DocStatus) => {
    try { await api.post(`/api/docs/${id}/status`, { status }); snack(status === 'freigegeben' ? `Version ${d?.version} freigegeben` : `Status: ${STATUS[status].label}`); doc.reload(); } catch (e) { setErr(e); }
  };
  const remove = async () => {
    if (!d || !window.confirm(`„${d.title}“ mit allen ${d.versions.length} Versionen endgültig löschen?`)) return;
    try { await api.del(`/api/docs/${id}`); snack('Dokument gelöscht'); nav('/doku'); } catch (e) { setErr(e); }
  };
  const replace = async (f: File) => {
    try { await api.upload(`/api/docs/${id}/upload`, f, { base_version: d?.version }); snack('Neue Version abgelegt'); doc.reload(); } catch (e) { setErr(e); }
  };
  const download = () => void api.download(`/api/docs/${id}/file`, undefined, d?.file_name ?? `${d?.title ?? 'dokument'}.md`).catch(setErr);

  if (doc.error) return <><Link to="/doku" className="btn text"><Icon name="back" size={20} /> Dokumentation</Link><ErrorBanner error={doc.error} /></>;
  if (!d) return <ListSkeleton />;
  const path = tree.data ? folderPath(tree.data.folders, d.folder_id) : '';
  return (
    <>
      <nav className="crumbs body-m" aria-label="Pfad">
        <Link to="/doku"><Icon name="book" size={18} /> Dokumentation</Link>{path ? <span className="muted"> / {path}</span> : null}
      </nav>
      <div className="doc-head">
        <div className="stack-s">
          <h1 className="headline-m mt-0 mb-0">{d.title}</h1>
          <div className="row wrap"><Chips d={d} />
            <span className="body-s muted">Version {d.version} · geändert {fmtRelative(d.updated_at)} von {d.updated_by}
              {d.approved_by ? ` · freigegeben von ${d.approved_by} am ${fmtDate(d.approved_at)}` : ''}</span></div>
        </div>
        {!edit ? (
          <div className="row wrap doc-actions">
            <button className="btn outlined" onClick={() => setVersions(true)}><Icon name="versions" size={20} /> Versionen ({d.versions.length})</button>
            <button className="btn outlined" onClick={download}><Icon name="download" size={20} /> {d.kind === 'page' ? 'Markdown' : 'Herunterladen'}</button>
            {d.kind === 'page' ? <button className="btn outlined" onClick={() => window.print()}><Icon name="print" size={20} /> Drucken / PDF</button> : null}
            {canEdit && d.kind === 'file' ? <>
              <button className="btn outlined" onClick={() => fileRef.current?.click()}><Icon name="file_upload" size={20} /> Neue Version</button>
              <input ref={fileRef} type="file" hidden accept={ACCEPT} onChange={(e) => { const f = e.target.files?.[0]; if (f) void replace(f); e.target.value = ''; }} />
            </> : null}
            {canEdit ? <button className="btn filled" onClick={() => setEdit(true)}><Icon name="edit" size={20} /> {d.kind === 'page' ? 'Bearbeiten' : 'Eigenschaften'}</button> : null}
          </div>
        ) : null}
      </div>
      <ErrorBanner error={err} />
      {edit && tree.data ? (
        <Editor doc={d} folders={tree.data.folders} onCancel={() => setEdit(false)} onSaved={() => { setEdit(false); doc.reload(); tree.reload(); }} />
      ) : (
        <div className="doc-body">
          <article className="card outlined doc-article">
            {d.kind === 'page'
              ? (d.content?.trim() ? <div className="md">{parsed?.nodes}</div> : <EmptyState icon="file_text" title="Diese Seite ist noch leer" />)
              : (
                <div className="doc-file">
                  <span className="doc-ico big tone-tertiary"><Icon name={fileIcon(d)} size={40} /></span>
                  <div className="stack-s">
                    <div className="title-m">{d.file_name}</div>
                    <div className="body-m muted">{fmtSize(d.file_size)} · {d.file_mime}</div>
                    <div className="body-s mono muted">SHA-256 {d.versions[0]?.file_sha256}</div>
                    <div><button className="btn filled" onClick={download}><Icon name="download" size={20} /> Herunterladen</button></div>
                  </div>
                </div>
              )}
          </article>
          <aside className="doc-side stack">
            {parsed && parsed.headings.filter((h) => h.level >= 2).length > 2 ? (
              <nav className="card outlined doc-toc" aria-label="Inhalt">
                <div className="label-m muted">Inhalt</div>
                <ul>{parsed.headings.filter((h) => h.level >= 2 && h.level <= 3).map((h) => (
                  <li key={h.id} className={`lvl-${h.level - 1}`}><a href={`#md-${h.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`md-${h.id}`)?.scrollIntoView({ behavior: 'smooth' }); }}>{h.text.replace(/[*_`]/g, '')}</a></li>
                ))}</ul>
              </nav>
            ) : null}
            <div className="card outlined stack-s">
              <dl className="kv body-s">
                <dt>Verantwortlich</dt><dd>{d.owner || '–'}</dd>
                <dt>Überprüfung</dt><dd className={d.review_overdue ? 'err-text' : undefined}>{d.review_due ? fmtDate(d.review_due) : '–'}</dd>
                <dt>Angelegt</dt><dd>{fmtDate(d.created_at)} von {d.created_by}</dd>
                {d.tags.length ? <><dt>Schlagwörter</dt><dd>{d.tags.map((t) => <span key={t} className="tag">{t}</span>)}</dd></> : null}
              </dl>
              {canEdit ? (
                <div className="row wrap">
                  {d.status !== 'freigegeben' ? <button className="btn tonal" onClick={() => void setStatus('freigegeben')}><Icon name="circle_check" size={18} /> Version {d.version} freigeben</button> : null}
                  {d.status === 'freigegeben' ? <button className="btn text" onClick={() => void setStatus('entwurf')}>Zurück auf Entwurf</button> : null}
                  {d.status !== 'veraltet' ? <button className="btn text" onClick={() => void setStatus('veraltet')}>Als veraltet markieren</button> : null}
                  {d.status === 'veraltet' ? <button className="btn text" onClick={() => void setStatus('entwurf')}>Wieder aktivieren</button> : null}
                </div>
              ) : null}
              {me.role === 'admin' ? <button className="btn text danger-text" onClick={() => void remove()}><Icon name="delete" size={18} /> Löschen</button> : null}
            </div>
          </aside>
        </div>
      )}
      {versions ? <VersionsDialog doc={d} onClose={() => setVersions(false)} /> : null}
    </>
  );
}

export default function Docs() {
  const { id } = useParams();
  return id ? <DocView key={id} id={id} /> : <DocList />;
}
