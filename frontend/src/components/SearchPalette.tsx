/**
 * Globale Suche (Strg+K / ⌘K): Seiten und Werkzeuge sofort, Daten aus /api/search
 * (das Backend liefert nur Treffer aus Seiten, die die Rolle sehen darf).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { SearchHit } from '../api/types';
import { pageLevel, useAuth, type PageId } from '../auth/AuthProvider';
import { infraIcon } from '../pages/Infrastructure';
import { TOOLS } from '../pages/Tools';
import { BeforeClose } from '../motion';
import { ALL_SITES } from '../util/ownSite';
import { Icon } from './Icon';
import { escCloses, fadeDialog } from './ui';

interface Entry { key: string; title: string; subtitle: string; icon: string; link: string; group: string }

const PAGES: { title: string; link: string; icon: string; page?: PageId; alsoPage?: PageId; admin?: boolean; bastion?: boolean; words?: string }[] = [
  { title: 'Startseite', link: '/', icon: 'home' },
  { title: 'Aufgaben', link: '/aufgaben', icon: 'list_check', page: 'aufgaben' },
  { title: 'Uptime', link: '/uptime', icon: 'activity', page: 'uptime', words: 'monitore überwachung' },
  { title: 'Wartungsfenster', link: '/uptime/wartung', icon: 'calendar_time', page: 'uptime' },
  { title: 'Server & IPs', link: '/inventar', icon: 'dns', page: 'server', words: 'inventar hosts' },
  { title: 'Netze', link: '/inventar/netze', icon: 'lan', page: 'server', words: 'subnetze vlan' },
  { title: 'Patch-Stand', link: '/sicherheit/patches', icon: 'shield', admin: true, words: 'updates agent' },
  { title: 'SSH-Sitzungen', link: '/sicherheit/ssh-sitzungen', icon: 'terminal', admin: true, words: 'aufzeichnung terminal' },
  { title: 'SSH (Terminal)', link: '/ssh', icon: 'terminal', admin: true, words: 'remote access fernzugriff putty konsole linux' },
  { title: 'RDP (Remotedesktop)', link: '/rdp', icon: 'desktop', admin: true, words: 'remote access windows remotedesktop fernzugriff mstsc' },
  { title: 'RDP-Sitzungen', link: '/sicherheit/rdp-sitzungen', icon: 'desktop', admin: true, words: 'aufzeichnung remotedesktop' },
  { title: 'Vault', link: '/vault', icon: 'lock', admin: true, words: 'passwörter zertifikate schlüssel' },
  { title: 'Bastion', link: '/infrastruktur', icon: 'server2', bastion: true, words: 'infrastruktur management verwaltungsoberflächen' },
  { title: 'Sicherheit: Härtung aller Server', link: '/sicherheit', icon: 'shield_check', admin: true, words: 'bsi härtung server bericht pdf' },
  { title: 'Sicherheit: Anmeldungen', link: '/sicherheit/anmeldungen', icon: 'fingerprint', admin: true, words: 'ssh sudo fehlversuche login brute force' },
  { title: 'Sicherheit: Log-Server', link: '/sicherheit/log-server', icon: 'list', admin: true, words: 'protokolle logs syslog suche siegelkette meldungen' },
  { title: 'Zugriffsüberprüfung', link: '/sicherheit/zugriffe', icon: 'user_check', admin: true, words: 'rezertifizierung rollen quartal rechte' },
  { title: 'Sicherheit: Honeypot', link: '/sicherheit/honeypot', icon: 'bug', admin: true, words: 'honeypot honeytoken köder alarm lockzugang falle canary' },
  { title: 'Lager', link: '/lager', icon: 'package', page: 'lager', words: 'bestand' },
  { title: 'Lager: Geräte', link: '/lager/geraete', icon: 'laptop', page: 'lager' },
  { title: 'Dokumentation', link: '/werkzeuge/doku', icon: 'book', page: 'doku', words: 'konzepte handbuch' },
  { title: 'Werkzeuge', link: '/werkzeuge', icon: 'apps' },
  { title: 'Meine Links', link: '/links', icon: 'bookmark' },
  { title: 'Onboarding intern', link: '/werkzeuge/onboarding', icon: 'rocket', page: 'onboarding', words: 'einarbeitung neue mitarbeiter checkliste' },
  { title: 'Offboarding', link: '/werkzeuge/offboarding', icon: 'user_x', page: 'offboarding', words: 'austritt ausscheiden kündigung ruhestand konto sperren rückgabe übergabe nachfolge' },
  { title: 'Besprechungen', link: '/werkzeuge/besprechungen', icon: 'presentation', page: 'besprechungen', words: 'protokoll sitzung jour fixe runde beschluss teilnehmer anwesenheitsliste notizen' },
  { title: 'Anwesenheit & Vertretung', link: '/werkzeuge/anwesenheit', icon: 'calendar_user', page: 'anwesenheit', words: 'urlaub abwesenheit persönlich dienstlich dienstreise vertretung rufbereitschaft bereitschaft wer ist da mobil' },
  { title: 'Protokoll', link: '/einstellungen/protokoll', icon: 'history', admin: true, words: 'audit' },
  { title: 'Einstellungen', link: '/einstellungen', icon: 'settings', admin: true, words: 'nutzer' },
  { title: 'Rollen', link: '/einstellungen/rollen', icon: 'settings', admin: true },
  { title: 'Härtung', link: '/einstellungen/haertung', icon: 'shield', admin: true, words: 'bsi' },
  { title: 'Statusseite', link: '/einstellungen/statusseite', icon: 'settings', admin: true },
];

/** Admin-Seiten, die es auch für Admins anderer Dienststellen gibt */
const SITE_ADMIN = new Set(['/vault', '/einstellungen/protokoll', '/ssh', '/rdp', '/sicherheit', '/sicherheit/patches', '/sicherheit/anmeldungen', '/sicherheit/honeypot',
  '/sicherheit/ssh-sitzungen', '/sicherheit/rdp-sitzungen']);

const TYPE: Record<string, { label: string; icon: string }> = {
  host: { label: 'Server', icon: 'dns' }, subnet: { label: 'Netze', icon: 'lan' }, monitor: { label: 'Monitore', icon: 'activity' },
  task: { label: 'Aufgaben', icon: 'list_check' }, device: { label: 'Geräte', icon: 'laptop' }, article: { label: 'Lagerartikel', icon: 'package' },
  doc: { label: 'Dokumentation', icon: 'file_text' }, vault: { label: 'Vault', icon: 'lock' }, whiteboard: { label: 'Whiteboards', icon: 'chalkboard' },
  link: { label: 'Meine Links', icon: 'bookmark' },
};

/** Suchbegriffe, die nicht im Titel der Oberfläche stehen */
const infraWords = (name: string) => (name === 'vcenter' ? 'vmware esxi vsphere' : /^isp/.test(name) ? 'isp backup sicherung storage protect' : /proxy/.test(name) ? 'squid' : '');

export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { me } = useAuth();
  const nav = useNavigate();
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState(0);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { setQ(''); setHits([]); setSel(0); d.showModal(); }
    if (!open && d.open) d.close();
  }, [open]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits([]); return; }
    let live = true;
    setBusy(true);
    const t = window.setTimeout(() => {
      api.get<SearchHit[]>('/api/search', { q: term })
        .then((r) => { if (live) setHits(r); })
        .catch(() => { if (live) setHits([]); })
        .finally(() => { if (live) setBusy(false); });
    }, 180);
    return () => { live = false; window.clearTimeout(t); };
  }, [q]);

  const entries = useMemo<Entry[]>(() => {
    const needle = q.trim().toLowerCase();
    const okPage = (p: (typeof PAGES)[number]) => p.bastion ? !!me.bastion?.apps.length : (me.role === 'admin' && (me.main || SITE_ADMIN.has(p.link))) || ((!p.admin || (me.role === 'admin' && !!p.page)) && (!p.page || pageLevel(me, p.page) || (p.alsoPage && pageLevel(me, p.alsoPage))));
    const pages = PAGES.filter(okPage)
      .filter((p) => !needle || `${p.title} ${p.words ?? ''}`.toLowerCase().includes(needle))
      .slice(0, needle ? 5 : 8)
      .map((p) => ({ key: `p:${p.link}`, title: p.title, subtitle: 'Seite', icon: p.icon, link: p.link, group: 'Seiten' }));
    const tools = TOOLS.filter((t) => (me.role === 'admin' && me.main) || me.tools?.includes(t.id))
      .filter((t) => needle && `${t.name} ${t.desc}`.toLowerCase().includes(needle))
      .slice(0, 4)
      .map((t) => ({ key: `t:${t.id}`, title: t.name, subtitle: 'Werkzeug', icon: t.icon, link: `/werkzeuge/${t.id}`, group: 'Werkzeuge' }));
    // Freigegebene Oberflächen am vCenter-Bastion: öffnen direkt in einem neuen Tab
    const infra = (me.bastion?.apps ?? [])
      .filter((a) => needle && `${a.title} ${a.name} ${infraWords(a.name)}`.toLowerCase().includes(needle))
      .map((a) => ({ key: `b:${a.name}`, title: a.title, subtitle: 'öffnet in neuem Tab', icon: infraIcon(a.name), link: a.url, group: 'Bastion' }));
    const data = hits.map((h) => ({ key: `${h.type}:${h.id}`, title: h.title, subtitle: h.subtitle, icon: TYPE[h.type]?.icon ?? 'search', link: h.link, group: TYPE[h.type]?.label ?? h.type }));
    return [...pages, ...infra, ...tools, ...data];
  }, [q, hits, me]);

  useEffect(() => { setSel(0); }, [entries.length]);

  const go = (e: Entry | undefined) => {
    if (!e) return;
    onClose();
    if (/^https?:\/\//.test(e.link)) window.open(e.link, '_blank', 'noopener,noreferrer');
    // Treffer mit Filter in der Adresse können zu jeder Dienststelle gehören
    else nav(e.link, e.link.includes('?') ? { state: ALL_SITES } : undefined);
  };
  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); setSel((s) => Math.min(entries.length - 1, s + 1)); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (ev.key === 'Enter') { ev.preventDefault(); go(entries[sel]); }
  };
  useEffect(() => { ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [sel]);

  let lastGroup = '';
  return (
    <dialog ref={ref} className="dialog search-palette" aria-label="Suche" onClose={onClose} onCancel={onClose} onKeyDown={escCloses(onClose)}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <BeforeClose open={open} run={() => fadeDialog(ref.current)} />
      <div className="sp-input">
        <Icon name="search" />
        <input autoFocus className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
          placeholder="Server, IP, Aufgabe, Seriennummer, Dokument …" aria-label="Suchbegriff" role="combobox" aria-expanded="true"
          aria-controls="sp-list" aria-activedescendant={entries[sel] ? `sp-${sel}` : undefined} />
        {busy ? <span className="body-s muted" role="status">sucht …</span> : null}
        <kbd>Esc</kbd>
      </div>
      <ul id="sp-list" className="sp-list" role="listbox" aria-label="Treffer">
        {entries.map((e, i) => {
          const head = e.group !== lastGroup ? e.group : null;
          lastGroup = e.group;
          return (
            <li key={e.key} role="presentation">
              {head ? <div className="sp-group label-m muted">{head}</div> : null}
              <button id={`sp-${i}`} type="button" role="option" aria-selected={i === sel} className="sp-item"
                onMouseEnter={() => setSel(i)} onClick={() => go(e)}>
                <Icon name={e.icon} size={20} />
                <span className="sp-text"><span className="body-l">{e.title}</span>{e.subtitle ? <span className="body-s muted">{e.subtitle}</span> : null}</span>
                {i === sel ? <Icon name="enter" size={18} /> : null}
              </button>
            </li>
          );
        })}
        {q.trim().length >= 2 && !busy && !entries.length ? <li className="sp-empty body-m muted">Keine Treffer für „{q.trim()}“</li> : null}
      </ul>
      <div className="sp-foot body-s muted"><span><kbd>↑</kbd><kbd>↓</kbd> auswählen</span><span><kbd>Enter</kbd> öffnen</span><span><kbd>{isMac() ? '⌘' : 'Strg'}</kbd><kbd>K</kbd> Suche</span></div>
    </dialog>
  );
}

/** Knopf in der Kopfleiste + Tastenkürzel. */
export function SearchButton() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true); }
      else if (e.key === '/' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target as HTMLElement)?.isContentEditable)) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <>
      <button type="button" className="search-trigger" onClick={() => setOpen(true)} aria-label="Suchen (Strg+K)" aria-keyshortcuts="Control+K Meta+K /">
        <Icon name="search" size={20} /><span className="st-label">Suchen …</span><kbd className="st-kbd">{isMac() ? '⌘K' : 'Strg K'}</kbd>
      </button>
      <SearchPalette open={open} onClose={() => setOpen(false)} />
    </>
  );
}
