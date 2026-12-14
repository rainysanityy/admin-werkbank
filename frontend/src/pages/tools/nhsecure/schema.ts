/**
 * Zuordnung Formular → Zellen der Vorlage „Request-Template-SG-nH-Secure-Bw-ZSAN.xlsx“ (Version 9.6).
 * Die Vorlage liegt unverändert daneben; befüllt werden nur die Eingabezellen.
 */
import { dateSerial, insertRows, serialToIso, shiftCalcChain, shiftDefinedNames, setCell, XlsxPackage, type CellValue } from './ooxml';

export const TEMPLATE_VERSION = '9.6';
export const SHEET = { deck: 'Deckblatt', order: 'Bestell-Daten', approval: 'Freigabe IT-Sicherheit', info: 'Dokumenteninformation' } as const;

/* ------------------------------------------------------------ Formulardaten */
export type Action = 'hinzufügen' | 'löschen' | 'verlängern' | 'archivieren';
export const ACTIONS: Action[] = ['hinzufügen', 'löschen', 'verlängern', 'archivieren'];
export const PROTOCOLS = ['TCP', 'UDP', 'ICMP', 'IPSec'] as const;
export const APPROVAL = ['Ja', 'nein', 'keine Angaben'] as const;

export interface Rule {
  action: Action; srcIp: string; srcPort: string; dstIp: string; dstPort: string;
  protocol: string; app: string; runtime: string; /* '1 Jahr' oder JJJJ-MM-TT */ note: string;
}
export interface DenyRule { action: Action; srcIp: string; dstIp: string; runtime: string; note: string }
export interface ServiceChoice { option: 0 | 1 | 2; /* 0 = keine Angabe */ location: string; context: string }
export interface Person { name: string; first: string; phone: string; email: string }

export interface FormData {
  date: string; // JJJJ-MM-TT
  approver: Person & { sap: string; org: string };
  hnr: string; site: string; reform: '' | 'Ja' | 'Nein';
  contactSame: boolean; contact: Person; functionMailbox: string; remark: string;
  services: Record<string, ServiceChoice>; serviceChange: string;
  applicant: string; applicantMailbox: string; requestId: string;
  rules: Rule[]; deny: DenyRule[];
  approval: { given: (typeof APPROVAL)[number]; date: string; phone: string; name: string };
}

export const emptyRule = (): Rule => ({ action: 'hinzufügen', srcIp: '', srcPort: '> 1024', dstIp: '', dstPort: '', protocol: 'TCP', app: '', runtime: '1 Jahr', note: '' });
export const emptyDeny = (): DenyRule => ({ action: 'hinzufügen', srcIp: '', dstIp: '', runtime: '1 Jahr', note: '' });
const emptyPerson = (): Person => ({ name: '', first: '', phone: '', email: '' });
export const todayIso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

export const emptyForm = (): FormData => ({
  date: todayIso(),
  approver: { ...emptyPerson(), sap: '', org: '' },
  hnr: '', site: '', reform: '', contactSame: true, contact: emptyPerson(), functionMailbox: '', remark: '',
  services: {}, serviceChange: '', applicant: '', applicantMailbox: '', requestId: '',
  rules: [emptyRule()], deny: [],
  approval: { given: 'keine Angaben', date: '', phone: '', name: '' },
});

/* ------------------------------------------------------------ Dienste (Bestell-Daten, oberer Teil) */
export interface ServiceDef {
  id: string; group: string; label: string; hint?: string;
  rows: [number, number]; // erste Zeile je Option (Option 1 / Option 2), Kreuz in Spalte E
  options: [string, string];
  /** „Wo stehen diese Server?“ trägt BWI ein (graue Zelle) – sonst je Option eine Eingabe in Spalte H */
  bwiLocation: boolean;
}
const need: [string, string] = ['wird benötigt', 'wird nicht mehr benötigt'];
const have: [string, string] = ['ist vorhanden', 'ist nicht (mehr) vorhanden'];
export const SERVICES: ServiceDef[] = [
  { id: 'dns-tier2', group: 'Domain Name System (DNS)', label: 'DNS-Dienst der TIER2-Standorte', rows: [7, 9], options: need, bwiLocation: true },
  { id: 'dns-local', group: 'Domain Name System (DNS)', label: 'DNS-Server am eigenen Standort', rows: [11, 13], options: have, bwiLocation: false },
  { id: 'dns-bw', group: 'Domain Name System (DNS)', label: 'weitere DNS-Server im Bw-Netz', rows: [15, 17], options: need, bwiLocation: false },
  { id: 'fs-tier2', group: 'FileService (FS)', label: 'FS-Dienst der TIER2-Standorte', rows: [20, 22], options: need, bwiLocation: true },
  { id: 'fs-local', group: 'FileService (FS)', label: 'FS-Server am eigenen Standort', rows: [24, 26], options: have, bwiLocation: false },
  { id: 'lono', group: 'Lotus Notes (LoNo) inkl. „Sametime“', label: 'LoNo-Dienst der BWI-Systeme', rows: [29, 31], options: need, bwiLocation: true },
  { id: 'sep-tier2', group: 'Symantec Endpoint Protection (SEP)', label: 'SEP-Dienst der TIER2-Standorte', rows: [35, 37], options: need, bwiLocation: true },
  { id: 'sep-local', group: 'Symantec Endpoint Protection (SEP)', label: 'SEP-Server am eigenen Standort', rows: [39, 41], options: have, bwiLocation: false },
  { id: 'sep-bw', group: 'Symantec Endpoint Protection (SEP)', label: 'weitere SEP-Server im Bw-Netz', rows: [43, 45], options: need, bwiLocation: false },
  { id: 'wsus-tier2', group: 'Windows Update Service (WSUS)', label: 'WSUS-Dienst der TIER2-Standorte', rows: [48, 50], options: need, bwiLocation: true },
  { id: 'wsus-local', group: 'Windows Update Service (WSUS)', label: 'WSUS-Dienst am Standort', rows: [52, 54], options: have, bwiLocation: false },
  { id: 'kms-bwi', group: 'Keymanagement Server (KMS)', label: 'KMS-Dienst der BWI-Systeme', rows: [57, 59], options: need, bwiLocation: true },
  { id: 'kms-local', group: 'Keymanagement Server (KMS)', label: 'KMS-Dienst der BWI-Systeme (vorhanden)', hint: 'In der Vorlage heißt auch die zweite KMS-Zeile „KMS-Dienst der BWI-Systeme“, die Auswahl lautet hier „ist vorhanden / ist nicht (mehr) vorhanden“.', rows: [61, 63], options: have, bwiLocation: false },
  { id: 'dhcp-local', group: 'DHCP-Dienst (DHCP)', label: 'DHCP-Dienst am eigenen Standort', rows: [66, 68], options: have, bwiLocation: false },
  { id: 'proxy-intranet', group: 'Proxy-Server (in Strausberg) und Webdienste der Bw', label: 'Bw-Intranet', rows: [71, 73], options: need, bwiLocation: true },
  { id: 'proxy-internet', group: 'Proxy-Server (in Strausberg) und Webdienste der Bw', label: 'Internet', rows: [75, 77], options: need, bwiLocation: true },
  { id: 'cms', group: 'CMS für Bw (Nachfolgelösung für WebEx)', label: 'Zentrale CMS-Server', hint: 'Zugriff nur aus den nH-Secure-Clientnetzen, nicht aus Servernetzen.', rows: [80, 82], options: need, bwiLocation: true },
];

/* ------------------------------------------------------------ Feste Positionen */
const RULES_FIRST = 98, RULES_LAST = 123; // 26 Zeilen in der Vorlage
const DENY_FIRST = 139, DENY_LAST = 146; // 8 Zeilen
export const TEMPLATE_RULE_ROWS = RULES_LAST - RULES_FIRST + 1;
export const TEMPLATE_DENY_ROWS = DENY_LAST - DENY_FIRST + 1;
export const MAX_RULES = 500;

export const isoToDe = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${m[3]}.${m[2]}.${m[1]}` : iso; };
const deToIso = (s: string) => { const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s.trim()); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
const runtimeOut = (r: string) => (/^\d{4}-\d{2}-\d{2}$/.test(r) ? isoToDe(r) : r || '1 Jahr');

/** Regel gilt als leer, wenn außer den Vorgaben nichts eingetragen ist. */
export const ruleIsEmpty = (r: Rule) => !r.srcIp.trim() && !r.dstIp.trim() && !r.dstPort.trim() && !r.app.trim() && !r.note.trim();
export const denyIsEmpty = (r: DenyRule) => !r.srcIp.trim() && !r.dstIp.trim() && !r.note.trim();

/* ------------------------------------------------------------ Erzeugen */
export function fillTemplate(template: Uint8Array, f: FormData): Uint8Array {
  const pkg = new XlsxPackage(template);
  const s = (v: string): CellValue => (v.trim() === '' ? null : v.trim());

  /* Deckblatt */
  const deckPath = pkg.sheetPath(SHEET.deck);
  let deck = pkg.read(deckPath);
  const c = f.contactSame ? { name: f.approver.name, first: f.approver.first, phone: f.approver.phone, email: f.approver.email } : f.contact;
  const deckCells: [string, CellValue][] = [
    ['H7', f.date ? dateSerial(f.date) : null],
    ['E11', s(f.approver.name)], ['E12', s(f.approver.first)], ['E13', s(f.approver.phone)], ['E14', s(f.approver.email)],
    ['E15', s(f.approver.sap)], ['E16', s(f.approver.org)],
    ['E19', s(f.hnr)], ['E20', s(f.site)], ['E21', s(f.reform)],
    ['E24', s(c.name)], ['E25', s(c.first)], ['E26', s(c.phone)], ['E27', s(c.email)],
    ['E28', s(f.functionMailbox)], ['E29', s(f.remark)],
  ];
  for (const [ref, v] of deckCells) deck = setCell(deck, ref, v);
  // Die Vorlage verlinkt E14 auf die Beispieladresse – Link auf die echte Adresse umstellen bzw. entfernen
  const relsPath = deckPath.replace(/([^/]+)$/, '_rels/$1.rels');
  const mail = f.approver.email.trim();
  if (pkg.has(relsPath) && /<hyperlink ref="E14"/.test(deck)) {
    if (mail) pkg.write(relsPath, pkg.read(relsPath).replace(/Target="mailto:[^"]*"/, `Target="mailto:${encodeURI(mail).replace(/&/g, '&amp;').replace(/"/g, '%22')}"`));
    else deck = deck.replace(/<hyperlinks>[\s\S]*?<\/hyperlinks>/, '');
  }
  pkg.write(deckPath, deck);

  /* Bestell-Daten */
  const orderPath = pkg.sheetPath(SHEET.order);
  let od = pkg.read(orderPath);
  const rules = f.rules.filter((r) => !ruleIsEmpty(r));
  const deny = f.deny.filter((r) => !denyIsEmpty(r));
  if (rules.length > MAX_RULES || deny.length > MAX_RULES) throw new Error(`Höchstens ${MAX_RULES} Regeln je Tabelle`);
  const extraDeny = Math.max(0, deny.length - TEMPLATE_DENY_ROWS);
  const extraRules = Math.max(0, rules.length - TEMPLATE_RULE_ROWS);
  let wb = pkg.read('xl/workbook.xml');
  let calc = pkg.has('xl/calcChain.xml') ? pkg.read('xl/calcChain.xml') : null;
  const orderId = pkg.sheetId(SHEET.order);
  // Erst unten (Deny), dann oben einfügen, damit die festen Zeilennummern oben stimmen
  for (const [at, k] of [[DENY_LAST, extraDeny], [RULES_LAST, extraRules]] as const) {
    if (!k) continue;
    od = insertRows(od, at, k);
    wb = shiftDefinedNames(wb, SHEET.order, at, k);
    if (calc) calc = shiftCalcChain(calc, orderId, at, k);
  }
  if (extraDeny || extraRules) { pkg.write('xl/workbook.xml', wb); if (calc) pkg.write('xl/calcChain.xml', calc); }

  for (const sv of SERVICES) {
    const ch = f.services[sv.id];
    for (const i of [0, 1] as const) {
      const row = sv.rows[i];
      const on = ch?.option === i + 1;
      od = setCell(od, `E${row}`, on ? 'X' : null);
      od = setCell(od, `K${row}`, on ? s(ch.context) : null);
      if (!sv.bwiLocation) od = setCell(od, `H${row}`, on ? s(ch.location) : null);
    }
  }
  od = setCell(od, 'A87', s(f.serviceChange));
  od = setCell(od, 'D91', f.date ? isoToDe(f.date) : null);
  od = setCell(od, 'D92', s(f.applicant));
  od = setCell(od, 'I92', s(f.applicantMailbox));
  if (f.requestId.trim()) od = setCell(od, 'D93', f.requestId.trim()); // sonst bleibt die 0 der Vorlage

  const ruleRows = TEMPLATE_RULE_ROWS + extraRules;
  for (let i = 0; i < ruleRows; i++) {
    const row = RULES_FIRST + i;
    const r = rules[i];
    // Unbenutzte Zeilen sehen aus wie die leeren Zeilen der Vorlage („hinzufügen“, „1 Jahr“)
    od = setCell(od, `A${row}`, r ? r.action : 'hinzufügen');
    od = setCell(od, `B${row}`, r ? s(r.srcIp) : null);
    od = setCell(od, `D${row}`, r ? s(r.srcPort) : null);
    od = setCell(od, `E${row}`, r ? s(r.dstIp) : null);
    od = setCell(od, `G${row}`, r ? s(r.dstPort) : null);
    od = setCell(od, `H${row}`, r ? s(r.protocol) : null);
    od = setCell(od, `I${row}`, r ? s(r.app) : null);
    od = setCell(od, `K${row}`, r ? runtimeOut(r.runtime) : '1 Jahr');
    od = setCell(od, `M${row}`, r ? s(r.note) : null);
  }
  const denyFirst = DENY_FIRST + extraRules;
  const denyRows = TEMPLATE_DENY_ROWS + extraDeny;
  for (let i = 0; i < denyRows; i++) {
    const row = denyFirst + i;
    const r = deny[i];
    od = setCell(od, `A${row}`, r ? r.action : 'hinzufügen');
    od = setCell(od, `C${row}`, r ? s(r.srcIp) : null);
    od = setCell(od, `E${row}`, r ? s(r.dstIp) : null);
    od = setCell(od, `K${row}`, r ? runtimeOut(r.runtime) : '1 Jahr');
    od = setCell(od, `M${row}`, r ? s(r.note) : null);
  }
  pkg.write(orderPath, od);

  /* Freigabe IT-Sicherheit */
  const apPath = pkg.sheetPath(SHEET.approval);
  let ap = pkg.read(apPath);
  ap = setCell(ap, 'F5', f.approval.given);
  ap = setCell(ap, 'F6', f.approval.date ? isoToDe(f.approval.date) : null);
  ap = setCell(ap, 'F7', s(f.approval.phone));
  ap = setCell(ap, 'F8', s(f.approval.name));
  pkg.write(apPath, ap);

  return pkg.toBytes();
}

/* ------------------------------------------------------------ Einlesen (bestehenden Antrag weiterbearbeiten) */
const str = (v: string | number | undefined) => (v === undefined ? '' : String(v)).trim();
const asAction = (v: string): Action => (ACTIONS as string[]).includes(v.trim().toLowerCase()) ? v.trim().toLowerCase() as Action : 'hinzufügen';
const runtimeIn = (v: string | number | undefined) => {
  if (typeof v === 'number') return serialToIso(v);
  const t = str(v);
  return deToIso(t) || t || '1 Jahr';
};
const dateIn = (v: string | number | undefined) => (typeof v === 'number' ? serialToIso(v) : deToIso(str(v)));

/** Liest einen mit dieser Vorlage ausgefüllten Antrag zurück ins Formular. Beispielwerte der Vorlage werden ignoriert. */
export function readFilled(bytes: Uint8Array): { form: FormData; warnings: string[] } {
  const pkg = new XlsxPackage(bytes);
  const warnings: string[] = [];
  const f = emptyForm();
  const deck = pkg.readCells(SHEET.deck);
  const od = pkg.readCells(SHEET.order);
  const ap = pkg.readCells(SHEET.approval);
  try {
    const ver = str(pkg.readCells(SHEET.info).get('B10'));
    if (ver && ver !== TEMPLATE_VERSION) warnings.push(`Die Datei hat Vorlagenversion ${ver}, das Werkzeug kennt ${TEMPLATE_VERSION}. Bitte die übernommenen Werte prüfen.`);
  } catch { /* Blatt fehlt */ }
  const sample = new Set(['Beispiel', 'Bernd', '022259884321', 'Bernd.Beispiel@bundeswehr.org', 'xx123456', '(z. B. Heer, Marine, Luftwaffe, etc.)', 'Test', 'Torsten', '022259889876',
    'Torsten.Test@bundeswehr.org / OrgBriefkasten@bundeswehr.org', 'TT.MM.JJJJ', 'Mustermann', 'xxx@bw.org']);
  const d = (m: Map<string, string | number>, ref: string) => { const v = str(m.get(ref)); return sample.has(v) ? '' : v; };

  f.date = dateIn(deck.get('H7')) || dateIn(od.get('D91')) || todayIso();
  f.approver = { name: d(deck, 'E11'), first: d(deck, 'E12'), phone: d(deck, 'E13'), email: d(deck, 'E14'), sap: d(deck, 'E15'), org: d(deck, 'E16') };
  f.hnr = d(deck, 'E19'); f.site = d(deck, 'E20');
  const reform = d(deck, 'E21').toLowerCase();
  f.reform = reform === 'ja' ? 'Ja' : reform === 'nein' ? 'Nein' : '';
  f.contact = { name: d(deck, 'E24'), first: d(deck, 'E25'), phone: d(deck, 'E26'), email: d(deck, 'E27') };
  const a = f.approver, c = f.contact;
  f.contactSame = (!c.name && !c.first && !c.phone && !c.email) || (c.name === a.name && c.first === a.first && c.phone === a.phone && c.email === a.email);
  if (f.contactSame) f.contact = { name: '', first: '', phone: '', email: '' };
  f.functionMailbox = d(deck, 'E28'); f.remark = d(deck, 'E29');

  // Zeilen der Regeltabellen über die festen Texte darunter finden (Antrag kann erweitert worden sein)
  const colA = [...od.entries()].filter(([k]) => /^A\d+$/.test(k)).map(([k, v]) => [Number(k.slice(1)), str(v)] as const);
  const endRules = colA.find(([, v]) => v.startsWith('! Bitte bei Erweiterung'))?.[0] ?? RULES_LAST + 1;
  const denyHead = colA.find(([, v]) => v.startsWith('Deny-Regeln'))?.[0];
  const denyStart = denyHead ? denyHead + (DENY_FIRST - 129) : DENY_FIRST;

  for (const sv of SERVICES) {
    const opt = [0, 1].find((i) => str(od.get(`E${sv.rows[i]}`)).toUpperCase() === 'X');
    if (opt === undefined) continue;
    const row = sv.rows[opt];
    f.services[sv.id] = { option: (opt + 1) as 1 | 2, location: sv.bwiLocation ? '' : str(od.get(`H${row}`)), context: str(od.get(`K${row}`)) };
  }
  f.serviceChange = str(od.get('A87'));
  f.applicant = d(od, 'D92'); f.applicantMailbox = d(od, 'I92');
  const rid = str(od.get('D93')); f.requestId = rid === '0' ? '' : rid;

  const rules: Rule[] = [];
  for (let row = RULES_FIRST; row < endRules; row++) {
    const r: Rule = {
      action: asAction(str(od.get(`A${row}`))), srcIp: str(od.get(`B${row}`)), srcPort: str(od.get(`D${row}`)),
      dstIp: str(od.get(`E${row}`)), dstPort: str(od.get(`G${row}`)), protocol: str(od.get(`H${row}`)), app: str(od.get(`I${row}`)),
      runtime: runtimeIn(od.get(`K${row}`)), note: str(od.get(`M${row}`)),
    };
    if (!ruleIsEmpty(r)) rules.push(r);
  }
  f.rules = rules.length ? rules : [emptyRule()];
  const deny: DenyRule[] = [];
  for (let row = denyStart; str(od.get(`B${row}`)).toLowerCase() === 'deny'; row++) {
    const r: DenyRule = { action: asAction(str(od.get(`A${row}`))), srcIp: str(od.get(`C${row}`)), dstIp: str(od.get(`E${row}`)), runtime: runtimeIn(od.get(`K${row}`)), note: str(od.get(`M${row}`)) };
    if (!denyIsEmpty(r)) deny.push(r);
  }
  f.deny = deny;

  const given = str(ap.get('F5'));
  f.approval = {
    given: (APPROVAL as readonly string[]).includes(given) ? given as FormData['approval']['given'] : 'keine Angaben',
    date: dateIn(ap.get('F6')), phone: str(ap.get('F7')), name: str(ap.get('F8')),
  };
  return { form: f, warnings };
}

/* ------------------------------------------------------------ Prüfen */
const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
/** Prüft eine Quell-/Zieladresse. Erlaubt: IPv4 mit Maske, Bereich a.b.c.d-e.f.g.h, Kontextname/Netzobjekt. */
export function checkAddress(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  for (const part of t.split(/[,;\s]+/).filter(Boolean)) {
    if (/^\d+(\.\d+){0,3}(\/\d+)?$/.test(part)) {
      const [ip, pfx] = part.split('/');
      if (!IPV4.test(ip)) return `„${part}“ ist keine gültige IPv4-Adresse`;
      if (pfx === undefined) return `„${part}“ ohne Subnetzmaske – laut Ausfüllanleitung immer mit Maske angeben, z. B. ${ip}/32`;
      if (Number(pfx) > 32) return `Maske /${pfx} ist ungültig`;
      const n = ip.split('.').reduce((a, o) => a * 256 + Number(o), 0);
      const size = 2 ** (32 - Number(pfx));
      if (n % size !== 0) return `${part}: Für /${pfx} ist die Netzadresse ${[24, 16, 8, 0].map((s) => (Math.floor(n / size) * size / 2 ** s) % 256 | 0).join('.')}`;
    } else if (/^\d+\.\d+\.\d+\.\d+-\d+\.\d+\.\d+\.\d+$/.test(part)) {
      if (!part.split('-').every((x) => IPV4.test(x))) return `„${part}“ ist kein gültiger Adressbereich`;
    }
    // sonst: Kontext oder Netzobjekt (z. B. nH-Secure9, WANBw, any) – frei
  }
  return null;
}
export function checkPort(v: string): string | null {
  const t = v.trim();
  if (!t || /^any$/i.test(t)) return null;
  for (const part of t.split(/[,;\s]+/).filter(Boolean)) {
    if (/^[<>]=?$/.test(part)) continue;
    const m = /^[<>]?=?(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) return `„${part}“ ist kein Port (z. B. 443, 8080-8090, > 1024)`;
    if (Number(m[1]) > 65535 || (m[2] && Number(m[2]) > 65535)) return 'Ports gehen bis 65535';
  }
  return null;
}

export interface Problem { section: string; text: string }
/** Pflichtfelder und Plausibilität wie in der Vorlage (*) bzw. der Ausfüllanleitung. */
export function validate(f: FormData): Problem[] {
  const p: Problem[] = [];
  const req = (section: string, v: string, label: string) => { if (!v.trim()) p.push({ section, text: `${label} fehlt` }); };
  const D = 'Deckblatt';
  req(D, f.date, 'Datum');
  req(D, f.approver.name, 'Genehmiger: Name'); req(D, f.approver.first, 'Genehmiger: Vorname');
  req(D, f.approver.phone, 'Genehmiger: Telefon'); req(D, f.approver.email, 'Genehmiger: E-Mail');
  req(D, f.approver.sap, 'Genehmiger: SAP-Personalnummer'); req(D, f.approver.org, 'Genehmiger: OrgBereich');
  if (f.approver.sap.trim() && f.approver.sap.trim().length !== 8) p.push({ section: D, text: 'SAP-Personalnummer muss 8-stellig sein' });
  req(D, f.hnr, 'HNR'); req(D, f.site, 'Liegenschaftsbezeichnung');
  if (!f.contactSame) {
    req(D, f.contact.name, 'Ansprechpartner: Name'); req(D, f.contact.first, 'Ansprechpartner: Vorname');
    req(D, f.contact.phone, 'Ansprechpartner: Telefon'); req(D, f.contact.email, 'Ansprechpartner: E-Mail');
  }
  req(D, f.functionMailbox, 'E-Mail Funktionspostfach');
  for (const [l, v] of [['Genehmiger', f.approver.email], ['Ansprechpartner', f.contactSame ? '' : f.contact.email], ['Funktionspostfach', f.functionMailbox], ['Funktionspostfach Antragsteller', f.applicantMailbox]] as const) {
    if (v.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())) p.push({ section: l === 'Funktionspostfach Antragsteller' ? 'Freischaltungen' : D, text: `${l}: „${v}“ ist keine E-Mail-Adresse` });
  }
  const S = 'Dienste';
  const anyService = Object.values(f.services).some((x) => x.option);
  if (anyService) req(S, f.serviceChange, 'Beschreibung der Änderung bei den Diensten');
  const R = 'Freischaltungen';
  req(R, f.applicant, 'Antragsteller'); req(R, f.applicantMailbox, 'Funktionspostfach des Antragstellers');
  const rules = f.rules.filter((r) => !ruleIsEmpty(r));
  if (!anyService && rules.length === 0 && f.deny.every(denyIsEmpty)) p.push({ section: R, text: 'Es ist weder ein Dienst noch eine Freischaltung eingetragen' });
  f.rules.forEach((r, i) => {
    if (ruleIsEmpty(r)) return;
    const n = `Regel ${i + 1}`;
    if (!r.srcIp.trim()) p.push({ section: R, text: `${n}: Source fehlt` });
    if (!r.dstIp.trim()) p.push({ section: R, text: `${n}: Destination fehlt` });
    if (!r.protocol.trim()) p.push({ section: R, text: `${n}: Protokoll fehlt` });
    if (!r.dstPort.trim() && /^(TCP|UDP)$/i.test(r.protocol)) p.push({ section: R, text: `${n}: Destination-Port fehlt` });
    for (const [l, e] of [['Source', checkAddress(r.srcIp)], ['Destination', checkAddress(r.dstIp)], ['Source-Port', checkPort(r.srcPort)], ['Destination-Port', checkPort(r.dstPort)]] as const) if (e) p.push({ section: R, text: `${n}, ${l}: ${e}` });
    if (r.runtime !== '1 Jahr' && r.runtime > addYear(f.date || todayIso())) p.push({ section: R, text: `${n}: Laufzeit höchstens 1 Jahr` });
  });
  f.deny.forEach((r, i) => {
    if (denyIsEmpty(r)) return;
    const n = `Deny-Regel ${i + 1}`;
    if (!r.srcIp.trim()) p.push({ section: 'Deny-Regeln', text: `${n}: Source fehlt` });
    if (!r.dstIp.trim()) p.push({ section: 'Deny-Regeln', text: `${n}: Destination fehlt` });
    const e = checkAddress(r.srcIp) ?? checkAddress(r.dstIp);
    if (e) p.push({ section: 'Deny-Regeln', text: `${n}: ${e}` });
  });
  if (f.approval.given === 'Ja') {
    req('Freigabe', f.approval.date, 'Freigabe erteilt am'); req('Freigabe', f.approval.phone, 'Telefon für Rückfragen');
    req('Freigabe', f.approval.name, 'Name und Dienststellenbezeichnung');
  }
  return p;
}
export const addYear = (iso: string) => { const [y, m, d] = iso.split('-'); return `${Number(y) + 1}-${m}-${d}`; };

/** Dateiname: Vorlagenname + Liegenschaft/HNR + Datum. */
export function fileName(f: FormData): string {
  const part = (f.hnr || f.site).trim().replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `Request-SG-nH-Secure-Bw-ZSAN${part ? `_${part}` : ''}_${(f.date || todayIso()).replace(/-/g, '')}.xlsx`;
}
