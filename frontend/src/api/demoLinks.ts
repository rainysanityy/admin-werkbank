/** Demo-Daten: Meine Links und Abteilungs-Links mit Kategorien/Unterkategorien (nur im Demo-Modus) */
import { ctx } from './demoTaskSites';
import type { LinkCategory, LinkItem } from './types';

type RawLink = Omit<LinkItem, 'group_name' | 'color' | 'tone_key'>;
type RawCat = Omit<LinkCategory, 'link_count'>;
interface Store { cats: RawCat[]; links: RawLink[] }

let seq = 1;
const cat = (id: string, name: string, sort: number, color = '', parent: string | null = null): RawCat => ({ id, name, sort_order: sort, color, parent_id: parent });
const lk = (id: string, category_id: string | null, icon: string, title: string, url: string, note = '', sort = 1): RawLink => ({ id, category_id, icon, title, url, note, sort_order: sort });

const ADMIN: Store = {
  cats: [cat('c1', 'Netzwerk', 1, 'tertiary'), cat('c2', 'Server', 2, '#1e88e5'), cat('c2a', 'Virtualisierung', 1, '', 'c2'), cat('c2b', 'Backup', 2, '#00897b', 'c2'),
    cat('c3', 'Anwendungen', 3, 'success'), cat('c4', 'Doku', 4, '#ef6c00')],
  links: [
    lk('l1', 'c1', 'firewall', 'Firewall-Verwaltung', 'https://fw01.example.local', 'nur aus dem Admin-Netz', 1),
    lk('l2', 'c1', 'router', 'Switch-Management', 'https://sw-core01.example.local', '', 2),
    lk('l3', 'c1', 'wifi', 'WLAN-Controller', 'https://wlc.example.local', '', 3),
    lk('l4', 'c2a', 'server', 'Hypervisor-Cluster', 'https://vcenter.example.local/ui', '', 1),
    lk('l6', 'c2', 'chart', 'Grafana', 'https://portal.example.local/grafana/', '', 1),
    lk('l5', 'c2b', 'backup', 'Backup-Konsole', 'https://backup.example.local:9443', 'Jobs täglich prüfen', 1),
    lk('l7', 'c3', 'support', 'Service-Portal', 'https://portal.example.local', '', 1),
    lk('l8', 'c3', 'key', 'Keycloak-Admin', 'https://portal.example.local/auth/admin/', '', 2),
    lk('l9', 'c4', 'book', 'BSI IT-Grundschutz-Kompendium', 'https://www.bsi.bund.de/grundschutz', '', 1),
    lk('l10', 'c4', 'wiki', 'Betriebshandbuch (Wiki)', 'https://wiki.example.local/it/betrieb', '', 2),
  ],
};
const UHD: Store = {
  cats: [cat('u-c1', 'Täglich', 1, 'primary'), cat('u-c2', 'Anleitungen', 2, 'warning')],
  links: [
    lk('u1', 'u-c1', 'support', 'Service-Portal', 'https://portal.example.local', '', 1),
    lk('u2', 'u-c1', 'phone', 'Geräteverwaltung (MDM)', 'https://mdm.example.local', '', 2),
    lk('u3', 'u-c1', 'package', 'Bestellportal Hardware', 'https://shop.example.org', 'Rahmenvertrag', 3),
    lk('u4', 'u-c2', 'book', 'Anleitung Laptop-Ausgabe', 'https://wiki.example.local/uhd/ausgabe', '', 1),
  ],
};
const EXTERN: Store = {
  cats: [],
  links: [
    lk('e1', null, 'ticket', 'Eigenes Ticketsystem NordNetz', 'https://support.nordnetz.example', '', 1),
    lk('e2', null, 'book', 'Wartungsvertrag (Leistungsbeschreibung)', 'https://portal.nordnetz.example/vertrag', '', 2),
  ],
};
const TEAM: Store = {
  cats: [cat('t-c1', 'Tägliche Arbeit', 1, 'primary'), cat('t-c2', 'Abteilung', 2, '#ef6c00'), cat('t-c2a', 'Admins', 1, '', 't-c2'), cat('t-c2b', 'UHD', 2, 'success', 't-c2'),
    cat('t-c3', 'Infrastruktur', 3, 'tertiary'), cat('t-c4', 'Cloud & Hersteller', 4, '#00897b')],
  links: [
    lk('tl1', 't-c1', 'ticket', 'Ticketsystem', 'https://servicedesk.example.local', 'Service-Portal', 1),
    lk('tl2', 't-c1', 'wiki', 'IT-Wiki', 'https://wiki.example.local/it', '', 2),
    lk('tl3', 't-c1', 'calendar', 'Bereitschaftsplan', 'https://wiki.example.local/it/bereitschaft', 'wer hat diese Woche Dienst', 3),
    lk('tl9', 't-c2a', 'terminal', 'Admin-Runbooks', 'https://wiki.example.local/it/admins', 'Abläufe für Störungen', 1),
    lk('tl10', 't-c2a', 'calendar', 'Change-Kalender', 'https://servicedesk.example.local/changes', '', 2),
    lk('tl11', 't-c2b', 'laptop', 'Geräteausgabe', 'https://wiki.example.local/uhd/ausgabe', 'Checkliste Übergabe', 1),
    lk('tl12', 't-c2b', 'phone', 'MDM-Konsole', 'https://mdm.example.local', '', 2),
    lk('tl4', 't-c3', 'firewall', 'Firewall-Verwaltung', 'https://fw01.example.local', 'nur aus dem Admin-Netz', 1),
    lk('tl5', 't-c3', 'server', 'vCenter', 'https://vcenter.example.local', '', 2),
    lk('tl6', 't-c3', 'backup', 'Backup-Konsole', 'https://backup.example.local', '', 3),
    lk('tl7', 't-c4', 'cloud', 'Microsoft 365 Admin', 'https://admin.microsoft.com', '', 1),
    lk('tl8', 't-c4', 'laptop', 'Lenovo Garantieprüfung', 'https://pcsupport.lenovo.com', 'Seriennummer eingeben', 2),
  ],
};

const EMPTY_SITE: Store = { cats: [], links: [] };
const NORD: Store = {
  cats: [cat('n-c1', 'Tägliche Arbeit', 1, 'primary'), cat('n-c2', 'Infrastruktur', 2, 'tertiary')],
  links: [
    lk('nl1', 'n-c1', 'phone', 'Leitstelle Nord', 'https://leitstelle.nord.example.local', '', 1),
    lk('nl2', 'n-c1', 'calendar', 'Dienstplan Außenstelle', 'https://plan.nord.example.local', '', 2),
    lk('nl3', 'n-c2', 'firewall', 'Firewall Außenstelle', 'https://fw-nord.example.local', 'nur aus dem Admin-Netz', 1),
  ],
};

/** Wie die API: Links samt Kategoriepfad und (geerbter) Farbe, in Kategorie-Reihenfolge */
function view(s: Store): LinkItem[] {
  const byId = new Map(s.cats.map((c) => [c.id, c]));
  const key = (l: RawLink) => {
    const c = l.category_id ? byId.get(l.category_id) : undefined;
    const p = c?.parent_id ? byId.get(c.parent_id) : undefined;
    return { c, p, k: [c ? 0 : 1, (p ?? c)?.sort_order ?? 0, p ? 1 : 0, p ? c!.sort_order : 0, l.sort_order] };
  };
  return s.links.map((l) => ({ l, ...key(l) }))
    .sort((a, b) => { for (let i = 0; i < a.k.length; i++) if (a.k[i] !== b.k[i]) return a.k[i]! - b.k[i]!; return a.l.title.localeCompare(b.l.title, 'de'); })
    .map(({ l, c, p }) => ({ ...l, group_name: c ? (p ? `${p.name} / ${c.name}` : c.name) : '', color: c?.color || p?.color || '', tone_key: (p ?? c)?.name ?? '' }));
}

export function demoLinks(method: string, path: string, body: unknown, role: string, site?: string | null): unknown {
  const team = path.startsWith('/api/team-links');
  const at = site ?? (body as { site_id?: string } | null)?.site_id ?? ctx.sites[0];
  const s = team ? (at === 'st1' ? TEAM : at === 'st3' ? NORD : EMPTY_SITE) : role === 'uhd' ? UHD : role === 'extern' ? EXTERN : ADMIN;
  const base = team ? '/api/team-links' : '/api/links';
  const rest = path.slice(base.length);
  if (method !== 'GET' && team && role !== 'admin') throw new Error('Nur Admins pflegen die Abteilungs-Links');
  if (rest === '/categories') {
    if (method === 'GET') return s.cats.map((c) => ({ ...c, link_count: s.links.filter((l) => l.category_id === c.id).length }));
    const b = body as { name: string; color: string; parent_id: string | null };
    if (s.cats.some((c) => c.parent_id === b.parent_id && c.name.toLowerCase() === b.name.trim().toLowerCase())) throw new Error('Eine Kategorie mit diesem Namen gibt es hier schon.');
    const c = cat(`dc${seq++}`, b.name.trim(), Math.max(0, ...s.cats.filter((x) => x.parent_id === b.parent_id).map((x) => x.sort_order)) + 1, b.color, b.parent_id);
    s.cats.push(c);
    return { id: c.id };
  }
  if (rest === '/categories/order') { (body as { ids: string[] }).ids.forEach((id, i) => { const c = s.cats.find((x) => x.id === id); if (c) c.sort_order = i + 1; }); return { ok: true }; }
  let m = /^\/categories\/([^/]+)$/.exec(rest);
  if (m) {
    const c = s.cats.find((x) => x.id === m![1]);
    if (!c) throw new Error('Nicht gefunden');
    if (method === 'DELETE') {
      const subs = s.cats.filter((x) => x.parent_id === c.id).map((x) => x.id);
      for (const l of s.links) if (l.category_id === c.id || subs.includes(l.category_id ?? '')) l.category_id = l.category_id === c.id ? c.parent_id : null;
      s.cats = s.cats.filter((x) => x.id !== c.id && !subs.includes(x.id));
    } else {
      const b = body as { name: string; color: string; parent_id: string | null };
      if (b.parent_id !== c.parent_id) c.sort_order = 99;
      Object.assign(c, { name: b.name.trim(), color: b.color, parent_id: b.parent_id });
    }
    return { ok: true };
  }
  if (rest === '' || rest === '/') {
    if (method === 'GET') return view(s);
    const l = { ...(body as RawLink), id: `dl${seq++}`, sort_order: 99 };
    s.links.push(l);
    return { id: l.id };
  }
  if (rest === '/order') return { ok: true };
  m = /^\/([^/]+)$/.exec(rest);
  if (m) {
    if (method === 'DELETE') s.links = s.links.filter((l) => l.id !== m![1]);
    else s.links = s.links.map((l) => (l.id === m![1] ? { ...l, ...(body as RawLink), id: l.id } : l));
    return { ok: true };
  }
  return undefined;
}
