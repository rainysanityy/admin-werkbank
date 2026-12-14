import { useMemo, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { api } from '../api/client';
import type { LinkItem } from '../api/types';
import { Icon } from '../components/Icon';
import { TABLER } from '../components/tabler-icons';
import { Dialog, EmptyState, ErrorBanner, ListSkeleton, PageHead, useApi, useSaver, useSnackbar } from '../components/ui';

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** Farbton je Gruppe (stabil, aus dem Gruppennamen), damit Gruppen auf einen Blick erkennbar sind */
const TONES = ['primary', 'tertiary', 'success', 'secondary', 'warning', 'error'] as const;
export function toneFor(group: string): string {
  let h = 0;
  for (const c of group) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length]!;
}

/** Kachel für einen Link (auch auf der Startseite). Keine Favicons von außen (CSP, keine Datenabflüsse). */
export function LinkTile({ l, onEdit }: { l: LinkItem; onEdit?: () => void }) {
  return (
    <div className={`link-tile lt-${toneFor(l.group_name)}`}>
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

const EMPTY = { title: '', url: 'https://', group_name: '', note: '', icon: '' };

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

function LinkDialog({ open, link, groups, base, team, onClose, onSaved }: { open: boolean; link: LinkItem | null; groups: string[]; base: string; team: boolean; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState(EMPTY);
  const [shownFor, setShownFor] = useState<string | null>(null);
  const key = open ? link?.id ?? 'new' : null;
  if (key !== shownFor) { setShownFor(key); if (open) setV(link ? { title: link.title, url: link.url, group_name: link.group_name, note: link.note, icon: link.icon ?? '' } : EMPTY); }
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
          onClick={() => void save(() => (link ? api.put(`${base}/${link.id}`, v) : api.post(base, v)), link ? 'Link gespeichert' : 'Link hinzugefügt', onSaved)}>Speichern</button>
      </>}>
      <ErrorBanner error={error} />
      <div className="field"><label htmlFor="l-title">Titel <span className="req">*</span></label>
        <input id="l-title" className="input" maxLength={80} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="z. B. Firewall-Verwaltung" /></div>
      <div className="field"><label htmlFor="l-url">Adresse <span className="req">*</span></label>
        <input id="l-url" className="input mono" maxLength={1000} value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} placeholder="https://fw01.example.local" /></div>
      <div className="form-grid two">
        <div className="field"><label htmlFor="l-group">Gruppe</label>
          <input id="l-group" className="input" maxLength={60} list="l-groups" value={v.group_name} onChange={(e) => setV({ ...v, group_name: e.target.value })} placeholder="z. B. Netzwerk" />
          <datalist id="l-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist></div>
        <div className="field"><label htmlFor="l-note">Notiz</label>
          <input id="l-note" className="input" maxLength={200} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="z. B. nur aus dem Admin-Netz" /></div>
      </div>
      <IconPicker value={v.icon} onChange={(icon) => setV({ ...v, icon })} />
      <p className="body-s muted mt-0">{team ? 'Abteilungs-Links sehen alle mit Zugang zur Werkbank (Admins, UHD, Abteilungsleiter), nicht aber Externe. Änderungen stehen im Protokoll.' : 'Nur Sie sehen Ihre Links.'} Bitte keine Zugangsdaten in Adresse oder Notiz – dafür gibt es den Tresor.</p>
    </Dialog>
  );
}

export default function Links({ scope = 'own' }: { scope?: 'own' | 'team' }) {
  const { me } = useAuth();
  const team = scope === 'team';
  const base = team ? '/api/team-links' : '/api/links';
  const canEdit = !team || me.role === 'admin';
  const { data, error, loading, reload } = useApi(() => api.get<LinkItem[]>(base), [base]);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<LinkItem | 'new' | null>(null);
  const groups = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = (data ?? []).filter((l) => !term || `${l.title} ${l.url} ${l.note} ${l.group_name}`.toLowerCase().includes(term));
    const map = new Map<string, LinkItem[]>();
    for (const l of list) map.set(l.group_name, [...(map.get(l.group_name) ?? []), l]);
    return [...map.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'de')));
  }, [data, q]);
  const groupNames = [...new Set((data ?? []).map((l) => l.group_name).filter(Boolean))];

  return (
    <>
      <PageHead title="Links" sub={team ? 'Gemeinsame Links der Abteilung – für alle gleich, gepflegt von den Admins' : 'Ihre persönliche Startseite für Admin-Oberflächen, Dokumentation und Werkzeuge – statt Browser-Favoriten'}>
        {canEdit ? <button className="btn filled" onClick={() => setEdit('new')}><Icon name="add" size={20} /> Link hinzufügen</button> : null}
      </PageHead>
      {me.role === 'extern' ? null : <nav className="tabs" aria-label="Linklisten">
        <NavLink to="/links/abteilung" className="tab"><Icon name="users_group" size={20} /> Abteilung</NavLink>
        <NavLink to="/links" end className="tab"><Icon name="bookmark" size={20} /> Meine Links</NavLink>
      </nav>}
      <ErrorBanner error={error} />
      {(data ?? []).length > 6 ? (
        <div className="row links-search"><input className="input search-input" type="search" placeholder="Links durchsuchen" aria-label="Links durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      ) : null}
      {loading && !data ? <ListSkeleton rows={3} /> : null}
      {data && data.length === 0 ? (
        <EmptyState icon={team ? 'users_group' : 'bookmark'} title={team ? 'Noch keine Abteilungs-Links' : 'Noch keine Links'}>
          <p className="muted">{team
            ? (canEdit ? 'Legen Sie hier Links ab, die alle in der Abteilung brauchen: Ticketsystem, Wiki, Verwaltungsoberflächen, Herstellerportale.' : 'Die Admins haben noch keine gemeinsamen Links angelegt.')
            : 'Legen Sie hier die Seiten ab, die Sie täglich brauchen – nach Gruppen sortiert, auf jedem Rechner gleich.'}</p>
          {canEdit ? <button className="btn filled" onClick={() => setEdit('new')}><Icon name="add" size={20} /> Ersten Link anlegen</button> : null}
        </EmptyState>
      ) : null}
      {groups.map(([g, items]) => (
        <section key={g || '-'} aria-label={g || 'Ohne Gruppe'} className="link-section">
          <h2 className={`link-group lt-${toneFor(g)}`}><span className="link-group-dot" aria-hidden="true" />{g || 'Ohne Gruppe'}<span className="link-count">{items.length}</span></h2>
          <div className="link-grid">{items.map((l) => <LinkTile key={l.id} l={l} onEdit={canEdit ? () => setEdit(l) : undefined} />)}</div>
        </section>
      ))}
      {canEdit ? <LinkDialog open={edit !== null} link={edit === 'new' ? null : edit} groups={groupNames} base={base} team={team} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} /> : null}
    </>
  );
}
