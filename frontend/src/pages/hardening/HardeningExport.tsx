/**
 * Export des Härtungsberichts (Einstellungen → Härtung) als Nachweis für Audits:
 * PDF über die Druckansicht des Browsers (immer alle Prüfungen, unabhängig vom Filter), CSV für Excel, JSON roh.
 * Alles entsteht im Browser aus den bereits geladenen Daten – kein zusätzlicher Serverzugriff.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { saveBlob } from '../../api/client';
import type { HardeningCheck, HardeningData } from '../../api/types';
import { Icon } from '../../components/Icon';
import { fmtDateTime } from '../../util/format';
import { heapSummary } from '../../api/heapHardening';
import { heapText } from './HeapHardening';

export const STATUS_LABEL: Record<HardeningCheck['status'], string> = {
  pass: 'erfüllt', fail: 'Abweichung', warn: 'Hinweis', info: 'Info', na: 'nicht anwendbar', skip: 'bewusst nicht umgesetzt',
};

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
function fileBase(data: HardeningData): string {
  const host = (data.host?.hostname ?? 'werkbank').replace(/[^A-Za-z0-9.-]+/g, '_');
  return `Haertungsbericht_${host}_${stamp()}`;
}
type Row = HardeningCheck & { area: 'Server' | 'Anwendung' };
function rows(data: HardeningData): Row[] {
  return [...data.checks.map((c) => ({ ...c, area: 'Server' as const })), ...data.app.map((c) => ({ ...c, area: 'Anwendung' as const }))];
}

/** CSV (Semikolon, UTF-8 mit BOM, CRLF) – öffnet sich in deutschem Excel ohne Import-Assistent. */
export function toCsv(data: HardeningData, exportedBy: string): string {
  const q = (v: string) => {
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;   // keine Formeln in Excel (CSV-Injection)
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = [
    ['Härtungsbericht', data.host?.hostname ?? ''],
    ['Bericht vom', data.host ? fmtDateTime(data.host.generatedAt) : 'kein Server-Bericht'],
    ['Exportiert', `${fmtDateTime(new Date().toISOString())} von ${exportedBy}`],
    ['Ergebnis', `${data.summary.score ?? '–'} % erfüllt; ${data.summary.fail} Abweichung(en), ${data.summary.warn} Hinweis(e), ${data.summary.skip} bewusst nicht umgesetzt`],
    [],
    ['Bereich', 'Abschnitt', 'Prüfung', 'Status', 'Details / Ist / Begründung', 'Bezug', 'Warum', 'Behebung'],
  ];
  const body = rows(data).map((r) => [r.area, r.section, r.title, STATUS_LABEL[r.status], r.detail, r.ref ?? '', r.why ?? '', r.fix ?? '']);
  return '﻿' + [...head, ...body].map((l) => l.map(q).join(';')).join('\r\n') + '\r\n';
}

export function Summary({ data }: { data: HardeningData }) {
  const s = data.summary;
  const heap = heapSummary([...data.checks, ...data.app]);
  return (
    <table className="hp-sum">
      <tbody>
        <tr><th>Ergebnis</th><td><strong>{s.score === null ? '–' : `${s.score} %`}</strong> der bewerteten Prüfungen erfüllt</td></tr>
        <tr><th>erfüllt</th><td>{s.pass}</td></tr>
        <tr><th>Abweichungen</th><td>{s.fail}</td></tr>
        <tr><th>Hinweise</th><td>{s.warn}</td></tr>
        <tr><th>bewusst nicht umgesetzt</th><td>{s.skip} (mit Begründung, zählen nicht als Abweichung)</td></tr>
        {s.na ? <tr><th>nicht anwendbar</th><td>{s.na}</td></tr> : null}
        {heap ? <tr><th>Heap-Härtung (hardened_malloc)</th><td>{heapText(heap)}{heap.parts.length ? ` – ${heap.parts.map((p) => `${p.name} ${p.status === 'pass' ? '✓' : p.status === 'skip' ? '(ausgenommen)' : '✗'}`).join(', ')}` : ''}</td></tr> : null}
      </tbody>
    </table>
  );
}

/** Tabelle für PDF/Druck. detailed: zusätzlich „Warum“ und „Behebung“ je Prüfung (für Abweichungen und Hinweise). */
export function Table({ title, checks, detailed = false }: { title: string; checks: HardeningCheck[]; detailed?: boolean }) {
  if (!checks.length) return null;
  return (
    <>
      <h2>{title}</h2>
      <table className={`hp-table${detailed ? ' hp-detailed' : ''}`}>
        <thead><tr><th>Abschnitt</th><th>Prüfung</th><th>Status</th><th>{detailed ? 'Befund, Warum, Behebung' : 'Details / Begründung'}</th></tr></thead>
        <tbody>
          {checks.map((c, i) => (
            <tr key={`${c.section}-${c.title}-${i}`} className={`hp-${c.status}`}>
              <td>{c.section}</td>
              <td>{c.title}{c.ref ? <span className="hp-ref">{c.ref}</span> : null}</td>
              <td className="hp-st">{STATUS_LABEL[c.status]}</td>
              <td>{detailed ? (
                <>
                  {c.detail ? <div><b>Befund:</b> {c.detail}</div> : null}
                  {c.why ? <div><b>Warum:</b> {c.why}</div> : null}
                  {c.fix ? <div><b>Behebung:</b> <span className="hp-fix">{c.fix}</span></div> : null}
                </>
              ) : c.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** Druckansicht – nur beim Drucken sichtbar (body.print-hardening blendet alles andere aus). */
function PrintReport({ data, exportedBy }: { data: HardeningData; exportedBy: string }) {
  const issues = [...data.checks, ...data.app].filter((c) => c.status === 'fail' || c.status === 'warn');
  const skips = [...data.checks, ...data.app].filter((c) => c.status === 'skip');
  return (
    <div className="hardening-print print-area" aria-hidden="true">
      <h1>Härtungsbericht {data.host?.hostname ?? ''}</h1>
      <p className="hp-meta">
        Server-Prüfung vom {data.host ? fmtDateTime(data.host.generatedAt) : '– (kein Server-Bericht)'}{data.host?.stale ? ' – veraltet' : ''}<br />
        Exportiert am {fmtDateTime(new Date().toISOString())} von {exportedBy} · Admin-Werkbank · Grundlage: BSI IT-Grundschutz SYS.1.1/SYS.1.3, CIS, NIST SP 800-53
      </p>
      <Summary data={data} />
      {issues.length ? <Table title="Abweichungen und Hinweise – mit Behebung" checks={issues} detailed /> : <p>Keine Abweichungen und keine Hinweise.</p>}
      <Table title="Bewusst nicht umgesetzte Maßnahmen (Begründung und Kompensation)" checks={skips} />
      <Table title="Server – alle Prüfungen" checks={data.checks} />
      <Table title="Anwendung – alle Prüfungen" checks={data.app} />
      <p className="hp-sign">Geprüft: ______________________ &nbsp; Datum: ____________ &nbsp; Unterschrift: ______________________</p>
    </div>
  );
}

/** Druckansicht für PDF-Nachweise: rendert children nur während des Druckens (body.print-hardening blendet die App aus). */
export function usePrintView(): [boolean, () => void] {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    document.body.classList.add('print-hardening');
    const done = () => { document.body.classList.remove('print-hardening'); setPrinting(false); };
    window.addEventListener('afterprint', done, { once: true });
    const t = window.setTimeout(() => window.print(), 50);   // erst rendern, dann drucken
    return () => { window.clearTimeout(t); window.removeEventListener('afterprint', done); document.body.classList.remove('print-hardening'); };
  }, [printing]);
  return [printing, () => setPrinting(true)];
}
export function PrintSheet({ children }: { children: ReactNode }) {
  return createPortal(<div className="hardening-print print-area" aria-hidden="true">{children}</div>, document.body);
}

export function HardeningExport({ data, exportedBy }: { data: HardeningData; exportedBy: string }) {
  const [printing, print] = usePrintView();
  const base = fileBase(data);
  return (
    <>
      <div className="row gap-sm wrap no-print">
        <button className="btn tonal" onClick={print}><Icon name="print" size={20} /> PDF / Drucken</button>
        <button className="btn outlined" onClick={() => saveBlob(new Blob([toCsv(data, exportedBy)], { type: 'text/csv;charset=utf-8' }), `${base}.csv`)}>
          <Icon name="download" size={20} /> CSV</button>
        <button className="btn outlined" onClick={() => saveBlob(new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), exportedBy, ...data }, null, 2)],
          { type: 'application/json' }), `${base}.json`)}><Icon name="download" size={20} /> JSON</button>
      </div>
      {printing ? createPortal(<PrintReport data={data} exportedBy={exportedBy} />, document.body) : null}
    </>
  );
}
