/**
 * Dokumentation: Ordner, Seiten mit Texteditor wie Word (Formatvorlagen, Tabellen, Zeichnungen, Vorlagen)
 * und Zeichnungen. Dateien können nicht hochgeladen werden (Schutz vor Schadsoftware); früher abgelegte
 * Dateien bleiben lesbar. Jede Änderung ist eine neue Version;
 * Freigabe gilt für genau eine Version. Sichtbarkeit über Einstellungen → Rollen („Dokumentation“).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/core';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../api/client';
import type { DocAccessRole, DocDetail, DocFolder, DocItem, DocStatus, DocTree, HostItem } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, ReadOnlyNote, useApi, useSaver, useSnackbar } from '../components/ui';
import { RichEditor, RichView, scrollToHeading, templateToJson, toEditorContent, type RichHeading } from '../components/RichEditor';
import { fmtDate, fmtDateTime, fmtRelative } from '../util/format';
import { DOC_TEMPLATES } from './docTemplates';
import { addMonths, isoToday, OwnerField, ReviewDialog, REVIEW_OPTIONS, reviewText, useDocPeople } from './docReview';
import { defaultTarget, SitePicker, SiteRequired, SiteSelect, useSites } from '../components/sites';
import { classSuggestions, docClass } from '../util/docClass';
import { useDetailTitle } from '../util/pageTitle';

const STATUS: Record<DocStatus, { label: string; tone: string; icon: string }> = {
  entwurf: { label: 'Entwurf', tone: 'tone-warning', icon: 'edit' },
  freigegeben: { label: 'Freigegeben', tone: 'tone-success', icon: 'circle_check' },
  veraltet: { label: 'Veraltet', tone: 'tone-neutral', icon: 'history' },
};
const fmtSize = (n: number | null) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fileIcon = (d: DocItem) => (d.kind === 'page' ? 'file_text' : /\.(png|jpe?g)$/i.test(d.file_name ?? '') ? 'photo' : 'file');

/** Einstufung als Freitext mit Vorschlägen (bisher verwendete Stufen) */
function ClassField({ id, value, onChange, options }: { id: string; value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <div className="field"><label htmlFor={id}>Einstufung <span className="req">*</span></label>
      <input id={id} className="input" list={`${id}-list`} maxLength={60} value={value} onChange={(e) => onChange(e.target.value)} placeholder="z. B. intern, vertraulich, nur Admins" />
      <datalist id={`${id}-list`}>{options.map((o) => <option key={o} value={o} />)}</datalist>
      <span className="supporting">Freitext. Abrufe von Dateien werden protokolliert, sobald die Einstufung nicht „offen“ oder „intern“ ist.</span></div>
  );
}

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
      <span className={`chip ${docClass(d.classification).tone}`}>{docClass(d.classification).label}</span>
      {d.system_key ? <span className="chip tone-primary" title="Kommt mit jedem Werkbank-Update in der aktuellen Fassung"><Icon name="package" size={14} /> Mitgeliefert</span> : null}
      {d.review_overdue ? <span className="chip tone-error"><Icon name="alert_triangle" size={14} /> Überprüfung fällig</span> : null}
    </>
  );
}

/* ---------------------------------------------------------------- Ordnerrechte */
const ACCESS_ROLES: { id: DocAccessRole; label: string }[] = [
  { id: 'uhd', label: 'User-Help-Desk' }, { id: 'lead', label: 'Abteilungsleitung' }, { id: 'extern', label: 'Extern' },
];
/** „Nur Admins“ / „Nur User-Help-Desk, Abteilungsleitung“ */
export function accessText(roles: DocAccessRole[] | null | undefined): string {
  if (!roles) return 'Alle mit Zugriff auf die Dokumentation';
  if (!roles.length) return 'Nur Admins';
  return `Nur Admins und ${ACCESS_ROLES.filter((r) => roles.includes(r.id)).map((r) => r.label).join(', ')}`;
}
/** Nächste Beschränkung oberhalb eines Ordners (für den Hinweis im Dialog) */
function parentLimit(folders: DocFolder[], f: DocFolder): DocFolder | null {
  let cur = folders.find((x) => x.id === f.parent_id);
  for (let n = 0; cur && n < 10; n++) { if (cur.access_roles) return cur; cur = folders.find((x) => x.id === cur!.parent_id); }
  return null;
}
function restricted(folders: DocFolder[], f: DocFolder): boolean { return !!f.access_roles || !!parentLimit(folders, f); }

function AccessDialog({ folder, folders, onClose, onSaved }: { folder: DocFolder | null; folders: DocFolder[]; onClose: () => void; onSaved: () => void }) {
  const [limit, setLimit] = useState(false);
  const [roles, setRoles] = useState<DocAccessRole[]>([]);
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { if (folder) { setLimit(!!folder.access_roles); setRoles(folder.access_roles ?? []); setError(null); } }, [folder, setError]);
  if (!folder) return null;
  const up = parentLimit(folders, folder);
  const toggle = (r: DocAccessRole) => setRoles((l) => (l.includes(r) ? l.filter((x) => x !== r) : [...l, r]));
  const submit = async () => {
    if (await save(() => api.put(`/api/docs/folders/${folder.id}/access`, { roles: limit ? roles : null }), 'Zugriff gespeichert')) { onClose(); onSaved(); }
  };
  return (
    <Dialog open title={`Wer sieht „${folder.name}“?`} onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button><button className="btn filled" disabled={busy} onClick={() => void submit()}>Speichern</button></>}>
      <ErrorBanner error={error} />
      <div className="stack-s" role="radiogroup" aria-label="Zugriff">
        <label className="checkbox"><input type="radio" name="fa-mode" checked={!limit} onChange={() => setLimit(false)} /> Alle mit Zugriff auf die Dokumentation</label>
        <label className="checkbox"><input type="radio" name="fa-mode" checked={limit} onChange={() => setLimit(true)} /> Nur bestimmte Gruppen</label>
        {limit ? (
          <div className="stack-s doc-access-roles">
            <label className="checkbox"><input type="checkbox" checked disabled /> Admin (immer)</label>
            {ACCESS_ROLES.map((r) => <label key={r.id} className="checkbox"><input type="checkbox" checked={roles.includes(r.id)} onChange={() => toggle(r.id)} /> {r.label}</label>)}
          </div>
        ) : null}
      </div>
      <p className="body-s muted">Gilt auch für alle Unterordner und Dokumente darin. Andere Gruppen sehen den Ordner nicht, auch nicht in der Suche.</p>
      {up ? <p className="body-s muted"><Icon name="lock" size={14} /> Der übergeordnete Ordner „{up.name}“ ist schon beschränkt ({accessText(folder.effective_roles ?? up.access_roles)} sehen ihn derzeit). Beschränkungen schneiden sich, sie erweitern nie.</p> : null}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Ordnerbaum */
function FolderTree({ tree, current, onSelect, onChanged }: {
  tree: DocTree; current: string | null | 'all'; onSelect: (id: string | null | 'all') => void; onChanged: () => void;
}) {
  const [dlg, setDlg] = useState<{ parent: string | null; edit?: DocFolder } | null>(null);
  const [access, setAccess] = useState<DocFolder | null>(null);
  const admin = useAuth().me.role === 'admin';
  const [name, setName] = useState('');
  const sites = useSites('doku');
  const [site, setSite] = useState('');
  const { busy, error, save, setError } = useSaver();
  const count = (id: string | null) => tree.docs.filter((d) => d.folder_id === id).length;
  useEffect(() => { setName(dlg?.edit?.name ?? ''); setSite(defaultTarget(sites)); setError(null); }, [dlg, setError]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    const ok = await save(() => (dlg!.edit ? api.put(`/api/docs/folders/${dlg!.edit.id}`, { name, parent_id: dlg!.edit.parent_id }) : api.post('/api/docs/folders', { name, parent_id: dlg!.parent, ...(dlg!.parent ? {} : { site_id: site }) })), 'Ordner gespeichert');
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
          <Icon name={current === f.id ? 'folder_open' : 'folder'} size={18} /><span className="grow">{f.name}</span>
          {f.access_roles ? <span className="doc-folder-lock" title={accessText(f.access_roles)} aria-label={accessText(f.access_roles)} role="img"><Icon name="lock" size={14} /></span> : null}
          <span className="body-s muted">{count(f.id) || ''}</span>
        </button>
        {sites.canEdit(f.site_id) && current === f.id ? (
          <span className="doc-folder-acts">
            {depth < 4 ? <button type="button" className="icon-btn small" title="Unterordner" aria-label={`Unterordner in ${f.name}`} onClick={() => setDlg({ parent: f.id })}><Icon name="folder_plus" size={16} /></button> : null}
            {admin ? <button type="button" className="icon-btn small" title="Wer darf den Ordner sehen?" aria-label={`Zugriff auf ${f.name}`} onClick={() => setAccess(f)}><Icon name="shield_lock" size={16} /></button> : null}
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
        {sites.showSite
          ? sites.sites.map((s) => ({ s, roots: tree.folders.filter((f) => !f.parent_id && f.site_id === s.id) })).filter((x) => x.roots.length).map(({ s, roots }) => (
            <li key={s.id}><div className="doc-tree-site label-m muted"><Icon name="map_pin" size={14} /> {s.name}</div><ul>{roots.map((f) => node(f, 0))}</ul></li>))
          : tree.folders.filter((f) => !f.parent_id).map((f) => node(f, 0))}
        {count(null) ? <li><div className={`doc-folder${current === null ? ' active' : ''}`}><button type="button" className="doc-folder-btn" onClick={() => onSelect(null)}>
          <Icon name="inbox" size={18} /><span className="grow">Ohne Ordner</span><span className="body-s muted">{count(null)}</span></button></div></li> : null}
      </ul>
      {sites.canCreate ? <button type="button" className="btn text" onClick={() => setDlg({ parent: null })}><Icon name="folder_plus" size={18} /> Ordner anlegen</button> : null}
      <Dialog open={!!dlg} title={dlg?.edit ? 'Ordner umbenennen' : dlg?.parent ? `Unterordner in „${tree.folders.find((f) => f.id === dlg.parent)?.name}“` : 'Ordner anlegen'} onClose={() => setDlg(null)}
        actions={<><button className="btn text" onClick={() => setDlg(null)}>Abbrechen</button><button className="btn filled" disabled={busy || !name.trim()} onClick={() => void submit()}>Speichern</button></>}>
        <ErrorBanner error={error} />
        <div className="field"><label htmlFor="fd-name">Name</label><input id="fd-name" className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void submit(); }} autoFocus /></div>
        {dlg && !dlg.edit && !dlg.parent ? <SiteSelect page="doku" id="fd-site" value={site} onChange={setSite} /> : null}
      </Dialog>
      <AccessDialog folder={access} folders={tree.folders} onClose={() => setAccess(null)} onSaved={onChanged} />
    </nav>
  );
}

/* ---------------------------------------------------------------- Neu */
function NewPageDialog({ open, folders, classes, folder, onClose }: { open: boolean; folders: DocFolder[]; classes: string[]; folder: string | null; onClose: () => void }) {
  const nav = useNavigate();
  const { me } = useAuth();
  const sites = useSites('doku');
  const [site, setSite] = useState('');
  const people = useDocPeople(site);
  const [title, setTitle] = useState('');
  const [tpl, setTpl] = useState('leer');
  const [fid, setFid] = useState<string>('');
  const [cls, setCls] = useState('intern');
  const [owner, setOwner] = useState('');
  const [months, setMonths] = useState<number | null>(null);
  const [hostId, setHostId] = useState('');
  const t = DOC_TEMPLATES.find((x) => x.id === tpl)!;
  const hosts = useApi(() => (open && t.host ? api.get<HostItem[]>('/api/hosts', { site }).catch(() => [] as HostItem[]) : Promise.resolve(null)), [open, t.host, site]);
  const { busy, error, save, setError } = useSaver();
  useEffect(() => { if (open) { setTitle(''); setTpl('leer');
    const f = folders.find((x) => x.id === folder && sites.canEdit(x.site_id)); setSite(f?.site_id ?? defaultTarget(sites)); setFid(f?.id ?? ''); setCls('intern'); setOwner(me.name); setMonths(null); setHostId(''); setError(null); } }, [open, folder, setError, me.name]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (id: string) => { setTpl(id); setMonths(DOC_TEMPLATES.find((x) => x.id === id)?.review ?? null); };
  const host = (hosts.data ?? []).find((h) => h.id === hostId) ?? null;
  const submit = async () => {
    let id = '';
    const ok = await save(async () => {
      const json = templateToJson(t.content(title.trim(), { host, owner: owner.trim() }));
      id = (await api.post<{ id: string }>('/api/docs', { title: title.trim(), folder_id: fid || null, site_id: site || undefined, classification: cls.trim(), content: JSON.stringify(json), format: 'richtext',
        owner: owner.trim(), review_months: months, tags: host ? [host.hostname] : [], comment: `Angelegt (${t.name})` })).id;
    }, 'Seite angelegt');
    if (ok) { onClose(); nav(`/werkzeuge/doku/${id}`, { state: { edit: true } }); }
  };
  return (
    <Dialog open={open} wide title="Neue Seite" onClose={onClose}
      actions={<><button className="btn text" onClick={onClose}>Abbrechen</button><button className="btn filled" disabled={busy || !title.trim() || !cls.trim()} onClick={() => void submit()}>Anlegen und schreiben</button></>}>
      <ErrorBanner error={error} />
      <fieldset className="field">
        <legend>Vorlage</legend>
        <div className="tpl-grid">
          {DOC_TEMPLATES.map((x) => (
            <label key={x.id} className={`tpl-card card outlined${tpl === x.id ? ' selected' : ''}`}>
              <input type="radio" name="tpl" value={x.id} checked={tpl === x.id} onChange={() => pick(x.id)} />
              <span className="title-s row nowrap gap-xs"><Icon name={x.icon} size={18} /> {x.name}</span><span className="body-s muted">{x.desc}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {t.host ? (
        <div className="field"><label htmlFor="np-host">Server</label>
          <select id="np-host" className="select" value={hostId} onChange={(e) => { setHostId(e.target.value); const h = hosts.data?.find((x) => x.id === e.target.value); if (h && !title.trim()) setTitle(`Serverdokumentation ${h.hostname}`); }}>
            <option value="">– ohne Vorbelegung –</option>
            {[...(hosts.data ?? [])].sort((a, b) => a.hostname.localeCompare(b.hostname)).map((h) => <option key={h.id} value={h.id}>{h.hostname} · {h.ip}</option>)}</select>
          <span className="supporting">Name, IP, Netz, Betriebssystem, Standort und Zweck werden aus „Server & IPs“ übernommen.</span></div>
      ) : null}
      <div className="field"><label htmlFor="np-title">Titel <span className="req">*</span></label>
        <input id="np-title" className="input" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t.id === 'stoerung' ? 'z. B. Störung Backup-Server 18.12.2026' : 'z. B. Betriebshandbuch Service-Portal'} autoFocus /></div>
      <div className="form-grid two">
        <SiteSelect page="doku" id="np-site" value={site} onChange={(id) => { setSite(id); setFid(''); setHostId(''); }} />
        <div className="field"><label htmlFor="np-folder">Ordner</label>
          <select id="np-folder" className="select" value={fid} onChange={(e) => setFid(e.target.value)}>
            <option value="">Ohne Ordner</option>{folderOptions(folders.filter((f) => f.site_id === site)).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></div>
        <ClassField id="np-cls" value={cls} onChange={setCls} options={classes} />
        <OwnerField id="np-owner" value={owner} onChange={setOwner} people={people} />
        <div className="field"><label htmlFor="np-review">Überprüfen</label>
          <select id="np-review" className="select" value={months ?? ''} onChange={(e) => setMonths(e.target.value ? Number(e.target.value) : null)}>
            {REVIEW_OPTIONS.map((o) => <option key={o.v ?? 0} value={o.v ?? ''}>{o.label}</option>)}</select>
          <span className="supporting">{months ? `Erste Überprüfung am ${fmtDate(addMonths(isoToday(), months))}. Die verantwortliche Person wird 7 Tage vorher in der Glocke erinnert.` : 'Ohne Wiedervorlage.'}</span></div>
      </div>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Liste */
function DocList() {
  const sites = useSites('doku');
  const canEdit = sites.canCreate;
  const { data, error, loading, reload } = useApi(() => api.get<DocTree>('/api/docs', sites.query), [sites.site]);
  const classes = useMemo(() => classSuggestions((data?.docs ?? []).map((d) => d.classification)), [data]);
  const [folder, setFolder] = useState<string | null | 'all'>('all');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<DocItem[] | null>(null);
  const [newPage, setNewPage] = useState(false);
  const { me } = useAuth();
  const [only, setOnly] = useState<'' | 'review' | 'mine'>('');
  const soon = addMonths(isoToday(), 1);

  useEffect(() => { setFolder('all'); }, [sites.site]);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits(null); return; }
    let live = true;
    const t = window.setTimeout(() => { api.get<DocItem[]>('/api/docs/search', { q: term, ...sites.query }).then((r) => { if (live) setHits(r); }).catch(() => undefined); }, 200);
    return () => { live = false; window.clearTimeout(t); };
  }, [q, sites.site]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    if (hits) return hits;
    return (data?.docs ?? []).filter((d) => (folder === 'all' || d.folder_id === folder)
      && (only !== 'review' || (!!d.review_due && d.review_due.slice(0, 10) <= soon && d.status !== 'veraltet'))
      && (only !== 'mine' || (!!d.owner_sub && d.owner_sub === me.sub)));
  }, [data, folder, hits, only, soon, me.sub]);
  const due = (data?.docs ?? []).filter((d) => d.review_overdue).length;
  const curFolder = folder === 'all' ? null : folder;

  return (
    <>
      <nav className="breadcrumb body-m"><Link to="/werkzeuge">Werkzeuge</Link> / Dokumentation</nav>
      <PageHead title="Dokumentation" sub="Konzepte, Handbücher und Nachweise – mit Versionen und Freigabe">
        {canEdit ? <>
          <button className="btn filled" onClick={() => setNewPage(true)}><Icon name="add" size={20} /> Neue Seite</button>
        </> : null}
      </PageHead>
      <SitePicker page="doku" />
      {canEdit || (sites.site && !sites.canEdit(sites.site)) ? null : <ReadOnlyNote />}
      <ErrorBanner error={error} />
      {due ? <div className="banner tone-warning"><Icon name="calendar_time" /><div>{due === 1 ? 'Ein Dokument ist' : `${due} Dokumente sind`} zur Überprüfung fällig.</div></div> : null}
      {loading && !data ? <ListSkeleton /> : null}
      {data ? (
        <div className="docs-layout">
          <FolderTree tree={data} current={folder} onSelect={(f) => { setFolder(f); setQ(''); }} onChanged={reload} />
          <section className="docs-main stack" aria-label="Dokumente">
            <div className="wb-toolbar">
              <div className="search"><Icon name="search" /><input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Titel, Inhalt, Schlagwort, Dateiname …" aria-label="Dokumente durchsuchen" /></div>
              <div className="row wrap gap-xs" role="group" aria-label="Filter">
                <button type="button" className="chip filter" aria-pressed={only === 'review'} onClick={() => setOnly((x) => (x === 'review' ? '' : 'review'))}><Icon name="calendar_time" size={16} /> Überprüfung in 30 Tagen</button>
                <button type="button" className="chip filter" aria-pressed={only === 'mine'} onClick={() => setOnly((x) => (x === 'mine' ? '' : 'mine'))}><Icon name="person" size={16} /> Ich bin verantwortlich</button>
              </div>
              {!hits && folder !== 'all' ? <span className="body-m muted">{folder ? folderPath(data.folders, folder) : 'Ohne Ordner'}</span> : null}
              {!hits && folder && folder !== 'all' && (() => { const f = data.folders.find((x) => x.id === folder); return f && restricted(data.folders, f)
                ? <span className="chip"><Icon name="lock" size={14} /> {accessText(f.effective_roles ?? f.access_roles)}</span> : null; })()}
            </div>
            {!list.length ? (
              <EmptyState icon="book" title={hits ? 'Keine Treffer' : data.docs.length ? 'In diesem Ordner liegt nichts' : 'Noch keine Dokumentation'}>
                {canEdit && !hits ? <p className="body-m muted">„Neue Seite“ mit Vorlage (z. B. Informationssicherheitskonzept) anlegen.</p> : null}
              </EmptyState>
            ) : (
              <ul className="doc-list">
                {list.map((d) => (
                  <li key={d.id}>
                    <Link to={`/werkzeuge/doku/${d.id}`} className="doc-row card outlined">
                      <span className={`doc-ico ${d.kind === 'page' ? 'tone-primary' : 'tone-tertiary'}`}><Icon name={fileIcon(d)} size={22} /></span>
                      <span className="doc-row-main">
                        <span className="title-s">{d.title}</span>
                        <span className="body-s muted">
                          {sites.showSite ? `${d.site_name} · ` : ''}{d.kind === 'file' ? `${d.file_name} · ${fmtSize(d.file_size)} · ` : ''}Version {d.version} · {fmtRelative(d.updated_at)} von {d.updated_by}
                          {d.owner ? ` · verantwortlich: ${d.owner}` : ''}{d.review_due && !d.review_overdue ? ` · prüfen bis ${fmtDate(d.review_due)}` : ''}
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
          </section>
        </div>
      ) : null}
      <NewPageDialog open={newPage} folders={data?.folders ?? []} classes={classes} folder={curFolder} onClose={() => setNewPage(false)} />
    </>
  );
}

/* ---------------------------------------------------------------- Editor */
function Editor({ doc, folders, classes, onSaved, onCancel, propsOnly = false }: { doc: DocDetail; folders: DocFolder[]; classes: string[]; onSaved: () => void; onCancel: () => void; propsOnly?: boolean }) {
  const initial = useMemo(() => toEditorContent(doc.content, doc.format), [doc.content, doc.format]);
  const json = useRef<JSONContent | null>(null);
  const [changed, setChanged] = useState(false);
  const [imgErr, setImgErr] = useState<string | null>(null);
  const [title, setTitle] = useState(doc.title);
  const [fid, setFid] = useState(doc.folder_id ?? '');
  const [cls, setCls] = useState(doc.classification);
  const [owner, setOwner] = useState(doc.owner);
  const [review, setReview] = useState(doc.review_due?.slice(0, 10) ?? '');
  const [months, setMonths] = useState<number | null>(doc.review_months ?? null);
  const [site, setSite] = useState(doc.site_id);
  const people = useDocPeople(site);
  const [tags, setTags] = useState(doc.tags.join(', '));
  const [comment, setComment] = useState('');
  const admin = useAuth().me.role === 'admin';
  const { busy, error, save } = useSaver();
  const dirty = changed || title !== doc.title || site !== doc.site_id || fid !== (doc.folder_id ?? '') || cls !== doc.classification
    || owner !== doc.owner || review !== (doc.review_due?.slice(0, 10) ?? '') || months !== (doc.review_months ?? null) || tags !== doc.tags.join(', ');
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  const submit = async () => {
    const ok = await save(() => api.put(`/api/docs/${doc.id}`, {
      title: title.trim(), folder_id: fid || null, ...(site !== doc.site_id ? { site_id: site } : {}), classification: cls.trim(), owner: owner.trim(), review_due: review || null, review_months: months,
      owner_sub: owner.trim() === doc.owner && doc.owner_sub ? doc.owner_sub : null,
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean), base_version: doc.version, comment: comment.trim(),
      ...(doc.kind === 'page' && changed && json.current ? { content: JSON.stringify(json.current), format: 'richtext' } : {}),
    }), doc.status === 'freigegeben' && changed ? 'Gespeichert – neue Version ist wieder Entwurf' : 'Gespeichert');
    if (ok) onSaved();
  };
  const submitRef = useRef(submit); submitRef.current = submit;
  return (
    <div className="stack">
      <ErrorBanner error={error} />
      {imgErr ? <div className="banner tone-warning" role="alert"><Icon name="warning" size={20} /> <span className="grow">{imgErr}</span><button className="btn text" onClick={() => setImgErr(null)}>OK</button></div> : null}
      <details className="card outlined doc-meta-edit" open={doc.kind === 'file' || propsOnly}>
        <summary className="title-s">Eigenschaften</summary>
        <div className="form-grid two">
          <div className="field span-2"><label htmlFor="de-title">Titel</label><input id="de-title" className="input" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          {admin && !doc.system_key ? <SiteSelect page="doku" id="de-site" value={site} onChange={(id) => { setSite(id); setFid(id === doc.site_id ? doc.folder_id ?? '' : ''); }} /> : null}
          <div className="field"><label htmlFor="de-folder">Ordner</label>
            <select id="de-folder" className="select" value={fid} onChange={(e) => setFid(e.target.value)}>
              <option value="">Ohne Ordner</option>{folderOptions(folders.filter((f) => f.site_id === site)).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></div>
          <ClassField id="de-cls" value={cls} onChange={setCls} options={classes} />
          <OwnerField id="de-owner" value={owner} onChange={setOwner} people={people} />
          <div className="field"><label htmlFor="de-months">Prüfintervall</label>
            <select id="de-months" className="select" value={months ?? ''} onChange={(e) => { const m = e.target.value ? Number(e.target.value) : null; setMonths(m); if (m && !review) setReview(addMonths(isoToday(), m)); }}>
              {REVIEW_OPTIONS.map((o) => <option key={o.v ?? 0} value={o.v ?? ''}>{o.label}</option>)}</select></div>
          <div className="field"><label htmlFor="de-review">Nächste Überprüfung</label><input id="de-review" className="input" type="date" value={review} onChange={(e) => setReview(e.target.value)} /></div>
          {site !== doc.site_id ? <p className="span-2 body-s mt-0 mb-0"><Icon name="info" size={16} /> Nach dem Speichern gehört das Dokument mit allen früheren Versionen der anderen Dienststelle. Die bisherige sieht es dann nicht mehr, außer sie ist die Haupt-Dienststelle.</p> : null}
          <div className="field span-2"><label htmlFor="de-tags">Schlagwörter (mit Komma getrennt)</label><input id="de-tags" className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="BSI, ISMS, Werkbank" /></div>
        </div>
      </details>
      {doc.kind === 'page' && !propsOnly ? (
        <>
          {doc.system_key ? <p className="body-s muted mb-0"><Icon name="package" size={16} /> Mitgeliefertes Dokument: Mit dem nächsten Werkbank-Update, das eine neue Fassung enthält, wird es als neue Version überschrieben (Ihre Änderungen bleiben in den Versionen erhalten). Dauerhafte Änderungen gehören in docs/src im Repository.</p> : null}
          {doc.format !== 'richtext' && doc.content?.trim() ? <p className="body-s muted mb-0"><Icon name="info" size={16} /> Diese Seite war in Markdown geschrieben und wird beim Speichern als formatierter Text übernommen (ältere Versionen bleiben erhalten).</p> : null}
          <RichEditor initial={initial} autoFocus onError={setImgErr}
            onChange={(j) => { json.current = j; setChanged(true); }}
            onSave={() => { if (!busy) void submitRef.current(); }} />
        </>
      ) : null}
      <div className="row wrap doc-save">
        <div className="field grow mb-0"><label htmlFor="de-comment" className="sr-only">Änderungsnotiz</label>
          <input id="de-comment" className="input" maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Was wurde geändert? (optional, erscheint in den Versionen)" /></div>
        <button className="btn text" onClick={() => { if (!dirty || window.confirm('Änderungen verwerfen?')) onCancel(); }}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !dirty || !title.trim() || !cls.trim()} onClick={() => void submit()}><Icon name="check" size={20} /> Speichern</button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Ansicht */
function VersionsDialog({ doc, onClose }: { doc: DocDetail; onClose: () => void }) {
  const [show, setShow] = useState<{ version: number; content: string | null; format?: 'markdown' | 'richtext' } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const open = async (v: number) => {
    if (doc.kind === 'file') { void api.download(`/api/docs/${doc.id}/file`, { v }, `${doc.title}-v${v}`); return; }
    try { setShow(await api.get(`/api/docs/${doc.id}/versions/${v}`)); } catch (e) { setErr(e); }
  };
  return (
    <Dialog open wide title={show ? `${doc.title} – Version ${show.version}` : `Versionen: ${doc.title}`} onClose={onClose} closeOnBackdrop
      actions={<>{show ? <button className="btn text" onClick={() => setShow(null)}><Icon name="back" size={20} /> Alle Versionen</button> : null}<span className="grow" /><button className="btn filled" onClick={onClose}>Schließen</button></>}>
      <ErrorBanner error={err} />
      {show ? <div className="doc-old"><RichView content={show.content} format={show.format} /></div> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Version</th><th>Datum</th><th>Von</th><th>Notiz</th><th>{doc.kind === 'file' ? 'Datei' : 'Größe'}</th><th><span className="sr-only">Aktion</span></th></tr></thead>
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
  const sites = useSites('doku');
  const nav = useNavigate();
  const snack = useSnackbar();
  const doc = useApi(() => api.get<DocDetail>(`/api/docs/${id}`), [id]);
  useDetailTitle(doc.data?.title);
  const tree = useApi(() => api.get<DocTree>('/api/docs'), []);
  const startEdit = (window.history.state as { usr?: { edit?: boolean } } | null)?.usr?.edit === true;
  const [edit, setEdit] = useState(startEdit);
  const [propsOnly, setPropsOnly] = useState(false);
  const [versions, setVersions] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const d = doc.data;
  const canEdit = sites.canEdit(d?.site_id);
  const [heads, setHeads] = useState<RichHeading[]>([]);
  const artRef = useRef<HTMLElement>(null);
  const toc = heads.filter((h) => h.level <= 3);

  const setStatus = async (status: DocStatus) => {
    try { await api.post(`/api/docs/${id}/status`, { status }); snack(status === 'freigegeben' ? `Version ${d?.version} freigegeben` : `Status: ${STATUS[status].label}`,
      status === 'freigegeben' && { title: 'Freigegeben', sub: `${d?.title}, Version ${d?.version}` }); doc.reload(); } catch (e) { setErr(e); }
  };
  const remove = async () => {
    if (!d || !window.confirm(`„${d.title}“ mit allen ${d.versions.length} Versionen endgültig löschen?`)) return;
    try { await api.del(`/api/docs/${id}`); snack('Dokument gelöscht'); nav('/werkzeuge/doku'); } catch (e) { setErr(e); }
  };
  const download = () => void api.download(`/api/docs/${id}/file`, undefined, d?.file_name ?? `${d?.title ?? 'dokument'}.${d?.format === 'richtext' ? 'doc' : 'md'}`).catch(setErr);

  if (doc.error) return <><Link to="/werkzeuge/doku" className="btn text"><Icon name="back" size={20} /> Dokumentation</Link><ErrorBanner error={doc.error} /></>;
  if (!d) return <ListSkeleton />;
  const path = tree.data ? folderPath(tree.data.folders, d.folder_id) : '';
  return (
    <>
      <nav className="crumbs body-m" aria-label="Pfad">
        <Link to="/werkzeuge">Werkzeuge</Link> / <Link to="/werkzeuge/doku"><Icon name="book" size={18} /> Dokumentation</Link>{path ? <span className="muted"> / {path}</span> : null}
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
            <button className="btn outlined" onClick={download}><Icon name={d.kind === 'page' && d.format === 'richtext' ? 'file_type_doc' : 'download'} size={20} /> {d.kind === 'page' ? (d.format === 'richtext' ? 'Word' : 'Markdown') : 'Herunterladen'}</button>
            {d.system_key ? <button className="btn outlined" onClick={() => void api.download(`/api/docs/${id}/pdf`, undefined, `${d.system_key}.pdf`).catch(setErr)}><Icon name="file_type_pdf" size={20} /> PDF</button> : null}
            {d.kind === 'page' ? <button className="btn outlined" onClick={() => window.print()}><Icon name="print" size={20} /> Drucken / PDF</button> : null}
            {canEdit && d.kind === 'page' ? <button className="btn outlined" onClick={() => { setPropsOnly(true); setEdit(true); }}><Icon name="settings" size={20} /> Eigenschaften</button> : null}
            {canEdit ? <button className="btn filled" onClick={() => { setPropsOnly(false); setEdit(true); }}><Icon name="edit" size={20} /> {d.kind === 'page' ? 'Bearbeiten' : 'Eigenschaften'}</button> : null}
          </div>
        ) : null}
      </div>
      <ErrorBanner error={err} />
      {edit && tree.data ? (
        <Editor doc={d} folders={tree.data.folders} classes={classSuggestions(tree.data.docs.map((x) => x.classification))} propsOnly={propsOnly} onCancel={() => setEdit(false)} onSaved={() => { setEdit(false); doc.reload(); tree.reload(); }} />
      ) : (
        <div className="doc-body">
          <article className="card outlined doc-article" ref={artRef}>
            {d.kind === 'page'
              ? (d.content?.trim() && d.content !== '{"type":"doc"}' ? <RichView content={d.content} format={d.format} onHeadings={setHeads} /> : <EmptyState icon="file_text" title="Diese Seite ist noch leer" />)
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
            {toc.length > 2 ? (
              <nav className="card outlined doc-toc" aria-label="Inhalt">
                <div className="label-m muted">Inhalt</div>
                <ul>{toc.map((h) => (
                  <li key={h.index} className={`lvl-${Math.max(1, h.level - (toc.some((x) => x.level === 1) ? 0 : 1))}`}><a href="#" onClick={(e) => { e.preventDefault(); scrollToHeading(artRef.current, h.index); }}>{h.text}</a></li>
                ))}</ul>
              </nav>
            ) : null}
            <div className="card outlined stack-s">
              <dl className="kv body-s">
                {sites.sites.length > 1 ? <><dt>Dienststelle</dt><dd>{d.site_name}</dd></> : null}
                <dt>Einstufung</dt><dd><span className={`chip ${docClass(d.classification).tone}`}>{docClass(d.classification).label}</span></dd>
                <dt>Verantwortlich</dt><dd>{d.owner || '–'}{d.owner_sub && d.owner_sub === me.sub ? <span className="chip tone-primary ml-8">ich</span> : null}</dd>
                <dt>Überprüfung</dt><dd className={d.review_overdue ? 'err-text' : undefined}>{d.review_due ? fmtDate(d.review_due) : '–'}
                  {d.review_months ? <div className="muted">{reviewText(d.review_months)}</div> : null}</dd>
                {d.reviewed_at ? <><dt>Zuletzt geprüft</dt><dd>{fmtDate(d.reviewed_at)}<br />von {d.reviewed_by}</dd></> : null}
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
              {canEdit ? <button className={`btn ${d.review_overdue ? 'filled' : 'tonal'}`} onClick={() => setReviewOpen(true)}><Icon name="clock_check" size={18} /> Überprüfung bestätigen</button> : null}
              {me.role === 'admin' && canEdit ? <button className="btn text danger-text" onClick={() => void remove()}><Icon name="delete" size={18} /> Löschen</button> : null}
            </div>
            {d.reviews?.length ? (
              <details className="card outlined doc-reviews">
                <summary className="label-l">Überprüfungen ({d.reviews.length})</summary>
                <ul className="body-s">{d.reviews.map((r) => (
                  <li key={r.id}><strong>{fmtDate(r.reviewed_at)}</strong> · {r.reviewed_by} · Version {r.version}{r.note ? <div className="muted">{r.note}</div> : null}
                    {r.next_due ? <div className="muted">nächste: {fmtDate(r.next_due)}</div> : null}</li>
                ))}</ul>
              </details>
            ) : null}
          </aside>
        </div>
      )}
      {versions ? <VersionsDialog doc={d} onClose={() => setVersions(false)} /> : null}
      {reviewOpen ? <ReviewDialog doc={d} onClose={() => setReviewOpen(false)} onSaved={() => { setReviewOpen(false); doc.reload(); }} /> : null}
    </>
  );
}

export default function Docs() {
  const { id } = useParams();
  return <SiteRequired>{id ? <DocView key={id} id={id} /> : <DocList />}</SiteRequired>;
}
