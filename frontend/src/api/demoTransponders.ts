/** Demo-Daten: Türtransponder und Abteilungs-Links (nur im Demo-Modus) */
import type { LinkItem, Transponder, TransponderEvent } from './types';

const ago = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
const day = (d: number) => new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10);
let seq = 1000;
const EV: TransponderEvent[] = [];
const ev = (t: Transponder, kind: TransponderEvent['kind'], daysAgo: number, holder = '', note = '', ticket = '', by = 'uhd.mueller') => {
  EV.push({ id: String(seq++), transponder_id: t.id, number: t.number, kind, holder, ticket, note, created_by: by, created_at: ago(daysAgo) });
};
function mk(n: string, status: Transponder['status'], holder = '', dept = '', profile = 'Haupteingang, Etage 1–3', issuedDays: number | null = null, due: string | null = null, extra: Partial<Transponder> = {}): Transponder {
  const t: Transponder = {
    id: `tp-${n}`, number: n, kind: 'transponder', profile, status, holder, department: dept, issued_at: issuedDays === null ? null : ago(issuedDays), due_back: due,
    lost_at: null, ticket: '', notes: '', overdue: !!due && due < day(0) && status === 'issued', created_by: 'uhd.mueller', created_at: ago(400), updated_by: 'uhd.mueller', updated_at: ago(issuedDays ?? 30), ...extra,
  };
  ev(t, 'create', 400);
  if (issuedDays !== null && holder) ev(t, 'issue', issuedDays, holder, '', extra.ticket ?? '');
  return t;
}
const T: Transponder[] = [
  mk('T-0101', 'issued', 'Erika Muster', 'Personal', 'Haupteingang, Etage 2', 380),
  mk('T-0102', 'issued', 'Max Beispiel', 'IT', 'Haupteingang, Etage 1–3, Serverraum A', 520),
  mk('T-0103', 'issued', 'Tina Admin', 'IT', 'Haupteingang, Etage 1–3, Serverraum A', 300),
  mk('T-0104', 'issued', 'Jonas Weber', 'Buchhaltung', 'Haupteingang, Etage 3', 210),
  mk('T-0105', 'issued', 'Lea Schmidt', 'Vertrieb', 'Haupteingang, Etage 1', 45),
  mk('T-0106', 'issued', 'Praktikant Ben Koch', 'IT', 'Haupteingang, Etage 1–3', 20, day(-3), { ticket: 'INC-4711' }),
  mk('T-0107', 'issued', 'Fremdfirma Elektro Nord', 'Haustechnik', 'Haupteingang, Technikräume', 6, day(9), { ticket: 'CHG-2026-118' }),
  mk('T-0108', 'lost', 'Sven Richter', 'Vertrieb', 'Haupteingang, Etage 1', 160, null),
  mk('T-0109', 'blocked', 'Anna Wolf', 'Einkauf', 'Haupteingang, Etage 2', 600, null),
  mk('T-0110', 'stock'), mk('T-0111', 'stock'), mk('T-0112', 'stock'), mk('T-0113', 'stock', '', '', 'Haupteingang, Etage 1–3, Serverraum A'),
  mk('K-0201', 'issued', 'Hausmeister Peter Lang', 'Haustechnik', 'Generalschlüssel Gebäude A', 900, null, { kind: 'schluessel' }),
  mk('T-0090', 'retired', '', '', 'Haupteingang (alt)', null),
];
{
  const lost = T.find((t) => t.number === 'T-0108')!; lost.lost_at = ago(0.4); lost.holder = 'Sven Richter';
  ev(lost, 'lost', 0.4, 'Sven Richter', 'Im Zug verloren gemeldet', 'INC-4790');
  const bl = T.find((t) => t.number === 'T-0109')!; bl.lost_at = ago(12);
  ev(bl, 'lost', 12, 'Anna Wolf', 'Schlüsselbund verloren'); ev(bl, 'block', 11.9, 'Anna Wolf', 'Im Schließsystem gesperrt (Ticket an Haustechnik)');
  const ret = T.find((t) => t.number === 'T-0110')!; ev(ret, 'issue', 200, 'Klaus Bauer', '', '', 'uhd.mueller'); ev(ret, 'return', 40, 'Klaus Bauer', 'Austritt 31.10.');
}

const nextStatus = (cur: Transponder['status'], a: string): Transponder['status'] | null => ({
  issue: cur === 'stock' ? 'issued' : null, return: ['issued', 'lost', 'blocked'].includes(cur) ? 'stock' : null,
  lost: ['issued', 'stock'].includes(cur) ? 'lost' : null, block: cur === 'lost' ? 'blocked' : null, retire: ['stock', 'blocked'].includes(cur) ? 'retired' : null,
} as Record<string, Transponder['status'] | null>)[a] ?? null;

let TEAM: LinkItem[] = [
  { id: 'tl1', title: 'Ticketsystem', url: 'https://servicedesk.example.local', group_name: 'Tägliche Arbeit', note: 'Service-Portal', icon: 'ticket', sort_order: 1 },
  { id: 'tl2', title: 'IT-Wiki', url: 'https://wiki.example.local/it', group_name: 'Tägliche Arbeit', note: '', icon: 'wiki', sort_order: 2 },
  { id: 'tl3', title: 'Bereitschaftsplan', url: 'https://wiki.example.local/it/bereitschaft', group_name: 'Tägliche Arbeit', note: 'wer hat diese Woche Dienst', icon: 'calendar', sort_order: 3 },
  { id: 'tl4', title: 'Firewall-Verwaltung', url: 'https://fw01.example.local', group_name: 'Infrastruktur', note: 'nur aus dem Admin-Netz', icon: 'firewall', sort_order: 1 },
  { id: 'tl5', title: 'vCenter', url: 'https://vcenter.example.local', group_name: 'Infrastruktur', note: '', icon: 'server', sort_order: 2 },
  { id: 'tl6', title: 'Backup-Konsole', url: 'https://backup.example.local', group_name: 'Infrastruktur', note: '', icon: 'backup', sort_order: 3 },
  { id: 'tl7', title: 'Microsoft 365 Admin', url: 'https://admin.microsoft.com', group_name: 'Cloud & Hersteller', note: '', icon: 'cloud', sort_order: 1 },
  { id: 'tl8', title: 'Lenovo Garantieprüfung', url: 'https://pcsupport.lenovo.com', group_name: 'Cloud & Hersteller', note: 'Seriennummer eingeben', icon: 'laptop', sort_order: 2 },
];

export function demoTransponders(method: string, path: string, body: unknown, role: string): unknown {
  if (path === '/api/team-links') {
    if (method === 'GET') return TEAM;
    if (role !== 'admin') throw new Error('Nur Admins pflegen die Abteilungs-Links');
    const b = body as Omit<LinkItem, 'id' | 'sort_order'>;
    TEAM = [...TEAM, { ...b, id: `tl${Date.now()}`, sort_order: TEAM.length + 1 }];
    return { id: TEAM[TEAM.length - 1]!.id };
  }
  let m = /^\/api\/team-links\/([^/]+)$/.exec(path);
  if (m) {
    if (role !== 'admin') throw new Error('Nur Admins pflegen die Abteilungs-Links');
    if (method === 'DELETE') TEAM = TEAM.filter((l) => l.id !== m![1]);
    else TEAM = TEAM.map((l) => (l.id === m![1] ? { ...l, ...(body as object) } : l));
    return { ok: true };
  }
  if (path === '/api/stock/transponders' && method === 'GET') return T.map((t) => ({ ...t, overdue: t.status === 'issued' && !!t.due_back && t.due_back < day(0) }));
  if (path === '/api/stock/transponders' && method === 'POST') {
    const b = body as { numbers: string[]; kind: Transponder['kind']; profile: string };
    const ids: string[] = [];
    for (const n of b.numbers) {
      if (T.some((t) => t.number.toLowerCase() === n.toLowerCase())) throw new Error('Diese Transpondernummer ist schon erfasst.');
      const t = mk(n, 'stock', '', '', b.profile); t.kind = b.kind; t.created_at = new Date().toISOString(); EV[EV.length - 1]!.created_at = t.created_at;
      T.push(t); ids.push(t.id);
    }
    return { ids };
  }
  m = /^\/api\/stock\/transponders\/([^/]+)(\/events|\/action)?$/.exec(path);
  if (m) {
    const t = T.find((x) => x.id === m![1]);
    if (!t) throw new Error('Nicht gefunden');
    if (m[2] === '/events') return EV.filter((e) => e.transponder_id === t.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (m[2] === '/action') {
      const b = body as { action: string; holder: string; department: string; due_back: string | null; ticket: string; note: string };
      const next = nextStatus(t.status, b.action);
      if (!next) throw new Error('Diese Aktion passt nicht zum aktuellen Status des Transponders');
      if (b.action === 'issue' && !b.holder) throw new Error('Bitte angeben, wer den Transponder bekommt');
      const holder = b.action === 'issue' ? b.holder : t.holder;
      if (b.action === 'issue') Object.assign(t, { holder: b.holder, department: b.department, issued_at: new Date().toISOString(), due_back: b.due_back, ticket: b.ticket, lost_at: null });
      if (b.action === 'return' || b.action === 'retire') Object.assign(t, { holder: '', department: '', issued_at: null, due_back: null, ticket: '', lost_at: null });
      if (b.action === 'lost') t.lost_at = new Date().toISOString();
      t.status = next; t.updated_at = new Date().toISOString();
      EV.push({ id: String(seq++), transponder_id: t.id, number: t.number, kind: b.action as TransponderEvent['kind'], holder, ticket: b.ticket, note: b.note, created_by: 'mbeispiel', created_at: t.updated_at });
      return t;
    }
    if (method === 'PUT') { Object.assign(t, body as object, { updated_at: new Date().toISOString() }); return t; }
    if (method === 'DELETE') { T.splice(T.indexOf(t), 1); return { ok: true }; }
  }
  return undefined;
}
