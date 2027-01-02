/**
 * Regelwerksantrag nH-Secure (Sicherheits-Gateway, ZSAN): Formular → Original-Excelvorlage der BWI.
 * Läuft vollständig im Browser: Die Vorlage liegt der Werkbank nicht bei. Jede Person wählt sie einmal von ihrem
 * Rechner, der Browser merkt sie sich (IndexedDB). Sie wird nur an den Eingabezellen
 * befüllt (Formate, Auswahllisten, Verbünde, Kopf-/Fußzeilen bleiben erhalten). Nichts geht an den Server;
 * der Entwurf liegt nur im Sitzungsspeicher dieses Tabs.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { saveBlob } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { Icon } from '../../components/Icon';
import { Dialog, useSnackbar } from '../../components/ui';
import { forgetTemplate, loadTemplate, saveTemplate, type StoredTemplate } from './nhsecure/template';
import {
  ACTIONS, APPROVAL, PROTOCOLS, SERVICES, TEMPLATE_RULE_ROWS, TEMPLATE_VERSION, checkAddress, checkPort, denyIsEmpty, emptyDeny, emptyForm, emptyRule,
  fileName, fillTemplate, ruleIsEmpty, validate, addYear, type DenyRule, type FormData, type Rule, type ServiceChoice,
} from './nhsecure/schema';

const DRAFT_KEY = 'wb-nhsecure-draft';
const ORG = ['Heer', 'Marine', 'Luftwaffe', 'Streitkräftebasis', 'Zentraler Sanitätsdienst', 'Cyber- und Informationsraum', 'Unterstützungsbereich', 'BAAINBw', 'BAPersBw', 'IUD'];
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function loadDraft(): FormData {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (raw) return { ...emptyForm(), ...(JSON.parse(raw) as Partial<FormData>) };
  } catch { /* defekter Entwurf */ }
  return emptyForm();
}

/* ------------------------------------------------------------ kleine Bausteine */
function Field({ id, label, req, hint, error, children, span }: { id: string; label: string; req?: boolean; hint?: ReactNode; error?: string | null; children: ReactNode; span?: boolean }) {
  return (
    <div className={`field${error ? ' invalid' : ''}${span ? ' span-all' : ''}`}>
      <label htmlFor={id}>{label}{req ? <> <span className="req">*</span></> : null}</label>
      {children}
      {error ? <span className="supporting">{error}</span> : hint ? <span className="supporting">{hint}</span> : null}
    </div>
  );
}
function Text({ id, value, onChange, placeholder, type = 'text', list, mono }: { id: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string; list?: string; mono?: boolean }) {
  return <input id={id} className={`input${mono ? ' mono' : ''}`} type={type} value={value} list={list} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}
function Section({ title, icon, sub, children, open = true, badge }: { title: string; icon: string; sub?: string; children: ReactNode; open?: boolean; badge?: ReactNode }) {
  return (
    <details className="card outlined details-card nhs-section" open={open}>
      <summary>
        <div className="row"><span className="tile-icon tone-primary nhs-icon"><Icon name={icon} size={22} /></span>
          <div><h2 className="title-l">{title}</h2>{sub ? <div className="body-s muted">{sub}</div> : null}</div>{badge}</div>
        <Icon name="chevron" />
      </summary>
      {children}
    </details>
  );
}

/** Laufzeit: „1 Jahr“ oder ein Datum (höchstens 1 Jahr). */
function Runtime({ id, value, onChange, max }: { id: string; value: string; onChange: (v: string) => void; max: string }) {
  const isDate = value !== '1 Jahr';
  return (
    <div className="nhs-runtime">
      <select id={id} className="select small" aria-label="Laufzeit" value={isDate ? 'date' : '1y'} onChange={(e) => onChange(e.target.value === '1y' ? '1 Jahr' : max)}>
        <option value="1y">1 Jahr</option><option value="date">bis Datum</option>
      </select>
      {isDate ? <input className="input small" type="date" aria-label="Laufzeit bis" value={/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''} max={max} onChange={(e) => onChange(e.target.value || '1 Jahr')} /> : null}
    </div>
  );
}

function Protocol({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const known = (PROTOCOLS as readonly string[]).includes(value);
  const [other, setOther] = useState(!known && value !== '');
  return (
    <div className="nhs-runtime">
      <select className="select small" aria-label={label} value={other ? '__other' : value} onChange={(e) => { if (e.target.value === '__other') { setOther(true); onChange(''); } else { setOther(false); onChange(e.target.value); } }}>
        {PROTOCOLS.map((p) => <option key={p} value={p}>{p}</option>)}
        <option value="__other">anderes …</option>
      </select>
      {other ? <input className="input small" aria-label={`${label} (anderes)`} value={value} placeholder="z. B. GRE" onChange={(e) => onChange(e.target.value)} /> : null}
    </div>
  );
}

/* ------------------------------------------------------------ Regeln einfügen (aus Excel/CSV) */
const PASTE_COLS = 'Source · Source-Port · Destination · Destination-Port · Protokoll · Anwendung · Bemerkung';
function parsePaste(text: string): Rule[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const c = line.split(line.includes('\t') ? '\t' : ';').map((x) => x.trim());
    // Optional führende Aktion (wie Spalte A der Vorlage)
    const action = (ACTIONS as string[]).includes((c[0] ?? '').toLowerCase()) ? c.shift()!.toLowerCase() as Rule['action'] : 'hinzufügen';
    const proto = (c[4] ?? '').toUpperCase() === 'IPSEC' ? 'IPSec' : (c[4] ?? '').toUpperCase();
    return { ...emptyRule(), action, srcIp: c[0] ?? '', srcPort: c[1] || '> 1024', dstIp: c[2] ?? '', dstPort: c[3] ?? '', protocol: proto || 'TCP', app: c[5] ?? '', note: c[6] ?? '' };
  }).filter((r) => !ruleIsEmpty(r));
}

/* ------------------------------------------------------------ Seite */
export default function NhSecureRequest() {
  const snack = useSnackbar();
  const { me } = useAuth();
  const [f, setF] = useState<FormData>(loadDraft);
  const [showErrors, setShowErrors] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [paste, setPaste] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(f)); } catch { /* voll */ } }, [f]);
  const [tpl, setTpl] = useState<StoredTemplate | null | undefined>(undefined);
  const pick = useRef<HTMLInputElement>(null);
  useEffect(() => { void loadTemplate().then(setTpl); }, []);
  const choose = async (file: File | undefined) => {
    if (!file) return;
    try {
      const t = { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
      if (t.bytes.length > 5_000_000) throw new Error('zu groß');
      fillTemplate(t.bytes, emptyForm()); // passt die Datei zum Formular?
      setTpl(t);
      const kept = await saveTemplate(t);
      snack(kept ? 'Vorlage übernommen' : 'Vorlage übernommen, aber nur bis zum Schließen der Seite');
    } catch { snack(`Diese Datei passt nicht. Gebraucht wird die leere Excel-Vorlage in Version ${TEMPLATE_VERSION}.`, true); }
  };

  const up = <K extends keyof FormData>(k: K, v: FormData[K]) => setF((x) => ({ ...x, [k]: v }));
  const upA = (k: keyof FormData['approver'], v: string) => setF((x) => ({ ...x, approver: { ...x.approver, [k]: v } }));
  const upC = (k: keyof FormData['contact'], v: string) => setF((x) => ({ ...x, contact: { ...x.contact, [k]: v } }));
  const upAp = (k: keyof FormData['approval'], v: string) => setF((x) => ({ ...x, approval: { ...x.approval, [k]: v } }));
  const upSvc = (id: string, v: Partial<ServiceChoice>) => setF((x) => ({ ...x, services: { ...x.services, [id]: { ...(x.services[id] ?? { option: 0, location: '', context: '' }), ...v } } }));
  const upRule = (i: number, v: Partial<Rule>) => setF((x) => ({ ...x, rules: x.rules.map((r, j) => (j === i ? { ...r, ...v } : r)) }));
  const upDeny = (i: number, v: Partial<DenyRule>) => setF((x) => ({ ...x, deny: x.deny.map((r, j) => (j === i ? { ...r, ...v } : r)) }));

  // Leere Felder mit sichtbarem Vorschlag (Antragsteller = angemeldete Person, Funktionspostfach wie Deckblatt)
  const eff = useMemo(() => ({ ...f, applicant: f.applicant || me.name, applicantMailbox: f.applicantMailbox || f.functionMailbox }), [f, me.name]);
  const problems = useMemo(() => validate(eff), [eff]);
  const err = (text: string) => (showErrors && problems.some((p) => p.text.startsWith(text)) ? 'Pflichtfeld' : null);
  const maxRuntime = addYear(f.date || new Date().toISOString().slice(0, 10));
  const activeServices = Object.values(f.services).filter((s) => s.option).length;
  const filledRules = f.rules.filter((r) => !ruleIsEmpty(r)).length;
  const filledDeny = f.deny.filter((r) => !denyIsEmpty(r)).length;

  const download = async () => {
    if (!tpl) { setConfirm(false); snack('Zuerst oben die Excel-Vorlage auswählen', true); return; }
    setBusy(true);
    try {
      const bytes = fillTemplate(tpl.bytes, eff);
      saveBlob(new Blob([bytes as BlobPart], { type: XLSX_MIME }), fileName(eff));
      snack('Excel-Antrag erstellt', { title: 'Antrag erstellt', sub: fileName(eff) });
    } catch (e) { snack((e as Error).message, true); } finally { setBusy(false); setConfirm(false); }
  };
  const onDownload = () => { setShowErrors(true); if (problems.length) setConfirm(true); else void download(); };

  const reset = () => { if (window.confirm('Alle Eingaben verwerfen und neu beginnen?')) { setF(emptyForm()); setShowErrors(false); } };

  return (
    <div className="stack nhs">
      <div className="row between">
        <p className="body-m muted mt-0 mb-0 nhs-intro">Formular ausfüllen, die Werkbank trägt alles in die <strong>Original-Vorlage „Request-Template-SG-nH-Secure-Bw-ZSAN“ (Version {TEMPLATE_VERSION})</strong> ein.
          Formatierung, Auswahllisten und alle Blätter bleiben unverändert. Alles passiert im Browser, nichts wird übertragen.</p>
        <div className="row">
          <button className="btn text" onClick={reset}><Icon name="refresh" size={20} /> Neu</button>
        </div>
      </div>
      <input ref={pick} type="file" accept=".xlsx" hidden aria-label="Excel-Vorlage" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ''; }} />
      {tpl === undefined ? null : tpl ? (
        <div className="row between"><span className="body-m">Vorlage: <strong>{tpl.name}</strong></span>
          <div className="row"><button className="btn text" onClick={() => { void forgetTemplate(); setTpl(null); }}>Entfernen</button>
            <button className="btn outlined" onClick={() => pick.current?.click()}>Andere wählen</button></div></div>
      ) : (
        <div className="card outlined row between"><p className="body-m mt-0 mb-0">Die leere Excel-Vorlage (Version {TEMPLATE_VERSION}) liegt der Werkbank nicht bei. Wähle sie einmal von deinem Rechner, dieser Browser merkt sie sich.</p>
          <button className="btn filled" onClick={() => pick.current?.click()}><Icon name="upload" size={20} /> Vorlage auswählen</button></div>
      )}

      {/* ------------------------------------------------ Deckblatt */}
      <Section title="Deckblatt" icon="building" sub="Genehmiger, Liegenschaft, Ansprechpartner">
        <div className="form-grid">
          <Field id="nhs-date" label="Datum" req error={err('Datum')}><Text id="nhs-date" type="date" value={f.date} onChange={(v) => up('date', v)} /></Field>
          <div className="form-section span-all">Genehmiger der Genehmigungsstufe I</div>
          <Field id="nhs-a-name" label="Name" req error={err('Genehmiger: Name')}><Text id="nhs-a-name" value={f.approver.name} onChange={(v) => upA('name', v)} /></Field>
          <Field id="nhs-a-first" label="Vorname" req error={err('Genehmiger: Vorname')}><Text id="nhs-a-first" value={f.approver.first} onChange={(v) => upA('first', v)} /></Field>
          <Field id="nhs-a-phone" label="Telefon" req error={err('Genehmiger: Telefon')}><Text id="nhs-a-phone" type="tel" value={f.approver.phone} onChange={(v) => upA('phone', v)} placeholder="z. B. 0228 12345-678" /></Field>
          <Field id="nhs-a-mail" label="E-Mail" req error={err('Genehmiger: E-Mail') ?? (showErrors ? problems.find((p) => p.text.startsWith('Genehmiger: „'))?.text ?? null : null)}><Text id="nhs-a-mail" type="email" value={f.approver.email} onChange={(v) => upA('email', v)} placeholder="vorname.name@bundeswehr.org" /></Field>
          <Field id="nhs-a-sap" label="SAP-Personalnummer (8-stellig)" req error={err('Genehmiger: SAP') ?? (showErrors ? problems.find((p) => p.text.startsWith('SAP'))?.text ?? null : null)}><Text id="nhs-a-sap" value={f.approver.sap} onChange={(v) => upA('sap', v.trim())} mono /></Field>
          <Field id="nhs-a-org" label="OrgBereich" req error={err('Genehmiger: OrgBereich')}><Text id="nhs-a-org" value={f.approver.org} onChange={(v) => upA('org', v)} list="nhs-org" placeholder="z. B. Heer, Marine, Luftwaffe" /></Field>
          <datalist id="nhs-org">{ORG.map((o) => <option key={o} value={o} />)}</datalist>

          <div className="form-section span-all">Liegenschaft, für die bestellt wird</div>
          <Field id="nhs-hnr" label="HNR" req error={err('HNR')}><Text id="nhs-hnr" value={f.hnr} onChange={(v) => up('hnr', v)} mono /></Field>
          <Field id="nhs-site" label="Liegenschaftsbezeichnung" req error={err('Liegenschaftsbezeichnung')}><Text id="nhs-site" value={f.site} onChange={(v) => up('site', v)} /></Field>
          <Field id="nhs-reform" label="In Verbindung zur Neuausrichtung Bundeswehr (Strukturreform)?">
            <select id="nhs-reform" className="select" value={f.reform} onChange={(e) => up('reform', e.target.value as FormData['reform'])}>
              <option value="">keine Angabe</option><option>Ja</option><option>Nein</option>
            </select>
          </Field>

          <div className="form-section span-all">Ansprechpartner vor Ort</div>
          <label className="checkbox span-all"><input type="checkbox" checked={f.contactSame} onChange={(e) => up('contactSame', e.target.checked)} /> Wie Genehmiger (Angaben werden übernommen)</label>
          {!f.contactSame ? <>
            <Field id="nhs-c-name" label="Name" req error={err('Ansprechpartner: Name')}><Text id="nhs-c-name" value={f.contact.name} onChange={(v) => upC('name', v)} /></Field>
            <Field id="nhs-c-first" label="Vorname" req error={err('Ansprechpartner: Vorname')}><Text id="nhs-c-first" value={f.contact.first} onChange={(v) => upC('first', v)} /></Field>
            <Field id="nhs-c-phone" label="Telefon" req error={err('Ansprechpartner: Telefon')}><Text id="nhs-c-phone" type="tel" value={f.contact.phone} onChange={(v) => upC('phone', v)} /></Field>
            <Field id="nhs-c-mail" label="E-Mail" req error={err('Ansprechpartner: E-Mail')}><Text id="nhs-c-mail" type="email" value={f.contact.email} onChange={(v) => upC('email', v)} /></Field>
          </> : null}
          <Field id="nhs-fp" label="E-Mail Funktionspostfach" req error={err('E-Mail Funktionspostfach')}><Text id="nhs-fp" type="email" value={f.functionMailbox} onChange={(v) => up('functionMailbox', v)} placeholder="z. B. orgbriefkasten@bundeswehr.org" /></Field>
          <Field id="nhs-remark" label="Bemerkung" span><textarea id="nhs-remark" className="textarea" rows={2} value={f.remark} onChange={(e) => up('remark', e.target.value)} /></Field>
        </div>
      </Section>

      {/* ------------------------------------------------ Dienste */}
      <Section title="Standard-Dienste" icon="dns" open={activeServices > 0} sub="DNS, FileService, SEP, WSUS, KMS, DHCP, Proxy, CMS – nur ausfüllen, wenn sich etwas ändert"
        badge={activeServices ? <span className="chip tone-primary">{activeServices} gewählt</span> : null}>
        <div className="stack">
          {[...new Set(SERVICES.map((s) => s.group))].map((g) => (
            <div key={g} className="nhs-svc-group">
              <h3 className="title-s mt-0 mb-0">{g}</h3>
              {SERVICES.filter((s) => s.group === g).map((s) => {
                const ch = f.services[s.id] ?? { option: 0, location: '', context: '' };
                return (
                  <div key={s.id} className="nhs-svc">
                    <div className="nhs-svc-label"><span className="body-m">{s.label}</span>{s.hint ? <span className="body-s muted">{s.hint}</span> : null}</div>
                    <div className="segmented" role="group" aria-label={s.label}>
                      {(['–', ...s.options] as const).map((o, i) => (
                        <button key={o} type="button" aria-pressed={ch.option === i} onClick={() => upSvc(s.id, { option: i as 0 | 1 | 2 })}>{i === 0 ? 'keine Änderung' : o}</button>
                      ))}
                    </div>
                    {ch.option ? (
                      <div className="nhs-svc-extra">
                        {s.bwiLocation ? <span className="body-s muted">Standort der Server trägt BWI ein.</span>
                          : <input className="input small" aria-label={`${s.label}: Wo stehen diese Server?`} placeholder="Wo stehen diese Server? (IP/Name)" value={ch.location} onChange={(e) => upSvc(s.id, { location: e.target.value })} />}
                        <input className="input small" aria-label={`${s.label}: nH-Secure-Kontext/VLAN`} placeholder="nH-Secure-Kontext bzw. VLAN" value={ch.context} onChange={(e) => upSvc(s.id, { context: e.target.value })} />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
          <Field id="nhs-svc-change" label="Beschreibung der Änderung bei den oben genannten Diensten" req={activeServices > 0} error={err('Beschreibung der Änderung')}>
            <textarea id="nhs-svc-change" className="textarea" rows={3} value={f.serviceChange} onChange={(e) => up('serviceChange', e.target.value)} placeholder="Bitte die Änderung beschreiben." />
          </Field>
        </div>
      </Section>

      {/* ------------------------------------------------ Freischaltungen */}
      <Section title="Weitere Freischaltungen" icon="firewall" sub="Firewall-Regeln: Source → Destination"
        badge={filledRules ? <span className="chip tone-primary">{filledRules} Regel{filledRules === 1 ? '' : 'n'}</span> : null}>
        <div className="stack">
          <div className="form-grid">
            <Field id="nhs-app" label="Antragsteller" req hint={!f.applicant ? `Leer = ${me.name}` : undefined}><Text id="nhs-app" value={f.applicant} onChange={(v) => up('applicant', v)} placeholder={me.name} /></Field>
            <Field id="nhs-app-fp" label="Funktionspostfach" req hint={!f.applicantMailbox && f.functionMailbox ? `Leer = ${f.functionMailbox}` : undefined}><Text id="nhs-app-fp" type="email" value={f.applicantMailbox} onChange={(v) => up('applicantMailbox', v)} placeholder={f.functionMailbox || 'xxx@bundeswehr.org'} /></Field>
            <Field id="nhs-rid" label="AntragsID" hint="Falls bereits vergeben"><Text id="nhs-rid" value={f.requestId} onChange={(v) => up('requestId', v)} mono /></Field>
          </div>
          <div className="banner tone-info"><Icon name="info" /><div className="body-s">Adressen <strong>immer mit Subnetzmaske</strong> (z. B. 10.1.17.0/24 oder 10.1.17.4/32), alternativ ein Kontext wie <span className="mono">nH-Secure9</span>.
            Source-Port im Normalfall „&gt; 1024“. Für geänderte Regeln eine Zeile „hinzufügen“ und eine Zeile „löschen“ bzw. „archivieren“. „archivieren“ verlängert nicht.</div></div>
          <div className="table-wrap">
            <table className="data nhs-rules">
              <thead><tr><th>#</th><th>Aktion</th><th>Source</th><th>Src-Port</th><th>Destination</th><th>Dst-Port</th><th>Protokoll</th><th>Anwendung</th><th>Laufzeit</th><th>Bemerkung</th><th /></tr></thead>
              <tbody>
                {f.rules.map((r, i) => {
                  const e = showErrors && !ruleIsEmpty(r);
                  const se = e ? (!r.srcIp.trim() ? 'fehlt' : checkAddress(r.srcIp)) : checkAddress(r.srcIp);
                  const de = e ? (!r.dstIp.trim() ? 'fehlt' : checkAddress(r.dstIp)) : checkAddress(r.dstIp);
                  const dpe = e && !r.dstPort.trim() && /^(TCP|UDP)$/i.test(r.protocol) ? 'fehlt' : checkPort(r.dstPort);
                  return (
                    <tr key={i} className={`nhs-act-${r.action}`}>
                      <td className="muted mono">{i + 1}</td>
                      <td><select className="select small" aria-label={`Regel ${i + 1}: Aktion`} value={r.action} onChange={(ev) => upRule(i, { action: ev.target.value as Rule['action'] })}>{ACTIONS.map((a) => <option key={a}>{a}</option>)}</select></td>
                      <td><input className={`input small mono${se ? ' nhs-bad' : ''}`} title={se ?? undefined} aria-label={`Regel ${i + 1}: Source`} aria-invalid={!!se} value={r.srcIp} placeholder="10.1.17.0/24" onChange={(ev) => upRule(i, { srcIp: ev.target.value })} /></td>
                      <td><input className={`input small mono nhs-port${checkPort(r.srcPort) ? ' nhs-bad' : ''}`} title={checkPort(r.srcPort) ?? undefined} aria-label={`Regel ${i + 1}: Source-Port`} value={r.srcPort} onChange={(ev) => upRule(i, { srcPort: ev.target.value })} /></td>
                      <td><input className={`input small mono${de ? ' nhs-bad' : ''}`} title={de ?? undefined} aria-label={`Regel ${i + 1}: Destination`} aria-invalid={!!de} value={r.dstIp} placeholder="10.2.0.5/32" onChange={(ev) => upRule(i, { dstIp: ev.target.value })} /></td>
                      <td><input className={`input small mono nhs-port${dpe ? ' nhs-bad' : ''}`} title={dpe ?? undefined} aria-label={`Regel ${i + 1}: Destination-Port`} value={r.dstPort} placeholder="443" onChange={(ev) => upRule(i, { dstPort: ev.target.value })} /></td>
                      <td><Protocol label={`Regel ${i + 1}: Protokoll`} value={r.protocol} onChange={(v) => upRule(i, { protocol: v })} /></td>
                      <td><input className="input small" aria-label={`Regel ${i + 1}: Anwendungsprotokoll`} value={r.app} placeholder="https, ldap …" onChange={(ev) => upRule(i, { app: ev.target.value })} /></td>
                      <td><Runtime id={`nhs-rt-${i}`} value={r.runtime} max={maxRuntime} onChange={(v) => upRule(i, { runtime: v })} /></td>
                      <td><input className="input small" aria-label={`Regel ${i + 1}: Bemerkung`} value={r.note} onChange={(ev) => upRule(i, { note: ev.target.value })} /></td>
                      <td className="nhs-row-actions">
                        <button className="icon-btn" title="Zeile kopieren" aria-label={`Regel ${i + 1} kopieren`} onClick={() => setF((x) => ({ ...x, rules: [...x.rules.slice(0, i + 1), { ...r }, ...x.rules.slice(i + 1)] }))}><Icon name="copy" size={18} /></button>
                        <button className="icon-btn" title="Zeile löschen" aria-label={`Regel ${i + 1} löschen`} onClick={() => setF((x) => ({ ...x, rules: x.rules.length > 1 ? x.rules.filter((_, j) => j !== i) : [emptyRule()] }))}><Icon name="delete" size={18} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="row between">
            <div className="row">
              <button className="btn tonal" onClick={() => up('rules', [...f.rules, emptyRule()])}><Icon name="add" size={20} /> Regel</button>
              <button className="btn outlined" onClick={() => setPaste('')}><Icon name="table" size={20} /> Aus Excel einfügen</button>
            </div>
            <span className="body-s muted">{filledRules > TEMPLATE_RULE_ROWS ? `Die Vorlage hat ${TEMPLATE_RULE_ROWS} Zeilen – ${filledRules - TEMPLATE_RULE_ROWS} werden wie in der Vorlage beschrieben eingefügt.` : `Platz in der Vorlage: ${TEMPLATE_RULE_ROWS} Zeilen, mehr werden automatisch eingefügt.`}</span>
          </div>
        </div>
      </Section>

      {/* ------------------------------------------------ Deny */}
      <Section title="Deny-Regeln" icon="shield_x" open={f.deny.length > 0} sub="Nur für Hosts/Netze, die ihren Sicherheitskontext nicht verlassen dürfen (z. B. Medizingeräte)"
        badge={filledDeny ? <span className="chip tone-error">{filledDeny}</span> : null}>
        <div className="stack">
          <p className="body-s muted mt-0 mb-0">Eine Deny-Regel sperrt einen Host oder ein Netz komplett (immer „any“ Protokoll, keine Ports) und kann bestehende Freischaltungen ungültig machen.
            Ziel ist ein anderer Kontext, ein Host/Netz oder <span className="mono">WANBw</span> bzw. <span className="mono">any</span>.</p>
          {f.deny.length ? (
            <div className="table-wrap">
              <table className="data nhs-rules">
                <thead><tr><th>#</th><th>Aktion</th><th>Source</th><th>Destination</th><th>Laufzeit</th><th>Bemerkung</th><th /></tr></thead>
                <tbody>
                  {f.deny.map((r, i) => {
                    const se = checkAddress(r.srcIp), de = checkAddress(r.dstIp);
                    return (
                      <tr key={i} className={`nhs-act-${r.action}`}>
                        <td className="muted mono">{i + 1}</td>
                        <td><select className="select small" aria-label={`Deny-Regel ${i + 1}: Aktion`} value={r.action} onChange={(ev) => upDeny(i, { action: ev.target.value as Rule['action'] })}>{ACTIONS.map((a) => <option key={a}>{a}</option>)}</select></td>
                        <td><input className={`input small mono${se ? ' nhs-bad' : ''}`} title={se ?? undefined} aria-label={`Deny-Regel ${i + 1}: Source`} value={r.srcIp} placeholder="192.168.0.15/32" onChange={(ev) => upDeny(i, { srcIp: ev.target.value })} /></td>
                        <td><input className={`input small mono${de ? ' nhs-bad' : ''}`} title={de ?? undefined} aria-label={`Deny-Regel ${i + 1}: Destination`} value={r.dstIp} placeholder="WANBw, any, nH-Secure9 …" list="nhs-deny-dst" onChange={(ev) => upDeny(i, { dstIp: ev.target.value })} /></td>
                        <td><Runtime id={`nhs-drt-${i}`} value={r.runtime} max={maxRuntime} onChange={(v) => upDeny(i, { runtime: v })} /></td>
                        <td><input className="input small" aria-label={`Deny-Regel ${i + 1}: Bemerkung`} value={r.note} onChange={(ev) => upDeny(i, { note: ev.target.value })} /></td>
                        <td className="nhs-row-actions"><button className="icon-btn" title="Zeile löschen" aria-label={`Deny-Regel ${i + 1} löschen`} onClick={() => up('deny', f.deny.filter((_, j) => j !== i))}><Icon name="delete" size={18} /></button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <datalist id="nhs-deny-dst"><option value="WANBw" /><option value="any" /></datalist>
            </div>
          ) : null}
          <div><button className="btn tonal" onClick={() => up('deny', [...f.deny, emptyDeny()])}><Icon name="add" size={20} /> Deny-Regel</button></div>
        </div>
      </Section>

      {/* ------------------------------------------------ Freigabe */}
      <Section title="Freigabe IT-Sicherheit" icon="shield_check" sub="Füllt der Informationssicherheitsbeauftragte (ISB) – kann auch leer bleiben">
        <div className="form-grid">
          <Field id="nhs-ap-given" label="Wurde Freigabe erteilt?" req hint="Bei „nein“ oder „keine Angaben“ wird der Change nicht umgesetzt.">
            <select id="nhs-ap-given" className="select" value={f.approval.given} onChange={(e) => upAp('given', e.target.value)}>{APPROVAL.map((a) => <option key={a}>{a}</option>)}</select>
          </Field>
          <Field id="nhs-ap-date" label="Freigabe erteilt am" req={f.approval.given === 'Ja'} error={err('Freigabe erteilt am')}><Text id="nhs-ap-date" type="date" value={f.approval.date} onChange={(v) => upAp('date', v)} /></Field>
          <Field id="nhs-ap-phone" label="Telefon für Rückfragen" req={f.approval.given === 'Ja'} error={err('Telefon für Rückfragen')}><Text id="nhs-ap-phone" type="tel" value={f.approval.phone} onChange={(v) => upAp('phone', v)} /></Field>
          <Field id="nhs-ap-name" label="Name und Dienststellenbezeichnung" req={f.approval.given === 'Ja'} error={err('Name und Dienststellenbezeichnung')}><Text id="nhs-ap-name" value={f.approval.name} onChange={(v) => upAp('name', v)} /></Field>
        </div>
      </Section>

      {/* ------------------------------------------------ Abschluss */}
      <div className="card filled nhs-footer">
        <div className="row between">
          <div className="stack gap-xs">
            <strong className="body-l">{problems.length === 0 ? 'Alles ausgefüllt' : `${problems.length} Hinweis${problems.length === 1 ? '' : 'e'} offen`}</strong>
            <span className="body-s muted">{fileName({ ...f })} · {filledRules} Freischaltung{filledRules === 1 ? '' : 'en'}, {filledDeny} Deny, {activeServices} Dienst{activeServices === 1 ? '' : 'e'}</span>
          </div>
          <button className="btn filled" disabled={busy} onClick={onDownload}><Icon name="download" size={20} /> Excel herunterladen</button>
        </div>
        {showErrors && problems.length ? (
          <ul className="nhs-problems body-s">{problems.slice(0, 12).map((p, i) => <li key={i}><strong>{p.section}:</strong> {p.text}</li>)}{problems.length > 12 ? <li>… und {problems.length - 12} weitere</li> : null}</ul>
        ) : null}
      </div>

      <Dialog open={confirm} title="Antrag ist noch nicht vollständig" onClose={() => setConfirm(false)}
        actions={<><button className="btn text" onClick={() => setConfirm(false)}>Weiter ausfüllen</button><button className="btn tonal" disabled={busy} onClick={() => void download()}>Trotzdem herunterladen</button></>}>
        <p className="body-m mt-0">Ohne diese Angaben wird der Antrag von der BWI ggf. zurückgewiesen:</p>
        <ul className="nhs-problems body-m">{problems.slice(0, 15).map((p, i) => <li key={i}><strong>{p.section}:</strong> {p.text}</li>)}{problems.length > 15 ? <li>… und {problems.length - 15} weitere</li> : null}</ul>
      </Dialog>

      <Dialog open={paste !== null} wide title="Regeln aus Excel einfügen" onClose={() => setPaste(null)}
        actions={<><button className="btn text" onClick={() => setPaste(null)}>Abbrechen</button>
          <button className="btn filled" disabled={!paste || parsePaste(paste).length === 0} onClick={() => {
            const add = parsePaste(paste ?? '');
            setF((x) => ({ ...x, rules: [...x.rules.filter((r) => !ruleIsEmpty(r)), ...add] }));
            setPaste(null); snack(`${add.length} Regel${add.length === 1 ? '' : 'n'} übernommen`);
          }}>{paste && parsePaste(paste).length ? `${parsePaste(paste).length} übernehmen` : 'Übernehmen'}</button></>}>
        <p className="body-m mt-0">Zeilen aus Excel kopieren (Tabulator) oder als CSV mit Semikolon einfügen. Spalten: <span className="mono body-s">{PASTE_COLS}</span>. Optional vorne die Aktion (hinzufügen, löschen …).</p>
        <textarea className="textarea mono" rows={8} aria-label="Regeln" value={paste ?? ''} onChange={(e) => setPaste(e.target.value)} placeholder={'10.1.17.0/24\t> 1024\t10.2.0.5/32\t443\tTCP\thttps\tIntranet-Portal'} />
      </Dialog>
    </div>
  );
}
