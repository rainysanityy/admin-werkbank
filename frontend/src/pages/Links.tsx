import { useMemo, useState, type CSSProperties } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { api } from '../api/client';
import type { LinkCategory, LinkItem } from '../api/types';
import { Icon } from '../components/Icon';
import { SiteRequired, useOneSite } from '../components/sites';
import { TABLER } from '../components/tabler-icons';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, useApi, useSaver, useSnackbar } from '../components/ui';

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** Farbtöne des Designs (passen sich hell/dunkel an); „automatisch“ wählt einen davon stabil aus dem Kategorienamen */
const TONES = ['primary', 'tertiary', 'success', 'secondary', 'warning', 'error'] as const;
const TONE_LABEL: Record<string, string> = { primary: 'Violett', tertiary: 'Rosé', success: 'Grün', secondary: 'Grau-Violett', warning: 'Orange', error: 'Rot' };
/** Feste Zusatzfarben für mehr Auswahl; dazu frei wählbar über den Farbwähler */
const PRESETS: [string, string][] = [['#1e88e5', 'Blau'], ['#00897b', 'Petrol'], ['#43a047', 'Hellgrün'], ['#c0ca33', 'Limette'], ['#f9a825', 'Gelb'],
  ['#ef6c00', 'Dunkelorange'], ['#d81b60', 'Pink'], ['#8e24aa', 'Lila'], ['#3949ab', 'Indigo'], ['#6d4c41', 'Braun'], ['#546e7a', 'Schiefer']];

export function toneFor(group: string): string {
  let h = 0;
  for (const c of group) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length]!;
}

/** CSS-Klasse und ggf. Variable für eine Kategoriefarbe ('' = automatisch aus key) */
export function colorProps(color: string, key: string): { className: string; style?: CSSProperties } {
  if (color.startsWith('#')) return { className: 'lt-custom', style: { '--lt-c': color } as CSSProperties };
  return { className: `lt-${color || toneFor(key)}` };
}

/** Kachel für einen Link (auch auf der Startseite). Keine Favicons von außen (CSP, keine Datenabflüsse). */
export function LinkTile({ l, onEdit }: { l: LinkItem; onEdit?: () => void }) {
  const c = colorProps(l.color ?? '', l.tone_key ?? l.group_name);
  return (
    <div className={`link-tile ${c.className}`} style={c.style}>
      <a href={l.url} target="_blank" rel="noopener noreferrer" className="link-main" title={`${l.title} – ${l.url}`}>
        <span className="link-badge" aria-hidden="true">{l.icon && TABLER[l.icon] ? <Icon name={l.icon} size={26} /> : (l.title.trim()[0] ?? '?').toUpperCase()}</span>
        <span className="link-text">
          <span className="link-title">{l.title}</span>
          <span className="link-host">{hostOf(l.url)}</span>
          {l.note ? <span className="link-note">{l.note}</span> : null}
        </span>
        <span className="link-go" aria-hidden="true"><Icon name="external" size={16} /></span>
      </a>
      {onEdit ? <button className="icon-btn link-edit" onClick={onEdit} aria-label={`Link bearbeiten: ${l.title}`} title="Bearbeiten"><Icon name="edit" size={18} /></button> : null}
    </div>
  );
}

// Symbole aus dem Symbolsatz der Werkbank (häufige für Admin-Links zuerst)
const PREFERRED = ['server', 'dns', 'database', 'firewall', 'router', 'wifi', 'lan', 'cloud', 'world', 'vpn', 'lock', 'key', 'certificate', 'shield_check',
  'backup', 'monitor', 'desktop', 'laptop', 'printer2', 'phone', 'mail', 'chat', 'calendar', 'ticket', 'support', 'users_group', 'person',
  'book', 'wiki', 'folder', 'terminal', 'code_brackets', 'chart', 'activity', 'gauge', 'settings', 'apps', 'package', 'building', 'camera', 'video', 'bookmark', 'link'];
const ALL_ICONS = [...PREFERRED.filter((n) => TABLER[n]), ...Object.keys(TABLER).filter((n) => !PREFERRED.includes(n)).sort()];

function IconPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [q, setQ] = useState('');
  const shown = ALL_ICONS.filter((n) => !q || n.includes(q.toLowerCase().trim()));
  return (
    <div className="field">
      <label htmlFor="l-icon-q">Symbol</label>
      <input id="l-icon-q" className="input" type="search" placeholder="Symbol suchen (englisch, z. B. server, mail, lock)" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="icon-pick" role="radiogroup" aria-label="Symbol">
        <button type="button" role="radio" aria-checked={value === ''} className="icon-opt letter" title="Kein Symbol (Anfangsbuchstabe)" onClick={() => onChange('')}>Aa</button>
        {shown.map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={n} title={n} className="icon-opt" onClick={() => onChange(n)}><Icon name={n} size={20} /></button>
        ))}
      </div>
    </div>
  );
}

/** Kategorien als Baum: oberste Ebene in Reihenfolge, je mit ihren Unterkategorien */
function tree(cats: LinkCategory[]): { cat: LinkCategory; subs: LinkCategory[] }[] {
  const byOrder = (a: LinkCategory, b: LinkCategory) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de');
  return cats.filter((c) => !c.parent_id).sort(byOrder).map((cat) => ({ cat, subs: cats.filter((s) => s.parent_id === cat.id).sort(byOrder) }));
}

function CategorySelect({ id, value, cats, onChange, none = 'Ohne Kategorie' }: { id: string; value: string | null; cats: LinkCategory[]; onChange: (v: string | null) => void; none?: string }) {
  return (
    <select id={id} className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{none}</option>
      {tree(cats).map(({ cat, subs }) => [
        <option key={cat.id} value={cat.id}>{cat.name}</option>,
        ...subs.map((s) => <option key={s.id} value={s.id}>{`   ↳ ${s.name}`}</option>),
      ])}
    </select>
  );
}

const EMPTY = { title: '', url: 'https://', category_id: null as string | null, note: '', icon: '' };

function LinkDialog({ open, link, preset, picked, cats, base, team, siteId, onClose, onSaved, onNewCategory }: {
  open: boolean; link: LinkItem | null; preset: string | null; cats: LinkCategory[]; base: string; team: boolean; siteId?: string;
  /** gerade neu angelegte Kategorie, die vorgewählt werden soll (n zählt hoch) */
  picked: { id: string; n: number } | null;
  onClose: () => void; onSaved: () => void; onNewCategory: () => void;
}) {
  const [v, setV] = useState(EMPTY);
  const [shownFor, setShownFor] = useState<string | null>(null);
  const key = open ? link?.id ?? `new:${preset ?? ''}` : null;
  if (key !== shownFor) {
    setShownFor(key);
    if (open) setV(link ? { title: link.title, url: link.url, category_id: link.category_id, note: link.note, icon: link.icon ?? '' } : { ...EMPTY, category_id: preset });
  }
  const [pickSeen, setPickSeen] = useState(picked?.n ?? 0);
  if (picked && picked.n !== pickSeen) { setPickSeen(picked.n); setV({ ...v, category_id: picked.id }); }
  const { busy, error, save } = useSaver();
  const snack = useSnackbar();
  const valid = v.title.trim() && /^https?:\/\/[^\s/]+/.test(v.url.trim());
  return (
    <Dialog open={open} title={link ? 'Link bearbeiten' : 'Link hinzufügen'} onClose={onClose}
      actions={<>
        {link ? <button className="btn text danger-text" disabled={busy} onClick={async () => { await api.del(`${base}/${link.id}`); snack('Link gelöscht'); onSaved(); }}>Löschen</button> : null}
        <span className="grow" />
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !valid}
          onClick={() => void save(() => (link ? api.put(`${base}/${link.id}`, v) : api.post(base, { ...v, site_id: siteId })), link ? 'Link gespeichert' : 'Link hinzugefügt', onSaved)}>Speichern</button>
      </>}>
      <ErrorBanner error={error} />
      <div className="field"><label htmlFor="l-title">Titel <span className="req">*</span></label>
        <input id="l-title" className="input" maxLength={80} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="z. B. Firewall-Verwaltung" /></div>
      <div className="field"><label htmlFor="l-url">Adresse <span className="req">*</span></label>
        <input id="l-url" className="input mono" maxLength={1000} value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} placeholder="https://fw01.example.local" /></div>
      <div className="form-grid two">
        <div className="field"><label htmlFor="l-cat">Kategorie</label>
          <CategorySelect id="l-cat" value={v.category_id} cats={cats} onChange={(category_id) => setV({ ...v, category_id })} />
          <button type="button" className="btn text" onClick={onNewCategory}><Icon name="folder_plus" size={18} /> Neue Kategorie …</button></div>
        <div className="field"><label htmlFor="l-note">Notiz</label>
          <input id="l-note" className="input" maxLength={200} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="z. B. nur aus dem Admin-Netz" /></div>
      </div>
      <IconPicker value={v.icon} onChange={(icon) => setV({ ...v, icon })} />
      <p className="body-s muted mt-0">{team ? 'Abteilungs-Links sehen alle an dieser Dienststelle (Admins, UHD, Abteilungsleiter), nicht aber Externe. Personen der Haupt-Dienststelle können sie ebenfalls ansehen. Änderungen stehen im Protokoll.' : 'Nur Sie sehen Ihre Links.'} Bitte keine Zugangsdaten in Adresse oder Notiz – dafür gibt es den Vault.</p>
    </Dialog>
  );
}

function ColorPicker({ value, auto, onChange }: { value: string; auto: string; onChange: (v: string) => void }) {
  const custom = value.startsWith('#') && !PRESETS.some(([h]) => h === value) ? value : '';
  return (
    <div className="field">
      <span className="label-like body-s"><strong>Farbe</strong></span>
      <div className="color-pick" role="radiogroup" aria-label="Farbe">
        <button type="button" role="radio" aria-checked={value === ''} className="color-opt auto" title={auto} aria-label={auto} onClick={() => onChange('')}>Auto</button>
        {TONES.map((t) => <button key={t} type="button" role="radio" aria-checked={value === t} className={`color-opt lt-${t}`} title={TONE_LABEL[t]} aria-label={TONE_LABEL[t]} onClick={() => onChange(t)} />)}
        {PRESETS.map(([h, n]) => <button key={h} type="button" role="radio" aria-checked={value === h} className="color-opt lt-custom" style={{ '--lt-c': h } as CSSProperties} title={n} aria-label={n} onClick={() => onChange(h)} />)}
        <label className="color-custom" title="Eigene Farbe wählen">
          <input type="color" aria-label="Eigene Farbe" value={custom || '#1e88e5'} onChange={(e) => onChange(e.target.value.toLowerCase())} />
          {custom ? <span className="mono">{custom}</span> : 'Eigene'}
        </label>
      </div>
    </div>
  );
}

function CategoryDialog({ open, cat, parentPreset, cats, base, team, siteId, onClose, onSaved }: {
  open: boolean; cat: LinkCategory | null; parentPreset: string | null; cats: LinkCategory[]; base: string; team: boolean; siteId?: string; onClose: () => void; onSaved: (id?: string) => void;
}) {
  const [v, setV] = useState({ name: '', color: '', parent_id: null as string | null });
  const [shownFor, setShownFor] = useState<string | null>(null);
  const key = open ? cat?.id ?? `new:${parentPreset ?? ''}` : null;
  if (key !== shownFor) { setShownFor(key); if (open) setV(cat ? { name: cat.name, color: cat.color, parent_id: cat.parent_id } : { name: '', color: '', parent_id: parentPreset }); }
  const { busy, error, save } = useSaver();
  const snack = useSnackbar();
  const hasSubs = !!cat && cats.some((c) => c.parent_id === cat.id);
  const parents = cats.filter((c) => !c.parent_id && c.id !== cat?.id);
  const parent = cats.find((c) => c.id === v.parent_id);
  const autoLabel = parent ? `Wie „${parent.name}“` : 'Automatisch (aus dem Namen)';
  const preview = colorProps(v.color || parent?.color || '', parent?.name ?? (v.name || '?'));
  const subCount = cat ? cats.filter((c) => c.parent_id === cat.id).length : 0;
  const del = async () => {
    if (!cat) return;
    const where = cat.parent_id ? `in „${parent?.name ?? 'die Oberkategorie'}“` : 'nach „Ohne Kategorie“';
    if (!window.confirm(`Kategorie „${cat.name}“${subCount ? ` samt ${subCount} Unterkategorie(n)` : ''} löschen? Die Links bleiben erhalten und wandern ${where}.`)) return;
    await api.del(`${base}/categories/${cat.id}`); snack('Kategorie gelöscht'); onSaved();
  };
  return (
    <Dialog open={open} title={cat ? 'Kategorie bearbeiten' : v.parent_id ? 'Unterkategorie anlegen' : 'Kategorie anlegen'} onClose={onClose}
      actions={<>
        {cat ? <button className="btn text danger-text" disabled={busy} onClick={() => void del()}>Löschen</button> : null}
        <span className="grow" />
        <button className="btn text" onClick={onClose}>Abbrechen</button>
        <button className="btn filled" disabled={busy || !v.name.trim()}
          onClick={() => void save(async () => {
            if (cat) { await api.put(`${base}/categories/${cat.id}`, v); onSaved(); } else { const r = await api.post<{ id: string }>(`${base}/categories`, { ...v, site_id: siteId }); onSaved(r.id); }
          }, cat ? 'Kategorie gespeichert' : 'Kategorie angelegt')}>Speichern</button>
      </>}>
      <ErrorBanner error={error} />
      <div className="form-grid two">
        <div className="field"><label htmlFor="c-name">Name <span className="req">*</span></label>
          <input id="c-name" className="input" maxLength={60} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder={v.parent_id ? 'z. B. Admins, UHD' : 'z. B. Abteilung, Netzwerk'} /></div>
        <div className="field"><label htmlFor="c-parent">Liegt in</label>
          <select id="c-parent" className="input" value={v.parent_id ?? ''} disabled={hasSubs} onChange={(e) => setV({ ...v, parent_id: e.target.value || null })}>
            <option value="">— oberste Ebene —</option>
            {parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {hasSubs ? <span className="body-s muted">Hat selbst Unterkategorien, bleibt deshalb oben.</span> : null}</div>
      </div>
      <ColorPicker value={v.color} auto={autoLabel} onChange={(color) => setV({ ...v, color })} />
      <h3 className={`link-group ${preview.className}`} style={preview.style}><span className="link-group-dot" aria-hidden="true" />{v.name || 'Vorschau'}</h3>
      <p className="body-s muted mt-0">{team ? 'Kategorien der Abteilungs-Links sehen alle an dieser Dienststelle; ändern können sie nur deren Admins (protokolliert).' : 'Ihre Kategorien sieht nur Ihr Konto.'} Unterkategorien ohne eigene Farbe übernehmen die Farbe der Oberkategorie.</p>
    </Dialog>
  );
}

function CategoryManager({ open, cats, base, onClose, onEdit, onAdd, reload }: {
  open: boolean; cats: LinkCategory[]; base: string; onClose: () => void; onEdit: (c: LinkCategory) => void; onAdd: (parent: string | null) => void; reload: () => void;
}) {
  const { busy, error, save } = useSaver();
  const t = tree(cats);
  const move = (list: LinkCategory[], i: number, d: -1 | 1) => {
    const ids = list.map((c) => c.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void save(() => api.put(`${base}/categories/order`, { ids }), 'Reihenfolge gespeichert', reload);
  };
  const row = (c: LinkCategory, list: LinkCategory[], i: number, sub: boolean) => {
    const p = cats.find((x) => x.id === c.parent_id);
    const col = colorProps(c.color || p?.color || '', p?.name ?? c.name);
    return (
      <li key={c.id} className={`cat-row${sub ? ' sub' : ''} ${col.className}`} style={col.style}>
        <span className="link-group-dot" aria-hidden="true" />
        <span className="grow">{c.name} <span className="muted body-s">· {c.link_count} Link{c.link_count === 1 ? '' : 's'}</span></span>
        <button className="icon-btn" disabled={busy || i === 0} onClick={() => move(list, i, -1)} aria-label={`${c.name} nach oben`} title="Nach oben"><Icon name="arrow_up" size={18} /></button>
        <button className="icon-btn" disabled={busy || i === list.length - 1} onClick={() => move(list, i, 1)} aria-label={`${c.name} nach unten`} title="Nach unten"><Icon name="arrow_down" size={18} /></button>
        {!sub ? <button className="icon-btn" onClick={() => onAdd(c.id)} aria-label={`Unterkategorie in ${c.name} anlegen`} title="Unterkategorie anlegen"><Icon name="folder_plus" size={18} /></button> : <span className="icon-btn" aria-hidden="true" />}
        <button className="icon-btn" onClick={() => onEdit(c)} aria-label={`${c.name} bearbeiten`} title="Name, Farbe, Ebene"><Icon name="edit" size={18} /></button>
      </li>
    );
  };
  const tops = t.map((x) => x.cat);
  return (
    <Dialog open={open} title="Kategorien" onClose={onClose}
      actions={<><button className="btn tonal" onClick={() => onAdd(null)}><Icon name="add" size={18} /> Kategorie anlegen</button><span className="grow" /><button className="btn filled" onClick={onClose}>Fertig</button></>}>
      <ErrorBanner error={error} />
      {cats.length === 0 ? <p className="muted">Noch keine Kategorien. Legen Sie z. B. „Abteilung“ an und darin die Unterkategorien „Admins“ und „UHD“.</p> : (
        <ul className="cat-list">
          {t.map(({ cat, subs }, i) => [row(cat, tops, i, false), ...subs.map((s, j) => row(s, subs, j, true))])}
        </ul>
      )}
      <p className="body-s muted">Pfeile ändern die Reihenfolge, der Stift Name, Farbe und Ebene. Beim Löschen bleiben die Links erhalten.</p>
    </Dialog>
  );
}

function LinkPage({ scope = 'own' }: { scope?: 'own' | 'team' }) {
  const { me } = useAuth();
  const team = scope === 'team';
  const base = team ? '/api/team-links' : '/api/links';
  const one = useOneSite();
  const siteId = team ? one.cur?.id : undefined;
  const canEdit = !team || (me.role === 'admin' && !!one.cur?.write && one.cur.active);
  const query = siteId ? { site: siteId } : {};
  const { data, error, loading, reload } = useApi(() => (team && !siteId ? Promise.resolve([] as LinkItem[]) : api.get<LinkItem[]>(base, query)), [base, siteId]);
  const catsApi = useApi(() => (team && !siteId ? Promise.resolve([] as LinkCategory[]) : api.get<LinkCategory[]>(`${base}/categories`, query)), [base, siteId]);
  const cats = useMemo(() => catsApi.data ?? [], [catsApi.data]);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<{ link: LinkItem | null; preset: string | null } | null>(null);
  const [catEdit, setCatEdit] = useState<{ cat: LinkCategory | null; parent: string | null; fromLink: boolean } | null>(null);
  const [manage, setManage] = useState(false);
  const [picked, setPicked] = useState<{ id: string; n: number } | null>(null);
  const reloadAll = () => { reload(); catsApi.reload(); };

  const term = q.trim().toLowerCase();
  const byCat = useMemo(() => {
    const list = (data ?? []).filter((l) => !term || `${l.title} ${l.url} ${l.note} ${l.group_name}`.toLowerCase().includes(term));
    const map = new Map<string, LinkItem[]>();
    for (const l of list) map.set(l.category_id ?? '', [...(map.get(l.category_id ?? '') ?? []), l]);
    return map;
  }, [data, term]);
  const known = new Set(cats.map((c) => c.id));
  // Links, deren Kategorie (noch) nicht geladen ist, landen bei „Ohne Kategorie“
  const loose = [...byCat.entries()].filter(([id]) => !id || !known.has(id)).flatMap(([, l]) => l);
  const showEmpty = canEdit && !term;

  const header = (c: LinkCategory, count: number, sub: boolean, color: ReturnType<typeof colorProps>) => {
    const H = sub ? 'h3' : 'h2';
    return (
      <H className={`link-group ${color.className}`} style={color.style}>
        <span className="link-group-dot" aria-hidden="true" />{c.name}<span className="link-count">{count}</span>
        {canEdit ? <span className="link-cat-actions">
          <button className="icon-btn" onClick={() => setEdit({ link: null, preset: c.id })} aria-label={`Link in ${c.name} hinzufügen`} title="Link hier hinzufügen"><Icon name="link_plus" size={18} /></button>
          {!sub ? <button className="icon-btn" onClick={() => setCatEdit({ cat: null, parent: c.id, fromLink: false })} aria-label={`Unterkategorie in ${c.name} anlegen`} title="Unterkategorie anlegen"><Icon name="folder_plus" size={18} /></button> : null}
          <button className="icon-btn" onClick={() => setCatEdit({ cat: c, parent: null, fromLink: false })} aria-label={`Kategorie ${c.name} bearbeiten`} title="Name, Farbe, Ebene"><Icon name="palette" size={18} /></button>
        </span> : null}
      </H>
    );
  };
  const grid = (items: LinkItem[]) => <div className="link-grid">{items.map((l) => <LinkTile key={l.id} l={l} onEdit={canEdit ? () => setEdit({ link: l, preset: null }) : undefined} />)}</div>;

  return (
    <>
      <PageHead title="Links" sub={team ? 'Gemeinsame Links je Dienststelle – dort für alle gleich, gepflegt von den Admins' : 'Ihre persönliche Startseite für Admin-Oberflächen, Dokumentation und Werkzeuge – statt Browser-Favoriten'}>
        {canEdit ? <button className="btn tonal" onClick={() => setManage(true)}><Icon name="category" size={20} /> Kategorien</button> : null}
        {canEdit ? <button className="btn filled" onClick={() => setEdit({ link: null, preset: null })}><Icon name="add" size={20} /> Link hinzufügen</button> : null}
      </PageHead>
      {me.role === 'extern' ? null : <nav className="tabs" aria-label="Linklisten">
        <NavLink to="/links/abteilung" className="tab"><Icon name="users_group" size={20} /> Abteilung</NavLink>
        <NavLink to="/links" end className="tab"><Icon name="bookmark" size={20} /> Meine Links</NavLink>
      </nav>}
      {team && one.cur && one.sites.length > 1 ? (
        <div className="row wrap site-pick">
          <Icon name="map_pin" size={20} />
          <select className="select" aria-label="Dienststelle" value={one.cur.id} onChange={(e) => one.setSite(e.target.value)}>
            {one.sites.map((s) => <option key={s.id} value={s.id}>{s.name}{s.active ? '' : ' (inaktiv)'}</option>)}
          </select>
          {!one.cur.write ? <span className="chip tone-neutral"><Icon name="eye" size={16} /> nur ansehen</span> : null}
        </div>
      ) : null}
      <ErrorBanner error={error ?? catsApi.error} />
      {(data ?? []).length > 6 ? (
        <div className="row links-search"><input className="input search-input" type="search" placeholder="Links durchsuchen" aria-label="Links durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      ) : null}
      {loading && !data ? <ListSkeleton rows={3} /> : null}
      {data && data.length === 0 && cats.length === 0 ? (
        <EmptyState icon={team ? 'users_group' : 'bookmark'} title={team ? 'Noch keine Abteilungs-Links' : 'Noch keine Links'}>
          <p className="muted">{team
            ? (canEdit ? 'Legen Sie hier Links ab, die alle in der Abteilung brauchen: Ticketsystem, Wiki, Verwaltungsoberflächen, Herstellerportale.' : 'Die Admins haben noch keine gemeinsamen Links angelegt.')
            : 'Legen Sie hier die Seiten ab, die Sie täglich brauchen – nach Kategorien sortiert, auf jedem Rechner gleich.'}</p>
          {canEdit ? <button className="btn filled" onClick={() => setEdit({ link: null, preset: null })}><Icon name="add" size={20} /> Ersten Link anlegen</button> : null}
        </EmptyState>
      ) : null}
      <div className="link-sections">
      {data ? tree(cats).map(({ cat, subs }) => {
        const own = byCat.get(cat.id) ?? [];
        const subItems = subs.map((s) => ({ s, items: byCat.get(s.id) ?? [] }));
        const total = own.length + subItems.reduce((n, x) => n + x.items.length, 0);
        if (!total && !showEmpty) return null;
        const col = colorProps(cat.color, cat.name);
        return (
          <section key={cat.id} aria-label={cat.name} className="link-section">
            {header(cat, total, false, col)}
            {own.length ? grid(own) : !subs.length && showEmpty ? <p className="muted body-s link-empty">Noch keine Links in dieser Kategorie.</p> : null}
            {subItems.map(({ s, items }) => {
              if (!items.length && !showEmpty) return null;
              const sc = colorProps(s.color || cat.color, cat.name);
              return (
                <div key={s.id} className={`link-sub ${sc.className}`} style={sc.style} role="group" aria-label={`${cat.name} / ${s.name}`}>
                  {header(s, items.length, true, sc)}
                  {items.length ? grid(items) : <p className="muted body-s link-empty">Noch keine Links in dieser Unterkategorie.</p>}
                </div>
              );
            })}
          </section>
        );
      }) : null}
      {loose.length ? (
        <section aria-label="Ohne Kategorie" className="link-section">
          <h2 className={`link-group ${colorProps('', '').className}`}><span className="link-group-dot" aria-hidden="true" />Ohne Kategorie<span className="link-count">{loose.length}</span></h2>
          {grid(loose)}
        </section>
      ) : null}
      </div>
      {canEdit ? <>
        {/* Fenster liegen übereinander: das Kategorie-Fenster öffnet sich über dem Link-Fenster bzw. der Kategorienliste */}
        <LinkDialog open={edit !== null} link={edit?.link ?? null} preset={edit?.preset ?? null} picked={picked} cats={cats} base={base} team={team} siteId={siteId}
          onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reloadAll(); }}
          onNewCategory={() => setCatEdit({ cat: null, parent: null, fromLink: true })} />
        <CategoryManager open={manage} cats={cats} base={base} reload={catsApi.reload} onClose={() => setManage(false)}
          onEdit={(c) => setCatEdit({ cat: c, parent: null, fromLink: false })} onAdd={(parent) => setCatEdit({ cat: null, parent, fromLink: false })} />
        <CategoryDialog open={catEdit !== null} cat={catEdit?.cat ?? null} parentPreset={catEdit?.parent ?? null} cats={cats} base={base} team={team} siteId={siteId}
          onClose={() => setCatEdit(null)}
          onSaved={(id) => {
            // aus dem Link-Fenster heraus angelegt: neue Kategorie gleich für den Link vorwählen
            if (catEdit?.fromLink && id) setPicked({ id, n: (picked?.n ?? 0) + 1 });
            setCatEdit(null); reloadAll();
          }} />
      </> : null}
    </>
  );
}

export default function Links({ scope = 'own' }: { scope?: 'own' | 'team' }) {
  return scope === 'team' ? <SiteRequired><LinkPage scope="team" /></SiteRequired> : <LinkPage />;
}
